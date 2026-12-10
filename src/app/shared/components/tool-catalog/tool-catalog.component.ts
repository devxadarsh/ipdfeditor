import { Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { NgClass } from '@angular/common';
import {
  PDF_TOOLS,
  PDF_TOOL_CATEGORIES,
  PdfToolCategoryId,
  PdfToolDefinition,
} from '../../../core/constants/pdf-tools';

type CatalogTabId =
  | 'all'
  | 'organize'
  | 'optimize'
  | 'convert'
  | 'edit'
  | 'security';

interface CatalogTab {
  readonly id: CatalogTabId;
  readonly title: string;
  readonly icon: string;
  readonly count: number;
}

@Component({
  selector: 'app-tool-catalog',
  standalone: true,
  imports: [RouterLink, FormsModule, NgClass],
  templateUrl: './tool-catalog.component.html',
  styleUrl: './tool-catalog.component.scss',
})
export class ToolCatalogComponent {
  readonly showSearch = input(true);
  readonly heading = input('Every tool you need to work with PDFs in one place');
  readonly subheading = input(
    'All the tools you need for PDFs, at your fingertips. 100% free and fully local.',
  );
  readonly showHeading = input(true);
  readonly compact = input(false);

  readonly query = signal('');
  readonly selectedCategory = signal<CatalogTabId>('all');

  readonly tabs = computed<CatalogTab[]>(() => {
    const q = this.query().trim().toLowerCase();
    const matches = (tool: PdfToolDefinition) =>
      !q ||
      tool.title.toLowerCase().includes(q) ||
      tool.description.toLowerCase().includes(q) ||
      tool.keywords.some((keyword) => keyword.toLowerCase().includes(q));

    const tabs: CatalogTab[] = [
      {
        id: 'all',
        title: 'All',
        icon: 'fa-solid fa-shapes',
        count: PDF_TOOLS.filter(matches).length,
      },
    ];

    for (const category of PDF_TOOL_CATEGORIES) {
      if (category.id === 'convert-from') continue;
      if (category.id === 'convert-to') {
        const convertTools = PDF_TOOLS.filter(
          (tool) => tool.category === 'convert-to' || tool.category === 'convert-from',
        );
        tabs.push({
          id: 'convert',
          title: 'Convert PDF',
          icon: category.icon,
          count: convertTools.filter(matches).length,
        });
        continue;
      }
      tabs.push({
        id: category.id as CatalogTabId,
        title: category.title,
        icon: category.icon,
        count: category.items.filter(matches).length,
      });
    }
    return tabs;
  });

  readonly visibleTools = computed<readonly PdfToolDefinition[]>(() => {
    const q = this.query().trim().toLowerCase();
    const category = this.selectedCategory();
    return PDF_TOOLS.filter((tool) => {
      if (category === 'convert') {
        if (tool.category !== 'convert-to' && tool.category !== 'convert-from') {
          return false;
        }
      } else if (category !== 'all' && tool.category !== category) {
        return false;
      }
      if (!q) return true;
      return (
        tool.title.toLowerCase().includes(q) ||
        tool.description.toLowerCase().includes(q) ||
        tool.keywords.some((keyword) => keyword.toLowerCase().includes(q))
      );
    });
  });

  readonly totalVisible = computed(() => this.visibleTools().length);

  setQuery(value: string): void {
    this.query.set(value);
  }

  selectCategory(id: CatalogTabId): void {
    this.selectedCategory.set(id);
  }

  clearFilters(): void {
    this.query.set('');
    this.selectedCategory.set('all');
  }

  categoryLabel(category: PdfToolCategoryId): string {
    return PDF_TOOL_CATEGORIES.find((item) => item.id === category)?.title ?? '';
  }
}
