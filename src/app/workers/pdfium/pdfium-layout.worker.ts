/// <reference lib="webworker" />
/**
 * PDFium Layout Extraction Web Worker for PDF → Word (.docx) conversion.
 *
 * Extracts rich page structure from a PDF completely client-side:
 *  - Page dimensions & inherent rotation
 *  - Text objects (recursing into Form XObjects) with exact display bounding
 *    boxes, baseline, font family, bold/italic, font size, RGB color, and angle
 *  - Vector path objects decomposed into horizontal/vertical lines (table
 *    borders, section dividers, underlines) and filled/stroked rectangles
 *    (table cell shading, headers, callout boxes, sidebars)
 *  - Embedded raster images encoded to PNG/JPEG (or RGBA fallback)
 *  - Hyperlink annotations (URI links)
 *  - Optional non-text background rendering (with text objects hidden) for
 *    exact positioned Word layout mode
 */

import * as Comlink from 'comlink';
import { create as createFont } from 'fontkit';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import type {
  PdfLayoutImage,
  PdfLayoutLine,
  PdfLayoutLink,
  PdfLayoutRect,
  PdfLayoutTextRun,
  PdfLayoutWorkerApi,
  PdfRawRgbaImage,
  PdfRgbColor,
  PdfWorkerPageLayout,
} from '../../core/models/docx-layout.models';
import {
  displayFontName,
  familyFromFontName,
  isBoldFontName,
  isItalicFontName,
} from '../../core/utilities/native-text-style.util';

type Pdfium = WrappedPdfiumModule;

const FPDF_PAGEOBJ_TEXT = 1;
const FPDF_PAGEOBJ_PATH = 2;
const FPDF_PAGEOBJ_IMAGE = 3;
const FPDF_PAGEOBJ_FORM = 5;

const FPDF_SEGMENT_LINETO = 0;
const FPDF_SEGMENT_BEZIERTO = 1;
const FPDF_SEGMENT_MOVETO = 2;

const FPDF_BITMAP_GRAY = 1;
const FPDF_BITMAP_BGR = 2;
const FPDF_BITMAP_BGRX = 3;
const FPDF_BITMAP_BGRA = 4;

const PDFACTION_URI = 3;

const FONT_FLAG_ITALIC = 1 << 6;
const FONT_FLAG_FORCE_BOLD = 1 << 18;

const MAX_FORM_DEPTH = 10;
const MAX_IMAGE_DIM = 1400;
const MAX_IMAGES_PER_PAGE = 40;

const MONOSPACE_FONT_RE =
  /mono|courier|consolas|menlo|monaco|fira\s*code|jetbrains|source\s*code|inconsolata|lucida\s*console|cascadia|hack|iosevka|ankacoder/i;

function isMonoFont(family: string, baseName: string): boolean {
  return MONOSPACE_FONT_RE.test(family) || MONOSPACE_FONT_RE.test(baseName);
}

interface VisibleGlyphBox {
  readonly ch: string;
  readonly x: number;
  readonly right: number;
  readonly y: number;
  readonly bottom: number;
  /** True when one or more whitespace characters preceded this glyph in the same object. */
  readonly spaceBefore: boolean;
}

/**
 * Indexes all visible (non-whitespace) characters from `FPDF_TEXTPAGE` by their
 * owning `FPDF_PAGEOBJECT` pointer.
 *
 * Why this matters for code blocks (XML, YAML, JSON, source code):
 * Many PDF writers emit indented code lines as `(    <groupId>...) Tj` at a
 * shared left origin `x = 84pt`. `FPDFPageObj_GetBounds()` includes the blank
 * leading space glyphs (reporting `x = 84pt` for every line!), while
 * `FPDFTextObj_GetText()` normalizes away consecutive spaces — destroying all
 * code indentation. Reading the loose char boxes of visible glyphs recovers
 * the exact X position of the first visible character (`104pt`, `124pt`, …) as
 * well as multi-space gaps inside a run.
 */
function indexVisibleGlyphsByObject(
  textPage: number,
  mapper: DisplayMapper,
): Map<number, VisibleGlyphBox[]> {
  const api = pdfium!;
  const byObject = new Map<number, VisibleGlyphBox[]>();
  if (!textPage) return byObject;

  let charCount = 0;
  try {
    charCount = api.FPDFText_CountChars(textPage) || 0;
  } catch {
    return byObject;
  }
  if (charCount <= 0 || charCount > 200_000) {
    return byObject;
  }

  const pendingSpaceByObj = new Set<number>();
  const rectPtr = alloc(16);
  try {
    for (let ci = 0; ci < charCount; ci++) {
      let objPtr = 0;
      try {
        objPtr = api.FPDFText_GetTextObject(textPage, ci);
      } catch {
        objPtr = 0;
      }
      if (!objPtr) continue;

      let code = 0;
      try {
        code = api.FPDFText_GetUnicode(textPage, ci);
      } catch {
        code = 0;
      }
      if (code === 0 || code === 0xfeff || code === 0xfffe) {
        continue;
      }
      // Record whitespace between visible glyphs, while keeping bounds strictly
      // on visible ink characters so leading indentation shifts `x` accurately.
      if (code <= 0x20 || code === 0xa0) {
        if (byObject.has(objPtr)) {
          pendingSpaceByObj.add(objPtr);
        }
        continue;
      }

      if (!api.FPDFText_GetLooseCharBox(textPage, ci, rectPtr)) {
        continue;
      }
      // FS_RECTF: left, top, right, bottom in page space
      const v = f32(rectPtr, 4);
      if (
        !Number.isFinite(v[0]) ||
        !Number.isFinite(v[1]) ||
        !Number.isFinite(v[2]) ||
        !Number.isFinite(v[3])
      ) {
        continue;
      }
      const p1 = mapper.point(v[0], v[3]);
      const p2 = mapper.point(v[2], v[1]);
      const minX = Math.min(p1.x, p2.x);
      const maxX = Math.max(p1.x, p2.x);
      const minY = Math.min(p1.y, p2.y);
      const maxY = Math.max(p1.y, p2.y);
      if (maxX - minX <= 0.05 && maxY - minY <= 0.05) {
        continue;
      }

      let ch = '';
      try {
        ch = String.fromCodePoint(code);
      } catch {
        continue;
      }

      let list = byObject.get(objPtr);
      if (!list) {
        list = [];
        byObject.set(objPtr, list);
      }
      const spaceBefore = pendingSpaceByObj.has(objPtr);
      if (spaceBefore) {
        pendingSpaceByObj.delete(objPtr);
      }
      list.push({ ch, x: minX, right: maxX, y: minY, bottom: maxY, spaceBefore });
    }
  } finally {
    free(rectPtr);
  }

  return byObject;
}

type AffineMatrix = readonly [number, number, number, number, number, number];
const IDENTITY_MATRIX: AffineMatrix = [1, 0, 0, 1, 0, 0];

let pdfium: Pdfium | null = null;
let wasmUrlInUse = '';
let docPtr = 0;
let docBytesPtr = 0;

// ─── WASM helpers ───────────────────────────────────────────────────────────

