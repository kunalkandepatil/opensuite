import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  Layers,
  AlertCircle,
  LockOpen,
  Info,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
import { Button } from '@unbrn/ui/Button';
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
  flattenPDFWorker,
  type FlattenMode,
  type FlattenQuality,
} from '../workers/FlattenPDF/flattenClient';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type FlattenStep = 'upload' | 'workspace' | 'download';

type FlattenResult = {
  blob: Blob;
  url: string;
  filename: string;
  size: number;
  pageCount: number;
  flattenedFields: number;
};

export const FlattenPDF: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [rememberedChoices] = useState(() =>
    loadToolChoices<{ mode?: FlattenMode; quality?: FlattenQuality }>('flatten-pdf')
  );
  const rememberChoices = settings.rememberToolChoices;

  const [step, setStep] = useState<FlattenStep>('upload');
  const [mode, setMode] = useState<FlattenMode>(
    rememberChoices ? (rememberedChoices.mode ?? 'forms') : 'forms'
  );
  const [quality, setQuality] = useState<FlattenQuality>(
    rememberChoices ? (rememberedChoices.quality ?? 'standard') : 'standard'
  );
  const [scrubMetadata, setScrubMetadata] = useState(settings.scrubMetadata);

  useToolChoicesPersistence('flatten-pdf', { mode, quality });

  const [isProcessing, setIsProcessing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const { result, setResult, clearResult } = useToolResult<FlattenResult>();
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
    protectedActionLabel: 'flattening',
    uploadShortcutsEnabled: step === 'upload',
    onEscapeToHome: () => navigate('/'),
    onReady: () => {
      setActionError(null);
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

  const handleFlatten = async () => {
    if (!file || isProcessing) return;
    setIsProcessing(true);
    setActionError(null);
    setProgressText('Starting...');

    try {
      const res = await flattenPDFWorker(
        file,
        {
          mode,
          quality,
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
      const outName = `${base}-flattened.pdf`;

      setResult({
        blob: res.blob,
        url: res.url,
        filename: outName,
        size: res.size,
        pageCount: res.pageCount,
        flattenedFields: res.flattenedFields,
      });
      setStep('download');
      setShowMobileOptions(false);

      if (settings.autoDownload) {
        downloadObjectUrl(res.url, outName);
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setActionError(err?.message || 'Failed to flatten PDF.');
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
          Choose a flattening method to make forms read-only.
        </div>
      </div>

      {actionError && (
        <div style={{ marginBottom: 6 }}>
          <Alert
            variant="duo"
            color={ALERT_THEMES.error.alert}
            title="Flatten Failed"
            description={actionError}
            icon={<AlertCircle style={{ width: 16, height: 16 }} />}
            onClose={() => setActionError(null)}
          />
        </div>
      )}

      <div className="option-card">
        <div className="option-heading">
          <span>Flatten Mode</span>
        </div>
        <div className="option-body">
          <div>
            <div className="option-label">Method</div>
            <Select
              options={[
                { value: 'forms', label: 'Forms & Fields (Vector)' },
                { value: 'rasterize', label: 'Full Page Raster (Static)' },
              ]}
              value={mode}
              onChange={(val: any) => setMode(val as FlattenMode)}
              accentColor="#5b5b5b21"
              size={2}
            />
            <p style={{ fontSize: 11, color: 'rgba(255,255,255,0.45)', lineHeight: 1.45, marginTop: 8, marginBottom: 0 }}>
              {mode === 'forms'
                ? 'Locks forms and keeps vector text.'
                : 'Turns each page into an image.'}
            </p>
          </div>

          {mode === 'rasterize' && (
            <div>
              <div className="option-label">Render Quality</div>
              <Select
                options={[
                  { value: 'standard', label: 'Standard (150 DPI)' },
                  { value: 'high', label: 'High (240 DPI)' },
                ]}
                value={quality}
                onChange={(val: any) => setQuality(val as FlattenQuality)}
                accentColor="#5b5b5b21"
                size={2}
              />
            </div>
          )}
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
          loading={isLoadingFile && "Preparing PDF to flatten..."}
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
              title="FLATTEN PDF"
              summary={`${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<Layers style={{ width: 17, height: 17 }} />}
            />
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="FLATTEN PDF"
              summary={`${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<Layers style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
            />
          }
          options={renderOptionsContent()}
          actionLabel={isProcessing ? progressText || 'Flattening...' : 'Flatten PDF'}
          onAction={handleFlatten}
          actionDisabled={isProcessing}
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
                    <img src={previewUrl} alt={file.name} />
                  ) : (
                    <FileText style={{ width: 36, height: 36, color: '#bbb' }} />
                  )}
                  <span className="merge-card-number-pill">
                    {mode === 'forms' ? 'Vector' : 'Raster'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </WorkspaceLayout>
      )}

      {step === 'download' && result && (
        <ExportCard
          restart={{ label: "Flatten another PDF", onClick: handleReset }}
          filename={result.filename}
          meta={`${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(result.size)}`}
          accentColor={CATEGORY_THEMES.PDF}
          chainActions={buildPdfChainActions('flatten-pdf', result.blob, result.filename, navigate)}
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
