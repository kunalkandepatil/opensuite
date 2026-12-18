import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib';
import { stripPdfMetadata } from './pdfMetadata';
import { compressPDFWithQpdfBytes } from './qpdf';

interface ImageRecompressConfig {
  quality: number;
  maxDimension: number;
  minBytes: number;
}

const IMAGE_CONFIG: Record<'low' | 'balanced' | 'extreme', ImageRecompressConfig> = {
  low: { quality: 0.88, maxDimension: 3200, minBytes: 25 * 1024 },
  balanced: { quality: 0.78, maxDimension: 2200, minBytes: 12 * 1024 },
  extreme: { quality: 0.55, maxDimension: 1500, minBytes: 4 * 1024 },
};

async function inflateZlib(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    writer.write(new Uint8Array(data));
    writer.close();
    const out = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(out);
  } catch {
    return null;
  }
}

function unfilterPngRows(raw: Uint8Array, width: number, height: number, channels: number): Uint8Array | null {
  const rowBytes = width * channels;
  const stride = rowBytes + 1;
  if (raw.length < stride * height) return null;
  const out = new Uint8Array(width * height * channels);

  for (let y = 0; y < height; y++) {
    const srcOff = y * stride;
    const dstOff = y * rowBytes;
    const filter = raw[srcOff];

    for (let x = 0; x < rowBytes; x++) {
      const byte = raw[srcOff + 1 + x];
      const a = x >= channels ? out[dstOff + x - channels] : 0;
      const b = y > 0 ? out[dstOff - rowBytes + x] : 0;
      const c = y > 0 && x >= channels ? out[dstOff - rowBytes + x - channels] : 0;

      let recon = byte;
      if (filter === 1) {
        recon = (byte + a) & 0xff;
      } else if (filter === 2) {
        recon = (byte + b) & 0xff;
      } else if (filter === 3) {
        recon = (byte + ((a + b) >> 1)) & 0xff;
      } else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        recon = (byte + pr) & 0xff;
      }
      out[dstOff + x] = recon;
    }
  }
  return out;
}

function getNumericDictValue(dict: PDFDict, key: string): number | null {
  const val = dict.get(PDFName.of(key));
  return val instanceof PDFNumber ? val.asNumber() : null;
}

function isSupportedColorSpace(dict: PDFDict, pdfDoc: PDFDocument): 'rgb' | 'gray' | null {
  const cs = dict.lookup(PDFName.of('ColorSpace'));
  if (cs === PDFName.of('DeviceRGB')) return 'rgb';
  if (cs === PDFName.of('DeviceGray')) return 'gray';
  if (cs instanceof PDFArray && cs.size() >= 2 && cs.get(0) === PDFName.of('ICCBased')) {
    const iccStream = pdfDoc.context.lookup(cs.get(1));
    if (iccStream instanceof PDFRawStream) {
      const n = getNumericDictValue(iccStream.dict, 'N');
      if (n === 3) return 'rgb';
      if (n === 1) return 'gray';
    }
  }
  return null;
}

interface EncodedImage {
  bytes: Uint8Array;
  width: number;
  height: number;
  grayBits?: 1 | 4;
}

// Sample the full page before resizing. Paper scans need more pixels for fine strokes.
function looksLikeDocument(source: ImageBitmap | ImageData): boolean {
  const size = 128;
  const ctx = new OffscreenCanvas(size, size).getContext('2d');
  if (!ctx) return true;
  const raw = source instanceof ImageData;
  if (!raw) ctx.drawImage(source, 0, 0, size, size);
  const pixels = raw ? source.data : ctx.getImageData(0, 0, size, size).data;
  let paper = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const pos = raw
        ? Math.floor(y * source.height / size) * source.width + Math.floor(x * source.width / size)
        : y * size + x;
      const i = pos * 4;
      if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) >= 215) paper++;
    }
  }
  return paper > size * size * 0.48;
}

// Pack monochrome text without JPEG ringing. Keep antialiasing and pale ink
// as gray levels, and use one bit only for strictly black-and-white pixels.
async function packGrayScan({ width, height, data: pixels }: ImageData, binaryOnly = false): Promise<EncodedImage | null> {
  if (typeof CompressionStream === 'undefined') return null;
  let binary = true;
  for (let i = 0; i < pixels.length; i += 4) {
    const v = pixels[i];
    if (v !== pixels[i + 1] || v !== pixels[i + 2]) return null;
    if (v !== 0 && v !== 255) {
      if (binaryOnly) return null;
      binary = false;
    }
  }
  const grayBits = binary ? 1 : 4;
  const stride = Math.ceil(width * grayBits / 8);
  const packed = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = pixels[(y * width + x) * 4];
      // Round to the nearest shade so near-white JPEG noise stays white.
      const sample = binary ? v >>> 7 : Math.round(v / 17);
      const bit = x * grayBits;
      packed[y * stride + (bit >>> 3)] |= sample << (8 - grayBits - (bit & 7));
    }
  }
  const stream = new Blob([packed]).stream().pipeThrough(new CompressionStream('deflate'));
  return { bytes: new Uint8Array(await new Response(stream).arrayBuffer()), width, height, grayBits };
}

