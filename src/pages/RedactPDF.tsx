import { drawnBox, usePageBoxDrag } from '../hooks/usePageBoxDrag';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import * as pdfjsLib from 'pdfjs-dist';
import {
  X,
  AlertCircle,
  EyeOff,
  ShieldAlert,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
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
import { redactPDF, type RedactionRect, type PDFWorkerRedactResult } from '../workers/RedactPDF/redactClient';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

type RedactStep = 'upload' | 'workspace' | 'download';

interface RedactPageOverlayProps {
  pageIndex: number;
  redactions: RedactionRect[];
  onAddRedaction: (rect: Omit<RedactionRect, 'id'>) => void;
  onRemoveRedaction: (id: string) => void;
}

const RedactPageOverlay: React.FC<RedactPageOverlayProps> = ({
  pageIndex,
  redactions,
  onAddRedaction,
  onRemoveRedaction,
}) => {
  const { overlayRef, previewRef, begin } = usePageBoxDrag();

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('.redact-box-delete-btn')) return;
    begin(e, drawnBox, (box, rect) => {
      if (box.widthPct * rect.width >= 8 && box.heightPct * rect.height >= 8) {
        onAddRedaction({ pageIndex, ...box });
      }
    });
  };

  return (
    <div
      ref={overlayRef}
      className="redact-page-interactive"
      style={{
        position: 'absolute',
        inset: 0,
        userSelect: 'none',
      }}
      onPointerDown={handlePointerDown}
    >
      {redactions.map((r) => {
        const left = `${(r.xPct * 100).toFixed(3)}%`;
        const top = `${(r.yPct * 100).toFixed(3)}%`;
        const width = `${(r.widthPct * 100).toFixed(3)}%`;
        const height = `${(r.heightPct * 100).toFixed(3)}%`;
        const bg = r.fillColor || '#000000';
        const isWhite = bg.toLowerCase() === '#ffffff';

        return (
          <div
            key={r.id}
            className="redact-box-overlay"
            style={{
              left,
              top,
              width,
              height,
              backgroundColor: bg,
              color: isWhite ? '#000000' : '#ffffff',
            }}
            title="Click X to remove redaction"
          >
            <button
              type="button"
              className="redact-box-delete-btn"
              onClick={(e) => {
                e.stopPropagation();
                onRemoveRedaction(r.id);
              }}
              aria-label="Remove redaction"
            >
              <X style={{ width: 11, height: 11 }} />
            </button>
          </div>
        );
      })}

      <div ref={previewRef} className="redact-drawing-marquee" style={{ display: 'none' }} />
    </div>
  );
};

