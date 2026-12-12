import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  EventEmitter,
  SimpleChanges,
  ViewChild,
  computed,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import type {
  DocxBlock,
  DocxBorder,
  DocxDocumentModel,
  DocxPageModel,
  DocxParagraphBlock,
  DocxRun,
  DocxTableBlock,
  DocxTableCell,
  DocxTextRun,
} from '../../../core/models/docx-layout.models';

/** 1 PDF/Word point = 96/72 CSS px at 100% zoom. */
const PX_PER_PT = 96 / 72;

export type PreviewZoomMode = 'fit' | '75' | '100' | '125';

@Component({
  selector: 'app-docx-preview',
  standalone: true,
  imports: [NgTemplateOutlet],
  templateUrl: './docx-preview.component.html',
  styleUrl: './docx-preview.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocxPreviewComponent implements OnChanges, AfterViewInit, OnDestroy {
  @Input({ required: true }) document!: DocxDocumentModel;
  @Input() fileName = 'converted.docx';
  @Input() ocrPages = 0;
  @Input() refreshing = false;

  @Output() readonly refreshClicked = new EventEmitter<void>();
  @Output() readonly downloadClicked = new EventEmitter<void>();

  @ViewChild('stageEl') private stageEl?: ElementRef<HTMLDivElement>;

  readonly docSignal = signal<DocxDocumentModel | null>(null);
  readonly zoomMode = signal<PreviewZoomMode>('fit');
  readonly stageWidthPx = signal<number>(720);

  private readonly imageUrls = new Map<string, string>();
  private resizeObserver: ResizeObserver | null = null;

  readonly visiblePages = computed<readonly DocxPageModel[]>(() => {
    const doc = this.docSignal();
    return doc?.pages ?? [];
  });

  readonly totalPages = computed(() => this.docSignal()?.pages.length ?? 0);

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['document']) {
      this.revokeImageUrls();
      this.registerDocumentImages(this.document);
      this.docSignal.set(this.document);
    }
  }

  ngAfterViewInit(): void {
    const el = this.stageEl?.nativeElement;
    if (!el) return;
    this.updateStageWidth(el.clientWidth);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          this.updateStageWidth(entry.contentRect.width);
        }
      });
      this.resizeObserver.observe(el);
    }
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.revokeImageUrls();
  }

  setZoom(mode: PreviewZoomMode): void {
    this.zoomMode.set(mode);
  }

  pageWidthPx(page: DocxPageModel): number {
    return page.widthPt * PX_PER_PT;
  }

  pageHeightPx(page: DocxPageModel): number {
    return page.heightPt * PX_PER_PT;
  }

  pageScale(page: DocxPageModel): number {
    const mode = this.zoomMode();
    if (mode === '75') return 0.75;
    if (mode === '100') return 1;
    if (mode === '125') return 1.25;
    const avail = Math.max(240, this.stageWidthPx() - 24);
    const natural = this.pageWidthPx(page);
    return Math.min(1.15, avail / Math.max(1, natural));
  }

  scaledWidthPx(page: DocxPageModel): number {
    return Math.round(this.pageWidthPx(page) * this.pageScale(page));
  }

  scaledHeightPx(page: DocxPageModel): number {
    return Math.round(this.pageHeightPx(page) * this.pageScale(page));
  }

  pageDimensionsLabel(page: DocxPageModel): string {
    const wIn = (page.widthPt / 72).toFixed(1);
    const hIn = (page.heightPt / 72).toFixed(1);
    const orient = page.landscape ? 'Landscape' : 'Portrait';
    return `${wIn}" × ${hIn}" · ${orient}`;
  }

  imageUrl(imageId: string): string {
    return this.imageUrls.get(imageId) ?? '';
  }

  hasTabSplit(block: DocxParagraphBlock): boolean {
    return block.runs.some((r) => r.kind === 'tab');
  }

  isLeftTabStop(block: DocxParagraphBlock): boolean {
    return block.tabStops?.[0]?.align === 'left';
  }

  leftTabOffsetPt(block: DocxParagraphBlock): number {
    const pos = block.tabStops?.[0]?.posPt ?? 140;
    return Math.max(24, pos - block.indentLeftPt);
  }

  isBlankParagraph(block: DocxParagraphBlock): boolean {
    return block.runs.every((r) => r.kind === 'text' && r.text.length === 0);
  }

  runsBeforeTab(runs: readonly DocxRun[]): readonly DocxRun[] {
    const idx = runs.findIndex((r) => r.kind === 'tab');
    return idx >= 0 ? runs.slice(0, idx) : runs;
  }

  runsAfterTab(runs: readonly DocxRun[]): readonly DocxRun[] {
    const idx = runs.findIndex((r) => r.kind === 'tab');
    return idx >= 0 ? runs.slice(idx + 1) : [];
  }

  cssFontStack(fontFamily?: string): string {
    const primary = (fontFamily || this.docSignal()?.defaultFont || 'Calibri').trim();
    const escaped = primary.replace(/"/g, '');
    if (/mono|courier|consolas|menlo|monaco|code/i.test(primary)) {
      return `"${escaped}", "Courier New", ui-monospace, monospace`;
    }
    if (/serif|times|georgia|garamond|cambria|palatino|antiqua|bookman|playfair|merriweather/i.test(primary)) {
      return `"${escaped}", "Times New Roman", Georgia, serif`;
    }
    return `"${escaped}", Arial, Helvetica, sans-serif`;
  }

  borderCss(border?: DocxBorder): string {
    if (!border || border.style === 'none' || border.sizePt <= 0) {
      return 'none';
    }
    const px = Math.max(0.75, border.sizePt * PX_PER_PT);
    return `${px.toFixed(2)}px solid #${border.color}`;
  }

  paragraphStyle(
    block: DocxParagraphBlock,
    prevBlock?: DocxBlock | null,
    nextBlock?: DocxBlock | null,
  ): Record<string, string> {
    let maxRunSize = 0;
    let firstRunFont: string | undefined;
    for (const r of block.runs) {
      if (r.kind === 'text') {
        if (!firstRunFont && r.fontFamily) firstRunFont = r.fontFamily;
        if (r.fontSizePt && r.fontSizePt > maxRunSize) {
          maxRunSize = r.fontSizePt;
        }
      }
    }
    const effectiveFontSizePt =
      maxRunSize || this.docSignal()?.defaultFontSizePt || 11;

    const style: Record<string, string> = {
      'text-align': block.alignment === 'both' ? 'justify' : block.alignment,
      'margin-top': `${(block.spaceBeforePt * PX_PER_PT).toFixed(1)}px`,
      'margin-bottom': `${(block.spaceAfterPt * PX_PER_PT).toFixed(1)}px`,
      'padding-left': `${(block.indentLeftPt * PX_PER_PT).toFixed(1)}px`,
      'padding-right': `${(block.indentRightPt * PX_PER_PT).toFixed(1)}px`,
      'font-family': this.cssFontStack(
        firstRunFont || this.docSignal()?.defaultFont,
      ),
      'font-size': `${(effectiveFontSizePt * PX_PER_PT).toFixed(1)}px`,
    };

    if (block.lineHeightPt && block.lineHeightPt >= 6) {
      const safeLinePt = Math.max(effectiveFontSizePt * 1.05, block.lineHeightPt);
      style['line-height'] = `${(safeLinePt * PX_PER_PT).toFixed(1)}px`;
    } else {
      style['line-height'] = '1.18';
    }

    if (block.hangingIndentPt && block.hangingIndentPt > 0) {
      style['text-indent'] = `-${(block.hangingIndentPt * PX_PER_PT).toFixed(1)}px`;
    } else if (block.firstLineIndentPt && block.firstLineIndentPt > 0) {
      style['text-indent'] = `${(block.firstLineIndentPt * PX_PER_PT).toFixed(1)}px`;
    }

    // Match Word / Apple Pages `<w:shd>` behavior: consecutive paragraphs with
    // the exact same fill merge into one seamless shaded block (filling the
    // inter-paragraph vertical gap with the background color rather than white).
    if (block.shadingFill) {
      const prevSameShade =
        prevBlock?.kind === 'paragraph' &&
        !prevBlock.frame &&
        prevBlock.shadingFill === block.shadingFill;
      const nextSameShade =
        nextBlock?.kind === 'paragraph' &&
        !nextBlock.frame &&
        nextBlock.shadingFill === block.shadingFill;

      style['background-color'] = `#${block.shadingFill}`;
      if (prevSameShade) {
        const seamGapPt =
          (prevBlock.spaceAfterPt || 0) + (block.spaceBeforePt || 0);
        style['margin-top'] = '0';
        style['padding-top'] = `${(seamGapPt * PX_PER_PT).toFixed(1)}px`;
      } else {
        style['padding-top'] = nextSameShade ? '4px' : '2px';
      }

      if (nextSameShade) {
        style['margin-bottom'] = '0';
        style['padding-bottom'] = '0';
      } else {
        style['padding-bottom'] = prevSameShade ? '4px' : '2px';
      }
    }

    if (block.bottomBorder) {
      style['border-bottom'] = this.borderCss(block.bottomBorder);
      style['padding-bottom'] = '2.5px';
    }

    if (block.leftBorder) {
      style['border-left'] = this.borderCss(block.leftBorder);
    }

    if (block.frame) {
      style['position'] = 'absolute';
      style['left'] = `${(block.frame.xPt * PX_PER_PT).toFixed(1)}px`;
      style['top'] = `${(block.frame.yPt * PX_PER_PT).toFixed(1)}px`;
      style['width'] = `${(block.frame.widthPt * PX_PER_PT).toFixed(1)}px`;
      style['min-height'] = `${(block.frame.heightPt * PX_PER_PT).toFixed(1)}px`;
      style['margin-top'] = '0';
      style['margin-bottom'] = '0';
    }

    return style;
  }

  tableWidthPt(block: DocxTableBlock): number {
    return block.columnWidthsPt.reduce((sum, w) => sum + w, 0);
  }

  runStyle(run: DocxTextRun): Record<string, string> {
    const decorations: string[] = [];
    if (run.underline) decorations.push('underline');
    if (run.strike) decorations.push('line-through');

    const style: Record<string, string> = {
      'font-family': this.cssFontStack(run.fontFamily),
      'font-weight': run.bold ? '700' : '400',
      'font-style': run.italic ? 'italic' : 'normal',
      color: run.colorHex ? `#${run.colorHex}` : run.linkUrl ? '#1D4ED8' : '#111827',
    };
    if (run.fontSizePt) {
      style['font-size'] = `${(run.fontSizePt * PX_PER_PT).toFixed(1)}px`;
    }
    if (decorations.length > 0) {
      style['text-decoration'] = decorations.join(' ');
    }
    if (run.shadingFill) {
      style['background-color'] = `#${run.shadingFill}`;
    }
    return style;
  }

  cellStyle(cell: DocxTableCell): Record<string, string> {
    const pad = cell.paddingPt ?? { top: 2, right: 4, bottom: 2, left: 4 };
    const style: Record<string, string> = {
      width: `${(cell.widthPt * PX_PER_PT).toFixed(1)}px`,
      padding: `${(pad.top * PX_PER_PT).toFixed(1)}px ${(pad.right * PX_PER_PT).toFixed(1)}px ${(pad.bottom * PX_PER_PT).toFixed(1)}px ${(pad.left * PX_PER_PT).toFixed(1)}px`,
      'vertical-align': cell.vAlign === 'center' ? 'middle' : cell.vAlign ?? 'top',
      'border-top': this.borderCss(cell.borders?.top),
      'border-right': this.borderCss(cell.borders?.right),
      'border-bottom': this.borderCss(cell.borders?.bottom),
      'border-left': this.borderCss(cell.borders?.left),
    };
    if (cell.shadingFill) {
      style['background-color'] = `#${cell.shadingFill}`;
    }
    return style;
  }

  px(pt: number): string {
    return `${(pt * PX_PER_PT).toFixed(1)}px`;
  }

  private updateStageWidth(width: number): void {
    if (width > 120) {
      this.stageWidthPx.set(width);
    }
  }

  private registerDocumentImages(doc: DocxDocumentModel | null | undefined): void {
    if (!doc) return;
    const visit = (blocks: readonly DocxBlock[]): void => {
      for (const b of blocks) {
        if (b.kind === 'image' && !this.imageUrls.has(b.imageId)) {
          const url = URL.createObjectURL(
            new Blob([b.bytes as BlobPart], { type: b.mimeType }),
          );
          this.imageUrls.set(b.imageId, url);
        } else if (b.kind === 'table') {
          for (const row of b.rows) {
            for (const cell of row.cells) {
              visit(cell.blocks);
            }
          }
        }
      }
    };
    for (const page of doc.pages) {
      if (page.backgroundImage && !this.imageUrls.has(page.backgroundImage.imageId)) {
        const url = URL.createObjectURL(
          new Blob([page.backgroundImage.bytes as BlobPart], {
            type: page.backgroundImage.mimeType,
          }),
        );
        this.imageUrls.set(page.backgroundImage.imageId, url);
      }
      visit(page.blocks);
    }
  }

  private revokeImageUrls(): void {
    for (const url of this.imageUrls.values()) {
      URL.revokeObjectURL(url);
    }
    this.imageUrls.clear();
  }
}