async function recompressImage(
  source: ImageBitmap | ImageData,
  origWidth: number,
  origHeight: number,
  allowDownscale: boolean,
  config: ImageRecompressConfig
): Promise<EncodedImage | null> {
  if (typeof OffscreenCanvas === 'undefined') return null;

  const scan = config === IMAGE_CONFIG.extreme && looksLikeDocument(source);
  if (scan && source instanceof ImageData) {
    // Preserve every original pixel in black-and-white line art before resizing.
    const binary = await packGrayScan(source, true);
    if (binary) return binary;
  }
  const maxDimension = scan ? 2100 : config.maxDimension;
  let targetW = origWidth;
  let targetH = origHeight;
  const longest = Math.max(origWidth, origHeight);
  if (allowDownscale && longest > maxDimension) {
    const scale = maxDimension / longest;
    targetW = Math.max(1, Math.round(origWidth * scale));
    targetH = Math.max(1, Math.round(origHeight * scale));
  }

  const canvas = new OffscreenCanvas(targetW, targetH);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.imageSmoothingQuality = 'high';
  if (source instanceof ImageData && targetW === origWidth && targetH === origHeight) {
    ctx.putImageData(source, 0, 0);
  } else if (source instanceof ImageData) {
    const srcCanvas = new OffscreenCanvas(origWidth, origHeight);
    const srcCtx = srcCanvas.getContext('2d');
    if (!srcCtx) return null;
    srcCtx.putImageData(source, 0, 0);
    ctx.drawImage(srcCanvas, 0, 0, targetW, targetH);
    srcCanvas.width = 0;
  } else {
    ctx.drawImage(source, 0, 0, targetW, targetH);
  }

  const gray = scan && targetW * targetH <= 6_000_000
    ? await packGrayScan(ctx.getImageData(0, 0, targetW, targetH))
    : null;
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: scan ? 0.72 : config.quality });
  canvas.width = 0;
  if (gray && gray.bytes.length <= blob.size) return gray;
  if (blob.type !== 'image/jpeg') return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { bytes, width: targetW, height: targetH };
}

/**
 * Recompresses large embedded raster images inside the PDF while keeping vector text,
 * fonts, paths, and layout 100% sharp.
 */
