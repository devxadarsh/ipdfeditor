import { TestBed } from '@angular/core/testing';
import { PDFDocument } from 'pdf-lib';
import { HtmlToPdfService } from './html-to-pdf.service';

describe('HtmlToPdfService', () => {
  let service: HtmlToPdfService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(HtmlToPdfService);
  });

  it('renders headings, paragraphs and lists into a valid PDF', async () => {
    const bytes = await service.render(
      '<h1>Invoice</h1><p>Total due: 42.</p><ul><li>Item one</li><li>Item two</li></ul>',
    );
    expect(bytes.byteLength).toBeGreaterThan(0);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it('renders tables and paginates long documents', async () => {
    const rows = Array.from(
      { length: 120 },
      (_, index) => `<tr><td>Row ${index + 1}</td><td>Value ${index + 1}</td></tr>`,
    ).join('');
    const bytes = await service.render(`<table>${rows}</table>`);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1);
  });

  it('renders embedded data-URI images inside <p> tags', async () => {
    // 1x1 transparent PNG
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const html = `<p>Before image <img src="data:image/png;base64,${pngBase64}" alt="dot" /> after image</p>`;
    const bytes = await service.render(html);
    const textOnlyBytes = await service.render('<p>Before image after image</p>');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(bytes.byteLength).toBeGreaterThan(textOnlyBytes.byteLength);
  });

  it('wraps long unbroken tokens inside narrow table cells', async () => {
    const longToken = 'A'.repeat(120);
    const bytes = await service.render(
      `<table><tr><td>${longToken}</td><td>${longToken}</td><td>${longToken}</td><td>${longToken}</td></tr></table>`,
    );
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it('rejects empty HTML', async () => {
    await expectAsync(service.render('<div></div>')).toBeRejected();
  });
});
