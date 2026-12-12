import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import {
  hexToRgba,
  rgbaToHex,
} from '../../../../core/utilities/native-text-style.util';
import type {
  NativeTextAlign,
  NativeTextStyle,
  NativeTextTargetView,
} from '../../models/native-text-edit.model';

/**
 * Compact two-row mobile quick-properties bar rendered inside the editor's
 * mobile tool-controls panel when the native "Edit PDF Text" (`content-edit`)
 * tool is active.
 */
@Component({
  selector: 'app-mobile-native-text-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './mobile-native-text-bar.component.html',
  styleUrl: './mobile-native-text-bar.component.scss',
})
export class MobileNativeTextBarComponent {
  readonly nativeTarget = input<NativeTextTargetView | null>(null);
  readonly busy = input<boolean>(false);

  readonly styleChange = output<Partial<NativeTextStyle>>();
  readonly alignChange = output<NativeTextAlign>();
  readonly openFullOptions = output<void>();

  readonly fontSizePresets: ReadonlyArray<number> = [10, 12, 14, 16, 18, 24, 32];
  readonly colorSwatches: ReadonlyArray<string> = [
    '#111827',
    '#dc2626',
    '#2563eb',
    '#16a34a',
    '#d97706',
    '#7c3aed',
    '#ffffff',
  ];

  readonly currentColorHex = computed(() => {
    const nt = this.nativeTarget();
    return nt ? rgbaToHex(nt.style.color) : '#111827';
  });

  readonly controlsDisabled = computed(() => this.busy() || !this.nativeTarget());

  toggleFlag(key: 'bold' | 'italic' | 'underline' | 'strikethrough'): void {
    const nt = this.nativeTarget();
    if (!nt || this.busy()) {
      return;
    }
    this.styleChange.emit({ [key]: !nt.style[key] });
  }

  setFontSize(size: number): void {
    if (!this.nativeTarget() || this.busy()) {
      return;
    }
    this.styleChange.emit({ fontSize: size });
  }

  setColor(hex: string): void {
    const nt = this.nativeTarget();
    if (!nt || this.busy()) {
      return;
    }
    this.styleChange.emit({ color: hexToRgba(hex, nt.style.color.a) });
  }

  setAlign(align: NativeTextAlign): void {
    const nt = this.nativeTarget();
    if (!nt || this.busy() || !nt.canAlign) {
      return;
    }
    this.alignChange.emit(align);
  }
}