async function recompressPdfImages(
  pdfDoc: PDFDocument,
  level: 'low' | 'balanced' | 'extreme'
): Promise<void> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return;
  const config = IMAGE_CONFIG[level];

  const imageEntries: Array<[PDFRef, PDFRawStream]> = [];
  const masks = new Set<PDFRef>();
  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
      // Soft masks hold opacity data, not photo content.
      const mask = obj.dict.get(PDFName.of('SMask'));
      if (mask instanceof PDFRef) masks.add(mask);
      if (obj.contents.byteLength >= config.minBytes) {
        imageEntries.push([ref, obj]);
      }
    }
  }

  for (const [ref, stream] of imageEntries) {
    if (masks.has(ref)) continue;
    try {
      const dict = stream.dict;
      if (dict.get(PDFName.of('ImageMask'))) continue;
      if (dict.get(PDFName.of('Decode'))) continue;

      const width = getNumericDictValue(dict, 'Width');
      const height = getNumericDictValue(dict, 'Height');
      if (!width || !height || width < 32 || height < 32) continue;

      const hasMask = Boolean(dict.get(PDFName.of('SMask')) || dict.get(PDFName.of('Mask')));
      const allowDownscale = !hasMask;
      if (dict.lookup(PDFName.of('Mask')) instanceof PDFArray) continue;
      const filters = dict.lookup(PDFName.of('Filter'));
      const filter = filters instanceof PDFArray && filters.size() === 1 ? filters.lookup(0) : filters;

      let encoded: EncodedImage | null = null;

      if (filter === PDFName.of('DCTDecode')) {
        const cs = isSupportedColorSpace(dict, pdfDoc);
        if (!cs) continue;
        const bitmap = await createImageBitmap(new Blob([new Uint8Array(stream.contents)], { type: 'image/jpeg' }));
        try {
          encoded = await recompressImage(bitmap, bitmap.width, bitmap.height, allowDownscale, config);
        } finally {
          bitmap.close();
        }
      } else if (filter === PDFName.of('FlateDecode') || !filter) {
        const bpc = getNumericDictValue(dict, 'BitsPerComponent') ?? 8;
        if (bpc !== 8) continue;
        const cs = isSupportedColorSpace(dict, pdfDoc);
        if (!cs) continue;

        const channels = cs === 'rgb' ? 3 : 1;
        let raw = filter ? await inflateZlib(stream.contents) : stream.contents;
        if (!raw) continue;

        const params = dict.lookup(PDFName.of('DecodeParms'));
        const decodeParms = params instanceof PDFArray ? params.lookup(0) : params;
        if (decodeParms instanceof PDFDict) {
          const predictor = getNumericDictValue(decodeParms, 'Predictor') ?? 1;
          if (predictor >= 10 && predictor <= 15) {
            raw = unfilterPngRows(raw, width, height, channels);
            if (!raw) continue;
          } else if (predictor > 1) {
            continue;
          }
        }

        if (raw.length < width * height * channels) continue;
        const rgba = new Uint8ClampedArray(width * height * 4);
        if (channels === 3) {
          for (let i = 0, p = 0; i < width * height; i++, p += 3) {
            const o = i * 4;
            rgba[o] = raw[p];
            rgba[o + 1] = raw[p + 1];
            rgba[o + 2] = raw[p + 2];
            rgba[o + 3] = 255;
          }
        } else {
          for (let i = 0; i < width * height; i++) {
            const o = i * 4;
            const g = raw[i];
            rgba[o] = g;
            rgba[o + 1] = g;
            rgba[o + 2] = g;
            rgba[o + 3] = 255;
          }
        }

        encoded = await recompressImage(new ImageData(rgba, width, height), width, height, allowDownscale, config);
      }

      if (!encoded || encoded.bytes.byteLength >= stream.contents.byteLength * 0.9) continue;

      const newDict = pdfDoc.context.obj({
        Type: 'XObject',
        Subtype: 'Image',
        Width: encoded.width,
        Height: encoded.height,
        ColorSpace: encoded.grayBits ? 'DeviceGray' : 'DeviceRGB',
        BitsPerComponent: encoded.grayBits ?? 8,
        Filter: encoded.grayBits ? 'FlateDecode' : 'DCTDecode',
        Length: encoded.bytes.byteLength,
      });

      const smask = dict.get(PDFName.of('SMask'));
      if (smask) newDict.set(PDFName.of('SMask'), smask);
      const mask = dict.get(PDFName.of('Mask'));
      if (mask) newDict.set(PDFName.of('Mask'), mask);

      pdfDoc.context.assign(ref, PDFRawStream.of(newDict, encoded.bytes));
    } catch {
      // Skip any image that fails to decode or re-encode
    }
  }
}

function fnv1aHash(bytes: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function getStreamDictSignature(dict: PDFDict): string {
  const entries = dict
    .entries()
    .filter(([key]) => key !== PDFName.of('Length'))
    .map(([key, val]) => `${key.asString()}=${val.toString()}`)
    .sort();
  return entries.join('|');
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Deduplicates identical PDFRawStream objects (fonts, images, ICC profiles, XObjects)
 * in-place without altering visual output.
 */
function deduplicatePdfStreams(pdfDoc: PDFDocument): void {
  const buckets = new Map<string, Array<{ ref: PDFRef; stream: PDFRawStream; sig: string }>>();
  const remap = new Map<PDFRef, PDFRef>();

  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const sig = getStreamDictSignature(obj.dict);
    const key = `${obj.contents.length}:${fnv1aHash(obj.contents)}:${sig}`;
    const bucket = buckets.get(key);

    if (!bucket) {
      buckets.set(key, [{ ref, stream: obj, sig }]);
      continue;
    }

    const match = bucket.find(
      (entry) => entry.sig === sig && bytesEqual(entry.stream.contents, obj.contents)
    );
    if (match) {
      remap.set(ref, match.ref);
    } else {
      bucket.push({ ref, stream: obj, sig });
    }
  }

  if (remap.size === 0) return;

  const replaceRefsInDict = (dict: PDFDict) => {
    for (const [key, val] of dict.entries()) {
      if (val instanceof PDFRef) {
        const target = remap.get(val);
        if (target) dict.set(key, target);
      } else if (val instanceof PDFDict) {
        replaceRefsInDict(val);
      } else if (val instanceof PDFArray) {
        replaceRefsInArray(val);
      }
    }
  };

  const replaceRefsInArray = (arr: PDFArray) => {
    for (let i = 0; i < arr.size(); i++) {
      const val = arr.get(i);
      if (val instanceof PDFRef) {
        const target = remap.get(val);
        if (target) arr.set(i, target);
      } else if (val instanceof PDFDict) {
        replaceRefsInDict(val);
      } else if (val instanceof PDFArray) {
        replaceRefsInArray(val);
      }
    }
  };

  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict) {
      replaceRefsInDict(obj);
    } else if (obj instanceof PDFArray) {
      replaceRefsInArray(obj);
    } else if (obj instanceof PDFRawStream) {
      replaceRefsInDict(obj.dict);
    }
  }

  for (const dupRef of remap.keys()) {
    pdfDoc.context.delete(dupRef);
  }
}

