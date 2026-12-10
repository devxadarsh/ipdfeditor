import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PdfPagePreviewComponent } from './pdf-page-preview.component';
import { PdfRenderService } from '../../../core/services/pdf/pdf-render.service';
import { LoadedFile } from '../../../core/models/file.models';

describe('PdfPagePreviewComponent', () => {
  let component: PdfPagePreviewComponent;
  let fixture: ComponentFixture<PdfPagePreviewComponent>;
  let renderSpy: jasmine.SpyObj<PdfRenderService>;

  beforeEach(async () => {
    renderSpy = jasmine.createSpyObj('PdfRenderService', [
      'waitUntilReady',
      'renderPage',
      'getPageSize',
    ]);
    renderSpy.waitUntilReady.and.resolveTo();
    renderSpy.getPageSize.and.resolveTo({ width: 300, height: 600 });
    renderSpy.renderPage.and.callFake(async () => {
      const c = document.createElement('canvas');
      c.width = 210;
      c.height = 420;
      return c;
    });

    await TestBed.configureTestingModule({
      imports: [PdfPagePreviewComponent],
      providers: [{ provide: PdfRenderService, useValue: renderSpy }],
    }).compileComponents();

    fixture = TestBed.createComponent(PdfPagePreviewComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  function dummyLoadedFile(): LoadedFile {
    const buffer = new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer;
    return {
      file: new File([buffer], 'doc.pdf', { type: 'application/pdf' }),
      name: 'doc.pdf',
      sizeBytes: buffer.byteLength,
      data: buffer,
      loadedAt: Date.now(),
    };
  }

  it('creates docUrl, swaps canvas dimensions on 90deg rotation, and revokes url on destroy', async () => {
    const revokeSpy = spyOn(URL, 'revokeObjectURL').and.callThrough();
    fixture.componentRef.setInput('pageSizes', [
      { width: 300, height: 600 },
      { width: 300, height: 600 },
    ]);
    fixture.componentRef.setInput('file', dummyLoadedFile());
    fixture.detectChanges();

    expect(component.docUrl()).toContain('blob:');
    await component.onPagesLoaded({ pagesCount: 2 } as never);
    fixture.detectChanges();

    const canvas = component.previewCanvas()?.nativeElement;
    expect(canvas).toBeDefined();
    expect(canvas!.width).toBe(210);
    expect(canvas!.height).toBe(420);

    fixture.componentRef.setInput('previewRotation', 90);
    fixture.detectChanges();
    expect(canvas!.width).toBe(420);
    expect(canvas!.height).toBe(210);

    fixture.destroy();
    expect(revokeSpy).toHaveBeenCalled();
  });

  it('emits PDF bottom-left coordinates on interactive canvas click', async () => {
    fixture.componentRef.setInput('pageSizes', [{ width: 300, height: 600 }]);
    fixture.componentRef.setInput('interactive', true);
    fixture.componentRef.setInput('file', dummyLoadedFile());
    fixture.detectChanges();

    await component.onPagesLoaded({ pagesCount: 1 } as never);
    fixture.detectChanges();

    const emitted: Array<{ xPt: number; yPt: number; pageNumber: number }> = [];
    const sub = component.canvasClick.subscribe((e) => emitted.push(e));

    const canvas = component.previewCanvas()!.nativeElement;
    spyOn(canvas, 'getBoundingClientRect').and.returnValue({
      left: 100,
      top: 50,
      width: 300,
      height: 600,
      right: 400,
      bottom: 650,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    });

    canvas.dispatchEvent(new MouseEvent('click', { clientX: 250, clientY: 200 }));
    sub.unsubscribe();

    expect(emitted.length).toBe(1);
    expect(emitted[0].pageNumber).toBe(1);
    expect(Math.round(emitted[0].xPt)).toBe(150);
    expect(Math.round(emitted[0].yPt)).toBe(450);
  });
});
