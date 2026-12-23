import type { PageSizeFit } from './pdfMergeOptions';

export interface MergeResume {
  items: { file: File; rotation?: number; isLocked?: boolean }[];
  pending: { file: File; index: number }[];
  pageSizeFit: PageSizeFit;
  autoBookmarks: boolean;
}

export interface PdfReturn {
  path: string;
  merge?: MergeResume;
}

export class DamagedPdfError extends Error {
  constructor(readonly damagedFile: File) {
    super(`"${damagedFile.name}" appears to be damaged. Try repairing it before continuing.`);
  }
}
