import {
  validatePdfFile,
  validateImageFile,
  validateRawDocumentFile,
  verifyPdfMagic,
  formatBytes,
  safeFileName,
  FileValidationError,
} from './file.util';

function makeFile(
  content: string,
  name: string,
  type = 'application/pdf',
  size?: number,
): File {
  const file = new File([content], name, { type });
  if (size !== undefined) {
    Object.defineProperty(file, 'size', { value: size });
  }
  return file;
}

describe('file.util', () => {
  describe('validatePdfFile', () => {
    it('accepts a pdf by extension', () => {
      const result = validatePdfFile(makeFile('%PDF-', 'report.pdf'));
      expect(result.name).toBe('report.pdf');
    });

    it('accepts a pdf by mime type', () => {
      const result = validatePdfFile(makeFile('data', 'report', 'application/pdf'));
      expect(result.sizeBytes).toBeGreaterThan(0);
    });

    it('rejects empty files', () => {
      expect(() => validatePdfFile(makeFile('', 'empty.pdf'))).toThrowError(
        FileValidationError,
      );
    });

    it('rejects non-pdf types', () => {
      expect(() => validatePdfFile(makeFile('x', 'note.txt', 'text/plain'))).toThrowError(
        FileValidationError,
      );
    });

    it('rejects files over the size limit', () => {
      const big = makeFile('x', 'big.pdf', 'application/pdf', 600 * 1024 * 1024);
      expect(() => validatePdfFile(big)).toThrowError(FileValidationError);
    });
  });

  describe('validateImageFile', () => {
    it('accepts a png by mime type', () => {
      const result = validateImageFile(makeFile('png', 'photo.png', 'image/png'));
      expect(result.name).toBe('photo.png');
    });

    it('accepts a webp by extension when the browser omits the mime type', () => {
      const result = validateImageFile(makeFile('webp', 'photo.webp', ''));
      expect(result.name).toBe('photo.webp');
    });

    it('rejects a pdf passed to an image upload', () => {
      expect(() =>
        validateImageFile(makeFile('%PDF-', 'report.pdf')),
      ).toThrowError(FileValidationError);
    });

    it('rejects an empty image', () => {
      expect(() =>
        validateImageFile(makeFile('', 'empty.png', 'image/png')),
      ).toThrowError(FileValidationError);
    });
  });

  describe('validateRawDocumentFile', () => {
    it('accepts non-empty document files within the limit', () => {
      const result = validateRawDocumentFile(makeFile('hello', 'doc.docx', ''));
      expect(result.name).toBe('doc.docx');
    });

    it('rejects empty and oversized document files', () => {
      expect(() =>
        validateRawDocumentFile(makeFile('', 'empty.docx', '')),
      ).toThrowError(FileValidationError);
      const huge = makeFile('x', 'huge.pptx', '', 600 * 1024 * 1024);
      expect(() => validateRawDocumentFile(huge)).toThrowError(
        FileValidationError,
      );
    });
  });

  describe('verifyPdfMagic', () => {
    it('resolves for a valid pdf header', async () => {
      const valid = await verifyPdfMagic(makeFile('%PDF-1.7 content', 'a.pdf'));
      expect(valid.name).toBe('a.pdf');
    });

    it('rejects a file without the pdf magic bytes', async () => {
      await expectAsync(
        verifyPdfMagic(makeFile('Hello world', 'fake.pdf')),
      ).toBeRejectedWithError(FileValidationError);
    });
  });

  describe('formatBytes', () => {
    it('formats zero', () => {
      expect(formatBytes(0)).toBe('0 B');
    });

    it('formats kilobytes', () => {
      expect(formatBytes(2048)).toBe('2.0 KB');
    });

    it('formats megabytes', () => {
      expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    });
  });

  describe('safeFileName', () => {
    it('keeps a clean name and adds the extension', () => {
      expect(safeFileName('My Report.PDF')).toBe('my-report.pdf');
    });

    it('strips unsafe characters', () => {
      expect(safeFileName('invoice#2024$ final.pdf')).toBe(
        'invoice-2024-final.pdf',
      );
    });

    it('falls back to a default for empty names', () => {
      expect(safeFileName('   .pdf')).toBe('document.pdf');
    });

    it('honours a custom fallback extension', () => {
      expect(safeFileName('image', 'png')).toBe('image.png');
    });

    it('preserves existing file extension such as .zip or .docx', () => {
      expect(safeFileName('my-archive.zip')).toBe('my-archive.zip');
      expect(safeFileName('document-split.ZIP')).toBe('document-split.zip');
      expect(safeFileName('contract-final.docx')).toBe('contract-final.docx');
    });
  });
});
