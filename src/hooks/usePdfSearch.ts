import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

import type { TextItem, TextStyle } from 'pdfjs-dist/types/src/display/api';

type View = ReturnType<import('pdfjs-dist').PDFPageProxy['getViewport']>;

function matchBox(item: TextItem, style: TextStyle, view: View, ctx: CanvasRenderingContext2D,
  from: number, to: number) {
  const [a, b, c, d, x, y] = item.transform;
  ctx.font = '100px "' + item.fontName + '", ' + (style?.fontFamily || 'sans-serif');
  const length = ctx.measureText(item.str).width;
  const fraction = (offset: number) => length
    ? ctx.measureText(item.str.slice(0, offset)).width / length
    : offset / item.str.length;
  const rtl = item.dir === 'rtl';
  const left = rtl ? 1 - fraction(to) : fraction(from);
  const right = rtl ? 1 - fraction(from) : fraction(to);
  const angle = Math.atan2(b, a) - (style?.vertical ? Math.PI / 2 : 0);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const advance = style?.vertical ? item.height : item.width;
  const height = Math.hypot(c, d);
  const top = height * (style?.ascent || 0.85);
  const point = (along: number, up: number) => view.convertToViewportPoint(
    x + along * advance * cos - up * sin, y + along * advance * sin + up * cos);
  const corners = [point(left, top), point(right, top), point(left, top - height), point(right, top - height)];
  const xs = corners.map(p => p[0] / view.width);
  const ys = corners.map(p => p[1] / view.height);
  return {
    x: Math.min(...xs), y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
  };
}

export interface PageMatch {
  page: number;
  endIndex: number;
  marks: { match: number; x: number; y: number; width: number; height: number }[];
}

export function usePdfSearch(doc: PDFDocumentProxy, query: string) {
  const index = useRef(new Map<number, string>());
  const indexedChars = useRef(0);
  useEffect(() => {
    index.current.clear();
    indexedChars.current = 0;
  }, [doc]);
  const [matches, setMatches] = useState<PageMatch[]>([]);
  const [scanning, setScanning] = useState(false);
  const [failed, setFailed] = useState(0);

  useEffect(() => {
    const needle = query.trim().toLowerCase().replace(/\s+/g, ' ');
    setMatches([]);
    setScanning(!!needle);
    setFailed(0);
    if (!needle) return;
    let stopped = false;
    const timer = window.setTimeout(async () => {
      const ctx = document.createElement('canvas').getContext('2d')!;
      const hits: PageMatch[] = [];
      let errors = 0;
      let count = 0;
      for (let number = 1; number <= doc.numPages && !stopped; number++) {
        const cached = index.current.get(number);
        if (cached !== undefined && !cached.includes(needle)) continue;
        try {
          const page = await doc.getPage(number);
          if (stopped) return;
          const view = page.getViewport({ scale: 1 });
          const { items, styles } = await page.getTextContent();
          if (stopped) return;
          let text = '';
          const runs = [];
          for (const item of items) {
            if (!('str' in item)) continue;
            const start = text.length;
            const str = item.str.toLowerCase().replace(/\s+/g, ' ');
            text += str;
            if (item.hasEOL && !text.endsWith(' ')) text += ' ';
            if (!str.trim()) continue;
            runs.push({ start, end: start + str.length, item });
          }
          if (cached === undefined && indexedChars.current + text.length <= 2_000_000) {
            index.current.set(number, text);
            indexedChars.current += text.length;
          }
          const positions: number[] = [];
          for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) positions.push(at);
          if (positions.length) {
            const marks: PageMatch['marks'] = [];
            let i = 0;
            for (const { item, start, end } of runs) {
              while (positions[i] + needle.length <= start) i++;
              if (i >= positions.length) break;
              if (positions[i] >= end) continue;
              const offsets = [0];
              for (const part of item.str.matchAll(/\s+|\S/gu)) {
                const size = /^\s/.test(part[0]) ? 1 : part[0].toLowerCase().length;
                for (let k = 0; k < size; k++) offsets.push(part.index! + part[0].length);
              }
              for (let j = i; positions[j] < end; j++) {
                const from = offsets[Math.max(0, positions[j] - start)];
                const to = offsets[Math.min(end, positions[j] + needle.length) - start];
                marks.push({
                  match: count + j,
                  ...matchBox(item, styles[item.fontName], view, ctx, from, to),
                });
              }
            }
            count += positions.length;
            hits.push({ page: number, marks, endIndex: count });
            if (hits.length === 1 || hits.length % 10 === 0) setMatches([...hits]);
          }
        } catch {
          errors++;
        }
        if (number % 5 === 0) await new Promise(resolve => window.setTimeout(resolve, 0));
      }
      if (!stopped) {
        setMatches(hits);
        setFailed(errors);
        setScanning(false);
      }
    }, 300);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [doc, query]);
  return { matches, scanning, failed };
}
