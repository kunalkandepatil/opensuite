import { PDFDocument } from 'pdf-lib';
import { stripPdfMetadata } from '../../lib/pdfMetadata';
import { postError, postProgress, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export interface CropBoxPct {
  xPct: number; // 0..1 from visual left
  yPct: number; // 0..1 from visual top
  widthPct: number; // 0..1
  heightPct: number; // 0..1
}

export interface CropPDFRequest {
  id: string;
  type: 'CROP_PDF';
  buffer: ArrayBuffer;
  // Map of 0-based pageIndex -> visual crop box; if a page is not in the map, it stays uncropped.
  pageCrops: Record<number, CropBoxPct>;
  scrubMetadata?: boolean;
}

self.onmessage = async (event: MessageEvent<CropPDFRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'CROP_PDF') return;

  const { id, buffer, pageCrops, scrubMetadata = true } = req;

  try {
    postProgress(id, 0, 100, 10);

    const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
    const pages = pdfDoc.getPages();
    const total = pages.length;

    for (let i = 0; i < total; i++) {
      const crop = pageCrops[i];
      if (crop && crop.widthPct > 0.01 && crop.heightPct > 0.01) {
        const page = pages[i];
        const baseBox = page.getCropBox() || page.getMediaBox();
        const boxX = baseBox.x;
        const boxY = baseBox.y;
        const boxW = baseBox.width;
        const boxH = baseBox.height;

        const rot = ((page.getRotation().angle % 360) + 360) % 360;
        const xPct = Math.max(0, Math.min(1, crop.xPct));
        const yPct = Math.max(0, Math.min(1, crop.yPct));
        const wPct = Math.max(0.01, Math.min(1 - xPct, crop.widthPct));
        const hPct = Math.max(0.01, Math.min(1 - yPct, crop.heightPct));

        let newX = boxX;
        let newY = boxY;
        let newW = boxW;
        let newH = boxH;

        if (rot === 90) {
          newX = boxX + yPct * boxW;
          newY = boxY + xPct * boxH;
          newW = hPct * boxW;
          newH = wPct * boxH;
        } else if (rot === 180) {
          newX = boxX + (1 - xPct - wPct) * boxW;
          newY = boxY + yPct * boxH;
          newW = wPct * boxW;
          newH = hPct * boxH;
        } else if (rot === 270) {
          newX = boxX + (1 - yPct - hPct) * boxW;
          newY = boxY + (1 - xPct - wPct) * boxH;
          newW = hPct * boxW;
          newH = wPct * boxH;
        } else {
          newX = boxX + xPct * boxW;
          newY = boxY + (1 - yPct - hPct) * boxH;
          newW = wPct * boxW;
          newH = hPct * boxH;
        }

        page.setCropBox(newX, newY, newW, newH);
        page.setMediaBox(newX, newY, newW, newH);
      }

      if (i % 5 === 0 || i === total - 1) {
        postProgress(id, i + 1, total, Math.round(10 + ((i + 1) / Math.max(1, total)) * 75));
      }
    }

    if (scrubMetadata) {
      stripPdfMetadata(pdfDoc, { stripBookmarks: false, stripAnnotations: false });
    }

    const bytes = await pdfDoc.save({ useObjectStreams: true, updateFieldAppearances: false });
    postProgress(id, total, total, 100);

    const outBuffer = toArrayBuffer(bytes);
    postSuccess(id, { buffer: outBuffer, pageCount: total }, [outBuffer]);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to crop PDF.';
    postError(id, message);
  }
};
