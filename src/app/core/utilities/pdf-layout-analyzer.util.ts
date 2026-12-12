/**
 * Pure client-side PDF layout reconstruction engine.
 *
 * Transforms raw extracted PDF primitives (positioned text runs, vector lines,
 * filled/stroked rectangles, embedded images, hyperlinks) into a structured
 * `DocxDocumentModel` preserving headings, paragraphs, inline typography,
 * colors, alignment, indentation, tab stops, lists, bordered & borderless
 * tables, multi-column/sidebar layouts, shading, dividers, and images.
 *
 * Free of DOM/PDFium dependencies so it is fast, deterministic, and directly
 * unit-testable.
 */

import type {
  DocxAlignment,
  DocxBlock,
  DocxBorder,
  DocxCellBorders,
  DocxDividerBlock,
  DocxDocumentModel,
  DocxImageBlock,
  DocxLayoutMode,
  DocxPageMargins,
  DocxPageModel,
  DocxParagraphBlock,
  DocxRun,
  DocxTableBlock,
  DocxTableCell,
  DocxTableRow,
  DocxTextRun,
  PdfLayoutImage,
  PdfLayoutLine,
  PdfLayoutRect,
  PdfLayoutTextRun,
  PdfPageRawLayout,
  PdfRgbColor,
} from '../models/docx-layout.models';
import {
  familyFromFontName,
  isBoldFontName,
  isItalicFontName,
} from './native-text-style.util';
import type { OcrWord } from '../services/ocr/ocr.service';
import type { PdfjsTextItemLike } from '../services/pdf/pdf-render.service';

export interface AnalyzeLayoutOptions {
  readonly title?: string;
  readonly mode?: DocxLayoutMode;
}

interface RegionBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface EnrichedRun extends PdfLayoutTextRun {
  readonly idx: number;
  underline: boolean;
  strike: boolean;
  highlightFill?: string;
  linkUrl?: string;
}

interface VisualLine {
  readonly runs: EnrichedRun[];
  readonly x: number;
  readonly y: number;
  readonly right: number;
  readonly bottom: number;
  readonly height: number;
  readonly baselineY: number;
  readonly fontSize: number;
  readonly text: string;
}

interface HorizontalSegment {
  readonly runs: EnrichedRun[];
  readonly x: number;
  readonly right: number;
  readonly y: number;
  readonly bottom: number;
  readonly text: string;
}

// ─── Font & Color Helpers ───────────────────────────────────────────────────

/**
 * Exact PostScript / compressed-name spacing map.
 *
 * IMPORTANT: Never collapses two *different* fonts into one another (e.g.,
 * Helvetica stays Helvetica, Arial stays Arial, Carlito stays Carlito,
 * Roboto stays Roboto, Liberation Sans stays Liberation Sans). This table
 * ONLY restores standard word spacing for PostScript / platform spellings of
 * the exact same typeface so Word/LibreOffice/Pages resolve the real font.
 */
const EXACT_POSTSCRIPT_FONT_NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^arial(?:mt|psmt)?$/i, 'Arial'],
  [/^arialnarrow$/i, 'Arial Narrow'],
  [/^arialblack$/i, 'Arial Black'],
  [/^arialrounded(?:mt)?(?:bold)?$/i, 'Arial Rounded MT Bold'],
  [/^helvetica(?:neue)?$/i, 'Helvetica'],
  [/^helveticaneue$/i, 'Helvetica Neue'],
  [/^calibri$/i, 'Calibri'],
  [/^calibrilight$/i, 'Calibri Light'],
  [/^carlito$/i, 'Carlito'],
  [/^cambria$/i, 'Cambria'],
  [/^cambriamath$/i, 'Cambria Math'],
  [/^caladea$/i, 'Caladea'],
  [/^timesnewroman(?:ps|mt|psmt)?$/i, 'Times New Roman'],
  [/^times(?:roman)?$/i, 'Times New Roman'],
  [/^couriernew(?:ps|mt|psmt)?$/i, 'Courier New'],
  [/^courier$/i, 'Courier New'],
  [/^georgia$/i, 'Georgia'],
  [/^garamond$/i, 'Garamond'],
  [/^ebgaramond$/i, 'EB Garamond'],
  [/^verdana$/i, 'Verdana'],
  [/^tahoma$/i, 'Tahoma'],
  [/^trebuchetms$/i, 'Trebuchet MS'],
  [/^trebuchet$/i, 'Trebuchet MS'],
  [/^segoeui$/i, 'Segoe UI'],
  [/^comicsansms$/i, 'Comic Sans MS'],
  [/^palatinolinotype$/i, 'Palatino Linotype'],
  [/^centurygothic$/i, 'Century Gothic'],
  [/^bookantiqua$/i, 'Book Antiqua'],
  [/^bookmanoldstyle$/i, 'Bookman Old Style'],
  [/^lucidasans(?:unicode)?$/i, 'Lucida Sans'],
  [/^lucidaconsole$/i, 'Lucida Console'],
  [/^lucidagrande$/i, 'Lucida Grande'],
  [/^gillsans(?:mt)?$/i, 'Gill Sans'],
  [/^franklingothic$/i, 'Franklin Gothic'],
  [/^opensans$/i, 'Open Sans'],
  [/^sourcesanspro$/i, 'Source Sans Pro'],
  [/^sourcesans3$/i, 'Source Sans 3'],
  [/^sourceserifpro$/i, 'Source Serif Pro'],
  [/^sourceserif4$/i, 'Source Serif 4'],
  [/^sourcecodepro$/i, 'Source Code Pro'],
  [/^liberationsans$/i, 'Liberation Sans'],
  [/^liberationserif$/i, 'Liberation Serif'],
  [/^liberationmono$/i, 'Liberation Mono'],
  [/^dejavusans$/i, 'DejaVu Sans'],
  [/^dejavuserif$/i, 'DejaVu Serif'],
  [/^dejavusansmono$/i, 'DejaVu Sans Mono'],
  [/^notosans$/i, 'Noto Sans'],
  [/^notoserif$/i, 'Noto Serif'],
  [/^notosansmono$/i, 'Noto Sans Mono'],
  [/^ptsans$/i, 'PT Sans'],
  [/^ptserif$/i, 'PT Serif'],
  [/^ptmono$/i, 'PT Mono'],
  [/^firasans$/i, 'Fira Sans'],
  [/^firacode$/i, 'Fira Code'],
  [/^firamono$/i, 'Fira Mono'],
  [/^ibmplexsans$/i, 'IBM Plex Sans'],
  [/^ibmplexserif$/i, 'IBM Plex Serif'],
  [/^ibmplexmono$/i, 'IBM Plex Mono'],
  [/^playfairdisplay$/i, 'Playfair Display'],
  [/^worksans$/i, 'Work Sans'],
  [/^dmsans$/i, 'DM Sans'],
  [/^dmserifdisplay$/i, 'DM Serif Display'],
  [/^plusjakartasans$/i, 'Plus Jakarta Sans'],
  [/^jetbrainsmono$/i, 'JetBrains Mono'],
  [/^robotocondensed$/i, 'Roboto Condensed'],
  [/^robotomono$/i, 'Roboto Mono'],
  [/^robotoslab$/i, 'Roboto Slab'],
  [/^nimbussans$/i, 'Nimbus Sans'],
  [/^nimbusroman$/i, 'Nimbus Roman'],
  [/^nimbusmono$/i, 'Nimbus Mono'],
  [/^sans[- ]?serif$/i, 'Arial'],
  [/^serif$/i, 'Times New Roman'],
  [/^monospace$/i, 'Courier New'],
];

const SUBSET_PREFIX_RE = /^[A-Z]{6}\+/;
const STYLE_SUFFIX_RE =
  /[\s,_-]+(?:Regular|Book|Roman|Normal|Medium|Bold|Italic|Oblique|BoldItalic|BoldOblique|Semibold|SemiBold|DemiBold|Demi|Black|Heavy|Light|ExtraLight|UltraLight|Thin|ExtraBold|UltraBold|Condensed|Narrow)+$/i;

export function mapPdfFontToWord(fontFamily: string, fontName = ''): string {
  const raw = (fontFamily || familyFromFontName(fontName) || '')
    .replace(SUBSET_PREFIX_RE, '')
    .replace(/(?:PS)?MT$/i, '')
    .trim();
  if (!raw) return 'Calibri';

  const stripped = raw.replace(STYLE_SUFFIX_RE, '').trim() || raw;
  const compact = stripped.replace(/[\s_-]+/g, '');

  // Check exact PostScript spelling matches first (preferring exact HelveticaNeue over Helvetica).
  if (/^helveticaneue$/i.test(compact)) {
    return 'Helvetica Neue';
  }
  for (const [pattern, target] of EXACT_POSTSCRIPT_FONT_NAMES) {
    if (pattern.test(compact) || pattern.test(stripped)) {
      return target;
    }
  }

  // If the font already contains spaces (e.g. from embedded fontkit familyName), keep it verbatim!
  if (stripped.includes(' ')) {
    return stripped;
  }

  // Otherwise gently split CamelCase PostScript names like `SpaceGrotesk` -> `Space Grotesk`
  // while keeping acronyms like `IBM` or `PT` intact.
  const spaced = stripped
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();

  return spaced || 'Calibri';
}

