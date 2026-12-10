import {
  Component,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
} from 'pdf-lib';
import { LoadedFile } from '../../core/models/file.models';
import { PdfToolUtilsService } from '../../core/services/pdf/pdf-tool-utils.service';
import { ToastService } from '../../core/services/toast.service';
import { toolSeo } from '../../core/constants/tool-seo';
import { ToolShellComponent } from '../../shared/components/tool-shell/tool-shell.component';
import {
  PdfPagePreviewComponent,
  PreviewCanvasClick,
  PreviewFrameInfo,
  PreviewOverlayPainter,
} from '../../shared/components/pdf-page-preview/pdf-page-preview.component';

type FormFieldKind = 'text' | 'checkbox' | 'radio' | 'dropdown' | 'option-list' | 'other';

interface FormFieldView {
  readonly name: string;
  readonly kind: FormFieldKind;
  readonly options: readonly string[];
  readonly multiselect: boolean;
  value: string;
  selectedValues: readonly string[];
}

interface ExistingWidgetBox {
  readonly name: string;
  readonly pageNumber: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

@Component({
  selector: 'app-pdf-forms',
  standalone: true,
  imports: [ToolShellComponent, PdfPagePreviewComponent],
  template: `
    <app-tool-shell
      [config]="config"
      [file]="file()"
      accent="edit"
      accentLabel="Edit Suite"
      landingTitle="Fill, create or flatten PDF forms"
      landingSubtitle="Read existing AcroForm fields, fill them locally, add simple text or checkbox fields, and optionally flatten the result."
      [features]="[
        { icon: 'fa-solid fa-square-check', text: 'Fill fields' },
        { icon: 'fa-solid fa-plus', text: 'Add fields' },
        { icon: 'fa-solid fa-layer-group', text: 'Flatten output' }
      ]"
      (filesLoaded)="onFileLoaded($event)"
      (clearFile)="clearFile()"
    >
      <div toolForm class="pf-preview-workspace" [class.pf-preview-workspace--with-preview]="showPreview()">
        <div class="pf-tool-form">
          <div class="pf-preview-toggle-bar">
            <div class="pf-preview-toggle-bar__copy">
              <strong>Live form preview</strong>
              <span>Inspect fields and click on the page to set coordinates</span>
            </div>
            <button
              type="button"
              class="pf-btn pf-btn--sm"
              [class.pf-btn--primary]="showPreview()"
              [class.pf-btn--outline]="!showPreview()"
              [attr.aria-pressed]="showPreview()"
              (click)="togglePreview()"
            >
              <i class="fa-solid" [class.fa-eye]="showPreview()" [class.fa-eye-slash]="!showPreview()"></i>
              <span>{{ showPreview() ? 'Preview On' : 'Show Preview' }}</span>
            </button>
          </div>

          <div class="pf-tool-note">
            <i class="fa-solid fa-circle-info"></i>
            <span>
              Standard AcroForm fields are supported. XFA forms and some malformed fields cannot be
              read or filled by the local engine.
            </span>
          </div>

          @if (fields().length) {
            <h3 class="form-section-title">Existing fields ({{ fields().length }})</h3>
            <div class="form-field-list">
              @for (field of fields(); track field.name; let index = $index) {
                <div class="form-field">
                  <div class="form-field__meta">
                    <strong>{{ field.name }}</strong>
                    <span>{{ field.kind }}</span>
                  </div>

                  @if (field.kind === 'checkbox') {
                    <label class="form-check">
                      <input
                        type="checkbox"
                        [checked]="field.value === 'true'"
                        (change)="setFieldValue(index, $any($event.target).checked ? 'true' : 'false')"
                      />
                      Checked
                    </label>
                  } @else if (field.kind === 'radio' || field.kind === 'dropdown' || field.kind === 'option-list') {
                    @if (field.multiselect) {
                      <div class="form-multi-options">
                        @for (option of field.options; track option) {
                          <label class="form-check">
                            <input
                              type="checkbox"
                              [checked]="field.selectedValues.includes(option)"
                              (change)="toggleMultiOption(index, option, $any($event.target).checked)"
                            />
                            {{ option }}
                          </label>
                        }
                      </div>
                    } @else {
                      <select [value]="field.value" (change)="setFieldValue(index, $any($event.target).value)">
                        <option value="">— none —</option>
                        @for (option of field.options; track option) {
                          <option [value]="option">{{ option }}</option>
                        }
                      </select>
                    }
                  } @else if (field.kind === 'text') {
                    <input
                      type="text"
                      [value]="field.value"
                      (input)="setFieldValue(index, $any($event.target).value)"
                    />
                  } @else {
                    <span class="pf-tool-note">Unsupported field type; it will be left unchanged.</span>
                  }
                </div>
              }
            </div>
          } @else {
            <div class="pf-tool-note">
              <i class="fa-solid fa-circle-info"></i>
              <span>No AcroForm fields were detected. You can still add new fields below.</span>
            </div>
          }

          <h3 class="form-section-title">Add a field</h3>
          <div class="pf-tool-grid">
            <label class="pf-tool-field">
              <span>Field name</span>
              <input type="text" [value]="newName()" (input)="newName.set($any($event.target).value)" placeholder="customer_name" />
            </label>
            <label class="pf-tool-field">
              <span>Type</span>
              <select [value]="newKind()" (change)="newKind.set($any($event.target).value)">
                <option value="text">Text field</option>
                <option value="checkbox">Checkbox</option>
              </select>
            </label>
            <label class="pf-tool-field">
              <span>Page (1-based)</span>
              <input type="number" min="1" [value]="newPage()" (input)="setTargetPage(+$any($event.target).value || 1)" />
            </label>
            <label class="pf-tool-field">
              <span>X (pt)</span>
              <input type="number" min="0" [value]="newX()" (input)="newX.set(Math.max(0, +$any($event.target).value || 0))" />
            </label>
            <label class="pf-tool-field">
              <span>Y (pt from bottom)</span>
              <input type="number" min="0" [value]="newY()" (input)="newY.set(Math.max(0, +$any($event.target).value || 0))" />
            </label>
            <label class="pf-tool-field">
              <span>Width (pt)</span>
              <input type="number" min="10" [value]="newWidth()" (input)="newWidth.set(Math.max(10, +$any($event.target).value || 10))" />
            </label>
            <label class="pf-tool-field">
              <span>Height (pt)</span>
              <input type="number" min="10" [value]="newHeight()" (input)="newHeight.set(Math.max(10, +$any($event.target).value || 10))" />
            </label>
          </div>

          <div class="pf-tool-checks">
            <label><input type="checkbox" [checked]="flatten()" (change)="flatten.set(!flatten())" /> Flatten fields after saving</label>
          </div>
        </div>

        <app-pdf-page-preview
          [file]="file()"
          [pageSizes]="pageSizes()"
          [showPreview]="showPreview()"
          [currentPage]="previewPage()"
          (currentPageChange)="onPreviewPageChange($event)"
          title="Form Layout Preview"
          [included]="true"
          [includedLabel]="fields().length ? fields().length + ' field(s)' : 'Ready'"
          [interactive]="true"
          [statusText]="previewHintText()"
          [overlayPainter]="overlayPainter()"
          (canvasClick)="onPreviewClick($event)"
        ></app-pdf-page-preview>
      </div>

      <div toolActions>
        <button type="button" class="pf-btn pf-btn--primary" [disabled]="busy()" (click)="save()">
          @if (busy()) {
            <i class="fa-solid fa-spinner fa-spin"></i>
            <span>Saving…</span>
          } @else {
            <i class="fa-solid fa-square-check"></i>
            <span>Save form</span>
          }
        </button>
      </div>
    </app-tool-shell>
  `,
  styles: [
    `
      :host {
        display: block;
      }

      .form-section-title {
        margin: 0;
        font-size: 0.92rem;
      }

      .form-field-list {
        display: grid;
        gap: 10px;
      }

      .form-field {
        display: grid;
        gap: 8px;
        padding: 12px;
        border: 1px solid var(--pf-outline-variant);
        border-radius: var(--pf-radius);
      }

      .form-field__meta {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 10px;

        span {
          color: var(--pf-on-surface-variant);
          font-size: 0.72rem;
          text-transform: uppercase;
          letter-spacing: 0.06em;
        }
      }

      .form-field input[type='text'],
      .form-field select {
        width: 100%;
        min-height: 36px;
        padding: 7px 9px;
        border: 1px solid var(--pf-outline-variant);
        border-radius: var(--pf-radius);
        background: var(--pf-surface-container-lowest);
        color: var(--pf-on-surface);
        font: inherit;
      }

      .form-check {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: 0.85rem;
      }

      .form-multi-options {
        display: flex;
        flex-wrap: wrap;
        gap: 8px 16px;
      }
    `,
  ],
})
export class PdfFormsComponent {
  private readonly utils = inject(PdfToolUtilsService);
  private readonly toasts = inject(ToastService);

