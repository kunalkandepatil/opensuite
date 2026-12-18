import { useTopLoader } from '../../components/TopLoader';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { Button } from '@unbrn/ui/Button';
import { BottomSheet } from '../../components/BottomSheet';

interface WorkspaceLayoutProps {
  /** Desktop sidebar header element (usually WorkspaceSidebarHeader). */
  sidebarHeader: React.ReactNode;
  /** Mobile sheet header element (usually WorkspaceSheetHeader). */
  sheetHeader: React.ReactNode;
  /** Options content rendered in the desktop sidebar. */
  options: React.ReactNode;
  /** Mobile-specific options content; defaults to `options` when omitted. */
  mobileOptions?: React.ReactNode;
  actionLabel: React.ReactNode;
  onAction: () => void;
  actionDisabled?: boolean;
  actionLoading?: boolean;
  actionAccentColor: string;
  /** Optional icon for the action button (none by default). */
  actionIcon?: React.ReactNode;
  /** Optional content rendered under the action button in both footers (e.g. an error alert). */
  footerExtra?: React.ReactNode;
  actionButtonStyle?: React.CSSProperties;
  mobileActionButtonStyle?: React.CSSProperties;
  mobileFooterStyle?: React.CSSProperties;
  showMobileOptions: boolean;
  onShowMobileOptions: () => void;
  onCloseMobileOptions: () => void;
  /** Extra classes for the workspace container (e.g. PdfViewer-based tools). */
  containerClassName?: string;
  /** Extra classes for the main area (e.g. PdfViewer-based tools). */
  mainClassName?: string;
  /** Render children directly without a `<main>` wrapper (PdfViewer renders its own). */
  hideMainWrapper?: boolean;
  children: React.ReactNode;
}

/**
 * Standard tool workspace: options sidebar on desktop, the same options in a
 * bottom sheet on mobile, the floating options button beside the bottom nav,
 * and matching primary action buttons in both footers. The options node is
 * rendered once — BottomSheet unmounts its children while closed, so sharing
 * the node costs no extra DOM work on desktop.
 */
export const WorkspaceLayout: React.FC<WorkspaceLayoutProps> = ({
  sidebarHeader,
  sheetHeader,
  options,
  mobileOptions,
  actionLabel,
  onAction,
  actionDisabled,
  actionLoading,
  actionAccentColor,
  actionIcon,
  footerExtra,
  actionButtonStyle,
  mobileActionButtonStyle,
  mobileFooterStyle,
  showMobileOptions,
  onShowMobileOptions,
  onCloseMobileOptions,
  containerClassName = 'workspace-container',
  mainClassName = 'workspace-main',
  hideMainWrapper,
  children,
}) => {
  useTopLoader(!!actionLoading);
  const [floatingNavSlot, setFloatingNavSlot] = useState<HTMLElement | null>(() =>
    typeof document !== 'undefined' ? document.getElementById('floating-nav-extra-slot') : null
  );

  useEffect(() => {
    if (!floatingNavSlot) {
      setFloatingNavSlot(document.getElementById('floating-nav-extra-slot'));
    }
  }, [floatingNavSlot]);

  const sidebarBodyRef = useRef<HTMLDivElement | null>(null);
  const [canScrollDown, setCanScrollDown] = useState(false);

  const updateScrollState = () => {
    const el = sidebarBodyRef.current;
    if (!el) return;
    setCanScrollDown(el.scrollTop + el.clientHeight < el.scrollHeight - 4);
  };

  // Re-measure after every render so content changes show/hide the indicator.
  useEffect(updateScrollState);

  useEffect(() => {
    window.addEventListener('resize', updateScrollState);
    return () => window.removeEventListener('resize', updateScrollState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scrollOptionsDown = () => {
    const el = sidebarBodyRef.current;
    if (!el) return;
    const reduced = document.documentElement.classList.contains('reduce-motion');
    el.scrollBy({ top: el.clientHeight * 0.8, behavior: reduced ? 'auto' : 'smooth' });
  };

  const handleMobileAction = () => {
    onCloseMobileOptions();
    onAction();
  };

  return (
    <>
      <div className={containerClassName}>
        <aside className="workspace-sidebar">
          {sidebarHeader}

          <div className="workspace-sidebar-body-wrap">
            <div
              ref={sidebarBodyRef}
              className="workspace-sidebar-body"
              onScroll={updateScrollState}
            >
              {options}
            </div>
            <div
              className={`workspace-sidebar-scroll-fade${canScrollDown ? ' is-visible' : ''}`}
              aria-hidden="true"
            />
            <button
              type="button"
              className={`workspace-sidebar-scroll-arrow${canScrollDown ? ' is-visible' : ''}`}
              onClick={scrollOptionsDown}
              aria-label="Scroll options down"
              tabIndex={canScrollDown ? 0 : -1}
            >
              <ChevronDown style={{ width: 16, height: 16 }} />
            </button>
          </div>

          <div className="workspace-sidebar-footer">
            <Button
              variant="filled"
              accentColor={actionAccentColor}
              fullWidth
              size={3}
              onClick={onAction}
              disabled={actionDisabled}
              loading={actionLoading}
              icon={!actionLoading ? actionIcon : undefined}
              style={{ height: 48, borderRadius: 14, fontSize: 15, ...actionButtonStyle }}
            >
              {actionLabel}
            </Button>
            {footerExtra}
          </div>
        </aside>

        {hideMainWrapper ? children : <main className={mainClassName}>{children}</main>}

        <BottomSheet isOpen={showMobileOptions} onClose={onCloseMobileOptions}>
          {sheetHeader}

          <div className="mobile-sheet-body" style={{ '--category-accent': actionAccentColor } as React.CSSProperties}>{mobileOptions ?? options}</div>

          <div className="mobile-sheet-footer" style={mobileFooterStyle}>
            <Button
              variant="filled"
              accentColor={actionAccentColor}
              fullWidth
              size={3}
              onClick={handleMobileAction}
              disabled={actionDisabled}
              loading={actionLoading}
              icon={!actionLoading ? actionIcon : undefined}
              style={mobileActionButtonStyle ?? actionButtonStyle}
            >
              {actionLabel}
            </Button>
            {footerExtra}
          </div>
        </BottomSheet>
      </div>

      {floatingNavSlot && createPortal(
        <button
          type="button"
          onClick={onShowMobileOptions}
          className={`mobile-options-circle-btn ${showMobileOptions ? 'active' : ''}`}
          title="Options"
          aria-label="Options"
        >
          <SlidersHorizontal style={{ width: 22, height: 22 }} />
        </button>,
        floatingNavSlot
      )}
    </>
  );
};
