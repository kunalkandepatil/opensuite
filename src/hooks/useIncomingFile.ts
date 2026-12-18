import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * Loads `File` or `File[]` passed via React Router `location.state`
 * (tool chaining, protected-PDF unlock redirects, or PWA Share Target)
 * and clears navigation state immediately to avoid replaying on history changes.
 */
export function useIncomingFile(
  onFile: (file: File) => void,
  onFiles?: (files: File[]) => void
): void {
  const location = useLocation();
  const navigate = useNavigate();
  const onFileRef = useRef(onFile);
  const onFilesRef = useRef(onFiles);
  onFileRef.current = onFile;
  onFilesRef.current = onFiles;

  useEffect(() => {
    const incomingState = location.state as { file?: unknown; files?: unknown } | null;
    const incomingList = Array.isArray(incomingState?.files)
      ? incomingState.files.filter((item): item is File => item instanceof File)
      : [];
    const singleFile = incomingState?.file instanceof File ? incomingState.file : undefined;

    if (incomingList.length === 0 && !singleFile) return;

    // StrictMode replays mount effects. Only the surviving effect should consume the file.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      navigate(location.pathname, { replace: true, state: null });
      if (incomingList.length && onFilesRef.current) {
        onFilesRef.current(incomingList);
      } else {
        const file = incomingList[0] ?? singleFile;
        if (file) onFileRef.current(file);
      }
    });
    return () => { cancelled = true; };
  }, [location.state, location.pathname, navigate]);
}
