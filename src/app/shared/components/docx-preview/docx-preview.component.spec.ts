import { TestBed } from '@angular/core/testing';
import { DocxPreviewComponent } from './docx-preview.component';
import type { DocxDocumentModel } from '../../../core/models/docx-layout.models';

function sampleDoc(): DocxDocumentModel {
  return {
    title: 'Sample Doc',
    defaultFont: 'Georgia',
    defaultFontSizePt: 11,
    fonts: ['Georgia', 'Roboto', 'Courier New'],
    mode: 'flow',
    stats: {
      pageCount: 2,
      tableCount: 1,
      columnGridCount: 0,
      imageCount: 0,
      headingCount: 1,
    },
    pages: [
      {
        pageIndex: 0,
        widthPt: 612,
        heightPt: 792,
        landscape: false,
        margins: { topPt: 54, rightPt: 54, bottomPt: 54, leftPt: 54 },
        blocks: [
          {
            kind: 'paragraph',
            headingLevel: 1,
            alignment: 'center',
            spaceBeforePt: 0,
            spaceAfterPt: 0,
            indentLeftPt: 0,
            indentRightPt: 0,
            runs: [
              {
                kind: 'text',
                text: 'Multi-Font Preview',
                fontFamily: 'Georgia',
                fontSizePt: 18,
                bold: true,
              },
            ],
          },
          {
            kind: 'paragraph',
            alignment: 'left',
            spaceBeforePt: 10,
            spaceAfterPt: 0,
            indentLeftPt: 0,
            indentRightPt: 0,
            runs: [
              { kind: 'text', text: 'Body in Roboto ', fontFamily: 'Roboto', fontSizePt: 11 },
              { kind: 'text', text: 'code()', fontFamily: 'Courier New', fontSizePt: 10 },
            ],
          },
        ],
      },
      {
        pageIndex: 1,
        widthPt: 792,
        heightPt: 612,
        landscape: true,
        margins: { topPt: 36, rightPt: 36, bottomPt: 36, leftPt: 36 },
        blocks: [
          {
            kind: 'paragraph',
            alignment: 'left',
            spaceBeforePt: 0,
            spaceAfterPt: 0,
            indentLeftPt: 0,
            indentRightPt: 0,
            runs: [{ kind: 'text', text: 'Page Two Landscape', fontFamily: 'Georgia' }],
          },
        ],
      },
    ],
  };
}

describe('DocxPreviewComponent', () => {
  it('renders preserved fonts, navigates pages, and emits downloadClicked', () => {
    TestBed.configureTestingModule({ imports: [DocxPreviewComponent] });
    const fixture = TestBed.createComponent(DocxPreviewComponent);
    const comp = fixture.componentInstance;
    comp.document = sampleDoc();
    comp.ngOnChanges({
      document: {
        currentValue: comp.document,
        previousValue: undefined,
        firstChange: true,
        isFirstChange: () => true,
      },
    });
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Multi-Font Preview');
    expect(el.textContent).toContain('Georgia');
    expect(el.textContent).toContain('Roboto');
    expect(el.textContent).toContain('Courier New');
    expect(el.textContent).toContain('Page 1 / 2');

    // Navigate to page 2
    comp.nextPage();
    fixture.detectChanges();
    expect(el.textContent).toContain('Page Two Landscape');
    expect(el.textContent).toContain('Landscape');

    // Toggle all-pages view
    comp.toggleAllPages();
    fixture.detectChanges();
    expect(el.querySelectorAll('.docx-preview__sheet').length).toBe(2);

    // Download emission
    let downloaded = false;
    comp.downloadClicked.subscribe(() => {
      downloaded = true;
    });
    const downloadBtn = el.querySelector<HTMLButtonElement>('.pf-btn--primary');
    downloadBtn?.click();
    expect(downloaded).toBeTrue();
  });
});
