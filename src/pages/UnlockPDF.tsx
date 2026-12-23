import { getToolByRoute } from '../registry/tools';
import type { PdfReturn } from '../lib/pdfRecovery';
import { PdfUploadAlert } from '../components/PdfUploadAlert';
import React, { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  FileText,
  Check,
  LockOpen,
  Lock,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  Info,
} from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import { UploadPage } from '../components/UploadPage';
import { Input } from '@unbrn/ui/Input';
import { Alert } from '@unbrn/ui/Alert';
import { ConfirmLeaveModal } from '../components/ConfirmLeaveModal';
import { ExportCard } from '../components/ExportCard';
import { WorkspaceSidebarHeader, WorkspaceSheetHeader } from '../components/WorkspaceHeader';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { useIncomingFile } from '../hooks/useIncomingFile';
import { buildPdfChainActions } from '../lib/toolChains';
import { useSettings } from '../context/SettingsContext';
import { formatBytes } from '../lib/formatBytes';
import { ToolShell } from '../core/shell/ToolShell';
import { WorkspaceLayout } from '../core/shell/WorkspaceLayout';
import { useToolFile } from '../core/hooks/useToolFile';
import { useToolResult, downloadObjectUrl } from '../core/hooks/useToolResult';
import { inspectPdfSecurity, type PdfSecurityInfo } from '../lib/pdfPermissions';
import { unlockPDFWithQpdf } from '../lib/qpdf';
import { stripPdfMetadataFromBytes } from '../lib/pdfMetadata';
import { unlockPDFWorker } from '../workers/UnlockPDF/unlockClient';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type UnlockStep = 'upload' | 'configure' | 'download';

interface UnlockResult {
  blob: Blob;
  url: string;
  filename: string;
  originalSize: number;
  unlockedSize: number;
}

async function unlockPDF(file: File, password: string, scrubMetadata = false): Promise<Uint8Array> {
  if (typeof Worker !== 'undefined') {
    return unlockPDFWorker(file, password, scrubMetadata);
  }

  const arrayBuffer = await file.arrayBuffer();

  try {
    await PDFDocument.load(arrayBuffer);
    throw new Error('NOT_ENCRYPTED');
  } catch (err: any) {
    if (err?.message === 'NOT_ENCRYPTED') throw err;
  }

  let decrypted = await unlockPDFWithQpdf(file, password);
  if (scrubMetadata) {
    decrypted = new Uint8Array(await stripPdfMetadataFromBytes(decrypted));
  }
  return decrypted;
}

