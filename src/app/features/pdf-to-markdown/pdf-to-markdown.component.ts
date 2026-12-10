import { Component, OnDestroy, inject, signal } from '@angular/core';
import { LoadedFile } from '../../core/models/file.models';
import { PdfRenderService } from '../../core/services/pdf/pdf-render.service';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';
import { ToolShellComponent } from '../../shared/components/tool-shell/tool-shell.component';
import { PdfRenderHostComponent } from '../../shared/components/pdf-render-host/pdf-render-host.component';
import {
  buildMarkdownFromPages,
  MarkdownTextItem,
} from '../../core/utilities/markdown.util';

@Component({
  selector: 'app-pdf-to-markdown',
  standalone: true,
  imports: [ToolShellComponent, PdfRenderHostComponent],
  template: `
    <app-pdf-render-host [src]="docUrl()" (pagesLoaded)="onPagesLoaded()"></app-pdf-render-host>

    <app-tool-shell
      [config]="config"
      [file]="file()"
      accent="convert"
      accentLabel="Convert Suite"
      landingTitle="Convert a PDF into Markdown"
      landingSubtitle="Preserve headings, lists and paragraphs as Markdown for notes and documentation."
      [features]="[
        { icon: 'fa-brands fa-markdown', text: 'Markdown output' },
        { icon: 'fa-solid fa-heading', text: 'Heading detection' },
        { icon: 'fa-solid fa-lock', text: 'Local extraction' }
      ]"
      (filesLoaded)="onFileLoaded($event)"
      (clearFile)="clearFile()"
    >
      <div toolForm class="pf-tool-form">
        <div class="pf-tool-note">
          <i class="fa-solid fa-circle-info"></i>
          <span>
            Extraction uses the PDF's text layer and page positions. Scanned pages without a text
            layer produce little or no Markdown; run <strong>OCR PDF</strong> first for those files.
          </span>
        </div>

        @if (markdown()) {
          <label class="pf-tool-field">
            <span>Markdown preview</span>
            <textarea class="pf-tool-markdown" [value]="markdown()" readonly></textarea>
          </label>
        }
      </div>

      <div toolActions>
        <button type="button" class="pf-btn pf-btn--primary" [disabled]="busy()" (click)="convert()">
          @if (busy()) {
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Converting…</span>
          } @else {
            <i class="fa-brands fa-markdown"></i>
            <span>Convert to Markdown</span>
          }
        </button>
        @if (markdown()) {
          <button type="button" class="pf-btn pf-btn--ghost" (click)="download()">
            <i class="fa-solid fa-download"></i>
            <span>Download .md</span>
          </button>
        }
      </div>
    </app-tool-shell>
  `,
  styles: [
    `
      :host {
        display: block;
      }

      .pf-tool-markdown {
        min-height: 320px;
        font-family: var(--pf-font-mono);
        font-size: 0.8rem;
      }
    `,
  ],
})
export class PdfToMarkdownComponent implements OnDestroy {
  private readonly render = inject(PdfRenderService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('pdf-to-markdown');
  readonly file = signal<LoadedFile | null>(null);
  readonly docUrl = signal<string | null>(null);
  readonly pageCount = signal(0);
  readonly markdown = signal('');
  readonly busy = signal(false);

  async onFileLoaded(files: LoadedFile[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    try {
      const doc = await this.utils.load(file.data);
      this.file.set(file);
      this.pageCount.set(doc.getPageCount());
      this.markdown.set('');
      const previous = this.docUrl();
      if (previous) URL.revokeObjectURL(previous);
      this.docUrl.set(
        URL.createObjectURL(new Blob([file.data], { type: 'application/pdf' })),
      );
    } catch (err) {
      this.toasts.error(err instanceof Error ? err.message : 'Could not open the PDF.');
    }
  }

  clearFile(): void {
    const previous = this.docUrl();
    if (previous) URL.revokeObjectURL(previous);
    this.docUrl.set(null);
    this.file.set(null);
    this.pageCount.set(0);
    this.markdown.set('');
  }

  onPagesLoaded(): void {
    // The render host is ready; conversion is user-triggered so the page stays responsive.
  }

  async convert(): Promise<void> {
    const file = this.file();
    if (!file) return;
    this.busy.set(true);
    try {
      await this.render.waitUntilReady();
      const total = this.render.pageCount || this.pageCount();
      const pages: MarkdownTextItem[][] = [];
      for (let page = 1; page <= total; page++) {
        pages.push([...(await this.render.getTextItems(page))]);
      }
      const markdown = buildMarkdownFromPages(pages);
      if (!markdown.trim()) {
        throw new Error('No text layer was found. Run OCR PDF first for scanned documents.');
      }
      this.markdown.set(markdown);
      this.toasts.success('Markdown generated.');
    } catch (err) {
      this.toasts.error(
        err instanceof Error ? err.message : 'Could not convert the PDF to Markdown.',
      );
    } finally {
      this.busy.set(false);
    }
  }

  async download(): Promise<void> {
    const file = this.file();
    const markdown = this.markdown();
    if (!file || !markdown) return;
    const bytes = new TextEncoder().encode(markdown);
    if (
      await this.utils.confirmAndDownload(
        bytes,
        `${this.utils.parseFilename(file.name)}.md`,
        {
          mimeType: 'text/markdown;charset=utf-8',
          formatLabel: 'Markdown (.md)',
        },
      )
    ) {
      this.toasts.success('Markdown exported.');
    }
  }

  ngOnDestroy(): void {
    const url = this.docUrl();
    if (url) URL.revokeObjectURL(url);
  }
}
