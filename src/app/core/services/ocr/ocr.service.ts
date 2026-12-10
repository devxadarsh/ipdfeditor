import { Injectable, OnDestroy } from '@angular/core';
import { createWorker, Worker as TesseractWorker } from 'tesseract.js';

export interface OcrResult {
  readonly text: string;
  readonly confidence: number;
  /** Searchable PDF bytes produced by Tesseract (image + invisible text layer). */
  readonly pdfBytes?: Uint8Array;
  /** Word-level boxes, when `blocks` output was requested. */
  readonly words?: readonly OcrWord[];
}

export interface OcrWord {
  readonly text: string;
  readonly confidence: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface OcrProgress {
  readonly status: string;
  readonly progress: number;
}

export interface OcrOutputOptions {
  readonly pdf?: boolean;
  readonly blocks?: boolean;
}

/**
 * In-browser client-side OCR service using the Tesseract.js WASM engine.
 *
 * 100% private: worker, core and language data are served from this origin.
 * Document pages never leave the browser.
 */
@Injectable({ providedIn: 'root' })
export class OcrService implements OnDestroy {
  private workerPromise: Promise<TesseractWorker> | null = null;
  private currentLanguage = 'eng';
  private currentProgress: ((progress: OcrProgress) => void) | undefined;

  private async getWorker(
    lang = 'eng',
    onProgress?: (progress: OcrProgress) => void,
  ): Promise<TesseractWorker> {
    if (!this.workerPromise || this.currentLanguage !== lang) {
      if (this.workerPromise) {
        const oldWorker = await this.workerPromise;
        await oldWorker.terminate();
      }
      this.currentLanguage = lang;
      this.currentProgress = onProgress;
      this.workerPromise = createWorker(lang, 1, {
        workerPath: '/tesseract/worker.min.js',
        corePath: '/tesseract-core',
        langPath: '/tessdata',
        workerBlobURL: false,
        logger: (m: { status?: string; progress?: number }) => {
          if (this.currentProgress && m && typeof m.progress === 'number') {
            this.currentProgress({
              status: m.status || 'Processing',
              progress: Math.round(m.progress * 100),
            });
          }
        },
      });
    }
    this.currentProgress = onProgress;
    return await this.workerPromise;
  }

  /**
   * Recognise text in an image (DataURL, Blob, or Canvas) locally.
   */
  async recognize(
    imageSource: string | HTMLCanvasElement | Blob,
    lang = 'eng',
    onProgress?: (progress: OcrProgress) => void,
    output?: OcrOutputOptions,
  ): Promise<OcrResult> {
    try {
      const worker = await this.getWorker(lang, onProgress);
      const formats = {
        text: true,
        ...(output?.blocks ? { blocks: true } : {}),
        ...(output?.pdf ? { pdf: true } : {}),
      };
      const res = await worker.recognize(imageSource, {}, formats);
      const words: OcrWord[] = [];
      const blocks = res.data.blocks;
      if (Array.isArray(blocks)) {
        for (const block of blocks) {
          for (const paragraph of block.paragraphs || []) {
            for (const line of paragraph.lines || []) {
              for (const word of line.words || []) {
                const b = word.bbox;
                if (!b) continue;
                words.push({
                  text: word.text,
                  confidence: word.confidence,
                  x0: b.x0,
                  y0: b.y0,
                  x1: b.x1,
                  y1: b.y1,
                });
              }
            }
          }
        }
      }
      const pdf = res.data.pdf;
      return {
        text: res.data.text ?? '',
        confidence: res.data.confidence ?? 0,
        pdfBytes: Array.isArray(pdf) ? new Uint8Array(pdf) : undefined,
        words: words.length ? words : undefined,
      };
    } catch (err) {
      console.error('[OcrService] OCR recognition error:', err);
      throw new Error(
        err instanceof Error
          ? err.message
          : 'Could not perform text recognition on document.',
      );
    }
  }

  async ngOnDestroy(): Promise<void> {
    if (this.workerPromise) {
      try {
        const worker = await this.workerPromise;
        await worker.terminate();
      } catch {}
      this.workerPromise = null;
    }
  }
}
