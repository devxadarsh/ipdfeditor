import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';

interface NavigatorWithStandalone extends Navigator {
  readonly standalone?: boolean;
}

const STANDALONE_MEDIA_QUERY =
  '(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)';
const DISPLAY_MODE_ATTR = 'data-display-mode';

/**
 * Detects whether the app is running in installed PWA standalone mode
 * (via CSS `display-mode: standalone` or iOS Safari's `navigator.standalone`)
 * and mirrors that state onto `<html>` as `data-display-mode="standalone"`.
 */
@Injectable({ providedIn: 'root' })
export class PwaDisplayService {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  private readonly _isStandalone = signal<boolean>(false);
  readonly isStandalone = this._isStandalone.asReadonly();

  constructor() {
    const win = this.document.defaultView;
    const mediaQuery = win?.matchMedia?.(STANDALONE_MEDIA_QUERY) ?? null;

    const update = (): void => {
      const standalone = this.detectStandalone(win, mediaQuery);
      this._isStandalone.set(standalone);
      this.applyAttribute(standalone);
    };

    update();

    if (mediaQuery) {
      const onChange = (): void => update();
      if (typeof mediaQuery.addEventListener === 'function') {
        mediaQuery.addEventListener('change', onChange);
        this.destroyRef.onDestroy(() => {
          mediaQuery.removeEventListener('change', onChange);
        });
      } else if (typeof mediaQuery.addListener === 'function') {
        mediaQuery.addListener(onChange);
        this.destroyRef.onDestroy(() => {
          mediaQuery.removeListener(onChange);
        });
      }
    }
  }

  private detectStandalone(
    win: (Window & typeof globalThis) | null,
    mediaQuery: MediaQueryList | null,
  ): boolean {
    if (!win) {
      return false;
    }
    const iosStandalone =
      (win.navigator as NavigatorWithStandalone | undefined)?.standalone === true;
    return Boolean(mediaQuery?.matches) || iosStandalone;
  }

  private applyAttribute(standalone: boolean): void {
    const root = this.document.documentElement;
    if (!root) {
      return;
    }
    if (standalone) {
      root.setAttribute(DISPLAY_MODE_ATTR, 'standalone');
    } else {
      root.removeAttribute(DISPLAY_MODE_ATTR);
    }
  }
}