export const UnlockPDF: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = useRef<(PdfReturn & { source: File }) | undefined>(undefined);
  const { settings } = useSettings();

  const [step, setStep] = useState<UnlockStep>('upload');
  const [isLocked, setIsLocked] = useState<boolean | null>(null);
  const [securityInfo, setSecurityInfo] = useState<PdfSecurityInfo | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeFileRef = useRef<File | null>(null);
  const {
    isLeaveConfirmOpen,
    handleLeaveCancel,
    handleLeaveConfirm,
  } = useLeaveGuard(step === 'configure', () => handleReset(), next =>
    next.pathname === returnTo.current?.path && next.state?.file instanceof File
  );
  const { result, setResult, clearResult } = useToolResult<UnlockResult>();
  const {
    file,
    pageCount,
    previewUrl,
    isLoadingFile,
    uploadError,
    handleFileSelected,
    resetFile,
  } = useToolFile({
    allowEncrypted: true,
    uploadShortcutsEnabled: step === 'upload',
    onEscapeToHome: () => navigate('/'),
    onReady: ({ file: readyFile, isEncrypted }) => {
      activeFileRef.current = readyFile;
      setIsLocked(isEncrypted);
      setSecurityInfo(null);
      setPassword('');
      setError(null);
      setStep('configure');
      if (isEncrypted) {
        void inspectPdfSecurity(readyFile)
          .then((info) => {
            if (activeFileRef.current === readyFile) {
              setSecurityInfo(info);
            }
          })
          .catch(() => {});
      }
    },
  });

  const handleReset = () => {
    returnTo.current = undefined;
    resetFile();
    clearResult();
    activeFileRef.current = null;
    setIsLocked(null);
    setSecurityInfo(null);
    setError(null);
    setPassword('');
    setShowPassword(false);
    setStep('upload');
  };

  useEffect(() => {
    if (showMobileOptions || isLeaveConfirmOpen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [showMobileOptions, isLeaveConfirmOpen]);

  useIncomingFile((incoming) => {
    const target = location.state?.pdfReturn as PdfReturn | undefined;
    returnTo.current = target && target.path !== location.pathname && getToolByRoute(target.path)
      ? { ...target, source: incoming } : undefined;
    handleFileSelected(incoming);
  });

  const handleUnlock = async () => {
    if (!file || isProcessing || isLocked !== true) return;
    setIsProcessing(true);
    setError(null);

    try {
      const pdfBytes = await unlockPDF(file, password, settings.scrubMetadata);
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      if (!isMountedRef.current || activeFileRef.current !== file) return;
      const base = file.name.replace(/\.[^/.]+$/, '');
      const filename = `${base}-unlocked.pdf`;

      const target = returnTo.current;
      if (target?.source === file) {
        const unlocked = new File([blob], filename, { type: blob.type });
        navigate(target.path, { replace: true, state: { file: unlocked, mergeResume: target.merge } });
        return;
      }

      const url = URL.createObjectURL(blob);
      setResult({
        blob,
        url,
        filename,
        originalSize: file.size,
        unlockedSize: blob.size,
      });

      setStep('download');
      setShowMobileOptions(false);

      if (settings.autoDownload) {
        downloadObjectUrl(url, filename);
      }
    } catch (err: any) {
      if (err?.message === 'NOT_ENCRYPTED') {
        setError('This PDF is not password-protected. No unlock is needed.');
      } else if (err?.message === 'WRONG_PASSWORD') {
        setError('Incorrect password. Please check and try again.');
      } else {
        setError('Failed to unlock the PDF. The file may be corrupted.');
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const isInputDisabled = isLocked !== true || isProcessing;

  const renderOptionsContent = () => (
    <div className="option-stack">
      {isLocked === false && (
        <Alert
          variant="duo"
          accentColor={ALERT_THEMES.success.alert}
          icon={<CheckCircle2 />}
          title="No password lock"
          description="This PDF is already unlocked."
          styles={{
            root: { padding: '12px 14px', borderRadius: 14 },
            icon: { marginTop: 1 },
            title: { fontSize: 13 },
            description: { fontSize: 12 },
          }}
        />
      )}

      {isLocked === true && securityInfo && !securityInfo.requiresOpenPassword && (
        <Alert
          variant="duo"
          accentColor={ALERT_THEMES.info.alert}
          icon={<Info />}
          title="Permissions lock only"
          description="Unlock without a password."
          styles={{
            root: { padding: '12px 14px', borderRadius: 14 },
            icon: { marginTop: 1 },
            title: { fontSize: 13 },
            description: { fontSize: 12 },
          }}
        />
      )}

      <div
        className="option-card"
      >
        <div
          className="option-heading"
        >
          <span>Password</span>
        </div>
        <div className="option-body">
          <div>
            <div
              className="option-label"
            >
              PDF PASSWORD
            </div>
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.45)', marginBottom: 10 }}>
              {isLocked === false
                ? 'No password required for this document'
                : securityInfo && !securityInfo.requiresOpenPassword
                  ? 'Leave blank to unlock restrictions, or enter owner password'
                  : 'Required to unlock the document'}
            </div>
            <div
              style={{ position: 'relative', opacity: isInputDisabled ? 0.5 : 1 }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isInputDisabled) handleUnlock();
              }}
            >
              <Input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)}
                variant="outlined"
                size={2}
                accentColor="#ffffff5a"
                placeholder={
                  isLocked === false
                    ? 'PDF is not locked'
                    : securityInfo && !securityInfo.requiresOpenPassword
                      ? 'Optional (click Unlock PDF)'
                      : '********'
                }
                disabled={isInputDisabled}
              />
              <button
                type="button"
                disabled={isInputDisabled}
                onClick={() => setShowPassword((v) => !v)}
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: isInputDisabled ? 'not-allowed' : 'pointer',
                  color: 'rgba(255,255,255,0.4)',
                  display: 'flex',
                  alignItems: 'center',
                  padding: 4,
                }}
              >
                {showPassword ? <EyeOff style={{ width: 16, height: 16 }} /> : <Eye style={{ width: 16, height: 16 }} />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {isLocked === true && securityInfo && (
        <div
          className="option-card"
        >
          <div
            className="option-heading option-between"
          >
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <span>Permission Inspector</span>
            </div>
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: CATEGORY_THEMES.PDF,
                background: `color-mix(in srgb, ${CATEGORY_THEMES.PDF} 12%, transparent)`,
                padding: '2px 8px',
                borderRadius: 6,
              }}
            >
              {securityInfo.encryptionLabel}
            </span>
          </div>
          <div style={{ overflow: 'hidden' }}>
            {[
              {
                label: 'Open password',
                allowed: !securityInfo.requiresOpenPassword,
                statusText: securityInfo.requiresOpenPassword ? 'Required' : 'Not required',
              },
              ...(securityInfo.permissionsKnown
                ? [
                    {
                      label: 'Printing',
                      allowed: securityInfo.permissions.printing !== 'blocked',
                      statusText:
                        securityInfo.permissions.printing === 'full'
                          ? 'Full'
                          : securityInfo.permissions.printing === 'low'
                            ? 'Low-res'
                            : 'Blocked',
                    },
                    {
                      label: 'Copying text',
                      allowed: securityInfo.permissions.copying,
                      statusText: securityInfo.permissions.copying ? 'Allowed' : 'Blocked',
                    },
                    {
                      label: 'Editing',
                      allowed: securityInfo.permissions.editing,
                      statusText: securityInfo.permissions.editing ? 'Allowed' : 'Blocked',
                    },
                    {
                      label: 'Annotations',
                      allowed: securityInfo.permissions.annotations,
                      statusText: securityInfo.permissions.annotations ? 'Allowed' : 'Blocked',
                    },
                  ]
                : []),
            ].map((row, idx, arr) => (
              <div
                key={row.label}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  borderBottom: idx < arr.length - 1 ? '1px solid rgba(255,255,255,0.05)' : 'none',
                  fontSize: 12,
                }}
              >
                <span style={{ color: 'rgba(255,255,255,0.72)' }}>{row.label}</span>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    fontWeight: 500,
                    color: row.allowed ? ALERT_THEMES.success.alert : ALERT_THEMES.error.alert,
                  }}
                >
                  {row.allowed ? (
                    <Check style={{ width: 12, height: 12 }} />
                  ) : (
                    <Lock style={{ width: 11, height: 11 }} />
                  )}
                  {row.statusText}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <ToolShell category="pdf">
      {step === 'upload' && (
        <UploadPage
          onFiles={files => handleFileSelected(files[0])}
          loading={isLoadingFile && "Checking PDF encryption..."}
        >
          {uploadError && <PdfUploadAlert error={uploadError} />}
        </UploadPage>
      )}

      {step === 'configure' && file && (
        <WorkspaceLayout
          sidebarHeader={
            <WorkspaceSidebarHeader
              title="UNLOCK PDF"
              summary={`${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<LockOpen style={{ width: 17, height: 17 }} />}
            />
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="UNLOCK PDF"
              summary={`${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<LockOpen style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
            />
          }
          options={renderOptionsContent()}
          actionLabel={isProcessing ? 'Unlocking...' : 'Unlock PDF'}
          onAction={handleUnlock}
          actionDisabled={isProcessing || isLocked !== true}
          actionLoading={isProcessing}
          actionAccentColor={CATEGORY_THEMES.PDF}
          actionIcon={<LockOpen style={{ width: 16, height: 16 }} />}
          actionButtonStyle={{ height: 48, borderRadius: 14, fontSize: 15, fontWeight: 600 }}
          footerExtra={
            error ? (
              <Alert
                variant="duo"
                accentColor={ALERT_THEMES.error.alert}
                icon={<AlertCircle />}
                title="Could not unlock PDF"
                description={error}
                style={{ marginTop: 12 }}
                styles={{
                  root: { padding: '12px 14px', borderRadius: 14 },
                  icon: { marginTop: 1 },
                  title: { fontSize: 13 },
                  description: { fontSize: 12 },
                }}
              />
            ) : undefined
          }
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
                    border: isLocked === true ? `1.5px solid color-mix(in srgb, ${CATEGORY_THEMES.PDF} 50%, transparent)` : undefined,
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
                    {isLocked === true && (
                      <span className="merge-card-number-pill">LOCKED</span>
                    )}
                    {isLocked === false && (
                      <span className="merge-card-number-pill">{formatBytes(file.size)}</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
        </WorkspaceLayout>
      )}

      {step === 'download' && result && (
        <ExportCard
          restart={{ label: "Unlock another PDF", onClick: handleReset }}
          edit={{ label: "Change password", onClick: () => setStep('configure') }}
          filename={result.filename}
          meta={`${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(result.unlockedSize)}`}
          accentColor={CATEGORY_THEMES.PDF}
          chainActions={buildPdfChainActions('unlock-pdf', result.blob, result.filename, navigate)}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
        />
      )}

      <ConfirmLeaveModal
        opened={isLeaveConfirmOpen}
        onCancel={handleLeaveCancel}
        onConfirm={handleLeaveConfirm}
        title="Discard unlock setup?"
        description="Going back discards your uploaded file and configuration."
      />
    </ToolShell>
  );
};
