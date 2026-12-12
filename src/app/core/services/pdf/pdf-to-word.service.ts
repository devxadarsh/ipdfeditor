import { Injectable, OnDestroy, inject } from '@angular/core';
import * as Comlink from 'comlink';
import type {
  DocxDocumentModel,
  DocxLayoutMode,
  PdfLayoutImage,
  PdfLayoutWorkerApi,
  PdfPageRawLayout,
  PdfWorkerPageLayout,
} from '../../models/docx-layout.models';
import {
  analyzePdfLayout,
  ocrWordsToRawPage,
} from '../../utilities/pdf-layout-analyzer.util';
import { createStructuredDocxBlob } from '../../utilities/docx.util';
import { OcrService } from '../ocr/ocr.service';

const MIN_TEXT_LAYER_CHARS = 20;

export interface PdfToWordOptions {
  readonly title: string;
  readonly mode: DocxLayoutMode;
  readonly onProgress?: (status: string, percent: number) => void;
}

export interface PdfToWordResult {
  readonly blob: Blob;
  readonly model: DocxDocumentModel;
  readonly stats: DocxDocumentModel['stats'];
  readonly ocrPages: number;
  readonly failedPages: readonly number[];
}

/**
 * Orchestrates 100% client-side PDF → Word (.docx) conversion.
 *
 * Uses the PDFium Web Worker to extract exact page geometry, typography,
 * colors, vector lines/rectangles, images, and hyperlinks off the UI thread,
 * falls back to local Tesseract OCR with word bounding boxes on scanned pages,
 * reconstructs document structure (headings, paragraphs, tables, columns,
 * alignment, spacing), and compiles a valid OpenXML `.docx` Blob.
 */
@Injectable({ providedIn: 'root' })
export class PdfToWordService implements OnDestroy {
  private readonly ocr = inject(OcrService);

  private worker: Worker | null = null;
  private api: Comlink.Remote<PdfLayoutWorkerApi> | null = null;
  private wasmUrl = '';

  private getApi(): Comlink.Remote<PdfLayoutWorkerApi> {
    if (!this.api) {
      this.worker = new Worker(
        new URL('../../../workers/pdfium/pdfium-layout.worker', import.meta.url),
        { type: 'module' },
      );
      this.api = Comlink.wrap<PdfLayoutWorkerApi>(this.worker);
    }
    return this.api;
  }

  private resolveWasmUrl(): string {
    if (this.wasmUrl) {
      return this.wasmUrl;
    }
    try {
      this.wasmUrl = new URL('pdfium.wasm', document.baseURI).href;
    } catch {
      this.wasmUrl = 'pdfium.wasm';
    }
    return this.wasmUrl;
  }

  async convert(
    pdfBytes: ArrayBuffer,
    options: PdfToWordOptions,
  ): Promise<PdfToWordResult> {
    const progress = options.onProgress ?? (() => undefined);
    progress('Opening PDF layout engine…', 10);

    const api = this.getApi();
    // Pass a copy so the caller's ArrayBuffer remains intact.
    const { pageCount } = await api.open(
      pdfBytes.slice(0),
      this.resolveWasmUrl(),
    );

    if (pageCount <= 0) {
      throw new Error('The PDF contains no pages to convert.');
    }

    const rawPages: PdfPageRawLayout[] = [];
    const failedPages: number[] = [];
    let ocrPages = 0;

    try {
      for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
        const pageNum = pageIndex + 1;
        const pct = Math.round(12 + (pageIndex / pageCount) * 72);
        progress(`Analyzing layout of page ${pageNum} of ${pageCount}…`, pct);

        try {
          const extracted = await api.extractPage(pageIndex, {
            includeImages: options.mode === 'flow',
            includeNonTextBackground: options.mode === 'exact',
            backgroundScale: 1.5,
          });

          const normalized = await this.normalizeWorkerPage(extracted);

          if (extracted.textCharCount >= MIN_TEXT_LAYER_CHARS) {
            rawPages.push(normalized);
            continue;
          }

          // Scanned page (or image-only page): render via PDFium and run local OCR with boxes.
          progress(`OCRing scanned page ${pageNum} of ${pageCount}…`, pct);
          const rendered = await api.renderPageRgba(pageIndex, 2);
          const canvas = rgbaToCanvas(
            rendered.width,
            rendered.height,
            rendered.rgba,
          );
          try {
            const ocrResult = await this.ocr.recognize(
              canvas,
              'eng',
              (p) => {
                progress(
                  `OCRing page ${pageNum} of ${pageCount} (${p.progress}%)…`,
                  pct,
                );
              },
              { blocks: true },
            );

            if (ocrResult.text.trim().length > 0) {
              ocrPages++;
              const ocrPage = ocrWordsToRawPage(
                pageIndex,
                normalized.width,
                normalized.height,
                rendered.width,
                rendered.height,
                ocrResult.words ?? [],
                ocrResult.text,
              );
              rawPages.push({
                ...ocrPage,
                lines: normalized.lines,
                rects: normalized.rects,
                images: normalized.images,
                links: normalized.links,
                backgroundImage: normalized.backgroundImage,
              });
            } else {
              // Keep non-text visual page (e.g., cover art or full-page diagram).
              rawPages.push(normalized);
            }
          } finally {
            canvas.width = 1;
            canvas.height = 1;
          }
        } catch (err) {
          console.warn(`[PdfToWordService] Page ${pageNum} extraction failed:`, err);
          failedPages.push(pageNum);
        }
      }
    } finally {
      try {
        await api.close();
      } catch {
        /* ignore cleanup errors */
      }
    }

