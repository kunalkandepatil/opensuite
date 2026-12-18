import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { stripPdfMetadata } from './pdfMetadata';
import { splitPagesWorker, splitRangesWorker } from '../workers/SplitPDF/splitClient';
import {
  compressPDFWorker,
  probeCompressBoundsWorker,
  type CompressSizeBounds,
} from '../workers/CompressPDF/compressClient';

export type { CompressSizeBounds };

function isUserOrValidationError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('No valid pages') ||
    msg.includes('Please specify valid page ranges') ||
    msg.includes('WRONG_PASSWORD') ||
    msg.includes('NOT_ENCRYPTED') ||
    msg.includes('No pages')
  );
}

if (typeof window !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export { formatBytes } from './formatBytes';

export interface PDFFileInfo {
  id: string;
  file: File;
  name: string;
  size: number;
  pageCount: number;
  previewUrl?: string;
  rotation?: number;
  isLocked?: boolean;
  originalIndex?: number;
}

function thumbnailViewport(page: pdfjsLib.PDFPageProxy, scale: number, maxEdge = 512) {
  const { width, height } = page.getViewport({ scale: 1 });
  return page.getViewport({ scale: Math.min(scale, maxEdge / Math.max(width, height)) });
}

export async function inspectPDF(file: File, preview = true): Promise<{ pageCount: number; previewUrl?: string; isEncrypted: boolean }> {
  if (!file || file.size === 0) {
    throw new Error(`Could not open "${file?.name || 'PDF'}". The file is empty or corrupted.`);
  }

  const arrayBuffer = await file.arrayBuffer();
  let pageCount = 0;
  let isEncrypted = false;
  let previewUrl: string | undefined;

  try {
    const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
    pageCount = pdfDoc.getPageCount();
    isEncrypted = pdfDoc.isEncrypted;
  } catch (pdfLibErr) {
    // Some encrypted PDFs with encrypted object streams fail in pdf-lib; check via pdf.js
    let probeTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    let probeDoc: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']> | null = null;
    try {
      probeTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
      probeDoc = await probeTask.promise;
    } catch (pdfJsErr: any) {
      if (pdfJsErr?.name === 'PasswordException') {
        return { pageCount: 0, previewUrl: undefined, isEncrypted: true };
      }
    } finally {
      await probeDoc?.destroy().catch(() => {});
      await probeTask?.destroy().catch(() => {});
    }
    console.error('Error inspecting PDF:', pdfLibErr);
    throw new Error(`Could not open "${file.name}". The file appears to be corrupted or is not a valid PDF.`);
  }

  if (pageCount <= 0) {
    throw new Error(`Could not open "${file.name}". The PDF contains no readable pages.`);
  }

  // Page grids and full viewers render their own previews.
  if (!preview || isEncrypted) return { pageCount, isEncrypted };

  let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
  let doc: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']> | null = null;
  try {
    loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
    doc = await loadingTask.promise;

    if (doc.numPages <= 0) {
      throw new Error(`Could not open "${file.name}". The PDF contains no readable pages.`);
    }

    try {
      const page = await doc.getPage(1);
      const viewport = thumbnailViewport(page, 0.35);
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        await page.render({ canvasContext: ctx, viewport }).promise;
        previewUrl = canvas.toDataURL('image/jpeg', 0.8);
      }
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    } catch (renderErr) {
      console.warn('Thumbnail generation skipped for file:', file.name, renderErr);
    }
  } catch (pdfJsErr: any) {
    if (pdfJsErr?.name === 'PasswordException') {
      isEncrypted = true;
    } else {
      console.error('Error opening PDF with pdf.js:', pdfJsErr);
      throw new Error(`Could not open "${file.name}". The file appears to be corrupted or cannot be opened.`);
    }
  } finally {
    await doc?.destroy().catch(() => {});
    await loadingTask?.destroy().catch(() => {});
  }

  return { pageCount, previewUrl, isEncrypted };
}

/**
 * Render thumbnails for all pages of a PDF file with concurrency limit to preserve 60fps.
 */
export async function renderAllPageThumbnails(
  file: File,
  onPageRendered?: (pageIndex: number, dataUrl: string) => void,
  maxPages?: number,
  isStale?: () => boolean,
  maxEdge?: number
): Promise<string[]> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  try {
    const doc = await loadingTask.promise;
    const total = maxPages ? Math.min(doc.numPages, maxPages) : doc.numPages;
    const results: string[] = new Array(total).fill('');

    const chunkSize = 3;
    for (let i = 1; i <= total; i += chunkSize) {
      if (isStale?.()) break;
      const batch = [];
      for (let j = i; j < i + chunkSize && j <= total; j++) {
        batch.push(
          (async (pageNumber: number) => {
            let page: pdfjsLib.PDFPageProxy | undefined;
            const canvas = document.createElement('canvas');
            try {
              page = await doc.getPage(pageNumber);
              if (isStale?.()) return;
              const viewport = thumbnailViewport(page, 0.4, maxEdge);
              canvas.width = viewport.width;
              canvas.height = viewport.height;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                await page.render({ canvasContext: ctx, viewport }).promise;
                if (isStale?.()) return;
                const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
                results[pageNumber - 1] = dataUrl;
                onPageRendered?.(pageNumber - 1, dataUrl);
              }
            } catch (e) {
              console.error(`Failed to render page ${pageNumber}`, e);
            } finally {
              canvas.width = canvas.height = 0;
              page?.cleanup();
            }
          })(j)
        );
      }
      await Promise.all(batch);
    }

    return results;
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

