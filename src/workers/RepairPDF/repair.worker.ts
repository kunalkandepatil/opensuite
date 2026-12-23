import { PDFArray, PDFDocument, PDFName, PDFPage, PDFStream } from 'pdf-lib';
import { checkRebuiltPdf, rebuildPdf } from '../../lib/qpdf';
import { stripPdfMetadata } from '../../lib/pdfMetadata';
import { postError, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export interface RepairRequest {
  id: string;
  file: File;
  scrubMetadata: boolean;
}

export interface RepairResult {
  buffer: ArrayBuffer;
  pages: number;
  recovered: boolean;
  partial?: { total: number; kept: number[] };
}

function usable(page: PDFPage) {
  try {
    const { width, height } = page.getSize();
    if (![width, height].every(n => Number.isFinite(n) && n > 0)) return false;
    const ref = page.node.get(PDFName.of('Contents'));
    if (!ref) return true;
    const contents = page.doc.context.lookup(ref);
    if (contents instanceof PDFArray) {
      return contents.asArray().every(item => page.doc.context.lookup(item) instanceof PDFStream);
    }
    return contents instanceof PDFStream;
  } catch {
    return false;
  }
}

async function copyChecked(doc: PDFDocument, indices: number[], scrub: boolean) {
  try {
    const out = await PDFDocument.create();
    for (const page of await out.copyPages(doc, indices)) out.addPage(page);
    if (scrub) stripPdfMetadata(out);
    const bytes = await out.save({ addDefaultPage: false });
    if (await checkRebuiltPdf(bytes)) return bytes;
  } catch {
  }
}

async function salvage(doc: PDFDocument, scrub: boolean): Promise<RepairResult | undefined> {
  const pages = doc.getPages();
  if (pages.length !== doc.catalog.Pages().Count().asNumber()) return;
  const indices = pages.flatMap((page, i) => usable(page) ? [i] : []);
  const kept: number[] = [];
  async function collect(batch: number[]): Promise<void> {
    if (!batch.length) return;
    if (await copyChecked(doc, batch, scrub)) {
      kept.push(...batch);
    } else if (batch.length > 1) {
      const mid = Math.floor(batch.length / 2);
      await collect(batch.slice(0, mid));
      await collect(batch.slice(mid));
    }
  }
  await collect(indices);
  if (!kept.length) return;
  const bytes = await copyChecked(doc, kept, scrub);
  if (!bytes) return;
  return {
    buffer: toArrayBuffer(bytes), pages: kept.length, recovered: true,
    partial: { total: pages.length, kept: kept.map(i => i + 1) },
  };
}

self.addEventListener('message', async ({ data }: MessageEvent<RepairRequest>) => {
  const { id, file, scrubMetadata } = data;
  try {
    const input = new Uint8Array(await file.arrayBuffer());
    const header = new TextDecoder().decode(input.subarray(0, 1024));
    if (!header.includes('%PDF-')) return postError(id, 'INVALID');

    const rebuilt = await rebuildPdf(input).catch(() => null);
    const load = (bytes: Uint8Array) => PDFDocument.load(bytes, {
      updateMetadata: false, ignoreEncryption: true,
    });
    const doc = await load(rebuilt?.bytes ?? input).catch(() => undefined);
    const original = rebuilt?.warnings ? await load(input).catch(() => undefined) : undefined;
    if (original?.isEncrypted) return postError(id, 'PROTECTED');
    if (doc?.isEncrypted) return postError(id, 'PROTECTED');
    if (doc) {
      try {
        const pages = doc.getPages();
        const expected = original?.catalog.Pages().Count().asNumber() ?? pages.length;
        if (pages.length && pages.length === expected && pages.every(usable) && doc.catalog.Pages().Count().asNumber() === pages.length) {
          if (scrubMetadata) stripPdfMetadata(doc);
          const output = rebuilt && !scrubMetadata ? rebuilt.bytes :
            await doc.save({ addDefaultPage: false, updateFieldAppearances: false });
          if (await checkRebuiltPdf(output)) {
            const buffer = toArrayBuffer(output);
            return postSuccess<RepairResult>(id, {
              buffer, pages: pages.length, recovered: !rebuilt || rebuilt.warnings,
            }, [buffer]);
          }
        }
      } catch {
      }
    }

    const source = original ?? (rebuilt ? await load(input).catch(() => undefined) : doc) ?? doc;
    if (source?.isEncrypted) return postError(id, 'PROTECTED');
    const subset = source && await salvage(source, scrubMetadata);
    if (subset) return postSuccess(id, subset, [subset.buffer]);
    postError(id, 'DAMAGED');
  } catch {
    postError(id, 'DAMAGED');
  }
});
