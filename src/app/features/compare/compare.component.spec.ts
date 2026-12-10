import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PDFDocument } from 'pdf-lib';
import { CompareComponent } from './compare.component';
import { PdfRenderService } from '../../core/services/pdf/pdf-render.service';
import { ToastService } from '../../core/services/toast.service';
import { LoadedFile } from '../../core/models/file.models';

describe('CompareComponent', () => {
  let component: CompareComponent;
  let fixture: ComponentFixture<CompareComponent>;
  let renderSpy: jasmine.SpyObj<PdfRenderService>;
  let toastSpy: jasmine.SpyObj<ToastService>;

  beforeEach(async () => {
    renderSpy = jasmine.createSpyObj(
      'PdfRenderService',
      ['waitForNewDocument', 'waitUntilReady', 'renderPage', 'getPageText'],
      { document: null, pageCount: 1 },
    );
    renderSpy.waitForNewDocument.and.resolveTo();
    renderSpy.waitUntilReady.and.resolveTo();
    renderSpy.renderPage.and.callFake(async () => {
      const c = document.createElement('canvas');
      c.width = 40;
      c.height = 60;
      return c;
    });
    renderSpy.getPageText.and.callFake(async () =>
      component.activeSide() === 'a' ? 'Original text' : 'Revised text',
    );
    toastSpy = jasmine.createSpyObj('ToastService', ['info', 'success', 'warning', 'error']);

    await TestBed.configureTestingModule({
      imports: [CompareComponent],
      providers: [
        provideRouter([]),
        { provide: PdfRenderService, useValue: renderSpy },
        { provide: ToastService, useValue: toastSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CompareComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  async function samplePdf(name: string): Promise<LoadedFile> {
    const doc = await PDFDocument.create();
    doc.addPage([200, 300]);
    const bytes = await doc.save();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return {
      file: new File([buffer], name, { type: 'application/pdf' }),
      name,
      sizeBytes: buffer.byteLength,
      data: buffer,
      loadedAt: Date.now(),
    };
  }

  it('switches directly between side a and side b without unmounting the viewer', async () => {
    const sideHistory: Array<'a' | 'b' | null> = [];
    renderSpy.waitForNewDocument.and.callFake(async () => {
      sideHistory.push(component.activeSide());
    });

    await component.onFileA([await samplePdf('a.pdf')]);
    await component.onFileB([await samplePdf('b.pdf')]);

    expect(sideHistory).toEqual(['a', 'b']);
    expect(component.prepared()).toBeTrue();
    expect(component.diff().some((s) => s.kind === 'add')).toBeTrue();
  });

  it('cancels in-flight preparation on reset() and revokes URLs', async () => {
    const revokeSpy = spyOn(URL, 'revokeObjectURL').and.callThrough();
    let releaseSideA!: () => void;
    renderSpy.waitForNewDocument.and.returnValue(
      new Promise<void>((resolve) => {
        releaseSideA = resolve;
      }),
    );

    await component.onFileA([await samplePdf('a.pdf')]);
    const loadB = component.onFileB([await samplePdf('b.pdf')]);
    await new Promise((resolve) => setTimeout(resolve, 10));

    component.reset();
    releaseSideA();
    await loadB;

    expect(component.prepared()).toBeFalse();
    expect(component.activeSide()).toBeNull();
    expect(revokeSpy).toHaveBeenCalledTimes(2);
  });
});
