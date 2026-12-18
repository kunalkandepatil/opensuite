import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  Check,
  AlertCircle,
  LockOpen,
  Info,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
import { Button, ButtonGroup } from '@unbrn/ui/Button';
import { Input } from '@unbrn/ui/Input';
import { Select } from '@unbrn/ui/Select';
import { Slider } from '@unbrn/ui/Slider';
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
import { usePageSelection } from '../core/hooks/usePageSelection';
import { useToolResult, downloadObjectUrl } from '../core/hooks/useToolResult';
import { useToolChoicesPersistence } from '../core/hooks/useToolChoicesPersistence';
import { loadToolChoices } from '../lib/toolChoices';
import {
  convertPdfToImages,
  type PdfImageFormat,
  type PdfToImagesResult,
} from '../lib/pdfToImages';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type PdfToImagesStep = 'upload' | 'workspace' | 'download';

type PdfToImagesResultWithMeta = PdfToImagesResult & {
  format: PdfImageFormat;
  dpi: number;
};

export const PdfToImages: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [rememberedChoices] = useState(() =>
    loadToolChoices<{ format?: PdfImageFormat; dpi?: number; jpegQuality?: number }>('pdf-to-images')
  );
  const rememberChoices = settings.rememberToolChoices;

  const [step, setStep] = useState<PdfToImagesStep>('upload');

  const [format, setFormat] = useState<PdfImageFormat>(
    rememberChoices ? (rememberedChoices.format ?? 'png') : 'png'
  );
  const [dpi, setDpi] = useState(rememberChoices ? (rememberedChoices.dpi ?? 200) : 200);
  const [jpegQuality, setJpegQuality] = useState(
    rememberChoices ? (rememberedChoices.jpegQuality ?? 85) : 85
  );

  useToolChoicesPersistence('pdf-to-images', { format, dpi, jpegQuality });
  const [outputBase, setOutputBase] = useState('');

  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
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

  const selection = usePageSelection();
  const { selectedPages, pagesInputText, currentPreset } = selection;
  const { result, setResult, clearResult } = useToolResult<PdfToImagesResultWithMeta>();
  const {
    file,
    pageCount,
    thumbnails,
    isLoadingFile,
    uploadError,
    setUploadError,
    handleFileSelected,
    resetFile,
  } = useToolFile({
    protectedActionLabel: 'converting',
    loadThumbnails: true,
    uploadShortcutsEnabled: step === 'upload',
    onEscapeToHome: () => navigate('/'),
    onReady: ({ file: readyFile, pageCount: count }) => {
      setOutputBase(readyFile.name.replace(/\.[^/.]+$/, ''));
      selection.initPages(count);
      setActionError(null);
      setStep('workspace');
    },
  });

  const handleReset = () => {
    resetFile();
    selection.resetSelection();
    clearResult();
    setOutputBase('');
    setActionError(null);
    setProgress(0);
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

  const togglePageSelection = (pageNum: number) => {
    if (isProcessing) return;
    selection.togglePage(pageNum);
  };

  const handlePagesInputChange = (val: string) => {
    selection.handlePagesInputChange(val);
  };

  const handleSelectPreset = (type: 'all' | 'odd' | 'even') => {
    selection.selectPreset(type);
  };

  const convertButtonLabel = isProcessing
    ? progressText || `Converting... ${progress}%`
    : `Convert ${selectedPages.length} ${selectedPages.length === 1 ? 'page' : 'pages'}`;

  const outputPreview = (): string => {
    const base = outputBase.trim() || (file ? file.name.replace(/\.[^/.]+$/, '') : 'document');
    const extension = format === 'png' ? 'png' : 'jpg';
    if (selectedPages.length === 1) {
      const padWidth = Math.max(1, String(pageCount).length);
      return `${base}-page-${String(selectedPages[0]).padStart(padWidth, '0')}.${extension}`;
    }
    return `${base}-images.zip`;
  };

  const dpiHelperText =
    dpi <= 150
      ? 'Best for screens.'
      : dpi <= 200
        ? 'Balanced quality and size.'
        : 'Print quality, larger files.';

  const handleConvert = async () => {
    if (!file || isProcessing) return;
    if (selectedPages.length === 0) {
      setActionError('Please select at least one page to convert.');
      return;
    }

    setIsProcessing(true);
    setActionError(null);
    setProgress(0);
    setProgressText('Starting...');

    try {
      const res = await convertPdfToImages(
        file,
        selectedPages,
        {
          format,
          dpi,
          jpegQuality: jpegQuality / 100,
          baseName: outputBase,
        },
        (pct, current, total) => {
          if (!isMountedRef.current) return;
          setProgress(pct);
          setProgressText(
            pct >= 80 && total > 1 && current >= total
              ? 'Building ZIP...'
              : `Rendering page ${current} of ${total}...`
          );
        }
      );

      if (!isMountedRef.current) {
        URL.revokeObjectURL(res.url);
        return;
      }

      setResult({ ...res, format, dpi });
      setStep('download');
      setShowMobileOptions(false);

      if (settings.autoDownload) {
        downloadObjectUrl(res.url, res.filename);
      }
    } catch (err) {
      if (isMountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Failed to convert PDF to images.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsProcessing(false);
        setProgress(0);
        setProgressText('');
      }
    }
  };

  const headerProps = {
    title: 'PDF to Images',
    summary: [pageCount, pageCount === 1 ? 'page' : 'pages', '·', file && formatBytes(file.size)].join(' '),
    accentColor: CATEGORY_THEMES.Convert,
  };

  const renderOptionsContent = () => (
    <div className="option-stack">
      <div className="option-note">
        <Info />
        <div>
          Single pages save directly; multiple download as ZIP.
        </div>
      </div>

      {actionError && (
        <div style={{ marginBottom: 6 }}>
          <Alert
            variant="duo"
            accentColor={ALERT_THEMES.error.alert}
            title="Conversion Failed"
            description={actionError}
            icon={<AlertCircle style={{ width: 16, height: 16 }} />}
            onClose={() => setActionError(null)}
            styles={{
              root: { padding: '12px 14px', borderRadius: 14 },
              icon: { marginTop: 1 },
              title: { fontSize: 13 },
              description: { fontSize: 12 },
            }}
          />
        </div>
      )}

      <div className="option-card">
        <div className="option-heading">
          <span>Pages</span>
        </div>
        <div className="option-body">
          <div>
            <div className="option-label">Page selection</div>
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', marginBottom: 8 }}>
              Select pages or enter 1-3, 5, 7-9.
            </div>
            <Input
              type="text"
              value={pagesInputText}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => handlePagesInputChange(e.target.value)}
              placeholder="e.g. 1-3, 5-6"
              variant="outlined"
              size={2}
              accentColor="#ffffff5a"
            />
            <ButtonGroup tabs style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', marginTop: 10 }}>
              {(['all', 'odd', 'even'] as const).map((type) => (
                <Button
                  key={type}
                  active={currentPreset === type}
                  onClick={() => handleSelectPreset(type)}
                  accentColor="#484848a0"
                  style={{ textTransform: 'capitalize' }}
                >
                  {type}
                </Button>
              ))}
            </ButtonGroup>
            <p className="option-hint">
              {selectedPages.length} of {pageCount} {pageCount === 1 ? 'page' : 'pages'} selected.
            </p>
          </div>
        </div>
      </div>

      <div className="option-card">
        <div className="option-heading">
          <span>Image</span>
        </div>
        <div className="option-body">
          <div>
            <div className="option-label">Format</div>
            <ButtonGroup tabs variant="filled" style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
              <Button active={format === 'png'} onClick={() => setFormat('png')} accentColor={CATEGORY_THEMES.Convert}>
                PNG
              </Button>
              <Button active={format === 'jpeg'} onClick={() => setFormat('jpeg')} accentColor={CATEGORY_THEMES.Convert}>
                JPG
              </Button>
            </ButtonGroup>
            <p className="option-hint">
              {format === 'png' ? 'Lossless, larger files.' : 'Smaller files, some quality loss.'}
            </p>
          </div>

          <div>
            <div className="option-label">Resolution</div>
            <Select
              options={[
                { value: '150', label: '150 DPI · Screen' },
                { value: '200', label: '200 DPI · Balanced' },
                { value: '300', label: '300 DPI · Print' },
              ]}
              value={String(dpi)}
              onChange={(val: any) => setDpi(Number(val))}
              accentColor="#5b5b5b21"
              size={2}
            />
            <p className="option-hint">{dpiHelperText}</p>
          </div>

          {format === 'jpeg' && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <span className="option-label" style={{ marginBottom: 0 }}>JPEG quality</span>
                <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.55)', fontVariantNumeric: 'tabular-nums' }}>
                  {jpegQuality}%
                </span>
              </div>
              <Slider
                value={jpegQuality}
                onChange={setJpegQuality}
                min={50}
                max={95}
                step={5}
                size={2}
                accentColor={CATEGORY_THEMES.Convert}
              />
            </div>
          )}

          <div>
            <div className="option-label">Output name</div>
            <Input
              type="text"
              value={outputBase}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOutputBase(e.target.value)}
              placeholder="document"
              variant="outlined"
              size={2}
              accentColor="#ffffff5a"
            />
            <p className="option-hint">Downloads as {outputPreview()}</p>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <ToolShell category="convert">
      {step === 'upload' && (
        <UploadPage
          onFiles={files => handleFileSelected(files[0])}
          loading={isLoadingFile && "Preparing PDF pages..."}
        >
          {uploadError && (
            <div style={{ width: '100%', marginBottom: 16 }}>
              <Alert
                variant="duo"
                accentColor={uploadError.isProtected ? ALERT_THEMES.warning.alert : ALERT_THEMES.error.alert}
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
          sidebarHeader={<WorkspaceSidebarHeader {...headerProps} />}
          sheetHeader={
            <WorkspaceSheetHeader {...headerProps} onClose={() => setShowMobileOptions(false)} />
          }
          options={renderOptionsContent()}
          actionLabel={convertButtonLabel}
          onAction={handleConvert}
          actionDisabled={isProcessing || selectedPages.length === 0}
          actionLoading={isProcessing}
          actionAccentColor={CATEGORY_THEMES.Convert}
          actionButtonStyle={{ height: 48, borderRadius: 14, fontSize: 15, fontWeight: 600 }}
          mobileFooterStyle={{ paddingTop: 16 }}
          showMobileOptions={showMobileOptions}
          onShowMobileOptions={() => setShowMobileOptions(true)}
          onCloseMobileOptions={() => setShowMobileOptions(false)}
        >
          <div>
            <div className="pages-workspace-grid">
              {Array.from({ length: pageCount }, (_, i) => i + 1).map((pageNum) => {
                const isSelected = selection.selectedPageSet.has(pageNum);
                const thumb = thumbnails[pageNum - 1];

                return (
                  <div
                    key={pageNum}
                    onClick={() => togglePageSelection(pageNum)}
                    className={`pdf-unified-card ${isSelected ? 'pdf-unified-card-selected' : ''}`}
                  >
                    <div className="pdf-unified-card-header">
                      <div
                        className={`pdf-unified-card-badge ${isSelected ? 'pdf-unified-card-badge-selected' : ''}`}
                        style={{ marginLeft: 'auto' }}
                      >
                        {isSelected && <Check style={{ width: 14, height: 14, strokeWidth: 3 }} />}
                      </div>
                    </div>

                    <div className="pdf-unified-card-preview">
                      {thumb ? (
                        <img src={thumb} alt={`Page ${pageNum}`} />
                      ) : (
                        <FileText style={{ width: 32, height: 32, color: '#bbb' }} />
                      )}
                      <span className="merge-card-number-pill">Page {pageNum}</span>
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
          restart={{ label: "Convert another PDF", onClick: handleReset }}
          filename={result.filename}
          meta={`${result.files.length} ${result.files.length === 1 ? 'image' : 'images'} · ${result.format.toUpperCase()} · ${result.dpi} DPI · ${formatBytes(result.size)}`}
          accentColor={CATEGORY_THEMES.Convert}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
          includedFiles={result.isZip ? result.files : undefined}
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
