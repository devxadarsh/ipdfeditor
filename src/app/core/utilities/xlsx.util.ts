import {
  attr,
  elementsByLocalName,
  firstByLocalName,
  readXml,
  resolveRelationshipPath,
  unzipOoxml,
  xmlEscape,
  OoxmlFiles,
} from './ooxml.util';
import { createZip, ZipEntry } from './zip.util';

export interface XlsxSheet {
  readonly name: string;
  readonly rows: string[][];
}

export interface XlsxWorkbook {
  readonly sheets: readonly XlsxSheet[];
}

function columnIndex(reference: string): number {
  const letters = reference.replace(/[^A-Z]/gi, '').toUpperCase();
  let index = 0;
  for (const letter of letters) {
    index = index * 26 + (letter.charCodeAt(0) - 64);
  }
  return Math.max(0, index - 1);
}

function columnName(index: number): string {
  let value = index + 1;
  let name = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name || 'A';
}

function sharedStrings(files: OoxmlFiles): string[] {
  const doc = readXml(files, 'xl/sharedStrings.xml');
  if (!doc) return [];
  return elementsByLocalName(doc, 'si').map((item) =>
    elementsByLocalName(item, 't')
      .map((text) => text.textContent ?? '')
      .join(''),
  );
}

function sheetPaths(files: OoxmlFiles): { name: string; path: string }[] {
  const workbook = readXml(files, 'xl/workbook.xml');
  const rels = readXml(files, 'xl/_rels/workbook.xml.rels');
  if (!workbook || !rels) return [];

  const relMap = new Map<string, string>();
  for (const relationship of elementsByLocalName(rels, 'Relationship')) {
    const id = attr(relationship, 'Id');
    const target = attr(relationship, 'Target');
    if (id && target) {
      relMap.set(id, resolveRelationshipPath('xl', target));
    }
  }

  const sheets: { name: string; path: string }[] = [];
  for (const sheet of elementsByLocalName(workbook, 'sheet')) {
    const name = attr(sheet, 'name') ?? 'Sheet';
    const relId = attr(sheet, 'id') ?? attr(sheet, 'r:id');
    const path = relId ? relMap.get(relId) : undefined;
    if (path) sheets.push({ name, path });
  }
  return sheets;
}

function cellValue(
  cell: Element,
  strings: readonly string[],
): string {
  const type = attr(cell, 't');
  const value = firstByLocalName(cell, 'v')?.textContent ?? '';
  if (type === 's') {
    const index = Number.parseInt(value, 10);
    return strings[index] ?? '';
  }
  if (type === 'inlineStr') {
    return elementsByLocalName(cell, 't')
      .map((text) => text.textContent ?? '')
      .join('');
  }
  if (type === 'b') {
    return value === '1' ? 'TRUE' : 'FALSE';
  }
  return value;
}

function readSheet(
  files: OoxmlFiles,
  path: string,
  strings: readonly string[],
): string[][] {
  const doc = readXml(files, path);
  if (!doc) return [];
  const rows: string[][] = [];
  for (const row of elementsByLocalName(doc, 'row')) {
    const values: string[] = [];
    for (const cell of elementsByLocalName(row, 'c')) {
      const reference = attr(cell, 'r') ?? 'A1';
      const index = columnIndex(reference);
      while (values.length <= index) values.push('');
      values[index] = cellValue(cell, strings);
    }
    if (values.some((value) => value !== '')) {
      rows.push(values);
    }
  }
  return rows;
}

export function readXlsx(bytes: Uint8Array): XlsxWorkbook {
  const files = unzipOoxml(bytes);
  const strings = sharedStrings(files);
  const sheets = sheetPaths(files).map((sheet) => ({
    name: sheet.name,
    rows: readSheet(files, sheet.path, strings),
  }));
  return { sheets };
}

export interface XlsxWriteSheet {
  readonly name: string;
  readonly rows: ReadonlyArray<ReadonlyArray<string | number | null>>;
}

function safeSheetName(name: string, index: number): string {
  const cleaned = name.replace(/[\\/?*[\]:]/g, ' ').trim();
  return (cleaned || `Sheet${index + 1}`).slice(0, 31);
}

function sheetXml(rows: ReadonlyArray<ReadonlyArray<string | number | null>>): string {
  const body = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((value, columnIndexValue) => {
          if (value === null || value === undefined || value === '') return '';
          const reference = `${columnName(columnIndexValue)}${rowIndex + 1}`;
          if (typeof value === 'number' && Number.isFinite(value)) {
            return `<c r="${reference}"><v>${value}</v></c>`;
          }
          return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(
            String(value),
          )}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${body}</sheetData>
</worksheet>`;
}

export function writeXlsx(sheets: readonly XlsxWriteSheet[]): Uint8Array {
  const safeSheets = sheets.length
    ? sheets
    : [{ name: 'Sheet1', rows: [['No data extracted']] }];
  const encoder = new TextEncoder();
  const entries: ZipEntry[] = [];
  const overrides = safeSheets
    .map(
      (_, index) =>
        `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('');

  entries.push({
    path: '[Content_Types].xml',
    data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${overrides}
</Types>`),
  });

  entries.push({
    path: '_rels/.rels',
    data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
  });

  const sheetEntries = safeSheets
    .map(
      (sheet, index) =>
        `<sheet name="${xmlEscape(safeSheetName(sheet.name, index))}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    )
    .join('');
  entries.push({
    path: 'xl/workbook.xml',
    data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetEntries}</sheets>
</workbook>`),
  });

  const relationships = safeSheets
    .map(
      (_, index) =>
        `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
    )
    .join('');
  entries.push({
    path: 'xl/_rels/workbook.xml.rels',
    data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships}</Relationships>`),
  });

  safeSheets.forEach((sheet, index) => {
    entries.push({
      path: `xl/worksheets/sheet${index + 1}.xml`,
      data: encoder.encode(sheetXml(sheet.rows)),
    });
  });

  return createZip(entries);
}

export function xlsxBlob(sheets: readonly XlsxWriteSheet[]): Blob {
  return new Blob([writeXlsx(sheets) as unknown as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
