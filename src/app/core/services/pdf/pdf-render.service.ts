import { Injectable, inject } from '@angular/core';
import {
  NgxExtendedPdfViewerService,
  PDFNotificationService,
  PDFScriptLoaderService,
} from 'ngx-extended-pdf-viewer';

export interface PdfjsTextItemLike {
  readonly str?: string;
  readonly fontName?: string;
  readonly height?: number;
  readonly width?: number;
  readonly transform?: readonly number[];
}

export interface PdfjsViewportLike {
  readonly width: number;
  readonly height: number;
  readonly transform: readonly number[];
}

export interface PdfjsPageLike {
  readonly rotate?: number;
  getViewport(params: { scale: number; rotation?: number }): PdfjsViewportLike;
  render?(params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfjsViewportLike;
    background?: string;
  }): { promise: Promise<void> };
  getTextContent(): Promise<{ items: readonly PdfjsTextItemLike[] }>;
}

export interface PdfjsDocumentLike {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<PdfjsPageLike>;
}

interface PdfViewerApplicationLike {
  readonly pdfDocument?: PdfjsDocumentLike;
}

/**
 * Thin helper around the mounted ngx-extended-pdf-viewer instance.
 *
 * Tools mount one `app-pdf-render-host` for the document they are processing;
 * this service then renders pages and extracts text from that document. Keeping
 * a single host per workspace avoids the singleton service pointing at a stale
 * viewer and keeps every tool on the same pdf.js build.
 */
@Injectable({ providedIn: 'root' })
export class PdfRenderService {
  private readonly viewer = inject(NgxExtendedPdfViewerService);
  private readonly notifications = inject(PDFNotificationService, { optional: true });
  private readonly scriptLoader = inject(PDFScriptLoaderService, { optional: true });

  private get application(): PdfViewerApplicationLike | null {
    const fromSignal = this.notifications?.onPDFJSInitSignal() as
      | PdfViewerApplicationLike
      | undefined;
    if (fromSignal?.pdfDocument) return fromSignal;

    const fromLoader = this.scriptLoader?.PDFViewerApplication as
      | PdfViewerApplicationLike
      | undefined;
    if (fromLoader?.pdfDocument) return fromLoader;

    const fromWindow = (
      window as unknown as { PDFViewerApplication?: PdfViewerApplicationLike }
    ).PDFViewerApplication;
    return fromWindow ?? null;
  }

  get document(): PdfjsDocumentLike | null {
    return this.application?.pdfDocument ?? null;
  }

  get pageCount(): number {
    return this.document?.numPages ?? 0;
  }

  async waitUntilReady(timeoutMs = 60_000): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const doc = this.document;
      if (doc && this.viewer.ngxExtendedPdfViewerInitialized) {
        try {
          const probe = await Promise.race([
            this.viewer.getPageAsCanvas(1, { width: 8 }),
            new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 500)),
          ]);
          if (probe) {
            probe.width = 1;
            probe.height = 1;
            return;
          }
        } catch {
          // The viewer is still initialising; retry.
        }
      }
      if (doc && Date.now() - started >= 180) {
        try {
          const page = await doc.getPage(1);
          if (page && typeof page.render === 'function') {
            return;
          }
        } catch {
          // The document is still loading; retry.
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    throw new Error('The PDF renderer did not initialize in time.');
  }

  /**
   * Waits for a newly loaded document (different object identity) with the
   * expected page count. Useful when a host reloads a different PDF that has
   * the same number of pages.
   */
  async waitForNewDocument(
    previous: PdfjsDocumentLike | null,
    expectedPages: number,
    timeoutMs = 45_000,
  ): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const current = this.document;
      if (
        current &&
        current !== previous &&
        current.numPages === expectedPages &&
        this.viewer.ngxExtendedPdfViewerInitialized
      ) {
        await this.waitUntilReady(timeoutMs - (Date.now() - started));
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await this.waitUntilReady();
  }

  async renderPage(
    pageNumber: number,
    scale = 2,
    rotation?: 0 | 90 | 180 | 270,
  ): Promise<HTMLCanvasElement> {
    if (this.viewer.ngxExtendedPdfViewerInitialized) {
      try {
        const canvas = await this.viewer.getPageAsCanvas(
          pageNumber,
          { scale },
          undefined,
          undefined,
          undefined,
          undefined,
          rotation,
        );
        if (canvas) {
          return canvas;
        }
      } catch {
        // Fall back to rendering directly from pdfDocument below.
      }
    }
    const directCanvas = await this.renderPageDirectly(pageNumber, scale, rotation);
    if (directCanvas) {
      return directCanvas;
    }
    throw new Error(`Could not render page ${pageNumber}.`);
  }

  private async renderPageDirectly(
    pageNumber: number,
    scale: number,
    rotation?: 0 | 90 | 180 | 270,
  ): Promise<HTMLCanvasElement | null> {
    const doc = this.document;
    if (!doc) return null;
    const page = await doc.getPage(pageNumber);
    if (typeof page.render !== 'function') return null;
    const effectiveRotation = ((rotation ?? 0) + (page.rotate ?? 0)) % 360;
    const viewport = page.getViewport({ scale, rotation: effectiveRotation });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport, background: '#ffffff' }).promise;
    return canvas;
  }

  async getPageText(pageNumber: number): Promise<string> {
    return await this.viewer.getPageAsText(pageNumber);
  }

  async getPageLines(pageNumber: number): Promise<Array<{ text: string; y?: number }>> {
    const lines = await this.viewer.getPageAsLines(pageNumber);
    return lines.map((line: unknown) => {
      const candidate = line as { text?: string; y?: number };
      return { text: candidate.text ?? '', y: candidate.y };
    });
  }

  async getTextItems(pageNumber: number): Promise<readonly PdfjsTextItemLike[]> {
    const doc = this.document;
    if (!doc) {
      throw new Error('No PDF document is loaded.');
    }
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    return content.items;
  }

  async getPageSize(
    pageNumber: number,
  ): Promise<{ width: number; height: number }> {
    const viewport = await this.getPageViewport(pageNumber);
    return { width: viewport.width, height: viewport.height };
  }

  async getPageViewport(
    pageNumber: number,
    scale = 1,
  ): Promise<PdfjsViewportLike> {
    const doc = this.document;
    if (!doc) {
      throw new Error('No PDF document is loaded.');
    }
    const page = await doc.getPage(pageNumber);
    return page.getViewport({ scale });
  }
}

export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 1;
  canvas.height = 1;
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  type = 'image/png',
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not encode the page as an image.'));
      },
      type,
      quality,
    );
  });
}