/**
 * Split PDF into selected pages (dispatched to Web Worker, fallback to main thread)
 */
export async function splitPDFByPages(
  file: File,
  pageNumbers: number[], // 1-indexed
  mergeToOne: boolean,
  outputBaseName = 'document',
  onProgress?: (progress: number) => void,
  scrubMetadata = false
): Promise<{
  isZip: boolean;
  blob: Blob;
  url: string;
  size: number;
  filename: string;
  files: { name: string; size: number; pages: string }[];
}> {
  if (typeof Worker !== 'undefined') {
    try {
      return await splitPagesWorker(file, pageNumbers, mergeToOne, outputBaseName, onProgress, scrubMetadata);
    } catch (workerErr) {
      if (isUserOrValidationError(workerErr)) throw workerErr;
      console.warn('Worker split failed, falling back to main thread:', workerErr);
    }
  }

  const buffer = await file.arrayBuffer();
  const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });

  const sortedPageNumbers = Array.from(new Set(pageNumbers))
    .filter((p) => p >= 1 && p <= srcDoc.getPageCount())
    .sort((a, b) => a - b);

  if (sortedPageNumbers.length === 0) {
    throw new Error('No valid pages selected for extraction.');
  }

  if (mergeToOne || sortedPageNumbers.length === 1) {
    const newDoc = await PDFDocument.create();
    const copiedPages = await newDoc.copyPages(
      srcDoc,
      sortedPageNumbers.map((p) => p - 1)
    );
    copiedPages.forEach((page) => newDoc.addPage(page));
    if (scrubMetadata) stripPdfMetadata(newDoc);
    const bytes = await newDoc.save();
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const filename = `${outputBaseName}-extracted.pdf`;

    return {
      isZip: false,
      blob,
      url,
      size: blob.size,
      filename,
      files: [
        {
          name: filename,
          size: blob.size,
          pages: sortedPageNumbers.join(', '),
        },
      ],
    };
  }

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const fileSummaries: { name: string; size: number; pages: string }[] = [];

  for (const pageNum of sortedPageNumbers) {
    const newDoc = await PDFDocument.create();
    const [copiedPage] = await newDoc.copyPages(srcDoc, [pageNum - 1]);
    newDoc.addPage(copiedPage);
    if (scrubMetadata) stripPdfMetadata(newDoc);
    const bytes = await newDoc.save();
    const filename = `${outputBaseName}-page-${pageNum}.pdf`;
    zip.file(filename, bytes);
    fileSummaries.push({
      name: filename,
      size: bytes.byteLength,
      pages: `Page ${pageNum}`,
    });
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(zipBlob);
  const zipName = `${outputBaseName}-split.zip`;

  return {
    isZip: true,
    blob: zipBlob,
    url,
    size: zipBlob.size,
    filename: zipName,
    files: fileSummaries,
  };
}

/**
 * Split PDF into ranges (dispatched to Web Worker, fallback to main thread)
 */
