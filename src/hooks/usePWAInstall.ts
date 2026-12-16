import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let sharedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let sharedIsInstalled = false;
let listenersInitialized = false;
const subscribers = new Set<() => void>();

export function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone ===
      true
  );
}

export function detectIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  const isAppleTouchMac =
    ua.includes('macintosh') &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1;
  return /iphone|ipad|ipod/.test(ua) || isAppleTouchMac;
}

export function detectAndroid(): boolean {
  if (typeof window === 'undefined') return false;
  return /android/.test(window.navigator.userAgent.toLowerCase());
}

function notifySubscribers() {
  subscribers.forEach((cb) => cb());
}

export function registerBeforeInstallPromptEvent(e: Event) {
  e.preventDefault();
  sharedDeferredPrompt = e as BeforeInstallPromptEvent;
  notifySubscribers();
}

export function markPwaAppInstalled() {
  sharedIsInstalled = true;
  sharedDeferredPrompt = null;
  notifySubscribers();
}

function ensureGlobalPwaListeners() {
  if (listenersInitialized || typeof window === 'undefined') return;
  listenersInitialized = true;
  sharedIsInstalled = detectStandalone();

  window.addEventListener('beforeinstallprompt', registerBeforeInstallPromptEvent);
  window.addEventListener('appinstalled', markPwaAppInstalled);

  const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
  if (mediaQuery?.addEventListener) {
    mediaQuery.addEventListener('change', (evt) => {
      if (evt.matches) {
        markPwaAppInstalled();
      }
    });
  }
}

ensureGlobalPwaListeners();

export function usePWAInstall() {
  ensureGlobalPwaListeners();

  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(() => sharedDeferredPrompt);
  const [isInstalled, setIsInstalled] = useState<boolean>(
    () => sharedIsInstalled || detectStandalone(),
  );
  const [isIOS] = useState<boolean>(() => detectIOS());
  const [isAndroid] = useState<boolean>(() => detectAndroid());

  useEffect(() => {
    const sync = () => {
      setDeferredPrompt(sharedDeferredPrompt);
      setIsInstalled(sharedIsInstalled || detectStandalone());
    };
    subscribers.add(sync);
    sync();
    return () => {
      subscribers.delete(sync);
    };
  }, []);

  const install = async () => {
    const target = sharedDeferredPrompt || deferredPrompt;
    if (!target) return false;
    await target.prompt();
    const { outcome } = await target.userChoice;
    if (outcome === 'accepted') {
      markPwaAppInstalled();
      return true;
    }
    return false;
  };

  return {
    deferredPrompt,
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    isAndroid,
    install,
  };
}