function heap(): Uint8Array {
  return (pdfium!.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
}

function alloc(bytes: number): number {
  const ptr = pdfium!.pdfium.wasmExports.malloc(Math.max(1, bytes));
  if (!ptr) {
    throw new Error('The PDF layout engine ran out of memory.');
  }
  return ptr;
}

function free(ptr: number): void {
  if (ptr) {
    pdfium!.pdfium.wasmExports.free(ptr);
  }
}

function f32(ptr: number, count: number): Float32Array {
  return new Float32Array(heap().buffer, ptr, count);
}

function i32(ptr: number, count: number): Int32Array {
  return new Int32Array(heap().buffer, ptr, count);
}

function u32(ptr: number, count: number): Uint32Array {
  return new Uint32Array(heap().buffer, ptr, count);
}

function readUtf8(ptr: number): string {
  try {
    return pdfium!.pdfium.UTF8ToString(ptr);
  } catch {
    return '';
  }
}

function readUtf16(ptr: number): string {
  try {
    return pdfium!.pdfium.UTF16ToString(ptr);
  } catch {
    return '';
  }
}

function clamp255(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(255, Math.round(value)));
}

// ─── Matrix math ────────────────────────────────────────────────────────────

/** Multiplies `child` by `parent` (applies `child` first, then `parent`). */
function multiplyMatrix(parent: AffineMatrix, child: AffineMatrix): AffineMatrix {
  const [pa, pb, pc, pd, pe, pf] = parent;
  const [ca, cb, cc, cd, ce, cf] = child;
  return [
    ca * pa + cb * pc,
    ca * pb + cb * pd,
    cc * pa + cd * pc,
    cc * pb + cd * pd,
    ce * pa + cf * pc + pe,
    ce * pb + cf * pd + pf,
  ];
}

