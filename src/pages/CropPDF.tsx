import { drawnBox, usePageBoxDrag } from '../hooks/usePageBoxDrag';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  Crop as CropIcon,
  AlertCircle,
  Info,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
import { Select } from '@unbrn/ui/Select';
import { Slider } from '@unbrn/ui/Slider';
import { Input } from '@unbrn/ui/Input';
import { Switch } from '../components/Switch';
import { Alert } from '@unbrn/ui/Alert';
import { ConfirmLeaveModal } from '../components/ConfirmLeaveModal';
import { ExportCard } from '../components/ExportCard';
import { PdfViewer } from '../components/PdfViewer';
import { WorkspaceSidebarHeader, WorkspaceSheetHeader } from '../components/WorkspaceHeader';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { useIncomingFile } from '../hooks/useIncomingFile';
import { useSettings } from '../context/SettingsContext';
import { CATEGORY_THEMES, ALERT_THEMES } from '../lib/colorThemes';
import { formatBytes } from '../lib/formatBytes';
import { ToolShell } from '../core/shell/ToolShell';
import { WorkspaceLayout } from '../core/shell/WorkspaceLayout';
import { useToolFile } from '../core/hooks/useToolFile';
import { useToolResult, downloadObjectUrl } from '../core/hooks/useToolResult';
import { useToolChoicesPersistence } from '../core/hooks/useToolChoicesPersistence';
import { loadToolChoices } from '../lib/toolChoices';
import { buildPdfChainActions } from '../lib/toolChains';
import { cropPDFWorker, type CropBoxPct } from '../workers/CropPDF/cropClient';

if (typeof window !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

type CropStep = 'upload' | 'workspace' | 'download';

type CropResultUi = {
  blob: Blob;
  url: string;
  filename: string;
  size: number;
  pageCount: number;
};
type CropApplyScope = 'all' | 'current' | 'odd' | 'even' | 'custom';
type CropPresetId = 'custom' | 'trim5' | 'trim10' | 'trim15' | 'ratio16_9' | 'ratio4_3' | 'ratio1_1' | 'full';

const CROP_PRESET_OPTIONS = [
  { value: 'custom', label: 'Custom (Drag or Sliders)' },
  { value: 'trim5', label: 'Trim Margins (5%)' },
  { value: 'trim10', label: 'Trim Margins (10%)' },
  { value: 'trim15', label: 'Trim Margins (15%)' },
  { value: 'ratio16_9', label: '16:9 Widescreen' },
  { value: 'ratio4_3', label: '4:3 Standard' },
  { value: 'ratio1_1', label: '1:1 Square' },
  { value: 'full', label: 'Full Page (No Trim)' },
];

const APPLY_SCOPE_OPTIONS = [
  { value: 'all', label: 'All pages' },
  { value: 'current', label: 'Per page (current only)' },
  { value: 'odd', label: 'Odd pages only' },
  { value: 'even', label: 'Even pages only' },
  { value: 'custom', label: 'Custom page range' },
];

function parsePageRanges(rangeText: string, pageCount: number): number[] {
  const result = new Set<number>();
  const parts = rangeText.split(',');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) continue;
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-').map((s) => s.trim());
      const start = parseInt(startStr, 10);
      const end = parseInt(endStr, 10);
      if (Number.isFinite(start) && Number.isFinite(end)) {
        const lo = Math.max(1, Math.min(start, end));
        const hi = Math.min(pageCount, Math.max(start, end));
        for (let p = lo; p <= hi; p++) result.add(p - 1);
      }
    } else {
      const p = parseInt(part, 10);
      if (Number.isFinite(p) && p >= 1 && p <= pageCount) {
        result.add(p - 1);
      }
    }
  }
  return Array.from(result).sort((a, b) => a - b);
}

interface CropPageOverlayProps {
  displayWidth: number;
  displayHeight: number;
  cropBox: CropBoxPct | null;
  onSetCropBox: (box: CropBoxPct) => void;
}

