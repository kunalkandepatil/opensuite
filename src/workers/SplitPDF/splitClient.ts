import { createWorkerClient } from '../shared/workerProtocol';
import type { SplitWorkerRequest } from './split.worker';

export interface PDFWorkerSplitResult {
  isZip: boolean;
  blob: Blob;
  url: string;
  size: number;
  filename: string;
  files: { name: string; size: number; pages: string }[];
}

const splitWorkerClient = createWorkerClient<SplitWorkerRequest>(
  () => new Worker(new URL('./split.worker.ts', import.meta.url), { type: 'module' }),
  'Split Worker'
);

export const terminateSplitWorker = splitWorkerClient.terminate;

/**
 * Split a PDF file by selected pages in the dedicated Split Web Worker.
 */
export async function splitPagesWorker(
  file: File,
  selectedPages: number[],
  mergeToOne: boolean,
  baseName: string,
  onProgress?: (percent: number, current?: number, total?: number) => void,
  scrubMetadata = false
): Promise<PDFWorkerSplitResult> {
  const id = `split_pages_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const buffer = await file.arrayBuffer();

  const res = await splitWorkerClient.send<{
    isZip: boolean;
    buffer: ArrayBuffer;
    filename: string;
    size: number;
    files: { name: string; size: number; pages: string }[];
  }>(
    {
      id,
      type: 'SPLIT_PAGES',
      buffer,
      selectedPages,
      mergeToOne,
      baseName,
      scrubMetadata,
    },
    [buffer],
    onProgress
  );

  const mimeType = res.isZip ? 'application/zip' : 'application/pdf';
  const blob = new Blob([res.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);

  return {
    isZip: res.isZip,
    blob,
    url,
    size: res.size,
    filename: res.filename,
    files: res.files,
  };
}

/**
 * Split a PDF file by page ranges in the dedicated Split Web Worker.
 */
export async function splitRangesWorker(
  file: File,
  ranges: { start: number; end: number; filename?: string }[],
  mergeToOne: boolean,
  baseName: string,
  onProgress?: (percent: number, current: number, total: number) => void,
  scrubMetadata = false
): Promise<PDFWorkerSplitResult> {
  const id = `split_ranges_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const buffer = await file.arrayBuffer();

  const res = await splitWorkerClient.send<{
    isZip: boolean;
    buffer: ArrayBuffer;
    filename: string;
    size: number;
    files: { name: string; size: number; pages: string }[];
  }>(
    {
      id,
      type: 'SPLIT_RANGES',
      buffer,
      ranges,
      mergeToOne,
      baseName,
      scrubMetadata,
    },
    [buffer],
    onProgress
  );

  const mimeType = res.isZip ? 'application/zip' : 'application/pdf';
  const blob = new Blob([res.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);

  return {
    isZip: res.isZip,
    blob,
    url,
    size: res.size,
    filename: res.filename,
    files: res.files,
  };
}

