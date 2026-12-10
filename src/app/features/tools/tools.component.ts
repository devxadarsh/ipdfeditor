import { Component, inject } from '@angular/core';
import { ToolCatalogComponent } from '../../shared/components/tool-catalog/tool-catalog.component';
import { BreadcrumbsComponent } from '../../shared/components/breadcrumbs/breadcrumbs.component';
import { SeoService } from '../../core/services/seo/seo.service';
import { SEO_CONFIGS } from '../../core/constants/seo-data';

@Component({
  selector: 'app-tools',
  standalone: true,
  imports: [ToolCatalogComponent, BreadcrumbsComponent],
  templateUrl: './tools.component.html',
  styleUrl: './tools.component.scss',
})
export class ToolsComponent {
  private readonly seo = inject(SeoService);
  readonly seoConfig = SEO_CONFIGS['tools'];

  constructor() {
    this.seo.updatePage(this.seoConfig);
  }
}
