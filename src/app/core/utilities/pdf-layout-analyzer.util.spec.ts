import {
  analyzePdfLayout,
  mapPdfFontToWord,
  ocrWordsToImageRuns,
  ocrWordsToRawPage,
  pdfjsItemsToRawPage,
} from './pdf-layout-analyzer.util';
import type {
  DocxParagraphBlock,
  DocxTableBlock,
  PdfLayoutLine,
  PdfLayoutRect,
  PdfLayoutTextRun,
  PdfPageRawLayout,
} from '../models/docx-layout.models';

function run(
  text: string,
  x: number,
  y: number,
  width: number,
  opts?: Partial<PdfLayoutTextRun>,
): PdfLayoutTextRun {
  const fontSize = opts?.fontSize ?? 11;
  const height = opts?.height ?? fontSize * 1.2;
  return {
    text,
    x,
    y,
    width,
    height,
    baselineY: opts?.baselineY ?? y + height * 0.8,
    fontSize,
    fontFamily: opts?.fontFamily ?? 'Helvetica',
    fontName: opts?.fontName ?? 'Helvetica',
    bold: opts?.bold ?? false,
    italic: opts?.italic ?? false,
    color: opts?.color ?? { r: 0, g: 0, b: 0, a: 255 },
    angleDeg: opts?.angleDeg ?? 0,
    ...opts,
  };
}

function makePage(
  partial: Partial<PdfPageRawLayout> & { textRuns: readonly PdfLayoutTextRun[] },
): PdfPageRawLayout {
  return {
    pageIndex: partial.pageIndex ?? 0,
    width: partial.width ?? 612,
    height: partial.height ?? 792,
    rotation: partial.rotation ?? 0,
    textRuns: partial.textRuns,
    lines: partial.lines ?? [],
    rects: partial.rects ?? [],
    images: partial.images ?? [],
    links: partial.links ?? [],
    backgroundImage: partial.backgroundImage,
  };
}

