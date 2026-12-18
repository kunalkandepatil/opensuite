import { PDFDocument, degrees } from 'pdf-lib';
import { stripPdfMetadata } from '../../lib/pdfMetadata';
import { postError, postProgress, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export interface RotatePDFRequest {
  id: string;
  type: 'ROTATE_PDF';
  buffer: ArrayBuffer;
  rotations: Record<number, number>; // page index → degrees (90 | 180 | 270)
  scrubMetadata?: boolean;
}

self.addEventListener('message', async (event: MessageEvent<RotatePDFRequest>) => {
  const request = event.data;
  if (!request || !request.id || request.type !== 'ROTATE_PDF') return;

  try {
    const { id, buffer, rotations, scrubMetadata } = request;

    postProgress(id, 0, 100, 10);
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const pageCount = doc.getPageCount();

    postProgress(id, 0, pageCount, 20);

    for (let i = 0; i < pageCount; i++) {
      const deg = rotations[i];
      if (deg !== undefined && deg !== 0) {
        const page = doc.getPage(i);
        const currentAngle = page.getRotation().angle;
        page.setRotation(degrees(((currentAngle + deg) % 360 + 360) % 360));
      }
      if (i % 5 === 0 || i === pageCount - 1) {
        postProgress(id, i + 1, pageCount, 20 + ((i + 1) / pageCount) * 70);
      }
    }

    if (scrubMetadata) {
      stripPdfMetadata(doc);
    }

    const outBytes = await doc.save({ useObjectStreams: true });
    const transferBuffer = toArrayBuffer(outBytes);
    postProgress(id, pageCount, pageCount, 100);

    postSuccess(
      id,
      {
        buffer: transferBuffer,
        pageCount,
        size: transferBuffer.byteLength,
      },
      [transferBuffer]
    );
  } catch (err: any) {
    postError(request.id, err?.message || 'Failed to rotate PDF in worker.');
  }
});

