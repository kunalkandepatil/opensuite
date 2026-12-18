import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import JSZip from 'jszip';
import { postError, postProgress, postSuccess } from '../shared/workerHelpers';

export interface PdfToImagesWorkerRequest {
  id: string;
  type: 'PDF_TO_IMAGES';
  buffer: ArrayBuffer;
  fileName: string;
  pageNumbers: number[];
  format: 'png' | 'jpeg';
  dpi: number;
  jpegQuality: number;
  baseName?: string;
}

export interface PdfToImagesWorkerPayload {
  blob: Blob;
  isZip: boolean;
  filename: string;
  pageNumbers: number[];
  files: { name: string; size: number; page: number }[];
}

// pdf.js runs its own inner worker for parsing; point it at the bundled asset.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function normalizeBaseName(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/\.(zip|png|jpe?g)$/i, '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '');
  return cleaned || fallback;
}

self.addEventListener('message', async (event: MessageEvent<PdfToImagesWorkerRequest>) => {
  const request = event.data;
  if (!request || !request.id || request.type !== 'PDF_TO_IMAGES') return;

  const { id } = request;

  try {
    const pages = Array.from(new Set(request.pageNumbers))
      .filter((p) => Number.isInteger(p) && p >= 1)
      .sort((a, b) => a - b);
    if (pages.length === 0) {
      throw new Error('Please select at least one page to convert.');
    }

    const format = request.format;
    const extension = format === 'png' ? 'png' : 'jpg';
    const mimeType = format === 'png' ? 'image/png' : 'image/jpeg';
    const jpegQuality = Math.min(1, Math.max(0, request.jpegQuality));
    const scale = Math.max(0.5, request.dpi / 72);
    const fallbackBase = request.fileName.replace(/\.[^/.]+$/, '') || 'document';
    const baseName = normalizeBaseName(request.baseName, fallbackBase);

    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(request.buffer) });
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
        const canvas = new OffscreenCanvas(1, 1);

        try {
          const viewport = page.getViewport({ scale });
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          const ctx = canvas.getContext('2d', { alpha: false }) as unknown as CanvasRenderingContext2D | null;
          if (!ctx) {
            throw new Error('Canvas is not available in this worker.');
          }

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          await page.render({ canvasContext: ctx, viewport }).promise;
          const blob = await canvas.convertToBlob({ type: mimeType, quality: jpegQuality });
          const name = `${baseName}-page-${String(pageNumber).padStart(padWidth, '0')}.${extension}`;
          rendered.push({ name, page: pageNumber, blob });
        } catch (err) {
          throw new Error(`Failed to render page ${pageNumber} as an image.`);
        } finally {
          page.cleanup();
        }

        postProgress(id, i + 1, validPages.length, ((i + 1) / validPages.length) * 80);
      }

      const files = rendered.map((r) => ({ name: r.name, size: r.blob.size, page: r.page }));

      if (rendered.length === 1) {
        const [only] = rendered;
        const blob = new Blob([only.blob], { type: mimeType });
        postProgress(id, 1, 1, 100);
        postSuccess<PdfToImagesWorkerPayload>(id, {
          blob,
          isZip: false,
          filename: only.name,
          pageNumbers: validPages,
          files,
        });
        return;
      }

      const zip = new JSZip();
      for (const entry of rendered) {
        zip.file(entry.name, entry.blob);
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' }, (metadata) => {
        postProgress(id, validPages.length, validPages.length, 80 + metadata.percent * 0.2);
      });

      postSuccess<PdfToImagesWorkerPayload>(id, {
        blob: zipBlob,
        isZip: true,
        filename: `${baseName}-images.zip`,
        pageNumbers: validPages,
        files,
      });
    } finally {
      await doc.destroy().catch(() => {});
      await loadingTask.destroy().catch(() => {});
    }
  } catch (err: any) {
    postError(id, err?.message || 'Failed to convert PDF to images in worker.');
  }
});
