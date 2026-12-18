import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import * as pdfjsLib from 'pdfjs-dist';
import {
  AlertCircle,
  Info,
  LockOpen,
  Stamp,
  Grid,
  Trash2,
} from 'lucide-react';
import { Dropzone } from '@unbrn/ui/Dropzone';
import { UploadPage } from '../components/UploadPage';
import { Button, ButtonGroup } from '@unbrn/ui/Button';
import { Badge } from '@unbrn/ui/Badge';
import { Input } from '@unbrn/ui/Input';
import { Select } from '@unbrn/ui/Select';
import { Slider } from '@unbrn/ui/Slider';
import { ColorPicker } from '@unbrn/ui/ColorPicker';
import { Alert } from '@unbrn/ui/Alert';
import { ConfirmLeaveModal } from '../components/ConfirmLeaveModal';
import { ExportCard } from '../components/ExportCard';
import { PdfViewer } from '../components/PdfViewer';
import { WorkspaceSidebarHeader, WorkspaceSheetHeader } from '../components/WorkspaceHeader';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { useIncomingFile } from '../hooks/useIncomingFile';
import { useSettings } from '../context/SettingsContext';
import { formatBytes } from '../lib/formatBytes';
import { ToolShell } from '../core/shell/ToolShell';
import { WorkspaceLayout } from '../core/shell/WorkspaceLayout';
import { useToolFile } from '../core/hooks/useToolFile';
import { useToolResult, downloadObjectUrl } from '../core/hooks/useToolResult';
import { useToolChoicesPersistence } from '../core/hooks/useToolChoicesPersistence';
import { loadToolChoices } from '../lib/toolChoices';
import {
  watermarkPDFWorker,
  type WatermarkFontFamily,
  type WatermarkPosition,
} from '../workers/WatermarkPDF/watermarkClient';
import { buildPdfChainActions } from '../lib/toolChains';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type WatermarkStep = 'upload' | 'workspace' | 'download';

interface RememberedWatermarkChoices {
  mode?: 'text' | 'image';
  text?: string;
  font?: WatermarkFontFamily;
  fontSize?: number;
  color?: string;
  imageScale?: number;
  opacity?: number;
  rotation?: number;
  position?: WatermarkPosition;
}

type WatermarkResult = {
  blob: Blob;
  url: string;
  size: number;
  pageCount: number;
  filename: string;
};

const GRID_POSITIONS: Array<{ id: Exclude<WatermarkPosition, 'tile'>; label: string }> = [
  { id: 'top-left', label: 'Top Left' },
  { id: 'top-center', label: 'Top Center' },
  { id: 'top-right', label: 'Top Right' },
  { id: 'center-left', label: 'Center Left' },
  { id: 'center', label: 'Center' },
  { id: 'center-right', label: 'Center Right' },
  { id: 'bottom-left', label: 'Bottom Left' },
  { id: 'bottom-center', label: 'Bottom Center' },
  { id: 'bottom-right', label: 'Bottom Right' },
];

const FONT_OPTIONS: Array<{ value: WatermarkFontFamily; label: string }> = [
  { value: 'helvetica', label: 'Helvetica (Sans)' },
  { value: 'times', label: 'Times Roman (Serif)' },
  { value: 'courier', label: 'Courier (Mono)' },
];

const PREVIEW_FONT_STACK: Record<WatermarkFontFamily, string> = {
  helvetica: 'Helvetica, Arial, sans-serif',
  times: '"Times New Roman", Times, serif',
  courier: '"Courier New", Courier, monospace',
};

/**
 * Parse 1-based range strings like "1-3, 5, 7-9" into sorted unique 0-based page indices.
 */
function parsePageRanges(rangeText: string, pageCount: number): number[] {
  const indices = new Set<number>();
  const parts = rangeText.split(',').map((s) => s.trim()).filter(Boolean);

  for (const part of parts) {
    if (part.includes('-')) {
      const [rawStart, rawEnd] = part.split('-').map((n) => parseInt(n.trim(), 10));
      if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) continue;
      const start = Math.max(1, Math.min(rawStart, rawEnd));
      const end = Math.min(pageCount, Math.max(rawStart, rawEnd));
      for (let p = start; p <= end; p++) {
        indices.add(p - 1);
      }
    } else {
      const single = parseInt(part, 10);
      if (Number.isFinite(single) && single >= 1 && single <= pageCount) {
        indices.add(single - 1);
      }
    }
  }

  return Array.from(indices).sort((a, b) => a - b);
}

