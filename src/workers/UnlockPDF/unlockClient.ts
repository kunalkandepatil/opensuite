import { createWorkerClient } from '../shared/workerProtocol';
import type { UnlockPDFRequest } from './unlock.worker';

const unlockWorkerClient = createWorkerClient<UnlockPDFRequest>(
  () => new Worker(new URL('./unlock.worker.ts', import.meta.url), { type: 'module' }),
  'Unlock Worker'
);

export const terminateUnlockWorker = unlockWorkerClient.terminate;

/**
 * Decrypt a password-protected PDF in the dedicated Unlock Web Worker using QPDF WASM.
 */
export async function unlockPDFWorker(
  file: File,
  password: string,
  scrubMetadata = false
): Promise<Uint8Array> {
  const id = `unlock_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const buffer = await file.arrayBuffer();

  const res = await unlockWorkerClient.send<{ buffer: ArrayBuffer }>(
    {
      id,
      type: 'UNLOCK_PDF',
      buffer,
      password,
      scrubMetadata,
    },
    [buffer]
  );

  return new Uint8Array(res.buffer);
}

