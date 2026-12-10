import { Component, OnDestroy, inject, signal } from '@angular/core';
import { PDFDocument, degrees } from 'pdf-lib';
import {
  CdkDragDrop,
  DragDropModule,
  moveItemInArray,
} from '@angular/cdk/drag-drop';
import { LoadedFile } from '../../core/models/file.models';
import {
  PdfRenderService,
  releaseCanvas,
} from '../../core/services/pdf/pdf-render.service';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { PdfWorkerService } from '../../core/services/worker/pdf-worker.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';
import { ToolShellComponent } from '../../shared/components/tool-shell/tool-shell.component';
import { PdfRenderHostComponent } from '../../shared/components/pdf-render-host/pdf-render-host.component';

interface OrganizePage {
  readonly id: string;
  readonly sourceIndex: number;
  rotation: 0 | 90 | 180 | 270;
  readonly image: string;
}

@Component({
  selector: 'app-organize',
  standalone: true,
  imports: [DragDropModule, ToolShellComponent, PdfRenderHostComponent],
  template: `
    <app-pdf-render-host [src]="docUrl()" (pagesLoaded)="onPagesLoaded()"></app-pdf-render-host>

    <app-tool-shell
      [config]="config"
      [file]="file()"
      accent="organize"
      accentLabel="Organize Suite"
      landingTitle="Organize PDF pages visually"
      landingSubtitle="Drag to reorder, rotate, duplicate or delete pages, and append pages from another PDF. Nothing leaves your browser."
      [features]="[
        { icon: 'fa-solid fa-up-down-left-right', text: 'Drag to reorder' },
        { icon: 'fa-solid fa-rotate', text: 'Rotate pages' },
        { icon: 'fa-solid fa-plus', text: 'Append another PDF' }
      ]"
      (filesLoaded)="onFileLoaded($event)"
      (clearFile)="clearFile()"
    >
      <div toolForm class="pf-tool-form">
        <div class="organize-toolbar">
          <div class="pf-tool-actions">
            <button type="button" class="pf-btn pf-btn--ghost pf-btn--sm" (click)="selectAddFile()">
              <i class="fa-solid fa-plus"></i>
              <span>Add pages from PDF</span>
            </button>
            <button type="button" class="pf-btn pf-btn--ghost pf-btn--sm" (click)="selectAll()">
              <i class="fa-solid fa-check-double"></i>
              <span>Select all</span>
            </button>
            @if (selected().size > 0) {
              <button type="button" class="pf-btn pf-btn--ghost pf-btn--sm" (click)="clearSelection()">
                <i class="fa-solid fa-xmark"></i>
                <span>Clear ({{ selected().size }})</span>
              </button>
              <span class="organize-divider" aria-hidden="true"></span>
              <button type="button" class="pf-btn pf-btn--ghost pf-btn--sm" (click)="rotateSelected(-90)">
                <i class="fa-solid fa-rotate-left"></i>
                <span>Rotate left</span>
              </button>
              <button type="button" class="pf-btn pf-btn--ghost pf-btn--sm" (click)="rotateSelected(90)">
                <i class="fa-solid fa-rotate-right"></i>
                <span>Rotate right</span>
              </button>
              <button type="button" class="pf-btn pf-btn--ghost pf-btn--sm" (click)="duplicateSelected()">
                <i class="fa-solid fa-clone"></i>
                <span>Duplicate</span>
              </button>
              <button type="button" class="pf-btn pf-btn--ghost pf-btn--sm" (click)="removeSelected()">
                <i class="fa-solid fa-trash-can"></i>
                <span>Delete</span>
              </button>
            }
          </div>
          <span class="organize-count">{{ pages().length }} pages</span>
        </div>

        <div class="pf-tool-note">
          <i class="fa-solid fa-circle-info"></i>
          <span>
            Drag the handle to reorder. Select cards to rotate, duplicate or delete them. The export is
            rebuilt in the order shown here.
          </span>
        </div>

        @if (loadingThumbs()) {
          <div class="pf-tool-note">
            <i class="fa-solid fa-circle-notch fa-spin"></i>
            <span>Rendering page thumbnails…</span>
          </div>
        }

        <div
          class="organize-grid"
          cdkDropList
          [cdkDropListData]="pages()"
          (cdkDropListDropped)="onDrop($event)"
        >
          @for (page of pages(); track page.id; let index = $index) {
            <article class="organize-card" cdkDrag [class.is-selected]="selected().has(page.id)">
              <div class="organize-card__preview" (click)="toggleSelected(page.id)">
                @if (page.image) {
                  <img
                    [src]="page.image"
                    [style.transform]="'rotate(' + page.rotation + 'deg)'"
                    [alt]="'Page ' + (index + 1)"
                  />
                } @else {
                  <span class="organize-card__placeholder">
                    <i class="fa-solid fa-circle-notch fa-spin"></i>
                  </span>
                }
                <span class="organize-card__index">{{ index + 1 }}</span>
                <span class="organize-card__check" aria-hidden="true">
                  <i class="fa-solid fa-check"></i>
                </span>
              </div>
              <div class="organize-card__actions">
                <button type="button" title="Drag to reorder" [attr.aria-label]="'Drag page ' + (index + 1) + ' to reorder'" cdkDragHandle>
                  <i class="fa-solid fa-up-down-left-right"></i>
                </button>
                <button type="button" title="Rotate left" [attr.aria-label]="'Rotate page ' + (index + 1) + ' left'" (click)="rotate(page.id, -90)">
                  <i class="fa-solid fa-rotate-left"></i>
                </button>
                <button type="button" title="Rotate right" [attr.aria-label]="'Rotate page ' + (index + 1) + ' right'" (click)="rotate(page.id, 90)">
                  <i class="fa-solid fa-rotate-right"></i>
                </button>
                <button type="button" title="Duplicate" [attr.aria-label]="'Duplicate page ' + (index + 1)" (click)="duplicate(page.id)">
                  <i class="fa-solid fa-clone"></i>
                </button>
                <button type="button" title="Delete" [attr.aria-label]="'Delete page ' + (index + 1)" (click)="remove(page.id)">
                  <i class="fa-solid fa-trash-can"></i>
                </button>
              </div>
            </article>
          }
        </div>
      </div>

      <div toolActions>
        <button type="button" class="pf-btn pf-btn--primary" [disabled]="busy() || !pages().length" (click)="exportPdf()">
          @if (busy()) {
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Building PDF…</span>
          } @else {
            <i class="fa-solid fa-download"></i>
            <span>Export organized PDF</span>
          }
        </button>
      </div>
    </app-tool-shell>
  `,
  styleUrl: './organize.component.scss',
})
export class OrganizeComponent implements OnDestroy {
  private readonly render = inject(PdfRenderService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly worker = inject(PdfWorkerService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('organize');
  readonly file = signal<LoadedFile | null>(null);
  readonly workingBytes = signal<Uint8Array | null>(null);
  readonly pageCount = signal(0);
  readonly pages = signal<OrganizePage[]>([]);
  readonly selected = signal<ReadonlySet<string>>(new Set());
  readonly docUrl = signal<string | null>(null);
  readonly loadingThumbs = signal(false);
  readonly busy = signal(false);
  private loadToken = 0;

  async onFileLoaded(files: LoadedFile[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    const token = ++this.loadToken;
    try {
      const bytes = new Uint8Array(file.data);
      const doc = await this.utils.load(bytes);
      if (token !== this.loadToken) return;
      const count = doc.getPageCount();
      const placeholders: OrganizePage[] = Array.from(
        { length: count },
        (_, sourceIndex) => ({
          id: crypto.randomUUID(),
          sourceIndex,
          rotation: 0,
          image: '',
        }),
      );
      this.file.set(file);
      this.workingBytes.set(bytes);
      this.pageCount.set(count);
      this.pages.set(placeholders);
      this.selected.set(new Set());
      const previousDoc = this.render.document;
      this.setDocUrl(bytes);
      await this.render.waitForNewDocument(previousDoc, count);
      if (token !== this.loadToken) return;
      await this.renderThumbnails(placeholders, token);
    } catch (err) {
      if (token !== this.loadToken) return;
      this.toasts.error(err instanceof Error ? err.message : 'Could not open the PDF.');
    }
  }

  clearFile(): void {
    this.loadToken++;
    const url = this.docUrl();
    if (url) URL.revokeObjectURL(url);
    this.docUrl.set(null);
    this.file.set(null);
    this.workingBytes.set(null);
    this.pageCount.set(0);
    this.pages.set([]);
    this.selected.set(new Set());
    this.loadingThumbs.set(false);
  }

  onPagesLoaded(): void {}

  private async renderThumbnails(
    targets: readonly OrganizePage[],
    token: number,
  ): Promise<void> {
    this.loadingThumbs.set(true);
    try {
      await this.render.waitUntilReady();
      for (const target of targets) {
        if (token !== this.loadToken) return;
        const pageNumber = target.sourceIndex + 1;
        const size = await this.render.getPageSize(pageNumber);
        const scale = Math.max(0.15, Math.min(0.7, 170 / Math.max(1, size.width)));
        const canvas = await this.render.renderPage(pageNumber, scale, 0);
        let image = '';
        try {
          image = canvas.toDataURL('image/jpeg', 0.85);
        } finally {
          releaseCanvas(canvas);
        }
        if (token !== this.loadToken) return;
        this.pages.update((list) =>
          list.map((item) =>
            item.sourceIndex === target.sourceIndex && !item.image
              ? { ...item, image }
              : item,
          ),
        );
      }
    } catch (err) {
      if (token !== this.loadToken) return;
      this.toasts.error(err instanceof Error ? err.message : 'Could not render page thumbnails.');
    } finally {
      if (token === this.loadToken) {
        this.loadingThumbs.set(false);
      }
    }
  }

  toggleSelected(id: string): void {
    const set = new Set(this.selected());
    if (set.has(id)) set.delete(id);
    else set.add(id);
    this.selected.set(set);
  }

  selectAll(): void {
    this.selected.set(new Set(this.pages().map((page) => page.id)));
  }

  clearSelection(): void {
    this.selected.set(new Set());
  }

  rotateSelected(delta: number): void {
    const selected = this.selected();
    if (!selected.size) return;
    this.pages.update((pages) =>
      pages.map((page) =>
        selected.has(page.id)
          ? {
              ...page,
              rotation: (((page.rotation + delta) % 360 + 360) % 360) as 0 | 90 | 180 | 270,
            }
          : page,
      ),
    );
  }

  duplicateSelected(): void {
    const selected = this.selected();
    if (!selected.size) return;
    this.pages.update((pages) => {
      const next: OrganizePage[] = [];
      for (const page of pages) {
        next.push(page);
        if (selected.has(page.id)) {
          next.push({ ...page, id: crypto.randomUUID() });
        }
      }
      return next;
    });
  }

  removeSelected(): void {
    const selected = this.selected();
    if (!selected.size) return;
    const remaining = this.pages().filter((page) => !selected.has(page.id));
    if (!remaining.length) {
      this.toasts.warning('At least one page must remain.');
      return;
    }
    this.pages.set(remaining);
    this.selected.set(new Set());
  }

  rotate(id: string, delta: number): void {
    this.pages.update((pages) =>
      pages.map((page) =>
        page.id === id
          ? {
              ...page,
              rotation: (((page.rotation + delta) % 360 + 360) % 360) as 0 | 90 | 180 | 270,
            }
          : page,
      ),
    );
  }

  duplicate(id: string): void {
    this.pages.update((pages) => {
      const index = pages.findIndex((page) => page.id === id);
      if (index < 0) return pages;
      const copy = { ...pages[index], id: crypto.randomUUID() };
      const next = [...pages];
      next.splice(index + 1, 0, copy);
      return next;
    });
  }

  remove(id: string): void {
    if (this.pages().length <= 1) {
      this.toasts.warning('At least one page must remain.');
      return;
    }
    this.pages.update((pages) => pages.filter((page) => page.id !== id));
    const set = new Set(this.selected());
    set.delete(id);
    this.selected.set(set);
  }

  onDrop(event: CdkDragDrop<OrganizePage[]>): void {
    this.pages.update((pages) => {
      const copy = [...pages];
      moveItemInArray(copy, event.previousIndex, event.currentIndex);
      return copy;
    });
  }

  selectAddFile(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) void this.appendPdf(file);
    });
    input.click();
  }