  readonly config = toolSeo('forms');
  readonly file = signal<LoadedFile | null>(null);
  readonly pageCount = signal(0);
  readonly pageSizes = signal<readonly { width: number; height: number }[]>([]);
  readonly fields = signal<FormFieldView[]>([]);
  readonly widgetBoxes = signal<readonly ExistingWidgetBox[]>([]);
  readonly flatten = signal(false);
  readonly busy = signal(false);
  readonly newName = signal('');
  readonly newKind = signal<'text' | 'checkbox'>('text');
  readonly newPage = signal(1);
  readonly newX = signal(40);
  readonly newY = signal(40);
  readonly newWidth = signal(160);
  readonly newHeight = signal(24);

  readonly showPreview = signal(true);
  readonly previewPage = signal(1);
  readonly preview = viewChild(PdfPagePreviewComponent);

  private fileToken = 0;

  protected readonly Math = Math;

  readonly previewHintText = computed(() => {
    const name = this.newName().trim();
    const dims =
      this.newKind() === 'checkbox'
        ? `${this.newHeight()}×${this.newHeight()}pt`
        : `${this.newWidth()}×${this.newHeight()}pt`;
    return name
      ? `New "${name}" (${dims}) on page ${this.newPage()} — click preview to reposition`
      : 'Click anywhere on the page to set X/Y coordinates for a new field';
  });

