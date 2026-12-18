import { createWorkerClient } from '../shared/workerProtocol';
import type { RotatePDFRequest } from './rotate.worker';

export interface PDFWorkerRotateResult {
  blob: Blob;
  url: string;
  size: number;
  pageCount: number;
  buffer: ArrayBuffer;
}

const rotateWorkerClient = createWorkerClient<RotatePDFRequest>(
  () => new Worker(new URL('./rotate.worker.ts', import.meta.url), { type: 'module' }),
  'Rotate Worker'
);

export const terminateRotateWorker = rotateWorkerClient.terminate;

/**
 * Rotate individual pages (or all pages) in a PDF via Web Worker.
 */
export async function rotatePDFWorker(
  file: File,
  rotations: Record<number, number>,
  onProgress?: (percent: number, current?: number, total?: number) => void,
  scrubMetadata = false
): Promise<PDFWorkerRotateResult> {
  const id = `rotate_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const buffer = await file.arrayBuffer();

  const res = await rotateWorkerClient.send<{
    buffer: ArrayBuffer;
    pageCount: number;
    size: number;
  }>(
    {
      id,
      type: 'ROTATE_PDF',
      buffer,
      rotations,
      scrubMetadata,
    },
    [buffer],
    onProgress
  );

  const blob = new Blob([res.buffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);

  return {
    blob,
    url,
    size: res.size,
    pageCount: res.pageCount,
    buffer: res.buffer,
  };
}

