import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { PwaDisplayService } from './pwa-display.service';

interface FakeMediaQueryList {
  matches: boolean;
  addEventListener: jasmine.Spy;
  removeEventListener: jasmine.Spy;
  triggerChange: (matches: boolean) => void;
}

function createFakeMediaQuery(initialMatches: boolean): FakeMediaQueryList {
  const listeners = new Set<() => void>();
  const mql: FakeMediaQueryList = {
    matches: initialMatches,
    addEventListener: jasmine.createSpy('addEventListener').and.callFake(
      (_event: string, cb: () => void) => {
        listeners.add(cb);
      },
    ),
    removeEventListener: jasmine.createSpy('removeEventListener').and.callFake(
      (_event: string, cb: () => void) => {
        listeners.delete(cb);
      },
    ),
    triggerChange(matches: boolean): void {
      mql.matches = matches;
      listeners.forEach((cb) => cb());
    },
  };
  return mql;
}

function createMockDocument(
  mediaQuery: FakeMediaQueryList,
  iosStandalone = false,
): { doc: Document; root: HTMLElement } {
  const root = document.createElement('html');
  const mockWin = {
    matchMedia: jasmine.createSpy('matchMedia').and.returnValue(mediaQuery),
    navigator: { standalone: iosStandalone },
  };
  const doc = {
    documentElement: root,
    defaultView: mockWin,
  } as unknown as Document;
  return { doc, root };
}

describe('PwaDisplayService', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('reports non-standalone in a regular browser tab and omits the html attribute', () => {
    const mql = createFakeMediaQuery(false);
    const { doc, root } = createMockDocument(mql, false);
    root.setAttribute('data-display-mode', 'standalone');

    TestBed.configureTestingModule({
      providers: [{ provide: DOCUMENT, useValue: doc }],
    });

    const service = TestBed.inject(PwaDisplayService);
    expect(service.isStandalone()).toBeFalse();
    expect(root.getAttribute('data-display-mode')).toBeNull();
  });

  it('detects standalone mode via matchMedia and sets data-display-mode="standalone"', () => {
    const mql = createFakeMediaQuery(true);
    const { doc, root } = createMockDocument(mql, false);

    TestBed.configureTestingModule({
      providers: [{ provide: DOCUMENT, useValue: doc }],
    });

    const service = TestBed.inject(PwaDisplayService);
    expect(service.isStandalone()).toBeTrue();
    expect(root.getAttribute('data-display-mode')).toBe('standalone');
  });

  it('detects iOS standalone mode via navigator.standalone even when matchMedia is false', () => {
    const mql = createFakeMediaQuery(false);
    const { doc, root } = createMockDocument(mql, true);

    TestBed.configureTestingModule({
      providers: [{ provide: DOCUMENT, useValue: doc }],
    });

    const service = TestBed.inject(PwaDisplayService);
    expect(service.isStandalone()).toBeTrue();
    expect(root.getAttribute('data-display-mode')).toBe('standalone');
  });

  it('reacts to display-mode changes and cleans up the listener on destroy', () => {
    const mql = createFakeMediaQuery(false);
    const { doc, root } = createMockDocument(mql, false);

    TestBed.configureTestingModule({
      providers: [{ provide: DOCUMENT, useValue: doc }],
    });

    const service = TestBed.inject(PwaDisplayService);
    expect(service.isStandalone()).toBeFalse();

    mql.triggerChange(true);
    expect(service.isStandalone()).toBeTrue();
    expect(root.getAttribute('data-display-mode')).toBe('standalone');

    mql.triggerChange(false);
    expect(service.isStandalone()).toBeFalse();
    expect(root.getAttribute('data-display-mode')).toBeNull();

    TestBed.resetTestingModule();
    expect(mql.removeEventListener).toHaveBeenCalledWith('change', jasmine.any(Function));
  });
});