function getPreviewPositionStyles(pos: Exclude<WatermarkPosition, 'tile'>): React.CSSProperties {
  const top = pos.startsWith('top') ? '12%' : pos.startsWith('bottom') ? '88%' : '50%';
  const left = pos.endsWith('left') ? '14%' : pos.endsWith('right') ? '86%' : '50%';
  return {
    top,
    left,
    position: 'absolute',
  };
}

export const WatermarkPDF: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [step, setStep] = useState<WatermarkStep>('upload');
  const [firstPageRatio, setFirstPageRatio] = useState(0.77);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const renderIdRef = useRef(0);
  const [outputFilename, setOutputFilename] = useState('document-watermarked.pdf');
  const [isProcessing, setIsProcessing] = useState(false);
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Watermark configuration (reusable choices remembered across visits;
  // the image file itself is never saved)
  const [rememberedChoices] = useState(
    () => loadToolChoices<RememberedWatermarkChoices>('watermark-pdf')
  );
  const rememberChoices = settings.rememberToolChoices;
  const [mode, setMode] = useState<'text' | 'image'>(
    rememberChoices ? (rememberedChoices.mode ?? 'text') : 'text'
  );
  const [text, setText] = useState(
    rememberChoices ? (rememberedChoices.text ?? 'CONFIDENTIAL') : 'CONFIDENTIAL'
  );
  const [font, setFont] = useState<WatermarkFontFamily>(
    rememberChoices ? (rememberedChoices.font ?? 'helvetica') : 'helvetica'
  );
  const [fontSize, setFontSize] = useState(
    rememberChoices ? (rememberedChoices.fontSize ?? 42) : 42
  );
  const [color, setColor] = useState(rememberChoices ? (rememberedChoices.color ?? '#000000') : '#000000');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageScale, setImageScale] = useState(
    rememberChoices ? (rememberedChoices.imageScale ?? 35) : 35
  );
  const [opacity, setOpacity] = useState(rememberChoices ? (rememberedChoices.opacity ?? 25) : 25); // percentage 5-100
  const [rotation, setRotation] = useState(
    rememberChoices ? (rememberedChoices.rotation ?? -45) : -45
  );
  const [position, setPosition] = useState<WatermarkPosition>(
    rememberChoices ? (rememberedChoices.position ?? 'center') : 'center'
  );

  useToolChoicesPersistence('watermark-pdf', {
    mode,
    text,
    font,
    fontSize,
    color,
    imageScale,
    opacity,
    rotation,
    position,
  });
  const [pagesScope, setPagesScope] = useState<'all' | 'custom'>('all');
  const [pageRangeText, setPageRangeText] = useState('1-3');

  const { result, setResult, clearResult } = useToolResult<WatermarkResult>();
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
    protectedActionLabel: 'adding a watermark',
    protectedMessage: (name) =>
      `"${name}" is password-protected. Unlock it first to add a watermark.`,
    uploadShortcutsEnabled: step === 'upload',
    onEscapeToHome: () => navigate('/'),
    onReady: ({ file: readyFile, pageCount: count }) => {
      const currentRenderId = ++renderIdRef.current;
      void (async () => {
        try {
          pdfDocRef.current?.destroy();
          const buffer = await readyFile.arrayBuffer();
          const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
          if (renderIdRef.current !== currentRenderId) {
            doc.destroy();
            return;
          }
          pdfDocRef.current = doc;
          setPdfDoc(doc);
          try {
            const first = await doc.getPage(1);
            const vp = first.getViewport({ scale: 1 });
            setFirstPageRatio(vp.width / Math.max(1, vp.height));
          } catch {
            setFirstPageRatio(0.77);
          }
          if (renderIdRef.current !== currentRenderId) return;
          setOutputFilename(`${readyFile.name.replace(/\.[^/.]+$/, '')}-watermarked.pdf`);
          setPageRangeText(count > 1 ? `1-${count}` : '1');
          setActionError(null);
          setStep('workspace');
        } catch (err) {
          if (renderIdRef.current !== currentRenderId) return;
          setUploadError({
            message:
              err instanceof Error
                ? err.message
                : `Could not open "${readyFile.name}". The file appears to be corrupted or cannot be opened.`,
          });
        }
      })();
    },
  });

  const {
    isLeaveConfirmOpen,
    handleLeaveCancel,
    handleLeaveConfirm,
  } = useLeaveGuard(step === 'workspace', () => handleReset());

  useEffect(() => {
    if (showMobileOptions || isLeaveConfirmOpen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [showMobileOptions, isLeaveConfirmOpen]);

  useEffect(() => {
    return () => {
      if (imagePreviewUrl) {
        URL.revokeObjectURL(imagePreviewUrl);
      }
    };
  }, [imagePreviewUrl]);

  useEffect(() => {
    return () => {
      renderIdRef.current++;
      pdfDocRef.current?.destroy();
      pdfDocRef.current = null;
    };
  }, []);

  const targetPageIndices = useMemo(() => {
    if (pagesScope === 'all') {
      return Array.from({ length: pageCount }, (_, i) => i);
    }
    return parsePageRanges(pageRangeText, pageCount);
  }, [pagesScope, pageRangeText, pageCount]);

  const targetPageSet = useMemo(() => new Set(targetPageIndices), [targetPageIndices]);

  const handleReset = () => {
    resetFile();
    clearResult();
    if (imagePreviewUrl) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    renderIdRef.current++;
    pdfDocRef.current?.destroy();
    pdfDocRef.current = null;
    setPdfDoc(null);
    setActionError(null);
    setImageFile(null);
    setImagePreviewUrl(null);
    setStep('upload');
  };

  const handleImageSelected = (imgFile: File) => {
    const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
    const lowerName = imgFile.name.toLowerCase();
    const hasAllowedExt =
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.webp');
    if (!allowed.includes(imgFile.type.toLowerCase()) && !hasAllowedExt) {
      setActionError('Please choose a PNG, JPG, or WebP image.');
      return;
    }
    if (imagePreviewUrl) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setActionError(null);
    setImageFile(imgFile);
    setImagePreviewUrl(URL.createObjectURL(imgFile));
  };

  const handleClearImage = () => {
    if (imagePreviewUrl) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImageFile(null);
    setImagePreviewUrl(null);
  };

  useIncomingFile((incomingFile) => {
    handleFileSelected(incomingFile);
  });

  const canApply =
    Boolean(file) &&
    pageCount > 0 &&
    !isProcessing &&
    (mode === 'text' ? text.trim().length > 0 : Boolean(imageFile)) &&
    (pagesScope === 'all' || targetPageIndices.length > 0);

  const handleApplyWatermark = async () => {
    if (!file || !canApply) return;
    setActionError(null);
    setIsProcessing(true);

    try {
      const resolvedName = outputFilename.trim()
        ? outputFilename.trim().toLowerCase().endsWith('.pdf')
          ? outputFilename.trim()
          : `${outputFilename.trim()}.pdf`
        : `${file.name.replace(/\.[^/.]+$/, '')}-watermarked.pdf`;

      const workerResult = await watermarkPDFWorker(
        file,
        {
          mode,
          text,
          font,
          fontSize,
          color,
          imageFile,
          imageScale,
          opacity: opacity / 100,
          rotation,
          position,
          targetPages: pagesScope === 'custom' ? targetPageIndices : undefined,
        },
        undefined,
        settings.scrubMetadata
      );

      setResult({
        blob: workerResult.blob,
        url: workerResult.url,
        size: workerResult.size,
        pageCount: workerResult.pageCount,
        filename: resolvedName,
      });
      setStep('download');

      if (settings.autoDownload) {
        downloadObjectUrl(workerResult.url, resolvedName);
      }
    } catch (err) {
      console.error('Watermark PDF error:', err);
      setActionError(
        err instanceof Error ? err.message : 'Failed to apply watermark to PDF.'
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const renderModeToggle = () => (
    <ButtonGroup
      tabs
      variant="filled"
      accentColor="#5b5b5b6d"
      style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr' }}
    >
      <Button
        active={mode === 'text'}
        onClick={() => setMode('text')}
        accentColor={CATEGORY_THEMES.PDF}
      >
        Text
      </Button>
      <Button
        active={mode === 'image'}
        onClick={() => setMode('image')}
        accentColor={CATEGORY_THEMES.PDF}
      >
        Image
      </Button>
    </ButtonGroup>
  );

  const renderOptionsContent = () => (
    <div className="option-stack">
      {mode === 'text' ? (
        <div
          className="option-card"
        >
          <div
            className="option-heading"
          >
            <span>
              Watermark Text
            </span>
          </div>

          <div className="option-body">
            <div>
              <div
                className="option-label"
              >
                CONTENT
              </div>
              <Input
                type="text"
                value={text}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setText(e.target.value)}
                variant="outlined"
                size={2}
                accentColor="#ffffff5a"
                placeholder="e.g. CONFIDENTIAL"
              />
            </div>

            <div>
              <div
                className="option-label"
              >
                FONT
              </div>
              <Select
                options={FONT_OPTIONS}
                value={font}
                onChange={(val: any) => setFont(val as WatermarkFontFamily)}
                accentColor="#5b5b5b21"
                size={2}
                searchable
              />
            </div>

            <div>
              <div
                className="option-label"
              >
                COLOR
              </div>
              <ColorPicker
                value={color}
                onChange={setColor}
                variant="filled"
                size={2}
                position="bottom"
                align="center"
                accentColor="#5b5b5b21"
                styles={{
                  root: { width: '100%' },
                  trigger: { width: '100%', justifyContent: 'space-between' },
                  popover: { maxWidth: 'calc(100vw - 32px)', boxSizing: 'border-box' },
                }}
              />
            </div>

            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <div
                  className="option-label option-inline"
                >
                  SIZE
                </div>
                <span
                  style={{
                    fontSize: 11,
                    color: 'rgba(255,255,255,0.55)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {fontSize} pt
                </span>
              </div>
              <Slider
                value={fontSize}
                onChange={setFontSize}
                min={12}
                max={120}
                step={2}
                size={2}
                accentColor={CATEGORY_THEMES.PDF}
              />
            </div>
          </div>
        </div>
      ) : (
        <div
          className="option-card"
        >
          <div
            className="option-heading"
          >
            <span>
              Watermark Image
            </span>
          </div>

          <div className="option-body">
            <div>
              {imageFile && imagePreviewUrl ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.08)',
                  }}
                >
                  <img
                    src={imagePreviewUrl}
                    alt={imageFile.name}
                    style={{
                      width: 40,
                      height: 40,
                      objectFit: 'contain',
                      borderRadius: 8,
                      background: 'rgba(255,255,255,0.08)',
                      flexShrink: 0,
                    }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 13,
                        color: '#ffffff',
                        fontWeight: 500,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {imageFile.name}
                    </div>
                    <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.45)' }}>
                      {formatBytes(imageFile.size)}
                    </div>
                  </div>
                  <Button
                    variant="duo"
                    accentColor="#ffffff"
                    size={1}
                    icon={<Trash2 style={{ width: 13, height: 13 }} />}
                    onClick={handleClearImage}
                  >
                    Clear
                  </Button>
                </div>
              ) : (
                <div className="watermark-dropzone-scaled-wrap">
                  <div className="watermark-dropzone-scaled-inner">
                    <Dropzone
                      onFilesDrop={(files: File[]) => files[0] && handleImageSelected(files[0])}
                      accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                      multiple={false}
                      showFileList={false}
                      label="Choose image"
                      description="PNG, JPG or WebP"
                      accentColor={CATEGORY_THEMES.PDF}
                      style={{ width: '100%' }}
                      styles={{
                        content: {
                          background: '#ffffff00',
                          minHeight: 250,
                          padding: '28px 16px',
                        },
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <div
                  className="option-label option-inline"
                >
                  WIDTH
                </div>
                <span
                  style={{
                    fontSize: 11,
                    color: 'rgba(255,255,255,0.55)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {imageScale}%
                </span>
              </div>
              <Slider
                value={imageScale}
                onChange={setImageScale}
                min={10}
                max={90}
                step={5}
                size={2}
                accentColor={CATEGORY_THEMES.PDF}
              />
            </div>
          </div>
        </div>
      )}

      <div
        className="option-card"
      >
        <div
          className="option-heading"
        >
          <span>
            Placement
          </span>
        </div>

        <div className="option-body">
          <div>
            <div
              className="option-label"
            >
              POSITION
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 6,
                marginBottom: 8,
              }}
            >
              {GRID_POSITIONS.map((pos) => {
                const active = position === pos.id;
                return (
                  <div
                    key={pos.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setPosition(pos.id)}
                    onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setPosition(pos.id)}
                    title={pos.label}
                    aria-label={pos.label}
                    aria-pressed={active}
                    style={{
                      height: 36,
                      borderRadius: 8,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      border: active
                        ? `1.5px solid ${CATEGORY_THEMES.PDF}`
                        : '1px solid rgba(255,255,255,0.07)',
                      background: active
                        ? `rgba(178,58,58,0.18)`
                        : 'rgba(255,255,255,0.03)',
                      transition: 'background 0.15s, border-color 0.15s',
                      outline: 'none',
                      userSelect: 'none',
                    }}
                  >
                    <span
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: active ? CATEGORY_THEMES.PDF : 'rgba(255,255,255,0.3)',
                        transition: 'background 0.15s',
                        flexShrink: 0,
                      }}
                    />
                  </div>
                );
              })}
            </div>
            <Button
              variant={position === 'tile' ? 'filled' : 'duo'}
              accentColor={position === 'tile' ? CATEGORY_THEMES.PDF : '#ffffff'}
              fullWidth
              size={2}
              icon={<Grid style={{ width: 14, height: 14 }} />}
              onClick={() => setPosition((prev) => (prev === 'tile' ? 'center' : 'tile'))}
              style={{ borderRadius: 10, justifyContent: 'center' }}
            >
              Tile across page
            </Button>
          </div>

          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <div
                className="option-label option-inline"
              >
                OPACITY
              </div>
              <span
                style={{
                  fontSize: 11,
                  color: 'rgba(255,255,255,0.55)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {opacity}%
              </span>
            </div>
            <Slider
              value={opacity}
              onChange={setOpacity}
              min={5}
              max={100}
              step={5}
              size={2}
              accentColor={CATEGORY_THEMES.PDF}
            />
          </div>

          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <div
                className="option-label option-inline"
              >
                ANGLE
              </div>
              <span
                style={{
                  fontSize: 11,
                  color: 'rgba(255,255,255,0.55)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {rotation}°
              </span>
            </div>
            <Slider
              value={rotation}
              onChange={setRotation}
              min={-180}
              max={180}
              step={5}
              size={2}
              accentColor={CATEGORY_THEMES.PDF}
            />
          </div>
        </div>
      </div>

      <div
        className="option-card"
      >
        <div
          className="option-heading"
        >
          <span>
            Pages
          </span>
        </div>

        <div className="option-body">
          <div>
            <div
              className="option-label"
            >
              PAGE RANGE{' '}
              <span style={{ color: 'rgba(255,255,255,0.3)', textTransform: 'none', letterSpacing: 0 }}>
                · optional
              </span>
            </div>
            <ButtonGroup
              tabs
              variant="filled"
              accentColor="#5b5b5b6d"
              style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr' }}
            >
              <Button
                active={pagesScope === 'all'}
                onClick={() => setPagesScope('all')}
                accentColor={CATEGORY_THEMES.PDF}
              >
                All pages
              </Button>
              <Button
                active={pagesScope === 'custom'}
                onClick={() => setPagesScope('custom')}
                accentColor={CATEGORY_THEMES.PDF}
              >
                Custom
              </Button>
            </ButtonGroup>

            {pagesScope === 'custom' && (
              <div style={{ marginTop: 10 }}>
                <Input
                  type="text"
                  value={pageRangeText}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPageRangeText(e.target.value)}
                  variant="outlined"
                  size={2}
                  accentColor="#ffffff5a"
                  placeholder="e.g. 1-3, 5"
                />
                <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', marginTop: 6 }}>
                  {targetPageIndices.length === 0
                    ? 'No valid pages matched.'
                    : `Applying to ${targetPageIndices.length} of ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}`}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {actionError && (
        <Alert
          variant="duo"
          accentColor={ALERT_THEMES.error.alert}
          icon={<AlertCircle />}
          title="Could not watermark PDF"
          description={actionError}
          styles={{
            root: { padding: '12px 14px', borderRadius: 14 },
            icon: { marginTop: 1 },
            title: { fontSize: 13 },
            description: { fontSize: 12 },
          }}
        />
      )}
    </div>
  );

  const renderLiveWatermarkOverlay = (pageWidthPt: number) => {
    const commonOpacity = opacity / 100;

    if (mode === 'image' && !imagePreviewUrl) {
      return null;
    }

    if (position === 'tile') {
      return (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 2,
            pointerEvents: 'none',
            overflow: 'hidden',
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gridTemplateRows: 'repeat(4, 1fr)',
            alignItems: 'center',
            justifyItems: 'center',
            padding: '6%',
            opacity: commonOpacity,
          }}
        >
          {Array.from({ length: 12 }, (_, idx) => (
            <div
              key={idx}
              style={{
                transform: `rotate(${rotation}deg)`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                maxWidth: '100%',
              }}
            >
              {mode === 'text' ? (
                <span
                  style={{
                    color,
                    fontFamily: PREVIEW_FONT_STACK[font],
                    fontWeight: 700,
                    fontSize: `calc(${fontSize} / ${pageWidthPt} * 100cqw)`,
                    lineHeight: 1.1,
                    whiteSpace: 'nowrap',
                    userSelect: 'none',
                  }}
                >
                  {text}
                </span>
              ) : (
                <img
                  src={imagePreviewUrl || ''}
                  alt=""
                  style={{
                    width: `${Math.min(imageScale, 28)}%`,
                    height: 'auto',
                    objectFit: 'contain',
                    userSelect: 'none',
                  }}
                />
              )}
            </div>
          ))}
        </div>
      );
    }

    const posStyles = getPreviewPositionStyles(position);

    return (
      <div
        style={{
          ...posStyles,
          zIndex: 2,
          transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
          opacity: commonOpacity,
          pointerEvents: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: mode === 'image' ? `${imageScale}%` : 'auto',
          maxWidth: mode === 'image' ? '92%' : undefined,
        }}
      >
        {mode === 'text' ? (
          <span
            style={{
              color,
              fontFamily: PREVIEW_FONT_STACK[font],
              fontWeight: 700,
              fontSize: `calc(${fontSize} / ${pageWidthPt} * 100cqw)`,
              lineHeight: 1.1,
              whiteSpace: 'nowrap',
              userSelect: 'none',
            }}
          >
            {text}
          </span>
        ) : (
          <img
            src={imagePreviewUrl || ''}
            alt=""
            style={{
              width: '100%',
              height: 'auto',
              objectFit: 'contain',
              userSelect: 'none',
            }}
          />
        )}
      </div>
    );
  };

  return (
    <ToolShell category="pdf">
      {step === 'upload' && (
        <UploadPage
          onFiles={files => handleFileSelected(files[0])}
          loading={isLoadingFile && "Preparing PDF for watermark..."}
        >
          {uploadError && (
            <Alert
              variant="duo"
              accentColor={uploadError.isProtected ? ALERT_THEMES.info.alert : ALERT_THEMES.error.alert}
              icon={uploadError.isProtected ? <Info /> : <AlertCircle />}
              title={uploadError.isProtected ? 'Protected PDF' : 'Cannot open PDF'}
              description={uploadError.message}
              actions={
                uploadError.isProtected ? (
                  <Button
                    variant="duo"
                    accentColor={ALERT_THEMES.info.button}
                    size={1}
                    icon={<LockOpen style={{ width: 14, height: 14 }} />}
                    onClick={() =>
                      navigate('/pdf/unlock-pdf', {
                        state: uploadError.protectedFile ? { file: uploadError.protectedFile } : undefined,
                      })
                    }
                  >
                    Unlock PDF
                  </Button>
                ) : undefined
              }
              style={{ width: '100%' }}
              styles={{
                root: { padding: '12px 16px', borderRadius: 14 },
                icon: { marginTop: 1 },
                title: { fontSize: 13 },
                description: { fontSize: 12 },
                actions: { marginTop: 12, paddingTop: 12 },
              }}
            />
          )}
        </UploadPage>
      )}

      {step === 'workspace' && file && (
        <WorkspaceLayout
          containerClassName="workspace-container watermark-workspace-container"
          mainClassName="workspace-main watermark-viewer-main"
          sidebarHeader={
            <WorkspaceSidebarHeader
              title="WATERMARK PDF"
              summary={`${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<Stamp style={{ width: 17, height: 17 }} />}
            >
              {renderModeToggle()}
            </WorkspaceSidebarHeader>
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="WATERMARK PDF"
              summary={`${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<Stamp style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
              marginBottom={16}
            />
          }
          options={renderOptionsContent()}
          mobileOptions={
            <>
              <div style={{ marginBottom: 16 }}>{renderModeToggle()}</div>
              {renderOptionsContent()}
            </>
          }
          actionLabel="Watermark PDF"
          onAction={handleApplyWatermark}
          actionDisabled={!canApply}
          actionLoading={isProcessing}
          actionAccentColor={CATEGORY_THEMES.PDF}
          actionButtonStyle={{ height: 48, borderRadius: 14, fontSize: 15, fontWeight: 600 }}
          mobileFooterStyle={{ paddingTop: 16 }}
          showMobileOptions={showMobileOptions}
          onShowMobileOptions={() => setShowMobileOptions(true)}
          onCloseMobileOptions={() => setShowMobileOptions(false)}
        >
            {pdfDoc && (
              <PdfViewer
                pdfDoc={pdfDoc}
                pageCount={pageCount}
                firstPageRatio={firstPageRatio}
                minZoom={0.5}
                maxZoom={2.25}
                zoomStep={0.25}
                accentColor={CATEGORY_THEMES.PDF}
                renderPageOverlay={({ pageIndex, pageSizePt }) => {
                  const isTargeted = targetPageSet.has(pageIndex);
                  return (
                    <>
                      {pageSizePt && isTargeted && renderLiveWatermarkOverlay(pageSizePt.width)}

                      {!isTargeted && (
                        <div
                          style={{
                            position: 'absolute',
                            top: 12,
                            left: '50%',
                            transform: 'translateX(-50%)',
                            pointerEvents: 'none',
                            zIndex: 3,
                          }}
                        >
                          <Badge variant="duo" size={1} accentColor={ALERT_THEMES.warning.alert}>
                            Skipped by page range
                          </Badge>
                        </div>
                      )}
                    </>
                  );
                }}
              />
            )}
        </WorkspaceLayout>
      )}

      {step === 'download' && result && (
        <ExportCard
          restart={{ label: "Watermark another PDF", onClick: handleReset }}
          edit={{ label: "Back to editor", onClick: () => setStep('workspace') }}
          filename={result.filename}
          meta={`${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(result.size)}`}
          accentColor={CATEGORY_THEMES.PDF}
          chainActions={buildPdfChainActions(
            'watermark-pdf',
            result.blob,
            result.filename,
            navigate
          )}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
        />
      )}

      <ConfirmLeaveModal
        opened={isLeaveConfirmOpen}
        onCancel={handleLeaveCancel}
        onConfirm={handleLeaveConfirm}
        title="Discard watermark setup?"
        description="Going back discards your uploaded file and watermark settings."
      />
    </ToolShell>
  );
};

