import { Injectable } from '@angular/core';
import { PDFDocument, degrees, rgb, StandardFonts, BlendMode as PdfBlendMode } from 'pdf-lib';
import {
  PdfAnnotation,
  ImageAnnotation,
  ShapeAnnotation,
  CommentAnnotation,
  IconStyleType,
} from '../../models/pdf.models';
import { generateShapeSvgPath } from '../../utilities/shape-paths.util';
import { ALL_SHAPE_DEFINITIONS } from '../../constants/shapes';
import { hexToRgba } from '../../utilities/color.util';
import { DetailedExportOptions, ExportProgressUpdate, parsePageRange } from '../../models/export.models';
import { InvalidPdfError, PdfExportError } from '../../errors/pdf-errors';

export interface ExportPageSpec {
  readonly sourceIndex: number;
  readonly rotation: number;
  readonly annotations?: readonly PdfAnnotation[];
  readonly baseWidth?: number;
  readonly baseHeight?: number;
}

export interface ExportOptions {
  readonly filename?: string;
  readonly author?: string;
  readonly title?: string;
  readonly subject?: string;
  readonly pageRange?: 'all' | 'current' | 'custom' | 'selected';
  readonly customPageRange?: string;
  readonly includeAnnotations?: boolean;
  readonly includeImagesAndSignatures?: boolean;
  readonly includeStamps?: boolean;
}

