import { PDFDocument, degrees } from 'pdf-lib';
import {
  cropPdfMargins,
  insertPdfPages,
  removePdfPages,
  reorderPdfPages,
  rotatePdfPages,
} from './pdf-worker-ops';

async function buildMultiPagePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([400, 600]); // page 1: portrait
  const p2 = doc.addPage([400, 600]); // page 2: rotated 90 CW (visual 600 x 400)
  p2.setRotation(degrees(90));
  doc.addPage([800, 500]); // page 3: landscape
  return new Uint8Array(await doc.save());
}

describe('pdf-worker-ops', () => {
  it('rotates selected pages cumulatively', async () => {
    const source = await buildMultiPagePdf();
    const rotated = await rotatePdfPages(source, [1], 90);
    const doc = await PDFDocument.load(rotated);
    expect(doc.getPage(0).getRotation().angle).toBe(0);
    expect(doc.getPage(1).getRotation().angle).toBe(180);
  });

  it('removes selected pages and rejects removing all pages', async () => {
    const source = await buildMultiPagePdf();
    const trimmed = await removePdfPages(source, [1]);
    const doc = await PDFDocument.load(trimmed);
    expect(doc.getPageCount()).toBe(2);

    await expectAsync(removePdfPages(source, [0, 1, 2])).toBeRejected();
  });

  it('reorders and duplicates pages', async () => {
    const source = await buildMultiPagePdf();
    const reordered = await reorderPdfPages(source, [2, 0, 2]);
    const doc = await PDFDocument.load(reordered);
    expect(doc.getPageCount()).toBe(3);
    expect(Math.round(doc.getPage(0).getSize().width)).toBe(800);
    expect(Math.round(doc.getPage(1).getSize().width)).toBe(400);
  });

  it('inserts pages at a specific index', async () => {
    const target = await buildMultiPagePdf();
    const extraDoc = await PDFDocument.create();
    extraDoc.addPage([200, 200]);
    const extra = new Uint8Array(await extraDoc.save());

    const merged = await insertPdfPages(target, extra, 1);
    const doc = await PDFDocument.load(merged);
    expect(doc.getPageCount()).toBe(4);
    expect(Math.round(doc.getPage(1).getSize().width)).toBe(200);
  });

  it('crops margins relative to each page size and rotation', async () => {
    const source = await buildMultiPagePdf();
    const cropped = await cropPdfMargins(
      source,
      { top: 10, right: 20, bottom: 30, left: 40 },
      null,
    );
    const doc = await PDFDocument.load(cropped);

    // Page 1 (rotation 0, 400x600): x+=40, y+=30, w-=60 (340), h-=40 (560)
    const b0 = doc.getPage(0).getCropBox();
    expect(Math.round(b0.x)).toBe(40);
    expect(Math.round(b0.y)).toBe(30);
    expect(Math.round(b0.width)).toBe(340);
    expect(Math.round(b0.height)).toBe(560);

    // Page 2 (rotation 90, 400x600): visual top/bottom trim x (10+30=40 -> width 360),
    // visual left/right trim y (40+20=60 -> height 540)
    const b1 = doc.getPage(1).getCropBox();
    expect(Math.round(b1.x)).toBe(10);
    expect(Math.round(b1.y)).toBe(40);
    expect(Math.round(b1.width)).toBe(360);
    expect(Math.round(b1.height)).toBe(540);

    // Page 3 (rotation 0, 800x500): w-=60 (740), h-=40 (460)
    const b2 = doc.getPage(2).getCropBox();
    expect(Math.round(b2.width)).toBe(740);
    expect(Math.round(b2.height)).toBe(460);
  });
});
