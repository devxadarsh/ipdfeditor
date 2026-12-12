// Client-side Microsoft Word (.docx) OpenXML generator
// Operates 100% locally in the browser with zero server dependencies.

import { zipSync, type Zippable } from 'fflate';
import type {
  DocxBlock,
  DocxBorder,
  DocxDividerBlock,
  DocxDocumentModel,
  DocxImageBlock,
  DocxPageMargins,
  DocxPageModel,
  DocxParagraphBlock,
  DocxRun,
  DocxTableBlock,
  DocxTextRun,
} from '../models/docx-layout.models';

const TWIPS_PER_PT = 20;
const EMU_PER_PT = 12700;

function sanitizeXml(str: string): string {
  // Remove characters illegal in XML 1.0 (control chars except tab/LF/CR, plus FFFE/FFFF).
  return str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '');
}

function escapeXml(str: string): string {
  return sanitizeXml(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function ptToTwips(pt: number): number {
  if (!Number.isFinite(pt)) return 0;
  return Math.max(0, Math.round(pt * TWIPS_PER_PT));
}

function ptToHalfPts(pt: number): number {
  if (!Number.isFinite(pt)) return 22;
  return Math.max(8, Math.min(288, Math.round(pt * 2)));
}

function ptToBorderEighths(pt: number): number {
  if (!Number.isFinite(pt) || pt <= 0) return 4;
  return Math.max(2, Math.min(96, Math.round(pt * 8)));
}

function ptToEmu(pt: number): number {
  if (!Number.isFinite(pt)) return EMU_PER_PT;
  return Math.max(EMU_PER_PT, Math.round(pt * EMU_PER_PT));
}

function validHex(hex: string | undefined, fallback = '000000'): string {
  if (!hex) return fallback;
  const cleaned = hex.replace(/^#/, '').trim().toUpperCase();
  return /^[0-9A-F]{6}$/.test(cleaned) ? cleaned : fallback;
}

// ─── Relationship & Media Registry ──────────────────────────────────────────

interface MediaAsset {
  readonly rId: string;
  readonly target: string; // e.g. "media/image1.png"
  readonly path: string; // e.g. "word/media/image1.png"
  readonly ext: 'png' | 'jpeg';
  readonly bytes: Uint8Array;
}

interface HyperlinkRel {
  readonly rId: string;
  readonly url: string;
}

class DocxBuildContext {
  private nextRelNum = 4; // rId1 = styles.xml, rId2 = settings.xml, rId3 = fontTable.xml
  private nextDrawingId = 1;
  private nextImageNum = 1;
  readonly defaultFont: string;
  readonly defaultSizePt: number;
  readonly usedFonts = new Set<string>();
  readonly media: MediaAsset[] = [];
  readonly hyperlinks: HyperlinkRel[] = [];
  private readonly hyperlinkMap = new Map<string, string>();
  private readonly imageMap = new Map<string, MediaAsset>();
  hasPng = false;
  hasJpeg = false;

  constructor(
    defaultFont: string,
    defaultSizePt = 11,
    initialFonts: readonly string[] = [],
  ) {
    this.defaultFont = defaultFont || 'Calibri';
    this.defaultSizePt = defaultSizePt || 11;
    this.usedFonts.add(this.defaultFont);
    for (const f of initialFonts) {
      if (f.trim()) this.usedFonts.add(f.trim());
    }
  }

  registerFont(fontFamily: string | undefined): string {
    const resolved = (fontFamily || this.defaultFont).trim() || this.defaultFont;
    this.usedFonts.add(resolved);
    return resolved;
  }

  nextDocPrId(): number {
    return this.nextDrawingId++;
  }

  registerImage(
    imageId: string,
    mimeType: 'image/png' | 'image/jpeg',
    bytes: Uint8Array,
  ): MediaAsset {
    const existing = this.imageMap.get(imageId);
    if (existing) return existing;
    const ext: 'png' | 'jpeg' = mimeType === 'image/jpeg' ? 'jpeg' : 'png';
    if (ext === 'png') this.hasPng = true;
    else this.hasJpeg = true;
    const idx = this.nextImageNum++;
    const fileExt = ext === 'jpeg' ? 'jpg' : 'png';
    const rId = `rId${this.nextRelNum++}`;
    const target = `media/image${idx}.${fileExt}`;
    const asset: MediaAsset = {
      rId,
      target,
      path: `word/${target}`,
      ext,
      bytes,
    };
    this.media.push(asset);
    this.imageMap.set(imageId, asset);
    return asset;
  }

  registerHyperlink(url: string): string {
    const clean = sanitizeXml(url).trim();
    const existing = this.hyperlinkMap.get(clean);
    if (existing) return existing;
    const rId = `rId${this.nextRelNum++}`;
    this.hyperlinks.push({ rId, url: clean });
    this.hyperlinkMap.set(clean, rId);
    return rId;
  }
}

// ─── XML Fragment Builders ──────────────────────────────────────────────────

function borderTagXml(side: 'top' | 'left' | 'bottom' | 'right', border?: DocxBorder): string {
  if (!border || border.style === 'none' || border.sizePt <= 0) {
    return `<w:${side} w:val="none" w:sz="0" w:space="0" w:color="auto"/>`;
  }
  const sz = ptToBorderEighths(border.sizePt);
  const color = validHex(border.color, '9CA3AF');
  return `<w:${side} w:val="single" w:sz="${sz}" w:space="0" w:color="${color}"/>`;
}

function textRunXml(run: DocxTextRun, ctx: DocxBuildContext): string {
  const rPrParts: string[] = [];
  if (run.linkUrl) {
    rPrParts.push('<w:rStyle w:val="Hyperlink"/>');
  }
  // Always emit explicit rFonts on every run so Word/LibreOffice/Pages preserve
  // each run's exact font family even inside Headings or multi-font paragraphs.
  const font = escapeXml(ctx.registerFont(run.fontFamily));
  rPrParts.push(
    `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>`,
  );
  if (run.bold) {
    rPrParts.push('<w:b/><w:bCs/>');
  }
  if (run.italic) {
    rPrParts.push('<w:i/><w:iCs/>');
  }
  if (run.strike) {
    rPrParts.push('<w:strike/>');
  }
  if (run.noProof) {
    rPrParts.push('<w:noProof/>');
  }
  if (run.colorHex) {
    rPrParts.push(`<w:color w:val="${validHex(run.colorHex)}"/>`);
  } else if (run.linkUrl) {
    rPrParts.push('<w:color w:val="1D4ED8"/>');
  }
  if (run.fontSizePt !== undefined) {
    const hp = ptToHalfPts(run.fontSizePt);
    rPrParts.push(`<w:sz w:val="${hp}"/><w:szCs w:val="${hp}"/>`);
  }
  if (run.underline) {
    rPrParts.push('<w:u w:val="single"/>');
  }
  if (run.shadingFill) {
    rPrParts.push(
      `<w:shd w:val="clear" w:color="auto" w:fill="${validHex(run.shadingFill)}"/>`,
    );
  }

  const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join('')}</w:rPr>` : '';
  return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(run.text)}</w:t></w:r>`;
}

function runsToXml(runs: readonly DocxRun[], ctx: DocxBuildContext): string {
  const parts: string[] = [];
  let i = 0;

  while (i < runs.length) {
    const run = runs[i];
    if (run.kind === 'tab') {
      parts.push('<w:r><w:tab/></w:r>');
      i++;
      continue;
    }
    if (run.kind === 'break') {
      parts.push('<w:r><w:br/></w:r>');
      i++;
      continue;
    }
    if (run.linkUrl) {
      const url = run.linkUrl;
      const rId = ctx.registerHyperlink(url);
      const group: string[] = [];
      while (i < runs.length) {
        const cur = runs[i];
        if (cur.kind === 'text' && cur.linkUrl === url) {
          group.push(textRunXml(cur, ctx));
          i++;
        } else {
          break;
        }
      }
      parts.push(`<w:hyperlink r:id="${rId}">${group.join('')}</w:hyperlink>`);
      continue;
    }
    parts.push(textRunXml(run, ctx));
    i++;
  }

  return parts.join('');
}

interface BlockXmlOptions {
  readonly pageBreakBefore?: boolean;
  readonly sectPrXml?: string;
}

function paragraphBlockXml(
  block: DocxParagraphBlock,
  ctx: DocxBuildContext,
  options?: BlockXmlOptions,
): string {
  // Strict OOXML <w:pPr> child order:
  // pStyle, keepNext, pageBreakBefore, framePr, pBdr, shd, tabs, spacing, ind, jc, rPr, sectPr
  const pPr: string[] = [];

  if (block.headingLevel) {
    pPr.push(`<w:pStyle w:val="Heading${block.headingLevel}"/>`);
  }

  if (options?.pageBreakBefore) {
    pPr.push('<w:pageBreakBefore/>');
  }

  if (block.frame) {
    const f = block.frame;
    pPr.push(
      `<w:framePr w:w="${ptToTwips(f.widthPt)}" w:h="${ptToTwips(f.heightPt)}" w:hRule="atLeast" w:hSpace="0" w:vSpace="0" w:wrap="none" w:hAnchor="page" w:vAnchor="page" w:x="${ptToTwips(f.xPt)}" w:y="${ptToTwips(f.yPt)}"/>`,
    );
  }

  if (block.bottomBorder || block.leftBorder) {
    const bdrParts: string[] = [];
    if (block.leftBorder) {
      bdrParts.push(
        `<w:left w:val="single" w:sz="${ptToBorderEighths(block.leftBorder.sizePt)}" w:space="6" w:color="${validHex(block.leftBorder.color, '2563EB')}"/>`,
      );
    }
    if (block.bottomBorder) {
      bdrParts.push(
        `<w:bottom w:val="single" w:sz="${ptToBorderEighths(block.bottomBorder.sizePt)}" w:space="2" w:color="${validHex(block.bottomBorder.color, '9CA3AF')}"/>`,
      );
    }
    pPr.push(`<w:pBdr>${bdrParts.join('')}</w:pBdr>`);
  }

  if (block.shadingFill) {
    pPr.push(
      `<w:shd w:val="clear" w:color="auto" w:fill="${validHex(block.shadingFill)}"/>`,
    );
  }

  if (block.tabStops && block.tabStops.length > 0) {
    const tabsXml = block.tabStops
      .map(
        (tab) =>
          `<w:tab w:val="${tab.align}" w:pos="${ptToTwips(tab.posPt)}"/>`,
      )
      .join('');
    pPr.push(`<w:tabs>${tabsXml}</w:tabs>`);
  }

  let maxRunSize = 0;
  let markFontRaw: string | undefined;
  for (const r of block.runs) {
    if (r.kind === 'text') {
      if (!markFontRaw && r.fontFamily) {
        markFontRaw = r.fontFamily;
      }
      if (r.fontSizePt && r.fontSizePt > maxRunSize) {
        maxRunSize = r.fontSizePt;
      }
    }
  }
  const effectiveMarkSizePt = maxRunSize || ctx.defaultSizePt;
  const markFont = escapeXml(ctx.registerFont(markFontRaw));
  const markHp = ptToHalfPts(effectiveMarkSizePt);

  const spacingAttrs = [
    `w:before="${ptToTwips(block.spaceBeforePt)}"`,
    `w:after="${ptToTwips(block.spaceAfterPt)}"`,
  ];
  if (block.lineHeightPt !== undefined && block.lineHeightPt >= 6) {
    const safeLinePt = Math.max(effectiveMarkSizePt * 1.05, block.lineHeightPt);
    spacingAttrs.push(
      `w:line="${ptToTwips(safeLinePt)}"`,
      `w:lineRule="exact"`,
    );
  }
  pPr.push(`<w:spacing ${spacingAttrs.join(' ')}/>`);

  const indAttrs: string[] = [];
  if (block.indentLeftPt > 0) {
    indAttrs.push(`w:left="${ptToTwips(block.indentLeftPt)}"`);
  }
  if (block.indentRightPt > 0) {
    indAttrs.push(`w:right="${ptToTwips(block.indentRightPt)}"`);
  }
  if (block.hangingIndentPt && block.hangingIndentPt > 0) {
    indAttrs.push(`w:hanging="${ptToTwips(block.hangingIndentPt)}"`);
  } else if (block.firstLineIndentPt && block.firstLineIndentPt > 0) {
    indAttrs.push(`w:firstLine="${ptToTwips(block.firstLineIndentPt)}"`);
  }
  if (indAttrs.length > 0) {
    pPr.push(`<w:ind ${indAttrs.join(' ')}/>`);
  }

  if (block.alignment !== 'left') {
    pPr.push(`<w:jc w:val="${block.alignment}"/>`);
  }

  // Size the paragraph mark (¶) explicitly to match the paragraph's own runs so
  // Word and Apple Pages never inflate 8-10pt code lines, blank code lines, table
  // cells, or headings with a taller default Normal/Heading paragraph-mark box.
  pPr.push(
    `<w:rPr><w:rFonts w:ascii="${markFont}" w:hAnsi="${markFont}" w:eastAsia="${markFont}" w:cs="${markFont}"/><w:sz w:val="${markHp}"/><w:szCs w:val="${markHp}"/></w:rPr>`,
  );

  if (!block.frame && options?.sectPrXml) {
    pPr.push(options.sectPrXml);
  }

  const pPrXml = pPr.length > 0 ? `<w:pPr>${pPr.join('')}</w:pPr>` : '';
  const runsXml = runsToXml(block.runs, ctx);
  return `<w:p>${pPrXml}${runsXml}</w:p>`;
}

function dividerBlockXml(
  block: DocxDividerBlock,
  options?: BlockXmlOptions,
): string {
  const pPr: string[] = [];
  if (options?.pageBreakBefore) {
    pPr.push('<w:pageBreakBefore/>');
  }
  pPr.push(
    `<w:pBdr><w:bottom w:val="single" w:sz="${ptToBorderEighths(block.sizePt)}" w:space="1" w:color="${validHex(block.colorHex, 'D1D5DB')}"/></w:pBdr>`,
  );
  pPr.push(
    `<w:spacing w:before="${ptToTwips(block.spaceBeforePt)}" w:after="${ptToTwips(block.spaceAfterPt)}" w:line="40" w:lineRule="exact"/>`,
  );
  if (block.indentLeftPt > 0 || block.indentRightPt > 0) {
    const ind: string[] = [];
    if (block.indentLeftPt > 0) ind.push(`w:left="${ptToTwips(block.indentLeftPt)}"`);
    if (block.indentRightPt > 0) ind.push(`w:right="${ptToTwips(block.indentRightPt)}"`);
    pPr.push(`<w:ind ${ind.join(' ')}/>`);
  }
  pPr.push('<w:rPr><w:sz w:val="4"/><w:szCs w:val="4"/></w:rPr>');
  if (options?.sectPrXml) {
    pPr.push(options.sectPrXml);
  }
  return `<w:p><w:pPr>${pPr.join('')}</w:pPr></w:p>`;
}

function inlineImageDrawingXml(
  rId: string,
  docPrId: number,
  name: string,
  widthPt: number,
  heightPt: number,
): string {
  const cx = ptToEmu(widthPt);
  const cy = ptToEmu(heightPt);
  const safeName = escapeXml(name);
  return `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${docPrId}" name="${safeName}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${safeName}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
}

function anchoredBackgroundDrawingXml(
  rId: string,
  docPrId: number,
  name: string,
  widthPt: number,
  heightPt: number,
): string {
  const cx = ptToEmu(widthPt);
  const cy = ptToEmu(heightPt);
  const safeName = escapeXml(name);
  return `<w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${docPrId}" name="${safeName}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${safeName}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing>`;
}

function imageBlockXml(
  block: DocxImageBlock,
  ctx: DocxBuildContext,
  options?: BlockXmlOptions,
): string {
  const asset = ctx.registerImage(block.imageId, block.mimeType, block.bytes);
  const docPrId = ctx.nextDocPrId();
  const drawing = inlineImageDrawingXml(
    asset.rId,
    docPrId,
    `Image ${docPrId}`,
    block.widthPt,
    block.heightPt,
  );
  const pPr: string[] = [];
  if (options?.pageBreakBefore) {
    pPr.push('<w:pageBreakBefore/>');
  }
  pPr.push(
    `<w:spacing w:before="${ptToTwips(block.spaceBeforePt)}" w:after="${ptToTwips(block.spaceAfterPt)}"/>`,
  );
  if (block.alignment === 'left' && block.indentLeftPt > 0) {
    pPr.push(`<w:ind w:left="${ptToTwips(block.indentLeftPt)}"/>`);
  }
  if (block.alignment !== 'left') {
    pPr.push(`<w:jc w:val="${block.alignment}"/>`);
  }
  pPr.push('<w:rPr><w:sz w:val="4"/><w:szCs w:val="4"/></w:rPr>');
  if (options?.sectPrXml) {
    pPr.push(options.sectPrXml);
  }
  return `<w:p><w:pPr>${pPr.join('')}</w:pPr><w:r>${drawing}</w:r></w:p>`;
}

/**
 * Folds any `spaceBeforePt` of a `DocxTableBlock` onto the immediately preceding
 * non-table block's `spaceAfterPt` so we never have to insert an extra empty
 * spacer `<w:p>` above a table (which Apple Pages / Google Docs inflate to a
 * full ~12pt blank line).
 */
function foldTableSpacingIntoNeighbors(blocks: readonly DocxBlock[]): DocxBlock[] {
  if (blocks.length <= 1) return [...blocks];
  const out: DocxBlock[] = blocks.map((b) => ({ ...b }));
  for (let i = 1; i < out.length; i++) {
    const cur = out[i];
    const prev = out[i - 1];
    if (cur.kind === 'table' && cur.spaceBeforePt > 0 && prev.kind !== 'table') {
      out[i - 1] = {
        ...prev,
        spaceAfterPt: prev.spaceAfterPt + cur.spaceBeforePt,
      };
      out[i] = {
        ...cur,
        spaceBeforePt: 0,
      };
    }
  }
  return out;
}
function tableBlockXml(
  block: DocxTableBlock,
  ctx: DocxBuildContext,
  options?: { readonly pageBreakBefore?: boolean },
): string {
  const colTwips = block.columnWidthsPt.map((w) => Math.max(240, ptToTwips(w)));
  const totalTwips = colTwips.reduce((a, b) => a + b, 0);

  const tblPr: string[] = [
    `<w:tblW w:w="${totalTwips}" w:type="dxa"/>`,
  ];
  if (block.indentLeftPt > 0) {
    tblPr.push(`<w:tblInd w:w="${ptToTwips(block.indentLeftPt)}" w:type="dxa"/>`);
  }
  // Default table borders to none; cell-level <w:tcBorders> specify actual borders.
  tblPr.push(
    '<w:tblBorders>' +
      '<w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>' +
      '<w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>' +
      '<w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>' +
      '<w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>' +
      '<w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>' +
      '<w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>' +
    '</w:tblBorders>',
  );
  tblPr.push('<w:tblLayout w:type="fixed"/>');
  tblPr.push(
    '<w:tblCellMar>' +
      '<w:top w:w="20" w:type="dxa"/>' +
      '<w:left w:w="60" w:type="dxa"/>' +
      '<w:bottom w:w="20" w:type="dxa"/>' +
      '<w:right w:w="60" w:type="dxa"/>' +
    '</w:tblCellMar>',
  );

  const gridCols = colTwips.map((w) => `<w:gridCol w:w="${w}"/>`).join('');

  let breakPropagated = false;

  const rowsXml = block.rows
    .map((row, rowIdx) => {
      const trPrParts: string[] = [];
      if (row.minHeightPt && row.minHeightPt > 0) {
        trPrParts.push(
          `<w:trHeight w:val="${ptToTwips(row.minHeightPt)}" w:hRule="atLeast"/>`,
        );
      }
      if (row.isHeader && !block.isLayoutGrid && !block.isCodeBlock) {
        trPrParts.push('<w:tblHeader/>');
      }
      const trPr = trPrParts.length > 0 ? `<w:trPr>${trPrParts.join('')}</w:trPr>` : '';

      const cellsXml = row.cells
        .map((cell, cellIdx) => {
          // Strict OOXML <w:tcPr> order: tcW, gridSpan, vMerge, tcBorders, shd, tcMar, vAlign
          const tcPr: string[] = [
            `<w:tcW w:w="${Math.max(240, ptToTwips(cell.widthPt))}" w:type="dxa"/>`,
          ];
          if (cell.colSpan > 1) {
            tcPr.push(`<w:gridSpan w:val="${cell.colSpan}"/>`);
          }
          if (cell.vMerge === 'restart') {
            tcPr.push('<w:vMerge w:val="restart"/>');
          } else if (cell.vMerge === 'continue') {
            tcPr.push('<w:vMerge/>');
          }
          if (cell.borders) {
            tcPr.push(
              '<w:tcBorders>' +
                borderTagXml('top', cell.borders.top) +
                borderTagXml('left', cell.borders.left) +
                borderTagXml('bottom', cell.borders.bottom) +
                borderTagXml('right', cell.borders.right) +
              '</w:tcBorders>',
            );
          }
          if (cell.shadingFill) {
            tcPr.push(
              `<w:shd w:val="clear" w:color="auto" w:fill="${validHex(cell.shadingFill)}"/>`,
            );
          }
          if (cell.paddingPt) {
            tcPr.push(
              '<w:tcMar>' +
                `<w:top w:w="${ptToTwips(cell.paddingPt.top)}" w:type="dxa"/>` +
                `<w:left w:w="${ptToTwips(cell.paddingPt.left)}" w:type="dxa"/>` +
                `<w:bottom w:w="${ptToTwips(cell.paddingPt.bottom)}" w:type="dxa"/>` +
                `<w:right w:w="${ptToTwips(cell.paddingPt.right)}" w:type="dxa"/>` +
              '</w:tcMar>',
            );
          }
          if (cell.vAlign) {
            tcPr.push(`<w:vAlign w:val="${cell.vAlign}"/>`);
          }

          const normalizedInner = foldTableSpacingIntoNeighbors(cell.blocks);
          const shouldBreakInFirstCell =
            Boolean(options?.pageBreakBefore) &&
            !breakPropagated &&
            rowIdx === 0 &&
            cellIdx === 0;

          let innerXml = normalizedInner
            .map((inner, innerIdx) => {
              if (shouldBreakInFirstCell && innerIdx === 0) {
                breakPropagated = true;
                return blockXml(inner, ctx, { pageBreakBefore: true });
              }
              return blockXml(inner, ctx);
            })
            .join('');
          const lastInner = normalizedInner[normalizedInner.length - 1];
          // Word requires every <w:tc> to end with a <w:p> element.
          if (!lastInner || lastInner.kind === 'table') {
            const breakAttr =
              shouldBreakInFirstCell && !breakPropagated
                ? '<w:pageBreakBefore/>'
                : '';
            if (breakAttr) breakPropagated = true;
            innerXml += `<w:p><w:pPr>${breakAttr}<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:pPr></w:p>`;
          }

          return `<w:tc><w:tcPr>${tcPr.join('')}</w:tcPr>${innerXml}</w:tc>`;
        })
        .join('');

      return `<w:tr>${trPr}${cellsXml}</w:tr>`;
    })
    .join('');

  const prefixParts: string[] = [];
  if (options?.pageBreakBefore && !breakPropagated) {
    prefixParts.push(
      '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>',
    );
  } else if (block.spaceBeforePt > 1) {
    // Only reached when a table immediately follows another table with no
    // paragraph between them.
    prefixParts.push(
      `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="${ptToTwips(block.spaceBeforePt)}" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:pPr></w:p>`,
    );
  }

  return (
    prefixParts.join('') +
    `<w:tbl><w:tblPr>${tblPr.join('')}</w:tblPr><w:tblGrid>${gridCols}</w:tblGrid>${rowsXml}</w:tbl>`
  );
}

function canEmbedSectPrInBlock(block: DocxBlock | undefined): boolean {
  if (!block) return false;
  if (block.kind === 'image' || block.kind === 'divider') return true;
  if (block.kind === 'paragraph') return !block.frame;
  return false;
}

function blockXml(
  block: DocxBlock,
  ctx: DocxBuildContext,
  options?: BlockXmlOptions,
): string {
  switch (block.kind) {
    case 'paragraph':
      return paragraphBlockXml(block, ctx, options);
    case 'table':
      return tableBlockXml(block, ctx, options);
    case 'image':
      return imageBlockXml(block, ctx, options);
    case 'divider':
      return dividerBlockXml(block, options);
  }
}

/**
 * Computes the OOXML `<w:pgMar w:bottom>` guard margin in points.
 *
 * Because every PDF page already breaks explicitly via `<w:pageBreakBefore/>`
 * or `<w:sectPr>`, `w:bottom` does not position top-aligned text (visual bottom
 * whitespace comes from `calibratePageFit` matching the PDF's content span).
 * Keeping `w:bottom` as a non-intrusive bottom guard (`<= 12pt`, or `<= 8pt`
 * when a trailing table paragraph is needed) gives Word and Apple Pages maximum
 * slack below `maxY` so minor font/rendering variance never triggers a soft
 * page break onto an extra overflow page.
 */
function effectiveDocxBottomMarginPt(
  margins: DocxPageMargins,
  endsWithTable = false,
): number {
  const cap = endsWithTable ? 8 : 12;
  return Math.max(6, Math.min(margins.bottomPt, cap));
}

function sectPrXml(
  widthPt: number,
  heightPt: number,
  margins: DocxPageMargins,
  endsWithTable = false,
): string {
  const w = Math.max(2880, ptToTwips(widthPt));
  const h = Math.max(2880, ptToTwips(heightPt));
  const topTwips = ptToTwips(margins.topPt);
  const bottomTwips = ptToTwips(
    effectiveDocxBottomMarginPt(margins, endsWithTable),
  );
  const headerTwips = Math.min(360, Math.floor(topTwips / 2));
  const orientAttr = widthPt > heightPt ? ' w:orient="landscape"' : '';
  return (
    '<w:sectPr>' +
      `<w:pgSz w:w="${w}" w:h="${h}"${orientAttr}/>` +
      `<w:pgMar w:top="${topTwips}" w:right="${ptToTwips(margins.rightPt)}" w:bottom="${bottomTwips}" w:left="${ptToTwips(margins.leftPt)}" w:header="${headerTwips}" w:footer="0" w:gutter="0"/>` +
    '</w:sectPr>'
  );
}

function samePageSetup(a: DocxPageModel, b: DocxPageModel): boolean {
  const aEndsTable = a.blocks[a.blocks.length - 1]?.kind === 'table';
  const bEndsTable = b.blocks[b.blocks.length - 1]?.kind === 'table';
  return (
    Math.abs(a.widthPt - b.widthPt) <= 2 &&
    Math.abs(a.heightPt - b.heightPt) <= 2 &&
    Math.abs(a.margins.topPt - b.margins.topPt) <= 3 &&
    Math.abs(a.margins.rightPt - b.margins.rightPt) <= 3 &&
    Math.abs(
      effectiveDocxBottomMarginPt(a.margins, aEndsTable) -
        effectiveDocxBottomMarginPt(b.margins, bEndsTable),
    ) <= 3 &&
    Math.abs(a.margins.leftPt - b.margins.leftPt) <= 3
  );
}

// ─── Supporting OOXML Parts ─────────────────────────────────────────────────

function buildStylesXml(defaultFont: string, defaultSizePt: number): string {
  const font = escapeXml(defaultFont || 'Calibri');
  const hp = ptToHalfPts(defaultSizePt || 11);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>
        <w:sz w:val="${hp}"/>
        <w:szCs w:val="${hp}"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:widowControl w:val="0"/>
        <w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="${Math.min(72, Math.round(hp * 1.6))}"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:outlineLvl w:val="1"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="${Math.min(60, Math.round(hp * 1.35))}"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:outlineLvl w:val="2"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="${Math.min(48, Math.round(hp * 1.15))}"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="Hyperlink">
    <w:name w:val="Hyperlink"/>
    <w:rPr><w:color w:val="1D4ED8"/><w:u w:val="single"/></w:rPr>
  </w:style>
  <w:style w:type="table" w:default="1" w:styleId="TableNormal">
    <w:name w:val="Normal Table"/>
    <w:semiHidden/>
    <w:unhideWhenUsed/>
  </w:style>
</w:styles>`;
}

function classifyFontFamilyHint(fontName: string): {
  readonly family: 'roman' | 'modern' | 'swiss';
  readonly pitch: 'fixed' | 'variable';
} {
  if (/mono|courier|consolas|menlo|monaco|code/i.test(fontName)) {
    return { family: 'modern', pitch: 'fixed' };
  }
  if (/serif|times|georgia|garamond|cambria|caladea|palatino|antiqua|bookman|playfair|merriweather|baskerville/i.test(fontName)) {
    return { family: 'roman', pitch: 'variable' };
  }
  return { family: 'swiss', pitch: 'variable' };
}

function buildFontTableXml(fonts: ReadonlySet<string>): string {
  const entries = [...fonts].map((fontName) => {
    const { family, pitch } = classifyFontFamilyHint(fontName);
    return `  <w:font w:name="${escapeXml(fontName)}">
    <w:charset w:val="00"/>
    <w:family w:val="${family}"/>
    <w:pitch w:val="${pitch}"/>
  </w:font>`;
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
${entries.join('\n')}
</w:fonts>`;
}

function buildSettingsXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:zoom w:percent="100"/>
  <w:defaultTabStop w:val="720"/>
  <w:compat>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
  </w:compat>
</w:settings>`;
}

function buildCorePropsXml(title: string): string {
  const now = new Date().toISOString();
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(title)}</dc:title>
  <dc:creator>iPDFEditor</dc:creator>
  <dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>
</cp:coreProperties>`;
}

function buildAppPropsXml(pageCount: number): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>iPDFEditor</Application>
  <Pages>${Math.max(1, pageCount)}</Pages>
</Properties>`;
}

// ─── Public Structured DOCX Builder ─────────────────────────────────────────

export function buildStructuredDocxBytes(doc: DocxDocumentModel): Uint8Array {
  const ctx = new DocxBuildContext(
    doc.defaultFont,
    doc.defaultFontSizePt,
    doc.fonts,
  );
  const encoder = new TextEncoder();
  const bodyParts: string[] = [];

  const pages: readonly DocxPageModel[] =
    doc.pages.length > 0
      ? doc.pages
      : [
          {
            pageIndex: 0,
            widthPt: 612,
            heightPt: 792,
            landscape: false,
            margins: { topPt: 54, rightPt: 54, bottomPt: 54, leftPt: 54 },
            blocks: [],
          },
        ];

  for (let pi = 0; pi < pages.length; pi++) {
    const page = pages[pi];
    const prevPage = pi > 0 ? pages[pi - 1] : null;
    const nextPage = pi + 1 < pages.length ? pages[pi + 1] : null;
    const needsSameSectBreak = prevPage !== null && samePageSetup(prevPage, page);
    const needsMidSectPr = nextPage !== null && !samePageSetup(page, nextPage);
    const endsWithTable = page.blocks[page.blocks.length - 1]?.kind === 'table';
    const midSectPr = needsMidSectPr
      ? sectPrXml(page.widthPt, page.heightPt, page.margins, endsWithTable)
      : undefined;

    // Optional behind-document background graphic (used in `exact` layout mode).
    let bgEmitted = false;
    let midSectEmitted = false;
    if (page.backgroundImage) {
      const asset = ctx.registerImage(
        page.backgroundImage.imageId,
        page.backgroundImage.mimeType,
        page.backgroundImage.bytes,
      );
      const docPrId = ctx.nextDocPrId();
      const drawing = anchoredBackgroundDrawingXml(
        asset.rId,
        docPrId,
        `Page ${pi + 1} Background`,
        page.widthPt,
        page.heightPt,
      );
      const breakTag = needsSameSectBreak ? '<w:pageBreakBefore/>' : '';
      const sectOnBg = page.blocks.length === 0 && midSectPr ? midSectPr : '';
      if (sectOnBg) midSectEmitted = true;
      bodyParts.push(
        `<w:p><w:pPr>${breakTag}<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr>${sectOnBg}</w:pPr><w:r>${drawing}</w:r></w:p>`,
      );
      bgEmitted = true;
    }

    if (page.blocks.length === 0) {
      if (!bgEmitted) {
        const breakTag = needsSameSectBreak ? '<w:pageBreakBefore/>' : '';
        const sectTag = midSectPr ?? '';
        if (sectTag) midSectEmitted = true;
        bodyParts.push(
          `<w:p><w:pPr>${breakTag}<w:rPr><w:sz w:val="4"/><w:szCs w:val="4"/></w:rPr>${sectTag}</w:pPr></w:p>`,
        );
      }
    } else {
      const normalizedPageBlocks = foldTableSpacingIntoNeighbors(page.blocks);
      const lastIdx = normalizedPageBlocks.length - 1;
      normalizedPageBlocks.forEach((block, bi) => {
        const applyBreak = bi === 0 && needsSameSectBreak && !bgEmitted;
        const embedSect =
          bi === lastIdx && midSectPr && canEmbedSectPrInBlock(block)
            ? midSectPr
            : undefined;
        if (embedSect) midSectEmitted = true;
        bodyParts.push(
          blockXml(block, ctx, {
            pageBreakBefore: applyBreak,
            sectPrXml: embedSect,
          }),
        );
      });
    }

    // Emit a trailing minimal paragraph ONLY when a mid-document section break
    // could not be embedded into the page's final <w:p> (e.g. page ended with a
    // <w:tbl> or exact-mode frame), or after a document-ending table.
    if (midSectPr && !midSectEmitted) {
      bodyParts.push(
        `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr>${midSectPr}</w:pPr></w:p>`,
      );
    } else if (!nextPage && endsWithTable) {
      bodyParts.push(
        '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:pPr></w:p>',
      );
    }
  }

  const lastPage = pages[pages.length - 1];
  const lastEndsWithTable =
    lastPage.blocks[lastPage.blocks.length - 1]?.kind === 'table';
  const finalSectPr = sectPrXml(
    lastPage.widthPt,
    lastPage.heightPt,
    lastPage.margins,
    lastEndsWithTable,
  );

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    ${bodyParts.join('\n    ')}
    ${finalSectPr}
  </w:body>
</w:document>`;

  const imageDefaults: string[] = [];
  if (ctx.hasPng) {
    imageDefaults.push('  <Default Extension="png" ContentType="image/png"/>');
  }
  if (ctx.hasJpeg) {
    imageDefaults.push('  <Default Extension="jpg" ContentType="image/jpeg"/>');
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
${imageDefaults.join('\n')}
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
  <Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const docRelEntries: string[] = [
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    '  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>',
    '  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/>',
  ];
  for (const media of ctx.media) {
    docRelEntries.push(
      `  <Relationship Id="${media.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${media.target}"/>`,
    );
  }
  for (const link of ctx.hyperlinks) {
    docRelEntries.push(
      `  <Relationship Id="${link.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(link.url)}" TargetMode="External"/>`,
    );
  }

  const documentRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${docRelEntries.join('\n')}
</Relationships>`;

  const zipTree: Zippable = {
    '[Content_Types].xml': [encoder.encode(contentTypesXml), { level: 6 }],
    '_rels/.rels': [encoder.encode(rootRelsXml), { level: 6 }],
    'docProps/core.xml': [encoder.encode(buildCorePropsXml(doc.title)), { level: 6 }],
    'docProps/app.xml': [encoder.encode(buildAppPropsXml(pages.length)), { level: 6 }],
    'word/document.xml': [encoder.encode(documentXml), { level: 6 }],
    'word/styles.xml': [
      encoder.encode(buildStylesXml(doc.defaultFont, doc.defaultFontSizePt)),
      { level: 6 },
    ],
    'word/settings.xml': [encoder.encode(buildSettingsXml()), { level: 6 }],
    'word/fontTable.xml': [
      encoder.encode(buildFontTableXml(ctx.usedFonts)),
      { level: 6 },
    ],
    'word/_rels/document.xml.rels': [encoder.encode(documentRelsXml), { level: 6 }],
  };

  for (const media of ctx.media) {
    // Store PNG/JPEG uncompressed since they are already compressed binary streams.
    zipTree[media.path] = [media.bytes, { level: 0 }];
  }

  return zipSync(zipTree);
}

/**
 * Creates a valid Microsoft Word (.docx) Blob from a structured `DocxDocumentModel`.
 */
export function createStructuredDocxBlob(doc: DocxDocumentModel): Blob {
  const bytes = buildStructuredDocxBytes(doc);
  return new Blob([bytes as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

// ─── Backward-Compatible Simple Text Builders ───────────────────────────────

/**
 * Creates a valid Microsoft Word (.docx) file Blob from plain text paragraphs.
 */
export function createDocxBlob(text: string, title = 'Converted Document'): Blob {
  const paragraphs = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return createDocxFromPages([paragraphs], title);
}

/**
 * Creates a valid Microsoft Word (.docx) file Blob from page-separated lines.
 * Each outer array item becomes a Word page.
 */
export function createDocxFromPages(
  pages: ReadonlyArray<readonly string[]>,
  title = 'Converted Document',
): Blob {
  const docxPages: DocxPageModel[] = pages.map((lines, pageIndex) => ({
    pageIndex,
    widthPt: 612,
    heightPt: 792,
    landscape: false,
    margins: { topPt: 72, rightPt: 72, bottomPt: 72, leftPt: 72 },
    blocks: lines
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map(
        (line): DocxParagraphBlock => ({
          kind: 'paragraph',
          alignment: 'left',
          spaceBeforePt: 0,
          spaceAfterPt: 4,
          indentLeftPt: 0,
          indentRightPt: 0,
          runs: [{ kind: 'text', text: line }],
        }),
      ),
  }));

  return createStructuredDocxBlob({
    title,
    defaultFont: 'Calibri',
    defaultFontSizePt: 11,
    fonts: ['Calibri'],
    mode: 'flow',
    pages: docxPages,
    stats: {
      pageCount: docxPages.length,
      tableCount: 0,
      columnGridCount: 0,
      imageCount: 0,
      headingCount: 0,
    },
  });
}
