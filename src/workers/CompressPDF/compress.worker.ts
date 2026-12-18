import { estimatePdfBoundsFast, optimizePdfLossless } from '../../lib/pdfCompress';
import { postError, postProgress, postSuccess, toArrayBuffer } from '../shared/workerHelpers';

export interface CompressPDFRequest {
  id: string;
  type: 'COMPRESS_PDF';
  buffer: ArrayBuffer;
  level: 'low' | 'balanced' | 'extreme';
  targetSizeBytes?: number;
  scrubMetadata?: boolean;
}

export interface ProbeCompressBoundsRequest {
  id: string;
  type: 'PROBE_COMPRESS_BOUNDS';
  buffer: ArrayBuffer;
  scrubMetadata?: boolean;
}

export type CompressWorkerRequest = CompressPDFRequest | ProbeCompressBoundsRequest;

self.addEventListener('message', async (event: MessageEvent<CompressWorkerRequest>) => {
  const request = event.data;
  if (!request || !request.id) return;

  if (request.type === 'PROBE_COMPRESS_BOUNDS') {
    try {
      const bounds = await estimatePdfBoundsFast(request.buffer);
      postSuccess(request.id, bounds);
    } catch (err: any) {
      postError(request.id, err?.message || 'Failed to estimate compression limits.');
    }
    return;
  }

  if (request.type !== 'COMPRESS_PDF') return;

  const { id, buffer, level, targetSizeBytes, scrubMetadata } = request;
  const originalSize = buffer.byteLength;

  try {
    postProgress(id, 1, 1, 10);

    let chosenLevel = level;
    if (targetSizeBytes && targetSizeBytes > 0) {
      if (targetSizeBytes >= originalSize * 0.9) {
        chosenLevel = 'low';
      } else if (targetSizeBytes >= originalSize * 0.6) {
        chosenLevel = 'balanced';
      } else {
        chosenLevel = 'extreme';
      }
    }

    const mayRetry = !!targetSizeBytes && chosenLevel !== 'extreme';
    let compressedBytes = await optimizePdfLossless(
      buffer,
      chosenLevel,
      scrubMetadata,
      (pct) => postProgress(id, 1, 1, mayRetry ? pct * 0.7 : pct),
      targetSizeBytes
    );

    if (targetSizeBytes && compressedBytes.byteLength > targetSizeBytes && chosenLevel !== 'extreme') {
      const extremeAttempt = await optimizePdfLossless(buffer, 'extreme', scrubMetadata,
        pct => postProgress(id, 1, 1, 65 + pct * 0.35), targetSizeBytes);
      if (extremeAttempt.byteLength < compressedBytes.byteLength) {
        compressedBytes = extremeAttempt;
      }
    }

    const finalBytes =
      compressedBytes.byteLength <= originalSize
        ? compressedBytes
        : new Uint8Array(buffer);

    const transferBuffer = toArrayBuffer(finalBytes);
    postProgress(id, 1, 1, 100);

    postSuccess(
      id,
      {
        buffer: transferBuffer,
        originalSize,
        compressedSize: transferBuffer.byteLength,
      },
      [transferBuffer]
    );
  } catch (err: any) {
    postError(id, err?.message || 'Failed to compress PDF in worker.');
  }
});
