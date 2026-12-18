/// <reference types="vite/client" />

declare module 'pdfjs-dist/build/pdf.worker.mjs' {
  export const WorkerMessageHandler: unknown;
}

declare module 'virtual:backgrounds' {
  export interface BackgroundOptionItem {
    id: string;
    label: string;
    src: string;
  }
  export const BACKGROUND_OPTIONS: BackgroundOptionItem[];
}

