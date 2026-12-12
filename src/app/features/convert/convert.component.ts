import {
  Component,
  signal,
  inject,
  OnDestroy,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { NgClass } from '@angular/common';
import { PDFDocument, PDFImage } from 'pdf-lib';
import {
  NgxExtendedPdfViewerModule,
  NgxExtendedPdfViewerService,
  PagesLoadedEvent,
} from 'ngx-extended-pdf-viewer';
import { FileDropzoneComponent } from '../../shared/components/dropzone/file-dropzone.component';
import { LoadedFile } from '../../core/models/file.models';
import { OcrService } from '../../core/services/ocr/ocr.service';
import { DownloadService } from '../../core/services/download/download.service';
import { ToastService } from '../../core/services/toast.service';
import { createStructuredDocxBlob } from '../../core/utilities/docx.util';
import {
  analyzePdfLayout,
  ocrWordsToRawPage,
  pdfjsItemsToRawPage,
} from '../../core/utilities/pdf-layout-analyzer.util';
import type {
  DocxDocumentModel,
  PdfPageRawLayout,
} from '../../core/models/docx-layout.models';
import { DocxPreviewComponent } from '../../shared/components/docx-preview/docx-preview.component';
import {
  ConvertOutputPreview,
  ConvertOutputPreviewComponent,
  ConvertPreviewPageItem,
} from '../../shared/components/convert-output-preview/convert-output-preview.component';
import {
  PdfToWordPreset,
  PdfToWordService,
} from '../../core/services/pdf/pdf-to-word.service';
import { PdfRenderService } from '../../core/services/pdf/pdf-render.service';
import { createZipBlob, ZipEntry } from '../../core/utilities/zip.util';
import { formatBytes } from '../../core/utilities/file.util';

import { BreadcrumbsComponent } from '../../shared/components/breadcrumbs/breadcrumbs.component';
import { SeoService } from '../../core/services/seo/seo.service';
import { SEO_CONFIGS } from '../../core/constants/seo-data';

interface ConvertMode {
  id: string;
  label: string;
  icon: string;
  badge: string;
  accept: string;
  hint: string;
  available: boolean;
}

interface ImagePage {
  readonly name: string;
  readonly blob: Blob;
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
}

interface WordConversionPreview {
  readonly model: DocxDocumentModel;
  readonly blob: Blob;
  readonly fileName: string;
  readonly preset: PdfToWordPreset;
  readonly ocrPages: number;
}

const MIN_TEXT_LAYER_CHARS = 20;
const RENDER_SCALE = 2;

@Component({
  selector: 'app-convert',
  standalone: true,
  imports: [
    FormsModule,
    NgClass,
    FileDropzoneComponent,
    NgxExtendedPdfViewerModule,
    BreadcrumbsComponent,
    DocxPreviewComponent,
    ConvertOutputPreviewComponent,
  ],
  templateUrl: './convert.component.html',
  styleUrl: './convert.component.scss',
})
export class ConvertComponent implements OnDestroy {
  private readonly ocr = inject(OcrService);
  private readonly pdfToWord = inject(PdfToWordService);
  private readonly pdfRender = inject(PdfRenderService);
  private readonly downloads = inject(DownloadService);
  private readonly toasts = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly seo = inject(SeoService);
  private readonly pdfViewer = inject(NgxExtendedPdfViewerService);

  readonly currentSeoConfig = signal(SEO_CONFIGS['convert']);

  readonly modes: ConvertMode[] = [
    {
      id: 'pdf-word',
      label: 'PDF → Word (.docx)',
      icon: 'fa-solid fa-file-word',
      badge: 'DOCX',
      accept: 'application/pdf,.pdf',
      hint: 'Convert PDF into an editable Microsoft Word (.docx) document locally',
      available: true,
    },
    {
      id: 'pdf-text',
      label: 'PDF → Text (OCR)',
      icon: 'fa-solid fa-file-lines',
      badge: 'TXT',
      accept: 'application/pdf,.pdf',
      hint: 'Extract readable text locally with the PDF text layer and Tesseract OCR fallback',
      available: true,
    },
    {
      id: 'pdf-png',
      label: 'PDF → PNG',
      icon: 'fa-solid fa-image',
      badge: 'PNG',
      accept: 'application/pdf,.pdf',
      hint: 'Extract pages as high-resolution PNG image files',
      available: true,
    },
    {
      id: 'pdf-jpg',
      label: 'PDF → JPG',
      icon: 'fa-solid fa-image',
      badge: 'JPG',
      accept: 'application/pdf,.pdf',
      hint: 'Extract pages as compact JPEG photo images',
      available: true,
    },
    {
      id: 'img-pdf',
      label: 'Images → PDF',
      icon: 'fa-solid fa-file-pdf',
      badge: 'PDF',
      accept: 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/svg+xml,image/*',
      hint: 'Combine image files into a single high-quality PDF document',
      available: true,
    },
  ];

  readonly active = signal<string>('pdf-word');
  readonly wordPreset = signal<PdfToWordPreset>('editable');
  readonly wordPreview = signal<WordConversionPreview | null>(null);
  readonly outputPreview = signal<ConvertOutputPreview | null>(null);
  readonly selectedFiles = signal<LoadedFile[]>([]);
  readonly converting = signal<boolean>(false);
  readonly progress = signal<string>('');
  readonly progressPercent = signal<number>(0);

  /** Blob URL for the hidden processing viewer. */
  readonly docUrl = signal<string | null>(null);
  readonly processingPageCount = signal<number>(0);

  protected readonly formatBytes = formatBytes;

  private pagesLoadedResolver: ((pageCount: number) => void) | null = null;
  private pagesLoadRejecter: ((error: Error) => void) | null = null;
  private viewerLoadTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const data = this.route.snapshot.data;
    const path = this.route.snapshot.routeConfig?.path || '';

    let initialMode = 'pdf-word';
    let initialConfig = SEO_CONFIGS['convert'];

    if (data['mode']) {
      initialMode = data['mode'];
    } else if (path.includes('jpg-to-pdf')) {
      initialMode = 'img-pdf';
    } else if (path.includes('pdf-to-text')) {
      initialMode = 'pdf-text';
    } else if (path.includes('pdf-to-jpg')) {
      initialMode = 'pdf-jpg';
    } else if (path.includes('word')) {
      initialMode = 'pdf-word';
    }

    if (data['seoKey'] && SEO_CONFIGS[data['seoKey']]) {
      initialConfig = SEO_CONFIGS[data['seoKey']];
    } else if (path === 'pdf-to-word') {
      initialConfig = SEO_CONFIGS['pdfToWord'];
    } else if (path === 'jpg-to-pdf') {
      initialConfig = SEO_CONFIGS['jpgToPdf'];
    } else if (path === 'pdf-to-text') {
      initialConfig = SEO_CONFIGS['pdfToText'];
    } else if (path === 'pdf-to-jpg') {
      initialConfig = SEO_CONFIGS['pdfToJpg'];
    }

    this.active.set(initialMode);
    this.currentSeoConfig.set(initialConfig);
    this.seo.updatePage(initialConfig);

    this.route.queryParamMap.subscribe((params) => {
      const mode = params.get('mode');
      if (mode && this.modes.some((m) => m.id === mode)) {
        this.setMode(mode);
      }
    });
  }

  ngOnDestroy(): void {
    this.resetProcessingViewer();
  }

  setMode(id: string): void {
    this.active.set(id);
    const seoConfig = this.resolveSeoConfigForMode(id);
    this.currentSeoConfig.set(seoConfig);
    this.seo.updatePage(seoConfig);
    this.selectedFiles.set([]);
    this.wordPreview.set(null);
    this.outputPreview.set(null);
    this.progress.set('');
    this.progressPercent.set(0);
    this.resetProcessingViewer();
  }

  private resolveSeoConfigForMode(id: string): (typeof SEO_CONFIGS)[string] {
    switch (id) {
      case 'pdf-word':
        return SEO_CONFIGS['pdfToWord'];
      case 'pdf-text':
        return SEO_CONFIGS['pdfToText'];
      case 'pdf-png': {
        const base = SEO_CONFIGS['pdfToJpg'];
        return {
          ...base,
          heading: 'Convert PDF Pages to PNG Images',
          subHeading:
            'Export PDF pages into crisp, lossless high-resolution PNG images directly inside your browser.',
          breadcrumbs: [
            { label: 'Home', path: '/' },
            { label: 'Tools', path: '/tools' },
            { label: 'Convert', path: '/convert' },
            { label: 'PDF to PNG', path: '/convert' },
          ],
        };
      }
      case 'pdf-jpg': {
        const base = SEO_CONFIGS['pdfToJpg'];
        return {
          ...base,
          heading: 'Convert PDF Pages to JPG Images',
          subHeading:
            'Export PDF pages into compact, high-quality JPG images directly inside your browser.',
          breadcrumbs: [
            { label: 'Home', path: '/' },
            { label: 'Tools', path: '/tools' },
            { label: 'Convert', path: '/convert' },
            { label: 'PDF to JPG', path: '/pdf-to-jpg' },
          ],
        };
      }
      case 'img-pdf': {
        const base = SEO_CONFIGS['jpgToPdf'];
        return {
          ...base,
          heading: 'Convert Images to PDF Online Free',
          breadcrumbs: [
            { label: 'Home', path: '/' },
            { label: 'Tools', path: '/tools' },
            { label: 'Convert', path: '/convert' },
            { label: 'Image to PDF', path: '/jpg-to-pdf' },
          ],
        };
      }
      default:
        return SEO_CONFIGS['convert'];
    }
  }

  setWordPreset(preset: PdfToWordPreset): void {
    if (this.wordPreset() === preset || this.converting()) return;
    this.wordPreset.set(preset);
    const hadPreview = this.wordPreview() !== null;
    this.wordPreview.set(null);
    if (hadPreview && this.selectedFiles().length > 0) {
      void this.previewCurrent();
    }
  }

  get current(): ConvertMode {
    return this.modes.find((m) => m.id === this.active()) ?? this.modes[0];
  }

  get hasActivePreview(): boolean {
    return this.active() === 'pdf-word'
      ? this.wordPreview() !== null
      : this.outputPreview() !== null;
  }

  get previewButtonLabel(): string {
    const id = this.active();
    if (id === 'pdf-text') return 'Preview Text';
    if (id === 'pdf-png' || id === 'pdf-jpg') return 'Preview Images';
    return 'Preview Pages';
  }

  onFilesLoaded(files: LoadedFile[]): void {
    this.selectedFiles.set(files);
    this.wordPreview.set(null);
    this.outputPreview.set(null);
    this.resetProcessingViewer();
    this.toasts.info(`${files.length} file(s) loaded.`);
  }

  clearFiles(): void {
    this.selectedFiles.set([]);
    this.wordPreview.set(null);
    this.outputPreview.set(null);
    this.progress.set('');
    this.progressPercent.set(0);
    this.resetProcessingViewer();
  }

  // ── Hidden PDF processing viewer ──────────────────────────────────────────

  onProcessingPagesLoaded(event: PagesLoadedEvent): void {
    this.processingPageCount.set(event.pagesCount);
    this.clearViewerLoadTimer();
    const resolve = this.pagesLoadedResolver;
    this.pagesLoadedResolver = null;
    this.pagesLoadRejecter = null;
    resolve?.(event.pagesCount);
  }

  onProcessingLoadFailed(error: Error): void {
    this.clearViewerLoadTimer();
    const reject = this.pagesLoadRejecter;
    this.pagesLoadedResolver = null;
    this.pagesLoadRejecter = null;
    reject?.(
      new Error(
        error?.message || 'The PDF could not be opened for processing.',
      ),
    );
  }

  private async preparePdf(file: LoadedFile): Promise<number> {
    this.resetProcessingViewer();

    const url = URL.createObjectURL(
      new Blob([file.data], { type: 'application/pdf' }),
    );

    const ready = new Promise<number>((resolve, reject) => {
      this.pagesLoadedResolver = resolve;
      this.pagesLoadRejecter = reject;
      this.viewerLoadTimer = setTimeout(() => {
        this.pagesLoadRejecter = null;
        this.pagesLoadedResolver = null;
        reject(new Error('Timed out while opening the PDF for processing.'));
      }, 60_000);
    });

    this.processingPageCount.set(0);
    this.docUrl.set(url);

    const pageCount = await ready;
    await this.ensureProcessingViewerReady();
    return pageCount;
  }

  /**
   * The pdf.js app and the service's reference to it are initialized across a
   * couple of Angular/CD cycles after `pagesLoaded`. Poll with a tiny render
   * before starting a full-page conversion so the first page is never missed.
   */
  private async ensureProcessingViewerReady(): Promise<void> {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (this.pdfViewer.ngxExtendedPdfViewerInitialized) {
        try {
          const probe = await this.pdfViewer.getPageAsCanvas(1, { width: 8 });
          if (probe) {
            releaseCanvas(probe);
            return;
          }
        } catch {
          // The service still points at an initializing viewer; retry.
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The PDF renderer did not initialize in time.');
  }

  private async renderPageCanvas(
    pageNumber: number,
  ): Promise<HTMLCanvasElement> {
    const canvas = await this.pdfViewer.getPageAsCanvas(
      pageNumber,
      { scale: RENDER_SCALE },
      '#ffffff',
      '#ffffff',
      undefined,
      undefined,
      0,
    );
    if (!canvas) {
      throw new Error(`Could not render page ${pageNumber}.`);
    }
    return canvas;
  }

  private resetProcessingViewer(): void {
    this.clearViewerLoadTimer();
    const reject = this.pagesLoadRejecter;
    this.pagesLoadedResolver = null;
    this.pagesLoadRejecter = null;
    reject?.(new Error('PDF processing was cancelled.'));

    const url = this.docUrl();
    if (url) {
      URL.revokeObjectURL(url);
    }
    this.docUrl.set(null);
    this.processingPageCount.set(0);
  }

  private clearViewerLoadTimer(): void {
    if (this.viewerLoadTimer !== null) {
      clearTimeout(this.viewerLoadTimer);
      this.viewerLoadTimer = null;
    }
  }

  // ── Conversion & Preview entry points ─────────────────────────────────────

  async previewCurrent(): Promise<void> {
    const files = this.selectedFiles();
    if (!files.length || this.converting()) return;

    const mode = this.active();
    this.converting.set(true);
    this.progress.set('Building preview…');
    this.progressPercent.set(10);

    try {
      if (mode === 'pdf-word') {
        await this.convertPdfToWord(files[0], { download: false });
      } else if (mode === 'img-pdf') {
        await this.convertImagesToPdf(files, { download: false });
      } else if (mode === 'pdf-text') {
        await this.convertPdfToTextOcr(files[0], { download: false });
      } else if (mode === 'pdf-png') {
        await this.convertPdfToImages(files[0], 'png', { download: false });
      } else if (mode === 'pdf-jpg') {
        await this.convertPdfToImages(files[0], 'jpeg', { download: false });
      } else {
        throw new Error('This conversion mode is not supported.');
      }

      this.progressPercent.set(100);
      this.progress.set('');
    } catch (err) {
      this.progress.set('');
      this.progressPercent.set(0);
      this.resetProcessingViewer();
      this.toasts.error(
        err instanceof Error ? err.message : 'Preview generation failed.',
      );
    } finally {
      this.converting.set(false);
    }
  }

  downloadWordPreview(): void {
    const preview = this.wordPreview();
    if (!preview) return;
    this.downloads.download(preview.blob, preview.fileName);
    this.toasts.success(`Downloaded "${preview.fileName}"!`);
  }

  downloadOutputPreview(): void {
    const preview = this.outputPreview();
    if (!preview) return;
    this.downloads.download(preview.blob, preview.fileName);
    this.toasts.success(`Downloaded "${preview.fileName}"!`);
  }

  downloadSinglePreviewPage(page: ConvertPreviewPageItem): void {
    if (!page.fileName) return;
    this.downloads.download(page.blob, page.fileName);
    this.toasts.success(`Downloaded "${page.fileName}"!`);
  }

  async convert(): Promise<void> {
    const files = this.selectedFiles();
    if (!files.length || this.converting()) return;

    const mode = this.active();
    this.converting.set(true);
    this.progress.set('Starting conversion…');
    this.progressPercent.set(10);

    try {
      if (mode === 'pdf-word') {
        await this.convertPdfToWord(files[0], { download: true });
      } else if (mode === 'img-pdf') {
        await this.convertImagesToPdf(files, { download: true });
      } else if (mode === 'pdf-text') {
        await this.convertPdfToTextOcr(files[0], { download: true });
      } else if (mode === 'pdf-png') {
        await this.convertPdfToImages(files[0], 'png', { download: true });
      } else if (mode === 'pdf-jpg') {
        await this.convertPdfToImages(files[0], 'jpeg', { download: true });
      } else {
        throw new Error('This conversion mode is not supported.');
      }

      this.progressPercent.set(100);
      this.progress.set('');
    } catch (err) {
      this.progress.set('');
      this.progressPercent.set(0);
      this.resetProcessingViewer();
      this.toasts.error(
        err instanceof Error ? err.message : 'Conversion failed.',
      );
    } finally {
      this.converting.set(false);
    }
  }

  // ── PDF → images ──────────────────────────────────────────────────────────

  private async convertPdfToImages(
    file: LoadedFile,
    format: 'png' | 'jpeg',
    options: { readonly download: boolean } = { download: true },
  ): Promise<void> {
    this.progress.set('Opening PDF document…');
    this.progressPercent.set(15);

    const totalPages = await this.preparePdf(file);
    const baseName = file.name.replace(/\.pdf$/i, '') || 'document';
    const extension = format === 'png' ? 'png' : 'jpg';
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const pages: ImagePage[] = [];

    try {
      for (let i = 1; i <= totalPages; i++) {
        this.progress.set(`Rendering page ${i} of ${totalPages}…`);
        this.progressPercent.set(
          Math.round(15 + (i / totalPages) * 75),
        );

        const canvas = await this.renderPageCanvas(i);
        const width = canvas.width;
        const height = canvas.height;
        try {
          const blob = await canvasToBlob(canvas, mime, 0.92);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          pages.push({
            name: `${baseName}-page-${i}.${extension}`,
            blob,
            bytes,
            width,
            height,
          });
        } finally {
          releaseCanvas(canvas);
        }
      }

      if (!pages.length) {
        throw new Error('No pages could be rendered from this PDF.');
      }

      const downloadBlob =
        pages.length === 1
          ? pages[0].blob
          : createZipBlob(
              pages.map(
                (page): ZipEntry => ({
                  path: page.name,
                  data: page.bytes,
                }),
              ),
            );
      const downloadName =
        pages.length === 1 ? pages[0].name : `${baseName}-${extension}.zip`;

      if (options.download) {
        this.downloads.download(downloadBlob, downloadName);
        this.toasts.success(
          pages.length === 1
            ? `Page exported as ${extension.toUpperCase()}.`
            : `${pages.length} pages exported as ${extension.toUpperCase()} images.`,
        );
      } else {
        this.outputPreview.set({
          kind: 'pages',
          title: `Converted ${extension.toUpperCase()} Preview`,
          icon: 'fa-solid fa-image',
          metaLabel: `${pages.length} ${pages.length === 1 ? 'image' : 'images'} · ${extension.toUpperCase()} · ${formatBytes(downloadBlob.size)}`,
          downloadLabel:
            pages.length === 1
              ? `Download .${extension}`
              : `Download .zip (${pages.length})`,
          fileName: downloadName,
          blob: downloadBlob,
          pages: pages.map((p, idx) => ({
            id: `${extension}-${idx}`,
            label: `Page ${idx + 1} of ${pages.length} · ${p.name}`,
            dimensionsLabel: `${p.width} × ${p.height} px · ${formatBytes(p.blob.size)}`,
            blob: p.blob,
            fileName: p.name,
          })),
        });
        this.toasts.success(
          `Preview ready (${pages.length} ${pages.length === 1 ? 'image' : 'images'}).`,
        );
      }
    } finally {
      this.resetProcessingViewer();
    }
  }

  // ── PDF → text / Word ─────────────────────────────────────────────────────

  private async convertPdfToTextOcr(
    file: LoadedFile,
    options: { readonly download: boolean } = { download: true },
  ): Promise<void> {
    this.progress.set('Opening PDF document…');
    this.progressPercent.set(15);

    const totalPages = await this.preparePdf(file);
    const pageTexts: string[] = [];
    const failedPages: number[] = [];

    try {
      for (let i = 1; i <= totalPages; i++) {
        try {
          const pageText = await this.extractPageText(i, totalPages);
          pageTexts.push(pageText);
        } catch (err) {
          console.warn(`[ConvertComponent] Page ${i} text extraction failed:`, err);
          failedPages.push(i);
          pageTexts.push('');
        }
      }
    } finally {
      this.resetProcessingViewer();
    }

    if (failedPages.length && pageTexts.some((text) => text.trim())) {
      this.toasts.warning(
        `Some pages could not be read: ${failedPages.join(', ')}.`,
      );
    }

    const textOutput = pageTexts
      .map((text, index) => {
        if (totalPages === 1) {
          return text;
        }
        return `--- Page ${index + 1} ---\n${text}`;
      })
      .join('\n\n')
      .trim();

    if (!textOutput) {
      throw new Error(
        'No readable text was found. The document may be blank or protected.',
      );
    }

    const textBlob = new Blob([textOutput], {
      type: 'text/plain;charset=utf-8',
    });
    const outName = file.name.replace(/\.pdf$/i, '') + '.txt';

    if (options.download) {
      this.downloads.download(textBlob, outName);
      this.toasts.success(`Text extracted and downloaded as "${outName}"!`);
    } else {
      const charCount = textOutput.length.toLocaleString();
      this.outputPreview.set({
        kind: 'text',
        title: 'Extracted Text Preview',
        icon: 'fa-solid fa-file-lines',
        metaLabel: `${totalPages} ${totalPages === 1 ? 'page' : 'pages'} · ${charCount} characters`,
        downloadLabel: 'Download .txt',
        fileName: outName,
        blob: textBlob,
        text: textOutput,
      });
      this.toasts.success('Text preview ready! Review below or download .txt.');
    }
  }

  private async convertPdfToWord(
    file: LoadedFile,
    options: { readonly download: boolean } = { download: true },
  ): Promise<void> {
    const docTitle = file.name.replace(/\.pdf$/i, '') || 'document';
    const outName = `${docTitle}.docx`;
    const preset = this.wordPreset();
    const extractImageText = preset === 'ocr-editable';

    try {
      const result = await this.pdfToWord.convert(file.data, {
        title: docTitle,
        mode: 'flow',
        extractImageText,
        onProgress: (status, percent) => {
          this.progress.set(status);
          this.progressPercent.set(percent);
        },
      });

      if (result.failedPages.length > 0) {
        this.toasts.warning(
          `Some pages could not be read: ${result.failedPages.join(', ')}.`,
        );
      }

      const details: string[] = [
        `${result.stats.pageCount} ${result.stats.pageCount === 1 ? 'page' : 'pages'}`,
      ];
      if (result.stats.tableCount > 0) {
        details.push(
          `${result.stats.tableCount} ${result.stats.tableCount === 1 ? 'table' : 'tables'}`,
        );
      }
      if (result.stats.imageCount > 0) {
        details.push(
          `${result.stats.imageCount} ${result.stats.imageCount === 1 ? 'image' : 'images'}`,
        );
      }
      if (result.ocrPages > 0) {
        details.push(`${result.ocrPages} OCR`);
      }

      if (options.download) {
        this.downloads.download(result.blob, outName);
        this.toasts.success(
          `Converted to "${outName}" (${details.join(' · ')})!`,
        );
      } else {
        this.wordPreview.set({
          model: result.model,
          blob: result.blob,
          fileName: outName,
          preset,
          ocrPages: result.ocrPages,
        });
        this.toasts.success(
          `Preview ready (${details.join(' · ')}). Review pages below or download .docx.`,
        );
      }
      return;
    } catch (pdfiumErr) {
      console.warn(
        '[ConvertComponent] PDFium layout engine failed; falling back to pdf.js text-layout parser:',
        pdfiumErr,
      );
    }

    // Fallback: extract positioned text items via pdf.js (with OCR fallback for scanned pages)
    // and run the same layout reconstruction analyzer.
    this.progress.set('Opening PDF document…');
    this.progressPercent.set(15);

    const totalPages = await this.preparePdf(file);
    const rawPages: PdfPageRawLayout[] = [];
    const failedPages: number[] = [];
    let ocrPages = 0;

    try {
      for (let i = 1; i <= totalPages; i++) {
        this.progress.set(`Analyzing page ${i} of ${totalPages}…`);
        this.progressPercent.set(Math.round(15 + (i / totalPages) * 70));

        try {
          const size = await this.pdfRender
            .getPageSize(i)
            .catch(() => ({ width: 612, height: 792 }));
          const items = await this.pdfRender.getTextItems(i);
          const rawPage = pdfjsItemsToRawPage(
            i - 1,
            size.width,
            size.height,
            items,
          );
          const chars = rawPage.textRuns.reduce(
            (sum, r) => sum + r.text.replace(/\s+/g, '').length,
            0,
          );

          if (!extractImageText && chars >= MIN_TEXT_LAYER_CHARS) {
            rawPages.push(rawPage);
            continue;
          }

          this.progress.set(`OCRing page ${i} of ${totalPages}…`);
          const canvas = await this.renderPageCanvas(i);
          try {
            const ocrResult = await this.ocr.recognize(
              canvas,
              'eng',
              (p) => {
                this.progress.set(
                  `OCRing page ${i} of ${totalPages} (${p.progress}%)…`,
                );
              },
              { blocks: true },
            );
            ocrPages++;
            rawPages.push(
              ocrWordsToRawPage(
                i - 1,
                size.width,
                size.height,
                canvas.width,
                canvas.height,
                ocrResult.words ?? [],
                ocrResult.text,
              ),
            );
          } finally {
            releaseCanvas(canvas);
          }
        } catch (err) {
          console.warn(
            `[ConvertComponent] Page ${i} fallback conversion failed:`,
            err,
          );
          failedPages.push(i);
        }
      }
    } finally {
      this.resetProcessingViewer();
    }

    if (failedPages.length && rawPages.some((p) => p.textRuns.length > 0)) {
      this.toasts.warning(
        `Some pages could not be read: ${failedPages.join(', ')}.`,
      );
    }

    const hasContent = rawPages.some((p) => p.textRuns.length > 0);
    if (!hasContent) {
      throw new Error(
        'No readable text was found. The document may be blank or protected.',
      );
    }

    const model = analyzePdfLayout(rawPages, { title: docTitle, mode: 'flow' });
    const docxBlob = createStructuredDocxBlob(model);

    if (options.download) {
      this.downloads.download(docxBlob, outName);
      this.toasts.success(`Successfully converted to "${outName}"!`);
    } else {
      this.wordPreview.set({
        model,
        blob: docxBlob,
        fileName: outName,
        preset,
        ocrPages,
      });
      this.toasts.success('Preview ready! Review pages below or download .docx.');
    }
  }

  private async extractPageText(
    pageNumber: number,
    totalPages: number,
  ): Promise<string> {
    this.progress.set(`Reading page ${pageNumber} of ${totalPages}…`);
    this.progressPercent.set(
      Math.round(15 + (pageNumber / totalPages) * 70),
    );

    const text = await this.pdfViewer.getPageAsText(pageNumber);
    if (text.trim().replace(/\s+/g, '').length >= MIN_TEXT_LAYER_CHARS) {
      return text;
    }

    this.progress.set(`OCRing page ${pageNumber} of ${totalPages}…`);
    const canvas = await this.renderPageCanvas(pageNumber);
    try {
      const result = await this.ocr.recognize(canvas, 'eng', (p) => {
        this.progress.set(
          `OCRing page ${pageNumber} of ${totalPages} (${p.progress}%)…`,
        );
      });
      return result.text.trim();
    } finally {
      releaseCanvas(canvas);
    }
  }

  // ── Images → PDF ──────────────────────────────────────────────────────────

  private async convertImagesToPdf(
    files: LoadedFile[],
    options: { readonly download: boolean } = { download: true },
  ): Promise<void> {
    this.progress.set('Creating PDF document…');
    this.progressPercent.set(10);

    const doc = await PDFDocument.create();
    doc.setProducer('iPDFEditor Client-Side');
    doc.setCreator('iPDFEditor');

    const failures: string[] = [];
    const previewPages: ConvertPreviewPageItem[] = [];
    let embeddedCount = 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      this.progress.set(`Embedding image ${i + 1} of ${files.length}…`);
      this.progressPercent.set(
        Math.round(10 + ((i + 1) / files.length) * 70),
      );

      try {
        const embedded = await this.embedImage(doc, file);
        const natural = embedded.scale(1);
        // Keep very large camera images inside practical PDF page limits while
        // preserving their aspect ratio.
        const maxPageSide = 2000;
        const fit = Math.min(
          1,
          maxPageSide / Math.max(1, natural.width, natural.height),
        );
        const width = Math.max(1, natural.width * fit);
        const height = Math.max(1, natural.height * fit);
        const page = doc.addPage([width, height]);
        page.drawImage(embedded, {
          x: 0,
          y: 0,
          width,
          height,
        });
        embeddedCount++;

        if (!options.download) {
          previewPages.push({
            id: `img-pdf-${i}`,
            label: `Page ${embeddedCount} · ${file.name}`,
            dimensionsLabel: `${(width / 72).toFixed(1)}" × ${(height / 72).toFixed(1)}"`,
            blob: new Blob([file.data], {
              type: file.file.type || 'image/png',
            }),
          });
        }
      } catch (err) {
        console.warn('[ConvertComponent] Failed to embed image:', file.name, err);
        failures.push(file.name);
      }
    }

    if (embeddedCount === 0) {
      throw new Error(
        failures.length
          ? `None of the selected images could be read (${failures.join(', ')}).`
          : 'No images were selected.',
      );
    }

    this.progress.set('Saving PDF…');
    this.progressPercent.set(90);

    const pdfBytes = await doc.save();
    const blob = new Blob([pdfBytes as BlobPart], { type: 'application/pdf' });
    const outName = 'converted-images.pdf';

    if (options.download) {
      this.downloads.download(blob, outName);
      if (failures.length) {
        this.toasts.warning(
          `Converted ${embeddedCount} image(s). Skipped: ${failures.join(', ')}.`,
        );
      } else {
        this.toasts.success('Images converted to PDF successfully!');
      }
    } else {
      this.outputPreview.set({
        kind: 'pages',
        title: 'Converted PDF Preview',
        icon: 'fa-solid fa-file-pdf',
        metaLabel: `${embeddedCount} ${embeddedCount === 1 ? 'page' : 'pages'} · ${formatBytes(blob.size)}`,
        downloadLabel: 'Download .pdf',
        fileName: outName,
        blob,
        pages: previewPages,
      });
      if (failures.length) {
        this.toasts.warning(
          `Preview ready (${embeddedCount} pages). Skipped: ${failures.join(', ')}.`,
        );
      } else {
        this.toasts.success(
          `PDF preview ready (${embeddedCount} ${embeddedCount === 1 ? 'page' : 'pages'}).`,
        );
      }
    }
  }

  private async embedImage(
    doc: PDFDocument,
    file: LoadedFile,
  ): Promise<PDFImage> {
    const bytes = new Uint8Array(file.data);
    const mime = (file.file.type || '').toLowerCase();
    const name = file.name.toLowerCase();

    if (
      mime.includes('jpeg') ||
      mime.includes('jpg') ||
      name.endsWith('.jpg') ||
      name.endsWith('.jpeg')
    ) {
      return await doc.embedJpg(bytes);
    }

    if (mime.includes('png') || name.endsWith('.png')) {
      return await doc.embedPng(bytes);
    }

    // WebP, GIF, BMP, SVG and other browser-decodable formats must be
    // normalized to PNG because pdf-lib only embeds JPEG and PNG directly.
    const pngBytes = await rasterizeImageToPng(file);
    return await doc.embedPng(pngBytes);
  }

  copyExtractedText(): void {
    const preview = this.outputPreview();
    if (!preview || preview.kind !== 'text') return;
    navigator.clipboard.writeText(preview.text).then(() => {
      this.toasts.success('Text copied to clipboard!');
    });
  }
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 1;
  canvas.height = 1;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('The page could not be encoded as an image.'));
        }
      },
      type,
      quality,
    );
  });
}

async function rasterizeImageToPng(file: LoadedFile): Promise<Uint8Array> {
  const blob = new Blob([file.data], {
    type: file.file.type || 'application/octet-stream',
  });

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, bitmap.width);
    canvas.height = Math.max(1, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas is not available.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    const pngBlob = await canvasToBlob(canvas, 'image/png');
    return new Uint8Array(await pngBlob.arrayBuffer());
  } catch {
    // Fallback for formats createImageBitmap does not handle directly (e.g. SVG).
    return await rasterizeWithImageElement(blob);
  } finally {
    bitmap?.close();
  }
}

function rasterizeWithImageElement(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, img.naturalWidth || img.width || 800);
        canvas.height = Math.max(1, img.naturalHeight || img.height || 600);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('Canvas is not available.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        canvasToBlob(canvas, 'image/png')
          .then(async (pngBlob) => {
            URL.revokeObjectURL(url);
            resolve(new Uint8Array(await pngBlob.arrayBuffer()));
          })
          .catch((err) => {
            URL.revokeObjectURL(url);
            reject(err);
          });
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('The image format could not be decoded.'));
    };
    img.src = url;
  });
}
