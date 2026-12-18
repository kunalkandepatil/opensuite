import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createWorkerClient } from '../shared/workerProtocol';
import type { FlattenPDFRequest, FlattenedPagePayload } from './flatten.worker';

if (typeof window !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

const flattenWorkerClient = createWorkerClient<FlattenPDFRequest>(
  () => new Worker(new URL('./flatten.worker.ts', import.meta.url), { type: 'module' }),
  'FlattenPDFWorker'
);

export function terminateFlattenWorker(): void {
  flattenWorkerClient.terminate();
}

export type FlattenMode = 'forms' | 'rasterize';
export type FlattenQuality = 'standard' | 'high';

export interface FlattenOptions {
  mode: FlattenMode;
  quality?: FlattenQuality;
  scrubMetadata?: boolean;
}

export interface PDFWorkerFlattenResult {
  blob: Blob;
  url: string;
  size: number;
  pageCount: number;
  flattenedFields: number;
}

export async function flattenPDFWorker(
  file: File,
  options: FlattenOptions,
  onProgress?: (percent: number, message?: string) => void
): Promise<PDFWorkerFlattenResult> {
  const buffer = await file.arrayBuffer();
  const id = `flatten_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  if (options.mode === 'forms') {
    onProgress?.(30, 'Flattening forms & annotations...');
    const res = await flattenWorkerClient.send<{
      buffer: ArrayBuffer;
      pageCount: number;
      flattenedFields: number;
    }>(
      {
        id,
        type: 'FLATTEN_PDF',
        buffer,
        mode: 'forms',
        scrubMetadata: options.scrubMetadata ?? true,
      },
      [buffer],
      (pct) => onProgress?.(pct, 'Flattening document...')
    );

    const blob = new Blob([res.buffer], { type: 'application/pdf' });
    return {
      blob,
      url: URL.createObjectURL(blob),
      size: blob.size,
      pageCount: res.pageCount,
      flattenedFields: res.flattenedFields,
    };
  }

  // Full page rasterization
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer.slice(0)) });
  const pdfDoc = await loadingTask.promise;

  try {
    const totalPages = pdfDoc.numPages;
    const dpi = options.quality === 'high' ? 240 : 150;
    const maxCanvasDim = options.quality === 'high' ? 3200 : 2048;
    const jpegQuality = options.quality === 'high' ? 0.94 : 0.9;

    const payloads: FlattenedPagePayload[] = [];
    const transferList: Transferable[] = [];

    for (let i = 0; i < totalPages; i++) {
      onProgress?.(
        Math.round(((i + 1) / Math.max(1, totalPages)) * 60),
        `Flattening page ${i + 1} of ${totalPages}...`
      );

      const page = await pdfDoc.getPage(i + 1);
      const unscaledViewport = page.getViewport({ scale: 1 });
      const rawScale = dpi / 72;
      const maxDim = Math.max(unscaledViewport.width, unscaledViewport.height);
      const scale = maxDim * rawScale > maxCanvasDim ? maxCanvasDim / maxDim : rawScale;
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      try {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error(`Failed to initialize 2D context for page ${i + 1}.`);

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport }).promise;

        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Failed to encode flattened page.'))),
            'image/jpeg',
            jpegQuality
          );
        });

        const imgBuf = await blob.arrayBuffer();
        payloads.push({
          pageIndex: i,
          imageBuffer: imgBuf,
          imageMime: 'image/jpeg',
          widthPt: unscaledViewport.width,
          heightPt: unscaledViewport.height,
        });
        transferList.push(imgBuf);
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    }

    onProgress?.(65, 'Building flattened PDF...');

    const res = await flattenWorkerClient.send<{
      buffer: ArrayBuffer;
      pageCount: number;
      flattenedFields: number;
    }>(
      {
        id,
        type: 'FLATTEN_PDF',
        buffer: new ArrayBuffer(0),
        mode: 'rasterize',
        rasterizedPages: payloads,
        scrubMetadata: options.scrubMetadata ?? true,
      },
      transferList,
      (pct) => onProgress?.(Math.min(100, Math.round(65 + pct * 0.35)), 'Finalizing PDF...')
    );

    const outBlob = new Blob([res.buffer], { type: 'application/pdf' });
    return {
      blob: outBlob,
      url: URL.createObjectURL(outBlob),
      size: outBlob.size,
      pageCount: res.pageCount,
      flattenedFields: res.flattenedFields,
    };
  } finally {
    await pdfDoc.destroy().catch(() => {});
    await loadingTask.destroy().catch(() => {});
  }
}
