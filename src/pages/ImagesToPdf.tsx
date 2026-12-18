import React, { useState, useEffect, useRef } from 'react';
import { useCardDrag } from '../hooks/useCardDrag';
import { useNavigate } from 'react-router-dom';
import {
  FileImage,
  ImagePlus,
  X,
  AlertCircle,
  Info,
  Lock,
  Unlock,
  RotateCw,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
import { Select } from '@unbrn/ui/Select';
import { Alert } from '@unbrn/ui/Alert';
import { ConfirmLeaveModal } from '../components/ConfirmLeaveModal';
import { ExportCard } from '../components/ExportCard';
import { useTopLoader } from '../components/TopLoader';
import { WorkspaceSidebarHeader, WorkspaceSheetHeader } from '../components/WorkspaceHeader';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { useIncomingFile } from '../hooks/useIncomingFile';
import { useSettings } from '../context/SettingsContext';
import { formatBytes } from '../lib/formatBytes';
import { ToolShell } from '../core/shell/ToolShell';
import { WorkspaceLayout } from '../core/shell/WorkspaceLayout';
import { useToolResult, downloadObjectUrl } from '../core/hooks/useToolResult';
import { useToolChoicesPersistence } from '../core/hooks/useToolChoicesPersistence';
import { loadToolChoices } from '../lib/toolChoices';
import {
  convertImagesToPdf,
  inspectImageFile,
  type ImagePageFit,
  type ImagesToPdfResult,
} from '../lib/imagesToPdf';
import { buildPdfChainActions } from '../lib/toolChains';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type ImagesToPdfStep = 'upload' | 'workspace' | 'download';

interface ImageItem {
  id: string;
  file: File;
  name: string;
  size: number;
  width: number;
  height: number;
  previewUrl: string;
  isLocked: boolean;
  rotation: number;
  /** Stable number assigned on import —
   *  shown on the card pill and never changed by reordering. */
  originalIndex: number;
}

const PAGE_FIT_OPTIONS: { value: ImagePageFit; label: string }[] = [
  { value: 'original', label: 'Original size' },
  { value: 'a4', label: 'Fit to A4' },
  { value: 'letter', label: 'Fit to Letter' },
];

const IMAGE_FILE_RE = /\.(png|jpe?g|webp|gif|bmp|avif|tiff?)$/i;

let imageItemCounter = 0;

export const ImagesToPdf: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [rememberedChoices] = useState(() =>
    loadToolChoices<{ pageFit?: ImagePageFit }>('images-to-pdf')
  );
  const rememberChoices = settings.rememberToolChoices;

  const [step, setStep] = useState<ImagesToPdfStep>('upload');
  const [images, setImages] = useState<ImageItem[]>([]);
  const [pageFit, setPageFit] = useState<ImagePageFit>(
    rememberChoices ? (rememberedChoices.pageFit ?? 'original') : 'original'
  );
  const [outputFilename, setOutputFilename] = useState('images.pdf');

  useToolChoicesPersistence('images-to-pdf', { pageFit });

  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  useTopLoader(isLoadingFiles);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressText, setProgressText] = useState('');
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const loadingRef = useRef(false);
  const imagesRef = useRef<ImageItem[]>([]);
  imagesRef.current = images;
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      // Revoke every preview URL we still own.
      imagesRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    };
  }, []);

  const { result, setResult, clearResult } = useToolResult<ImagesToPdfResult>();

  const revokePreviews = (items: ImageItem[]) => {
    items.forEach((item) => URL.revokeObjectURL(item.previewUrl));
  };

  const handleImagesAdded = async (incoming: FileList | File[]) => {
    if (loadingRef.current) return;
    const candidates = Array.from(incoming);
    if (candidates.length === 0) return;

    const imageFiles = candidates.filter(
      (file) => file.type.startsWith('image/') || IMAGE_FILE_RE.test(file.name)
    );
    if (imageFiles.length === 0) {
      setUploadError('Please add image files (JPG, PNG, WebP, GIF, BMP, or AVIF).');
      return;
    }

    loadingRef.current = true;
    setIsLoadingFiles(true);
    setUploadError(null);

    try {
      // Limit simultaneous full-resolution image decodes on large drops.
      const settled: PromiseSettledResult<{ file: File; width: number; height: number }>[] = [];
      for (let i = 0; i < imageFiles.length; i += 3) {
        const batch = imageFiles.slice(i, i + 3);
        settled.push(...await Promise.allSettled(batch.map(async file => ({
          file, ...await inspectImageFile(file),
        }))));
        if (!isMountedRef.current) return;
      }

      const validItems: ImageItem[] = [];
      const failedNames: string[] = [];
      settled.forEach((entry, index) => {
        if (entry.status === 'fulfilled') {
          const { file, width, height } = entry.value;
          imageItemCounter += 1;
          validItems.push({
            id: `image-${Date.now()}-${imageItemCounter}-${Math.random().toString(36).slice(2, 7)}`,
            file,
            name: file.name,
            size: file.size,
            width,
            height,
            previewUrl: URL.createObjectURL(file),
            isLocked: false,
            rotation: 0,
            // Provisional batch number; renumbered against existing cards below.
            originalIndex: validItems.length + 1,
          });
        } else {
          failedNames.push(imageFiles[index].name);
        }
      });

      if (failedNames.length > 0) {
        setUploadError(
          `Could not read ${failedNames.length} ${failedNames.length === 1 ? 'image' : 'images'}: ${failedNames.join(', ')}. HEIC photos are not supported in most browsers — convert those to JPG first.`
        );
      }

      if (validItems.length > 0) {
        setImages((prev) => {
          if (prev.length === 0) {
            const base = validItems[0].name.replace(/\.[^/.]+$/, '') || 'images';
            setOutputFilename(`${base}.pdf`);
          }
          // Keep existing card numbers stable when adding another batch.
          const baseIndex = prev.reduce(
            (max, item) => Math.max(max, item.originalIndex ?? 0),
            0
          );
          const numberedItems = validItems.map((item, idx) => ({
            ...item,
            originalIndex: baseIndex + idx + 1,
          }));
          return [...prev, ...numberedItems];
        });
        setActionError(null);
        setStep('workspace');
      }
    } finally {
      loadingRef.current = false;
      if (isMountedRef.current) {
        setIsLoadingFiles(false);
      }
    }
  };

  const handleImagesAddedRef = useRef(handleImagesAdded);
  handleImagesAddedRef.current = handleImagesAdded;

  useEffect(() => {
    if (step !== 'upload') return;

    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.files;
      if (!items || items.length === 0) return;
      const imageFiles = Array.from(items).filter(
        (f) => f.type.startsWith('image/') || IMAGE_FILE_RE.test(f.name)
      );
      if (imageFiles.length > 0) {
        e.preventDefault();
        void handleImagesAddedRef.current(imageFiles);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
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

  useIncomingFile(
    (file) => void handleImagesAdded([file]),
    (files) => void handleImagesAdded(files)
  );

  const handleReset = () => {
    revokePreviews(imagesRef.current);
    setImages([]);
    clearResult();
    setOutputFilename('images.pdf');
    setUploadError(null);
    setActionError(null);
    setProgress(0);
    setProgressText('');
    setStep('upload');
  };

  const {
    isLeaveConfirmOpen,
    handleLeaveCancel,
    handleLeaveConfirm,
  } = useLeaveGuard(step === 'workspace', handleReset);

  useEffect(() => {
    if (showMobileOptions || isLeaveConfirmOpen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [showMobileOptions, isLeaveConfirmOpen]);

  const handlePointerDown = useCardDrag(images, setImages, isProcessing);

  const handleRotate = (id: string) => {
    if (isProcessing) return;
    setImages((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, rotation: ((item.rotation || 0) + 90) % 360 } : item
      )
    );
  };

  const handleToggleLock = (id: string) => {
    if (isProcessing) return;
    setImages((prev) =>
      prev.map((item) => (item.id === id ? { ...item, isLocked: !item.isLocked } : item))
    );
  };

  const removeImage = (id: string) => {
    if (isProcessing) return;
    const removed = images.find((item) => item.id === id);
    if (removed) URL.revokeObjectURL(removed.previewUrl);
    const next = images.filter((item) => item.id !== id);
    setImages(next);
    if (next.length === 0) {
      setOutputFilename('images.pdf');
      setUploadError(null);
      setStep('upload');
    }
  };

  const totalBytes = images.reduce((sum, item) => sum + item.size, 0);

  const handleCreate = async () => {
    if (images.length === 0 || isProcessing) return;

    setIsProcessing(true);
    setActionError(null);
    setProgress(0);
    setProgressText('Starting...');

    try {
      const res = await convertImagesToPdf(
        images.map((item) => ({ file: item.file, rotation: item.rotation })),
        {
          pageFit,
          baseName: outputFilename,
          scrubMetadata: settings.scrubMetadata,
        },
        (pct, current, total) => {
          if (!isMountedRef.current) return;
          setProgress(pct);
          setProgressText(`Adding image ${current} of ${total}...`);
        }
      );

      if (!isMountedRef.current) {
        URL.revokeObjectURL(res.url);
        return;
      }

      setResult(res);
      setStep('download');
      setShowMobileOptions(false);

      if (settings.autoDownload) {
        downloadObjectUrl(res.url, res.filename);
      }
    } catch (err) {
      if (isMountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Failed to create PDF from images.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsProcessing(false);
        setProgress(0);
        setProgressText('');
      }
    }
  };

  const createButtonLabel = isProcessing
    ? progressText || `Creating... ${progress}%`
    : `Create PDF (${images.length} ${images.length === 1 ? 'image' : 'images'})`;

  const pageFitHelperText =
    pageFit === 'original'
      ? 'Pages match image sizes.'
      : 'Fits images with a white border. Orientation matches each image.';

  const renderOptionsContent = () => (
    <div className="option-stack">
      <div className="option-note">
        <Info />
        <div>
          JPG and PNG keep quality; WebP and GIF convert to JPG.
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
          <span>Page</span>
        </div>
        <div className="option-body">
          <div>
            <div className="option-label">Page size</div>
            <Select
              options={PAGE_FIT_OPTIONS}
              value={pageFit}
              onChange={(val: any) => setPageFit(val as ImagePageFit)}
              accentColor="#5b5b5b21"
              size={2}
            />
            <p className="option-hint">{pageFitHelperText}</p>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <ToolShell category="convert">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files) void handleImagesAdded(e.target.files);
          e.target.value = '';
        }}
      />

      {step === 'upload' && (
        <UploadPage
          format="Images" accept="image/*" multiple
          onFiles={handleImagesAdded}
          loading={isLoadingFiles && "Preparing images..."}
        >
          {uploadError && (
            <div style={{ width: '100%', marginBottom: 16 }}>
              <Alert
                variant="duo"
                accentColor={ALERT_THEMES.error.alert}
                title="Cannot Read Image"
                description={uploadError}
                icon={<AlertCircle style={{ width: 18, height: 18 }} />}
                onClose={() => setUploadError(null)}
                style={{ width: '100%' }}
              />
            </div>
          )}
        </UploadPage>
      )}

      {step === 'workspace' && (
        <WorkspaceLayout
          sidebarHeader={
            <WorkspaceSidebarHeader
              title="IMAGES TO PDF"
              summary={`${images.length} ${images.length === 1 ? 'image' : 'images'} · ${formatBytes(totalBytes)}`}
              accentNote={`${images.length} ${images.length === 1 ? 'page' : 'pages'}`}
              accentColor={CATEGORY_THEMES.Convert}
              icon={<FileImage style={{ width: 17, height: 17 }} />}
            />
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="IMAGES TO PDF"
              summary={`${images.length} ${images.length === 1 ? 'image' : 'images'} · ${formatBytes(totalBytes)}`}
              accentNote={`${images.length} ${images.length === 1 ? 'page' : 'pages'}`}
              accentColor={CATEGORY_THEMES.Convert}
              icon={<FileImage style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
            />
          }
          options={renderOptionsContent()}
          actionLabel={createButtonLabel}
          onAction={handleCreate}
          actionDisabled={isProcessing || images.length === 0}
          actionLoading={isProcessing}
          actionAccentColor={CATEGORY_THEMES.Convert}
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
                accentColor={ALERT_THEMES.error.alert}
                icon={<AlertCircle />}
                title="Some images were skipped"
                description={uploadError}
                style={{ marginBottom: 20 }}
                styles={{
                  root: { padding: '12px 16px', borderRadius: 14 },
                  icon: { marginTop: 1 },
                  title: { fontSize: 13 },
                  description: { fontSize: 12 },
                }}
              />
            )}

            <div className="workspace-cards-grid">
              {images.map((image) => {
                return (
                  <div
                    key={image.id}
                    onPointerDown={(e) => handlePointerDown(e, image)}
                    className={`file-item-card ${image.isLocked ? 'file-item-card-locked' : ''}`}
                    title={image.name}
                  >
                    <div className="pdf-unified-card-header">
                      <div className="merge-card-actions">
                        {!image.isLocked && <span className="card-drag-handle" role="img" aria-label="Drag to reorder" />}
                        <button
                          type="button"
                          onClick={() => handleToggleLock(image.id)}
                          className={`merge-card-action-btn ${image.isLocked ? 'merge-card-action-btn-locked' : ''}`}
                          title={image.isLocked ? 'Unlock position' : 'Lock position'}
                          disabled={isProcessing}
                        >
                          {image.isLocked ? (
                            <Lock style={{ width: 14, height: 14 }} />
                          ) : (
                            <Unlock style={{ width: 14, height: 14, opacity: 0.7 }} />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRotate(image.id)}
                          className="merge-card-action-btn"
                          title="Rotate 90° clockwise"
                          disabled={isProcessing}
                        >
                          <RotateCw style={{ width: 14, height: 14 }} />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeImage(image.id)}
                          className="merge-card-action-btn merge-card-delete-btn"
                          title="Remove image"
                          disabled={isProcessing}
                        >
                          <X style={{ width: 15, height: 15, strokeWidth: 2.5 }} />
                        </button>
                      </div>
                    </div>

                    <div className="pdf-unified-card-preview">
                      <img
                        src={image.previewUrl}
                        alt={image.name}
                        loading="lazy"
                        draggable={false}
                        style={{
                          transform: image.rotation ? `rotate(${image.rotation}deg)` : undefined,
                          transition: 'transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
                        }}
                      />
                      <span className="merge-card-number-pill">
                        {String(image.originalIndex).padStart(2, '0')}
                      </span>
                    </div>
                  </div>
                );
              })}

              <div
                onClick={() => {
                  if (!isProcessing && !isLoadingFiles) fileInputRef.current?.click();
                }}
                className="add-card-dashed"
                style={
                  isProcessing || isLoadingFiles
                    ? { opacity: 0.5, pointerEvents: 'none' }
                    : undefined
                }
              >
                <ImagePlus style={{ width: 28, height: 28, marginBottom: 8 }} />
                <span style={{ fontSize: 14, fontWeight: 500 }}>Add images</span>
              </div>
            </div>
          </div>
        </WorkspaceLayout>
      )}

      {step === 'download' && result && (
        <ExportCard
          restart={{ label: "Convert more images", onClick: handleReset }}
          filename={result.filename}
          meta={`${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'} · PDF · ${formatBytes(result.size)}`}
          accentColor={CATEGORY_THEMES.Convert}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
          chainActions={buildPdfChainActions('images-to-pdf', result.blob, result.filename, navigate)}
          includedFiles={result.files}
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
