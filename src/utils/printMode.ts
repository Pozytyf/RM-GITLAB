export type ScopedPrintMode = 'receipt' | 'qr-chevalet-a6';

export function triggerScopedPrint(
  mode: ScopedPrintMode,
  options?: { a6PageSize?: boolean },
): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const existingStyle = document.head.querySelector('style[data-print-page="a6"]');
  if (existingStyle) existingStyle.remove();

  let injectedStyle: HTMLStyleElement | null = null;
  if (options?.a6PageSize) {
    injectedStyle = document.createElement('style');
    injectedStyle.setAttribute('data-print-page', 'a6');
    injectedStyle.textContent = '@page { size: 105mm 148mm; margin: 0; }';
    document.head.appendChild(injectedStyle);
  }

  document.body.dataset.printMode = mode;

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    delete document.body.dataset.printMode;
    if (injectedStyle && injectedStyle.parentNode) {
      injectedStyle.parentNode.removeChild(injectedStyle);
    }
    window.removeEventListener('afterprint', cleanup);
  };

  window.addEventListener('afterprint', cleanup, { once: true });
  window.setTimeout(cleanup, 5000);
  window.print();
}
