import { Component, EventEmitter, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  NgxExtendedPdfViewerModule,
  NgxExtendedPdfViewerService,
  PagesLoadedEvent,
} from 'ngx-extended-pdf-viewer';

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

describe('PDF rasterization/text pipeline (ngx-extended-pdf-viewer)', () => {
  it('loads a PDF, renders a page canvas, and extracts its text', async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([300, 200]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    page.drawText('Hello PDF', { x: 20, y: 100, size: 18, font });
    const bytes = await pdf.save();

    const url = URL.createObjectURL(
      new Blob([bytes as BlobPart], { type: 'application/pdf' }),
    );

    const fixture = TestBed.createComponent(ProcessingViewerHostComponent);
    fixture.detectChanges();

    const loaded = new Promise<PagesLoadedEvent>((resolve) => {
      fixture.componentInstance.loaded.subscribe(resolve);
    });

    fixture.componentInstance.src.set(url);
    fixture.detectChanges();

    const event = await loaded;
    expect(event.pagesCount).toBe(1);

    const viewer = TestBed.inject(NgxExtendedPdfViewerService);
    // Let the service's initialization effect observe the now-ready viewer.
    fixture.detectChanges();
    await fixture.whenStable();

    const canvas = await viewer.getPageAsCanvas(1, { scale: 1 }, '#ffffff');
    expect(canvas).toBeTruthy();
    expect(canvas?.width).toBeGreaterThan(0);
    expect(canvas?.height).toBeGreaterThan(0);

    const text = await viewer.getPageAsText(1);
    expect(text).toContain('Hello');

    fixture.destroy();
    URL.revokeObjectURL(url);
  }, 30_000);
});
