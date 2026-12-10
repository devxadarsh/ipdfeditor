import { Component, inject, signal } from '@angular/core';
import { LoadedFile } from '../../core/models/file.models';
import { PdfWorkerService } from '../../core/services/worker/pdf-worker.service';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';
import { ToolShellComponent } from '../../shared/components/tool-shell/tool-shell.component';

interface RepairOutcome {
  readonly valid: boolean;
  readonly message: string;
  readonly bytes: Uint8Array;
}

@Component({
  selector: 'app-repair',
  standalone: true,
  imports: [ToolShellComponent],
  template: `
    <app-tool-shell
      [config]="config"
      [file]="file()"
      accent="optimize"
      accentLabel="Optimize Suite"
      landingTitle="Repair a damaged PDF"
      landingSubtitle="Rebuild cross-reference tables and object streams to recover what can be recovered. Severely damaged files may still be unreadable."
      [features]="[
        { icon: 'fa-solid fa-screwdriver-wrench', text: 'qpdf + pdf-lib fallback' },
        { icon: 'fa-solid fa-magnifying-glass-chart', text: 'Structural check' },
        { icon: 'fa-solid fa-lock', text: 'Local only' }
      ]"
      (filesLoaded)="onFileLoaded($event)"
      (clearFile)="clearFile()"
    >
      <div toolForm class="pf-tool-form">
        <div class="pf-tool-note">
          <i class="fa-solid fa-triangle-exclamation"></i>
          <span>
            Repair runs locally. It can rebuild a damaged xref table or object stream, but it cannot
            recreate missing page content. Keep a copy of the original file.
          </span>
        </div>

        @if (outcome(); as result) {
          <div class="pf-tool-result">
            <h3>
              <i class="fa-solid" [class.fa-circle-check]="result.valid" [class.fa-circle-exclamation]="!result.valid"></i>
              {{ result.valid ? 'Repair completed' : 'Repair could not fully recover the document' }}
            </h3>
            <p>{{ result.message }}</p>
            <div class="pf-tool-actions">
              <button type="button" class="pf-btn pf-btn--primary" (click)="download()">
                <i class="fa-solid fa-download"></i>
                <span>Download repaired PDF</span>
              </button>
            </div>
          </div>
        }
      </div>

      <div toolActions>
        <button type="button" class="pf-btn pf-btn--primary" [disabled]="busy()" (click)="repair()">
          @if (busy()) {
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Repairing…</span>
          } @else {
            <i class="fa-solid fa-screwdriver-wrench"></i>
            <span>Repair PDF</span>
          }
        </button>
      </div>
    </app-tool-shell>
  `,
  styles: [':host { display: block; }'],
})
export class RepairComponent {
  private readonly worker = inject(PdfWorkerService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('repair');
  readonly file = signal<LoadedFile | null>(null);
  readonly busy = signal(false);
  readonly outcome = signal<RepairOutcome | null>(null);

  onFileLoaded(files: LoadedFile[]): void {
    const file = files[0];
    if (!file) return;
    this.file.set(file);
    this.outcome.set(null);
    this.toasts.info(`Loaded ${file.name}`);
  }

  clearFile(): void {
    this.file.set(null);
    this.outcome.set(null);
  }

  async repair(): Promise<void> {
    const file = this.file();
    if (!file) return;
    this.busy.set(true);
    this.outcome.set(null);
    try {
      const result = await this.worker.repairPdf(new Uint8Array(file.data));
      this.outcome.set(result);
      if (result.valid) {
        this.toasts.success('Repair completed. Review the output before replacing the original.');
      } else {
        this.toasts.warning(result.message);
      }
    } catch (err) {
      this.toasts.error(err instanceof Error ? err.message : 'Repair failed.');
    } finally {
      this.busy.set(false);
    }
  }

  async download(): Promise<void> {
    const file = this.file();
    const result = this.outcome();
    if (!file || !result) return;
    if (
      await this.utils.confirmAndDownload(
        result.bytes,
        `${this.utils.parseFilename(file.name)}-repaired.pdf`,
      )
    ) {
      this.toasts.success('Repaired PDF exported.');
    }
  }
}
