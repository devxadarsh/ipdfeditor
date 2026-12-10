import { Injectable, inject } from '@angular/core';
import { PDFDocument } from 'pdf-lib';
import { DownloadService } from '../download/download.service';
import { DialogService } from '../dialog.service';
import { parsePageRange } from '../../models/export.models';
import { formatBytes } from '../../utilities/file.util';

export interface ConfirmExportOptions {
  readonly title?: string;
  readonly message?: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly mimeType?: string;
  readonly formatLabel?: string;
}

export class EncryptedPdfError extends Error {
  constructor(message = 'This PDF is password-protected. Unlock it first.') {
    super(message);
    this.name = 'EncryptedPdfError';
  }
}

export type ByteSource = ArrayBuffer | Uint8Array;

function toBytes(source: ByteSource): Uint8Array {
  return source instanceof Uint8Array ? source : new Uint8Array(source);
}

@Injectable({ providedIn: 'root' })
export class PdfToolUtilsService {
  private readonly downloads = inject(DownloadService);
  private readonly dialogs = inject(DialogService);

  async load(source: ByteSource): Promise<PDFDocument> {
    try {
      return await PDFDocument.load(toBytes(source), {
        ignoreEncryption: false,
        updateMetadata: false,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/encrypt|password/i.test(message)) {
        throw new EncryptedPdfError();
      }
      throw new Error(
        `The PDF could not be opened. ${message || 'The file may be damaged.'}`,
      );
    }
  }

  async save(doc: PDFDocument): Promise<Uint8Array> {
    const bytes = await doc.save({ useObjectStreams: true });
    return new Uint8Array(bytes);
  }

  download(bytes: Uint8Array, filename: string, type = 'application/pdf'): void {
    const blob = new Blob([bytes as unknown as BlobPart], { type });
    this.downloads.download(blob, filename);
  }

  /**
   * Prompts the user with an Export / Cancel confirmation modal showing the output
   * file size and an editable filename before triggering a local browser download.
   */
  async confirmAndDownload(
    bytes: Uint8Array,
    defaultFilename: string,
    options: ConfirmExportOptions = {},
  ): Promise<boolean> {
    const extMatch = defaultFilename.match(/\.([^.]+)$/);
    const expectedExt = extMatch ? extMatch[1].toLowerCase() : 'pdf';
    const formatLabel = options.formatLabel ?? expectedExt.toUpperCase();

    const result = await this.dialogs.confirm({
      title: options.title ?? `Export ${formatLabel}`,
      message:
        options.message ??
        'Your updated file is ready. Choose Export to save it to your device, or Cancel to keep editing.',
      confirmLabel: options.confirmLabel ?? 'Export',
      cancelLabel: options.cancelLabel ?? 'Cancel',
      confirmIcon: 'fa-solid fa-file-export',
      input: 'text',
      inputLabel: 'Output filename',
      initialValue: defaultFilename,
      inputPlaceholder: defaultFilename,
      metaItems: [
        { label: 'Format', value: formatLabel },
        { label: 'Size', value: formatBytes(bytes.byteLength) },
      ],
      privacyNote: '100% Private · Processed locally on your device',
    });

    if (!result.confirmed) {
      return false;
    }

    const rawName = (result.value ?? '').trim() || defaultFilename;
    const finalFilename = rawName.toLowerCase().endsWith(`.${expectedExt}`)
      ? rawName
      : `${rawName}.${expectedExt}`;

    this.download(bytes, finalFilename, options.mimeType ?? 'application/pdf');
    return true;
  }

  pageRange(value: string, totalPages: number): number[] {
    return parsePageRange(value, totalPages);
  }

  allPages(totalPages: number): number[] {
    return Array.from({ length: totalPages }, (_, index) => index);
  }

  parseFilename(name: string, fallback = 'document'): string {
    return name.replace(/\.[^.]+$/, '') || fallback;
  }

  normalizeRotation(rotation: number): 0 | 90 | 180 | 270 {
    const normalized = ((rotation % 360) + 360) % 360;
    if (normalized < 45 || normalized >= 315) return 0;
    if (normalized < 135) return 90;
    if (normalized < 225) return 180;
    return 270;
  }
}
