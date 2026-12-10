import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { PagesLoadedEvent } from 'ngx-extended-pdf-viewer';
import { LoadedFile } from '../../../core/models/file.models';
import {
  PdfRenderService,
  releaseCanvas,
} from '../../../core/services/pdf/pdf-render.service';
import { PdfRenderHostComponent } from '../pdf-render-host/pdf-render-host.component';

const DEFAULT_PAGE_SIZE = { width: 595.28, height: 841.89 } as const;

export interface PreviewFrameInfo {
  readonly pageNumber: number;
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly included: boolean;
}

export type PreviewOverlayPainter = (
  ctx: CanvasRenderingContext2D,
  frame: PreviewFrameInfo,
) => void;

export interface PreviewCanvasClick {
  readonly pageNumber: number;
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly xPt: number;
  readonly yPt: number;
  readonly topYPt: number;
}

@Component({
  selector: 'app-pdf-page-preview',
  standalone: true,
  imports: [PdfRenderHostComponent],
  templateUrl: './pdf-page-preview.component.html',
  styleUrl: './pdf-page-preview.component.scss',
})
export class PdfPagePreviewComponent implements OnDestroy {
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly render = inject(PdfRenderService);

  readonly file = input<LoadedFile | null>(null);
  readonly pageSizes = input<readonly { width: number; height: number }[]>([]);
  readonly showPreview = input<boolean>(true);
  readonly currentPage = model<number>(1);
  readonly title = input<string>('Page Preview');
  readonly included = input<boolean>(true);
  readonly includedLabel = input<string>('Applied');
  readonly excludedLabel = input<string>('Skipped by range');
  readonly firstMatchingPage = input<number | null>(null);
  readonly excludedHint = input<string>('');
  readonly emptyRangeWarning = input<string>('');
  readonly extraHint = input<string>('');
  readonly statusText = input<string>('');
  readonly previewRotation = input<0 | 90 | 180 | 270>(0);
  readonly interactive = input<boolean>(false);
  readonly overlayPainter = input<PreviewOverlayPainter | null>(null);

  readonly canvasClick = output<PreviewCanvasClick>();

  readonly docUrl = signal<string | null>(null);
  readonly ready = signal(false);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly docTotalPages = signal(0);
  readonly previewCanvas = viewChild<ElementRef<HTMLCanvasElement>>('previewCanvas');

  readonly totalPages = computed(() =>
    Math.max(this.pageSizes().length, this.docTotalPages()),
  );

  private readonly renderedPageTick = signal(0);

  private baseCanvas: HTMLCanvasElement | null = null;
  private baseCanvasPage = 0;
  private inFlightPage = 0;
  private baseViewportSize: { width: number; height: number } | null = null;
  private fileToken = 0;
  private renderToken = 0;

  constructor() {
    effect(() => {
      const currentFile = this.file();
      untracked(() => this.handleFileChange(currentFile));
    });

    effect(() => {
      const show = this.showPreview();
      const isReady = this.ready();
      const page = this.currentPage();
      const total = this.totalPages();
      if (!show || !isReady || !total) return;

      const clamped = Math.max(1, Math.min(total, page));
      if (clamped !== page) {
        untracked(() => this.currentPage.set(clamped));
        return;
      }

      if (this.baseCanvasPage !== clamped && this.inFlightPage !== clamped) {
        untracked(() => {
          void this.renderCurrentPage(clamped);
        });
      }
    });

    effect(() => {
      const show = this.showPreview();
      const isReady = this.ready();
      const canvasRef = this.previewCanvas();
      const page = this.currentPage();
      this.renderedPageTick();
      this.included();
      this.previewRotation();
      this.overlayPainter();
      this.pageSizes();

      if (!show || !isReady || !canvasRef) return;
      if (this.baseCanvas && this.baseCanvasPage === page) {
        this.redraw();
      }
    });
  }

  private handleFileChange(currentFile: LoadedFile | null): void {
    this.fileToken++;
    this.renderToken++;
    this.releaseBaseCanvas();
    this.revokeDocUrl();
    this.ready.set(false);
    this.loading.set(false);
    this.error.set(null);
    this.currentPage.set(1);

    if (!currentFile) {
      this.docTotalPages.set(0);
      return;
    }

    this.docTotalPages.set(this.pageSizes().length);
    this.docUrl.set(
      URL.createObjectURL(new Blob([currentFile.data], { type: 'application/pdf' })),
    );
  }

  async onPagesLoaded(event?: PagesLoadedEvent): Promise<void> {
    const token = this.fileToken;
    try {
      await this.render.waitUntilReady();
      if (token !== this.fileToken) return;
      const reportedPages = event?.pagesCount || this.render.pageCount || this.pageSizes().length || 1;
      this.docTotalPages.set(reportedPages);
      this.ready.set(true);
      this.error.set(null);
      if (this.showPreview()) {
        this.cdr.detectChanges();
        await this.renderCurrentPage(this.currentPage());
      }
    } catch (err) {
      if (token !== this.fileToken) return;
      this.error.set(
        err instanceof Error ? err.message : 'Could not prepare the preview.',
      );
    }
  }

