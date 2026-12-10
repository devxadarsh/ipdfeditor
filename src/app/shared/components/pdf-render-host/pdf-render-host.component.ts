import { Component, input, output } from '@angular/core';
import {
  NgxExtendedPdfViewerModule,
  PagesLoadedEvent,
} from 'ngx-extended-pdf-viewer';

/**
 * Offscreen pdf.js host used by tools that need to rasterize or extract text.
 *
 * The host must stay laid out so pdf.js can initialize, but it is never visible
 * or interactive. Tools should mount exactly one host at a time and wait for
 * `pagesLoaded` before rendering.
 */
@Component({
  selector: 'app-pdf-render-host',
  standalone: true,
  imports: [NgxExtendedPdfViewerModule],
  template: `
    @if (src()) {
      <div class="pdf-render-host" aria-hidden="true">
        <ngx-extended-pdf-viewer
          [src]="src()!"
          [showToolbar]="false"
          [showSidebarButton]="false"
          [showOpenFileButton]="false"
          [showPrintButton]="false"
          [showDownloadButton]="false"
          [showPresentationModeButton]="false"
          [showFindButton]="false"
          [showPagingButtons]="false"
          [showZoomButtons]="false"
          [showSecondaryToolbarButton]="false"
          [showPropertiesButton]="false"
          [showBorders]="false"
          [showTextEditor]="false"
          [showEditorButtons]="false"
          [showStampEditor]="false"
          [showCommentEditor]="false"
          [showDrawEditor]="false"
          [showHighlightEditor]="false"
          [showSignatureEditor]="false"
          (pagesLoaded)="onPagesLoaded($event)"
          (pdfLoadingFailed)="loadFailed.emit($event)"
        ></ngx-extended-pdf-viewer>
      </div>
    }
  `,
  styles: [
    `
      .pdf-render-host {
        position: fixed;
        left: -10000px;
        top: 0;
        width: 900px;
        height: 1200px;
        opacity: 0;
        pointer-events: none;
        overflow: hidden;
        z-index: -1;
      }
    `,
  ],
})
export class PdfRenderHostComponent {
  readonly src = input<string | null>(null);
  readonly pagesLoaded = output<PagesLoadedEvent>();
  readonly loadFailed = output<Error>();

  onPagesLoaded(event: PagesLoadedEvent): void {
    this.pagesLoaded.emit(event);
  }
}
