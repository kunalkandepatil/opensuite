import { InlineAlert } from '../components/InlineAlert';
import React, { useState, useRef, useLayoutEffect, useEffect, useCallback } from 'react';
import { useCardDrag } from '../hooks/useCardDrag';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  ArrowUpDown,
  RotateCcw,
  Check,
  X,
  Lock,
  Unlock,
  Info,
  AlertCircle,
  LockOpen,
  Copy,
  FilePlus2,
  Undo2,
  Redo2,
} from 'lucide-react';
import { UploadPage } from '../components/UploadPage';
import { Button } from '@unbrn/ui/Button';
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
import { reorderPDFWorker } from '../workers/ReorderPDF/reorderClient';
import { ALERT_THEMES, CATEGORY_THEMES } from '../lib/colorThemes';

type ReorderStep = 'upload' | 'workspace' | 'download';

interface ReorderPageItem {
  id: string;
  pageIndex: number | null;
  isLocked: boolean;
}

type ReorderResult = {
  blob: Blob;
  url: string;
  size: number;
  pageCount: number;
  filename: string;
};

export const ReorderPDF: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [step, setStep] = useState<ReorderStep>('upload');
  const [pages, setPages] = useState<ReorderPageItem[]>([]);
  const [past, setPast] = useState<ReorderPageItem[][]>([]);
  const [future, setFuture] = useState<ReorderPageItem[][]>([]);
  const [outputFilename, setOutputFilename] = useState('document-reordered.pdf');
  const [actionError, setActionError] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const [reverseFeedback, setReverseFeedback] = useState(false);
  const [resetFeedback, setResetFeedback] = useState(false);

  const nextCardSeqRef = useRef(0);
  const createCardId = () => `card-${++nextCardSeqRef.current}`;

  const { result, setResult, clearResult } = useToolResult<ReorderResult>();
  const {
    file,
    pageCount: originalPageCount,
    thumbnails,
    isLoadingFile,
    uploadError,
    handleFileSelected,
    resetFile,
  } = useToolFile({
    protectedActionLabel: 'reordering its pages',
    protectedMessage: (name) => `"${name}" is password-protected. Unlock it first to reorder its pages.`,
    loadThumbnails: true,
    uploadShortcutsEnabled: step === 'upload',
    onEscapeToHome: () => navigate('/'),
    onReady: ({ file: readyFile, pageCount: count }) => {
      setOutputFilename(`${readyFile.name.replace(/\.[^/.]+$/, '')}-reordered.pdf`);
      setPast([]);
      setFuture([]);
      setPages(
        Array.from({ length: count }, (_, idx) => ({
          id: createCardId(),
          pageIndex: idx,
          isLocked: false,
        }))
      );
      setStep('workspace');
    },
  });

  const handleReset = () => {
    setActionError('');
    resetFile();
    clearResult();
    setPages([]);
    setPast([]);
    setFuture([]);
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

  const cardsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const pagesRef = useRef<ReorderPageItem[]>(pages);
  const pastRef = useRef<ReorderPageItem[][]>(past);
  const futureRef = useRef<ReorderPageItem[][]>(future);
  pagesRef.current = pages;
  pastRef.current = past;
  futureRef.current = future;

  const reverseTimerRef = useRef<number | null>(null);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (reverseTimerRef.current !== null) window.clearTimeout(reverseTimerRef.current);
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  // Animate toolbar edits and history changes. Drag previews already animate in useCardDrag.
  const prevPositionsRef = useRef<Map<string, DOMRect>>(new Map());

  const capturePositions = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const snap = new Map<string, DOMRect>();
    cardsRef.current.forEach((el, id) => {
      if (el) snap.set(id, el.getBoundingClientRect());
    });
    prevPositionsRef.current = snap;
  };

  useLayoutEffect(() => {
    if (!prevPositionsRef.current.size) return;
    const moves: { el: HTMLElement; dx: number; dy: number }[] = [];
    for (const page of pages) {
      if (page.isLocked) continue;
      const el = cardsRef.current.get(page.id);
      const prev = prevPositionsRef.current.get(page.id);
      if (!el || !prev) continue;
      const curr = el.getBoundingClientRect();
      const dx = prev.left - curr.left;
      const dy = prev.top - curr.top;
      if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) moves.push({ el, dx, dy });
    }
    prevPositionsRef.current.clear();
    const animations = moves.map(({ el, dx, dy }) =>
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
        { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)', id: 'page-reorder' })
    );
    return () => animations.forEach(animation => animation.cancel());
  }, [pages]);

  useIncomingFile((incomingFile) => {
    handleFileSelected(incomingFile);
  });

  const recordPages = (next: ReorderPageItem[]) => {
    setPast([...pastRef.current.slice(-29), pagesRef.current]);
    setFuture([]);
    setPages(next);
  };

  const handlePointerDown = useCardDrag(pages, recordPages, isProcessing);

  const commitPages = (updater: (prev: ReorderPageItem[]) => ReorderPageItem[]) => {
    const prev = pagesRef.current;
    const next = updater(prev);
    if (next === prev) return;
    capturePositions();
    recordPages(next);
  };

  const handleUndo = useCallback(() => {
    const currentPast = pastRef.current;
    if (currentPast.length === 0) return;
    const previous = currentPast[currentPast.length - 1];
    capturePositions();
    setPast(currentPast.slice(0, -1));
    setFuture([pagesRef.current, ...futureRef.current]);
    setPages(previous);
  }, []);

  const handleRedo = useCallback(() => {
    const currentFuture = futureRef.current;
    if (currentFuture.length === 0) return;
    const [next, ...rest] = currentFuture;
    capturePositions();
    setPast([...pastRef.current, pagesRef.current]);
    setFuture(rest);
    setPages(next);
  }, []);

  useEffect(() => {
    if (step !== 'workspace') return;

    const handleWorkspaceKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };

    window.addEventListener('keydown', handleWorkspaceKeyDown);
    return () => window.removeEventListener('keydown', handleWorkspaceKeyDown);
  }, [step, handleUndo, handleRedo]);

  const handleToggleLock = (id: string) => {
    commitPages((prev) =>
      prev.map((p) => (p.id === id ? { ...p, isLocked: !p.isLocked } : p))
    );
  };

  const handleDuplicatePage = (id: string) => {
    commitPages((prev) => {
      const idx = prev.findIndex((p) => p.id === id);
      if (idx === -1) return prev;
      const clone: ReorderPageItem = {
        ...prev[idx],
        id: createCardId(),
        isLocked: false,
      };
      const next = [...prev];
      next.splice(idx + 1, 0, clone);
      return next;
    });
  };

  const handleInsertBlankPage = () => {
    commitPages((prev) => [
      ...prev,
      { id: createCardId(), pageIndex: null, isLocked: false },
    ]);
  };

  const handleRemovePage = (id: string) => {
    if (pagesRef.current.length <= 1) return;
    commitPages((prev) => prev.filter((p) => p.id !== id));
  };

  const handleReverseOrder = () => {
    commitPages((prev) => {
      const unlockedIndices: number[] = [];
      const unlockedCards: ReorderPageItem[] = [];
      prev.forEach((p, i) => {
        if (!p.isLocked) {
          unlockedIndices.push(i);
          unlockedCards.push(p);
        }
      });
      unlockedCards.reverse();
      const next = [...prev];
      unlockedIndices.forEach((slotIdx, i) => {
        next[slotIdx] = unlockedCards[i];
      });
      return next;
    });
    setReverseFeedback(true);
    if (reverseTimerRef.current !== null) window.clearTimeout(reverseTimerRef.current);
    reverseTimerRef.current = window.setTimeout(() => {
      reverseTimerRef.current = null;
      setReverseFeedback(false);
    }, 1600);
  };

  const handleResetOrder = () => {
    if (!originalPageCount) return;
    commitPages(() =>
      Array.from({ length: originalPageCount }, (_, idx) => ({
        id: createCardId(),
        pageIndex: idx,
        isLocked: false,
      }))
    );
    setResetFeedback(true);
    if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    resetTimerRef.current = window.setTimeout(() => {
      resetTimerRef.current = null;
      setResetFeedback(false);
    }, 1600);
  };

  const handleApplyReorder = async () => {
    if (!file || pages.length === 0 || isProcessing) return;
    setActionError('');
    setIsProcessing(true);

    try {
      const resolvedName = outputFilename.trim()
        ? outputFilename.trim().toLowerCase().endsWith('.pdf')
          ? outputFilename.trim()
          : `${outputFilename.trim()}.pdf`
        : `${file.name.replace(/\.[^/.]+$/, '')}-reordered.pdf`;

      const workerResult = await reorderPDFWorker(
        file,
        pages.map((p) => p.pageIndex),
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
      console.error('Reorder PDF error:', err);
      setActionError('Failed to reorder PDF pages. Please check your file.');
      if (showMobileOptions) setShowMobileOptions(true);
    } finally {
      setIsProcessing(false);
    }
  };

  const renderOptionsContent = () => (
    <div className="option-stack">
      <InlineAlert>Drag page thumbnails to reorder or remove pages.</InlineAlert>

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
                disabled={past.length === 0}
                onClick={handleUndo}
                icon={<Undo2 style={{ width: 14, height: 14 }} />}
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
                Undo
              </Button>
              <Button
                variant="duo"
                accentColor="#ffffff"
                fullWidth
                size={2}
                disabled={future.length === 0}
                onClick={handleRedo}
                icon={<Redo2 style={{ width: 14, height: 14 }} />}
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
                Redo
              </Button>
            </div>
            <Button
              variant="duo"
              accentColor="#ffffff"
              fullWidth
              size={2}
              onClick={handleInsertBlankPage}
              icon={<FilePlus2 style={{ width: 14, height: 14 }} />}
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
              Insert blank page
            </Button>
            <Button
              variant="duo"
              accentColor="#ffffff"
              fullWidth
              size={2}
              onClick={handleReverseOrder}
              icon={reverseFeedback ? <Check style={{ width: 14, height: 14, color: '#4ade80' }} /> : <ArrowUpDown style={{ width: 14, height: 14 }} />}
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
              {reverseFeedback ? 'Order reversed!' : 'Reverse page order'}
            </Button>
            <Button
              variant="duo"
              accentColor="#ffffff"
              fullWidth
              size={2}
              onClick={handleResetOrder}
              icon={resetFeedback ? <Check style={{ width: 14, height: 14, color: '#4ade80' }} /> : <RotateCcw style={{ width: 14, height: 14 }} />}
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
              {resetFeedback ? 'Restored original!' : 'Reset original order'}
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
          loading={isLoadingFile && "Loading pages to reorder..."}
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
              title="REORDER PDF"
              summary={`${file.name} · ${pages.length} of ${originalPageCount} ${originalPageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<ArrowUpDown style={{ width: 17, height: 17 }} />}
            />
          }
          sheetHeader={
            <WorkspaceSheetHeader
              title="REORDER PDF"
              summary={`${file.name} · ${pages.length} of ${originalPageCount} ${originalPageCount === 1 ? 'page' : 'pages'} · ${formatBytes(file.size)}`}
              icon={<ArrowUpDown style={{ width: 17, height: 17 }} />}
              onClose={() => setShowMobileOptions(false)}
            />
          }
          options={renderOptionsContent()}
          actionLabel={`Save ${pages.length} ${pages.length === 1 ? 'page' : 'pages'}`}
          onAction={handleApplyReorder}
          actionDisabled={pages.length === 0 || isProcessing}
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
              <div
                className="workspace-cards-grid"
                onPointerDownCapture={(event) => {
                  // Measure resting slots even when a drag starts immediately after undo or redo.
                  for (const animation of event.currentTarget.getAnimations({ subtree: true })) {
                    if (animation.id === 'page-reorder') animation.finish();
                  }
                }}
              >
                {pages.map((pageItem) => {
                  const isBlank = pageItem.pageIndex === null;
                  const thumb = pageItem.pageIndex !== null ? thumbnails[pageItem.pageIndex] : undefined;

                  return (
                    <div
                      key={pageItem.id}
                      ref={(el) => {
                        if (el) cardsRef.current.set(pageItem.id, el);
                        else cardsRef.current.delete(pageItem.id);
                      }}
                      onPointerDown={(e) => handlePointerDown(e, pageItem)}
                      className={`file-item-card ${pageItem.isLocked ? 'file-item-card-locked' : ''}`}
                    >
                      <div className="pdf-unified-card-header">
                        <div className="merge-card-actions">
                          {!pageItem.isLocked && <span className="card-drag-handle" role="img" aria-label="Drag to reorder" />}
                          <button
                            type="button"
                            onClick={() => handleToggleLock(pageItem.id)}
                            className={`merge-card-action-btn ${pageItem.isLocked ? 'merge-card-action-btn-locked' : ''}`}
                            title={pageItem.isLocked ? 'Unlock position' : 'Lock position'}
                          >
                            {pageItem.isLocked ? (
                              <Lock style={{ width: 14, height: 14 }} />
                            ) : (
                              <Unlock style={{ width: 14, height: 14, opacity: 0.7 }} />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuplicatePage(pageItem.id)}
                            className="merge-card-action-btn"
                            title="Duplicate page"
                          >
                            <Copy style={{ width: 14, height: 14 }} />
                          </button>
                          {pages.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemovePage(pageItem.id)}
                              className="merge-card-action-btn merge-card-delete-btn"
                              title="Remove page"
                            >
                              <X style={{ width: 15, height: 15, strokeWidth: 2.5 }} />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="pdf-unified-card-preview">
                        {isBlank ? (
                          <div
                            style={{
                              width: '100%',
                              height: '100%',
                              background: '#ffffff',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: '#8e8e93',
                              fontSize: 12,
                              fontWeight: 500,
                            }}
                          >
                            Blank page
                          </div>
                        ) : thumb ? (
                          <img
                            src={thumb}
                            alt={`Page ${(pageItem.pageIndex ?? 0) + 1}`}
                          />
                        ) : (
                          <FileText style={{ width: 36, height: 36, color: '#bbb' }} />
                        )}
                        <span className="merge-card-number-pill">
                          {isBlank ? 'Blank' : String((pageItem.pageIndex ?? 0) + 1).padStart(2, '0')}
                        </span>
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
          restart={{ label: "Reorder another PDF", onClick: handleReset }}
          edit={{ label: "Back to pages", onClick: () => setStep('workspace') }}
          filename={result.filename}
          meta={`${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(result.size)}`}
          accentColor={CATEGORY_THEMES.PDF}
          chainActions={buildPdfChainActions('reorder-pdf', result.blob, result.filename, navigate)}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
        />
      )}

      <ConfirmLeaveModal
        opened={isLeaveConfirmOpen}
        onCancel={handleLeaveCancel}
        onConfirm={handleLeaveConfirm}
        title="Discard reorder setup?"
        description="Going back discards your page arrangement."
      />
    </ToolShell>
  );
};