export async function splitPDFByRanges(
  file: File,
  ranges: { start: number; end: number; filename: string }[],
  mergeToOne: boolean,
  outputBaseName = 'document',
  onProgress?: (progress: number) => void,
  scrubMetadata = false
): Promise<{
  isZip: boolean;
  blob: Blob;
  url: string;
  size: number;
  filename: string;
  files: { name: string; size: number; pages: string }[];
}> {
  if (typeof Worker !== 'undefined') {
    try {
      return await splitRangesWorker(file, ranges, mergeToOne, outputBaseName, onProgress, scrubMetadata);
    } catch (workerErr) {
      if (isUserOrValidationError(workerErr)) throw workerErr;
      console.warn('Worker split ranges failed, falling back to main thread:', workerErr);
    }
  }

  const buffer = await file.arrayBuffer();
  const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const total = srcDoc.getPageCount();

  const validRanges = ranges.filter(
    (r) => r.start >= 1 && r.end <= total && r.start <= r.end
  );

  if (validRanges.length === 0) {
    throw new Error('Please specify valid page ranges.');
  }

  if (mergeToOne || validRanges.length === 1) {
    const newDoc = await PDFDocument.create();
    const pageIndicesToCopy: number[] = [];

    validRanges.forEach((range) => {
      for (let p = range.start; p <= range.end; p++) {
        pageIndicesToCopy.push(p - 1);
      }
    });

    const copiedPages = await newDoc.copyPages(srcDoc, pageIndicesToCopy);
    copiedPages.forEach((page) => newDoc.addPage(page));
    if (scrubMetadata) stripPdfMetadata(newDoc);
    const bytes = await newDoc.save();
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const fallbackRangeName = (validRanges[0].filename || '').trim() || `${outputBaseName}-extracted.pdf`;
    const filename = fallbackRangeName.toLowerCase().endsWith('.pdf')
      ? fallbackRangeName
      : `${fallbackRangeName}.pdf`;

    return {
      isZip: false,
      blob,
      url,
      size: blob.size,
      filename,
      files: [
        {
          name: filename,
          size: blob.size,
          pages: validRanges.map((r) => `${r.start}–${r.end}`).join(', '),
        },
      ],
    };
  }

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const usedNames = new Set<string>();
  const fileSummaries: { name: string; size: number; pages: string }[] = [];

  for (const range of validRanges) {
    const newDoc = await PDFDocument.create();
    const indices: number[] = [];
    for (let p = range.start; p <= range.end; p++) {
      indices.push(p - 1);
    }
    const copiedPages = await newDoc.copyPages(srcDoc, indices);
    copiedPages.forEach((page) => newDoc.addPage(page));
    if (scrubMetadata) stripPdfMetadata(newDoc);
    const bytes = await newDoc.save();
    const rawName = (range.filename || '').trim() || `${outputBaseName}-range-${range.start}-${range.end}`;
    const basePdfName = rawName.toLowerCase().endsWith('.pdf') ? rawName : `${rawName}.pdf`;
    let filename = basePdfName;
    let suffix = 2;
    while (usedNames.has(filename.toLowerCase())) {
      const stem = basePdfName.replace(/\.pdf$/i, '');
      filename = `${stem} (${suffix++}).pdf`;
    }
    usedNames.add(filename.toLowerCase());
    zip.file(filename, bytes);
    fileSummaries.push({
      name: filename,
      size: bytes.byteLength,
      pages: `Pages ${range.start}–${range.end}`,
    });
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(zipBlob);
  const zipName = `${outputBaseName}-split.zip`;

  return {
    isZip: true,
    blob: zipBlob,
    url,
    size: zipBlob.size,
    filename: zipName,
    files: fileSummaries,
  };
}

/**
 * Fast synchronous lower/upper bound estimate for target compression before the worker probe completes.
 */
export function estimateCompressBoundsSync(
  fileSize: number,
  pageCount: number
): CompressSizeBounds {
  const safePages = Math.max(1, pageCount);
  const heuristicMin = Math.ceil((800 + safePages * 10 * 1024) / 1024) * 1024;
  const floorCap = Math.min(fileSize, Math.max(Math.min(fileSize, 4096), heuristicMin));
  return {
    minBytes: Math.min(fileSize, Math.round(fileSize * 0.85), floorCap),
    maxBytes: fileSize,
    structuralBytes: Math.round(fileSize * 0.9),
  };
}

/**
 * Measure the realistic minimum and maximum target sizes for a specific PDF.
 */
export async function probeCompressBounds(
  file: File,
  pageCount: number,
  scrubMetadata = false
): Promise<CompressSizeBounds> {
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try {
      return await probeCompressBoundsWorker(file, scrubMetadata);
    } catch {
    }
  }
  return estimateCompressBoundsSync(file.size, pageCount);
}

/**
 * Smart PDF compression
 * Extreme: targets up towards 85-95% reduction while maintaining crisp original document appearance.
 * Balanced: optimal balance of size (~50-65% reduction) and crisp fidelity.
 * Low: light compression (~20-30% reduction) preserving vector streams where possible.
 */
export async function compressPDF(
  file: File,
  level: 'low' | 'balanced' | 'extreme' = 'balanced',
  onProgress?: (progress: number) => void,
  scrubMetadata = false,
  targetSizeBytes?: number
): Promise<{ blob: Blob; url: string; originalSize: number; compressedSize: number }> {
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try {
      return await compressPDFWorker(file, level, onProgress, scrubMetadata, targetSizeBytes);
    } catch (workerErr) {
      if (isUserOrValidationError(workerErr)) throw workerErr;
      console.warn('Worker compress failed, falling back to main thread:', workerErr);
    }
  }

  const originalSize = file.size;
  const buffer = await file.arrayBuffer();

  let effectiveLevel = level;
  if (targetSizeBytes && targetSizeBytes > 0) {
    if (targetSizeBytes >= originalSize * 0.9) {
      effectiveLevel = 'low';
    } else if (targetSizeBytes >= originalSize * 0.6) {
      effectiveLevel = 'balanced';
    } else {
      effectiveLevel = 'extreme';
    }
  }

  const { optimizePdfLossless } = await import('./pdfCompress');
  const finalBytes = await optimizePdfLossless(buffer, effectiveLevel, scrubMetadata, onProgress, targetSizeBytes);

  const blob = new Blob([finalBytes], { type: 'application/pdf' });
  onProgress?.(100);

  return {
    blob,
    url: URL.createObjectURL(blob),
    originalSize,
    compressedSize: blob.size,
  };
}

