import { Component, EventEmitter, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  NgxExtendedPdfViewerModule,
  NgxExtendedPdfViewerService,
  PagesLoadedEvent,
} from 'ngx-extended-pdf-viewer';
import { PdfRenderHostComponent } from '../../../shared/components/pdf-render-host/pdf-render-host.component';
import { PdfRenderService, releaseCanvas } from './pdf-render.service';

@Component({
  standalone: true,
  imports: [NgxExtendedPdfViewerModule],
  template: `
    <div style="width: 800px; height: 600px;">
      @if (src()) {
        <ngx-extended-pdf-viewer
          [src]="src()!"
          [showToolbar]="false"
          [showSidebarButton]="false"
          [showOpenFileButton]="false"
          [showPrintButton]="false"
          [showDownloadButton]="false"
          [showFindButton]="false"
          [showPagingButtons]="false"
          [showZoomButtons]="false"
          (pagesLoaded)="loaded.emit($event)"
        ></ngx-extended-pdf-viewer>
      }
    </div>
  `,
})
class ProcessingViewerHostComponent {
  readonly src = signal<string | null>(null);
  readonly loaded = new EventEmitter<PagesLoadedEvent>();
}

async function createSamplePdfUrl(label: string, width = 300, height = 200): Promise<string> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([width, height]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText(label, { x: 20, y: height / 2, size: 16, font });
  const bytes = await pdf.save();
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
}

describe('PDF rasterization/text pipeline (ngx-extended-pdf-viewer)', () => {
  it('loads a PDF, renders via PdfRenderService, and keeps working when PdfRenderHostComponent remounts after an earlier viewer is destroyed', async () => {
    const url1 = await createSamplePdfUrl('Hello PDF', 300, 200);
    const url2 = await createSamplePdfUrl('Watermark Preview Check', 400, 300);

    const fixture = TestBed.createComponent(ProcessingViewerHostComponent);
    fixture.detectChanges();

    const loaded1 = new Promise<PagesLoadedEvent>((resolve) => {
      const sub = fixture.componentInstance.loaded.subscribe((ev) => {
        sub.unsubscribe();
        resolve(ev);
      });
    });

    fixture.componentInstance.src.set(url1);
    fixture.detectChanges();

    const event1 = await loaded1;
    expect(event1.pagesCount).toBe(1);

    const viewer = TestBed.inject(NgxExtendedPdfViewerService);
    fixture.detectChanges();
    await fixture.whenStable();

    const canvas1 = await viewer.getPageAsCanvas(1, { scale: 1 }, '#ffffff');
    expect(canvas1).toBeTruthy();
    expect(canvas1?.width).toBeGreaterThan(0);
    expect(canvas1?.height).toBeGreaterThan(0);

    const text = await viewer.getPageAsText(1);
    expect(text).toContain('Hello');

    // Destroy the first viewer (simulating route navigation or clearing a file),
    // then mount PdfRenderHostComponent and verify PdfRenderService initializes.
    fixture.destroy();
    URL.revokeObjectURL(url1);

    const hostFixture = TestBed.createComponent(PdfRenderHostComponent);
    const renderService = TestBed.inject(PdfRenderService);
    const loaded2 = new Promise<PagesLoadedEvent>((resolve) => {
      const sub = hostFixture.componentInstance.pagesLoaded.subscribe((ev) => {
        sub.unsubscribe();
        resolve(ev);
      });
    });

    hostFixture.componentRef.setInput('src', url2);
    hostFixture.detectChanges();

    const event2 = await loaded2;
    expect(event2.pagesCount).toBe(1);
    hostFixture.detectChanges();

    await renderService.waitUntilReady(10_000);
    expect(renderService.document).toBeTruthy();

    const size = await renderService.getPageSize(1);
    expect(Math.round(size.width)).toBe(400);
    expect(Math.round(size.height)).toBe(300);

    const canvas2 = await renderService.renderPage(1, 1.4, 0);
    expect(canvas2.width).toBeGreaterThan(0);
    expect(canvas2.height).toBeGreaterThan(0);
    releaseCanvas(canvas2);

    hostFixture.destroy();
    URL.revokeObjectURL(url2);
  }, 30_000);
});
