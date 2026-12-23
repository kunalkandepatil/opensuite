import React, { useState, useEffect, useRef, useCallback, useLayoutEffect, useMemo } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import './PdfViewer.css';
import { usePdfSearch, type PageMatch } from '../hooks/usePdfSearch';
import { FileText, X } from 'lucide-react';
import { PdfViewerToolbar } from './PdfViewerToolbar';
import { CATEGORY_THEMES } from '../lib/colorThemes';

export interface PdfViewerPageContext {
  pageNumber: number;
  pageIndex: number;
  displayWidth: number;
  displayHeight: number;
  pageSizePt: { width: number; height: number } | null;
}

interface PdfViewerPageProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  displayWidth: number;
  fallbackRatio: number;
  reportRatio: (page: number, ratio: number) => void;
  marks?: PageMatch['marks'];
  selectedMatch: number;
  selectText: boolean;
  renderPageOverlay?: (ctx: PdfViewerPageContext) => React.ReactNode;
}

const PdfViewerPage = React.memo(function PdfViewerPage({
  pdfDoc,
  pageNumber,
  displayWidth,
  fallbackRatio,
  reportRatio, marks, selectedMatch, selectText,
  renderPageOverlay,
}: PdfViewerPageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const textContentCacheRef = useRef<{
    doc: pdfjsLib.PDFDocumentProxy;
    page: number;
    pdfPage: pdfjsLib.PDFPageProxy;
    content: Awaited<ReturnType<pdfjsLib.PDFPageProxy['getTextContent']>>;
  } | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [pageSizePt, setPageSizePt] = useState<{ width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const renderedWidthRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      dragCleanupRef.current?.();
      if (canvas) canvas.width = canvas.height = 0;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || displayWidth <= 0) return;

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    const delayMs = renderedWidthRef.current > 0 && renderedWidthRef.current !== displayWidth ? 50 : 0;

    const timerId = window.setTimeout(async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1 });
        reportRatio(pageNumber, baseVp.width / baseVp.height);
        setPageSizePt((prev) =>
          prev && prev.width === baseVp.width && prev.height === baseVp.height
            ? prev
            : { width: baseVp.width, height: baseVp.height }
        );

        const cssScale = displayWidth / Math.max(1, baseVp.width);
        const targetCssHeight = baseVp.height * cssScale;
        // Bound the preview backing store on high-DPI screens and at high zoom.
        const dpr = Math.min(
          2, window.devicePixelRatio || 1,
          Math.sqrt(8_000_000 / Math.max(1, displayWidth * targetCssHeight)),
          8192 / Math.max(displayWidth, targetCssHeight)
        );
        const renderVp = page.getViewport({ scale: cssScale * dpr });

        canvas.width = Math.max(1, Math.round(renderVp.width));
        canvas.height = Math.max(1, Math.round(renderVp.height));
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        renderTask = page.render({ canvasContext: ctx, viewport: renderVp });
        await renderTask.promise;
        if (!cancelled) {
          setFailed(false);
          renderedWidthRef.current = displayWidth;
        }
      } catch (err: any) {
        if (err?.name !== 'RenderingCancelledException' && err?.name !== 'AbortException' && !cancelled) {
          setFailed(true);
          console.error(`Failed to render page ${pageNumber}:`, err);
        }
      }
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, displayWidth, reportRatio]);

  useEffect(() => {
    const container = textLayerRef.current;
    if (!selectText || !container || displayWidth <= 0 || failed) return;

    let cancelled = false;
    let textLayer: pdfjsLib.TextLayer | null = null;
    const cached = textContentCacheRef.current;
    const hasCache = cached && cached.doc === pdfDoc && cached.page === pageNumber;
    const delayMs = hasCache && renderedWidthRef.current !== displayWidth ? 50 : 0;

    const timerId = window.setTimeout(async () => {
      try {
        let pdfPage: pdfjsLib.PDFPageProxy;
        let textContent: Awaited<ReturnType<pdfjsLib.PDFPageProxy['getTextContent']>>;
        if (hasCache) {
          pdfPage = cached.pdfPage;
          textContent = cached.content;
        } else {
          pdfPage = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;
          textContent = await pdfPage.getTextContent();
          if (cancelled) return;
          textContentCacheRef.current = { doc: pdfDoc, page: pageNumber, pdfPage, content: textContent };
        }

        const baseVp = pdfPage.getViewport({ scale: 1 });
        const cssScale = displayWidth / Math.max(1, baseVp.width);
        const textVp = pdfPage.getViewport({ scale: cssScale });

        container.replaceChildren();
        container.style.setProperty('--scale-factor', String(cssScale));
        textLayer = new pdfjsLib.TextLayer({
          textContentSource: textContent,
          container,
          viewport: textVp,
        });
        await textLayer.render();
        if (cancelled) return;
        // Keeps Chromium from snapping drag selection to the end of the page across gaps between spans.
        const end = document.createElement('div');
        end.className = 'endOfContent';
        container.append(end);
      } catch (err: any) {
        if (err?.name !== 'AbortException' && !cancelled) {
          console.error(`Failed to render text layer for page ${pageNumber}:`, err);
        }
      }
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      textLayer?.cancel();
      container.replaceChildren();
      dragCleanupRef.current?.();
    };
  }, [selectText, pdfDoc, pageNumber, displayWidth, failed]);

  const ratio = pageSizePt ? pageSizePt.width / Math.max(1, pageSizePt.height) : fallbackRatio;
  const displayHeight = Math.round(displayWidth / ratio);

  return (
    <div
      data-page={pageNumber}
      className="watermark-canvas-sheet"
      style={{
        width: displayWidth,
        height: displayHeight,
      }}
    >
      <canvas ref={canvasRef} className="watermark-page-canvas" />
      {failed && <span className="pdf-render-error">Unable to display page {pageNumber}</span>}
      {marks?.map((mark, i) => <i key={i} className={mark.match === selectedMatch ? 'pdf-match is-current' : 'pdf-match'} style={{
        left: mark.x * 100 + '%', top: mark.y * 100 + '%', width: mark.width * 100 + '%', height: mark.height * 100 + '%',
      }} />)}
      {selectText && !failed && (
        <div
          ref={textLayerRef}
          className="pdf-text-layer"
          onPointerDown={() => {
            const el = textLayerRef.current;
            if (!el) return;
            dragCleanupRef.current?.();
            el.classList.add('selecting');
            const clear = () => {
              el.classList.remove('selecting');
              window.removeEventListener('pointerup', clear);
              window.removeEventListener('pointercancel', clear);
              if (dragCleanupRef.current === clear) dragCleanupRef.current = null;
            };
            dragCleanupRef.current = clear;
            window.addEventListener('pointerup', clear);
            window.addEventListener('pointercancel', clear);
          }}
        />
      )}
      {!failed && renderPageOverlay?.({
        pageNumber,
        pageIndex: pageNumber - 1,
        displayWidth,
        displayHeight,
        pageSizePt,
      })}
    </div>
  );
});

