import { createWorkerClient } from '../shared/workerProtocol';
import type {
  WatermarkFontFamily,
  WatermarkPDFRequest,
  WatermarkPosition,
} from './watermark.worker';

export type { WatermarkFontFamily, WatermarkPosition };

export interface WatermarkOptions {
  mode: 'text' | 'image';
  text?: string;
  font?: WatermarkFontFamily;
  fontSize?: number;
  color?: string;
  imageFile?: File | null;
  imageScale?: number;
  opacity: number;
  rotation: number;
  position: WatermarkPosition;
  targetPages?: number[];
}

export interface PDFWorkerWatermarkResult {
  blob: Blob;
  url: string;
  size: number;
  pageCount: number;
  buffer: ArrayBuffer;
}

const watermarkWorkerClient = createWorkerClient<WatermarkPDFRequest>(
  () => new Worker(new URL('./watermark.worker.ts', import.meta.url), { type: 'module' }),
  'Watermark Worker'
);

export const terminateWatermarkWorker = watermarkWorkerClient.terminate;

/**
 * Convert non-PNG/JPEG browser images (e.g. WebP, SVG) to PNG bytes for pdf-lib embedding.
 */
async function prepareImagePayload(
  file: File
): Promise<{ buffer: ArrayBuffer; mime: 'image/png' | 'image/jpeg' }> {
  const mime = file.type.toLowerCase();
  if (mime === 'image/png') {
    return { buffer: await file.arrayBuffer(), mime: 'image/png' };
  }
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return { buffer: await file.arrayBuffer(), mime: 'image/jpeg' };
  }

  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize canvas to process watermark image.');
    }
    ctx.drawImage(bitmap, 0, 0);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/png')
    );
    if (!pngBlob) {
      throw new Error('Failed to encode watermark image as PNG.');
    }
    return { buffer: await pngBlob.arrayBuffer(), mime: 'image/png' };
  } finally {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Apply text or image watermarks to a PDF document via Web Worker.
 */
export async function watermarkPDFWorker(
  file: File,
  options: WatermarkOptions,
  onProgress?: (percent: number, current?: number, total?: number) => void,
  scrubMetadata = false
): Promise<PDFWorkerWatermarkResult> {
  const id = `watermark_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const buffer = await file.arrayBuffer();
  const transferList: Transferable[] = [buffer];

  let imageBuffer: ArrayBuffer | undefined;
  let imageMime: 'image/png' | 'image/jpeg' | undefined;

  if (options.mode === 'image' && options.imageFile) {
    const prepared = await prepareImagePayload(options.imageFile);
    imageBuffer = prepared.buffer;
    imageMime = prepared.mime;
    transferList.push(imageBuffer);
  }

  const res = await watermarkWorkerClient.send<{
    buffer: ArrayBuffer;
    pageCount: number;
    size: number;
  }>(
    {
      id,
      type: 'WATERMARK_PDF',
      buffer,
      mode: options.mode,
      text: options.text,
      font: options.font,
      fontSize: options.fontSize,
      color: options.color,
      imageBuffer,
      imageMime,
      imageScale: options.imageScale,
      opacity: options.opacity,
      rotation: options.rotation,
      position: options.position,
      targetPages: options.targetPages,
      scrubMetadata,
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

