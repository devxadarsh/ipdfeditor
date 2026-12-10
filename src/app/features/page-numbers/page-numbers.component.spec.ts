import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PDFDocument } from 'pdf-lib';
import { PageNumbersComponent } from './page-numbers.component';
import { PdfOverlayService } from '../../core/services/pdf/pdf-overlay.service';
import { PdfRenderService } from '../../core/services/pdf/pdf-render.service';
import { DownloadService } from '../../core/services/download/download.service';
import { DialogService } from '../../core/services/dialog.service';
import { ToastService } from '../../core/services/toast.service';
import { LoadedFile } from '../../core/models/file.models';

describe('PageNumbersComponent', () => {
  let component: PageNumbersComponent;
  let fixture: ComponentFixture<PageNumbersComponent>;
  let overlaySpy: jasmine.SpyObj<PdfOverlayService>;
  let renderSpy: jasmine.SpyObj<PdfRenderService>;
  let downloadSpy: jasmine.SpyObj<DownloadService>;
  let dialogSpy: jasmine.SpyObj<DialogService>;

  beforeEach(async () => {
    overlaySpy = jasmine.createSpyObj('PdfOverlayService', ['addPageNumbers']);
    overlaySpy.addPageNumbers.and.resolveTo(new Uint8Array([37, 80, 68, 70]));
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
      imports: [PageNumbersComponent],
      providers: [
        provideRouter([]),
        { provide: PdfOverlayService, useValue: overlaySpy },
        { provide: PdfRenderService, useValue: renderSpy },
        { provide: DownloadService, useValue: downloadSpy },
        { provide: DialogService, useValue: dialogSpy },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['info', 'success', 'warning', 'error']) },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PageNumbersComponent);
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
      file: new File([buffer], 'report.pdf', { type: 'application/pdf' }),
      name: 'report.pdf',
      sizeBytes: buffer.byteLength,
      data: buffer,
      loadedAt: Date.now(),
    };
  }

  it('computes live preview label across skipFirst, custom range, and formats', async () => {
    await component.onFileLoaded([await samplePdf(3)]);
    fixture.detectChanges();

    expect(component.pageCount()).toBe(3);
    expect(component.currentLabel()).toBe('1');

    component.format.set('page-n-of-total');
    component.startAt.set(5);
    expect(component.currentLabel()).toBe('Page 5 of 5');

    component.skipFirst.set(true);
    expect(component.currentLabel()).toBeNull();
    expect(component.previewPageIncluded()).toBeFalse();
    expect(component.firstMatchingPage()).toBe(2);

    component.preview()!.jumpToPage(2);
    expect(component.currentLabel()).toBe('Page 5 of 5');
    expect(component.previewPageIncluded()).toBeTrue();

    await component.preview()!.onPagesLoaded();
    fixture.detectChanges();
    expect(renderSpy.renderPage).toHaveBeenCalledWith(2, 1.4, 0);

    component.togglePreview();
    expect(component.showPreview()).toBeFalse();
  });

  it('asks Export or Cancel before downloading numbered PDF', async () => {
    await component.onFileLoaded([await samplePdf(2)]);

    dialogSpy.confirm.and.resolveTo({ confirmed: false, value: '' });
    await component.apply();
    expect(dialogSpy.confirm).toHaveBeenCalled();
    expect(downloadSpy.download).not.toHaveBeenCalled();

    dialogSpy.confirm.and.resolveTo({ confirmed: true, value: 'report-numbered.pdf' });
    await component.apply();
    expect(downloadSpy.download).toHaveBeenCalledTimes(1);
    expect(downloadSpy.download.calls.mostRecent().args[1]).toBe('report-numbered.pdf');
  });
});
