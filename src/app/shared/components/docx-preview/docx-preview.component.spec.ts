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
  it('renders preserved fonts, shows all pages in a scrollable view without pager controls, and emits downloadClicked', () => {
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
    expect(el.textContent).toContain('Page Two Landscape');
    expect(el.textContent).toContain('Landscape');
    expect(el.textContent).toContain('Georgia');
    expect(el.textContent).toContain('Roboto');
    expect(el.textContent).toContain('Courier New');

    // All pages render immediately in the scrollable stage without previous/next/all buttons
    expect(el.querySelectorAll('.docx-preview__sheet').length).toBe(2);
    expect(el.querySelector('.docx-preview__pager')).toBeNull();
    expect(el.querySelector('[aria-label="Previous page"]')).toBeNull();
    expect(el.querySelector('[aria-label="Next page"]')).toBeNull();

    // Refresh & Download emissions from top toolbar
    let refreshed = false;
    comp.refreshClicked.subscribe(() => {
      refreshed = true;
    });
    const refreshBtn = el.querySelector<HTMLButtonElement>('.pf-btn--ghost');
    refreshBtn?.click();
    expect(refreshed).toBeTrue();

    let downloaded = false;
    comp.downloadClicked.subscribe(() => {
      downloaded = true;
    });
    const downloadBtn = el.querySelector<HTMLButtonElement>('.pf-btn--primary');
    downloadBtn?.click();
    expect(downloaded).toBeTrue();
  });

  it('merges consecutive paragraphs with the same shadingFill into one seamless shaded block matching Word', () => {
    TestBed.configureTestingModule({ imports: [DocxPreviewComponent] });
    const fixture = TestBed.createComponent(DocxPreviewComponent);
    const comp = fixture.componentInstance;

    const p1 = {
      kind: 'paragraph' as const,
      alignment: 'center' as const,
      spaceBeforePt: 18,
      spaceAfterPt: 2,
      indentLeftPt: 0,
      indentRightPt: 0,
      shadingFill: 'E8F1FC',
      runs: [{ kind: 'text' as const, text: 'Spring Boot 3+ · Java 21', fontSizePt: 11 }],
    };
    const p2 = {
      kind: 'paragraph' as const,
      alignment: 'center' as const,
      spaceBeforePt: 12,
      spaceAfterPt: 0,
      indentLeftPt: 0,
      indentRightPt: 0,
      shadingFill: 'E8F1FC',
      runs: [{ kind: 'text' as const, text: 'Topics: Data Structures', fontSizePt: 11 }],
    };

    const s1 = comp.paragraphStyle(p1, null, p2);
    const s2 = comp.paragraphStyle(p2, p1, null);

    // No white gap between p1 and p2: margin-bottom on p1 is 0, margin-top on p2 is 0,
    // and p2's padding-top absorbs (p1.spaceAfterPt + p2.spaceBeforePt) inside the background!
    expect(s1['margin-bottom']).toBe('0');
    expect(s2['margin-top']).toBe('0');
    expect(parseFloat(s2['padding-top'])).toBeCloseTo((2 + 12) * (96 / 72), 1);
  });
});
