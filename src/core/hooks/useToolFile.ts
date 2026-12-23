import { DamagedPdfError } from '../../lib/pdfRecovery';
import { usePdfUploadShortcuts } from '../../hooks/usePdfUploadShortcuts';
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
  protectedFile?: File;
  damagedFile?: File;
}

export function protectedPdfError(file: File): ToolUploadError {
  return {
    message: `"${file.name}" is password-protected and must be unlocked first.`,
    protectedFile: file,
  };
}

interface UseToolFileOptions {
  allowEncrypted?: boolean;
  loadThumbnails?: boolean;
  skipPreview?: boolean;
  onReady?: (info: ToolFileReadyInfo) => void;
  uploadShortcutsEnabled?: boolean;
  onEscapeToHome?: () => void;
}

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
        setUploadError(protectedPdfError(incomingFile));
        return;
      }
      // Encrypted files may report 0 pages (encrypted page tree); tools with allowEncrypted handle the count later.
      if (count <= 0 && !(allowEncryptedRef.current && isEncrypted)) {
        setUploadError(new DamagedPdfError(incomingFile));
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
            nextUpdate = window.setTimeout(() => {
              nextUpdate = 0;
              flush();
            }, firstBatch ? 0 : 100);
          }
        }, undefined, isStale, compact ? 200 : undefined).catch(() => {
        }).finally(() => {
          window.clearTimeout(nextUpdate);
          flush();
        });
      }
    } catch (err) {
      if (isStale()) return;
      setUploadError(err instanceof DamagedPdfError ? err : {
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

  usePdfUploadShortcuts(options.uploadShortcutsEnabled, handleFileSelected, options.onEscapeToHome);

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
