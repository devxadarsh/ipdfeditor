import { TestBed } from '@angular/core/testing';
import { PdfTextEditService } from './pdf-text-edit.service';
import type {
  PdfNativeTextApplyResult,
  PdfNativeTextEdit,
  PdfNativeTextOpenResult,
  PdfTextEditWorkerApi,
} from './pdfium-text-edit.types';

describe('PdfTextEditService progress reporting', () => {
  let service: PdfTextEditService;
  let fakeApi: jasmine.SpyObj<PdfTextEditWorkerApi>;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(PdfTextEditService);
    fakeApi = jasmine.createSpyObj<PdfTextEditWorkerApi>('PdfTextEditWorkerApi', [
      'open',
      'listFonts',
      'readFontProgram',
      'extractPage',
      'applyEdits',
      'save',
      'renderPage',
      'reset',
    ]);
    // Inject fake worker API directly so tests stay deterministic without WASM.
    (service as unknown as { api: PdfTextEditWorkerApi }).api = fakeApi;
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('reports clamped progress percentages during ensureOpen and resets after completion', async () => {
    const observed: number[] = [];
    fakeApi.open.and.callFake(
      async (
        _bytes: ArrayBuffer,
        _wasmUrl: string,
        onProgress?: (percent: number) => void,
      ): Promise<PdfNativeTextOpenResult> => {
        onProgress?.(12.4);
        observed.push(service.progress());
        onProgress?.(67.8);
        observed.push(service.progress());
        onProgress?.(140);
        observed.push(service.progress());
        return { pageCount: 1, encrypted: false, warnings: [] };
      },
    );

    const bytes = new Uint8Array([37, 80, 68, 70]).buffer;
    await service.ensureOpen(bytes);

    expect(observed).toEqual([12, 68, 100]);
    expect(service.loading()).toBeFalse();
    expect(service.progress()).toBe(0);
    expect(service.status()).toBe('ready');
  });

  it('reports stage progress during applyEdits and resets after saving', async () => {
    fakeApi.open.and.resolveTo({ pageCount: 1, encrypted: false, warnings: [] });
    const bytes = new Uint8Array([37, 80, 68, 70]).buffer;
    await service.ensureOpen(bytes);

    const stages: number[] = [];
    fakeApi.applyEdits.and.callFake(async (): Promise<PdfNativeTextApplyResult> => {
      stages.push(service.progress());
      return { applied: 1, removed: 0, substitutedFonts: 0, warnings: [], outcomes: [] };
    });
    fakeApi.save.and.callFake(async (): Promise<ArrayBuffer> => {
      stages.push(service.progress());
      return new Uint8Array([37, 80, 68, 70, 45]).buffer;
    });

    const edit: PdfNativeTextEdit = {
      objectIndices: [0],
      text: 'Updated',
      fontSize: 12,
    };
    await service.applyEdits(0, [edit]);

    expect(stages).toEqual([15, 60]);
    expect(service.applying()).toBeFalse();
    expect(service.progress()).toBe(0);
  });
});
