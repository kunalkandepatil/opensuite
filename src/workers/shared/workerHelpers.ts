import type { WorkerResponse } from './workerProtocol';

export function toArrayBuffer(uint8Array: Uint8Array): ArrayBuffer {
  if (
    uint8Array.byteOffset === 0 &&
    uint8Array.byteLength === uint8Array.buffer.byteLength
  ) {
    return uint8Array.buffer as ArrayBuffer;
  }
  return uint8Array.buffer.slice(
    uint8Array.byteOffset,
    uint8Array.byteOffset + uint8Array.byteLength
  ) as ArrayBuffer;
}

export function postProgress(
  id: string,
  current: number,
  total: number,
  percent: number
): void {
  const message: WorkerResponse = {
    id,
    type: 'PROGRESS',
    current,
    total,
    percent: Math.min(100, Math.max(0, Math.round(percent))),
  };
  (self as unknown as Worker).postMessage(message);
}

export function postSuccess<TPayload>(
  id: string,
  payload: TPayload,
  transfer: Transferable[] = []
): void {
  const message: WorkerResponse<TPayload> = {
    id,
    type: 'SUCCESS',
    payload,
  };
  (self as unknown as Worker).postMessage(message, transfer);
}

export function postError(id: string, error: string): void {
  const message: WorkerResponse = {
    id,
    type: 'ERROR',
    error,
  };
  (self as unknown as Worker).postMessage(message);
}

