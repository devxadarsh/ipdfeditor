import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PDFDocument, degrees } from 'pdf-lib';
import { OrganizeComponent } from './organize.component';
import { PdfRenderService } from '../../core/services/pdf/pdf-render.service';
import { PdfWorkerService } from '../../core/services/worker/pdf-worker.service';
import { DownloadService } from '../../core/services/download/download.service';
import { DialogService } from '../../core/services/dialog.service';
import { ToastService } from '../../core/services/toast.service';
import { LoadedFile } from '../../core/models/file.models';

describe('OrganizeComponent', () => {
  let component: OrganizeComponent;
  let fixture: ComponentFixture<OrganizeComponent>;
  let renderSpy: jasmine.SpyObj<PdfRenderService>;
  let downloadSpy: jasmine.SpyObj<DownloadService>;
  let dialogSpy: jasmine.SpyObj<DialogService>;
  let toastSpy: jasmine.SpyObj<ToastService>;

  beforeEach(async () => {
    renderSpy = jasmine.createSpyObj(
      'PdfRenderService',
      ['waitForNewDocument', 'waitUntilReady', 'getPageSize', 'renderPage'],
      { document: null, pageCount: 2 },
    );
    renderSpy.waitForNewDocument.and.resolveTo();
    renderSpy.waitUntilReady.and.resolveTo();
    renderSpy.getPageSize.and.resolveTo({ width: 400, height: 600 });
    renderSpy.renderPage.and.callFake(async () => {
      const c = document.createElement('canvas');
      c.width = 40;
      c.height = 60;
      return c;
    });

    downloadSpy = jasmine.createSpyObj('DownloadService', ['download']);
    dialogSpy = jasmine.createSpyObj('DialogService', ['confirm']);
    dialogSpy.confirm.and.callFake(async (cfg) => ({
      confirmed: true,
      value: cfg.initialValue ?? 'organized.pdf',
    }));
    toastSpy = jasmine.createSpyObj('ToastService', ['info', 'success', 'warning', 'error']);

    await TestBed.configureTestingModule({
      imports: [OrganizeComponent],
      providers: [
        provideRouter([]),
        { provide: PdfRenderService, useValue: renderSpy },
        { provide: PdfWorkerService, useValue: jasmine.createSpyObj('PdfWorkerService', ['insertPages']) },
        { provide: DownloadService, useValue: downloadSpy },
        { provide: DialogService, useValue: dialogSpy },
        { provide: ToastService, useValue: toastSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(OrganizeComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  async function sampleRotatedPdf(): Promise<LoadedFile> {
    const doc = await PDFDocument.create();
    const p1 = doc.addPage([400, 600]);
    p1.setRotation(degrees(90));
    doc.addPage([400, 600]);
    const bytes = await doc.save();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return {
      file: new File([buffer], 'rotated.pdf', { type: 'application/pdf' }),
      name: 'rotated.pdf',
      sizeBytes: buffer.byteLength,
      data: buffer,
      loadedAt: Date.now(),
    };
  }

  it('preserves existing page rotation and supports bulk rotate/duplicate/remove', async () => {
    await component.onFileLoaded([await sampleRotatedPdf()]);
    expect(component.pages().length).toBe(2);

    component.selectAll();
    component.rotateSelected(90);
    await component.exportPdf();

    const blob = downloadSpy.download.calls.mostRecent().args[0];
    const exported = await PDFDocument.load(await blob.arrayBuffer());
    expect(exported.getPage(0).getRotation().angle).toBe(180);
    expect(exported.getPage(1).getRotation().angle).toBe(90);

    // Guard removing all pages
    component.selectAll();
    component.removeSelected();
    expect(toastSpy.warning).toHaveBeenCalled();
    expect(component.pages().length).toBe(2);

    // Duplicate and remove single selected
    const firstId = component.pages()[0].id;
    component.selected.set(new Set([firstId]));
    component.duplicateSelected();
    expect(component.pages().length).toBe(3);

    component.removeSelected();
    expect(component.pages().length).toBe(2);
  });

  it('revokes the object URL on destroy', async () => {
    const revokeSpy = spyOn(URL, 'revokeObjectURL').and.callThrough();
    await component.onFileLoaded([await sampleRotatedPdf()]);
    const activeUrl = component.docUrl();
    expect(activeUrl).toBeTruthy();
    component.ngOnDestroy();
    expect(revokeSpy).toHaveBeenCalledWith(activeUrl!);
  });

  it('toggles multi-selection on click without modifier keys and preserves edits during rendering', async () => {
    await component.onFileLoaded([await sampleRotatedPdf()]);
    const [first, second] = component.pages();
    component.toggleSelected(first.id);
    component.toggleSelected(second.id);
    expect(component.selected().size).toBe(2);
    component.toggleSelected(first.id);
    expect(component.selected().has(first.id)).toBeFalse();
    expect(component.selected().has(second.id)).toBeTrue();
  });

  it('ignores late thumbnail renders after clearFile()', async () => {
    let resolveRender!: (c: HTMLCanvasElement) => void;
    renderSpy.renderPage.and.returnValue(
      new Promise<HTMLCanvasElement>((resolve) => {
        resolveRender = resolve;
      }),
    );

    const loadPromise = component.onFileLoaded([await sampleRotatedPdf()]);
    // Wait until renderPage is called
    await new Promise((resolve) => setTimeout(resolve, 10));
    component.clearFile();
    const canvas = document.createElement('canvas');
    canvas.width = 20;
    canvas.height = 30;
    resolveRender(canvas);
    await loadPromise;

    expect(component.pages().length).toBe(0);
    expect(component.file()).toBeNull();
  });

  it('aborts export download when user cancels the export dialog', async () => {
    await component.onFileLoaded([await sampleRotatedPdf()]);
    dialogSpy.confirm.and.resolveTo({ confirmed: false, value: '' });
    await component.exportPdf();
    expect(dialogSpy.confirm).toHaveBeenCalled();
    expect(downloadSpy.download).not.toHaveBeenCalled();
  });
});
