import { Injectable, OnDestroy, inject } from '@angular/core';
import * as Comlink from 'comlink';
import type {
  DocxDocumentModel,
  DocxLayoutMode,
  PdfLayoutImage,
  PdfLayoutTextRun,
  PdfLayoutWorkerApi,
  PdfPageRawLayout,
  PdfWorkerPageLayout,
} from '../../models/docx-layout.models';
import {
  analyzePdfLayout,
  ocrWordsToImageRuns,
  ocrWordsToRawPage,
} from '../../utilities/pdf-layout-analyzer.util';
import { createStructuredDocxBlob } from '../../utilities/docx.util';
import { OcrService } from '../ocr/ocr.service';

const MIN_TEXT_LAYER_CHARS = 20;
const MAX_OCR_IMAGES_PER_PAGE = 12;
const MAX_OCR_IMAGE_CANVAS_DIM = 1600;

export type PdfToWordPreset = 'editable' | 'ocr-editable';

export interface PdfToWordOptions {
  readonly title: string;
  readonly mode: DocxLayoutMode;
  /** When true (OCR + Editable), also runs local Tesseract OCR on embedded images to extract editable text from inside images/screenshots. */
  readonly extractImageText?: boolean;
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
            if (options.extractImageText && normalized.images.length > 0) {
              const ocrEnhanced = await this.extractTextFromEmbeddedImages(
                normalized,
                pageNum,
                pageCount,
                pct,
                progress,
              );
              if (ocrEnhanced.extractedFromImages) {
                ocrPages++;
              }
              rawPages.push(ocrEnhanced.page);
            } else {
              rawPages.push(normalized);
            }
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
              const nonFullPageImages = normalized.images.filter(
                (img) =>
                  !(
                    img.width >= normalized.width * 0.85 &&
                    img.height >= normalized.height * 0.85
                  ),
              );
              rawPages.push({
                ...ocrPage,
                lines: normalized.lines,
                rects: normalized.rects,
                images: nonFullPageImages,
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

  private async extractTextFromEmbeddedImages(
    page: PdfPageRawLayout,
    pageNum: number,
    pageCount: number,
    pct: number,
    progress: (status: string, percent: number) => void,
  ): Promise<{ page: PdfPageRawLayout; extractedFromImages: boolean }> {
    const mergedRuns: PdfLayoutTextRun[] = [...page.textRuns];
    const remainingImages: PdfLayoutImage[] = [];
    let extractedFromImages = false;
    let processedCount = 0;

    for (const img of page.images) {
      const eligible =
        processedCount < MAX_OCR_IMAGES_PER_PAGE &&
        img.width >= 36 &&
        img.height >= 18 &&
        img.pixelWidth >= 40 &&
        img.pixelHeight >= 20 &&
        img.bytes.byteLength > 0;

      if (!eligible) {
        remainingImages.push(img);
        continue;
      }

      processedCount++;
      progress(
        `OCRing image ${processedCount} on page ${pageNum} of ${pageCount}…`,
        pct,
      );

      const canvas = await encodedImageToOcrCanvas(img.bytes, img.mimeType);
      if (!canvas) {
        remainingImages.push(img);
        continue;
      }

      try {
        const ocrResult = await this.ocr.recognize(
          canvas,
          'eng',
          (p) => {
            progress(
              `OCRing image ${processedCount} on page ${pageNum} of ${pageCount} (${p.progress}%)…`,
              pct,
            );
          },
          { blocks: true },
        );

        const imageRuns = ocrWordsToImageRuns(
          img,
          canvas.width,
          canvas.height,
          ocrResult.words ?? [],
          ocrResult.text,
          mergedRuns,
        );

        if (imageRuns.length > 0) {
          mergedRuns.push(...imageRuns);
          extractedFromImages = true;
        } else {
          // Pure photograph/illustration without readable text — preserve as image.
          remainingImages.push(img);
        }
      } catch {
        remainingImages.push(img);
      } finally {
        canvas.width = 1;
        canvas.height = 1;
      }
    }

    if (!extractedFromImages) {
      return { page, extractedFromImages: false };
    }

    return {
      page: {
        ...page,
        textRuns: mergedRuns,
        images: remainingImages,
      },
      extractedFromImages: true,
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

async function encodedImageToOcrCanvas(
  bytes: Uint8Array,
  mimeType: 'image/png' | 'image/jpeg',
): Promise<HTMLCanvasElement | null> {
  const blob = new Blob([bytes as BlobPart], { type: mimeType });
  const drawScaled = (
    source: CanvasImageSource,
    naturalW: number,
    naturalH: number,
  ): HTMLCanvasElement | null => {
    if (naturalW <= 0 || naturalH <= 0) return null;
    // Upscale smaller screenshots/text crops (~2x) for sharper Tesseract OCR
    // while capping large images so browser memory stays bounded.
    const maxDim = Math.max(naturalW, naturalH);
    const desiredScale = maxDim < 600 ? 2 : 1;
    const scale = Math.min(desiredScale, MAX_OCR_IMAGE_CANVAS_DIM / maxDim);
    const outW = Math.max(1, Math.round(naturalW * scale));
    const outH = Math.max(1, Math.round(naturalH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // White backing ensures transparent PNG text renders cleanly for OCR.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(source, 0, 0, outW, outH);
    return canvas;
  };

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      try {
        return drawScaled(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close();
      }
    } catch {
      /* fallback to Image element */
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = url;
    });
    return drawScaled(img, img.naturalWidth, img.naturalHeight);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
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
