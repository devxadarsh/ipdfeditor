import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { PDFDocument } from 'pdf-lib';
import { LoadedFile } from '../../core/models/file.models';
import {
  PdfRenderService,
  canvasToBlob,
  releaseCanvas,
} from '../../core/services/pdf/pdf-render.service';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';
import { ToolShellComponent } from '../../shared/components/tool-shell/tool-shell.component';
import { PdfRenderHostComponent } from '../../shared/components/pdf-render-host/pdf-render-host.component';

interface RedactRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

@Component({
  selector: 'app-redact',
  standalone: true,
  imports: [ToolShellComponent, PdfRenderHostComponent],
  template: `
    <app-pdf-render-host [src]="docUrl()" (pagesLoaded)="onPagesLoaded()"></app-pdf-render-host>

    <app-tool-shell
      [config]="config"
      [file]="file()"
      accent="security"
      accentLabel="PDF Security"
      landingTitle="Permanently redact sensitive content"
      landingSubtitle="Draw boxes or mark matching text, then flatten pages to images so the removed content cannot be selected, copied or recovered."
      [features]="[
        { icon: 'fa-solid fa-eraser', text: 'True raster redaction' },
        { icon: 'fa-solid fa-magnifying-glass', text: 'Find & mark text' },
        { icon: 'fa-solid fa-triangle-exclamation', text: 'Irreversible' }
      ]"
      (filesLoaded)="onFileLoaded($event)"
      (clearFile)="clearFile()"
    >
      <div toolForm class="pf-tool-form">
        <div class="pf-tool-warning">
          <i class="fa-solid fa-triangle-exclamation"></i>
          <span>
            Redaction is irreversible. The output pages are flattened to images and the original text
            layer is removed. Keep a backup of the original document.
          </span>
        </div>

        @if (ready()) {
          <div class="redact-toolbar">
            <div class="pf-tool-seg">
              <button type="button" (click)="previousPage()" [disabled]="page() <= 1" aria-label="Previous page" title="Previous page">
                <i class="fa-solid fa-chevron-left"></i>
              </button>
              <span class="redact-page-label">Page {{ page() }} / {{ pageCount() }}</span>
              <button type="button" (click)="nextPage()" [disabled]="page() >= pageCount()" aria-label="Next page" title="Next page">
                <i class="fa-solid fa-chevron-right"></i>
              </button>
            </div>
            <div class="pf-tool-actions">
              <button
                type="button"
                class="pf-btn pf-btn--ghost pf-btn--sm"
                [disabled]="!currentRects().length"
                (click)="undoLast()"
              >
                <i class="fa-solid fa-rotate-left"></i>
                <span>Undo last</span>
              </button>
              <button
                type="button"
                class="pf-btn pf-btn--ghost pf-btn--sm"
                [disabled]="!currentRects().length"
                (click)="clearPage()"
              >
                <i class="fa-solid fa-trash-can"></i>
                <span>Clear page</span>
              </button>
            </div>
          </div>

          <div
            class="redact-stage"
            (pointerdown)="startDraw($event)"
            (pointermove)="moveDraw($event)"
            (pointerup)="endDraw($event)"
            (pointercancel)="cancelDraw()"
          >
            <canvas #previewCanvas class="redact-canvas"></canvas>
          </div>

          <div class="pf-tool-grid">
            <div class="pf-tool-field">
              <label for="redact-search-input">Find text to redact</label>
              <div class="redact-search">
                <input
                  id="redact-search-input"
                  type="text"
                  [value]="searchTerm()"
                  (input)="searchTerm.set($any($event.target).value)"
                  placeholder="e.g. account number"
                />
                <button type="button" class="pf-btn pf-btn--ghost pf-btn--sm" (click)="findText()" aria-label="Find and mark text" title="Find and mark text">
                  <i class="fa-solid fa-magnifying-glass"></i>
                </button>
              </div>
            </div>
          </div>

          <div class="pf-tool-note">
            <i class="fa-solid fa-circle-info"></i>
            <span>
              Drag on the page to add a redaction box. Text search marks matching text in the current
              page's text layer.
            </span>
          </div>
        } @else {
          <div class="pf-tool-note">
            <i class="fa-solid fa-circle-notch fa-spin"></i>
            <span>Preparing the page preview…</span>
          </div>
        }
      </div>

      <div toolActions>
        <button type="button" class="pf-btn pf-btn--primary" [disabled]="busy() || !ready()" (click)="apply()">
          @if (busy()) {
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Redacting… {{ percent() }}%</span>
          } @else {
            <i class="fa-solid fa-eraser"></i>
            <span>Apply redactions</span>
          }
        </button>
      </div>
    </app-tool-shell>
  `,
  styles: [
    `
      :host {
        display: block;
      }

      .redact-toolbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
      }

      .redact-page-label {
        padding: 0 10px;
        font-size: 0.82rem;
        font-weight: 600;
      }

      .redact-stage {
        position: relative;
        display: grid;
        place-items: center;
        min-height: 240px;
        padding: 12px;
        border: 1px dashed var(--pf-outline-variant);
        border-radius: var(--pf-radius-lg);
        background: var(--pf-surface-container-low);
        overflow: auto;
        touch-action: none;
        user-select: none;
      }

      .redact-canvas {
        max-width: 100%;
        height: auto;
        box-shadow: var(--pf-shadow-2);
        background: #fff;
      }

      .redact-search {
        display: flex;
        gap: 8px;

        input {
          flex: 1;
        }
      }
    `,
  ],
})
export class RedactComponent implements OnDestroy {
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly render = inject(PdfRenderService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('redact');
  readonly file = signal<LoadedFile | null>(null);
  readonly docUrl = signal<string | null>(null);
  readonly pageCount = signal(0);
  readonly page = signal(1);
  readonly ready = signal(false);
  readonly busy = signal(false);
  readonly percent = signal(0);
  readonly redactions = signal<Record<number, RedactRect[]>>({});
  readonly draft = signal<RedactRect | null>(null);
  readonly searchTerm = signal('');
  readonly previewCanvas = viewChild<ElementRef<HTMLCanvasElement>>('previewCanvas');
  readonly currentRects = computed(() => this.redactions()[this.page()] ?? []);

  private dragStart: { x: number; y: number } | null = null;
  private baseCanvas: HTMLCanvasElement | null = null;
  private fileToken = 0;
  private renderToken = 0;

  async onFileLoaded(files: LoadedFile[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    const token = ++this.fileToken;
    this.renderToken++;
    try {
      const doc = await this.utils.load(file.data);
      if (token !== this.fileToken) return;
      this.file.set(file);
      this.pageCount.set(doc.getPageCount());
      this.redactions.set({});
      this.ready.set(false);
      this.page.set(1);
      const previous = this.docUrl();
      if (previous) URL.revokeObjectURL(previous);
      this.docUrl.set(
        URL.createObjectURL(new Blob([file.data], { type: 'application/pdf' })),
      );
    } catch (err) {
      if (token !== this.fileToken) return;
      this.toasts.error(err instanceof Error ? err.message : 'Could not open the PDF.');
    }
  }

  clearFile(): void {
    this.fileToken++;
    this.renderToken++;
    const previous = this.docUrl();
    if (previous) URL.revokeObjectURL(previous);
    this.docUrl.set(null);
    this.file.set(null);
    this.pageCount.set(0);
    this.page.set(1);
    this.ready.set(false);
    this.redactions.set({});
    if (this.baseCanvas) {
      releaseCanvas(this.baseCanvas);
      this.baseCanvas = null;
    }
  }

  async onPagesLoaded(): Promise<void> {
    const token = this.fileToken;
    try {
      await this.render.waitUntilReady();
      if (token !== this.fileToken) return;
      this.ready.set(true);
      this.cdr.detectChanges();
      await this.renderCurrentPage();
    } catch (err) {
      if (token !== this.fileToken) return;
      this.toasts.error(err instanceof Error ? err.message : 'Could not prepare the preview.');
    }
  }

  async previousPage(): Promise<void> {
    if (this.page() <= 1) return;
    this.page.update((page) => page - 1);
    await this.renderCurrentPage();
  }

  async nextPage(): Promise<void> {
    if (this.page() >= this.pageCount()) return;
    this.page.update((page) => page + 1);
    await this.renderCurrentPage();
  }

  undoLast(): void {
    const page = this.page();
    const list = this.redactions()[page] ?? [];
    if (!list.length) return;
    this.redactions.update((all) => ({ ...all, [page]: list.slice(0, -1) }));
    this.redrawPreview();
  }

  clearPage(): void {
    const page = this.page();
    this.redactions.update((all) => ({ ...all, [page]: [] }));
    this.redrawPreview();
  }

  startDraw(event: PointerEvent): void {
    const stage = event.currentTarget as HTMLElement;
    stage.setPointerCapture(event.pointerId);
    const point = this.relativePoint(event, stage);
    this.dragStart = point;
    this.draft.set({ x: point.x, y: point.y, width: 0, height: 0 });
    this.redrawPreview();
  }

  moveDraw(event: PointerEvent): void {
    if (!this.dragStart) return;
    const stage = event.currentTarget as HTMLElement;
    const point = this.relativePoint(event, stage);
    const x = Math.min(this.dragStart.x, point.x);
    const y = Math.min(this.dragStart.y, point.y);
    const width = Math.abs(point.x - this.dragStart.x);
    const height = Math.abs(point.y - this.dragStart.y);
    this.draft.set({ x, y, width, height });
    this.redrawPreview();
  }

  endDraw(event: PointerEvent): void {
    if (!this.dragStart) return;
    const stage = event.currentTarget as HTMLElement;
    const point = this.relativePoint(event, stage);
    const x = Math.min(this.dragStart.x, point.x);
    const y = Math.min(this.dragStart.y, point.y);
    const width = Math.abs(point.x - this.dragStart.x);
    const height = Math.abs(point.y - this.dragStart.y);
    this.dragStart = null;
    this.draft.set(null);
    if (width < 0.005 || height < 0.005) {
      this.redrawPreview();
      return;
    }
    const page = this.page();
    this.redactions.update((all) => ({
      ...all,
      [page]: [...(all[page] ?? []), { x, y, width, height }],
    }));
    this.redrawPreview();
  }

  cancelDraw(): void {
    this.dragStart = null;
    this.draft.set(null);
    this.redrawPreview();
  }

  async findText(): Promise<void> {
    const term = this.searchTerm().trim().toLowerCase();
    if (!term) return;
    try {
      const pageNumber = this.page();
      const items = await this.render.getTextItems(pageNumber);
      const viewport = await this.render.getPageViewport(pageNumber, 1);
      const vt = viewport.transform;
      const toViewport = (px: number, py: number): [number, number] => [
        px * vt[0] + py * vt[2] + vt[4],
        px * vt[1] + py * vt[3] + vt[5],
      ];
      const found: RedactRect[] = [];
      for (const item of items) {
        const text = item.str ?? '';
        const haystack = text.toLowerCase();
        if (!haystack.includes(term)) continue;
        const transform = item.transform ?? [1, 0, 0, 1, 0, 0];
        const a = transform[0];
        const b = transform[1];
        const c = transform[2];
        const d = transform[3];
        const tx = transform[4];
        const ty = transform[5];
        const itemWidth = item.width ?? 0;
        const itemHeight = item.height || Math.hypot(c, d) || 10;
        const baseLen = Math.hypot(a, b) || 1;
        const ux = a / baseLen;
        const uy = b / baseLen;
        const ascLen = Math.hypot(c, d) || 1;
        const vx = c / ascLen;
        const vy = d / ascLen;

        let from = 0;
        while (from < haystack.length) {
          const match = haystack.indexOf(term, from);
          if (match < 0) break;
          const startFraction = match / Math.max(1, haystack.length);
          const widthFraction = term.length / Math.max(1, haystack.length);
          const startDist = startFraction * itemWidth;
          const endDist = (startFraction + widthFraction) * itemWidth;

          const p0x = tx + ux * startDist;
          const p0y = ty + uy * startDist;
          const p1x = tx + ux * endDist;
          const p1y = ty + uy * endDist;

          const corners = [
            toViewport(p0x - vx * itemHeight * 0.15, p0y - vy * itemHeight * 0.15),
            toViewport(p1x - vx * itemHeight * 0.15, p1y - vy * itemHeight * 0.15),
            toViewport(p0x + vx * itemHeight * 0.95, p0y + vy * itemHeight * 0.95),
            toViewport(p1x + vx * itemHeight * 0.95, p1y + vy * itemHeight * 0.95),
          ];
          const xs = corners.map((pt) => pt[0]);
          const ys = corners.map((pt) => pt[1]);
          const minX = Math.max(0, Math.min(...xs) / viewport.width);
          const maxX = Math.min(1, Math.max(...xs) / viewport.width);
          const minY = Math.max(0, Math.min(...ys) / viewport.height);
          const maxY = Math.min(1, Math.max(...ys) / viewport.height);

          if (maxX > minX && maxY > minY) {
            found.push({
              x: minX,
              y: minY,
              width: maxX - minX,
              height: maxY - minY,
            });
          }
          from = match + term.length;
        }
      }
      if (!found.length) {
        this.toasts.info('No matches found on this page.');
        return;
      }
      const page = this.page();
      this.redactions.update((all) => ({
        ...all,
        [page]: [...(all[page] ?? []), ...found],
      }));
      this.redrawPreview();
      this.toasts.info(`Marked ${found.length} match(es) on page ${page}.`);
    } catch (err) {
      this.toasts.error(err instanceof Error ? err.message : 'Could not search the page.');
    }
  }

  async apply(): Promise<void> {
    const file = this.file();
    if (!file) return;
    const token = this.fileToken;
    const totalRects = Object.values(this.redactions()).reduce(
      (total, rects) => total + rects.length,
      0,
    );
    if (!totalRects) {
      this.toasts.warning('Draw or mark at least one redaction before applying.');
      return;
    }
    this.busy.set(true);
    this.percent.set(0);
    try {
      await this.render.waitUntilReady();
      if (token !== this.fileToken) return;
      const total = this.render.pageCount || this.pageCount();
      const output = await PDFDocument.create();
      output.setProducer('iPDFEditor redaction');
      output.setCreator('iPDFEditor');

      for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
        if (token !== this.fileToken) return;
        const size = await this.render.getPageSize(pageNumber);
        const canvas = await this.render.renderPage(pageNumber, 2, 0);
        try {
          if (token !== this.fileToken) return;
          const context = canvas.getContext('2d');
          if (context) {
            context.fillStyle = '#000000';
            for (const rect of this.redactions()[pageNumber] ?? []) {
              context.fillRect(
                rect.x * canvas.width,
                rect.y * canvas.height,
                rect.width * canvas.width,
                rect.height * canvas.height,
              );
            }
          }
          const png = await canvasToBlob(canvas, 'image/png');
          const image = await output.embedPng(new Uint8Array(await png.arrayBuffer()));
          const page = output.addPage([size.width, size.height]);
          page.drawImage(image, {
            x: 0,
            y: 0,
            width: size.width,
            height: size.height,
          });
        } finally {
          releaseCanvas(canvas);
        }
        this.percent.set(Math.round((pageNumber / total) * 100));
      }

      if (token !== this.fileToken) return;
      const bytes = new Uint8Array(await output.save({ useObjectStreams: true }));
      if (token !== this.fileToken) return;
      this.busy.set(false);
      if (
        await this.utils.confirmAndDownload(
          bytes,
          `${this.utils.parseFilename(file.name)}-redacted.pdf`,
          {
            message:
              'Your redacted PDF is ready locally (rasterized with no recoverable text layer). Choose Export to save or Cancel to keep editing.',
          },
        )
      ) {
        this.toasts.success('Redactions applied. The output has no recoverable text layer.');
      }
    } catch (err) {
      if (token !== this.fileToken) return;
      this.toasts.error(err instanceof Error ? err.message : 'Redaction failed.');
    } finally {
      this.busy.set(false);
    }
  }

  private relativePoint(event: PointerEvent, _stage: HTMLElement): { x: number; y: number } {
    const canvas = this.previewCanvas()?.nativeElement;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  }

  private async renderCurrentPage(): Promise<void> {
    const token = ++this.renderToken;
    const canvas = this.previewCanvas()?.nativeElement;
    if (!canvas) return;
    const rendered = await this.render.renderPage(this.page(), 1.4, 0);
    if (token !== this.renderToken) {
      releaseCanvas(rendered);
      return;
    }
    if (this.baseCanvas) releaseCanvas(this.baseCanvas);
    this.baseCanvas = rendered;
    canvas.width = rendered.width;
    canvas.height = rendered.height;
    this.redrawPreview();
  }

  private redrawPreview(): void {
    const canvas = this.previewCanvas()?.nativeElement;
    const base = this.baseCanvas;
    if (!canvas || !base) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(base, 0, 0);
    context.fillStyle = '#000000';
    for (const rect of this.currentRects()) {
      context.fillRect(
        rect.x * canvas.width,
        rect.y * canvas.height,
        rect.width * canvas.width,
        rect.height * canvas.height,
      );
    }
    const draft = this.draft();
    if (draft) {
      context.fillStyle = 'rgba(0, 0, 0, 0.45)';
      context.fillRect(
        draft.x * canvas.width,
        draft.y * canvas.height,
        draft.width * canvas.width,
        draft.height * canvas.height,
      );
    }
  }

  ngOnDestroy(): void {
    this.fileToken++;
    this.renderToken++;
    const url = this.docUrl();
    if (url) URL.revokeObjectURL(url);
    if (this.baseCanvas) {
      releaseCanvas(this.baseCanvas);
      this.baseCanvas = null;
    }
  }
}
