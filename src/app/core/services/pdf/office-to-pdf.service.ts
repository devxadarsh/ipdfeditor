import { Injectable, inject } from '@angular/core';
import { PDFDocument, PDFFont, StandardFonts, rgb } from 'pdf-lib';
import {
  attr,
  elementsByLocalName,
  firstByLocalName,
  readXml,
  unzipOoxml,
} from '../../utilities/ooxml.util';
import { readXlsx, XlsxWorkbook } from '../../utilities/xlsx.util';
import { HtmlToPdfService } from './html-to-pdf.service';

interface MammothModule {
  convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string }>;
}

const EMU_PER_POINT = 12700;

function paragraphText(paragraph: Element): string {
  return elementsByLocalName(paragraph, 't')
    .map((text) => text.textContent ?? '')
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function slideSize(files: Record<string, Uint8Array>): { width: number; height: number } {
  const presentation = readXml(files, 'ppt/presentation.xml');
  const size = presentation ? firstByLocalName(presentation, 'sldSz') : null;
  const cx = Number(attr(size, 'cx') ?? 0);
  const cy = Number(attr(size, 'cy') ?? 0);
  if (cx > 0 && cy > 0) {
    return { width: cx / EMU_PER_POINT, height: cy / EMU_PER_POINT };
  }
  return { width: 720, height: 540 };
}

function slidePaths(files: Record<string, Uint8Array>): string[] {
  return Object.keys(files)
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .sort((a, b) => {
      const aNumber = Number(a.match(/slide(\d+)\.xml/)?.[1] ?? 0);
      const bNumber = Number(b.match(/slide(\d+)\.xml/)?.[1] ?? 0);
      return aNumber - bNumber;
    });
}

function wrap(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

@Injectable({ providedIn: 'root' })
export class OfficeToPdfService {
  private readonly html = inject(HtmlToPdfService);

  async docxToPdf(bytes: Uint8Array): Promise<Uint8Array> {
    const imported = (await import('mammoth')) as unknown as {
      default?: MammothModule;
    } & MammothModule;
    const mammoth = imported.default ?? imported;
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
    if (!result.value.trim()) {
      throw new Error('No readable content was found in this Word document.');
    }
    return await this.html.render(
      `<article>${result.value}</article>`,
      { title: 'Word document' },
    );
  }

  async pptxToPdf(bytes: Uint8Array): Promise<Uint8Array> {
    const files = unzipOoxml(bytes);
    const paths = slidePaths(files);
    if (!paths.length) {
      throw new Error('No slides were found in this PowerPoint file.');
    }
    const { width, height } = slideSize(files);
    const output = await PDFDocument.create();
    output.setProducer('iPDFEditor PowerPoint renderer');
    output.setCreator('iPDFEditor');
    const regular = await output.embedFont(StandardFonts.Helvetica);
    const bold = await output.embedFont(StandardFonts.HelveticaBold);

    for (const path of paths) {
      const doc = readXml(files, path);
      if (!doc) continue;
      const page = output.addPage([width, height]);
      const shapes = elementsByLocalName(doc, 'sp');
      let drewShape = false;

      for (const shape of shapes) {
        const body = firstByLocalName(shape, 'txBody');
        if (!body) continue;
        const transform = firstByLocalName(shape, 'xfrm');
        const offset = transform ? firstByLocalName(transform, 'off') : null;
        const extent = transform ? firstByLocalName(transform, 'ext') : null;
        const x = Number(attr(offset, 'x') ?? width * EMU_PER_POINT * 0.08) / EMU_PER_POINT;
        const y = Number(attr(offset, 'y') ?? height * EMU_PER_POINT * 0.08) / EMU_PER_POINT;
        const boxWidth = Math.max(40, Number(attr(extent, 'cx') ?? width * EMU_PER_POINT * 0.84) / EMU_PER_POINT);
        const boxHeight = Math.max(20, Number(attr(extent, 'cy') ?? height * EMU_PER_POINT * 0.5) / EMU_PER_POINT);

        let textY = height - y - 12;
        for (const paragraph of elementsByLocalName(body, 'p')) {
          const text = paragraphText(paragraph);
          if (!text) continue;
          const properties = firstByLocalName(paragraph, 'rPr');
          const rawSize = Number(attr(properties, 'sz') ?? 1800);
          const size = Math.max(8, Math.min(40, rawSize / 100));
          const isBold = attr(properties, 'b') === '1';
          const font = isBold ? bold : regular;
          const lines = wrap(text, font, size, boxWidth - 8);
          for (const line of lines) {
            if (textY < height - y - boxHeight) break;
            page.drawText(line, {
              x,
              y: textY,
              size,
              font,
              color: rgb(0.12, 0.12, 0.15),
            });
            textY -= size * 1.3;
          }
          textY -= size * 0.3;
          drewShape = true;
        }
      }

      if (!drewShape) {
        const allText = elementsByLocalName(doc, 't')
          .map((node) => node.textContent ?? '')
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (allText) {
          let textY = height - 48;
          for (const line of wrap(allText, regular, 18, width - 80)) {
            if (textY < 40) break;
            page.drawText(line, {
              x: 40,
              y: textY,
              size: 18,
              font: regular,
              color: rgb(0.12, 0.12, 0.15),
            });
            textY -= 26;
          }
        }
      }
    }

    return new Uint8Array(await output.save({ useObjectStreams: true }));
  }

  async xlsxToPdf(bytes: Uint8Array): Promise<Uint8Array> {
    const workbook = readXlsx(bytes);
    if (!workbook.sheets.some((sheet) => sheet.rows.length)) {
      throw new Error('No readable cell data was found in this spreadsheet.');
    }
    const html = this.workbookHtml(workbook);
    return await this.html.render(html, { title: 'Spreadsheet' });
  }

  private workbookHtml(workbook: XlsxWorkbook): string {
    const MAX_ROWS = 2000;
    const MAX_COLUMNS = 40;
    const escape = (value: string) =>
      value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    return workbook.sheets
      .map((sheet) => {
        const rows = sheet.rows.slice(0, MAX_ROWS);
        const body = rows
          .map((row) => {
            const cells = row
              .slice(0, MAX_COLUMNS)
              .map((value) => `<td>${escape(value)}</td>`)
              .join('');
            return `<tr>${cells || '<td></td>'}</tr>`;
          })
          .join('');
        const truncated = sheet.rows.length > MAX_ROWS;
        return `<h2>${escape(sheet.name)}</h2><table>${body}</table>${
          truncated ? '<p>Rows after 2,000 were omitted.</p>' : ''
        }`;
      })
      .join('<hr/>');
  }
}
