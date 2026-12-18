import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import { stripPdfMetadata } from '../../lib/pdfMetadata';
import { postError, postProgress, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export interface SplitPagesRequest {
  id: string;
  type: 'SPLIT_PAGES';
  buffer: ArrayBuffer;
  selectedPages: number[];
  mergeToOne: boolean;
  baseName: string;
  scrubMetadata?: boolean;
}

export interface SplitRangesRequest {
  id: string;
  type: 'SPLIT_RANGES';
  buffer: ArrayBuffer;
  ranges: {
    start: number;
    end: number;
    filename?: string;
  }[];
  mergeToOne: boolean;
  baseName: string;
  scrubMetadata?: boolean;
}

export type SplitWorkerRequest = SplitPagesRequest | SplitRangesRequest;

async function handleSplitPages(request: SplitPagesRequest) {
  const { id, buffer, selectedPages, mergeToOne, baseName, scrubMetadata } = request;
  const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const totalDocPages = srcDoc.getPageCount();

  const sortedPageNumbers = Array.from(new Set(selectedPages))
    .filter((p) => p >= 1 && p <= totalDocPages)
    .sort((a, b) => a - b);

  if (sortedPageNumbers.length === 0) {
    throw new Error('No valid pages selected for extraction.');
  }

  if (mergeToOne || sortedPageNumbers.length === 1) {
    postProgress(id, 1, 2, 50);
    const newDoc = await PDFDocument.create();
    const copiedPages = await newDoc.copyPages(
      srcDoc,
      sortedPageNumbers.map((p) => p - 1)
    );
    copiedPages.forEach((page) => newDoc.addPage(page));
    if (scrubMetadata) stripPdfMetadata(newDoc);
    const bytes = await newDoc.save({ useObjectStreams: true });
    const transferBuffer = toArrayBuffer(bytes);
    const filename = `${baseName}-extracted.pdf`;
    postProgress(id, 2, 2, 100);

    postSuccess(
      id,
      {
        isZip: false,
        buffer: transferBuffer,
        filename,
        size: transferBuffer.byteLength,
        files: [
          {
            name: filename,
            size: transferBuffer.byteLength,
            pages: sortedPageNumbers.join(', '),
          },
        ],
      },
      [transferBuffer]
    );
    return;
  }

  const zip = new JSZip();
  const fileSummaries: { name: string; size: number; pages: string }[] = [];
  const total = sortedPageNumbers.length;

  for (let idx = 0; idx < total; idx++) {
    const pageNum = sortedPageNumbers[idx];
    const newDoc = await PDFDocument.create();
    const [copiedPage] = await newDoc.copyPages(srcDoc, [pageNum - 1]);
    newDoc.addPage(copiedPage);
    if (scrubMetadata) stripPdfMetadata(newDoc);
    const bytes = await newDoc.save({ useObjectStreams: true });
    const filename = `${baseName}-page-${pageNum}.pdf`;
    zip.file(filename, bytes);
    fileSummaries.push({
      name: filename,
      size: bytes.byteLength,
      pages: `Page ${pageNum}`,
    });
    postProgress(id, idx + 1, total + 1, ((idx + 1) / (total + 1)) * 90);
  }

  const zipBuffer = await zip.generateAsync({ type: 'arraybuffer' });
  postProgress(id, total + 1, total + 1, 100);
  const zipName = `${baseName}-split.zip`;

  postSuccess(
    id,
    {
      isZip: true,
      buffer: zipBuffer,
      filename: zipName,
      size: zipBuffer.byteLength,
      files: fileSummaries,
    },
    [zipBuffer]
  );
}

async function handleSplitRanges(request: SplitRangesRequest) {
  const { id, buffer, ranges, mergeToOne, baseName, scrubMetadata } = request;
  const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const totalDocPages = srcDoc.getPageCount();

  const validRanges = ranges.filter(
    (r) => r.start >= 1 && r.end <= totalDocPages && r.start <= r.end
  );

  if (validRanges.length === 0) {
    throw new Error('Please specify valid page ranges.');
  }

  if (mergeToOne || validRanges.length === 1) {
    postProgress(id, 1, 2, 50);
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
    const bytes = await newDoc.save({ useObjectStreams: true });
    const transferBuffer = toArrayBuffer(bytes);
    const defaultRangeName = validRanges[0].filename || `${baseName}-extracted.pdf`;
    const filename = defaultRangeName.endsWith('.pdf')
      ? defaultRangeName
      : `${defaultRangeName}.pdf`;
    postProgress(id, 2, 2, 100);

    postSuccess(
      id,
      {
        isZip: false,
        buffer: transferBuffer,
        filename,
        size: transferBuffer.byteLength,
        files: [
          {
            name: filename,
            size: transferBuffer.byteLength,
            pages: validRanges.map((r) => `${r.start}–${r.end}`).join(', '),
          },
        ],
      },
      [transferBuffer]
    );
    return;
  }

  const zip = new JSZip();
  const usedNames = new Set<string>();
  const fileSummaries: { name: string; size: number; pages: string }[] = [];
  const total = validRanges.length;

  for (let idx = 0; idx < total; idx++) {
    const range = validRanges[idx];
    const newDoc = await PDFDocument.create();
    const indices: number[] = [];
    for (let p = range.start; p <= range.end; p++) {
      indices.push(p - 1);
    }
    const copiedPages = await newDoc.copyPages(srcDoc, indices);
    copiedPages.forEach((page) => newDoc.addPage(page));
    if (scrubMetadata) stripPdfMetadata(newDoc);
    const bytes = await newDoc.save({ useObjectStreams: true });
    const rangeFilename = (range.filename || '').trim() || `${baseName}-range-${range.start}-${range.end}`;
    const basePdfName = rangeFilename.toLowerCase().endsWith('.pdf') ? rangeFilename : `${rangeFilename}.pdf`;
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
    postProgress(id, idx + 1, total + 1, ((idx + 1) / (total + 1)) * 90);
  }

  const zipBuffer = await zip.generateAsync({ type: 'arraybuffer' });
  postProgress(id, total + 1, total + 1, 100);
  const zipName = `${baseName}-split.zip`;

  postSuccess(
    id,
    {
      isZip: true,
      buffer: zipBuffer,
      filename: zipName,
      size: zipBuffer.byteLength,
      files: fileSummaries,
    },
    [zipBuffer]
  );
}

self.addEventListener('message', async (event: MessageEvent<SplitWorkerRequest>) => {
  const request = event.data;
  if (!request || !request.id || !request.type) return;

  try {
    if (request.type === 'SPLIT_PAGES') {
      await handleSplitPages(request);
    } else if (request.type === 'SPLIT_RANGES') {
      await handleSplitRanges(request);
    }
  } catch (err: any) {
    postError(request.id, err?.message || 'Failed to split PDF in worker.');
  }
});

