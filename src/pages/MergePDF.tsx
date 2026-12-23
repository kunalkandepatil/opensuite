import { InlineAlert } from '../components/InlineAlert';
import React, { useState, useRef, useEffect } from 'react';
import { useCardDrag } from '../hooks/useCardDrag';
import { useNavigate } from 'react-router-dom';
import {
  Plus,
  ArrowUpDown,
  FileText,
  Check,
  Merge as MergeIcon,
  X,
  Lock,
  Unlock,
  RotateCw,
  Info,
  AlertCircle,
  LockOpen,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
import { Button } from '@unbrn/ui/Button';
import { Select } from '@unbrn/ui/Select';
import { Switch } from '../components/Switch';
import { Alert } from '@unbrn/ui/Alert';
import { ConfirmLeaveModal } from '../components/ConfirmLeaveModal';
import { ExportCard } from '../components/ExportCard';
import { useTopLoader } from '../components/TopLoader';
import { WorkspaceSidebarHeader, WorkspaceSheetHeader } from '../components/WorkspaceHeader';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { useIncomingFile } from '../hooks/useIncomingFile';
import { buildPdfChainActions } from '../lib/toolChains';
import { useSettings } from '../context/SettingsContext';
import { inspectPDF, formatBytes, PDFFileInfo } from '../lib/pdfUtils';
import { ToolShell } from '../core/shell/ToolShell';
import { WorkspaceLayout } from '../core/shell/WorkspaceLayout';
import { useToolResult, downloadObjectUrl } from '../core/hooks/useToolResult';
import { useToolChoicesPersistence } from '../core/hooks/useToolChoicesPersistence';
import { loadToolChoices } from '../lib/toolChoices';
import { mergePDFsWorker } from '../workers/MergePDF/mergeClient';
import type { PageSizeFit } from '../lib/pdfMergeOptions';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type MergeStep = 'upload' | 'workspace' | 'download';

type MergeResultUi = {
  blob: Blob;
  url: string;
  size: number;
  pageCount: number;
  filename: string;
};

export const MergePDF: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [rememberedChoices] = useState(() =>
    loadToolChoices<{ pageSizeFit?: PageSizeFit; autoBookmarks?: boolean }>('merge-pdf')
  );
  const rememberChoices = settings.rememberToolChoices;

  const [step, setStep] = useState<MergeStep>('upload');
  const [files, setFiles] = useState<PDFFileInfo[]>([]);
  const [pageSizeFit, setPageSizeFit] = useState<PageSizeFit>(
    rememberChoices ? (rememberedChoices.pageSizeFit ?? 'original') : 'original'
  );
  const [autoBookmarks, setAutoBookmarks] = useState(
    rememberChoices ? (rememberedChoices.autoBookmarks ?? true) : true
  );

  useToolChoicesPersistence('merge-pdf', { pageSizeFit, autoBookmarks });
  const [actionError, setActionError] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  useTopLoader(isLoadingFile);
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const {
    isLeaveConfirmOpen,
    handleLeaveCancel,
    handleLeaveConfirm,
  } = useLeaveGuard(step === 'workspace', () => handleReset());
  const [isSortedFeedback, setIsSortedFeedback] = useState(false);
  const [uploadError, setUploadError] = useState<{
    message: string;
    isProtected?: boolean;
    protectedFile?: File;
  } | null>(null);
  useEffect(() => {
    if (showMobileOptions || isLeaveConfirmOpen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [showMobileOptions, isLeaveConfirmOpen]);

  const { result, setResult, clearResult } = useToolResult<MergeResultUi>();

  const isMountedRef = useRef(true);
  const loadGenRef = useRef(0);
  const sortTimerRef = useRef<number | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      loadGenRef.current++;
      if (sortTimerRef.current !== null) window.clearTimeout(sortTimerRef.current);
    };
  }, []);

  const handleReset = () => {
    setActionError('');
    loadGenRef.current++;
    clearResult();
    setFiles([]);
    setUploadError(null);
    setIsLoadingFile(false);
    setStep('upload');
  };

  const handlePointerDown = useCardDrag(files, setFiles, isProcessing);

  const handleFilesAdded = async (incomingFiles: FileList | File[]) => {
    const incomingArray = Array.from(incomingFiles);
    if (incomingArray.length === 0) return;

    const pdfFiles = incomingArray.filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );

    if (pdfFiles.length === 0) {
      setUploadError({ message: 'Please select valid PDF files.' });
      return;
    }

    setUploadError(null);
    setIsLoadingFile(true);
    const loadGen = ++loadGenRef.current;

    const validatedResults: (PDFFileInfo | null)[] = new Array(pdfFiles.length).fill(null);
    const protectedFiles: File[] = [];
    const failedNames: string[] = [];

    // Validate & inspect PDFs concurrently (max 3 at once) before adding to workspace
    let cursor = 0;
    const concurrency = Math.min(3, pdfFiles.length);

    const worker = async () => {
      while (cursor < pdfFiles.length && isMountedRef.current && loadGenRef.current === loadGen) {
        const index = cursor++;
        const f = pdfFiles[index];
        try {
          const { pageCount, previewUrl, isEncrypted } = await inspectPDF(f);
          if (isEncrypted) {
            protectedFiles.push(f);
            continue;
          }
          if (pageCount <= 0) {
            failedNames.push(f.name);
            continue;
          }
          validatedResults[index] = {
            id: Math.random().toString(36).substring(2, 9) + '-' + Date.now() + '-' + index,
            file: f,
            name: f.name,
            size: f.size,
            pageCount,
            previewUrl,
            originalIndex: index + 1,
          };
        } catch (err) {
          console.error('Failed to inspect PDF:', f.name, err);
          failedNames.push(f.name);
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
    } finally {
      if (isMountedRef.current && loadGenRef.current === loadGen) {
        setIsLoadingFile(false);
      }
    }
    if (!isMountedRef.current || loadGenRef.current !== loadGen) return;

    const validItems = validatedResults.filter((item): item is PDFFileInfo => item !== null);

    if (validItems.length > 0) {
      setFiles((prev) => {
        const baseIndex = prev.reduce((max, item) => Math.max(max, item.originalIndex ?? 0), 0);
        const numberedItems = validItems.map((item, idx) => ({
          ...item,
          originalIndex: baseIndex + idx + 1,
        }));
        return [...prev, ...numberedItems];
      });
      setStep('workspace');
    }

    if (protectedFiles.length > 0 || failedNames.length > 0) {
      const parts: string[] = [];
      if (protectedFiles.length > 0) {
        parts.push(
          protectedFiles.length === 1
            ? `"${protectedFiles[0].name}" is password-protected and must be unlocked first.`
            : `${protectedFiles.length} password-protected files (${protectedFiles.map((f) => f.name).join(', ')}) must be unlocked first.`
        );
      }
      if (failedNames.length > 0) {
        parts.push(
          failedNames.length === 1
            ? `"${failedNames[0]}" could not be opened and was skipped.`
            : `${failedNames.length} files (${failedNames.join(', ')}) could not be opened and were skipped.`
        );
      }
      setUploadError({
        message: parts.join(' '),
        isProtected: protectedFiles.length > 0,
        protectedFile: protectedFiles[0],
      });
    }
  };

  useIncomingFile(
    (incomingFile) => {
      handleFilesAdded([incomingFile]);
    },
    (incomingFiles) => {
      handleFilesAdded(incomingFiles);
    }
  );

  useEffect(() => {
    if (step !== 'upload') return;

    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.files;
      if (items && items.length > 0) {
        const valid = Array.from(items).filter(
          (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
        );
        if (valid.length > 0) {
          e.preventDefault();
          handleFilesAdded(valid);
        }
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        navigate('/');
      }
    };

    window.addEventListener('paste', handlePaste);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('paste', handlePaste);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [step, navigate]);

  const handleSortAZ = () => {
    setFiles((prev) => {
      // Keep locked files at their fixed indexes
      const unlockedIndices: number[] = [];
      const unlockedFiles: PDFFileInfo[] = [];
      prev.forEach((f, idx) => {
        if (!f.isLocked) {
          unlockedIndices.push(idx);
          unlockedFiles.push(f);
        }
      });

      unlockedFiles.sort((a, b) => a.name.localeCompare(b.name));

      const result = [...prev];
      unlockedIndices.forEach((targetIdx, i) => {
        result[targetIdx] = unlockedFiles[i];
      });
      return result;
    });
    setIsSortedFeedback(true);
    if (sortTimerRef.current !== null) window.clearTimeout(sortTimerRef.current);
    sortTimerRef.current = window.setTimeout(() => {
      sortTimerRef.current = null;
      setIsSortedFeedback(false);
    }, 1500);
  };

  const handleRemoveFile = (id: string) => {
    const remaining = files.filter((f) => f.id !== id);
    setFiles(remaining);
    if (remaining.length === 0) {
      setUploadError(null);
      setResult(null);
      setStep('upload');
    }
  };

  const handleToggleLock = (id: string) => {
    setFiles((prev) =>
      prev.map((f) => (f.id === id ? { ...f, isLocked: !f.isLocked } : f))
    );
  };

  const handleRotate = (id: string) => {
    setFiles((prev) =>
      prev.map((f) => {
        if (f.id === id) {
          const nextRot = ((f.rotation || 0) + 90) % 360;
          return { ...f, rotation: nextRot };
        }
        return f;
      })
    );
  };

  const totalPages = files.reduce((acc, f) => acc + f.pageCount, 0);
  const totalBytes = files.reduce((acc, f) => acc + f.size, 0);
  const fileSummary = `${files.length} ${files.length === 1 ? 'file' : 'files'} · ${totalPages} ${totalPages === 1 ? 'page' : 'pages'} · ${formatBytes(totalBytes)}`;

  const renderOptionsContent = () => (
    <div className="option-stack">
      <InlineAlert>Drag files to set the order or add more PDFs below.</InlineAlert>

      <div className="option-card">
        <div className="option-heading">
          <span>Layout</span>
        </div>
        <div className="option-body">
          <div className="option-label">
            PAGE SIZE
          </div>
          <Select
            options={[
              { value: 'original', label: 'Original' },
              { value: 'a4', label: 'Fit A4' },
              { value: 'letter', label: 'Letter' },
            ]}
            value={pageSizeFit}
            onChange={(val: string) => setPageSizeFit(val as 'original' | 'a4' | 'letter')}
            accentColor="#5b5b5b21"
            size={2}
          />
        </div>
      </div>

      <div className="option-card">
        <div className="option-heading">
          <span>Options</span>
        </div>
        <div className="option-body">
          <Switch
            checked={autoBookmarks}
            onChange={setAutoBookmarks}
            accentColor={CATEGORY_THEMES.PDF}
            label="Auto-bookmarks"
            description="Use filenames as bookmarks"
            variant="filled"
            styles={{
              label: { fontSize: 13, fontWeight: 500, color: '#fff' },
              description: { fontSize: 12, color: 'rgba(255,255,255,0.4)' },
            }}
          />
        </div>
      </div>

      <div className="option-card">
        <div className="option-heading">
          <span>Sort</span>
        </div>
        <div className="option-body">
          <Button
            variant="duo"
            accentColor="#ffffff"
            fullWidth
            size={2}
            onClick={handleSortAZ}
            icon={isSortedFeedback ? <Check style={{ width: 14, height: 14, color: '#4ade80' }} /> : <ArrowUpDown style={{ width: 14, height: 14 }} />}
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
            {isSortedFeedback ? 'Sorted files A–Z!' : 'Sort files A–Z'}
          </Button>
        </div>
      </div>
    </div>
  );

  const handleMerge = async () => {
    if (files.length === 0 || isProcessing) return;
    setActionError('');
    setIsProcessing(true);

    try {
      const merged = await mergePDFsWorker(
        files.map((f) => ({
          file: f.file,
          id: f.id,
          name: f.name,
          rotation: f.rotation || 0,
        })),
        undefined,
        settings.scrubMetadata,
        pageSizeFit,
        autoBookmarks
      );

      const resolvedName = 'project-merged.pdf';

      setResult({
        ...merged,
        filename: resolvedName,
      });

      setStep('download');
      setShowMobileOptions(false);

      if (settings.autoDownload) {
        downloadObjectUrl(merged.url, resolvedName);
      }
    } catch (err) {
      console.error('Merge error:', err);
      setActionError('Failed to merge PDFs. Please check your files.');
      if (showMobileOptions) setShowMobileOptions(true);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <ToolShell category="pdf">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,application/pdf"
        style={{ display: 'none' }}
        onChange={(e) => e.target.files && handleFilesAdded(e.target.files)}
      />

      {step === 'upload' && (
        <UploadPage
          multiple onFiles={handleFilesAdded}
          loading={isLoadingFile && "Preparing files to merge..."}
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

      {step === 'workspace' && (
        <WorkspaceLayout
          sidebarHeader={
            <WorkspaceSidebarHeader
              title="MERGE PDF"
              summary={fileSummary}
              icon={<MergeIcon style={{ width: 17, height: 17 }} />}
            />
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="MERGE PDF"
              summary={fileSummary}
              icon={<MergeIcon style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
            />
          }
          options={renderOptionsContent()}
          actionLabel={files.length === 1 ? 'Merge PDF' : `Merge ${files.length} PDFs`}
          onAction={handleMerge}
          actionDisabled={files.length === 0 || isProcessing}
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
              {uploadError && (
                <Alert
                  variant="duo"
                  accentColor={uploadError.isProtected ? ALERT_THEMES.info.alert : ALERT_THEMES.error.alert}
                  icon={uploadError.isProtected ? <Info /> : <AlertCircle />}
                  title={uploadError.isProtected ? 'Protected PDF skipped' : 'Skipped unreadable PDF'}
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
                  style={{ marginBottom: 20 }}
                  styles={{
                    root: { padding: '12px 16px', borderRadius: 14 },
                    icon: { marginTop: 1 },
                    title: { fontSize: 13 },
                    description: { fontSize: 12 },
                    actions: { marginTop: 12, paddingTop: 12 },
                  }}
                />
              )}

              <div className="workspace-cards-grid">
                {files.map((file) => {
                  return (
                    <div
                      key={file.id}
                      onPointerDown={(e) => handlePointerDown(e, file)}
                      className={`file-item-card ${file.isLocked ? 'file-item-card-locked' : ''}`}
                      title={file.name}
                    >
                      <div className="pdf-unified-card-header">
                        <div className="merge-card-actions">
                          {!file.isLocked && <span className="card-drag-handle" role="img" aria-label="Drag to reorder" />}
                          <button
                            type="button"
                            onClick={() => handleToggleLock(file.id)}
                            className={`merge-card-action-btn ${file.isLocked ? 'merge-card-action-btn-locked' : ''}`}
                            title={file.isLocked ? 'Unlock PDF' : 'Lock PDF'}
                          >
                            {file.isLocked ? (<Lock style={{ width: 14, height: 14 }} />) : (<Unlock style={{ width: 14, height: 14, opacity: 0.7 }} />)}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRotate(file.id)}
                            className="merge-card-action-btn"
                            title="Rotate 90° clockwise"
                          >
                            <RotateCw style={{ width: 14, height: 14 }} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveFile(file.id)}
                            className="merge-card-action-btn merge-card-delete-btn"
                            title="Remove PDF"
                          >
                            <X style={{ width: 15, height: 15, strokeWidth: 2.5 }} />
                          </button>
                        </div>
                      </div>

                      <div className="pdf-unified-card-preview">
                        {file.previewUrl ? (
                          <img
                            src={file.previewUrl}
                            alt={file.name}
                            style={{
                              transform: file.rotation ? `rotate(${file.rotation}deg)` : undefined,
                              transition: 'transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
                            }}
                          />
                        ) : (
                          <FileText style={{ width: 36, height: 36, color: '#bbb' }} />
                        )}
                        <span className="merge-card-number-pill">
                          {String(file.originalIndex).padStart(2, '0')}
                        </span>
                      </div>
                    </div>
                  );
                })}

                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="add-card-dashed"
                >
                  <Plus style={{ width: 28, height: 28, marginBottom: 8 }} />
                  <span style={{ fontSize: 14, fontWeight: 500 }}>Add PDFs</span>
                </div>
              </div>
            </div>
        </WorkspaceLayout>
      )}

      {step === 'download' && result && (
        <ExportCard
          restart={{ label: "Merge more files", onClick: handleReset }}
          edit={{ label: "Back to files", onClick: () => setStep('workspace') }}
          filename={result.filename}
          meta={`${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(result.size)}`}
          accentColor={CATEGORY_THEMES.PDF}
          chainActions={buildPdfChainActions('merge-pdf', result.blob, result.filename, navigate)}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
        />
      )}

      <ConfirmLeaveModal
        opened={isLeaveConfirmOpen}
        onCancel={handleLeaveCancel}
        onConfirm={handleLeaveConfirm}
        title="Discard merge configuration?"
        description="Going back discards your uploaded files and arrangement."
      />
    </ToolShell>
  );
};
