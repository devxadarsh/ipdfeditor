import { Injectable } from '@angular/core';
import {
  PDFDocument,
  PDFFont,
  PDFImage,
  PDFPage,
  StandardFonts,
  rgb,
} from 'pdf-lib';

export type PaperSize = 'a4' | 'letter';

export interface HtmlToPdfOptions {
  readonly paper?: PaperSize;
  readonly margin?: number;
  readonly title?: string;
}

interface TextBlock {
  readonly kind: 'heading' | 'paragraph' | 'list' | 'spacer';
  readonly text: string;
  readonly level?: number;
}

interface ImageBlock {
  readonly kind: 'image';
  readonly src: string;
  readonly alt: string;
}

interface TableBlock {
  readonly kind: 'table';
  readonly rows: string[][];
}

type Block = TextBlock | ImageBlock | TableBlock;

const PAGE_SIZES: Record<PaperSize, [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};

function sanitize(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/[^\u0000-\u00FF]/g, '?')
    .trim();
}

function sanitizePreserveSpaces(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/[^\u0000-\u00FF]/g, '?');
}

function isBlockTag(tag: string): boolean {
  return [
    'address', 'article', 'aside', 'blockquote', 'div', 'dl', 'dt', 'dd',
    'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3',
    'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre',
    'section', 'table', 'ul',
  ].includes(tag);
}

function collectBlocks(root: ParentNode): Block[] {
  const blocks: Block[] = [];
  let inlineBuffer = '';

  const flushInline = (): void => {
    const text = sanitize(inlineBuffer);
    inlineBuffer = '';
    if (text) {
      blocks.push({ kind: 'paragraph', text });
    }
  };

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      inlineBuffer += sanitizePreserveSpaces(node.textContent ?? '');
      return;
    }
    if (!(node instanceof Element)) return;
    const tag = node.tagName.toLowerCase();
    if (['script', 'style', 'noscript', 'template'].includes(tag)) return;

    if (tag === 'img') {
      flushInline();
      const src = node.getAttribute('src') ?? '';
      if (src) blocks.push({ kind: 'image', src, alt: node.getAttribute('alt') ?? '' });
      return;
    }
    if (tag === 'br' || tag === 'hr') {
      flushInline();
      blocks.push({ kind: 'spacer', text: '' });
      return;
    }
    if (tag === 'table') {
      flushInline();
      const rows: string[][] = [];
      for (const row of Array.from(node.querySelectorAll('tr'))) {
        const cells = Array.from(row.querySelectorAll('th,td')).map((cell) =>
          sanitize(cell.textContent ?? ''),
        );
        if (cells.some(Boolean)) rows.push(cells);
      }
      if (rows.length) blocks.push({ kind: 'table', rows });
      return;
    }
    if (/^h[1-6]$/.test(tag)) {
      flushInline();
      const text = sanitize(node.textContent ?? '');
      if (text) blocks.push({ kind: 'heading', text, level: Number(tag[1]) });
      for (const img of Array.from(node.querySelectorAll('img'))) {
        const src = img.getAttribute('src') ?? '';
        if (src) blocks.push({ kind: 'image', src, alt: img.getAttribute('alt') ?? '' });
      }
      return;
    }
    if (tag === 'li') {
      flushInline();
      const text = sanitize(node.textContent ?? '');
      if (text) blocks.push({ kind: 'list', text });
      for (const img of Array.from(node.querySelectorAll('img'))) {
        const src = img.getAttribute('src') ?? '';
        if (src) blocks.push({ kind: 'image', src, alt: img.getAttribute('alt') ?? '' });
      }
      return;
    }
    if (tag === 'pre') {
      flushInline();
      const rawLines = (node.textContent ?? '').split(/\r?\n/);
      for (const rawLine of rawLines) {
        const text = sanitize(rawLine);
        if (text) blocks.push({ kind: 'paragraph', text });
      }
      return;
    }

    if (isBlockTag(tag)) {
      flushInline();
      for (const child of Array.from(node.childNodes)) {
        walk(child);
      }
      flushInline();
      return;
    }

    for (const child of Array.from(node.childNodes)) {
      walk(child);
    }
  };

  walk(root);
  flushInline();
  return blocks;
}

function splitLongWord(
  word: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  if (font.widthOfTextAtSize(word, size) <= maxWidth) {
    return [word];
  }
  const parts: string[] = [];
  let piece = '';
  for (const char of word) {
    const candidate = piece + char;
    if (font.widthOfTextAtSize(candidate, size) > maxWidth && piece) {
      parts.push(piece);
      piece = char;
    } else {
      piece = candidate;
    }
  }
  if (piece) parts.push(piece);
  return parts;
}

function wrapText(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const rawWord of words) {
    for (const word of splitLongWord(rawWord, font, size, maxWidth)) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

function dataUrlBytes(src: string): { bytes: Uint8Array; type: 'png' | 'jpg' } | null {
  const match = /^data:image\/(png|jpeg|jpg);base64,(.+)$/i.exec(src);
  if (!match) return null;
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index);
    }
    return { bytes, type: match[1].toLowerCase() === 'png' ? 'png' : 'jpg' };
  } catch {
    return null;
  }
}

