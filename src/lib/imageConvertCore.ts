/**
 * Pure format metadata shared by the Image Converter page, its main-thread
 * fallback, and its Web Worker. Kept dependency-free so the worker bundle
 * does not pull in the client.
 */

export type ImageFormatId = 'jpeg' | 'png' | 'webp' | 'avif' | 'gif' | 'bmp' | 'svg';
export type OutputImageFormatId = 'jpeg' | 'png' | 'webp';

export interface ImageFormatMeta {
  label: string;
  ext: string;
  mime: string;
  extensions: string[];
  mimes: string[];
}

export const IMAGE_FORMATS: Record<ImageFormatId, ImageFormatMeta> = {
  jpeg: { label: 'JPG', ext: 'jpg', mime: 'image/jpeg', extensions: ['.jpg', '.jpeg'], mimes: ['image/jpeg'] },
  png: { label: 'PNG', ext: 'png', mime: 'image/png', extensions: ['.png'], mimes: ['image/png'] },
  webp: { label: 'WebP', ext: 'webp', mime: 'image/webp', extensions: ['.webp'], mimes: ['image/webp'] },
  avif: { label: 'AVIF', ext: 'avif', mime: 'image/avif', extensions: ['.avif'], mimes: ['image/avif'] },
  gif: { label: 'GIF', ext: 'gif', mime: 'image/gif', extensions: ['.gif'], mimes: ['image/gif'] },
  bmp: { label: 'BMP', ext: 'bmp', mime: 'image/bmp', extensions: ['.bmp'], mimes: ['image/bmp', 'image/x-ms-bmp'] },
  svg: { label: 'SVG', ext: 'svg', mime: 'image/svg+xml', extensions: ['.svg'], mimes: ['image/svg+xml'] },
};

export const INPUT_IMAGE_FORMATS: ImageFormatId[] = ['jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'svg'];
export const OUTPUT_IMAGE_FORMATS: OutputImageFormatId[] = ['jpeg', 'png', 'webp'];

const MIME_TO_FORMAT = new Map<string, ImageFormatId>();
const EXT_TO_FORMAT = new Map<string, ImageFormatId>();
for (const [id, meta] of Object.entries(IMAGE_FORMATS) as [ImageFormatId, ImageFormatMeta][]) {
  for (const mime of meta.mimes) MIME_TO_FORMAT.set(mime, id);
  for (const ext of meta.extensions) EXT_TO_FORMAT.set(ext, id);
}

export function detectImageFormat(file: { name: string; type: string }): ImageFormatId | null {
  const byMime = MIME_TO_FORMAT.get(file.type.toLowerCase());
  if (byMime) return byMime;
  const dot = file.name.lastIndexOf('.');
  if (dot < 0) return null;
  return EXT_TO_FORMAT.get(file.name.slice(dot).toLowerCase()) ?? null;
}

export function acceptStringForFormats(formats: ImageFormatId[]): string {
  const parts = new Set<string>();
  for (const format of formats) {
    const meta = IMAGE_FORMATS[format];
    meta.mimes.forEach((m) => parts.add(m));
    meta.extensions.forEach((e) => parts.add(e));
  }
  return [...parts].join(',');
}

export function isLossyOutput(format: OutputImageFormatId): boolean {
  return format === 'jpeg' || format === 'webp';
}

/**
 * Target pixel size for a conversion. Raster sources only downscale to
 * `maxDimension` (longest edge); SVG sources render at exactly that
 * longest edge, so vectors scale up crisply. 0 means original size.
 */
export function targetSizeFor(
  width: number,
  height: number,
  sourceFormat: ImageFormatId,
  maxDimension: number,
): { width: number; height: number } {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  if (!maxDimension || maxDimension <= 0) return { width: safeW, height: safeH };
  const longest = Math.max(safeW, safeH);
  const scale = sourceFormat === 'svg' ? maxDimension / longest : Math.min(1, maxDimension / longest);
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}
