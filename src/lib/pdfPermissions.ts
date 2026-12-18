import { PDFDocument, PDFDict, PDFName, PDFNumber } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';

export interface PdfSecurityInfo {
  encryptionLabel: string;
  requiresOpenPassword: boolean;
  permissionsKnown: boolean;
  permissions: {
    printing: 'full' | 'low' | 'blocked';
    copying: boolean;
    editing: boolean;
    annotations: boolean;
  };
}

function resolveEncryptionLabel(
  v?: number,
  r?: number,
  length?: number,
  cfm?: string
): string {
  if (cfm === 'AESV3' || v === 5 || (r !== undefined && r >= 5)) return 'AES-256';
  if (cfm === 'AESV2' || v === 4) return 'AES-128';
  if (length === 128 || r === 3) return 'RC4-128';
  if (v === 1 || length === 40) return 'RC4-40';
  return 'Encrypted';
}

function decodePermissionsInt(p: number): PdfSecurityInfo['permissions'] {
  const canPrint = (p & (1 << 2)) !== 0;
  const canPrintHigh = (p & (1 << 11)) !== 0;
  return {
    printing: canPrint ? (canPrintHigh ? 'full' : 'low') : 'blocked',
    copying: (p & (1 << 4)) !== 0,
    editing: (p & (1 << 3)) !== 0,
    annotations: (p & (1 << 5)) !== 0,
  };
}

function parseEncryptDictFromRawBytes(bytes: Uint8Array): {
  v?: number;
  r?: number;
  length?: number;
  p?: number;
  cfm?: string;
} {
  // Inspect beginning and tail chunks for trailer/Encrypt tokens when pdf-lib cannot parse encrypted XRef streams.
  const decoder = new TextDecoder('latin1');
  const head = decoder.decode(bytes.subarray(0, Math.min(bytes.length, 32768)));
  const tail = decoder.decode(bytes.subarray(Math.max(0, bytes.length - 32768)));
  const combined = `${head}\n${tail}`;

  // Narrow to the /Encrypt dictionary (around /Filter /Standard) so /Length on stream objects is not matched.
  const stdIdx = combined.search(/\/Filter\s*\/Standard/);
  const slice =
    stdIdx !== -1
      ? combined.slice(Math.max(0, stdIdx - 512), Math.min(combined.length, stdIdx + 1024))
      : combined;

  const pMatch = slice.match(/\/P\s+(-?\d+)/);
  const vMatch = slice.match(/\/V\s+(\d+)/);
  const rMatch = slice.match(/\/R\s+(\d+)/);
  const lenMatch = stdIdx !== -1 ? slice.match(/\/Length\s+(\d+)/) : null;
  const cfmMatch = slice.match(/\/CFM\s+\/([A-Za-z0-9]+)/);

  return {
    p: pMatch ? Number(pMatch[1]) : undefined,
    v: vMatch ? Number(vMatch[1]) : undefined,
    r: rMatch ? Number(rMatch[1]) : undefined,
    length: lenMatch ? Number(lenMatch[1]) : undefined,
    cfm: cfmMatch ? cfmMatch[1] : undefined,
  };
}

/**
 * Inspects an encrypted PDF's /Encrypt dictionary and open-password requirement
 * without requiring the user password first.
 */
export async function inspectPdfSecurity(file: File): Promise<PdfSecurityInfo> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  let v: number | undefined;
  let r: number | undefined;
  let length: number | undefined;
  let p: number | undefined;
  let cfm: string | undefined;

  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const encryptObj = doc.context.trailerInfo.Encrypt
      ? doc.context.lookup(doc.context.trailerInfo.Encrypt)
      : undefined;

    if (encryptObj instanceof PDFDict) {
      const readNum = (name: string) => {
        const val = encryptObj.lookup(PDFName.of(name));
        return val instanceof PDFNumber ? val.asNumber() : undefined;
      };
      v = readNum('V');
      r = readNum('R');
      length = readNum('Length');
      p = readNum('P');

      const cfObj = encryptObj.lookup(PDFName.of('CF'));
      if (cfObj instanceof PDFDict) {
        const stdCfObj = cfObj.lookup(PDFName.of('StdCF'));
        if (stdCfObj instanceof PDFDict) {
          const cfmObj = stdCfObj.lookup(PDFName.of('CFM'));
          if (cfmObj instanceof PDFName) {
            cfm = cfmObj.decodeText();
          }
        }
      }
    }
  } catch {
    const parsed = parseEncryptDictFromRawBytes(bytes);
    v = parsed.v;
    r = parsed.r;
    length = parsed.length;
    p = parsed.p;
    cfm = parsed.cfm;
  }

  let requiresOpenPassword = true;
  let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
  let pdfDocProxy: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']> | null = null;
  try {
    loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(bytes) });
    pdfDocProxy = await loadingTask.promise;
    requiresOpenPassword = false;
  } catch {
    requiresOpenPassword = true;
  } finally {
    await pdfDocProxy?.destroy().catch(() => {});
    await loadingTask?.destroy().catch(() => {});
  }

  return {
    encryptionLabel: resolveEncryptionLabel(v, r, length, cfm),
    requiresOpenPassword,
    permissionsKnown: typeof p === 'number' && Number.isFinite(p),
    permissions:
      typeof p === 'number' && Number.isFinite(p)
        ? decodePermissionsInt(p)
        : { printing: 'blocked', copying: false, editing: false, annotations: false },
  };
}

