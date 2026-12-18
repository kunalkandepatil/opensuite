import { createWorkerClient } from '../shared/workerProtocol';
import type { ReorderPDFRequest } from './reorder.worker';

export interface PDFWorkerReorderResult {
  blob: Blob;
  url: string;
  size: number;
  pageCount: number;
  buffer: ArrayBuffer;
}

const reorderWorkerClient = createWorkerClient<ReorderPDFRequest>(
  () => new Worker(new URL('./reorder.worker.ts', import.meta.url), { type: 'module' }),
  'Reorder Worker'
);

export const terminateReorderWorker = reorderWorkerClient.terminate;

/**
 * Reorder, duplicate, remove pages, or insert blank pages in a PDF via Web Worker.
 */
export async function reorderPDFWorker(
  file: File,
  pageSequence: (number | null)[],
  onProgress?: (percent: number, current?: number, total?: number) => void,
  scrubMetadata = false
): Promise<PDFWorkerReorderResult> {
  const id = `reorder_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const buffer = await file.arrayBuffer();

  const res = await reorderWorkerClient.send<{
    buffer: ArrayBuffer;
    pageCount: number;
    size: number;
  }>(
    {
      id,
      type: 'REORDER_PDF',
      buffer,
      pageSequence,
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

