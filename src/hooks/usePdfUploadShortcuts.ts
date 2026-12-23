import { useEffect, useRef } from 'react';

export function usePdfUploadShortcuts(
  enabled: boolean | undefined,
  handleFileSelected: (file: File) => void,
  onEscapeToHome?: () => void
) {
  const handleFileSelectedRef = useRef(handleFileSelected);
  handleFileSelectedRef.current = handleFileSelected;
  const onEscapeRef = useRef(onEscapeToHome);
  onEscapeRef.current = onEscapeToHome;

  useEffect(() => {
    if (!enabled) return;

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
  }, [enabled]);
}
