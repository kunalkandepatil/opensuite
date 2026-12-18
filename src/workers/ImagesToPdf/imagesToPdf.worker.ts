import { PDFDocument } from 'pdf-lib';
import { stripPdfMetadata } from '../../lib/pdfMetadata';
import {
  getImageDrawRect,
  getJpegOrientation,
  normalizePdfBaseName,
  type ImagePageFit,
} from '../../lib/imagePdfCore';
import { postError, postProgress, postSuccess } from '../shared/workerHelpers';

export interface ImagesToPdfWorkerFile {
  name: string;
  mime: string;
  size: number;
  buffer: ArrayBuffer;
  /** User rotation in degrees (0 | 90 | 180 | 270), clockwise. */
  rotation?: number;
}

export interface ImagesToPdfWorkerRequest {
  id: string;
  type: 'IMAGES_TO_PDF';
  files: ImagesToPdfWorkerFile[];
  pageFit: ImagePageFit;
  jpegQuality: number;
  baseName?: string;
  scrubMetadata?: boolean;
}

export interface ImagesToPdfWorkerPayload {
  blob: Blob;
  filename: string;
  pageCount: number;
  files: { name: string; size: number; width: number; height: number }[];
}

async function decodeBitmap(bytes: Uint8Array, mime: string): Promise<ImageBitmap> {
  const blob = new Blob([bytes], { type: mime });
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    return createImageBitmap(blob);
  }
}

/** Re-encodes a bitmap to JPEG through a canvas, applying `rotation` degrees. */
async function reencodeAsJpeg(
  bitmap: ImageBitmap,
  rotation: number,
  jpegQuality: number
): Promise<Uint8Array> {
  const swap = rotation % 180 !== 0;
  const canvas = new OffscreenCanvas(
    swap ? bitmap.height : bitmap.width,
    swap ? bitmap.width : bitmap.height
  );
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available in this worker.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: jpegQuality });
  return new Uint8Array(await blob.arrayBuffer());
}

self.addEventListener('message', async (event: MessageEvent<ImagesToPdfWorkerRequest>) => {
  const request = event.data;
  if (!request || !request.id || request.type !== 'IMAGES_TO_PDF') return;

  const { id } = request;

  try {
    if (!request.files || request.files.length === 0) {
      throw new Error('Please add at least one image.');
    }

    const pageFit = request.pageFit;
    const jpegQuality = Math.min(1, Math.max(0, request.jpegQuality));
    const firstName = request.files[0].name.replace(/\.[^/.]+$/, '') || 'images';
    const baseName = normalizePdfBaseName(request.baseName, firstName);

    const doc = await PDFDocument.create();
    const fileMeta: ImagesToPdfWorkerPayload['files'] = [];

    for (let i = 0; i < request.files.length; i++) {
      const input = request.files[i];
      const bytes = new Uint8Array(input.buffer);
      let bitmap: ImageBitmap | null = null;

      try {
        bitmap = await decodeBitmap(bytes, input.mime);
        const orientation = input.mime === 'image/jpeg' ? getJpegOrientation(bytes) : 1;
        const rotation = ((input.rotation ?? 0) % 360 + 360) % 360;
        const swapDimensions = rotation % 180 !== 0;
        const effectiveWidth = swapDimensions ? bitmap.height : bitmap.width;
        const effectiveHeight = swapDimensions ? bitmap.width : bitmap.height;

        let embedded;
        if (rotation === 0 && orientation === 1 && input.mime === 'image/jpeg') {
          embedded = await doc.embedJpg(bytes);
        } else if (rotation === 0 && orientation === 1 && input.mime === 'image/png') {
          embedded = await doc.embedPng(bytes);
        } else {
          // WebP/GIF/EXIF-rotated/user-rotated: re-encode through a canvas
          // (white background so transparency flattens onto the page) as JPEG.
          embedded = await doc.embedJpg(await reencodeAsJpeg(bitmap, rotation, jpegQuality));
        }

        const rect = getImageDrawRect(pageFit, effectiveWidth, effectiveHeight);
        const page = doc.addPage([rect.pageWidth, rect.pageHeight]);
        page.drawImage(embedded, { x: rect.x, y: rect.y, width: rect.width, height: rect.height });

        fileMeta.push({
          name: input.name,
          size: input.size,
          width: effectiveWidth,
          height: effectiveHeight,
        });
      } catch (err) {
        throw new Error(
          `Failed to convert "${input.name}". The image may use a format this browser cannot read (HEIC photos are not supported in most browsers).`
        );
      } finally {
        bitmap?.close();
      }

      postProgress(id, i + 1, request.files.length, ((i + 1) / request.files.length) * 100);
    }

    if (request.scrubMetadata) {
      stripPdfMetadata(doc);
    } else {
      doc.setTitle(baseName);
    }

    const bytes = await doc.save({ useObjectStreams: true });
    const blob = new Blob([bytes], { type: 'application/pdf' });

    postSuccess<ImagesToPdfWorkerPayload>(id, {
      blob,
      filename: `${baseName}.pdf`,
      pageCount: fileMeta.length,
      files: fileMeta,
    });
  } catch (err: any) {
    postError(id, err?.message || 'Failed to convert images to PDF in worker.');
  }
});
