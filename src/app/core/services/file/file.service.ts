import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ToastService } from '../../services/toast.service';
import {
  validateRawDocumentFile,
  verifyImageFile,
  verifyPdfMagic,
} from '../../utilities/file.util';
import { LoadedFile } from '../../models/file.models';
import { DownloadService } from '../download/download.service';
import { DocumentStorageService } from '../storage/document-storage.service';
import { RecentFilesService } from '../storage/recent-files.service';

@Injectable({ providedIn: 'root' })
export class FileService {
  private readonly toasts = inject(ToastService);
  private readonly router = inject(Router);
  private readonly downloader = inject(DownloadService);
  private readonly storage = inject(DocumentStorageService);
  private readonly recentFiles = inject(RecentFilesService);

  readonly currentFiles = signal<LoadedFile[]>([]);

  pickFile(multiple = false): Promise<File[]> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/pdf,.pdf';
      input.multiple = multiple;
      input.addEventListener('change', () => {
        const files = input.files ? Array.from(input.files) : [];
        resolve(files);
      });
      input.addEventListener('cancel', () => resolve([]));
      input.click();
    });
  }

  async loadFiles(files: ReadonlyArray<File>): Promise<LoadedFile[]> {
    const loaded: LoadedFile[] = [];
    for (const file of files) {
      try {
        const validated = await verifyPdfMagic(file);
        const data = await file.arrayBuffer();
        loaded.push({
          file: validated.file,
          name: validated.name,
          sizeBytes: validated.sizeBytes,
          data,
          loadedAt: Date.now(),
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'The file could not be read.';
        this.toasts.error(`${file.name}: ${message}`);
      }
    }
    if (loaded.length) {
      this.currentFiles.set(loaded);
      // Persist the first file so it survives a page reload if auto-save is enabled
      const autoSaveEnabled =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem('ipdfeditor.auto-save') !== 'false'
          : true;
      if (autoSaveEnabled) {
        void this.storage.saveDocument(loaded[0].name, loaded[0].data);
      }
      void this.recentFiles.addOrUpdate(
        loaded[0].name,
        loaded[0].data,
        loaded[0].sizeBytes,
      );
    }
    return loaded;
  }

  /**
   * Loads arbitrary document files for converters (DOCX/PPTX/XLSX/HTML).
   * No PDF magic-byte validation is applied.
   */
  async loadRaw(files: ReadonlyArray<File>): Promise<LoadedFile[]> {
    const loaded: LoadedFile[] = [];
    for (const file of files) {
      try {
        const validated = validateRawDocumentFile(file);
        const data = await file.arrayBuffer();
        loaded.push({
          file: validated.file,
          name: validated.name,
          sizeBytes: validated.sizeBytes,
          data,
          loadedAt: Date.now(),
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'The file could not be read.';
        this.toasts.error(`${file.name}: ${message}`);
      }
    }
    return loaded;
  }

  /**
   * Loads image files for tools that do not edit a PDF document.
   *
   * This deliberately bypasses PDF magic-byte validation and the recent /
   * auto-save stores so image tools never pollute the editor's document state.
   */
  async loadImages(files: ReadonlyArray<File>): Promise<LoadedFile[]> {
    const loaded: LoadedFile[] = [];
    for (const file of files) {
      try {
        await verifyImageFile(file);
        const data = await file.arrayBuffer();
        loaded.push({
          file,
          name: file.name,
          sizeBytes: file.size,
          data,
          loadedAt: Date.now(),
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'The image could not be read.';
        this.toasts.error(`${file.name}: ${message}`);
      }
    }
    return loaded;
  }

  /**
   * Attempt to restore the last-opened document from IndexedDB.
   * Returns `true` if a document was successfully restored.
   */
  async restoreLastDocument(): Promise<boolean> {
    const stored = await this.storage.loadDocument();
    if (!stored) {
      return false;
    }
    const blob = new Blob([stored.data], { type: 'application/pdf' });
    const file = new File([blob], stored.name, { type: 'application/pdf' });
    const loaded: LoadedFile = {
      file,
      name: stored.name,
      sizeBytes: stored.data.byteLength,
      data: stored.data,
      loadedAt: Date.now(),
      editorState: stored.editorState,
    };
    this.currentFiles.set([loaded]);
    return true;
  }

  setCurrent(files: ReadonlyArray<LoadedFile>): void {
    this.currentFiles.set([...files]);
  }

  /**
   * Replaces the open document's bytes in place without changing the signal
   * identity, so the editor does not reload the whole viewer. Native text
   * editing uses this and re-renders only the affected page.
   */
  patchCurrentData(
    data: ArrayBuffer,
    editorState?: LoadedFile['editorState'],
  ): void {
    const current = this.currentFiles();
    if (current.length === 0) {
      return;
    }
    const first = current[0] as {
      data: ArrayBuffer;
      sizeBytes: number;
      editorState?: LoadedFile['editorState'];
    };
    first.data = data;
    first.sizeBytes = data.byteLength;
    if (editorState !== undefined) {
      first.editorState = editorState;
    }
  }

  clearCurrent(): void {
    this.currentFiles.set([]);
    void this.storage.clearDocument();
  }

  async openInEditor(files: ReadonlyArray<File>): Promise<boolean> {
    const loaded = await this.loadFiles(files);
    if (loaded.length) {
      void this.router.navigate(['/edit-pdf']);
      return true;
    }
    return false;
  }

  download(data: Blob | File, filename: string): void {
    this.downloader.download(data, filename);
  }
}
