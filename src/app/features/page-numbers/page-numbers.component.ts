import {
  Component,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { NgClass } from '@angular/common';
import { LoadedFile } from '../../core/models/file.models';
import {
  PageNumberFormat,
  PageNumberOptions,
  PdfOverlayService,
  computePageNumberPosition,
  resolvePageNumberText,
} from '../../core/services/pdf/pdf-overlay.service';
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
  selector: 'app-page-numbers',
  standalone: true,
  imports: [NgClass, ToolShellComponent, PdfPagePreviewComponent],
  template: `
    <app-tool-shell
      [config]="config"
      [file]="file()"
      accent="edit"
      accentLabel="Edit Suite"
      landingTitle="Add page numbers to a PDF"
      landingSubtitle="Choose the format, position, starting number and typography. Everything runs locally."
      [features]="[
        { icon: 'fa-solid fa-list-ol', text: 'Custom formats' },
        { icon: 'fa-solid fa-arrows-up-down', text: 'Header or footer' },
        { icon: 'fa-solid fa-font', text: 'Typography control' }
      ]"
      (filesLoaded)="onFileLoaded($event)"
      (clearFile)="clearFile()"
    >
      <div toolForm class="pf-preview-workspace" [class.pf-preview-workspace--with-preview]="showPreview()">
        <div class="pf-tool-form">
          <div class="pf-preview-toggle-bar">
            <div class="pf-preview-toggle-bar__copy">
              <strong>Live PDF preview</strong>
              <span>Verify label format, margin, alignment and skip rules before exporting</span>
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
              <span>Format</span>
              <select [value]="format()" (change)="format.set($any($event.target).value)">
                <option value="n">1</option>
                <option value="n-of-total">1 / 10</option>
                <option value="page-n">Page 1</option>
                <option value="page-n-of-total">Page 1 of 10</option>
              </select>
            </label>

            <label class="pf-tool-field">
              <span>Start at</span>
              <input
                type="number"
                min="1"
                [value]="startAt()"
                (input)="startAt.set(Math.max(1, +$any($event.target).value || 1))"
              />
            </label>

            <div class="pf-tool-field">
              <span>Position</span>
              <div class="pf-tool-seg">
                <button type="button" [class.is-active]="position() === 'bottom'" (click)="position.set('bottom')">
                  <i class="fa-solid fa-arrow-down"></i> Footer
                </button>
                <button type="button" [class.is-active]="position() === 'top'" (click)="position.set('top')">
                  <i class="fa-solid fa-arrow-up"></i> Header
                </button>
              </div>
            </div>

            <div class="pf-tool-field">
              <span>Alignment</span>
              <div class="pf-tool-seg">
                @for (option of alignments; track option.value) {
                  <button
                    type="button"
                    [class.is-active]="align() === option.value"
                    (click)="align.set(option.value)"
                    [attr.aria-label]="option.value + ' alignment'"
                    [title]="option.value + ' alignment'"
                  >
                    <i [ngClass]="option.icon"></i>
                  </button>
                }
              </div>
            </div>

            <label class="pf-tool-field">
              <span>Font size ({{ fontSize() }}pt)</span>
              <input
                type="range"
                min="6"
                max="32"
                [value]="fontSize()"
                (input)="fontSize.set(+$any($event.target).value)"
              />
            </label>

            <label class="pf-tool-field">
              <span>Margin ({{ margin() }}pt)</span>
              <input
                type="range"
                min="6"
                max="80"
                [value]="margin()"
                (input)="margin.set(+$any($event.target).value)"
              />
            </label>

            <label class="pf-tool-field">
              <span>Color</span>
              <input type="color" [value]="color()" (input)="color.set($any($event.target).value)" />
            </label>
          </div>

          <div class="pf-tool-checks">
            <label><input type="checkbox" [checked]="skipFirst()" (change)="skipFirst.set(!skipFirst())" /> Skip first page</label>
          </div>

          <label class="pf-tool-field">
            <span>Pages (leave blank for all)</span>
            <input
              type="text"
              [value]="range()"
              (input)="range.set($any($event.target).value)"
              placeholder="e.g. 2-10"
            />
          </label>

          <div class="pf-tool-note">
            <i class="fa-solid fa-circle-info"></i>
            <span>{{ pageCount() }} pages detected. Page numbers are added as a new PDF text layer.</span>
          </div>
        </div>

        <app-pdf-page-preview
          [file]="file()"
          [pageSizes]="pageSizes()"
          [showPreview]="showPreview()"
          [(currentPage)]="previewPage"
          title="Page Preview"
          [included]="previewPageIncluded()"
          [includedLabel]="currentLabel() ? 'Number: ' + currentLabel() : 'Numbered'"
          [excludedLabel]="excludedLabel()"
          [firstMatchingPage]="firstMatchingPage()"
          [excludedHint]="excludedHint()"
          [emptyRangeWarning]="hasEmptyCustomRange() ? 'The entered page range does not match any page in this document.' : ''"
          [statusText]="statusText()"
          [overlayPainter]="overlayPainter()"
        ></app-pdf-page-preview>
      </div>

      <div toolActions>
        <button type="button" class="pf-btn pf-btn--primary" [disabled]="busy()" (click)="apply()">
          @if (busy()) {
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Adding numbers…</span>
          } @else {
            <i class="fa-solid fa-list-ol"></i>
            <span>Add page numbers</span>
          }
        </button>
      </div>
    </app-tool-shell>
  `,
  styles: [':host { display: block; }'],
})
export class PageNumbersComponent {
  private readonly overlay = inject(PdfOverlayService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('page-numbers');
  readonly file = signal<LoadedFile | null>(null);
  readonly pageCount = signal(0);
  readonly pageSizes = signal<readonly { width: number; height: number }[]>([]);
  readonly format = signal<PageNumberFormat>('n');
  readonly startAt = signal(1);
  readonly position = signal<'top' | 'bottom'>('bottom');
  readonly align = signal<'left' | 'center' | 'right'>('center');
  readonly margin = signal(24);
  readonly fontSize = signal(11);
  readonly color = signal('#333333');
  readonly range = signal('');
  readonly skipFirst = signal(false);
  readonly busy = signal(false);

  readonly showPreview = signal(true);
  readonly previewPage = signal(1);
  readonly preview = viewChild(PdfPagePreviewComponent);

  private fileToken = 0;

  readonly alignments = [
    { value: 'left' as const, icon: 'fa-solid fa-align-left' },
    { value: 'center' as const, icon: 'fa-solid fa-align-center' },
    { value: 'right' as const, icon: 'fa-solid fa-align-right' },
  ];

  readonly parsedRangeIndices = computed<number[] | null>(() => {
    const total = this.pageCount();
    const rangeText = this.range().trim();
    if (!total || !rangeText) return null;
    return this.utils.pageRange(rangeText, total);
  });

  readonly targetIndices = computed<number[]>(() => {
    const total = this.pageCount();
    if (!total) return [];
    return this.parsedRangeIndices() ?? this.utils.allPages(total);
  });

  readonly currentLabel = computed<string | null>(() => {
    const total = this.pageCount();
    const page = this.previewPage();
    if (!total || page < 1 || page > total) return null;
    return resolvePageNumberText({
      pageIndex: page - 1,
      totalPages: total,
      targetIndices: this.targetIndices(),
      format: this.format(),
      startAt: this.startAt(),
      skipFirst: this.skipFirst(),
    });
  });

  readonly previewPageIncluded = computed<boolean>(() => this.currentLabel() !== null);

  readonly firstMatchingPage = computed<number | null>(() => {
    const skip = this.skipFirst();
    const first = this.targetIndices().find((idx) => !(skip && idx === 0));
    return first === undefined ? null : first + 1;
  });

  readonly hasEmptyCustomRange = computed<boolean>(() => {
    const parsed = this.parsedRangeIndices();
    return parsed !== null && parsed.length === 0;
  });

  readonly excludedLabel = computed<string>(() =>
    this.skipFirst() && this.previewPage() === 1 ? 'First page skipped' : 'Skipped by range',
  );

  readonly excludedHint = computed<string>(() =>
    this.skipFirst() && this.previewPage() === 1
      ? 'Page 1 is skipped because "Skip first page" is checked.'
      : `Page ${this.previewPage()} is outside the page range (${this.range().trim()}).`,
  );

  readonly statusText = computed<string>(() => {
    const label = this.currentLabel();
    if (!label) return '';
    return `Placement: ${this.position()} ${this.align()}, ${this.margin()}pt margin, ${this.fontSize()}pt`;
  });

  readonly overlayPainter = computed<PreviewOverlayPainter>(() => {
    const label = this.currentLabel();
    const size = Math.max(6, this.fontSize());
    const margin = Math.max(6, this.margin());
    const position = this.position();
    const align = this.align();
    const color = this.color();

    return (ctx: CanvasRenderingContext2D, frame: PreviewFrameInfo) => {
      if (!frame.included || !label) return;
      ctx.scale(frame.scaleX, frame.scaleY);

      // Subtle dashed margin guide so users can visually judge edge clearance
      if (frame.pageWidth > margin * 2 && frame.pageHeight > margin * 2) {
        ctx.save();
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.25)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(
          margin,
          margin,
          frame.pageWidth - margin * 2,
          frame.pageHeight - margin * 2,
        );
        ctx.restore();
      }

      ctx.font = `${size}px Helvetica, Arial, sans-serif`;
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      const textWidth = ctx.measureText(label).width;
      const { x, y } = computePageNumberPosition({
        pageWidth: frame.pageWidth,
        pageHeight: frame.pageHeight,
        textWidth,
        fontSize: size,
        margin,
        position,
        align,
      });

      ctx.fillText(label, x, frame.pageHeight - y);
    };
  });

