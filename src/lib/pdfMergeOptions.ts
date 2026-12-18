import { PDFDocument, PDFDict, PDFHexString, PDFName, PDFRef, degrees } from 'pdf-lib';

export type PageSizeFit = 'original' | 'a4' | 'letter';

const TARGET_PAGE_DIMENSIONS: Record<Exclude<PageSizeFit, 'original'>, { w: number; h: number }> = {
  a4: { w: 595.28, h: 841.89 },
  letter: { w: 612, h: 792 },
};

export interface PdfBookmarkEntry {
  title: string;
  pageIndex: number;
}

/**
 * Copies or embeds all pages from `srcDoc` into `targetDoc`, optionally normalizing each
 * page to a uniform A4 or Letter sheet size while preserving orientation and rotation.
 */
export async function appendNormalizedPages(
  targetDoc: PDFDocument,
  srcDoc: PDFDocument,
  rotationDelta = 0,
  pageSizeFit: PageSizeFit = 'original'
): Promise<number> {
  if (pageSizeFit === 'original') {
    const copiedPages = await targetDoc.copyPages(srcDoc, srcDoc.getPageIndices());
    copiedPages.forEach((page) => {
      if (rotationDelta !== 0) {
        const currentRot = page.getRotation().angle;
        page.setRotation(degrees((currentRot + rotationDelta) % 360));
      }
      targetDoc.addPage(page);
    });
    return copiedPages.length;
  }

  const base = TARGET_PAGE_DIMENSIONS[pageSizeFit];
  const srcPages = srcDoc.getPages();

  for (const srcPage of srcPages) {
    const embedded = await targetDoc.embedPage(srcPage);
    const srcW = embedded.width;
    const srcH = embedded.height;
    const totalRot = (((srcPage.getRotation().angle + rotationDelta) % 360) + 360) % 360;
    const isQuarterTurn = totalRot === 90 || totalRot === 270;
    const visW = isQuarterTurn ? srcH : srcW;
    const visH = isQuarterTurn ? srcW : srcH;

    const targetW = visW > visH ? base.h : base.w;
    const targetH = visW > visH ? base.w : base.h;
    const scale = Math.min(targetW / visW, targetH / visH);
    const sw = srcW * scale;
    const sh = srcH * scale;
    const ox = (targetW - visW * scale) / 2;
    const oy = (targetH - visH * scale) / 2;

    let drawX = ox;
    let drawY = oy;
    let rotateAngle = 0;

    if (totalRot === 90) {
      drawX = ox;
      drawY = oy + sw;
      rotateAngle = -90;
    } else if (totalRot === 180) {
      drawX = ox + sw;
      drawY = oy + sh;
      rotateAngle = 180;
    } else if (totalRot === 270) {
      drawX = ox + sh;
      drawY = oy;
      rotateAngle = 90;
    }

    const outPage = targetDoc.addPage([targetW, targetH]);
    outPage.drawPage(embedded, {
      x: drawX,
      y: drawY,
      xScale: scale,
      yScale: scale,
      rotate: degrees(rotateAngle),
    });
  }

  return srcPages.length;
}

/**
 * Writes top-level `/Outlines` PDF bookmarks pointing to each merged document's starting page.
 */
export function applyPdfOutlines(pdfDoc: PDFDocument, entries: PdfBookmarkEntry[]): void {
  const validEntries = entries.filter((e) => e.title.trim().length > 0 && e.pageIndex >= 0);
  if (validEntries.length === 0) return;

  const { context } = pdfDoc;
  const pages = pdfDoc.getPages();
  const outlinesDict = context.obj({ Type: PDFName.of('Outlines') }) as PDFDict;
  const outlinesRef = context.register(outlinesDict);

  const itemRefs: PDFRef[] = [];
  const itemDicts: PDFDict[] = [];

  for (const entry of validEntries) {
    const page = pages[entry.pageIndex];
    if (!page) continue;
    const { height } = page.getSize();
    const itemDict = context.obj({
      Title: PDFHexString.fromText(entry.title),
      Parent: outlinesRef,
      Dest: [page.ref, PDFName.of('XYZ'), null, height, null],
    }) as PDFDict;
    const itemRef = context.register(itemDict);
    itemRefs.push(itemRef);
    itemDicts.push(itemDict);
  }

  if (itemRefs.length === 0) return;

  for (let i = 0; i < itemDicts.length; i++) {
    if (i > 0) itemDicts[i].set(PDFName.of('Prev'), itemRefs[i - 1]);
    if (i < itemDicts.length - 1) itemDicts[i].set(PDFName.of('Next'), itemRefs[i + 1]);
  }

  outlinesDict.set(PDFName.of('First'), itemRefs[0]);
  outlinesDict.set(PDFName.of('Last'), itemRefs[itemRefs.length - 1]);
  outlinesDict.set(PDFName.of('Count'), context.obj(itemRefs.length));

  pdfDoc.catalog.set(PDFName.of('Outlines'), outlinesRef);
  pdfDoc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
}

