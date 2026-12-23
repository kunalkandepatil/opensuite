import { useEffect, useState, useCallback, useRef } from 'react';
import { useBlocker, type Location } from 'react-router-dom';

export function useLeaveGuard(when: boolean, onManualConfirm: () => void, allowTransition?: (next: Location) => boolean) {
  const [manualOpen, setManualOpen] = useState(false);
  const onManualConfirmRef = useRef(onManualConfirm);
  onManualConfirmRef.current = onManualConfirm;

  const blocker = useBlocker(
    useCallback(
      ({ currentLocation, nextLocation }: { currentLocation: Location; nextLocation: Location }) =>
        when && currentLocation.pathname !== nextLocation.pathname && !allowTransition?.(nextLocation),
      [when, allowTransition]
    )
  );

  useEffect(() => {
    if (!when) {
      setManualOpen(false);
      if (blocker.state === 'blocked') {
        blocker.reset();
      }
    }
  }, [when, blocker]);

  useEffect(() => {
    if (!when) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [when]);

  const isLeaveConfirmOpen = manualOpen || blocker.state === 'blocked';

  const openLeaveConfirm = useCallback(() => {
    setManualOpen(true);
  }, []);

  const handleLeaveCancel = useCallback(() => {
    setManualOpen(false);
    if (blocker.state === 'blocked') {
      blocker.reset();
    }
  }, [blocker]);

  const handleLeaveConfirm = useCallback(() => {
    setManualOpen(false);
    if (blocker.state === 'blocked') {
      blocker.proceed();
      return;
    }
    onManualConfirmRef.current();
  }, [blocker]);

  return {
    isLeaveConfirmOpen,
    openLeaveConfirm,
    handleLeaveCancel,
    handleLeaveConfirm,
  };
}

