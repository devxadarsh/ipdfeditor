import {
  Component,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { LoadedFile } from '../../core/models/file.models';
import { PdfWorkerService } from '../../core/services/worker/pdf-worker.service';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';
import { ToolShellComponent } from '../../shared/components/tool-shell/tool-shell.component';
import {
  PdfPagePreviewComponent,
  PreviewFrameInfo,
  PreviewOverlayPainter,
} from '../../shared/components/pdf-page-preview/pdf-page-preview.component';

@Component({
  selector: 'app-crop',
  standalone: true,
  imports: [ToolShellComponent, PdfPagePreviewComponent],
  template: `
    <app-tool-shell
      [config]="config"
      [file]="file()"
      accent="edit"
      accentLabel="Edit Suite"
      landingTitle="Crop PDF margins"
      landingSubtitle="Trim white margins or a fixed border from every page. Values are measured in PDF points (72pt = 1 inch)."
      [features]="[
        { icon: 'fa-solid fa-crop-simple', text: 'Margin crop' },
        { icon: 'fa-solid fa-file-lines', text: 'All or selected pages' },
        { icon: 'fa-solid fa-lock', text: 'Local processing' }
      ]"
      (filesLoaded)="onFileLoaded($event)"
      (clearFile)="clearFile()"
    >
      <div toolForm class="pf-preview-workspace" [class.pf-preview-workspace--with-preview]="showPreview()">
        <div class="pf-tool-form">
          <div class="pf-preview-toggle-bar">
            <div class="pf-preview-toggle-bar__copy">
              <strong>Live crop preview</strong>
              <span>See shaded trim margins before cropping pages</span>
            </div>
            <button
              type="button"
              class="pf-btn pf-btn--sm"
              [class.pf-btn--primary]="showPreview()"
              [class.pf-btn--outline]="!showPreview()"
              [attr.aria-pressed]="showPreview()"
              (click)="togglePreview()"
            >
              <i class="fa-solid" [class.fa-eye]="showPreview()" [class.fa-eye-slash]="!showPreview()"></i>
              <span>{{ showPreview() ? 'Preview On' : 'Show Preview' }}</span>
            </button>
          </div>

          <div class="pf-tool-grid">
            <label class="pf-tool-field">
              <span>Top margin (pt)</span>
              <input type="number" min="0" [value]="top()" (input)="top.set(Math.max(0, +$any($event.target).value || 0))" />
            </label>
            <label class="pf-tool-field">
              <span>Right margin (pt)</span>
              <input type="number" min="0" [value]="right()" (input)="right.set(Math.max(0, +$any($event.target).value || 0))" />
            </label>
            <label class="pf-tool-field">
              <span>Bottom margin (pt)</span>
              <input type="number" min="0" [value]="bottom()" (input)="bottom.set(Math.max(0, +$any($event.target).value || 0))" />
            </label>
            <label class="pf-tool-field">
              <span>Left margin (pt)</span>
              <input type="number" min="0" [value]="left()" (input)="left.set(Math.max(0, +$any($event.target).value || 0))" />
            </label>
          </div>

          <div class="pf-tool-field">
            <span>Presets</span>
            <div class="pf-tool-seg">
              <button type="button" (click)="setUniform(18)">Small (18pt)</button>
              <button type="button" (click)="setUniform(36)">Medium (36pt)</button>
              <button type="button" (click)="setUniform(54)">Large (54pt)</button>
              <button type="button" (click)="setUniform(0)">Reset</button>
            </div>
          </div>

          <label class="pf-tool-field">
            <span>Pages (leave blank for all)</span>
            <input
              type="text"
              [value]="range()"
              (input)="range.set($any($event.target).value)"
              placeholder="e.g. 1-3, 5"
            />
          </label>

          <div class="pf-tool-note">
            <i class="fa-solid fa-circle-info"></i>
            <span>
              First page size: {{ sizeLabel() }}. Margins are trimmed relative to each page's own size and rotation.
            </span>
          </div>
        </div>

        <app-pdf-page-preview
          [file]="file()"
          [pageSizes]="pageSizes()"
          [showPreview]="showPreview()"
          [(currentPage)]="previewPage"
          title="Crop Preview"
          [included]="previewPageIncluded()"
          includedLabel="Crop applied"
          excludedLabel="Skipped by range"
          [firstMatchingPage]="firstMatchingPage()"
          [excludedHint]="'Page ' + previewPage() + ' is outside the page range (' + range().trim() + ').'"
          [emptyRangeWarning]="hasEmptyCustomRange() ? 'The entered page range does not match any page in this document.' : ''"
          [statusText]="cropStatusText()"
          [overlayPainter]="overlayPainter()"
        ></app-pdf-page-preview>
      </div>

      <div toolActions>
        <button type="button" class="pf-btn pf-btn--primary" [disabled]="busy()" (click)="apply()">
          @if (busy()) {
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Cropping…</span>
          } @else {
            <i class="fa-solid fa-crop-simple"></i>
            <span>Crop &amp; download</span>
          }
        </button>
      </div>
    </app-tool-shell>
  `,
  styles: [':host { display: block; }'],
})
export class CropComponent {
  private readonly worker = inject(PdfWorkerService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('crop');
  readonly file = signal<LoadedFile | null>(null);
  readonly pageCount = signal(0);
  readonly pageSizes = signal<readonly { width: number; height: number }[]>([]);
  readonly top = signal(0);
  readonly right = signal(0);
  readonly bottom = signal(0);
  readonly left = signal(0);
  readonly range = signal('');
  readonly busy = signal(false);

  readonly showPreview = signal(true);
  readonly previewPage = signal(1);
  readonly preview = viewChild(PdfPagePreviewComponent);

  private fileToken = 0;

  protected readonly Math = Math;

  readonly sizeLabel = computed(() => {
    const first = this.pageSizes()[0];
    return first && first.width && first.height
      ? `${Math.round(first.width)} × ${Math.round(first.height)} pt`
      : 'unknown';
  });

  readonly parsedRangeIndices = computed<number[] | null>(() => {
    const total = this.pageCount();
    const rangeText = this.range().trim();
    if (!total || !rangeText) return null;
    return this.utils.pageRange(rangeText, total);
  });

  readonly previewPageIncluded = computed<boolean>(() => {
    const page = this.previewPage();
    const total = this.pageCount();
    if (!total || page < 1 || page > total) return false;
    const indices = this.parsedRangeIndices();
    if (indices === null) return true;
    return indices.includes(page - 1);
  });

  readonly firstMatchingPage = computed<number | null>(() => {
    const indices = this.parsedRangeIndices();
    if (!indices || !indices.length) return null;
    return indices[0] + 1;
  });

  readonly hasEmptyCustomRange = computed<boolean>(() => {
    const indices = this.parsedRangeIndices();
    return indices !== null && indices.length === 0;
  });

  readonly cropStatusText = computed(() => {
    if (!this.previewPageIncluded()) return '';
    const size = this.pageSizes()[this.previewPage() - 1];
    if (!size) return '';
    const keptW = Math.round(size.width - this.left() - this.right());
    const keptH = Math.round(size.height - this.top() - this.bottom());
    if (keptW <= 20 || keptH <= 20) {
      return `Crop margins exceed usable page area on page ${this.previewPage()}`;
    }
    return `Kept area on page ${this.previewPage()}: ${keptW} × ${keptH} pt`;
  });

  readonly overlayPainter = computed<PreviewOverlayPainter>(() => {
    const top = this.top();
    const right = this.right();
    const bottom = this.bottom();
    const left = this.left();

    return (ctx: CanvasRenderingContext2D, frame: PreviewFrameInfo) => {
      if (!frame.included) return;
      ctx.scale(frame.scaleX, frame.scaleY);

      const pageW = frame.pageWidth;
      const pageH = frame.pageHeight;
      const keptW = pageW - left - right;
      const keptH = pageH - top - bottom;
      const invalid = keptW <= 20 || keptH <= 20;

      if (invalid) {
        ctx.fillStyle = 'rgba(220, 38, 38, 0.25)';
        ctx.fillRect(0, 0, pageW, pageH);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, pageW - 2, pageH - 2);
        return;
      }

      if (top === 0 && right === 0 && bottom === 0 && left === 0) return;

      // Darken trimmed outer strips cleanly without overlapping corner regions
      ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
      if (top > 0) ctx.fillRect(0, 0, pageW, top);
      if (bottom > 0) ctx.fillRect(0, pageH - bottom, pageW, bottom);
      const midHeight = Math.max(0, pageH - top - bottom);
      if (left > 0 && midHeight > 0) ctx.fillRect(0, top, left, midHeight);
      if (right > 0 && midHeight > 0) ctx.fillRect(pageW - right, top, right, midHeight);

      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(left, top, keptW, keptH);
    };
  });

  async onFileLoaded(files: LoadedFile[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    const token = ++this.fileToken;
    try {
      const doc = await this.utils.load(file.data);
      if (token !== this.fileToken) return;
      const sizes = doc.getPages().map((page) => {
        const box = page.getCropBox();
        const rot = ((page.getRotation().angle % 360) + 360) % 360;
        return rot === 90 || rot === 270
          ? { width: box.height, height: box.width }
          : { width: box.width, height: box.height };
      });
      this.pageCount.set(doc.getPageCount());
      this.pageSizes.set(sizes);
      this.previewPage.set(1);
      this.file.set(file);
    } catch (err) {
      if (token !== this.fileToken) return;
      this.toasts.error(err instanceof Error ? err.message : 'Could not open the PDF.');
    }
  }

  clearFile(): void {
    this.fileToken++;
    this.file.set(null);
    this.pageCount.set(0);
    this.pageSizes.set([]);
    this.previewPage.set(1);
  }

  togglePreview(): void {
    this.showPreview.update((v) => !v);
  }

  setUniform(value: number): void {
    this.top.set(value);
    this.right.set(value);
    this.bottom.set(value);
    this.left.set(value);
  }

  async apply(): Promise<void> {
    const file = this.file();
    if (!file) return;
    const rangeText = this.range().trim();
    const indices = rangeText
      ? this.utils.pageRange(rangeText, this.pageCount())
      : null;
    if (rangeText && indices && indices.length === 0) {
      this.toasts.warning('The page range did not match any pages.');
      return;
    }

    const targets = indices ?? this.utils.allPages(this.pageCount());
    const sizes = this.pageSizes();
    for (const index of targets) {
      const size = sizes[index];
      if (!size) continue;
      if (
        size.width - this.left() - this.right() <= 20 ||
        size.height - this.top() - this.bottom() <= 20
      ) {
        this.toasts.warning(
          `The crop leaves too little area on page ${index + 1}. Reduce the margins.`,
        );
        return;
      }
    }

    this.busy.set(true);
    try {
      const bytes = await this.worker.cropMargins(
        new Uint8Array(file.data),
        {
          top: this.top(),
          right: this.right(),
          bottom: this.bottom(),
          left: this.left(),
        },
        indices,
      );
      this.busy.set(false);
      if (
        await this.utils.confirmAndDownload(
          bytes,
          `${this.utils.parseFilename(file.name)}-cropped.pdf`,
        )
      ) {
        this.toasts.success('Crop applied.');
      }
    } catch (err) {
      this.toasts.error(err instanceof Error ? err.message : 'Crop failed.');
    } finally {
      this.busy.set(false);
    }
  }
}
