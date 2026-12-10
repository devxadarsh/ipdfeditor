import { Injectable, OnDestroy } from '@angular/core';
import * as Comlink from 'comlink';
import type {
  PdfWorkerApi,
  PdfValidationResult,
  WorkerCropBox,
  WorkerCropMargins,
  WorkerFileInfo,
  WorkerPermissions,
  WorkerRepairResult,
} from '../../../workers/pdf.worker';

export type {
  PdfValidationResult,
  WorkerCropBox,
  WorkerCropMargins,
  WorkerRepairResult,
};

@Injectable({ providedIn: 'root' })
export class PdfWorkerService implements OnDestroy {
  private worker: Worker | null = null;
  private api: Comlink.Remote<PdfWorkerApi> | null = null;

  private getApi(): Comlink.Remote<PdfWorkerApi> {
    if (!this.api) {
      try {
        this.worker = new Worker(
          new URL('../../../workers/pdf.worker', import.meta.url),
          { type: 'module' },
        );
        this.api = Comlink.wrap<PdfWorkerApi>(this.worker);
      } catch (err) {
        console.warn('[PdfWorkerService] Failed to initialize Web Worker:', err);
        throw err;
      }
    }
    return this.api;
  }

  async mergePdfs(files: WorkerFileInfo[]): Promise<Uint8Array> {
    const api = this.getApi();
    return await api.mergePdfs(files);
  }

  async splitPdf(sourceBytes: Uint8Array, ranges: number[][]): Promise<Uint8Array[]> {
    const api = this.getApi();
    return await api.splitPdf(sourceBytes, ranges);
  }

  async compressPdf(
    sourceBytes: Uint8Array,
    level: 'recommended' | 'strong' | 'extreme',
  ): Promise<Uint8Array> {
    const api = this.getApi();
    return await api.compressPdf(sourceBytes, level);
  }

  async protectPdf(
    sourceBytes: Uint8Array,
    userPassword: string,
    ownerPassword?: string,
    permissions?: WorkerPermissions,
  ): Promise<Uint8Array> {
    const api = this.getApi();
    return await api.protectPdf(sourceBytes, userPassword, ownerPassword, permissions);
  }

  async unlockPdf(sourceBytes: Uint8Array, password: string): Promise<Uint8Array> {
    const api = this.getApi();
    return await api.unlockPdf(sourceBytes, password);
  }

  async validatePdf(bytes: Uint8Array): Promise<PdfValidationResult> {
    const api = this.getApi();
    return await api.validatePdf(bytes);
  }

  async rotatePages(
    sourceBytes: Uint8Array,
    pageIndices: number[],
    delta: number,
  ): Promise<Uint8Array> {
    const api = this.getApi();
    return await api.rotatePages(sourceBytes, pageIndices, delta);
  }

  async removePages(
    sourceBytes: Uint8Array,
    pageIndices: number[],
  ): Promise<Uint8Array> {
    const api = this.getApi();
    return await api.removePages(sourceBytes, pageIndices);
  }

  async reorderPages(
    sourceBytes: Uint8Array,
    order: number[],
  ): Promise<Uint8Array> {
    const api = this.getApi();
    return await api.reorderPages(sourceBytes, order);
  }

  async insertPages(
    targetBytes: Uint8Array,
    sourceBytes: Uint8Array,
    atIndex: number,
  ): Promise<Uint8Array> {
    const api = this.getApi();
    return await api.insertPages(targetBytes, sourceBytes, atIndex);
  }

  async cropPages(
    sourceBytes: Uint8Array,
    box: WorkerCropBox,
    pageIndices: number[] | null,
  ): Promise<Uint8Array> {
    const api = this.getApi();
    return await api.cropPages(sourceBytes, box, pageIndices);
  }

  async cropMargins(
    sourceBytes: Uint8Array,
    margins: WorkerCropMargins,
    pageIndices: number[] | null,
  ): Promise<Uint8Array> {
    const api = this.getApi();
    return await api.cropMargins(sourceBytes, margins, pageIndices);
  }

  async repairPdf(sourceBytes: Uint8Array): Promise<WorkerRepairResult> {
    const api = this.getApi();
    return await api.repairPdf(sourceBytes);
  }

  async archivalCleanup(sourceBytes: Uint8Array): Promise<Uint8Array> {
    const api = this.getApi();
    return await api.archivalCleanup(sourceBytes);
  }

  ngOnDestroy(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
      this.api = null;
    }
  }
}
