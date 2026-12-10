import { Component, signal, computed, inject, HostListener } from '@angular/core';
import { RouterLink, Router } from '@angular/router';
import { NgClass } from '@angular/common';
import { ThemeService } from '../../core/services/theme.service';

export interface HeaderToolItem {
  readonly label: string;
  readonly path: string;
  readonly icon: string;
  readonly description: string;
  readonly badge?: string;
}

export interface HeaderCategoryMenu {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly categoryTheme:
    | 'organize'
    | 'optimize'
    | 'convert'
    | 'edit'
    | 'security'
    | 'more';
  readonly items: HeaderToolItem[];
}

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [RouterLink, NgClass],
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss'
})
export class HeaderComponent {
  protected readonly theme = inject(ThemeService);
  private readonly router = inject(Router);

  readonly categoryMenus: HeaderCategoryMenu[] = [
    {
      id: 'organize',
      label: 'Organize',
      icon: 'fa-solid fa-object-group',
      categoryTheme: 'organize',
      items: [
        { label: 'Merge PDF', path: '/merge-pdf', icon: 'fa-solid fa-object-group', description: 'Combine PDFs in any order' },
        { label: 'Split PDF', path: '/split-pdf', icon: 'fa-solid fa-scissors', description: 'Separate pages or ranges' },
        { label: 'Remove pages', path: '/remove-pages', icon: 'fa-solid fa-trash-can', description: 'Delete unwanted pages' },
        { label: 'Extract pages', path: '/extract-pages', icon: 'fa-solid fa-file-export', description: 'Pull pages into a new PDF' },
        { label: 'Organize PDF', path: '/organize-pdf', icon: 'fa-solid fa-table-cells-large', description: 'Reorder pages visually', badge: 'Visual' },
        { label: 'Scan to PDF', path: '/scan-to-pdf', icon: 'fa-solid fa-camera', description: 'Capture pages with your camera' },
      ],
    },
    {
      id: 'optimize',
      label: 'Optimize',
      icon: 'fa-solid fa-gauge-high',
      categoryTheme: 'optimize',
      items: [
        { label: 'Compress PDF', path: '/compress-pdf', icon: 'fa-solid fa-compress', description: 'Reduce file size locally' },
        { label: 'Repair PDF', path: '/repair-pdf', icon: 'fa-solid fa-screwdriver-wrench', description: 'Rebuild damaged files', badge: 'Best-effort' },
        { label: 'OCR PDF', path: '/ocr-pdf', icon: 'fa-solid fa-text-slash', description: 'Make scans searchable' },
      ],
    },
    {
      id: 'convert',
      label: 'Convert',
      icon: 'fa-solid fa-arrows-rotate',
      categoryTheme: 'convert',
      items: [
        { label: 'JPG to PDF', path: '/jpg-to-pdf', icon: 'fa-solid fa-file-image', description: 'Images into one PDF' },
        { label: 'Word to PDF', path: '/word-to-pdf', icon: 'fa-solid fa-file-word', description: 'Convert DOCX locally', badge: 'Best-effort' },
        { label: 'PowerPoint to PDF', path: '/powerpoint-to-pdf', icon: 'fa-solid fa-file-powerpoint', description: 'Render PPTX slides' },
        { label: 'Excel to PDF', path: '/excel-to-pdf', icon: 'fa-solid fa-file-excel', description: 'Render XLSX tables' },
        { label: 'HTML to PDF', path: '/html-to-pdf', icon: 'fa-solid fa-code', description: 'Paste or upload HTML' },
        { label: 'PDF to JPG', path: '/pdf-to-jpg', icon: 'fa-solid fa-images', description: 'Export pages as images' },
        { label: 'PDF to Word', path: '/pdf-to-word', icon: 'fa-solid fa-file-word', description: 'Create an editable DOCX' },
        { label: 'PDF to PowerPoint', path: '/pdf-to-powerpoint', icon: 'fa-solid fa-file-powerpoint', description: 'Image-based slides' },
        { label: 'PDF to Excel', path: '/pdf-to-excel', icon: 'fa-solid fa-file-excel', description: 'Extract text into XLSX' },
        { label: 'PDF to PDF/A', path: '/pdf-to-pdfa', icon: 'fa-solid fa-box-archive', description: 'Archival-oriented cleanup', badge: 'Limited' },
        { label: 'PDF to Markdown', path: '/pdf-to-markdown', icon: 'fa-brands fa-markdown', description: 'Headings, lists and notes', badge: 'New' },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      icon: 'fa-solid fa-pen-to-square',
      categoryTheme: 'edit',
      items: [
        { label: 'Edit PDF', path: '/edit-pdf', icon: 'fa-solid fa-pen-to-square', description: 'Annotate and edit pages', badge: 'Studio' },
        { label: 'Rotate PDF', path: '/rotate-pdf', icon: 'fa-solid fa-rotate', description: 'Fix page orientation' },
        { label: 'Add page numbers', path: '/add-page-numbers', icon: 'fa-solid fa-list-ol', description: 'Number headers or footers' },
        { label: 'Add watermark', path: '/add-watermark', icon: 'fa-solid fa-droplet', description: 'Stamp text or images' },
        { label: 'Crop PDF', path: '/crop-pdf', icon: 'fa-solid fa-crop-simple', description: 'Trim margins or areas' },
        { label: 'PDF Forms', path: '/pdf-forms', icon: 'fa-solid fa-square-check', description: 'Fill, create and flatten fields', badge: 'New' },
      ],
    },
    {
      id: 'security',
      label: 'Security',
      icon: 'fa-solid fa-shield-halved',
      categoryTheme: 'security',
      items: [
        { label: 'Protect PDF', path: '/protect-pdf', icon: 'fa-solid fa-lock', description: 'Encrypt with a password' },
        { label: 'Unlock PDF', path: '/unlock-pdf', icon: 'fa-solid fa-lock-open', description: 'Remove password protection' },
        { label: 'Sign PDF', path: '/sign-pdf', icon: 'fa-solid fa-signature', description: 'Draw or type a signature' },
        { label: 'Redact PDF', path: '/redact-pdf', icon: 'fa-solid fa-eraser', description: 'Permanently remove content', badge: 'Irreversible' },
        { label: 'Compare PDF', path: '/compare-pdf', icon: 'fa-solid fa-code-compare', description: 'Text and visual diff', badge: 'New' },
        { label: 'Verify & Forensics', path: '/security/verify', icon: 'fa-solid fa-magnifying-glass-chart', description: 'Inspect signatures and revisions' },
        { label: 'Edit Metadata', path: '/security/metadata', icon: 'fa-solid fa-circle-info', description: 'View or sanitize properties' },
      ],
    },
    {
      id: 'more',
      label: 'More',
      icon: 'fa-solid fa-ellipsis',
      categoryTheme: 'more',
      items: [
        { label: 'All tools', path: '/tools', icon: 'fa-solid fa-toolbox', description: 'Browse the complete catalog', badge: 'All' },
        { label: 'Convert hub', path: '/convert', icon: 'fa-solid fa-arrows-rotate', description: 'All conversion modes' },
        { label: 'Recent documents', path: '/recent', icon: 'fa-solid fa-clock-rotate-left', description: 'Locally stored files' },
        { label: 'Settings', path: '/settings', icon: 'fa-solid fa-gear', description: 'Theme and privacy settings' },
        { label: 'Help', path: '/help', icon: 'fa-solid fa-circle-question', description: 'Guides and FAQ' },
      ],
    },
  ];

  readonly activeMenu = signal<string | null>(null);
  readonly mobileMenuOpen = signal(false);

  readonly themeIcon = computed(() => {
    switch (this.theme.theme()) {
      case 'light':
        return 'fa-solid fa-sun';
      case 'dark':
        return 'fa-solid fa-moon';
      default:
        return 'fa-solid fa-circle-half-stroke';
    }
  });

  toggleMenu(menuId: string): void {
    this.activeMenu.update((curr) => (curr === menuId ? null : menuId));
  }

  isOpen(menuId: string): boolean {
    return this.activeMenu() === menuId;
  }

  closeAllMenus(): void {
    this.activeMenu.set(null);
    this.mobileMenuOpen.set(false);
  }

  toggleMobileMenu(): void {
    this.mobileMenuOpen.update((v) => !v);
    this.activeMenu.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closeAllMenus();
  }

  cycleTheme(): void {
    const order = ['system', 'light', 'dark'] as const;
    const idx = order.indexOf(this.theme.theme());
    this.theme.setTheme(order[(idx + 1) % order.length]);
  }

  openPdf(): void {
    this.closeAllMenus();
    void this.router.navigate(['/edit-pdf']);
  }
}

