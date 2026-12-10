import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PDFDocument, degrees } from 'pdf-lib';
import { CropComponent } from './crop.component';
import { PdfWorkerService } from '../../core/services/worker/pdf-worker.service';
import { PdfRenderService } from '../../core/services/pdf/pdf-render.service';
import { ToastService } from '../../core/services/toast.service';
import { DownloadService } from '../../core/services/download/download.service';
import { DialogService } from '../../core/services/dialog.service';
import { LoadedFile } from '../../core/models/file.models';

describe('CropComponent', () => {
  let component: CropComponent;
  let fixture: ComponentFixture<CropComponent>;
  let workerSpy: jasmine.SpyObj<PdfWorkerService>;
  let toastSpy: jasmine.SpyObj<ToastService>;
  let downloadSpy: jasmine.SpyObj<DownloadService>;
  let dialogSpy: jasmine.SpyObj<DialogService>;
  let renderSpy: jasmine.SpyObj<PdfRenderService>;

  beforeEach(async () => {
    workerSpy = jasmine.createSpyObj('PdfWorkerService', ['cropMargins']);
    toastSpy = jasmine.createSpyObj('ToastService', ['info', 'success', 'warning', 'error']);
    downloadSpy = jasmine.createSpyObj('DownloadService', ['download']);
    dialogSpy = jasmine.createSpyObj('DialogService', ['confirm']);
    dialogSpy.confirm.and.callFake(async (cfg) => ({
      confirmed: true,
      value: cfg.initialValue ?? 'cropped.pdf',
    }));
    renderSpy = jasmine.createSpyObj('PdfRenderService', [
      'waitUntilReady',
      'renderPage',
      'getPageSize',
    ]);
    renderSpy.waitUntilReady.and.resolveTo();
    renderSpy.getPageSize.and.resolveTo({ width: 500, height: 700 });
    renderSpy.renderPage.and.callFake(async () => {
      const c = document.createElement('canvas');
      c.width = 300;
      c.height = 420;
      return c;
    });

    await TestBed.configureTestingModule({
      imports: [CropComponent],
      providers: [
        provideRouter([]),
        { provide: PdfWorkerService, useValue: workerSpy },
        { provide: PdfRenderService, useValue: renderSpy },
        { provide: ToastService, useValue: toastSpy },
        { provide: DownloadService, useValue: downloadSpy },
        { provide: DialogService, useValue: dialogSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CropComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  async function loadedMixedPdf(): Promise<LoadedFile> {
    const doc = await PDFDocument.create();
    doc.addPage([500, 700]);
    const p2 = doc.addPage([200, 600]);
    p2.setRotation(degrees(90)); // visual 600 x 200
    const bytes = await doc.save();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return {
      file: new File([buffer], 'mixed.pdf', { type: 'application/pdf' }),
      name: 'mixed.pdf',
      sizeBytes: buffer.byteLength,
      data: buffer,
      loadedAt: Date.now(),
    };
  }

  it('records visual page sizes for mixed/rotated pages and rejects excessive margins per page', async () => {
    await component.onFileLoaded([await loadedMixedPdf()]);
    expect(component.pageCount()).toBe(2);
    expect(component.pageSizes()[1]).toEqual({ width: 600, height: 200 });

    // Page 2 visual height is 200; top+bottom = 190 leaves only 10pt (<= 20)
    component.top.set(100);
    component.bottom.set(90);
    await component.apply();
    expect(toastSpy.warning).toHaveBeenCalled();
    expect(workerSpy.cropMargins).not.toHaveBeenCalled();
  });

  it('calls worker.cropMargins with user margins and downloads result', async () => {
    workerSpy.cropMargins.and.resolveTo(new Uint8Array([1, 2, 3]));
    await component.onFileLoaded([await loadedMixedPdf()]);
    component.setUniform(18);
    await component.apply();

    expect(workerSpy.cropMargins).toHaveBeenCalledWith(
      jasmine.any(Uint8Array),
      { top: 18, right: 18, bottom: 18, left: 18 },
      null,
    );
    expect(downloadSpy.download).toHaveBeenCalled();
    expect(toastSpy.success).toHaveBeenCalled();
  });

  it('tracks live preview kept dimensions and page range', async () => {
    await component.onFileLoaded([await loadedMixedPdf()]);
    fixture.detectChanges();

    component.setUniform(20);
    expect(component.cropStatusText()).toContain('460 × 660 pt');

    component.range.set('2');
    expect(component.previewPageIncluded()).toBeFalse();
    expect(component.firstMatchingPage()).toBe(2);
    component.preview()!.jumpToPage(2);
    expect(component.cropStatusText()).toContain('560 × 160 pt');
  });

  it('aborts download when export confirmation is cancelled', async () => {
    workerSpy.cropMargins.and.resolveTo(new Uint8Array([1, 2, 3]));
    await component.onFileLoaded([await loadedMixedPdf()]);
    dialogSpy.confirm.and.resolveTo({ confirmed: false, value: '' });
    await component.apply();
    expect(dialogSpy.confirm).toHaveBeenCalled();
    expect(downloadSpy.download).not.toHaveBeenCalled();
  });
});
