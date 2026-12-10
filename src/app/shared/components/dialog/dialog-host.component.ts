import {
  Component,
  ElementRef,
  HostListener,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { NgClass } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DialogService } from '../../../core/services/dialog.service';

@Component({
  selector: 'app-dialog-host',
  standalone: true,
  imports: [NgClass, FormsModule],
  templateUrl: './dialog-host.component.html',
  styleUrl: './dialog-host.component.scss',
})
export class DialogHostComponent {
  private readonly dialogs = inject(DialogService);
  readonly active = this.dialogs.active;
  readonly inputEl = viewChild<ElementRef<HTMLInputElement>>('inputEl');
  readonly confirmBtn = viewChild<ElementRef<HTMLButtonElement>>('confirmBtn');

  readonly inputType = signal<'text' | 'password'>('text');
  private previousFocused: HTMLElement | null = null;
  private lastOpenedId: number | null = null;

  constructor() {
    effect(() => {
      const current = this.active();
      if (current && current.id !== this.lastOpenedId) {
        this.lastOpenedId = current.id;
        this.previousFocused =
          typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        queueMicrotask(() => {
          const input = this.inputEl()?.nativeElement;
          if (input) {
            input.focus();
            if (current.input === 'text' && input.value) {
              const dot = input.value.lastIndexOf('.');
              input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
            }
            return;
          }
          this.confirmBtn()?.nativeElement.focus();
        });
      } else if (!current && this.lastOpenedId !== null) {
        this.lastOpenedId = null;
        const target = this.previousFocused;
        this.previousFocused = null;
        target?.focus?.();
      }
    });
  }

  get hasDialog(): boolean {
    return this.active() !== null;
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    if (!this.hasDialog) return;
    event.preventDefault();
    this.cancel();
  }

  onInput(value: string): void {
    this.dialogs.setValue(value);
  }

  confirm(): void {
    this.dialogs.close(true);
  }

  cancel(): void {
    this.dialogs.close(false);
  }

  secondary(): void {
    this.dialogs.closeSecondary();
  }
}
