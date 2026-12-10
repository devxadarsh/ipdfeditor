import { Component, OnDestroy, inject, signal } from '@angular/core';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { LoadedFile } from '../../core/models/file.models';
import { OcrService } from '../../core/services/ocr/ocr.service';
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

@Component({
  selector: 'app-ocr-pdf',
  standalone: true,
  imports: [ToolShellComponent, PdfRenderHostComponent],
  template: `
    <app-pdf-render-host [src]="docUrl()" (pagesLoaded)="onPagesLoaded()"></app-pdf-render-host>

    <app-tool-shell
      [config]="config"
      [file]="file()"
      accent="optimize"
      accentLabel="Optimize Suite"
      landingTitle="Make a scanned PDF searchable"
      landingSubtitle="Run local OCR and add an invisible text layer behind each page image. Nothing is uploaded; Tesseract and its English language data ship with the app."
      [features]="[
        { icon: 'fa-solid fa-text-slash', text: 'Searchable text layer' },
        { icon: 'fa-solid fa-microchip', text: 'On-device Tesseract' },
        { icon: 'fa-solid fa-lock', text: 'No CDN calls' }
      ]"
      (filesLoaded)="onFileLoaded($event)"
      (clearFile)="clearFile()"
    >
      <div toolForm class="pf-tool-form">
        <div class="pf-tool-grid">
          <label class="pf-tool-field">
            <span>OCR language</span>
            <select [value]="language()" (change)="language.set($any($event.target).value)">
              <option value="eng">English (installed)</option>
            </select>
          </label>

          <div class="pf-tool-field">
            <span>Output quality</span>
            <div class="pf-tool-seg">
              <button type="button" [class.is-active]="quality() === 'balanced'" (click)="quality.set('balanced')">
                Balanced
              </button>
              <button type="button" [class.is-active]="quality() === 'high'" (click)="quality.set('high')">
                Higher quality
              </button>
            </div>
          </div>
        </div>

        <div class="pf-tool-warning">
          <i class="fa-solid fa-triangle-exclamation"></i>
          <span>
            OCR replaces each page with a rendered image plus an invisible text layer. The output is
            searchable but no longer contains the original vector content. Very large documents can be
            memory-intensive; process them in smaller batches if your device struggles.
          </span>
        </div>

        @if (status()) {
          <div class="pf-tool-note">
            <i class="fa-solid fa-circle-notch fa-spin"></i>
            <span>{{ status() }}</span>
          </div>
        }

        @if (result()) {
          <div class="pf-tool-success">
            <i class="fa-solid fa-circle-check"></i>
            <span>Searchable PDF ready.</span>
          </div>
        }
      </div>

      <div toolActions>
        <button
          type="button"
          class="pf-btn pf-btn--primary"
          [disabled]="busy() || !file()"
          (click)="runOcr()"
        >
          @if (busy()) {
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Recognising… {{ percent() }}%</span>
          } @else {
            <i class="fa-solid fa-text-slash"></i>
            <span>Run OCR</span>
          }
        </button>
        @if (result()) {
          <button type="button" class="pf-btn pf-btn--ghost" (click)="download()">
            <i class="fa-solid fa-download"></i>
            <span>Download searchable PDF</span>
          </button>
        }
      </div>
    </app-tool-shell>
  `,
  styles: [':host { display: block; }'],
})
export class OcrPdfComponent implements OnDestroy {
  private readonly ocr = inject(OcrService);
  private readonly render = inject(PdfRenderService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('ocr');
  readonly file = signal<LoadedFile | null>(null);
  readonly docUrl = signal<string | null>(null);
  readonly pageCount = signal(0);
  readonly language = signal('eng');
  readonly quality = signal<'balanced' | 'high'>('balanced');
  readonly busy = signal(false);
  readonly percent = signal(0);
  readonly status = signal('');
  readonly result = signal<Uint8Array | null>(null);
  private runToken = 0;

  async onFileLoaded(files: LoadedFile[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    const token = ++this.runToken;
    try {
      const doc = await this.utils.load(file.data);
      if (token !== this.runToken) return;
      this.file.set(file);
      this.pageCount.set(doc.getPageCount());
      this.result.set(null);
      const previous = this.docUrl();
      if (previous) URL.revokeObjectURL(previous);
      this.docUrl.set(
        URL.createObjectURL(new Blob([file.data], { type: 'application/pdf' })),
      );
    } catch (err) {
      if (token !== this.runToken) return;
      this.toasts.error(err instanceof Error ? err.message : 'Could not open the PDF.');
    }
  }

  clearFile(): void {
    this.runToken++;
    const previous = this.docUrl();
    if (previous) URL.revokeObjectURL(previous);
    this.docUrl.set(null);
    this.file.set(null);
    this.pageCount.set(0);
    this.result.set(null);
    this.status.set('');
    this.percent.set(0);
  }

  onPagesLoaded(): void {}

  async runOcr(): Promise<void> {
    const file = this.file();
    if (!file) return;
    const token = this.runToken;
    this.busy.set(true);
    this.result.set(null);
    this.percent.set(0);
    this.status.set('Preparing the local OCR engine…');
    try {
      await this.render.waitUntilReady();
      if (token !== this.runToken) return;
      const total = this.render.pageCount || this.pageCount();
      const scale = this.quality() === 'high' ? 2.5 : 2;
      const output = await PDFDocument.create();
      output.setProducer('iPDFEditor local OCR');
      output.setCreator('iPDFEditor');
      const font = await output.embedFont(StandardFonts.Helvetica);

      for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
        if (token !== this.runToken) return;
        this.status.set(
          `Recognising page ${pageNumber} of ${total}. This can take a while on large scans.`,
        );
        const pageSize = await this.render.getPageSize(pageNumber);
        const canvas = await this.render.renderPage(pageNumber, scale, 0);
        try {
          const result = await this.ocr.recognize(
            canvas,
            this.language(),
            (progress) => {
              if (token !== this.runToken) return;
              const pageProgress = progress.progress / 100;
              this.percent.set(
                Math.max(
                  0,
                  Math.min(
                    100,
                    Math.round(((pageNumber - 1 + pageProgress) / total) * 100),
                  ),
                ),
              );
            },
            { blocks: true },
          );
          if (token !== this.runToken) return;

          const png = await canvasToBlob(canvas, 'image/png');
          const image = await output.embedPng(new Uint8Array(await png.arrayBuffer()));
          const page = output.addPage([pageSize.width, pageSize.height]);
          page.drawImage(image, {
            x: 0,
            y: 0,
            width: pageSize.width,
            height: pageSize.height,
          });

          const sx = pageSize.width / canvas.width;
          const sy = pageSize.height / canvas.height;
          for (const word of result.words ?? []) {
            const text = word.text
              .replace(/[^\u0020-\u007E\u00A0-\u00FF]/g, '')
              .trim();
            if (!text) continue;
            const size = Math.max(1, (word.y1 - word.y0) * sy);
            const x = word.x0 * sx;
            const y = pageSize.height - word.y1 * sy;
            try {
              page.drawText(text, {
                x,
                y,
                size,
                font,
                opacity: 0,
              });
            } catch {
              // A glyph outside WinAnsi cannot be encoded; the page image still shows it.
            }
          }
        } finally {
          releaseCanvas(canvas);
        }
        if (token !== this.runToken) return;
        this.percent.set(Math.round((pageNumber / total) * 100));
      }

      const bytes = new Uint8Array(await output.save({ useObjectStreams: true }));
      if (token !== this.runToken) return;
      this.result.set(bytes);
      this.status.set('');
      this.busy.set(false);
      await this.download();
    } catch (err) {
      if (token !== this.runToken) return;
      this.status.set('');
      this.toasts.error(
        err instanceof Error ? err.message : 'OCR failed. Check the document and try again.',
      );
    } finally {
      if (token === this.runToken) {
        this.busy.set(false);
      }
    }
  }

  async download(): Promise<void> {
    const file = this.file();
    const bytes = this.result();
    if (!file || !bytes) return;
    if (
      await this.utils.confirmAndDownload(
        bytes,
        `${this.utils.parseFilename(file.name)}-searchable.pdf`,
      )
    ) {
      this.toasts.success('Searchable PDF exported.');
    }
  }

  ngOnDestroy(): void {
    this.runToken++;
    const url = this.docUrl();
    if (url) URL.revokeObjectURL(url);
  }
}
