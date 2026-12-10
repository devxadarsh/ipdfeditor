import {
  Component,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { LoadedFile } from '../../core/models/file.models';
import {
  OverlayPosition,
  PdfOverlayService,
  WATERMARK_IMAGE_GAP,
  WATERMARK_TEXT_GAP_X,
  WATERMARK_TEXT_GAP_Y,
  WatermarkPlacement,
  computeWatermarkPlacements,
} from '../../core/services/pdf/pdf-overlay.service';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';
import { ToolShellComponent } from '../../shared/components/tool-shell/tool-shell.component';
import {
  PdfPagePreviewComponent,
  PreviewFrameInfo,
  PreviewOverlayPainter,
} from '../../shared/components/pdf-page-preview/pdf-page-preview.component';

// Matches StandardFonts.HelveticaBold cap-height ratio used by pdf-lib's heightAtSize(size, { descender: false }).
const HELVETICA_BOLD_CAP_RATIO = 0.718;

@Component({
  selector: 'app-watermark',
  standalone: true,
  imports: [ToolShellComponent, PdfPagePreviewComponent],
  templateUrl: './watermark.component.html',
  styleUrl: './watermark.component.scss',
})
export class WatermarkComponent implements OnDestroy {
  private readonly overlay = inject(PdfOverlayService);
  private readonly utils = inject(PdfToolUtilsService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('watermark');
  readonly file = signal<LoadedFile | null>(null);
  readonly pageCount = signal(0);
  readonly pageSizes = signal<readonly { width: number; height: number }[]>([]);
  readonly kind = signal<'text' | 'image'>('text');
  readonly text = signal('CONFIDENTIAL');
  readonly fontSize = signal(48);
  readonly opacity = signal(25);
  readonly rotation = signal(45);
  readonly position = signal<OverlayPosition>('middle-center');
  readonly color = signal('#ff0000');
  readonly range = signal('');
  readonly imageName = signal('');
  readonly imageBytes = signal<Uint8Array | null>(null);
  readonly imageType = signal<'png' | 'jpg'>('png');
  readonly busy = signal(false);

  readonly showPreview = signal(true);
  readonly previewPage = signal(1);
  readonly preview = viewChild(PdfPagePreviewComponent);

  private readonly previewImageVersion = signal(0);
  private previewImageEl: HTMLImageElement | null = null;
  private previewImageUrl: string | null = null;
  private fileToken = 0;
  private imageToken = 0;

  readonly parsedRangeIndices = computed<number[] | null>(() => {
    const total = this.pageCount();
    const rangeText = this.range().trim();
    if (!total || !rangeText) return null;
    return this.utils.pageRange(rangeText, total);
  });

  readonly previewPageIncluded = computed<boolean>(() => {
    const page = this.previewPage();
    const total = this.pageCount();
    if (!total || page < 1 || page > total) return false;
    const indices = this.parsedRangeIndices();
    if (indices === null) return true;
    return indices.includes(page - 1);
  });

  readonly firstMatchingPage = computed<number | null>(() => {
    const indices = this.parsedRangeIndices();
    if (!indices || !indices.length) return null;
    return indices[0] + 1;
  });

  readonly hasEmptyCustomRange = computed<boolean>(() => {
    const indices = this.parsedRangeIndices();
    return indices !== null && indices.length === 0;
  });

  readonly overlayPainter = computed<PreviewOverlayPainter>(() => {
    const kind = this.kind();
    const text = this.text().trim() || 'CONFIDENTIAL';
    const fontSize = Math.max(6, this.fontSize());
    const alpha = Math.max(0.05, Math.min(1, this.opacity() / 100));
    const angleRad = (-this.rotation() * Math.PI) / 180;
    const position = this.position();
    const color = this.color();
    this.previewImageVersion();
    const img = this.previewImageEl;

    return (ctx: CanvasRenderingContext2D, frame: PreviewFrameInfo) => {
      if (!frame.included) return;
      ctx.scale(frame.scaleX, frame.scaleY);
      ctx.globalAlpha = alpha;

      if (kind === 'image') {
        if (!img || !img.naturalWidth || !img.naturalHeight) return;
        const imgScale = Math.max(0.05, fontSize / 48);
        const drawWidth = Math.min(frame.pageWidth * 0.9, img.naturalWidth * imgScale);
        const drawHeight = (img.naturalHeight / img.naturalWidth) * drawWidth;
        const placements = computeWatermarkPlacements({
          pageWidth: frame.pageWidth,
          pageHeight: frame.pageHeight,
          itemWidth: drawWidth,
          itemHeight: drawHeight,
          position,
          gapX: WATERMARK_IMAGE_GAP,
          gapY: WATERMARK_IMAGE_GAP,
        });
        this.drawPlacements(ctx, frame.pageHeight, placements, drawWidth, drawHeight, angleRad, () => {
          ctx.drawImage(img, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
        });
        return;
      }

      ctx.font = `bold ${fontSize}px Helvetica, Arial, sans-serif`;
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      const textWidth = ctx.measureText(text).width;
      const textHeight = fontSize * HELVETICA_BOLD_CAP_RATIO;
      const placements = computeWatermarkPlacements({
        pageWidth: frame.pageWidth,
        pageHeight: frame.pageHeight,
        itemWidth: textWidth,
        itemHeight: textHeight,
        position,
        gapX: WATERMARK_TEXT_GAP_X,
        gapY: WATERMARK_TEXT_GAP_Y,
      });
      this.drawPlacements(ctx, frame.pageHeight, placements, textWidth, textHeight, angleRad, () => {
        ctx.fillText(text, -textWidth / 2, textHeight / 2);
      });
    };
  });

  async onFileLoaded(files: LoadedFile[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    const token = ++this.fileToken;
    try {
      const doc = await this.utils.load(file.data);
      if (token !== this.fileToken) return;
      const sizes = doc.getPages().map((page) => {
        const box = page.getSize();
        const rot = ((page.getRotation().angle % 360) + 360) % 360;
        return rot === 90 || rot === 270
          ? { width: box.height, height: box.width }
          : { width: box.width, height: box.height };
      });
      this.pageCount.set(doc.getPageCount());
      this.pageSizes.set(sizes);
      this.previewPage.set(1);
      this.file.set(file);
    } catch (err) {
      if (token !== this.fileToken) return;
      this.toasts.error(err instanceof Error ? err.message : 'Could not open the PDF.');
    }
  }

  clearFile(): void {
    this.fileToken++;
    this.imageToken++;
    this.file.set(null);
    this.pageCount.set(0);
    this.pageSizes.set([]);
    this.previewPage.set(1);
    this.imageBytes.set(null);
    this.imageName.set('');
    this.revokePreviewImage();
  }

  togglePreview(): void {
    this.showPreview.update((v) => !v);
  }

  async onImageSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const isJpg = /jpe?g/i.test(file.type) || /\.jpe?g$/i.test(file.name);
    const isPng = /png/i.test(file.type) || /\.png$/i.test(file.name);
    if (!isJpg && !isPng) {
      this.toasts.error('Please choose a PNG or JPEG image.');
      return;
    }
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    this.imageBytes.set(bytes);
    this.imageType.set(isJpg ? 'jpg' : 'png');
    this.imageName.set(file.name);
    this.loadPreviewImage(bytes, isJpg ? 'image/jpeg' : 'image/png');
  }

  async apply(): Promise<void> {
    const file = this.file();
    if (!file) return;
    this.busy.set(true);
    try {
      const rangeText = this.range().trim();
      const indices = rangeText
        ? this.utils.pageRange(rangeText, this.pageCount())
        : null;
      if (rangeText && indices && indices.length === 0) {
        this.toasts.warning('The page range did not match any pages.');
        return;
      }
      const bytes = await this.overlay.addWatermark(file.data, {
        kind: this.kind(),
        text: this.text(),
        fontSize: this.fontSize(),
        color: this.color(),
        opacity: this.opacity() / 100,
        rotation: this.rotation(),
        position: this.position(),
        pageIndices: indices,
        imageBytes: this.imageBytes() ?? undefined,
        imageType: this.imageType(),
        imageScale: Math.max(0.05, this.fontSize() / 48),
      });
      this.busy.set(false);
      if (
        await this.utils.confirmAndDownload(
          bytes,
          `${this.utils.parseFilename(file.name)}-watermarked.pdf`,
        )
      ) {
        this.toasts.success('Watermark applied.');
      }
    } catch (err) {
      this.toasts.error(err instanceof Error ? err.message : 'Watermark failed.');
    } finally {
      this.busy.set(false);
    }
  }

  private drawPlacements(
    ctx: CanvasRenderingContext2D,
    pageH: number,
    placements: readonly WatermarkPlacement[],
    itemWidth: number,
    itemHeight: number,
    angleRad: number,
    renderItem: () => void,
  ): void {
    for (const point of placements) {
      const cx = point.x + itemWidth / 2;
      const cy = pageH - (point.y + itemHeight / 2);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angleRad);
      renderItem();
      ctx.restore();
    }
  }

  private loadPreviewImage(bytes: Uint8Array, mime: string): void {
    const token = ++this.imageToken;
    this.revokePreviewImage();
    const url = URL.createObjectURL(
      new Blob([bytes as unknown as BlobPart], { type: mime }),
    );
    this.previewImageUrl = url;
    const img = new Image();
    img.onload = () => {
      if (token !== this.imageToken) return;
      this.previewImageEl = img;
      this.previewImageVersion.update((n) => n + 1);
    };
    img.onerror = () => {
      if (token !== this.imageToken) return;
      this.previewImageEl = null;
      this.previewImageVersion.update((n) => n + 1);
    };
    img.src = url;
  }

  private revokePreviewImage(): void {
    if (this.previewImageUrl) {
      URL.revokeObjectURL(this.previewImageUrl);
      this.previewImageUrl = null;
    }
    this.previewImageEl = null;
  }

  ngOnDestroy(): void {
    this.fileToken++;
    this.imageToken++;
    this.revokePreviewImage();
  }
}
