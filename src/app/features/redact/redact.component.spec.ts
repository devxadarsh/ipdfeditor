import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PDFDocument } from 'pdf-lib';
import { RedactComponent } from './redact.component';
import { PdfRenderService } from '../../core/services/pdf/pdf-render.service';
import { ToastService } from '../../core/services/toast.service';
import { LoadedFile } from '../../core/models/file.models';

describe('RedactComponent', () => {
  let component: RedactComponent;
  let fixture: ComponentFixture<RedactComponent>;
  let renderSpy: jasmine.SpyObj<PdfRenderService>;
  let toastSpy: jasmine.SpyObj<ToastService>;

  beforeEach(async () => {
    renderSpy = jasmine.createSpyObj('PdfRenderService', [
      'waitUntilReady',
      'getTextItems',
      'getPageViewport',
      'getPageSize',
      'renderPage',
    ]);
    renderSpy.waitUntilReady.and.resolveTo();
    renderSpy.renderPage.and.callFake(async () => {
      const c = document.createElement('canvas');
      c.width = 200;
      c.height = 100;
      return c;
    });
    // Simulate a 90deg rotated viewport (width=200, height=100) with transform mapping PDF (x,y)->(y,x)
    renderSpy.getPageViewport.and.resolveTo({
      width: 200,
      height: 100,
      transform: [0, 1, 1, 0, 0, 0],
    });
    renderSpy.getTextItems.and.resolveTo([
      {
        str: 'Secret 123',
        width: 80,
        height: 12,
        transform: [12, 0, 0, 12, 20, 40],
      },
    ]);

    toastSpy = jasmine.createSpyObj('ToastService', ['info', 'success', 'warning', 'error']);

    await TestBed.configureTestingModule({
      imports: [RedactComponent],
      providers: [
        provideRouter([]),
        { provide: PdfRenderService, useValue: renderSpy },
        { provide: ToastService, useValue: toastSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(RedactComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  async function samplePdf(): Promise<LoadedFile> {
    const doc = await PDFDocument.create();
    doc.addPage([100, 200]);
    const bytes = await doc.save();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return {
      file: new File([buffer], 'secret.pdf', { type: 'application/pdf' }),
      name: 'secret.pdf',
      sizeBytes: buffer.byteLength,
      data: buffer,
      loadedAt: Date.now(),
    };
  }

  it('finds text coordinates via viewport transform and supports undoLast', async () => {
    await component.onFileLoaded([await samplePdf()]);
    component.searchTerm.set('secret');
    await component.findText();

    expect(component.currentRects().length).toBe(1);
    const rect = component.currentRects()[0];
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(1);
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(1);

    component.undoLast();
    expect(component.currentRects().length).toBe(0);
  });

  it('revokes object URL on destroy', async () => {
    const revokeSpy = spyOn(URL, 'revokeObjectURL').and.callThrough();
    await component.onFileLoaded([await samplePdf()]);
    const url = component.docUrl();
    expect(url).toBeTruthy();
    component.ngOnDestroy();
    expect(revokeSpy).toHaveBeenCalledWith(url!);
  });
});
