import { strFromU8, unzipSync } from 'fflate';
import {
  buildStructuredDocxBytes,
  createDocxBlob,
  createDocxFromPages,
} from './docx.util';
import type { DocxDocumentModel } from '../models/docx-layout.models';

// Minimal valid 1x1 PNG bytes for image embedding verification.
const TINY_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120,
  156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69, 78, 68,
  174, 66, 96, 130,
]);

function parseXmlStrict(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const err = doc.querySelector('parsererror');
  expect(err).withContext(`XML parser error in:\n${xml}`).toBeNull();
  return doc;
}

describe('docx.util', () => {
  it('generates a well-formed OOXML package with styles, tables, images, links, and mixed page orientations', () => {
    const model: DocxDocumentModel = {
      title: 'Annual Report & Summary',
      defaultFont: 'Calibri',
      defaultFontSizePt: 11,
      fonts: ['Calibri', 'Arial', 'Georgia'],
      mode: 'flow',
      stats: {
        pageCount: 2,
        tableCount: 1,
        columnGridCount: 0,
        imageCount: 1,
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
              spaceAfterPt: 8,
              indentLeftPt: 0,
              indentRightPt: 0,
              shadingFill: '1E3A8A',
              runs: [
                {
                  kind: 'text',
                  text: 'Annual Report & Outlook\x07',
                  fontFamily: 'Arial',
                  fontSizePt: 20,
                  bold: true,
                  colorHex: 'FFFFFF',
                  noProof: true,
                },
              ],
            },
            {
              kind: 'paragraph',
              alignment: 'left',
              spaceBeforePt: 6,
              spaceAfterPt: 4,
              indentLeftPt: 0,
              indentRightPt: 0,
              tabStops: [{ posPt: 480, align: 'right' }],
              runs: [
                { kind: 'text', text: 'Prepared by ' },
                {
                  kind: 'text',
                  text: 'iPDFEditor',
                  bold: true,
                  underline: true,
                  linkUrl: 'https://example.com/report?a=1&b=2',
                },
                { kind: 'tab' },
                { kind: 'text', text: '2026', italic: true },
              ],
            },
            {
              kind: 'table',
              isLayoutGrid: false,
              indentLeftPt: 0,
              spaceBeforePt: 6,
              spaceAfterPt: 6,
              columnWidthsPt: [240, 240],
              rows: [
                {
                  isHeader: true,
                  cells: [
                    {
                      colSpan: 2,
                      widthPt: 480,
                      shadingFill: 'E2E8F0',
                      borders: {
                        top: { color: '94A3B8', sizePt: 1, style: 'single' },
                        bottom: { color: '94A3B8', sizePt: 1, style: 'single' },
                        left: { color: '94A3B8', sizePt: 1, style: 'single' },
                        right: { color: '94A3B8', sizePt: 1, style: 'single' },
                      },
                      blocks: [
                        {
                          kind: 'paragraph',
                          alignment: 'center',
                          spaceBeforePt: 0,
                          spaceAfterPt: 0,
                          indentLeftPt: 0,
                          indentRightPt: 0,
                          runs: [{ kind: 'text', text: 'Metrics', bold: true }],
                        },
                      ],
                    },
                  ],
                },
                {
                  cells: [
                    {
                      colSpan: 1,
                      widthPt: 240,
                      blocks: [
                        {
                          kind: 'paragraph',
                          alignment: 'left',
                          spaceBeforePt: 0,
                          spaceAfterPt: 0,
                          indentLeftPt: 0,
                          indentRightPt: 0,
                          runs: [{ kind: 'text', text: 'Users' }],
                        },
                      ],
                    },
                    {
                      colSpan: 1,
                      widthPt: 240,
                      blocks: [], // Empty cell must still receive a valid <w:p>
                    },
                  ],
                },
              ],
            },
            {
              kind: 'image',
              imageId: 'img1',
              mimeType: 'image/png',
              bytes: TINY_PNG,
              widthPt: 120,
              heightPt: 80,
              alignment: 'center',
              indentLeftPt: 0,
              spaceBeforePt: 8,
              spaceAfterPt: 8,
            },
            {
              kind: 'divider',
              colorHex: 'CBD5E1',
              sizePt: 1,
              indentLeftPt: 0,
              indentRightPt: 0,
              spaceBeforePt: 4,
              spaceAfterPt: 4,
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
              spaceAfterPt: 4,
              indentLeftPt: 0,
              indentRightPt: 0,
              runs: [{ kind: 'text', text: 'Landscape Appendix' }],
            },
          ],
        },
      ],
    };

    const bytes = buildStructuredDocxBytes(model);
    const files = unzipSync(bytes);

    expect(files['[Content_Types].xml']).toBeDefined();
    expect(files['_rels/.rels']).toBeDefined();
    expect(files['word/document.xml']).toBeDefined();
    expect(files['word/styles.xml']).toBeDefined();
    expect(files['word/settings.xml']).toBeDefined();
    expect(files['word/fontTable.xml']).toBeDefined();
    expect(files['word/_rels/document.xml.rels']).toBeDefined();
    expect(files['word/media/image1.png']).toBeDefined();
    expect(files['docProps/core.xml']).toBeDefined();
    expect(files['docProps/app.xml']).toBeDefined();

    // Every generated XML part must parse cleanly with zero XML errors.
    const docXml = strFromU8(files['word/document.xml']);
    const relsXml = strFromU8(files['word/_rels/document.xml.rels']);
    const stylesXml = strFromU8(files['word/styles.xml']);
    const contentTypesXml = strFromU8(files['[Content_Types].xml']);

    parseXmlStrict(docXml);
    parseXmlStrict(relsXml);
    parseXmlStrict(stylesXml);
    parseXmlStrict(contentTypesXml);
    parseXmlStrict(strFromU8(files['_rels/.rels']));
    parseXmlStrict(strFromU8(files['word/settings.xml']));
    const fontTableXml = strFromU8(files['word/fontTable.xml']);
    parseXmlStrict(fontTableXml);
    expect(fontTableXml).toContain('w:name="Calibri"');
    expect(fontTableXml).toContain('w:name="Arial"');
    expect(fontTableXml).toContain('w:name="Georgia"');
    expect(docXml).toContain('w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"');
    expect(relsXml).toContain('Target="fontTable.xml"');
    parseXmlStrict(strFromU8(files['docProps/core.xml']));
    parseXmlStrict(strFromU8(files['docProps/app.xml']));

    // Verify key structural elements exist in document.xml
    expect(docXml).toContain('w:val="Heading1"');
    expect(docXml).toContain('w:fill="1E3A8A"');
    expect(docXml).toContain('w:gridSpan w:val="2"');
    expect(docXml).toContain('<w:tblLayout w:type="fixed"/>');
    expect(docXml).toContain('<w:hyperlink');
    expect(docXml).toContain('<w:noProof/>');
    expect(docXml).toContain('<wp:inline');
    expect(docXml).toContain('w:orient="landscape"');
    // Illegal XML control char \x07 was stripped
    expect(docXml).not.toContain('\x07');
    // External hyperlink relationship properly escaped
    expect(relsXml).toContain('Target="https://example.com/report?a=1&amp;b=2"');
    expect(contentTypesXml).toContain('Extension="png"');
  });

  it('round-trips cleanly through Mammoth as a genuine structured Word document', async () => {
    const imported = (await import('mammoth')) as unknown as {
      default?: { convertToHtml: (input: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }> };
      convertToHtml?: (input: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }>;
    };
    const mammoth = imported.default ?? (imported as { convertToHtml: (input: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }> });
    const model: DocxDocumentModel = {
      title: 'Roundtrip Check',
      defaultFont: 'Arial',
      defaultFontSizePt: 11,
      fonts: ['Arial'],
      mode: 'flow',
      stats: {
        pageCount: 1,
        tableCount: 1,
        columnGridCount: 0,
        imageCount: 1,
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
              alignment: 'left',
              spaceBeforePt: 0,
              spaceAfterPt: 6,
              indentLeftPt: 0,
              indentRightPt: 0,
              runs: [{ kind: 'text', text: 'Project Overview', bold: true, fontSizePt: 20 }],
            },
            {
              kind: 'paragraph',
              alignment: 'left',
              spaceBeforePt: 4,
              spaceAfterPt: 6,
              indentLeftPt: 0,
              indentRightPt: 0,
              runs: [
                { kind: 'text', text: 'Visit ' },
                { kind: 'text', text: 'Docs', bold: true, linkUrl: 'https://example.com' },
              ],
            },
            {
              kind: 'table',
              isLayoutGrid: false,
              indentLeftPt: 0,
              spaceBeforePt: 4,
              spaceAfterPt: 4,
              columnWidthsPt: [200, 200],
              rows: [
                {
                  cells: [
                    {
                      colSpan: 1,
                      widthPt: 200,
                      blocks: [
                        {
                          kind: 'paragraph',
                          alignment: 'left',
                          spaceBeforePt: 0,
                          spaceAfterPt: 0,
                          indentLeftPt: 0,
                          indentRightPt: 0,
                          runs: [{ kind: 'text', text: 'Key' }],
                        },
                      ],
                    },
                    {
                      colSpan: 1,
                      widthPt: 200,
                      blocks: [
                        {
                          kind: 'paragraph',
                          alignment: 'right',
                          spaceBeforePt: 0,
                          spaceAfterPt: 0,
                          indentLeftPt: 0,
                          indentRightPt: 0,
                          runs: [{ kind: 'text', text: 'Value' }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            {
              kind: 'image',
              imageId: 'img-rt',
              mimeType: 'image/png',
              bytes: TINY_PNG,
              widthPt: 60,
              heightPt: 60,
              alignment: 'left',
              indentLeftPt: 0,
              spaceBeforePt: 4,
              spaceAfterPt: 4,
            },
          ],
        },
      ],
    };

    const bytes = buildStructuredDocxBytes(model);
    const arrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    const result = await mammoth.convertToHtml({ arrayBuffer });
    expect(result.value).toContain('<h1>');
    expect(result.value).toContain('Project Overview');
    expect(result.value).toContain('<a href="https://example.com">');
    expect(result.value).toContain('<table>');
    expect(result.value).toContain('<td><p>Key</p></td>');
    expect(result.value).toContain('<img src="data:image/png;base64,');
  });

  it('keeps backward-compatible createDocxBlob and createDocxFromPages working without fake blue titles', async () => {
    const blob = createDocxBlob('Line one\nLine two', 'MyDoc');
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const docXml = strFromU8(files['word/document.xml']);
    parseXmlStrict(docXml);
    expect(docXml).toContain('Line one');
    expect(docXml).toContain('Line two');
    expect(docXml).not.toContain('004AC6');

    const pagedBlob = createDocxFromPages([['Page 1 text'], ['Page 2 text']], 'Multi');
    const pagedFiles = unzipSync(new Uint8Array(await pagedBlob.arrayBuffer()));
    const pagedXml = strFromU8(pagedFiles['word/document.xml']);
    parseXmlStrict(pagedXml);
    expect(pagedXml).toContain('Page 1 text');
    expect(pagedXml).toContain('Page 2 text');
    expect(pagedXml).toContain('w:pageBreakBefore');
  });

  it('folds table spaceBefore into preceding paragraph spaceAfter and propagates pageBreakBefore into a page-starting table cell', () => {
    const model: DocxDocumentModel = {
      title: 'Table Spacing & Break Check',
      defaultFont: 'Calibri',
      defaultFontSizePt: 11,
      fonts: ['Calibri', 'Courier New'],
      mode: 'flow',
      stats: {
        pageCount: 2,
        tableCount: 0,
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
              headingLevel: 2,
              alignment: 'left',
              spaceBeforePt: 0,
              spaceAfterPt: 0,
              lineHeightPt: 18,
              indentLeftPt: 0,
              indentRightPt: 0,
              runs: [{ kind: 'text', text: '2.2 Maven Dependencies' }],
            },
            {
              kind: 'table',
              isLayoutGrid: false,
              isCodeBlock: true,
              indentLeftPt: 0,
              spaceBeforePt: 10, // Should fold into heading's w:after="200"
              spaceAfterPt: 0,
              columnWidthsPt: [468],
              rows: [
                {
                  cells: [
                    {
                      colSpan: 1,
                      widthPt: 468,
                      shadingFill: 'F1F5F9',
                      blocks: [
                        {
                          kind: 'paragraph',
                          isCode: true,
                          alignment: 'left',
                          spaceBeforePt: 0,
                          spaceAfterPt: 0,
                          lineHeightPt: 13,
                          indentLeftPt: 0,
                          indentRightPt: 0,
                          runs: [{ kind: 'text', text: '<properties>', fontFamily: 'Courier New', noProof: true }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          pageIndex: 1,
          widthPt: 612,
          heightPt: 792,
          landscape: false,
          margins: { topPt: 54, rightPt: 54, bottomPt: 54, leftPt: 54 },
          blocks: [
            {
              kind: 'table',
              isLayoutGrid: false,
              isCodeBlock: true,
              indentLeftPt: 0,
              spaceBeforePt: 0,
              spaceAfterPt: 0,
              columnWidthsPt: [468],
              rows: [
                {
                  cells: [
                    {
                      colSpan: 1,
                      widthPt: 468,
                      shadingFill: 'F1F5F9',
                      blocks: [
                        {
                          kind: 'paragraph',
                          isCode: true,
                          alignment: 'left',
                          spaceBeforePt: 0,
                          spaceAfterPt: 0,
                          lineHeightPt: 13,
                          indentLeftPt: 0,
                          indentRightPt: 0,
                          runs: [{ kind: 'text', text: '    <groupId>io.lettuce</groupId>', fontFamily: 'Courier New', noProof: true }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const files = unzipSync(buildStructuredDocxBytes(model));
    const docXml = strFromU8(files['word/document.xml']);
    parseXmlStrict(docXml);
    // 10pt folded into preceding heading's w:after="200"
    expect(docXml).toContain('w:after="200"');
    // Page 2 table break uses <w:pageBreakBefore/> inside cell 0 instead of an extra <w:br w:type="page"/> paragraph
    expect(docXml).toContain('<w:pageBreakBefore/>');
    expect(docXml).not.toContain('w:type="page"');
  });

  it('prevents page-count inflation by sizing paragraph marks explicitly, disabling widowControl, capping w:bottom guard, and embedding mid-doc sectPr in the last paragraph', () => {
    const model: DocxDocumentModel = {
      title: 'Strict 1-to-1 Pagination Check',
      defaultFont: 'Calibri',
      defaultFontSizePt: 12,
      fonts: ['Calibri', 'Courier New'],
      mode: 'flow',
      stats: {
        pageCount: 2,
        tableCount: 0,
        columnGridCount: 0,
        imageCount: 0,
        headingCount: 0,
      },
      pages: [
        {
          pageIndex: 0,
          widthPt: 612,
          heightPt: 792,
          landscape: false,
          // Page 1 has topPt=54 and large visual bottomPt=140
          margins: { topPt: 54, rightPt: 54, bottomPt: 140, leftPt: 54 },
          blocks: [
            {
              kind: 'paragraph',
              isCode: true,
              alignment: 'left',
              spaceBeforePt: 0,
              spaceAfterPt: 0,
              lineHeightPt: 11,
              indentLeftPt: 0,
              indentRightPt: 0,
              runs: [
                {
                  kind: 'text',
                  text: '<java.version>21</java.version>',
                  fontFamily: 'Courier New',
                  fontSizePt: 9,
                  noProof: true,
                },
              ],
            },
          ],
        },
        {
          pageIndex: 1,
          widthPt: 612,
          heightPt: 792,
          landscape: false,
          // Page 2 has topPt=110 (chapter opener -> triggers mid-doc sectPr)
          margins: { topPt: 110, rightPt: 54, bottomPt: 72, leftPt: 54 },
          blocks: [
            {
              kind: 'paragraph',
              alignment: 'left',
              spaceBeforePt: 0,
              spaceAfterPt: 0,
              lineHeightPt: 14,
              indentLeftPt: 0,
              indentRightPt: 0,
              runs: [{ kind: 'text', text: 'Chapter 3', fontSizePt: 12 }],
            },
          ],
        },
      ],
    };

    const files = unzipSync(buildStructuredDocxBytes(model));
    const docXml = strFromU8(files['word/document.xml']);
    const stylesXml = strFromU8(files['word/styles.xml']);
    const parsedDoc = parseXmlStrict(docXml);
    parseXmlStrict(stylesXml);

    // 1. Default widow/orphan line pulling is disabled
    expect(stylesXml).toContain('<w:widowControl w:val="0"/>');

    // 2. Only 2 <w:p> elements exist across the entire 2-page body (mid-document
    //    <w:sectPr> was embedded directly inside Page 1's last <w:p> with zero extra <w:p>!)
    const bodyParagraphs = parsedDoc.getElementsByTagName('w:p');
    expect(bodyParagraphs.length).toBe(2);

    // 3. Page 1's 9pt code paragraph sizes its paragraph mark (<w:pPr><w:rPr>) to 18 half-pts (9pt)
    //    rather than inheriting the 12pt (24 half-pts) Normal style
    expect(docXml).toContain(
      '<w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:eastAsia="Courier New" w:cs="Courier New"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:sectPr>',
    );

    // 4. <w:pgMar> preserves exact w:top (1080 and 2200 twips) while capping w:bottom
    //    at 240 twips (12pt) so cross-platform font variance never trips an extra page
    expect(docXml).toContain('w:top="1080"');
    expect(docXml).toContain('w:top="2200"');
    expect(docXml).toContain('w:bottom="240"');
  });
});
