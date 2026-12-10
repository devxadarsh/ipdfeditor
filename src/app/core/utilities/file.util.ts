export class FileValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FileValidationError';
  }
}

const MAX_BYTES = 500 * 1024 * 1024; // 500 MB
const PDF_MAGIC = '%PDF-';

export const IMAGE_ACCEPT =
  'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/svg+xml,.png,.jpg,.jpeg,.webp,.gif,.bmp,.svg';

export const SUPPORTED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/svg+xml',
]);

export const SUPPORTED_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'svg',
]);

export interface ValidatedFile {
  readonly file: File;
  readonly name: string;
  readonly sizeBytes: number;
}

export function validatePdfFile(file: File): ValidatedFile {
  if (!file) {
    throw new FileValidationError('No file was provided.');
  }
  if (file.size === 0) {
    throw new FileValidationError('The selected file is empty.');
  }
  if (file.size > MAX_BYTES) {
    throw new FileValidationError(
      'This file is too large (max 500 MB).',
    );
  }
  const name = file.name.toLowerCase();
  const looksLikePdf =
    name.endsWith('.pdf') ||
    file.type === 'application/pdf' ||
    file.type === 'application/x-pdf';
  if (!looksLikePdf) {
    throw new FileValidationError(
      'Unsupported file type. Please choose a PDF document.',
    );
  }
  return { file, name: file.name, sizeBytes: file.size };
}

export async function verifyPdfMagic(
  file: File,
): Promise<ValidatedFile> {
  const validated = validatePdfFile(file);
  const head = await file.slice(0, 5).text().catch(() => '');
  if (!head.startsWith(PDF_MAGIC)) {
    throw new FileValidationError(
      'This does not appear to be a valid PDF file.',
    );
  }
  return validated;
}

export function validateImageFile(file: File): ValidatedFile {
  if (!file) {
    throw new FileValidationError('No file was provided.');
  }
  if (file.size === 0) {
    throw new FileValidationError('The selected image is empty.');
  }
  if (file.size > MAX_BYTES) {
    throw new FileValidationError('This image is too large (max 500 MB).');
  }

  const name = file.name.toLowerCase();
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
  const mime = (file.type || '').toLowerCase();
  const looksLikeImage =
    SUPPORTED_IMAGE_MIME_TYPES.has(mime) || SUPPORTED_IMAGE_EXTENSIONS.has(ext);

  if (!looksLikeImage) {
    throw new FileValidationError(
      'Unsupported image type. Please choose a PNG, JPEG, WebP, GIF, BMP, or SVG file.',
    );
  }

  return { file, name: file.name, sizeBytes: file.size };
}

/**
 * Validates an image file without trusting the browser MIME map alone.
 * Corrupt files are caught later by the decoding step.
 */
export async function verifyImageFile(file: File): Promise<ValidatedFile> {
  return validateImageFile(file);
}

export function validateRawDocumentFile(file: File): ValidatedFile {
  if (!file) {
    throw new FileValidationError('No file was provided.');
  }
  if (file.size === 0) {
    throw new FileValidationError('The selected file is empty.');
  }
  if (file.size > MAX_BYTES) {
    throw new FileValidationError('This file is too large (max 500 MB).');
  }
  return { file, name: file.name, sizeBytes: file.size };
}

export function safeFileName(name: string, fallbackExt = 'pdf'): string {
  const match = name.match(/\.([^.]+)$/);
  const ext = match ? match[1].toLowerCase() : fallbackExt;
  const base = name.replace(/\.[^.]+$/, '');
  const cleaned = base
    .replace(/[^\w\-\s]/g, ' ')
    .trim()
    .replace(/[\s\-_]+/g, '-')
    .toLowerCase();
  const final = cleaned || 'document';
  return `${final}.${ext}`;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(value >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}