export function rgbToHex(color: PdfRgbColor): string {
  const c = (n: number): string =>
    Math.max(0, Math.min(255, Math.round(n || 0)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `${c(color.r)}${c(color.g)}${c(color.b)}`;
}

function isNearWhite(color: PdfRgbColor | null | undefined): boolean {
  if (!color || color.a < 10) return true;
  return color.r >= 246 && color.g >= 246 && color.b >= 246;
}

function isNearBlack(hex: string): boolean {
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return r <= 20 && g <= 20 && b <= 20;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function weightedMedianSize(pages: readonly PdfPageRawLayout[]): {
  size: number;
  font: string;
  fonts: string[];
} {
  const buckets = new Map<number, number>();
  const fontCounts = new Map<string, number>();

  for (const page of pages) {
    for (const run of page.textRuns) {
      const len = run.text.replace(/\s+/g, '').length;
      if (len === 0) continue;
      const rounded = Math.round(run.fontSize * 2) / 2;
      buckets.set(rounded, (buckets.get(rounded) ?? 0) + len);
      const wordFont = mapPdfFontToWord(run.fontFamily, run.fontName);
      fontCounts.set(wordFont, (fontCounts.get(wordFont) ?? 0) + len);
    }
  }

  let dominantSize = 11;
  let bestSizeWeight = -1;
  for (const [size, weight] of buckets.entries()) {
    if (size >= 7 && size <= 18 && weight > bestSizeWeight) {
      bestSizeWeight = weight;
      dominantSize = size;
    }
  }
  if (bestSizeWeight < 0 && buckets.size > 0) {
    dominantSize = median([...buckets.keys()]);
  }

  const sortedFonts = [...fontCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);

  return {
    size: Math.max(8, Math.min(16, dominantSize)),
    font: sortedFonts[0] ?? 'Calibri',
    fonts: sortedFonts.length > 0 ? sortedFonts : ['Calibri'],
  };
}

const MONOSPACE_FAMILY_RE =
  /mono|courier|consolas|menlo|monaco|fira\s*code|jetbrains|source\s*code|inconsolata|lucida\s*console|cascadia|hack|iosevka|ankacoder/i;

export function isMonospaceFont(fontFamily: string, fontName = ''): boolean {
  return (
    MONOSPACE_FAMILY_RE.test(fontFamily || '') ||
    MONOSPACE_FAMILY_RE.test(fontName || '')
  );
}

// Structured code syntax patterns for XML/HTML, JSON, YAML/YML, SQL, Shell, and
// common programming languages so code blocks convert properly even when a PDF
// writer styled them with a non-monospace or custom-named font.
const XML_SYNTAX_RE =
  /^\s*(?:<!--[\s\S]*?-->|<!--.*|.*-->|<\?xml\b|<!DOCTYPE\b|<\/?[a-zA-Z_][\w.:-]*(?:\s+[^<>]*)?\/?>)/;
const JSON_SYNTAX_RE =
  /^\s*(?:[{[\]}],?\s*$|"[a-zA-Z0-9_.$@-]+"\s*:\s*(?:["{[\d-]|true\b|false\b|null\b|$))/;
const YAML_KEY_VALUE_RE =
  /^\s*(?:---\s*$|\.\.\.\s*$|-\s+[a-zA-Z0-9_.-]+\s*:\s*(?:\S.*)?$|[a-zA-Z0-9_.-]+\s*:\s*(?:[|>+-]\s*$|#.*$|["'[{].*|\S+.*)?$)/;
const PROG_SYNTAX_RE =
  /^\s*(?:(?:import|export|package|public|private|protected|class|interface|enum|struct|def|fn|func|function|const|let|var|return|try|catch|finally|async|await|SELECT|FROM|WHERE|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+TABLE)\b|@[A-Z]\w*(?:\(.*\))?$|\/\/.*$|#\s+\S+|[a-zA-Z0-9_.-]+\.[a-zA-Z0-9_.-]+\s*=\s*\S+)/;

function isStrongCodeLine(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (XML_SYNTAX_RE.test(t) || JSON_SYNTAX_RE.test(t) || PROG_SYNTAX_RE.test(t)) {
    return true;
  }
  if (/[{};]\s*$/.test(t) && !/[.!?]\s*$/.test(t)) {
    return true;
  }
  return false;
}

function isYamlCandidateLine(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 120) return false;
  if (/^\s*#\s+/.test(text)) return true;
  if (!YAML_KEY_VALUE_RE.test(text)) return false;
  // Exclude natural-language sentences ("Note: Please review this section.")
  // and prose category lists ("Frontend: Angular, TypeScript, HTML, CSS").
  const colonIdx = t.indexOf(':');
  if (colonIdx > 0) {
    const key = t.slice(0, colonIdx).replace(/^-\s+/, '').trim();
    const val = t.slice(colonIdx + 1).trim();
    if (/\s/.test(key)) return false;
    if (val.split(/\s+/).length >= 6 && /[.!?]$/.test(val)) return false;
    const commaCount = (val.match(/,/g) ?? []).length;
    const isBracketedOrQuoted = /^[[{'"`]/.test(val);
    if (commaCount >= 2 && !isBracketedOrQuoted) return false;
  }
  return true;
}

function lineUsesMonospace(line: VisualLine): boolean {
  let monoChars = 0;
  let totalChars = 0;
  for (const r of line.runs) {
    const n = r.text.replace(/\s+/g, '').length;
    totalChars += n;
    if (isMonospaceFont(r.fontFamily, r.fontName)) {
      monoChars += n;
    }
  }
  return totalChars > 0 && monoChars / totalChars >= 0.5;
}

function isCodeBlockLineSet(lines: readonly VisualLine[]): boolean {
  if (lines.length === 0) return false;
  let monoLines = 0;
  let strongSyntaxLines = 0;
  let yamlLines = 0;

  for (const line of lines) {
    if (lineUsesMonospace(line)) monoLines++;
    if (isStrongCodeLine(line.text)) strongSyntaxLines++;
    if (isYamlCandidateLine(line.text)) yamlLines++;
  }

  if (monoLines / lines.length >= 0.5) {
    return true;
  }
  if (strongSyntaxLines >= 2 && strongSyntaxLines / lines.length >= 0.45) {
    return true;
  }
  if (lines.length === 1 && strongSyntaxLines === 1 && XML_SYNTAX_RE.test(lines[0].text)) {
    return true;
  }
  // Multi-line indented YAML / YML block (at least 3 YAML lines and stepped indentation or list keys).
  if (yamlLines >= 3 && yamlLines / lines.length >= 0.7) {
    const xs = lines.map((l) => Math.round(l.x));
    const distinctIndents = new Set(xs).size;
    if (distinctIndents >= 2 || lines.some((l) => /^\s*---\s*$|^\s*-\s+\w+\s*:/.test(l.text))) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes any leading spaces/tabs on a raw text run into an explicit X
 * coordinate shift so `run.x` always marks the first visible character.
 */
function normalizeRunLeadingWhitespace(run: PdfLayoutTextRun): PdfLayoutTextRun {
  const match = /^([ \t\u00a0]+)/.exec(run.text);
  if (!match) return run;
  const rest = run.text.slice(match[1].length);
  if (!rest) return run;

  let cols = 0;
  for (const ch of match[1]) {
    cols += ch === '\t' ? 4 : 1;
  }
  const mono = isMonospaceFont(run.fontFamily, run.fontName);
  const totalChars = Math.max(1, cols + rest.length);
  const measuredCharW =
    mono && run.width > run.fontSize
      ? run.width / totalChars
      : run.fontSize * (mono ? 0.6 : 0.28);
  const charW = Math.max(
    run.fontSize * (mono ? 0.48 : 0.22),
    Math.min(run.fontSize * 0.72, measuredCharW),
  );
  const shift = cols * charW;
  return {
    ...run,
    text: rest,
    x: run.x + shift,
    width: Math.max(1, run.width - shift),
  };
}

// ─── Bullet / List Normalization ────────────────────────────────────────────

const PRIVATE_BULLET_RE = /^[\uE000-\uF8FF]/;
const BULLET_PREFIX_RE =
  /^\s*([\uE000-\uF8FF•●○◦▪▫■□◆◇◈‣⁃∙·✓✔✗✘☐☑☒➢➤➔→⇒★☆▶►▸▹]|[-–—*])\s*/;
const NUMBERED_PREFIX_RE =
  /^\s*((?:\d+(?:\.\d+)*|[a-zA-Z]|[ivxlcdmIVXLCDM]{1,6})[.)]|\((?:\d+|[a-zA-Z]|[ivxlcdmIVXLCDM]{1,6})\))\s+/;

function normalizeBulletGlyph(text: string): string {
  if (!PRIVATE_BULLET_RE.test(text.trimStart())) {
    return text;
  }
  return text.replace(/^(\s*)[\uE000-\uF8FF]/, '$1•');
}

function detectListMarker(text: string): { isList: boolean; markerWidthChars: number } {
  const trimmed = text.trimStart();
  const bullet = BULLET_PREFIX_RE.exec(trimmed);
  if (bullet) {
    // Avoid treating a regular hyphenated negative number or standalone dash as a bullet
    // unless followed by whitespace + word.
    const sym = bullet[1];
    if (sym === '-' || sym === '–' || sym === '—' || sym === '*') {
      if (!/^\s*[-–—*]\s+\S/.test(trimmed)) {
        return { isList: false, markerWidthChars: 0 };
      }
    }
    return { isList: true, markerWidthChars: Math.max(2, bullet[0].length) };
  }
  const num = NUMBERED_PREFIX_RE.exec(trimmed);
  if (num) {
    return { isList: true, markerWidthChars: Math.max(3, num[0].length) };
  }
  return { isList: false, markerWidthChars: 0 };
}

/**
 * Matches standalone labeled metadata / skill category lines such as
 * `Backend: Java, Spring Boot...`, `Frontend: Angular...`, `Location: Pune`.
 */
function isLabeledEntryLine(text: string): boolean {
  return /^[A-Z][A-Za-z0-9/&+#._-]{1,22}:\s+\S/.test(text.trim());
}

// ─── Geometry Utilities ─────────────────────────────────────────────────────

function isHorizontalRun(run: PdfLayoutTextRun): boolean {
  const a = Math.abs(run.angleDeg % 360);
  const norm = a > 180 ? 360 - a : a;
  return norm <= 12;
}

function isWatermarkRun(run: PdfLayoutTextRun, pageW: number, pageH: number): boolean {
  if (!isHorizontalRun(run)) return true;
  // Huge very light-gray text spanning most of the page is almost certainly a watermark.
  if (
    run.fontSize >= 48 &&
    run.color.r >= 195 &&
    run.color.g >= 195 &&
    run.color.b >= 195 &&
    (run.width >= pageW * 0.45 || run.height >= pageH * 0.15)
  ) {
    return true;
  }
  return false;
}

function computePageMargins(
  page: PdfPageRawLayout,
  runs: readonly PdfLayoutTextRun[],
): DocxPageMargins {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const r of runs) {
    minX = Math.min(minX, r.x);
    maxX = Math.max(maxX, r.x + r.width);
    minY = Math.min(minY, r.y);
    maxY = Math.max(maxY, r.y + r.height);
  }
  for (const img of page.images) {
    if (img.width >= page.width * 0.9 && img.height >= page.height * 0.9) {
      continue;
    }
    minX = Math.min(minX, img.x);
    maxX = Math.max(maxX, img.x + img.width);
    minY = Math.min(minY, img.y);
    maxY = Math.max(maxY, img.y + img.height);
  }
  // Include shaded/stroked container boxes that enclose page text (such as
  // full-width code blocks or callout cards) in minX/maxX/minY/maxY so a page
  // starting or ending with a padded container box never shifts vertically or
  // clips its bottom padding into an overflow page.
  for (const rect of page.rects) {
    if (rect.width >= page.width * 0.92 && rect.height >= page.height * 0.92) {
      continue;
    }
    const hasVisibleFill = rect.fillColor !== null && !isNearWhite(rect.fillColor);
    const hasVisibleStroke = rect.strokeColor !== null && !isNearWhite(rect.strokeColor);
    if (!hasVisibleFill && !hasVisibleStroke) continue;
    if (rect.width >= 40 && rect.height >= 12) {
      const enclosesText = runs.some((r) => {
        const cx = r.x + r.width / 2;
        const cy = r.y + r.height / 2;
        return (
          cx >= rect.x - 2 &&
          cx <= rect.x + rect.width + 2 &&
          cy >= rect.y - 2 &&
          cy <= rect.y + rect.height + 2
        );
      });
      minX = Math.min(minX, rect.x);
      maxX = Math.max(maxX, rect.x + rect.width);
      if (enclosesText) {
        minY = Math.min(minY, rect.y);
        maxY = Math.max(maxY, rect.y + rect.height);
      }
    }
  }

  if (!Number.isFinite(minX)) {
    return { topPt: 54, rightPt: 54, bottomPt: 54, leftPt: 54 };
  }

  const maxH = page.width * 0.35;
  const maxV = page.height * 0.45;

  const clampMargin = (raw: number, minLimit: number, maxLimit: number): number =>
    Math.max(minLimit, Math.min(maxLimit, Math.round(raw)));

  const rawLeft = minX;
  const rawRight = page.width - maxX;
  // On left-aligned / ragged-right pages, `rawRight` is often larger than `rawLeft`
  // simply because words wrapped before reaching the PDF's right design margin.
  // Use the symmetric design margin (plus an 8pt font-metric cushion) so substitute
  // fonts in Word / Apple Pages don't wrap early, while keeping centered-only cover
  // pages symmetric.
  const allCenteredLike =
    rawLeft > page.width * 0.18 && Math.abs(rawRight - rawLeft) <= 10;
  const effectiveRight = allCenteredLike
    ? rawRight
    : Math.min(rawLeft, rawRight) - 2;

  return {
    leftPt: clampMargin(rawLeft, 12, maxH),
    rightPt: clampMargin(effectiveRight, 12, maxH),
    topPt: clampMargin(minY, 12, maxV),
    bottomPt: clampMargin(page.height - maxY - 2, 12, maxV),
  };
}

// ─── Line Clustering & Bordered Table Detection ─────────────────────────────

interface MergedLine {
  readonly coord: number; // y for h-line, x for v-line
  readonly start: number;
  readonly end: number;
  readonly thickness: number;
  readonly colorHex: string;
}

function mergeCollinearLines(
  lines: readonly PdfLayoutLine[],
  orientation: 'h' | 'v',
  coordTol = 2.0,
  gapTol = 3.0,
): MergedLine[] {
  const filtered = lines
    .filter((l) => l.orientation === orientation)
    .map((l) => ({
      coord: orientation === 'h' ? (l.y1 + l.y2) / 2 : (l.x1 + l.x2) / 2,
      start: orientation === 'h' ? Math.min(l.x1, l.x2) : Math.min(l.y1, l.y2),
      end: orientation === 'h' ? Math.max(l.x1, l.x2) : Math.max(l.y1, l.y2),
      thickness: l.thickness,
      colorHex: rgbToHex(l.color),
    }))
    .filter((l) => l.end - l.start >= 4)
    .sort((a, b) => a.coord - b.coord || a.start - b.start);

  const clusters: Array<typeof filtered> = [];
  for (const seg of filtered) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(seg.coord - last[0].coord) <= coordTol) {
      last.push(seg);
    } else {
      clusters.push([seg]);
    }
  }

  const merged: MergedLine[] = [];
  for (const cluster of clusters) {
    cluster.sort((a, b) => a.start - b.start);
    const avgCoord =
      cluster.reduce((s, item) => s + item.coord, 0) / cluster.length;
    let cur = {
      coord: avgCoord,
      start: cluster[0].start,
      end: cluster[0].end,
      thickness: cluster[0].thickness,
      colorHex: cluster[0].colorHex,
    };
    for (let i = 1; i < cluster.length; i++) {
      const next = cluster[i];
      if (next.start <= cur.end + gapTol) {
        cur = {
          coord: avgCoord,
          start: cur.start,
          end: Math.max(cur.end, next.end),
          thickness: Math.max(cur.thickness, next.thickness),
          colorHex: cur.colorHex,
        };
      } else {
        merged.push(cur);
        cur = {
          coord: avgCoord,
          start: next.start,
          end: next.end,
          thickness: next.thickness,
          colorHex: next.colorHex,
        };
      }
    }
    merged.push(cur);
  }

  return merged;
}

function snapCoordinates(values: readonly number[], tolerance = 2.5): number[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const groups: number[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const g = groups[groups.length - 1];
    if (sorted[i] - g[g.length - 1] <= tolerance) {
      g.push(sorted[i]);
    } else {
      groups.push([sorted[i]]);
    }
  }
  return groups.map((g) => g.reduce((a, b) => a + b, 0) / g.length);
}

interface DetectedBorderedTable {
  readonly rect: RegionBox;
  readonly block: DocxTableBlock;
  readonly consumedRunIds: Set<number>;
  readonly consumedImageIds: Set<string>;
}

function detectBorderedTables(
  runs: readonly EnrichedRun[],
  images: readonly PdfLayoutImage[],
  rawLines: readonly PdfLayoutLine[],
  rects: readonly PdfLayoutRect[],
  pageRegion: RegionBox,
  bodyFontSize: number,
  bodyFontFamily: string,
): {
  tables: DetectedBorderedTable[];
  remainingHLines: MergedLine[];
} {
  const hLines = mergeCollinearLines(rawLines, 'h');
  const vLines = mergeCollinearLines(rawLines, 'v');

  const intersectTol = 3.0;
  const hIntersectsV = (h: MergedLine, v: MergedLine): boolean =>
    v.coord >= h.start - intersectTol &&
    v.coord <= h.end + intersectTol &&
    h.coord >= v.start - intersectTol &&
    h.coord <= v.end + intersectTol;

  // Build bipartite connected components of intersecting horizontal and vertical lines.
  const hVisited = new Array<boolean>(hLines.length).fill(false);
  const vVisited = new Array<boolean>(vLines.length).fill(false);
  const usedHIndices = new Set<number>();
  const tables: DetectedBorderedTable[] = [];
  const globallyConsumedRuns = new Set<number>();
  const globallyConsumedImages = new Set<string>();

  for (let hi = 0; hi < hLines.length; hi++) {
    if (hVisited[hi]) continue;
    const compH: number[] = [];
    const compV: number[] = [];
    const queue: Array<{ kind: 'h' | 'v'; index: number }> = [
      { kind: 'h', index: hi },
    ];
    hVisited[hi] = true;

    while (queue.length > 0) {
      const node = queue.shift()!;
      if (node.kind === 'h') {
        compH.push(node.index);
        const h = hLines[node.index];
        for (let vi = 0; vi < vLines.length; vi++) {
          if (!vVisited[vi] && hIntersectsV(h, vLines[vi])) {
            vVisited[vi] = true;
            queue.push({ kind: 'v', index: vi });
          }
        }
      } else {
        compV.push(node.index);
        const v = vLines[node.index];
        for (let hj = 0; hj < hLines.length; hj++) {
          if (!hVisited[hj] && hIntersectsV(hLines[hj], v)) {
            hVisited[hj] = true;
            queue.push({ kind: 'h', index: hj });
          }
        }
      }
    }

    if (compH.length < 2 || compV.length < 2) {
      continue;
    }

    const xs = snapCoordinates(compV.map((idx) => vLines[idx].coord), 3.0);
    const ys = snapCoordinates(compH.map((idx) => hLines[idx].coord), 3.0);

    // Must form at least a 2x2 grid or 1x2 / 2x1 structured table with enough width/height.
    if (xs.length < 3 || ys.length < 2) {
      // Allow 2-column (3 vertical lines) x 1+ rows, or 1-column boxed if >= 3 rows.
      if (!(xs.length >= 2 && ys.length >= 3)) {
        continue;
      }
    }
    if (xs.length > 26 || ys.length > 150) {
      // Likely a vector chart/grid graphic rather than a document table.
      continue;
    }

    const minX = xs[0];
    const maxX = xs[xs.length - 1];
    const minY = ys[0];
    const maxY = ys[ys.length - 1];
    const tableW = maxX - minX;
    const tableH = maxY - minY;
    if (tableW < 50 || tableH < 14) continue;

    // Collect text runs inside the table bounds.
    const tableRuns = runs.filter((r) => {
      if (globallyConsumedRuns.has(r.idx)) return false;
      const cx = r.x + r.width / 2;
      const cy = r.y + r.height / 2;
      return cx >= minX - 2 && cx <= maxX + 2 && cy >= minY - 2 && cy <= maxY + 2;
    });
    if (tableRuns.length === 0) {
      // Empty grid (decorative shape / chart axes) — skip.
      continue;
    }

    // Filter out tiny degenerate columns/rows (< 6pt) created by double borders.
    const colXs = filterTightGridLines(xs, 8);
    const rowYs = filterTightGridLines(ys, 8);
    if (colXs.length < 2 || rowYs.length < 2) continue;
    const numCols = colXs.length - 1;
    const numRows = rowYs.length - 1;
    if (numCols < 2 && numRows < 2) continue;

    const compHLines = compH.map((i) => hLines[i]);
    const compVLines = compV.map((i) => vLines[i]);

    const findEdgeBorder = (
      orientation: 'h' | 'v',
      coord: number,
      segStart: number,
      segEnd: number,
    ): DocxBorder | undefined => {
      const list = orientation === 'h' ? compHLines : compVLines;
      const len = Math.max(1, segEnd - segStart);
      let covered = 0;
      let best: MergedLine | null = null;
      for (const l of list) {
        if (Math.abs(l.coord - coord) > 3.5) continue;
        const overlap = Math.min(l.end, segEnd) - Math.max(l.start, segStart);
        if (overlap > 0) {
          covered += overlap;
          if (!best || l.thickness > best.thickness) best = l;
        }
      }
      if (best && covered / len >= 0.55) {
        return {
          color: best.colorHex,
          sizePt: Math.max(0.5, Math.min(3, best.thickness)),
          style: 'single',
        };
      }
      return undefined;
    };

    // Scale columns proportionally if the table exceeds the page's printable width.
    const rawColWidths = colXs
      .slice(0, -1)
      .map((x, idx) => Math.max(12, colXs[idx + 1] - x));
    const rawTotalW = rawColWidths.reduce((a, b) => a + b, 0);
    const maxAllowedW = Math.max(100, pageRegion.width);
    const widthScale = rawTotalW > maxAllowedW ? maxAllowedW / rawTotalW : 1;
    const columnWidthsPt = rawColWidths.map((w) => w * widthScale);

    const tableImages = images.filter((img) => {
      if (globallyConsumedImages.has(img.id)) return false;
      const cx = img.x + img.width / 2;
      const cy = img.y + img.height / 2;
      return cx >= minX - 2 && cx <= maxX + 2 && cy >= minY - 2 && cy <= maxY + 2;
    });

    const consumedRunIds = new Set<number>(tableRuns.map((r) => r.idx));
    const consumedImageIds = new Set<string>(tableImages.map((img) => img.id));

    // Build table rows with horizontal colSpan detection.
    const docxRows: DocxTableRow[] = [];
    for (let r = 0; r < numRows; r++) {
      const y0 = rowYs[r];
      const y1 = rowYs[r + 1];
      const rowHeight = y1 - y0;
      const cells: DocxTableCell[] = [];

      let c = 0;
      while (c < numCols) {
        let span = 1;
        // Merge horizontally across missing internal vertical dividers.
        while (c + span < numCols) {
          const dividerX = colXs[c + span];
          const hasDivider = findEdgeBorder('v', dividerX, y0, y1) !== undefined;
          if (hasDivider) break;
          span++;
        }

        const x0 = colXs[c];
        const x1 = colXs[c + span];
        const cellRect: RegionBox = {
          x: x0,
          y: y0,
          width: x1 - x0,
          height: rowHeight,
        };

        const cellRuns = tableRuns.filter((run) => {
          const cx = run.x + run.width / 2;
          const cy = run.y + run.height / 2;
          return cx >= x0 - 1.5 && cx <= x1 + 1.5 && cy >= y0 - 1.5 && cy <= y1 + 1.5;
        });
        const cellImages = tableImages.filter((img) => {
          const cx = img.x + img.width / 2;
          const cy = img.y + img.height / 2;
          return cx >= x0 - 1.5 && cx <= x1 + 1.5 && cy >= y0 - 1.5 && cy <= y1 + 1.5;
        });

        const shadingFill = findCellShading(cellRect, rects);
        const borders: DocxCellBorders = {
          top: findEdgeBorder('h', y0, x0, x1) ?? { color: 'D1D5DB', sizePt: 0, style: 'none' },
          bottom: findEdgeBorder('h', y1, x0, x1) ?? { color: 'D1D5DB', sizePt: 0, style: 'none' },
          left: findEdgeBorder('v', x0, y0, y1) ?? { color: 'D1D5DB', sizePt: 0, style: 'none' },
          right: findEdgeBorder('v', x1, y0, y1) ?? { color: 'D1D5DB', sizePt: 0, style: 'none' },
        };

        const innerBlocks = analyzeSingleColumnBlocks(
          cellRuns,
          cellImages,
          [],
          [],
          cellRect,
          bodyFontSize,
          bodyFontFamily,
          true,
        );

        let cellWidthPt = 0;
        for (let k = 0; k < span; k++) {
          cellWidthPt += columnWidthsPt[c + k];
        }

        // Detect vertical centering in the cell.
        let vAlign: 'top' | 'center' | 'bottom' = 'top';
        if (cellRuns.length > 0 && rowHeight > 14) {
          const contentTop = Math.min(...cellRuns.map((tr) => tr.y));
          const contentBottom = Math.max(...cellRuns.map((tr) => tr.y + tr.height));
          const topGap = contentTop - y0;
          const bottomGap = y1 - contentBottom;
          if (topGap > 3 && bottomGap > 3 && Math.abs(topGap - bottomGap) <= Math.max(4, rowHeight * 0.22)) {
            vAlign = 'center';
          }
        }

        cells.push({
          colSpan: span,
          widthPt: cellWidthPt,
          shadingFill,
          vAlign,
          paddingPt: { top: 2, right: 4, bottom: 2, left: 4 },
          borders,
          blocks: innerBlocks,
        });

        c += span;
      }

      docxRows.push({
        minHeightPt: Math.max(10, Math.round(rowHeight)),
        isHeader: r === 0,
        cells,
      });
    }

    for (const id of consumedRunIds) globallyConsumedRuns.add(id);
    for (const id of consumedImageIds) globallyConsumedImages.add(id);
    for (const idx of compH) usedHIndices.add(idx);

    tables.push({
      rect: { x: minX, y: minY, width: tableW, height: tableH },
      block: {
        kind: 'table',
        isLayoutGrid: false,
        indentLeftPt: Math.max(0, minX - pageRegion.x),
        spaceBeforePt: 0,
        spaceAfterPt: 0,
        columnWidthsPt,
        rows: docxRows,
      },
      consumedRunIds,
      consumedImageIds,
    });
  }

  const remainingHLines = hLines.filter((_, idx) => !usedHIndices.has(idx));
  return { tables, remainingHLines };
}

// ─── Code Block Detection & Preformatted Reconstruction ─────────────────────

function measureCodeCharWidth(lines: readonly VisualLine[]): number {
  const samples: number[] = [];
  let refSize = 10;
  for (const line of lines) {
    refSize = line.fontSize || refSize;
    for (const r of line.runs) {
      const len = r.text.length;
      if (len >= 3 && r.width > r.fontSize) {
        const w = r.width / len;
        if (w >= r.fontSize * 0.42 && w <= r.fontSize * 0.75) {
          samples.push(w);
        }
      }
    }
  }
  if (samples.length > 0) {
    return median(samples);
  }
  return Math.max(4.5, refSize * 0.58);
}

function findLeftAccentBorder(
  box: { readonly x: number; readonly y: number; readonly height: number },
  rawLines: readonly PdfLayoutLine[],
  rects: readonly PdfLayoutRect[],
): DocxBorder | undefined {
  const minCover = Math.max(8, box.height * 0.55);

  for (const line of rawLines) {
    if (line.orientation !== 'v') continue;
    const lx = (line.x1 + line.x2) / 2;
    if (Math.abs(lx - box.x) > 6) continue;
    const ly0 = Math.min(line.y1, line.y2);
    const ly1 = Math.max(line.y1, line.y2);
    const overlap = Math.min(box.y + box.height + 4, ly1) - Math.max(box.y - 4, ly0);
    if (overlap >= minCover && !isNearWhite(line.color)) {
      return {
        color: rgbToHex(line.color),
        sizePt: Math.max(1.5, Math.min(4.5, line.thickness)),
        style: 'single',
      };
    }
  }

  for (const r of rects) {
    if (!r.fillColor || isNearWhite(r.fillColor)) continue;
    if (r.width > 8 || Math.abs(r.x - box.x) > 6) continue;
    const overlap =
      Math.min(box.y + box.height + 4, r.y + r.height) - Math.max(box.y - 4, r.y);
    if (overlap >= minCover) {
      return {
        color: rgbToHex(r.fillColor),
        sizePt: Math.max(1.5, Math.min(4.5, r.width)),
        style: 'single',
      };
    }
  }

  return undefined;
}

/**
 * Converts visual code lines into preformatted paragraphs preserving exact
 * space-based indentation, intra-line token gaps, syntax-highlighting colors,
 * blank lines, and `<w:noProof/>` (no red spellcheck underlines).
 */
function buildCodeParagraphsFromLines(
  lines: readonly VisualLine[],
  baseCodeX: number,
  charWidthPt: number,
  indentLeftPt = 0,
  availWidthPt?: number,
): { paragraphs: DocxParagraphBlock[]; totalHeightPt: number } {
  if (lines.length === 0) {
    return { paragraphs: [], totalHeightPt: 0 };
  }

  const refFontSize = Math.round(median(lines.map((l) => l.fontSize)) * 2) / 2 || 10;
  const firstRun = lines[0].runs[0];
  const defaultCodeFont = firstRun
    ? isMonospaceFont(firstRun.fontFamily, firstRun.fontName)
      ? mapPdfFontToWord(firstRun.fontFamily, firstRun.fontName)
      : 'Courier New'
    : 'Courier New';

  // Measure single-line vertical pitch across adjacent non-blank code lines.
  // Floor at 1.16x font size so Apple Pages / Word natural monospace ascent+descent
  // matches our vertical height model with zero cumulative drift.
  const singleSteps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const dy = lines[i].baselineY - lines[i - 1].baselineY;
    if (dy >= refFontSize * 0.95 && dy <= refFontSize * 1.85) {
      singleSteps.push(dy);
    }
  }
  let linePitchPt =
    Math.round(
      Math.max(
        refFontSize * 1.16,
        singleSteps.length > 0 ? median(singleSteps) : refFontSize * 1.3,
      ) * 2,
    ) / 2;

  let paragraphs: DocxParagraphBlock[] = [];
  let maxLineCols = 0;

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];

    // Preserve empty blank lines inside the code block (e.g. between </properties>
    // and <dependencies>) so container shading/borders stay unbroken and
    // copy-pasting preserves intentional blank lines.
    if (li > 0) {
      const dy = line.baselineY - lines[li - 1].baselineY;
      if (dy >= linePitchPt * 1.7) {
        const blankCount = Math.min(
          5,
          Math.max(1, Math.round(dy / linePitchPt) - 1),
        );
        for (let b = 0; b < blankCount; b++) {
          paragraphs.push({
            kind: 'paragraph',
            isCode: true,
            alignment: 'left',
            spaceBeforePt: 0,
            spaceAfterPt: 0,
            lineHeightPt: linePitchPt,
            indentLeftPt,
            indentRightPt: 0,
            sourceLineCount: 1,
            runs: [
              {
                kind: 'text',
                text: '',
                fontFamily: defaultCodeFont,
                fontSizePt: refFontSize,
                noProof: true,
              },
            ],
          });
        }
      }
    }

    const ordered = [...line.runs].sort((a, b) => a.x - b.x);
    const indentCols = Math.max(
      0,
      Math.min(64, Math.round((line.x - baseCodeX) / Math.max(2, charWidthPt))),
    );
    const leadingSpaces = ' '.repeat(indentCols);

    const rawDocxRuns: DocxTextRun[] = [];
    let lineCols = 0;
    for (let ri = 0; ri < ordered.length; ri++) {
      const cur = ordered[ri];
      let text = cur.text.replace(/\s+$/, '');
      if (ri === 0) {
        text = leadingSpaces + text.replace(/^\s+/, '');
      }
      if (!text) continue;

      if (rawDocxRuns.length > 0) {
        const prev = ordered[ri - 1];
        const gap = cur.x - (prev.x + prev.width);
        if (gap > charWidthPt * 0.36) {
          const gapCols = Math.min(
            48,
            Math.max(1, Math.round(gap / Math.max(2, charWidthPt))),
          );
          text = ' '.repeat(gapCols) + text.replace(/^\s+/, '');
        }
      }

      lineCols += text.length;
      const colorHex = rgbToHex(cur.color);
      const runFont = isMonospaceFont(cur.fontFamily, cur.fontName)
        ? mapPdfFontToWord(cur.fontFamily, cur.fontName)
        : defaultCodeFont;
      const fontSizePt = Math.round(cur.fontSize * 2) / 2;

      rawDocxRuns.push({
        kind: 'text',
        text,
        fontFamily: runFont,
        fontSizePt,
        bold: cur.bold || undefined,
        italic: cur.italic || undefined,
        underline: cur.underline || (cur.linkUrl ? true : undefined),
        strike: cur.strike || undefined,
        colorHex: isNearBlack(colorHex) ? undefined : colorHex,
        shadingFill: cur.highlightFill,
        linkUrl: cur.linkUrl,
        noProof: true,
      });
    }

    if (lineCols > maxLineCols) {
      maxLineCols = lineCols;
    }

    paragraphs.push({
      kind: 'paragraph',
      isCode: true,
      alignment: 'left',
      spaceBeforePt: 0,
      spaceAfterPt: 0,
      lineHeightPt: linePitchPt,
      indentLeftPt,
      indentRightPt: 0,
      sourceLineCount: 1,
      runs: coalesceDocxTextRuns(rawDocxRuns),
    });
  }

  // Prevent wide code lines from soft-wrapping to 2 lines when Word or Apple Pages
  // falls back to wide `Courier New` (0.60em per glyph vs narrower PDF code fonts).
  if (availWidthPt !== undefined && availWidthPt > 40 && maxLineCols > 0) {
    const worstMonoWidthPt = maxLineCols * refFontSize * 0.605;
    if (worstMonoWidthPt > availWidthPt) {
      const fitScale = Math.max(0.74, (availWidthPt - 2) / worstMonoWidthPt);
      const scaledRef = Math.max(6.5, Math.floor(refFontSize * fitScale * 2) / 2);
      const effectiveScale = scaledRef / refFontSize;
      linePitchPt = Math.max(
        Math.round(scaledRef * 1.16 * 2) / 2,
        Math.round(linePitchPt * effectiveScale * 2) / 2,
      );
      paragraphs = paragraphs.map((p) => ({
        ...p,
        lineHeightPt: linePitchPt,
        runs: p.runs.map((r) =>
          r.kind === 'text'
            ? {
                ...r,
                fontSizePt: Math.max(
                  6.5,
                  Math.floor(((r.fontSizePt ?? refFontSize) * effectiveScale) * 2) / 2,
                ),
              }
            : r,
        ),
      }));
    }
  }

  const totalHeightPt = paragraphs.length * linePitchPt;
  return { paragraphs, totalHeightPt };
}

/**
 * Detects shaded or stroked container boxes holding preformatted code (XML,
 * YAML, YML, JSON, SQL, shell, programming code, or monospace blocks) and wraps
 * each into a 1x1 container table preserving box width, shading, left accent
 * border, internal padding, blank lines, and exact multi-level code indentation.
 */
function detectBoxedCodeBlocks(
  runs: readonly EnrichedRun[],
  rawLines: readonly PdfLayoutLine[],
  rects: readonly PdfLayoutRect[],
  pageRegion: RegionBox,
  pageWidth: number,
  pageHeight: number,
): DetectedBorderedTable[] {
  const candidates = rects
    .filter((r) => {
      const coversPage = r.width >= pageWidth * 0.92 && r.height >= pageHeight * 0.92;
      if (coversPage) return false;
      const hasFill = r.fillColor !== null && !isNearWhite(r.fillColor);
      const hasStroke = r.strokeColor !== null && !isNearWhite(r.strokeColor);
      return (
        (hasFill || hasStroke) &&
        r.width >= Math.min(160, pageRegion.width * 0.35) &&
        r.height >= 16
      );
    })
    .sort((a, b) => a.width * a.height - b.width * b.height);

  const detected: DetectedBorderedTable[] = [];
  const consumedRuns = new Set<number>();

  for (const rect of candidates) {
    const insideRuns = runs.filter((r) => {
      if (consumedRuns.has(r.idx)) return false;
      const cx = r.x + r.width / 2;
      const cy = r.y + r.height / 2;
      return (
        cx >= rect.x - 2 &&
        cx <= rect.x + rect.width + 2 &&
        cy >= rect.y - 2 &&
        cy <= rect.y + rect.height + 2
      );
    });
    if (insideRuns.length === 0) continue;

    const boxLines = groupRunsIntoVisualLines(insideRuns);
    if (!isCodeBlockLineSet(boxLines)) continue;

    const charW = measureCodeCharWidth(boxLines);
    const refSize = boxLines[0].fontSize || 10;
    const minLineX = Math.min(...boxLines.map((l) => l.x));
    const standardPadLeft = Math.min(12, Math.max(6, Math.round(refSize * 1.1)));

    // If all lines in this box are already indented significantly from the box's
    // left edge (e.g. a multi-page XML/YAML listing continuing on Page 2 at
    // indent level 1 or 2), anchor `baseCodeX` to `rect.x + standardPadLeft` so
    // continuation pages preserve their exact 4-space / 8-space indentation!
    const hasZeroIndentLine = minLineX - rect.x <= standardPadLeft + charW * 1.4;
    const padLeft = hasZeroIndentLine
      ? Math.max(4, Math.min(20, Math.round(minLineX - rect.x)))
      : standardPadLeft;
    const baseCodeX = hasZeroIndentLine ? minLineX : rect.x + standardPadLeft;

    let padTop = Math.max(
      1,
      Math.min(12, Math.round(boxLines[0].y - rect.y)),
    );
    let padBottom = Math.max(
      1,
      Math.min(
        12,
        Math.round(rect.y + rect.height - boxLines[boxLines.length - 1].bottom),
      ),
    );

    const indentLeftPt = Math.max(0, Math.round(rect.x - pageRegion.x));
    const widthPt = Math.max(
      80,
      Math.min(pageRegion.width - indentLeftPt, rect.width),
    );
    const padRight = 6;
    const availCodeWidthPt = Math.max(40, widthPt - padLeft - padRight);

    let { paragraphs, totalHeightPt } = buildCodeParagraphsFromLines(
      boxLines,
      baseCodeX,
      charW,
      0,
      availCodeWidthPt,
    );

    // Ensure the rendered Word / Apple Pages code box (padTop + lines + padBottom)
    // never exceeds the PDF rectangle's actual height. If the target pitch falls
    // below 1.15x the code font size, step the code font size down slightly too so
    // Apple Pages (which enforces natural font ascent+descent) also fits strictly.
    const targetInnerH = Math.max(12, rect.height - 2);
    if (padTop + totalHeightPt + padBottom > targetInnerH) {
      const spareForPad = Math.max(2, targetInnerH - totalHeightPt);
      const padSum = Math.max(1, padTop + padBottom);
      if (spareForPad < padSum) {
        const scalePad = spareForPad / padSum;
        padTop = Math.max(1, Math.floor(padTop * scalePad));
        padBottom = Math.max(1, Math.floor(padBottom * scalePad));
      }
      const maxLinesBudget = Math.max(10, targetInnerH - padTop - padBottom);
      if (totalHeightPt > maxLinesBudget && paragraphs.length > 0) {
        const rawTargetPitch = maxLinesBudget / paragraphs.length;
        let curCodeFont = refSize;
        for (const p of paragraphs) {
          for (const r of p.runs) {
            if (r.kind === 'text' && r.fontSizePt && r.fontSizePt < curCodeFont) {
              curCodeFont = r.fontSizePt;
            }
          }
        }
        let fontAdjust = 1;
        if (rawTargetPitch < curCodeFont * 1.15) {
          const fittedFont = Math.max(
            6.5,
            Math.floor((rawTargetPitch / 1.15) * 2) / 2,
          );
          fontAdjust = Math.min(1, fittedFont / Math.max(1, curCodeFont));
        }
        const tightenedPitch = Math.max(
          Math.round(curCodeFont * fontAdjust * 1.14 * 2) / 2,
          Math.floor(rawTargetPitch * 2) / 2,
        );
        paragraphs = paragraphs.map((p) => ({
          ...p,
          lineHeightPt: tightenedPitch,
          runs:
            fontAdjust < 1
              ? p.runs.map((r) =>
                  r.kind === 'text'
                    ? {
                        ...r,
                        fontSizePt: Math.max(
                          6.5,
                          Math.floor(((r.fontSizePt ?? curCodeFont) * fontAdjust) * 2) / 2,
                        ),
                      }
                    : r,
                )
              : p.runs,
        }));
        totalHeightPt = paragraphs.length * tightenedPitch;
      }
    }

    const leftAccent = findLeftAccentBorder(rect, rawLines, rects);
    const strokeBorder: DocxBorder | undefined =
      rect.strokeColor && !isNearWhite(rect.strokeColor)
        ? {
            color: rgbToHex(rect.strokeColor),
            sizePt: Math.max(0.5, Math.min(2.5, rect.strokeWidth || 0.75)),
            style: 'single',
          }
        : undefined;
    const noneBorder: DocxBorder = { color: 'FFFFFF', sizePt: 0, style: 'none' };

    const shadingFill =
      rect.fillColor && !isNearWhite(rect.fillColor)
        ? rgbToHex(rect.fillColor)
        : undefined;

    const cell: DocxTableCell = {
      colSpan: 1,
      widthPt,
      shadingFill,
      vAlign: 'top',
      paddingPt: {
        top: padTop,
        right: padRight,
        bottom: padBottom,
        left: padLeft,
      },
      borders: {
        top: strokeBorder ?? noneBorder,
        right: strokeBorder ?? noneBorder,
        bottom: strokeBorder ?? noneBorder,
        left: leftAccent ?? strokeBorder ?? noneBorder,
      },
      blocks: paragraphs,
    };

    const runIdSet = new Set<number>(insideRuns.map((r) => r.idx));
    for (const id of runIdSet) consumedRuns.add(id);

    detected.push({
      rect: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      },
      block: {
        kind: 'table',
        isLayoutGrid: false,
        isCodeBlock: true,
        indentLeftPt,
        spaceBeforePt: 0,
        spaceAfterPt: 0,
        columnWidthsPt: [widthPt],
        rows: [{ cells: [cell] }],
      },
      consumedRunIds: runIdSet,
      consumedImageIds: new Set<string>(),
    });
  }

  return detected;
}

function filterTightGridLines(coords: readonly number[], minGap: number): number[] {
  if (coords.length <= 2) return [...coords];
  const kept: number[] = [coords[0]];
  for (let i = 1; i < coords.length - 1; i++) {
    if (coords[i] - kept[kept.length - 1] >= minGap) {
      kept.push(coords[i]);
    }
  }
  const last = coords[coords.length - 1];
  if (last - kept[kept.length - 1] < minGap && kept.length > 1) {
    kept[kept.length - 1] = last;
  } else {
    kept.push(last);
  }
  return kept;
}

function findCellShading(
  box: RegionBox,
  rects: readonly PdfLayoutRect[],
): string | undefined {
  const boxArea = Math.max(1, box.width * box.height);
  let match: string | undefined;
  for (const rect of rects) {
    if (!rect.fillColor || isNearWhite(rect.fillColor)) continue;
    const ox = Math.max(
      0,
      Math.min(box.x + box.width, rect.x + rect.width) - Math.max(box.x, rect.x),
    );
    const oy = Math.max(
      0,
      Math.min(box.y + box.height, rect.y + rect.height) - Math.max(box.y, rect.y),
    );
    const overlapArea = ox * oy;
    if (overlapArea / boxArea >= 0.62) {
      match = rgbToHex(rect.fillColor);
    }
  }
  return match;
}

// ─── Visual Line Assembly ───────────────────────────────────────────────────

function groupRunsIntoVisualLines(runs: readonly EnrichedRun[]): VisualLine[] {
  if (runs.length === 0) return [];
  const sorted = [...runs].sort(
    (a, b) => a.baselineY - b.baselineY || a.x - b.x,
  );

  const buckets: EnrichedRun[][] = [];
  for (const run of sorted) {
    let target: EnrichedRun[] | null = null;
    for (let i = buckets.length - 1; i >= Math.max(0, buckets.length - 4); i--) {
      const bucket = buckets[i];
      const refBaseline =
        bucket.reduce((s, r) => s + r.baselineY, 0) / bucket.length;
      const refSize = Math.min(
        run.fontSize,
        Math.max(...bucket.map((r) => r.fontSize)),
      );
      const bucketMinX = Math.min(...bucket.map((r) => r.x));
      const bucketMaxRight = Math.max(...bucket.map((r) => r.x + r.width));
      const horizontallyDisjoint =
        run.x > bucketMaxRight + 16 || run.x + run.width < bucketMinX - 16;
      const tol = horizontallyDisjoint
        ? Math.max(3.6, refSize * 0.55)
        : Math.max(2.4, refSize * 0.42);
      if (Math.abs(run.baselineY - refBaseline) <= tol) {
        target = bucket;
        break;
      }
    }
    if (target) {
      target.push(run);
    } else {
      buckets.push([run]);
    }
  }

  return buckets
    .map((bucket) => {
      bucket.sort((a, b) => a.x - b.x);
      const x = Math.min(...bucket.map((r) => r.x));
      const y = Math.min(...bucket.map((r) => r.y));
      const right = Math.max(...bucket.map((r) => r.x + r.width));
      const bottom = Math.max(...bucket.map((r) => r.y + r.height));
      const baselineY =
        bucket.reduce((s, r) => s + r.baselineY, 0) / bucket.length;
      const fontSize = dominantFontSize(bucket);
      return {
        runs: bucket,
        x,
        y,
        right,
        bottom,
        height: Math.max(1, bottom - y),
        baselineY,
        fontSize,
        text: joinRunsPlain(bucket),
      };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

function dominantFontSize(runs: readonly EnrichedRun[]): number {
  let best = runs[0]?.fontSize ?? 11;
  let maxChars = -1;
  for (const r of runs) {
    const len = r.text.trim().length;
    if (len > maxChars) {
      maxChars = len;
      best = r.fontSize;
    }
  }
  return best;
}

function joinRunsPlain(runs: readonly EnrichedRun[]): string {
  let out = '';
  for (let i = 0; i < runs.length; i++) {
    const cur = runs[i];
    if (i === 0) {
      out = cur.text;
      continue;
    }
    const prev = runs[i - 1];
    const gap = cur.x - (prev.x + prev.width);
    const spaceThreshold = Math.max(0.85, Math.min(prev.fontSize, cur.fontSize) * 0.13);
    if (gap > spaceThreshold && !/\s$/.test(out) && !/^\s/.test(cur.text)) {
      out += ' ';
    }
    out += cur.text;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function runsToDocxRuns(
  runs: readonly EnrichedRun[],
  normalizeFirstBullet = false,
): DocxTextRun[] {
  const ordered = [...runs].sort((a, b) => a.x - b.x);
  const rawDocx: DocxTextRun[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const cur = ordered[i];
    let text = cur.text;
    if (i === 0 && normalizeFirstBullet) {
      text = normalizeBulletGlyph(text);
    }
    if (i === 0) {
      text = text.replace(/^\s+/, '');
    }
    if (i === ordered.length - 1) {
      text = text.replace(/\s+$/, '');
    }
    if (!text) continue;

    if (rawDocx.length > 0) {
      const prev = ordered[i - 1];
      const prevOut = rawDocx[rawDocx.length - 1];
      const gap = cur.x - (prev.x + prev.width);
      const spaceThreshold = Math.max(
        0.85,
        Math.min(prev.fontSize, cur.fontSize) * 0.13,
      );
      if (
        gap > spaceThreshold &&
        !/\s$/.test(prevOut.text) &&
        !/^\s/.test(text)
      ) {
        text = ` ${text}`;
      }
    }

    const colorHex = rgbToHex(cur.color);
    const fontFamily = mapPdfFontToWord(cur.fontFamily, cur.fontName);
    const fontSizePt = Math.round(cur.fontSize * 2) / 2;

    rawDocx.push({
      kind: 'text',
      text,
      fontFamily,
      fontSizePt,
      bold: cur.bold || undefined,
      italic: cur.italic || undefined,
      underline: cur.underline || (cur.linkUrl ? true : undefined),
      strike: cur.strike || undefined,
      colorHex: isNearBlack(colorHex) ? undefined : colorHex,
      shadingFill: cur.highlightFill,
      linkUrl: cur.linkUrl,
    });
  }

  return coalesceDocxTextRuns(rawDocx);
}

function coalesceDocxTextRuns(runs: readonly DocxTextRun[]): DocxTextRun[] {
  const out: DocxTextRun[] = [];
  for (const r of runs) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.fontFamily === r.fontFamily &&
      prev.fontSizePt === r.fontSizePt &&
      prev.bold === r.bold &&
      prev.italic === r.italic &&
      prev.underline === r.underline &&
      prev.strike === r.strike &&
      prev.colorHex === r.colorHex &&
      prev.shadingFill === r.shadingFill &&
      prev.linkUrl === r.linkUrl &&
      prev.noProof === r.noProof
    ) {
      out[out.length - 1] = { ...prev, text: prev.text + r.text };
    } else {
      out.push(r);
    }
  }
  return out;
}

function splitLineIntoHorizontalSegments(
  line: VisualLine,
  minGapPt: number,
): HorizontalSegment[] {
  const segments: HorizontalSegment[] = [];
  let bucket: EnrichedRun[] = [];

  const flush = (): void => {
    if (bucket.length === 0) return;
    segments.push({
      runs: bucket,
      x: Math.min(...bucket.map((r) => r.x)),
      right: Math.max(...bucket.map((r) => r.x + r.width)),
      y: Math.min(...bucket.map((r) => r.y)),
      bottom: Math.max(...bucket.map((r) => r.y + r.height)),
      text: joinRunsPlain(bucket),
    });
    bucket = [];
  };

  for (const run of line.runs) {
    if (bucket.length === 0) {
      bucket = [run];
      continue;
    }
    const prev = bucket[bucket.length - 1];
    const gap = run.x - (prev.x + prev.width);
    if (gap >= minGapPt) {
      flush();
      bucket = [run];
    } else {
      bucket.push(run);
    }
  }
  flush();
  return segments;
}

// ─── Multi-Column & Borderless Table Detection (XY-Cut) ─────────────────────

interface BandItem {
  readonly kind: 'run' | 'image' | 'table' | 'hline';
  readonly x: number;
  readonly right: number;
  readonly y: number;
  readonly bottom: number;
  readonly run?: EnrichedRun;
  readonly image?: PdfLayoutImage;
  readonly table?: DetectedBorderedTable;
  readonly hline?: MergedLine;
}

/**
 * Finds vertical gutters (empty X intervals) inside a set of items that
 * separate non-overlapping horizontal columns.
 */
function findVerticalGutters(
  items: readonly BandItem[],
  region: RegionBox,
  minGutterPt: number,
): Array<{ start: number; end: number; mid: number }> {
  const intervals = items
    .filter((i) => i.kind === 'run' || i.kind === 'image')
    .map((i) => ({ start: i.x, end: i.right }))
    .sort((a, b) => a.start - b.start);
  if (intervals.length < 2) return [];

  // Merge overlapping X intervals.
  const merged: Array<{ start: number; end: number }> = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const prev = merged[merged.length - 1];
    if (intervals[i].start <= prev.end + 1) {
      prev.end = Math.max(prev.end, intervals[i].end);
    } else {
      merged.push({ ...intervals[i] });
    }
  }

  const gutters: Array<{ start: number; end: number; mid: number }> = [];
  for (let i = 1; i < merged.length; i++) {
    const gapStart = merged[i - 1].end;
    const gapEnd = merged[i].start;
    if (
      gapEnd - gapStart >= minGutterPt &&
      gapStart > region.x + 16 &&
      gapEnd < region.x + region.width - 16
    ) {
      gutters.push({
        start: gapStart,
        end: gapEnd,
        mid: (gapStart + gapEnd) / 2,
      });
    }
  }
  return gutters;
}

/**
 * Partitions a region vertically into chunks separated by full-width spanning
 * elements (bordered tables, wide horizontal dividers, or full-width prose
 * lines that bridge across columns).
 *
 * Unlike naive line-gap splitting, this keeps multi-line paragraphs, multi-row
 * borderless tables, and full-height multi-column sidebars together as single
 * cohesive chunks while still cleanly separating full-width headers/footers
 * from multi-column bodies beneath them.
 */
function partitionIntoLayoutChunks(
  runs: readonly EnrichedRun[],
  images: readonly PdfLayoutImage[],
  borderedTables: readonly DetectedBorderedTable[],
  hLines: readonly MergedLine[],
  region: RegionBox,
  bodyFontSize: number,
): Array<{
  readonly kind: 'table' | 'flow';
  readonly y: number;
  readonly bottom: number;
  readonly table?: DetectedBorderedTable;
  readonly runs: EnrichedRun[];
  readonly images: PdfLayoutImage[];
  readonly hLines: MergedLine[];
}> {
  // Step 1: Split vertically around bordered tables (hard barriers).
  const sortedTables = [...borderedTables].sort((a, b) => a.rect.y - b.rect.y);
  const rawSegments: Array<{
    yMin: number;
    yMax: number;
    table?: DetectedBorderedTable;
  }> = [];

  let cursorY = -Infinity;
  for (const tbl of sortedTables) {
    rawSegments.push({ yMin: cursorY, yMax: tbl.rect.y });
    rawSegments.push({
      yMin: tbl.rect.y,
      yMax: tbl.rect.y + tbl.rect.height,
      table: tbl,
    });
    cursorY = tbl.rect.y + tbl.rect.height;
  }
  rawSegments.push({ yMin: cursorY, yMax: Infinity });

  const chunks: Array<{
    readonly kind: 'table' | 'flow';
    readonly y: number;
    readonly bottom: number;
    readonly table?: DetectedBorderedTable;
    readonly runs: EnrichedRun[];
    readonly images: PdfLayoutImage[];
    readonly hLines: MergedLine[];
  }> = [];

  for (const seg of rawSegments) {
    if (seg.table) {
      chunks.push({
        kind: 'table',
        y: seg.table.rect.y,
        bottom: seg.table.rect.y + seg.table.rect.height,
        table: seg.table,
        runs: [],
        images: [],
        hLines: [],
      });
      continue;
    }

    const segRuns = runs.filter((r) => {
      const cy = r.y + r.height / 2;
      return cy >= seg.yMin && cy < seg.yMax;
    });
    const segImages = images.filter((img) => {
      const cy = img.y + img.height / 2;
      return cy >= seg.yMin && cy < seg.yMax;
    });
    const segHLines = hLines.filter(
      (h) => h.coord >= seg.yMin && h.coord < seg.yMax,
    );

    if (segRuns.length === 0 && segImages.length === 0 && segHLines.length === 0) {
      continue;
    }

    // Step 2: Within a table-free segment, separate contiguous multi-column /
    // tabular runs from full-width prose runs so a full-width header never
    // hides a 2-column layout right beneath it.
    const visualLines = groupRunsIntoVisualLines(segRuns);
    const colGap = Math.max(14, bodyFontSize * 1.4);

    // Check if there are any multi-segment lines or side-by-side images at all.
    const hasColumnarCandidate =
      segImages.some((img) => img.width < region.width * 0.65) ||
      visualLines.some(
        (line) => splitLineIntoHorizontalSegments(line, colGap).length >= 2,
      );

    if (!hasColumnarCandidate) {
      const allYs = [
        ...segRuns.map((r) => r.y),
        ...segImages.map((i) => i.y),
        ...segHLines.map((h) => h.coord),
      ];
      const allBottoms = [
        ...segRuns.map((r) => r.y + r.height),
        ...segImages.map((i) => i.y + i.height),
        ...segHLines.map((h) => h.coord + h.thickness),
      ];
      chunks.push({
        kind: 'flow',
        y: Math.min(...allYs),
        bottom: Math.max(...allBottoms),
        runs: segRuns,
        images: segImages,
        hLines: segHLines,
      });
      continue;
    }

    // Build top-to-bottom atomic rows (each visual line or image or wide divider)
    // and classify whether each row bridges the region or can participate in a
    // multi-column/tabular band.
    type AtomicRow = {
      readonly y: number;
      readonly bottom: number;
      readonly isFullWidthBarrier: boolean;
      readonly runs: EnrichedRun[];
      readonly images: PdfLayoutImage[];
      readonly hLines: MergedLine[];
    };

    // Pass A: Identify initial full-width barrier lines, then propagate barrier
    // status to short wrapped continuation lines of a full-width paragraph/bullet
    // so multi-line bullets are never sliced in half at a chunk boundary.
    const lineSegCounts = visualLines.map(
      (line) => splitLineIntoHorizontalSegments(line, colGap).length,
    );
    const lineBarriers = visualLines.map((line, idx) => {
      const segCount = lineSegCounts[idx];
      const lineWidth = line.right - line.x;
      const isSingleWide = segCount === 1 && lineWidth >= region.width * 0.62;
      const isCenteredHeader =
        segCount === 1 &&
        isCenteredLine(line, region) &&
        line.x < region.x + region.width * 0.48 &&
        line.right > region.x + region.width * 0.52;
      return isSingleWide || isCenteredHeader;
    });

    for (let i = 1; i < visualLines.length; i++) {
      if (lineBarriers[i] || lineSegCounts[i] !== 1) continue;
      if (!lineBarriers[i - 1]) continue;
      const prev = visualLines[i - 1];
      const cur = visualLines[i];
      if (isCenteredLine(prev, region) && !isCenteredLine(cur, region)) continue;
      const vGap = cur.y - prev.bottom;
      const sameFont = Math.abs(cur.fontSize - prev.fontSize) <= 1.5;
      const notNewList = !detectListMarker(cur.text).isList;
      const notNewLabeledEntry = !(
        isLabeledEntryLine(cur.text) &&
        (isLabeledEntryLine(prev.text) || /[.!?]$/.test(prev.text.trim()))
      );
      const firstWord = cur.text.trim().split(/\s+/)[0] ?? '';
      const estFirstWordW = Math.max(14, firstWord.length * cur.fontSize * 0.55);
      const prevReachedNearRight =
        region.x + region.width - prev.right <= estFirstWordW + Math.max(20, cur.fontSize * 2.0);
      const alignedContinuation =
        cur.x >= prev.x - 6 && cur.x <= prev.x + 42;
      if (
        vGap >= -prev.fontSize * 0.4 &&
        vGap <= Math.max(4.5, prev.fontSize * 0.78) &&
        sameFont &&
        notNewList &&
        notNewLabeledEntry &&
        prevReachedNearRight &&
        alignedContinuation
      ) {
        lineBarriers[i] = true;
      }
    }

    const rows: AtomicRow[] = [];
    for (let i = 0; i < visualLines.length; i++) {
      const line = visualLines[i];
      rows.push({
        y: line.y,
        bottom: line.bottom,
        isFullWidthBarrier: lineBarriers[i],
        runs: line.runs,
        images: [],
        hLines: [],
      });
    }
    for (const img of segImages) {
      rows.push({
        y: img.y,
        bottom: img.y + img.height,
        isFullWidthBarrier: img.width >= region.width * 0.68,
        runs: [],
        images: [img],
        hLines: [],
      });
    }
    rows.sort((a, b) => a.y - b.y);

    // Group consecutive rows of the same barrier class into chunks, also breaking
    // non-barrier buckets across wide horizontal section rules or large vertical
    // section gaps (>= 22pt) so unrelated sections (e.g. Languages vs page footer)
    // never merge into a fake multi-column grid.
    const wideSectionRules = segHLines.filter(
      (h) => h.end - h.start >= region.width * 0.65,
    );
    let currentBarrier: boolean | null = null;
    let bucketRuns: EnrichedRun[] = [];
    let bucketImages: PdfLayoutImage[] = [];
    let bucketY = Infinity;
    let bucketBottom = -Infinity;

    const flushBucket = (): void => {
      if (bucketRuns.length === 0 && bucketImages.length === 0) return;
      const matchedLines = segHLines.filter(
        (h) => h.coord >= bucketY - 6 && h.coord <= bucketBottom + 8,
      );
      chunks.push({
        kind: 'flow',
        y: bucketY,
        bottom: bucketBottom,
        runs: bucketRuns,
        images: bucketImages,
        hLines: matchedLines,
      });
      bucketRuns = [];
      bucketImages = [];
      bucketY = Infinity;
      bucketBottom = -Infinity;
    };

    for (const row of rows) {
      const barrier = row.isFullWidthBarrier;
      const crossedWideRule =
        Number.isFinite(bucketBottom) &&
        wideSectionRules.some(
          (h) => h.coord > bucketBottom - 1 && h.coord < row.y + 1,
        );
      const largeNonBarrierGap =
        currentBarrier === false &&
        barrier === false &&
        bucketImages.length === 0 &&
        row.images.length === 0 &&
        Number.isFinite(bucketBottom) &&
        row.y - bucketBottom >= Math.max(22, bodyFontSize * 2.1);

      if (
        (currentBarrier !== null && barrier !== currentBarrier) ||
        crossedWideRule ||
        largeNonBarrierGap
      ) {
        flushBucket();
      }
      currentBarrier = barrier;
      bucketRuns.push(...row.runs);
      bucketImages.push(...row.images);
      bucketY = Math.min(bucketY, row.y);
      bucketBottom = Math.max(bucketBottom, row.bottom);
    }
    flushBucket();
  }

  return chunks;
}

function tryBuildBorderlessTable(
  lines: readonly VisualLine[],
  rects: readonly PdfLayoutRect[],
  hLines: readonly MergedLine[],
  region: RegionBox,
  bodyFontSize: number,
  bodyFontFamily: string,
): DocxTableBlock | null {
  if (lines.length < 2) return null;
  // Never misinterpret formatted XML, YAML, JSON, or monospace code listings
  // (e.g. `port: 6379    # Redis port`) as a borderless data table.
  if (isCodeBlockLineSet(lines)) return null;
  const colGap = Math.max(14, bodyFontSize * 1.45);
  const segmented = lines.map((line) =>
    splitLineIntoHorizontalSegments(line, colGap),
  );

  // Need at least 2 multi-segment rows and majority of rows having >= 2 columns.
  const multiRows = segmented.filter((segs) => segs.length >= 2);
  if (multiRows.length < 2 || multiRows.length / lines.length < 0.65) {
    return null;
  }

  // Project all segment X intervals across rows to discover consistent columns.
  const allSegs = segmented.flat();
  const intervals = allSegs
    .map((s) => ({ start: s.x, end: s.right }))
    .sort((a, b) => a.start - b.start);

  const colRanges: Array<{ start: number; end: number }> = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const cur = intervals[i];
    const prev = colRanges[colRanges.length - 1];
    if (cur.start <= prev.end + 6) {
      prev.end = Math.max(prev.end, cur.end);
    } else {
      colRanges.push({ ...cur });
    }
  }

  if (colRanges.length < 2 || colRanges.length > 10) {
    return null;
  }

  // Distinguish a borderless data table from a 2-column prose/sidebar layout:
  // A 2-column region with long prose lines, a vertical sidebar shading panel,
  // or mixed heading/body font sizes should be reconstructed as a recursive
  // 2-column layout grid (so each column gets its own headings, paragraphs,
  // lists, and sidebar fill) rather than a flat row-by-row data table.
  if (colRanges.length === 2) {
    const maxSegLen = Math.max(...allSegs.map((s) => s.text.length));
    const hasWideCol = colRanges.some(
      (c) => c.end - c.start > region.width * 0.45,
    );
    const bandTop = Math.min(...lines.map((l) => l.y));
    const bandBottom = Math.max(...lines.map((l) => l.bottom));
    const bandHeight = Math.max(1, bandBottom - bandTop);
    const hasVerticalSidebarRect = rects.some((r) => {
      if (!r.fillColor || isNearWhite(r.fillColor)) return false;
      const coversVertically =
        r.y <= bandTop + 12 && r.y + r.height >= bandBottom - 12 && r.height >= bandHeight * 0.8;
      const singleColumnWidth = r.width < region.width * 0.65 && r.width >= 60;
      return coversVertically && singleColumnWidth;
    });
    const fontSizes = lines.map((l) => l.fontSize);
    const hasHeadingBodyMix =
      Math.max(...fontSizes) - Math.min(...fontSizes) >= 1.5 && maxSegLen > 45;
    if (hasVerticalSidebarRect || (maxSegLen > 55 && hasWideCol) || hasHeadingBodyMix) {
      return null;
    }
  }

  // Compute column boundaries spanning the region cleanly.
  const tableLeft = Math.max(region.x, colRanges[0].start - 2);
  const tableRight = Math.min(
    region.x + region.width,
    colRanges[colRanges.length - 1].end + 4,
  );
  const boundaries: number[] = [tableLeft];
  for (let i = 1; i < colRanges.length; i++) {
    boundaries.push((colRanges[i - 1].end + colRanges[i].start) / 2);
  }
  boundaries.push(Math.max(tableRight, boundaries[boundaries.length - 1] + 24));

  const rawWidths = boundaries
    .slice(0, -1)
    .map((x, idx) => Math.max(24, boundaries[idx + 1] - x));
  const totalW = rawWidths.reduce((a, b) => a + b, 0);
  const scale = totalW > region.width ? region.width / totalW : 1;
  const columnWidthsPt = rawWidths.map((w) => w * scale);

  const hasRowRuleAt = (y: number): DocxBorder | undefined => {
    const found = hLines.find(
      (l) =>
        Math.abs(l.coord - y) <= 5 &&
        l.end - l.start >= (tableRight - tableLeft) * 0.55,
    );
    if (!found) return undefined;
    return {
      color: found.colorHex,
      sizePt: Math.max(0.5, Math.min(2, found.thickness)),
      style: 'single',
    };
  };

  const rows: DocxTableRow[] = lines.map((line, rowIdx) => {
    const segs = segmented[rowIdx];
    const rowBox: RegionBox = {
      x: tableLeft,
      y: line.y - 2,
      width: tableRight - tableLeft,
      height: line.height + 4,
    };
    const rowShading = findCellShading(rowBox, rects);
    const topBorder = rowIdx === 0 ? hasRowRuleAt(line.y - 4) : undefined;
    const bottomBorder = hasRowRuleAt(line.bottom + 4);

    const cells: DocxTableCell[] = [];
    for (let c = 0; c < colRanges.length; c++) {
      const x0 = boundaries[c];
      const x1 = boundaries[c + 1];
      const cellSegs = segs.filter((s) => {
        const cx = (s.x + s.right) / 2;
        return cx >= x0 - 2 && cx <= x1 + 2;
      });
      const cellRuns = cellSegs.flatMap((s) => s.runs);
      const cellBox: RegionBox = {
        x: x0,
        y: line.y - 2,
        width: x1 - x0,
        height: line.height + 4,
      };
      const cellShading = findCellShading(cellBox, rects) ?? rowShading;

      // Right-align numeric/currency columns or runs clearly flush with right edge of column.
      let alignment: DocxAlignment = 'left';
      if (cellRuns.length > 0) {
        const plain = joinRunsPlain(cellRuns);
        const segRight = Math.max(...cellRuns.map((r) => r.x + r.width));
        const segLeft = Math.min(...cellRuns.map((r) => r.x));
        const isNumeric = /^[$€£¥₹+\-(]?\s*\d[\d,.\s%)]*$/.test(plain);
        if (
          (isNumeric && c > 0 && colRanges[c].end - segRight <= 6) ||
          (colRanges[c].end - segRight <= 4 && segLeft - colRanges[c].start > 14)
        ) {
          alignment = 'right';
        }
      }

      const cellFontSize = cellRuns.length > 0 ? dominantFontSize(cellRuns) : bodyFontSize;
      const cellLineHeightPt =
        Math.round(Math.max(cellFontSize * 1.06, line.height) * 2) / 2;

      const paragraph: DocxParagraphBlock = {
        kind: 'paragraph',
        alignment,
        spaceBeforePt: 0,
        spaceAfterPt: 0,
        lineHeightPt: cellLineHeightPt,
        indentLeftPt: 0,
        indentRightPt: 0,
        sourceLineCount: 1,
        runs: cellRuns.length > 0 ? runsToDocxRuns(cellRuns) : [],
      };

      const noneBorder: DocxBorder = { color: 'FFFFFF', sizePt: 0, style: 'none' };
      cells.push({
        colSpan: 1,
        widthPt: columnWidthsPt[c],
        shadingFill: cellShading,
        vAlign: 'center',
        paddingPt: { top: 1, right: 4, bottom: 1, left: 4 },
        borders: {
          top: topBorder ?? noneBorder,
          bottom: bottomBorder ?? noneBorder,
          left: noneBorder,
          right: noneBorder,
        },
        blocks: [paragraph],
      });
    }

    const nextLine = rowIdx + 1 < lines.length ? lines[rowIdx + 1] : null;
    const rowPitch = nextLine
      ? Math.max(line.height + 2, Math.min(36, nextLine.y - line.y))
      : line.height + 2;

    return {
      minHeightPt: Math.max(10, Math.round(rowPitch * 2) / 2),
      isHeader: rowIdx === 0,
      cells,
    };
  });

    return {
      kind: 'table',
      isLayoutGrid: false,
      indentLeftPt: Math.max(0, tableLeft - region.x),
      spaceBeforePt: 0,
      spaceAfterPt: 0,
      columnWidthsPt,
      rows,
    };
}

// ─── Recursive Region Analyzer ──────────────────────────────────────────────

function analyzeRegionBlocks(
  runs: readonly EnrichedRun[],
  images: readonly PdfLayoutImage[],
  borderedTables: readonly DetectedBorderedTable[],
  hLines: readonly MergedLine[],
  rects: readonly PdfLayoutRect[],
  region: RegionBox,
  bodyFontSize: number,
  bodyFontFamily: string,
  depth = 0,
): DocxBlock[] {
  if (
    runs.length === 0 &&
    images.length === 0 &&
    borderedTables.length === 0 &&
    hLines.length === 0
  ) {
    return [];
  }

  const chunks = partitionIntoLayoutChunks(
    runs,
    images,
    borderedTables,
    hLines,
    region,
    bodyFontSize,
  );
  const output: DocxBlock[] = [];
  // Track the actual Word rendered vertical cursor (starting at the region's top
  // edge) so inter-chunk spacing self-corrects and never drifts below PDF maxY.
  let wordCursorY = region.y;

  const advanceCursor = (added: readonly DocxBlock[]): void => {
    for (const blk of added) {
      wordCursorY += estimateBlockHeightPt(blk, region.width, bodyFontSize);
    }
  };

  for (let ci = 0; ci < chunks.length; ci++) {
    const chunk = chunks[ci];
    const chunkTop = chunk.y;
    const verticalGap = Math.max(0, chunkTop - wordCursorY);

    if (chunk.kind === 'table' && chunk.table) {
      const tbl: DocxTableBlock = {
        ...chunk.table.block,
        spaceBeforePt: Math.min(360, Math.max(0, Math.round(verticalGap * 2) / 2)),
      };
      output.push(tbl);
      advanceCursor([tbl]);
      continue;
    }

    const chunkRuns = chunk.runs;
    const chunkImages = chunk.images;
    const chunkHLines = chunk.hLines;
    const chunkVisualLines = groupRunsIntoVisualLines(chunkRuns);

    const chunkBandItems: BandItem[] = [
      ...chunkRuns.map((r) => ({
        kind: 'run' as const,
        x: r.x,
        right: r.x + r.width,
        y: r.y,
        bottom: r.y + r.height,
        run: r,
      })),
      ...chunkImages.map((img) => ({
        kind: 'image' as const,
        x: img.x,
        right: img.x + img.width,
        y: img.y,
        bottom: img.y + img.height,
        image: img,
      })),
    ];

    if (depth < 2 && region.width >= 180) {
      const gutters = findVerticalGutters(chunkBandItems, region, 14);
      if (gutters.length >= 1 && gutters.length <= 3) {
        // Case 1: Single visual line OR sequential left + flush-right split
        // tab-stop lines (e.g. resume "Company ... City" + "Stack ... Dates")!
        if (
          chunkImages.length === 0 &&
          (chunkVisualLines.length === 1 ||
            isFlushRightTabStopChunk(chunkVisualLines, rects, region, bodyFontSize))
        ) {
          const singleBlocks = analyzeSingleColumnBlocks(
            chunkRuns,
            [],
            chunkHLines,
            rects,
            region,
            bodyFontSize,
            bodyFontFamily,
            false,
            depth > 0,
          );
          const placed = appendWithGap(output, singleBlocks, verticalGap);
          advanceCursor(placed);
          continue;
        }

        // Case 2: Borderless data table?
        if (chunkImages.length === 0) {
          const borderless = tryBuildBorderlessTable(
            chunkVisualLines,
            rects,
            chunkHLines,
            region,
            bodyFontSize,
            bodyFontFamily,
          );
          if (borderless) {
            const placedTable: DocxTableBlock = {
              ...borderless,
              spaceBeforePt: Math.min(360, Math.max(0, Math.round(verticalGap * 2) / 2)),
            };
            output.push(placedTable);
            advanceCursor([placedTable]);
            continue;
          }
        }

        // Case 3: Multi-column / sidebar layout grid (borderless table).
        const colBounds: number[] = [
          region.x,
          ...gutters.map((g) => g.mid),
          region.x + region.width,
        ];
        const colCount = colBounds.length - 1;
        const colWidthsPt: number[] = [];
        const cells: DocxTableCell[] = [];
        const noneBorder: DocxBorder = {
          color: 'FFFFFF',
          sizePt: 0,
          style: 'none',
        };

        for (let c = 0; c < colCount; c++) {
          const cx0 = colBounds[c];
          const cx1 = colBounds[c + 1];
          const cw = Math.max(24, cx1 - cx0);
          colWidthsPt.push(cw);
          const colRegion: RegionBox = {
            x: cx0,
            y: chunkTop,
            width: cw,
            height: Math.max(1, chunk.bottom - chunkTop),
          };
          const colRuns = chunkRuns.filter((r) => {
            const mid = r.x + r.width / 2;
            return mid >= cx0 && mid < cx1 + (c === colCount - 1 ? 10 : 0);
          });
          const colImages = chunkImages.filter((img) => {
            const mid = img.x + img.width / 2;
            return mid >= cx0 && mid < cx1 + (c === colCount - 1 ? 10 : 0);
          });
          const colHLines = chunkHLines.filter((h) => {
            const mid = (h.start + h.end) / 2;
            return mid >= cx0 && mid < cx1 + (c === colCount - 1 ? 10 : 0);
          });
          const colShading = findCellShading(colRegion, rects);
          const colBlocks = analyzeRegionBlocks(
            colRuns,
            colImages,
            [],
            colHLines,
            rects,
            colRegion,
            bodyFontSize,
            bodyFontFamily,
            depth + 1,
          );
          cells.push({
            colSpan: 1,
            widthPt: cw,
            shadingFill: colShading,
            vAlign: 'top',
            paddingPt: {
              top: colShading ? 6 : 0,
              right: c < colCount - 1 ? 8 : colShading ? 6 : 0,
              bottom: colShading ? 6 : 0,
              left: c > 0 ? 8 : colShading ? 6 : 0,
            },
            borders: {
              top: noneBorder,
              right: noneBorder,
              bottom: noneBorder,
              left: noneBorder,
            },
            blocks: colBlocks,
          });
        }

        const layoutGrid: DocxTableBlock = {
          kind: 'table',
          isLayoutGrid: true,
          indentLeftPt: 0,
          spaceBeforePt: Math.min(360, Math.max(0, Math.round(verticalGap * 2) / 2)),
          spaceAfterPt: 0,
          columnWidthsPt: colWidthsPt,
          rows: [{ cells }],
        };
        output.push(layoutGrid);
        advanceCursor([layoutGrid]);
        continue;
      }
    }

    // Check if consecutive lines inside a single chunk form a borderless table.
    if (
      depth < 2 &&
      chunkImages.length === 0 &&
      !isFlushRightTabStopChunk(chunkVisualLines, rects, region, bodyFontSize)
    ) {
      const borderless = tryBuildBorderlessTable(
        chunkVisualLines,
        rects,
        chunkHLines,
        region,
        bodyFontSize,
        bodyFontFamily,
      );
      if (borderless) {
        const placedTable: DocxTableBlock = {
          ...borderless,
          spaceBeforePt: Math.min(360, Math.max(0, Math.round(verticalGap * 2) / 2)),
        };
        output.push(placedTable);
        advanceCursor([placedTable]);
        continue;
      }
    }

    const singleBlocks = analyzeSingleColumnBlocks(
      chunkRuns,
      chunkImages,
      chunkHLines,
      rects,
      region,
      bodyFontSize,
      bodyFontFamily,
      false,
      depth > 0,
    );
    const placed = appendWithGap(output, singleBlocks, verticalGap);
    advanceCursor(placed);
  }

  return output;
}

function appendWithGap(
  target: DocxBlock[],
  blocks: readonly DocxBlock[],
  gapPt: number,
): DocxBlock[] {
  if (blocks.length === 0) return [];
  const clampedGap = Math.min(360, Math.max(0, Math.round(gapPt * 2) / 2));
  const first: DocxBlock = {
    ...blocks[0],
    spaceBeforePt: clampedGap,
  };
  const added: DocxBlock[] = [first];
  target.push(first);
  for (let i = 1; i < blocks.length; i++) {
    target.push(blocks[i]);
    added.push(blocks[i]);
  }
  return added;
}

// ─── Single-Column Flow Reconstruction ──────────────────────────────────────

function analyzeSingleColumnBlocks(
  runs: readonly EnrichedRun[],
  images: readonly PdfLayoutImage[],
  hLines: readonly MergedLine[],
  rects: readonly PdfLayoutRect[],
  region: RegionBox,
  bodyFontSize: number,
  bodyFontFamily: string,
  insideTableCell: boolean,
  preserveRegionTopOffset = false,
): DocxBlock[] {
  const visualLines = groupRunsIntoVisualLines(runs);
  const consumedHLines = new Set<number>();

  interface FlowNode {
    readonly kind: 'line' | 'image' | 'divider';
    readonly y: number;
    readonly bottom: number;
    readonly line?: VisualLine;
    readonly image?: PdfLayoutImage;
    readonly hlineIndex?: number;
    readonly hline?: MergedLine;
  }

  const nodes: FlowNode[] = [
    ...visualLines.map((line) => ({
      kind: 'line' as const,
      y: line.y,
      bottom: line.bottom,
      line,
    })),
    ...images.map((image) => ({
      kind: 'image' as const,
      y: image.y,
      bottom: image.y + image.height,
      image,
    })),
    ...hLines
      .map((hline, hlineIndex) => ({ hline, hlineIndex }))
      .filter(({ hline }) => hline.end - hline.start >= Math.min(40, region.width * 0.25))
      .map(({ hline, hlineIndex }) => ({
        kind: 'divider' as const,
        y: hline.coord,
        bottom: hline.coord + hline.thickness,
        hlineIndex,
        hline,
      })),
  ].sort((a, b) => a.y - b.y);

  const blocks: DocxBlock[] = [];
  let lineGroup: VisualLine[] = [];
  // Track the actual Word rendered vertical cursor starting at the first node's
  // own Y (or `region.y` inside multi-column cells so column vertical offsets match).
  let wordCursorY =
    preserveRegionTopOffset || nodes.length === 0 ? region.y : nodes[0].y;

  const flushParagraphGroup = (): void => {
    if (lineGroup.length === 0) return;

    // Unboxed preformatted code group (XML, YAML, YML, JSON, or monospace code):
    // emit line-by-line with exact relative space indentation & <w:noProof/>.
    if (!insideTableCell && isCodeBlockLineSet(lineGroup)) {
      const firstY = lineGroup[0].y;
      const gap = Math.max(
        0,
        Math.min(360, Math.round((firstY - wordCursorY) * 2) / 2),
      );
      const minLineX = Math.min(...lineGroup.map((l) => l.x));
      const indentLeftPt = Math.max(0, Math.round(minLineX - region.x));
      const charW = measureCodeCharWidth(lineGroup);
      const { paragraphs, totalHeightPt } = buildCodeParagraphsFromLines(
        lineGroup,
        minLineX,
        charW,
        indentLeftPt,
        Math.max(40, region.width - indentLeftPt),
      );
      if (paragraphs.length > 0) {
        paragraphs[0] = { ...paragraphs[0], spaceBeforePt: gap };
        blocks.push(...paragraphs);
        wordCursorY = wordCursorY + gap + totalHeightPt;
      }
      lineGroup = [];
      return;
    }

    const para = buildParagraphFromLines(
      lineGroup,
      region,
      wordCursorY,
      bodyFontSize,
      bodyFontFamily,
      rects,
      hLines,
      consumedHLines,
      insideTableCell,
    );
    blocks.push(para);
    const lineCount = para.sourceLineCount ?? lineGroup.length;
    const lineH = para.lineHeightPt ?? lineGroup[0].fontSize * 1.12;
    wordCursorY = wordCursorY + para.spaceBeforePt + lineCount * lineH;
    lineGroup = [];
  };

  for (const node of nodes) {
    if (node.kind === 'image' && node.image) {
      flushParagraphGroup();
      const img = node.image;
      const gap = Math.max(0, Math.min(360, Math.round((img.y - wordCursorY) * 2) / 2));
      const maxW = Math.max(24, region.width);
      const scale = img.width > maxW ? maxW / img.width : 1;
      const drawW = Math.max(12, img.width * scale);
      const drawH = Math.max(12, img.height * scale);
      const leftOffset = img.x - region.x;
      const rightOffset = region.x + region.width - (img.x + img.width);
      let alignment: 'left' | 'center' | 'right' = 'left';
      if (leftOffset > 12 && rightOffset > 12 && Math.abs(leftOffset - rightOffset) <= 18) {
        alignment = 'center';
      } else if (rightOffset <= 12 && leftOffset > 24) {
        alignment = 'right';
      }

      const imgBlock: DocxImageBlock = {
        kind: 'image',
        imageId: img.id,
        mimeType: img.mimeType,
        bytes: img.bytes,
        widthPt: drawW,
        heightPt: drawH,
        alignment,
        indentLeftPt: alignment === 'left' ? Math.max(0, Math.round(leftOffset)) : 0,
        spaceBeforePt: gap,
        spaceAfterPt: 0,
      };
      blocks.push(imgBlock);
      wordCursorY = wordCursorY + gap + drawH;
      continue;
    }

    if (node.kind === 'divider' && node.hline && node.hlineIndex !== undefined) {
      // If this horizontal line sits tightly underneath the current line group,
      // attach it as a bottom border on that paragraph instead of a separate divider!
      if (
        lineGroup.length > 0 &&
        node.hline.coord - lineGroup[lineGroup.length - 1].bottom <= 10 &&
        node.hline.coord >= lineGroup[lineGroup.length - 1].bottom - 2
      ) {
        flushParagraphGroup();
        const last = blocks[blocks.length - 1];
        if (last && last.kind === 'paragraph' && !last.bottomBorder) {
          const borderSize = Math.max(0.5, Math.min(3, node.hline.thickness));
          blocks[blocks.length - 1] = {
            ...last,
            bottomBorder: {
              color: node.hline.colorHex,
              sizePt: borderSize,
              style: 'single',
            },
          };
          consumedHLines.add(node.hlineIndex);
          wordCursorY += borderSize + 4;
          continue;
        }
      }
      flushParagraphGroup();
      if (consumedHLines.has(node.hlineIndex)) continue;
      const gap = Math.max(0, Math.min(360, Math.round((node.y - wordCursorY) * 2) / 2));
      const sizePt = Math.max(0.5, Math.min(3, node.hline.thickness));
      const divider: DocxDividerBlock = {
        kind: 'divider',
        colorHex: node.hline.colorHex,
        sizePt,
        indentLeftPt: Math.max(0, Math.round(node.hline.start - region.x)),
        indentRightPt: Math.max(
          0,
          Math.round(region.x + region.width - node.hline.end),
        ),
        spaceBeforePt: gap,
        spaceAfterPt: 0,
      };
      blocks.push(divider);
      consumedHLines.add(node.hlineIndex);
      wordCursorY = wordCursorY + gap + sizePt + 2;
      continue;
    }

    if (node.kind === 'line' && node.line) {
      const line = node.line;
      if (lineGroup.length === 0) {
        lineGroup = [line];
        continue;
      }
      if (
        shouldMergeIntoParagraph(
          lineGroup,
          line,
          region,
          bodyFontSize,
          rects,
          insideTableCell,
        )
      ) {
        lineGroup.push(line);
      } else {
        flushParagraphGroup();
        lineGroup = [line];
      }
    }
  }

  flushParagraphGroup();
  return blocks;
}

function isSplitTabLine(line: VisualLine, region: RegionBox): HorizontalSegment[] | null {
  const minGap = Math.max(28, line.fontSize * 3.2);
  const segs = splitLineIntoHorizontalSegments(line, minGap);
  if (segs.length === 2) {
    // Allow both right-aligned metadata (`Company ... City / Date`) and 2-item
    // horizontal pairs on a single line (`English Proficient ... Hindi Native`,
    // `www.enhancv.com ... Powered by`).
    if (segs[0].x - region.x <= Math.max(48, region.width * 0.18)) {
      return segs;
    }
  }
  return null;
}

/**
 * Detects a short band of sequential Left + Flush-Right metadata lines (such as
 * resume experience headers:
 *   `Company Name [Software Engineer]                       Pune, Baner`
 *   `Java, Angular, Spring Boot, AWS                  05/2025 - Present`
 *   `Some highlights of my skills and accomplishments:`
 * ) so they convert into crisp single-column paragraphs with right-aligned tab
 * stops instead of a distorted 2-column layout grid or borderless data table.
 */
function isFlushRightTabStopChunk(
  lines: readonly VisualLine[],
  rects: readonly PdfLayoutRect[],
  region: RegionBox,
  bodyFontSize: number,
): boolean {
  if (lines.length < 2 || lines.length > 6) return false;
  if (isCodeBlockLineSet(lines)) return false;

  const bandTop = Math.min(...lines.map((l) => l.y));
  const bandBottom = Math.max(...lines.map((l) => l.bottom));
  const bandHeight = Math.max(1, bandBottom - bandTop);
  const hasSidebarShading = rects.some((r) => {
    if (!r.fillColor || isNearWhite(r.fillColor)) return false;
    return (
      r.y <= bandTop + 10 &&
      r.y + r.height >= bandBottom - 10 &&
      r.height >= bandHeight * 0.75 &&
      r.width >= 50 &&
      r.width < region.width * 0.65
    );
  });
  if (hasSidebarShading) return false;

  const colGap = Math.max(14, bodyFontSize * 1.45);
  let twoSegCount = 0;
  for (const line of lines) {
    const segs = splitLineIntoHorizontalSegments(line, colGap);
    if (segs.length > 2) return false;
    if (segs.length === 1) {
      // Single-segment companion line (e.g. subheading below job header) must start on the left.
      if (segs[0].x - region.x > 36) return false;
      continue;
    }
    twoSegCount++;
    const tabSegs = isSplitTabLine(line, region);
    if (!tabSegs) return false;
    const leftOffset = tabSegs[0].x - region.x;
    const rightGap = region.x + region.width - tabSegs[1].right;
    const rightSegWidth = tabSegs[1].right - tabSegs[1].x;
    const midGap = tabSegs[1].x - tabSegs[0].right;
    if (
      leftOffset > 28 ||
      rightGap > Math.max(22, region.width * 0.05) ||
      rightSegWidth > region.width * 0.36 ||
      midGap < Math.max(28, line.fontSize * 3.0)
    ) {
      return false;
    }
  }

  return twoSegCount >= 1 && twoSegCount <= 4;
}

function shouldMergeIntoParagraph(
  group: readonly VisualLine[],
  next: VisualLine,
  region: RegionBox,
  bodyFontSize: number,
  rects: readonly PdfLayoutRect[],
  insideTableCell: boolean,
): boolean {
  const prev = group[group.length - 1];
  const refSize = Math.max(prev.fontSize, next.fontSize);

  // Keep consecutive unboxed code lines grouped together so `flushParagraphGroup`
  // can reconstruct their shared indentation grid and blank lines as one unit,
  // while never merging proportional prose lines (`Frontend: ...`, `Database: ...`)
  // that merely contain a colon.
  const prevIsCode =
    lineUsesMonospace(prev) || isStrongCodeLine(prev.text);
  const nextIsCode =
    lineUsesMonospace(next) || isStrongCodeLine(next.text);
  const hasYamlStructure =
    Math.abs(next.x - prev.x) >= 4 ||
    /^\s*(?:---\s*$|-\s+\w+\s*:)/.test(prev.text) ||
    /^\s*(?:---\s*$|-\s+\w+\s*:)/.test(next.text) ||
    group.some((l) => Math.abs(l.x - group[0].x) >= 4);
  const groupLooksYaml =
    isYamlCandidateLine(prev.text) &&
    isYamlCandidateLine(next.text) &&
    (lineUsesMonospace(prev) || lineUsesMonospace(next) || hasYamlStructure);
  if (prevIsCode || nextIsCode || groupLooksYaml) {
    const gap = next.y - prev.bottom;
    if (gap < -refSize * 0.5 || gap > Math.max(24, refSize * 2.6)) {
      return false;
    }
    if (prevIsCode && nextIsCode) return true;
    if (groupLooksYaml) return true;
    // Allow a YAML/comment/closing-brace line inside an active code group.
    if (
      prevIsCode &&
      (isYamlCandidateLine(next.text) || /^[}\]);,]+$/.test(next.text.trim()))
    ) {
      return true;
    }
    return false;
  }

  // 1. Vertical leading check.
  const verticalGap = next.y - prev.bottom;
  if (verticalGap < -refSize * 0.5 || verticalGap > Math.max(4.5, refSize * 0.78)) {
    return false;
  }

  // 2. Font size compatibility (headings never merge with body).
  if (Math.abs(prev.fontSize - next.fontSize) > Math.max(1.2, refSize * 0.14)) {
    return false;
  }

  // 3. Don't merge split tab-stop lines (e.g., "Job Title     2020-2024").
  if (isSplitTabLine(prev, region) || isSplitTabLine(next, region)) {
    return false;
  }

  // 4. List item starts and consecutive `Label: value` category lines always start a new paragraph.
  if (detectListMarker(next.text).isList) {
    return false;
  }
  if (
    isLabeledEntryLine(next.text) &&
    (isLabeledEntryLine(group[0].text) ||
      isLabeledEntryLine(prev.text) ||
      /[.!?]$/.test(prev.text.trim()))
  ) {
    return false;
  }

  // 5. Shading box change breaks paragraph.
  const prevShade = findParagraphShading(prev, rects);
  const nextShade = findParagraphShading(next, rects);
  if (prevShade !== nextShade) {
    return false;
  }

  // 6. Bold standalone short heading-like line followed by regular body text.
  const prevAllBold = prev.runs.every((r) => r.bold);
  const nextAllBold = next.runs.every((r) => r.bold);
  if (prevAllBold && !nextAllBold && prev.text.length < 75 && group.length === 1) {
    return false;
  }

  // 7. Heading detection: large single-line heading stays distinct unless wrapped heading.
  const prevIsHeading = prev.fontSize / bodyFontSize >= 1.25;
  if (prevIsHeading) {
    // Allow multi-line wrapped headings if same bold/size and tight spacing.
    const sameAlign = Math.abs(prev.x - next.x) <= 12 || isCenteredLine(prev, region) === isCenteredLine(next, region);
    if (!sameAlign || prevAllBold !== nextAllBold) {
      return false;
    }
  }

  // 8. Alignment compatibility.
  const prevCentered = isCenteredLine(prev, region);
  const nextCentered = isCenteredLine(next, region);
  if (prevCentered !== nextCentered) {
    // Allow centered last short line of a centered block, but not left→center jump.
    if (!prevCentered && nextCentered) return false;
  }

  // 9. Prevent merging short non-wrapping lines (addresses, metadata, key-value lines):
  // If `prev` ended well before the right margin AND the first word of `next`
  // would easily have fit at the end of `prev`, `prev` had an intentional hard line break!
  if (!prevCentered) {
    const lineRightEdge = region.x + region.width;
    const prevTrailingSpace = lineRightEdge - prev.right;
    const firstWord = next.text.trim().split(/\s+/)[0] ?? '';
    const estFirstWordW = Math.max(14, firstWord.length * next.fontSize * 0.55);
    const wrapTolerance = insideTableCell
      ? Math.max(12, next.fontSize * 1.4)
      : Math.max(20, next.fontSize * 2.0);
    if (prevTrailingSpace > estFirstWordW + wrapTolerance) {
      return false;
    }
  }

  // 10. Left margin jump (new indented section, not a first-line indent or hanging list wrap).
  const firstLine = group[0];
  const leftDelta = next.x - prev.x;
  const isFirstLineIndent =
    group.length === 1 &&
    firstLine.x - next.x >= 8 &&
    firstLine.x - next.x <= 48;
  const isHangingListWrap =
    group.length === 1 &&
    detectListMarker(firstLine.text).isList &&
    leftDelta >= 4 &&
    leftDelta <= 40;
  if (!prevCentered && !isFirstLineIndent && !isHangingListWrap && Math.abs(leftDelta) > 14) {
    return false;
  }

  return true;
}

function isCenteredLine(line: VisualLine, region: RegionBox): boolean {
  const leftMargin = line.x - region.x;
  const rightMargin = region.x + region.width - line.right;
  if (leftMargin < 14 || rightMargin < 14) return false;
  return Math.abs(leftMargin - rightMargin) <= Math.max(8, region.width * 0.03);
}

function findParagraphShadingInfo(
  box: { x: number; y: number; right: number; bottom: number },
  rects: readonly PdfLayoutRect[],
): { readonly fill: string; readonly rect: PdfLayoutRect } | undefined {
  const bW = Math.max(1, box.right - box.x);
  const bH = Math.max(1, box.bottom - box.y);
  let best: { fill: string; rect: PdfLayoutRect; area: number } | null = null;
  for (const r of rects) {
    if (!r.fillColor || isNearWhite(r.fillColor)) continue;
    // Must contain most of the line vertically & horizontally, without being a giant page frame.
    const ox = Math.max(0, Math.min(box.right, r.x + r.width) - Math.max(box.x, r.x));
    const oy = Math.max(0, Math.min(box.bottom, r.y + r.height) - Math.max(box.y, r.y));
    if (ox / bW >= 0.7 && oy / bH >= 0.6) {
      const area = r.width * r.height;
      if (!best || area < best.area) {
        best = { fill: rgbToHex(r.fillColor), rect: r, area };
      }
    }
  }
  return best ? { fill: best.fill, rect: best.rect } : undefined;
}

function findParagraphShading(
  box: { x: number; y: number; right: number; bottom: number },
  rects: readonly PdfLayoutRect[],
): string | undefined {
  return findParagraphShadingInfo(box, rects)?.fill;
}

function buildParagraphFromLines(
  lines: readonly VisualLine[],
  region: RegionBox,
  prevBottom: number,
  bodyFontSize: number,
  _bodyFontFamily: string,
  rects: readonly PdfLayoutRect[],
  _hLines: readonly MergedLine[],
  _consumedHLines: Set<number>,
  insideTableCell: boolean,
): DocxParagraphBlock {
  const first = lines[0];
  const last = lines[lines.length - 1];
  const spaceBeforePt = Math.max(
    0,
    Math.min(360, Math.round((first.y - prevBottom) * 2) / 2),
  );

  // Compute an explicit exact line height for EVERY paragraph (both 1-line and
  // multi-line) so Word never inflates single-line paragraphs with taller `auto`
  // WinAscent/WinDescent leading that accumulates and overflows onto page 2.
  const maxLineFont = Math.max(
    ...lines.flatMap((l) => l.runs.map((r) => r.fontSize)),
    first.fontSize,
  );
  let lineHeightPt: number;
  if (lines.length >= 2) {
    const gaps: number[] = [];
    for (let i = 1; i < lines.length; i++) {
      const diff = lines[i].baselineY - lines[i - 1].baselineY;
      if (diff > 4 && diff < first.fontSize * 3) {
        gaps.push(diff);
      }
    }
    const measured = gaps.length > 0 ? median(gaps) : maxLineFont * 1.18;
    lineHeightPt = Math.round(Math.max(maxLineFont * 1.14, measured) * 2) / 2;
  } else {
    // Match natural font ascent+descent (~1.18x) so Word (`exact`) and Apple Pages
    // render identical single-line boxes and `wordCursorY` deducts the true line
    // height from subsequent `spaceBeforePt` with zero cumulative drift.
    lineHeightPt =
      Math.round(Math.max(maxLineFont * 1.18, Math.min(maxLineFont * 1.24, first.height)) * 2) /
      2;
  }

  const sourceTextWidthPt =
    Math.round(
      (lines.reduce((sum, l) => sum + Math.max(0, l.right - l.x), 0) +
        Math.max(0, lines.length - 1) * maxLineFont * 0.26) *
        10,
    ) / 10;

  // Handle single-line Left + Right (or Left + Mid-Column) split tab stop.
  if (lines.length === 1) {
    const splitSegs = isSplitTabLine(first, region);
    if (splitSegs && splitSegs.length === 2) {
      const leftRuns = runsToDocxRuns(splitSegs[0].runs, true);
      const rightRuns = runsToDocxRuns(splitSegs[1].runs, false);
      const indentLeftPt = Math.max(0, Math.round(splitSegs[0].x - region.x));
      const rightGapToEdge = region.x + region.width - splitSegs[1].right;
      const isFlushRight = rightGapToEdge <= Math.max(24, region.width * 0.06);
      const tabAlign: 'left' | 'right' = isFlushRight ? 'right' : 'left';
      const tabPosPt = isFlushRight
        ? Math.max(
            40,
            Math.round(
              rightGapToEdge <= 14
                ? region.width
                : Math.min(region.width, splitSegs[1].right - region.x),
            ),
          )
        : Math.max(40, Math.round(splitSegs[1].x - region.x));
      const shadingFill = findParagraphShading(first, rects);
      return {
        kind: 'paragraph',
        headingLevel: detectHeadingLevel(lines, bodyFontSize, insideTableCell),
        alignment: 'left',
        spaceBeforePt,
        spaceAfterPt: 0,
        lineHeightPt,
        indentLeftPt,
        indentRightPt: 0,
        tabStops: [{ posPt: tabPosPt, align: tabAlign }],
        shadingFill,
        sourceLineCount: 1,
        runs: [...leftRuns, { kind: 'tab' }, ...rightRuns],
      };
    }
  }

  // Merge runs across wrapped lines cleanly (de-hyphenating split words).
  const mergedRuns: DocxTextRun[] = [];
  for (let i = 0; i < lines.length; i++) {
    const lineDocx = runsToDocxRuns(lines[i].runs, i === 0);
    if (lineDocx.length === 0) continue;
    if (mergedRuns.length > 0) {
      const prevRun = mergedRuns[mergedRuns.length - 1];
      const nextText = lineDocx[0].text;
      const isHyphenSplit =
        /[a-zA-Z][-‐‑]$/.test(prevRun.text) && /^[a-z]/.test(nextText);
      if (isHyphenSplit) {
        mergedRuns[mergedRuns.length - 1] = {
          ...prevRun,
          text: prevRun.text.slice(0, -1),
        };
      } else if (!/\s$/.test(prevRun.text) && !/^\s/.test(nextText)) {
        mergedRuns[mergedRuns.length - 1] = {
          ...prevRun,
          text: `${prevRun.text} `,
        };
      }
    }
    mergedRuns.push(...lineDocx);
  }
  const finalRuns = coalesceDocxTextRuns(mergedRuns);

  // Determine alignment.
  const minX = Math.min(...lines.map((l) => l.x));
  const maxRight = Math.max(...lines.map((l) => l.right));
  const leftMargin = minX - region.x;
  const rightMargin = region.x + region.width - maxRight;

  let alignment: DocxAlignment = 'left';
  if (lines.every((l) => isCenteredLine(l, region))) {
    alignment = 'center';
  } else if (
    lines.length >= 2 &&
    lines
      .slice(0, -1)
      .every(
        (l) =>
          Math.abs(l.x - minX) <= 10 &&
          Math.abs(region.x + region.width - l.right) <= Math.max(10, region.width * 0.03),
      ) &&
    lines[0].right - lines[0].x >= region.width * 0.72
  ) {
    alignment = 'both';
  } else if (
    lines.every((l) => region.x + region.width - l.right <= 10) &&
    leftMargin >= Math.max(24, region.width * 0.25)
  ) {
    alignment = 'right';
  }

  // Indentation & list hanging indent.
  let indentLeftPt =
    alignment === 'left' || alignment === 'both'
      ? Math.max(0, Math.round(minX - region.x))
      : 0;
  let firstLineIndentPt: number | undefined;
  let hangingIndentPt: number | undefined;
  // Avoid applying tight right indentation on regular flowing prose (it causes
  // unintended extra line wraps when Word's font metrics differ slightly from
  // the PDF). Only keep a right indent when a multi-line block is genuinely
  // inset well inside the right margin (e.g. a narrow blockquote/callout).
  const indentRightPt =
    !insideTableCell &&
    lines.length >= 2 &&
    (alignment === 'left' || alignment === 'both') &&
    rightMargin >= 48
      ? Math.min(Math.round(region.width * 0.25), Math.round(rightMargin - 12))
      : 0;

  const listInfo = detectListMarker(first.text);
  if (listInfo.isList && alignment === 'left') {
    const hang =
      lines.length >= 2 && lines[1].x - first.x >= 4 && lines[1].x - first.x <= 40
        ? Math.round(lines[1].x - first.x)
        : Math.round(Math.max(12, Math.min(24, first.fontSize * 1.25)));
    indentLeftPt = Math.max(0, Math.round(first.x - region.x)) + hang;
    hangingIndentPt = hang;
  } else if (lines.length >= 2 && (alignment === 'left' || alignment === 'both')) {
    const contX = lines[1].x;
    if (first.x - contX >= 8 && first.x - contX <= 48) {
      indentLeftPt = Math.max(0, Math.round(contX - region.x));
      firstLineIndentPt = Math.round(first.x - contX);
    }
  }

  const groupBox = {
    x: minX,
    y: first.y,
    right: maxRight,
    bottom: last.bottom,
  };
  const shadingInfo = findParagraphShadingInfo(groupBox, rects);
  const shadingFill = shadingInfo?.fill;

  // For shaded banner headings where the background rectangle starts at the left
  // margin while the text is padded inside it (e.g. `Chapter 1: ...` inside a
  // full-width navy bar), anchor `indentLeftPt` to the shading box's left edge
  // and place the inner leading offset in `firstLineIndentPt` so `<w:shd>` spans
  // the full banner width with the leading padding kept inside the shaded fill.
  if (
    shadingInfo &&
    !insideTableCell &&
    !listInfo.isList &&
    lines.length === 1 &&
    (alignment === 'left' || alignment === 'both')
  ) {
    const innerLeftPadPt = Math.round(minX - shadingInfo.rect.x);
    if (innerLeftPadPt >= 3 && innerLeftPadPt <= 64) {
      indentLeftPt = Math.max(0, Math.round(shadingInfo.rect.x - region.x));
      firstLineIndentPt = innerLeftPadPt;
    }
  }

  return {
    kind: 'paragraph',
    headingLevel: detectHeadingLevel(lines, bodyFontSize, insideTableCell),
    alignment,
    spaceBeforePt,
    spaceAfterPt: 0,
    lineHeightPt,
    indentLeftPt,
    indentRightPt: insideTableCell ? 0 : indentRightPt,
    firstLineIndentPt,
    hangingIndentPt,
    shadingFill,
    sourceLineCount: lines.length,
    sourceTextWidthPt,
    sourceFontSizePt: maxLineFont,
    runs: finalRuns,
  };
}

function detectHeadingLevel(
  lines: readonly VisualLine[],
  bodyFontSize: number,
  insideTableCell: boolean,
): 1 | 2 | 3 | undefined {
  if (insideTableCell || lines.length > 3) return undefined;
  const fullText = lines.map((l) => l.text).join(' ').trim();
  if (!fullText || fullText.length > 160) return undefined;
  if (detectListMarker(fullText).isList) return undefined;

  const size = lines[0].fontSize;
  const ratio = size / (bodyFontSize || 11);
  if (ratio >= 1.55) return 1;
  if (ratio >= 1.28) return 2;
  if (ratio >= 1.12 && fullText.length <= 100) return 3;
  return undefined;
}

// ─── Exact Positioned Layout Mode ───────────────────────────────────────────

function buildExactPageBlocks(
  runs: readonly EnrichedRun[],
  pageWidth: number,
  pageHeight: number,
  bodyFontSize: number,
  bodyFontFamily: string,
): DocxBlock[] {
  // Group runs into lines, then split each line on wide column gaps so columns
  // become separate positioned frames at their exact coordinates.
  const visualLines = groupRunsIntoVisualLines(runs);
  const segments: Array<{
    readonly runs: EnrichedRun[];
    readonly x: number;
    readonly y: number;
    readonly right: number;
    readonly bottom: number;
    readonly fontSize: number;
    readonly baselineY: number;
  }> = [];

  for (const line of visualLines) {
    const split = splitLineIntoHorizontalSegments(
      line,
      Math.max(14, line.fontSize * 1.5),
    );
    for (const seg of split) {
      segments.push({
        runs: seg.runs,
        x: seg.x,
        y: seg.y,
        right: seg.right,
        bottom: seg.bottom,
        fontSize: dominantFontSize(seg.runs),
        baselineY: line.baselineY,
      });
    }
  }

  // Group vertically stacked aligned segments into cohesive positioned text frames
  // so multi-line paragraphs inside a box remain editable as one frame.
  const used = new Array<boolean>(segments.length).fill(false);
  const blocks: DocxParagraphBlock[] = [];

  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const group = [segments[i]];

    for (let j = i + 1; j < segments.length; j++) {
      if (used[j]) continue;
      const prev = group[group.length - 1];
      const cand = segments[j];
      const gap = cand.y - prev.bottom;
      if (gap < -2 || gap > Math.max(4, prev.fontSize * 0.72)) continue;
      if (Math.abs(cand.x - prev.x) > 8) continue;
      if (Math.abs(cand.fontSize - prev.fontSize) > 1.2) continue;
      if (detectListMarker(joinRunsPlain(cand.runs)).isList) continue;
      const prevBold = prev.runs.every((r) => r.bold);
      const candBold = cand.runs.every((r) => r.bold);
      if (prevBold !== candBold) continue;
      used[j] = true;
      group.push(cand);
    }

    const x = Math.max(0, Math.min(...group.map((g) => g.x)));
    const y = Math.max(0, Math.min(...group.map((g) => g.y)));
    const right = Math.min(pageWidth, Math.max(...group.map((g) => g.right)));
    const bottom = Math.min(pageHeight, Math.max(...group.map((g) => g.bottom)));
    // Slight width buffer (+10pt) prevents premature line wrap in Word due to font metric differences.
    const widthPt = Math.min(pageWidth - x, Math.max(18, right - x + 10));
    const heightPt = Math.max(10, bottom - y + 2);

    const docxRuns: DocxRun[] = [];
    for (let k = 0; k < group.length; k++) {
      if (k > 0) {
        docxRuns.push({ kind: 'break' });
      }
      docxRuns.push(...runsToDocxRuns(group[k].runs, k === 0));
    }

    const lineHeightPt =
      group.length >= 2
        ? Math.round(
            ((group[group.length - 1].baselineY - group[0].baselineY) /
              (group.length - 1)) *
              2,
          ) / 2
        : undefined;

    blocks.push({
      kind: 'paragraph',
      headingLevel:
        group.length === 1 && group[0].fontSize / (bodyFontSize || 11) >= 1.5
          ? 1
          : undefined,
      alignment: 'left',
      spaceBeforePt: 0,
      spaceAfterPt: 0,
      lineHeightPt,
      indentLeftPt: 0,
      indentRightPt: 0,
      frame: { xPt: x, yPt: y, widthPt, heightPt },
      runs: docxRuns,
    });
  }

  // Ensure default font isn't unused warning
  void bodyFontFamily;
  return blocks;
}

// ─── Per-Page Vertical Fit Calibrator ───────────────────────────────────────

function estimateParagraphHeightPt(
  block: DocxParagraphBlock,
  availWidthPt: number,
  fallbackFontSizePt: number,
): number {
  let maxFont = 0;
  let totalTextWidthPt = 0;
  let codeTextWidthPt = 0;
  let explicitBreaks = 0;
  for (const r of block.runs) {
    if (r.kind === 'break') {
      explicitBreaks++;
    } else if (r.kind === 'text') {
      const sz = r.fontSizePt ?? fallbackFontSizePt;
      if (sz > maxFont) maxFont = sz;
      totalTextWidthPt += r.text.length * sz * 0.49;
      codeTextWidthPt += r.text.length * sz * 0.605;
    }
  }
  const fontSz = maxFont || fallbackFontSizePt;
  const lineW = Math.max(40, availWidthPt - block.indentLeftPt - block.indentRightPt);
  const hasTabs = block.runs.some((r) => r.kind === 'tab');

  let wrappedLines: number;
  if (hasTabs) {
    wrappedLines = 1 + explicitBreaks;
  } else if (block.isCode) {
    wrappedLines = Math.max(1 + explicitBreaks, Math.ceil(codeTextWidthPt / lineW));
  } else if (block.sourceLineCount !== undefined) {
    if (block.sourceTextWidthPt !== undefined && block.sourceTextWidthPt > 0) {
      const fontRatio =
        block.sourceFontSizePt && block.sourceFontSizePt > 0
          ? fontSz / block.sourceFontSizePt
          : 1;
      // Account for ~5.5% wider glyph metrics when Word / Apple Pages substitutes
      // system fonts (e.g. Helvetica/Arial for Calibri/Carlito/Roboto) plus
      // ~93% average word-boundary fill on multi-line ragged paragraphs.
      const projectedWidth = block.sourceTextWidthPt * fontRatio * 1.055;
      const projectedLines =
        block.sourceLineCount === 1
          ? projectedWidth > lineW
            ? Math.ceil(projectedWidth / (lineW * 0.94))
            : 1
          : Math.ceil(projectedWidth / (lineW * 0.93));
      wrappedLines = Math.max(block.sourceLineCount, projectedLines);
    } else {
      wrappedLines = block.sourceLineCount;
    }
  } else {
    wrappedLines = Math.max(1 + explicitBreaks, Math.ceil(totalTextWidthPt / lineW));
  }

  const minCrossPlatformLineH = fontSz * (wrappedLines === 1 ? 1.16 : 1.13);
  const lineH = block.lineHeightPt
    ? Math.max(minCrossPlatformLineH, block.lineHeightPt)
    : fontSz * 1.2;
  const borderExtra =
    (block.bottomBorder ? block.bottomBorder.sizePt + 4 : 0) +
    (block.shadingFill ? 3 : 0);
  return block.spaceBeforePt + block.spaceAfterPt + wrappedLines * lineH + borderExtra;
}

function estimateBlockHeightPt(
  block: DocxBlock,
  availWidthPt: number,
  fallbackFontSizePt: number,
): number {
  switch (block.kind) {
    case 'paragraph':
      return estimateParagraphHeightPt(block, availWidthPt, fallbackFontSizePt);
    case 'image':
      return block.spaceBeforePt + block.spaceAfterPt + block.heightPt + 3;
    case 'divider':
      return block.spaceBeforePt + block.spaceAfterPt + block.sizePt + 3;
    case 'table': {
      let rowsHeight = 0;
      for (const row of block.rows) {
        let maxCellH = row.minHeightPt ?? 12;
        for (const cell of row.cells) {
          const padV = (cell.paddingPt?.top ?? 1) + (cell.paddingPt?.bottom ?? 1);
          const padH = (cell.paddingPt?.left ?? 4) + (cell.paddingPt?.right ?? 4);
          const borderV =
            (cell.borders?.top?.style !== 'none' ? cell.borders?.top?.sizePt ?? 0 : 0) +
            (cell.borders?.bottom?.style !== 'none' ? cell.borders?.bottom?.sizePt ?? 0 : 0);
          const innerW = Math.max(20, cell.widthPt - padH);
          const innerH = cell.blocks.reduce(
            (sum, inner) => sum + estimateBlockHeightPt(inner, innerW, fallbackFontSizePt),
            0,
          );
          maxCellH = Math.max(maxCellH, innerH + padV + borderV + 1);
        }
        rowsHeight += maxCellH;
      }
      return block.spaceBeforePt + block.spaceAfterPt + rowsHeight + 2;
    }
  }
}

function scaleBlockSpacing(
  blocks: readonly DocxBlock[],
  gapFactor: number,
  lineFactor: number,
): DocxBlock[] {
  return blocks.map((block) => {
    switch (block.kind) {
      case 'paragraph': {
        let maxFont = 10;
        for (const r of block.runs) {
          if (r.kind === 'text' && r.fontSizePt && r.fontSizePt > maxFont) {
            maxFont = r.fontSizePt;
          }
        }
        const minSafeRatio = (block.sourceLineCount ?? 1) === 1 ? 1.15 : 1.13;
        const scaledLine =
          lineFactor < 1
            ? Math.max(
                Math.round(maxFont * minSafeRatio * 2) / 2,
                Math.round((block.lineHeightPt ?? maxFont * 1.18) * lineFactor * 2) / 2,
              )
            : block.lineHeightPt;
        return {
          ...block,
          spaceBeforePt: Math.max(0, Math.round(block.spaceBeforePt * gapFactor * 10) / 10),
          spaceAfterPt: Math.max(0, Math.round(block.spaceAfterPt * gapFactor * 10) / 10),
          lineHeightPt: scaledLine,
        };
      }
      case 'image':
        return {
          ...block,
          spaceBeforePt: Math.max(0, Math.round(block.spaceBeforePt * gapFactor * 10) / 10),
          spaceAfterPt: Math.max(0, Math.round(block.spaceAfterPt * gapFactor * 10) / 10),
        };
      case 'divider':
        return {
          ...block,
          spaceBeforePt: Math.max(0, Math.round(block.spaceBeforePt * gapFactor * 10) / 10),
          spaceAfterPt: Math.max(0, Math.round(block.spaceAfterPt * gapFactor * 10) / 10),
        };
      case 'table':
        return {
          ...block,
          spaceBeforePt: Math.max(0, Math.round(block.spaceBeforePt * gapFactor * 10) / 10),
          spaceAfterPt: Math.max(0, Math.round(block.spaceAfterPt * gapFactor * 10) / 10),
          rows: block.rows.map((row) => ({
            ...row,
            minHeightPt:
              row.minHeightPt && lineFactor < 1
                ? Math.max(10, Math.floor(row.minHeightPt * lineFactor))
                : row.minHeightPt,
            cells: row.cells.map((cell) => ({
              ...cell,
              paddingPt: cell.paddingPt
                ? {
                    ...cell.paddingPt,
                    top: Math.max(0.5, Math.round(cell.paddingPt.top * gapFactor * 2) / 2),
                    bottom: Math.max(0.5, Math.round(cell.paddingPt.bottom * gapFactor * 2) / 2),
                  }
                : undefined,
              blocks: scaleBlockSpacing(cell.blocks, gapFactor, lineFactor),
            })),
          })),
        };
    }
  });
}

/**
 * Last-resort micro-font scaling applied ONLY when an extraordinarily dense page
 * still exceeds physical single-page capacity after spacing and line tightening.
 * Scales run font sizes in 0.5pt (1 half-point) steps so 1 PDF page strictly
 * remains 1 Word / Apple Pages page.
 */
function scaleBlockFonts(
  blocks: readonly DocxBlock[],
  fontFactor: number,
  fallbackFontSizePt: number,
): DocxBlock[] {
  return blocks.map((block) => {
    switch (block.kind) {
      case 'paragraph': {
        let maxScaledFont = 6.5;
        const scaledRuns = block.runs.map((r) => {
          if (r.kind !== 'text') return r;
          const orig = r.fontSizePt ?? fallbackFontSizePt;
          const nextSz = Math.max(6.5, Math.floor(orig * fontFactor * 2) / 2);
          if (nextSz > maxScaledFont) maxScaledFont = nextSz;
          return { ...r, fontSizePt: nextSz };
        });
        const nextLineH = block.lineHeightPt
          ? Math.max(
              Math.round(maxScaledFont * 1.14 * 2) / 2,
              Math.floor(block.lineHeightPt * fontFactor * 2) / 2,
            )
          : undefined;
        return {
          ...block,
          lineHeightPt: nextLineH,
          runs: scaledRuns,
        };
      }
      case 'image':
        return {
          ...block,
          heightPt: Math.max(12, Math.round(block.heightPt * fontFactor)),
          widthPt: Math.max(12, Math.round(block.widthPt * fontFactor)),
        };
      case 'divider':
        return block;
      case 'table':
        return {
          ...block,
          rows: block.rows.map((row) => ({
            ...row,
            minHeightPt: row.minHeightPt
              ? Math.max(10, Math.floor(row.minHeightPt * fontFactor))
              : undefined,
            cells: row.cells.map((cell) => ({
              ...cell,
              blocks: scaleBlockFonts(cell.blocks, fontFactor, fallbackFontSizePt),
            })),
          })),
        };
    }
  });
}

/**
 * Ensures all blocks from one PDF page fit cleanly onto a single Word / Apple Pages
 * page while preserving relative vertical spacing distances and actual PDF margins.
 */
function calibratePageFit(
  blocks: readonly DocxBlock[],
  margins: DocxPageMargins,
  pageWidth: number,
  pageHeight: number,
  fallbackFontSizePt: number,
): { blocks: readonly DocxBlock[]; margins: DocxPageMargins } {
  if (blocks.length === 0) {
    return { blocks, margins };
  }

  let curMargins = margins;
  let curBlocks = blocks;
  const availW = Math.max(120, pageWidth - curMargins.leftPt - curMargins.rightPt);
  const measure = (b: readonly DocxBlock[]): number =>
    b.reduce((sum, blk) => sum + estimateBlockHeightPt(blk, availW, fallbackFontSizePt), 0);

  let est = measure(curBlocks);
  const endsWithTable = curBlocks[curBlocks.length - 1]?.kind === 'table';
  const trailingTableReservePt = endsWithTable ? 8 : 0;
  const rawAvailH = Math.max(100, pageHeight - curMargins.topPt - curMargins.bottomPt);
  const safetyBufferPt =
    Math.min(10, Math.max(5, Math.round(rawAvailH * 0.013))) + trailingTableReservePt;
  const budget = Math.max(90, rawAvailH - safetyBufferPt);

  // Pass 1: When measured blocks exceed the PDF content box, gently scale internal
  // gaps by the exact overflow amount.
  if (est > budget) {
    const totalGaps = curBlocks.reduce(
      (sum, blk, idx) =>
        sum + (idx === 0 ? 0 : blk.spaceBeforePt) + blk.spaceAfterPt,
      0,
    );
    if (totalGaps > 4) {
      const overflow = est - budget;
      const gapFactor = Math.max(0.45, 1 - overflow / totalGaps);
      curBlocks = scaleBlockSpacing(curBlocks, gapFactor, 1);
      est = measure(curBlocks);
    }
  }

  // Pass 2: If still above budget, gently tighten line heights down to a
  // cross-platform safe floor while keeping top & bottom margins intact.
  if (est > budget && est > 0) {
    const ratio = Math.max(0.88, Math.min(0.99, budget / est));
    curBlocks = scaleBlockSpacing(curBlocks, Math.max(0.45, ratio), ratio);
    est = measure(curBlocks);
  }

  // Pass 3: Reclaim spare bottom margin if needed (never touching `topPt`).
  if (est > budget) {
    const needed = est - budget;
    const bottomSpare = Math.max(0, curMargins.bottomPt - 12);
    const takeBottom = Math.min(bottomSpare, Math.ceil(needed));
    curMargins = {
      ...curMargins,
      bottomPt: curMargins.bottomPt - takeBottom,
    };
  }

  // Pass 4: Hard physical single-page guarantee — if an ultra-dense page still
  // exceeds physical Word / Apple Pages capacity, step font sizes down slightly
  // (0.5pt increments) so text never spills onto an extra page.
  const hardPhysicalAvailH = Math.max(
    90,
    pageHeight - curMargins.topPt - curMargins.bottomPt - trailingTableReservePt - 4,
  );
  if (est > hardPhysicalAvailH && est > 0) {
    const fontFactor = Math.max(
      0.78,
      Math.min(0.96, (hardPhysicalAvailH - 2) / est),
    );
    curBlocks = scaleBlockFonts(curBlocks, fontFactor, fallbackFontSizePt);
    est = measure(curBlocks);
    if (est > hardPhysicalAvailH && est > 0) {
      const secondFactor = Math.max(0.85, (hardPhysicalAvailH - 2) / est);
      curBlocks = scaleBlockFonts(curBlocks, secondFactor, fallbackFontSizePt);
    }
  }

  return { blocks: curBlocks, margins: curMargins };
}

// ─── Main Entry Point ───────────────────────────────────────────────────────

export function analyzePdfLayout(
  rawPages: readonly PdfPageRawLayout[],
  options?: AnalyzeLayoutOptions,
): DocxDocumentModel {
  const mode: DocxLayoutMode = options?.mode ?? 'flow';
  const title = (options?.title || 'Converted Document').trim();
  const { size: bodyFontSize, font: bodyFontFamily, fonts } =
    weightedMedianSize(rawPages);

  let tableCount = 0;
  let columnGridCount = 0;
  let imageCount = 0;
  let headingCount = 0;

  const countStats = (blocks: readonly DocxBlock[]): void => {
    for (const block of blocks) {
      if (block.kind === 'table') {
        if (block.isLayoutGrid) columnGridCount++;
        else if (!block.isCodeBlock) tableCount++;
        for (const row of block.rows) {
          for (const cell of row.cells) {
            countStats(cell.blocks);
          }
        }
      } else if (block.kind === 'image') {
        imageCount++;
      } else if (block.kind === 'paragraph' && block.headingLevel) {
        headingCount++;
      }
    }
  };

  const docxPages: DocxPageModel[] = rawPages.map((page) => {
    const filteredRuns = page.textRuns
      .filter(
        (r) => r.text.trim().length > 0 && !isWatermarkRun(r, page.width, page.height),
      )
      .map(normalizeRunLeadingWhitespace);

    const enriched: EnrichedRun[] = filteredRuns.map((r, idx) => ({
      ...r,
      idx,
      underline: Boolean(r.underline),
      strike: Boolean(r.strike),
      highlightFill: r.highlightFill,
      linkUrl: r.linkUrl,
    }));

    // Match hyperlinks to overlapping text runs.
    if (page.links.length > 0) {
      for (const run of enriched) {
        const cx = run.x + run.width / 2;
        const cy = run.y + run.height / 2;
        const matched = page.links.find(
          (l) =>
            cx >= l.x - 1 &&
            cx <= l.x + l.width + 1 &&
            cy >= l.y - 1 &&
            cy <= l.y + l.height + 1,
        );
        if (matched) {
          run.linkUrl = matched.url;
        }
      }
    }

    // Detect underline & strikethrough vector rules and consume them so they
    // don't masquerade as table borders or dividers.
    const remainingLines: PdfLayoutLine[] = [];
    for (const line of page.lines) {
      if (line.orientation === 'h' && line.thickness <= 2.2) {
        const lineY = (line.y1 + line.y2) / 2;
        const lineX1 = Math.min(line.x1, line.x2);
        const lineX2 = Math.max(line.x1, line.x2);
        const lineLen = Math.max(1, lineX2 - lineX1);

        let matchedUnder = false;
        let matchedStrike = false;
        let coveredLen = 0;

        for (const run of enriched) {
          const ox = Math.min(lineX2, run.x + run.width) - Math.max(lineX1, run.x);
          if (ox <= 0) continue;
          const underDist = lineY - run.baselineY;
          if (underDist >= -0.8 && underDist <= Math.max(4.2, run.fontSize * 0.48)) {
            coveredLen += ox;
            if (ox >= run.width * 0.55) {
              run.underline = true;
              matchedUnder = true;
            }
          } else if (
            lineY >= run.y + run.height * 0.28 &&
            lineY <= run.y + run.height * 0.72
          ) {
            coveredLen += ox;
            if (ox >= run.width * 0.55) {
              run.strike = true;
              matchedStrike = true;
            }
          }
        }

        if ((matchedUnder || matchedStrike) && coveredLen / lineLen >= 0.65) {
          continue;
        }
      }
      remainingLines.push(line);
    }

    const margins = computePageMargins(page, filteredRuns);
    const pageRegion: RegionBox = {
      x: margins.leftPt,
      y: margins.topPt,
      width: Math.max(120, page.width - margins.leftPt - margins.rightPt),
      height: Math.max(120, page.height - margins.topPt - margins.bottomPt),
    };

    if (mode === 'exact') {
      const blocks = buildExactPageBlocks(
        enriched,
        page.width,
        page.height,
        bodyFontSize,
        bodyFontFamily,
      );
      countStats(blocks);
      return {
        pageIndex: page.pageIndex,
        widthPt: page.width,
        heightPt: page.height,
        landscape: page.width > page.height,
        margins: { topPt: 18, rightPt: 18, bottomPt: 18, leftPt: 18 },
        blocks,
        backgroundImage: page.backgroundImage
          ? {
              imageId: `bg_p${page.pageIndex}`,
              mimeType: page.backgroundImage.mimeType,
              bytes: page.backgroundImage.bytes,
            }
          : undefined,
      };
    }

    // Flow mode: detect bordered tables and shaded/bordered code blocks first,
    // then recursively analyze remaining regions.
    const { tables: borderedTables, remainingHLines } = detectBorderedTables(
      enriched,
      page.images,
      remainingLines,
      page.rects,
      pageRegion,
      bodyFontSize,
      bodyFontFamily,
    );

    const consumedRunIds = new Set<number>();
    const consumedImageIds = new Set<string>();
    for (const tbl of borderedTables) {
      for (const id of tbl.consumedRunIds) consumedRunIds.add(id);
      for (const id of tbl.consumedImageIds) consumedImageIds.add(id);
    }

    const unconsumedForCode = enriched.filter((r) => !consumedRunIds.has(r.idx));
    const boxedCodeBlocks = detectBoxedCodeBlocks(
      unconsumedForCode,
      remainingLines,
      page.rects,
      pageRegion,
      page.width,
      page.height,
    );
    for (const cb of boxedCodeBlocks) {
      for (const id of cb.consumedRunIds) consumedRunIds.add(id);
    }

    // Filter out horizontal divider lines that lie inside a detected code box.
    const filteredHLines = remainingHLines.filter(
      (hl) =>
        !boxedCodeBlocks.some(
          (cb) =>
            hl.coord >= cb.rect.y - 2 &&
            hl.coord <= cb.rect.y + cb.rect.height + 2 &&
            hl.start >= cb.rect.x - 4 &&
            hl.end <= cb.rect.x + cb.rect.width + 4,
        ),
    );

    const freeRuns = enriched.filter((r) => !consumedRunIds.has(r.idx));
    const freeImages = page.images.filter((img) => !consumedImageIds.has(img.id));

    const rawBlocks = analyzeRegionBlocks(
      freeRuns,
      freeImages,
      [...borderedTables, ...boxedCodeBlocks],
      filteredHLines,
      page.rects,
      pageRegion,
      bodyFontSize,
      bodyFontFamily,
      0,
    );

    const fitted = calibratePageFit(
      rawBlocks,
      margins,
      page.width,
      page.height,
      bodyFontSize,
    );

    countStats(fitted.blocks);

    return {
      pageIndex: page.pageIndex,
      widthPt: page.width,
      heightPt: page.height,
      landscape: page.width > page.height,
      margins: fitted.margins,
      blocks: fitted.blocks,
    };
  });

  return {
    title,
    defaultFont: bodyFontFamily,
    defaultFontSizePt: bodyFontSize,
    fonts,
    mode,
    pages: docxPages,
    stats: {
      pageCount: docxPages.length,
      tableCount,
      columnGridCount,
      imageCount,
      headingCount,
    },
  };
}

// ─── Fallback Input Converters (pdf.js & Tesseract OCR) ─────────────────────

/**
 * Converts pdf.js `getTextContent()` items into `PdfPageRawLayout` when PDFium
 * extraction is unavailable.
 */
export function pdfjsItemsToRawPage(
  pageIndex: number,
  pageWidth: number,
  pageHeight: number,
  items: readonly PdfjsTextItemLike[],
  styles?: Record<string, { readonly fontFamily?: string }>,
): PdfPageRawLayout {
  const textRuns: PdfLayoutTextRun[] = [];
  for (const item of items) {
    const text = item.str ?? '';
    if (!text.trim()) continue;
    const t = item.transform;
    const a = t?.[0] ?? 12;
    const b = t?.[1] ?? 0;
    const d = t?.[3] ?? 12;
    const tx = t?.[4] ?? 0;
    const ty = t?.[5] ?? 0;
    const fontSize = Math.max(4, Math.hypot(a, b) || Math.abs(d) || Math.abs(item.height ?? 0) || 11);
    const width = Math.max(
      1,
      item.width && item.width > 0 ? item.width : text.length * fontSize * 0.52,
    );
    const height = Math.max(fontSize, Math.abs(item.height ?? 0) || fontSize * 1.15);
    const baselineY = pageHeight - ty;
    const y = Math.max(0, baselineY - height * 0.82);
    const fontName = item.fontName ?? '';
    const styleFamily = styles?.[fontName]?.fontFamily ?? '';
    const fontFamily = familyFromFontName(fontName, styleFamily) || 'Arial';
    const angleDeg = (-Math.atan2(b, a) * 180) / Math.PI;

    textRuns.push({
      text,
      x: tx,
      y,
      width,
      height,
      baselineY,
      fontSize,
      fontFamily,
      fontName,
      bold: isBoldFontName(fontName) || isBoldFontName(styleFamily),
      italic: isItalicFontName(fontName) || isItalicFontName(styleFamily),
      color: { r: 0, g: 0, b: 0, a: 255 },
      angleDeg,
    });
  }

  return {
    pageIndex,
    width: pageWidth,
    height: pageHeight,
    rotation: 0,
    textRuns,
    lines: [],
    rects: [],
    images: [],
    links: [],
  };
}

/**
 * Converts positioned Tesseract OCR word boxes into `PdfPageRawLayout` so even
 * scanned PDF pages get heading, paragraph, alignment, and column reconstruction.
 */
export function ocrWordsToRawPage(
  pageIndex: number,
  pageWidth: number,
  pageHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  words: readonly OcrWord[],
  fallbackText = '',
): PdfPageRawLayout {
  const sx = pageWidth / Math.max(1, canvasWidth);
  const sy = pageHeight / Math.max(1, canvasHeight);
  const textRuns: PdfLayoutTextRun[] = [];

  for (const w of words) {
    const text = (w.text ?? '').trim();
    if (!text) continue;
    const x = w.x0 * sx;
    const y = w.y0 * sy;
    const width = Math.max(1, (w.x1 - w.x0) * sx);
    const height = Math.max(4, (w.y1 - w.y0) * sy);
    const fontSize = Math.max(6, Math.min(72, height * 0.82));
    textRuns.push({
      text,
      x,
      y,
      width,
      height,
      baselineY: y + height * 0.85,
      fontSize,
      fontFamily: 'Calibri',
      fontName: 'Calibri',
      bold: false,
      italic: false,
      color: { r: 0, g: 0, b: 0, a: 255 },
      angleDeg: 0,
    });
  }

  if (textRuns.length === 0 && fallbackText.trim()) {
    const lines = fallbackText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    let cursorY = 54;
    for (const line of lines) {
      textRuns.push({
        text: line,
        x: 54,
        y: cursorY,
        width: Math.min(pageWidth - 108, line.length * 6),
        height: 13,
        baselineY: cursorY + 11,
        fontSize: 11,
        fontFamily: 'Calibri',
        fontName: 'Calibri',
        bold: false,
        italic: false,
        color: { r: 0, g: 0, b: 0, a: 255 },
        angleDeg: 0,
      });
      cursorY += 16;
    }
  }

  return {
    pageIndex,
    width: pageWidth,
    height: pageHeight,
    rotation: 0,
    textRuns,
    lines: [],
    rects: [],
    images: [],
    links: [],
  };
}

/**
 * Converts Tesseract OCR word boxes recognized inside an embedded image into
 * page-positioned `PdfLayoutTextRun` items mapped to the image's exact page
 * coordinates, filtering out low-confidence photo noise and deduplicating
 * against any native PDF text runs already overlapping the image.
 */
export function ocrWordsToImageRuns(
  imageBox: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  canvasWidth: number,
  canvasHeight: number,
  words: readonly OcrWord[],
  fallbackText = '',
  existingRuns: readonly PdfLayoutTextRun[] = [],
  minConfidence = 45,
): PdfLayoutTextRun[] {
  const sx = imageBox.width / Math.max(1, canvasWidth);
  const sy = imageBox.height / Math.max(1, canvasHeight);
  const candidates: PdfLayoutTextRun[] = [];

  const overlapsExistingText = (cx: number, cy: number): boolean =>
    existingRuns.some(
      (r) =>
        cx >= r.x - 1.5 &&
        cx <= r.x + r.width + 1.5 &&
        cy >= r.y - 1.5 &&
        cy <= r.y + r.height + 1.5,
    );

  for (const w of words) {
    const text = (w.text ?? '').trim();
    if (!text) continue;
    if (Number.isFinite(w.confidence) && w.confidence < minConfidence) {
      continue;
    }
    const x = imageBox.x + w.x0 * sx;
    const y = imageBox.y + w.y0 * sy;
    const width = Math.max(1, (w.x1 - w.x0) * sx);
    const height = Math.max(4, (w.y1 - w.y0) * sy);
    if (overlapsExistingText(x + width / 2, y + height / 2)) {
      continue;
    }
    const fontSize = Math.max(6, Math.min(48, height * 0.82));
    candidates.push({
      text,
      x,
      y,
      width,
      height,
      baselineY: y + height * 0.85,
      fontSize,
      fontFamily: 'Calibri',
      fontName: 'Calibri',
      bold: false,
      italic: false,
      color: { r: 0, g: 0, b: 0, a: 255 },
      angleDeg: 0,
    });
  }

  if (candidates.length === 0 && fallbackText.trim()) {
    const lines = fallbackText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const lineStep = Math.max(
      11,
      Math.min(18, imageBox.height / Math.max(1, lines.length + 1)),
    );
    let cursorY = imageBox.y + Math.min(8, lineStep * 0.4);
    for (const line of lines) {
      const cx = imageBox.x + Math.min(imageBox.width / 2, line.length * 3);
      if (!overlapsExistingText(cx, cursorY + 6)) {
        candidates.push({
          text: line,
          x: imageBox.x + 2,
          y: cursorY,
          width: Math.max(12, Math.min(imageBox.width - 4, line.length * 5.8)),
          height: Math.min(13, lineStep * 0.85),
          baselineY: cursorY + Math.min(11, lineStep * 0.72),
          fontSize: Math.max(7.5, Math.min(11, lineStep * 0.72)),
          fontFamily: 'Calibri',
          fontName: 'Calibri',
          bold: false,
          italic: false,
          color: { r: 0, g: 0, b: 0, a: 255 },
          angleDeg: 0,
        });
      }
      cursorY += lineStep;
    }
  }

  // Require at least 3 alphanumeric characters so pure photographs with stray
  // OCR punctuation artifacts remain preserved as images.
  const alphaNumCount = candidates
    .map((r) => r.text.replace(/[^a-zA-Z0-9]/g, '').length)
    .reduce((a, b) => a + b, 0);
  if (alphaNumCount < 3) {
    return [];
  }

  return candidates;
}
