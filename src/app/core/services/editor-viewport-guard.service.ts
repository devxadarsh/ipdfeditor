import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { isTouchZoomProneDevice } from '../utilities/ios-text-zoom-guard.util';

const LOCKED_EDITOR_VIEWPORT =
  'width=device-width, initial-scale=1.0, maximum-scale=1.0, viewport-fit=cover';

/**
 * Locks the browser's visual viewport at 1x on mobile/tablet touch devices
 * (Android & iOS) while the PDF editor is active, preventing browser double-tap
 * or input-focus zoom from hiding toolbars and getting stuck.
 *
 * The PDF document itself remains fully zoomable via the editor's built-in
 * two-finger pinch gesture and +/- zoom controls. Desktop devices are untouched,
 * and the original viewport meta tag is restored when leaving the editor.
 */
@Injectable({ providedIn: 'root' })
export class EditorViewportGuardService {
  private readonly document = inject(DOCUMENT);

  private activeCount = 0;
  private originalViewportContent: string | null = null;

  acquire(): () => void {
    const win = this.document.defaultView;
    if (!isTouchZoomProneDevice(win)) {
      return () => undefined;
    }

    const meta = this.getViewportMeta();
    if (!meta) {
      return () => undefined;
    }

    if (this.activeCount === 0) {
      this.originalViewportContent = meta.getAttribute('content');
      meta.setAttribute('content', LOCKED_EDITOR_VIEWPORT);
    }
    this.activeCount += 1;

    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.activeCount = Math.max(0, this.activeCount - 1);
      if (this.activeCount === 0) {
        const currentMeta = this.getViewportMeta();
        if (currentMeta) {
          if (this.originalViewportContent !== null) {
            currentMeta.setAttribute('content', this.originalViewportContent);
          } else {
            currentMeta.removeAttribute('content');
          }
        }
        this.originalViewportContent = null;
      }
    };
  }

  private getViewportMeta(): HTMLMetaElement | null {
    return this.document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  }
}
