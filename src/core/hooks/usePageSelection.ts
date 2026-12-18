import { useMemo, useState } from 'react';

/** Convert a sorted page list to a compact range string, e.g. [1,2,3,5] -> "1–3, 5". */
export function pagesToRangeString(pages: number[]): string {
  if (pages.length === 0) return '';
  const sorted = [...pages].sort((a, b) => a - b);
  const rangesArr: string[] = [];
  let start = sorted[0];
  let end = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      rangesArr.push(start === end ? `${start}` : `${start}–${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  rangesArr.push(start === end ? `${start}` : `${start}–${end}`);
  return rangesArr.join(', ');
}

/** Parse a range string like "1-3, 5, 7-9" into a sorted, de-duplicated page list. */
export function parseRangeStringToPages(str: string, maxPages: number): number[] {
  const pagesSet = new Set<number>();
  const parts = str.split(/[,;\s]+/);

  for (const part of parts) {
    if (!part.trim()) continue;
    if (part.includes('-') || part.includes('–')) {
      const [startStr, endStr] = part.split(/[-–]/);
      const start = parseInt(startStr, 10);
      const end = parseInt(endStr, 10);
      if (!isNaN(start) && !isNaN(end)) {
        const s = Math.max(1, Math.min(start, end));
        const e = Math.min(maxPages, Math.max(start, end));
        for (let p = s; p <= e; p++) pagesSet.add(p);
      }
    } else {
      const num = parseInt(part, 10);
      if (!isNaN(num) && num >= 1 && num <= maxPages) {
        pagesSet.add(num);
      }
    }
  }

  return Array.from(pagesSet).sort((a, b) => a - b);
}

export type PageSelectionPreset = 'all' | 'odd' | 'even';

/**
 * Shared page-selection state for tools that operate on a subset of pages.
 * Call `initPages(count)` when a file loads to select every page.
 */
export function usePageSelection() {
  const [pageCount, setPageCount] = useState(0);
  const [selectedPages, setSelectedPages] = useState<number[]>([]);
  const selectedPageSet = useMemo(() => new Set(selectedPages), [selectedPages]);
  const [pagesInputText, setPagesInputText] = useState('');

  const currentPreset: PageSelectionPreset | null = useMemo(() => {
    if (pageCount === 0 || selectedPages.length === 0) return null;
    if (selectedPages.length === pageCount) return 'all';
    const allOdd = Array.from({ length: pageCount }, (_, i) => i + 1).filter((p) => p % 2 !== 0);
    if (selectedPages.length === allOdd.length && selectedPages.every((p, i) => p === allOdd[i])) {
      return 'odd';
    }
    const allEven = Array.from({ length: pageCount }, (_, i) => i + 1).filter((p) => p % 2 === 0);
    if (selectedPages.length === allEven.length && selectedPages.every((p, i) => p === allEven[i])) {
      return 'even';
    }
    return null;
  }, [selectedPages, pageCount]);

  const initPages = (count: number) => {
    setPageCount(count);
    const all = Array.from({ length: count }, (_, i) => i + 1);
    setSelectedPages(all);
    setPagesInputText(pagesToRangeString(all));
  };

  const togglePage = (pageNum: number) => {
    const next = selectedPageSet.has(pageNum)
      ? selectedPages.filter((p) => p !== pageNum)
      : [...selectedPages, pageNum].sort((a, b) => a - b);
    setSelectedPages(next);
    setPagesInputText(pagesToRangeString(next));
  };

  const handlePagesInputChange = (val: string) => {
    setPagesInputText(val);
    setSelectedPages(parseRangeStringToPages(val, pageCount));
  };

  const selectPreset = (type: PageSelectionPreset) => {
    let pages: number[] = [];
    if (type === 'all') {
      pages = Array.from({ length: pageCount }, (_, i) => i + 1);
    } else if (type === 'odd') {
      pages = Array.from({ length: pageCount }, (_, i) => i + 1).filter((p) => p % 2 !== 0);
    } else {
      pages = Array.from({ length: pageCount }, (_, i) => i + 1).filter((p) => p % 2 === 0);
    }
    setSelectedPages(pages);
    setPagesInputText(pagesToRangeString(pages));
  };

  const resetSelection = () => {
    setPageCount(0);
    setSelectedPages([]);
    setPagesInputText('');
  };

  return {
    selectedPageSet,
    selectedPages,
    pagesInputText,
    currentPreset,
    initPages,
    togglePage,
    handlePagesInputChange,
    selectPreset,
    resetSelection,
  };
}
