import { PDFDocument, PDFName } from 'pdf-lib';
import { stripPdfMetadata } from '../../lib/pdfMetadata';
import { compressPDFWithQpdfBytes } from '../../lib/qpdf';
import { postError, postProgress, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export interface FlattenedPagePayload {
  pageIndex: number;
  imageBuffer: ArrayBuffer;
  imageMime: 'image/jpeg' | 'image/png';
  widthPt: number;
  heightPt: number;
}

export interface FlattenPDFRequest {
  id: string;
  type: 'FLATTEN_PDF';
  buffer: ArrayBuffer;
  mode: 'forms' | 'rasterize';
  rasterizedPages?: FlattenedPagePayload[];
  scrubMetadata?: boolean;
}

self.onmessage = async (event: MessageEvent<FlattenPDFRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'FLATTEN_PDF') return;

  const { id, buffer, mode, rasterizedPages = [], scrubMetadata = true } = req;

  try {
    postProgress(id, 0, 100, 10);

    if (mode === 'rasterize') {
      const newDoc = await PDFDocument.create();
      const total = rasterizedPages.length;

      for (let i = 0; i < total; i++) {
        const p = rasterizedPages[i];
        const img =
          p.imageMime === 'image/jpeg'
            ? await newDoc.embedJpg(p.imageBuffer)
            : await newDoc.embedPng(p.imageBuffer);
        const page = newDoc.addPage([p.widthPt, p.heightPt]);
        page.drawImage(img, { x: 0, y: 0, width: p.widthPt, height: p.heightPt });

        postProgress(id, i + 1, total, Math.round(10 + ((i + 1) / Math.max(1, total)) * 75));
      }

      if (scrubMetadata) {
        stripPdfMetadata(newDoc, { stripBookmarks: false, stripAnnotations: false });
      }

      let savedBytes = await newDoc.save({ useObjectStreams: true, updateFieldAppearances: false });
      try {
        const qpdfCompressed = await compressPDFWithQpdfBytes(savedBytes, {
          compressionLevel: 9,
          objectStreams: 'generate',
        });
        if (qpdfCompressed && qpdfCompressed.byteLength > 0 && qpdfCompressed.byteLength < savedBytes.byteLength) {
          savedBytes = qpdfCompressed;
        }
      } catch {
        // ignore optional compression errors
      }

      postProgress(id, total, total, 100);
      const outBuffer = toArrayBuffer(savedBytes);
      postSuccess(id, { buffer: outBuffer, pageCount: total, flattenedFields: 0 }, [outBuffer]);
      return;
    }

    // Vector form & annotation flattening
    const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
    const pageCount = pdfDoc.getPageCount();
    let flattenedFields = 0;

    postProgress(id, 1, 3, 35);

    try {
      const form = pdfDoc.getForm();
      const fields = form.getFields();
      flattenedFields = fields.length;
      if (flattenedFields > 0) {
        form.flatten({ updateFieldAppearances: true });
      }
    } catch (formErr) {
      console.warn('Form flatten fallback:', formErr);
    }

    // Remove remaining interactive annotations (comments, links, widgets) on pages
    for (const page of pdfDoc.getPages()) {
      page.node.delete(PDFName.of('Annots'));
    }

    if (scrubMetadata) {
      stripPdfMetadata(pdfDoc, { stripBookmarks: false, stripAnnotations: true });
    }

    postProgress(id, 2, 3, 80);

    const bytes = await pdfDoc.save({ useObjectStreams: true, updateFieldAppearances: false });
    postProgress(id, 3, 3, 100);

    const outBuffer = toArrayBuffer(bytes);
    postSuccess(id, { buffer: outBuffer, pageCount, flattenedFields }, [outBuffer]);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to flatten PDF.';
    postError(id, message);
  }
};
