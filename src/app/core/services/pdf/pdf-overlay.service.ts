import { Injectable, inject } from '@angular/core';
import {
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
  PDFFont,
  PDFImage,
} from 'pdf-lib';
import { PdfToolUtilsService } from './pdf-tool-utils.service';

export type OverlayPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'middle-left'
  | 'middle-center'
  | 'middle-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'
  | 'tile';

export type WatermarkKind = 'text' | 'image';

export interface WatermarkOptions {
  readonly kind: WatermarkKind;
  readonly text: string;
  readonly fontSize: number;
  readonly color: string;
  readonly opacity: number;
  readonly rotation: number;
  readonly position: OverlayPosition;
  readonly pageIndices: number[] | null;
  readonly imageBytes?: Uint8Array;
  readonly imageType?: 'png' | 'jpg';
  readonly imageScale: number;
}

export type PageNumberFormat =
  | 'n'
  | 'n-of-total'
  | 'page-n'
  | 'page-n-of-total';

export interface PageNumberOptions {
  readonly format: PageNumberFormat;
  readonly startAt: number;
  readonly position: 'top' | 'bottom';
  readonly align: 'left' | 'center' | 'right';
  readonly margin: number;
  readonly fontSize: number;
  readonly color: string;
  readonly pageIndices: number[] | null;
  readonly skipFirst: boolean;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const normalized = hex.replace('#', '').trim();
  const value =
    normalized.length === 3
      ? normalized
          .split('')
          .map((char) => char + char)
          .join('')
      : normalized.padEnd(6, '0').slice(0, 6);
  const parsed = Number.parseInt(value, 16);
  if (Number.isNaN(parsed)) return { r: 0, g: 0, b: 0 };
  return {
    r: ((parsed >> 16) & 255) / 255,
    g: ((parsed >> 8) & 255) / 255,
    b: (parsed & 255) / 255,
  };
}

function positionPoint(
  position: OverlayPosition,
  pageWidth: number,
  pageHeight: number,
  itemWidth: number,
  itemHeight: number,
  margin: number,
): { x: number; y: number } {
  const left = margin;
  const right = pageWidth - itemWidth - margin;
  const centerX = (pageWidth - itemWidth) / 2;
  const top = pageHeight - itemHeight - margin;
  const bottom = margin;
  const middleY = (pageHeight - itemHeight) / 2;

  switch (position) {
    case 'top-left':
      return { x: left, y: top };
    case 'top-center':
      return { x: centerX, y: top };
    case 'top-right':
      return { x: right, y: top };
    case 'middle-left':
      return { x: left, y: middleY };
    case 'middle-right':
      return { x: right, y: middleY };
    case 'bottom-left':
      return { x: left, y: bottom };
    case 'bottom-center':
      return { x: centerX, y: bottom };
    case 'bottom-right':
      return { x: right, y: bottom };
    case 'middle-center':
    default:
      return { x: centerX, y: middleY };
  }
}

export const WATERMARK_MARGIN = 36;
export const WATERMARK_IMAGE_GAP = 32;
export const WATERMARK_TEXT_GAP_X = 48;
export const WATERMARK_TEXT_GAP_Y = 64;

export interface WatermarkPlacement {
  readonly x: number;
  readonly y: number;
}

export interface WatermarkLayoutParams {
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly itemWidth: number;
  readonly itemHeight: number;
  readonly position: OverlayPosition;
  readonly gapX: number;
  readonly gapY: number;
  readonly margin?: number;
}

export function computeWatermarkPlacements(
  params: WatermarkLayoutParams,
): WatermarkPlacement[] {
  const {
    pageWidth,
    pageHeight,
    itemWidth,
    itemHeight,
    position,
    gapX,
    gapY,
    margin = WATERMARK_MARGIN,
  } = params;

  if (position === 'tile') {
    const placements: WatermarkPlacement[] = [];
    const stepX = Math.max(1, itemWidth + gapX);
    const stepY = Math.max(1, itemHeight + gapY);
    const pad = Math.max(itemWidth, itemHeight);
    for (let y = -pad; y < pageHeight + pad; y += stepY) {
      for (let x = -pad; x < pageWidth + pad; x += stepX) {
        placements.push({ x, y });
      }
    }
    return placements;
  }

  return [
    positionPoint(position, pageWidth, pageHeight, itemWidth, itemHeight, margin),
  ];
}

function rotatedDrawOrigin(
  x: number,
  y: number,
  width: number,
  height: number,
  angleDeg: number,
): { x: number; y: number } {
  if (!angleDeg) return { x, y };
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = x + width / 2;
  const cy = y + height / 2;
  const halfW = width / 2;
  const halfH = height / 2;
  return {
    x: cx - halfW * cos + halfH * sin,
    y: cy - halfW * sin - halfH * cos,
  };
}

export function formatPageNumberLabel(
  displayedNumber: number,
  displayedTotal: number,
  format: PageNumberFormat,
): string {
  switch (format) {
    case 'n-of-total':
      return `${displayedNumber} / ${displayedTotal}`;
    case 'page-n':
      return `Page ${displayedNumber}`;
    case 'page-n-of-total':
      return `Page ${displayedNumber} of ${displayedTotal}`;
    case 'n':
    default:
      return String(displayedNumber);
  }
}

