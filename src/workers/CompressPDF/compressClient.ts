import { createWorkerClient } from '../shared/workerProtocol';
import type { CompressWorkerRequest } from './compress.worker';

export interface PDFWorkerCompressResult {
  blob: Blob;
  url: string;
  originalSize: number;
  compressedSize: number;
}

export interface CompressSizeBounds {
  minBytes: number;
  maxBytes: number;
  structuralBytes: number;
  lowBytes?: number;
}

const compressWorkerClient = createWorkerClient<CompressWorkerRequest>(
  () => new Worker(new URL('./compress.worker.ts', import.meta.url), { type: 'module' }),
  'Compress Worker'
);

export const terminateCompressWorker = compressWorkerClient.terminate;

/**
 * Probe the realistic minimum and maximum target sizes (in bytes) for a PDF.
 */
export async function probeCompressBoundsWorker(
  file: File,
  scrubMetadata = false
): Promise<CompressSizeBounds> {
  const id = `bounds_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const buffer = await file.arrayBuffer();

  return compressWorkerClient.send<CompressSizeBounds>(
    {
      id,
      type: 'PROBE_COMPRESS_BOUNDS',
      buffer,
      scrubMetadata,
    },
    [buffer]
  );
}

/**
 * Compress a PDF file in the dedicated Compress Web Worker.
 */
export async function compressPDFWorker(
  file: File,
  level: 'low' | 'balanced' | 'extreme',
  onProgress?: (percent: number, current?: number, total?: number) => void,
  scrubMetadata = false,
  targetSizeBytes?: number
): Promise<PDFWorkerCompressResult> {
  const id = `compress_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const buffer = await file.arrayBuffer();

  const res = await compressWorkerClient.send<{
    buffer: ArrayBuffer;
    originalSize: number;
    compressedSize: number;
  }>(
    {
      id,
      type: 'COMPRESS_PDF',
      buffer,
      level,
      scrubMetadata,
      targetSizeBytes,
    },
    [buffer],
    onProgress
  );

  const blob = new Blob([res.buffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);

  return {
    blob,
    url,
    originalSize: res.originalSize,
    compressedSize: res.compressedSize,
  };
}

