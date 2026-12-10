import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { LoadedFile } from '../../core/models/file.models';
import { FileDropzoneComponent } from '../../shared/components/dropzone/file-dropzone.component';
import { BreadcrumbsComponent } from '../../shared/components/breadcrumbs/breadcrumbs.component';
import { ToolSeoContentComponent } from '../../shared/components/tool-seo-content/tool-seo-content.component';
import { PdfRenderHostComponent } from '../../shared/components/pdf-render-host/pdf-render-host.component';
import {
  PdfRenderService,
  releaseCanvas,
} from '../../core/services/pdf/pdf-render.service';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { SeoService } from '../../core/services/seo/seo.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';
import {
  DiffSegment,
  diffStats,
  diffWords,
} from '../../core/utilities/diff.util';

interface SideRender {
  readonly images: string[];
  readonly texts: string[];
}

const MAX_COMPARE_PAGES = 50;

@Component({
  selector: 'app-compare',
  standalone: true,
  imports: [
    FileDropzoneComponent,
    BreadcrumbsComponent,
    ToolSeoContentComponent,
    PdfRenderHostComponent,
  ],
  templateUrl: './compare.component.html',
  styleUrl: './compare.component.scss',
})
export class CompareComponent implements OnDestroy {
  private readonly render = inject(PdfRenderService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly seo = inject(SeoService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('compare');
  readonly fileA = signal<LoadedFile | null>(null);
  readonly fileB = signal<LoadedFile | null>(null);
  readonly urlA = signal<string | null>(null);
  readonly urlB = signal<string | null>(null);
  readonly activeSide = signal<'a' | 'b' | null>(null);
  readonly preparing = signal(false);
  readonly prepared = signal(false);
  readonly page = signal(1);
  readonly pagesA = signal(0);
  readonly pagesB = signal(0);
  readonly imagesA = signal<readonly string[]>([]);
  readonly imagesB = signal<readonly string[]>([]);
  readonly textsA = signal<readonly string[]>([]);
  readonly textsB = signal<readonly string[]>([]);
  readonly showVisualDiff = signal(false);
  readonly visualDiffUrl = signal<string | null>(null);
  private runId = 0;

  readonly hostSrc = computed(() => {
    const side = this.activeSide();
    if (side === 'a') return this.urlA();
    if (side === 'b') return this.urlB();
    return null;
  });

  constructor() {
    this.seo.updatePage(this.config);
  }
  readonly pageCount = computed(() =>
    Math.max(this.pagesA(), this.pagesB(), 1),
  );
  readonly currentImageA = computed(
    () => this.imagesA()[this.page() - 1] ?? null,
  );
  readonly currentImageB = computed(
    () => this.imagesB()[this.page() - 1] ?? null,
  );
  readonly currentTextA = computed(
    () => this.textsA()[this.page() - 1] ?? '',
  );
  readonly currentTextB = computed(
    () => this.textsB()[this.page() - 1] ?? '',
  );
  readonly diff = computed<readonly DiffSegment[]>(() =>
    diffWords(this.currentTextA().slice(0, 80_000), this.currentTextB().slice(0, 80_000)),
  );
  readonly stats = computed(() => diffStats(this.diff()));

  onPagesLoaded(): void {}

  async onFileA(files: LoadedFile[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    this.replaceUrl('a', file);
    this.fileA.set(file);
    await this.tryPrepare();
  }

  async onFileB(files: LoadedFile[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    this.replaceUrl('b', file);
    this.fileB.set(file);
    await this.tryPrepare();
  }

  async tryPrepare(): Promise<void> {
    if (!this.fileA() || !this.fileB() || this.preparing()) return;
    const currentRun = ++this.runId;
    this.preparing.set(true);
    this.prepared.set(false);
    this.visualDiffUrl.set(null);
    this.showVisualDiff.set(false);
    try {
      const docA = await this.utils.load(this.fileA()!.data);
      const docB = await this.utils.load(this.fileB()!.data);
      if (currentRun !== this.runId) return;
      this.pagesA.set(docA.getPageCount());
      this.pagesB.set(docB.getPageCount());
      const limit = Math.min(
        Math.max(docA.getPageCount(), docB.getPageCount()),
        MAX_COMPARE_PAGES,
      );
      if (
        Math.max(docA.getPageCount(), docB.getPageCount()) > MAX_COMPARE_PAGES
      ) {
        this.toasts.warning(
          `Comparing the first ${MAX_COMPARE_PAGES} pages to protect browser memory.`,
        );
      }

      const a = await this.renderSide('a', docA.getPageCount(), limit, currentRun);
      if (currentRun !== this.runId) return;
      const b = await this.renderSide('b', docB.getPageCount(), limit, currentRun);
      if (currentRun !== this.runId) return;
      this.imagesA.set(a.images);
      this.textsA.set(a.texts);
      this.imagesB.set(b.images);
      this.textsB.set(b.texts);
      this.page.set(1);
      this.prepared.set(true);
      this.toasts.success('Documents ready to compare.');
    } catch (err) {
      if (currentRun !== this.runId) return;
      this.toasts.error(
        err instanceof Error ? err.message : 'Could not compare these documents.',
      );
    } finally {
      if (currentRun === this.runId) {
        this.preparing.set(false);
      }
    }
  }

  private async renderSide(
    side: 'a' | 'b',
    totalPages: number,
    limit: number,
    currentRun: number,
  ): Promise<SideRender> {
    const previous = this.render.document;
    this.activeSide.set(side);
    await this.render.waitForNewDocument(previous, totalPages);
    await this.render.waitUntilReady();
    const images: string[] = [];
    const texts: string[] = [];
    for (let pageNumber = 1; pageNumber <= limit; pageNumber++) {
      if (currentRun !== this.runId) return { images, texts };
      if (pageNumber <= totalPages) {
        const canvas = await this.render.renderPage(pageNumber, 1.1, 0);
        try {
          images.push(canvas.toDataURL('image/jpeg', 0.88));
        } finally {
          releaseCanvas(canvas);
        }
        texts.push(await this.render.getPageText(pageNumber));
      } else {
        images.push('');
        texts.push('');
      }
    }
    return { images, texts };
  }


  private replaceUrl(side: 'a' | 'b', file: LoadedFile): void {
    const previous = side === 'a' ? this.urlA() : this.urlB();
    if (previous) URL.revokeObjectURL(previous);
    const url = URL.createObjectURL(
      new Blob([file.data], { type: 'application/pdf' }),
    );
    if (side === 'a') this.urlA.set(url);
    else this.urlB.set(url);
  }

  previousPage(): void {
    if (this.page() <= 1) return;
    this.page.update((page) => page - 1);
    this.visualDiffUrl.set(null);
  }

  nextPage(): void {
    if (this.page() >= this.pageCount()) return;
    this.page.update((page) => page + 1);
    this.visualDiffUrl.set(null);
  }

  async toggleVisualDiff(): Promise<void> {
    if (this.showVisualDiff()) {
      this.showVisualDiff.set(false);
      return;
    }
    if (!this.currentImageA() || !this.currentImageB()) {
      this.toasts.warning('Both documents need a page at this position for a visual diff.');
      return;
    }
    try {
      this.visualDiffUrl.set(
        await this.buildVisualDiff(this.currentImageA()!, this.currentImageB()!),
      );
      this.showVisualDiff.set(true);
    } catch {
      this.toasts.error('Could not render the visual diff.');
    }
  }

  reset(): void {
    this.runId++;
    const a = this.urlA();
    const b = this.urlB();
    if (a) URL.revokeObjectURL(a);
    if (b) URL.revokeObjectURL(b);
    this.activeSide.set(null);
    this.urlA.set(null);
    this.urlB.set(null);
    this.fileA.set(null);
    this.fileB.set(null);
    this.prepared.set(false);
    this.preparing.set(false);
    this.imagesA.set([]);
    this.imagesB.set([]);
    this.textsA.set([]);
    this.textsB.set([]);
    this.visualDiffUrl.set(null);
    this.showVisualDiff.set(false);
  }

  private async buildVisualDiff(aUrl: string, bUrl: string): Promise<string> {
    const [a, b] = await Promise.all([loadImage(aUrl), loadImage(bUrl)]);
    const width = Math.min(1000, Math.max(a.naturalWidth, b.naturalWidth));
    const height = Math.max(
      1,
      Math.round((Math.max(a.naturalHeight, b.naturalHeight) * width) / Math.max(1, a.naturalWidth)),
    );
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(a, 0, 0, width, height);
      ctx.globalCompositeOperation = 'difference';
      ctx.drawImage(b, 0, 0, width, height);
      return canvas.toDataURL('image/png');
    } finally {
      releaseCanvas(canvas);
    }
  }

  ngOnDestroy(): void {
    this.runId++;
    const a = this.urlA();
    const b = this.urlB();
    if (a) URL.revokeObjectURL(a);
    if (b) URL.revokeObjectURL(b);
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not load a preview image.'));
    image.src = src;
  });
}
