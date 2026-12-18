import { PDFDocument } from 'pdf-lib';
import { stripPdfMetadata } from '../../lib/pdfMetadata';
import {
  appendNormalizedPages,
  applyPdfOutlines,
  type PageSizeFit,
  type PdfBookmarkEntry,
} from '../../lib/pdfMergeOptions';
import { postError, postProgress, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export interface MergePDFsRequest {
  id: string;
  type: 'MERGE_PDFS';
  scrubMetadata?: boolean;
  pageSizeFit?: PageSizeFit;
  autoBookmarks?: boolean;
  files: {
    id: string;
    name?: string;
    buffer: ArrayBuffer;
    rotation?: number;
  }[];
}

self.addEventListener('message', async (event: MessageEvent<MergePDFsRequest>) => {
  const request = event.data;
  if (!request || !request.id || request.type !== 'MERGE_PDFS') return;

  try {
    const {
      id,
      files,
      scrubMetadata,
      pageSizeFit = 'original',
      autoBookmarks = false,
    } = request;
    if (!files || files.length === 0) {
      throw new Error('No files provided for merging.');
    }

    const mergedDoc = await PDFDocument.create();
    const bookmarks: PdfBookmarkEntry[] = [];
    let totalPages = 0;
    const total = files.length;

    for (let i = 0; i < total; i++) {
      const item = files[i];
      const doc = await PDFDocument.load(item.buffer, { ignoreEncryption: true });
      const startPageIndex = totalPages;
      const addedCount = await appendNormalizedPages(
        mergedDoc,
        doc,
        item.rotation || 0,
        pageSizeFit
      );
      if (autoBookmarks && addedCount > 0) {
        const cleanTitle = (item.name || `Document ${i + 1}`).replace(/\.pdf$/i, '');
        bookmarks.push({ title: cleanTitle, pageIndex: startPageIndex });
      }
      totalPages += addedCount;
      postProgress(id, i + 1, total, ((i + 1) / total) * 90);
    }

    if (scrubMetadata) {
      stripPdfMetadata(mergedDoc);
    }

    if (autoBookmarks && bookmarks.length > 0) {
      applyPdfOutlines(mergedDoc, bookmarks);
    }

    const mergedBytes = await mergedDoc.save({ useObjectStreams: true });
    const transferBuffer = toArrayBuffer(mergedBytes);
    postProgress(id, total, total, 100);

    postSuccess(
      id,
      {
        buffer: transferBuffer,
        pageCount: totalPages,
        size: transferBuffer.byteLength,
      },
      [transferBuffer]
    );
  } catch (err: any) {
    postError(request.id, err?.message || 'Failed to merge PDFs in worker.');
  }
});

