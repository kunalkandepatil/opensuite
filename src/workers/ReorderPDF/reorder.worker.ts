import { PDFDocument } from 'pdf-lib';
import { stripPdfMetadata } from '../../lib/pdfMetadata';
import { postError, postProgress, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export interface ReorderPDFRequest {
  id: string;
  type: 'REORDER_PDF';
  buffer: ArrayBuffer;
  pageSequence: (number | null)[];
  scrubMetadata?: boolean;
}

self.addEventListener('message', async (event: MessageEvent<ReorderPDFRequest>) => {
  const request = event.data;
  if (!request || !request.id || request.type !== 'REORDER_PDF') return;

  try {
    const { id, buffer, pageSequence, scrubMetadata } = request;
    if (!pageSequence || pageSequence.length === 0) {
      throw new Error('At least one page is required.');
    }

    postProgress(id, 10, 100, 10);
    const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });

    const validIndices = pageSequence.filter((idx): idx is number => idx !== null);
    const copiedPages = validIndices.length > 0
      ? await outDocCopy(srcDoc, validIndices)
      : null;

    const outDoc = copiedPages ? copiedPages.doc : await PDFDocument.create();
    const defaultSize = srcDoc.getPageCount() > 0
      ? srcDoc.getPage(0).getSize()
      : { width: 595.28, height: 841.89 };

    let lastSize = defaultSize;
    let copyCursor = 0;
    const total = pageSequence.length;

    for (let i = 0; i < total; i++) {
      const entry = pageSequence[i];
      if (entry === null) {
        outDoc.addPage([lastSize.width, lastSize.height]);
      } else if (copiedPages) {
        const page = copiedPages.pages[copyCursor++];
        lastSize = page.getSize();
        outDoc.addPage(page);
      }
      if (i % 5 === 0 || i === total - 1) {
        postProgress(id, i + 1, total, 15 + ((i + 1) / total) * 75);
      }
    }

    if (scrubMetadata) {
      stripPdfMetadata(outDoc);
    }

    const outBytes = await outDoc.save({ useObjectStreams: true });
    const transferBuffer = toArrayBuffer(outBytes);
    postProgress(id, total, total, 100);

    postSuccess(
      id,
      {
        buffer: transferBuffer,
        pageCount: total,
        size: transferBuffer.byteLength,
      },
      [transferBuffer]
    );
  } catch (err: any) {
    postError(request.id, err?.message || 'Failed to reorder PDF in worker.');
  }
});

async function outDocCopy(srcDoc: PDFDocument, indices: number[]) {
  const doc = await PDFDocument.create();
  const pages = await doc.copyPages(srcDoc, indices);
  return { doc, pages };
}
