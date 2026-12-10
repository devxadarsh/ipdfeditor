import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { LoadedFile } from '../../core/models/file.models';
import { OfficeToPdfService } from '../../core/services/pdf/office-to-pdf.service';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';
import { ToolShellComponent } from '../../shared/components/tool-shell/tool-shell.component';

type OfficeMode = 'word' | 'powerpoint' | 'excel';

interface ModeInfo {
  readonly id: OfficeMode;
  readonly toolId: string;
  readonly accept: string;
  readonly extension: string;
  readonly title: string;
  readonly subtitle: string;
  readonly feature: string;
  readonly icon: string;
}

const MODES: Record<OfficeMode, ModeInfo> = {
  word: {
    id: 'word',
    toolId: 'word-to-pdf',
    accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extension: '.docx',
    title: 'Convert Word documents to PDF',
    subtitle: 'Turn DOCX content into a readable, selectable PDF. Legacy .doc files are not supported.',
    feature: 'DOCX only',
    icon: 'fa-solid fa-file-word',
  },
  powerpoint: {
    id: 'powerpoint',
    toolId: 'powerpoint-to-pdf',
    accept: '.pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation',
    extension: '.pptx',
    title: 'Convert PowerPoint slides to PDF',
    subtitle: 'Render PPTX slide text as PDF pages. Complex shapes, animations and media are not reproduced.',
    feature: 'PPTX text layout',
    icon: 'fa-solid fa-file-powerpoint',
  },
  excel: {
    id: 'excel',
    toolId: 'excel-to-pdf',
    accept: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extension: '.xlsx',
    title: 'Convert Excel sheets to PDF',
    subtitle: 'Render XLSX cell values as printable PDF tables. Formulas, charts and styling may be simplified.',
    feature: 'XLSX tables',
    icon: 'fa-solid fa-file-excel',
  },
};

@Component({
  selector: 'app-office-to-pdf',
  standalone: true,
  imports: [ToolShellComponent],
  template: `
    <app-tool-shell
      [config]="config"
      [file]="file()"
      fileKind="raw"
      [accept]="modeInfo.accept"
      accent="convert"
      accentLabel="Convert Suite"
      [landingTitle]="modeInfo.title"
      [landingSubtitle]="modeInfo.subtitle"
      [features]="[
        { icon: modeInfo.icon, text: modeInfo.feature },
        { icon: 'fa-solid fa-wand-magic-sparkles', text: 'Best-effort layout' },
        { icon: 'fa-solid fa-lock', text: 'Local only' }
      ]"
      (filesLoaded)="onFileLoaded($event)"
      (clearFile)="clearFile()"
    >
      <div toolForm class="pf-tool-form">
        <div class="pf-tool-warning">
          <i class="fa-solid fa-triangle-exclamation"></i>
          <span>
            Office rendering is best-effort. Text, basic headings, lists and tables are preserved, but
            advanced layouts, embedded fonts, animations, charts and media may be simplified or omitted.
            Standard PDF fonts are used, so non-Latin scripts may be replaced with placeholder characters.
            {{ modeInfo.extension.toUpperCase() }} is supported; legacy binary formats are rejected.
          </span>
        </div>
        <div class="pf-tool-note">
          <i class="fa-solid fa-circle-info"></i>
          <span>
            The source document is read in your browser. It is not uploaded to a conversion service.
          </span>
        </div>
      </div>

      <div toolActions>
        <button type="button" class="pf-btn pf-btn--primary" [disabled]="busy()" (click)="convert()">
          @if (busy()) {
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Converting…</span>
          } @else {
            <i [class]="modeInfo.icon"></i>
            <span>Convert to PDF</span>
          }
        </button>
      </div>
    </app-tool-shell>
  `,
  styles: [':host { display: block; }'],
})
export class OfficeToPdfComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly office = inject(OfficeToPdfService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly toasts = inject(ToastService);

  readonly mode = (this.route.snapshot.data['mode'] as OfficeMode) ?? 'word';
  readonly modeInfo = MODES[this.mode];
  readonly config = toolSeo(this.modeInfo.toolId);
  readonly file = signal<LoadedFile | null>(null);
  readonly busy = signal(false);

  onFileLoaded(files: LoadedFile[]): void {
    const file = files[0];
    if (!file) return;
    const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
    if (extension !== this.modeInfo.extension) {
      this.toasts.error(
        `Please choose a ${this.modeInfo.extension} file. Legacy binary formats are not supported.`,
      );
      return;
    }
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
      const bytes = new Uint8Array(file.data);
      let output: Uint8Array;
      if (this.mode === 'word') {
        output = await this.office.docxToPdf(bytes);
      } else if (this.mode === 'powerpoint') {
        output = await this.office.pptxToPdf(bytes);
      } else {
        output = await this.office.xlsxToPdf(bytes);
      }
      this.busy.set(false);
      if (
        await this.utils.confirmAndDownload(
          output,
          `${this.utils.parseFilename(file.name)}.pdf`,
        )
      ) {
        this.toasts.success('PDF generated locally.');
      }
    } catch (err) {
      this.toasts.error(
        err instanceof Error ? err.message : 'The document could not be converted.',
      );
    } finally {
      this.busy.set(false);
    }
  }
}
