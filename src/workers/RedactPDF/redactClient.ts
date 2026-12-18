import type * as pdfjsLib from 'pdfjs-dist';
import { createWorkerClient } from '../shared/workerProtocol';
import type { RedactPDFRequest, RedactedPagePayload } from './redact.worker';

export interface RedactionRect {
  id: string;
  pageIndex: number; // 0-based
  xPct: number; // 0 to 1
  yPct: number; // 0 to 1
  widthPct: number; // 0 to 1
  heightPct: number; // 0 to 1
  fillColor?: string; // default '#000000'
}

export interface RedactOptions {
  redactions: RedactionRect[];
  scrubMetadata?: boolean;
}

export interface PDFWorkerRedactResult {
  blob: Blob;
  url: string;
  size: number;
  pageCount: number;
  buffer: ArrayBuffer;
}

const redactWorkerClient = createWorkerClient<RedactPDFRequest>(
  () => new Worker(new URL('./redact.worker.ts', import.meta.url), { type: 'module' }),
  'Redact Worker'
);

export const terminateRedactWorker = redactWorkerClient.terminate;

/**
 * Rasterizes only the pages marked for redaction at 300 DPI, burns solid
 * boxes (and optional labels) directly into the pixel buffer so the underlying
 * data is permanently destroyed, and transfers the baked images to the worker.
 */
export async function redactPDF(
  file: File,
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  options: RedactOptions,
  onProgress?: (progress: { percent: number; message?: string }) => void
): Promise<PDFWorkerRedactResult> {
  const { redactions, scrubMetadata = true } = options;

  const byPage = new Map<number, RedactionRect[]>();
  for (const r of redactions) {
    const list = byPage.get(r.pageIndex) || [];
    list.push(r);
    byPage.set(r.pageIndex, list);
  }

  const redactedPageIndices = Array.from(byPage.keys()).sort((a, b) => a - b);
  const totalToBake = redactedPageIndices.length;
  const redactedPagePayloads: RedactedPagePayload[] = [];

  for (let idx = 0; idx < totalToBake; idx++) {
    const pageIndex = redactedPageIndices[idx];
    const pageRedactions = byPage.get(pageIndex) || [];

    onProgress?.({
      percent: Math.round((idx / Math.max(1, totalToBake)) * 40),
      message: `Burning redactions into page ${pageIndex + 1}...`,
    });

    const page = await pdfDoc.getPage(pageIndex + 1);
    const unscaledViewport = page.getViewport({ scale: 1 });

    // 300 DPI scale: 300 / 72 ≈ 4.1667 (clamped to prevent browser memory exhaustion on gigantic poster pages)
    const rawScale = 300 / 72;
    const maxDim = Math.max(unscaledViewport.width, unscaledViewport.height);
    const scale = maxDim * rawScale > 4096 ? 4096 / maxDim : rawScale;

    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);

    let imageBuffer: ArrayBuffer;
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: false });

      if (!ctx) {
        throw new Error(`Failed to create 2D canvas context for page ${pageIndex + 1}.`);
      }

      await page.render({ canvasContext: ctx, viewport }).promise;

      // Permanently overwrite pixels in the redaction regions
      for (const r of pageRedactions) {
        const rx = r.xPct * canvas.width;
        const ry = r.yPct * canvas.height;
        const rw = r.widthPct * canvas.width;
        const rh = r.heightPct * canvas.height;

        ctx.fillStyle = r.fillColor || '#000000';
        ctx.fillRect(rx, ry, rw, rh);
      }

      // Convert to high-quality JPEG (quality 0.94) to eliminate any compression noise while saving space
      const imageBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => {
            if (b) resolve(b);
            else reject(new Error('Failed to encode redacted page image.'));
          },
          'image/jpeg',
          0.94
        );
      });

      imageBuffer = await imageBlob.arrayBuffer();
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }

    redactedPagePayloads.push({
      pageIndex,
      imageBuffer,
      imageMime: 'image/jpeg',
      widthPt: unscaledViewport.width,
      heightPt: unscaledViewport.height,
    });
  }

  onProgress?.({ percent: 45, message: 'Processing PDF...' });

  const fileBuffer = await file.arrayBuffer();
  const requestId = `redact_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

  const resultBuffer = await redactWorkerClient.send<ArrayBuffer>(
    {
      id: requestId,
      type: 'REDACT_PDF',
      buffer: fileBuffer,
      redactedPages: redactedPagePayloads,
      scrubMetadata,
    },
    [fileBuffer, ...redactedPagePayloads.map((p) => p.imageBuffer)],
    (percent: number) => {
      onProgress?.({
        percent: Math.min(100, Math.round(45 + percent * 0.55)),
        message: 'Finalizing document...',
      });
    }
  );

  const outBlob = new Blob([resultBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(outBlob);

  return {
    blob: outBlob,
    url,
    size: outBlob.size,
    pageCount: pdfDoc.numPages,
    buffer: resultBuffer,
  };
}