async function prepareWithPdfLib(
  inputBytes: ArrayBuffer | Uint8Array,
  level: 'low' | 'balanced' | 'extreme',
  scrubMetadata?: boolean
): Promise<Uint8Array | null> {
  try {
    const pdfDoc = await PDFDocument.load(inputBytes, { ignoreEncryption: true });
    if (pdfDoc.isEncrypted) return null;

    if (level === 'extreme') {
      if (scrubMetadata) stripPdfMetadata(pdfDoc);
      for (const page of pdfDoc.getPages()) page.node.delete(PDFName.of('Thumb'));
      deduplicatePdfStreams(pdfDoc);
      await recompressPdfImages(pdfDoc, 'extreme');
    } else if (level === 'balanced') {
      if (scrubMetadata) {
        stripPdfMetadata(pdfDoc, { stripBookmarks: false, stripAnnotations: false });
      } else {
        pdfDoc.catalog.delete(PDFName.of('Metadata'));
        pdfDoc.catalog.delete(PDFName.of('PieceInfo'));
        for (const page of pdfDoc.getPages()) {
          page.node.delete(PDFName.of('Thumb'));
          page.node.delete(PDFName.of('PieceInfo'));
        }
      }
      await recompressPdfImages(pdfDoc, 'balanced');
    } else {
      if (scrubMetadata) {
        stripPdfMetadata(pdfDoc, { stripBookmarks: false, stripAnnotations: false });
      }
      await recompressPdfImages(pdfDoc, 'low');
    }

    return await pdfDoc.save({ useObjectStreams: true, updateFieldAppearances: false });
  } catch {
    return null;
  }
}

