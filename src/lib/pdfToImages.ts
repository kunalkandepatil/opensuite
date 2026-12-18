import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import JSZip from 'jszip';
import { convertPdfToImagesWorker } from '../workers/PdfToImages/pdfToImagesClient';

if (typeof window !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export type PdfImageFormat = 'png' | 'jpeg';

export interface PdfToImagesOptions {
  format: PdfImageFormat;
  /** Target resolution in dots per inch (page points are 1/72 inch). */
  dpi: number;
  /** JPEG quality 0..1 (ignored for PNG). */
  jpegQuality?: number;
  /** Base name without extension, used for image and ZIP filenames. */
  baseName?: string;
}

export interface PdfToImageFileInfo {
  name: string;
  size: number;
  page: number;
}

export interface PdfToImagesResult {
  isZip: boolean;
  blob: Blob;
  url: string;
  size: number;
  filename: string;
  pageNumbers: number[];
  files: PdfToImageFileInfo[];
}

export type PdfToImagesProgress = (percent: number, current: number, total: number) => void;

function normalizeBaseName(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/\.(zip|png|jpe?g)$/i, '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '');
  return cleaned || fallback;
}

function canvasToBlob(canvas: HTMLCanvasElement, format: PdfImageFormat, jpegQuality: number): Promise<Blob> {
  const mime = format === 'png' ? 'image/png' : 'image/jpeg';
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error(`Failed to encode page as ${format.toUpperCase()}.`));
      }
    }, mime, jpegQuality);
  });
}

/**
 * Renders the given PDF pages (1-indexed) to PNG/JPEG images at the requested DPI.
 * A single page downloads as one image file; multiple pages are bundled into a ZIP.
 * Pages are rendered sequentially and canvases released after each page so memory
 * stays bounded on large documents.
 */
async function convertPdfToImagesMainThread(
  file: File,
  pageNumbers: number[],
  options: PdfToImagesOptions,
  onProgress?: PdfToImagesProgress
): Promise<PdfToImagesResult> {
  const pages = Array.from(new Set(pageNumbers)).filter((p) => Number.isInteger(p) && p >= 1).sort((a, b) => a - b);
  if (pages.length === 0) {
    throw new Error('Please select at least one page to convert.');
  }

  const format = options.format;
  const extension = format === 'png' ? 'png' : 'jpg';
  const mimeType = format === 'png' ? 'image/png' : 'image/jpeg';
  const jpegQuality = Math.min(1, Math.max(0, options.jpegQuality ?? 0.9));
  const scale = Math.max(0.5, options.dpi / 72);
  const fallbackBase = file.name.replace(/\.[^/.]+$/, '') || 'document';
  const baseName = normalizeBaseName(options.baseName, fallbackBase);

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  const doc = await loadingTask.promise;

  try {
    const totalPages = doc.numPages;
    const validPages = pages.filter((p) => p <= totalPages);
    if (validPages.length === 0) {
      throw new Error('No valid pages selected for conversion.');
    }

    const padWidth = Math.max(1, String(totalPages).length);
    const rendered: { name: string; page: number; blob: Blob }[] = [];

    for (let i = 0; i < validPages.length; i++) {
      const pageNumber = validPages[i];
      const page = await doc.getPage(pageNumber);
      const canvas = document.createElement('canvas');

      try {
        const viewport = page.getViewport({ scale });
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) {
          throw new Error('Canvas is not available in this browser.');
        }

        // White backdrop so transparent page content shows as a printed page.
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport }).promise;
        const blob = await canvasToBlob(canvas, format, jpegQuality);
        const name = `${baseName}-page-${String(pageNumber).padStart(padWidth, '0')}.${extension}`;
        rendered.push({ name, page: pageNumber, blob });
      } catch (err) {
        throw new Error(
          err instanceof Error && err.message.includes('Failed to render page')
            ? err.message
            : `Failed to render page ${pageNumber} as an image.`
        );
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }

      onProgress?.(Math.round(((i + 1) / validPages.length) * 80), i + 1, validPages.length);
    }

    const files: PdfToImageFileInfo[] = rendered.map((r) => ({ name: r.name, size: r.blob.size, page: r.page }));

    if (rendered.length === 1) {
      const [only] = rendered;
      const blob = new Blob([only.blob], { type: mimeType });
      onProgress?.(100, 1, 1);
      return {
        isZip: false,
        blob,
        url: URL.createObjectURL(blob),
        size: blob.size,
        filename: only.name,
        pageNumbers: validPages,
        files,
      };
    }

    const zip = new JSZip();
    for (const entry of rendered) {
      zip.file(entry.name, entry.blob);
    }
    const zipBlob = await zip.generateAsync({ type: 'blob' }, (metadata) => {
      onProgress?.(80 + Math.round(metadata.percent * 0.2), validPages.length, validPages.length);
    });
    const filename = `${baseName}-images.zip`;

    return {
      isZip: true,
      blob: zipBlob,
      url: URL.createObjectURL(zipBlob),
      size: zipBlob.size,
      filename,
      pageNumbers: validPages,
      files,
    };
  } finally {
    await doc.destroy().catch(() => {});
    await loadingTask.destroy().catch(() => {});
  }
}

/**
 * Convert PDF pages to images, preferring a Web Worker (pdf.js + OffscreenCanvas)
 * so rendering/encoding never blocks the UI thread. Falls back to the main-thread
 * implementation when workers or OffscreenCanvas are unavailable, or if the
 * worker fails unexpectedly.
 */
export async function convertPdfToImages(
  file: File,
  pageNumbers: number[],
  options: PdfToImagesOptions,
  onProgress?: PdfToImagesProgress
): Promise<PdfToImagesResult> {
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try {
      return await convertPdfToImagesWorker(file, pageNumbers, options, onProgress);
    } catch (err) {
      console.warn('PDF to images worker failed, falling back to main thread:', err);
    }
  }
  return convertPdfToImagesMainThread(file, pageNumbers, options, onProgress);
}
