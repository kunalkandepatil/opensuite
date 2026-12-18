import { createWorkerClient } from '../shared/workerProtocol';
import type { ProtectPDFRequest } from './protect.worker';
import type { QpdfProtectOptions } from '../../lib/qpdf';

const protectWorkerClient = createWorkerClient<ProtectPDFRequest>(
  () => new Worker(new URL('./protect.worker.ts', import.meta.url), { type: 'module' }),
  'Protect Worker'
);

export const terminateProtectWorker = protectWorkerClient.terminate;

/**
 * Encrypt a PDF in the dedicated Protect Web Worker using QPDF WASM.
 */
export async function protectPDFWorker(
  file: File,
  options: QpdfProtectOptions,
  scrubMetadata = false
): Promise<Uint8Array> {
  const id = `protect_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const buffer = await file.arrayBuffer();

  const res = await protectWorkerClient.send<{ buffer: ArrayBuffer }>(
    {
      id,
      type: 'PROTECT_PDF',
      buffer,
      options,
      scrubMetadata,
    },
    [buffer]
  );

  return new Uint8Array(res.buffer);
}