export const RedactPDF: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [step, setStep] = useState<RedactStep>('upload');
  const [firstPageRatio, setFirstPageRatio] = useState(0.77);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const renderIdRef = useRef(0);

  const [redactions, setRedactions] = useState<RedactionRect[]>([]);
  const [rememberedChoices] = useState(() =>
    loadToolChoices<{ fillColor?: string }>('redact-pdf')
  );
  const [fillColor, setFillColor] = useState<string>(
    settings.rememberToolChoices ? (rememberedChoices.fillColor ?? '#000000') : '#000000'
  );

  useToolChoicesPersistence('redact-pdf', { fillColor });
  const [scrubMetadata, setScrubMetadata] = useState<boolean>(settings.scrubMetadata);
  const isMountedRef = useRef(true);

  const [outputFilename, setOutputFilename] = useState('document-redacted.pdf');
  const [isProcessing, setIsProcessing] = useState(false);
  const [processProgress, setProcessProgress] = useState<{ percent: number; message?: string } | null>(null);
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const { result, setResult, clearResult } = useToolResult<PDFWorkerRedactResult>();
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
    protectedActionLabel: 'redacting',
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
          setOutputFilename(`${readyFile.name.replace(/\.[^/.]+$/, '')}-redacted.pdf`);
          try {
            const page1 = await loadedPdf.getPage(1);
            const vp1 = page1.getViewport({ scale: 1 });
            if (vp1.height > 0) {
              setFirstPageRatio(vp1.width / vp1.height);
            }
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
    document.body.style.overflow = showMobileOptions || isLeaveConfirmOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [showMobileOptions, isLeaveConfirmOpen]);

  const handleReset = () => {
    resetFile();
    clearResult();
    renderIdRef.current++;
    pdfDocRef.current?.destroy();
    pdfDocRef.current = null;
    setPdfDoc(null);
    setRedactions([]);
    setActionError(null);
    setProcessProgress(null);
    setStep('upload');
  };

  useIncomingFile((incomingFile) => {
    handleFileSelected(incomingFile);
  });

  const handleAddRedaction = (rect: Omit<RedactionRect, 'id'>) => {
    const newRect: RedactionRect = {
      ...rect,
      id: `redact-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      fillColor,
    };
    setRedactions((prev) => [...prev, newRect]);
  };

  const handleRemoveRedaction = (id: string) => {
    setRedactions((prev) => prev.filter((r) => r.id !== id));
  };

  const handleClearAllRedactions = () => {
    setRedactions([]);
  };

  const handleApplyRedaction = async () => {
    if (!file || !pdfDoc || redactions.length === 0 || isProcessing) return;
    setIsProcessing(true);
    setActionError(null);
    setProcessProgress({ percent: 5, message: 'Starting redaction...' });

    try {
      const res = await redactPDF(
        file,
        pdfDoc,
        {
          redactions,
          scrubMetadata,
        },
        (p) => setProcessProgress(p)
      );

      if (!isMountedRef.current) {
        URL.revokeObjectURL(res.url);
        return;
      }

      setResult(res);
      setStep('download');

      if (settings.autoDownload) {
        const trimmed = outputFilename.trim();
        const dlName = trimmed
          ? trimmed.toLowerCase().endsWith('.pdf')
            ? trimmed
            : `${trimmed}.pdf`
          : 'document-redacted.pdf';
        downloadObjectUrl(res.url, dlName);
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setActionError(err?.message || 'Failed to redact PDF. Please try again.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsProcessing(false);
        setProcessProgress(null);
      }
    }
  };

  const renderOptionsContent = () => (
    <div className="option-stack">

      <div
        style={{
          borderRadius: 14,
          padding: '13px 15px',
          background: `color-mix(in srgb, ${CATEGORY_THEMES.PDF} 8%, transparent)`,
          border: `1px solid color-mix(in srgb, ${CATEGORY_THEMES.PDF} 22%, transparent)`,
          display: 'flex',
          gap: 11,
          alignItems: 'flex-start',
          marginBottom: 6,
        }}
      >
        <ShieldAlert style={{ width: 15, height: 15, color: CATEGORY_THEMES.PDF, flexShrink: 0, marginTop: 1 }} />
        <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', lineHeight: 1.5 }}>
          <strong style={{ color: '#fff', fontWeight: 600 }}>Drag on any page</strong> to mark a region.
          Redactions are permanent.
        </div>
      </div>

      <div
        className="option-card" style={{ overflow: 'hidden' }}
      >
        <div
          className="option-heading option-between"
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span>
              Marked Areas
            </span>
            {redactions.length > 0 && (
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  background: 'rgba(255,255,255,0.08)',
                  color: 'rgba(255,255,255,0.7)',
                  borderRadius: 10,
                  padding: '1px 7px',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {redactions.length}
              </span>
            )}
          </div>
          {redactions.length > 0 && (
            <button
              type="button"
              onClick={handleClearAllRedactions}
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
                display: 'flex',
                alignItems: 'center',
                gap: 4,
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
              Clear all
            </button>
          )}
        </div>

        {redactions.length === 0 ? (
          <div
            style={{
              padding: '20px 14px',
              textAlign: 'center',
              color: 'rgba(255,255,255,0.3)',
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            <EyeOff style={{ width: 20, height: 20, marginBottom: 8, display: 'block', margin: '0 auto 8px', opacity: 0.25 }} />
            No areas marked yet
          </div>
        ) : (
          <div
            style={{
              maxHeight: 220,
              overflowY: 'auto',
              padding: 0,
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {redactions.map((r, idx) => {
              const isWhiteFill = r.fillColor === '#ffffff';
              const isLast = idx === redactions.length - 1;
              return (
                <React.Fragment key={r.id}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '9px 14px',
                      transition: 'background 0.15s',
                    }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'rgba(255,255,255,0.035)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: 1 }}>
                    <span
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: 4,
                        background: r.fillColor || '#000000',
                        border: isWhiteFill ? '1px solid rgba(255,255,255,0.3)' : '1px solid rgba(255,255,255,0.15)',
                        flexShrink: 0,
                        boxShadow: '0 1px 3px rgba(0,0,0,0.4)',
                      }}
                    />
                    <div style={{ minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ color: '#ffffff', fontWeight: 600, fontSize: 12 }}>
                        Page {r.pageIndex + 1}
                      </span>
                      <span style={{ color: 'rgba(255,255,255,0.35)', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                        #{idx + 1}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRemoveRedaction(r.id)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'rgba(255,255,255,0.3)',
                      cursor: 'pointer',
                      padding: 4,
                      borderRadius: 5,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transition: 'all 0.15s',
                      flexShrink: 0,
                      marginLeft: 6,
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.color = '#ff6b6b';
                      e.currentTarget.style.background = 'rgba(255,80,80,0.12)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.color = 'rgba(255,255,255,0.3)';
                      e.currentTarget.style.background = 'none';
                    }}
                    title="Remove marked area"
                    aria-label={`Remove area #${idx + 1}`}
                  >
                    <X style={{ width: 13, height: 13 }} />
                  </button>
                </div>
                {!isLast && (
                  <div
                    style={{
                      height: 1,
                      margin: '0 14px',
                      background: 'rgba(255,255,255,0.06)',
                      flexShrink: 0,
                    }}
                  />
                )}
              </React.Fragment>
              );
            })}
          </div>
        )}
      </div>

      <div
        className="option-card" style={{ overflow: 'hidden' }}
      >
        <div
          className="option-heading"
        >
          <span>Style</span>
        </div>

        <div className="option-body">
          <div>
            <div className="option-label">
              Fill color
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {[
                { value: '#000000', label: 'Black', desc: 'Standard' },
                { value: '#ffffff', label: 'White', desc: 'Erasure' },
              ].map(({ value, label: lbl, desc }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setFillColor(value)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 7,
                    padding: '10px 8px',
                    borderRadius: 10,
                    border: fillColor === value
                      ? `2px solid ${value}`
                      : '2px solid rgba(255,255,255,0.08)',
                    background: fillColor === value
                      ? value
                      : 'rgba(255,255,255,0.03)',
                    cursor: 'pointer',
                    transition: 'all 0.15s',
                    position: 'relative',
                  }}
                >
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      color: fillColor === value
                        ? value === '#000000'
                          ? '#ffffff'
                          : '#000000'
                        : 'rgba(255,255,255,0.6)',
                    }}
                  >
                    {lbl}
                  </span>
                  <span
                    style={{
                      fontSize: 10,
                      color: fillColor === value
                        ? value === '#000000'
                          ? 'rgba(255,255,255,0.65)'
                          : 'rgba(0,0,0,0.65)'
                        : 'rgba(255,255,255,0.35)',
                    }}
                  >
                    {desc}
                  </span>
                </button>
              ))}
            </div>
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
              description: { fontSize: 12, color: 'rgba(255,255,255,0.4)', lineHeight: 1.4 },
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
          loading={isLoadingFile && "Preparing PDF for redaction..."}
        >
          {uploadError && (
            <div style={{ width: '100%', marginBottom: 16 }}>
              <Alert
                variant="duo"
                accentColor={ALERT_THEMES.error.alert}
                title="Upload Error"
                description={uploadError.message}
                icon={<AlertCircle style={{ width: 18, height: 18 }} />}
                onClose={() => setUploadError(null)}
              />
            </div>
          )}
        </UploadPage>
      )}

      {step === 'workspace' && file && (
        <WorkspaceLayout
          containerClassName="workspace-container watermark-workspace-container redact-workspace-container"
          mainClassName="workspace-main watermark-viewer-main"
          sidebarHeader={
            <WorkspaceSidebarHeader
              title="REDACT PDF"
              summary={`${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<EyeOff style={{ width: 17, height: 17 }} />}
            />
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="REDACT PDF"
              summary={`${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<EyeOff style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
              marginBottom={16}
            />
          }
          options={renderOptionsContent()}
          actionLabel={
            redactions.length === 0
              ? 'Mark Areas to Redact'
              : `Redact ${redactions.length} ${redactions.length === 1 ? 'Area' : 'Areas'}`
          }
          onAction={handleApplyRedaction}
          actionDisabled={redactions.length === 0 || isProcessing}
          actionLoading={isProcessing}
          actionAccentColor={CATEGORY_THEMES.PDF}
          actionButtonStyle={{ height: 48, borderRadius: 14, fontSize: 15, fontWeight: 600 }}
          footerExtra={
            <>
              {processProgress && (
                <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)', marginTop: 8, textAlign: 'center' }}>
                  {processProgress.message || `Redacting... ${processProgress.percent}%`}
                </div>
              )}
              {actionError && (
                <Alert
                  variant="duo"
                  accentColor={ALERT_THEMES.error.alert}
                  title="Redaction Error"
                  description={actionError}
                  icon={<AlertCircle style={{ width: 16, height: 16 }} />}
                  onClose={() => setActionError(null)}
                  style={{ marginTop: 12 }}
                />
              )}
            </>
          }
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
                maxZoom={2.5}
                zoomStep={0.15}
                accentColor={CATEGORY_THEMES.PDF}
                renderPageOverlay={({ pageIndex }) => (
                  <RedactPageOverlay
                    pageIndex={pageIndex}
                    redactions={redactions.filter((r) => r.pageIndex === pageIndex)}
                    onAddRedaction={handleAddRedaction}
                    onRemoveRedaction={handleRemoveRedaction}
                  />
                )}
              />
            )}
        </WorkspaceLayout>
      )}

      {step === 'download' && result && (
        <ExportCard
          restart={{ label: "Redact another PDF", onClick: handleReset }}
          edit={{ label: "Back to editor", onClick: () => setStep('workspace') }}
          filename={outputFilename}
          meta={`${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(result.size)}`}
          accentColor={CATEGORY_THEMES.PDF}
          chainActions={buildPdfChainActions(
            'redact-pdf',
            result.blob,
            outputFilename,
            navigate
          )}
          onDownload={() => downloadObjectUrl(result.url, outputFilename)}
        />
      )}

      <ConfirmLeaveModal
        opened={isLeaveConfirmOpen}
        onConfirm={handleLeaveConfirm}
        onCancel={handleLeaveCancel}
      />
    </ToolShell>
  );
};