    const hasAnyContent = rawPages.some(
      (p) =>
        p.textRuns.length > 0 ||
        p.images.length > 0 ||
        p.backgroundImage !== undefined,
    );
    if (!hasAnyContent) {
      throw new Error(
        'No readable text or visual content was found. The document may be blank or password-protected.',
      );
    }

    progress('Reconstructing document structure & tables…', 88);
    const model = analyzePdfLayout(rawPages, {
      title: options.title,
      mode: options.mode,
    });

    progress('Packaging Microsoft Word (.docx) file…', 95);
    const blob = createStructuredDocxBlob(model);

    return {
      blob,
      model,
      stats: model.stats,
      ocrPages,
      failedPages,
    };
  }

  private async normalizeWorkerPage(
    page: PdfWorkerPageLayout,
  ): Promise<PdfPageRawLayout> {
    const images: PdfLayoutImage[] = [...page.images];
    for (const raw of page.rawImages) {
      const encoded = await encodeRgbaOnMainThread(
        raw.pixelWidth,
        raw.pixelHeight,
        raw.rgba,
        false,
      );
      if (encoded) {
        images.push({
          id: raw.id,
          x: raw.x,
          y: raw.y,
          width: raw.width,
          height: raw.height,
          pixelWidth: raw.pixelWidth,
          pixelHeight: raw.pixelHeight,
          mimeType: encoded.mimeType,
          bytes: encoded.bytes,
        });
      }
    }

    let backgroundImage = page.backgroundImage;
    if (!backgroundImage && page.backgroundRgba) {
      const encoded = await encodeRgbaOnMainThread(
        page.backgroundRgba.pixelWidth,
        page.backgroundRgba.pixelHeight,
        page.backgroundRgba.rgba,
        true,
      );
      if (encoded) {
        backgroundImage = {
          mimeType: encoded.mimeType,
          bytes: encoded.bytes,
          pixelWidth: page.backgroundRgba.pixelWidth,
          pixelHeight: page.backgroundRgba.pixelHeight,
        };
      }
    }

    return {
      pageIndex: page.pageIndex,
      width: page.width,
      height: page.height,
      rotation: page.rotation,
      textRuns: page.textRuns,
      lines: page.lines,
      rects: page.rects,
      images,
      links: page.links,
      backgroundImage,
    };
  }

  ngOnDestroy(): void {
    try {
      void this.api?.close();
    } catch {
      /* ignore */
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
      this.api = null;
    }
  }
}

function rgbaToCanvas(
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const imgData = ctx.createImageData(canvas.width, canvas.height);
    imgData.data.set(rgba);
    ctx.putImageData(imgData, 0, 0);
  }
  return canvas;
}

async function encodeRgbaOnMainThread(
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
  preferJpeg: boolean,
): Promise<{ mimeType: 'image/png' | 'image/jpeg'; bytes: Uint8Array } | null> {
  const canvas = rgbaToCanvas(width, height, rgba);
  try {
    const mimeType: 'image/png' | 'image/jpeg' = preferJpeg
      ? 'image/jpeg'
      : 'image/png';
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, mimeType, preferJpeg ? 0.88 : undefined),
    );
    if (!blob) return null;
    return {
      mimeType,
      bytes: new Uint8Array(await blob.arrayBuffer()),
    };
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
}
