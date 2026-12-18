import React, { useRef, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';

interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({ isOpen, onClose, children }) => {
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [animatingIn, setAnimatingIn] = useState(true);

  const startYRef = useRef(0);
  const currentYRef = useRef(0);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      setDragY(0);
      setIsDragging(false);
      setIsClosing(false);
      setAnimatingIn(true);

      const openedPath = window.location.pathname;
      const scrollY = window.scrollY;
      const originalBodyOverflow = document.body.style.overflow;
      const originalHtmlOverflow = document.documentElement.style.overflow;
      const originalBodyPosition = document.body.style.position;
      const originalBodyTop = document.body.style.top;
      const originalBodyWidth = document.body.style.width;

      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
      document.body.style.position = 'fixed';
      document.body.style.top = `-${scrollY}px`;
      document.body.style.width = '100%';

      const timer = setTimeout(() => {
        setAnimatingIn(false);
      }, 320);

      return () => {
        clearTimeout(timer);
        document.body.style.overflow = originalBodyOverflow;
        document.documentElement.style.overflow = originalHtmlOverflow;
        document.body.style.position = originalBodyPosition;
        document.body.style.top = originalBodyTop;
        document.body.style.width = originalBodyWidth;
        if (window.location.pathname === openedPath) {
          window.scrollTo(0, scrollY);
        }
      };
    }
  }, [isOpen]);

  // Window-level touch/mouse listeners so drag doesn't drop when cursor/touch leaves the handle
  useEffect(() => {
    if (!isDragging) return;

    const onPointerMove = (e: TouchEvent | MouseEvent) => {
      const clientY = 'touches' in e ? e.touches[0].clientY : (e as MouseEvent).clientY;
      const delta = clientY - startYRef.current;
      currentYRef.current = clientY;
      if (delta > 0) {
        setDragY(delta);
      } else {
        setDragY(delta * 0.15); // soft resistance upward
      }
    };

    const onPointerUp = () => {
      setIsDragging(false);
      const delta = currentYRef.current - startYRef.current;
      if (delta > 75) {
        setIsClosing(true);
        if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = window.setTimeout(() => {
          closeTimerRef.current = null;
          onClose();
          setIsClosing(false);
          setDragY(0);
        }, 220);
      } else {
        setDragY(0);
      }
    };

    window.addEventListener('touchmove', onPointerMove, { passive: true });
    window.addEventListener('touchend', onPointerUp);
    window.addEventListener('mousemove', onPointerMove);
    window.addEventListener('mouseup', onPointerUp);

    return () => {
      window.removeEventListener('touchmove', onPointerMove);
      window.removeEventListener('touchend', onPointerUp);
      window.removeEventListener('mousemove', onPointerMove);
      window.removeEventListener('mouseup', onPointerUp);
    };
  }, [isDragging, onClose]);

  if (!isOpen) return null;

  const handlePointerDown = (e: React.TouchEvent | React.MouseEvent) => {
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    startYRef.current = clientY;
    currentYRef.current = clientY;
    setIsDragging(true);
  };

  const handleDirectClose = () => {
    setIsClosing(true);
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      onClose();
      setIsClosing(false);
      setDragY(0);
    }, 220);
  };

  let transformStyle: string | undefined = undefined;
  if (isClosing) {
    transformStyle = 'translate3d(0, 100%, 0)';
  } else if (!animatingIn) {
    transformStyle = `translate3d(0, ${Math.max(0, dragY)}px, 0)`;
  }

  const sheetContent = (
    <div
      className={`mobile-sheet-backdrop ${isClosing ? 'mobile-sheet-closing-backdrop' : ''}`}
      onClick={handleDirectClose}
    >
      <div
        className={`mobile-sheet-content ${isClosing ? 'mobile-sheet-closing-content' : ''}`}
        style={{
          animation: animatingIn ? undefined : 'none',
          transform: transformStyle,
          transition: isDragging ? 'none' : 'transform 0.22s cubic-bezier(0.16, 1, 0.3, 1)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          onTouchStart={handlePointerDown}
          onMouseDown={handlePointerDown}
          style={{
            cursor: 'grab',
            touchAction: 'none',
            padding: '4px 0 16px',
            margin: '-4px -16px 0',
            userSelect: 'none',
            display: 'flex',
            justifyContent: 'center',
          }}
        >
          <div className="mobile-sheet-handle" style={{ margin: 0 }} />
        </div>

        {children}
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(sheetContent, document.body);
  }

  return sheetContent;
};
