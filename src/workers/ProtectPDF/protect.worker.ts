import { protectPDFWithQpdfBytes, type QpdfProtectOptions } from '../../lib/qpdf';
import { stripPdfMetadataFromBytes } from '../../lib/pdfMetadata';
import { postError, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export interface ProtectPDFRequest {
  id: string;
  type: 'PROTECT_PDF';
  buffer: ArrayBuffer;
  options: QpdfProtectOptions;
  scrubMetadata?: boolean;
}

self.addEventListener('message', async (event: MessageEvent<ProtectPDFRequest>) => {
  const request = event.data;
  if (!request || !request.id || request.type !== 'PROTECT_PDF') return;

  try {
    let inputBytes = new Uint8Array(request.buffer);
    if (request.scrubMetadata) {
      inputBytes = new Uint8Array(await stripPdfMetadataFromBytes(inputBytes));
    }
    const encryptedBytes = await protectPDFWithQpdfBytes(
      inputBytes,
      request.options
    );
    const transferBuffer = toArrayBuffer(encryptedBytes);
    postSuccess(idFrom(request), { buffer: transferBuffer }, [transferBuffer]);
  } catch (err: any) {
    postError(request.id, err?.message || 'Failed to protect the PDF.');
  }
});

function idFrom(request: ProtectPDFRequest): string {
  return request.id;
}

