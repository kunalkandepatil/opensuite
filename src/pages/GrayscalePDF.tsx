import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  Contrast,
  AlertCircle,
  LockOpen,
  Info,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
import { Button } from '@unbrn/ui/Button';
import { Input } from '@unbrn/ui/Input';
import { Select } from '@unbrn/ui/Select';
import { Switch } from '../components/Switch';
import { Alert } from '@unbrn/ui/Alert';
import { ConfirmLeaveModal } from '../components/ConfirmLeaveModal';
import { ExportCard } from '../components/ExportCard';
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
import { buildPdfChainActions } from '../lib/toolChains';
import {
  grayscalePDFWorker,
  type GrayscaleMode,
} from '../workers/GrayscalePDF/grayscaleClient';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type GrayscaleStep = 'upload' | 'workspace' | 'download';

type GrayscaleResult = {
  blob: Blob;
  url: string;
  filename: string;
  originalSize: number;
  newSize: number;
  pageCount: number;
};

function parsePageRange(str: string, maxPages: number): number[] {
  const pages = new Set<number>();
  const parts = str.split(/[,;\s]+/);
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.includes('-') || trimmed.includes('–')) {
      const [aStr, bStr] = trimmed.split(/[-–]/);
      const a = parseInt(aStr, 10);
      const b = parseInt(bStr, 10);
      if (!isNaN(a) && !isNaN(b)) {
        const start = Math.max(1, Math.min(a, b));
        const end = Math.min(maxPages, Math.max(a, b));
        for (let p = start; p <= end; p++) pages.add(p - 1);
      }
    } else {
      const p = parseInt(trimmed, 10);
      if (!isNaN(p) && p >= 1 && p <= maxPages) {
        pages.add(p - 1);
      }
    }
  }
  return Array.from(pages).sort((a, b) => a - b);
}

