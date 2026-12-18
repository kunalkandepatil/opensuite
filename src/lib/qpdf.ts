import createQpdfModule, { type QpdfInstance } from '@neslinesli93/qpdf-wasm';

interface QpdfFSWithIO {
  writeFile: (path: string, data: Uint8Array) => void;
  readFile: (path: string) => Uint8Array;
  unlink: (path: string) => void;
}

type QpdfRuntime = Omit<QpdfInstance, 'FS'> & {
  FS: QpdfInstance['FS'] & QpdfFSWithIO;
};

let qpdfPromise: Promise<QpdfRuntime> | null = null;

async function getQpdf(): Promise<QpdfRuntime> {
  if (!qpdfPromise) {
    qpdfPromise = createQpdfModule({
      locateFile: () => '/qpdf.wasm',
    })
      .then((instance) => instance as unknown as QpdfRuntime)
      .catch((err) => {
        qpdfPromise = null;
        throw err;
      });
  }
  return qpdfPromise;
}

function runQpdfMain(qpdf: QpdfRuntime, args: string[]): number {
  try {
    return qpdf.callMain(args);
  } catch (err) {
    // Reset singleton if WASM runtime trapped/aborted so future calls get a fresh instance
    qpdfPromise = null;
    throw err;
  }
}

function makeTempPaths(prefix: string) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    inputPath: `/tmp/${prefix}-in-${id}.pdf`,
    outputPath: `/tmp/${prefix}-out-${id}.pdf`,
  };
}

function safeUnlink(fs: QpdfFSWithIO, path: string) {
  try {
    fs.unlink(path);
  } catch {
    // Ignore cleanup errors if file was never created
  }
}

export interface QpdfProtectOptions {
  openPassword: string;
  permissionsPassword: string;
  allowPrinting: boolean;
  allowCopying: boolean;
  allowEditing: boolean;
  allowAnnotations: boolean;
  encryption: 'aes256' | 'rc4128';
}

export async function protectPDFWithQpdfBytes(
  inputBytes: Uint8Array,
  options: QpdfProtectOptions
): Promise<Uint8Array> {
  const userPassword = options.openPassword;
  const ownerPassword = options.permissionsPassword || options.openPassword;

  if (!userPassword && !ownerPassword) {
    throw new Error('Please enter an open password or a permissions password.');
  }

  const qpdf = await getQpdf();
  const { inputPath, outputPath } = makeTempPaths('protect');

  try {
    qpdf.FS.writeFile(inputPath, inputBytes);

    const modifyMode = options.allowEditing
      ? 'all'
      : options.allowAnnotations
        ? 'annotate'
        : 'none';

    const args: string[] = [];

    if (options.encryption === 'rc4128') {
      args.push('--allow-weak-crypto');
    }

    args.push(
      '--encrypt',
      userPassword,
      ownerPassword,
      options.encryption === 'rc4128' ? '128' : '256',
      ...(options.encryption === 'rc4128' ? ['--use-aes=n'] : []),
      `--print=${options.allowPrinting ? 'full' : 'none'}`,
      `--modify=${modifyMode}`,
      `--extract=${options.allowCopying ? 'y' : 'n'}`,
      '--',
      inputPath,
      outputPath
    );

    const exitCode = runQpdfMain(qpdf, args);
    // QPDF returns 0 on success and 3 when output succeeds with non-fatal warnings
    if (exitCode !== 0 && exitCode !== 3) {
      throw new Error('Failed to encrypt the PDF. The file may already be password-protected.');
    }

    const outputBytes = qpdf.FS.readFile(outputPath);
    if (!outputBytes || outputBytes.byteLength === 0) {
      throw new Error('Failed to generate encrypted PDF output.');
    }

    return new Uint8Array(outputBytes);
  } finally {
    safeUnlink(qpdf.FS, inputPath);
    safeUnlink(qpdf.FS, outputPath);
  }
}

