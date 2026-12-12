import {
  ChangeDetectionStrategy,
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  signal,
} from '@angular/core';
import { NgClass } from '@angular/common';

export type ConvertPreviewZoom = 'fit' | '75' | '100' | '125';

export interface ConvertPreviewPageItem {
  readonly id: string;
  readonly label: string;
  readonly dimensionsLabel?: string;
  readonly blob: Blob;
  readonly fileName?: string;
}

export interface ConvertTextOutputPreview {
  readonly kind: 'text';
  readonly title: string;
  readonly icon: string;
  readonly metaLabel: string;
  readonly downloadLabel: string;
  readonly fileName: string;
  readonly blob: Blob;
  readonly text: string;
}

export interface ConvertPagesOutputPreview {
  readonly kind: 'pages';
  readonly title: string;
  readonly icon: string;
  readonly metaLabel: string;
  readonly downloadLabel: string;
  readonly fileName: string;
  readonly blob: Blob;
  readonly pages: readonly ConvertPreviewPageItem[];
}

export type ConvertOutputPreview =
  | ConvertTextOutputPreview
  | ConvertPagesOutputPreview;

@Component({
  selector: 'app-convert-output-preview',
  standalone: true,
  imports: [NgClass],
  templateUrl: './convert-output-preview.component.html',
  styleUrl: './convert-output-preview.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConvertOutputPreviewComponent implements OnChanges, OnDestroy {
  @Input({ required: true }) preview!: ConvertOutputPreview;
  @Input() refreshing = false;

  @Output() readonly refreshClicked = new EventEmitter<void>();
  @Output() readonly downloadClicked = new EventEmitter<void>();
  @Output() readonly copyTextClicked = new EventEmitter<void>();
  @Output() readonly pageDownloadClicked =
    new EventEmitter<ConvertPreviewPageItem>();

  readonly previewSignal = signal<ConvertOutputPreview | null>(null);
  readonly zoomMode = signal<ConvertPreviewZoom>('fit');

  private readonly pageUrls = new Map<string, string>();

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['preview']) {
      this.revokeUrls();
      if (this.preview?.kind === 'pages') {
        for (const page of this.preview.pages) {
          this.pageUrls.set(page.id, URL.createObjectURL(page.blob));
        }
      }
      this.previewSignal.set(this.preview ?? null);
    }
  }

  ngOnDestroy(): void {
    this.revokeUrls();
  }

  setZoom(mode: ConvertPreviewZoom): void {
    this.zoomMode.set(mode);
  }

  pageUrl(id: string): string {
    return this.pageUrls.get(id) ?? '';
  }

  imageMaxWidthCss(): string {
    const mode = this.zoomMode();
    if (mode === '75') return '75%';
    if (mode === '100') return '100%';
    if (mode === '125') return '125%';
    return 'min(100%, 860px)';
  }

  private revokeUrls(): void {
    for (const url of this.pageUrls.values()) {
      URL.revokeObjectURL(url);
    }
    this.pageUrls.clear();
  }
}
