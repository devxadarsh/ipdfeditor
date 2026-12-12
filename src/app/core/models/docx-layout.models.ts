/**
 * Domain models for layout-preserving client-side PDF → Word (.docx) conversion.
 *
 * All raw page coordinates are expressed in top-left display space in PDF points
 * (1 pt = 1/72 inch, origin at top-left, x increasing right, y increasing down).
 */

export type DocxLayoutMode = 'flow' | 'exact';

export interface PdfRgbColor {
  /** 0-255 */
  readonly r: number;
  /** 0-255 */
  readonly g: number;
  /** 0-255 */
  readonly b: number;
  /** 0-255 */
  readonly a: number;
}

export interface PdfLayoutTextRun {
  readonly text: string;
  /** Left edge in display points. */
  readonly x: number;
  /** Top edge in display points. */
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Baseline Y in display points (y + ascent). */
  readonly baselineY: number;
  /** Effective rendered font size in points. */
  readonly fontSize: number;
  readonly fontFamily: string;
  readonly fontName: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline?: boolean;
  readonly strike?: boolean;
  readonly color: PdfRgbColor;
  readonly highlightFill?: string;
  readonly linkUrl?: string;
  /** Text baseline rotation in degrees (0 = horizontal left-to-right). */
  readonly angleDeg: number;
}

export interface PdfLayoutLine {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly thickness: number;
  readonly color: PdfRgbColor;
  readonly orientation: 'h' | 'v';
}

export interface PdfLayoutRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fillColor: PdfRgbColor | null;
  readonly strokeColor: PdfRgbColor | null;
  readonly strokeWidth: number;
}

export interface PdfLayoutImage {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  /** Encoded image bytes (PNG or JPEG). Empty until encoded if raw RGBA was supplied. */
  readonly mimeType: 'image/png' | 'image/jpeg';
  readonly bytes: Uint8Array;
}

/**
 * Unencoded RGBA image payload returned from the PDFium worker when
 * OffscreenCanvas is unavailable, allowing the main thread to encode it.
 */
export interface PdfRawRgbaImage {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly rgba: Uint8ClampedArray;
}

export interface PdfLayoutLink {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly url: string;
}

export interface PdfPageRawLayout {
  readonly pageIndex: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly textRuns: readonly PdfLayoutTextRun[];
  readonly lines: readonly PdfLayoutLine[];
  readonly rects: readonly PdfLayoutRect[];
  readonly images: readonly PdfLayoutImage[];
  readonly links: readonly PdfLayoutLink[];
  /** Optional rendered non-text graphic background for exact layout mode. */
  readonly backgroundImage?: {
    readonly mimeType: 'image/png' | 'image/jpeg';
    readonly bytes: Uint8Array;
    readonly pixelWidth: number;
    readonly pixelHeight: number;
  };
}

/** Worker payload before optional main-thread RGBA encoding. */
export interface PdfWorkerPageLayout extends Omit<PdfPageRawLayout, 'images' | 'backgroundImage'> {
  readonly images: readonly PdfLayoutImage[];
  readonly rawImages: readonly PdfRawRgbaImage[];
  readonly hasVisibleText: boolean;
  readonly textCharCount: number;
  readonly backgroundRgba?: {
    readonly pixelWidth: number;
    readonly pixelHeight: number;
    readonly rgba: Uint8ClampedArray;
  };
  readonly backgroundImage?: {
    readonly mimeType: 'image/png' | 'image/jpeg';
    readonly bytes: Uint8Array;
    readonly pixelWidth: number;
    readonly pixelHeight: number;
  };
}

// ─── Analyzed DOCX Document Model ────────────────────────────────────────────

export type DocxAlignment = 'left' | 'center' | 'right' | 'both';

export interface DocxBorder {
  readonly color: string; // 6-char hex RGB without '#'
  readonly sizePt: number;
  readonly style?: 'single' | 'none';
}

export interface DocxTabStop {
  readonly posPt: number;
  readonly align: 'left' | 'center' | 'right';
}

export interface DocxTextRun {
  readonly kind: 'text';
  readonly text: string;
  readonly fontFamily?: string;
  readonly fontSizePt?: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strike?: boolean;
  /** 6-char uppercase hex RGB without '#'. */
  readonly colorHex?: string;
  /** 6-char uppercase hex RGB shading behind run text. */
  readonly shadingFill?: string;
  readonly linkUrl?: string;
  /** Disables Word spelling/grammar squiggles on code tokens (<w:noProof/>). */
  readonly noProof?: boolean;
}

export interface DocxTabRun {
  readonly kind: 'tab';
}

export interface DocxBreakRun {
  readonly kind: 'break';
}

export type DocxRun = DocxTextRun | DocxTabRun | DocxBreakRun;

/** Optional absolute positioning frame (used in `exact` layout mode). */
export interface DocxFramePosition {
  readonly xPt: number;
  readonly yPt: number;
  readonly widthPt: number;
  readonly heightPt: number;
}

