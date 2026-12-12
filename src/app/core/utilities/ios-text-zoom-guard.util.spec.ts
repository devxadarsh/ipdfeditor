import {
  MIN_IOS_NO_ZOOM_FONT_PX,
  computeNoZoomTextareaMetrics,
  isTouchZoomProneDevice,
} from './ios-text-zoom-guard.util';

describe('ios-text-zoom-guard.util', () => {
  describe('computeNoZoomTextareaMetrics', () => {
    it('leaves metrics unscaled when guard is disabled', () => {
      const m = computeNoZoomTextareaMetrics(10, 14, 0.5, false);
      expect(m).toEqual({
        fontSizePx: 10,
        scale: 1,
        widthPercent: 100,
        heightPercent: 100,
        lineHeightPx: 14,
        strokePx: 0.5,
        scaled: false,
      });
    });

    it('leaves metrics unscaled when font size is already >= 16px', () => {
      const m = computeNoZoomTextareaMetrics(18, 22, 1, true);
      expect(m.scaled).toBeFalse();
      expect(m.fontSizePx).toBe(18);
      expect(m.scale).toBe(1);
      expect(m.widthPercent).toBe(100);
      expect(m.heightPercent).toBe(100);
      expect(m.lineHeightPx).toBe(22);
      expect(m.strokePx).toBe(1);
    });

    it('raises font size to 16px and scales down proportionally when < 16px on touch devices', () => {
      const m = computeNoZoomTextareaMetrics(8, 12, 0.5, true);
      expect(m.scaled).toBeTrue();
      expect(m.fontSizePx).toBe(MIN_IOS_NO_ZOOM_FONT_PX);
      expect(m.scale).toBeCloseTo(0.5, 5);
      expect(m.widthPercent).toBeCloseTo(200, 5);
      expect(m.heightPercent).toBeCloseTo(200, 5);
      expect(m.lineHeightPx).toBeCloseTo(24, 5);
      expect(m.strokePx).toBeCloseTo(1, 5);
      // Visual rendered size equals original 8px
      expect(m.fontSizePx * m.scale).toBeCloseTo(8, 5);
    });

    it('preserves null lineHeightPx when scaled', () => {
      const m = computeNoZoomTextareaMetrics(12, null, 0, true);
      expect(m.scaled).toBeTrue();
      expect(m.lineHeightPx).toBeNull();
    });

    it('clamps non-positive font sizes safely to 1px before scaling', () => {
      const m = computeNoZoomTextareaMetrics(0, null, 0, true);
      expect(m.scaled).toBeTrue();
      expect(m.fontSizePx).toBe(16);
      expect(m.scale).toBeCloseTo(1 / 16, 5);
    });
  });

  describe('isTouchZoomProneDevice', () => {
    it('returns true when primary pointer is coarse (Android/iOS phones and tablets)', () => {
      const fakeWin = {
        matchMedia: (q: string) => ({ matches: q === '(pointer: coarse)' }),
        navigator: { maxTouchPoints: 5 },
      } as unknown as Window & typeof globalThis;
      expect(isTouchZoomProneDevice(fakeWin)).toBeTrue();
    });

    it('returns true when hover is none and touch points exist', () => {
      const fakeWin = {
        matchMedia: (q: string) => ({ matches: q === '(hover: none)' }),
        navigator: { maxTouchPoints: 5 },
      } as unknown as Window & typeof globalThis;
      expect(isTouchZoomProneDevice(fakeWin)).toBeTrue();
    });

    it('returns false on desktop touchscreen laptops with fine pointer and hover', () => {
      const fakeWin = {
        matchMedia: () => ({ matches: false }),
        navigator: { maxTouchPoints: 10 },
      } as unknown as Window & typeof globalThis;
      expect(isTouchZoomProneDevice(fakeWin)).toBeFalse();
    });

    it('returns false on non-touch desktop environments', () => {
      const fakeWin = {
        matchMedia: () => ({ matches: false }),
        navigator: { maxTouchPoints: 0 },
      } as unknown as Window & typeof globalThis;
      expect(isTouchZoomProneDevice(fakeWin)).toBeFalse();
    });
  });
});
