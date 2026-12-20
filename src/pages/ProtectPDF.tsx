import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  Lock,
  Eye,
  EyeOff,
  AlertCircle,
  LockOpen,
  Info,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
import { Button } from '@unbrn/ui/Button';
import { Badge } from '@unbrn/ui/Badge';
import { Input } from '@unbrn/ui/Input';
import { Switch } from '../components/Switch';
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
import { useToolChoicesPersistence } from '../core/hooks/useToolChoicesPersistence';
import { loadToolChoices } from '../lib/toolChoices';
import { protectPDFWithQpdfBytes, type QpdfProtectOptions } from '../lib/qpdf';
import { stripPdfMetadataFromBytes } from '../lib/pdfMetadata';
import { protectPDFWorker } from '../workers/ProtectPDF/protectClient';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type ProtectStep = 'upload' | 'configure' | 'download';

interface ProtectOptions {
  openPassword: string;
  permissionsPassword: string;
  allowPrinting: boolean;
  allowCopying: boolean;
  allowEditing: boolean;
  allowAnnotations: boolean;
  encryption: 'aes256' | 'rc4128';
}

/** Remembered choices exclude both passwords — they are never saved. */
interface RememberedProtectChoices {
  allowPrinting?: boolean;
  allowCopying?: boolean;
  allowEditing?: boolean;
  allowAnnotations?: boolean;
  encryption?: 'aes256' | 'rc4128';
}

interface ProtectResult {
  blob: Blob;
  url: string;
  filename: string;
  originalSize: number;
  protectedSize: number;
}

const DEFAULT_OPTIONS: ProtectOptions = {
  openPassword: '',
  permissionsPassword: '',
  allowPrinting: true,
  allowCopying: true,
  allowEditing: false,
  allowAnnotations: true,
  encryption: 'aes256',
};

