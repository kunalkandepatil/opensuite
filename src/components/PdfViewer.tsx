import React, { useState, useEffect, useRef, useCallback, useLayoutEffect } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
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
  viewportRoot: HTMLDivElement | null;
  registerPageEl: (pageNum: number, el: HTMLDivElement | null) => void;
  renderPageOverlay?: (ctx: PdfViewerPageContext) => React.ReactNode;
}

const PdfViewerPage = React.memo(function PdfViewerPage({
  pdfDoc,
  pageNumber,
  displayWidth,
  fallbackRatio,
  viewportRoot,
  registerPageEl,
  renderPageOverlay,
}: PdfViewerPageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pageSizePt, setPageSizePt] = useState<{ width: number; height: number } | null>(null);
  const [isVisible, setIsVisible] = useState(pageNumber <= 2);
  const renderedWidthRef = useRef<number>(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setIsVisible(entry.isIntersecting);
        }
      },
      { root: viewportRoot, rootMargin: '900px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [viewportRoot]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!isVisible) {
      // Release off-screen canvas backing store to keep memory bounded on large PDFs
      if (canvas && (canvas.width > 0 || canvas.height > 0)) {
        canvas.width = 0;
        canvas.height = 0;
        renderedWidthRef.current = 0;
      }
      return;
    }

    if (!canvas || displayWidth <= 0) return;

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    const delayMs = renderedWidthRef.current > 0 && renderedWidthRef.current !== displayWidth ? 50 : 0;

    const timerId = window.setTimeout(async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1 });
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
        canvas.style.width = `${displayWidth}px`;
        canvas.style.height = `${Math.round(targetCssHeight)}px`;

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        renderTask = page.render({ canvasContext: ctx, viewport: renderVp });
        await renderTask.promise;
        if (!cancelled) {
          renderedWidthRef.current = displayWidth;
        }
      } catch (err: any) {
        if (err?.name !== 'RenderingCancelledException' && err?.name !== 'AbortException' && !cancelled) {
          console.error(`Failed to render page ${pageNumber}:`, err);
        }
      }
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, displayWidth, isVisible]);

  const ratio = pageSizePt ? pageSizePt.width / Math.max(1, pageSizePt.height) : fallbackRatio;
  const displayHeight = Math.round(displayWidth / ratio);

  return (
    <div
      ref={(el) => {
        containerRef.current = el;
        registerPageEl(pageNumber, el);
      }}
      data-page={pageNumber}
      className="watermark-canvas-sheet"
      style={{
        width: displayWidth,
        height: displayHeight,
      }}
    >
      <canvas ref={canvasRef} className="watermark-page-canvas" />
      {renderPageOverlay?.({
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
  tocScrollRoot: HTMLDivElement | null;
  enqueueThumbRender: (fn: () => Promise<void>) => () => void;
  registerItemEl: (pageNumber: number, el: HTMLButtonElement | null) => void;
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
  tocScrollRoot,
  enqueueThumbRender,
  registerItemEl,
  onSelect,
}) => {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(() => externalThumb || cachedThumb || null);
  const [hasError, setHasError] = useState(false);
  const [shouldRender, setShouldRender] = useState(false);

  useEffect(() => {
    setThumbUrl(externalThumb || cachedThumb || null);
    setHasError(false);
    setShouldRender(false);
  }, [pdfDoc, externalThumb, cachedThumb, pageNumber]);

  useEffect(() => {
    if (thumbUrl) return;
    const el = btnRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        setShouldRender(entries.some((e) => e.isIntersecting));
      },
      { root: tocScrollRoot, rootMargin: '350px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [tocScrollRoot, thumbUrl]);

  useEffect(() => {
    if (!shouldRender || thumbUrl) return;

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
        // Ignore cancelled or transient thumbnail errors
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
  }, [shouldRender, thumbUrl, pdfDoc, pageNumber, enqueueThumbRender, onCacheThumb]);

  return (
    <button
      ref={(el) => {
        btnRef.current = el;
        registerItemEl(pageNumber, el);
      }}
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

export const PdfViewer: React.FC<PdfViewerProps> = ({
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
  const [pageRatio, setPageRatio] = useState(firstPageRatio);
  const [viewportEl, setViewportEl] = useState<HTMLDivElement | null>(null);
  const [tocScrollEl, setTocScrollEl] = useState<HTMLDivElement | null>(null);

  const pageElementsRef = useRef<Record<number, HTMLDivElement | null>>({});
  const tocItemRefs = useRef<Record<number, HTMLElement | null>>({});
  const scrollRafRef = useRef<number | null>(null);
  const readingPosition = useRef({ page: 1, fraction: 0 });
  const thumbCacheRef = useRef<Map<number, string>>(new Map());
  const thumbQueueRef = useRef<Array<{ run: () => Promise<void>; cancelled: boolean }>>([]);
  const thumbActiveRef = useRef(0);
  const prevPdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(pdfDoc);

  if (prevPdfDocRef.current !== pdfDoc) {
    prevPdfDocRef.current = pdfDoc;
    thumbCacheRef.current.clear();
    thumbQueueRef.current.forEach((item) => {
      item.cancelled = true;
    });
    thumbQueueRef.current = [];
  }

  useEffect(() => {
    setActivePage(1);
    setZoom(1);
    setFitPage(false);
    readingPosition.current = { page: 1, fraction: 0 };
  }, [pdfDoc]);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1025px)');
    const updatePanel = () => setIsTocOpen(desktop.matches);
    desktop.addEventListener('change', updatePanel);
    return () => desktop.removeEventListener('change', updatePanel);
  }, []);

  const pumpThumbQueue = useCallback(() => {
    const maxConcurrency = 2;
    while (thumbActiveRef.current < maxConcurrency && thumbQueueRef.current.length > 0) {
      const next = thumbQueueRef.current.shift();
      if (!next || next.cancelled) continue;
      thumbActiveRef.current++;
      next.run().finally(() => {
        thumbActiveRef.current--;
        window.setTimeout(pumpThumbQueue, 0);
      });
    }
  }, []);

  const enqueueThumbRender = useCallback((fn: () => Promise<void>) => {
    const entry = { run: fn, cancelled: false };
    thumbQueueRef.current.push(entry);
    pumpThumbQueue();
    return () => {
      entry.cancelled = true;
    };
  }, [pumpThumbQueue]);

  const handleCacheThumb = useCallback((pageNum: number, url: string) => {
    thumbCacheRef.current.set(pageNum, url);
  }, []);

  useEffect(() => {
    onActivePageChange?.(activePage);
  }, [activePage, onActivePageChange]);

  useLayoutEffect(() => {
    if (!viewportEl) return;
    const measure = () => {
      const style = getComputedStyle(viewportEl);
      setViewportWidth(viewportEl.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
      setViewportHeight(viewportEl.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewportEl);
    return () => observer.disconnect();
  }, [viewportEl]);

  useEffect(() => {
    if (!fitPage) return;
    let stale = false;
    pdfDoc.getPage(activePage).then(page => {
      if (stale) return;
      const view = page.getViewport({ scale: 1 });
      setPageRatio(view.width / view.height);
    }).catch(() => {});
    return () => { stale = true; };
  }, [activePage, fitPage, pdfDoc]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!tocScrollEl || !isTocOpen) return;
    const itemEl = tocItemRefs.current[activePage];
    if (!itemEl) return;
    const railRect = tocScrollEl.getBoundingClientRect();
    const itemRect = itemEl.getBoundingClientRect();
    if (itemRect.top < railRect.top + 20 || itemRect.bottom > railRect.bottom - 20) {
      tocScrollEl.scrollTop += itemRect.top - railRect.top - (railRect.height - itemRect.height) / 2;
    }
  }, [activePage, tocScrollEl, isTocOpen]);

  const registerPageEl = useCallback((pageNum: number, el: HTMLDivElement | null) => {
    if (el) {
      pageElementsRef.current[pageNum] = el;
    } else {
      delete pageElementsRef.current[pageNum];
    }
  }, []);

  const registerItemEl = useCallback((pageNum: number, el: HTMLButtonElement | null) => {
    if (el) {
      tocItemRefs.current[pageNum] = el;
    } else {
      delete tocItemRefs.current[pageNum];
    }
  }, []);

  const jumpToPage = useCallback((pageNum: number) => {
    const clamped = Math.max(1, Math.min(pageCount || 1, pageNum));
    readingPosition.current = { page: clamped, fraction: 0 };
    setActivePage(clamped);
    const targetEl = pageElementsRef.current[clamped];
    if (targetEl && viewportEl) {
      const vpRect = viewportEl.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();
      const top = viewportEl.scrollTop + targetRect.top - vpRect.top - parseFloat(getComputedStyle(viewportEl).paddingTop);
      viewportEl.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
    }
  }, [pageCount, viewportEl]);

  const handleCloseToc = useCallback(() => setIsTocOpen(false), []);
  const handleToggleToc = useCallback(() => setIsTocOpen((prev) => !prev), []);
  const handleSelectTocPage = useCallback((pageNum: number) => {
    jumpToPage(pageNum);
    if (typeof window !== 'undefined' && window.innerWidth <= 1024) {
      setIsTocOpen(false);
    }
  }, [jumpToPage]);

  const handleViewportScroll = useCallback(() => {
    if (!viewportEl || pageCount <= 0) return;
    if (scrollRafRef.current !== null) return;

    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const viewportTop = viewportEl.getBoundingClientRect().top;
      const anchorY = viewportTop + viewportEl.clientHeight * 0.35;

      // Compare page edges so a short landscape sheet beside a tall one still wins.
      let lo = 1;
      let hi = pageCount;
      let bestPage = activePage;
      let bestDist = Infinity;

      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const el = pageElementsRef.current[mid];
        if (!el) break;

        const { top, bottom, height } = el.getBoundingClientRect();
        const dist = Math.max(top - anchorY, anchorY - bottom, 0);

        if (dist < bestDist) {
          bestDist = dist;
          bestPage = mid;
          readingPosition.current = { page: mid, fraction: Math.max(0, viewportTop - top) / Math.max(1, height) };
        }

        if (dist === 0) break;
        if (bottom < anchorY) {
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }

      if (bestPage !== activePage) {
        setActivePage(bestPage);
      }
    });
  }, [viewportEl, pageCount, activePage]);

  const fitWidth = Math.max(1, viewportWidth);
  const canvasDisplayWidth = fitPage
    ? Math.min(fitWidth, Math.max(1, Math.floor(viewportHeight * pageRatio)))
    : Math.round(fitWidth * zoom);

  // Keep the current sheet in view as its predecessors change height.
  const previousWidth = useRef(canvasDisplayWidth);
  useLayoutEffect(() => {
    const changed = previousWidth.current !== canvasDisplayWidth;
    previousWidth.current = canvasDisplayWidth;
    const sheet = pageElementsRef.current[activePage];
    if (!viewportEl || !sheet || !changed) return;
    const { page, fraction } = readingPosition.current;
    const top = sheet.getBoundingClientRect().top - viewportEl.getBoundingClientRect().top;
    const offset = !fitPage && page === activePage && fraction > 0
      ? fraction * sheet.offsetHeight : -parseFloat(getComputedStyle(viewportEl).paddingTop);
    viewportEl.scrollTop += top + offset;
    viewportEl.scrollLeft = (viewportEl.scrollWidth - viewportEl.clientWidth) / 2;
  }, [viewportEl, activePage, canvasDisplayWidth, fitPage]);

  return (
    <main className="workspace-main watermark-viewer-main">
      <PdfViewerToolbar
        pageCount={pageCount}
        activePage={activePage}
        onPageChange={jumpToPage}
        zoom={canvasDisplayWidth / fitWidth}
        onZoomChange={value => { setFitPage(false); setZoom(value); }}
        fitPage={fitPage}
        onToggleFit={() => { setZoom(1); setFitPage(value => !value); }}
        minZoom={minZoom}
        maxZoom={maxZoom}
        zoomStep={zoomStep}
        isTocOpen={isTocOpen}
        onToggleToc={handleToggleToc}
        hasOutline={false}
        accentColor={accentColor}
      />

      <div className="watermark-viewer-body" style={{ ['--pdf-accent' as string]: accentColor }}>
        <div
          className={`watermark-toc-backdrop ${isTocOpen ? 'is-open' : ''}`}
          onClick={handleCloseToc}
          aria-hidden="true"
        />
        <aside inert={!isTocOpen} aria-label="Page thumbnails" className={`watermark-toc-pane ${isTocOpen ? 'is-open' : 'is-collapsed'}`}>
          <div className="watermark-toc-inner">
            <div className="watermark-toc-header">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  width: '100%',
                }}
              >
                <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', color: 'rgba(255,255,255,0.45)' }}>
                  PAGES
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.45)', fontVariantNumeric: 'tabular-nums' }}>
                    {pageCount}
                  </span>
                  <button
                    type="button"
                    onClick={handleCloseToc}
                    className="watermark-toc-mobile-close"
                    aria-label="Close pages panel"
                  >
                    <X style={{ width: 14, height: 14 }} />
                  </button>
                </div>
              </div>
            </div>

            <div ref={setTocScrollEl} className="watermark-toc-scroll is-thumbs">
              {isTocOpen && Array.from({ length: pageCount }, (_, i) => {
                const pageNum = i + 1;
                return (
                  <PdfThumbnailItem
                    key={pageNum}
                    pdfDoc={pdfDoc}
                    pageNumber={pageNum}
                    isActive={activePage === pageNum}
                    firstPageRatio={firstPageRatio}
                    externalThumb={railThumbs?.[pageNum]}
                    cachedThumb={thumbCacheRef.current.get(pageNum)}
                    onCacheThumb={handleCacheThumb}
                    tocScrollRoot={tocScrollEl}
                    enqueueThumbRender={enqueueThumbRender}
                    registerItemEl={registerItemEl}
                    onSelect={handleSelectTocPage}
                  />
                );
              })}
            </div>
          </div>
        </aside>

        <div
          ref={setViewportEl}
          onScroll={handleViewportScroll}
          className={`watermark-canvas-viewport ${isTocOpen ? 'toc-locked' : ''}`}
        >
          <div className="watermark-canvas-stack">
            {Array.from({ length: pageCount }, (_, i) => {
              const p = i + 1;
              return (
                <PdfViewerPage
                  key={p}
                  pdfDoc={pdfDoc}
                  pageNumber={p}
                  displayWidth={canvasDisplayWidth}
                  fallbackRatio={firstPageRatio}
                  viewportRoot={viewportEl}
                  registerPageEl={registerPageEl}
                  renderPageOverlay={renderPageOverlay}
                />
              );
            })}
          </div>
        </div>
      </div>
    </main>
  );
};
