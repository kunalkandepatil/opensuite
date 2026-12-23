import { InlineAlert } from '../components/InlineAlert';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  FileDown,
  CheckCircle2,
  AlertCircle,
  LockOpen,
  Info,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
import { Button, ButtonGroup } from '@unbrn/ui/Button';
import { Input } from '@unbrn/ui/Input';
import { Alert } from '@unbrn/ui/Alert';
import { ConfirmLeaveModal } from '../components/ConfirmLeaveModal';
import { ExportCard } from '../components/ExportCard';
import { WorkspaceSidebarHeader, WorkspaceSheetHeader } from '../components/WorkspaceHeader';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { useIncomingFile } from '../hooks/useIncomingFile';
import { buildPdfChainActions } from '../lib/toolChains';
import { useSettings } from '../context/SettingsContext';
import {
  compressPDF,
  estimateCompressBoundsSync,
  probeCompressBounds,
  formatBytes,
  type CompressSizeBounds,
} from '../lib/pdfUtils';
import { ToolShell } from '../core/shell/ToolShell';
import { WorkspaceLayout } from '../core/shell/WorkspaceLayout';
import { useToolFile } from '../core/hooks/useToolFile';
import { useToolResult, downloadObjectUrl } from '../core/hooks/useToolResult';
import { useToolChoicesPersistence } from '../core/hooks/useToolChoicesPersistence';
import { loadToolChoices } from '../lib/toolChoices';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type CompressStep = 'upload' | 'workspace' | 'download';

type CompressResultUi = {
  blob: Blob;
  url: string;
  filename: string;
  originalSize: number;
  compressedSize: number;
  targetSizeBytes?: number;
};
type CompressionLevel = 'extreme' | 'balanced' | 'low';
type CompressMode = 'presets' | 'target';
type SizeUnit = 'KB' | 'MB';

interface RememberedCompressChoices {
  compressMode?: CompressMode;
  level?: CompressionLevel;
  targetValue?: string;
  targetUnit?: SizeUnit;
}

function getBoundsInUnit(
  bounds: CompressSizeBounds,
  unit: SizeUnit
): { min: number; max: number; step: number } {
  if (unit === 'MB') {
    const max = Math.max(0.01, Math.floor((bounds.maxBytes / (1024 * 1024)) * 100) / 100);
    const min = Math.min(max, Math.max(0.01, Math.ceil((bounds.minBytes / (1024 * 1024)) * 100) / 100));
    return { min, max, step: 0.05 };
  }
  const max = Math.max(1, Math.floor(bounds.maxBytes / 1024));
  const min = Math.min(max, Math.max(1, Math.ceil(bounds.minBytes / 1024)));
  return { min, max, step: 1 };
}

function formatTargetForUnit(
  bytes: number,
  unit: SizeUnit,
  bounds: CompressSizeBounds
): string {
  const { min, max } = getBoundsInUnit(bounds, unit);
  if (unit === 'MB') {
    const val = Math.min(max, Math.max(min, Number((bytes / (1024 * 1024)).toFixed(2))));
    return String(Number(val.toFixed(2)));
  }
  const val = Math.min(max, Math.max(min, Math.round(bytes / 1024)));
  return String(val);
}

function pickDefaultUnit(bounds: CompressSizeBounds): SizeUnit {
  const midpoint = (bounds.minBytes + bounds.maxBytes) / 2;
  return midpoint >= 1024 * 1024 ? 'MB' : 'KB';
}

interface LevelOption {
  id: CompressionLevel;
  title: string;
  description: string;
  color: string;
  accentBg: string;
  borderDuo: string;
}

const ESTIMATED_SIZE_RATIO: Record<CompressionLevel, number> = {
  extreme: 0.1,
  balanced: 0.45,
  low: 0.75,
};

