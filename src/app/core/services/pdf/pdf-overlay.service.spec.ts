import { TestBed } from '@angular/core/testing';
import { PDFDocument } from 'pdf-lib';
import {
  PdfOverlayService,
  computePageNumberPosition,
  computeWatermarkPlacements,
  resolvePageNumberText,
} from './pdf-overlay.service';

async function samplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([595.28, 841.89]);
  doc.addPage([595.28, 841.89]);
  return new Uint8Array(await doc.save());
}

describe('PdfOverlayService', () => {
  let service: PdfOverlayService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(PdfOverlayService);
  });

  it('adds page numbers without changing page count', async () => {
    const source = await samplePdf();
    const output = await service.addPageNumbers(source, {
      format: 'page-n-of-total',
      startAt: 1,
      position: 'bottom',
      align: 'center',
      margin: 24,
      fontSize: 11,
      color: '#333333',
      pageIndices: null,
      skipFirst: false,
    });
    expect(output.byteLength).toBeGreaterThan(0);
    const doc = await PDFDocument.load(output);
    expect(doc.getPageCount()).toBe(2);
  });

  it('computes single centered and tiled watermark placements', () => {
    const centered = computeWatermarkPlacements({
      pageWidth: 600,
      pageHeight: 800,
      itemWidth: 100,
      itemHeight: 40,
      position: 'middle-center',
      gapX: 48,
      gapY: 64,
    });
    expect(centered).toEqual([{ x: 250, y: 380 }]);

    const tiled = computeWatermarkPlacements({
      pageWidth: 300,
      pageHeight: 300,
      itemWidth: 100,
      itemHeight: 40,
      position: 'tile',
      gapX: 50,
      gapY: 60,
    });
    expect(tiled.length).toBeGreaterThan(4);
  });

  it('resolves sequential page-number labels across skipped and filtered pages', () => {
    const labelPage1 = resolvePageNumberText({
      pageIndex: 0,
      totalPages: 4,
      targetIndices: [0, 1, 3],
      format: 'page-n-of-total',
      startAt: 10,
      skipFirst: true,
    });
    expect(labelPage1).toBeNull();

    const labelPage2 = resolvePageNumberText({
      pageIndex: 1,
      totalPages: 4,
      targetIndices: [0, 1, 3],
      format: 'page-n-of-total',
      startAt: 10,
      skipFirst: true,
    });
    expect(labelPage2).toBe('Page 10 of 10');

    const labelPage4 = resolvePageNumberText({
      pageIndex: 3,
      totalPages: 4,
      targetIndices: [0, 1, 3],
      format: 'n-of-total',
      startAt: 5,
      skipFirst: true,
    });
    expect(labelPage4).toBe('6 / 6');

    const topRight = computePageNumberPosition({
      pageWidth: 500,
      pageHeight: 800,
      textWidth: 60,
      fontSize: 12,
      margin: 24,
      position: 'top',
      align: 'right',
    });
    expect(topRight).toEqual({ x: 416, y: 764 });
  });

  it('adds a text watermark to selected pages', async () => {
    const source = await samplePdf();
    const output = await service.addWatermark(source, {
      kind: 'text',
      text: 'CONFIDENTIAL',
      fontSize: 36,
      color: '#ff0000',
      opacity: 0.25,
      rotation: 45,
      position: 'tile',
      pageIndices: [0],
      imageScale: 1,
    });
    const doc = await PDFDocument.load(output);
    expect(doc.getPageCount()).toBe(2);
    expect(output.byteLength).toBeGreaterThan(source.byteLength);
  });

  it('centers rotated text watermarks without failing on negative angles', async () => {
    const source = await samplePdf();
    const output = await service.addWatermark(source, {
      kind: 'text',
      text: 'DRAFT',
      fontSize: 40,
      color: '#112233',
      opacity: 0.3,
      rotation: -45,
      position: 'middle-center',
      pageIndices: null,
      imageScale: 1,
    });
    const doc = await PDFDocument.load(output);
    expect(doc.getPageCount()).toBe(2);
  });

  it('computes single centered and tiled watermark placements', () => {
    const centered = computeWatermarkPlacements({
      pageWidth: 600,
      pageHeight: 800,
      itemWidth: 100,
      itemHeight: 40,
      position: 'middle-center',
      gapX: 48,
      gapY: 64,
    });
    expect(centered).toEqual([{ x: 250, y: 380 }]);

    const tiled = computeWatermarkPlacements({
      pageWidth: 300,
      pageHeight: 300,
      itemWidth: 100,
      itemHeight: 40,
      position: 'tile',
      gapX: 50,
      gapY: 60,
    });
    expect(tiled.length).toBeGreaterThan(4);
  });

  it('resolves sequential page-number labels across skipped and filtered pages', () => {
    const labelPage1 = resolvePageNumberText({
      pageIndex: 0,
      totalPages: 4,
      targetIndices: [0, 1, 3],
      format: 'page-n-of-total',
      startAt: 10,
      skipFirst: true,
    });
    expect(labelPage1).toBeNull();

    const labelPage2 = resolvePageNumberText({
      pageIndex: 1,
      totalPages: 4,
      targetIndices: [0, 1, 3],
      format: 'page-n-of-total',
      startAt: 10,
      skipFirst: true,
    });
    expect(labelPage2).toBe('Page 10 of 10');

    const labelPage4 = resolvePageNumberText({
      pageIndex: 3,
      totalPages: 4,
      targetIndices: [0, 1, 3],
      format: 'n-of-total',
      startAt: 5,
      skipFirst: true,
    });
    expect(labelPage4).toBe('6 / 6');

    const topRight = computePageNumberPosition({
      pageWidth: 500,
      pageHeight: 800,
      textWidth: 60,
      fontSize: 12,
      margin: 24,
      position: 'top',
      align: 'right',
    });
    expect(topRight).toEqual({ x: 416, y: 764 });
  });

  it('rejects encrypted or malformed sources cleanly', async () => {
    await expectAsync(
      service.addPageNumbers(new Uint8Array([1, 2, 3]), {
        format: 'n',
        startAt: 1,
        position: 'bottom',
        align: 'center',
        margin: 20,
        fontSize: 10,
        color: '#000000',
        pageIndices: null,
        skipFirst: false,
      }),
    ).toBeRejected();
  });
});
