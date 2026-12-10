import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PDFDocument } from 'pdf-lib';
import { RotateComponent } from './rotate.component';
import { PdfWorkerService } from '../../core/services/worker/pdf-worker.service';
import { PdfRenderService } from '../../core/services/pdf/pdf-render.service';
import { DownloadService } from '../../core/services/download/download.service';
import { DialogService } from '../../core/services/dialog.service';
import { ToastService } from '../../core/services/toast.service';
import { LoadedFile } from '../../core/models/file.models';

describe('RotateComponent', () => {
  let component: RotateComponent;
  let fixture: ComponentFixture<RotateComponent>;
  let workerSpy: jasmine.SpyObj<PdfWorkerService>;
  let renderSpy: jasmine.SpyObj<PdfRenderService>;
  let downloadSpy: jasmine.SpyObj<DownloadService>;
  let dialogSpy: jasmine.SpyObj<DialogService>;

  beforeEach(async () => {
    workerSpy = jasmine.createSpyObj('PdfWorkerService', ['rotatePages']);
    workerSpy.rotatePages.and.resolveTo(new Uint8Array([37, 80, 68, 70]));
    downloadSpy = jasmine.createSpyObj('DownloadService', ['download']);
    dialogSpy = jasmine.createSpyObj('DialogService', ['confirm']);
    renderSpy = jasmine.createSpyObj('PdfRenderService', [
      'waitUntilReady',
      'renderPage',
      'getPageSize',
    ]);
    renderSpy.waitUntilReady.and.resolveTo();
    renderSpy.getPageSize.and.resolveTo({ width: 595.28, height: 841.89 });
    renderSpy.renderPage.and.callFake(async () => {
      const c = document.createElement('canvas');
      c.width = 400;
      c.height = 560;
      return c;
    });

    await TestBed.configureTestingModule({
      imports: [RotateComponent],
      providers: [
        provideRouter([]),
        { provide: PdfWorkerService, useValue: workerSpy },
        { provide: PdfRenderService, useValue: renderSpy },
        { provide: DownloadService, useValue: downloadSpy },
        { provide: DialogService, useValue: dialogSpy },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['info', 'success', 'warning', 'error']) },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(RotateComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  async function samplePdf(pages = 3): Promise<LoadedFile> {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i++) {
      doc.addPage([595.28, 841.89]);
    }
    const bytes = await doc.save();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return {
      file: new File([buffer], 'scan.pdf', { type: 'application/pdf' }),
      name: 'scan.pdf',
      sizeBytes: buffer.byteLength,
      data: buffer,
      loadedAt: Date.now(),
    };
  }

  it('updates live preview rotation for all and selected pages', async () => {
    await component.onFileLoaded([await samplePdf(3)]);
    fixture.detectChanges();

    expect(component.effectivePreviewRotation()).toBe(90);
    component.rotation.set(270);
    expect(component.effectivePreviewRotation()).toBe(270);

    component.scope.set('selected');
    component.range.set('2-3');
    expect(component.previewPageIncluded()).toBeFalse();
    expect(component.effectivePreviewRotation()).toBe(0);
    expect(component.firstMatchingPage()).toBe(2);

    component.preview()!.jumpToPage(2);
    expect(component.previewPageIncluded()).toBeTrue();
    expect(component.effectivePreviewRotation()).toBe(270);
  });

  it('asks Export or Cancel before downloading rotated PDF', async () => {
    await component.onFileLoaded([await samplePdf(2)]);

    dialogSpy.confirm.and.resolveTo({ confirmed: false, value: '' });
    await component.rotate();
    expect(dialogSpy.confirm).toHaveBeenCalled();
    expect(downloadSpy.download).not.toHaveBeenCalled();

    dialogSpy.confirm.and.resolveTo({ confirmed: true, value: 'scan-rotated.pdf' });
    await component.rotate();
    expect(downloadSpy.download).toHaveBeenCalledTimes(1);
    expect(downloadSpy.download.calls.mostRecent().args[1]).toBe('scan-rotated.pdf');
  });
});
