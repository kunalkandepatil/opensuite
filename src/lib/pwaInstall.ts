import { useEffect, useState, useCallback } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedState = false;
const installedKey = 'opensuite:pwa-installed';

function setInstalled(value: boolean) {
  installedState = value;
  try {
    if (value) localStorage.setItem(installedKey, '1');
    else localStorage.removeItem(installedKey);
  } catch {
    // Installation status still works for this session when storage is blocked.
  }
}

let initialized = false;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((cb) => cb());
}

function checkStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    nav.standalone === true
  );
}

export function detectIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1)
  );
}

/**
 * Registers the service worker and captures browser install prompt events globally
 * so install controls work from any route (including Settings).
 */
export function initPwaInstall(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (checkStandalone()) setInstalled(true);
  else {
    try {
      installedState = localStorage.getItem(installedKey) === '1';
    } catch {
      installedState = false;
    }
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    if (checkStandalone()) return;
    setInstalled(false);
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    setInstalled(true);
    notify();
  });

  const mediaQuery = window.matchMedia('(display-mode: standalone)');
  mediaQuery.addEventListener?.('change', () => {
    if (!checkStandalone()) return;
    deferredPrompt = null;
    setInstalled(true);
    notify();
  });

  window.addEventListener('storage', (event) => {
    if (event.key !== installedKey || checkStandalone()) return;
    installedState = event.newValue === '1';
    if (installedState) deferredPrompt = null;
    notify();
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.warn('Service worker registration skipped:', err);
      });
    });
  }
}

export function usePwaInstall() {
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    initPwaInstall();
    const update = () => forceUpdate((n) => n + 1);
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);

  const triggerInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPrompt || installedState) return 'unavailable';
    const promptEvent = deferredPrompt;
    deferredPrompt = null;
    notify();
    try {
      await promptEvent.prompt();
      return (await promptEvent.userChoice).outcome;
    } catch {
      return 'unavailable';
    }
  }, []);

  return {
    isInstalled: installedState,
    canPromptInstall: deferredPrompt !== null,
    isIOS: detectIOS(),
    triggerInstall,
  };
}

