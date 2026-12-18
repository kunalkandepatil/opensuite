import { createWorkerClient } from '../shared/workerProtocol';
import type { CropBoxPct, CropPDFRequest } from './crop.worker';

export type { CropBoxPct };

const cropWorkerClient = createWorkerClient<CropPDFRequest>(
  () => new Worker(new URL('./crop.worker.ts', import.meta.url), { type: 'module' }),
  'CropPDFWorker'
);

export function terminateCropWorker(): void {
  cropWorkerClient.terminate();
}

export interface PDFWorkerCropResult {
  blob: Blob;
  url: string;
  size: number;
  pageCount: number;
}

export async function cropPDFWorker(
  file: File,
  pageCrops: Record<number, CropBoxPct>,
  onProgress?: (percent: number) => void,
  scrubMetadata = true
): Promise<PDFWorkerCropResult> {
  const buffer = await file.arrayBuffer();
  const id = `crop_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const res = await cropWorkerClient.send<{ buffer: ArrayBuffer; pageCount: number }>(
    {
      id,
      type: 'CROP_PDF',
      buffer,
      pageCrops,
      scrubMetadata,
    },
    [buffer],
    (pct) => onProgress?.(pct)
  );

  const blob = new Blob([res.buffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);

  return {
    blob,
    url,
    size: blob.size,
    pageCount: res.pageCount,
  };
}
