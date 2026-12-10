import { TestBed } from '@angular/core/testing';
import { PdfToolUtilsService } from './pdf-tool-utils.service';
import { DialogService } from '../dialog.service';
import { DownloadService } from '../download/download.service';

describe('PdfToolUtilsService', () => {
  let service: PdfToolUtilsService;
  let dialogSpy: jasmine.SpyObj<DialogService>;
  let downloadSpy: jasmine.SpyObj<DownloadService>;

  beforeEach(() => {
    dialogSpy = jasmine.createSpyObj('DialogService', ['confirm']);
    downloadSpy = jasmine.createSpyObj('DownloadService', ['download']);

    TestBed.configureTestingModule({
      providers: [
        PdfToolUtilsService,
        { provide: DialogService, useValue: dialogSpy },
        { provide: DownloadService, useValue: downloadSpy },
      ],
    });

    service = TestBed.inject(PdfToolUtilsService);
  });

  it('asks Export or Cancel and downloads with preserved extension when confirmed', async () => {
    dialogSpy.confirm.and.resolveTo({ confirmed: true, value: 'custom.v2' });
    const bytes = new Uint8Array([1, 2, 3, 4]);

    const ok = await service.confirmAndDownload(bytes, 'report-numbered.pdf');

    expect(ok).toBeTrue();
    expect(dialogSpy.confirm).toHaveBeenCalledWith(
      jasmine.objectContaining({
        title: 'Export PDF',
        confirmLabel: 'Export',
        cancelLabel: 'Cancel',
        input: 'text',
        initialValue: 'report-numbered.pdf',
      }),
    );
    expect(downloadSpy.download).toHaveBeenCalledTimes(1);
    const [blob, filename] = downloadSpy.download.calls.mostRecent().args;
    expect(blob.type).toBe('application/pdf');
    expect(filename).toBe('custom.v2.pdf');
  });

  it('aborts download and returns false when the user cancels export', async () => {
    dialogSpy.confirm.and.resolveTo({ confirmed: false, value: 'ignored.pdf' });
    const bytes = new Uint8Array([1, 2, 3]);

    const ok = await service.confirmAndDownload(bytes, 'watermark.pdf');

    expect(ok).toBeFalse();
    expect(downloadSpy.download).not.toHaveBeenCalled();
  });

  it('falls back to default filename if the input is cleared', async () => {
    dialogSpy.confirm.and.resolveTo({ confirmed: true, value: '   ' });
    const bytes = new Uint8Array([9, 8, 7]);

    const ok = await service.confirmAndDownload(bytes, 'slides.pptx', {
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      formatLabel: 'PowerPoint (.pptx)',
    });

    expect(ok).toBeTrue();
    const [blob, filename] = downloadSpy.download.calls.mostRecent().args;
    expect(blob.type).toBe(
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    );
    expect(filename).toBe('slides.pptx');
  });
});
