import { Component, effect, inject, input, output } from '@angular/core';
import { NgClass } from '@angular/common';
import { FileDropzoneComponent } from '../dropzone/file-dropzone.component';
import { BreadcrumbsComponent } from '../breadcrumbs/breadcrumbs.component';
import { ToolSeoContentComponent } from '../tool-seo-content/tool-seo-content.component';
import { LoadedFile } from '../../../core/models/file.models';
import { PageSeoConfig } from '../../../core/constants/seo-data';
import { SeoService } from '../../../core/services/seo/seo.service';
import { formatBytes } from '../../../core/utilities/file.util';

export interface ToolFeaturePill {
  readonly icon: string;
  readonly text: string;
}

export type ToolAccent =
  | 'organize'
  | 'optimize'
  | 'convert'
  | 'edit'
  | 'security';

@Component({
  selector: 'app-tool-shell',
  standalone: true,
  imports: [
    NgClass,
    FileDropzoneComponent,
    BreadcrumbsComponent,
    ToolSeoContentComponent,
  ],
  templateUrl: './tool-shell.component.html',
  styleUrl: './tool-shell.component.scss',
})
export class ToolShellComponent {
  private readonly seo = inject(SeoService);

  readonly config = input.required<PageSeoConfig>();
  readonly file = input<LoadedFile | null>(null);
  readonly multiple = input(false);
  readonly accept = input('application/pdf,.pdf');
  readonly fileKind = input<'pdf' | 'image' | 'raw'>('pdf');
  readonly guardUnsaved = input(false);
  readonly accent = input<ToolAccent>('organize');
  readonly accentLabel = input('PDF Tool');
  readonly landingTitle = input<string | null>(null);
  readonly landingSubtitle = input<string | null>(null);
  readonly features = input<readonly ToolFeaturePill[]>([]);
  readonly showSeo = input(true);
  readonly showPrivacy = input(true);

  readonly filesLoaded = output<LoadedFile[]>();
  readonly clearFile = output<void>();

  protected readonly formatBytes = formatBytes;

  constructor() {
    effect(() => {
      this.seo.updatePage(this.config());
    });
  }

  onFilesLoaded(files: LoadedFile[]): void {
    this.filesLoaded.emit(files);
  }

  onClear(): void {
    this.clearFile.emit();
  }
}
