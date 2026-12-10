import { Injectable, signal } from '@angular/core';

export interface DialogMetaItem {
  readonly label: string;
  readonly value: string;
}

export interface DialogConfig {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly secondaryLabel?: string;
  readonly confirmIcon?: string;
  readonly destructive?: boolean;
  readonly input?: 'none' | 'password' | 'text';
  readonly inputLabel?: string;
  readonly inputPlaceholder?: string;
  readonly initialValue?: string;
  readonly metaItems?: ReadonlyArray<DialogMetaItem>;
  readonly privacyNote?: string;
}

export interface DialogResult {
  readonly confirmed: boolean;
  readonly secondary?: boolean;
  readonly value?: string;
}

interface ActiveDialog extends DialogConfig {
  readonly id: number;
  resolve: (r: DialogResult) => void;
  value: string;
}

@Injectable({ providedIn: 'root' })
export class DialogService {
  private seq = 0;
  private readonly _active = signal<ActiveDialog | null>(null);
  readonly active = this._active.asReadonly();

  confirm(config: DialogConfig): Promise<DialogResult> {
    const previous = this._active();
    if (previous) {
      previous.resolve({ confirmed: false, value: previous.value });
    }
    return new Promise<DialogResult>((resolve) => {
      const id = ++this.seq;
      this._active.set({
        ...config,
        id,
        resolve,
        value: config.initialValue ?? '',
        confirmLabel: config.confirmLabel ?? 'Confirm',
        cancelLabel: config.cancelLabel ?? 'Cancel',
        input: config.input ?? 'none',
      });
    });
  }

  setValue(value: string): void {
    const cur = this._active();
    if (cur) {
      this._active.set({ ...cur, value });
    }
  }

  close(confirmed: boolean): void {
    const cur = this._active();
    if (!cur) {
      return;
    }
    cur.resolve({ confirmed, value: cur.value });
    this._active.set(null);
  }

  closeSecondary(): void {
    const cur = this._active();
    if (!cur) {
      return;
    }
    cur.resolve({ confirmed: false, secondary: true, value: cur.value });
    this._active.set(null);
  }
}
