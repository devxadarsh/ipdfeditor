import { Component, OnDestroy, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { LoadedFile } from '../../core/models/file.models';
import {
  PdfRenderService,
  PdfjsTextItemLike,
  canvasToBlob,
  releaseCanvas,
} from '../../core/services/pdf/pdf-render.service';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';
import { ToolShellComponent } from '../../shared/components/tool-shell/tool-shell.component';
import { PdfRenderHostComponent } from '../../shared/components/pdf-render-host/pdf-render-host.component';
import { writeXlsx } from '../../core/utilities/xlsx.util';

type OfficeExportMode = 'pptx' | 'xlsx';

interface ExportModeInfo {
  readonly id: OfficeExportMode;
  readonly toolId: string;
  readonly title: string;
  readonly subtitle: string;
  readonly feature: string;
  readonly icon: string;
}

const MODES: Record<OfficeExportMode, ExportModeInfo> = {
  pptx: {
    id: 'pptx',
    toolId: 'pdf-to-powerpoint',
    title: 'Turn PDF pages into PowerPoint slides',
    subtitle: 'Each PDF page becomes one image-based PPTX slide. Text is not editable in PowerPoint.',
    feature: 'Image-based slides',
    icon: 'fa-solid fa-file-powerpoint',
  },
  xlsx: {
    id: 'xlsx',
    toolId: 'pdf-to-excel',
    title: 'Extract PDF text into an Excel workbook',
    subtitle: 'Rows are inferred from the PDF text layer. Tables and columns are best-effort, not guaranteed.',
    feature: 'Best-effort rows',
    icon: 'fa-solid fa-file-excel',
  },
};

@Component({
  selector: 'app-pdf-to-office',
  standalone: true,
  imports: [ToolShellComponent, PdfRenderHostComponent],
  template: `
    <app-pdf-render-host [src]="docUrl()" (pagesLoaded)="onPagesLoaded()"></app-pdf-render-host>

    <app-tool-shell
      [config]="config"
      [file]="file()"
      accent="convert"
      accentLabel="Convert Suite"
      [landingTitle]="modeInfo.title"
      [landingSubtitle]="modeInfo.subtitle"
      [features]="[
        { icon: modeInfo.icon, text: modeInfo.feature },
        { icon: 'fa-solid fa-lock', text: 'Local export' },
        { icon: 'fa-solid fa-file-arrow-down', text: 'Instant download' }
      ]"
      (filesLoaded)="onFileLoaded($event)"
      (clearFile)="clearFile()"
    >
      <div toolForm class="pf-tool-form">
        @if (mode === 'pptx') {
          <div class="pf-tool-warning">
            <i class="fa-solid fa-triangle-exclamation"></i>
            <span>
              Slides are generated from rendered page images. The PowerPoint text will not be editable,
              and animations, links and original fonts are not preserved.
            </span>
          </div>
        } @else {
          <div class="pf-tool-warning">
            <i class="fa-solid fa-triangle-exclamation"></i>
            <span>
              Excel export reads the PDF text layer and groups nearby text into rows. Merged cells,
              spans and complex tables may need cleanup. Each PDF page becomes a worksheet. For scanned
              documents, run OCR PDF first.
            </span>
          </div>
        }
        <div class="pf-tool-note">
          <i class="fa-solid fa-circle-info"></i>
          <span>{{ pageCount() }} pages detected. Processing stays in your browser.</span>
        </div>
      </div>

      <div toolActions>
        <button type="button" class="pf-btn pf-btn--primary" [disabled]="busy()" (click)="convert()">
          @if (busy()) {
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Building {{ mode === 'pptx' ? 'slides' : 'workbook' }}… {{ percent() }}%</span>
          } @else {
            <i [class]="modeInfo.icon"></i>
            <span>Export {{ mode === 'pptx' ? 'PowerPoint' : 'Excel' }}</span>
          }
        </button>
      </div>
    </app-tool-shell>
  `,
  styles: [':host { display: block; }'],
})
export class PdfToOfficeComponent implements OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly render = inject(PdfRenderService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly toasts = inject(ToastService);

  readonly mode = (this.route.snapshot.data['mode'] as OfficeExportMode) ?? 'pptx';
  readonly modeInfo = MODES[this.mode];
  readonly config = toolSeo(this.modeInfo.toolId);
  readonly file = signal<LoadedFile | null>(null);
  readonly docUrl = signal<string | null>(null);
  readonly pageCount = signal(0);
  readonly busy = signal(false);
  readonly percent = signal(0);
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
  }

  onPagesLoaded(): void {}

  async convert(): Promise<void> {
    const file = this.file();
    if (!file) return;
    const token = this.runToken;
    this.busy.set(true);
    this.percent.set(0);
    try {
      await this.render.waitUntilReady();
      if (token !== this.runToken) return;
      const total = this.render.pageCount || this.pageCount();
      if (this.mode === 'pptx') {
        const PptxGenJS = (await import('pptxgenjs')).default;
        const pptx = new PptxGenJS();
        pptx.layout = 'LAYOUT_WIDE';
        pptx.author = 'iPDFEditor';
        pptx.title = this.utils.parseFilename(file.name);

        for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
          if (token !== this.runToken) return;
          const canvas = await this.render.renderPage(pageNumber, 2, 0);
          try {
            const blob = await canvasToBlob(canvas, 'image/png');
            const dataUrl = await blobToDataUrl(blob);
            if (token !== this.runToken) return;
            const slide = pptx.addSlide();
            slide.addImage({
              data: dataUrl,
              x: 0,
              y: 0,
              w: 13.33,
              h: 7.5,
              sizing: { type: 'contain', w: 13.33, h: 7.5 },
            });
          } finally {
            releaseCanvas(canvas);
          }
          this.percent.set(Math.round((pageNumber / total) * 100));
        }

        const output = (await pptx.write({ outputType: 'blob' })) as Blob;
        if (token !== this.runToken) return;
        const bytes = new Uint8Array(await output.arrayBuffer());
        if (token !== this.runToken) return;
        this.busy.set(false);
        if (
          await this.utils.confirmAndDownload(
            bytes,
            `${this.utils.parseFilename(file.name)}.pptx`,
            {
              mimeType:
                'application/vnd.openxmlformats-officedocument.presentationml.presentation',
              formatLabel: 'PowerPoint (.pptx)',
            },
          )
        ) {
          this.toasts.success('PowerPoint presentation created.');
        }
      } else {
        const sheets: { name: string; rows: string[][] }[] = [];
        for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
          if (token !== this.runToken) return;
          const items = await this.render.getTextItems(pageNumber);
          sheets.push({
            name: `Page ${pageNumber}`,
            rows: itemsToRows(items),
          });
          this.percent.set(Math.round((pageNumber / total) * 100));
        }
        if (token !== this.runToken) return;
        const bytes = writeXlsx(sheets);
        this.busy.set(false);
        if (
          await this.utils.confirmAndDownload(
            bytes,
            `${this.utils.parseFilename(file.name)}.xlsx`,
            {
              mimeType:
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              formatLabel: 'Excel (.xlsx)',
            },
          )
        ) {
          this.toasts.success('Excel workbook created.');
        }
      }
    } catch (err) {
      if (token !== this.runToken) return;
      this.toasts.error(
        err instanceof Error ? err.message : 'Could not export the document.',
      );
    } finally {
      if (token === this.runToken) {
        this.busy.set(false);
      }
    }
  }

  ngOnDestroy(): void {
    this.runToken++;
    const url = this.docUrl();
    if (url) URL.revokeObjectURL(url);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not encode the page image.'));
    reader.readAsDataURL(blob);
  });
}

interface RowItem {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

function itemsToRows(items: readonly PdfjsTextItemLike[]): string[][] {
  const rows: { y: number; items: RowItem[] }[] = [];
  for (const item of items) {
    const text = (item.str ?? '').trim();
    if (!text) continue;
    const x = item.transform?.[4] ?? 0;
    const y = item.transform?.[5] ?? 0;
    const size =
      Math.abs(item.transform?.[3] ?? 0) || Math.abs(item.height ?? 0) || 10;
    const existing = rows.find((row) => Math.abs(row.y - y) < Math.max(2, size * 0.45));
    const rowItem: RowItem = { text, x, y, size };
    if (existing) existing.items.push(rowItem);
    else rows.push({ y, items: [rowItem] });
  }

  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) =>
      row.items
        .sort((a, b) => a.x - b.x)
        .map((item) => item.text)
        .slice(0, 40),
    );
}
