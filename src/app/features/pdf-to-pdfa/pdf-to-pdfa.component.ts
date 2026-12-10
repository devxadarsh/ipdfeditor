import { Component, inject, signal } from '@angular/core';
import { PDFDocument } from 'pdf-lib';
import { LoadedFile } from '../../core/models/file.models';
import { PdfWorkerService } from '../../core/services/worker/pdf-worker.service';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';
import { ToolShellComponent } from '../../shared/components/tool-shell/tool-shell.component';

@Component({
  selector: 'app-pdf-to-pdfa',
  standalone: true,
  imports: [ToolShellComponent],
  template: `
    <app-tool-shell
      [config]="config"
      [file]="file()"
      accent="convert"
      accentLabel="Convert Suite"
      landingTitle="Prepare an archival PDF copy"
      landingSubtitle="Rebuild, linearize and normalize document metadata for long-term storage. This is an archival-oriented cleanup, not a certified PDF/A conversion."
      [features]="[
        { icon: 'fa-solid fa-box-archive', text: 'Linearized output' },
        { icon: 'fa-solid fa-compress', text: 'Optimized object streams' },
        { icon: 'fa-solid fa-lock', text: 'Local only' }
      ]"
      (filesLoaded)="onFileLoaded($event)"
      (clearFile)="clearFile()"
    >
      <div toolForm class="pf-tool-form">
        <div class="pf-tool-warning">
          <i class="fa-solid fa-triangle-exclamation"></i>
          <span>
            <strong>Not certified PDF/A.</strong> True ISO 19005 conformance requires a compatible
            Ghostscript-style engine that cannot be shipped safely in this client-side app. This tool
            rebuilds and linearizes the file, sets document metadata, and produces a stable copy for
            archival workflows. Fonts, colour profiles and output intent are preserved only when the
            source already provides them.
          </span>
        </div>

        <div class="pf-tool-note">
          <i class="fa-solid fa-circle-info"></i>
          <span>
            The output is useful for reducing structural drift and preparing a copy for storage. Keep the
            original if you need a legally certified PDF/A record.
          </span>
        </div>
      </div>

      <div toolActions>
        <button type="button" class="pf-btn pf-btn--primary" [disabled]="busy()" (click)="convert()">
          @if (busy()) {
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Preparing…</span>
          } @else {
            <i class="fa-solid fa-box-archive"></i>
            <span>Prepare archival copy</span>
          }
        </button>
      </div>
    </app-tool-shell>
  `,
  styles: [':host { display: block; }'],
})
export class PdfToPdfaComponent {
  private readonly worker = inject(PdfWorkerService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('pdf-to-pdfa');
  readonly file = signal<LoadedFile | null>(null);
  readonly busy = signal(false);

  onFileLoaded(files: LoadedFile[]): void {
    const file = files[0];
    if (!file) return;
    this.file.set(file);
    this.toasts.info(`Loaded ${file.name}`);
  }

  clearFile(): void {
    this.file.set(null);
  }

  async convert(): Promise<void> {
    const file = this.file();
    if (!file) return;
    this.busy.set(true);
    try {
      const cleaned = await this.worker.archivalCleanup(new Uint8Array(file.data));
      const doc = await PDFDocument.load(cleaned, { ignoreEncryption: true });
      doc.setProducer('iPDFEditor archival cleanup');
      doc.setCreator('iPDFEditor');
      doc.setSubject('Archival-oriented copy prepared locally; not certified PDF/A');
      doc.setModificationDate(new Date());
      const bytes = await doc.save({ useObjectStreams: true });
      this.busy.set(false);
      if (
        await this.utils.confirmAndDownload(
          new Uint8Array(bytes),
          `${this.utils.parseFilename(file.name)}-archival.pdf`,
        )
      ) {
        this.toasts.success('Archival-oriented copy prepared. This output is not certified PDF/A.');
      }
    } catch (err) {
      this.toasts.error(err instanceof Error ? err.message : 'Could not prepare the archival copy.');
    } finally {
      this.busy.set(false);
    }
  }
}