  private async appendPdf(file: File): Promise<void> {
    const working = this.workingBytes();
    if (!working) return;
    const token = ++this.loadToken;
    try {
      const addedBytes = new Uint8Array(await file.arrayBuffer());
      const addedDoc = await this.utils.load(addedBytes);
      if (token !== this.loadToken) return;
      const addedPages = addedDoc.getPageCount();
      const before = this.pageCount();
      const next = await this.worker.insertPages(working, addedBytes, before);
      if (token !== this.loadToken) return;
      const placeholders: OrganizePage[] = Array.from(
        { length: addedPages },
        (_, offset) => ({
          id: crypto.randomUUID(),
          sourceIndex: before + offset,
          rotation: 0,
          image: '',
        }),
      );
      this.workingBytes.set(next);
      this.pageCount.set(before + addedPages);
      this.pages.update((existing) => [...existing, ...placeholders]);
      const previousDoc = this.render.document;
      this.setDocUrl(next);
      await this.render.waitForNewDocument(previousDoc, this.pageCount());
      if (token !== this.loadToken) return;
      await this.renderThumbnails(placeholders, token);
      if (token === this.loadToken) {
        this.toasts.success(`Added ${addedPages} page(s) from ${file.name}.`);
      }
    } catch (err) {
      if (token !== this.loadToken) return;
      this.toasts.error(err instanceof Error ? err.message : 'Could not append the PDF.');
    }
  }