interface PdfThumbnailItemProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  isActive: boolean;
  firstPageRatio: number;
  externalThumb?: string;
  cachedThumb?: string;
  onCacheThumb: (pageNumber: number, url: string) => void;
  enqueueThumbRender: (fn: () => Promise<void>) => () => void;
  onSelect: (pageNumber: number) => void;
}

const PdfThumbnailItem: React.FC<PdfThumbnailItemProps> = React.memo(({
  pdfDoc,
  pageNumber,
  isActive,
  firstPageRatio,
  externalThumb,
  cachedThumb,
  onCacheThumb,
  enqueueThumbRender,
  onSelect,
}) => {
  const [thumbUrl, setThumbUrl] = useState<string | null>(() => externalThumb || cachedThumb || null);
  const [hasError, setHasError] = useState(false);
  useEffect(() => {
    if (thumbUrl) return;

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    const cancelQueued = enqueueThumbRender(async () => {
      if (cancelled) return;
      const canvas = document.createElement('canvas');
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseVp = page.getViewport({ scale: 1 });
        const targetWidth = 260;
        const scale = Math.min(targetWidth / Math.max(1, baseVp.width), 360 / Math.max(1, baseVp.height));
        const vp = page.getViewport({ scale });

        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        renderTask = page.render({ canvasContext: ctx, viewport: vp });
        await renderTask.promise;
        if (cancelled) return;

        const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
        if (dataUrl && dataUrl.startsWith('data:image/')) {
          onCacheThumb(pageNumber, dataUrl);
          setThumbUrl(dataUrl);
          setHasError(false);
        }
      } catch {
      } finally {
        renderTask?.cancel();
        canvas.width = 0;
        canvas.height = 0;
      }
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
      cancelQueued();
    };
  }, [thumbUrl, pdfDoc, pageNumber, enqueueThumbRender, onCacheThumb]);

  return (
    <button
      type="button"
      onClick={() => onSelect(pageNumber)}
      aria-label={`Page ${pageNumber}`}
      aria-current={isActive ? "page" : undefined}
      className={`watermark-thumb-item ${isActive ? 'active' : ''}`}
    >
      <div
        className="watermark-thumb-frame"
        style={{ aspectRatio: firstPageRatio, position: 'relative' }}
      >
        {thumbUrl && !hasError ? (
          <img
            src={thumbUrl}
            alt={`Page ${pageNumber}`}
            className="watermark-thumb-img"
            onError={() => setHasError(true)}
          />
        ) : (
          <FileText style={{ width: 20, height: 20, color: '#bbb' }} />
        )}
        <span className="watermark-thumb-pill">{pageNumber}</span>
      </div>
    </button>
  );
});

