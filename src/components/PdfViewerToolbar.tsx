import React, { useState, useEffect } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  PanelLeft,
  Scan,
  MoveHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

import { CATEGORY_THEMES } from '../lib/colorThemes';

export interface PdfPaginationProps {
  pageCount: number;
  activePage: number;
  onPageChange: (page: number) => void;
}

export const PdfPagination: React.FC<PdfPaginationProps> = ({
  pageCount,
  activePage,
  onPageChange,
}) => {
  const [pageInputVal, setPageInputVal] = useState<string>(String(activePage));
  const [isFocused, setIsFocused] = useState<boolean>(false);
  const skipNextBlurCommitRef = React.useRef(false);

  useEffect(() => {
    if (!isFocused) {
      setPageInputVal(String(activePage));
    }
  }, [activePage, isFocused]);

  if (pageCount <= 1) return null;

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/[^0-9]/g, '');
    setPageInputVal(raw);
  };

  const commitValue = () => {
    const parsed = parseInt(pageInputVal, 10);
    if (!isNaN(parsed)) {
      const clamped = Math.max(1, Math.min(pageCount, parsed));
      onPageChange(clamped);
      setPageInputVal(String(clamped));
    } else {
      setPageInputVal(String(activePage));
    }
  };

  return (
    <div className="watermark-toolbar-group">
      <button type="button" disabled={activePage <= 1} onClick={() => onPageChange(activePage - 1)} aria-label="Previous page">
        <ChevronLeft size={16} />
      </button>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '0 4px' }}>
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          value={pageInputVal}
          onFocus={(e) => {
            setIsFocused(true);
            e.target.select();
          }}
          onChange={handleInputChange}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              (e.target as HTMLInputElement).blur();
            } else if (e.key === 'Escape') {
              skipNextBlurCommitRef.current = true;
              setPageInputVal(String(activePage));
              (e.target as HTMLInputElement).blur();
            }
          }}
          onBlur={() => {
            setIsFocused(false);
            if (skipNextBlurCommitRef.current) {
              skipNextBlurCommitRef.current = false;
              return;
            }
            commitValue();
          }}
          aria-label="Current page"
          style={{
            width: Math.max(18, String(pageCount).length * 8 + 4),
            height: 22,
            background: 'transparent',
            borderRadius: 5,
            border: 'none',
            color: isFocused ? '#ffffff' : 'rgba(255, 255, 255, 0.85)',
            fontSize: 12,
            fontWeight: 500,
            textAlign: 'center',
            padding: 0,
            outline: isFocused ? '1px solid var(--category-accent)' : 'none',
            fontVariantNumeric: 'tabular-nums',
            transition: 'color 0.15s ease',
          }}
        />
        <span
          style={{
            fontSize: 12,
            fontWeight: 500,
            color: 'rgba(255, 255, 255, 0.45)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          / {pageCount}
        </span>
      </div>
      <button type="button" disabled={activePage >= pageCount} onClick={() => onPageChange(activePage + 1)} aria-label="Next page">
        <ChevronRight size={16} />
      </button>
    </div>
  );
};

export interface PdfViewerToolbarProps {
  pageCount: number;
  activePage: number;
  onPageChange: (page: number) => void;
  zoom: number;
  onZoomChange: (zoom: number | ((prev: number) => number)) => void;
  minZoom?: number;
  maxZoom?: number;
  zoomStep?: number;
  isTocOpen?: boolean;
  onToggleToc?: () => void;
  hasOutline?: boolean;
  tocTitle?: string;
  accentColor?: string;
  leftSlot?: React.ReactNode;
  rightSlot?: React.ReactNode;
  fitPage: boolean;
  onToggleFit: () => void;
}

export const PdfViewerToolbar: React.FC<PdfViewerToolbarProps> = ({
  pageCount,
  activePage,
  onPageChange,
  zoom,
  onZoomChange,
  minZoom = 0.5,
  maxZoom = 2.5,
  zoomStep = 0.15,
  isTocOpen,
  onToggleToc,
  hasOutline = false,
  tocTitle,
  accentColor = CATEGORY_THEMES.PDF,
  leftSlot,
  rightSlot,
  fitPage,
  onToggleFit,
}) => {
  return (
    <div className="watermark-viewer-topbar">
      <div className="watermark-viewer-controls" style={{ ['--pdf-accent' as string]: accentColor }}>
        <div className="pdf-tools-start">
          {onToggleToc && (
            <button type="button" className="pdf-panel-toggle" aria-pressed={isTocOpen}
              aria-label="Toggle page thumbnails" title="Toggle page thumbnails" onClick={onToggleToc}>
              <PanelLeft size={16} />
              <span>{tocTitle || (hasOutline ? 'Contents' : 'Pages')}</span>
            </button>
          )}
          {leftSlot}
        </div>
        <div className="pdf-tools-end">
          <PdfPagination pageCount={pageCount} activePage={activePage} onPageChange={onPageChange} />
          <div className="watermark-toolbar-group">
            <button type="button" disabled={zoom <= minZoom} aria-label="Zoom out" title="Zoom out"
              onClick={() => onZoomChange(Math.max(minZoom, Number((zoom - zoomStep).toFixed(2))))}>
              <ZoomOut size={16} />
            </button>
            <button type="button" className="pdf-zoom-value" title="Fit width" aria-label="Fit width"
              onClick={() => onZoomChange(1)}>
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" disabled={zoom >= maxZoom} aria-label="Zoom in" title="Zoom in"
              onClick={() => onZoomChange(Math.min(maxZoom, Number((zoom + zoomStep).toFixed(2))))}>
              <ZoomIn size={16} />
            </button>
          </div>
          <button type="button" className="pdf-fit" onClick={onToggleFit} aria-pressed={fitPage}
            aria-label={fitPage ? 'Return to fit width' : 'Fit page'} title={fitPage ? 'Fit width' : 'Fit page'}>
            {fitPage ? <MoveHorizontal size={17} /> : <Scan size={17} />}
          </button>
          {rightSlot}
        </div>
      </div>
    </div>
  );
};

