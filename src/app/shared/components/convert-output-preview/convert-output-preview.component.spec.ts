import { TestBed } from '@angular/core/testing';
import {
  ConvertOutputPreview,
  ConvertOutputPreviewComponent,
} from './convert-output-preview.component';

describe('ConvertOutputPreviewComponent', () => {
  it('renders scrollable text preview with top Copy, Refresh, and Download actions', () => {
    TestBed.configureTestingModule({ imports: [ConvertOutputPreviewComponent] });
    const fixture = TestBed.createComponent(ConvertOutputPreviewComponent);
    const comp = fixture.componentInstance;

    const preview: ConvertOutputPreview = {
      kind: 'text',
      title: 'Extracted Text Preview',
      icon: 'fa-solid fa-file-lines',
      metaLabel: '2 pages · 24 characters',
      downloadLabel: 'Download .txt',
      fileName: 'notes.txt',
      blob: new Blob(['Hello extracted document'], { type: 'text/plain' }),
      text: 'Hello extracted document',
    };

    comp.preview = preview;
    comp.ngOnChanges({
      preview: {
        currentValue: preview,
        previousValue: undefined,
        firstChange: true,
        isFirstChange: () => true,
      },
    });
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Extracted Text Preview');
    expect(el.textContent).toContain('Hello extracted document');

    let copied = false;
    let refreshed = false;
    let downloaded = false;
    comp.copyTextClicked.subscribe(() => (copied = true));
    comp.refreshClicked.subscribe(() => (refreshed = true));
    comp.downloadClicked.subscribe(() => (downloaded = true));

    const ghostBtns = el.querySelectorAll<HTMLButtonElement>('.pf-btn--ghost');
    ghostBtns[0]?.click();
    ghostBtns[1]?.click();
    el.querySelector<HTMLButtonElement>('.pf-btn--primary')?.click();

    expect(copied).toBeTrue();
    expect(refreshed).toBeTrue();
    expect(downloaded).toBeTrue();
  });

  it('renders all page images in a scrollable stage with zoom and per-page download', () => {
    TestBed.configureTestingModule({ imports: [ConvertOutputPreviewComponent] });
    const fixture = TestBed.createComponent(ConvertOutputPreviewComponent);
    const comp = fixture.componentInstance;

    const pageBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const preview: ConvertOutputPreview = {
      kind: 'pages',
      title: 'Converted PNG Preview',
      icon: 'fa-solid fa-image',
      metaLabel: '2 images · PNG',
      downloadLabel: 'Download .zip (2)',
      fileName: 'doc-png.zip',
      blob: pageBlob,
      pages: [
        {
          id: 'p1',
          label: 'Page 1 of 2',
          dimensionsLabel: '1224 × 1584 px',
          blob: pageBlob,
          fileName: 'doc-page-1.png',
        },
        {
          id: 'p2',
          label: 'Page 2 of 2',
          dimensionsLabel: '1224 × 1584 px',
          blob: pageBlob,
          fileName: 'doc-page-2.png',
        },
      ],
    };

    comp.preview = preview;
    comp.ngOnChanges({
      preview: {
        currentValue: preview,
        previousValue: undefined,
        firstChange: true,
        isFirstChange: () => true,
      },
    });
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.convert-preview__img').length).toBe(2);
    expect(el.textContent).toContain('Page 1 of 2');
    expect(el.textContent).toContain('Page 2 of 2');

    let downloadedPage = '';
    comp.pageDownloadClicked.subscribe((p) => (downloadedPage = p.fileName ?? ''));
    el.querySelector<HTMLButtonElement>('.convert-preview__page-dl')?.click();
    expect(downloadedPage).toBe('doc-page-1.png');

    comp.setZoom('125');
    expect(comp.imageMaxWidthCss()).toBe('125%');
  });
});