export interface PdfViewerProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageCount: number;
  railThumbs?: Record<number, string>;
  firstPageRatio: number;
  minZoom?: number;
  maxZoom?: number;
  zoomStep?: number;
  accentColor?: string;
  onActivePageChange?: (page: number) => void;
  renderPageOverlay?: (ctx: PdfViewerPageContext) => React.ReactNode;
}

export function PdfViewer(props: PdfViewerProps) {
  return <Viewer key={props.pdfDoc.loadingTask.docId} {...props} />;
}

const Viewer: React.FC<PdfViewerProps> = ({
  pdfDoc,
  pageCount,
  railThumbs,
  firstPageRatio,
  minZoom = 0.5,
  maxZoom = 2.5,
  zoomStep = 0.15,
  accentColor = CATEGORY_THEMES.PDF,
  onActivePageChange,
  renderPageOverlay,
}) => {
  const [activePage, setActivePage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [isTocOpen, setIsTocOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 1024 : true
  );
  const [viewportWidth, setViewportWidth] = useState(720);
  const [viewportHeight, setViewportHeight] = useState(720);
  const [fitPage, setFitPage] = useState(false);

  const [viewportEl, setViewportEl] = useState<HTMLDivElement | null>(null);
  const [tocScrollEl, setTocScrollEl] = useState<HTMLDivElement | null>(null);

  const [tool, setTool] = useState<'none' | 'pan' | 'select'>('none');
  const pan = tool === 'pan';
  const selectText = tool === 'select';
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [query, setQuery] = useState<string | null>(null);
  const { matches, scanning, failed } = usePdfSearch(pdfDoc, query ?? '');
  const matchesByPage = useMemo(() => {
    const map = new Map<number, PageMatch['marks']>();
    for (const m of matches) map.set(m.page, m.marks);
    return map;
  }, [matches]);
  const [selectedMatch, setSelectedMatch] = useState(0);
  const totalMatches = matches.at(-1)?.endIndex ?? 0;
  const [ratios, setRatios] = useState<Record<number, number>>({});
  const reportRatio = useCallback((page: number, ratio: number) => {
    if (Number.isFinite(ratio) && ratio > 0) {
      setRatios(prev => prev[page] === ratio ? prev : { ...prev, [page]: ratio });
    }
  }, []);
  const [range, setRange] = useState([1, 2]);
  const [thumbStart, setThumbStart] = useState(1);
  const [thumbHeight, setThumbHeight] = useState(156);
  const [thumbCount, setThumbCount] = useState(8);
  const thumbCache = useRef(new Map<number, string>());
  const cacheThumb = useCallback((page: number, url: string) => {
    const cache = thumbCache.current;
    cache.set(page, url);
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
  }, []);
  const enqueueThumb = useMemo(() => {
    let active = 0;
    const queue = new Set<() => Promise<void>>();
    function pump() {
      while (active < 2 && queue.size) {
        const task = queue.values().next().value!;
        queue.delete(task);
        active++;
        task().finally(() => { active--; pump(); });
      }
    }
    return (task: () => Promise<void>) => {
      queue.add(task);
      pump();
      return () => queue.delete(task);
    };
  }, []);

  useEffect(() => { onActivePageChange?.(activePage); }, [activePage, onActivePageChange]);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1025px)');
    const resize = () => setIsTocOpen(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  const padding = useRef(0);
  useLayoutEffect(() => {
    if (!viewportEl) return;
    const measure = () => {
      const style = getComputedStyle(viewportEl);
      padding.current = parseFloat(style.paddingTop);
      setViewportWidth(Math.max(1, viewportEl.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
      setViewportHeight(Math.max(1, viewportEl.clientHeight - padding.current - parseFloat(style.paddingBottom)));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(viewportEl);
    measure();
    return () => observer.disconnect();
  }, [viewportEl]);

  useLayoutEffect(() => {
    if (!tocScrollEl || !isTocOpen) return;
    const measure = () => {
      const height = Math.round((tocScrollEl.clientWidth - 36) / firstPageRatio) + 22;
      setThumbHeight(height);
      setThumbCount(Math.ceil(tocScrollEl.clientHeight / height) + 5);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(tocScrollEl);
    measure();
    return () => observer.disconnect();
  }, [tocScrollEl, firstPageRatio, isTocOpen]);

  useLayoutEffect(() => {
    if (!tocScrollEl || !isTocOpen) return;
    const top = (activePage - 1) * thumbHeight;
    if (top < tocScrollEl.scrollTop || top + thumbHeight > tocScrollEl.scrollTop + tocScrollEl.clientHeight) {
      tocScrollEl.scrollTop = top - (tocScrollEl.clientHeight - thumbHeight) / 2;
      setThumbStart(Math.max(1, Math.floor(tocScrollEl.scrollTop / thumbHeight) - 1));
    }
  }, [activePage, thumbHeight, tocScrollEl, isTocOpen]);

  const width = fitPage
    ? Math.min(viewportWidth, Math.max(1, Math.floor(viewportHeight * (ratios[activePage] ?? firstPageRatio))))
    : Math.round(viewportWidth * zoom);
  const gap = viewportWidth < 600 ? 16 : 26;
  // Compact offsets keep page jumps independent of which sheets are currently mounted.
  const offsets = useMemo(() => {
    const values = new Float64Array(pageCount + 1);
    for (let i = 1; i <= pageCount; i++) {
      values[i] = values[i - 1] + Math.round(width / (ratios[i] ?? firstPageRatio)) + gap;
    }
    return values;
  }, [width, ratios, firstPageRatio, pageCount, gap]);

  const anchor = useRef({ page: 1, fraction: 0 });
  const updateWindow = useCallback(() => {
    if (!viewportEl || !pageCount) return;
    const top = viewportEl.scrollTop;
    const height = viewportEl.clientHeight;
    function pageAt(y: number) {
      let lo = 1, hi = pageCount;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (offsets[mid] - gap / 2 <= y) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }
    const first = pageAt(top - padding.current - 300);
    const last = pageAt(top + height + 300);
    setRange(old => old[0] === first && old[1] === last ? old : [first, last]);
    const leading = pageAt(top);
    const page = pageAt(top + Math.min(0.3 * height, 140, (offsets[leading] - offsets[leading - 1]) / 2));
    anchor.current = { page, fraction: (top - offsets[page - 1]) / (offsets[page] - offsets[page - 1]) };
    setActivePage(page);
  }, [viewportEl, offsets, pageCount, gap]);

  const oldWidth = useRef(width);
  useLayoutEffect(() => {
    if (!viewportEl) return;
    const { page, fraction } = anchor.current;
    viewportEl.scrollTop = offsets[page - 1] + fraction * (offsets[page] - offsets[page - 1]);
    if (oldWidth.current !== width) viewportEl.scrollLeft = (viewportEl.scrollWidth - viewportEl.clientWidth) / 2;
    oldWidth.current = width;
    updateWindow();
  }, [viewportEl, width, offsets, updateWindow]);

  const jump = useCallback((value: number, y = 0) => {
    const page = Math.min(pageCount, Math.max(1, value));
    if (!viewportEl) return;
    viewportEl.scrollTop = offsets[page - 1] + Math.max(0, y * (offsets[page] - offsets[page - 1] - gap) - viewportEl.clientHeight * 0.25);
    updateWindow();
  }, [viewportEl, offsets, pageCount, updateWindow, gap]);
  const selectThumb = useCallback((page: number) => {
    jump(page);
    if (window.innerWidth <= 1024) setIsTocOpen(false);
  }, [jump]);
  const hit = matches.find(page => page.endIndex > selectedMatch);
  const mark = hit?.marks.find(box => box.match === selectedMatch);
  const lastMark = useRef<typeof mark>(undefined);
  useLayoutEffect(() => {
    if (!mark || !hit || !viewportEl) {
      lastMark.current = undefined;
      return;
    }
    if (lastMark.current === mark) return;
    lastMark.current = mark;
    jump(hit.page, mark.y);
    viewportEl.scrollLeft = width * mark.x - viewportEl.clientWidth / 4;
  }, [hit, mark, viewportEl, jump, width]);

  const find = (direction: number) => {
    if (totalMatches) setSelectedMatch(i => (i + direction + totalMatches) % totalMatches);
  };
  const status = !query?.trim() ? '' : totalMatches
    ? (selectedMatch + 1) + '/' + totalMatches
    : scanning ? 'Searching…' : failed ? 'Search incomplete' : 'No matches';
  const changeZoom = (value: number) => {
    setFitPage(false);
    setZoom(Math.max(minZoom, Math.min(maxZoom, value)));
  };
  return (
    <main className="workspace-main watermark-viewer-main" style={{ '--pdf-accent': accentColor } as React.CSSProperties}
      onKeyDown={e => {
        if ((e.target as HTMLElement).closest('input,textarea,[contenteditable=true]')) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        switch (e.key) {
          case 'PageDown': jump(activePage + 1); break;
          case 'PageUp': jump(activePage - 1); break;
          case 'Home': jump(1); break;
          case 'End': jump(pageCount); break;
          case '+': case '=': changeZoom(width / viewportWidth + zoomStep); break;
          case '-': changeZoom(width / viewportWidth - zoomStep); break;
          case '0': changeZoom(1); break;
          case 'Escape':
            if (query !== null) setQuery(null);
            else if (tool !== 'none') setTool('none');
            else if (isTocOpen) setIsTocOpen(false);
            else return;
            break;
          default: return;
        }
        e.preventDefault();
        e.stopPropagation();
      }}>
      <PdfViewerToolbar accentColor={accentColor} pageCount={pageCount} activePage={activePage} onPageChange={jump}
        zoom={width / viewportWidth} onZoomChange={changeZoom} fitPage={fitPage}
        onToggleFit={() => { setZoom(1); setFitPage(value => !value); }}
        minZoom={minZoom} maxZoom={maxZoom} zoomStep={zoomStep}
        isTocOpen={isTocOpen} onToggleToc={() => setIsTocOpen(open => !open)}
        pan={pan} togglePan={() => setTool(current => current === 'pan' ? 'none' : 'pan')}
        selectText={selectText} toggleSelectText={() => setTool(current => current === 'select' ? 'none' : 'select')}
        query={query} setQuery={value => { setSelectedMatch(0); setQuery(value); }} status={status} canJump={totalMatches > 1} find={find} />
      <div className="watermark-viewer-body">
        <div className={'watermark-toc-backdrop ' + (isTocOpen ? 'is-open' : '')} onClick={() => setIsTocOpen(false)} aria-hidden="true" />
        <aside inert={!isTocOpen} aria-label="Page thumbnails" className={'watermark-toc-pane ' + (isTocOpen ? 'is-open' : 'is-collapsed')}>
          <div className="watermark-toc-inner">
            <div className="watermark-toc-header">
              Pages <span>{pageCount}</span>
              <button type="button" onClick={() => setIsTocOpen(false)} className="watermark-toc-mobile-close" aria-label="Close pages panel"><X size={15} /></button>
            </div>
            <div ref={setTocScrollEl} className="watermark-toc-scroll"
              onScroll={e => setThumbStart(Math.max(1, Math.floor(e.currentTarget.scrollTop / thumbHeight) - 1))}>
              {isTocOpen && <div style={{ height: pageCount * thumbHeight, position: 'relative' }}>
                {Array.from({ length: Math.min(thumbCount, pageCount - thumbStart + 1) }, (_, i) => {
                  const page = thumbStart + i;
                  return <div key={page} style={{ position: 'absolute', insetInline: 0, top: (page - 1) * thumbHeight }}>
                    <PdfThumbnailItem pdfDoc={pdfDoc} pageNumber={page} isActive={page === activePage}
                      firstPageRatio={ratios[page] ?? firstPageRatio} externalThumb={railThumbs?.[page]} cachedThumb={thumbCache.current.get(page)}
                      onCacheThumb={cacheThumb} enqueueThumbRender={enqueueThumb} onSelect={selectThumb} />
                  </div>;
                })}
              </div>}
            </div>
          </div>
        </aside>
        <div ref={setViewportEl} tabIndex={0} aria-label="PDF pages" role="region"
          onScroll={updateWindow}
          className={'watermark-canvas-viewport' + (isTocOpen ? ' toc-locked' : '') + (pan ? ' pdf-pan' : '') + (selectText ? ' pdf-select-text' : '')}
          onPointerDown={e => {
            if (!pan || e.button !== 0 || e.pointerType === 'touch') return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX + e.currentTarget.scrollLeft, y: e.clientY + e.currentTarget.scrollTop };
          }}
          onPointerMove={e => {
            if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
            e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY);
          }}
          onLostPointerCapture={() => { drag.current = null; }}>
          <div className="watermark-canvas-stack" style={{ width, height: Math.max(offsets[pageCount] - gap, offsets[pageCount - 1] + viewportHeight) }}>
            {Array.from({ length: Math.min(pageCount, range[1]) - range[0] + 1 }, (_, i) => {
              const page = range[0] + i;
              return <div key={page} style={{ position: 'absolute', top: offsets[page - 1] }}>
                <PdfViewerPage pdfDoc={pdfDoc} pageNumber={page} displayWidth={width}
                  fallbackRatio={ratios[page] ?? firstPageRatio} reportRatio={reportRatio}
                  selectedMatch={selectedMatch} selectText={selectText} marks={matchesByPage.get(page)} renderPageOverlay={renderPageOverlay} />
              </div>;
            })}
          </div>
        </div>
      </div>
    </main>
  );
};
