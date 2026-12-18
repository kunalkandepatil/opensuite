/**
 * Pure helpers shared by the Images-to-PDF worker and its main-thread
 * fallback: page geometry, output naming, and JPEG EXIF orientation.
 * Kept dependency-free so the worker bundle does not pull in the client.
 */

export type ImagePageFit = 'original' | 'a4' | 'letter';

/** Margin (in PDF points) around fitted images on A4/Letter pages. */
export const IMAGE_PDF_FIT_MARGIN_PT = 24;

/** 1 image pixel = 1/96 inch for "original size" pages (the CSS/browser convention). */
const PX_TO_PT = 72 / 96;

const A4_PT = { width: 595.28, height: 841.89 };
const LETTER_PT = { width: 612, height: 792 };

export interface ImageDrawRect {
  pageWidth: number;
  pageHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes the PDF page size and the rectangle the image is drawn into.
 * - original: page matches the image size, image fills it exactly.
 * - a4/letter: fixed page (landscape when the image is landscape), image
 *   fitted whole inside the page with a small margin, centered.
 */
export function getImageDrawRect(
  fit: ImagePageFit,
  imageWidth: number,
  imageHeight: number
): ImageDrawRect {
  const safeWidth = Math.max(1, imageWidth);
  const safeHeight = Math.max(1, imageHeight);

  if (fit === 'original') {
    const width = Math.max(1, safeWidth * PX_TO_PT);
    const height = Math.max(1, safeHeight * PX_TO_PT);
    return { pageWidth: width, pageHeight: height, x: 0, y: 0, width, height };
  }

  const base = fit === 'a4' ? A4_PT : LETTER_PT;
  const isLandscape = safeWidth > safeHeight;
  const pageWidth = isLandscape ? base.height : base.width;
  const pageHeight = isLandscape ? base.width : base.height;
  const margin = Math.min(
    IMAGE_PDF_FIT_MARGIN_PT,
    pageWidth / 4,
    pageHeight / 4
  );
  const availableWidth = pageWidth - margin * 2;
  const availableHeight = pageHeight - margin * 2;
  const scale = Math.min(availableWidth / safeWidth, availableHeight / safeHeight);
  const width = safeWidth * scale;
  const height = safeHeight * scale;

  return {
    pageWidth,
    pageHeight,
    x: (pageWidth - width) / 2,
    y: (pageHeight - height) / 2,
    width,
    height,
  };
}

export function normalizePdfBaseName(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '');
  return cleaned || fallback;
}

/**
 * Reads the EXIF orientation tag (0x0112) from a JPEG. Returns 1 when the
 * file has no EXIF orientation. Phone photos often store rotation only in
 * EXIF, so non-1 orientations must be re-encoded through a canvas instead of
 * embedding the raw bytes (PDF viewers would show them sideways).
 */
export function getJpegOrientation(bytes: Uint8Array): number {
  try {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;

    let offset = 2;
    while (offset + 3 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      if (marker === 0xd9 || marker === 0xda) break;
      const segmentLength = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (segmentLength < 2) break;

      if (marker === 0xe1) {
        const segmentStart = offset + 4;
        const segmentEnd = Math.min(bytes.length, offset + 2 + segmentLength);
        const isExif =
          segmentEnd - segmentStart >= 6 &&
          bytes[segmentStart] === 0x45 && // E
          bytes[segmentStart + 1] === 0x78 && // x
          bytes[segmentStart + 2] === 0x69 && // i
          bytes[segmentStart + 3] === 0x66 && // f
          bytes[segmentStart + 4] === 0 &&
          bytes[segmentStart + 5] === 0;
        if (isExif) {
          const tiff = segmentStart + 6;
          if (tiff + 8 > segmentEnd) return 1;
          const littleEndian =
            bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49; // "II"
          const readU16 = (at: number) =>
            littleEndian
              ? bytes[at] | (bytes[at + 1] << 8)
              : (bytes[at] << 8) | bytes[at + 1];
          const readU32 = (at: number) =>
            littleEndian
              ? bytes[at] |
                (bytes[at + 1] << 8) |
                (bytes[at + 2] << 16) |
                (bytes[at + 3] << 24)
              : (bytes[at] << 24) |
                (bytes[at + 1] << 16) |
                (bytes[at + 2] << 8) |
                bytes[at + 3];
          if (readU16(tiff + 2) !== 42) return 1;
          const ifdOffset = tiff + readU32(tiff + 4);
          if (ifdOffset + 2 > segmentEnd) return 1;
          const entryCount = readU16(ifdOffset);
          for (let i = 0; i < entryCount; i++) {
            const entry = ifdOffset + 2 + i * 12;
            if (entry + 12 > segmentEnd) break;
            if (readU16(entry) === 0x0112) {
              const value = readU16(entry + 8);
              return value >= 1 && value <= 8 ? value : 1;
            }
          }
          return 1;
        }
      }

      offset += 2 + segmentLength;
    }
  } catch {
    return 1;
  }
  return 1;
}