function mapBlendMode(mode?: string): PdfBlendMode | undefined {
  if (!mode || mode === 'normal') return undefined;
  const map: Record<string, PdfBlendMode> = {
    multiply: PdfBlendMode.Multiply,
    screen: PdfBlendMode.Screen,
    overlay: PdfBlendMode.Overlay,
    darken: PdfBlendMode.Darken,
    lighten: PdfBlendMode.Lighten,
    'color-burn': PdfBlendMode.ColorBurn,
    'color-dodge': PdfBlendMode.ColorDodge,
    'hard-light': PdfBlendMode.HardLight,
    'soft-light': PdfBlendMode.SoftLight,
    difference: PdfBlendMode.Difference,
    exclusion: PdfBlendMode.Exclusion,
  };
  return map[mode];
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIndex = dataUrl.indexOf(',');
  const base64 = commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : dataUrl;
  const binStr = atob(base64);
  const len = binStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

function parseRgb(colorStr: string) {
  if (!colorStr) return rgb(0, 0, 0);
  if (colorStr.startsWith('#')) {
    let hex = colorStr.slice(1);
    if (hex.length === 3) {
      hex = hex
        .split('')
        .map((c) => c + c)
        .join('');
    }
    const num = parseInt(hex, 16);
    const r = ((num >> 16) & 255) / 255;
    const g = ((num >> 8) & 255) / 255;
    const b = (num & 255) / 255;
    return rgb(r, g, b);
  }
  const match = colorStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (match) {
    return rgb(
      Number(match[1]) / 255,
      Number(match[2]) / 255,
      Number(match[3]) / 255,
    );
  }
  return rgb(0, 0, 0);
}

function buildPageSvg(
  annotations: readonly PdfAnnotation[],
  baseW: number,
  baseH: number,
): string {
  let svgContent = '';
  for (const a of annotations) {
    if (a.type === 'shape') {
      if (a.renderMode === 'icon') {
        // Icon annotations are painted separately onto the overlay canvas.
        // SVG <foreignObject> + FontAwesome HTML is not rasterized reliably
        // when an SVG is loaded through an <img>, so it is intentionally
        // skipped here.
        continue;
      } else {
        const isLine = a.kind === 'line';
        const pathD = generateShapeSvgPath(a.kind, Math.max(1, a.rect.width), Math.max(1, a.rect.height));
        const transform = a.rotation
          ? `rotate(${a.rotation}, ${a.rect.x + a.rect.width / 2}, ${a.rect.y + a.rect.height / 2}) translate(${a.rect.x}, ${a.rect.y})`
          : `translate(${a.rect.x}, ${a.rect.y})`;
        const dash =
          a.strokeStyle === 'dashed'
            ? 'stroke-dasharray="6,4"'
            : a.strokeStyle === 'dotted'
              ? 'stroke-dasharray="2,3"'
              : '';
        if (isLine) {
          svgContent += `<line x1="${a.rect.x}" y1="${a.rect.y}" x2="${a.rect.x + a.rect.width}" y2="${a.rect.y + a.rect.height}" stroke="${a.strokeColor}" stroke-width="${a.strokeWidth}" opacity="${a.opacity ?? 1}" ${dash} />`;
        } else {
          svgContent += `<g transform="${transform}"><path d="${pathD}" fill="${a.fillColor || 'transparent'}" stroke="${a.strokeColor}" stroke-width="${a.strokeWidth}" opacity="${a.opacity ?? 1}" ${dash} /></g>`;
        }
      }
    } else if (a.type === 'drawing') {
      const points = a.points || [];
      if (points.length > 0) {
        let d = `M ${points[0].x} ${points[0].y}`;
        for (let i = 0; i < points.length - 1; i++) {
          const p0 = points[i];
          const p1 = points[i + 1];
          const mx = (p0.x + p1.x) / 2;
          const my = (p0.y + p1.y) / 2;
          d += ` Q ${p0.x} ${p0.y}, ${mx} ${my}`;
        }
        const last = points[points.length - 1];
        d += ` L ${last.x} ${last.y}`;
        const transform = a.rotation
          ? `transform="rotate(${a.rotation}, ${a.rect.x + a.rect.width / 2}, ${a.rect.y + a.rect.height / 2})"`
          : '';
        svgContent += `<path d="${d}" fill="none" stroke="${a.color}" stroke-width="${a.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" opacity="${a.opacity ?? 1}" ${transform} />`;
      }
    } else if (a.type === 'highlight') {
      const transform = a.rotation
        ? `transform="rotate(${a.rotation}, ${a.rect.x + a.rect.width / 2}, ${a.rect.y + a.rect.height / 2})"`
        : '';
      svgContent += `<rect x="${a.rect.x}" y="${a.rect.y}" width="${a.rect.width}" height="${a.rect.height}" fill="${a.color}" fill-opacity="0.4" opacity="${a.opacity ?? 1}" ${transform} />`;
    } else if (a.type === 'underline') {
      const transform = a.rotation
        ? `transform="rotate(${a.rotation}, ${a.rect.x + a.rect.width / 2}, ${a.rect.y + a.rect.height / 2})"`
        : '';
      svgContent += `<line x1="${a.rect.x}" y1="${a.rect.y + a.rect.height - 2}" x2="${a.rect.x + a.rect.width}" y2="${a.rect.y + a.rect.height - 2}" stroke="${a.color}" stroke-width="2" opacity="${a.opacity ?? 1}" ${transform} />`;
    } else if (a.type === 'strikethrough') {
      const transform = a.rotation
        ? `transform="rotate(${a.rotation}, ${a.rect.x + a.rect.width / 2}, ${a.rect.y + a.rect.height / 2})"`
        : '';
      svgContent += `<line x1="${a.rect.x}" y1="${a.rect.y + a.rect.height / 2}" x2="${a.rect.x + a.rect.width}" y2="${a.rect.y + a.rect.height / 2}" stroke="${a.color}" stroke-width="2" opacity="${a.opacity ?? 1}" ${transform} />`;
    } else if (a.type === 'text') {
      const transform = a.rotation
        ? `transform="rotate(${a.rotation}, ${a.rect.x + a.rect.width / 2}, ${a.rect.y + a.rect.height / 2})"`
        : '';
      const lines = (a.text || '').split('\n');
      const lineHeight = (a.lineHeight ?? 1.35) * a.fontSize;
      const startY = a.rect.y + 8 + a.fontSize;
      let textChildren = '';
      lines.forEach((line, idx) => {
        const escaped = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        textChildren += `<tspan x="${a.rect.x + 10}" y="${startY + idx * lineHeight}">${escaped}</tspan>`;
      });
      svgContent += `<text fill="${a.color}" font-size="${a.fontSize}" font-family="${a.fontFamily}" font-weight="${a.fontWeight}" font-style="${a.italic ? 'italic' : 'normal'}" opacity="${a.opacity ?? 1}" ${transform}>${textChildren}</text>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${baseW}" height="${baseH}" viewBox="0 0 ${baseW} ${baseH}">${svgContent}</svg>`;
}

interface FontAwesomeGlyphInfo {
  readonly glyph: string;
  readonly fontFamily: string;
  readonly fontWeight: string;
}

const glyphCache = new Map<string, FontAwesomeGlyphInfo | null>();

function decodeCssEscapes(value: string): string {
  return value
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_match, hex: string) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return '';
      }
    })
    .replace(/\\(.)/g, '$1');
}