// Preserve vector content while allowing preset-specific image recompression.
export async function optimizePdfLossless(
  buffer: ArrayBuffer,
  level: 'low' | 'balanced' | 'extreme',
  scrubMetadata?: boolean,
  onProgress?: (pct: number) => void,
  targetSizeBytes?: number
): Promise<Uint8Array> {
  const originalBytes = new Uint8Array(buffer);
  const originalSize = originalBytes.byteLength;
  // Retain only the smallest successful result between passes.
  let best: Uint8Array = originalBytes;
  const consider = (bytes: Uint8Array) => {
    if (bytes.length && bytes.length <= best.length) best = bytes;
  };

  onProgress?.(20);

  if (level === 'low') {
    const cleaned =
      scrubMetadata || originalSize > 100 * 1024
        ? await prepareWithPdfLib(buffer, 'low', scrubMetadata)
        : null;
    if (cleaned) consider(cleaned);
    onProgress?.(55);

    try {
      const qpdfDirect = await compressPDFWithQpdfBytes(cleaned ?? originalBytes, {
        compressionLevel: 1,
        objectStreams: 'preserve',
      });
      consider(qpdfDirect);
    } catch (err) {
      console.warn('QPDF low compression fallback:', err);
    }

    onProgress?.(90);
    return best;
  }

  if (level === 'balanced') {
    const cleaned = await prepareWithPdfLib(buffer, 'balanced', scrubMetadata);
    if (cleaned) consider(cleaned);
    onProgress?.(50);

    if (cleaned) {
      try {
        consider(
          await compressPDFWithQpdfBytes(cleaned, {
            compressionLevel: 6,
            objectStreams: 'generate',
            removeUnreferencedResources: 'yes',
          })
        );
      } catch (err) {
        console.warn('QPDF balanced compression fallback:', err);
      }
    }

    if (!scrubMetadata) {
      try {
        consider(
          await compressPDFWithQpdfBytes(originalBytes, {
            compressionLevel: 6,
            objectStreams: 'generate',
            removeUnreferencedResources: 'yes',
          })
        );
      } catch {
        // Ignore if direct qpdf fails
      }
    }

    onProgress?.(90);
    return best;
  }

  // Extreme: combine image compression, deduplication and structural cleanup.
  const cleaned = await prepareWithPdfLib(buffer, 'extreme', scrubMetadata);
  if (cleaned) consider(cleaned);
  onProgress?.(40);

  if (cleaned) {
    try {
      consider(
        await compressPDFWithQpdfBytes(cleaned, {
          compressionLevel: 9,
          objectStreams: 'generate',
          removeUnreferencedResources: 'yes',
          coalesceContents: true,
          externalizeInlineImages: true,
        })
      );
    } catch (err) {
      console.warn('QPDF extreme pipeline 1 failed:', err);
    }
  }

  onProgress?.(65);

  // On image-heavy files a second decode/encode pass rarely helps after a large reduction.
  if (best.length <= originalSize * 0.75 && (!targetSizeBytes || best.length <= targetSizeBytes)) {
    onProgress?.(90);
    return best;
  }

  // Pipeline 2: unpack with qpdf first so pdf-lib can strip & deduplicate all streams, then repack
  try {
    const unpacked = await compressPDFWithQpdfBytes(originalBytes, {
      compressionLevel: 1,
      objectStreams: 'disable',
      removeUnreferencedResources: 'yes',
      coalesceContents: true,
      externalizeInlineImages: true,
    });
    const reCleaned = await prepareWithPdfLib(unpacked, 'extreme', scrubMetadata);
    if (reCleaned) {
      consider(reCleaned);
      consider(
        await compressPDFWithQpdfBytes(reCleaned, {
          compressionLevel: 9,
          objectStreams: 'generate',
          removeUnreferencedResources: 'yes',
        })
      );
    }
  } catch (err) {
    console.warn('QPDF extreme pipeline 2 failed:', err);
  }

  onProgress?.(85);

  if (!scrubMetadata) {
    try {
      consider(
        await compressPDFWithQpdfBytes(originalBytes, {
          compressionLevel: 9,
          objectStreams: 'generate',
          removeUnreferencedResources: 'yes',
          coalesceContents: true,
          externalizeInlineImages: true,
        })
      );
    } catch {
      // Ignore
    }
  }

  onProgress?.(90);
  return best;
}

/**
 * Fast image-aware compression bounds estimator for the upload preview
 * so the loading step stays fast while still giving realistic preset estimates.
 */
export async function estimatePdfBoundsFast(
  buffer: ArrayBuffer
): Promise<{ minBytes: number; maxBytes: number; structuralBytes: number; lowBytes: number }> {
  const originalSize = buffer.byteLength;
  let flateImageBytes = 0;
  let dctImageBytes = 0;

  try {
    const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
        const len = obj.contents.byteLength;
        if (len < 8 * 1024) continue;
        const filter = obj.dict.get(PDFName.of('Filter'));
        if (filter === PDFName.of('DCTDecode')) {
          dctImageBytes += len;
        } else {
          flateImageBytes += len;
        }
      }
    }
  } catch {
    // Fallback to ratio-based estimate if pdf-lib parse fails
    const minBytes = Math.round(originalSize * 0.25);
    const structuralBytes = Math.round(originalSize * 0.45);
    const lowBytes = Math.round(originalSize * 0.72);
    return { minBytes, maxBytes: originalSize, structuralBytes, lowBytes };
  }

  const nonImageBytes = Math.max(0, originalSize - flateImageBytes - dctImageBytes);
  const minBytes = Math.max(
    Math.min(originalSize, 1024),
    Math.min(
      originalSize,
      Math.round(nonImageBytes * 0.72 + flateImageBytes * 0.1 + dctImageBytes * 0.25)
    )
  );
  const lowBytes = Math.max(
    Math.min(originalSize, minBytes + 2),
    Math.min(
      originalSize,
      Math.round(nonImageBytes * 0.9 + flateImageBytes * 0.35 + dctImageBytes * 0.72)
    )
  );
  const structuralBytes = Math.max(
    Math.min(lowBytes, minBytes + 1),
    Math.min(
      lowBytes - 1,
      Math.round(nonImageBytes * 0.8 + flateImageBytes * 0.18 + dctImageBytes * 0.45)
    )
  );

  return {
    minBytes,
    maxBytes: originalSize,
    structuralBytes,
    lowBytes,
  };
}
