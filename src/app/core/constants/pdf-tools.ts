export type PdfToolCategoryId =
  | 'organize'
  | 'optimize'
  | 'convert-to'
  | 'convert-from'
  | 'edit'
  | 'security';

export type PdfToolEngine =
  | 'pdf-lib'
  | 'qpdf'
  | 'tesseract'
  | 'office'
  | 'editor';

export interface PdfToolDefinition {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly icon: string;
  readonly category: PdfToolCategoryId;
  readonly engine: PdfToolEngine;
  readonly badge?: string;
  readonly keywords: readonly string[];
  readonly accept?: string;
  readonly multiple?: boolean;
}

export interface PdfToolCategory {
  readonly id: PdfToolCategoryId;
  readonly title: string;
  readonly description: string;
  readonly icon: string;
  readonly items: readonly PdfToolDefinition[];
}

export const PDF_TOOLS: readonly PdfToolDefinition[] = [
  // Organize PDF
  {
    id: 'merge',
    slug: '/merge-pdf',
    title: 'Merge PDF',
    description: 'Combine PDFs in the order you want with visual reordering.',
    icon: 'fa-solid fa-object-group',
    category: 'organize',
    engine: 'pdf-lib',
    badge: 'Batch',
    keywords: ['merge', 'combine', 'join', 'append'],
  },
  {
    id: 'split',
    slug: '/split-pdf',
    title: 'Split PDF',
    description: 'Separate pages or ranges into independent PDF files.',
    icon: 'fa-solid fa-scissors',
    category: 'organize',
    engine: 'pdf-lib',
    badge: 'Ranges',
    keywords: ['split', 'separate', 'pages', 'ranges'],
  },
  {
    id: 'remove-pages',
    slug: '/remove-pages',
    title: 'Remove pages',
    description: 'Delete unwanted pages and keep the rest of the document.',
    icon: 'fa-solid fa-trash-can',
    category: 'organize',
    engine: 'pdf-lib',
    keywords: ['remove', 'delete', 'pages'],
  },
  {
    id: 'extract-pages',
    slug: '/extract-pages',
    title: 'Extract pages',
    description: 'Pull selected pages into a clean new PDF.',
    icon: 'fa-solid fa-file-export',
    category: 'organize',
    engine: 'pdf-lib',
    keywords: ['extract', 'pages', 'selection'],
  },
  {
    id: 'organize',
    slug: '/organize-pdf',
    title: 'Organize PDF',
    description: 'Sort, rotate, duplicate, delete and add pages visually.',
    icon: 'fa-solid fa-table-cells-large',
    category: 'organize',
    engine: 'pdf-lib',
    badge: 'Visual',
    keywords: ['organize', 'reorder', 'sort', 'arrange', 'pages'],
  },
  {
    id: 'scan',
    slug: '/scan-to-pdf',
    title: 'Scan to PDF',
    description: 'Capture document pages with your camera and build a PDF.',
    icon: 'fa-solid fa-camera',
    category: 'organize',
    engine: 'pdf-lib',
    badge: 'Camera',
    keywords: ['scan', 'camera', 'photo', 'document'],
  },

  // Optimize PDF
  {
    id: 'compress',
    slug: '/compress-pdf',
    title: 'Compress PDF',
    description: 'Reduce file size while optimising for PDF quality.',
    icon: 'fa-solid fa-compress',
    category: 'optimize',
    engine: 'qpdf',
    badge: 'Local',
    keywords: ['compress', 'optimize', 'reduce', 'size'],
  },
  {
    id: 'repair',
    slug: '/repair-pdf',
    title: 'Repair PDF',
    description: 'Recover data from damaged or corrupt PDF files.',
    icon: 'fa-solid fa-screwdriver-wrench',
    category: 'optimize',
    engine: 'qpdf',
    badge: 'Best-effort',
    keywords: ['repair', 'recover', 'damaged', 'corrupt'],
  },
  {
    id: 'ocr',
    slug: '/ocr-pdf',
    title: 'OCR PDF',
    description: 'Turn scanned pages into searchable, selectable PDFs.',
    icon: 'fa-solid fa-text-slash',
    category: 'optimize',
    engine: 'tesseract',
    badge: 'On-device',
    keywords: ['ocr', 'scanned', 'searchable', 'text'],
  },

  // Convert to PDF
  {
    id: 'jpg-to-pdf',
    slug: '/jpg-to-pdf',
    title: 'Image to PDF',
    description: 'Convert JPG, PNG and WebP images into a PDF.',
    icon: 'fa-solid fa-file-image',
    category: 'convert-to',
    engine: 'pdf-lib',
    badge: 'Images',
    keywords: ['jpg', 'jpeg', 'png', 'webp', 'image', 'pdf'],
  },
  {
    id: 'word-to-pdf',
    slug: '/word-to-pdf',
    title: 'Word to PDF',
    description: 'Convert DOCX documents into readable PDFs locally.',
    icon: 'fa-solid fa-file-word',
    category: 'convert-to',
    engine: 'office',
    badge: 'Best-effort',
    keywords: ['word', 'docx', 'doc', 'convert'],
  },
  {
    id: 'powerpoint-to-pdf',
    slug: '/powerpoint-to-pdf',
    title: 'PowerPoint to PDF',
    description: 'Turn PPTX slideshows into PDF pages.',
    icon: 'fa-solid fa-file-powerpoint',
    category: 'convert-to',
    engine: 'office',
    badge: 'Best-effort',
    keywords: ['powerpoint', 'pptx', 'slides', 'convert'],
  },
  {
    id: 'excel-to-pdf',
    slug: '/excel-to-pdf',
    title: 'Excel to PDF',
    description: 'Render XLSX spreadsheets as printable PDF tables.',
    icon: 'fa-solid fa-file-excel',
    category: 'convert-to',
    engine: 'office',
    badge: 'Best-effort',
    keywords: ['excel', 'xlsx', 'spreadsheet', 'convert'],
  },
  {
    id: 'html-to-pdf',
    slug: '/html-to-pdf',
    title: 'HTML to PDF',
    description: 'Convert pasted or uploaded HTML into a clean PDF.',
    icon: 'fa-solid fa-code',
    category: 'convert-to',
    engine: 'office',
    badge: 'Best-effort',
    keywords: ['html', 'webpage', 'convert'],
  },

  // Convert from PDF
  {
    id: 'pdf-to-jpg',
    slug: '/pdf-to-jpg',
    title: 'PDF to JPG',
    description: 'Export PDF pages as JPG or PNG images.',
    icon: 'fa-solid fa-images',
    category: 'convert-from',
    engine: 'pdf-lib',
    badge: 'Images',
    keywords: ['pdf', 'jpg', 'jpeg', 'png', 'image'],
  },
  {
    id: 'pdf-to-word',
    slug: '/pdf-to-word',
    title: 'PDF to Word',
    description: 'Convert PDFs into editable DOCX documents.',
    icon: 'fa-solid fa-file-word',
    category: 'convert-from',
    engine: 'office',
    badge: 'DOCX',
    keywords: ['pdf', 'word', 'docx', 'editable'],
  },
  {
    id: 'pdf-to-powerpoint',
    slug: '/pdf-to-powerpoint',
    title: 'PDF to PowerPoint',
    description: 'Turn PDF pages into image-based PPTX slides.',
    icon: 'fa-solid fa-file-powerpoint',
    category: 'convert-from',
    engine: 'office',
    badge: 'Image slides',
    keywords: ['pdf', 'powerpoint', 'pptx', 'slides'],
  },
  {
    id: 'pdf-to-excel',
    slug: '/pdf-to-excel',
    title: 'PDF to Excel',
    description: 'Pull text and table-like rows into an XLSX workbook.',
    icon: 'fa-solid fa-file-excel',
    category: 'convert-from',
    engine: 'office',
    badge: 'Best-effort',
    keywords: ['pdf', 'excel', 'xlsx', 'table', 'data'],
  },
  {
    id: 'pdf-to-pdfa',
    slug: '/pdf-to-pdfa',
    title: 'PDF to PDF/A',
    description: 'Prepare an archival-oriented PDF copy for long-term storage.',
    icon: 'fa-solid fa-box-archive',
    category: 'convert-from',
    engine: 'qpdf',
    badge: 'Limited',
    keywords: ['pdf/a', 'pdfa', 'archive', 'archival'],
  },
  {
    id: 'pdf-to-markdown',
    slug: '/pdf-to-markdown',
    title: 'PDF to Markdown',
    description: 'Convert PDFs into clean Markdown for notes and documentation.',
    icon: 'fa-brands fa-markdown',
    category: 'convert-from',
    engine: 'pdf-lib',
    badge: 'New',
    keywords: ['markdown', 'md', 'notes', 'documentation'],
  },

  // Edit PDF
  {
    id: 'rotate',
    slug: '/rotate-pdf',
    title: 'Rotate PDF',
    description: 'Rotate all or selected pages by 90, 180 or 270 degrees.',
    icon: 'fa-solid fa-rotate',
    category: 'edit',
    engine: 'pdf-lib',
    keywords: ['rotate', 'orientation', 'landscape', 'portrait'],
  },
  {
    id: 'page-numbers',
    slug: '/add-page-numbers',
    title: 'Add page numbers',
    description: 'Insert page numbers with position, format and typography.',
    icon: 'fa-solid fa-list-ol',
    category: 'edit',
    engine: 'pdf-lib',
    keywords: ['page numbers', 'numbering', 'footer', 'header'],
  },
  {
    id: 'watermark',
    slug: '/add-watermark',
    title: 'Add watermark',
    description: 'Stamp text or an image with opacity, angle and position.',
    icon: 'fa-solid fa-droplet',
    category: 'edit',
    engine: 'pdf-lib',
    keywords: ['watermark', 'stamp', 'brand', 'confidential'],
  },
  {
    id: 'crop',
    slug: '/crop-pdf',
    title: 'Crop PDF',
    description: 'Crop margins or a specific area across pages.',
    icon: 'fa-solid fa-crop-simple',
    category: 'edit',
    engine: 'pdf-lib',
    keywords: ['crop', 'margins', 'trim', 'area'],
  },
  {
    id: 'edit',
    slug: '/edit-pdf',
    title: 'Edit PDF',
    description: 'Add text, images, shapes and freehand annotations.',
    icon: 'fa-solid fa-pen-to-square',
    category: 'edit',
    engine: 'editor',
    badge: 'Full studio',
    keywords: ['edit', 'annotate', 'text', 'sign', 'draw'],
  },
  {
    id: 'forms',
    slug: '/pdf-forms',
    title: 'PDF Forms',
    description: 'Detect, fill, create and flatten fillable PDF form fields.',
    icon: 'fa-solid fa-square-check',
    category: 'edit',
    engine: 'pdf-lib',
    badge: 'New',
    keywords: ['forms', 'fillable', 'acroform', 'fields', 'checkbox'],
  },

  // PDF Security
  {
    id: 'unlock',
    slug: '/unlock-pdf',
    title: 'Unlock PDF',
    description: 'Remove password protection from a supported PDF.',
    icon: 'fa-solid fa-lock-open',
    category: 'security',
    engine: 'qpdf',
    badge: 'Decrypt',
    keywords: ['unlock', 'password', 'decrypt', 'remove'],
  },
  {
    id: 'protect',
    slug: '/protect-pdf',
    title: 'Protect PDF',
    description: 'Encrypt a PDF with a password and permission controls.',
    icon: 'fa-solid fa-lock',
    category: 'security',
    engine: 'qpdf',
    badge: 'AES-256',
    keywords: ['protect', 'encrypt', 'password', 'permissions'],
  },
  {
    id: 'sign',
    slug: '/sign-pdf',
    title: 'Sign PDF',
    description: 'Draw, type or upload a signature and place it.',
    icon: 'fa-solid fa-signature',
    category: 'security',
    engine: 'editor',
    badge: 'Local',
    keywords: ['sign', 'signature', 'esign', 'initial'],
  },
  {
    id: 'redact',
    slug: '/redact-pdf',
    title: 'Redact PDF',
    description: 'Permanently remove sensitive text and graphics.',
    icon: 'fa-solid fa-eraser',
    category: 'security',
    engine: 'pdf-lib',
    badge: 'Irreversible',
    keywords: ['redact', 'blackout', 'sensitive', 'remove'],
  },
  {
    id: 'compare',
    slug: '/compare-pdf',
    title: 'Compare PDF',
    description: 'Spot text and visual changes between two document versions.',
    icon: 'fa-solid fa-code-compare',
    category: 'security',
    engine: 'pdf-lib',
    badge: 'New',
    keywords: ['compare', 'diff', 'changes', 'versions'],
  },
];

