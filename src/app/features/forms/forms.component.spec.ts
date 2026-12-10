import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PDFDocument } from 'pdf-lib';
import { PdfFormsComponent } from './forms.component';
import { PdfRenderService } from '../../core/services/pdf/pdf-render.service';
import { DownloadService } from '../../core/services/download/download.service';
import { DialogService } from '../../core/services/dialog.service';
import { ToastService } from '../../core/services/toast.service';
import { LoadedFile } from '../../core/models/file.models';

describe('PdfFormsComponent', () => {
  let component: PdfFormsComponent;
  let fixture: ComponentFixture<PdfFormsComponent>;
  let downloadSpy: jasmine.SpyObj<DownloadService>;
  let dialogSpy: jasmine.SpyObj<DialogService>;
  let toastSpy: jasmine.SpyObj<ToastService>;
  let renderSpy: jasmine.SpyObj<PdfRenderService>;

  beforeEach(async () => {
    downloadSpy = jasmine.createSpyObj('DownloadService', ['download']);
    dialogSpy = jasmine.createSpyObj('DialogService', ['confirm']);
    dialogSpy.confirm.and.callFake(async (cfg) => ({
      confirmed: true,
      value: cfg.initialValue ?? 'form.pdf',
    }));
    toastSpy = jasmine.createSpyObj('ToastService', ['info', 'success', 'warning', 'error']);
    renderSpy = jasmine.createSpyObj('PdfRenderService', [
      'waitUntilReady',
      'renderPage',
      'getPageSize',
    ]);
    renderSpy.waitUntilReady.and.resolveTo();
    renderSpy.getPageSize.and.resolveTo({ width: 400, height: 400 });
    renderSpy.renderPage.and.callFake(async () => {
      const c = document.createElement('canvas');
      c.width = 400;
      c.height = 400;
      return c;
    });

    await TestBed.configureTestingModule({
      imports: [PdfFormsComponent],
      providers: [
        provideRouter([]),
        { provide: PdfRenderService, useValue: renderSpy },
        { provide: DownloadService, useValue: downloadSpy },
        { provide: DialogService, useValue: dialogSpy },
        { provide: ToastService, useValue: toastSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PdfFormsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  async function sampleFormPdf(): Promise<LoadedFile> {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 400]);
    const form = doc.getForm();
    const text = form.createTextField('full_name');
    text.setText('Alice');
    text.addToPage(page, { x: 20, y: 320, width: 150, height: 24 });

    const dropdown = form.createDropdown('country');
    dropdown.addOptions(['US', 'IN', 'UK']);
    dropdown.select('IN');
    dropdown.addToPage(page, { x: 20, y: 280, width: 150, height: 24 });

    const multi = form.createOptionList('tags');
    multi.enableMultiselect();
    multi.addOptions(['alpha', 'beta', 'gamma']);
    multi.select(['alpha', 'gamma']);
    multi.addToPage(page, { x: 20, y: 200, width: 150, height: 60 });

    const bytes = await doc.save();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return {
      file: new File([buffer], 'form.pdf', { type: 'application/pdf' }),
      name: 'form.pdf',
      sizeBytes: buffer.byteLength,
      data: buffer,
      loadedAt: Date.now(),
    };
  }

  it('reads existing single and multiselect form fields', async () => {
    await component.onFileLoaded([await sampleFormPdf()]);
    const fields = component.fields();
    expect(fields.length).toBe(3);
    expect(fields[0].value).toBe('Alice');
    expect(fields[1].value).toBe('IN');
    expect(fields[2].multiselect).toBeTrue();
    expect(fields[2].selectedValues).toEqual(['alpha', 'gamma']);
  });

  it('prevents adding a duplicate field name', async () => {
    await component.onFileLoaded([await sampleFormPdf()]);
    component.newName.set('full_name');
    await component.save();
    expect(toastSpy.warning).toHaveBeenCalled();
    expect(downloadSpy.download).not.toHaveBeenCalled();
  });

  it('clears single dropdown selection and updates multiselect options on save', async () => {
    await component.onFileLoaded([await sampleFormPdf()]);
    component.setFieldValue(1, '');
    component.toggleMultiOption(2, 'alpha', false);
    component.toggleMultiOption(2, 'beta', true);

    await component.save();
    expect(downloadSpy.download).toHaveBeenCalled();
    const savedBlob = downloadSpy.download.calls.mostRecent().args[0];
    const savedDoc = await PDFDocument.load(await savedBlob.arrayBuffer());
    const form = savedDoc.getForm();
    expect(form.getDropdown('country').getSelected()).toEqual([]);
    expect(form.getOptionList('tags').getSelected()).toEqual(['beta', 'gamma']);
  });

  it('extracts widget bounding boxes and repositions new field on preview click', async () => {
    await component.onFileLoaded([await sampleFormPdf()]);
    fixture.detectChanges();

    expect(component.widgetBoxes().length).toBe(3);
    component.newHeight.set(24);
    component.onPreviewClick({
      pageNumber: 1,
      pageWidth: 400,
      pageHeight: 400,
      xPt: 120,
      yPt: 200,
      topYPt: 200,
    });
    expect(component.newX()).toBe(120);
    expect(component.newY()).toBe(188);
  });

  it('aborts download if export confirmation is cancelled', async () => {
    await component.onFileLoaded([await sampleFormPdf()]);
    dialogSpy.confirm.and.resolveTo({ confirmed: false, value: '' });
    await component.save();
    expect(dialogSpy.confirm).toHaveBeenCalled();
    expect(downloadSpy.download).not.toHaveBeenCalled();
  });
});
