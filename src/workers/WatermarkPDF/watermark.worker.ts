import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { stripPdfMetadata } from '../../lib/pdfMetadata';
import { postError, postProgress, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export type WatermarkPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center-left'
  | 'center'
  | 'center-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'
  | 'tile';

export type WatermarkFontFamily = 'helvetica' | 'times' | 'courier';

export interface WatermarkPDFRequest {
  id: string;
  type: 'WATERMARK_PDF';
  buffer: ArrayBuffer;
  mode: 'text' | 'image';
  text?: string;
  font?: WatermarkFontFamily;
  fontSize?: number;
  color?: string;
  imageBuffer?: ArrayBuffer;
  imageMime?: 'image/png' | 'image/jpeg';
  imageScale?: number; // percentage of page width (10 - 90)
  opacity: number; // 0.05 - 1
  rotation: number; // degrees (-180 to 180, clockwise visually)
  position: WatermarkPosition;
  targetPages?: number[]; // 0-based page indices; undefined/empty = all pages
  scrubMetadata?: boolean;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return { r: 0.7, g: 0.23, b: 0.23 };
  }
  return {
    r: parseInt(full.slice(0, 2), 16) / 255,
    g: parseInt(full.slice(2, 4), 16) / 255,
    b: parseInt(full.slice(4, 6), 16) / 255,
  };
}

function getTargetCenter(
  position: Exclude<WatermarkPosition, 'tile'>,
  pageWidth: number,
  pageHeight: number,
  itemWidth: number,
  itemHeight: number,
  margin: number
): { cx: number; cy: number } {
  const halfW = Math.min(itemWidth / 2, pageWidth / 2 - margin);
  const halfH = Math.min(itemHeight / 2, pageHeight / 2 - margin);

  let cx = pageWidth / 2;
  if (position.endsWith('left')) {
    cx = margin + halfW;
  } else if (position.endsWith('right')) {
    cx = pageWidth - margin - halfW;
  }

  let cy = pageHeight / 2;
  if (position.startsWith('top')) {
    cy = pageHeight - margin - halfH;
  } else if (position.startsWith('bottom')) {
    cy = margin + halfH;
  }

  return { cx, cy };
}

/**
 * pdf-lib rotates around the bottom-left origin (x, y). Offset (x, y) so the
 * bounding box center lands cleanly on (cx, cy) regardless of rotation angle.
 */
function centeredOriginForRotation(
  cx: number,
  cy: number,
  width: number,
  height: number,
  pdfAngleDeg: number
): { x: number; y: number } {
  const rad = (pdfAngleDeg * Math.PI) / 180;
  const dx = width / 2;
  const dy = height / 2;
  const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
  return { x: cx - rx, y: cy - ry };
}

function visualCenterToPageCenter(
  visCx: number,
  visCy: number,
  pageWidth: number,
  pageHeight: number,
  pageRot: number
): { cx: number; cy: number } {
  const normRot = ((pageRot % 360) + 360) % 360;
  if (normRot === 90) {
    return { cx: pageWidth - visCy, cy: visCx };
  } else if (normRot === 180) {
    return { cx: pageWidth - visCx, cy: pageHeight - visCy };
  } else if (normRot === 270) {
    return { cx: visCy, cy: pageHeight - visCx };
  }
  return { cx: visCx, cy: visCy };
}

