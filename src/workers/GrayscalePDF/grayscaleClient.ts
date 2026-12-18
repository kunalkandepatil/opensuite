import { createWorkerClient } from '../shared/workerProtocol';
import type { GrayscaleMode, GrayscalePDFRequest } from './grayscale.worker';

export type { GrayscaleMode };

const grayscaleWorkerClient = createWorkerClient<GrayscalePDFRequest>(
  () => new Worker(new URL('./grayscale.worker.ts', import.meta.url), { type: 'module' }),
  'GrayscalePDFWorker'
);

export function terminateGrayscaleWorker(): void {
  grayscaleWorkerClient.terminate();
}

export interface GrayscaleOptions {
  mode: GrayscaleMode;
  targetPages?: number[]; // 0-based indices; omit/empty = all pages
  scrubMetadata?: boolean;
}

export interface PDFWorkerGrayscaleResult {
  blob: Blob;
  url: string;
  size: number;
  pageCount: number;
}

export async function grayscalePDFWorker(
  file: File,
  options: GrayscaleOptions,
  onProgress?: (percent: number, message?: string) => void
): Promise<PDFWorkerGrayscaleResult> {
  const buffer = await file.arrayBuffer();
  const requestId = `grayscale_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  onProgress?.(10, 'Converting PDF colors to grayscale...');

  const resultBuffer = await grayscaleWorkerClient.send<ArrayBuffer>(
    {
      id: requestId,
      type: 'GRAYSCALE_PDF',
      buffer,
      mode: options.mode,
      targetPages: options.targetPages,
      scrubMetadata: options.scrubMetadata ?? true,
    },
    [buffer],
    (pct) => {
      onProgress?.(Math.min(100, pct), pct >= 85 ? 'Optimizing PDF...' : 'Converting colors...');
    }
  );

  const outBlob = new Blob([resultBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(outBlob);

  return {
    blob: outBlob,
    url,
    size: outBlob.size,
    pageCount: 0,
  };
}
