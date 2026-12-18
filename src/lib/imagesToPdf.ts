import { decodeImageFile, type DecodedImage } from './decodeImage';
import {
  getImageDrawRect,
  getJpegOrientation,
  normalizePdfBaseName,
  type ImagePageFit,
} from './imagePdfCore';
import { convertImagesToPdfWorker } from '../workers/ImagesToPdf/imagesToPdfClient';

export type { ImagePageFit };

export interface ImagesToPdfOptions {
  pageFit?: ImagePageFit;
  /** Quality used only when an image must be re-encoded (WebP/GIF/rotated JPEG). */
  jpegQuality?: number;
  baseName?: string;
  scrubMetadata?: boolean;
}

export interface ImagesToPdfFileMeta {
  name: string;
  size: number;
  width: number;
  height: number;
}

export interface ImagesToPdfResult {
  blob: Blob;
  url: string;
  size: number;
  filename: string;
  pageCount: number;
  files: ImagesToPdfFileMeta[];
}

export type ImagesToPdfProgress = (percent: number, current: number, total: number) => void;

/**
 * Reads an image file's dimensions without keeping it decoded.
 * Throws a friendly error for formats this browser cannot read.
 */
export async function inspectImageFile(file: File): Promise<{ width: number; height: number }> {
  try {
    const decoded = await decodeImageFile(file);
    const dimensions = { width: decoded.width, height: decoded.height };
    decoded.close();
    return dimensions;
  } catch {
    throw new Error(
      `"${file.name}" could not be read as an image. HEIC photos are not supported in most browsers — convert it to JPG first.`
    );
  }
}

async function reencodeAsJpegBytes(
  decoded: DecodedImage,
  jpegQuality: number,
  rotation = 0
): Promise<Uint8Array> {
  const swap = rotation % 180 !== 0;
  const canvas = document.createElement('canvas');
  canvas.width = swap ? decoded.height : decoded.width;
  canvas.height = swap ? decoded.width : decoded.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available in this browser.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(decoded.source, -decoded.width / 2, -decoded.height / 2);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', jpegQuality)
  );
  if (!blob) throw new Error('Failed to re-encode image.');
  return new Uint8Array(await blob.arrayBuffer());
}

export interface ImagesToPdfInput {
  file: File;
  /** User rotation in degrees (0 | 90 | 180 | 270), clockwise. */
  rotation?: number;
}

async function convertImagesToPdfMainThread(
  files: ImagesToPdfInput[],
  options: ImagesToPdfOptions,
  onProgress?: ImagesToPdfProgress
): Promise<ImagesToPdfResult> {
  if (files.length === 0) {
    throw new Error('Please add at least one image.');
  }

  const pageFit = options.pageFit ?? 'original';
  const jpegQuality = Math.min(1, Math.max(0, options.jpegQuality ?? 0.92));
  const firstName = files[0].file.name.replace(/\.[^/.]+$/, '') || 'images';
  const baseName = normalizePdfBaseName(options.baseName, firstName);

  const [{ PDFDocument }, { stripPdfMetadata }] = await Promise.all([
    import('pdf-lib'), import('./pdfMetadata'),
  ]);
  const doc = await PDFDocument.create();
  const fileMeta: ImagesToPdfFileMeta[] = [];

  for (let i = 0; i < files.length; i++) {
    const { file } = files[i];
    const rotation = ((files[i].rotation ?? 0) % 360 + 360) % 360;
    let decoded: DecodedImage | null = null;

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      decoded = await decodeImageFile(file);
      const mime = file.type || 'image/jpeg';
      const orientation = mime === 'image/jpeg' ? getJpegOrientation(bytes) : 1;
      const swapDimensions = rotation % 180 !== 0;
      const effectiveWidth = swapDimensions ? decoded.height : decoded.width;
      const effectiveHeight = swapDimensions ? decoded.width : decoded.height;

      let embedded;
      if (rotation === 0 && orientation === 1 && mime === 'image/jpeg') {
        embedded = await doc.embedJpg(bytes);
      } else if (rotation === 0 && orientation === 1 && mime === 'image/png') {
        embedded = await doc.embedPng(bytes);
      } else {
        embedded = await doc.embedJpg(await reencodeAsJpegBytes(decoded, jpegQuality, rotation));
      }

      const rect = getImageDrawRect(pageFit, effectiveWidth, effectiveHeight);
      const page = doc.addPage([rect.pageWidth, rect.pageHeight]);
      page.drawImage(embedded, { x: rect.x, y: rect.y, width: rect.width, height: rect.height });

      fileMeta.push({ name: file.name, size: file.size, width: effectiveWidth, height: effectiveHeight });
    } catch (err) {
      throw new Error(
        `Failed to convert "${file.name}". The image may use a format this browser cannot read (HEIC photos are not supported in most browsers).`
      );
    } finally {
      decoded?.close();
    }

    onProgress?.(((i + 1) / files.length) * 100, i + 1, files.length);
  }

  if (options.scrubMetadata) {
    stripPdfMetadata(doc);
  } else {
    doc.setTitle(baseName);
  }

  const bytes = await doc.save({ useObjectStreams: true });
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const filename = `${baseName}.pdf`;

  return {
    blob,
    url: URL.createObjectURL(blob),
    size: blob.size,
    filename,
    pageCount: fileMeta.length,
    files: fileMeta,
  };
}

/**
 * Combine images into one PDF, preferring a Web Worker so decoding/embedding
 * never blocks the UI. Falls back to the main-thread implementation when
 * workers or OffscreenCanvas are unavailable, or if the worker fails.
 */
export async function convertImagesToPdf(
  files: ImagesToPdfInput[],
  options: ImagesToPdfOptions,
  onProgress?: ImagesToPdfProgress
): Promise<ImagesToPdfResult> {
  if (
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap !== 'undefined'
  ) {
    try {
      return await convertImagesToPdfWorker(files, options, onProgress);
    } catch (err) {
      console.warn('Images to PDF worker failed, falling back to main thread:', err);
    }
  }
  return convertImagesToPdfMainThread(files, options, onProgress);
}
