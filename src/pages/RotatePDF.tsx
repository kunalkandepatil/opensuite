import { InlineAlert } from '../components/InlineAlert';
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  RotateCcw,
  RotateCw,
  Info,
  AlertCircle,
  LockOpen,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
import { Button } from '@unbrn/ui/Button';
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
import { buildPdfChainActions } from '../lib/toolChains';
import { rotatePDFWorker } from '../workers/RotatePDF/rotateClient';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type RotateStep = 'upload' | 'workspace' | 'download';

type RotateResult = {
  blob: Blob;
  url: string;
  size: number;
  pageCount: number;
  filename: string;
};

export const RotatePDF: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [step, setStep] = useState<RotateStep>('upload');
  const [rotations, setRotations] = useState<Record<number, number>>({});
  const [outputFilename, setOutputFilename] = useState('document-rotated.pdf');
  const [actionError, setActionError] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [showMobileOptions, setShowMobileOptions] = useState(false);

  const { result, setResult, clearResult } = useToolResult<RotateResult>();
  const {
    file,
    pageCount,
    thumbnails,
    isLoadingFile,
    uploadError,
    handleFileSelected,
    resetFile,
  } = useToolFile({
    protectedActionLabel: 'rotating its pages',
    protectedMessage: (name) => `"${name}" is password-protected. Unlock it first to rotate its pages.`,
    loadThumbnails: true,
    uploadShortcutsEnabled: step === 'upload',
    onEscapeToHome: () => navigate('/'),
    onReady: ({ file: readyFile }) => {
      setOutputFilename(`${readyFile.name.replace(/\.[^/.]+$/, '')}-rotated.pdf`);
      setRotations({});
      setStep('workspace');
    },
  });

  const handleReset = () => {
    setActionError('');
    resetFile();
    clearResult();
    setRotations({});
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

  const handleRotatePage = (pageIdx: number, delta: number) => {
    setRotations((prev) => ({
      ...prev,
      [pageIdx]: ((prev[pageIdx] || 0) + delta + 360) % 360,
    }));
  };

  const handleRotateAllCW = () => {
    setRotations((prev) => {
      const next: Record<number, number> = {};
      for (let i = 0; i < pageCount; i++) {
        next[i] = ((prev[i] || 0) + 90) % 360;
      }
      return next;
    });
  };

  const handleRotateAllCCW = () => {
    setRotations((prev) => {
      const next: Record<number, number> = {};
      for (let i = 0; i < pageCount; i++) {
        next[i] = ((prev[i] || 0) + 270) % 360;
      }
      return next;
    });
  };

  const handleResetRotations = () => {
    setRotations({});
  };

  useIncomingFile((incomingFile) => {
    handleFileSelected(incomingFile);
  });

  const handleApplyRotate = async () => {
    if (!file || pageCount === 0 || isProcessing) return;
    setActionError('');
    setIsProcessing(true);

    try {
      const resolvedName = outputFilename.trim()
        ? outputFilename.trim().toLowerCase().endsWith('.pdf')
          ? outputFilename.trim()
          : `${outputFilename.trim()}.pdf`
        : `${file.name.replace(/\.[^/.]+$/, '')}-rotated.pdf`;

      const nonZeroRotations: Record<number, number> = {};
      for (const [key, val] of Object.entries(rotations)) {
        if (val !== 0) nonZeroRotations[Number(key)] = val;
      }

      const workerResult = await rotatePDFWorker(
        file,
        nonZeroRotations,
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
      console.error('Rotate PDF error:', err);
      setActionError('Failed to rotate PDF pages. Please check your file.');
      if (showMobileOptions) setShowMobileOptions(true);
    } finally {
      setIsProcessing(false);
    }
  };

  const rotatedCount = Object.values(rotations).filter((v) => v !== 0).length;

  const renderOptionsContent = () => (
    <div className="option-stack">
      <InlineAlert>Use page arrows or rotate all pages at once below.</InlineAlert>

      <div className="option-card">
        <div className="option-heading">
          <span>Quick Actions</span>
        </div>
        <div className="option-body">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <Button
                variant="duo"
                accentColor="#ffffff"
                fullWidth
                size={2}
                onClick={handleRotateAllCCW}
                icon={<RotateCcw style={{ width: 14, height: 14 }} />}
                style={{
                  borderRadius: 12,
                  border: '1px solid rgba(255,255,255,0.1)',
                  color: 'rgba(255,255,255,0.9)',
                  justifyContent: 'center',
                  height: 38,
                  fontSize: 13,
                  fontWeight: 500,
                }}
              >
                All CCW
              </Button>
              <Button
                variant="duo"
                accentColor="#ffffff"
                fullWidth
                size={2}
                onClick={handleRotateAllCW}
                icon={<RotateCw style={{ width: 14, height: 14 }} />}
                style={{
                  borderRadius: 12,
                  border: '1px solid rgba(255,255,255,0.1)',
                  color: 'rgba(255,255,255,0.9)',
                  justifyContent: 'center',
                  height: 38,
                  fontSize: 13,
                  fontWeight: 500,
                }}
              >
                All CW
              </Button>
            </div>
            <Button
              variant="duo"
              accentColor="#ffffff"
              fullWidth
              size={2}
              onClick={handleResetRotations}
              icon={<RotateCcw style={{ width: 14, height: 14 }} />}
              style={{
                borderRadius: 12,
                border: '1px solid rgba(255,255,255,0.1)',
                color: 'rgba(255,255,255,0.9)',
                justifyContent: 'center',
                height: 40,
                fontSize: 13,
                fontWeight: 500,
              }}
            >
              Reset all rotations
            </Button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <ToolShell category="pdf">
      {step === 'upload' && (
        <UploadPage
          onFiles={files => handleFileSelected(files[0])}
          loading={isLoadingFile && "Loading pages to rotate..."}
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
          sidebarHeader={
            <WorkspaceSidebarHeader
              title="ROTATE PDF"
              summary={`${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              accentNote={
                rotatedCount > 0
                  ? `${rotatedCount} ${rotatedCount === 1 ? 'page' : 'pages'} rotated`
                  : undefined
              }
              icon={<RotateCw style={{ width: 17, height: 17 }} />}
            />
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="ROTATE PDF"
              summary={`${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              accentNote={
                rotatedCount > 0
                  ? `${rotatedCount} ${rotatedCount === 1 ? 'page' : 'pages'} rotated`
                  : undefined
              }
              icon={<RotateCw style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
            />
          }
          options={renderOptionsContent()}
          actionLabel="Rotate PDF"
          onAction={handleApplyRotate}
          actionDisabled={pageCount === 0 || isProcessing}
          actionLoading={isProcessing}
          footerExtra={actionError && <InlineAlert kind="error" onClose={() => setActionError('')}>{actionError}</InlineAlert>}
          actionAccentColor={CATEGORY_THEMES.PDF}
          actionButtonStyle={{ height: 48, borderRadius: 14, fontSize: 15, fontWeight: 600 }}
          mobileFooterStyle={{ paddingTop: 16 }}
          showMobileOptions={showMobileOptions}
          onShowMobileOptions={() => setShowMobileOptions(true)}
          onCloseMobileOptions={() => setShowMobileOptions(false)}
        >
          <div>
            <div className="workspace-cards-grid">
              {Array.from({ length: pageCount }, (_, i) => {
                const rotation = rotations[i] || 0;
                const thumb = thumbnails[i];

                return (
                  <div key={i} className="file-item-card">
                    <div className="pdf-unified-card-header">
                      <div className="merge-card-actions">
                        <button
                          type="button"
                          onClick={() => handleRotatePage(i, -90)}
                          className="merge-card-action-btn"
                          title="Rotate 90° counter-clockwise"
                        >
                          <RotateCcw style={{ width: 14, height: 14 }} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRotatePage(i, 90)}
                          className="merge-card-action-btn"
                          title="Rotate 90° clockwise"
                        >
                          <RotateCw style={{ width: 14, height: 14 }} />
                        </button>

                      </div>
                    </div>

                    <div className="pdf-unified-card-preview">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={`Page ${i + 1}`}
                          style={{
                            transform: `rotate(${rotation}deg)`,
                            transition: 'transform 0.3s ease',
                          }}
                        />
                      ) : (
                        <FileText
                          style={{
                            width: 36,
                            height: 36,
                            color: '#bbb',
                            transform: `rotate(${rotation}deg)`,
                            transition: 'transform 0.3s ease',
                          }}
                        />
                      )}
                      <span className="merge-card-number-pill">Page {i + 1}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </WorkspaceLayout>
      )}

      {step === 'download' && result && (
        <ExportCard
          restart={{ label: "Rotate another PDF", onClick: handleReset }}
          edit={{ label: "Back to pages", onClick: () => setStep('workspace') }}
          filename={result.filename}
          meta={`${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(result.size)}`}
          accentColor={CATEGORY_THEMES.PDF}
          chainActions={buildPdfChainActions('rotate-pdf', result.blob, result.filename, navigate)}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
        />
      )}

      <ConfirmLeaveModal
        opened={isLeaveConfirmOpen}
        onCancel={handleLeaveCancel}
        onConfirm={handleLeaveConfirm}
        title="Discard rotation setup?"
        description="Going back discards your rotation settings."
      />
    </ToolShell>
  );
};