  async onFileLoaded(files: LoadedFile[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    const token = ++this.fileToken;
    try {
      const doc = await this.utils.load(file.data);
      if (token !== this.fileToken) return;
      const sizes = doc.getPages().map((page) => page.getSize());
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

  async apply(): Promise<void> {
    const file = this.file();
    if (!file) return;
    this.busy.set(true);
    try {
      const rangeText = this.range().trim();
      const indices = rangeText
        ? this.utils.pageRange(rangeText, this.pageCount())
        : null;
      if (rangeText && indices && indices.length === 0) {
        this.toasts.warning('The page range did not match any pages.');
        return;
      }
      const options: PageNumberOptions = {
        format: this.format(),
        startAt: this.startAt(),
        position: this.position(),
        align: this.align(),
        margin: this.margin(),
        fontSize: this.fontSize(),
        color: this.color(),
        pageIndices: indices,
        skipFirst: this.skipFirst(),
      };
      const bytes = await this.overlay.addPageNumbers(file.data, options);
      this.busy.set(false);
      if (
        await this.utils.confirmAndDownload(
          bytes,
          `${this.utils.parseFilename(file.name)}-numbered.pdf`,
        )
      ) {
        this.toasts.success('Page numbers added.');
      }
    } catch (err) {
      this.toasts.error(err instanceof Error ? err.message : 'Could not add page numbers.');
    } finally {
      this.busy.set(false);
    }
  }

  protected readonly Math = Math;
}
