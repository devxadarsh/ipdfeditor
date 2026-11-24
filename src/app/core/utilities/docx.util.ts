// Client-side Microsoft Word (.docx) generator
// Operates 100% locally in the browser with zero server dependencies

import { createZip, ZipEntry } from './zip.util';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const PAGE_BREAK_XML =
  '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

function paragraphXml(text: string): string {
  return `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function buildDocxBlob(
  pages: ReadonlyArray<readonly string[]>,
  title: string,
): Blob {
  const encoder = new TextEncoder();

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const bodyParts: string[] = [];
  pages.forEach((lines, pageIndex) => {
    if (pageIndex > 0) {
      bodyParts.push(PAGE_BREAK_XML);
    }
    const cleaned = lines
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (cleaned.length === 0) {
      bodyParts.push('<w:p/>');
      return;
    }
    bodyParts.push(...cleaned.map(paragraphXml));
  });

  if (bodyParts.length === 0) {
    bodyParts.push('<w:p/>');
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr>
        <w:pStyle w:val="Heading1"/>
      </w:pPr>
      <w:r>
        <w:rPr>
          <w:b/>
          <w:sz w:val="36"/>
          <w:color w:val="004AC6"/>
        </w:rPr>
        <w:t>${escapeXml(title)}</w:t>
      </w:r>
    </w:p>
    ${bodyParts.join('\n')}
    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const entries: ZipEntry[] = [
    { path: '[Content_Types].xml', data: encoder.encode(contentTypesXml) },
    { path: '_rels/.rels', data: encoder.encode(rootRelsXml) },
    { path: 'word/document.xml', data: encoder.encode(documentXml) },
  ];

  const zipBytes = createZip(entries);
  return new Blob([zipBytes as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

/**
 * Creates a valid Microsoft Word (.docx) file Blob from text paragraphs.
 */
export function createDocxBlob(text: string, title = 'Converted Document'): Blob {
  const paragraphs = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return buildDocxBlob([paragraphs], title);
}

/**
 * Creates a valid Microsoft Word (.docx) file Blob from page-separated lines.
 * Each outer array item becomes a Word page.
 */
export function createDocxFromPages(
  pages: ReadonlyArray<readonly string[]>,
  title = 'Converted Document',
): Blob {
  return buildDocxBlob(pages, title);
}