  readonly overlayPainter = computed<PreviewOverlayPainter>(() => {
    const widgets = this.widgetBoxes();
    const valuesByName = new Map(this.fields().map((f) => [f.name, f]));
    const targetPage = this.newPage();
    const x = this.newX();
    const y = this.newY();
    const kind = this.newKind();
    const width = kind === 'checkbox' ? this.newHeight() : this.newWidth();
    const height = this.newHeight();
    const name = this.newName().trim();

    return (ctx: CanvasRenderingContext2D, frame: PreviewFrameInfo) => {
      ctx.scale(frame.scaleX, frame.scaleY);

      // Draw existing widgets detected on this page
      for (const box of widgets) {
        if (box.pageNumber !== frame.pageNumber) continue;
        const topY = frame.pageHeight - box.y - box.height;
        ctx.save();
        ctx.fillStyle = 'rgba(13, 148, 136, 0.1)';
        ctx.strokeStyle = 'rgba(13, 148, 136, 0.75)';
        ctx.lineWidth = 1.25;
        ctx.fillRect(box.x, topY, box.width, box.height);
        ctx.strokeRect(box.x, topY, box.width, box.height);

        const view = valuesByName.get(box.name);
        if (view && view.kind === 'checkbox' && view.value === 'true') {
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(box.x + box.width * 0.2, topY + box.height * 0.55);
          ctx.lineTo(box.x + box.width * 0.45, topY + box.height * 0.8);
          ctx.lineTo(box.x + box.width * 0.82, topY + box.height * 0.22);
          ctx.stroke();
        } else if (view && view.value && view.kind !== 'checkbox') {
          const textSize = Math.max(8, Math.min(13, box.height * 0.6));
          ctx.font = `${textSize}px Helvetica, Arial, sans-serif`;
          ctx.fillStyle = '#0f172a';
          ctx.textBaseline = 'middle';
          ctx.fillText(view.value, box.x + 4, topY + box.height / 2, Math.max(10, box.width - 8));
        }
        ctx.restore();
      }

      // Draw placement blueprint for new field when viewing target page
      const clampedTarget = Math.min(Math.max(1, targetPage), Math.max(1, this.pageCount()));
      if (clampedTarget === frame.pageNumber) {
        const topY = frame.pageHeight - y - height;
        ctx.save();
        ctx.fillStyle = name ? 'rgba(37, 99, 235, 0.16)' : 'rgba(37, 99, 235, 0.08)';
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 1.75;
        ctx.setLineDash([5, 3]);
        ctx.fillRect(x, topY, width, height);
        ctx.strokeRect(x, topY, width, height);

        const label = name || (kind === 'checkbox' ? 'New checkbox' : 'New text field');
        ctx.setLineDash([]);
        ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
        const padX = 5;
        const labelW = ctx.measureText(label).width + padX * 2;
        const tagY = topY >= 16 ? topY - 15 : topY + height + 3;
        ctx.fillStyle = '#2563eb';
        ctx.fillRect(x, tagY, labelW, 14);
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + padX, tagY + 7);
        ctx.restore();
      }
    };
  });

