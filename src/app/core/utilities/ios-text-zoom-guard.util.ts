/** Minimum CSS font-size (px) that prevents iOS Safari from auto-zooming on input focus. */
export const MIN_IOS_NO_ZOOM_FONT_PX = 16;

export interface NoZoomTextareaMetrics {
  readonly fontSizePx: number;
  readonly scale: number;
  readonly widthPercent: number;
  readonly heightPercent: number;
  readonly lineHeightPx: number | null;
  readonly strokePx: number;
  readonly scaled: boolean;
}

/**
 * Returns true on mobile/tablet touch devices (Android phones/tablets, iPhones,
 * iPads) where focusing a `<textarea>` with `font-size < 16px` or double-tapping
 * can trigger unintended browser viewport zoom, while returning false on desktop
 * devices (including touchscreen laptops with a fine mouse/trackpad).
 */
export function isTouchZoomProneDevice(
  win: (Window & typeof globalThis) | null = typeof window !== 'undefined' ? window : null,
): boolean {
  if (!win) {
    return false;
  }
  const coarsePrimary = Boolean(win.matchMedia?.('(pointer: coarse)')?.matches);
  const hoverNone = Boolean(win.matchMedia?.('(hover: none)')?.matches);
  const touchPoints = (win.navigator?.maxTouchPoints ?? 0) > 0;
  return coarsePrimary || (hoverNone && touchPoints);
}

/**
 * Computes CSS dimensions and `transform: scale(...)` factor so a `<textarea>`
 * keeps an exact visual font size while reporting `font-size: 16px` to iOS WebKit,
 * preventing Safari from auto-zooming the viewport on focus.
 */
export function computeNoZoomTextareaMetrics(
  fontSizePx: number,
  lineHeightPx: number | null,
  strokePx: number,
  enableGuard: boolean,
): NoZoomTextareaMetrics {
  const safeFontSize = Math.max(1, fontSizePx);
  if (!enableGuard || safeFontSize >= MIN_IOS_NO_ZOOM_FONT_PX) {
    return {
      fontSizePx: safeFontSize,
      scale: 1,
      widthPercent: 100,
      heightPercent: 100,
      lineHeightPx,
      strokePx,
      scaled: false,
    };
  }

  const scale = safeFontSize / MIN_IOS_NO_ZOOM_FONT_PX;
  return {
    fontSizePx: MIN_IOS_NO_ZOOM_FONT_PX,
    scale,
    widthPercent: 100 / scale,
    heightPercent: 100 / scale,
    lineHeightPx: lineHeightPx !== null ? lineHeightPx / scale : null,
    strokePx: strokePx / scale,
    scaled: true,
  };
}