function applyMatrix(
  m: AffineMatrix,
  x: number,
  y: number,
): { x: number; y: number } {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function matrixScale(m: AffineMatrix): number {
  const det = Math.abs(m[0] * m[3] - m[1] * m[2]);
  return Math.sqrt(det) || 1;
}

// ─── Document lifecycle ─────────────────────────────────────────────────────

async function ensurePdfium(url: string): Promise<Pdfium> {
  if (pdfium && wasmUrlInUse === url) {
    return pdfium;
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not load the PDF layout engine (${response.status}).`);
  }
  const wasmBinary = await response.arrayBuffer();
  const instance = await init({ wasmBinary });
  try {
    instance.PDFiumExt_Init();
  } catch {
    /* already initialized */
  }
  pdfium = instance;
  wasmUrlInUse = url;
  return instance;
}

function closeDocument(): void {
  if (!pdfium) return;
  if (docPtr) {
    try {
      pdfium.FPDF_CloseDocument(docPtr);
    } catch {
      /* ignore */
    }
    docPtr = 0;
  }
  if (docBytesPtr) {
    free(docBytesPtr);
    docBytesPtr = 0;
  }
}

async function open(
  bytes: ArrayBuffer,
  wasmUrl: string,
): Promise<{ pageCount: number }> {
  const api = await ensurePdfium(wasmUrl);
  closeDocument();

  const src = new Uint8Array(bytes);
  docBytesPtr = alloc(src.byteLength);
  heap().set(src, docBytesPtr);

  docPtr = api.FPDF_LoadMemDocument(docBytesPtr, src.byteLength, '');
  if (!docPtr) {
    free(docBytesPtr);
    docBytesPtr = 0;
    throw new Error('Could not open the PDF document for layout extraction.');
  }

  const pageCount = api.FPDF_GetPageCount(docPtr) || 0;
  return { pageCount };
}

// ─── Object attribute readers ───────────────────────────────────────────────

function readObjectMatrix(objectPtr: number): AffineMatrix {
  const api = pdfium!;
  const ptr = alloc(6 * 4);
  try {
    if (api.FPDFPageObj_GetMatrix(objectPtr, ptr)) {
      const m = f32(ptr, 6);
      return [m[0], m[1], m[2], m[3], m[4], m[5]];
    }
  } catch {
    /* fallback to identity */
  } finally {
    free(ptr);
  }
  return IDENTITY_MATRIX;
}

function readObjectBounds(
  objectPtr: number,
): { left: number; bottom: number; right: number; top: number } | null {
  const api = pdfium!;
  const ptr = alloc(4 * 4);
  try {
    if (
      api.FPDFPageObj_GetBounds(
        objectPtr,
        ptr,
        ptr + 4,
        ptr + 8,
        ptr + 12,
      )
    ) {
      const v = f32(ptr, 4);
      if (
        Number.isFinite(v[0]) &&
        Number.isFinite(v[1]) &&
        Number.isFinite(v[2]) &&
        Number.isFinite(v[3])
      ) {
        return { left: v[0], bottom: v[1], right: v[2], top: v[3] };
      }
    }
  } catch {
    return null;
  } finally {
    free(ptr);
  }
  return null;
}

function readColor(
  getter: (r: number, g: number, b: number, a: number) => boolean,
): PdfRgbColor | null {
  const ptr = alloc(4 * 4);
  try {
    if (!getter(ptr, ptr + 4, ptr + 8, ptr + 12)) {
      return null;
    }
    const v = u32(ptr, 4);
    return {
      r: clamp255(v[0]),
      g: clamp255(v[1]),
      b: clamp255(v[2]),
      a: clamp255(v[3]),
    };
  } catch {
    return null;
  } finally {
    free(ptr);
  }
}

function readFillColor(objectPtr: number): PdfRgbColor | null {
  return readColor((r, g, b, a) =>
    pdfium!.FPDFPageObj_GetFillColor(objectPtr, r, g, b, a),
  );
}

function readStrokeColor(objectPtr: number): PdfRgbColor | null {
  return readColor((r, g, b, a) =>
    pdfium!.FPDFPageObj_GetStrokeColor(objectPtr, r, g, b, a),
  );
}

function readStrokeWidth(objectPtr: number): number {
  const ptr = alloc(4);
  try {
    if (pdfium!.FPDFPageObj_GetStrokeWidth(objectPtr, ptr)) {
      return Math.abs(f32(ptr, 1)[0] || 0);
    }
  } catch {
    /* ignore */
  } finally {
    free(ptr);
  }
  return 0;
}

function readFontNamePart(
  fontPtr: number,
  getter: (buf: number, len: number) => number,
): string {
  if (!fontPtr) return '';
  try {
    const required = getter(0, 0);
    if (!required || required <= 0) return '';
    const ptr = alloc(required);
    try {
      getter(ptr, required);
      return readUtf8(ptr);
    } finally {
      free(ptr);
    }
  } catch {
    return '';
  }
}

interface FontMeta {
  readonly baseName: string;
  readonly family: string;
  readonly bold: boolean;
  readonly italic: boolean;
}

const OPAQUE_PDF_FONT_RE =
  /^(?:[A-Z]{6}\+)?(?:F\d+|TT\d+|C\d+_\d+|CIDFont\+\w+|g_d\d+_f\d+|T\d+|Font\d+|R\d+)$/i;

const GENERIC_PDFIUM_FAMILY_RE =
  /^(?:chrom\s|sans-serif$|serif$|monospace$|cursive$|system-ui$)/i;

function readEmbeddedFontBytes(fontPtr: number): Uint8Array | null {
  if (!fontPtr) return null;
  const api = pdfium!;
  try {
    if (!api.FPDFFont_GetIsEmbedded(fontPtr)) {
      return null;
    }
  } catch {
    return null;
  }
  const outPtr = alloc(4);
  try {
    if (!api.FPDFFont_GetFontData(fontPtr, 0, 0, outPtr)) {
      return null;
    }
    const required = u32(outPtr, 1)[0];
    if (!required || required > 16 * 1024 * 1024) {
      return null;
    }
    const bufPtr = alloc(required);
    try {
      if (!api.FPDFFont_GetFontData(fontPtr, bufPtr, required, outPtr)) {
        return null;
      }
      const written = Math.min(u32(outPtr, 1)[0], required);
      return written > 0 ? heap().slice(bufPtr, bufPtr + written) : null;
    } finally {
      free(bufPtr);
    }
  } catch {
    return null;
  } finally {
    free(outPtr);
  }
}

interface EmbeddedFontInspection {
  readonly familyName: string;
  readonly bold: boolean;
  readonly italic: boolean;
}

function inspectEmbeddedFont(fontPtr: number): EmbeddedFontInspection | null {
  const bytes = readEmbeddedFontBytes(fontPtr);
  if (!bytes || bytes.byteLength < 12) return null;
  try {
    const parsed = (
      createFont as unknown as (input: Uint8Array) => {
        familyName?: string;
        fullName?: string;
        postscriptName?: string;
        'OS/2'?: { usWeightClass?: number };
        post?: { italicAngle?: number };
        head?: {
          macStyle?: number | { bold?: boolean; italic?: boolean };
        };
      }
    )(bytes);
    const familyName = (parsed.familyName || '').trim();
    const weight = parsed['OS/2']?.usWeightClass ?? 0;
    const italicAngle = parsed.post?.italicAngle ?? 0;
    const macStyle = parsed.head?.macStyle;
    const macBold =
      typeof macStyle === 'number'
        ? (macStyle & 1) !== 0
        : Boolean(macStyle?.bold);
    const macItalic =
      typeof macStyle === 'number'
        ? (macStyle & 2) !== 0
        : Boolean(macStyle?.italic);

    return {
      familyName,
      bold:
        weight >= 600 ||
        macBold ||
        isBoldFontName(parsed.fullName ?? '') ||
        isBoldFontName(parsed.postscriptName ?? ''),
      italic:
        Math.abs(italicAngle) >= 2 ||
        macItalic ||
        isItalicFontName(parsed.fullName ?? '') ||
        isItalicFontName(parsed.postscriptName ?? ''),
    };
  } catch {
    return null;
  }
}

function readFontMeta(
  fontPtr: number,
  cache: Map<number, FontMeta>,
): FontMeta {
  if (fontPtr) {
    const cached = cache.get(fontPtr);
    if (cached) return cached;
  }
  const api = pdfium!;
  const baseName = readFontNamePart(fontPtr, (b, l) =>
    api.FPDFFont_GetBaseFontName(fontPtr, b, l),
  );
  const rawFamily = readFontNamePart(fontPtr, (b, l) =>
    api.FPDFFont_GetFamilyName(fontPtr, b, l),
  );
  const embedded = inspectEmbeddedFont(fontPtr);

  // Resolution priority to preserve each text run's true PDF font family:
  // 1. Real familyName from the embedded TrueType/OpenType font table (if present & non-generic)
  // 2. Cleaned PDF `/BaseFont` name (never overwritten by PDFium's WASM fallback family!)
  // 3. PDFium's reported family name only when both (1) and (2) are absent/opaque.
  const baseIsReal = Boolean(baseName.trim()) && !OPAQUE_PDF_FONT_RE.test(baseName.trim());
  const embeddedFamily =
    embedded?.familyName &&
    !OPAQUE_PDF_FONT_RE.test(embedded.familyName) &&
    !GENERIC_PDFIUM_FAMILY_RE.test(embedded.familyName)
      ? embedded.familyName
      : '';
  const cleanedBase = baseIsReal ? familyFromFontName(baseName, '') : '';
  const safeRawFamily =
    rawFamily.trim() && !GENERIC_PDFIUM_FAMILY_RE.test(rawFamily.trim())
      ? rawFamily.trim()
      : '';

  const family =
    embeddedFamily ||
    cleanedBase ||
    safeRawFamily ||
    displayFontName(baseName) ||
    'Calibri';

  let weight = 0;
  let flags = 0;
  let italicAngle = 0;
  if (fontPtr) {
    try {
      weight = api.FPDFFont_GetWeight(fontPtr) || 0;
    } catch {
      weight = 0;
    }
    try {
      const rawFlags = api.FPDFFont_GetFlags(fontPtr);
      flags = rawFlags > 0 ? rawFlags : 0;
    } catch {
      flags = 0;
    }
    const anglePtr = alloc(4);
    try {
      if (api.FPDFFont_GetItalicAngle(fontPtr, anglePtr)) {
        italicAngle = f32(anglePtr, 1)[0] || 0;
      }
    } catch {
      italicAngle = 0;
    } finally {
      free(anglePtr);
    }
  }

  const bold =
    Boolean(embedded?.bold) ||
    weight >= 600 ||
    (flags & FONT_FLAG_FORCE_BOLD) !== 0 ||
    isBoldFontName(baseName) ||
    isBoldFontName(rawFamily);
  const italic =
    Boolean(embedded?.italic) ||
    Math.abs(italicAngle) >= 2 ||
    (flags & FONT_FLAG_ITALIC) !== 0 ||
    isItalicFontName(baseName) ||
    isItalicFontName(rawFamily);

  const meta: FontMeta = { baseName, family, bold, italic };
  if (fontPtr) {
    cache.set(fontPtr, meta);
  }
  return meta;
}

function readTextString(objectPtr: number, textPage: number): string {
  const api = pdfium!;
  try {
    const required = api.FPDFTextObj_GetText(objectPtr, textPage, 0, 0);
    if (required > 0 && required < 4 * 1024 * 1024) {
      const ptr = alloc(required);
      try {
        const written = api.FPDFTextObj_GetText(objectPtr, textPage, ptr, required);
        if (written > 0) {
          return readUtf16(ptr).replace(/\u0000/g, '');
        }
      } finally {
        free(ptr);
      }
    }
  } catch {
    /* ignore */
  }
  return '';
}

// ─── Coordinate Mapper (Page Space → Top-Left Display Points) ──────────────

interface DisplayMapper {
  point(pageX: number, pageY: number): { x: number; y: number };
  rectFromLocalBounds(
    bounds: { left: number; bottom: number; right: number; top: number },
    parentMatrix: AffineMatrix,
  ): { x: number; y: number; width: number; height: number };
  destroy(): void;
}

function createDisplayMapper(
  page: number,
  pageWidth: number,
  pageHeight: number,
): DisplayMapper {
  const api = pdfium!;
  const maxSide = Math.max(1, pageWidth, pageHeight);
  const precision = Math.max(1, Math.min(100, Math.floor(1_000_000 / maxSide)));
  const sizeX = Math.max(1, Math.round(pageWidth * precision));
  const sizeY = Math.max(1, Math.round(pageHeight * precision));
  const devPtr = alloc(8);

  const point = (pageX: number, pageY: number): { x: number; y: number } => {
    try {
      if (
        api.FPDF_PageToDevice(
          page,
          0,
          0,
          sizeX,
          sizeY,
          0,
          pageX,
          pageY,
          devPtr,
          devPtr + 4,
        )
      ) {
        const vals = i32(devPtr, 2);
        return { x: vals[0] / precision, y: vals[1] / precision };
      }
    } catch {
      /* fallback */
    }
    return { x: pageX, y: pageHeight - pageY };
  };

  const rectFromLocalBounds = (
    bounds: { left: number; bottom: number; right: number; top: number },
    parentMatrix: AffineMatrix,
  ): { x: number; y: number; width: number; height: number } => {
    const c1 = applyMatrix(parentMatrix, bounds.left, bounds.bottom);
    const c2 = applyMatrix(parentMatrix, bounds.right, bounds.bottom);
    const c3 = applyMatrix(parentMatrix, bounds.right, bounds.top);
    const c4 = applyMatrix(parentMatrix, bounds.left, bounds.top);

    const p1 = point(c1.x, c1.y);
    const p2 = point(c2.x, c2.y);
    const p3 = point(c3.x, c3.y);
    const p4 = point(c4.x, c4.y);

    const minX = Math.min(p1.x, p2.x, p3.x, p4.x);
    const maxX = Math.max(p1.x, p2.x, p3.x, p4.x);
    const minY = Math.min(p1.y, p2.y, p3.y, p4.y);
    const maxY = Math.max(p1.y, p2.y, p3.y, p4.y);
    return {
      x: minX,
      y: minY,
      width: Math.max(0, maxX - minX),
      height: Math.max(0, maxY - minY),
    };
  };

  return {
    point,
    rectFromLocalBounds,
    destroy: () => free(devPtr),
  };
}

// ─── Path decomposition (lines + rectangles) ───────────────────────────────

function extractPathPrimitives(
  objectPtr: number,
  parentMatrix: AffineMatrix,
  mapper: DisplayMapper,
  pageWidth: number,
  pageHeight: number,
  lines: PdfLayoutLine[],
  rects: PdfLayoutRect[],
): void {
  const api = pdfium!;
  const drawPtr = alloc(8);
  let fillMode = 0;
  let stroke = false;
  try {
    if (api.FPDFPath_GetDrawMode(objectPtr, drawPtr, drawPtr + 4)) {
      const vals = i32(drawPtr, 2);
      fillMode = vals[0];
      stroke = vals[1] !== 0;
    }
  } catch {
    return;
  } finally {
    free(drawPtr);
  }

  if (fillMode === 0 && !stroke) {
    return;
  }

  const fillColor = fillMode !== 0 ? readFillColor(objectPtr) : null;
  const strokeColor = stroke ? readStrokeColor(objectPtr) : null;
  const effectiveFill = fillColor && fillColor.a > 8 ? fillColor : null;
  const effectiveStroke = strokeColor && strokeColor.a > 8 ? strokeColor : null;
  if (!effectiveFill && !effectiveStroke) {
    return;
  }

  const objMatrix = readObjectMatrix(objectPtr);
  const totalMatrix = multiplyMatrix(parentMatrix, objMatrix);
  const scale = matrixScale(totalMatrix);
  const strokeWidth = Math.max(0.25, readStrokeWidth(objectPtr) * scale);

  let segCount = 0;
  try {
    segCount = api.FPDFPath_CountSegments(objectPtr);
  } catch {
    segCount = 0;
  }
  if (segCount <= 0 || segCount > 2500) {
    return;
  }

  // Decompose into subpaths (each MoveTo starts a subpath).
  interface SubpathPoint {
    readonly x: number;
    readonly y: number;
    readonly type: number;
    readonly close: boolean;
  }

  const subpaths: SubpathPoint[][] = [];
  let current: SubpathPoint[] = [];
  const ptPtr = alloc(8);

  try {
    for (let i = 0; i < segCount; i++) {
      const seg = api.FPDFPath_GetPathSegment(objectPtr, i);
      if (!seg) continue;
      const segType = api.FPDFPathSegment_GetType(seg);
      if (!api.FPDFPathSegment_GetPoint(seg, ptPtr, ptPtr + 4)) {
        continue;
      }
      const coords = f32(ptPtr, 2);
      const close = api.FPDFPathSegment_GetClose(seg);
      const pagePt = applyMatrix(totalMatrix, coords[0], coords[1]);
      const displayPt = mapper.point(pagePt.x, pagePt.y);

      if (segType === FPDF_SEGMENT_MOVETO) {
        if (current.length > 0) {
          subpaths.push(current);
        }
        current = [
          { x: displayPt.x, y: displayPt.y, type: segType, close },
        ];
      } else {
        current.push({
          x: displayPt.x,
          y: displayPt.y,
          type: segType,
          close,
        });
      }
    }
    if (current.length > 0) {
      subpaths.push(current);
    }
  } finally {
    free(ptPtr);
  }

  const lineTol = 1.25;

  for (const sp of subpaths) {
    if (sp.length < 2) continue;

    // Skip curves (Beziers are logos/illustrations, not table borders/boxes).
    const hasBezier = sp.some((p) => p.type === FPDF_SEGMENT_BEZIERTO);
    if (hasBezier) continue;

    // Collect closed/open line segments in this subpath.
    const segs: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    for (let i = 1; i < sp.length; i++) {
      segs.push({
        x1: sp[i - 1].x,
        y1: sp[i - 1].y,
        x2: sp[i].x,
        y2: sp[i].y,
      });
    }
    const last = sp[sp.length - 1];
    if (last.close && sp.length >= 3) {
      const dx = Math.abs(last.x - sp[0].x);
      const dy = Math.abs(last.y - sp[0].y);
      if (dx > 0.25 || dy > 0.25) {
        segs.push({
          x1: last.x,
          y1: last.y,
          x2: sp[0].x,
          y2: sp[0].y,
        });
      }
    }

    // Check if the subpath is an axis-aligned rectangle.
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of sp) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    const rectW = maxX - minX;
    const rectH = maxY - minY;

    const allAxisAligned = segs.every(
      (s) =>
        Math.abs(s.x2 - s.x1) <= lineTol || Math.abs(s.y2 - s.y1) <= lineTol,
    );

    if (!allAxisAligned) continue;

    const isRectSubpath =
      sp.length >= 4 &&
      sp.length <= 5 &&
      (last.close ||
        (Math.abs(last.x - sp[0].x) <= lineTol &&
          Math.abs(last.y - sp[0].y) <= lineTol)) &&
      rectW > 0.1 &&
      rectH > 0.1;

    if (isRectSubpath) {
      // Very thin filled rectangle = horizontal or vertical rule (Word/Chrome
      // routinely emit table borders & underlines as thin filled rectangles!).
      const thinLimit = 3.5;
      if (effectiveFill && rectH <= thinLimit && rectW >= 6) {
        lines.push({
          x1: minX,
          y1: minY + rectH / 2,
          x2: maxX,
          y2: minY + rectH / 2,
          thickness: Math.max(0.5, rectH),
          color: effectiveFill,
          orientation: 'h',
        });
        continue;
      }
      if (effectiveFill && rectW <= thinLimit && rectH >= 6) {
        lines.push({
          x1: minX + rectW / 2,
          y1: minY,
          x2: minX + rectW / 2,
          y2: maxY,
          thickness: Math.max(0.5, rectW),
          color: effectiveFill,
          orientation: 'v',
        });
        continue;
      }

      // Skip full-page white background fills.
      const coversPage =
        rectW >= pageWidth * 0.94 && rectH >= pageHeight * 0.94;
      const isWhiteFill =
        effectiveFill !== null &&
        effectiveFill.r >= 248 &&
        effectiveFill.g >= 248 &&
        effectiveFill.b >= 248;
      if (coversPage && isWhiteFill && !effectiveStroke) {
        continue;
      }

      if (rectW >= 4 && rectH >= 4) {
        rects.push({
          x: minX,
          y: minY,
          width: rectW,
          height: rectH,
          fillColor: effectiveFill,
          strokeColor: effectiveStroke,
          strokeWidth: effectiveStroke ? strokeWidth : 0,
        });
      }

      // Also expose stroked rectangle edges as individual grid lines so
      // table detection finds cell borders drawn via `re S` or `re B`.
      if (effectiveStroke && rectW >= 8 && rectH >= 8 && !coversPage) {
        lines.push(
          {
            x1: minX,
            y1: minY,
            x2: maxX,
            y2: minY,
            thickness: strokeWidth,
            color: effectiveStroke,
            orientation: 'h',
          },
          {
            x1: minX,
            y1: maxY,
            x2: maxX,
            y2: maxY,
            thickness: strokeWidth,
            color: effectiveStroke,
            orientation: 'h',
          },
          {
            x1: minX,
            y1: minY,
            x2: minX,
            y2: maxY,
            thickness: strokeWidth,
            color: effectiveStroke,
            orientation: 'v',
          },
          {
            x1: maxX,
            y1: minY,
            x2: maxX,
            y2: maxY,
            thickness: strokeWidth,
            color: effectiveStroke,
            orientation: 'v',
          },
        );
      }
      continue;
    }

    // Open stroked path: emit individual horizontal/vertical line segments.
    if (effectiveStroke) {
      for (const s of segs) {
        const dx = Math.abs(s.x2 - s.x1);
        const dy = Math.abs(s.y2 - s.y1);
        if (dy <= lineTol && dx >= 6) {
          lines.push({
            x1: Math.min(s.x1, s.x2),
            y1: (s.y1 + s.y2) / 2,
            x2: Math.max(s.x1, s.x2),
            y2: (s.y1 + s.y2) / 2,
            thickness: strokeWidth,
            color: effectiveStroke,
            orientation: 'h',
          });
        } else if (dx <= lineTol && dy >= 6) {
          lines.push({
            x1: (s.x1 + s.x2) / 2,
            y1: Math.min(s.y1, s.y2),
            x2: (s.x1 + s.x2) / 2,
            y2: Math.max(s.y1, s.y2),
            thickness: strokeWidth,
            color: effectiveStroke,
            orientation: 'v',
          });
        }
      }
    }
  }
}

// ─── Image extraction & encoding ────────────────────────────────────────────

function bitmapToRgba(bitmap: number): {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  hasTransparency: boolean;
} | null {
  const api = pdfium!;
  const width = api.FPDFBitmap_GetWidth(bitmap);
  const height = api.FPDFBitmap_GetHeight(bitmap);
  const stride = api.FPDFBitmap_GetStride(bitmap);
  const format = api.FPDFBitmap_GetFormat(bitmap);
  const bufPtr = api.FPDFBitmap_GetBuffer(bitmap);
  if (!width || !height || !stride || !bufPtr) {
    return null;
  }

  // Downsample huge images directly during BGRA→RGBA copy to cap memory/DOCX size.
  const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(width, height));
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  const rgba = new Uint8ClampedArray(outW * outH * 4);
  const mem = heap();
  let hasTransparency = false;

  for (let oy = 0; oy < outH; oy++) {
    const sy = Math.min(height - 1, Math.floor(oy / scale));
    const rowBase = bufPtr + sy * stride;
    for (let ox = 0; ox < outW; ox++) {
      const sx = Math.min(width - 1, Math.floor(ox / scale));
      const dst = (oy * outW + ox) * 4;
      if (format === FPDF_BITMAP_BGRA || format === FPDF_BITMAP_BGRX) {
        const src = rowBase + sx * 4;
        rgba[dst] = mem[src + 2];
        rgba[dst + 1] = mem[src + 1];
        rgba[dst + 2] = mem[src];
        const alpha = format === FPDF_BITMAP_BGRA ? mem[src + 3] : 255;
        rgba[dst + 3] = alpha;
        if (alpha < 250) hasTransparency = true;
      } else if (format === FPDF_BITMAP_BGR) {
        const src = rowBase + sx * 3;
        rgba[dst] = mem[src + 2];
        rgba[dst + 1] = mem[src + 1];
        rgba[dst + 2] = mem[src];
        rgba[dst + 3] = 255;
      } else if (format === FPDF_BITMAP_GRAY) {
        const g = mem[rowBase + sx];
        rgba[dst] = g;
        rgba[dst + 1] = g;
        rgba[dst + 2] = g;
        rgba[dst + 3] = 255;
      } else {
        const src = rowBase + sx * 4;
        rgba[dst] = mem[src + 2];
        rgba[dst + 1] = mem[src + 1];
        rgba[dst + 2] = mem[src];
        rgba[dst + 3] = 255;
      }
    }
  }

  return { width: outW, height: outH, rgba, hasTransparency };
}

/** Detects solid-color / completely white spacer images to avoid clutter. */
function isSolidOrBlankImage(rgba: Uint8ClampedArray): boolean {
  if (rgba.length < 16) return true;
  const r0 = rgba[0];
  const g0 = rgba[1];
  const b0 = rgba[2];
  const a0 = rgba[3];
  const stride = Math.max(4, Math.floor(rgba.length / 400) * 4);
  for (let i = 0; i < rgba.length; i += stride) {
    if (
      Math.abs(rgba[i] - r0) > 6 ||
      Math.abs(rgba[i + 1] - g0) > 6 ||
      Math.abs(rgba[i + 2] - b0) > 6 ||
      Math.abs(rgba[i + 3] - a0) > 6
    ) {
      return false;
    }
  }
  return true;
}

async function encodeRgbaInWorker(
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
  preferJpeg: boolean,
): Promise<{ mimeType: 'image/png' | 'image/jpeg'; bytes: Uint8Array } | null> {
  if (typeof OffscreenCanvas === 'undefined') {
    return null;
  }
  try {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const imgData = ctx.createImageData(width, height);
    imgData.data.set(rgba);
    ctx.putImageData(imgData, 0, 0);
    const mimeType: 'image/png' | 'image/jpeg' = preferJpeg
      ? 'image/jpeg'
      : 'image/png';
    const blob = await canvas.convertToBlob({
      type: mimeType,
      quality: preferJpeg ? 0.88 : undefined,
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { mimeType, bytes };
  } catch {
    return null;
  }
}

// ─── Hyperlinks ─────────────────────────────────────────────────────────────

function extractLinks(
  page: number,
  mapper: DisplayMapper,
): PdfLayoutLink[] {
  const api = pdfium!;
  const links: PdfLayoutLink[] = [];
  const startPosPtr = alloc(4);
  const linkAnnotPtr = alloc(4);
  const rectPtr = alloc(16);

  try {
    i32(startPosPtr, 1)[0] = 0;
    let safety = 0;
    while (
      safety++ < 500 &&
      api.FPDFLink_Enumerate(page, startPosPtr, linkAnnotPtr)
    ) {
      const linkAnnot = u32(linkAnnotPtr, 1)[0];
      if (!linkAnnot) continue;
      const action = api.FPDFLink_GetAction(linkAnnot);
      if (!action) continue;
      if (api.FPDFAction_GetType(action) !== PDFACTION_URI) continue;

      const urlLen = api.FPDFAction_GetURIPath(docPtr, action, 0, 0);
      if (!urlLen || urlLen <= 1 || urlLen > 4096) continue;
      const urlPtr = alloc(urlLen);
      let url = '';
      try {
        api.FPDFAction_GetURIPath(docPtr, action, urlPtr, urlLen);
        url = readUtf8(urlPtr).trim();
      } finally {
        free(urlPtr);
      }
      if (!url || !/^https?:\/\/|^mailto:/i.test(url)) continue;

      if (api.FPDFLink_GetAnnotRect(linkAnnot, rectPtr)) {
        // FS_RECTF: left, top, right, bottom
        const v = f32(rectPtr, 4);
        const p1 = mapper.point(v[0], v[3]);
        const p2 = mapper.point(v[2], v[1]);
        const minX = Math.min(p1.x, p2.x);
        const maxX = Math.max(p1.x, p2.x);
        const minY = Math.min(p1.y, p2.y);
        const maxY = Math.max(p1.y, p2.y);
        if (maxX - minX > 1 && maxY - minY > 1) {
          links.push({
            x: minX,
            y: minY,
            width: maxX - minX,
            height: maxY - minY,
            url,
          });
        }
      }
    }
  } catch {
    /* ignore link extraction errors */
  } finally {
    free(startPosPtr);
    free(linkAnnotPtr);
    free(rectPtr);
  }

  return links;
}

// ─── Page Extraction ────────────────────────────────────────────────────────

async function extractPage(
  pageIndex: number,
  options?: {
    readonly includeImages?: boolean;
    readonly includeNonTextBackground?: boolean;
    readonly backgroundScale?: number;
  },
): Promise<PdfWorkerPageLayout> {
  if (!pdfium || !docPtr) {
    throw new Error('No PDF document is open.');
  }
  const api = pdfium;
  const page = api.FPDF_LoadPage(docPtr, pageIndex);
  if (!page) {
    throw new Error(`Could not load page ${pageIndex + 1}.`);
  }

  const textPage = api.FPDFText_LoadPage(page);
  const pageWidth = api.FPDF_GetPageWidthF(page) || 612;
  const pageHeight = api.FPDF_GetPageHeightF(page) || 792;
  let rotation = 0;
  try {
    rotation = (api.FPDFPage_GetRotation(page) || 0) * 90;
  } catch {
    rotation = 0;
  }

  const mapper = createDisplayMapper(page, pageWidth, pageHeight);
  const fontCache = new Map<number, FontMeta>();
  const glyphsByObject = indexVisibleGlyphsByObject(textPage, mapper);

  const visibleRuns: PdfLayoutTextRun[] = [];
  const invisibleRuns: PdfLayoutTextRun[] = [];
  const lines: PdfLayoutLine[] = [];
  const rects: PdfLayoutRect[] = [];
  const images: PdfLayoutImage[] = [];
  const rawImages: PdfRawRgbaImage[] = [];
  const textObjectPtrs: number[] = [];

  const includeImages = options?.includeImages ?? true;
  let imageSeq = 0;

  interface PendingImage {
    readonly objectPtr: number;
    readonly rect: { x: number; y: number; width: number; height: number };
  }
  const pendingImages: PendingImage[] = [];

  const visitContainer = (
    count: number,
    getAt: (idx: number) => number,
    parentMatrix: AffineMatrix,
    depth: number,
  ): void => {
    if (depth > MAX_FORM_DEPTH) return;

    for (let i = 0; i < count; i++) {
      let objPtr = 0;
      try {
        objPtr = getAt(i);
      } catch {
        objPtr = 0;
      }
      if (!objPtr) continue;

      let objType = 0;
      try {
        objType = api.FPDFPageObj_GetType(objPtr);
      } catch {
        continue;
      }

      if (objType === FPDF_PAGEOBJ_FORM) {
        const formMatrix = readObjectMatrix(objPtr);
        const combined = multiplyMatrix(parentMatrix, formMatrix);
        let childCount = 0;
        try {
          childCount = api.FPDFFormObj_CountObjects(objPtr);
        } catch {
          childCount = 0;
        }
        if (childCount > 0) {
          visitContainer(
            childCount,
            (idx) => api.FPDFFormObj_GetObject(objPtr, idx),
            combined,
            depth + 1,
          );
        }
        continue;
      }

      if (objType === FPDF_PAGEOBJ_TEXT) {
        textObjectPtrs.push(objPtr);
        let renderMode = 0;
        try {
          renderMode = api.FPDFTextObj_GetTextRenderMode(objPtr);
        } catch {
          renderMode = 0;
        }
        const text = readTextString(objPtr, textPage)
          .replace(/\r\n?/g, ' ')
          .replace(/\u0000/g, '');
        if (!text.trim()) continue;

        const bounds = readObjectBounds(objPtr);
        if (!bounds) continue;
        const rect = mapper.rectFromLocalBounds(bounds, parentMatrix);
        if (rect.width <= 0.1 || rect.height <= 0.1) continue;

        const objMatrix = readObjectMatrix(objPtr);
        const totalMatrix = multiplyMatrix(parentMatrix, objMatrix);
        const totalScale = matrixScale(totalMatrix);

        // Compute baseline rotation angle in display space.
        const originPage = applyMatrix(totalMatrix, 0, 0);
        const unitXPage = applyMatrix(totalMatrix, 1, 0);
        const originDisp = mapper.point(originPage.x, originPage.y);
        const unitXDisp = mapper.point(unitXPage.x, unitXPage.y);
        const angleDeg =
          (Math.atan2(unitXDisp.y - originDisp.y, unitXDisp.x - originDisp.x) *
            180) /
          Math.PI;

        const sizePtr = alloc(4);
        let rawFontSize = 0;
        try {
          if (api.FPDFTextObj_GetFontSize(objPtr, sizePtr)) {
            rawFontSize = f32(sizePtr, 1)[0] || 0;
          }
        } finally {
          free(sizePtr);
        }
        const fontSize = Math.max(
          4,
          Math.min(
            144,
            rawFontSize > 0
              ? rawFontSize * totalScale
              : Math.max(6, rect.height * 0.82),
          ),
        );

        let fontPtr = 0;
        try {
          fontPtr = api.FPDFTextObj_GetFont(objPtr);
        } catch {
          fontPtr = 0;
        }
        const fontMeta = readFontMeta(fontPtr, fontCache);

        // Detect synthetic italic shear from the text matrix.
        const shearRatio =
          Math.abs(objMatrix[3]) > 0.001
            ? Math.abs(objMatrix[2] / objMatrix[3])
            : 0;
        const strokeBold =
          (renderMode === 1 || renderMode === 2) &&
          readStrokeWidth(objPtr) > 0;

        const fill = readFillColor(objPtr);
        const stroke = readStrokeColor(objPtr);
        const color: PdfRgbColor =
          renderMode === 1
            ? stroke ?? { r: 0, g: 0, b: 0, a: 255 }
            : fill ?? { r: 0, g: 0, b: 0, a: 255 };

        // Baseline Y: originDisp.y clamped inside [rect.y, rect.y + rect.height].
        const baselineY =
          originDisp.y >= rect.y - 2 &&
          originDisp.y <= rect.y + rect.height + 2
            ? originDisp.y
            : rect.y + rect.height * 0.8;

        const runColor: PdfRgbColor =
          renderMode === 3
            ? { r: 17, g: 24, b: 39, a: 255 }
            : color;
        const isBold = fontMeta.bold || strokeBold;
        const isItalic = fontMeta.italic || shearRatio >= 0.12;
        const isHorizontal = Math.abs(angleDeg) <= 12;
        const mono = isMonoFont(fontMeta.family, fontMeta.baseName);

        const glyphs = isHorizontal ? glyphsByObject.get(objPtr) : undefined;
        const targetRuns = renderMode === 3 ? invisibleRuns : visibleRuns;

        if (glyphs && glyphs.length > 0) {
          // Measure typical single-character advance from visible glyphs.
          const widths = glyphs
            .map((g) => g.right - g.x)
            .filter((w) => w > 0.5 && w < fontSize * 2)
            .sort((a, b) => a - b);
          const medianGlyphW =
            widths.length > 0
              ? widths[Math.floor(widths.length / 2)]
              : fontSize * (mono ? 0.6 : 0.45);
          const spaceAdvance = mono
            ? Math.max(fontSize * 0.48, medianGlyphW)
            : Math.max(fontSize * 0.22, medianGlyphW * 0.55);

          // Estimate baseline intra-word character tracking (35th percentile of
          // consecutive glyph advance-cell gaps) so HarfBuzz-kerned TJ word spaces
          // before diagonal/overhanging capitals (`, Vert.x`, `, AWS`, `, TypeScript`,
          // `, JDBC`) are recovered without inserting false spaces in letter-spaced
          // uppercase headings (`TECHNICAL SKILLS`).
          let baselineTracking = 0;
          if (!mono && glyphs.length >= 4) {
            const rawGaps: number[] = [];
            for (let gi = 1; gi < glyphs.length; gi++) {
              const g = glyphs[gi].x - glyphs[gi - 1].right;
              if (g < fontSize * 1.4) {
                rawGaps.push(Math.max(0, g));
              }
            }
            if (rawGaps.length >= 3) {
              rawGaps.sort((a, b) => a - b);
              baselineTracking = rawGaps[Math.floor(rawGaps.length * 0.35)] ?? 0;
            }
          }

          // Split non-monospace runs across wide TJ column gaps (>= 1.8em), while
          // keeping monospace runs together with exact reconstructed space counts.
          const splitGap = mono ? Infinity : Math.max(14, fontSize * 1.8);

          let segStartX = glyphs[0].x;
          let segMaxRight = glyphs[0].right;
          let segText = glyphs[0].ch;

          const flushSubRun = (): void => {
            if (!segText.trim()) return;
            targetRuns.push({
              text: segText,
              x: segStartX,
              y: rect.y,
              width: Math.max(1, segMaxRight - segStartX),
              height: rect.height,
              baselineY,
              fontSize,
              fontFamily: fontMeta.family,
              fontName: fontMeta.baseName,
              bold: isBold,
              italic: isItalic,
              color: runColor,
              angleDeg,
            });
          };

          for (let gi = 1; gi < glyphs.length; gi++) {
            const prevG = glyphs[gi - 1];
            const curG = glyphs[gi];
            const gap = curG.x - prevG.right;

            if (gap >= splitGap) {
              flushSubRun();
              segStartX = curG.x;
              segMaxRight = curG.right;
              segText = curG.ch;
              continue;
            }

            if (mono) {
              if (gap >= spaceAdvance * 0.65) {
                const count = Math.min(
                  48,
                  Math.max(1, Math.round(gap / spaceAdvance)),
                );
                segText += ' '.repeat(count);
              } else if (curG.spaceBefore) {
                segText += ' ';
              }
            } else {
              const netGap = gap - baselineTracking;
              const punctBoundary =
                /[,.;:•·|)\]]/.test(prevG.ch) || /[•·|([]/.test(curG.ch);
              const minWordSpaceGap = Math.max(
                0.85,
                fontSize * (punctBoundary ? 0.105 : 0.145),
              );
              if (curG.spaceBefore || netGap >= minWordSpaceGap) {
                segText += ' ';
              }
            }

            segText += curG.ch;
            segMaxRight = Math.max(segMaxRight, curG.right);
          }
          flushSubRun();
        } else {
          // Fallback when per-char boxes aren't available: shift `x` past any
          // leading whitespace characters if `rect.x` started at `originDisp.x`.
          let cleanText = text;
          let adjX = rect.x;
          let adjW = rect.width;
          const leadMatch = /^([ \t\u00a0]+)/.exec(text);
          if (leadMatch && isHorizontal) {
            let cols = 0;
            for (const ch of leadMatch[1]) {
              cols += ch === '\t' ? 4 : 1;
            }
            const spaceW = fontSize * (mono ? 0.6 : 0.28);
            const shift = cols * spaceW;
            if (Math.abs(rect.x - originDisp.x) <= fontSize * 0.45) {
              adjX = rect.x + shift;
              adjW = Math.max(1, rect.width - shift);
            }
            cleanText = text.slice(leadMatch[1].length);
          }

          targetRuns.push({
            text: cleanText,
            x: adjX,
            y: rect.y,
            width: adjW,
            height: rect.height,
            baselineY,
            fontSize,
            fontFamily: fontMeta.family,
            fontName: fontMeta.baseName,
            bold: isBold,
            italic: isItalic,
            color: runColor,
            angleDeg,
          });
        }
        continue;
      }

      if (objType === FPDF_PAGEOBJ_PATH) {
        extractPathPrimitives(
          objPtr,
          parentMatrix,
          mapper,
          pageWidth,
          pageHeight,
          lines,
          rects,
        );
        continue;
      }

      if (
        objType === FPDF_PAGEOBJ_IMAGE &&
        includeImages &&
        pendingImages.length < MAX_IMAGES_PER_PAGE
      ) {
        const bounds = readObjectBounds(objPtr);
        if (!bounds) continue;
        const rect = mapper.rectFromLocalBounds(bounds, parentMatrix);
        if (rect.width >= 10 && rect.height >= 10) {
          pendingImages.push({ objectPtr: objPtr, rect });
        }
      }
    }
  };

  try {
    let topCount = 0;
    try {
      topCount = api.FPDFPage_CountObjects(page);
    } catch {
      topCount = 0;
    }
    visitContainer(
      topCount,
      (idx) => api.FPDFPage_GetObject(page, idx),
      IDENTITY_MATRIX,
      0,
    );

    const links = extractLinks(page, mapper);

    const visibleChars = visibleRuns.reduce(
      (sum, r) => sum + r.text.replace(/\s+/g, '').length,
      0,
    );
    const invisibleChars = invisibleRuns.reduce(
      (sum, r) => sum + r.text.replace(/\s+/g, '').length,
      0,
    );
    const useVisible = visibleChars >= 20 || visibleChars >= invisibleChars;
    const selectedRuns = useVisible ? visibleRuns : invisibleRuns;
    const textCharCount = useVisible ? visibleChars : invisibleChars;

    // Extract image bitmaps (skipping full-page scan images when text is present).
    for (const pending of pendingImages) {
      const coversPage =
        pending.rect.width >= pageWidth * 0.9 &&
        pending.rect.height >= pageHeight * 0.9;
      if (coversPage && textCharCount >= 20) {
        // Likely a background paper texture or scanned-page image behind OCR text.
        continue;
      }

      let bmp = 0;
      try {
        bmp = api.FPDFImageObj_GetRenderedBitmap(
          docPtr,
          page,
          pending.objectPtr,
        );
      } catch {
        bmp = 0;
      }
      if (!bmp) {
        try {
          bmp = api.FPDFImageObj_GetBitmap(pending.objectPtr);
        } catch {
          bmp = 0;
        }
      }
      if (!bmp) continue;

      try {
        const decoded = bitmapToRgba(bmp);
        if (!decoded || isSolidOrBlankImage(decoded.rgba)) {
          continue;
        }
        const id = `p${pageIndex}_img${++imageSeq}`;
        const preferJpeg =
          !decoded.hasTransparency && decoded.width * decoded.height > 80_000;
        const encoded = await encodeRgbaInWorker(
          decoded.width,
          decoded.height,
          decoded.rgba,
          preferJpeg,
        );
        if (encoded) {
          images.push({
            id,
            x: pending.rect.x,
            y: pending.rect.y,
            width: pending.rect.width,
            height: pending.rect.height,
            pixelWidth: decoded.width,
            pixelHeight: decoded.height,
            mimeType: encoded.mimeType,
            bytes: encoded.bytes,
          });
        } else {
          rawImages.push({
            id,
            x: pending.rect.x,
            y: pending.rect.y,
            width: pending.rect.width,
            height: pending.rect.height,
            pixelWidth: decoded.width,
            pixelHeight: decoded.height,
            rgba: decoded.rgba,
          });
        }
      } finally {
        api.FPDFBitmap_Destroy(bmp);
      }
    }

    // Optional non-text background rendering for `exact` layout mode.
    let backgroundImage: PdfWorkerPageLayout['backgroundImage'];
    let backgroundRgba: PdfWorkerPageLayout['backgroundRgba'];

    if (options?.includeNonTextBackground) {
      for (const ptr of textObjectPtrs) {
        try {
          api.FPDFPageObj_SetFillColor(ptr, 0, 0, 0, 0);
          api.FPDFPageObj_SetStrokeColor(ptr, 0, 0, 0, 0);
        } catch {
          /* ignore */
        }
      }
      const scale = Math.max(0.75, Math.min(2.5, options.backgroundScale ?? 1.5));
      const bmpW = Math.max(1, Math.min(MAX_IMAGE_DIM, Math.round(pageWidth * scale)));
      const bmpH = Math.max(1, Math.min(MAX_IMAGE_DIM, Math.round(pageHeight * scale)));
      const bgBmp = api.FPDFBitmap_Create(bmpW, bmpH, 0);
      if (bgBmp) {
        try {
          api.FPDFBitmap_FillRect(bgBmp, 0, 0, bmpW, bmpH, 0xffffffff);
          api.FPDF_RenderPageBitmap(bgBmp, page, 0, 0, bmpW, bmpH, 0, 0x01);
          const decoded = bitmapToRgba(bgBmp);
          if (decoded && !isSolidOrBlankImage(decoded.rgba)) {
            const encoded = await encodeRgbaInWorker(
              decoded.width,
              decoded.height,
              decoded.rgba,
              true,
            );
            if (encoded) {
              backgroundImage = {
                mimeType: encoded.mimeType,
                bytes: encoded.bytes,
                pixelWidth: decoded.width,
                pixelHeight: decoded.height,
              };
            } else {
              backgroundRgba = {
                pixelWidth: decoded.width,
                pixelHeight: decoded.height,
                rgba: decoded.rgba,
              };
            }
          }
        } finally {
          api.FPDFBitmap_Destroy(bgBmp);
        }
      }
    }

    return {
      pageIndex,
      width: pageWidth,
      height: pageHeight,
      rotation,
      textRuns: selectedRuns,
      lines,
      rects,
      images,
      rawImages,
      links,
      hasVisibleText: visibleChars >= 20,
      textCharCount,
      backgroundImage,
      backgroundRgba,
    };
  } finally {
    mapper.destroy();
    if (textPage) {
      try {
        api.FPDFText_ClosePage(textPage);
      } catch {
        /* ignore */
      }
    }
    try {
      api.FPDF_ClosePage(page);
    } catch {
      /* ignore */
    }
  }
}

async function renderPageRgba(
  pageIndex: number,
  scale: number,
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  if (!pdfium || !docPtr) {
    throw new Error('No PDF document is open.');
  }
  const api = pdfium;
  const page = api.FPDF_LoadPage(docPtr, pageIndex);
  if (!page) {
    throw new Error(`Could not load page ${pageIndex + 1} for rendering.`);
  }
  try {
    const pageWidth = api.FPDF_GetPageWidthF(page) || 612;
    const pageHeight = api.FPDF_GetPageHeightF(page) || 792;
    const s = Math.max(0.5, Math.min(3, scale));
    const width = Math.max(1, Math.round(pageWidth * s));
    const height = Math.max(1, Math.round(pageHeight * s));
    const bmp = api.FPDFBitmap_Create(width, height, 0);
    if (!bmp) {
      throw new Error('Could not allocate bitmap for page rendering.');
    }
    try {
      api.FPDFBitmap_FillRect(bmp, 0, 0, width, height, 0xffffffff);
      api.FPDF_RenderPageBitmap(bmp, page, 0, 0, width, height, 0, 0x01);
      const decoded = bitmapToRgba(bmp);
      if (!decoded) {
        throw new Error('Could not decode rendered page bitmap.');
      }
      return {
        width: decoded.width,
        height: decoded.height,
        rgba: decoded.rgba,
      };
    } finally {
      api.FPDFBitmap_Destroy(bmp);
    }
  } finally {
    api.FPDF_ClosePage(page);
  }
}

const workerApi: PdfLayoutWorkerApi = {
  open,
  extractPage,
  renderPageRgba,
  close: closeDocument,
};

Comlink.expose(workerApi);
