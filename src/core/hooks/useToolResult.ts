import { useEffect, useRef, useState } from 'react';

/**
 * Result state with centralized object-URL lifecycle: setting a new result
 * (or clearing it) revokes the previous URL, and unmount revokes the last one.
 */
export function useToolResult<T extends { url: string }>() {
  const [result, setResultState] = useState<T | null>(null);
  const resultUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (result?.url) window.dispatchEvent(new Event('opensuite:output-ready'));
  }, [result?.url]);

  useEffect(() => {
    return () => {
      if (resultUrlRef.current) {
        URL.revokeObjectURL(resultUrlRef.current);
        resultUrlRef.current = null;
      }
    };
  }, []);

  const setResult = (next: T | null) => {
    if (resultUrlRef.current && resultUrlRef.current !== next?.url) {
      URL.revokeObjectURL(resultUrlRef.current);
    }
    resultUrlRef.current = next?.url ?? null;
    setResultState(next);
  };

  const clearResult = () => setResult(null);

  return { result, setResult, clearResult };
}

/** Trigger a browser download for an object URL (shared by auto-download and ExportCard). */
export function downloadObjectUrl(url: string, filename: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
