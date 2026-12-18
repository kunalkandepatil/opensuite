import { useEffect, useRef, useState } from 'react';
import { useSettings } from '../../context/SettingsContext';

const COMPACT_THUMBNAIL_THRESHOLD = 100;

export interface ToolFileReadyInfo {
  file: File;
  pageCount: number;
  previewUrl?: string;
  isEncrypted: boolean;
}

export interface ToolUploadError {
  message: string;
  isProtected?: boolean;
  protectedFile?: File;
}

interface UseToolFileOptions {
  /** Verb phrase used in the protected-PDF message, e.g. "splitting" -> "Unlock it before splitting." */
  protectedActionLabel: string;
  /** Optional exact protected-PDF message override (receives the file name). */
  protectedMessage?: (fileName: string) => string;
  /** When true, encrypted files pass through to `onReady` instead of bouncing to Unlock. */
  allowEncrypted?: boolean;
  /** Stream-rendered page thumbnails for page-selection tools. */
  loadThumbnails?: boolean;
  /** Full-page viewers render the PDF themselves. */
  skipPreview?: boolean;
  /** Called after a file passes inspection, before thumbnails stream in. */
  onReady?: (info: ToolFileReadyInfo) => void;
  /** Register paste-to-open and Escape-to-home while true (the upload step). */
  uploadShortcutsEnabled?: boolean;
  /** Escape key handler target (usually navigate('/')). */
  onEscapeToHome?: () => void;
}

/**
 * Shared single-file intake for tool pages: validation, inspection, the
 * protected-PDF bounce, optional streamed thumbnails, paste/Escape shortcuts,
 * and stale-load guards. Owns file/pageCount/preview/thumbnails/uploadError.
 */
export function useToolFile(options: UseToolFileOptions) {
  const { settings } = useSettings();
  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [uploadError, setUploadError] = useState<ToolUploadError | null>(null);

  const isMountedRef = useRef(true);
  const loadIdRef = useRef(0);
  const loadingRef = useRef(false);
  const onReadyRef = useRef(options.onReady);
  onReadyRef.current = options.onReady;
  const protectedActionLabelRef = useRef(options.protectedActionLabel);
  protectedActionLabelRef.current = options.protectedActionLabel;
  const protectedMessageRef = useRef(options.protectedMessage);
  protectedMessageRef.current = options.protectedMessage;
  const allowEncryptedRef = useRef(options.allowEncrypted);
  allowEncryptedRef.current = options.allowEncrypted;
  const loadThumbnailsRef = useRef(options.loadThumbnails);
  loadThumbnailsRef.current = options.loadThumbnails;
  const thumbnailModeRef = useRef(settings.thumbnailMode);
  thumbnailModeRef.current = settings.thumbnailMode;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      loadIdRef.current++;
    };
  }, []);

  const handleFileSelected = async (incomingFile: File) => {
    if (!incomingFile || loadingRef.current) return;
    if (incomingFile.type !== 'application/pdf' && !incomingFile.name.toLowerCase().endsWith('.pdf')) {
      setUploadError({ message: 'Please select a valid PDF file.' });
      return;
    }

    setUploadError(null);
    loadingRef.current = true;
    setIsLoadingFile(true);
    const loadId = ++loadIdRef.current;
    const preview = !options.skipPreview && !options.loadThumbnails;
    const isStale = () => !isMountedRef.current || loadIdRef.current !== loadId;

    try {
      const { inspectPDF, renderAllPageThumbnails } = await import('../../lib/pdfUtils');
      if (isStale()) return;
      const { pageCount: count, previewUrl: url, isEncrypted } = await inspectPDF(incomingFile, preview);
      if (isStale()) return;

      if (isEncrypted && !allowEncryptedRef.current) {
        setUploadError({
          message:
            protectedMessageRef.current?.(incomingFile.name) ??
            `"${incomingFile.name}" is password-protected. Unlock it before ${protectedActionLabelRef.current}.`,
          isProtected: true,
          protectedFile: incomingFile,
        });
        return;
      }
      // Encrypted files may report 0 pages from the inspector (page tree is
      // encrypted) — tools that allow them (Unlock) handle the real count later.
      if (count <= 0 && !(allowEncryptedRef.current && isEncrypted)) {
        setUploadError({ message: `Could not open "${incomingFile.name}". The file appears to be corrupted.` });
        return;
      }

      setFile(incomingFile);
      setPageCount(count);
      setPreviewUrl(url || null);

      const thumbnailMode = thumbnailModeRef.current;
      const compact = thumbnailMode === 'auto' && count > COMPACT_THUMBNAIL_THRESHOLD;
      setThumbnails([]);

      onReadyRef.current?.({ file: incomingFile, pageCount: count, previewUrl: url, isEncrypted });

      if (loadThumbnailsRef.current && thumbnailMode !== 'never') {
        const urls: string[] = [];
        let nextUpdate = 0;
        let pending = false;
        let firstBatch = true;
        const flush = () => {
          if (!pending || isStale()) return;
          pending = false;
          firstBatch = false;
          setThumbnails(urls.slice());
        };
        void renderAllPageThumbnails(incomingFile, (index, url) => {
          if (isStale()) return;
          urls[index] = url;
          pending = true;
          if (!nextUpdate) {
            // Show the first batch immediately, then limit grid updates on long documents.
            nextUpdate = window.setTimeout(() => {
              nextUpdate = 0;
              flush();
            }, firstBatch ? 0 : 100);
          }
        }, undefined, isStale, compact ? 200 : undefined).catch(() => {
          // Page controls remain usable without previews.
        }).finally(() => {
          window.clearTimeout(nextUpdate);
          flush();
        });
      }
    } catch (err) {
      if (isStale()) return;
      setUploadError({
        message:
          err instanceof Error
            ? err.message
            : `Could not open "${incomingFile.name}". The file appears to be corrupted or cannot be opened.`,
      });
    } finally {
      if (!isStale()) {
        loadingRef.current = false;
        setIsLoadingFile(false);
      }
    }
  };

  const handleFileSelectedRef = useRef(handleFileSelected);
  handleFileSelectedRef.current = handleFileSelected;
  const onEscapeRef = useRef(options.onEscapeToHome);
  onEscapeRef.current = options.onEscapeToHome;

  useEffect(() => {
    if (!options.uploadShortcutsEnabled) return;

    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.files;
      if (items && items.length > 0) {
        const pdfFile = Array.from(items).find(
          (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
        );
        if (pdfFile) {
          e.preventDefault();
          void handleFileSelectedRef.current(pdfFile);
        }
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        onEscapeRef.current?.();
      }
    };

    window.addEventListener('paste', handlePaste);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('paste', handlePaste);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [options.uploadShortcutsEnabled]);

  const resetFile = () => {
    loadIdRef.current++;
    loadingRef.current = false;
    setFile(null);
    setPageCount(0);
    setPreviewUrl(null);
    setThumbnails([]);
    setUploadError(null);
    setIsLoadingFile(false);
  };

  return {
    file,
    pageCount,
    previewUrl,
    thumbnails,
    isLoadingFile,
    uploadError,
    setUploadError,
    handleFileSelected,
    resetFile,
  };
}
