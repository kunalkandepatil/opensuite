import { InlineAlert } from '../components/InlineAlert';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ArrowDown,
  Trash2,
  Plus,
  FileText,
  Check,
  Split as SplitIcon,
  AlertCircle,
  LockOpen,
  Info,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
import { Button, ButtonGroup } from '@unbrn/ui/Button';
import { Input } from '@unbrn/ui/Input';
import { Switch } from '../components/Switch';
import { Alert } from '@unbrn/ui/Alert';
import { ConfirmLeaveModal } from '../components/ConfirmLeaveModal';
import { ExportCard } from '../components/ExportCard';
import { FileTypeIcon } from '../components/FileTypeIcon';
import { WorkspaceSidebarHeader, WorkspaceSheetHeader } from '../components/WorkspaceHeader';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { useIncomingFile } from '../hooks/useIncomingFile';
import { buildPdfChainActions } from '../lib/toolChains';
import { useSettings } from '../context/SettingsContext';
import { splitPDFByPages, splitPDFByRanges, formatBytes } from '../lib/pdfUtils';
import { ToolShell } from '../core/shell/ToolShell';
import { WorkspaceLayout } from '../core/shell/WorkspaceLayout';
import { useToolFile } from '../core/hooks/useToolFile';
import { usePageSelection } from '../core/hooks/usePageSelection';
import { useToolResult, downloadObjectUrl } from '../core/hooks/useToolResult';
import { useToolChoicesPersistence } from '../core/hooks/useToolChoicesPersistence';
import { loadToolChoices } from '../lib/toolChoices';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type SplitStep = 'upload' | 'workspace' | 'download';
type SplitMode = 'pages' | 'ranges';

interface RememberedSplitChoices {
  mode?: SplitMode;
  mergeToOne?: boolean;
}

interface PageRange {
  id: string;
  start: number;
  end: number;
  filename: string;
}

type SplitResult = Awaited<ReturnType<typeof splitPDFByPages>>;