type DragMode =
  | { kind: 'draw' }
  | { kind: 'move'; orig: CropBoxPct }
  | { kind: 'resize'; handle: 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se'; orig: CropBoxPct };

const INVERTED_CURSORS = {
  crosshair: `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M12 2v20M2 12h20" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round"/><path d="M12 2v20M2 12h20" stroke="#000000" stroke-width="1.5" stroke-linecap="round"/></svg>')}") 12 12, crosshair`,
  move: `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M12 2l3 3h-2v6h6V9l3 3-3 3v-2h-6v6h2l-3 3-3-3h2v-6H5v2l-3-3 3-3v2h6V5H9l3-3z" fill="#000000" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round"/></svg>')}") 12 12, move`,
  ns: `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M12 2l4 4h-2.5v12H16l-4 4-4-4h2.5V6H8l4-4z" fill="#000000" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round"/></svg>')}") 12 12, ns-resize`,
  ew: `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M2 12l4-4v2.5h12V8l4 4-4 4v-2.5H6V16l-4-4z" fill="#000000" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round"/></svg>')}") 12 12, ew-resize`,
  nwse: `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M4 4l5.5.5-1.8 1.8 10 10 1.8-1.8L20 20l-5.5-.5 1.8-1.8-10-10-1.8 1.8L4 4z" fill="#000000" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round"/></svg>')}") 12 12, nwse-resize`,
  nesw: `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M20 4l-.5 5.5-1.8-1.8-10 10 1.8 1.8L4 20l.5-5.5 1.8 1.8 10-10-1.8-1.8L20 4z" fill="#000000" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round"/></svg>')}") 12 12, nesw-resize`,
};

const CropPageOverlay: React.FC<CropPageOverlayProps> = ({
  displayWidth,
  displayHeight,
  cropBox,
  onSetCropBox,
}) => {
  const { overlayRef, previewRef, begin } = usePageBoxDrag();

  const startDrag = (e: React.PointerEvent<HTMLDivElement>, mode: DragMode) => {
    begin(e, (start, end, rect) => {
      if (mode.kind === 'draw') return drawnBox(start, end, rect);
      const minW = Math.max(0.04, 16 / rect.width);
      const minH = Math.max(0.04, 16 / rect.height);
      const dxPct = (end.x - start.x) / rect.width;
      const dyPct = (end.y - start.y) / rect.height;
      const o = mode.orig;

      if (mode.kind === 'move') {
        const nextX = Math.max(0, Math.min(1 - o.widthPct, o.xPct + dxPct));
        const nextY = Math.max(0, Math.min(1 - o.heightPct, o.yPct + dyPct));
        return { xPct: nextX, yPct: nextY, widthPct: o.widthPct, heightPct: o.heightPct };
      }

      let left = o.xPct;
      let top = o.yPct;
      let right = o.xPct + o.widthPct;
      let bottom = o.yPct + o.heightPct;
      const h = mode.handle;

      if (h.includes('w')) left = Math.max(0, Math.min(right - minW, o.xPct + dxPct));
      if (h.includes('e')) right = Math.min(1, Math.max(left + minW, o.xPct + o.widthPct + dxPct));
      if (h.includes('n')) top = Math.max(0, Math.min(bottom - minH, o.yPct + dyPct));
      if (h.includes('s')) bottom = Math.min(1, Math.max(top + minH, o.yPct + o.heightPct + dyPct));

      return {
        xPct: left,
        yPct: top,
        widthPct: Math.max(minW, right - left),
        heightPct: Math.max(minH, bottom - top),
      };
    }, (next, rect) => {
      if (next.widthPct >= Math.max(0.04, 16 / rect.width) &&
          next.heightPct >= Math.max(0.04, 16 / rect.height)) {
        onSetCropBox(next);
      }
    });
  };

  const activeBox = cropBox ?? { xPct: 0, yPct: 0, widthPct: 1, heightPct: 1 };
  const _dimsReady = displayWidth > 0 && displayHeight > 0;

  return (
    <div
      ref={overlayRef}
      className="crop-page-interactive"
      onPointerDown={(e) => startDrag(e, { kind: 'draw' })}
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        cursor: INVERTED_CURSORS.crosshair,
        touchAction: 'none',
        userSelect: 'none',
        zIndex: 10,
      }}
    >
      {_dimsReady && (
        <div
          ref={previewRef}
          onPointerDown={(e) => startDrag(e, { kind: 'move', orig: activeBox })}
          style={{
            display: cropBox ? 'block' : 'none',
            position: 'absolute',
            left: `${activeBox.xPct * 100}%`,
            top: `${activeBox.yPct * 100}%`,
            width: `${activeBox.widthPct * 100}%`,
            height: `${activeBox.heightPct * 100}%`,
            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.55)',
            cursor: INVERTED_CURSORS.move,
            boxSizing: 'border-box',
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: 0,
              border: '1.5px solid #ffffff',
              mixBlendMode: 'difference',
              pointerEvents: 'none',
            }}
          >
            <div className="crop-guides">
              <div style={{ position: 'absolute', left: '33.333%', top: 0, bottom: 0, width: 1, background: '#fff' }} />
              <div style={{ position: 'absolute', left: '66.666%', top: 0, bottom: 0, width: 1, background: '#fff' }} />
              <div style={{ position: 'absolute', top: '33.333%', left: 0, right: 0, height: 1, background: '#fff' }} />
              <div style={{ position: 'absolute', top: '66.666%', left: 0, right: 0, height: 1, background: '#fff' }} />
            </div>
          </div>

          {(
            [
              { id: 'n', style: { top: -8, left: '50%', transform: 'translateX(-50%)', width: 28, height: 16, cursor: INVERTED_CURSORS.ns }, bar: { width: 22, height: 3 } },
              { id: 's', style: { bottom: -8, left: '50%', transform: 'translateX(-50%)', width: 28, height: 16, cursor: INVERTED_CURSORS.ns }, bar: { width: 22, height: 3 } },
              { id: 'w', style: { left: -8, top: '50%', transform: 'translateY(-50%)', width: 16, height: 28, cursor: INVERTED_CURSORS.ew }, bar: { width: 3, height: 22 } },
              { id: 'e', style: { right: -8, top: '50%', transform: 'translateY(-50%)', width: 16, height: 28, cursor: INVERTED_CURSORS.ew }, bar: { width: 3, height: 22 } },
            ] as const
          ).map((edge) => (
            <div
              key={edge.id}
              onPointerDown={(e) => startDrag(e, { kind: 'resize', handle: edge.id, orig: activeBox })}
              style={{
                position: 'absolute',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 2,
                mixBlendMode: 'difference',
                ...edge.style,
              }}
            >
              <span
                style={{
                  display: 'block',
                  background: '#ffffff',
                  borderRadius: 2,
                  ...edge.bar,
                }}
              />
            </div>
          ))}

          {(
            [
              { id: 'nw', pos: { top: -8, left: -8, cursor: INVERTED_CURSORS.nwse }, border: { borderTop: '3px solid #fff', borderLeft: '3px solid #fff', top: 6, left: 6 } },
              { id: 'ne', pos: { top: -8, right: -8, cursor: INVERTED_CURSORS.nesw }, border: { borderTop: '3px solid #fff', borderRight: '3px solid #fff', top: 6, right: 6 } },
              { id: 'sw', pos: { bottom: -8, left: -8, cursor: INVERTED_CURSORS.nesw }, border: { borderBottom: '3px solid #fff', borderLeft: '3px solid #fff', bottom: 6, left: 6 } },
              { id: 'se', pos: { bottom: -8, right: -8, cursor: INVERTED_CURSORS.nwse }, border: { borderBottom: '3px solid #fff', borderRight: '3px solid #fff', bottom: 6, right: 6 } },
            ] as const
          ).map((corner) => (
            <div
              key={corner.id}
              onPointerDown={(e) => startDrag(e, { kind: 'resize', handle: corner.id, orig: activeBox })}
              style={{
                position: 'absolute',
                width: 20,
                height: 20,
                zIndex: 3,
                mixBlendMode: 'difference',
                ...corner.pos,
              }}
            >
              <span
                style={{
                  position: 'absolute',
                  width: 12,
                  height: 12,
                  ...corner.border,
                }}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const CropPDF: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [step, setStep] = useState<CropStep>('upload');
  const [activePage, setActivePage] = useState(1);
  const [firstPageRatio, setFirstPageRatio] = useState(0.77);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);

  const [rememberedChoices] = useState(() =>
    loadToolChoices<{ applyScope?: CropApplyScope; cropPreset?: CropPresetId }>('crop-pdf')
  );
  const rememberChoices = settings.rememberToolChoices;
  const [applyScope, setApplyScope] = useState<CropApplyScope>(
    rememberChoices ? (rememberedChoices.applyScope ?? 'all') : 'all'
  );
  const [pageRangeText, setPageRangeText] = useState('1');
  const [cropPreset, setCropPreset] = useState<CropPresetId>(
    rememberChoices ? (rememberedChoices.cropPreset ?? 'custom') : 'custom'
  );

  useToolChoicesPersistence('crop-pdf', { applyScope, cropPreset });
  const [sharedCrop, setSharedCrop] = useState<CropBoxPct | null>(null);
  const [perPageCrops, setPerPageCrops] = useState<Record<number, CropBoxPct>>({});
  const [scrubMetadata, setScrubMetadata] = useState(settings.scrubMetadata);

  const [isProcessing, setIsProcessing] = useState(false);
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const renderIdRef = useRef(0);

  const { result, setResult, clearResult } = useToolResult<CropResultUi>();
  const {
    file,
    pageCount,
    isLoadingFile,
    uploadError,
    setUploadError,
    handleFileSelected,
    resetFile,
  } = useToolFile({
    skipPreview: true,
    protectedActionLabel: 'cropping',
    protectedMessage: () => 'This PDF is password-protected. Please unlock it with Unlock PDF first.',
    uploadShortcutsEnabled: step === 'upload',
    onEscapeToHome: () => navigate('/'),
    onReady: ({ file: readyFile }) => {
      const currentLoadId = ++renderIdRef.current;
      void (async () => {
        try {
          const buffer = await readyFile.arrayBuffer();
          pdfDocRef.current?.destroy();
          pdfDocRef.current = null;
          const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
          const loadedPdf = await loadingTask.promise;
          if (!isMountedRef.current || renderIdRef.current !== currentLoadId) {
            loadedPdf.destroy().catch(() => {});
            return;
          }
          pdfDocRef.current = loadedPdf;
          setPdfDoc(loadedPdf);
          setActivePage(1);
          setSharedCrop(null);
          setPerPageCrops({});
          try {
            const page1 = await loadedPdf.getPage(1);
            const vp1 = page1.getViewport({ scale: 1 });
            if (vp1.height > 0) setFirstPageRatio(vp1.width / vp1.height);
          } catch {
            setFirstPageRatio(0.77);
          }
          setActionError(null);
          setStep('workspace');
        } catch {
          if (renderIdRef.current !== currentLoadId) return;
          setUploadError({ message: 'Could not open this PDF. The file may be corrupt or invalid.' });
        }
      })();
    },
  });

  const handleReset = () => {
    resetFile();
    clearResult();
    renderIdRef.current++;
    pdfDocRef.current?.destroy();
    pdfDocRef.current = null;
    setPdfDoc(null);
    setActivePage(1);
    setSharedCrop(null);
    setPerPageCrops({});
    setCropPreset('custom');
    setPageRangeText('1');
    setActionError(null);
    setStep('upload');
  };

  const {
    isLeaveConfirmOpen,
    handleLeaveCancel,
    handleLeaveConfirm,
  } = useLeaveGuard(step === 'workspace', () => handleReset());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      renderIdRef.current++;
      pdfDocRef.current?.destroy();
      pdfDocRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (showMobileOptions || isLeaveConfirmOpen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [showMobileOptions, isLeaveConfirmOpen]);

  useIncomingFile((incomingFile) => {
    handleFileSelected(incomingFile);
  });

  const customPageSet = React.useMemo(
    () => new Set(parsePageRanges(pageRangeText, pageCount)),
    [pageRangeText, pageCount]
  );

  const getCropForPage = (pageIndex: number): CropBoxPct | null => {
    if (applyScope === 'current') {
      return perPageCrops[pageIndex] || null;
    }
    if (applyScope === 'odd') {
      return (pageIndex + 1) % 2 === 1 ? sharedCrop : null;
    }
    if (applyScope === 'even') {
      return (pageIndex + 1) % 2 === 0 ? sharedCrop : null;
    }
    if (applyScope === 'custom') {
      return customPageSet.has(pageIndex) ? sharedCrop : null;
    }
    return sharedCrop;
  };

  const handleSetCropForPage = (pageIndex: number, box: CropBoxPct, fromPreset = false) => {
    if (!fromPreset) {
      setCropPreset('custom');
    }
    if (applyScope === 'current') {
      setPerPageCrops((prev) => ({ ...prev, [pageIndex]: box }));
    } else {
      setSharedCrop(box);
    }
  };

  const handleSelectPreset = (preset: CropPresetId) => {
    setCropPreset(preset);
    const pageIdx = activePage - 1;
    if (preset === 'trim5') {
      handleSetCropForPage(pageIdx, { xPct: 0.05, yPct: 0.05, widthPct: 0.9, heightPct: 0.9 }, true);
    } else if (preset === 'trim10') {
      handleSetCropForPage(pageIdx, { xPct: 0.1, yPct: 0.1, widthPct: 0.8, heightPct: 0.8 }, true);
    } else if (preset === 'trim15') {
      handleSetCropForPage(pageIdx, { xPct: 0.15, yPct: 0.15, widthPct: 0.7, heightPct: 0.7 }, true);
    } else if (preset === 'full') {
      handleSetCropForPage(pageIdx, { xPct: 0, yPct: 0, widthPct: 1, heightPct: 1 }, true);
    } else if (preset === 'ratio16_9' || preset === 'ratio4_3' || preset === 'ratio1_1') {
      const targetAspect = preset === 'ratio16_9' ? 16 / 9 : preset === 'ratio4_3' ? 4 / 3 : 1;
      const pageAspect = Math.max(0.2, firstPageRatio || 0.77);
      let widthPct = 1;
      let heightPct = pageAspect / targetAspect;
      if (heightPct > 1) {
        heightPct = 1;
        widthPct = targetAspect / pageAspect;
      }
      widthPct = Math.max(0.1, Math.min(1, widthPct));
      heightPct = Math.max(0.1, Math.min(1, heightPct));
      handleSetCropForPage(
        pageIdx,
        {
          xPct: (1 - widthPct) / 2,
          yPct: (1 - heightPct) / 2,
          widthPct,
          heightPct,
        },
        true
      );
    }
  };

  const hasAnyCrop =
    applyScope === 'current'
      ? Object.keys(perPageCrops).length > 0
      : Boolean(sharedCrop);

  const handleApplyCrop = async () => {
    if (!file || !hasAnyCrop || isProcessing) return;
    setIsProcessing(true);
    setActionError(null);

    try {
      const pageCrops: Record<number, CropBoxPct> = {};
      for (let i = 0; i < pageCount; i++) {
        const c = getCropForPage(i);
        if (c) pageCrops[i] = c;
      }

      const res = await cropPDFWorker(file, pageCrops, undefined, scrubMetadata);
      if (!isMountedRef.current) {
        URL.revokeObjectURL(res.url);
        return;
      }

      const base = file.name.replace(/\.[^/.]+$/, '');
      const outName = `${base}-cropped.pdf`;

      setResult({
        blob: res.blob,
        url: res.url,
        filename: outName,
        size: res.size,
        pageCount: res.pageCount,
      });
      setStep('download');
      setShowMobileOptions(false);

      if (settings.autoDownload) {
        downloadObjectUrl(res.url, outName);
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setActionError(err?.message || 'Failed to crop PDF. Please try again.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsProcessing(false);
      }
    }
  };

  const activeBox = getCropForPage(activePage - 1);
  const topMarginPct = activeBox ? Math.round(activeBox.yPct * 100) : 0;
  const leftMarginPct = activeBox ? Math.round(activeBox.xPct * 100) : 0;
  const rightMarginPct = activeBox ? Math.max(0, Math.round((1 - activeBox.xPct - activeBox.widthPct) * 100)) : 0;
  const bottomMarginPct = activeBox ? Math.max(0, Math.round((1 - activeBox.yPct - activeBox.heightPct) * 100)) : 0;

  const updateEdgeMargin = (edge: 'top' | 'bottom' | 'left' | 'right', rawPct: number) => {
    const base = activeBox || { xPct: 0, yPct: 0, widthPct: 1, heightPct: 1 };
    let top = base.yPct;
    let left = base.xPct;
    let right = Math.max(0, 1 - base.xPct - base.widthPct);
    let bottom = Math.max(0, 1 - base.yPct - base.heightPct);
    const val = Math.max(0, Math.min(0.45, rawPct / 100));

    if (edge === 'top') top = Math.min(val, 0.92 - bottom);
    if (edge === 'bottom') bottom = Math.min(val, 0.92 - top);
    if (edge === 'left') left = Math.min(val, 0.92 - right);
    if (edge === 'right') right = Math.min(val, 0.92 - left);

    handleSetCropForPage(activePage - 1, {
      xPct: left,
      yPct: top,
      widthPct: Math.max(0.08, 1 - left - right),
      heightPct: Math.max(0.08, 1 - top - bottom),
    });
  };

  const targetPageCount = React.useMemo(() => {
    if (applyScope === 'all') return pageCount;
    if (applyScope === 'odd') return Math.ceil(pageCount / 2);
    if (applyScope === 'even') return Math.floor(pageCount / 2);
    if (applyScope === 'custom') return customPageSet.size;
    return Object.keys(perPageCrops).length;
  }, [applyScope, pageCount, customPageSet, perPageCrops]);

  const renderOptionsContent = () => (
    <div className="option-stack">
      <div className="option-note">
        <Info />
        <div>
          Drag the crop handles or set exact margins below.
        </div>
      </div>

      {actionError && (
        <div style={{ marginBottom: 6 }}>
          <Alert
            variant="duo"
            color={ALERT_THEMES.error.alert}
            title="Crop Failed"
            description={actionError}
            icon={<AlertCircle style={{ width: 16, height: 16 }} />}
            onClose={() => setActionError(null)}
          />
        </div>
      )}

      <div
        className="option-card"
      >
        <div
          className="option-heading option-between"
        >
          <span>
            Crop Area
          </span>
          {hasAnyCrop && (
            <button
              type="button"
              onClick={() => {
                setSharedCrop(null);
                setPerPageCrops({});
                setCropPreset('custom');
              }}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'rgba(255,100,100,0.75)',
                fontSize: 11,
                fontWeight: 500,
                cursor: 'pointer',
                padding: '2px 6px',
                borderRadius: 6,
                transition: 'all 0.15s',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = 'rgba(255,80,80,0.12)';
                e.currentTarget.style.color = '#ff6b6b';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'transparent';
                e.currentTarget.style.color = 'rgba(255,100,100,0.75)';
              }}
            >
              Reset
            </button>
          )}
        </div>
        <div className="option-body">
          <div>
            <div className="option-label">
              Preset
            </div>
            <Select
              options={CROP_PRESET_OPTIONS}
              value={cropPreset}
              onChange={(val: any) => handleSelectPreset(val as CropPresetId)}
              accentColor="#5b5b5b21"
              size={2}
            />
          </div>

          {(
            [
              { key: 'top', label: 'Top Margin', value: topMarginPct },
              { key: 'bottom', label: 'Bottom Margin', value: bottomMarginPct },
              { key: 'left', label: 'Left Margin', value: leftMarginPct },
              { key: 'right', label: 'Right Margin', value: rightMarginPct },
            ] as const
          ).map((edge) => (
            <div key={edge.key}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="option-label option-inline">
                  {edge.label}
                </span>
                <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.55)', fontVariantNumeric: 'tabular-nums' }}>
                  {edge.value}%
                </span>
              </div>
              <Slider
                value={edge.value}
                onChange={(v: number) => updateEdgeMargin(edge.key, v)}
                min={0}
                max={45}
                step={1}
                size={2}
                accentColor={CATEGORY_THEMES.PDF}
              />
            </div>
          ))}

          {activeBox && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingTop: 10,
                borderTop: '1px solid rgba(255,255,255,0.06)',
                fontSize: 12,
                color: 'rgba(255,255,255,0.7)',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <span style={{ color: 'rgba(255,255,255,0.45)' }}>Selected Area</span>
              <span style={{ fontWeight: 600 }}>
                {Math.round(activeBox.widthPct * 100)}% × {Math.round(activeBox.heightPct * 100)}%
              </span>
            </div>
          )}
        </div>
      </div>

      <div
        className="option-card"
      >
        <div
          className="option-heading"
        >
          <span>
            Apply To
          </span>
        </div>
        <div style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <div className="option-label">
              Page Range
            </div>
            <Select
              options={APPLY_SCOPE_OPTIONS}
              value={applyScope}
              onChange={(val: any) => setApplyScope(val as CropApplyScope)}
              accentColor="#5b5b5b21"
              size={2}
            />
          </div>

          {applyScope === 'custom' && (
            <div>
              <Input
                value={pageRangeText}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPageRangeText(e.target.value)}
                placeholder="e.g. 1-3, 5"
                size={2}
                variant="outlined"
                accentColor="#ffffff5a"
              />
            </div>
          )}

          <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.45)', fontVariantNumeric: 'tabular-nums' }}>
            {applyScope === 'current'
              ? `Cropped ${targetPageCount} of ${pageCount} pages individually`
              : `Applying to ${targetPageCount} of ${pageCount} pages`}
          </div>
        </div>
      </div>

      <div
        className="option-card" style={{ overflow: 'hidden' }}
      >
        <div
          className="option-heading"
        >
          <span>Security</span>
        </div>
        <div style={{ padding: '0 14px' }}>
          <Switch
            checked={scrubMetadata}
            onChange={(checked: boolean) => setScrubMetadata(checked)}
            label="Scrub metadata"
            description="Remove author, title and dates"
            variant="filled"
            accentColor={CATEGORY_THEMES.PDF}
            styles={{
              root: { padding: '12px 0' },
              label: { fontSize: 13, fontWeight: 500, color: '#fff' },
              description: { fontSize: 11, color: 'rgba(255,255,255,0.4)' },
            }}
          />
        </div>
      </div>
    </div>
  );

  return (
    <ToolShell category="pdf">
      {step === 'upload' && (
        <UploadPage
          onFiles={files => handleFileSelected(files[0])}
          loading={isLoadingFile && "Preparing PDF to crop..."}
        >
          {uploadError && (
            <div style={{ width: '100%', marginBottom: 16 }}>
              <Alert
                variant="duo"
                color={ALERT_THEMES.error.alert}
                title="Cannot Open PDF"
                description={uploadError.message}
                icon={<AlertCircle style={{ width: 18, height: 18 }} />}
                onClose={() => setUploadError(null)}
              />
            </div>
          )}
        </UploadPage>
      )}

      {step === 'workspace' && file && pdfDoc && (
        <WorkspaceLayout
          containerClassName="workspace-container watermark-workspace-container"
          hideMainWrapper
          sidebarHeader={
            <WorkspaceSidebarHeader
              title="CROP PDF"
              summary={`${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<CropIcon style={{ width: 17, height: 17 }} />}
            />
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="CROP PDF"
              summary={`${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<CropIcon style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
            />
          }
          options={renderOptionsContent()}
          actionLabel="Apply Crop"
          onAction={handleApplyCrop}
          actionDisabled={!hasAnyCrop || isProcessing}
          actionLoading={isProcessing}
          actionAccentColor={CATEGORY_THEMES.PDF}
          actionButtonStyle={{ height: 48, borderRadius: 14, fontSize: 15, fontWeight: 600 }}
          mobileFooterStyle={{ paddingTop: 16 }}
          showMobileOptions={showMobileOptions}
          onShowMobileOptions={() => setShowMobileOptions(true)}
          onCloseMobileOptions={() => setShowMobileOptions(false)}
        >

          <PdfViewer
            pdfDoc={pdfDoc}
            pageCount={pageCount}
            firstPageRatio={firstPageRatio}
            onActivePageChange={setActivePage}
            renderPageOverlay={({ pageIndex, displayWidth, displayHeight }) => (
              <CropPageOverlay
                displayWidth={displayWidth}
                displayHeight={displayHeight}
                cropBox={getCropForPage(pageIndex)}
                onSetCropBox={(box) => handleSetCropForPage(pageIndex, box)}
              />
            )}
          />

        </WorkspaceLayout>
      )}

      {step === 'download' && result && (
        <ExportCard
          restart={{ label: "Crop another PDF", onClick: handleReset }}
          filename={result.filename}
          meta={`${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(result.size)}`}
          accentColor={CATEGORY_THEMES.PDF}
          chainActions={buildPdfChainActions('crop-pdf', result.blob, result.filename, navigate)}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
        />
      )}

      <ConfirmLeaveModal
        opened={isLeaveConfirmOpen}
        onCancel={handleLeaveCancel}
        onConfirm={handleLeaveConfirm}
      />
    </ToolShell>
  );
};