export const GrayscalePDF: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [rememberedChoices] = useState(() =>
    loadToolChoices<{ mode?: GrayscaleMode }>('grayscale-pdf')
  );
  const rememberChoices = settings.rememberToolChoices;

  const [step, setStep] = useState<GrayscaleStep>('upload');
  const [mode, setMode] = useState<GrayscaleMode>(
    rememberChoices ? (rememberedChoices.mode ?? 'grayscale') : 'grayscale'
  );

  useToolChoicesPersistence('grayscale-pdf', { mode });
  const [pagesScope, setPagesScope] = useState<'all' | 'odd' | 'even' | 'custom'>('all');
  const [pageRangeText, setPageRangeText] = useState('1');
  const [scrubMetadata, setScrubMetadata] = useState(settings.scrubMetadata);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progressText, setProgressText] = useState<string>('');
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const { result, setResult, clearResult } = useToolResult<GrayscaleResult>();
  const {
    file,
    pageCount,
    previewUrl,
    isLoadingFile,
    uploadError,
    setUploadError,
    handleFileSelected,
    resetFile,
  } = useToolFile({
    protectedActionLabel: 'converting to grayscale',
    uploadShortcutsEnabled: step === 'upload',
    onEscapeToHome: () => navigate('/'),
    onReady: ({ pageCount: count }) => {
      setActionError(null);
      setPagesScope('all');
      setPageRangeText(count > 1 ? `1-${count}` : '1');
      setStep('workspace');
    },
  });

  const handleReset = () => {
    resetFile();
    clearResult();
    setActionError(null);
    setProgressText('');
    setStep('upload');
  };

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

  useIncomingFile((incomingFile) => {
    handleFileSelected(incomingFile);
  });

  const targetPageIndices = useMemo(() => {
    if (pagesScope === 'all') return [];
    if (pagesScope === 'odd') {
      return Array.from({ length: pageCount }, (_, i) => i).filter((i) => (i + 1) % 2 === 1);
    }
    if (pagesScope === 'even') {
      return Array.from({ length: pageCount }, (_, i) => i).filter((i) => (i + 1) % 2 === 0);
    }
    return parsePageRange(pageRangeText, pageCount);
  }, [pagesScope, pageRangeText, pageCount]);

  const targetPageCount = pagesScope === 'all' ? pageCount : targetPageIndices.length;

  const canConvert =
    Boolean(file) &&
    !isProcessing &&
    (pagesScope === 'all' || targetPageIndices.length > 0);

  const handleConvert = async () => {
    if (!file || !canConvert) return;
    setIsProcessing(true);
    setActionError(null);
    setProgressText('Starting...');

    try {
      const res = await grayscalePDFWorker(
        file,
        {
          mode,
          targetPages: pagesScope === 'all' ? undefined : targetPageIndices,
          scrubMetadata,
        },
        (_pct, msg) => {
          if (msg && isMountedRef.current) setProgressText(msg);
        }
      );

      if (!isMountedRef.current) {
        URL.revokeObjectURL(res.url);
        return;
      }

      const base = file.name.replace(/\.[^/.]+$/, '');
      const outName = `${base}-grayscale.pdf`;

      setResult({
        blob: res.blob,
        url: res.url,
        filename: outName,
        originalSize: file.size,
        newSize: res.size,
        pageCount: res.pageCount || pageCount,
      });

      setStep('download');
      setShowMobileOptions(false);

      if (settings.autoDownload) {
        downloadObjectUrl(res.url, outName);
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setActionError(err?.message || 'Failed to convert PDF to grayscale.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsProcessing(false);
        setProgressText('');
      }
    }
  };

  const renderOptionsContent = () => (
    <div className="option-stack">
      <div className="option-note">
        <Info />
        <div>
          Pick a color mode and select pages to convert.
        </div>
      </div>

      {actionError && (
        <div style={{ marginBottom: 6 }}>
          <Alert
            variant="duo"
            color={ALERT_THEMES.error.alert}
            title="Conversion Failed"
            description={actionError}
            icon={<AlertCircle style={{ width: 16, height: 16 }} />}
            onClose={() => setActionError(null)}
          />
        </div>
      )}

      <div className="option-card">
        <div className="option-heading">
          <span>Appearance</span>
        </div>
        <div className="option-body">
          <div>
            <div className="option-label">Color Mode</div>
            <Select
              options={[
                { value: 'grayscale', label: 'Grayscale (256-level)' },
                { value: 'bw', label: 'High-Contrast B&W' },
              ]}
              value={mode}
              onChange={(val: any) => setMode(val as GrayscaleMode)}
              accentColor="#5b5b5b21"
              size={2}
            />
            <p style={{ fontSize: 11, color: 'rgba(255,255,255,0.45)', lineHeight: 1.45, marginTop: 8, marginBottom: 0 }}>
              {mode === 'grayscale'
                ? 'Smooth 256-level grayscale.'
                : 'High-contrast black & white.'}
            </p>
          </div>
        </div>
      </div>

      <div className="option-card">
        <div className="option-heading">
          <span>Apply To</span>
        </div>
        <div className="option-body" style={{ gap: 12 }}>
          <div>
            <div className="option-label">Page Range</div>
            <Select
              options={[
                { value: 'all', label: 'All pages' },
                { value: 'odd', label: 'Odd pages only' },
                { value: 'even', label: 'Even pages only' },
                { value: 'custom', label: 'Custom page range' },
              ]}
              value={pagesScope}
              onChange={(val: any) => setPagesScope(val as 'all' | 'odd' | 'even' | 'custom')}
              accentColor="#5b5b5b21"
              size={2}
            />
          </div>

          {pagesScope === 'custom' && (
            <div>
              <Input
                value={pageRangeText}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPageRangeText(e.target.value)}
                variant="outlined"
                size={2}
                accentColor="#ffffff5a"
                placeholder="e.g. 1-3, 5"
              />
            </div>
          )}

          <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.45)', fontVariantNumeric: 'tabular-nums' }}>
            Applying to {targetPageCount} of {pageCount} pages
          </div>
        </div>
      </div>

      <div className="option-card" style={{ overflow: 'hidden' }}>
        <div className="option-heading">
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
          loading={isLoadingFile && "Preparing PDF for grayscale..."}
        >
          {uploadError && (
            <div style={{ width: '100%', marginBottom: 16 }}>
              <Alert
                variant="duo"
                color={uploadError.isProtected ? ALERT_THEMES.warning.alert : ALERT_THEMES.error.alert}
                title={uploadError.isProtected ? 'Password-Protected PDF' : 'Cannot Open PDF'}
                description={uploadError.message}
                icon={<AlertCircle style={{ width: 18, height: 18 }} />}
                onClose={() => setUploadError(null)}
                actions={
                  uploadError.isProtected && uploadError.protectedFile ? (
                    <Button
                      variant="duo"
                      size={1}
                      accentColor={ALERT_THEMES.warning.alert}
                      icon={<LockOpen style={{ width: 13, height: 13 }} />}
                      onClick={() => navigate('/pdf/unlock-pdf', { state: { file: uploadError.protectedFile } })}
                    >
                      Unlock PDF
                    </Button>
                  ) : undefined
                }
                style={{ width: '100%' }}
              />
            </div>
          )}
        </UploadPage>
      )}

      {step === 'workspace' && file && (
        <WorkspaceLayout
          sidebarHeader={
            <WorkspaceSidebarHeader
              title="GRAYSCALE PDF"
              summary={`${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<Contrast style={{ width: 17, height: 17 }} />}
            />
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="GRAYSCALE PDF"
              summary={`${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<Contrast style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
            />
          }
          options={renderOptionsContent()}
          actionLabel={isProcessing ? progressText || 'Converting...' : 'Convert to Grayscale'}
          onAction={handleConvert}
          actionDisabled={!canConvert}
          actionLoading={isProcessing}
          actionAccentColor={CATEGORY_THEMES.PDF}
          actionButtonStyle={{ height: 48, borderRadius: 14, fontSize: 15, fontWeight: 600 }}
          mobileFooterStyle={{ paddingTop: 16 }}
          showMobileOptions={showMobileOptions}
          onShowMobileOptions={() => setShowMobileOptions(true)}
          onCloseMobileOptions={() => setShowMobileOptions(false)}
        >
          <div>
            <div className="workspace-cards-grid">
              <div className="file-item-card" style={{ cursor: 'default' }}>
                <div className="pdf-unified-card-header">
                  <div className="merge-card-actions" style={{ minHeight: 32 }} />
                </div>
                <div className="pdf-unified-card-preview">
                  {previewUrl ? (
                    <img src={previewUrl} alt={file.name} />
                  ) : (
                    <FileText style={{ width: 36, height: 36, color: '#bbb' }} />
                  )}
                  <span className="merge-card-number-pill">Original</span>
                </div>
              </div>

              <div
                className="file-item-card"
                style={{
                  cursor: 'default',
                  border: `1.5px solid color-mix(in srgb, ${CATEGORY_THEMES.PDF} 50%, transparent)`,
                }}
              >
                <div className="pdf-unified-card-header">
                  <div className="merge-card-actions" style={{ minHeight: 32 }} />
                </div>
                <div className="pdf-unified-card-preview">
                  {previewUrl ? (
                    <img
                      src={previewUrl}
                      alt={`${file.name} grayscale preview`}
                      style={{
                        filter: mode === 'bw' ? 'grayscale(100%) contrast(155%)' : 'grayscale(100%)',
                        transition: 'filter 0.2s ease',
                      }}
                    />
                  ) : (
                    <FileText style={{ width: 36, height: 36, color: '#bbb' }} />
                  )}
                  <span className="merge-card-number-pill">
                    {mode === 'bw' ? 'B&W' : 'Grayscale'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </WorkspaceLayout>
      )}

      {step === 'download' && result && (
        <ExportCard
          restart={{ label: "Convert another PDF", onClick: handleReset }}
          filename={result.filename}
          meta={`${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(result.newSize)}`}
          accentColor={CATEGORY_THEMES.PDF}
          chainActions={buildPdfChainActions('grayscale-pdf', result.blob, result.filename, navigate)}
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