export async function protectPDFWithQpdf(
  file: File,
  options: QpdfProtectOptions
): Promise<Uint8Array> {
  const inputBytes = new Uint8Array(await file.arrayBuffer());
  return protectPDFWithQpdfBytes(inputBytes, options);
}

export async function unlockPDFWithQpdfBytes(
  inputBytes: Uint8Array,
  password: string
): Promise<Uint8Array> {
  const qpdf = await getQpdf();
  const { inputPath, outputPath } = makeTempPaths('unlock');

  try {
    qpdf.FS.writeFile(inputPath, inputBytes);

    const args: string[] = [];
    if (password) {
      args.push(`--password=${password}`);
    }
    args.push('--decrypt', '--', inputPath, outputPath);

    const exitCode = runQpdfMain(qpdf, args);
    if (exitCode !== 0 && exitCode !== 3) {
      throw new Error('WRONG_PASSWORD');
    }

    const outputBytes = qpdf.FS.readFile(outputPath);
    if (!outputBytes || outputBytes.byteLength === 0) {
      throw new Error('Failed to generate unlocked PDF output.');
    }

    return new Uint8Array(outputBytes);
  } finally {
    safeUnlink(qpdf.FS, inputPath);
    safeUnlink(qpdf.FS, outputPath);
  }
}

export async function unlockPDFWithQpdf(
  file: File,
  password: string
): Promise<Uint8Array> {
  const inputBytes = new Uint8Array(await file.arrayBuffer());
  return unlockPDFWithQpdfBytes(inputBytes, password);
}

export interface QpdfCompressOptions {
  linearize?: boolean;
  compressionLevel?: number; // 1-9, default 9
  objectStreams?: 'generate' | 'preserve' | 'disable'; // default 'generate'
  removeUnreferencedResources?: 'auto' | 'yes' | 'no';
  coalesceContents?: boolean;
  externalizeInlineImages?: boolean;
}

/**
 * Losslessly recompresses all Flate streams, packs internal objects into object streams,
 * and regenerates cross-reference streams with maximum compression.
 */
export async function compressPDFWithQpdfBytes(
  inputBytes: Uint8Array,
  options: QpdfCompressOptions = {}
): Promise<Uint8Array> {
  const qpdf = await getQpdf();
  const { inputPath, outputPath } = makeTempPaths('compress');

  try {
    qpdf.FS.writeFile(inputPath, inputBytes);

    const args: string[] = [
      '--stream-data=compress',
      '--recompress-flate',
      `--compression-level=${options.compressionLevel ?? 9}`,
      `--object-streams=${options.objectStreams ?? 'generate'}`,
    ];

    if (options.removeUnreferencedResources) {
      args.push(`--remove-unreferenced-resources=${options.removeUnreferencedResources}`);
    }

    if (options.coalesceContents) {
      args.push('--coalesce-contents');
    }

    if (options.externalizeInlineImages) {
      args.push('--externalize-inline-images');
    }

    if (options.linearize) {
      args.push('--linearize');
    }

    args.push('--', inputPath, outputPath);

    const exitCode = runQpdfMain(qpdf, args);
    // QPDF returns 0 on success and 3 when output succeeds with non-fatal warnings
    if (exitCode !== 0 && exitCode !== 3) {
      throw new Error(`QPDF compression failed with exit code ${exitCode}`);
    }

    const outputBytes = qpdf.FS.readFile(outputPath);
    if (!outputBytes || outputBytes.byteLength === 0) {
      throw new Error('QPDF output was empty');
    }

    return new Uint8Array(outputBytes);
  } finally {
    safeUnlink(qpdf.FS, inputPath);
    safeUnlink(qpdf.FS, outputPath);
  }
}

export async function compressPDFWithQpdf(
  file: File,
  options: QpdfCompressOptions = {}
): Promise<Uint8Array> {
  const inputBytes = new Uint8Array(await file.arrayBuffer());
  return compressPDFWithQpdfBytes(inputBytes, options);
}