  async onFileLoaded(files: LoadedFile[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    const token = ++this.fileToken;
    try {
      const doc = await this.utils.load(file.data);
      if (token !== this.fileToken) return;
      const sizes = doc.getPages().map((page) => page.getSize());
      this.pageCount.set(doc.getPageCount());
      this.pageSizes.set(sizes);
      this.fields.set(this.readFields(doc));
      this.widgetBoxes.set(this.readWidgetBoxes(doc));
      this.newPage.set(1);
      this.previewPage.set(1);
      this.file.set(file);
    } catch (err) {
      if (token !== this.fileToken) return;
      this.toasts.error(err instanceof Error ? err.message : 'Could not open the PDF.');
    }
  }

  clearFile(): void {
    this.fileToken++;
    this.file.set(null);
    this.pageCount.set(0);
    this.pageSizes.set([]);
    this.fields.set([]);
    this.widgetBoxes.set([]);
    this.newPage.set(1);
    this.previewPage.set(1);
  }

  togglePreview(): void {
    this.showPreview.update((v) => !v);
  }

  setTargetPage(page: number): void {
    const clamped = Math.min(Math.max(1, page), Math.max(1, this.pageCount()));
    this.newPage.set(clamped);
    this.previewPage.set(clamped);
  }

  onPreviewPageChange(page: number): void {
    this.previewPage.set(page);
    this.newPage.set(page);
  }

  onPreviewClick(event: PreviewCanvasClick): void {
    const boxH = this.newHeight();
    const x = Math.round(Math.max(0, Math.min(event.pageWidth - 10, event.xPt)));
    const y = Math.round(
      Math.max(0, Math.min(event.pageHeight - boxH, event.yPt - boxH / 2)),
    );
    this.newPage.set(event.pageNumber);
    this.newX.set(x);
    this.newY.set(y);
  }

  setFieldValue(index: number, value: string): void {
    this.fields.update((list) =>
      list.map((field, fieldIndex) =>
        fieldIndex === index ? { ...field, value } : field,
      ),
    );
  }

  toggleMultiOption(index: number, option: string, checked: boolean): void {
    this.fields.update((list) =>
      list.map((field, fieldIndex) => {
        if (fieldIndex !== index) return field;
        const set = new Set(field.selectedValues);
        if (checked) set.add(option);
        else set.delete(option);
        return {
          ...field,
          selectedValues: field.options.filter((item) => set.has(item)),
        };
      }),
    );
  }

  async save(): Promise<void> {
    const file = this.file();
    if (!file) return;
    const requestedName = this.newName().trim();
    if (requestedName && this.fields().some((f) => f.name === requestedName)) {
      this.toasts.warning(`A form field named "${requestedName}" already exists.`);
      return;
    }

    this.busy.set(true);
    try {
      const doc = await this.utils.load(file.data);
      const form = doc.getForm();
      const existingNames = new Set(form.getFields().map((field) => field.getName()));
      if (requestedName && existingNames.has(requestedName)) {
        this.toasts.warning(`A form field named "${requestedName}" already exists.`);
        return;
      }

      const byName = new Map(this.fields().map((field) => [field.name, field]));

      for (const field of form.getFields()) {
        const view = byName.get(field.getName());
        if (!view) continue;
        if (field instanceof PDFTextField) {
          field.setText(view.value);
        } else if (field instanceof PDFCheckBox) {
          if (view.value === 'true') field.check();
          else field.uncheck();
        } else if (field instanceof PDFRadioGroup) {
          if (view.value) field.select(view.value);
          else field.clear();
        } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
          if (view.multiselect) {
            if (view.selectedValues.length > 0) field.select([...view.selectedValues]);
            else field.clear();
          } else {
            if (view.value) field.select(view.value);
            else field.clear();
          }
        }
      }

      if (requestedName) {
        const pageIndex = Math.min(
          Math.max(0, this.newPage() - 1),
          doc.getPageCount() - 1,
        );
        const page = doc.getPage(pageIndex);
        if (this.newKind() === 'checkbox') {
          const checkbox = form.createCheckBox(requestedName);
          checkbox.addToPage(page, {
            x: this.newX(),
            y: this.newY(),
            width: this.newHeight(),
            height: this.newHeight(),
            borderWidth: 1,
          });
        } else {
          const text = form.createTextField(requestedName);
          text.addToPage(page, {
            x: this.newX(),
            y: this.newY(),
            width: this.newWidth(),
            height: this.newHeight(),
            borderWidth: 1,
          });
        }
      }

      if (this.flatten()) {
        form.flatten();
      }

      const bytes = await doc.save({ useObjectStreams: true });
      this.busy.set(false);
      if (
        await this.utils.confirmAndDownload(
          new Uint8Array(bytes),
          `${this.utils.parseFilename(file.name)}-form.pdf`,
        )
      ) {
        this.toasts.success('Form saved.');
      }
    } catch (err) {
      this.toasts.error(err instanceof Error ? err.message : 'Could not save the form.');
    } finally {
      this.busy.set(false);
    }
  }

