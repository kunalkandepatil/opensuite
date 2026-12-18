import { PDFDocument } from 'pdf-lib';
import { stripPdfMetadata } from '../../lib/pdfMetadata';
import { compressPDFWithQpdfBytes } from '../../lib/qpdf';
import { postError, postProgress, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export interface RedactedPagePayload {
  pageIndex: number; // 0-based
  imageBuffer: ArrayBuffer; // High-DPI JPEG or PNG with redaction boxes burned in
  imageMime: 'image/png' | 'image/jpeg';
  widthPt: number;
  heightPt: number;
}

export interface RedactPDFRequest {
  id: string;
  type: 'REDACT_PDF';
  buffer: ArrayBuffer;
  redactedPages: RedactedPagePayload[];
  scrubMetadata?: boolean;
}

self.onmessage = async (event: MessageEvent<RedactPDFRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'REDACT_PDF') return;

  const { id, buffer, redactedPages, scrubMetadata = true } = req;

  try {
    postProgress(id, 0, 100, 5);

    const originalDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const pageCount = originalDoc.getPageCount();
    const newDoc = await PDFDocument.create();

    const redactedMap = new Map<number, RedactedPagePayload>();
    for (const p of redactedPages) {
      redactedMap.set(p.pageIndex, p);
    }

    const totalSteps = pageCount;
    for (let i = 0; i < pageCount; i++) {
      const payload = redactedMap.get(i);

      if (payload) {
        // Redacted page: add a clean canvas page with burned pixels
        // Physically replaces all previous /Contents, /Annots, /XObject, fonts
        const img =
          payload.imageMime === 'image/jpeg'
            ? await newDoc.embedJpg(payload.imageBuffer)
            : await newDoc.embedPng(payload.imageBuffer);

        const newPage = newDoc.addPage([payload.widthPt, payload.heightPt]);
        newPage.drawImage(img, {
          x: 0,
          y: 0,
          width: payload.widthPt,
          height: payload.heightPt,
        });
      } else {
        // Unredacted page: preserve lossless vector fidelity
        const [copiedPage] = await newDoc.copyPages(originalDoc, [i]);
        newDoc.addPage(copiedPage);
      }

      const pct = Math.round(5 + ((i + 1) / totalSteps) * 75);
      postProgress(id, i + 1, totalSteps, pct);
    }

    if (scrubMetadata) {
      stripPdfMetadata(newDoc, { stripBookmarks: false, stripAnnotations: false });
    }

    postProgress(id, totalSteps, totalSteps, 85);

    let savedBytes = await newDoc.save({
      useObjectStreams: true,
      updateFieldAppearances: false,
    });

    postProgress(id, totalSteps, totalSteps, 90);

    // Optional lossless compression pass (guarded against non-fatal QPDF errors)
    try {
      const qpdfCompressed = await compressPDFWithQpdfBytes(savedBytes, {
        compressionLevel: 9,
        objectStreams: 'generate',
      });
      if (qpdfCompressed && qpdfCompressed.byteLength > 0 && qpdfCompressed.byteLength < savedBytes.byteLength) {
        savedBytes = qpdfCompressed;
      }
    } catch (compressErr) {
      console.warn('QPDF compression skipped for redact:', compressErr);
    }

    postProgress(id, totalSteps, totalSteps, 100);

    const outBuffer = toArrayBuffer(savedBytes);
    postSuccess(id, outBuffer, [outBuffer]);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to redact PDF.';
    postError(id, message);
  }
};

