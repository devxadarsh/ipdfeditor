import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { EditorViewportGuardService } from './editor-viewport-guard.service';

function createMockDocument(
  initialViewport: string,
  coarsePointer: boolean,
): { doc: Document; meta: HTMLMetaElement } {
  const doc = document.implementation.createHTMLDocument('test');
  const meta = doc.createElement('meta');
  meta.setAttribute('name', 'viewport');
  meta.setAttribute('content', initialViewport);
  doc.head.appendChild(meta);

  const mockWin = {
    matchMedia: (q: string) => ({
      matches: coarsePointer && (q === '(pointer: coarse)' || q === '(hover: none)'),
    }),
    navigator: { maxTouchPoints: coarsePointer ? 5 : 0 },
  };

  Object.defineProperty(doc, 'defaultView', {
    value: mockWin,
    configurable: true,
  });

  return { doc, meta };
}

describe('EditorViewportGuardService', () => {
  const ORIGINAL = 'width=device-width, initial-scale=1.0, viewport-fit=cover';

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('locks maximum-scale=1.0 on mobile touch devices and restores original content on release', () => {
    const { doc, meta } = createMockDocument(ORIGINAL, true);
    TestBed.configureTestingModule({
      providers: [{ provide: DOCUMENT, useValue: doc }],
    });

    const service = TestBed.inject(EditorViewportGuardService);
    const release = service.acquire();

    expect(meta.getAttribute('content')).toContain('maximum-scale=1.0');
    expect(meta.getAttribute('content')).toContain('viewport-fit=cover');

    release();
    expect(meta.getAttribute('content')).toBe(ORIGINAL);
  });

  it('does not modify the viewport meta tag on desktop devices', () => {
    const { doc, meta } = createMockDocument(ORIGINAL, false);
    TestBed.configureTestingModule({
      providers: [{ provide: DOCUMENT, useValue: doc }],
    });

    const service = TestBed.inject(EditorViewportGuardService);
    const release = service.acquire();

    expect(meta.getAttribute('content')).toBe(ORIGINAL);
    release();
    expect(meta.getAttribute('content')).toBe(ORIGINAL);
  });

  it('handles nested acquire/release calls and idempotent releases safely', () => {
    const { doc, meta } = createMockDocument(ORIGINAL, true);
    TestBed.configureTestingModule({
      providers: [{ provide: DOCUMENT, useValue: doc }],
    });

    const service = TestBed.inject(EditorViewportGuardService);
    const releaseA = service.acquire();
    const releaseB = service.acquire();

    expect(meta.getAttribute('content')).toContain('maximum-scale=1.0');

    releaseA();
    releaseA(); // idempotent
    expect(meta.getAttribute('content')).toContain('maximum-scale=1.0');

    releaseB();
    expect(meta.getAttribute('content')).toBe(ORIGINAL);
  });
});
