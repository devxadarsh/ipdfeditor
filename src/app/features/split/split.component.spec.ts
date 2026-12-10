import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PDFDocument } from 'pdf-lib';
import { SplitComponent } from './split.component';
import { ToastService } from '../../core/services/toast.service';
import { LoadedFile } from '../../core/models/file.models';

describe('SplitComponent (remove mode)', () => {
  let component: SplitComponent;
  let fixture: ComponentFixture<SplitComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SplitComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { mode: 'remove' } },
            queryParams: of({}),
          },
        },
        {
          provide: ToastService,
          useValue: jasmine.createSpyObj('ToastService', ['info', 'success', 'warning', 'error']),
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SplitComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  async function sampleTwoPagePdf(): Promise<LoadedFile> {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);
    doc.addPage([200, 200]);
    const bytes = await doc.save();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return {
      file: new File([buffer], 'two.pdf', { type: 'application/pdf' }),
      name: 'two.pdf',
      sizeBytes: buffer.byteLength,
      data: buffer,
      loadedAt: Date.now(),
    };
  }

  it('starts with empty selection in remove mode instead of pre-selecting pages to delete', async () => {
    expect(component.mode()).toBe('remove');
    await component.onFileLoaded([await sampleTwoPagePdf()]);
    expect(component.pageCount()).toBe(2);
    expect(component.selectedPages()).toEqual([]);
    expect(component.range()).toBe('');
  });
});