self.addEventListener('message', async (event: MessageEvent<WatermarkPDFRequest>) => {
  const request = event.data;
  if (!request || !request.id || request.type !== 'WATERMARK_PDF') return;

  try {
    const {
      id,
      buffer,
      mode,
      text = 'CONFIDENTIAL',
      font = 'helvetica',
      fontSize = 42,
      color = '#B23A3A',
      imageBuffer,
      imageMime = 'image/png',
      imageScale = 35,
      opacity,
      rotation,
      position,
      targetPages,
      scrubMetadata,
    } = request;

    postProgress(id, 0, 100, 10);
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const pageCount = doc.getPageCount();

    const targetSet =
      targetPages && targetPages.length > 0 ? new Set(targetPages) : null;

    // UI rotation matches CSS clockwise deg; pdf-lib degrees() rotates counter-clockwise.
    const pdfAngle = -rotation;
    const clampedOpacity = Math.min(1, Math.max(0.05, opacity));

    let embeddedFont = null;
    if (mode === 'text') {
      const fontMap: Record<WatermarkFontFamily, StandardFonts> = {
        helvetica: StandardFonts.HelveticaBold,
        times: StandardFonts.TimesRomanBold,
        courier: StandardFonts.CourierBold,
      };
      embeddedFont = await doc.embedFont(fontMap[font] || StandardFonts.HelveticaBold);
    }

    let embeddedImage = null;
    if (mode === 'image' && imageBuffer) {
      embeddedImage =
        imageMime === 'image/jpeg'
          ? await doc.embedJpg(imageBuffer)
          : await doc.embedPng(imageBuffer);
    }

    if (mode === 'text' && !text.trim()) {
      throw new Error('Watermark text cannot be empty.');
    }
    if (mode === 'text' && embeddedFont) {
      try {
        embeddedFont.encodeText(text);
      } catch {
        throw new Error(
          'Watermark text contains unsupported characters. Please use standard Latin characters or an image watermark.'
        );
      }
    }
    if (mode === 'image' && !embeddedImage) {
      throw new Error('Please choose a PNG, JPG, or WebP watermark image.');
    }

    const { r, g, b } = hexToRgb(color);
    const pdfColor = rgb(r, g, b);

    postProgress(id, 0, pageCount, 20);

    for (let i = 0; i < pageCount; i++) {
      if (!targetSet || targetSet.has(i)) {
        const page = doc.getPage(i);
        const { width: pageWidth, height: pageHeight } = page.getSize();
        const pageRot = ((page.getRotation().angle % 360) + 360) % 360;
        const isQuarterTurn = pageRot === 90 || pageRot === 270;
        const visWidth = isQuarterTurn ? pageHeight : pageWidth;
        const visHeight = isQuarterTurn ? pageWidth : pageHeight;
        const effectivePdfAngle = pdfAngle + pageRot;
        const margin = Math.max(24, Math.min(visWidth, visHeight) * 0.06);

        if (mode === 'text' && embeddedFont) {
          const textWidth = embeddedFont.widthOfTextAtSize(text, fontSize);
          const textHeight = embeddedFont.heightAtSize(fontSize, { descender: false });

          if (position === 'tile') {
            const stepX = Math.max(textWidth + 64, visWidth * 0.38);
            const stepY = Math.max(textHeight + 72, visHeight * 0.24);
            let row = 0;
            for (let vcy = stepY * 0.5; vcy < visHeight + stepY * 0.5; vcy += stepY) {
              const offsetX = row % 2 === 1 ? stepX * 0.5 : 0;
              for (let vcx = stepX * 0.35 - offsetX; vcx < visWidth + stepX * 0.5; vcx += stepX) {
                const { cx, cy } = visualCenterToPageCenter(vcx, vcy, pageWidth, pageHeight, pageRot);
                const { x, y } = centeredOriginForRotation(
                  cx,
                  cy,
                  textWidth,
                  textHeight,
                  effectivePdfAngle
                );
                page.drawText(text, {
                  x,
                  y,
                  size: fontSize,
                  font: embeddedFont,
                  color: pdfColor,
                  opacity: clampedOpacity,
                  rotate: degrees(effectivePdfAngle),
                });
              }
              row++;
            }
          } else {
            const { cx: vcx, cy: vcy } = getTargetCenter(
              position,
              visWidth,
              visHeight,
              textWidth,
              textHeight,
              margin
            );
            const { cx, cy } = visualCenterToPageCenter(vcx, vcy, pageWidth, pageHeight, pageRot);
            const { x, y } = centeredOriginForRotation(
              cx,
              cy,
              textWidth,
              textHeight,
              effectivePdfAngle
            );
            page.drawText(text, {
              x,
              y,
              size: fontSize,
              font: embeddedFont,
              color: pdfColor,
              opacity: clampedOpacity,
              rotate: degrees(effectivePdfAngle),
            });
          }
        } else if (mode === 'image' && embeddedImage) {
          const targetW = visWidth * (Math.min(90, Math.max(10, imageScale)) / 100);
          const aspect = embeddedImage.height / Math.max(1, embeddedImage.width);
          const drawW = targetW;
          const drawH = targetW * aspect;

          if (position === 'tile') {
            const tileW = Math.min(drawW, visWidth * 0.28);
            const tileH = tileW * aspect;
            const stepX = Math.max(tileW + 48, visWidth * 0.36);
            const stepY = Math.max(tileH + 48, visHeight * 0.28);
            let row = 0;
            for (let vcy = stepY * 0.5; vcy < visHeight + stepY * 0.5; vcy += stepY) {
              const offsetX = row % 2 === 1 ? stepX * 0.5 : 0;
              for (let vcx = stepX * 0.4 - offsetX; vcx < visWidth + stepX * 0.5; vcx += stepX) {
                const { cx, cy } = visualCenterToPageCenter(vcx, vcy, pageWidth, pageHeight, pageRot);
                const { x, y } = centeredOriginForRotation(cx, cy, tileW, tileH, effectivePdfAngle);
                page.drawImage(embeddedImage, {
                  x,
                  y,
                  width: tileW,
                  height: tileH,
                  opacity: clampedOpacity,
                  rotate: degrees(effectivePdfAngle),
                });
              }
              row++;
            }
          } else {
            const { cx: vcx, cy: vcy } = getTargetCenter(
              position,
              visWidth,
              visHeight,
              drawW,
              drawH,
              margin
            );
            const { cx, cy } = visualCenterToPageCenter(vcx, vcy, pageWidth, pageHeight, pageRot);
            const { x, y } = centeredOriginForRotation(cx, cy, drawW, drawH, effectivePdfAngle);
            page.drawImage(embeddedImage, {
              x,
              y,
              width: drawW,
              height: drawH,
              opacity: clampedOpacity,
              rotate: degrees(effectivePdfAngle),
            });
          }
        }
      }

      if (i % 5 === 0 || i === pageCount - 1) {
        postProgress(id, i + 1, pageCount, 20 + ((i + 1) / pageCount) * 70);
      }
    }

    if (scrubMetadata) {
      stripPdfMetadata(doc);
    }

    const outBytes = await doc.save({ useObjectStreams: true });
    const transferBuffer = toArrayBuffer(outBytes);
    postProgress(id, pageCount, pageCount, 100);

    postSuccess(
      id,
      {
        buffer: transferBuffer,
        pageCount,
        size: transferBuffer.byteLength,
      },
      [transferBuffer]
    );
  } catch (err: any) {
    postError(request.id, err?.message || 'Failed to apply watermark in worker.');
  }
});