  private readWidgetBoxes(doc: PDFDocument): ExistingWidgetBox[] {
    const pageIndexByRef = new Map<unknown, number>();
    doc.getPages().forEach((page, index) => {
      pageIndexByRef.set(page.ref, index + 1);
    });
    const boxes: ExistingWidgetBox[] = [];
    for (const field of doc.getForm().getFields()) {
      const name = field.getName();
      for (const widget of field.acroField.getWidgets()) {
        const rect = widget.getRectangle();
        const pageRef = widget.P();
        const pageNumber = (pageRef ? pageIndexByRef.get(pageRef) : undefined) ?? 1;
        boxes.push({
          name,
          pageNumber,
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        });
      }
    }
    return boxes;
  }

  private readFields(doc: PDFDocument): FormFieldView[] {
    const form = doc.getForm();
    return form.getFields().map((field) => {
      const name = field.getName();
      if (field instanceof PDFTextField) {
        return {
          name,
          kind: 'text' as const,
          options: [],
          multiselect: false,
          value: field.getText() ?? '',
          selectedValues: [],
        };
      }
      if (field instanceof PDFCheckBox) {
        return {
          name,
          kind: 'checkbox' as const,
          options: [],
          multiselect: false,
          value: field.isChecked() ? 'true' : 'false',
          selectedValues: [],
        };
      }
      if (field instanceof PDFRadioGroup) {
        return {
          name,
          kind: 'radio' as const,
          options: field.getOptions(),
          multiselect: false,
          value: field.getSelected() ?? '',
          selectedValues: [],
        };
      }
      if (field instanceof PDFDropdown) {
        const selected = field.getSelected();
        return {
          name,
          kind: 'dropdown' as const,
          options: field.getOptions(),
          multiselect: field.isMultiselect(),
          value: selected?.[0] ?? '',
          selectedValues: selected ?? [],
        };
      }
      if (field instanceof PDFOptionList) {
        const selected = field.getSelected();
        return {
          name,
          kind: 'option-list' as const,
          options: field.getOptions(),
          multiselect: field.isMultiselect(),
          value: selected?.[0] ?? '',
          selectedValues: selected ?? [],
        };
      }
      return {
        name,
        kind: 'other' as const,
        options: [],
        multiselect: false,
        value: '',
        selectedValues: [],
      };
    });
  }
}