export function resolvePageNumberText(params: {
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly targetIndices: readonly number[];
  readonly format: PageNumberFormat;
  readonly startAt: number;
  readonly skipFirst: boolean;
}): string | null {
  const { pageIndex, totalPages, targetIndices, format, startAt, skipFirst } = params;
  if (skipFirst && pageIndex === 0) return null;
  if (!targetIndices.includes(pageIndex)) return null;

  let preceding = 0;
  for (const idx of targetIndices) {
    if (idx === pageIndex) break;
    if (skipFirst && idx === 0) continue;
    preceding += 1;
  }

  const displayedNumber = Math.max(1, startAt) + preceding;
  const displayedTotal = Math.max(displayedNumber, totalPages);
  return formatPageNumberLabel(displayedNumber, displayedTotal, format);
}

export function computePageNumberPosition(params: {
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly textWidth: number;
  readonly fontSize: number;
  readonly margin: number;
  readonly position: 'top' | 'bottom';
  readonly align: 'left' | 'center' | 'right';
}): { x: number; y: number } {
  const size = Math.max(6, params.fontSize);
  const margin = Math.max(6, params.margin);
  const x =
    params.align === 'left'
      ? margin
      : params.align === 'right'
        ? params.pageWidth - params.textWidth - margin
        : (params.pageWidth - params.textWidth) / 2;
  const y = params.position === 'top' ? params.pageHeight - size - margin : margin;
  return { x, y };
}

@Injectable({ providedIn: 'root' })
export class PdfOverlayService {
  private readonly utils = inject(PdfToolUtilsService);

  async addWatermark(
    source: ArrayBuffer | Uint8Array,
    options: WatermarkOptions,
  ): Promise<Uint8Array> {
    const doc = await this.utils.load(source);
    const font: PDFFont = await doc.embedFont(StandardFonts.HelveticaBold);
    const color = hexToRgb(options.color);
    const total = doc.getPageCount();
    const targets =
      options.pageIndices && options.pageIndices.length
        ? options.pageIndices.filter((index) => index >= 0 && index < total)
        : this.utils.allPages(total);

    let image: PDFImage | null = null;
    if (options.kind === 'image' && options.imageBytes) {
      image =
        options.imageType === 'jpg'
          ? await doc.embedJpg(options.imageBytes)
          : await doc.embedPng(options.imageBytes);
    }

    for (const index of targets) {
      const page = doc.getPage(index);
      const { width, height } = page.getSize();

      if (options.kind === 'image' && image) {
        const scale = Math.max(0.05, options.imageScale);
        const drawWidth = Math.min(
          width * 0.9,
          image.width * scale,
        );
        const drawHeight = (image.height / image.width) * drawWidth;
        const placements = computeWatermarkPlacements({
          pageWidth: width,
          pageHeight: height,
          itemWidth: drawWidth,
          itemHeight: drawHeight,
          position: options.position,
          gapX: WATERMARK_IMAGE_GAP,
          gapY: WATERMARK_IMAGE_GAP,
        });
        for (const point of placements) {
          const origin = rotatedDrawOrigin(
            point.x,
            point.y,
            drawWidth,
            drawHeight,
            options.rotation,
          );
          page.drawImage(image, {
            x: origin.x,
            y: origin.y,
            width: drawWidth,
            height: drawHeight,
            opacity: options.opacity,
            rotate: degrees(options.rotation),
          });
        }
        continue;
      }

      const text = options.text.trim() || 'CONFIDENTIAL';
      const size = Math.max(6, options.fontSize);
      const textWidth = font.widthOfTextAtSize(text, size);
      const textHeight = font.heightAtSize(size, { descender: false });
      const placements = computeWatermarkPlacements({
        pageWidth: width,
        pageHeight: height,
        itemWidth: textWidth,
        itemHeight: textHeight,
        position: options.position,
        gapX: WATERMARK_TEXT_GAP_X,
        gapY: WATERMARK_TEXT_GAP_Y,
      });
      for (const point of placements) {
        const origin = rotatedDrawOrigin(
          point.x,
          point.y,
          textWidth,
          textHeight,
          options.rotation,
        );
        page.drawText(text, {
          x: origin.x,
          y: origin.y,
          size,
          font,
          color: rgb(color.r, color.g, color.b),
          opacity: options.opacity,
          rotate: degrees(options.rotation),
        });
      }
    }

    return await this.utils.save(doc);
  }

  async addPageNumbers(
    source: ArrayBuffer | Uint8Array,
    options: PageNumberOptions,
  ): Promise<Uint8Array> {
    const doc = await this.utils.load(source);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const color = hexToRgb(options.color);
    const total = doc.getPageCount();
    const targets =
      options.pageIndices && options.pageIndices.length
        ? options.pageIndices.filter((index) => index >= 0 && index < total)
        : this.utils.allPages(total);

    let counter = Math.max(1, options.startAt);

    for (const index of targets) {
      if (options.skipFirst && index === 0) {
        continue;
      }
      const page = doc.getPage(index);
      const { width, height } = page.getSize();
      const displayedNumber = counter;
      const displayedTotal = Math.max(displayedNumber, total);
      const text = formatPageNumberLabel(displayedNumber, displayedTotal, options.format);

      const size = Math.max(6, options.fontSize);
      const textWidth = font.widthOfTextAtSize(text, size);
      const { x, y } = computePageNumberPosition({
        pageWidth: width,
        pageHeight: height,
        textWidth,
        fontSize: size,
        margin: options.margin,
        position: options.position,
        align: options.align,
      });

      page.drawText(text, {
        x,
        y,
        size,
        font,
        color: rgb(color.r, color.g, color.b),
      });
      counter += 1;
    }

    return await this.utils.save(doc);
  }
}
