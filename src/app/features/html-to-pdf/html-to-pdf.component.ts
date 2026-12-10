import { Component, inject, signal } from '@angular/core';
import { BreadcrumbsComponent } from '../../shared/components/breadcrumbs/breadcrumbs.component';
import { ToolSeoContentComponent } from '../../shared/components/tool-seo-content/tool-seo-content.component';
import { HtmlToPdfService } from '../../core/services/pdf/html-to-pdf.service';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { SeoService } from '../../core/services/seo/seo.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';

type SourceMode = 'paste' | 'upload';

@Component({
  selector: 'app-html-to-pdf',
  standalone: true,
  imports: [BreadcrumbsComponent, ToolSeoContentComponent],
  template: `
    <section class="tool-page">
      <div class="pf-container">
        <app-breadcrumbs [items]="config.breadcrumbs"></app-breadcrumbs>

        <header class="tool-header">
          <div class="tool-header__title-row">
            <h1 class="tool-header__title">{{ config.heading }}</h1>
            <span class="tool-cat-pill tool-cat-pill--convert">
              <i class="fa-solid fa-code"></i>
              <span>Convert Suite</span>
            </span>
          </div>
          <p class="tool-header__subtitle">{{ config.subHeading }}</p>
        </header>

        <div class="tool-page__body">
          <div class="pf-tool-form">
            <div class="pf-tool-seg">
              <button type="button" [class.is-active]="mode() === 'paste'" (click)="mode.set('paste')">
                <i class="fa-solid fa-paste"></i> Paste HTML
              </button>
              <button type="button" [class.is-active]="mode() === 'upload'" (click)="mode.set('upload')">
                <i class="fa-solid fa-file-code"></i> Upload .html
              </button>
            </div>

            @if (mode() === 'paste') {
              <label class="pf-tool-field">
                <span>HTML content</span>
                <textarea
                  class="html-input"
                  [value]="html()"
                  (input)="html.set($any($event.target).value)"
                  placeholder="<h1>Invoice</h1><p>Paste HTML here…</p>"
                ></textarea>
              </label>
            } @else {
              <label class="pf-tool-field">
                <span>HTML file</span>
                <input type="file" accept=".html,.htm,text/html" (change)="onFileSelected($event)" />
                @if (fileName()) {
                  <small class="pf-tool-note">
                    <i class="fa-solid fa-check"></i> {{ fileName() }}
                  </small>
                }
              </label>
            }

            <div class="pf-tool-note">
              <i class="fa-solid fa-circle-info"></i>
              <span>
                The renderer supports headings, paragraphs, lists, tables, links and data-URI images.
                External CSS, JavaScript and cross-origin images are not executed or fetched. Standard
                PDF fonts are used, so non-Latin scripts may be replaced with placeholder characters.
              </span>
            </div>

            <div class="pf-tool-actions">
              <button type="button" class="pf-btn pf-btn--primary" [disabled]="busy()" (click)="convert()">
                @if (busy()) {
                  <i class="fa-solid fa-spinner fa-spin"></i>
                  <span>Rendering…</span>
                } @else {
                  <i class="fa-solid fa-file-pdf"></i>
                  <span>Convert to PDF</span>
                }
              </button>
            </div>
          </div>
        </div>

        <p class="tool-page__privacy text-center">
          <i class="fa-solid fa-lock"></i>
          HTML content is rendered locally in your browser. Nothing is uploaded or fetched over the network.
        </p>

        <app-tool-seo-content [config]="config"></app-tool-seo-content>
      </div>
    </section>
  `,
  styles: [
    `
      :host {
        display: block;
      }

      .html-input {
        min-height: 260px;
        font-family: var(--pf-font-mono);
        font-size: 0.82rem;
      }
    `,
  ],
})
export class HtmlToPdfComponent {
  private readonly renderer = inject(HtmlToPdfService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly seo = inject(SeoService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('html-to-pdf');
  readonly mode = signal<SourceMode>('paste');
  readonly html = signal('');
  readonly fileName = signal('');
  readonly busy = signal(false);
  private uploadedHtml = '';

  constructor() {
    this.seo.updatePage(this.config);
  }

  async onFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this.uploadedHtml = await file.text();
    this.fileName.set(file.name);
  }

  async convert(): Promise<void> {
    this.busy.set(true);
    try {
      const html = this.mode() === 'upload' ? this.uploadedHtml : this.html();
      if (!html.trim()) {
        throw new Error('Add or upload some HTML first.');
      }
      const output = await this.renderer.render(html, { title: 'HTML document' });
      const baseName = this.mode() === 'upload' && this.fileName()
        ? this.fileName().replace(/\.html?$/i, '')
        : 'html-document';
      this.busy.set(false);
      if (await this.utils.confirmAndDownload(output, `${baseName || 'html-document'}.pdf`)) {
        this.toasts.success('HTML converted to PDF locally.');
      }
    } catch (err) {
      this.toasts.error(
        err instanceof Error ? err.message : 'Could not convert the HTML.',
      );
    } finally {
      this.busy.set(false);
    }
  }
}
