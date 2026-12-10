import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PDFDocument } from 'pdf-lib';
import { WatermarkComponent } from './watermark.component';
import { ToastService } from '../../core/services/toast.service';
import { PdfOverlayService } from '../../core/services/pdf/pdf-overlay.service';
import { PdfRenderService } from '../../core/services/pdf/pdf-render.service';
import { DownloadService } from '../../core/services/download/download.service';
import { DialogService } from '../../core/services/dialog.service';
import { LoadedFile } from '../../core/models/file.models';

describe('WatermarkComponent', () => {
  let component: WatermarkComponent;
  let fixture: ComponentFixture<WatermarkComponent>;
  let toastSpy: jasmine.SpyObj<ToastService>;
  let overlaySpy: jasmine.SpyObj<PdfOverlayService>;
  let renderSpy: jasmine.SpyObj<PdfRenderService>;
  let downloadSpy: jasmine.SpyObj<DownloadService>;
  let dialogSpy: jasmine.SpyObj<DialogService>;

  beforeEach(async () => {
    toastSpy = jasmine.createSpyObj('ToastService', ['info', 'success', 'warning', 'error']);
    overlaySpy = jasmine.createSpyObj('PdfOverlayService', ['addWatermark']);
    overlaySpy.addWatermark.and.resolveTo(new Uint8Array([37, 80, 68, 70]));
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
      imports: [WatermarkComponent],
      providers: [
        provideRouter([]),
        { provide: ToastService, useValue: toastSpy },
        { provide: PdfOverlayService, useValue: overlaySpy },
        { provide: PdfRenderService, useValue: renderSpy },
        { provide: DownloadService, useValue: downloadSpy },
        { provide: DialogService, useValue: dialogSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(WatermarkComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  async function samplePdf(pages = 3): Promise<LoadedFile> {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i++) {
      doc.addPage([595.28, 841.89]);
    }
    const bytes = await doc.save();
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    return {
      file: new File([buffer], 'sample.pdf', { type: 'application/pdf' }),
      name: 'sample.pdf',
      sizeBytes: buffer.byteLength,
      data: buffer,
      loadedAt: Date.now(),
    };
  }

  it('detects JPEG even when MIME type is empty based on filename extension', async () => {
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'stamp.jpg', { type: '' });
    const event = { target: { files: [file], value: 'fakepath' } } as unknown as Event;
    await component.onImageSelected(event);
    expect(component.imageType()).toBe('jpg');
    expect(component.imageName()).toBe('stamp.jpg');
  });

  it('rejects unsupported watermark image formats', async () => {
    const file = new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' });
    const event = { target: { files: [file], value: 'fakepath' } } as unknown as Event;
    await component.onImageSelected(event);
    expect(toastSpy.error).toHaveBeenCalled();
    expect(component.imageBytes()).toBeNull();
  });

  it('renders live page preview and supports page navigation, range awareness, and preview toggle', async () => {
    const revokeSpy = spyOn(URL, 'revokeObjectURL').and.callThrough();
    await component.onFileLoaded([await samplePdf(3)]);
    fixture.detectChanges();

    expect(component.pageCount()).toBe(3);
    expect(component.previewPage()).toBe(1);
    expect(component.showPreview()).toBeTrue();

    const preview = component.preview();
    expect(preview).toBeDefined();
    await preview!.onPagesLoaded();
    fixture.detectChanges();
    await Promise.resolve();

    expect(preview!.ready()).toBeTrue();
    expect(renderSpy.renderPage).toHaveBeenCalledWith(1, 1.4, 0);
    const canvas = preview!.previewCanvas()?.nativeElement;
    expect(canvas).toBeDefined();
    expect(canvas!.width).toBe(400);
    expect(canvas!.height).toBe(560);

    preview!.nextPage();
    fixture.detectChanges();
    await Promise.resolve();
    expect(component.previewPage()).toBe(2);
    expect(renderSpy.renderPage).toHaveBeenCalledWith(2, 1.4, 0);

    component.range.set('3');
    expect(component.previewPageIncluded()).toBeFalse();
    expect(component.firstMatchingPage()).toBe(3);

    preview!.jumpToPage(3);
    fixture.detectChanges();
    await Promise.resolve();
    expect(component.previewPage()).toBe(3);
    expect(component.previewPageIncluded()).toBeTrue();

    component.togglePreview();
    fixture.detectChanges();
    expect(component.showPreview()).toBeFalse();
    expect(preview!.previewCanvas()).toBeUndefined();

    component.togglePreview();
    fixture.detectChanges();
    expect(component.showPreview()).toBeTrue();
    expect(preview!.previewCanvas()).toBeDefined();

    component.clearFile();
    fixture.detectChanges();
    expect(component.file()).toBeNull();
    expect(revokeSpy).toHaveBeenCalled();
  });

  it('asks Export or Cancel before downloading watermarked PDF', async () => {
    await component.onFileLoaded([await samplePdf(2)]);

    dialogSpy.confirm.and.resolveTo({ confirmed: false, value: '' });
    await component.apply();
    expect(dialogSpy.confirm).toHaveBeenCalled();
    expect(downloadSpy.download).not.toHaveBeenCalled();

    dialogSpy.confirm.and.resolveTo({ confirmed: true, value: 'sample-watermarked.pdf' });
    await component.apply();
    expect(downloadSpy.download).toHaveBeenCalledTimes(1);
    expect(downloadSpy.download.calls.mostRecent().args[1]).toBe('sample-watermarked.pdf');
  });
});