export const ProtectPDF: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [rememberedChoices] = useState(
    () => loadToolChoices<RememberedProtectChoices>('protect-pdf')
  );

  const [step, setStep] = useState<ProtectStep>('upload');
  const [options, setOptions] = useState<ProtectOptions>(() =>
    settings.rememberToolChoices
      ? {
          ...DEFAULT_OPTIONS,
          allowPrinting: rememberedChoices.allowPrinting ?? DEFAULT_OPTIONS.allowPrinting,
          allowCopying: rememberedChoices.allowCopying ?? DEFAULT_OPTIONS.allowCopying,
          allowEditing: rememberedChoices.allowEditing ?? DEFAULT_OPTIONS.allowEditing,
          allowAnnotations:
            rememberedChoices.allowAnnotations ?? DEFAULT_OPTIONS.allowAnnotations,
          encryption: rememberedChoices.encryption ?? DEFAULT_OPTIONS.encryption,
        }
      : DEFAULT_OPTIONS
  );

  useToolChoicesPersistence('protect-pdf', {
    allowPrinting: options.allowPrinting,
    allowCopying: options.allowCopying,
    allowEditing: options.allowEditing,
    allowAnnotations: options.allowAnnotations,
    encryption: options.encryption,
  });
  const [isProcessing, setIsProcessing] = useState(false);
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const {
    isLeaveConfirmOpen,
    handleLeaveCancel,
    handleLeaveConfirm,
  } = useLeaveGuard(step === 'configure', () => handleReset());
  const [showOpenPwd, setShowOpenPwd] = useState(false);
  const [showPermPwd, setShowPermPwd] = useState(false);
  const [stripMetadata, setStripMetadata] = useState(settings.scrubMetadata);
  const [error, setError] = useState<string | null>(null);
  const { result, setResult, clearResult } = useToolResult<ProtectResult>();
  const {
    file,
    pageCount,
    previewUrl,
    isLoadingFile,
    uploadError,
    handleFileSelected,
    resetFile,
  } = useToolFile({
    protectedActionLabel: 'adding new protection',
    protectedMessage: (name) =>
      `"${name}" is already password-protected. Unlock it first before adding new protection.`,
    uploadShortcutsEnabled: step === 'upload',
    onEscapeToHome: () => navigate('/'),
    onReady: () => {
      setError(null);
      setStep('configure');
    },
  });

  const handleReset = () => {
    resetFile();
    clearResult();
    setError(null);
    // Clear passwords for the next file, keep permission/encryption choices.
    setOptions((prev) => ({ ...prev, openPassword: '', permissionsPassword: '' }));
    setStripMetadata(settings.scrubMetadata);
    setShowOpenPwd(false);
    setShowPermPwd(false);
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

  const togglePermission = (key: keyof Pick<ProtectOptions, 'allowPrinting' | 'allowCopying' | 'allowEditing' | 'allowAnnotations'>) => {
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  useIncomingFile((incomingFile) => {
    handleFileSelected(incomingFile);
  });

  const handleProtect = async () => {
    if (!file || isProcessing) return;
    if (!options.openPassword && !options.permissionsPassword) {
      setError('Please enter an open password or a permissions password.');
      return;
    }

    setIsProcessing(true);
    setError(null);

    try {
      let pdfBytes: Uint8Array;
      if (typeof Worker !== 'undefined') {
        pdfBytes = await protectPDFWorker(file, options as QpdfProtectOptions, stripMetadata);
      } else {
        let inputBytes = new Uint8Array(await file.arrayBuffer());
        if (stripMetadata) {
          inputBytes = new Uint8Array(await stripPdfMetadataFromBytes(inputBytes));
        }
        pdfBytes = await protectPDFWithQpdfBytes(inputBytes, options as QpdfProtectOptions);
      }
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      if (!isMountedRef.current) {
        URL.revokeObjectURL(url);
        return;
      }
      const base = file.name.replace(/\.[^/.]+$/, '');
      const filename = `${base}-protected.pdf`;

      setResult({
        blob,
        url,
        filename,
        originalSize: file.size,
        protectedSize: blob.size,
      });

      setStep('download');
      setShowMobileOptions(false);

      if (settings.autoDownload) {
        downloadObjectUrl(url, filename);
      }
    } catch (err) {
      console.error('Failed to protect PDF:', err);
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to protect the PDF. The file may be corrupted or already password-protected.'
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const renderOptionsContent = () => (
    <div className="option-stack">

      <div className="option-card">
        <div className="option-heading">
          <span>Passwords</span>
        </div>
        <div className="option-body">
          <div>
            <div className="option-label">
              OPEN PASSWORD
            </div>
            <div style={{ position: 'relative' }}>
              <Input
                type={showOpenPwd ? 'text' : 'password'}
                value={options.openPassword}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOptions((prev) => ({ ...prev, openPassword: e.target.value }))}
                variant="outlined"
                size={2}
                accentColor="#ffffff5a"
                placeholder="********"
              />
              <button
                type="button"
                onClick={() => setShowOpenPwd((v) => !v)}
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'rgba(255,255,255,0.4)',
                  display: 'flex',
                  alignItems: 'center',
                  padding: 4,
                }}
              >
                {showOpenPwd ? <EyeOff style={{ width: 16, height: 16 }} /> : <Eye style={{ width: 16, height: 16 }} />}
              </button>
            </div>
          </div>
          <div>
            <div className="option-label">
              PERMISSIONS PASSWORD <span style={{ color: 'rgba(255,255,255,0.3)', textTransform: 'none', letterSpacing: 0 }}>· optional</span>
            </div>
            <div style={{ position: 'relative' }}>
              <Input
                type={showPermPwd ? 'text' : 'password'}
                value={options.permissionsPassword}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOptions((prev) => ({ ...prev, permissionsPassword: e.target.value }))}
                variant="outlined"
                size={2}
                accentColor="#ffffff5a"
                placeholder="********"
              />
              <button
                type="button"
                onClick={() => setShowPermPwd((v) => !v)}
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'rgba(255,255,255,0.4)',
                  display: 'flex',
                  alignItems: 'center',
                  padding: 4,
                }}
              >
                {showPermPwd ? <EyeOff style={{ width: 16, height: 16 }} /> : <Eye style={{ width: 16, height: 16 }} />}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="option-card">
        <div className="option-heading">
          <span>Permissions</span>
        </div>
        <div style={{ padding: '0 14px' }}>
          <Switch
            checked={options.allowPrinting}
            onChange={() => togglePermission('allowPrinting')}
            label="Allow Printing"
            description="High-resolution print access"
            variant="filled"
            accentColor={CATEGORY_THEMES.PDF}
            styles={{
              root: { padding: '11px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' },
              label: { fontSize: 13, fontWeight: 500, color: '#fff' },
              description: { fontSize: 12, color: 'rgba(255,255,255,0.4)' },
            }}
          />
          <Switch
            checked={options.allowCopying}
            onChange={() => togglePermission('allowCopying')}
            label="Allow Copying Text"
            description="Select and copy content"
            variant="filled"
            accentColor={CATEGORY_THEMES.PDF}
            styles={{
              root: { padding: '11px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' },
              label: { fontSize: 13, fontWeight: 500, color: '#fff' },
              description: { fontSize: 12, color: 'rgba(255,255,255,0.4)' },
            }}
          />
          <Switch
            checked={options.allowEditing}
            onChange={() => togglePermission('allowEditing')}
            label="Allow Editing"
            description="Modify document content"
            variant="filled"
            accentColor={CATEGORY_THEMES.PDF}
            styles={{
              root: { padding: '11px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' },
              label: { fontSize: 13, fontWeight: 500, color: '#fff' },
              description: { fontSize: 12, color: 'rgba(255,255,255,0.4)' },
            }}
          />
          <Switch
            checked={options.allowAnnotations}
            onChange={() => togglePermission('allowAnnotations')}
            label="Allow Annotations"
            description="Add comments and highlights"
            variant="filled"
            accentColor={CATEGORY_THEMES.PDF}
            styles={{
              root: { padding: '11px 0' },
              label: { fontSize: 13, fontWeight: 500, color: '#fff' },
              description: { fontSize: 12, color: 'rgba(255,255,255,0.4)' },
            }}
          />
        </div>
      </div>

      <div className="option-card">
        <div className="option-heading">
          <span>Encryption</span>
        </div>
        <div style={{ padding: '14px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {(['aes256', 'rc4128'] as const).map((enc) => {
              const isSelected = options.encryption === enc;
              const label = enc === 'aes256' ? 'AES-256' : 'RC4-128';
              const sublabel = enc === 'aes256' ? 'Recommended' : 'Legacy';
              return (
                <div
                  key={enc}
                  onClick={() => setOptions((prev) => ({ ...prev, encryption: enc }))}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 12,
                    border: isSelected ? `1.5px solid ${CATEGORY_THEMES.PDF}` : '1px solid rgba(255,255,255,0.08)',
                    background: isSelected ? `color-mix(in srgb, ${CATEGORY_THEMES.PDF} 8%, transparent)` : 'rgba(255,255,255,0.02)',
                    cursor: 'pointer',
                    textAlign: 'center',
                    transition: 'all 0.2s',
                    userSelect: 'none',
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 600, color: isSelected ? CATEGORY_THEMES.PDF : 'rgba(255,255,255,0.8)' }}>
                    {label}
                  </div>
                  <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', marginTop: 2 }}>
                    {sublabel}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="option-card">
        <div className="option-heading">
          <span>Privacy</span>
        </div>
        <div style={{ padding: '0 14px' }}>
          <Switch
            checked={stripMetadata}
            onChange={setStripMetadata}
            label="Strip document metadata"
            description="Remove author, creator and dates"
            variant="filled"
            accentColor={CATEGORY_THEMES.PDF}
            styles={{
              root: { padding: '11px 0' },
              label: { fontSize: 13, fontWeight: 500, color: '#fff' },
              description: { fontSize: 12, color: 'rgba(255,255,255,0.4)' },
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
          loading={isLoadingFile && "Inspecting PDF security..."}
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

      {step === 'configure' && file && (
        <WorkspaceLayout
          sidebarHeader={
            <WorkspaceSidebarHeader
              title="PROTECT PDF"
              summary={`${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<Lock style={{ width: 17, height: 17 }} />}
            />
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="PROTECT PDF"
              summary={`${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<Lock style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
            />
          }
          options={renderOptionsContent()}
          actionLabel={isProcessing ? 'Protecting...' : 'Protect PDF'}
          onAction={handleProtect}
          actionDisabled={isProcessing}
          actionLoading={isProcessing}
          actionAccentColor={CATEGORY_THEMES.PDF}
          actionButtonStyle={{ height: 48, borderRadius: 14, fontSize: 15, fontWeight: 600 }}
          footerExtra={
            error ? (
              <Alert
                variant="duo"
                accentColor={ALERT_THEMES.error.alert}
                icon={<AlertCircle />}
                title="Could not protect PDF"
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
                    border: `1.5px solid color-mix(in srgb, ${CATEGORY_THEMES.PDF} 50%, transparent)`,
                  }}
                >
                  <div className="pdf-unified-card-header">
                    <div className="merge-card-actions" style={{ minHeight: 32 }}>
                      {(options.openPassword || options.permissionsPassword) && (
                        <Badge variant="duo" size={2} accentColor="#ffffff5a" >
                          PROTECTED
                        </Badge>
                      )}
                    </div>
                  </div>

                  <div className="pdf-unified-card-preview">
                    {previewUrl ? (
                      <img src={previewUrl} alt={file.name} />
                    ) : (
                      <FileText style={{ width: 36, height: 36, color: '#bbb' }} />
                    )}
                    <span className="merge-card-number-pill">
                      {options.encryption === 'aes256' ? 'AES-256' : 'RC4-128'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
        </WorkspaceLayout>
      )}

      {step === 'download' && result && (
        <ExportCard
          restart={{ label: "Protect another PDF", onClick: handleReset }}
          edit={{ label: "Change settings", onClick: () => setStep('configure') }}
          filename={result.filename}
          meta={`${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(result.protectedSize)}`}
          accentColor={CATEGORY_THEMES.PDF}
          chainActions={buildPdfChainActions('protect-pdf', result.blob, result.filename, navigate)}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
        />
      )}

      <ConfirmLeaveModal
        opened={isLeaveConfirmOpen}
        onCancel={handleLeaveCancel}
        onConfirm={handleLeaveConfirm}
        title="Discard protection setup?"
        description="Going back discards your uploaded file and configuration."
      />
    </ToolShell>
  );
};

