import { Button, ButtonGroup } from '@unbrn/ui/Button';
import { Tooltip } from '@unbrn/ui/Tooltip';
import { createPortal } from 'react-dom';
import { Input } from '@unbrn/ui/Input';
import { useState, useRef, useEffect } from 'react';
import { ChevronLeft, ChevronRight, Hand, Minus, MoveHorizontal, PanelLeft, Plus, Scan, Search, TextSelect, X } from 'lucide-react';

function ToolButton(props: React.ComponentProps<typeof Button>) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const hide = () => setAnchor(null);
  useEffect(() => {
    if (!anchor) return;
    const dismiss = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
    window.addEventListener('keydown', dismiss, true);
    window.addEventListener('resize', hide);
    window.addEventListener('scroll', hide, true);
    return () => {
      window.removeEventListener('keydown', dismiss, true);
      window.removeEventListener('resize', hide);
      window.removeEventListener('scroll', hide, true);
    };
  }, [anchor]);

  const center = anchor ? anchor.left + anchor.width / 2 : 0;
  const edge = props['aria-label'] === 'Toggle page thumbnails' ? 90 : 50;
  const left = anchor ? Math.max(edge, Math.min(window.innerWidth - edge, center)) : 0;
  return (
    <>
      <Button {...props}
        onPointerEnter={(e: React.PointerEvent<HTMLButtonElement>) => { if (e.pointerType !== 'touch') setAnchor(e.currentTarget.getBoundingClientRect()); }}
        onPointerLeave={hide} onPointerDown={hide}
        onFocus={(e: React.FocusEvent<HTMLButtonElement>) => { if (e.currentTarget.matches(':focus-visible')) setAnchor(e.currentTarget.getBoundingClientRect()); }}
        onBlur={hide} />
      {anchor && !props.disabled && createPortal(
        <Tooltip visible position="bottom" content={props['aria-label']} accentColor="#29292f"
          styles={{
            root: { position: 'fixed', top: anchor.bottom, left, height: 0, zIndex: 1000, pointerEvents: 'none' },
            arrow: { left: 'calc(50% + ' + (center - left) + 'px)' },
          }}>
          <span />
        </Tooltip>, document.body,
      )}
    </>
  );
}

interface Props {
  accentColor: string;
  pageCount: number;
  activePage: number;
  onPageChange: (page: number) => void;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  minZoom: number;
  maxZoom: number;
  zoomStep: number;
  isTocOpen: boolean;
  onToggleToc: () => void;
  fitPage: boolean;
  onToggleFit: () => void;
  pan: boolean;
  togglePan: () => void;
  selectText: boolean;
  toggleSelectText: () => void;
  query: string | null;
  setQuery: (value: string | null) => void;
  status: string;
  canJump: boolean;
  find: (direction: number) => void;
}

