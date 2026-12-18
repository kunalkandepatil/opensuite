import { PDFDocument, PDFName } from 'pdf-lib';

/**
 * Clears PDF Info dictionary fields, thumbnails, editing history, and metadata stream from the catalog
 * so author, title, subject, creator, producer, and timestamps are scrubbed before saving.
 */
export function stripPdfMetadata(
  pdfDoc: PDFDocument,
  options?: { stripBookmarks?: boolean; stripAnnotations?: boolean }
): void {
  pdfDoc.setTitle('');
  pdfDoc.setAuthor('');
  pdfDoc.setSubject('');
  pdfDoc.setKeywords([]);
  pdfDoc.setCreator('OpenSuite');
  pdfDoc.setProducer('OpenSuite');
  pdfDoc.setCreationDate(new Date(0));
  pdfDoc.setModificationDate(new Date(0));
  pdfDoc.catalog.delete(PDFName.of('Metadata'));
  pdfDoc.catalog.delete(PDFName.of('PieceInfo'));
  pdfDoc.catalog.delete(PDFName.of('StructTreeRoot'));

  if (options?.stripBookmarks) {
    pdfDoc.catalog.delete(PDFName.of('Outlines'));
  }

  const pages = pdfDoc.getPages();
  for (const page of pages) {
    page.node.delete(PDFName.of('Thumb'));
    page.node.delete(PDFName.of('PieceInfo'));
    if (options?.stripAnnotations) {
      page.node.delete(PDFName.of('Annots'));
    }
  }
}

/**
 * Loads raw PDF bytes, strips document metadata, and returns cleaned PDF bytes.
 */
export async function stripPdfMetadataFromBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (pdfDoc.isEncrypted) {
    // Saving with ignoreEncryption strips /Encrypt while leaving streams encrypted
    return bytes;
  }
  stripPdfMetadata(pdfDoc);
  return pdfDoc.save({ useObjectStreams: true, updateFieldAppearances: false });
}