@Injectable({ providedIn: 'root' })
export class HtmlToPdfService {
  async render(html: string, options: HtmlToPdfOptions = {}): Promise<Uint8Array> {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const blocks = collectBlocks(parsed.body);
    if (!blocks.length) {
      throw new Error('No readable HTML content was found.');
    }

    const paper = options.paper ?? 'a4';
    const [pageWidth, pageHeight] = PAGE_SIZES[paper];
    const margin = Math.max(24, options.margin ?? 48);
    const contentWidth = pageWidth - margin * 2;
    const doc = await PDFDocument.create();
    doc.setProducer('iPDFEditor HTML renderer');
    doc.setCreator('iPDFEditor');
    if (options.title) doc.setTitle(options.title);

    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);

    let page: PDFPage = doc.addPage([pageWidth, pageHeight]);
    let y = pageHeight - margin;

    const newPage = (): void => {
      page = doc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    };

    const ensureSpace = (height: number): void => {
      if (y - height < margin) newPage();
    };

    for (const block of blocks) {
      if (block.kind === 'spacer') {
        y -= 10;
        continue;
      }

      if (block.kind === 'heading') {
        const level = block.level ?? 1;
        const size = [0, 24, 20, 17, 15, 13, 12][Math.min(6, level)];
        const font = bold;
        const lines = wrapText(block.text, font, size, contentWidth);
        ensureSpace(lines.length * size * 1.25 + 14);
        y -= 6;
        for (const line of lines) {
          ensureSpace(size * 1.3);
          page.drawText(line, {
            x: margin,
            y: y - size,
            size,
            font,
            color: rgb(0.1, 0.1, 0.12),
          });
          y -= size * 1.25;
        }
        y -= 6;
        continue;
      }

      if (block.kind === 'list') {
        const size = 11;
        const lines = wrapText(block.text, regular, size, contentWidth - 16);
        ensureSpace(Math.min(lines.length, 2) * size * 1.45 + 4);
        lines.forEach((line, index) => {
          ensureSpace(size * 1.5);
          if (index === 0) {
            page.drawText('-', { x: margin + 2, y: y - size, size, font: regular });
          }
          page.drawText(line, {
            x: margin + 16,
            y: y - size,
            size,
            font: regular,
            color: rgb(0.18, 0.18, 0.2),
          });
          y -= size * 1.45;
        });
        y -= 3;
        continue;
      }

      if (block.kind === 'paragraph') {
        const size = 11;
        const lines = wrapText(block.text, regular, size, contentWidth);
        ensureSpace(Math.min(lines.length, 2) * size * 1.5 + 6);
        for (const line of lines) {
          ensureSpace(size * 1.55);
          page.drawText(line, {
            x: margin,
            y: y - size,
            size,
            font: regular,
            color: rgb(0.18, 0.18, 0.2),
          });
          y -= size * 1.5;
        }
        y -= 6;
        continue;
      }

      if (block.kind === 'image') {
        const imageBytes = dataUrlBytes(block.src);
        if (!imageBytes) {
          const note = block.alt
            ? `[Image omitted: ${block.alt}]`
            : '[Remote or unsupported image omitted]';
          ensureSpace(18);
          page.drawText(note, {
            x: margin,
            y: y - 10,
            size: 9,
            font: regular,
            color: rgb(0.45, 0.45, 0.5),
          });
          y -= 18;
          continue;
        }
        let image: PDFImage;
        try {
          image =
            imageBytes.type === 'jpg'
              ? await doc.embedJpg(imageBytes.bytes)
              : await doc.embedPng(imageBytes.bytes);
        } catch {
          continue;
        }
        const maxWidth = contentWidth;
        const maxHeight = pageHeight - margin * 2;
        const scale = Math.min(
          1,
          maxWidth / Math.max(1, image.width),
          maxHeight / Math.max(1, image.height),
        );
        const drawWidth = image.width * scale;
        const drawHeight = image.height * scale;
        ensureSpace(drawHeight + 10);
        page.drawImage(image, {
          x: margin,
          y: y - drawHeight,
          width: drawWidth,
          height: drawHeight,
        });
        y -= drawHeight + 10;
        continue;
      }

      if (block.kind === 'table') {
        const columns = Math.max(1, ...block.rows.map((row) => row.length));
        const size = 9;
        const cellPadding = 4;
        const columnWidth = contentWidth / columns;
        const lineHeight = size * 1.35;

        for (const row of block.rows) {
          const wrapped = Array.from({ length: columns }, (_, index) =>
            wrapText(row[index] ?? '', regular, size, columnWidth - cellPadding * 2),
          );
          const rowHeight =
            Math.max(1, ...wrapped.map((lines) => lines.length)) * lineHeight + cellPadding * 2;
          ensureSpace(rowHeight + 1);
          const rowTop = y;
          for (let column = 0; column < columns; column++) {
            const x = margin + column * columnWidth;
            page.drawRectangle({
              x,
              y: rowTop - rowHeight,
              width: columnWidth,
              height: rowHeight,
              borderColor: rgb(0.78, 0.78, 0.8),
              borderWidth: 0.5,
            });
            let lineY = rowTop - cellPadding - size;
            for (const line of wrapped[column]) {
              page.drawText(line, {
                x: x + cellPadding,
                y: lineY,
                size,
                font: regular,
                color: rgb(0.18, 0.18, 0.2),
              });
              lineY -= lineHeight;
            }
          }
          y -= rowHeight;
        }
        y -= 10;
      }
    }

    return new Uint8Array(await doc.save({ useObjectStreams: true }));
  }
}
