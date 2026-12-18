import { createWorkerClient } from '../shared/workerProtocol';
import type { ImagePageFit } from '../../lib/imagePdfCore';
import type { ImagesToPdfWorkerPayload, ImagesToPdfWorkerRequest } from './imagesToPdf.worker';

export interface PDFWorkerImagesToPdfResult extends ImagesToPdfWorkerPayload {
  url: string;
  size: number;
}

const imagesToPdfWorkerClient = createWorkerClient<ImagesToPdfWorkerRequest>(
  () => new Worker(new URL('./imagesToPdf.worker.ts', import.meta.url), { type: 'module' }),
  'ImagesToPdf Worker'
);

export const terminateImagesToPdfWorker = imagesToPdfWorkerClient.terminate;

export interface ImagesToPdfWorkerOptions {
  pageFit?: ImagePageFit;
  jpegQuality?: number;
  baseName?: string;
  scrubMetadata?: boolean;
}

export interface ImagesToPdfWorkerInput {
  file: File;
  /** User rotation in degrees (0 | 90 | 180 | 270), clockwise. */
  rotation?: number;
}

/**
 * Combine images into a single PDF in a Web Worker, keeping decoding and
 * embedding off the main thread.
 */
export async function convertImagesToPdfWorker(
  files: ImagesToPdfWorkerInput[],
  options: ImagesToPdfWorkerOptions,
  onProgress?: (percent: number, current: number, total: number) => void
): Promise<PDFWorkerImagesToPdfResult> {
  const id = `imagesToPdf_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const inputs = await Promise.all(
    files.map(async ({ file, rotation }) => ({
      name: file.name,
      mime: file.type || 'image/jpeg',
      size: file.size,
      buffer: await file.arrayBuffer(),
      rotation: rotation ?? 0,
    }))
  );

  const res = await imagesToPdfWorkerClient.send<ImagesToPdfWorkerPayload>(
    {
      id,
      type: 'IMAGES_TO_PDF',
      files: inputs,
      pageFit: options.pageFit ?? 'original',
      jpegQuality: options.jpegQuality ?? 0.92,
      baseName: options.baseName,
      scrubMetadata: options.scrubMetadata ?? false,
    },
    inputs.map((input) => input.buffer),
    onProgress
  );

  return {
    ...res,
    url: URL.createObjectURL(res.blob),
    size: res.blob.size,
  };
}