const CATEGORY_META: readonly Omit<PdfToolCategory, 'items'>[] = [
  {
    id: 'organize',
    title: 'Organize PDF',
    description: 'Reorder, combine, split and capture document pages.',
    icon: 'fa-solid fa-object-group',
  },
  {
    id: 'optimize',
    title: 'Optimize PDF',
    description: 'Reduce size, repair damage and add a searchable text layer.',
    icon: 'fa-solid fa-gauge-high',
  },
  {
    id: 'convert-to',
    title: 'Convert PDF',
    description: 'Turn images, Office files, HTML and more into PDF.',
    icon: 'fa-solid fa-file-import',
  },
  {
    id: 'convert-from',
    title: 'Convert from PDF',
    description: 'Export PDF content into images, Office formats or archives.',
    icon: 'fa-solid fa-file-export',
  },
  {
    id: 'edit',
    title: 'Edit PDF',
    description: 'Rotate, number, watermark, crop and annotate documents.',
    icon: 'fa-solid fa-pen-to-square',
  },
  {
    id: 'security',
    title: 'PDF Security',
    description: 'Protect, unlock, sign, redact and compare documents.',
    icon: 'fa-solid fa-shield-halved',
  },
];

export const PDF_TOOL_CATEGORIES: readonly PdfToolCategory[] = CATEGORY_META.map(
  (meta) => ({
    ...meta,
    items: PDF_TOOLS.filter((tool) => tool.category === meta.id),
  }),
);

export const PDF_TOOLS_BY_SLUG = new Map(
  PDF_TOOLS.map((tool) => [tool.slug, tool]),
);
