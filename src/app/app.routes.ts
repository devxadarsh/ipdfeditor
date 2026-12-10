import { Routes } from '@angular/router';
import { MarketingShellComponent } from './layout/shells/marketing-shell/marketing-shell.component';
import { EditorShellComponent } from './layout/shells/editor-shell/editor-shell.component';

export const routes: Routes = [
  {
    path: '',
    component: MarketingShellComponent,
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/home/home.component').then((m) => m.HomeComponent),
        title: 'iPDFEditor — Privacy-First PDF Tools',
      },
      {
        path: 'tools',
        loadComponent: () =>
          import('./features/tools/tools.component').then((m) => m.ToolsComponent),
        title: 'All Tools — iPDFEditor',
      },

      // Organize PDF
      {
        path: 'merge-pdf',
        loadComponent: () =>
          import('./features/merge/merge.component').then((m) => m.MergeComponent),
        title: 'Merge PDF — iPDFEditor',
      },
      {
        path: 'split-pdf',
        loadComponent: () =>
          import('./features/split/split.component').then((m) => m.SplitComponent),
        title: 'Split PDF — iPDFEditor',
      },
      {
        path: 'remove-pages',
        loadComponent: () =>
          import('./features/split/split.component').then((m) => m.SplitComponent),
        data: { mode: 'remove' },
        title: 'Remove PDF Pages — iPDFEditor',
      },
      {
        path: 'extract-pages',
        loadComponent: () =>
          import('./features/split/split.component').then((m) => m.SplitComponent),
        data: { mode: 'extract' },
        title: 'Extract PDF Pages — iPDFEditor',
      },
      {
        path: 'organize-pdf',
        loadComponent: () =>
          import('./features/organize/organize.component').then(
            (m) => m.OrganizeComponent,
          ),
        title: 'Organize PDF — iPDFEditor',
      },
      {
        path: 'scan-to-pdf',
        loadComponent: () =>
          import('./features/scan/scan.component').then((m) => m.ScanComponent),
        title: 'Scan to PDF — iPDFEditor',
      },

      // Optimize PDF
      {
        path: 'compress-pdf',
        loadComponent: () =>
          import('./features/compress/compress.component').then(
            (m) => m.CompressComponent,
          ),
        title: 'Compress PDF — iPDFEditor',
      },
      {
        path: 'repair-pdf',
        loadComponent: () =>
          import('./features/repair/repair.component').then(
            (m) => m.RepairComponent,
          ),
        title: 'Repair PDF — iPDFEditor',
      },
      {
        path: 'ocr-pdf',
        loadComponent: () =>
          import('./features/ocr-pdf/ocr-pdf.component').then(
            (m) => m.OcrPdfComponent,
          ),
        title: 'OCR PDF — Searchable PDF — iPDFEditor',
      },

      // Convert to PDF
      {
        path: 'jpg-to-pdf',
        loadComponent: () =>
          import('./features/convert/convert.component').then(
            (m) => m.ConvertComponent,
          ),
        data: { mode: 'img-pdf', seoKey: 'jpgToPdf' },
        title: 'Convert JPG to PDF Online Free — Images to PDF | iPDFEditor',
      },
      {
        path: 'word-to-pdf',
        loadComponent: () =>
          import('./features/office-to-pdf/office-to-pdf.component').then(
            (m) => m.OfficeToPdfComponent,
          ),
        data: { mode: 'word' },
        title: 'Word to PDF — iPDFEditor',
      },
      {
        path: 'powerpoint-to-pdf',
        loadComponent: () =>
          import('./features/office-to-pdf/office-to-pdf.component').then(
            (m) => m.OfficeToPdfComponent,
          ),
        data: { mode: 'powerpoint' },
        title: 'PowerPoint to PDF — iPDFEditor',
      },
      {
        path: 'excel-to-pdf',
        loadComponent: () =>
          import('./features/office-to-pdf/office-to-pdf.component').then(
            (m) => m.OfficeToPdfComponent,
          ),
        data: { mode: 'excel' },
        title: 'Excel to PDF — iPDFEditor',
      },
      {
        path: 'html-to-pdf',
        loadComponent: () =>
          import('./features/html-to-pdf/html-to-pdf.component').then(
            (m) => m.HtmlToPdfComponent,
          ),
        title: 'HTML to PDF — iPDFEditor',
      },

      // Convert from PDF
      {
        path: 'pdf-to-jpg',
        loadComponent: () =>
          import('./features/convert/convert.component').then(
            (m) => m.ConvertComponent,
          ),
        data: { mode: 'pdf-jpg', seoKey: 'pdfToJpg' },
        title: 'Convert PDF to JPG / PNG Online Free — Save PDF Pages as Images | iPDFEditor',
      },
      {
        path: 'pdf-to-word',
        loadComponent: () =>
          import('./features/convert/convert.component').then(
            (m) => m.ConvertComponent,
          ),
        data: { mode: 'pdf-word', seoKey: 'pdfToWord' },
        title: 'Convert PDF to Word Online Free (.docx) — iPDFEditor',
      },
      {
        path: 'pdf-to-powerpoint',
        loadComponent: () =>
          import('./features/pdf-to-office/pdf-to-office.component').then(
            (m) => m.PdfToOfficeComponent,
          ),
        data: { mode: 'pptx' },
        title: 'PDF to PowerPoint — iPDFEditor',
      },
      {
        path: 'pdf-to-excel',
        loadComponent: () =>
          import('./features/pdf-to-office/pdf-to-office.component').then(
            (m) => m.PdfToOfficeComponent,
          ),
        data: { mode: 'xlsx' },
        title: 'PDF to Excel — iPDFEditor',
      },
      {
        path: 'pdf-to-pdfa',
        loadComponent: () =>
          import('./features/pdf-to-pdfa/pdf-to-pdfa.component').then(
            (m) => m.PdfToPdfaComponent,
          ),
        title: 'PDF to PDF/A (Archival Cleanup) — iPDFEditor',
      },
      {
        path: 'pdf-to-markdown',
        loadComponent: () =>
          import('./features/pdf-to-markdown/pdf-to-markdown.component').then(
            (m) => m.PdfToMarkdownComponent,
          ),
        title: 'PDF to Markdown — iPDFEditor',
      },

      // Edit PDF
      {
        path: 'rotate-pdf',
        loadComponent: () =>
          import('./features/rotate/rotate.component').then(
            (m) => m.RotateComponent,
          ),
        title: 'Rotate PDF — iPDFEditor',
      },
      {
        path: 'add-page-numbers',
        loadComponent: () =>
          import('./features/page-numbers/page-numbers.component').then(
            (m) => m.PageNumbersComponent,
          ),
        title: 'Add Page Numbers to PDF — iPDFEditor',
      },
      {
        path: 'add-watermark',
        loadComponent: () =>
          import('./features/watermark/watermark.component').then(
            (m) => m.WatermarkComponent,
          ),
        title: 'Add Watermark to PDF — iPDFEditor',
      },
      {
        path: 'crop-pdf',
        loadComponent: () =>
          import('./features/crop/crop.component').then((m) => m.CropComponent),
        title: 'Crop PDF — iPDFEditor',
      },
      {
        path: 'pdf-forms',
        loadComponent: () =>
          import('./features/forms/forms.component').then((m) => m.PdfFormsComponent),
        title: 'PDF Forms — Fill, Create & Flatten — iPDFEditor',
      },

      // PDF Security
      {
        path: 'unlock-pdf',
        loadComponent: () =>
          import('./features/security/security.component').then(
            (m) => m.SecurityComponent,
          ),
        data: { mode: 'unlock' },
        title: 'Unlock PDF — iPDFEditor',
      },
      {
        path: 'protect-pdf',
        loadComponent: () =>
          import('./features/security/security.component').then(
            (m) => m.SecurityComponent,
          ),
        data: { mode: 'protect' },
        title: 'Protect PDF — iPDFEditor',
      },
      {
        path: 'sign-pdf',
        loadComponent: () =>
          import('./features/signature/signature.component').then(
            (m) => m.SignatureComponent,
          ),
        title: 'Sign PDF — iPDFEditor',
      },
      {
        path: 'redact-pdf',
        loadComponent: () =>
          import('./features/redact/redact.component').then(
            (m) => m.RedactComponent,
          ),
        title: 'Redact PDF — iPDFEditor',
      },
      {
        path: 'compare-pdf',
        loadComponent: () =>
          import('./features/compare/compare.component').then(
            (m) => m.CompareComponent,
          ),
        title: 'Compare PDF — iPDFEditor',
      },

      // Extra tools retained from the original app
      {
        path: 'convert',
        loadComponent: () =>
          import('./features/convert/convert.component').then(
            (m) => m.ConvertComponent,
          ),
        title: 'Convert PDF — iPDFEditor',
      },
      {
        path: 'pdf-to-text',
        loadComponent: () =>
          import('./features/convert/convert.component').then(
            (m) => m.ConvertComponent,
          ),
        data: { mode: 'pdf-text', seoKey: 'pdfToText' },
        title: 'Extract Text from PDF Online (OCR) — Free PDF to Text | iPDFEditor',
      },
      {
        path: 'security/verify',
        loadComponent: () =>
          import('./features/security/verify/security-verify.component').then(
            (m) => m.SecurityVerifyComponent,
          ),
        title: 'Verify PDF & Forensics — iPDFEditor',
      },
      {
        path: 'security/metadata',
        loadComponent: () =>
          import('./features/security/metadata/security-metadata.component').then(
            (m) => m.SecurityMetadataComponent,
          ),
        title: 'PDF Metadata Inspector & Editor — iPDFEditor',
      },
      {
        path: 'recent',
        loadComponent: () =>
          import('./features/recent/recent.component').then(
            (m) => m.RecentComponent,
          ),
        title: 'Recent Documents — iPDFEditor',
      },
      {
        path: 'settings',
        loadComponent: () =>
          import('./features/settings/settings.component').then(
            (m) => m.SettingsComponent,
          ),
        title: 'Settings — iPDFEditor',
      },
      {
        path: 'help',
        loadComponent: () =>
          import('./features/help/help.component').then((m) => m.HelpComponent),
        title: 'Help — iPDFEditor',
      },

      // Legacy routes (kept for bookmarks, SEO and internal links)
      { path: 'merge', redirectTo: 'merge-pdf', pathMatch: 'full' },
      { path: 'split', redirectTo: 'split-pdf', pathMatch: 'full' },
      { path: 'compress', redirectTo: 'compress-pdf', pathMatch: 'full' },
      { path: 'convert-pdf', redirectTo: 'convert', pathMatch: 'full' },
      { path: 'signature', redirectTo: 'sign-pdf', pathMatch: 'full' },
      { path: 'security/protect', redirectTo: 'protect-pdf', pathMatch: 'full' },
      { path: 'security/unlock', redirectTo: 'unlock-pdf', pathMatch: 'full' },
      { path: 'pdf-editor', redirectTo: 'edit-pdf', pathMatch: 'full' },
      { path: 'rotate', redirectTo: 'rotate-pdf', pathMatch: 'full' },
      { path: 'delete-pages', redirectTo: 'remove-pages', pathMatch: 'full' },
      { path: 'word', redirectTo: 'word-to-pdf', pathMatch: 'full' },
      { path: 'convert/word', redirectTo: 'word-to-pdf', pathMatch: 'full' },
    ],
  },
  {
    path: 'edit-pdf',
    component: EditorShellComponent,
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/editor/editor.component').then(
            (m) => m.EditorComponent,
          ),
        title: 'PDF Editor — iPDFEditor',
      },
    ],
  },
  { path: 'editor', redirectTo: 'edit-pdf', pathMatch: 'full' },
  { path: '**', redirectTo: '' },
];
