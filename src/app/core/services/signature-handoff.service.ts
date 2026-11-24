import { Injectable, signal } from '@angular/core';

export interface PendingSignature {
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
}

const STORAGE_KEY = 'ipdfeditor.pending-signature';

/**
 * Carries a signature created in the standalone Signature tool into the PDF
 * editor without re-uploading it. SessionStorage keeps the handoff alive across
 * a route navigation (and a refresh) but never persists it beyond the tab.
 */
@Injectable({ providedIn: 'root' })
export class SignatureHandoffService {
  private readonly pendingState = signal<PendingSignature | null>(
    this.readFromSession(),
  );

  readonly pending = this.pendingState.asReadonly();

  peek(): PendingSignature | null {
    return this.pendingState();
  }

  set(signature: PendingSignature): void {
    this.pendingState.set(signature);
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(signature));
    } catch {
      /* storage may be unavailable in private mode */
    }
  }

  take(): PendingSignature | null {
    const signature = this.pendingState();
    this.clear();
    return signature;
  }

  clear(): void {
    this.pendingState.set(null);
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }

  private readFromSession(): PendingSignature | null {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<PendingSignature>;
      if (
        parsed &&
        typeof parsed.dataUrl === 'string' &&
        typeof parsed.width === 'number' &&
        typeof parsed.height === 'number' &&
        parsed.width > 0 &&
        parsed.height > 0
      ) {
        return {
          dataUrl: parsed.dataUrl,
          width: parsed.width,
          height: parsed.height,
        };
      }
      return null;
    } catch {
      return null;
    }
  }
}
