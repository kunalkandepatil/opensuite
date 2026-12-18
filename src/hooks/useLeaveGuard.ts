import { useEffect, useState, useCallback, useRef } from 'react';
import { useBlocker } from 'react-router-dom';

/**
 * Guards both in-app route navigation and browser reloads/tab close while `when` is true,
 * and unifies route-change confirmation with manual leave prompts (such as "Back to Upload").
 */
export function useLeaveGuard(when: boolean, onManualConfirm: () => void) {
  const [manualOpen, setManualOpen] = useState(false);
  const onManualConfirmRef = useRef(onManualConfirm);
  onManualConfirmRef.current = onManualConfirm;

  const blocker = useBlocker(
    useCallback(
      ({ currentLocation, nextLocation }: { currentLocation: { pathname: string }; nextLocation: { pathname: string } }) =>
        when && currentLocation.pathname !== nextLocation.pathname,
      [when]
    )
  );

  // Release any active router blocker or manual modal if the guarded state ends externally.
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