function getPresetEstimatedBytes(
  lvl: CompressionLevel,
  bounds: CompressSizeBounds
): number {
  if (lvl === 'extreme') return bounds.minBytes;
  if (lvl === 'balanced') return bounds.structuralBytes;
  return (
    bounds.lowBytes ??
    Math.min(
      bounds.maxBytes,
      Math.round(bounds.structuralBytes + (bounds.maxBytes - bounds.structuralBytes) * 0.5)
    )
  );
}

const levelTheme = (color: string) => ({
  color,
  accentBg: `color-mix(in srgb, ${color} 8%, transparent)`,
  borderDuo: `color-mix(in srgb, ${color} 85%, transparent)`,
});

const compressionOptions: LevelOption[] = [
  {
    id: 'extreme',
    title: 'Extreme',
    description: 'Smaller photos, sharper scans',
    ...levelTheme(ALERT_THEMES.error.alert),
  },
  {
    id: 'balanced',
    title: 'Balanced',
    description: 'Smaller images, sharp text',
    ...levelTheme(ALERT_THEMES.info.alert),
  },
  {
    id: 'low',
    title: 'Low',
    description: 'Higher image quality',
    ...levelTheme(ALERT_THEMES.success.alert),
  },
];

export const CompressPDF: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [rememberedChoices] = useState(() => loadToolChoices<RememberedCompressChoices>('compress-pdf'));
  const rememberChoices = settings.rememberToolChoices;

  const [step, setStep] = useState<CompressStep>('upload');
  const [outputFilename, setOutputFilename] = useState('document-compressed.pdf');
  const [compressMode, setCompressMode] = useState<CompressMode>(
    rememberChoices ? (rememberedChoices.compressMode ?? 'presets') : 'presets'
  );
  const [level, setLevel] = useState<CompressionLevel>(
    rememberChoices ? (rememberedChoices.level ?? 'extreme') : 'extreme'
  );
  const [targetValue, setTargetValue] = useState(
    rememberChoices ? (rememberedChoices.targetValue ?? '500') : '500'
  );
  const [targetUnit, setTargetUnit] = useState<SizeUnit>(
    rememberChoices ? (rememberedChoices.targetUnit ?? 'KB') : 'KB'
  );

  useToolChoicesPersistence('compress-pdf', { compressMode, level, targetValue, targetUnit });
  const [targetBounds, setTargetBounds] = useState<CompressSizeBounds | null>(null);
  const [isProbingBounds, setIsProbingBounds] = useState(false);
  const activeFileRef = useRef<File | null>(null);
  const hasEditedTargetRef = useRef(false);
  const [actionError, setActionError] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [showMobileOptions, setShowMobileOptions] = useState(false);

  const { result, setResult, clearResult } = useToolResult<CompressResultUi>();
  const {
    file,
    pageCount,
    previewUrl,
    isLoadingFile,
    uploadError,
    handleFileSelected,
    resetFile,
  } = useToolFile({
    protectedActionLabel: 'compressing',
    uploadShortcutsEnabled: step === 'upload',
    onEscapeToHome: () => navigate('/'),
    onReady: ({ file: readyFile, pageCount: count }) => {
      activeFileRef.current = readyFile;
      hasEditedTargetRef.current = false;
      setOutputFilename(`${readyFile.name.replace(/\.[^/.]+$/, '')}-compressed.pdf`);
      setStep('workspace');
      setIsProbingBounds(true);
      void probeCompressBounds(readyFile, count, settings.scrubMetadata)
        .then((measuredBounds) => {
          if (activeFileRef.current !== readyFile) return;
          const measuredUnit = pickDefaultUnit(measuredBounds);
          const mid = Math.round((measuredBounds.minBytes + measuredBounds.maxBytes) / 2);
          setTargetBounds(measuredBounds);
          if (!hasEditedTargetRef.current) {
            setTargetUnit(measuredUnit);
            setTargetValue(formatTargetForUnit(mid, measuredUnit, measuredBounds));
          }
          setIsProbingBounds(false);
        })
        .catch(() => {
          if (activeFileRef.current === readyFile) {
            setIsProbingBounds(false);
          }
        });
    },
  });

  const handleReset = () => {
    setActionError('');
    resetFile();
    clearResult();
    activeFileRef.current = null;
    hasEditedTargetRef.current = false;
    setTargetBounds(null);
    setIsProbingBounds(false);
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

  const handleCompress = async () => {
    if (!file || isProcessing) return;
    if (compressMode === 'target' && (!targetSizeBytes || isTargetOutOfRange)) return;
    setActionError('');
    setIsProcessing(true);
    setProgress(0);

    try {
      const res = await compressPDF(
        file,
        level,
        (pct) => setProgress(pct),
        settings.scrubMetadata,
        compressMode === 'target' ? targetSizeBytes : undefined
      );
      const rawOutName = outputFilename.trim() || `${file.name.replace(/\.[^/.]+$/, '')}-compressed.pdf`;
      const outName = rawOutName.toLowerCase().endsWith('.pdf') ? rawOutName : `${rawOutName}.pdf`;

      setResult({
        blob: res.blob,
        url: res.url,
        filename: outName,
        originalSize: res.originalSize,
        compressedSize: res.compressedSize,
        targetSizeBytes: compressMode === 'target' ? targetSizeBytes : undefined,
      });

      setStep('download');
      setShowMobileOptions(false);

      if (settings.autoDownload) {
        downloadObjectUrl(res.url, outName);
      }
    } catch (err) {
      console.error('Failed to compress PDF:', err);
      setActionError('Failed to compress PDF.');
      if (showMobileOptions) setShowMobileOptions(true);
    } finally {
      setIsProcessing(false);
    }
  };

  const savingsPercent = result
    ? Math.max(
        0,
        Math.round(((result.originalSize - result.compressedSize) / result.originalSize) * 100)
      )
    : 0;

  const currentLevelConfig =
    compressionOptions.find((o) => o.id === level) || compressionOptions[1];

  const effectiveBounds: CompressSizeBounds | null =
    targetBounds ?? (file ? estimateCompressBoundsSync(file.size, pageCount) : null);
  const unitLimits = effectiveBounds ? getBoundsInUnit(effectiveBounds, targetUnit) : null;
  const parsedTargetNum = parseFloat(targetValue);
  const isValidTargetNumber = Number.isFinite(parsedTargetNum) && parsedTargetNum > 0;
  const isBelowMinTarget = Boolean(
    compressMode === 'target' && unitLimits && isValidTargetNumber && parsedTargetNum < unitLimits.min
  );
  const isAboveMaxTarget = Boolean(
    compressMode === 'target' && unitLimits && isValidTargetNumber && parsedTargetNum > unitLimits.max
  );
  const isTargetOutOfRange =
    compressMode === 'target' && (!isValidTargetNumber || isBelowMinTarget || isAboveMaxTarget);

  const targetSizeBytes =
    compressMode === 'target' && isValidTargetNumber && !isTargetOutOfRange
      ? Math.min(
          effectiveBounds?.maxBytes ?? Number.MAX_SAFE_INTEGER,
          Math.round(parsedTargetNum * (targetUnit === 'MB' ? 1024 * 1024 : 1024))
        )
      : undefined;

  const targetLimitMessage =
    compressMode !== 'target' || !unitLimits
      ? null
      : !isValidTargetNumber
        ? `Enter a value between ${unitLimits.min} and ${unitLimits.max} ${targetUnit}.`
        : isBelowMinTarget
          ? `Estimated minimum size for this PDF is ${unitLimits.min} ${targetUnit}.`
          : isAboveMaxTarget
            ? `Highest allowed size is ${unitLimits.max} ${targetUnit} (original file size).`
            : null;

  const handleTargetUnitChange = (nextUnit: SizeUnit) => {
    if (nextUnit === targetUnit) return;
    hasEditedTargetRef.current = true;
    if (effectiveBounds) {
      const currentBytes = isValidTargetNumber
        ? parsedTargetNum * (targetUnit === 'MB' ? 1024 * 1024 : 1024)
        : Math.round((effectiveBounds.minBytes + effectiveBounds.maxBytes) / 2);
      setTargetValue(formatTargetForUnit(currentBytes, nextUnit, effectiveBounds));
    }
    setTargetUnit(nextUnit);
  };

  const activeAccentColor =
    compressMode === 'target' ? ALERT_THEMES.warning.alert : currentLevelConfig.color;
  const activeBorderDuo =
    compressMode === 'target'
      ? `color-mix(in srgb, ${ALERT_THEMES.warning.alert} 85%, transparent)`
      : currentLevelConfig.borderDuo;
  const estimatedOutputBytes = file
    ? compressMode === 'target' && effectiveBounds
      ? Math.min(
          effectiveBounds.maxBytes,
          Math.max(
            effectiveBounds.minBytes,
            targetSizeBytes ??
              (isValidTargetNumber
                ? Math.round(parsedTargetNum * (targetUnit === 'MB' ? 1024 * 1024 : 1024))
                : effectiveBounds.minBytes)
          )
        )
      : effectiveBounds
        ? getPresetEstimatedBytes(level, effectiveBounds)
        : Math.round(file.size * ESTIMATED_SIZE_RATIO[level])
    : 0;

  const renderOptionsContent = () => (
    <div className="option-stack">
      <div className="option-card">
        <div className="option-heading">
          <span>Compression</span>
          <span style={{ marginLeft: 'auto', fontSize: 11, color: 'rgba(255,255,255,0.35)', fontWeight: 500 }}>
            {compressMode === 'presets' ? 'Presets' : 'Target size'}
          </span>
        </div>
        <div className="option-body">
          <ButtonGroup
            tabs
            variant="filled"
            accentColor="#5b5b5b6d"
            style={{ width: '100%', display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
          >
            <Button
              active={compressMode === 'presets'}
              onClick={() => setCompressMode('presets')}
              style={{ width: '100%', minWidth: 0, padding: '0 10px', marginLeft: 0 }}
            >
              Presets
            </Button>
            <Button
              active={compressMode === 'target'}
              onClick={() => setCompressMode('target')}
              style={{ width: '100%', minWidth: 0, padding: '0 10px', marginLeft: 0 }}
            >
              Target size
            </Button>
          </ButtonGroup>

          {compressMode === 'presets' ? (
            <>
              <span style={{ fontSize: 11, fontWeight: 500, color: currentLevelConfig.color }}>
                {level === 'extreme' ? 'Max savings' : level === 'balanced' ? 'Balanced' : 'High quality'}
              </span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {compressionOptions.map((opt) => {
                  const isSelected = level === opt.id;
                  return (
                    <div
                      key={opt.id}
                      onClick={() => setLevel(opt.id)}
                      style={{
                        padding: '16px 16px',
                        borderRadius: 16,
                        border: isSelected ? `1.5px solid ${opt.color}` : '1px solid rgba(255, 255, 255, 0.08)',
                        background: isSelected ? opt.accentBg : 'rgba(255, 255, 255, 0.02)',
                        cursor: 'pointer',
                        transition: 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                        userSelect: 'none',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div
                          style={{
                            width: 18,
                            height: 18,
                            borderRadius: '50%',
                            border: isSelected ? `5px solid ${opt.color}` : '1.5px solid rgba(255, 255, 255, 0.3)',
                            background: isSelected ? '#ffffff' : 'transparent',
                            transition: 'all 0.15s ease',
                            flexShrink: 0,
                          }}
                        />
                        <span
                          style={{
                            fontSize: 14,
                            fontWeight: 600,
                            color: isSelected ? '#ffffff' : 'rgba(255, 255, 255, 0.85)',
                          }}
                        >
                          {opt.title}
                        </span>
                      </div>

                      <div
                        style={{
                          fontSize: 12,
                          color: isSelected ? 'rgba(255, 255, 255, 0.65)' : 'rgba(255, 255, 255, 0.45)',
                          lineHeight: 1.35,
                          paddingLeft: 28,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {opt.description}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ flex: 1 }}>
                  <Input
                    type="number"
                    min={unitLimits?.min ?? 1}
                    max={unitLimits?.max}
                    step={unitLimits?.step ?? 1}
                    value={targetValue}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      hasEditedTargetRef.current = true;
                      setTargetValue(e.target.value);
                    }}
                    variant="outlined"
                    size={2}
                    accentColor={targetLimitMessage ? ALERT_THEMES.error.alert : '#ffffff5a'}
                    placeholder={unitLimits ? String(unitLimits.min) : '500'}
                  />
                </div>
                <ButtonGroup tabs variant="filled" accentColor="#5b5b5b6d">
                  <Button
                    active={targetUnit === 'KB'}
                    onClick={() => handleTargetUnitChange('KB')}
                    size={2}
                  >
                    KB
                  </Button>
                  <Button
                    active={targetUnit === 'MB'}
                    onClick={() => handleTargetUnitChange('MB')}
                    size={2}
                  >
                    MB
                  </Button>
                </ButtonGroup>
              </div>

              {unitLimits && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 11,
                    color: 'rgba(255, 255, 255, 0.48)',
                  }}
                >
                  <span>
                    Limit: {unitLimits.min} – {unitLimits.max} {targetUnit}
                  </span>
                  {isProbingBounds && (
                    <span style={{ opacity: 0.7 }}>Measuring PDF…</span>
                  )}
                </div>
              )}

              {targetLimitMessage && unitLimits && (
                <Alert
                  variant="duo"
                  accentColor={ALERT_THEMES.error.alert}
                  icon={<AlertCircle />}
                  title={isAboveMaxTarget ? 'Above original size' : isBelowMinTarget ? 'Below PDF minimum' : 'Invalid target size'}
                  description={targetLimitMessage}
                  actions={
                    <Button
                      variant="duo"
                      accentColor={ALERT_THEMES.error.button}
                      size={1}
                      onClick={() => {
                        hasEditedTargetRef.current = true;
                        const clampedVal = isAboveMaxTarget ? unitLimits.max : unitLimits.min;
                        setTargetValue(String(clampedVal));
                      }}
                    >
                      Set to {isAboveMaxTarget ? unitLimits.max : unitLimits.min} {targetUnit}
                    </Button>
                  }
                  styles={{
                    root: { padding: '12px 14px', borderRadius: 14 },
                    icon: { marginTop: 1 },
                    title: { fontSize: 13 },
                    description: { fontSize: 12 },
                    actions: { marginTop: 10, paddingTop: 10 },
                  }}
                />
              )}

              {!targetLimitMessage && file && targetSizeBytes && targetSizeBytes >= file.size && (
                <Alert
                  variant="duo"
                  accentColor={ALERT_THEMES.success.alert}
                  icon={<CheckCircle2 />}
                  title={`Already under ${formatBytes(targetSizeBytes)}`}
                  description="Optimizes PDF structure."
                  styles={{
                    root: { padding: '12px 14px', borderRadius: 14 },
                    icon: { marginTop: 1 },
                    title: { fontSize: 13 },
                    description: { fontSize: 12 },
                  }}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {file && (() => {
        const reductionPercent =
          file.size > 0
            ? Math.max(0, Math.round(((file.size - estimatedOutputBytes) / file.size) * 100))
            : 0;
        const sizePrefix = compressMode === 'target' ? '≤ ' : '~';
        return (
          <div className="option-card">
            <div className="option-heading">
              <span>Estimate</span>
            </div>
            <div className="option-body">
              <div className="option-label">
                {compressMode === 'target' ? 'TARGET OUTPUT' : 'ESTIMATED OUTPUT'}
              </div>
              <span style={{ fontSize: 14, fontWeight: 700, color: activeAccentColor, whiteSpace: 'nowrap' }}>
                {`${sizePrefix}${formatBytes(estimatedOutputBytes)}`}{' '}
                <span style={{ opacity: 0.65 }}>
                  {`(-${reductionPercent}%)`}
                </span>
              </span>
            </div>
          </div>
        );
      })()}
    </div>
  );

  return (
    <ToolShell category="pdf">
      {step === 'upload' && (
        <UploadPage
          onFiles={files => handleFileSelected(files[0])}
          loading={isLoadingFile && "Analyzing PDF..."}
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
              title="COMPRESS PDF"
              summary={`${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<FileDown style={{ width: 17, height: 17 }} />}
            />
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="COMPRESS PDF"
              summary={`${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<FileDown style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
            />
          }
          options={renderOptionsContent()}
          actionLabel={isProcessing ? (progress > 0 ? `Compressing... ${progress}%` : 'Compressing...') : 'Compress PDF'}
          onAction={handleCompress}
          actionDisabled={isProcessing || (compressMode === 'target' && (!targetSizeBytes || isTargetOutOfRange))}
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
                <div className="file-item-card" style={{ cursor: 'default' }}>
                  <div className="pdf-unified-card-header">
                    <div className="merge-card-actions" style={{ minHeight: 32 }} />
                  </div>

                  <div className="pdf-unified-card-preview">
                    {previewUrl ? (
                      <img
                        src={previewUrl}
                        alt={file.name}
                      />
                    ) : (
                      <FileText style={{ width: 36, height: 36, color: '#bbb' }} />
                    )}
                    <span className="merge-card-number-pill">
                      {formatBytes(file.size)}
                    </span>
                  </div>
                </div>

                <div
                  className="file-item-card"
                  style={{
                    cursor: 'default',
                    border: `1.5px solid ${activeBorderDuo}`,
                    transition: 'border-color 0.25s ease',
                  }}
                >
                  <div className="pdf-unified-card-header">
                    <div className="merge-card-actions" style={{ minHeight: 32 }} />
                  </div>

                  <div className="pdf-unified-card-preview">
                    {previewUrl ? (
                      <img
                        src={previewUrl}
                        alt={`${file.name} compressed`}
                      />
                    ) : (
                      <FileText style={{ width: 36, height: 36, color: '#bbb' }} />
                    )}
                    <span className="merge-card-number-pill">
                      {`${compressMode === 'target' ? '≤ ' : '~'}${formatBytes(estimatedOutputBytes)}`}
                    </span>
                  </div>
                </div>
              </div>
            </div>
        </WorkspaceLayout>
      )}

      {step === 'download' && result && (
        <ExportCard
          restart={{ label: "Compress another PDF", onClick: handleReset }}
          edit={{ label: "Back to options", onClick: () => setStep('workspace') }}
          summary={<>
            Your PDF is now {savingsPercent > 0 ? `${savingsPercent}% smaller ` : 'optimized '}
            ({formatBytes(result.originalSize)} → {formatBytes(result.compressedSize)}).
          </>}
          notice={result.targetSizeBytes && result.compressedSize > result.targetSizeBytes && (
            <div style={{ width: '100%', maxWidth: 620 }}>
              <Alert
                variant="duo"
                accentColor={ALERT_THEMES.warning.alert}
                icon={<AlertCircle />}
                title={`Closest readable size: ${formatBytes(result.compressedSize)}`}
                description={`Target (${formatBytes(result.targetSizeBytes)}) couldn't be reached without severe quality loss for ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}.`}
                styles={{
                  root: { padding: '12px 16px', borderRadius: 14 },
                  icon: { marginTop: 1 },
                  title: { fontSize: 13 },
                  description: { fontSize: 12 },
                }}
              />
            </div>
          )}
          filename={result.filename}
          meta={`${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(result.compressedSize)}`}
          accentColor={CATEGORY_THEMES.PDF}
          chainActions={buildPdfChainActions('compress-pdf', result.blob, result.filename, navigate)}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
        />
      )}

      <ConfirmLeaveModal
        opened={isLeaveConfirmOpen}
        onCancel={handleLeaveCancel}
        onConfirm={handleLeaveConfirm}
        title="Discard compression setup?"
        description="Going back discards your uploaded file and configuration."
      />
    </ToolShell>
  );
};
