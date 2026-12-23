import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { stripPdfMetadata } from './pdfMetadata';
import type { RepairResult } from '../workers/RepairPDF/repair.worker';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

async function snapshot(source: pdfjs.PDFDocumentProxy, number: number, out: PDFDocument, index: number) {
  const page = await source.getPage(number);
  const canvas = document.createElement('canvas');
  try {
    const { width, height } = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(2, 2400 / Math.max(width, height)) });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    await page.render({ canvasContext: ctx, viewport, background: 'white' }).promise;
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    if (!pixels.some(channel => channel < 245)) return false;
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.94));
    if (!blob) return false;
    const image = await out.embedJpg(await blob.arrayBuffer());
    out.insertPage(index, [width, height]).drawImage(image, { width, height });
    return true;
  } finally {
    page.cleanup();
    canvas.width = canvas.height = 0;
  }
}

export async function recoverVisiblePages(
  file: File, subset: RepairResult | undefined, scrub: boolean, signal: AbortSignal,
  progress: (page: number, total: number) => void,
) {
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, maxImageSize: 32_000_000,
  });
  const destroy = () => { void task.destroy().catch(() => {}); };
  signal.addEventListener('abort', destroy, { once: true });
  try {
    signal.throwIfAborted();
    const source = await task.promise;
    const total = source.numPages;
    if (!total || total > 100000) throw new Error('DAMAGED');
    if (subset?.partial && subset.partial.total !== total) throw new Error('PAGE_COUNT');
    const out = subset ? await PDFDocument.load(subset.buffer) : await PDFDocument.create();
    const kept = new Set(subset?.partial?.kept);
    const images: number[] = [];
    const skipped: number[] = [];
    for (let i = 1; i <= total; i++) {
      signal.throwIfAborted();
      if (kept.has(i)) continue;
      progress(i, total);
      const saved = await snapshot(source, i, out, i - skipped.length - 1).catch(() => false);
      if (!saved) {
        skipped.push(i);
        continue;
      }
      images.push(i);
    }
    signal.throwIfAborted();
    if (!out.getPageCount()) throw new Error('DAMAGED');
    if (scrub) stripPdfMetadata(out);
    return { buffer: await out.save({ addDefaultPage: false }), pages: out.getPageCount(), total, images, skipped };
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') throw new Error('PROTECTED');
    throw error;
  } finally {
    signal.removeEventListener('abort', destroy);
    destroy();
  }
}