  onPreviewLoadFailed(): void {
    this.loading.set(false);
    this.error.set('Could not render PDF pages for preview.');
  }

  previousPage(): void {
    const page = this.currentPage();
    if (page <= 1) return;
    this.jumpToPage(page - 1);
  }

  nextPage(): void {
    const page = this.currentPage();
    if (page >= this.totalPages()) return;
    this.jumpToPage(page + 1);
  }

  jumpToPage(pageNumber: number): void {
    const total = this.totalPages();
    if (!total) return;
    const clamped = Math.max(1, Math.min(total, pageNumber));
    this.currentPage.set(clamped);
  }

  onCanvasClick(event: MouseEvent): void {
    if (!this.interactive()) return;
    const canvas = this.previewCanvas()?.nativeElement;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const normX = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const normY = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    const dims = this.effectivePageDimensions();

    this.canvasClick.emit({
      pageNumber: this.currentPage(),
      pageWidth: dims.pageWidth,
      pageHeight: dims.pageHeight,
      xPt: normX * dims.pageWidth,
      yPt: (1 - normY) * dims.pageHeight,
      topYPt: normY * dims.pageHeight,
    });
  }

  private async renderCurrentPage(targetPage = this.currentPage()): Promise<void> {
    if (!this.showPreview() || !this.ready()) return;
    if (this.baseCanvasPage === targetPage || this.inFlightPage === targetPage) return;
    const token = ++this.renderToken;
    this.inFlightPage = targetPage;
    this.loading.set(true);
    this.error.set(null);
    try {
      const rendered = await this.render.renderPage(targetPage, 1.4, 0);
      if (token !== this.renderToken || !this.showPreview()) {
        releaseCanvas(rendered);
        return;
      }
      const viewportSize = await this.render.getPageSize(targetPage).catch(() => null);
      if (token !== this.renderToken || !this.showPreview()) {
        releaseCanvas(rendered);
        return;
      }
      this.releaseBaseCanvas();
      this.baseCanvas = rendered;
      this.baseCanvasPage = targetPage;
      this.baseViewportSize = viewportSize;
      this.renderedPageTick.update((n) => n + 1);
    } catch (err) {
      if (token !== this.renderToken) return;
      this.error.set(
        err instanceof Error ? err.message : `Could not render page ${targetPage}.`,
      );
    } finally {
      if (token === this.renderToken) {
        this.inFlightPage = 0;
        this.loading.set(false);
      }
    }
  }

  private effectivePageDimensions(): { pageWidth: number; pageHeight: number } {
    const raw =
      this.baseViewportSize ??
      this.pageSizes()[this.currentPage() - 1] ??
      DEFAULT_PAGE_SIZE;
    const rot = this.previewRotation();
    const swapped = rot === 90 || rot === 270;
    return {
      pageWidth: Math.max(1, swapped ? raw.height : raw.width),
      pageHeight: Math.max(1, swapped ? raw.width : raw.height),
    };
  }

  private redraw(): void {
    const canvas = this.previewCanvas()?.nativeElement;
    const base = this.baseCanvas;
    if (!canvas || !base) return;

    const rot = this.previewRotation();
    const swapped = rot === 90 || rot === 270;
    const targetW = swapped ? base.height : base.width;
    const targetH = swapped ? base.width : base.height;

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    if (rot) {
      ctx.rotate((rot * Math.PI) / 180);
    }
    ctx.drawImage(base, -base.width / 2, -base.height / 2);
    ctx.restore();

    const painter = this.overlayPainter();
    if (painter) {
      const dims = this.effectivePageDimensions();
      ctx.save();
      painter(ctx, {
        pageNumber: this.currentPage(),
        pageWidth: dims.pageWidth,
        pageHeight: dims.pageHeight,
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        scaleX: canvas.width / dims.pageWidth,
        scaleY: canvas.height / dims.pageHeight,
        included: this.included(),
      });
      ctx.restore();
    }
  }

  private revokeDocUrl(): void {
    const url = this.docUrl();
    if (url) {
      URL.revokeObjectURL(url);
      this.docUrl.set(null);
    }
  }

  private releaseBaseCanvas(): void {
    if (this.baseCanvas) {
      releaseCanvas(this.baseCanvas);
      this.baseCanvas = null;
    }
    this.baseCanvasPage = 0;
    this.inFlightPage = 0;
    this.baseViewportSize = null;
  }

  ngOnDestroy(): void {
    this.fileToken++;
    this.renderToken++;
    this.revokeDocUrl();
    this.releaseBaseCanvas();
  }
}
