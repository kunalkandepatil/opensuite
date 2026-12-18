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
  Aperture,
  Camera,
  CloudDownload,
  Globe,
  ImageDown,
  PenTool,
  Image as ImageIcon,
  type LucideIcon,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
import { Input } from '@unbrn/ui/Input';
import { Select } from '@unbrn/ui/Select';
import { Slider } from '@unbrn/ui/Slider';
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
import { inspectImageFile } from '../lib/imagesToPdf';
import {
  IMAGE_FORMATS,
  INPUT_IMAGE_FORMATS,
  OUTPUT_IMAGE_FORMATS,
  acceptStringForFormats,
  detectImageFormat,
  isLossyOutput,
  type ImageFormatId,
  type OutputImageFormatId,
} from '../lib/imageConvertCore';
import {
  convertImages,
  outputStem,
  detectSupportedOutputFormats,
  type ConvertImagesResult,
} from '../lib/imageConvert';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type ConverterStep = 'upload' | 'workspace' | 'download';

interface ImageItem {
  id: string;
  file: File;
  name: string;
  size: number;
  width: number;
  height: number;
  previewUrl: string;
  isLocked: boolean;
  /** Stable across reordering and removal. */
  originalIndex: number;
}

interface ConverterPreset {
  toolId: string;
  /** Uppercase tool title used in page/workspace headers. */
  heading: string;
  description: string;
  icon: LucideIcon;
  from?: ImageFormatId;
  to?: OutputImageFormatId;
}

interface RememberedConverterChoices {
  format?: OutputImageFormatId;
  quality?: number;
  maxDimension?: number;
}

const SIZE_OPTIONS: { value: string; label: string }[] = [
  { value: '0', label: 'Original size' },
  { value: '2048', label: '2048 px max' },
  { value: '1024', label: '1024 px max' },
  { value: '512', label: '512 px max' },
];

let imageItemCounter = 0;

