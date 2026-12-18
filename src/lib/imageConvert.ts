import JSZip from 'jszip';
import {
  IMAGE_FORMATS,
  detectImageFormat,
  targetSizeFor,
  type ImageFormatId,
  type OutputImageFormatId,
} from './imageConvertCore';
import { decodeImageFile } from './decodeImage';
import { convertImagesWorker } from '../workers/ImageConvert/imageConvertClient';

export type { ImageFormatId, OutputImageFormatId };

export interface ConvertImagesOptions {
  to: OutputImageFormatId;
  /** 0..1, used for JPG/WebP output. */
  quality?: number;
  /** Longest-edge limit in px; 0 keeps the original size. */
  maxDimension?: number;
  baseName?: string;
}

export interface ConvertedImageFileMeta {
  name: string;
  size: number;
  width: number;
  height: number;
}

export interface ConvertImagesResult {
  isZip: boolean;
  blob: Blob;
  url: string;
  size: number;
  filename: string;
  format: OutputImageFormatId;
  files: ConvertedImageFileMeta[];
  /** Converted files as File objects, for chaining into Images to PDF. */
  outputFiles: File[];
}

export type ConvertImagesProgress = (percent: number, current: number, total: number) => void;

type ResolvedConvertOptions = Required<Pick<ConvertImagesOptions, 'to' | 'quality' | 'maxDimension'>> &
  Pick<ConvertImagesOptions, 'baseName'>;

export function outputStem(raw: string | undefined, fallback: string, ext: string): string {
  const clean = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').replace(/^[.\s-]+|[.\s-]+$/g, '');
  const name = raw?.trim() ?? '';
  const stem = name.toLowerCase().endsWith('.' + ext) ? name.slice(0, -ext.length - 1) : name;
  return clean(stem) || clean(fallback) || 'images';
}

let supportedCache: Promise<OutputImageFormatId[]> | null = null;

/** Output formats this browser can actually encode (PNG/JPG/WebP tested live). */
export function detectSupportedOutputFormats(): Promise<OutputImageFormatId[]> {
  supportedCache ??= (async () => {
    const candidates: OutputImageFormatId[] = ['jpeg', 'png', 'webp'];
    const results = await Promise.all(candidates.map(async (format) => {
      const mime = IMAGE_FORMATS[format].mime;
      try {
        if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined') {
          const blob = await new OffscreenCanvas(1, 1).convertToBlob({ type: mime });
          if (blob.size && blob.type === mime) return format;
        }
      } catch {
        // The DOM encoder may still support this format.
      }
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, mime));
        if (blob?.size && blob.type === mime) return format;
      } catch {
        // No usable encoder for this format.
      }
      return null;
    }));
    return results.filter((f): f is OutputImageFormatId => f !== null);
  })();
  return supportedCache;
}

class EncodingError extends Error {}

interface ConvertedPiece {
  blob: Blob;
  width: number;
  height: number;
}

async function convertOneMainThread(
  file: File,
  format: ImageFormatId,
  options: ResolvedConvertOptions,
): Promise<ConvertedPiece> {
  const decoded = await decodeImageFile(file);
  try {
    const target = targetSizeFor(decoded.width, decoded.height, format, options.maxDimension);
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available in this browser.');
    if (options.to === 'jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(decoded.source, 0, 0, target.width, target.height);
    const mime = IMAGE_FORMATS[options.to].mime;
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, mime, options.to === 'png' ? undefined : options.quality));
    if (!blob?.size || blob.type !== mime) throw new EncodingError('This browser could not encode ' + IMAGE_FORMATS[options.to].label + '.');
    return { blob, width: target.width, height: target.height };
  } finally {
    decoded.close();
  }
}

async function assembleResult(
  files: File[],
  converted: ConvertedPiece[],
  options: ResolvedConvertOptions,
): Promise<ConvertImagesResult> {
  const meta = IMAGE_FORMATS[options.to];
  const firstBase = files[0].name.replace(/\.[^/.]+$/, '') || 'images';
  const baseName = outputStem(options.baseName, firstBase, files.length === 1 ? meta.ext : 'zip');

  const usedNames = new Set<string>();
  const named = converted.map((piece, index) => {
    const stem = files.length === 1 ? baseName : outputStem(undefined, files[index].name.replace(/\.[^/.]+$/, ''), meta.ext);
    let name = `${stem}.${meta.ext}`;
    let suffix = 2;
    while (usedNames.has(name.toLowerCase())) {
      name = `${stem} (${suffix++}).${meta.ext}`;
    }
    usedNames.add(name.toLowerCase());
    return { ...piece, name };
  });

  const fileMetas: ConvertedImageFileMeta[] = named.map((entry) => ({
    name: entry.name,
    size: entry.blob.size,
    width: entry.width,
    height: entry.height,
  }));
  const outputFiles = named.map((entry) => new File([entry.blob], entry.name, { type: meta.mime }));

  if (named.length === 1) {
    const [only] = named;
    const { blob, name: filename } = only;
    return {
      isZip: false,
      blob,
      url: URL.createObjectURL(blob),
      size: blob.size,
      filename,
      format: options.to,
      files: fileMetas,
      outputFiles,
    };
  }

  const zip = new JSZip();
  for (const entry of named) zip.file(entry.name, entry.blob);
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  return {
    isZip: true,
    blob: zipBlob,
    url: URL.createObjectURL(zipBlob),
    size: zipBlob.size,
    filename: `${baseName}-converted.zip`,
    format: options.to,
    files: fileMetas,
    outputFiles,
  };
}

/**
 * Convert images to the target format, preferring a Web Worker so
 * decoding/encoding never blocks the UI. SVG inputs go through the
 * main-thread <img> path (crisp vector rasterization); worker failures
 * fall back to the main thread as well.
 */
export async function convertImages(
  files: File[],
  options: ConvertImagesOptions,
  onProgress?: ConvertImagesProgress,
): Promise<ConvertImagesResult> {
  if (files.length === 0) throw new Error('Please add at least one image.');
  const resolved: ResolvedConvertOptions = {
    to: options.to,
    quality: Math.min(1, Math.max(0, options.quality ?? 0.85)),
    maxDimension: Math.max(0, options.maxDimension ?? 0),
    baseName: options.baseName,
  };
  const formats = files.map((file) => detectImageFormat(file) ?? 'png');

  const useWorker =
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap !== 'undefined' &&
    !formats.includes('svg');

  if (useWorker) {
    try {
      const payload = await convertImagesWorker(
        files,
        files.map((file, i) => ({ mime: file.type || IMAGE_FORMATS[formats[i]].mime, format: formats[i] })),
        resolved,
        onProgress,
      );
      return assembleResult(files, payload.files, resolved);
    } catch (err) {
      console.warn('Image convert worker failed, falling back to main thread:', err);
    }
  }

  const converted: ConvertedPiece[] = [];
  for (let i = 0; i < files.length; i++) {
    try {
      converted.push(await convertOneMainThread(files[i], formats[i], resolved));
    } catch (error) {
      if (error instanceof EncodingError) throw error;
      throw new Error('Could not convert "' + files[i].name + '". Check the image format and dimensions.');
    }
    onProgress?.(((i + 1) / files.length) * 100, i + 1, files.length);
  }
  return assembleResult(files, converted, resolved);
}
