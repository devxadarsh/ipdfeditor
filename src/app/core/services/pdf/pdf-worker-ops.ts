import { PDFDocument, degrees } from 'pdf-lib';

export interface WorkerCropBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WorkerCropMargins {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export async function rotatePdfPages(
  sourceBytes: Uint8Array,
  pageIndices: number[],
  delta: number,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const total = doc.getPageCount();
  const targets =
    pageIndices.length > 0
      ? pageIndices.filter((index) => index >= 0 && index < total)
      : Array.from({ length: total }, (_, index) => index);
  for (const index of targets) {
    const page = doc.getPage(index);
    const current = page.getRotation().angle;
    page.setRotation(degrees((((current + delta) % 360) + 360) % 360));
  }
  return new Uint8Array(await doc.save({ useObjectStreams: true }));
}

export async function removePdfPages(
  sourceBytes: Uint8Array,
  pageIndices: number[],
): Promise<Uint8Array> {
  const source = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const remove = new Set(pageIndices);
  const keep = source
    .getPageIndices()
    .filter((index) => !remove.has(index));
  if (keep.length === 0) {
    throw new Error('At least one page must remain in the document.');
  }
  const output = await PDFDocument.create();
  const copies = await output.copyPages(source, keep);
  for (const page of copies) output.addPage(page);
  return new Uint8Array(await output.save({ useObjectStreams: true }));
}

export async function reorderPdfPages(
  sourceBytes: Uint8Array,
  order: number[],
): Promise<Uint8Array> {
  const source = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const total = source.getPageCount();
  const normalized = order.filter((index) => index >= 0 && index < total);
  if (normalized.length === 0) {
    throw new Error('No valid pages were provided for reordering.');
  }
  const output = await PDFDocument.create();
  const copies = await output.copyPages(source, normalized);
  for (const page of copies) output.addPage(page);
  return new Uint8Array(await output.save({ useObjectStreams: true }));
}

export async function insertPdfPages(
  targetBytes: Uint8Array,
  sourceBytes: Uint8Array,
  atIndex: number,
): Promise<Uint8Array> {
  const target = await PDFDocument.load(targetBytes, { ignoreEncryption: true });
  const source = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const copied = await target.copyPages(source, source.getPageIndices());
  const insertAt = Math.max(0, Math.min(atIndex, target.getPageCount()));
  copied.forEach((page, offset) => target.insertPage(insertAt + offset, page));
  return new Uint8Array(await target.save({ useObjectStreams: true }));
}

export async function cropPdfPages(
  sourceBytes: Uint8Array,
  box: WorkerCropBox,
  pageIndices: number[] | null,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const total = doc.getPageCount();
  const targets =
    pageIndices && pageIndices.length > 0
      ? pageIndices.filter((index) => index >= 0 && index < total)
      : Array.from({ length: total }, (_, index) => index);
  for (const index of targets) {
    const page = doc.getPage(index);
    page.setCropBox(box.x, box.y, box.width, box.height);
    page.setMediaBox(box.x, box.y, box.width, box.height);
  }
  return new Uint8Array(await doc.save({ useObjectStreams: true }));
}

export async function cropPdfMargins(
  sourceBytes: Uint8Array,
  margins: WorkerCropMargins,
  pageIndices: number[] | null,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const total = doc.getPageCount();
  const targets =
    pageIndices && pageIndices.length > 0
      ? pageIndices.filter((index) => index >= 0 && index < total)
      : Array.from({ length: total }, (_, index) => index);

  const top = Math.max(0, margins.top);
  const right = Math.max(0, margins.right);
  const bottom = Math.max(0, margins.bottom);
  const left = Math.max(0, margins.left);

  for (const index of targets) {
    const page = doc.getPage(index);
    const box = page.getCropBox();
    const rotation = ((page.getRotation().angle % 360) + 360) % 360;

    let trimLeft = left;
    let trimRight = right;
    let trimBottom = bottom;
    let trimTop = top;

    if (rotation === 90) {
      trimLeft = top;
      trimRight = bottom;
      trimBottom = left;
      trimTop = right;
    } else if (rotation === 180) {
      trimLeft = right;
      trimRight = left;
      trimBottom = top;
      trimTop = bottom;
    } else if (rotation === 270) {
      trimLeft = bottom;
      trimRight = top;
      trimBottom = right;
      trimTop = left;
    }

    const nextX = box.x + trimLeft;
    const nextY = box.y + trimBottom;
    const nextWidth = box.width - trimLeft - trimRight;
    const nextHeight = box.height - trimTop - trimBottom;

    if (nextWidth <= 20 || nextHeight <= 20) {
      throw new Error(
        `Crop margins leave too little area on page ${index + 1}.`,
      );
    }

    page.setCropBox(nextX, nextY, nextWidth, nextHeight);
    page.setMediaBox(nextX, nextY, nextWidth, nextHeight);
  }

  return new Uint8Array(await doc.save({ useObjectStreams: true }));
}