const ConverterToolPage: React.FC<ConverterPreset> = (preset) => {
  const PresetIcon = preset.icon;
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [rememberedChoices] = useState(() =>
    loadToolChoices<RememberedConverterChoices>(preset.toolId)
  );
  const rememberChoices = settings.rememberToolChoices;

  const [step, setStep] = useState<ConverterStep>('upload');
  const [images, setImages] = useState<ImageItem[]>([]);
  const [format, setFormat] = useState<OutputImageFormatId>(
    preset.to ?? (rememberChoices ? (rememberedChoices.format ?? 'png') : 'png')
  );
  const [quality, setQuality] = useState(rememberChoices ? (rememberedChoices.quality ?? 85) : 85);
  const [maxDimension, setMaxDimension] = useState(rememberChoices ? (rememberedChoices.maxDimension ?? 0) : 0);
  const [outputBase, setOutputBase] = useState('images');
  const [supportedOutputs, setSupportedOutputs] = useState<OutputImageFormatId[] | null>(null);

  useToolChoicesPersistence(preset.toolId, { format: preset.to ?? format, quality, maxDimension });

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
      imagesRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void detectSupportedOutputFormats().then((supported) => {
      if (cancelled) return;
      setSupportedOutputs(supported);
      if (!preset.to && supported.length && !supported.includes(format)) {
        setFormat(supported[0]);
      }
    });
    return () => {
      cancelled = true;
    };
    // Only on mount: the initial format choice is reconciled once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { result, setResult, clearResult } = useToolResult<ConvertImagesResult>();

  const revokePreviews = (items: ImageItem[]) => {
    items.forEach((item) => URL.revokeObjectURL(item.previewUrl));
  };

  const acceptedFormats: ImageFormatId[] = preset.from ? [preset.from] : INPUT_IMAGE_FORMATS;
  const acceptAttr = acceptStringForFormats(acceptedFormats);
  const fromLabel = preset.from ? IMAGE_FORMATS[preset.from].label : null;
  const outputFormat: OutputImageFormatId = preset.to ?? format;
  const outputLabel = IMAGE_FORMATS[outputFormat].label;
  const lossy = isLossyOutput(outputFormat);
  const fixedUnsupported = supportedOutputs !== null && !supportedOutputs.includes(outputFormat);

  const handleImagesAdded = async (incoming: FileList | File[]) => {
    if (loadingRef.current || isProcessing) return;
    const candidates = Array.from(incoming);
    if (candidates.length === 0) return;

    const messages: string[] = [];
    const accepted: File[] = [];
    const wrongFormatNames: string[] = [];
    const unsupportedNames: string[] = [];
    for (const file of candidates) {
      const detected = detectImageFormat(file);
      if (!detected) unsupportedNames.push(file.name);
      else if (!acceptedFormats.includes(detected)) wrongFormatNames.push(file.name);
      else accepted.push(file);
    }
    if (wrongFormatNames.length > 0) {
      messages.push(
        preset.from
          ? `Only ${fromLabel} files can be converted here. Skipped: ${wrongFormatNames.join(', ')}.`
          : `Skipped unsupported formats: ${wrongFormatNames.join(', ')}.`
      );
    }
    if (unsupportedNames.length > 0) {
      messages.push(
        `Could not read ${unsupportedNames.length} ${unsupportedNames.length === 1 ? 'file' : 'files'}: ${unsupportedNames.join(', ')}. HEIC photos are not supported in most browsers — convert those to JPG first.`
      );
    }
    if (accepted.length === 0) {
      setUploadError(
        messages.length > 0
          ? messages.join(' ')
          : preset.from
            ? `Please add ${fromLabel} files.`
            : 'Please add image files (JPG, PNG, WebP, AVIF, GIF, BMP, or SVG).'
      );
      return;
    }

    loadingRef.current = true;
    setIsLoadingFiles(true);
    setUploadError(null);

    try {
      // Limit simultaneous full-resolution image decodes on large drops.
      const settled: PromiseSettledResult<{ file: File; width: number; height: number }>[] = [];
      for (let i = 0; i < accepted.length; i += 3) {
        const batch = accepted.slice(i, i + 3);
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
            originalIndex: validItems.length + 1,
          });
        } else {
          failedNames.push(accepted[index].name);
        }
      });

      if (failedNames.length > 0) {
        messages.push(
          `Could not read ${failedNames.length} ${failedNames.length === 1 ? 'image' : 'images'}: ${failedNames.join(', ')}. HEIC photos are not supported in most browsers — convert those to JPG first.`
        );
      }
      if (messages.length > 0) setUploadError(messages.join(' '));

      if (validItems.length > 0) {
        if (imagesRef.current.length === 0) {
          const base = validItems[0].name.replace(/\.[^/.]+$/, '') || 'images';
          setOutputBase(base);
        }
        setImages((prev) => {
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
      const imageFiles = Array.from(items).filter((f) => detectImageFormat(f) !== null);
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
    setOutputBase('images');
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

  const handlePointerDown = useCardDrag(images, setImages, isProcessing || isLoadingFiles);

  const handleToggleLock = (id: string) => {
    if (isProcessing || loadingRef.current) return;
    setImages((prev) =>
      prev.map((item) => (item.id === id ? { ...item, isLocked: !item.isLocked } : item))
    );
  };

  const removeImage = (id: string) => {
    if (isProcessing || loadingRef.current) return;
    const removed = images.find((item) => item.id === id);
    if (removed) URL.revokeObjectURL(removed.previewUrl);
    const next = images.filter((item) => item.id !== id);
    setImages(next);
    if (next.length === 0) {
      setOutputBase('images');
      setUploadError(null);
      setStep('upload');
    }
  };

  const totalBytes = images.reduce((sum, item) => sum + item.size, 0);

  const handleConvert = async () => {
    if (images.length === 0 || isProcessing || loadingRef.current || !supportedOutputs || fixedUnsupported) return;

    setIsProcessing(true);
    setActionError(null);
    setProgress(0);
    setProgressText('Starting...');

    try {
      const res = await convertImages(
        images.map((item) => item.file),
        {
          to: outputFormat,
          quality: quality / 100,
          maxDimension,
          baseName: outputBase,
        },
        (pct, current, total) => {
          if (!isMountedRef.current) return;
          setProgress(pct);
          setProgressText(`Converting image ${current} of ${total}...`);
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
        setActionError(err instanceof Error ? err.message : (preset.from ? `Failed to convert ${fromLabel} images.` : 'Failed to convert images.'));
      }
    } finally {
      if (isMountedRef.current) {
        setIsProcessing(false);
        setProgress(0);
        setProgressText('');
      }
    }
  };

  const convertButtonLabel = isProcessing
    ? progressText || `Converting... ${progress}%`
    : `Convert ${images.length} ${images.length === 1 ? 'image' : 'images'}`;

  const qualityHelperText =
    quality >= 85
      ? 'High quality, larger files.'
      : quality <= 60
        ? 'Smaller files, some quality loss.'
        : 'Balanced quality and size.';

  const sizeHelperText = preset.from === 'svg'
    ? 'Vectors render at this longest-edge size.'
    : 'Only shrinks larger images; never enlarges.';

  const outputPreview = (): string => {
    const ext = IMAGE_FORMATS[outputFormat].ext;
    const base = outputStem(outputBase, images[0]?.name.replace(/\.[^/.]+$/, '') || 'images', images.length === 1 ? ext : 'zip');
    return images.length <= 1 ? `${base}.${ext}` : `${base}-converted.zip`;
  };

  const infoText = preset.from
    ? `${fromLabel} files become ${outputLabel} in one batch. Multiple files download as a ZIP.`
    : 'Any supported image converts to your chosen format. Multiple files download as a ZIP.';

  const formatOptions = (supportedOutputs ?? OUTPUT_IMAGE_FORMATS).map((f) => ({
    value: f,
    label: IMAGE_FORMATS[f].label,
  }));

  const renderOptionsContent = () => (
    <div className="option-stack">
      <div className="option-note">
        <Info />
        <div>
          {infoText}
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
          <span>Conversion</span>
        </div>
        <div className="option-body">
          {!preset.to && (
            <div>
              <div className="option-label">Output format</div>
              <Select
                options={formatOptions}
                value={outputFormat}
                onChange={(val: any) => setFormat(val as OutputImageFormatId)}
                accentColor="#5b5b5b21"
                size={2}
              />
              <p className="option-hint">PNG and WebP keep transparency; JPG flattens it onto white.</p>
            </div>
          )}

          {lossy && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <span className="option-label" style={{ marginBottom: 0 }}>Quality</span>
                <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.55)', fontVariantNumeric: 'tabular-nums' }}>
                  {quality}%
                </span>
              </div>
              <Slider
                value={quality}
                onChange={setQuality}
                min={50}
                max={95}
                step={5}
                size={2}
                accentColor={CATEGORY_THEMES.Convert}
              />
              <p className="option-hint">{qualityHelperText}</p>
            </div>
          )}

          <div>
            <div className="option-label">Size</div>
            <Select
              options={SIZE_OPTIONS}
              value={String(maxDimension)}
              onChange={(val: any) => setMaxDimension(Number(val))}
              accentColor="#5b5b5b21"
              size={2}
            />
            <p className="option-hint">{sizeHelperText}</p>
          </div>

          {fixedUnsupported && (
            <p className="option-hint">This browser cannot encode {outputLabel} files.</p>
          )}
        </div>
      </div>

      <div className="option-card">
        <div className="option-heading">
          <span>Output</span>
        </div>
        <div className="option-body">
          <div>
            <div className="option-label">Output name</div>
            <Input
              type="text"
              value={outputBase}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOutputBase(e.target.value)}
              placeholder="images"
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
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={acceptAttr}
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files) void handleImagesAdded(e.target.files);
          e.target.value = '';
        }}
      />

      {step === 'upload' && (
        <UploadPage
          format={fromLabel ?? "Images"} accept={acceptAttr} multiple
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
              title={preset.heading}
              summary={`${images.length} ${images.length === 1 ? 'image' : 'images'} · ${formatBytes(totalBytes)}`}
              accentNote={preset.from ? `${fromLabel} → ${outputLabel}` : outputLabel}
              accentColor={CATEGORY_THEMES.Convert}
              icon={<PresetIcon style={{ width: 17, height: 17 }} />}
            />
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title={preset.heading}
              summary={`${images.length} ${images.length === 1 ? 'image' : 'images'} · ${formatBytes(totalBytes)}`}
              accentNote={preset.from ? `${fromLabel} → ${outputLabel}` : outputLabel}
              accentColor={CATEGORY_THEMES.Convert}
              icon={<PresetIcon style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
            />
          }
          options={renderOptionsContent()}
          actionLabel={convertButtonLabel}
          onAction={handleConvert}
          actionDisabled={isProcessing || isLoadingFiles || !supportedOutputs || images.length === 0 || fixedUnsupported}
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
                          disabled={isProcessing || isLoadingFiles}
                        >
                          {image.isLocked ? (
                            <Lock style={{ width: 14, height: 14 }} />
                          ) : (
                            <Unlock style={{ width: 14, height: 14, opacity: 0.7 }} />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeImage(image.id)}
                          className="merge-card-action-btn merge-card-delete-btn"
                          title="Remove image"
                          disabled={isProcessing || isLoadingFiles}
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
          meta={`${result.files.length} ${result.files.length === 1 ? 'image' : 'images'} · ${IMAGE_FORMATS[result.format].label} · ${formatBytes(result.size)}`}
          accentColor={CATEGORY_THEMES.Convert}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
          chainActions={[
            {
              id: 'images-to-pdf',
              label: 'Images to PDF',
              icon: <FileImage style={{ width: 14, height: 14 }} />,
              onClick: () => navigate('/convert/images-to-pdf', { state: { files: result.outputFiles } }),
            },
          ]}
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

export const JpgToPng: React.FC = () => (
  <ConverterToolPage
    toolId="jpg-to-png"
    heading="JPG TO PNG"
    description="Convert JPG images to high-quality lossless PNG format."
    icon={ImageDown}
    from="jpeg"
    to="png"
  />
);

export const PngToJpg: React.FC = () => (
  <ConverterToolPage
    toolId="png-to-jpg"
    heading="PNG TO JPG"
    description="Convert PNG images to compact JPG format."
    icon={Camera}
    from="png"
    to="jpeg"
  />
);

export const JpgToWebP: React.FC = () => (
  <ConverterToolPage
    toolId="jpg-to-webp"
    heading="JPG TO WEBP"
    description="Convert JPG images to WebP for smaller files."
    icon={Globe}
    from="jpeg"
    to="webp"
  />
);

export const WebpToJpg: React.FC = () => (
  <ConverterToolPage
    toolId="webp-to-jpg"
    heading="WEBP TO JPG"
    description="Convert WebP images to JPG for wider compatibility."
    icon={FileImage}
    from="webp"
    to="jpeg"
  />
);

export const PngToWebP: React.FC = () => (
  <ConverterToolPage
    toolId="png-to-webp"
    heading="PNG TO WEBP"
    description="Convert PNG images to WebP for smaller web files."
    icon={CloudDownload}
    from="png"
    to="webp"
  />
);

export const WebpToPng: React.FC = () => (
  <ConverterToolPage
    toolId="webp-to-png"
    heading="WEBP TO PNG"
    description="Convert WebP images to lossless PNG format."
    icon={ImageIcon}
    from="webp"
    to="png"
  />
);

export const SvgToPng: React.FC = () => (
  <ConverterToolPage
    toolId="svg-to-png"
    heading="SVG TO PNG"
    description="Convert SVG vector graphics to PNG images at any size."
    icon={PenTool}
    from="svg"
    to="png"
  />
);

export const AvifToJpg: React.FC = () => (
  <ConverterToolPage
    toolId="avif-to-jpg"
    heading="AVIF TO JPG"
    description="Convert AVIF images to JPG for wider compatibility."
    icon={Aperture}
    from="avif"
    to="jpeg"
  />
);
