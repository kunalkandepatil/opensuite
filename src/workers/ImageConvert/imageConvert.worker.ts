import {
  IMAGE_FORMATS,
  targetSizeFor,
  type ImageFormatId,
  type OutputImageFormatId,
} from '../../lib/imageConvertCore';
import { postError, postProgress, postSuccess } from '../shared/workerHelpers';

export interface ImageConvertWorkerFile {
  name: string;
  mime: string;
  format: ImageFormatId;
  buffer: ArrayBuffer;
}

export interface ImageConvertWorkerRequest {
  id: string;
  type: 'CONVERT_IMAGES';
  files: ImageConvertWorkerFile[];
  to: OutputImageFormatId;
  quality: number;
  maxDimension: number;
}

export interface ImageConvertWorkerPayload {
  files: { name: string; blob: Blob; width: number; height: number }[];
}

async function decodeBitmap(bytes: Uint8Array, mime: string): Promise<ImageBitmap> {
  const blob = new Blob([bytes], { type: mime });
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    return createImageBitmap(blob);
  }
}

self.addEventListener('message', async (event: MessageEvent<ImageConvertWorkerRequest>) => {
  const request = event.data;
  if (!request || !request.id || request.type !== 'CONVERT_IMAGES') return;

  const { id } = request;

  try {
    if (!request.files || request.files.length === 0) {
      throw new Error('Please add at least one image.');
    }

    const meta = IMAGE_FORMATS[request.to];
    const quality = Math.min(1, Math.max(0, request.quality));
    const files: ImageConvertWorkerPayload['files'] = [];

    for (let i = 0; i < request.files.length; i++) {
      const input = request.files[i];
      let bitmap: ImageBitmap | null = null;
      try {
        bitmap = await decodeBitmap(new Uint8Array(input.buffer), input.mime);
        const target = targetSizeFor(bitmap.width, bitmap.height, input.format, request.maxDimension);

        const canvas = new OffscreenCanvas(target.width, target.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas is not available in this worker.');
        if (request.to === 'jpeg') {
          // JPG has no transparency: flatten onto white.
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.drawImage(bitmap, 0, 0, target.width, target.height);

        const blob = request.to === 'png'
          ? await canvas.convertToBlob({ type: meta.mime })
          : await canvas.convertToBlob({ type: meta.mime, quality });
        if (!blob.size || blob.type !== meta.mime) throw new Error('Unsupported encoder');
        files.push({ name: input.name, blob, width: target.width, height: target.height });
      } catch (err) {
        throw new Error(
          `Failed to convert "${input.name}". The image may use a format this browser cannot read (for example HEIC photos).`
        );
      } finally {
        bitmap?.close();
      }

      postProgress(id, i + 1, request.files.length, ((i + 1) / request.files.length) * 100);
    }

    postSuccess<ImageConvertWorkerPayload>(id, { files });
  } catch (err: any) {
    postError(id, err?.message || 'Failed to convert images in worker.');
  }
});
