import { createWorkerClient } from '../shared/workerProtocol';
import type {
  ImageConvertWorkerPayload,
  ImageConvertWorkerRequest,
} from './imageConvert.worker';
import type { OutputImageFormatId } from '../../lib/imageConvertCore';

export interface ImageConvertWorkerOptions {
  to: OutputImageFormatId;
  quality: number;
  maxDimension: number;
}

const imageConvertWorkerClient = createWorkerClient<ImageConvertWorkerRequest>(
  () => new Worker(new URL('./imageConvert.worker.ts', import.meta.url), { type: 'module' }),
  'ImageConvert Worker'
);

export const terminateImageConvertWorker = imageConvertWorkerClient.terminate;

/**
 * Convert images in a Web Worker (decode + OffscreenCanvas encode),
 * keeping the main thread free. SVG inputs are handled by the caller on
 * the main thread (needs <img> rasterization).
 */
export async function convertImagesWorker(
  files: File[],
  formats: { mime: string; format: ImageConvertWorkerRequest['files'][number]['format'] }[],
  options: ImageConvertWorkerOptions,
  onProgress?: (percent: number, current: number, total: number) => void,
): Promise<ImageConvertWorkerPayload> {
  const id = `imageConvert_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const workerFiles = await Promise.all(
    files.map(async (file, i) => ({
      name: file.name,
      mime: formats[i].mime,
      format: formats[i].format,
      buffer: await file.arrayBuffer(),
    })),
  );

  return imageConvertWorkerClient.send<ImageConvertWorkerPayload>(
    {
      id,
      type: 'CONVERT_IMAGES',
      files: workerFiles,
      to: options.to,
      quality: options.quality,
      maxDimension: options.maxDimension,
    },
    workerFiles.map((f) => f.buffer),
    onProgress,
  );
}