  async exportPdf(): Promise<void> {
    const working = this.workingBytes();
    const pages = this.pages();
    const file = this.file();
    if (!working || !pages.length || !file) return;
    this.busy.set(true);
    try {
      const source = await PDFDocument.load(working, { ignoreEncryption: true });
      const output = await PDFDocument.create();
      output.setProducer('iPDFEditor page organizer');
      output.setCreator('iPDFEditor');
      for (const item of pages) {
        const [copied] = await output.copyPages(source, [item.sourceIndex]);
        if (!copied) continue;
        const baseRotation = copied.getRotation().angle;
        copied.setRotation(
          degrees((((baseRotation + item.rotation) % 360) + 360) % 360),
        );
        output.addPage(copied);
      }
      const bytes = new Uint8Array(await output.save({ useObjectStreams: true }));
      this.busy.set(false);
      if (
        await this.utils.confirmAndDownload(
          bytes,
          `${this.utils.parseFilename(file.name)}-organized.pdf`,
        )
      ) {
        this.toasts.success('Organized PDF exported.');
      }
    } catch (err) {
      this.toasts.error(err instanceof Error ? err.message : 'Could not export the PDF.');
    } finally {
      this.busy.set(false);
    }
  }

  private setDocUrl(bytes: Uint8Array): void {
    const previous = this.docUrl();
    if (previous) URL.revokeObjectURL(previous);
    this.docUrl.set(
      URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' })),
    );
  }

  ngOnDestroy(): void {
    this.loadToken++;
    const url = this.docUrl();
    if (url) URL.revokeObjectURL(url);
  }
}
