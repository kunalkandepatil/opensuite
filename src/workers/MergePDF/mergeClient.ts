import { createWorkerClient } from '../shared/workerProtocol';
import type { MergePDFsRequest } from './merge.worker';
import type { PageSizeFit } from '../../lib/pdfMergeOptions';

export interface PDFWorkerMergeResult {
  blob: Blob;
  url: string;
  size: number;
  pageCount: number;
  buffer: ArrayBuffer;
}

const mergeWorkerClient = createWorkerClient<MergePDFsRequest>(
  () => new Worker(new URL('./merge.worker.ts', import.meta.url), { type: 'module' }),
  'Merge Worker'
);

export const terminateMergeWorker = mergeWorkerClient.terminate;

/**
 * Merge multiple PDF files in the dedicated Merge Web Worker.
 */
export async function mergePDFsWorker(
  files: { file: File; id: string; name?: string; rotation: number }[],
  onProgress?: (percent: number, current?: number, total?: number) => void,
  scrubMetadata = false,
  pageSizeFit: PageSizeFit = 'original',
  autoBookmarks = false
): Promise<PDFWorkerMergeResult> {
  const id = `merge_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

  const fileBuffers = await Promise.all(
    files.map(async (f) => ({
      id: f.id,
      name: f.name || f.file.name,
      buffer: await f.file.arrayBuffer(),
      rotation: f.rotation ?? 0,
    }))
  );

  const transferList = fileBuffers.map((f) => f.buffer);

  const res = await mergeWorkerClient.send<{
    buffer: ArrayBuffer;
    pageCount: number;
    size: number;
  }>(
    {
      id,
      type: 'MERGE_PDFS',
      scrubMetadata,
      pageSizeFit,
      autoBookmarks,
      files: fileBuffers,
    },
    transferList,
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