export function PdfViewerToolbar({
  accentColor, pageCount, activePage, onPageChange, zoom, onZoomChange, minZoom, maxZoom, zoomStep,
  isTocOpen, onToggleToc, fitPage, onToggleFit, pan, togglePan, selectText, toggleSelectText, query, setQuery, status, canJump, find,
}: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const adjust = (dir: number) => onZoomChange(Math.min(maxZoom, Math.max(minZoom, +(zoom + dir * zoomStep).toFixed(2))));
  const fitLabel = fitPage ? 'Fit width' : 'Fit page';
  const pageField = useRef<HTMLInputElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const searching = query !== null;
  useEffect(() => {
    if (pageField.current) pageField.current.inputMode = 'numeric';
  }, []);
  useEffect(() => {
    if (searching) searchField.current?.focus();
  }, [searching]);

  const toggle = (active: boolean) => ({
    variant: 'duo' as const,
    accentColor: active ? accentColor : '#ffffff',
  });

  return (
    <div className="pdf-bar">
      <div className="watermark-viewer-controls" role="group" aria-label="PDF controls">
        <div className="pdf-tools-start">
          <ToolButton size={2} {...toggle(isTocOpen)} className="pdf-panel-toggle" aria-pressed={isTocOpen}
            aria-label="Toggle page thumbnails" onClick={onToggleToc}
            icon={<PanelLeft size={20} />}>
            <span className="pdf-pages-label">Pages</span>
          </ToolButton>
          <ToolButton size={2} {...toggle(searching)} aria-label="Find in PDF" aria-expanded={searching}
            onClick={() => setQuery(searching ? null : '')} icon={<Search size={20} />} />
          <ToolButton size={2} {...toggle(pan)} aria-label="Hand tool" aria-pressed={pan}
            onClick={togglePan} icon={<Hand size={20} />} />
          <ToolButton size={2} {...toggle(selectText)} aria-label="Select text" aria-pressed={selectText}
            onClick={toggleSelectText} icon={<TextSelect size={20} />} />
        </div>
        <div className="watermark-toolbar-group pdf-pagination">
          <ToolButton size={2} variant="ghost" disabled={activePage <= 1} onClick={() => onPageChange(activePage - 1)}
            aria-label="Previous page" icon={<ChevronLeft size={20} />} />
          <div className="pdf-page-position" onClick={() => pageField.current?.focus()} onFocus={() => pageField.current?.select()}
            onBlur={() => { if (draft) onPageChange(Number(draft)); setDraft(null); }}
            onKeyDown={e => {
              if (e.key === 'Escape') { e.stopPropagation(); setDraft(null); }
              if (e.key === 'Enter') pageField.current?.blur();
            }}>
            <Input ref={pageField} label="Current page" size={2} variant="filled"
              style={{ width: Math.max(1, String(draft ?? activePage).length) + 0.5 + 'ch' }}
              value={draft ?? activePage} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft(e.target.value.replace(/\D/g, ''))} />
            <span>of {pageCount}</span>
          </div>
          <ToolButton size={2} variant="ghost" disabled={activePage >= pageCount} onClick={() => onPageChange(activePage + 1)}
            aria-label="Next page" icon={<ChevronRight size={20} />} />
        </div>
        <div className="pdf-tools-end">
          <ButtonGroup variant="duo" accentColor="#ffffff" className="watermark-toolbar-group">
            <ToolButton size={2} disabled={zoom <= minZoom} aria-label="Zoom out"
              onClick={() => adjust(-1)} icon={<Minus size={19} />} />
            <ToolButton size={2} className="pdf-zoom-value" aria-label="Fit width" onClick={() => onZoomChange(1)}>
              {Math.round(zoom * 100)}%
            </ToolButton>
            <ToolButton size={2} disabled={zoom >= maxZoom} aria-label="Zoom in"
              onClick={() => adjust(1)} icon={<Plus size={19} />} />
          </ButtonGroup>
          <ToolButton size={2} {...toggle(fitPage)} onClick={onToggleFit} aria-pressed={fitPage} aria-label={fitLabel}
            icon={fitPage ? <MoveHorizontal size={20} /> : <Scan size={20} />} />
        </div>
      </div>
      {searching && (
        <div className="pdf-find">
          <div className="pdf-find-field" onKeyDown={e => {
            if (e.key === 'Enter') find(e.shiftKey ? -1 : 1);
            if (e.key === 'Escape') { e.stopPropagation(); setQuery(null); }
          }}>
            <Input ref={searchField} label="Find text" leftIcon={<Search size={19} />} fullWidth
              variant="filled" size={2} placeholder="Find in PDF"
              value={query} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)} />
          </div>
          <span role="status">{status}</span>
          <ToolButton size={2} variant="ghost" disabled={!canJump} onClick={() => find(-1)} aria-label="Previous match" icon={<ChevronLeft size={19} />} />
          <ToolButton size={2} variant="ghost" disabled={!canJump} onClick={() => find(1)} aria-label="Next match" icon={<ChevronRight size={19} />} />
          <ToolButton size={2} variant="ghost" aria-label="Close search" onClick={() => setQuery(null)} icon={<X size={19} />} />
        </div>
      )}
    </div>
  );
}
