import { useLayoutEffect } from 'react';

const pending = new Set<symbol>();
let finishTimer: number | undefined;

// The initial bar lives outside React so it also covers the first bundle load.
export function beginLoading() {
  const bar = document.getElementById('top-loader');
  const task = Symbol();
  pending.add(task);
  window.clearTimeout(finishTimer);
  if (bar) bar.dataset.phase = 'loading';

  return () => {
    if (!pending.delete(task) || pending.size) return;
    // Keep fast transitions visible and bridge consecutive loading phases.
    finishTimer = window.setTimeout(() => {
      if (bar) bar.dataset.phase = 'finishing';
    }, 120);
  };
}

export function useTopLoader(active: boolean) {
  useLayoutEffect(() => active ? beginLoading() : undefined, [active]);
}

export function NavigationProgress({ locationKey, accent }: { locationKey: string; accent?: string }) {
  useLayoutEffect(() => {
    const bar = document.getElementById('top-loader');
    if (!bar) return;
    bar.hidden = locationKey === '/' || locationKey.startsWith('/?');
    if (bar.hidden) return;
    bar.style.setProperty('--loader-accent', accent ?? '');
    const done = beginLoading();
    done();
  }, [locationKey, accent]);
  return null;
}

export function LoadingStatus({ label }: { label: string }) {
  useTopLoader(true);
  return <span className="loading-status" role="status">{label}</span>;
}
