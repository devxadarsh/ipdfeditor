import {
  Component,
  ElementRef,
  OnDestroy,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { PDFDocument } from 'pdf-lib';
import { BreadcrumbsComponent } from '../../shared/components/breadcrumbs/breadcrumbs.component';
import { ToolSeoContentComponent } from '../../shared/components/tool-seo-content/tool-seo-content.component';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { SeoService } from '../../core/services/seo/seo.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';
import { validateImageFile } from '../../core/utilities/file.util';

interface ScanPage {
  readonly id: string;
  readonly dataUrl: string;
  readonly name: string;
}

@Component({
  selector: 'app-scan-to-pdf',
  standalone: true,
  imports: [BreadcrumbsComponent, ToolSeoContentComponent],
  templateUrl: './scan.component.html',
  styleUrl: './scan.component.scss',
})
export class ScanComponent implements OnDestroy {
  private readonly utils = inject(PdfToolUtilsService);
  private readonly seo = inject(SeoService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('scan');
  readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  readonly pages = signal<ScanPage[]>([]);
  readonly cameraActive = signal(false);
  readonly cameraError = signal('');
  readonly grayscale = signal(true);
  readonly busy = signal(false);

  private stream: MediaStream | null = null;

  constructor() {
    this.seo.updatePage(this.config);
  }

  async enableCamera(): Promise<void> {
    this.cameraError.set('');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } },
        audio: false,
      });
      this.cameraActive.set(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const video = this.video()?.nativeElement;
      if (!video) throw new Error('Camera preview is not available.');
      video.srcObject = this.stream;
      await video.play();
    } catch (err) {
      this.stopCamera();
      this.cameraActive.set(false);
      this.cameraError.set(
        err instanceof Error
          ? err.message
          : 'Camera access was denied. You can still upload photos instead.',
      );
    }
  }

  stopCamera(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    const video = this.video()?.nativeElement;
    if (video) video.srcObject = null;
    this.cameraActive.set(false);
  }

  capture(): void {
    const video = this.video()?.nativeElement;
    if (!video || !video.videoWidth) {
      this.toasts.warning('Start the camera before capturing a page.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) return;
    if (this.grayscale()) {
      context.filter = 'grayscale(1) contrast(1.12) brightness(1.03)';
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    this.pages.update((pages) => [
      ...pages,
      { id: crypto.randomUUID(), dataUrl, name: `scan-page-${pages.length + 1}` },
    ]);
    canvas.width = 1;
    canvas.height = 1;
    this.toasts.success('Page captured.');
  }

  async onUpload(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    for (const file of files) {
      try {
        validateImageFile(file);
        const rawDataUrl = await readImage(file);
        const dataUrl = await prepareScanDataUrl(
          rawDataUrl,
          this.grayscale(),
        );
        this.pages.update((pages) => [
          ...pages,
          { id: crypto.randomUUID(), dataUrl, name: file.name },
        ]);
      } catch (err) {
        this.toasts.error(
          err instanceof Error
            ? `${file.name}: ${err.message}`
            : `${file.name} could not be read as an image.`,
        );
      }
    }
  }

  movePage(index: number, direction: -1 | 1): void {
    const target = index + direction;
    const current = this.pages();
    if (target < 0 || target >= current.length) return;
    const next = [...current];
    [next[index], next[target]] = [next[target], next[index]];
    this.pages.set(next);
  }

  removePage(id: string): void {
    this.pages.update((pages) => pages.filter((page) => page.id !== id));
  }

  clearPages(): void {
    this.pages.set([]);
  }

  async buildPdf(): Promise<void> {
    const pages = this.pages();
    if (!pages.length) {
      this.toasts.warning('Capture or upload at least one page.');
      return;
    }
    this.busy.set(true);
    try {
      const doc = await PDFDocument.create();
      doc.setProducer('iPDFEditor scan');
      doc.setCreator('iPDFEditor');
      for (const page of pages) {
        const bytes = dataUrlBytes(page.dataUrl);
        const image = page.dataUrl.startsWith('data:image/png')
          ? await doc.embedPng(bytes)
          : await doc.embedJpg(bytes);
        const pageWidth = 595.28;
        const pageHeight = 841.89;
        const scale = Math.min(
          pageWidth / Math.max(1, image.width),
          pageHeight / Math.max(1, image.height),
        );
        const width = image.width * scale;
        const height = image.height * scale;
        const pdfPage = doc.addPage([pageWidth, pageHeight]);
        pdfPage.drawImage(image, {
          x: (pageWidth - width) / 2,
          y: (pageHeight - height) / 2,
          width,
          height,
        });
      }
      const bytes = new Uint8Array(await doc.save({ useObjectStreams: true }));
      this.busy.set(false);
      if (await this.utils.confirmAndDownload(bytes, 'scanned-document.pdf')) {
        this.toasts.success('Scanned PDF created.');
      }
    } catch (err) {
      this.toasts.error(err instanceof Error ? err.message : 'Could not create the PDF.');
    } finally {
      this.busy.set(false);
    }
  }

  ngOnDestroy(): void {
    this.stopCamera();
  }
}

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read image.'));
    reader.readAsDataURL(file);
  });
}

function prepareScanDataUrl(
  rawDataUrl: string,
  grayscale: boolean,
): Promise<string> {
  const isNativePdfEmbeddable =
    rawDataUrl.startsWith('data:image/png') ||
    rawDataUrl.startsWith('data:image/jpeg');
  if (!grayscale && isNativePdfEmbeddable) {
    return Promise.resolve(rawDataUrl);
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (!width || !height) {
        reject(new Error('Image has invalid dimensions.'));
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      try {
        const context = canvas.getContext('2d');
        if (!context) {
          reject(new Error('Canvas is unavailable.'));
          return;
        }
        if (grayscale) {
          context.filter = 'grayscale(1) contrast(1.12) brightness(1.03)';
        }
        context.drawImage(img, 0, 0, width, height);
        resolve(
          canvas.toDataURL(
            rawDataUrl.startsWith('data:image/png') && !grayscale
              ? 'image/png'
              : 'image/jpeg',
            0.9,
          ),
        );
      } finally {
        canvas.width = 1;
        canvas.height = 1;
      }
    };
    img.onerror = () => reject(new Error('Could not decode the image.'));
    img.src = rawDataUrl;
  });
}

function dataUrlBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] ?? '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
