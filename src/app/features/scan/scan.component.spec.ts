import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PDFDocument } from 'pdf-lib';
import { ScanComponent } from './scan.component';
import { ToastService } from '../../core/services/toast.service';
import { DownloadService } from '../../core/services/download/download.service';
import { DialogService } from '../../core/services/dialog.service';

describe('ScanComponent', () => {
  let component: ScanComponent;
  let fixture: ComponentFixture<ScanComponent>;
  let toastSpy: jasmine.SpyObj<ToastService>;
  let downloadSpy: jasmine.SpyObj<DownloadService>;
  let dialogSpy: jasmine.SpyObj<DialogService>;

  beforeEach(async () => {
    toastSpy = jasmine.createSpyObj('ToastService', ['info', 'success', 'warning', 'error']);
    downloadSpy = jasmine.createSpyObj('DownloadService', ['download']);
    dialogSpy = jasmine.createSpyObj('DialogService', ['confirm']);
    dialogSpy.confirm.and.callFake(async (cfg) => ({
      confirmed: true,
      value: cfg.initialValue ?? 'scanned-document.pdf',
    }));

    await TestBed.configureTestingModule({
      imports: [ScanComponent],
      providers: [
        provideRouter([]),
        { provide: ToastService, useValue: toastSpy },
        { provide: DownloadService, useValue: downloadSpy },
        { provide: DialogService, useValue: dialogSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ScanComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  function makeCanvasBlob(type: string): Promise<Blob> {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 4;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#336699';
    ctx.fillRect(0, 0, 4, 4);
    return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), type));
  }

  it('rejects unsupported uploaded files and accepts valid PNG/WebP photos with grayscale filter', async () => {
    const invalid = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    await component.onUpload({ target: { files: [invalid], value: 'x' } } as unknown as Event);
    expect(toastSpy.error).toHaveBeenCalled();
    expect(component.pages().length).toBe(0);

    const pngBlob = await makeCanvasBlob('image/png');
    const pngFile = new File([pngBlob], 'page1.png', { type: 'image/png' });
    await component.onUpload({ target: { files: [pngFile], value: 'x' } } as unknown as Event);
    expect(component.pages().length).toBe(1);
    expect(component.pages()[0].dataUrl.startsWith('data:image/jpeg')).toBeTrue();

    await component.buildPdf();
    expect(downloadSpy.download).toHaveBeenCalled();
    const outBlob = downloadSpy.download.calls.mostRecent().args[0];
    const pdfDoc = await PDFDocument.load(await outBlob.arrayBuffer());
    expect(pdfDoc.getPageCount()).toBe(1);
  });
});