export const SplitPDF: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [rememberedChoices] = useState(() => loadToolChoices<RememberedSplitChoices>('split-pdf'));

  const [step, setStep] = useState<SplitStep>('upload');
  const [mode, setMode] = useState<SplitMode>(
    settings.rememberToolChoices ? (rememberedChoices.mode ?? 'pages') : 'pages'
  );

  const [ranges, setRanges] = useState<PageRange[]>([
    { id: '1', start: 1, end: 1, filename: 'document-range-1.pdf' },
  ]);

  const [mergeToOne, setMergeToOne] = useState(
    settings.rememberToolChoices ? (rememberedChoices.mergeToOne ?? true) : true
  );

  useToolChoicesPersistence('split-pdf', { mode, mergeToOne });

  const selection = usePageSelection();
  const { selectedPages, pagesInputText, currentPreset } = selection;
  const { result, setResult, clearResult } = useToolResult<SplitResult>();
  const {
    file,
    pageCount,
    thumbnails,
    isLoadingFile,
    uploadError,
    handleFileSelected,
    resetFile,
  } = useToolFile({
    protectedActionLabel: 'splitting',
    loadThumbnails: true,
    uploadShortcutsEnabled: step === 'upload',
    onEscapeToHome: () => navigate('/'),
    onReady: ({ file: readyFile, pageCount: count }) => {
      selection.initPages(count);
      const base = readyFile.name.replace(/\.[^/.]+$/, '');
      setRanges([
        { id: '1', start: 1, end: Math.min(3, count), filename: `${base}-range-1.pdf` },
        { id: '2', start: Math.min(4, count), end: count, filename: `${base}-range-2.pdf` },
      ]);
      setStep('workspace');
    },
  });
  const [actionError, setActionError] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const handleReset = () => {
    setActionError('');
    resetFile();
    selection.resetSelection();
    clearResult();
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

  const filesListRef = useRef<HTMLDivElement | null>(null);
  const [canScrollDown, setCanScrollDown] = useState(false);

  const updateFilesScrollState = useCallback(() => {
    const el = filesListRef.current;
    if (!el) {
      setCanScrollDown(false);
      return;
    }
    setCanScrollDown(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
  }, []);

  useEffect(() => {
    updateFilesScrollState();
    window.addEventListener('resize', updateFilesScrollState);
    return () => window.removeEventListener('resize', updateFilesScrollState);
  }, [result, step, updateFilesScrollState]);

  useIncomingFile((incomingFile) => {
    handleFileSelected(incomingFile);
  });

  const togglePageSelection = (pageNum: number) => {
    selection.togglePage(pageNum);
  };

  const handlePagesInputChange = (val: string) => {
    selection.handlePagesInputChange(val);
  };

  const handleSelectPreset = (type: 'all' | 'odd' | 'even') => {
    selection.selectPreset(type);
  };

  const handleAddRange = () => {
    const base = file ? file.name.replace(/\.[^/.]+$/, '') : 'document';
    const nextNum = ranges.length + 1;
    setRanges((prev) => [
      ...prev,
      {
        id: Math.random().toString(36).substring(2, 9),
        start: 1,
        end: pageCount,
        filename: `${base}-range-${nextNum}.pdf`,
      },
    ]);
  };

  const handleUpdateRange = (id: string, updates: Partial<PageRange>) => {
    setRanges((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const next = { ...r, ...updates };
        const maxP = Math.max(1, pageCount);
        if (updates.start !== undefined) {
          next.start = Math.max(1, Math.min(maxP, next.start));
          if (next.start > next.end) next.end = next.start;
        }
        if (updates.end !== undefined) {
          next.end = Math.max(1, Math.min(maxP, next.end));
          if (next.end < next.start) next.start = next.end;
        }
        return next;
      })
    );
  };

  const handleRemoveRange = (id: string) => {
    if (ranges.length <= 1) return;
    setRanges((prev) => prev.filter((r) => r.id !== id));
  };

  const handleExtract = async () => {
    if (!file || isProcessing) return;
    setActionError('');
    setIsProcessing(true);

    try {
      const base = file.name.replace(/\.[^/.]+$/, '');

      let res;
      if (mode === 'pages') {
        if (selectedPages.length === 0) {
          setActionError('Please select at least one page to extract.');
          if (showMobileOptions) setShowMobileOptions(true);
          setIsProcessing(false);
          return;
        }
        res = await splitPDFByPages(file, selectedPages, mergeToOne, base, undefined, settings.scrubMetadata);
        setResult(res);
      } else {
        res = await splitPDFByRanges(file, ranges, mergeToOne, base, undefined, settings.scrubMetadata);
        setResult(res);
      }

      setStep('download');
      setShowMobileOptions(false);

      if (settings.autoDownload && res) {
        downloadObjectUrl(res.url, res.filename);
      }
    } catch (err) {
      console.error('Extract error:', err);
      setActionError('Failed to split PDF.');
      if (showMobileOptions) setShowMobileOptions(true);
    } finally {
      setIsProcessing(false);
    }
  };

  const renderRangeCards = (layout: "desktop" | "mobile") => ranges.map((range, idx) => (
    <div key={range.id} className="option-card">
      <div className="option-heading option-between">
        Range {idx + 1}
        {ranges.length > 1 && (
          <button
            type="button"
            onClick={() => handleRemoveRange(range.id)}
            title="Remove range"
            aria-label={`Remove range ${idx + 1}`}
            style={{
              display: 'flex', padding: 6, margin: -6, border: 'none',
              background: 'transparent', color: CATEGORY_THEMES.PDF, cursor: 'pointer',
            }}
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, padding: 14 }}>
        {(['start', 'end'] as const).map((field) => (
          <div key={field}>
            <label className="option-label" htmlFor={layout + '-' + range.id + '-' + field}>
              {field === 'start' ? 'Start page' : 'End page'}
            </label>
            <Input
              id={layout + '-' + range.id + '-' + field}
              type="number"
              min={1}
              max={pageCount}
              value={range[field]}
              onFocus={(e: React.FocusEvent<HTMLInputElement>) => e.target.select()}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const parsed = parseInt(e.target.value, 10);
                if (!isNaN(parsed)) handleUpdateRange(range.id, { [field]: parsed });
              }}
              hideControls
              variant="outlined"
              size={2}
              accentColor="#ffffff5a"
            />
          </div>
        ))}
      </div>
    </div>
  ));

  const renderDesktopOptions = () => (
    <>
              {mode === 'pages' ? (
                <div className="option-stack">
                  <div className="option-card">
                    <div className="option-heading option-between">Pages</div>
                    <div className="option-body">
                      <div className="option-label">Page selection</div>
                      <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', marginBottom: 8 }}>
                        Use commas and dashes, e.g. 1-3, 5, 7-9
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
                      <ButtonGroup tabs style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr' }}>
                        {(['all', 'odd', 'even'] as const).map((type) => (
                          <Button
                            key={type}
                            active={currentPreset === type}
                            onClick={() => handleSelectPreset(type)}
                            accentColor="#484848a0"
                            style={{
                              textTransform: 'capitalize',
                            }}
                          >
                            {type}
                          </Button>
                        ))}
                      </ButtonGroup>
                    </div>
                  </div>

                  <div className="option-card">
                    <div className="option-heading">
                      <span>Output</span>
                    </div>
                    <div style={{ padding: '0 14px' }}>
                      <Switch
                        checked={mergeToOne}
                        onChange={setMergeToOne}
                        accentColor={CATEGORY_THEMES.PDF}
                        label="Merge extracted pages"
                        description="Combine selected pages"
                        variant="filled"
                        styles={{
                          root: { padding: '11px 0' },
                          label: { fontSize: 13, fontWeight: 500, color: '#fff' },
                          description: { fontSize: 12, color: 'rgba(255,255,255,0.4)' },
                        }}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                /* Ranges Mode Options */
                <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                  {renderRangeCards('desktop')}

                  <Button
                    variant="duo"
                    onClick={handleAddRange}
                    accentColor="#ffffff"
                    fullWidth
                    style={{
                      height: 44,
                      borderRadius: 14,
                      fontSize: 14,
                      fontWeight: 500,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      border: '1px solid rgba(255,255,255,0.1)',
                      color: '#ffffff',
                      marginTop: 6,
                    }}
                  >
                    <Plus style={{ width: 16, height: 16 }} />
                    <span>Add range</span>
                  </Button>

                  <div className="option-card">
                    <div className="option-heading">
                      <span>Output</span>
                    </div>
                    <div style={{ padding: '0 14px' }}>
                      <Switch
                        checked={mergeToOne}
                        onChange={setMergeToOne}
                        accentColor={CATEGORY_THEMES.PDF}
                        label="Merge into one PDF"
                        description="Combine all ranges"
                        variant="filled"
                        styles={{
                          root: { padding: '11px 0' },
                          label: { fontSize: 13, fontWeight: 500, color: '#fff' },
                          description: { fontSize: 12, color: 'rgba(255,255,255,0.4)' },
                        }}
                      />
                    </div>
                  </div>
                </div>
              )}
    </>
  );

  const renderMobileOptions = () => (
    <>
              <div style={{ marginBottom: 20 }}>
                <ButtonGroup tabs variant="filled" style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
                  <Button
                    active={mode === 'pages'}
                    onClick={() => setMode('pages')}
                    accentColor={CATEGORY_THEMES.PDF}
                  >
                    Pages
                  </Button>
                  <Button
                    active={mode === 'ranges'}
                    onClick={() => setMode('ranges')}
                    accentColor={CATEGORY_THEMES.PDF}
                  >
                    Ranges
                  </Button>
                </ButtonGroup>
              </div>

              {mode === 'pages' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                  <div>
                    <label style={{ fontSize: 12, fontWeight: 500, color: 'rgba(255,255,255,0.7)', display: 'block', marginBottom: 4 }}>
                      Pages to extract
                    </label>
                    <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', marginBottom: 8 }}>
                      Use commas and dashes, e.g. 1-3, 5, 7-9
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
                  </div>

                  <div>
                    <label style={{ fontSize: 12, fontWeight: 500, color: 'rgba(255,255,255,0.7)', display: 'block', marginBottom: 8 }}>
                      Quick select
                    </label>
                    <ButtonGroup tabs style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr' }}>
                      {(['all', 'odd', 'even'] as const).map((type) => (
                        <Button
                          key={type}
                          active={currentPreset === type}
                          onClick={() => handleSelectPreset(type)}
                          accentColor="#484848a0"
                          style={{
                            padding: '7px 0',
                            fontSize: 12,
                            fontWeight: 500,
                            textTransform: 'capitalize',
                            justifyContent: 'center',
                          }}
                        >
                          {type}
                        </Button>
                      ))}
                    </ButtonGroup>
                  </div>

                  <div>
                    <label style={{ fontSize: 12, fontWeight: 500, color: 'rgba(255,255,255,0.7)', display: 'block', marginBottom: 10 }}>
                      Output
                    </label>
                    <div style={{ borderRadius: 12, border: '1px solid rgba(255,255,255,0.08)', background: 'rgba(255,255,255,0.02)', padding: '4px 14px' }}>
                      <Switch
                        checked={mergeToOne}
                        onChange={setMergeToOne}
                        accentColor={CATEGORY_THEMES.PDF}
                        label="Merge extracted pages"
                        description="Combine selected pages"
                        variant="filled"
                        styles={{
                          root: { padding: '10px 0' },
                          label: { fontSize: 13, fontWeight: 500, color: '#fff' },
                          description: { fontSize: 12, color: 'rgba(255,255,255,0.4)' },
                        }}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                  {renderRangeCards('mobile')}

                  <Button
                    variant="duo"
                    onClick={handleAddRange}
                    accentColor="#ffffff"
                    fullWidth
                    style={{
                      height: 44,
                      borderRadius: 14,
                      fontSize: 14,
                      fontWeight: 500,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      border: '1px solid rgba(255,255,255,0.1)',
                      color: '#ffffff',
                      marginTop: 6,
                    }}
                  >
                    <Plus style={{ width: 16, height: 16 }} />
                    <span>Add range</span>
                  </Button>

                  <div>
                    <label style={{ fontSize: 12, fontWeight: 500, color: 'rgba(255,255,255,0.7)', display: 'block', marginBottom: 10 }}>
                      Output
                    </label>
                    <div style={{ borderRadius: 12, border: '1px solid rgba(255,255,255,0.08)', background: 'rgba(255,255,255,0.02)', padding: '4px 14px' }}>
                      <Switch
                        checked={mergeToOne}
                        onChange={setMergeToOne}
                        accentColor={CATEGORY_THEMES.PDF}
                        label="Merge into one PDF"
                        description="Combine all ranges"
                        variant="filled"
                        styles={{
                          root: { padding: '10px 0' },
                          label: { fontSize: 13, fontWeight: 500, color: '#fff' },
                          description: { fontSize: 12, color: 'rgba(255,255,255,0.4)' },
                        }}
                      />
                    </div>
                  </div>
                </div>
              )}
    </>
  );

  return (
    <ToolShell category="pdf">
      {step === 'upload' && (
        <UploadPage
          onFiles={files => handleFileSelected(files[0])}
          loading={isLoadingFile && "Loading pages to split..."}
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
              title="SPLIT PDF"
              summary={`${file.name} · ${pageCount} pages · ${formatBytes(file.size)}`}
              icon={<SplitIcon style={{ width: 17, height: 17 }} />}
            >
              <ButtonGroup tabs variant="filled" style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
                <Button
                  active={mode === 'pages'}
                  onClick={() => setMode('pages')}
                  accentColor={CATEGORY_THEMES.PDF}
                >
                  Pages
                </Button>
                <Button
                  active={mode === 'ranges'}
                  onClick={() => setMode('ranges')}
                  accentColor={CATEGORY_THEMES.PDF}
                >
                  Ranges
                </Button>
              </ButtonGroup>
            </WorkspaceSidebarHeader>
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="SPLIT PDF"
              summary={`${file.name} · ${pageCount} pages · ${formatBytes(file.size)}`}
              icon={<SplitIcon style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
            />
          }
          options={renderDesktopOptions()}
          mobileOptions={renderMobileOptions()}
          actionLabel={
            mode === 'pages'
              ? `Extract ${selectedPages.length} ${selectedPages.length === 1 ? 'page' : 'pages'}`
              : `Split into ${ranges.length} ${ranges.length === 1 ? 'PDF' : 'PDFs'}`
          }
          onAction={handleExtract}
          actionDisabled={isProcessing || (mode === 'pages' && selectedPages.length === 0)}
          actionLoading={isProcessing}
          footerExtra={actionError && <InlineAlert kind="error" onClose={() => setActionError('')}>{actionError}</InlineAlert>}
          actionAccentColor={CATEGORY_THEMES.PDF}
          mobileActionButtonStyle={{ height: 48, borderRadius: 14, fontSize: 15, fontWeight: 600 }}
          showMobileOptions={showMobileOptions}
          onShowMobileOptions={() => setShowMobileOptions(true)}
          onCloseMobileOptions={() => setShowMobileOptions(false)}
        >
            <div>
              {mode === 'pages' && (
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
                          <span className="merge-card-number-pill">
                            Page {pageNum}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {mode === 'ranges' && (
                <div className="ranges-workspace-grid">
                  {ranges.map((range, idx) => {
                    const count = Math.max(1, range.end - range.start + 1);
                    return (
                      <div key={range.id} className="range-group-container">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <h3 style={{ fontSize: 18, fontWeight: 700, color: '#ffffff', whiteSpace: 'nowrap' }}>
                            Range {idx + 1}
                          </h3>
                          <div style={{ flex: 1, height: 1, background: 'rgba(255, 255, 255, 0.08)' }} />
                          <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.45)', whiteSpace: 'nowrap' }}>
                            {count} {count === 1 ? 'page' : 'pages'}
                          </span>
                        </div>

                        <div className="range-cards-row">
                          <div className="pdf-unified-card" style={{ cursor: 'default' }}>
                            <div className="pdf-unified-card-header">
                              <div className="merge-card-actions" style={{ minHeight: 28 }} />
                            </div>

                            <div className="pdf-unified-card-preview">
                              {thumbnails[range.start - 1] ? (
                                <img src={thumbnails[range.start - 1]} alt={`Page ${range.start}`} />
                              ) : (
                                <FileText style={{ width: 32, height: 32, color: '#bbb' }} />
                              )}
                              <span className="merge-card-number-pill">
                                Page {range.start}
                              </span>
                            </div>
                          </div>

                          <ArrowRight className="range-arrow-indicator" size={22} strokeWidth={2.2} aria-hidden="true" />

                          <div className="pdf-unified-card" style={{ cursor: 'default' }}>
                            <div className="pdf-unified-card-header">
                              <div className="merge-card-actions" style={{ minHeight: 28 }} />
                            </div>

                            <div className="pdf-unified-card-preview">
                              {thumbnails[range.end - 1] ? (
                                <img src={thumbnails[range.end - 1]} alt={`Page ${range.end}`} />
                              ) : (
                                <FileText style={{ width: 32, height: 32, color: '#bbb' }} />
                              )}
                              <span className="merge-card-number-pill">
                                Page {range.end}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div>
                          <label style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', display: 'block', marginBottom: 6, fontWeight: 500 }}>
                            Output filename
                          </label>
                          <Input
                            type="text"
                            value={range.filename}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleUpdateRange(range.id, { filename: e.target.value })}
                            variant="filled"
                            size={2}
                            accentColor="#5b5b5b21"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
        </WorkspaceLayout>
      )}

      {step === 'download' && result && (
        <ExportCard
          restart={{ label: "Split another PDF", onClick: handleReset }}
          edit={{ label: mode === 'pages' ? 'Back to pages' : 'Back to ranges', onClick: () => setStep('workspace') }}
          filename={result.filename}
          meta={`${result.files.length} ${result.files.length === 1 ? 'file' : 'files'} · ${formatBytes(result.size)}`}
          accentColor={CATEGORY_THEMES.PDF}
          chainActions={!result.isZip ? buildPdfChainActions('split-pdf', result.blob, result.filename, navigate) : undefined}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
        >
          {result.files.length > 1 && (
            <div
              style={{
                borderRadius: 14,
                border: '1px solid rgba(255,255,255,0.08)',
                background: 'rgba(255,255,255,0.02)',
                marginBottom: 20,
                overflow: 'hidden',
                textAlign: 'left',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '10px 14px',
                  borderBottom: '1px solid rgba(255,255,255,0.06)',
                  background: 'rgba(255,255,255,0.02)',
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 500, color: 'rgba(255,255,255,0.65)' }}>
                  Included files
                </span>
                <span style={{ fontSize: 11, fontWeight: 500, color: 'rgba(255,255,255,0.4)' }}>
                  {result.files.length} PDFs
                </span>
              </div>
              <div style={{ position: 'relative' }}>
                <div
                  ref={filesListRef}
                  onScroll={updateFilesScrollState}
                  style={{
                    maxHeight: 224,
                    overflowY: 'auto',
                    maskImage: canScrollDown
                      ? 'linear-gradient(to bottom, #000 calc(100% - 56px), transparent 100%)'
                      : undefined,
                    WebkitMaskImage: canScrollDown
                      ? 'linear-gradient(to bottom, #000 calc(100% - 56px), transparent 100%)'
                      : undefined,
                  }}
                >
                  {result.files.map((f, i) => (
                    <div
                      key={i}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '10px 14px',
                        borderBottom: i < result.files.length - 1 ? '1px solid rgba(255,255,255,0.05)' : 'none',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                        <FileTypeIcon extension="PDF"
                          style={{
                            width: 17,
                            height: 20,
                            color: CATEGORY_THEMES.PDF,
                            flexShrink: 0,
                          }}
                        />
                        <span
                          title={f.name}
                          style={{
                            fontSize: 13,
                            fontWeight: 500,
                            color: 'rgba(255,255,255,0.9)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {f.name}
                        </span>
                      </div>
                      <span
                        style={{
                          fontSize: 12,
                          color: 'rgba(255,255,255,0.45)',
                          flexShrink: 0,
                          textAlign: 'right',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {formatBytes(f.size)}
                      </span>
                    </div>
                  ))}
                </div>
                {canScrollDown && (
                  <button
                    type="button"
                    aria-label="Scroll down to view more files"
                    onClick={() => {
                      filesListRef.current?.scrollBy({ top: 140, behavior: 'smooth' });
                    }}
                    style={{
                      position: 'absolute',
                      bottom: 10,
                      left: '50%',
                      transform: 'translateX(-50%)',
                      width: 30,
                      height: 30,
                      borderRadius: '50%',
                      border: '1px solid rgba(255,255,255,0.16)',
                      background: '#161618',
                      color: 'rgba(255,255,255,0.88)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      zIndex: 2,
                    }}
                  >
                    <ArrowDown style={{ width: 14, height: 14 }} />
                  </button>
                )}
              </div>
            </div>
          )}
        </ExportCard>
      )}

      <ConfirmLeaveModal
        opened={isLeaveConfirmOpen}
        onCancel={handleLeaveCancel}
        onConfirm={handleLeaveConfirm}
        title="Discard split configuration?"
        description="Going back discards your selected pages and ranges."
      />
    </ToolShell>
  );
};
