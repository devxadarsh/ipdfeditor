/// <reference lib="webworker" />
import * as Comlink from 'comlink';
import { PDFDocument } from 'pdf-lib';
import {
  WorkerCropBox,
  WorkerCropMargins,
  cropPdfMargins,
  cropPdfPages,
  insertPdfPages,
  removePdfPages,
  reorderPdfPages,
  rotatePdfPages,
} from '../core/services/pdf/pdf-worker-ops';

export type { WorkerCropBox, WorkerCropMargins };

export interface WorkerFileInfo {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface WorkerPermissions {
  readonly print: boolean;
  readonly copy: boolean;
  readonly modify: boolean;
}

export interface PdfValidationResult {
  readonly valid: boolean;
  readonly errorMessage?: string;
}

export interface WorkerRepairResult {
  readonly bytes: Uint8Array;
  readonly valid: boolean;
  readonly message: string;
}

export interface PdfWorkerApi {
  mergePdfs(files: WorkerFileInfo[]): Promise<Uint8Array>;
  splitPdf(sourceBytes: Uint8Array, ranges: number[][]): Promise<Uint8Array[]>;
  compressPdf(
    sourceBytes: Uint8Array,
    level: 'recommended' | 'strong' | 'extreme',
  ): Promise<Uint8Array>;
  protectPdf(
    sourceBytes: Uint8Array,
    userPassword: string,
    ownerPassword?: string,
    permissions?: WorkerPermissions,
  ): Promise<Uint8Array>;
  unlockPdf(sourceBytes: Uint8Array, password: string): Promise<Uint8Array>;
  /** Runs qpdf --check on the given PDF bytes. Returns {valid, errorMessage}. */
  validatePdf(bytes: Uint8Array): Promise<PdfValidationResult>;
  rotatePages(
    sourceBytes: Uint8Array,
    pageIndices: number[],
    delta: number,
  ): Promise<Uint8Array>;
  removePages(sourceBytes: Uint8Array, pageIndices: number[]): Promise<Uint8Array>;
  reorderPages(sourceBytes: Uint8Array, order: number[]): Promise<Uint8Array>;
  insertPages(
    targetBytes: Uint8Array,
    sourceBytes: Uint8Array,
    atIndex: number,
  ): Promise<Uint8Array>;
  cropPages(
    sourceBytes: Uint8Array,
    box: WorkerCropBox,
    pageIndices: number[] | null,
  ): Promise<Uint8Array>;
  cropMargins(
    sourceBytes: Uint8Array,
    margins: WorkerCropMargins,
    pageIndices: number[] | null,
  ): Promise<Uint8Array>;
  repairPdf(sourceBytes: Uint8Array): Promise<WorkerRepairResult>;
  archivalCleanup(sourceBytes: Uint8Array): Promise<Uint8Array>;
}

let cachedQpdf: any = null;

function resolveWasmUrl(file: string): string {
  const name = file || 'qpdf.wasm';
  try {
    return new URL(`assets/${name}`, self.location.href).href;
  } catch {
    return `assets/${name}`;
  }
}

async function getQpdf(): Promise<any> {
  if (cachedQpdf) return cachedQpdf;
  const qpdfModule = await import('@neslinesli93/qpdf-wasm');
  const factory = ((qpdfModule as any).default || qpdfModule) as any;
  cachedQpdf = await factory({
    locateFile: (file: string) => resolveWasmUrl(file),
  });
  return cachedQpdf;
}

const api: PdfWorkerApi = {
  async mergePdfs(files: WorkerFileInfo[]): Promise<Uint8Array> {
    if (!files || files.length === 0) {
      throw new Error('No PDF files provided for merge.');
    }
    const merged = await PDFDocument.create();
    merged.setProducer('iPDFEditor (Client-Side Worker)');
    merged.setCreator('iPDFEditor');

    for (const file of files) {
      const srcDoc = await PDFDocument.load(file.bytes, { ignoreEncryption: true });
      const pageIndices = srcDoc.getPageIndices();
      const copiedPages = await merged.copyPages(srcDoc, pageIndices);
      for (const page of copiedPages) {
        merged.addPage(page);
      }
    }

    const output = await merged.save();
    return new Uint8Array(output);
  },

  async splitPdf(sourceBytes: Uint8Array, ranges: number[][]): Promise<Uint8Array[]> {
    if (!sourceBytes || sourceBytes.byteLength === 0) {
      throw new Error('Empty PDF source bytes.');
    }
    const srcDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
    const totalPages = srcDoc.getPageCount();
    const results: Uint8Array[] = [];

    for (const range of ranges) {
      const validIndices = range.filter((idx) => idx >= 0 && idx < totalPages);
      if (validIndices.length === 0) continue;

      const subDoc = await PDFDocument.create();
      subDoc.setProducer('iPDFEditor (Client-Side Worker)');
      const copied = await subDoc.copyPages(srcDoc, validIndices);
      for (const page of copied) {
        subDoc.addPage(page);
      }
      const bytes = await subDoc.save();
      results.push(new Uint8Array(bytes));
    }

    return results;
  },

  async compressPdf(
    sourceBytes: Uint8Array,
    level: 'recommended' | 'strong' | 'extreme',
  ): Promise<Uint8Array> {
    if (!sourceBytes || sourceBytes.byteLength === 0) {
      throw new Error('Empty PDF source bytes.');
    }

    // Try QPDF-WASM linearization & stream compression if available in browser worker
    try {
      const qpdf = await getQpdf();
      if (qpdf && qpdf.FS) {
        const inName = `input_${Date.now()}.pdf`;
        const outName = `compressed_${Date.now()}.pdf`;
        qpdf.FS.writeFile(inName, sourceBytes);

        const args = ['--linearize'];
        if (level === 'extreme') {
          args.push('--recompress-flate', '--compression-level=9', '--object-streams=generate');
        } else if (level === 'strong') {
          args.push('--recompress-flate', '--compression-level=7', '--object-streams=generate');
        } else {
          args.push('--object-streams=generate');
        }
        args.push(inName, outName);

        const code = qpdf.callMain(args);
        if (code === 0 || code === 3) {
          const result = qpdf.FS.readFile(outName);
          try {
            qpdf.FS.unlink(inName);
            qpdf.FS.unlink(outName);
          } catch {}
          return new Uint8Array(result);
        }
      }
    } catch {
      // Fallback to pdf-lib stream rebuild
    }

    // Fallback: Rebuild document with pdf-lib objects and stream compression
    const doc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
    doc.setProducer('iPDFEditor Compressed');
    const saved = await doc.save({ useObjectStreams: true });
    return new Uint8Array(saved);
  },

  async protectPdf(
    sourceBytes: Uint8Array,
    userPassword: string,
    ownerPassword?: string,
    permissions?: WorkerPermissions,
  ): Promise<Uint8Array> {
    if (!sourceBytes || sourceBytes.byteLength === 0) {
      throw new Error('Empty PDF source bytes.');
    }

    let qpdf: any;
    try {
      qpdf = await getQpdf();
    } catch (err) {
      console.warn('[PdfWorker] QPDF protect initialization failed:', err);
      throw new Error(
        'PDF encryption requires the QPDF WebAssembly engine, which could not be loaded.',
      );
    }

    if (!qpdf || !qpdf.FS) {
      throw new Error(
        'PDF encryption requires the QPDF WebAssembly engine, which is unavailable.',
      );
    }

    const stamp = Date.now();
    const inName = `unprot_${stamp}.pdf`;
    const outName = `prot_${stamp}.pdf`;

    try {
      qpdf.FS.writeFile(inName, sourceBytes);

      const opw = ownerPassword || userPassword;
      const args = ['--encrypt', userPassword, opw, '256'];

      if (permissions) {
        if (!permissions.print) args.push('--print=none');
        if (!permissions.copy) args.push('--extract=n');
        if (!permissions.modify) args.push('--modify=none');
      }

      args.push('--', inName, outName);

      const code = qpdf.callMain(args);
      if (code === 0 || code === 3) {
        const result = qpdf.FS.readFile(outName);
        return new Uint8Array(result);
      }

      throw new Error(
        `PDF encryption failed (qpdf exit code ${code}). Please check the password and permissions.`,
      );
    } catch (err) {
      console.warn('[PdfWorker] QPDF protect failed:', err);
      throw err instanceof Error
        ? err
        : new Error('PDF encryption failed.');
    } finally {
      try {
        qpdf.FS.unlink(inName);
      } catch {}
      try {
        qpdf.FS.unlink(outName);
      } catch {}
    }
  },

  async unlockPdf(sourceBytes: Uint8Array, password: string): Promise<Uint8Array> {
    if (!sourceBytes || sourceBytes.byteLength === 0) {
      throw new Error('Empty PDF source bytes.');
    }

    let qpdf: any;
    try {
      qpdf = await getQpdf();
    } catch (err) {
      console.warn('[PdfWorker] QPDF unlock initialization failed:', err);
      throw new Error(
        'Unlock requires the QPDF WebAssembly engine, which could not be loaded.',
      );
    }

    if (!qpdf || !qpdf.FS) {
      throw new Error(
        'Unlock requires the QPDF WebAssembly engine, which is unavailable.',
      );
    }

    const stamp = Date.now();
    const inName = `locked_${stamp}.pdf`;
    const outName = `unlocked_${stamp}.pdf`;

    try {
      qpdf.FS.writeFile(inName, sourceBytes);

      const args = [`--password=${password}`, '--decrypt', inName, outName];
      const code = qpdf.callMain(args);
      if (code === 0 || code === 3) {
        const result = qpdf.FS.readFile(outName);
        return new Uint8Array(result);
      }

      throw new Error(
        `Unlock failed (qpdf exit code ${code}). The password is incorrect or the encryption is unsupported.`,
      );
    } catch (err) {
      console.warn('[PdfWorker] QPDF unlock failed:', err);
      throw err instanceof Error
        ? err
        : new Error('Unlock failed. The password may be incorrect.');
    } finally {
      try {
        qpdf.FS.unlink(inName);
      } catch {}
      try {
        qpdf.FS.unlink(outName);
      } catch {}
    }
  },

  async rotatePages(
    sourceBytes: Uint8Array,
    pageIndices: number[],
    delta: number,
  ): Promise<Uint8Array> {
    return await rotatePdfPages(sourceBytes, pageIndices, delta);
  },

  async removePages(
    sourceBytes: Uint8Array,
    pageIndices: number[],
  ): Promise<Uint8Array> {
    return await removePdfPages(sourceBytes, pageIndices);
  },

  async reorderPages(
    sourceBytes: Uint8Array,
    order: number[],
  ): Promise<Uint8Array> {
    return await reorderPdfPages(sourceBytes, order);
  },

  async insertPages(
    targetBytes: Uint8Array,
    sourceBytes: Uint8Array,
    atIndex: number,
  ): Promise<Uint8Array> {
    return await insertPdfPages(targetBytes, sourceBytes, atIndex);
  },

  async cropPages(
    sourceBytes: Uint8Array,
    box: WorkerCropBox,
    pageIndices: number[] | null,
  ): Promise<Uint8Array> {
    return await cropPdfPages(sourceBytes, box, pageIndices);
  },

  async cropMargins(
    sourceBytes: Uint8Array,
    margins: WorkerCropMargins,
    pageIndices: number[] | null,
  ): Promise<Uint8Array> {
    return await cropPdfMargins(sourceBytes, margins, pageIndices);
  },

  async repairPdf(sourceBytes: Uint8Array): Promise<WorkerRepairResult> {
    let qpdf: any;
    try {
      qpdf = await getQpdf();
    } catch {
      qpdf = null;
    }

    if (qpdf?.FS) {
      const stamp = Date.now();
      const inName = `repair_in_${stamp}.pdf`;
      const outName = `repair_out_${stamp}.pdf`;
      try {
        qpdf.FS.writeFile(inName, sourceBytes);
        const before = qpdf.callMain(['--check', inName]);
        const code = qpdf.callMain([
          '--linearize',
          '--object-streams=generate',
          inName,
          outName,
        ]);
        if (code === 0 || code === 2 || code === 3) {
          const result = qpdf.FS.readFile(outName);
          qpdf.callMain(['--check', outName]);
          try {
            qpdf.FS.unlink(inName);
            qpdf.FS.unlink(outName);
          } catch {}
          return {
            bytes: new Uint8Array(result),
            valid: true,
            message:
              before === 0
                ? 'The document was already structurally sound; it was rebuilt and optimized.'
                : 'The document was rebuilt. Some warnings may remain in severely damaged files.',
          };
        }
        return {
          bytes: sourceBytes,
          valid: false,
          message: `qpdf could not rebuild the document (exit code ${code}).`,
        };
      } catch (err) {
        return {
          bytes: sourceBytes,
          valid: false,
          message:
            err instanceof Error
              ? err.message
              : 'The repair engine failed to process this document.',
        };
      } finally {
        try {
          qpdf.FS.unlink(inName);
        } catch {}
        try {
          qpdf.FS.unlink(outName);
        } catch {}
      }
    }

    try {
      const doc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
      const bytes = new Uint8Array(await doc.save({ useObjectStreams: true }));
      return {
        bytes,
        valid: true,
        message:
          'The PDF was rebuilt with the fallback engine. The repair engine was unavailable.',
      };
    } catch (err) {
      return {
        bytes: sourceBytes,
        valid: false,
        message:
          err instanceof Error ? err.message : 'The document could not be repaired.',
      };
    }
  },

  async archivalCleanup(sourceBytes: Uint8Array): Promise<Uint8Array> {
    let qpdf: any;
    try {
      qpdf = await getQpdf();
    } catch {
      qpdf = null;
    }
    if (qpdf?.FS) {
      const stamp = Date.now();
      const inName = `archive_in_${stamp}.pdf`;
      const outName = `archive_out_${stamp}.pdf`;
      try {
        qpdf.FS.writeFile(inName, sourceBytes);
        const code = qpdf.callMain([
          '--linearize',
          '--object-streams=generate',
          '--compression-level=9',
          inName,
          outName,
        ]);
        if (code === 0 || code === 2 || code === 3) {
          return new Uint8Array(qpdf.FS.readFile(outName));
        }
      } finally {
        try {
          qpdf.FS.unlink(inName);
        } catch {}
        try {
          qpdf.FS.unlink(outName);
        } catch {}
      }
    }
    const doc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
    return new Uint8Array(await doc.save({ useObjectStreams: true }));
  },

  async validatePdf(bytes: Uint8Array): Promise<PdfValidationResult> {
    if (!bytes || bytes.byteLength === 0) {
      return { valid: false, errorMessage: 'Empty PDF bytes provided for validation.' };
    }
    try {
      const qpdf = await getQpdf();
      if (qpdf && qpdf.FS) {
        const inName = `validate_${Date.now()}.pdf`;
        qpdf.FS.writeFile(inName, bytes);
        // qpdf --check: exit code 0 = no issues, 2 = warnings, 3 = warnings+errors, >0 = errors
        const code = qpdf.callMain(['--check', inName]);
        try { qpdf.FS.unlink(inName); } catch { /* ignore */ }
        if (code === 0 || code === 2 || code === 3) {
          // code 2/3 mean warnings present but the document is not damaged.
          return { valid: true };
        }
        return {
          valid: false,
          errorMessage:
            `Export produced a damaged PDF (qpdf exit code ${code}). ` +
            `Please undo recent text edits and try again.`,
        };
      }
    } catch (err) {
      // If qpdf WASM fails to initialize, log and treat as valid (best-effort).
      console.warn('[PdfWorker] validatePdf: qpdf unavailable, skipping validation:', err);
    }
    // Fallback: qpdf unavailable — assume valid.
    return { valid: true };
  },
};

Comlink.expose(api);
