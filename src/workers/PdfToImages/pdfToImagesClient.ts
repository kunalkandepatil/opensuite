import { createWorkerClient } from '../shared/workerProtocol';
import type { PdfToImagesWorkerPayload, PdfToImagesWorkerRequest } from './pdfToImages.worker';

export interface PDFWorkerPdfToImagesResult extends PdfToImagesWorkerPayload {
  url: string;
  size: number;
}

const pdfToImagesWorkerClient = createWorkerClient<PdfToImagesWorkerRequest>(
  () => new Worker(new URL('./pdfToImages.worker.ts', import.meta.url), { type: 'module' }),
  'PdfToImages Worker'
);

export const terminatePdfToImagesWorker = pdfToImagesWorkerClient.terminate;

export interface PdfToImagesWorkerOptions {
  format: 'png' | 'jpeg';
  dpi: number;
  jpegQuality?: number;
  baseName?: string;
}

/**
 * Convert PDF pages to PNG/JPEG images in a Web Worker (pdf.js + OffscreenCanvas),
 * keeping the main thread free for UI updates.
 */
export async function convertPdfToImagesWorker(
  file: File,
  pageNumbers: number[],
  options: PdfToImagesWorkerOptions,
  onProgress?: (percent: number, current: number, total: number) => void
): Promise<PDFWorkerPdfToImagesResult> {
  const id = `pdfToImages_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const buffer = await file.arrayBuffer();

  const res = await pdfToImagesWorkerClient.send<PdfToImagesWorkerPayload>(
    {
      id,
      type: 'PDF_TO_IMAGES',
      buffer,
      fileName: file.name,
      pageNumbers,
      format: options.format,
      dpi: options.dpi,
      jpegQuality: options.jpegQuality ?? 0.9,
      baseName: options.baseName,
    },
    [buffer],
    onProgress
  );

  return {
    ...res,
    url: URL.createObjectURL(res.blob),
    size: res.blob.size,
  };
}