function resolveFontAwesomeGlyph(
  iconClass: string,
): FontAwesomeGlyphInfo | null {
  if (typeof document === 'undefined') return null;
  if (glyphCache.has(iconClass)) {
    return glyphCache.get(iconClass) ?? null;
  }

  let result: FontAwesomeGlyphInfo | null = null;
  try {
    const el = document.createElement('i');
    el.className = iconClass;
    el.style.position = 'fixed';
    el.style.left = '-10000px';
    el.style.top = '0';
    el.style.fontSize = '24px';
    el.style.lineHeight = '1';
    document.body.appendChild(el);

    const pseudo = getComputedStyle(el, '::before');
    const rawContent = pseudo.content;
    const fontFamily = pseudo.fontFamily || '"Font Awesome 7 Free"';
    const fontWeight = pseudo.fontWeight || '900';
    el.remove();

    if (rawContent && rawContent !== 'none') {
      const stripped = rawContent.replace(/^['"]/, '').replace(/['"]$/, '');
      const glyph = decodeCssEscapes(stripped);
      if (glyph) {
        result = { glyph, fontFamily, fontWeight };
      }
    }
  } catch {
    result = null;
  }

  if (result) {
    glyphCache.set(iconClass, result);
  }
  return result;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawIconAnnotation(
  ctx: CanvasRenderingContext2D,
  annotation: ShapeAnnotation,
): void {
  const { x, y, width, height } = annotation.rect;
  const style: IconStyleType = annotation.iconStyle || 'outlined';
  const strokeColor = annotation.strokeColor || '#2563eb';
  const fillColor = annotation.fillColor || 'transparent';
  const radius = Math.min(12, width / 6, height / 6);

  ctx.save();
  ctx.globalAlpha = annotation.opacity ?? 1;

  if (annotation.rotation) {
    const cx = x + width / 2;
    const cy = y + height / 2;
    ctx.translate(cx, cy);
    ctx.rotate((annotation.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  roundRectPath(ctx, x, y, width, height, radius);

  if (style === 'filled') {
    ctx.fillStyle = strokeColor;
    ctx.fill();
  } else if (style === 'filled-outline') {
    ctx.fillStyle =
      fillColor && fillColor !== 'transparent'
        ? fillColor
        : hexToRgba(strokeColor, 0.16);
    ctx.fill();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = Math.max(1, annotation.strokeWidth || 2);
    ctx.stroke();
  } else if (style === 'duotone') {
    ctx.fillStyle = hexToRgba(strokeColor, 0.16);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(strokeColor, 0.38);
    ctx.lineWidth = Math.max(1, (annotation.strokeWidth || 2) * 0.75);
    ctx.stroke();
  } else if (style === '3d') {
    const gradient = ctx.createLinearGradient(x, y, x + width, y + height);
    gradient.addColorStop(0, hexToRgba(strokeColor, 1));
    gradient.addColorStop(1, hexToRgba(strokeColor, 0.55));
    ctx.fillStyle = gradient;
    ctx.fill();
    ctx.strokeStyle = hexToRgba(strokeColor, 0.9);
    ctx.lineWidth = Math.max(1, annotation.strokeWidth || 2);
    ctx.stroke();
  } else {
    ctx.fillStyle = 'transparent';
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = Math.max(1, annotation.strokeWidth || 2);
    ctx.stroke();
  }

  const iconDefinition = ALL_SHAPE_DEFINITIONS.find(
    (definition) => definition.id === annotation.kind,
  );
  const glyphInfo = resolveFontAwesomeGlyph(
    iconDefinition?.icon || 'fa-solid fa-shapes',
  );
  const fontWeight = glyphInfo?.fontWeight || '900';
  const fontFamily = glyphInfo?.fontFamily || 'sans-serif';
  const fontSize = Math.max(
    10,
    Math.min(width, height) * (style === 'filled' || style === '3d' ? 0.62 : 0.72),
  );

  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle =
    style === 'filled' || style === '3d' ? '#ffffff' : strokeColor;

  const centerX = x + width / 2;
  const centerY = y + height / 2;
  if (glyphInfo?.glyph) {
    ctx.fillText(glyphInfo.glyph, centerX, centerY);
  } else {
    // Visible fallback so an unsupported FontAwesome glyph never exports
    // as an empty box.
    const label = iconDefinition?.label || 'Icon';
    ctx.font = `700 ${fontSize}px sans-serif`;
    ctx.fillText(label.charAt(0).toUpperCase(), centerX, centerY);
  }

  ctx.restore();
}

function drawCommentAnnotation(
  ctx: CanvasRenderingContext2D,
  annotation: CommentAnnotation,
): void {
  const { x, y, width, height } = annotation.rect;
  const radius = Math.min(10, width / 6, height / 6);
  const padding = Math.max(6, Math.min(12, width * 0.06));
  const bodyFontSize = Math.max(9, Math.min(14, Math.min(width, height) * 0.11));
  const authorFontSize = Math.max(8, bodyFontSize - 2);

  ctx.save();
  ctx.globalAlpha = annotation.opacity ?? 1;

  if (annotation.rotation) {
    const cx = x + width / 2;
    const cy = y + height / 2;
    ctx.translate(cx, cy);
    ctx.rotate((annotation.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }

  roundRectPath(ctx, x, y, width, height, radius);
  ctx.fillStyle = '#fef3c7';
  ctx.fill();
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Small folded corner gives comment markers a recognisable sticky-note look.
  const fold = Math.min(16, width * 0.16, height * 0.16);
  ctx.beginPath();
  ctx.moveTo(x + width - fold, y);
  ctx.lineTo(x + width, y + fold);
  ctx.lineTo(x + width - fold, y + fold);
  ctx.closePath();
  ctx.fillStyle = '#fde68a';
  ctx.fill();

  let cursorY = y + padding + authorFontSize;
  if (annotation.author?.trim()) {
    ctx.font = `700 ${authorFontSize}px sans-serif`;
    ctx.fillStyle = '#92400e';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(
      annotation.author.trim(),
      x + padding,
      y + padding,
      width - padding * 2,
    );
    cursorY += authorFontSize + 3;
  }

  ctx.font = `${bodyFontSize}px sans-serif`;
  ctx.fillStyle = '#78350f';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  const maxWidth = Math.max(1, width - padding * 2);
  const maxY = y + height - padding;
  const words = (annotation.text || '').split(/\s+/).filter(Boolean);
  let line = '';

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !line) {
      line = candidate;
      continue;
    }
    if (cursorY + bodyFontSize > maxY) {
      break;
    }
    ctx.fillText(line, x + padding, cursorY, maxWidth);
    cursorY += bodyFontSize * 1.25;
    line = word;
  }

  if (line && cursorY + bodyFontSize <= maxY) {
    ctx.fillText(line, x + padding, cursorY, maxWidth);
  }

  ctx.restore();
}

async function renderSvgOverlayToPng(
  svgString: string,
  width: number,
  height: number,
  iconAnnotations: readonly ShapeAnnotation[] = [],
  commentAnnotations: readonly CommentAnnotation[] = [],
): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null;

  try {
    await document.fonts?.ready;
    for (const icon of iconAnnotations) {
      const definition = ALL_SHAPE_DEFINITIONS.find(
        (candidate) => candidate.id === icon.kind,
      );
      const info = resolveFontAwesomeGlyph(
        definition?.icon || 'fa-solid fa-shapes',
      );
      if (info) {
        await document.fonts.load(
          `${info.fontWeight} 24px ${info.fontFamily}`,
        );
      }
    }
  } catch {
    // Font loading failures fall back to the canvas default font.
  }

  return new Promise((resolve) => {
    try {
      const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const scale = 2;
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(url);
            resolve(null);
            return;
          }
          ctx.scale(scale, scale);
          ctx.drawImage(img, 0, 0, width, height);
          for (const comment of commentAnnotations) {
            drawCommentAnnotation(ctx, comment);
          }
          for (const icon of iconAnnotations) {
            drawIconAnnotation(ctx, icon);
          }
          URL.revokeObjectURL(url);
          canvas.toBlob((b) => {
            if (!b) {
              resolve(null);
              return;
            }
            b.arrayBuffer()
              .then((buf) => resolve(new Uint8Array(buf)))
              .catch(() => resolve(null));
          }, 'image/png');
        } catch {
          URL.revokeObjectURL(url);
          resolve(null);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    } catch {
      resolve(null);
    }
  });
}

@Injectable({ providedIn: 'root' })
export class PdfExportService {
  async exportDocument(
    sourceBytes: Uint8Array,
    pages?: readonly ExportPageSpec[],
    options?: ExportOptions | DetailedExportOptions,
    onProgress?: (update: ExportProgressUpdate) => void,
  ): Promise<Uint8Array> {
    if (!sourceBytes || sourceBytes.byteLength === 0) {
      throw new InvalidPdfError('Document bytes are empty or corrupted.');
    }

    onProgress?.({
      currentStep: 1,
      totalSteps: 10,
      percentage: 10,
      stage: 'Loading document…',
    });

    let src: PDFDocument;
    try {
      src = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
    } catch (loadErr) {
      throw new InvalidPdfError('Failed to parse the PDF document.', loadErr);
    }

    try {
      const out = await PDFDocument.create();

      // Document Metadata
      if (options?.title) {
        out.setTitle(options.title);
      }
      if (options?.author) {
        out.setAuthor(options.author);
      }
      if (options?.subject) {
        out.setSubject(options.subject);
      }
      out.setProducer('iPDFEditor (Client-Side)');
      out.setCreator('iPDFEditor');

      const totalPages = src.getPageCount();
      if (totalPages === 0) {
        throw new InvalidPdfError('The PDF document contains no readable pages.');
      }

      // Filter valid page specs with bounds checking
      let validPages = (pages ?? []).filter(
        (p) =>
          p &&
          typeof p.sourceIndex === 'number' &&
          p.sourceIndex >= 0 &&
          p.sourceIndex < totalPages,
      );

      // Handle custom page range filtering
      if (options?.pageRange === 'custom' && options?.customPageRange) {
        const allowedZeroIndices = parsePageRange(options.customPageRange, validPages.length);
        if (allowedZeroIndices.length > 0) {
          validPages = validPages.filter((_, idx) => allowedZeroIndices.includes(idx));
        }
      }

      const totalValidPages = validPages.length;
      let helveticaBoldFont: any = null;

      if (totalValidPages > 0) {
        for (let i = 0; i < totalValidPages; i++) {
          const spec = validPages[i];
          const pageProgressPct = Math.round(15 + ((i + 1) / totalValidPages) * 70);
          onProgress?.({
            currentStep: i + 1,
            totalSteps: totalValidPages,
            percentage: pageProgressPct,
            stage: `Processing page ${i + 1} of ${totalValidPages}…`,
          });

          try {
            const [copiedPage] = await out.copyPages(src, [spec.sourceIndex]);
            if (copiedPage) {
              const rot = typeof spec.rotation === 'number' ? spec.rotation : 0;
              const normalized = ((rot % 360) + 360) % 360;
              copiedPage.setRotation(degrees(normalized));

              // Filter annotations according to options
              const rawAnnotations = spec.annotations || [];
              const filteredAnns = rawAnnotations.filter((ann) => {
                if (ann.type === 'shape' || ann.type === 'drawing' || ann.type === 'text' || ann.type === 'highlight' || ann.type === 'underline' || ann.type === 'strikethrough') {
                  return options?.includeAnnotations !== false;
                }
                if (ann.type === 'image' || ann.type === 'signature') {
                  return options?.includeImagesAndSignatures !== false;
                }
                if (ann.type === 'stamp') {
                  return options?.includeStamps !== false;
                }
                return true;
              });

              if (filteredAnns.length > 0) {
                const pageWidth = copiedPage.getWidth();
                const pageHeight = copiedPage.getHeight();
                const baseW = spec.baseWidth || pageWidth;
                const baseH = spec.baseHeight || pageHeight;
                const scaleX = pageWidth / baseW;
                const scaleY = pageHeight / baseH;

                // Render vector overlay (icons are painted separately because
                // SVG foreignObject + webfont HTML does not rasterize reliably).
                const iconAnns = filteredAnns.filter(
                  (a): a is ShapeAnnotation =>
                    a.type === 'shape' && a.renderMode === 'icon',
                );
                const commentAnns = filteredAnns.filter(
                  (a): a is CommentAnnotation => a.type === 'comment',
                );
                const vectorAnns = filteredAnns.filter(
                  (a) =>
                    a.type === 'drawing' ||
                    a.type === 'text' ||
                    a.type === 'highlight' ||
                    a.type === 'underline' ||
                    a.type === 'strikethrough' ||
                    (a.type === 'shape' && a.renderMode !== 'icon'),
                );

                if (
                  vectorAnns.length > 0 ||
                  iconAnns.length > 0 ||
                  commentAnns.length > 0
                ) {
                  try {
                    const svg = buildPageSvg(vectorAnns, baseW, baseH);
                    const pngBytes = await renderSvgOverlayToPng(
                      svg,
                      baseW,
                      baseH,
                      iconAnns,
                      commentAnns,
                    );
                    if (pngBytes) {
                      const overlayImg = await out.embedPng(pngBytes);
                      copiedPage.drawImage(overlayImg, {
                        x: 0,
                        y: 0,
                        width: pageWidth,
                        height: pageHeight,
                      });
                    }
                  } catch (svgErr) {
                    console.warn('[PdfExportService] Failed to render vector overlay:', svgErr);
                  }
                }

                for (const ann of filteredAnns) {
                  try {
                    const pdfX = ann.rect.x * scaleX;
                    const pdfY =
                      pageHeight - (ann.rect.y + ann.rect.height) * scaleY;
                    const pdfW = ann.rect.width * scaleX;
                    const pdfH = ann.rect.height * scaleY;

                    if (ann.type === 'image' || ann.type === 'signature') {
                      const raw = dataUrlToUint8Array(ann.dataUrl);
                      let img;
                      if (
                        ann.dataUrl.includes('image/jpeg') ||
                        ann.dataUrl.includes('image/jpg')
                      ) {
                        img = await out.embedJpg(raw);
                      } else {
                        img = await out.embedPng(raw);
                      }
                      const blend = mapBlendMode((ann as any).blendMode);
                      copiedPage.drawImage(img, {
                        x: pdfX,
                        y: pdfY,
                        width: pdfW,
                        height: pdfH,
                        opacity: ann.opacity ?? 1,
                        blendMode: blend,
                      });
                    } else if (ann.type === 'stamp') {
                      const col = parseRgb(ann.color);
                      copiedPage.drawRectangle({
                        x: pdfX,
                        y: pdfY,
                        width: pdfW,
                        height: pdfH,
                        borderColor: col,
                        borderWidth: 2 * scaleX,
                        opacity: ann.opacity ?? 1,
                      });
                      copiedPage.drawRectangle({
                        x: pdfX + 2 * scaleX,
                        y: pdfY + 2 * scaleY,
                        width: pdfW - 4 * scaleX,
                        height: pdfH - 4 * scaleY,
                        borderColor: col,
                        borderWidth: 1 * scaleX,
                        opacity: ann.opacity ?? 1,
                      });
                      if (!helveticaBoldFont) {
                        helveticaBoldFont = await out.embedFont(
                          StandardFonts.HelveticaBold,
                        );
                      }
                      const fontSize = Math.max(8, Math.min(28, pdfH * 0.45));
                      const textWidth = helveticaBoldFont.widthOfTextAtSize(
                        ann.text,
                        fontSize,
                      );
                      copiedPage.drawText(ann.text, {
                        x: pdfX + (pdfW - textWidth) / 2,
                        y: pdfY + (pdfH - fontSize) / 2 + 1,
                        size: fontSize,
                        font: helveticaBoldFont,
                        color: col,
                        opacity: ann.opacity ?? 1,
                      });
                    }
                  } catch (annErr) {
                    console.warn(
                      '[PdfExportService] Failed to draw annotation:',
                      ann,
                      annErr,
                    );
                  }
                }
              }

              out.addPage(copiedPage);
            }
          } catch (copyErr) {
            console.warn(
              '[PdfExportService] Failed to copy page at index:',
              spec.sourceIndex,
              copyErr,
            );
          }
        }
      }

      // Fallback: If no pages were copied, copy all original pages
      if (out.getPageCount() === 0) {
        const allIndices = Array.from({ length: totalPages }, (_, i) => i);
        const copiedAll = await out.copyPages(src, allIndices);
        for (const page of copiedAll) {
          if (page) {
            out.addPage(page);
          }
        }
      }

      onProgress?.({
        currentStep: 9,
        totalSteps: 10,
        percentage: 90,
        stage: 'Finalizing PDF output…',
      });

      const data = await out.save();

      onProgress?.({
        currentStep: 10,
        totalSteps: 10,
        percentage: 100,
        stage: 'Export complete!',
      });

      return new Uint8Array(data);
    } catch (exportErr) {
      if (exportErr instanceof InvalidPdfError || exportErr instanceof PdfExportError) {
        throw exportErr;
      }
      throw new PdfExportError(
        exportErr instanceof Error ? exportErr.message : 'Could not generate export document.',
        exportErr,
      );
    }
  }
}
