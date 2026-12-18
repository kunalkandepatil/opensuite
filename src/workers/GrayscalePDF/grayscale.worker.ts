import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
} from 'pdf-lib';
import { stripPdfMetadata } from '../../lib/pdfMetadata';
import { compressPDFWithQpdfBytes } from '../../lib/qpdf';
import { postError, postProgress, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export type GrayscaleMode = 'grayscale' | 'bw';

export interface GrayscalePDFRequest {
  id: string;
  type: 'GRAYSCALE_PDF';
  buffer: ArrayBuffer;
  mode: GrayscaleMode;
  targetPages?: number[]; // 0-based indices; omit/empty = all pages
  scrubMetadata?: boolean;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function applyContrast(lum: number, mode: GrayscaleMode): number {
  const l = clamp01(lum);
  if (mode !== 'bw') return l;
  if (l > 0.725) return 1;
  if (l < 0.353) return 0;
  return clamp01((l - 0.353) / 0.372);
}

function rgbToLum(r: number, g: number, b: number, mode: GrayscaleMode): number {
  return applyContrast(0.299 * r + 0.587 * g + 0.114 * b, mode);
}

function cmykToLum(c: number, m: number, y: number, k: number, mode: GrayscaleMode): number {
  const r = (1 - clamp01(c)) * (1 - clamp01(k));
  const g = (1 - clamp01(m)) * (1 - clamp01(k));
  const b = (1 - clamp01(y)) * (1 - clamp01(k));
  return rgbToLum(r, g, b, mode);
}

function fmtNum(n: number): string {
  const rounded = Math.round(n * 10000) / 10000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function bytesToLatin1(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return chunks.join('');
}

function latin1ToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

type CsComponents = 1 | 3 | 4 | 0;

function resolveColorSpaceComponents(
  csName: string,
  resources: PDFDict | undefined,
  context: PDFDocument['context']
): CsComponents {
  if (csName === 'DeviceGray' || csName === 'CalGray') return 1;
  if (csName === 'DeviceRGB' || csName === 'CalRGB') return 3;
  if (csName === 'DeviceCMYK') return 4;
  if (!resources) return 0;

  const csDict = resources.lookupMaybe(PDFName.of('ColorSpace'), PDFDict);
  if (!csDict) return 0;

  const entry = csDict.lookup(PDFName.of(csName));
  if (entry instanceof PDFName) {
    const name = entry.decodeText();
    if (name === 'DeviceGray' || name === 'CalGray') return 1;
    if (name === 'DeviceRGB' || name === 'CalRGB') return 3;
    if (name === 'DeviceCMYK') return 4;
  }
  if (entry instanceof PDFArray && entry.size() > 0) {
    const first = entry.lookup(0);
    if (first instanceof PDFName) {
      const kind = first.decodeText();
      if (kind === 'CalGray') return 1;
      if (kind === 'CalRGB' || kind === 'Lab') return 3;
      if (kind === 'ICCBased' && entry.size() > 1) {
        const iccStream = context.lookup(entry.get(1));
        if (iccStream instanceof PDFStream) {
          const nObj = iccStream.dict.lookupMaybe(PDFName.of('N'), PDFNumber);
          const n = nObj?.asNumber();
          if (n === 1 || n === 3 || n === 4) return n;
        }
      }
    }
  }
  return 0;
}

interface Token {
  text: string;
  start: number;
  end: number;
  kind: 'num' | 'name' | 'word' | 'other';
  numVal?: number;
}

const WHITESPACE_RE = /[\x00\x09\x0a\x0c\x0d\x20]/;
const DELIM_RE = /[\x00\x09\x0a\x0c\x0d\x20()<>[\]{}/%]/;

function isNumericWord(s: string): number | null {
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Rewrites RGB/CMYK/Gray color operators in a PDF content stream while keeping
 * strings, text operators, fonts, paths, and layout 100% intact.
 */
function rewriteContentStreamText(
  src: string,
  resources: PDFDict | undefined,
  context: PDFDocument['context'],
  mode: GrayscaleMode
): { text: string; changed: boolean } {
  const len = src.length;
  let i = 0;
  let out = '';
  let lastCopied = 0;
  let changed = false;

  const stack: Token[] = [];
  let fillCs: CsComponents = 1;
  let strokeCs: CsComponents = 1;
  const gsStack: Array<{ fillCs: CsComponents; strokeCs: CsComponents }> = [];

  const replaceRange = (start: number, end: number, replacement: string) => {
    out += src.slice(lastCopied, start) + replacement;
    lastCopied = end;
    changed = true;
  };

  while (i < len) {
    const ch = src[i];

    // Whitespace
    if (WHITESPACE_RE.test(ch)) {
      i++;
      continue;
    }

    // Comment
    if (ch === '%') {
      while (i < len && src[i] !== '\n' && src[i] !== '\r') i++;
      continue;
    }

    // String literal (...)
    if (ch === '(') {
      const start = i;
      i++;
      let depth = 1;
      while (i < len && depth > 0) {
        if (src[i] === '\\') {
          i += 2;
        } else if (src[i] === '(') {
          depth++;
          i++;
        } else if (src[i] === ')') {
          depth--;
          i++;
        } else {
          i++;
        }
      }
      stack.push({ text: src.slice(start, i), start, end: i, kind: 'other' });
      if (stack.length > 12) stack.shift();
      continue;
    }

    // Dict << ... >> or Hex string <...>
    if (ch === '<') {
      const start = i;
      if (src[i + 1] === '<') {
        i += 2;
        let depth = 1;
        while (i < len && depth > 0) {
          if (src[i] === '<' && src[i + 1] === '<') {
            depth++;
            i += 2;
          } else if (src[i] === '>' && src[i + 1] === '>') {
            depth--;
            i += 2;
          } else {
            i++;
          }
        }
      } else {
        i++;
        while (i < len && src[i] !== '>') i++;
        if (i < len) i++;
      }
      stack.push({ text: src.slice(start, i), start, end: i, kind: 'other' });
      if (stack.length > 12) stack.shift();
      continue;
    }

    // Array [...]
    if (ch === '[') {
      const start = i;
      i++;
      let depth = 1;
      while (i < len && depth > 0) {
        if (src[i] === '(') {
          i++;
          let sDepth = 1;
          while (i < len && sDepth > 0) {
            if (src[i] === '\\') i += 2;
            else if (src[i] === '(') { sDepth++; i++; }
            else if (src[i] === ')') { sDepth--; i++; }
            else i++;
          }
        } else if (src[i] === '[') {
          depth++;
          i++;
        } else if (src[i] === ']') {
          depth--;
          i++;
        } else {
          i++;
        }
      }
      stack.push({ text: src.slice(start, i), start, end: i, kind: 'other' });
      if (stack.length > 12) stack.shift();
      continue;
    }

    // Name /Foo
    if (ch === '/') {
      const start = i;
      i++;
      while (i < len && !DELIM_RE.test(src[i])) i++;
      stack.push({ text: src.slice(start, i), start, end: i, kind: 'name' });
      if (stack.length > 12) stack.shift();
      continue;
    }

    // Other single-char delimiters
    if (DELIM_RE.test(ch)) {
      i++;
      continue;
    }

    // Word (number or operator)
    const start = i;
    while (i < len && !DELIM_RE.test(src[i])) i++;
    const word = src.slice(start, i);
    const numVal = isNumericWord(word);
    if (numVal !== null) {
      stack.push({ text: word, start, end: i, kind: 'num', numVal });
      if (stack.length > 12) stack.shift();
      continue;
    }

    // Inline image: BI ... ID <binary> EI
    if (word === 'BI') {
      const idIdx = src.indexOf('ID', i);
      if (idIdx !== -1) {
        let scan = idIdx + 2;
        if (scan < len && WHITESPACE_RE.test(src[scan])) scan++;
        while (scan < len - 1) {
          if (
            WHITESPACE_RE.test(src[scan]) &&
            src[scan + 1] === 'E' &&
            src[scan + 2] === 'I' &&
            (scan + 3 >= len || DELIM_RE.test(src[scan + 3]))
          ) {
            scan += 3;
            break;
          }
          scan++;
        }
        i = scan;
      }
      stack.length = 0;
      continue;
    }

    // Graphics state save / restore
    if (word === 'q') {
      gsStack.push({ fillCs, strokeCs });
      stack.length = 0;
      continue;
    }
    if (word === 'Q') {
      const prev = gsStack.pop();
      if (prev) {
        fillCs = prev.fillCs;
        strokeCs = prev.strokeCs;
      }
      stack.length = 0;
      continue;
    }

    // ColorSpace selection
    if (word === 'cs' || word === 'CS') {
      const arg = stack[stack.length - 1];
      if (arg && arg.kind === 'name') {
        const comp = resolveColorSpaceComponents(arg.text.slice(1), resources, context);
        if (word === 'cs') fillCs = comp;
        else strokeCs = comp;
      }
      stack.length = 0;
      continue;
    }

    // Explicit RGB: r g b rg / RG
    if ((word === 'rg' || word === 'RG') && stack.length >= 3) {
      const t0 = stack[stack.length - 3];
      const t1 = stack[stack.length - 2];
      const t2 = stack[stack.length - 1];
      if (t0.kind === 'num' && t1.kind === 'num' && t2.kind === 'num') {
        const lum = rgbToLum(t0.numVal!, t1.numVal!, t2.numVal!, mode);
        const op = word === 'rg' ? 'g' : 'G';
        replaceRange(t0.start, i, `${fmtNum(lum)} ${op}`);
        if (word === 'rg') fillCs = 1;
        else strokeCs = 1;
        stack.length = 0;
        continue;
      }
    }

    // Explicit CMYK: c m y k k / K
    if ((word === 'k' || word === 'K') && stack.length >= 4) {
      const t0 = stack[stack.length - 4];
      const t1 = stack[stack.length - 3];
      const t2 = stack[stack.length - 2];
      const t3 = stack[stack.length - 1];
      if (t0.kind === 'num' && t1.kind === 'num' && t2.kind === 'num' && t3.kind === 'num') {
        const lum = cmykToLum(t0.numVal!, t1.numVal!, t2.numVal!, t3.numVal!, mode);
        const op = word === 'k' ? 'g' : 'G';
        replaceRange(t0.start, i, `${fmtNum(lum)} ${op}`);
        if (word === 'k') fillCs = 1;
        else strokeCs = 1;
        stack.length = 0;
        continue;
      }
    }

    // Explicit Gray: l g / G
    if ((word === 'g' || word === 'G') && stack.length >= 1) {
      const t0 = stack[stack.length - 1];
      if (t0.kind === 'num') {
        if (mode === 'bw') {
          const lum = applyContrast(t0.numVal!, mode);
          replaceRange(t0.start, i, `${fmtNum(lum)} ${word}`);
        }
        if (word === 'g') fillCs = 1;
        else strokeCs = 1;
        stack.length = 0;
        continue;
      }
    }

    // Generalized color operators: sc / scn / SC / SCN
    if (word === 'sc' || word === 'scn' || word === 'SC' || word === 'SCN') {
      const isFill = word === 'sc' || word === 'scn';
      const activeCs = isFill ? fillCs : strokeCs;
      const op = isFill ? 'g' : 'G';

      if (activeCs === 3 && stack.length >= 3) {
        const t0 = stack[stack.length - 3];
        const t1 = stack[stack.length - 2];
        const t2 = stack[stack.length - 1];
        if (t0.kind === 'num' && t1.kind === 'num' && t2.kind === 'num') {
          const lum = rgbToLum(t0.numVal!, t1.numVal!, t2.numVal!, mode);
          replaceRange(t0.start, i, `${fmtNum(lum)} ${op}`);
        }
      } else if (activeCs === 4 && stack.length >= 4) {
        const t0 = stack[stack.length - 4];
        const t1 = stack[stack.length - 3];
        const t2 = stack[stack.length - 2];
        const t3 = stack[stack.length - 1];
        if (t0.kind === 'num' && t1.kind === 'num' && t2.kind === 'num' && t3.kind === 'num') {
          const lum = cmykToLum(t0.numVal!, t1.numVal!, t2.numVal!, t3.numVal!, mode);
          replaceRange(t0.start, i, `${fmtNum(lum)} ${op}`);
        }
      } else if (activeCs === 1 && mode === 'bw' && stack.length >= 1) {
        const t0 = stack[stack.length - 1];
        if (t0.kind === 'num') {
          const lum = applyContrast(t0.numVal!, mode);
          replaceRange(t0.start, i, `${fmtNum(lum)} ${op}`);
        }
      }
      stack.length = 0;
      continue;
    }

    stack.length = 0;
  }

  if (!changed) {
    return { text: src, changed: false };
  }
  out += src.slice(lastCopied);
  return { text: out, changed: true };
}

function getStreamBytes(stream: PDFStream): Uint8Array | null {
  if (stream instanceof PDFRawStream) {
    try {
      return decodePDFRawStream(stream).decode();
    } catch {
      return null;
    }
  }
  return null;
}

function getImageColorSpaceName(dict: PDFDict, context: PDFDocument['context']): 'gray' | 'rgb' | 'cmyk' | 'other' {
  const cs = dict.lookup(PDFName.of('ColorSpace'));
  if (cs instanceof PDFName) {
    const name = cs.decodeText();
    if (name === 'DeviceGray' || name === 'CalGray') return 'gray';
    if (name === 'DeviceRGB' || name === 'CalRGB') return 'rgb';
    if (name === 'DeviceCMYK') return 'cmyk';
    return 'other';
  }
  if (cs instanceof PDFArray && cs.size() > 0) {
    const first = cs.lookup(0);
    if (first instanceof PDFName) {
      const kind = first.decodeText();
      if (kind === 'CalGray') return 'gray';
      if (kind === 'CalRGB') return 'rgb';
      if (kind === 'ICCBased' && cs.size() > 1) {
        const iccStream = context.lookup(cs.get(1));
        if (iccStream instanceof PDFStream) {
          const n = iccStream.dict.lookupMaybe(PDFName.of('N'), PDFNumber)?.asNumber();
          if (n === 1) return 'gray';
          if (n === 3) return 'rgb';
          if (n === 4) return 'cmyk';
        }
      }
    }
  }
  return 'other';
}

async function grayscaleImageXObject(
  ref: PDFRef,
  stream: PDFRawStream,
  context: PDFDocument['context'],
  mode: GrayscaleMode
): Promise<void> {
  const dict = stream.dict;
  const isMask = dict.get(PDFName.of('ImageMask'))?.toString() === 'true';
  if (isMask) return;

  const csKind = getImageColorSpaceName(dict, context);
  if (csKind === 'gray' && mode === 'grayscale') return;

  const width = dict.lookupMaybe(PDFName.of('Width'), PDFNumber)?.asNumber();
  const height = dict.lookupMaybe(PDFName.of('Height'), PDFNumber)?.asNumber();
  if (!width || !height || width <= 0 || height <= 0) return;

  const bpc = dict.lookupMaybe(PDFName.of('BitsPerComponent'), PDFNumber)?.asNumber() ?? 8;
  const filterObj = dict.lookup(PDFName.of('Filter'));
  const filterName = filterObj instanceof PDFName ? filterObj.decodeText() : null;
  const hasDecodeParms = dict.has(PDFName.of('DecodeParms'));

  // Fast lossless pixel conversion for uncompressed/FlateDecode 8-bpc images without predictor
  if (
    (!filterName || filterName === 'FlateDecode') &&
    !hasDecodeParms &&
    bpc === 8 &&
    (csKind === 'rgb' || csKind === 'cmyk' || csKind === 'gray')
  ) {
    const rawPixels = getStreamBytes(stream);
    if (!rawPixels) return;

    const pixelCount = width * height;
    const expectedChannels = csKind === 'rgb' ? 3 : csKind === 'cmyk' ? 4 : 1;
    if (rawPixels.length >= pixelCount * expectedChannels) {
      const grayPixels = new Uint8Array(pixelCount);
      if (csKind === 'rgb') {
        for (let p = 0, s = 0; p < pixelCount; p++, s += 3) {
          const lum = rgbToLum(rawPixels[s] / 255, rawPixels[s + 1] / 255, rawPixels[s + 2] / 255, mode);
          grayPixels[p] = Math.round(lum * 255);
        }
      } else if (csKind === 'cmyk') {
        for (let p = 0, s = 0; p < pixelCount; p++, s += 4) {
          const lum = cmykToLum(
            rawPixels[s] / 255,
            rawPixels[s + 1] / 255,
            rawPixels[s + 2] / 255,
            rawPixels[s + 3] / 255,
            mode
          );
          grayPixels[p] = Math.round(lum * 255);
        }
      } else {
        for (let p = 0; p < pixelCount; p++) {
          const lum = applyContrast(rawPixels[p] / 255, mode);
          grayPixels[p] = Math.round(lum * 255);
        }
      }

      const newStream = context.flateStream(grayPixels, {
        Type: 'XObject',
        Subtype: 'Image',
        Width: width,
        Height: height,
        BitsPerComponent: 8,
        ColorSpace: 'DeviceGray',
      });
      const smask = dict.get(PDFName.of('SMask'));
      if (smask) newStream.dict.set(PDFName.of('SMask'), smask);
      const mask = dict.get(PDFName.of('Mask'));
      if (mask) newStream.dict.set(PDFName.of('Mask'), mask);

      context.assign(ref, newStream);
      return;
    }
  }

  // Fallback for JPEG (DCTDecode) images via OffscreenCanvas in Worker
  if (
    filterName === 'DCTDecode' &&
    typeof createImageBitmap === 'function' &&
    typeof OffscreenCanvas !== 'undefined'
  ) {
    try {
      const jpegBlob = new Blob([new Uint8Array(stream.contents)], { type: 'image/jpeg' });
      const bitmap = await createImageBitmap(jpegBlob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        bitmap.close();
        return;
      }
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();

      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = imgData.data;
      for (let idx = 0; idx < d.length; idx += 4) {
        const lum = Math.round(rgbToLum(d[idx] / 255, d[idx + 1] / 255, d[idx + 2] / 255, mode) * 255);
        d[idx] = lum;
        d[idx + 1] = lum;
        d[idx + 2] = lum;
      }
      ctx.putImageData(imgData, 0, 0);

      const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
      const outBytes = new Uint8Array(await outBlob.arrayBuffer());

      const newDict = dict.clone(context);
      newDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
      newDict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
      newDict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
      newDict.set(PDFName.of('Width'), PDFNumber.of(canvas.width));
      newDict.set(PDFName.of('Height'), PDFNumber.of(canvas.height));
      newDict.delete(PDFName.of('DecodeParms'));
      newDict.delete(PDFName.of('Decode'));

      context.assign(ref, PDFRawStream.of(newDict, outBytes));
    } catch {
      // Leave JPEG untouched if decoding fails (e.g. CMYK JPEG in some browsers)
    }
  }
}

async function processResources(
  resources: PDFDict | undefined,
  context: PDFDocument['context'],
  mode: GrayscaleMode,
  visited: Set<PDFRef>
): Promise<void> {
  if (!resources) return;

  const xobjDict = resources.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (!xobjDict) return;

  for (const [, val] of xobjDict.entries()) {
    if (!(val instanceof PDFRef)) continue;
    if (visited.has(val)) continue;
    visited.add(val);

    const obj = context.lookup(val);
    if (!(obj instanceof PDFRawStream)) continue;

    const subtype = obj.dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText();
    if (subtype === 'Image') {
      await grayscaleImageXObject(val, obj, context, mode);
    } else if (subtype === 'Form') {
      const formRes = obj.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
      const rawBytes = getStreamBytes(obj);
      if (rawBytes) {
        const { text, changed } = rewriteContentStreamText(bytesToLatin1(rawBytes), formRes, context, mode);
        if (changed) {
          const clonedDict = obj.dict.clone(context);
          clonedDict.delete(PDFName.of('Filter'));
          clonedDict.delete(PDFName.of('DecodeParms'));
          clonedDict.delete(PDFName.of('Length'));
          const newStream = context.flateStream(latin1ToBytes(text));
          // Copy Form XObject dictionary metadata onto the new flated stream
          for (const [k, v] of clonedDict.entries()) {
            newStream.dict.set(k, v);
          }
          newStream.dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
          context.assign(val, newStream);
        }
      }
      await processResources(formRes, context, mode, visited);
    }
  }
}

function grayscaleAnnotations(pageNode: PDFDict, context: PDFDocument['context'], mode: GrayscaleMode): void {
  const annots = pageNode.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (!annots) return;

  for (let i = 0; i < annots.size(); i++) {
    const annot = context.lookup(annots.get(i));
    if (!(annot instanceof PDFDict)) continue;
    const cArr = annot.lookupMaybe(PDFName.of('C'), PDFArray);
    if (!cArr) continue;

    if (cArr.size() === 3) {
      const r = (cArr.lookup(0) as PDFNumber)?.asNumber?.() ?? 0;
      const g = (cArr.lookup(1) as PDFNumber)?.asNumber?.() ?? 0;
      const b = (cArr.lookup(2) as PDFNumber)?.asNumber?.() ?? 0;
      const lum = rgbToLum(r, g, b, mode);
      const next = PDFArray.withContext(context);
      next.push(PDFNumber.of(Number(fmtNum(lum))));
      annot.set(PDFName.of('C'), next);
    } else if (cArr.size() === 4) {
      const c = (cArr.lookup(0) as PDFNumber)?.asNumber?.() ?? 0;
      const m = (cArr.lookup(1) as PDFNumber)?.asNumber?.() ?? 0;
      const y = (cArr.lookup(2) as PDFNumber)?.asNumber?.() ?? 0;
      const k = (cArr.lookup(3) as PDFNumber)?.asNumber?.() ?? 0;
      const lum = cmykToLum(c, m, y, k, mode);
      const next = PDFArray.withContext(context);
      next.push(PDFNumber.of(Number(fmtNum(lum))));
      annot.set(PDFName.of('C'), next);
    }
  }
}

self.onmessage = async (event: MessageEvent<GrayscalePDFRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'GRAYSCALE_PDF') return;

  const { id, buffer, mode, targetPages, scrubMetadata = true } = req;

  try {
    postProgress(id, 0, 100, 5);

    const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const context = pdfDoc.context;
    const pages = pdfDoc.getPages();
    const pageCount = pages.length;

    const targetSet =
      targetPages && targetPages.length > 0
        ? new Set(targetPages.filter((p) => p >= 0 && p < pageCount))
        : new Set(Array.from({ length: pageCount }, (_, i) => i));

    const visitedRefs = new Set<PDFRef>();

    for (let i = 0; i < pageCount; i++) {
      if (targetSet.has(i)) {
        const page = pages[i];
        const pageNode = page.node;
        const resources = pageNode.lookupMaybe(PDFName.of('Resources'), PDFDict);

        // 1. Rewrite page content stream(s) in-place (preserves vector text, fonts, paths)
        const contentsVal = pageNode.get(PDFName.of('Contents'));
        const contentRefs: PDFRef[] = [];
        if (contentsVal instanceof PDFRef) {
          const resolved = context.lookup(contentsVal);
          if (resolved instanceof PDFArray) {
            for (let k = 0; k < resolved.size(); k++) {
              const item = resolved.get(k);
              if (item instanceof PDFRef) contentRefs.push(item);
            }
          } else {
            contentRefs.push(contentsVal);
          }
        } else if (contentsVal instanceof PDFArray) {
          for (let k = 0; k < contentsVal.size(); k++) {
            const item = contentsVal.get(k);
            if (item instanceof PDFRef) contentRefs.push(item);
          }
        }

        for (const cRef of contentRefs) {
          if (visitedRefs.has(cRef)) continue;
          visitedRefs.add(cRef);
          const streamObj = context.lookup(cRef);
          if (streamObj instanceof PDFRawStream) {
            const rawBytes = getStreamBytes(streamObj);
            if (rawBytes) {
              const { text, changed } = rewriteContentStreamText(
                bytesToLatin1(rawBytes),
                resources,
                context,
                mode
              );
              if (changed) {
                context.assign(cRef, context.flateStream(latin1ToBytes(text)));
              }
            }
          }
        }

        // 2. Recursively grayscale Form XObjects & embedded Images
        await processResources(resources, context, mode, visitedRefs);

        // 3. Grayscale annotation colors on the page
        grayscaleAnnotations(pageNode, context, mode);
      }

      const pct = Math.round(5 + ((i + 1) / Math.max(1, pageCount)) * 75);
      postProgress(id, i + 1, pageCount, pct);
    }

    if (scrubMetadata) {
      stripPdfMetadata(pdfDoc, { stripBookmarks: false, stripAnnotations: false });
    }

    postProgress(id, pageCount, pageCount, 85);

    let savedBytes = await pdfDoc.save({
      useObjectStreams: true,
      updateFieldAppearances: false,
    });

    postProgress(id, pageCount, pageCount, 92);

    try {
      const qpdfCompressed = await compressPDFWithQpdfBytes(savedBytes, {
        compressionLevel: 9,
        objectStreams: 'generate',
      });
      if (qpdfCompressed && qpdfCompressed.byteLength > 0 && qpdfCompressed.byteLength < savedBytes.byteLength) {
        savedBytes = qpdfCompressed;
      }
    } catch (compressErr) {
      console.warn('QPDF compression skipped for grayscale:', compressErr);
    }

    postProgress(id, pageCount, pageCount, 100);

    const outBuffer = toArrayBuffer(savedBytes);
    postSuccess(id, outBuffer, [outBuffer]);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to convert PDF to grayscale.';
    postError(id, message);
  }
};