describe('pdf-layout-analyzer.util', () => {
  it('preserves distinct PDF font families without collapsing different fonts together', () => {
    expect(mapPdfFontToWord('Helvetica')).toBe('Helvetica');
    expect(mapPdfFontToWord('ArialMT')).toBe('Arial');
    expect(mapPdfFontToWord('Carlito')).toBe('Carlito');
    expect(mapPdfFontToWord('Calibri-Bold')).toBe('Calibri');
    expect(mapPdfFontToWord('TimesNewRomanPSMT')).toBe('Times New Roman');
    expect(mapPdfFontToWord('CourierNewPSMT')).toBe('Courier New');
    expect(mapPdfFontToWord('OpenSans-SemiBold')).toBe('Open Sans');
    expect(mapPdfFontToWord('Georgia')).toBe('Georgia');
    expect(mapPdfFontToWord('ABCDEF+SpaceGrotesk-Medium')).toBe('Space Grotesk');
  });

  it('keeps multiple font types distinct on the same page and tracks them in doc.fonts', () => {
    const page = makePage({
      textRuns: [
        run('Serif Heading', 72, 60, 140, { fontSize: 18, fontFamily: 'Georgia', bold: true }),
        run('Sans body text with ', 72, 100, 115, { fontSize: 11, fontFamily: 'Roboto' }),
        run('inline_code()', 188, 100, 82, { fontSize: 10.5, fontFamily: 'CourierNewPSMT' }),
      ],
    });
    const doc = analyzePdfLayout([page]);
    expect(doc.fonts).toContain('Georgia');
    expect(doc.fonts).toContain('Roboto');
    expect(doc.fonts).toContain('Courier New');

    const blocks = doc.pages[0].blocks as DocxParagraphBlock[];
    expect(blocks.length).toBe(2);
    const hRun = blocks[0].runs[0];
    expect(hRun.kind === 'text' && hRun.fontFamily).toBe('Georgia');
    const bodyRun0 = blocks[1].runs[0];
    const bodyRun1 = blocks[1].runs[1];
    expect(bodyRun0.kind === 'text' && bodyRun0.fontFamily).toBe('Roboto');
    expect(bodyRun1.kind === 'text' && bodyRun1.fontFamily).toBe('Courier New');
  });

  it('calibrates dense pages so all content fits strictly on the same single Word page', () => {
    // 46 lines spanning almost the entire 792pt height of a US Letter page.
    const denseRuns: PdfLayoutTextRun[] = [];
    for (let i = 0; i < 46; i++) {
      denseRuns.push(
        run(`Line ${i + 1}: Compact financial specification entry for page fit check.`, 48, 28 + i * 16, 480, {
          fontSize: 11,
        }),
      );
    }
    const page = makePage({ width: 612, height: 792, textRuns: denseRuns });
    const doc = analyzePdfLayout([page]);
    expect(doc.pages.length).toBe(1);
    const outPage = doc.pages[0];
    const availHeight = outPage.heightPt - outPage.margins.topPt - outPage.margins.bottomPt;
    const totalEstimated = outPage.blocks.reduce((sum, b) => {
      if (b.kind !== 'paragraph') return sum;
      return sum + b.spaceBeforePt + b.spaceAfterPt + (b.lineHeightPt ?? 12.5);
    }, 0);
    expect(totalEstimated).toBeLessThanOrEqual(availHeight);
  });

  it('maintains actual PDF top and bottom margins instead of collapsing top margin', () => {
    const page = makePage({
      width: 612,
      height: 792,
      textRuns: [
        // Content starts at y=120pt (large 1.67" top margin) and ends around y=720pt (1" bottom margin).
        run('Document Title With Generous Top Margin', 72, 120, 320, {
          fontSize: 16,
          bold: true,
        }),
        run('First paragraph of body text on the page.', 72, 160, 440, { fontSize: 11 }),
        run('Closing footer line near the bottom margin.', 72, 706, 300, {
          fontSize: 11,
          height: 14,
        }),
      ],
    });
    const doc = analyzePdfLayout([page]);
    const outPage = doc.pages[0];
    // Top margin should match the PDF's actual 120pt top edge (never collapsed to 12-84pt).
    expect(outPage.margins.topPt).toBe(120);
    // Left margin should match the PDF's actual 72pt left edge.
    expect(outPage.margins.leftPt).toBe(72);
    // Bottom margin should match the PDF's actual ~72pt bottom edge (minus tiny 6pt safety cushion).
    expect(outPage.margins.bottomPt).toBeGreaterThanOrEqual(60);
    expect(outPage.margins.bottomPt).toBeLessThanOrEqual(72);
  });

  it('prevents cumulative single-line vertical drift so content lands at the exact PDF bottom margin without spilling to page 2', () => {
    // 35 distinct short lines spaced 18pt apart from y=72 to y=684+13=697 (PDF bottom margin = 95pt).
    const lines: PdfLayoutTextRun[] = [];
    for (let i = 0; i < 35; i++) {
      lines.push(
        run(`Item ${i + 1}: Short single-line entry`, 72, 72 + i * 18, 190, {
          fontSize: 11,
          height: 10, // Tight PDF glyph ink box (shorter than Word's auto line box!)
        }),
      );
    }
    const page = makePage({ width: 612, height: 792, textRuns: lines });
    const doc = analyzePdfLayout([page]);
    const outPage = doc.pages[0];
    const paras = outPage.blocks as DocxParagraphBlock[];

    // Every single-line paragraph must carry an explicit exact lineHeightPt.
    expect(paras.every((p) => typeof p.lineHeightPt === 'number' && p.lineHeightPt > 0)).toBeTrue();

    // Total rendered Word height must match the PDF content span (~625pt) and fit inside margins.
    const totalWordHeight = paras.reduce(
      (sum, p) => sum + p.spaceBeforePt + (p.lineHeightPt ?? 0),
      0,
    );
    const availableWordHeight =
      outPage.heightPt - outPage.margins.topPt - outPage.margins.bottomPt;
    expect(totalWordHeight).toBeLessThanOrEqual(availableWordHeight);
    // Must not over-compress upward and leave excessive extra bottom margin:
    // actual PDF content span is (684 + 10) - 72 = 622pt, minus ~7-8pt safety headroom.
    expect(totalWordHeight).toBeGreaterThanOrEqual(612);
    // Both top (72pt) and bottom (~91-95pt) margins remain faithful to the actual PDF.
    expect(outPage.margins.topPt).toBe(72);
    expect(outPage.margins.bottomPt).toBeGreaterThanOrEqual(85);
    expect(outPage.margins.bottomPt).toBeLessThanOrEqual(96);
  });

  it('detects headings, merges wrapped prose paragraphs, preserves inline bold/color, and keeps short lines separate', () => {
    const page = makePage({
      textRuns: [
        // Centered document heading (22pt bold blue)
        run('Quarterly Financial Report', 180, 60, 252, {
          fontSize: 22,
          bold: true,
          color: { r: 29, g: 78, b: 216, a: 255 },
        }),
        // Two wrapped prose lines (reaching near right margin x=540) with inline bold run
        run('Revenue grew ', 72, 110, 82, { fontSize: 11 }),
        run('28% year-over-year', 154, 110, 115, { fontSize: 11, bold: true }),
        run(' driven by strong enterprise adoption across every regional market.', 269, 110, 271, {
          fontSize: 11,
        }),
        run('Operating margins expanded significantly during the fourth quarter.', 72, 126, 330, {
          fontSize: 11,
        }),
        // Separate paragraph after vertical gap
        run('Second paragraph after a clear gap.', 72, 160, 210, { fontSize: 11 }),
      ],
    });

    const doc = analyzePdfLayout([page], { title: 'Report' });
    expect(doc.pages.length).toBe(1);
    const blocks = doc.pages[0].blocks.filter(
      (b): b is DocxParagraphBlock => b.kind === 'paragraph',
    );
    expect(blocks.length).toBe(3);

    // Heading 1 centered with blue color preserved
    expect(blocks[0].headingLevel).toBe(1);
    expect(blocks[0].alignment).toBe('center');
    expect(blocks[0].runs[0].kind).toBe('text');
    if (blocks[0].runs[0].kind === 'text') {
      expect(blocks[0].runs[0].bold).toBeTrue();
      expect(blocks[0].runs[0].colorHex).toBe('1D4ED8');
      expect(blocks[0].runs[0].fontSizePt).toBe(22);
    }

    // Wrapped paragraph merged into ONE paragraph with 3 styled runs (regular, bold, regular)
    const paraText = blocks[1].runs
      .map((r) => (r.kind === 'text' ? r.text : ''))
      .join('');
    expect(paraText).toContain('28% year-over-year');
    expect(paraText).toContain('Operating margins expanded');
    expect(blocks[1].runs.some((r) => r.kind === 'text' && r.bold === true)).toBeTrue();

    // Second paragraph stays distinct with vertical spaceBefore
    expect(blocks[2].spaceBeforePt).toBeGreaterThan(10);
  });

  it('reconstructs bordered tables from vector grid lines with cell shading and colSpan', () => {
    const black = { r: 0, g: 0, b: 0, a: 255 };
    const lines: PdfLayoutLine[] = [
      // Horizontal borders at y=100, 125, 150, 175
      { x1: 72, y1: 100, x2: 522, y2: 100, thickness: 1, color: black, orientation: 'h' },
      { x1: 72, y1: 125, x2: 522, y2: 125, thickness: 1, color: black, orientation: 'h' },
      { x1: 72, y1: 150, x2: 522, y2: 150, thickness: 1, color: black, orientation: 'h' },
      { x1: 72, y1: 175, x2: 522, y2: 175, thickness: 1, color: black, orientation: 'h' },
      // Vertical borders at x=72, 272, 400, 522 (note: x=272 & x=400 skip row 0 to test merged banner row!)
      { x1: 72, y1: 100, x2: 72, y2: 175, thickness: 1, color: black, orientation: 'v' },
      { x1: 272, y1: 125, x2: 272, y2: 175, thickness: 1, color: black, orientation: 'v' },
      { x1: 400, y1: 125, x2: 400, y2: 175, thickness: 1, color: black, orientation: 'v' },
      { x1: 522, y1: 100, x2: 522, y2: 175, thickness: 1, color: black, orientation: 'v' },
    ];
    const rects: PdfLayoutRect[] = [
      {
        x: 72,
        y: 100,
        width: 450,
        height: 25,
        fillColor: { r: 30, g: 58, b: 138, a: 255 },
        strokeColor: null,
        strokeWidth: 0,
      },
    ];
    const page = makePage({
      lines,
      rects,
      textRuns: [
        run('Invoice Summary', 220, 106, 120, { bold: true, color: { r: 255, g: 255, b: 255, a: 255 } }),
        run('Item', 80, 131, 40, { bold: true }),
        run('Qty', 280, 131, 30, { bold: true }),
        run('Amount', 440, 131, 50, { bold: true }),
        run('Design Consulting', 80, 156, 110),
        run('10', 280, 156, 18),
        run('$1,500.00', 440, 156, 65),
      ],
    });

    const doc = analyzePdfLayout([page]);
    expect(doc.stats.tableCount).toBe(1);
    const table = doc.pages[0].blocks.find(
      (b): b is DocxTableBlock => b.kind === 'table' && !b.isLayoutGrid,
    );
    expect(table).toBeDefined();
    expect(table!.rows.length).toBe(3);
    // Row 0 merged across all 3 columns with navy shading
    expect(table!.rows[0].cells.length).toBe(1);
    expect(table!.rows[0].cells[0].colSpan).toBe(3);
    expect(table!.rows[0].cells[0].shadingFill).toBe('1E3A8A');
    // Row 1 & 2 have 3 columns each
    expect(table!.rows[1].cells.length).toBe(3);
    expect(table!.rows[2].cells.length).toBe(3);
  });

  it('reconstructs borderless columnar tables with right-aligned currency columns', () => {
    const page = makePage({
      textRuns: [
        run('Description', 72, 100, 75, { bold: true }),
        run('Hours', 310, 100, 40, { bold: true }),
        run('Total', 485, 100, 45, { bold: true }),

        run('Frontend Architecture', 72, 120, 135),
        run('12', 332, 120, 18),
        run('$2,400.00', 468, 120, 62),

        run('QA & Performance Audit', 72, 140, 145),
        run('8', 338, 140, 12),
        run('$1,600.00', 468, 140, 62),
      ],
    });

    const doc = analyzePdfLayout([page]);
    const table = doc.pages[0].blocks.find(
      (b): b is DocxTableBlock => b.kind === 'table' && !b.isLayoutGrid,
    );
    expect(table).toBeDefined();
    expect(table!.columnWidthsPt.length).toBe(3);
    expect(table!.rows.length).toBe(3);
    const amountBlock = table!.rows[1].cells[2].blocks[0] as DocxParagraphBlock;
    expect(amountBlock.alignment).toBe('right');
  });

  it('detects two-column sidebar layouts as borderless layout grids with sidebar shading', () => {
    const rects: PdfLayoutRect[] = [
      {
        x: 36,
        y: 50,
        width: 170,
        height: 400,
        fillColor: { r: 241, g: 245, b: 249, a: 255 },
        strokeColor: null,
        strokeWidth: 0,
      },
    ];
    const page = makePage({
      rects,
      textRuns: [
        // Left sidebar column
        run('SKILLS', 50, 70, 50, { bold: true, fontSize: 12 }),
        run('TypeScript & Angular', 50, 92, 130),
        run('WebAssembly & Canvas', 50, 112, 138),
        // Right main column (long prose)
        run('EXPERIENCE', 240, 70, 95, { bold: true, fontSize: 12 }),
        run(
          'Led the frontend architecture for a privacy-first browser document suite used worldwide.',
          240,
          92,
          320,
        ),
        run(
          'Engineered client-side PDF rendering and layout conversion pipelines without backend servers.',
          240,
          112,
          320,
        ),
      ],
    });

    const doc = analyzePdfLayout([page]);
    const grid = doc.pages[0].blocks.find(
      (b): b is DocxTableBlock => b.kind === 'table' && b.isLayoutGrid,
    );
    expect(grid).toBeDefined();
    expect(grid!.rows[0].cells.length).toBe(2);
    expect(grid!.rows[0].cells[0].shadingFill).toBe('F1F5F9');
  });

  it('preserves left + right split lines using a right-aligned tab stop', () => {
    const page = makePage({
      textRuns: [
        run('Senior Frontend Engineer', 72, 100, 155, { bold: true }),
        run('Jan 2022 – Present', 435, 100, 105),
      ],
    });

    const doc = analyzePdfLayout([page]);
    const para = doc.pages[0].blocks[0] as DocxParagraphBlock;
    expect(para.kind).toBe('paragraph');
    expect(para.tabStops?.length).toBe(1);
    expect(para.tabStops?.[0].align).toBe('right');
    expect(para.runs.some((r) => r.kind === 'tab')).toBeTrue();
  });

  it('normalizes private-use Wingdings bullets, detects underlines and hyperlinks', () => {
    const page = makePage({
      lines: [
        {
          x1: 120,
          y1: 112,
          x2: 220,
          y2: 112,
          thickness: 0.75,
          color: { r: 29, g: 78, b: 216, a: 255 },
          orientation: 'h',
        },
      ],
      links: [
        { x: 118, y: 98, width: 104, height: 16, url: 'https://example.com' },
      ],
      textRuns: [
        run('\uF0B7 Visit ', 72, 100, 46),
        run('example.com', 120, 100, 100, { color: { r: 29, g: 78, b: 216, a: 255 } }),
      ],
    });

    const doc = analyzePdfLayout([page]);
    const para = doc.pages[0].blocks[0] as DocxParagraphBlock;
    expect(para.hangingIndentPt).toBeGreaterThan(0);
    const firstRun = para.runs[0];
    expect(firstRun.kind === 'text' && firstRun.text.startsWith('•')).toBeTrue();
    const linkRun = para.runs.find((r) => r.kind === 'text' && r.linkUrl);
    expect(linkRun?.kind === 'text' && linkRun.linkUrl).toBe('https://example.com');
    expect(linkRun?.kind === 'text' && linkRun.underline).toBeTrue();
  });

  it('builds positioned frames in exact layout mode', () => {
    const page = makePage({
      textRuns: [
        run('Flyer Title', 200, 80, 180, { fontSize: 24, bold: true }),
        run('Bottom Note', 50, 700, 100, { fontSize: 10 }),
      ],
    });

    const doc = analyzePdfLayout([page], { mode: 'exact' });
    expect(doc.mode).toBe('exact');
    const paras = doc.pages[0].blocks as DocxParagraphBlock[];
    expect(paras.length).toBe(2);
    expect(paras[0].frame?.xPt).toBeCloseTo(200, 0);
    expect(paras[0].frame?.yPt).toBeCloseTo(80, 0);
    expect(paras[1].frame?.yPt).toBeCloseTo(700, 0);
  });

  it('converts pdf.js items and OCR word boxes into PdfPageRawLayout', () => {
    const pdfjsPage = pdfjsItemsToRawPage(0, 612, 792, [
      { str: 'Hello', fontName: 'Arial-Bold', height: 14, width: 40, transform: [14, 0, 0, 14, 72, 700] },
    ]);
    expect(pdfjsPage.textRuns.length).toBe(1);
    expect(pdfjsPage.textRuns[0].bold).toBeTrue();
    expect(pdfjsPage.textRuns[0].x).toBe(72);

    const ocrPage = ocrWordsToRawPage(0, 612, 792, 1224, 1584, [
      { text: 'Scanned', confidence: 95, x0: 144, y0: 200, x1: 280, y1: 240 },
      { text: 'Heading', confidence: 96, x0: 296, y0: 200, x1: 440, y1: 240 },
    ]);
    expect(ocrPage.textRuns.length).toBe(2);
    expect(ocrPage.textRuns[0].x).toBeCloseTo(72, 1);
    expect(ocrPage.textRuns[0].y).toBeCloseTo(100, 1);
  });

  it('preserves shaded XML code blocks with blue left accent bar, blank lines, multi-level indentation, and multi-page continuation', () => {
    const codeRect: PdfLayoutRect = {
      x: 72,
      y: 96,
      width: 468,
      height: 220,
      fillColor: { r: 241, g: 245, b: 249, a: 255 },
      strokeColor: null,
      strokeWidth: 0,
    };
    const blueLeftAccent: PdfLayoutLine = {
      x1: 72,
      y1: 96,
      x2: 72,
      y2: 316,
      thickness: 3,
      color: { r: 37, g: 99, b: 235, a: 255 },
      orientation: 'v',
    };

    // Page 1: Mix of leading-space-encoded indentation (same x=84) and x-shifted indentation
    const page1 = makePage({
      pageIndex: 0,
      rects: [codeRect],
      lines: [blueLeftAccent],
      textRuns: [
        run('2.2 Maven Dependencies (Spring Boot 3+, Java 21)', 72, 62, 340, {
          fontSize: 15,
          bold: true,
        }),
        run('<!-- pom.xml -->', 84, 108, 96, { fontSize: 10, fontFamily: 'JetBrainsMono' }),
        run('<properties>', 84, 122, 72, { fontSize: 10, fontFamily: 'JetBrainsMono' }),
        // Leading spaces at origin x=84 (4 spaces * 6pt = +24pt)
        run('    <java.version>21</java.version>', 84, 136, 210, {
          fontSize: 10,
          fontFamily: 'JetBrainsMono',
        }),
        // Blank line gap before <dependencies> (y jumps from 150 to 178)
        run('</properties>', 84, 150, 78, { fontSize: 10, fontFamily: 'JetBrainsMono' }),
        run('<dependencies>', 84, 178, 84, { fontSize: 10, fontFamily: 'JetBrainsMono' }),
        run('<dependency>', 108, 192, 72, { fontSize: 10, fontFamily: 'JetBrainsMono' }),
        run('<groupId>org.springframework.boot</groupId>', 132, 206, 258, {
          fontSize: 10,
          fontFamily: 'JetBrainsMono',
        }),
        run('</dependency>', 108, 220, 78, { fontSize: 10, fontFamily: 'JetBrainsMono' }),
      ],
    });

    // Page 2: Continuation code box where ALL lines start at indent level 1 or 2
    const page2 = makePage({
      pageIndex: 1,
      rects: [{ ...codeRect, y: 54, height: 110 }],
      lines: [{ ...blueLeftAccent, y1: 54, y2: 164 }],
      textRuns: [
        run('<groupId>io.lettuce</groupId>', 132, 66, 174, {
          fontSize: 10,
          fontFamily: 'JetBrainsMono',
        }),
        run('</dependency>', 108, 80, 78, { fontSize: 10, fontFamily: 'JetBrainsMono' }),
      ],
    });

    const doc = analyzePdfLayout([page1, page2]);
    // Code block container should not inflate data tableCount
    expect(doc.stats.tableCount).toBe(0);

    const codeTable1 = doc.pages[0].blocks.find(
      (b): b is DocxTableBlock => b.kind === 'table' && Boolean(b.isCodeBlock),
    );
    expect(codeTable1).toBeDefined();
    const cell1 = codeTable1!.rows[0].cells[0];
    expect(cell1.shadingFill).toBe('F1F5F9');
    expect(cell1.borders?.left?.color).toBe('2563EB');
    expect(cell1.borders?.left?.style).toBe('single');

    const lines1 = (cell1.blocks as DocxParagraphBlock[]).map((p) =>
      p.runs.map((r) => (r.kind === 'text' ? r.text : '')).join(''),
    );
    expect(lines1[0]).toBe('<!-- pom.xml -->');
    expect(lines1[1]).toBe('<properties>');
    expect(lines1[2]).toBe('    <java.version>21</java.version>');
    expect(lines1[3]).toBe('</properties>');
    // Blank line preserved between </properties> and <dependencies>
    expect(lines1[4]).toBe('');
    expect(lines1[5]).toBe('<dependencies>');
    expect(lines1[6]).toBe('    <dependency>');
    expect(lines1[7]).toBe('        <groupId>org.springframework.boot</groupId>');

    // Every code run disables Word spellcheck squiggles
    const firstCodeRun = (cell1.blocks[0] as DocxParagraphBlock).runs[0];
    expect(firstCodeRun.kind === 'text' && firstCodeRun.noProof).toBeTrue();

    // Page 2 keeps outer 72pt box margin AND preserves 8-space vs 4-space continuation indentation!
    expect(doc.pages[1].margins.leftPt).toBe(72);
    const codeTable2 = doc.pages[1].blocks.find(
      (b): b is DocxTableBlock => b.kind === 'table' && Boolean(b.isCodeBlock),
    );
    expect(codeTable2).toBeDefined();
    const lines2 = (codeTable2!.rows[0].cells[0].blocks as DocxParagraphBlock[]).map((p) =>
      p.runs.map((r) => (r.kind === 'text' ? r.text : '')).join(''),
    );
    expect(lines2[0]).toMatch(/^\s{6,10}<groupId>io\.lettuce<\/groupId>$/);
    expect(lines2[1]).toMatch(/^\s{3,6}<\/dependency>$/);
  });

  it('preserves YAML/YML and JSON indentation without turning them into bullet lists or borderless tables', () => {
    const page = makePage({
      textRuns: [
        // YAML block (with list item `- host:` and inline `# comment` gap)
        run('spring:', 72, 80, 42, { fontSize: 10, fontFamily: 'Consolas' }),
        run('data:', 84, 94, 30, { fontSize: 10, fontFamily: 'Consolas' }),
        run('redis:', 96, 108, 36, { fontSize: 10, fontFamily: 'Consolas' }),
        run('host: localhost', 108, 122, 90, { fontSize: 10, fontFamily: 'Consolas' }),
        run('port: 6379', 108, 136, 60, { fontSize: 10, fontFamily: 'Consolas' }),
        run('# Redis port', 192, 136, 72, { fontSize: 10, fontFamily: 'Consolas' }),
        run('- host: 10.0.0.1', 108, 150, 96, { fontSize: 10, fontFamily: 'Consolas' }),

        // Prose separator paragraph
        run(
          'Below is the equivalent JSON configuration payload used by the client service during startup.',
          72,
          190,
          450,
          { fontSize: 11, fontFamily: 'Arial' },
        ),

        // Unboxed JSON block
        run('{', 72, 225, 6, { fontSize: 10, fontFamily: 'Courier New' }),
        run('"redis": {', 84, 239, 60, { fontSize: 10, fontFamily: 'Courier New' }),
        run('"timeout": 2000,', 96, 253, 96, { fontSize: 10, fontFamily: 'Courier New' }),
        run('}', 84, 267, 6, { fontSize: 10, fontFamily: 'Courier New' }),
        run('}', 72, 281, 6, { fontSize: 10, fontFamily: 'Courier New' }),
      ],
    });

    const doc = analyzePdfLayout([page]);
    // Neither YAML nor JSON should be turned into a borderless data table
    expect(doc.stats.tableCount).toBe(0);

    const paras = doc.pages[0].blocks.filter(
      (b): b is DocxParagraphBlock => b.kind === 'paragraph',
    );
    const texts = paras.map((p) =>
      p.runs.map((r) => (r.kind === 'text' ? r.text : '')).join(''),
    );

    expect(texts).toContain('spring:');
    expect(texts).toContain('  data:');
    expect(texts).toContain('    redis:');
    expect(texts).toContain('      - host: 10.0.0.1');
    // YAML `- host:` must NOT be given a prose list hanging indent
    const yamlDashPara = paras.find((p) =>
      p.runs.some((r) => r.kind === 'text' && r.text.includes('- host: 10.0.0.1')),
    );
    expect(yamlDashPara?.hangingIndentPt).toBeUndefined();
    // Aligned YAML inline comment preserved on the same line with multiple spaces
    const portLine = texts.find((t) => t.includes('port: 6379'));
    expect(portLine).toMatch(/^ {6}port: 6379 {3,}# Redis port$/);

    // JSON hierarchy preserved
    expect(texts).toContain('{');
    expect(texts).toContain('  "redis": {');
    expect(texts).toContain('    "timeout": 2000,');
  });

  it('auto-fits wide code lines for Courier New fallback and calibrates full mixed prose+code pages to never overflow onto an extra page', () => {
    const codeRect: PdfLayoutRect = {
      x: 54,
      y: 230,
      width: 504,
      height: 518,
      fillColor: { r: 241, g: 245, b: 249, a: 255 },
      strokeColor: null,
      strokeWidth: 0,
    };
    const wideXmlLine =
      '        <artifactId>spring-boot-starter-data-redis-reactive-cluster-telemetry-config</artifactId>';
    const runs: PdfLayoutTextRun[] = [
      // Dense 3-line prose paragraph reaching close to right margin (prone to +1 wrap under wider substitute fonts)
      run(
        'For high-throughput payment gateways handling 50 K concurrent requests per second across clusters:',
        54,
        48,
        494,
        { fontSize: 11, fontFamily: 'Carlito' },
      ),
      run(
        'Jedis allocates 50 K threads x 32 KB per connection resulting in ~1.5 GB just for Redis sockets',
        54,
        63,
        492,
        { fontSize: 11, fontFamily: 'Carlito' },
      ),
      run(
        'while Lettuce multiplexes 1-10 non-blocking Netty connections consuming under ~100 KB total.',
        54,
        78,
        476,
        { fontSize: 11, fontFamily: 'Carlito' },
      ),
      run('2.2 Maven Dependencies (Spring Boot 3+, Java 21)', 54, 192, 360, {
        fontSize: 15,
        bold: true,
      }),
    ];

    // 36 code lines filling the shaded box down to y=742 on a 792pt page
    for (let i = 0; i < 36; i++) {
      const text = i === 10 ? wideXmlLine : `    <property.item.${i}>enabled</property.item.${i}>`;
      runs.push(
        run(text, 66, 240 + i * 13.8, Math.min(480, text.length * 5.0), {
          fontSize: 10,
          fontFamily: 'JetBrainsMono',
        }),
      );
    }

    const page1 = makePage({ pageIndex: 0, width: 612, height: 792, rects: [codeRect], textRuns: runs });
    const page2 = makePage({
      pageIndex: 1,
      width: 612,
      height: 792,
      textRuns: [
        run('Next chapter page with shorter ragged-right line.', 54, 48, 280, { fontSize: 11 }),
      ],
    });

    const doc = analyzePdfLayout([page1, page2]);
    expect(doc.pages.length).toBe(2);

    // Consecutive pages with identical 54pt left margin share consistent rightPt regardless of ragged line maxX
    expect(doc.pages[0].margins.leftPt).toBe(54);
    expect(doc.pages[1].margins.leftPt).toBe(54);
    expect(doc.pages[0].margins.rightPt).toBe(doc.pages[1].margins.rightPt);

    // Wide 97-char code line must have its fontSizePt scaled so even wide Courier New (0.605em) never wraps to 2 lines
    const codeTable = doc.pages[0].blocks.find(
      (b): b is DocxTableBlock => b.kind === 'table' && Boolean(b.isCodeBlock),
    )!;
    expect(codeTable).toBeDefined();
    const cell = codeTable.rows[0].cells[0];
    const innerCellWidth =
      cell.widthPt - (cell.paddingPt?.left ?? 0) - (cell.paddingPt?.right ?? 0);
    const widePara = (cell.blocks as DocxParagraphBlock[])[10];
    const wideRun = widePara.runs[0];
    expect(wideRun.kind).toBe('text');
    if (wideRun.kind === 'text') {
      expect(wideRun.text.length * (wideRun.fontSizePt ?? 10) * 0.605).toBeLessThanOrEqual(
        innerCellWidth + 1,
      );
    }
  });

  it('preserves resume skill lines separately, keeps wrapped bullet endings attached, and aligns multi-line job headers with right tab stops instead of pulling dates up', () => {
    const black = { r: 0, g: 0, b: 0, a: 255 };
    const page = makePage({
      width: 612,
      height: 792,
      lines: [
        // CSS-offset underline 3.4pt below 8.5pt subheading baseline (y=248 + 7.5 + 3.4 ≈ 258.9)
        { x1: 36, y1: 258.9, x2: 226, y2: 258.9, thickness: 0.75, color: black, orientation: 'h' },
      ],
      textRuns: [
        // TECHNICAL SKILLS: 4 distinct "Category: comma-separated skills" lines
        run(
          'Backend: Java, Spring Boot, Vert.x, Microservices, Spring Security, AWS, JWT, API Gateway, RabbitMQ, Kafka, Maven, Gradle',
          36,
          90,
          495,
          { fontSize: 9 },
        ),
        run('Frontend: Angular, TypeScript, HTML, CSS, Bootstrap, Font Awesome', 36, 105, 275, {
          fontSize: 9,
        }),
        run('Database: MySQL, Postgres, MongoDB, JDBC, Hibernate/JPA', 36, 120, 248, {
          fontSize: 9,
        }),
        run('Devops: Linux, Docker, CI/CD, GitHub Actions, AWS', 36, 135, 215, { fontSize: 9 }),

        // Job 1 ending bullet (line 1 wide, line 2 short continuation)
        run(
          '• Leverage Docker and AWS infrastructure to support containerized deployments and cloud scalability, contributing to maintainable environments with automated',
          44,
          175,
          524,
          { fontSize: 8.5 },
        ),
        run('deployment workflows and resilience.', 52, 187, 150, { fontSize: 8.5 }),

        // Job 2 two-line left + flush-right split header + underlined subheading
        run('Stellar Informatics Pvt. Ltd (BnkBlz, WebBlz) (Java Developer)', 36, 210, 265, {
          fontSize: 9.5,
        }),
        run('Noida, Sector 62', 504, 210, 72, { fontSize: 9 }),
        run('Java, Angular, Spring Boot, Spring Security, MySQL, AWS, CI/CD', 36, 224, 260, {
          fontSize: 9,
          bold: true,
        }),
        run('06/2024 - 05/2025', 496, 224, 80, { fontSize: 9 }),
        run('Some highlights of my skills and accomplishments:', 36, 248, 190, {
          fontSize: 8.5,
          height: 9.5,
          baselineY: 255.5,
        }),

        // Languages row (y=710) and Footer row (y=756) separated by 46pt gap
        run('English Proficient', 36, 710, 82, { fontSize: 8.5 }),
        run('Hindi Native', 200, 710, 58, { fontSize: 8.5 }),
        run('www.enhancv.com', 36, 756, 76, { fontSize: 7.5, baselineY: 762 }),
        run('Powered by', 436, 758, 48, { fontSize: 7.5, baselineY: 765 }),
      ],
    });

    const doc = analyzePdfLayout([page]);
    // Zero multi-column sidebar grids or borderless tables should be fabricated!
    expect(doc.stats.columnGridCount).toBe(0);
    expect(doc.stats.tableCount).toBe(0);

    const paras = doc.pages[0].blocks.filter(
      (b): b is DocxParagraphBlock => b.kind === 'paragraph',
    );
    const plainLines = paras.map((p) =>
      p.runs.map((r) => (r.kind === 'text' ? r.text : r.kind === 'tab' ? '\t' : '\n')).join(''),
    );

    // 1. All 4 skill lines stay distinct paragraphs (Frontend/Database/Devops never merged!)
    expect(plainLines.some((t) => t.startsWith('Backend:'))).toBeTrue();
    expect(
      plainLines.some((t) => t.startsWith('Frontend:') && !t.includes('Database:')),
    ).toBeTrue();
    expect(
      plainLines.some((t) => t.startsWith('Database:') && !t.includes('Devops:')),
    ).toBeTrue();
    expect(plainLines.some((t) => t.startsWith('Devops:'))).toBeTrue();

    // 2. Wrapped bullet continuation stayed merged with its bullet (not detached next to Noida!)
    const bulletLine = plainLines.find((t) => t.includes('Leverage Docker and AWS'));
    expect(bulletLine).toBeDefined();
    expect(bulletLine).toContain('deployment workflows and resilience.');
    expect(bulletLine).not.toContain('Noida');

    // 3. Both Job 2 header lines use right-aligned tab stops on their own respective lines
    const companyIdx = paras.findIndex((p) =>
      p.runs.some((r) => r.kind === 'text' && r.text.includes('Stellar Informatics')),
    );
    const stackIdx = paras.findIndex((p) =>
      p.runs.some((r) => r.kind === 'text' && r.text.includes('06/2024 - 05/2025')),
    );
    expect(companyIdx).toBeGreaterThan(-1);
    expect(stackIdx).toBe(companyIdx + 1);
    expect(plainLines[companyIdx]).toContain('\tNoida, Sector 62');
    expect(paras[companyIdx].tabStops?.[0]?.align).toBe('right');
    expect(plainLines[stackIdx]).toContain('\t06/2024 - 05/2025');
    expect(paras[stackIdx].tabStops?.[0]?.align).toBe('right');

    // 4. Subheading kept its inline underline
    const highlightsPara = paras.find((p) =>
      p.runs.some((r) => r.kind === 'text' && r.text.includes('Some highlights')),
    );
    expect(
      highlightsPara?.runs.some((r) => r.kind === 'text' && r.underline === true),
    ).toBeTrue();

    // 5. Languages and Footer each stayed single-line tab-stop rows
    expect(plainLines).toContain('English Proficient\tHindi Native');
    expect(plainLines).toContain('www.enhancv.com\tPowered by');
  });

  it('maps OCR words recognized inside an embedded image to page coordinates while filtering low-confidence noise and overlapping native text', () => {
    const existingNative = [run('Existing', 100, 200, 60, { fontSize: 12 })];
    const imageBox = { x: 100, y: 200, width: 300, height: 150 };

    const extracted = ocrWordsToImageRuns(
      imageBox,
      600,
      300,
      [
        // Overlaps existing native text at (100..160, 200..214) -> deduplicated
        { text: 'Existing', confidence: 95, x0: 10, y0: 4, x1: 110, y1: 28 },
        // Low-confidence photo noise -> filtered out
        { text: 'noise', confidence: 20, x0: 20, y0: 100, x1: 80, y1: 124 },
        // Confident text inside image -> mapped to exact page coords
        { text: 'Diagram', confidence: 92, x0: 40, y0: 120, x1: 160, y1: 150 },
        { text: 'Label', confidence: 88, x0: 180, y0: 120, x1: 260, y1: 150 },
      ],
      '',
      existingNative,
    );

    expect(extracted.length).toBe(2);
    expect(extracted[0].text).toBe('Diagram');
    expect(extracted[0].x).toBeCloseTo(120, 1);
    expect(extracted[0].y).toBeCloseTo(260, 1);
    expect(extracted[1].text).toBe('Label');
    expect(extracted[1].x).toBeCloseTo(190, 1);

    // Pure photograph with only 1-2 noisy characters returns empty so the image is kept intact
    const photoNoise = ocrWordsToImageRuns(
      imageBox,
      600,
      300,
      [{ text: '.', confidence: 80, x0: 50, y0: 50, x1: 54, y1: 54 }],
    );
    expect(photoNoise.length).toBe(0);
  });

  it('preserves leading inner padding on full-width shaded chapter banners instead of shifting the background right', () => {
    const navyBanner: PdfLayoutRect = {
      x: 54,
      y: 72,
      width: 504,
      height: 28,
      fillColor: { r: 15, g: 43, b: 91, a: 255 },
      strokeColor: null,
      strokeWidth: 0,
    };
    const page = makePage({
      width: 612,
      height: 792,
      rects: [navyBanner],
      textRuns: [
        // Text starts 16pt inside the navy banner (x=70 vs banner x=54)
        run('Chapter 1: Redis Fundamentals – From Zero to Expert', 70, 78, 390, {
          fontSize: 16,
          bold: true,
          color: { r: 255, g: 255, b: 255, a: 255 },
        }),
        run('1.1 What Is Redis? (And Why Did the World Adopt It?)', 54, 128, 340, {
          fontSize: 13,
          bold: true,
        }),
      ],
    });

    const doc = analyzePdfLayout([page]);
    const bannerPara = doc.pages[0].blocks[0] as DocxParagraphBlock;
    expect(bannerPara.shadingFill).toBe('0F2B5B');
    // Shading box stays anchored at the banner's left margin (0pt indent), while
    // the 16pt leading inner padding is preserved via firstLineIndentPt.
    expect(bannerPara.indentLeftPt).toBe(0);
    expect(bannerPara.firstLineIndentPt).toBe(16);
  });
});