export interface DocxParagraphBlock {
  readonly kind: 'paragraph';
  readonly headingLevel?: 1 | 2 | 3;
  readonly isCode?: boolean;
  readonly alignment: DocxAlignment;
  readonly spaceBeforePt: number;
  readonly spaceAfterPt: number;
  readonly lineHeightPt?: number;
  readonly indentLeftPt: number;
  readonly indentRightPt: number;
  readonly firstLineIndentPt?: number;
  readonly hangingIndentPt?: number;
  readonly tabStops?: readonly DocxTabStop[];
  /** 6-char uppercase hex RGB without '#'. */
  readonly shadingFill?: string;
  readonly bottomBorder?: DocxBorder;
  readonly leftBorder?: DocxBorder;
  readonly frame?: DocxFramePosition;
  /** Exact visual line count measured in the source PDF (used for page-fit calibration). */
  readonly sourceLineCount?: number;
  /** Total horizontal glyph ink width measured across source PDF lines (in points). */
  readonly sourceTextWidthPt?: number;
  /** Original dominant font size in points when sourceTextWidthPt was measured. */
  readonly sourceFontSizePt?: number;
  readonly runs: readonly DocxRun[];
}

export interface DocxCellBorders {
  readonly top?: DocxBorder;
  readonly right?: DocxBorder;
  readonly bottom?: DocxBorder;
  readonly left?: DocxBorder;
}

export interface DocxTableCell {
  readonly colSpan: number;
  readonly vMerge?: 'restart' | 'continue';
  readonly widthPt: number;
  readonly shadingFill?: string;
  readonly vAlign?: 'top' | 'center' | 'bottom';
  readonly paddingPt?: {
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
  };
  readonly borders?: DocxCellBorders;
  readonly blocks: readonly DocxBlock[];
}

export interface DocxTableRow {
  readonly minHeightPt?: number;
  readonly isHeader?: boolean;
  readonly cells: readonly DocxTableCell[];
}

export interface DocxTableBlock {
  readonly kind: 'table';
  /** True for multi-column/side-by-side borderless layout grids. */
  readonly isLayoutGrid: boolean;
  /** True when this 1x1 table represents a shaded/bordered code block container. */
  readonly isCodeBlock?: boolean;
  readonly indentLeftPt: number;
  readonly spaceBeforePt: number;
  readonly spaceAfterPt: number;
  readonly columnWidthsPt: readonly number[];
  readonly rows: readonly DocxTableRow[];
}

export interface DocxImageBlock {
  readonly kind: 'image';
  readonly imageId: string;
  readonly mimeType: 'image/png' | 'image/jpeg';
  readonly bytes: Uint8Array;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly alignment: 'left' | 'center' | 'right';
  readonly indentLeftPt: number;
  readonly spaceBeforePt: number;
  readonly spaceAfterPt: number;
}

export interface DocxDividerBlock {
  readonly kind: 'divider';
  readonly colorHex: string;
  readonly sizePt: number;
  readonly indentLeftPt: number;
  readonly indentRightPt: number;
  readonly spaceBeforePt: number;
  readonly spaceAfterPt: number;
}

export type DocxBlock =
  | DocxParagraphBlock
  | DocxTableBlock
  | DocxImageBlock
  | DocxDividerBlock;

export interface DocxPageMargins {
  readonly topPt: number;
  readonly rightPt: number;
  readonly bottomPt: number;
  readonly leftPt: number;
}

export interface DocxPageModel {
  readonly pageIndex: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly landscape: boolean;
  readonly margins: DocxPageMargins;
  readonly blocks: readonly DocxBlock[];
  /** Anchored full-page non-text background (used in `exact` layout mode). */
  readonly backgroundImage?: {
    readonly imageId: string;
    readonly mimeType: 'image/png' | 'image/jpeg';
    readonly bytes: Uint8Array;
  };
}

export interface DocxDocumentModel {
  readonly title: string;
  readonly defaultFont: string;
  readonly defaultFontSizePt: number;
  /** Distinct font families preserved across the document, ordered by usage. */
  readonly fonts: readonly string[];
  readonly mode: DocxLayoutMode;
  readonly pages: readonly DocxPageModel[];
  readonly stats: {
    readonly pageCount: number;
    readonly tableCount: number;
    readonly columnGridCount: number;
    readonly imageCount: number;
    readonly headingCount: number;
  };
}

/** Comlink API exposed by `pdfium-layout.worker.ts`. */
export interface PdfLayoutWorkerApi {
  open(bytes: ArrayBuffer, wasmUrl: string): Promise<{ pageCount: number }>;
  extractPage(
    pageIndex: number,
    options?: {
      readonly includeImages?: boolean;
      readonly includeNonTextBackground?: boolean;
      readonly backgroundScale?: number;
    },
  ): Promise<PdfWorkerPageLayout>;
  renderPageRgba(
    pageIndex: number,
    scale: number,
  ): Promise<{
    readonly width: number;
    readonly height: number;
    readonly rgba: Uint8ClampedArray;
  }>;
  close(): void;
}
