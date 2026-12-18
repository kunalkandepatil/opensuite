import { PDFDocument } from 'pdf-lib';
import { unlockPDFWithQpdfBytes } from '../../lib/qpdf';
import { stripPdfMetadataFromBytes } from '../../lib/pdfMetadata';
import { postError, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export interface UnlockPDFRequest {
  id: string;
  type: 'UNLOCK_PDF';
  buffer: ArrayBuffer;
  password: string;
  scrubMetadata?: boolean;
}

self.addEventListener('message', async (event: MessageEvent<UnlockPDFRequest>) => {
  const request = event.data;
  if (!request || !request.id || request.type !== 'UNLOCK_PDF') return;

  try {
    try {
      await PDFDocument.load(request.buffer);
      throw new Error('NOT_ENCRYPTED');
    } catch (err: any) {
      if (err?.message === 'NOT_ENCRYPTED') throw err;
    }

    let decryptedBytes = await unlockPDFWithQpdfBytes(
      new Uint8Array(request.buffer),
      request.password
    );
    if (request.scrubMetadata) {
      decryptedBytes = new Uint8Array(await stripPdfMetadataFromBytes(decryptedBytes));
    }
    const transferBuffer = toArrayBuffer(decryptedBytes);
    postSuccess(request.id, { buffer: transferBuffer }, [transferBuffer]);
  } catch (err: any) {
    postError(request.id, err?.message || 'Failed to unlock the PDF.');
  }
});

