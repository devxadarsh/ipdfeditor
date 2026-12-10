import {
  Component,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { NgClass } from '@angular/common';
import { LoadedFile } from '../../core/models/file.models';
import { PdfWorkerService } from '../../core/services/worker/pdf-worker.service';
import { ToastService } from '../../core/services/toast.service';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { toolSeo } from '../../core/constants/tool-seo';
import { ToolShellComponent } from '../../shared/components/tool-shell/tool-shell.component';
import { PdfPagePreviewComponent } from '../../shared/components/pdf-page-preview/pdf-page-preview.component';

@Component({
  selector: 'app-rotate',
  standalone: true,
  imports: [NgClass, ToolShellComponent, PdfPagePreviewComponent],
  template: `
    <app-tool-shell
      [config]="config"
      [file]="file()"
      accent="edit"
      accentLabel="Edit Suite"
      landingTitle="Rotate PDF pages"
      landingSubtitle="Fix sideways scans or change page orientation. Choose all pages or a custom range."
      [features]="[
        { icon: 'fa-solid fa-rotate', text: '90° / 180° / 270°' },
        { icon: 'fa-solid fa-list-ol', text: 'Selected pages' },
        { icon: 'fa-solid fa-lock', text: 'Local processing' }
      ]"
      (filesLoaded)="onFileLoaded($event)"
      (clearFile)="clearFile()"
    >
      <div toolForm class="pf-preview-workspace" [class.pf-preview-workspace--with-preview]="showPreview()">
        <div class="pf-tool-form">
          <div class="pf-preview-toggle-bar">
            <div class="pf-preview-toggle-bar__copy">
              <strong>Live rotation preview</strong>
              <span>Verify page orientation before saving</span>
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

          <div class="pf-tool-field">
            <span>Rotation</span>
            <div class="pf-tool-seg">
              @for (option of rotations; track option.value) {
                <button
                  type="button"
                  [class.is-active]="rotation() === option.value"
                  (click)="rotation.set(option.value)"
                >
                  <i [ngClass]="option.icon"></i>
                  {{ option.label }}
                </button>
              }
            </div>
          </div>

          <div class="pf-tool-field">
            <span>Pages</span>
            <div class="pf-tool-seg">
              <button type="button" [class.is-active]="scope() === 'all'" (click)="scope.set('all')">
                <i class="fa-solid fa-file-lines"></i> All pages
              </button>
              <button type="button" [class.is-active]="scope() === 'selected'" (click)="scope.set('selected')">
                <i class="fa-solid fa-list-check"></i> Selected pages
              </button>
            </div>
          </div>

          @if (scope() === 'selected') {
            <label class="pf-tool-field">
              <span>Page range</span>
              <input
                type="text"
                [value]="range()"
                (input)="range.set($any($event.target).value)"
                placeholder="e.g. 1, 3-5, 8"
              />
            </label>
          }

          <div class="pf-tool-note">
            <i class="fa-solid fa-circle-info"></i>
            <span>
              {{ pageCount() }} page{{ pageCount() === 1 ? '' : 's' }} detected.
              Rotation is applied to the PDF page metadata and does not re-render the content.
            </span>
          </div>
        </div>

        <app-pdf-page-preview
          [file]="file()"
          [pageSizes]="pageSizes()"
          [showPreview]="showPreview()"
          [(currentPage)]="previewPage"
          title="Orientation Preview"
          [included]="previewPageIncluded()"
          [includedLabel]="rotationLabel()"
          excludedLabel="Unchanged (outside range)"
          [firstMatchingPage]="firstMatchingPage()"
          [excludedHint]="'Page ' + previewPage() + ' is outside the selected range (' + range().trim() + ').'"
          [emptyRangeWarning]="hasEmptyCustomRange() ? 'The entered page range does not match any page in this document.' : ''"
          [previewRotation]="effectivePreviewRotation()"
        ></app-pdf-page-preview>
      </div>

      <div toolActions>
        <button
          type="button"
          class="pf-btn pf-btn--primary"
          [disabled]="busy() || !file()"
          (click)="rotate()"
        >
          @if (busy()) {
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Rotating…</span>
          } @else {
            <i class="fa-solid fa-rotate"></i>
            <span>Rotate &amp; download</span>
          }
        </button>
      </div>
    </app-tool-shell>
  `,
  styles: [':host { display: block; }'],
})
export class RotateComponent {
  private readonly worker = inject(PdfWorkerService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('rotate');
  readonly file = signal<LoadedFile | null>(null);
  readonly pageCount = signal(0);
  readonly pageSizes = signal<readonly { width: number; height: number }[]>([]);
  readonly rotation = signal<90 | 180 | 270>(90);
  readonly scope = signal<'all' | 'selected'>('all');
  readonly range = signal('1');
  readonly busy = signal(false);

  readonly showPreview = signal(true);
  readonly previewPage = signal(1);
  readonly preview = viewChild(PdfPagePreviewComponent);

  private fileToken = 0;

  readonly rotations = [
    { value: 90 as const, label: '90° right', icon: 'fa-solid fa-rotate-right' },
    { value: 180 as const, label: '180°', icon: 'fa-solid fa-rotate' },
    { value: 270 as const, label: '90° left', icon: 'fa-solid fa-rotate-left' },
  ];

  readonly parsedRangeIndices = computed<number[] | null>(() => {
    const total = this.pageCount();
    if (!total || this.scope() === 'all') return null;
    return this.utils.pageRange(this.range(), total);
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

  readonly effectivePreviewRotation = computed<0 | 90 | 180 | 270>(() =>
    this.previewPageIncluded() ? this.rotation() : 0,
  );

  readonly rotationLabel = computed<string>(() => {
    const found = this.rotations.find((r) => r.value === this.rotation());
    return found ? `Rotated ${found.label}` : `Rotated ${this.rotation()}°`;
  });

  async onFileLoaded(files: LoadedFile[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    const token = ++this.fileToken;
    try {
      const doc = await this.utils.load(file.data);
      if (token !== this.fileToken) return;
      const sizes = doc.getPages().map((page) => {
        const box = page.getSize();
        const rot = ((page.getRotation().angle % 360) + 360) % 360;
        return rot === 90 || rot === 270
          ? { width: box.height, height: box.width }
          : { width: box.width, height: box.height };
      });
      this.pageCount.set(doc.getPageCount());
      this.pageSizes.set(sizes);
      this.range.set(`1-${doc.getPageCount()}`);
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

  async rotate(): Promise<void> {
    const file = this.file();
    if (!file) return;
    this.busy.set(true);
    try {
      const indices =
        this.scope() === 'all'
          ? this.utils.allPages(this.pageCount())
          : this.utils.pageRange(this.range(), this.pageCount());
      if (!indices.length) {
        this.toasts.warning('Select at least one page to rotate.');
        return;
      }
      const bytes = await this.worker.rotatePages(
        new Uint8Array(file.data),
        indices,
        this.rotation(),
      );
      this.busy.set(false);
      if (
        await this.utils.confirmAndDownload(
          bytes,
          `${this.utils.parseFilename(file.name)}-rotated.pdf`,
        )
      ) {
        this.toasts.success(`Rotated ${indices.length} page(s).`);
      }
    } catch (err) {
      this.toasts.error(err instanceof Error ? err.message : 'Rotation failed.');
    } finally {
      this.busy.set(false);
    }
  }
}
