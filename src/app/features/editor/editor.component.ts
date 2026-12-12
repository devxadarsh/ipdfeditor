import {
  Component,
  signal,
  computed,
  effect,
  inject,
  viewChild,
  ElementRef,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  OnDestroy,
  HostListener,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgClass, KeyValuePipe } from '@angular/common';
import {
  NgxExtendedPdfViewerModule,
  PagesLoadedEvent,
} from 'ngx-extended-pdf-viewer';
import { EDITOR_TOOLS } from '../../core/constants/tools';
import {
  PdfToolId,
  DrawingMode,
  PdfAnnotation,
  DrawingAnnotation,
  ShapeAnnotation,
  ShapeKind,
  TextAnnotation,
  HighlightAnnotation,
  ImageAnnotation,
  SignatureAnnotation,
  StampAnnotation,
  BlendMode,
  AspectRatioMode,
  IconStyleType,
  ResizeMode,
} from '../../core/models/pdf.models';
import {
  SHAPE_CATEGORIES,
  SHAPE_DEFINITIONS,
  ICON_CATEGORIES,
  ICON_DEFINITIONS,
  ALL_SHAPE_DEFINITIONS,
  ICON_STYLE_OPTIONS,
} from '../../core/constants/shapes';
import { LoadedFile, StoredEditorState } from '../../core/models/file.models';
import { FileDropzoneComponent } from '../../shared/components/dropzone/file-dropzone.component';
import { SignatureModalComponent, SignatureResult } from '../../shared/components/signature-modal/signature-modal.component';
import { SignatureHandoffService } from '../../core/services/signature-handoff.service';
import { StampModalComponent, StampResult } from '../../shared/components/stamp-modal/stamp-modal.component';
import { ExportModalComponent } from '../../shared/components/export-modal/export-modal.component';
import { DetailedExportOptions, ExportProgressUpdate, sanitizePdfFilename } from '../../core/models/export.models';
import { FileService } from '../../core/services/file/file.service';
import { DownloadService } from '../../core/services/download/download.service';
import {
  PdfViewerService,
  PageSize,
  PdfTextSpan,
  PdfPageTextData,
  NormRect,
  calcMatchNormRect,
  pdfRectToNormRect,
} from '../../core/services/pdf/pdf-viewer.service';
import { PdfTextEditService } from '../../core/services/pdf/text-edit/pdf-text-edit.service';
import type {
  PdfNativeFontFamilyInfo,
  PdfNativeTextEdit,
  PdfNativeTextRun,
} from '../../core/services/pdf/text-edit/pdfium-text-edit.types';
import type {
  NativeTextAlign,
  NativeTextPageAlign,
  NativeTextPreview,
  NativeTextStyle,
  NativeTextTargetView,
} from './models/native-text-edit.model';
import {
  blockAtPoint,
  buildTextBlocks,
  reflowSectionLines,
  type TextBlock,
  type TextBlockLine,
} from '../../core/utilities/native-text-block.util';
import { PdfExportService } from '../../core/services/pdf/pdf-export.service';
import { ToastService } from '../../core/services/toast.service';
import { DialogService } from '../../core/services/dialog.service';
import { DocumentStorageService } from '../../core/services/storage/document-storage.service';
import { RecentFilesService, RecentFileEntry } from '../../core/services/storage/recent-files.service';
import { formatRelativeTime } from '../../core/utilities/time.util';
import { formatBytes } from '../../core/utilities/file.util';
import {
  dominantColor,
  type ColorSample,
} from '../../core/utilities/color.util';
import { PdfPageComponent } from './components/pdf-page/pdf-page.component';
import { EditorOverlayComponent } from './components/editor-overlay/editor-overlay.component';
import { NativeTextEditComponent } from './components/native-text-edit/native-text-edit.component';
import { MobileNativeTextBarComponent } from './components/mobile-native-text-bar/mobile-native-text-bar.component';
import { NativePageRenderComponent } from './components/native-page-render/native-page-render.component';
import { NativeTextBackdropComponent } from './components/native-text-backdrop/native-text-backdrop.component';
import { PropertiesPanelComponent } from './components/properties-panel/properties-panel.component';
import { PagesPanelComponent } from './components/pages-panel/pages-panel.component';
import { EditorPage } from './models/editor-page.model';
import { EditorPagesService } from './state/editor-pages.service';
import { EditorStateService } from './state/editor-state.service';

import { MobileTooltipDirective } from '../../shared/directives/mobile-tooltip.directive';

import { SeoService } from '../../core/services/seo/seo.service';
import { SEO_CONFIGS } from '../../core/constants/seo-data';

export interface SearchMatch {
  readonly id: string;
  readonly pageIndex: number;
  readonly pageId: string;
  readonly normRect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly text: string;
}

interface MappedNativeTextRun extends PdfNativeTextRun {
  readonly pageId: string;
  readonly normRect: NormRect;
}

type MappedNativeTextBlockLine = TextBlockLine<MappedNativeTextRun>;
type MappedNativeTextBlock = TextBlock<MappedNativeTextRun>;

/** One replaced line inside a whole-block selection. */
interface NativeTextLineTarget {
  readonly objectIndices: readonly number[];
  readonly matrix: readonly number[];
  readonly objectFontSize: number;
  readonly matrixScale: number;
  readonly text: string;
  /** Per-line typography, preserved when only the text is edited. */
  readonly bold: boolean;
  readonly italic: boolean;
  readonly color: NativeTextStyle['color'];
}

interface ActiveNativeTextEdit {
  readonly run: MappedNativeTextRun;
  readonly pageId: string;
  /** Set when a whole paragraph/table cell is being edited in one field. */
  readonly block?: MappedNativeTextBlock | null;
  /** Every object in the block, hidden inside the backdrop patch. */
  readonly hiddenObjectIndices?: readonly number[];
  readonly multiline?: boolean;
  /** Alignment the field must reproduce (centered/right-aligned sections). */
  readonly align?: NativeTextAlign;
  /** True when the panel is moving the section to a new alignment. */
  readonly alignChanged?: boolean;
  /** Block leading in CSS pixels (null for single-line runs). */
  readonly lineHeightPx?: number | null;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** Section box in page CSS pixels, when the user resized its borders. */
  readonly boxLeft?: number;
  readonly boxRight?: number;
  readonly boxOverridden?: boolean;
  /** Live position offset while the section is dragged, in page CSS pixels. */
  readonly offsetX?: number;
  readonly offsetY?: number;
  /** Painted extent of block text, so its frame can follow the value. */
  readonly inkLeft?: number;
  readonly inkRight?: number;
  readonly inkTop?: number;
  readonly inkBottom?: number;
  readonly initialText: string;
  /** Text currently in the field (grows the box beyond `initialText`). */
  readonly text: string;
  readonly fontSizePx: number;
  readonly fontFamily: string;
  /** Horizontal `Tz` scale of the run, so preview advances match the page. */
  readonly scaleX: number;
  readonly color: string;
  readonly bold: boolean;
  readonly italic: boolean;
  /** Faux-bold stroke width in display pixels (0 when not stroked). */
  readonly strokePx: number;
  /**
   * Whether the preview uses the document's own embedded face. With the real
   * program the preview can use the PDF's exact size and horizontal scale
   * instead of compensating for a substitute font.
   */
  readonly fontIsDocument: boolean;
  /**
   * Opaque page colour painted behind the field to hide the glyphs it
   * replaces. `null` when the area is not flat.
   */
  readonly backdrop: string | null;
  /** Exact page repaint of the run box from PDFium, glyphs hidden. */
  readonly backdropRegion: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  /** Mask of the run's ink box in page-frame CSS pixels. */
  readonly backdropRect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  };
}

/**
 * The native text run the properties panel is currently styling.
 *
 * `baseMatrix` is captured when the run is selected so every re-apply rebuilds
 * the object from its original geometry instead of compounding synthetic
 * styles.
 */
interface NativeTextSelection {
  readonly text: string;
  readonly fontName: string;
  readonly style: NativeTextStyle;
  readonly pageId: string;
  readonly pageIndex: number;
  readonly objectIndices: readonly number[];
  readonly baseMatrix: readonly number[];
  /** Scale baked into `baseMatrix`; the panel works in effective points. */
  readonly matrixScale: number;
  /** Object font size (`Tf` operand) before the panel's scale normalisation. */
  readonly objectFontSize: number;
  /**
   * Effective size shown in the panel when the run was selected. Used to send
   * the untouched object size back verbatim instead of round-tripping it
   * through the matrix scale on every edit.
   */
  readonly effectiveFontSize: number;
  /**
   * Per-line handles for a whole-block selection. Style changes are applied to
   * every line, and block commits reuse the original matrices so untouched
   * lines keep their exact position.
   */
  readonly lineTargets?: readonly NativeTextLineTarget[];
  /**
   * Whether the user changed typography in the panel. Until they do, a text
   * edit keeps each line's own bold/italic/colour instead of flattening the
   * block to the first line's style.
   */
  readonly styleDirty?: boolean;
  /** Geometry/alignment needed to re-apply panel edits without the field. */
  readonly block?: MappedNativeTextBlock;
  readonly align?: NativeTextAlign;
  readonly wrapWidth?: number;
  /** Edges of the text column, in page CSS pixels. */
  readonly leftFramePx?: number;
  readonly rightFramePx?: number;
  readonly boxLeft?: number;
  readonly boxRight?: number;
  readonly preview?: NativeTextPreview;
  readonly scaleX?: number;
  readonly pageScale?: number;
}

/** Shared 2D context used to measure fonts without touching page layout. */
let measureContext: CanvasRenderingContext2D | null = null;

function nativeMeasureContext(): CanvasRenderingContext2D | null {
  if (measureContext || typeof document === 'undefined') {
    return measureContext;
  }
  measureContext = document.createElement('canvas').getContext('2d');
  if (measureContext) {
    // Mirror the editor field's CSS (`font-kerning: none`): metrics are only
    // useful if they describe the layout the field actually produces.
    measureContext.fontKerning = 'none';
  }
  return measureContext;
}

@Component({
  selector: 'app-editor',
  standalone: true,
  imports: [
    RouterLink,
    NgClass,
    KeyValuePipe,
    NgxExtendedPdfViewerModule,
    FileDropzoneComponent,
    SignatureModalComponent,
    StampModalComponent,
    ExportModalComponent,
    PdfPageComponent,
    EditorOverlayComponent,
    NativeTextEditComponent,
    MobileNativeTextBarComponent,
    NativeTextBackdropComponent,
    NativePageRenderComponent,
    PropertiesPanelComponent,
    PagesPanelComponent,
    MobileTooltipDirective,
  ],
  templateUrl: './editor.component.html',
  styleUrl: './editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditorComponent implements OnDestroy {
  private readonly files = inject(FileService);
  private readonly viewer = inject(PdfViewerService);
  private readonly exporter = inject(PdfExportService);
  private readonly downloads = inject(DownloadService);
  private readonly toasts = inject(ToastService);
  private readonly dialog = inject(DialogService);
  private readonly router = inject(Router);
  private readonly storage = inject(DocumentStorageService);
  private readonly recentFiles = inject(RecentFilesService);
  private readonly signatureHandoff = inject(SignatureHandoffService);
  private readonly seo = inject(SeoService);
  private readonly cdr = inject(ChangeDetectorRef);
  readonly pagesStore = inject(EditorPagesService);
  readonly state = inject(EditorStateService);
  readonly textEdit = inject(PdfTextEditService);

  /** Native PDF text editing (edits real text objects, not overlays). */
  readonly contentEditMode = computed(() => this.state.tool() === 'content-edit');
  readonly activeNativeEdit = signal<ActiveNativeTextEdit | null>(null);
  /** Real fonts of the open document, offered in the PDF Text panel. */
  readonly nativeFonts = signal<readonly PdfNativeFontFamilyInfo[]>([]);
  /**
   * Run shown in the properties panel. Survives closing the inline editor so
   * typography can be changed right after selecting a sentence.
   */
  readonly nativeSelection = signal<NativeTextSelection | null>(null);
  /** Whole paragraph/cell highlighted under the pointer in content-edit mode. */
  readonly hoveredNativeBlock = signal<{
    readonly pageId: string;
    readonly block: MappedNativeTextBlock;
  } | null>(null);
  /** Blocks are cheap geometry; cache per extracted run array identity. */
  private readonly nativeBlocksCache = new WeakMap<
    readonly MappedNativeTextRun[],
    MappedNativeTextBlock[]
  >();
  /**
   * Objects written together by one block edit. The geometry heuristic can
   * split a reflowed paragraph when its lines are centred or start with
   * different glyph bearings; this keeps the exact lines in one section.
   */
  private readonly nativeReflowGroups = new Map<
    number,
    { readonly pageIndex: number; readonly pointers: ReadonlySet<number> }
  >();
  private nativeReflowGroupId = 0;
  /** Page keys with an extraction in flight, so scrolling cannot duplicate it. */
  private readonly nativeRunsLoading = new Set<string>();
  readonly nativeTextTarget = computed<NativeTextTargetView | null>(() => {
    const selection = this.nativeSelection();
    if (!selection || !this.contentEditMode()) {
      return null;
    }
    return {
      text: selection.text,
      fontName: selection.fontName,
      style: selection.style,
      align: selection.align ?? 'left',
      canAlign: !!selection.block,
    };
  });
  /** Serialises native edits so a blur-commit always lands before a style. */
  private nativeChain: Promise<void> = Promise.resolve();
  /** Guards the one async extraction a click may need before it edits. */
  private nativeClickPending = false;
  /** Clears the panel selection after a click-away commit finishes. */
  private dismissNativeAfterCommit = false;
  /** Active section border drag (left/right edge of the inline frame). */
  private nativeResize: {
    side: 'left' | 'right';
    pageId: string;
    blockId: string;
    clientX: number;
    boxLeft: number;
    boxRight: number;
    offsetX: number;
  } | null = null;
  /** Active section position drag. */
  private nativeMove: {
    pageId: string;
    blockId: string;
    clientX: number;
    clientY: number;
    offsetX: number;
    offsetY: number;
    frame: { left: number; top: number; width: number; height: number };
  } | null = null;
  private readonly nativeRunsByKey = signal<Map<string, MappedNativeTextRun[]>>(
    new Map(),
  );
  /** Pages whose canvas is rendered from the edited PDFium document. */
  private readonly nativeOverriddenPages = new Set<number>();
  /** Bumped per page to trigger an in-place PDFium re-render. */
  readonly nativeRenderVersions = signal<Map<number, number>>(new Map());

  readonly exporting = signal(false);
  readonly isFullscreen = signal(false);
  /** Session-level workspace preferences; collapsed panels remain as icon rails. */
  readonly pagesPanelCollapsed = signal(
    typeof localStorage !== 'undefined' &&
      localStorage.getItem('ipdfeditor.show-thumbnails') === 'false',
  );
  readonly propertiesPanelCollapsed = signal(false);

  /** Recent file entries for landing page and dropdown. */
  readonly recentEntries = signal<RecentFileEntry[]>([]);
  /** Controls visibility of the recent files dropdown on desktop. */
  readonly showRecentDropdown = signal(false);
  readonly recentSearch = signal<string>('');

  readonly currentDocName = computed(
    () => this.files.currentFiles()[0]?.name ?? '',
  );

  readonly formatBytes = formatBytes;

  readonly filteredRecentEntries = computed(() => {
    const q = this.recentSearch().trim().toLowerCase();
    const currentName = this.currentDocName().trim().toLowerCase();
    let list = this.recentEntries();

    // Filter out the currently opened file
    if (currentName) {
      list = list.filter((e) => e.name.toLowerCase() !== currentName);
    }

    if (q) {
      list = list.filter((e) => e.name.toLowerCase().includes(q));
    }

    return [...list].sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      return b.lastOpenedAt - a.lastOpenedAt;
    });
  });

  /** Blob URL handed to ngx-extended-pdf-viewer to load the document. */
  readonly docSrc = signal<string | null>(null);
  private docUrl: string | null = null;

  readonly tools = EDITOR_TOOLS;

  readonly penColorSwatches = ['#111827', '#dc2626', '#2563eb', '#16a34a', '#9333ea', '#f97316'];
  readonly highlightColorSwatches = ['#fde047', '#86efac', '#7dd3fc', '#fca5a5', '#fdba74', '#d8b4fe'];
  readonly shapeColorSwatches = ['#2563eb', '#111827', '#dc2626', '#16a34a', '#9333ea', '#f59e0b'];
  readonly strokeWidthPresets = [2, 4, 8, 14];
  readonly eraserSizePresets = [8, 16, 24, 36, 48];
  readonly textFontSizePresets = [12, 14, 16, 20, 24, 32];
  readonly fontOptions = [
    { label: 'Sans', value: 'sans-serif' },
    { label: 'Serif', value: 'serif' },
    { label: 'Mono', value: 'monospace' },
    { label: 'Arial', value: 'Arial, sans-serif' },
    { label: 'Times', value: "'Times New Roman', serif" },
    { label: 'Courier', value: "'Courier New', monospace" },
  ];

  readonly selectedTextAnnotation = computed<TextAnnotation | null>(() => {
    const list = this.state.getSelectedList(this.currentPageId());
    if (list.length === 1 && list[0].type === 'text') {
      return list[0] as TextAnnotation;
    }
    return null;
  });

  readonly selectedAnnotation = computed<PdfAnnotation | null>(() => {
    const list = this.state.getSelectedList(this.currentPageId());
    return list.length === 1 ? list[0] : null;
  });

  readonly selectedImageAnnotation = computed<ImageAnnotation | null>(() => {
    const ann = this.selectedAnnotation();
    return ann && ann.type === 'image' ? (ann as ImageAnnotation) : null;
  });

  readonly selectedSignatureAnnotation = computed<SignatureAnnotation | null>(() => {
    const ann = this.selectedAnnotation();
    return ann && ann.type === 'signature' ? (ann as SignatureAnnotation) : null;
  });

  readonly mobileBlendModes: ReadonlyArray<{ value: BlendMode; label: string }> = [
    { value: 'normal', label: 'Normal' },
    { value: 'multiply', label: 'Multiply' },
    { value: 'screen', label: 'Screen' },
    { value: 'overlay', label: 'Overlay' },
    { value: 'darken', label: 'Darken' },
    { value: 'lighten', label: 'Lighten' },
    { value: 'difference', label: 'Diff' },
  ];

  readonly mobileRatioModes: ReadonlyArray<{ value: AspectRatioMode; label: string }> = [
    { value: 'free', label: 'Free' },
    { value: 'original', label: 'Orig' },
    { value: '1:1', label: '1:1' },
    { value: '4:3', label: '4:3' },
    { value: '16:9', label: '16:9' },
    { value: '3:2', label: '3:2' },
  ];

  setImageBlendMode(mode: BlendMode): void {
    const img = this.selectedImageAnnotation() || this.selectedSignatureAnnotation();
    if (img && !img.locked) {
      this.state.updateAnnotation(img.id, { blendMode: mode });
    }
  }

  setImageAspectRatioMode(mode: AspectRatioMode): void {
    const img = this.selectedImageAnnotation();
    if (!img || img.locked) return;
    const updates: Partial<ImageAnnotation> = {
      aspectRatioMode: mode,
      lockAspectRatio: mode !== 'free',
    };
    let ratio: number | null = null;
    if (mode === 'original') {
      ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : null;
    } else if (mode === '1:1') {
      ratio = 1;
    } else if (mode === '4:3') {
      ratio = 4 / 3;
    } else if (mode === '16:9') {
      ratio = 16 / 9;
    } else if (mode === '3:2') {
      ratio = 3 / 2;
    }

    if (ratio && ratio > 0) {
      const currentW = img.rect.width;
      const newH = Math.round(currentW / ratio);
      updates.rect = { ...img.rect, height: newH };
    }

    this.state.updateAnnotation(img.id, updates);
  }

  toggleImageLockRatio(): void {
    const img = this.selectedImageAnnotation() || this.selectedSignatureAnnotation();
    if (img && !img.locked) {
      this.state.updateAnnotation(img.id, { lockAspectRatio: !img.lockAspectRatio });
    }
  }

  toggleImageFlipH(): void {
    const img = this.selectedImageAnnotation();
    if (img && !img.locked) {
      this.state.updateAnnotation(img.id, { flipHorizontal: !img.flipHorizontal });
    }
  }

  toggleImageFlipV(): void {
    const img = this.selectedImageAnnotation();
    if (img && !img.locked) {
      this.state.updateAnnotation(img.id, { flipVertical: !img.flipVertical });
    }
  }

  resetImageSize(): void {
    const img = this.selectedImageAnnotation();
    if (img && !img.locked) {
      const nw = img.naturalWidth || 200;
      const nh = img.naturalHeight || 150;
      this.state.updateAnnotation(img.id, {
        rect: { ...img.rect, width: nw, height: nh },
        aspectRatioMode: 'original',
        lockAspectRatio: true,
      });
    }
  }

  setTextFontSize(size: number): void {
    const textAnn = this.selectedTextAnnotation();
    if (textAnn && !textAnn.locked) {
      this.state.updateAnnotation(textAnn.id, { fontSize: size } as Partial<TextAnnotation>);
    }
    this.state.setTextFontSize(size);
  }

  setTextFontFamily(family: string): void {
    const textAnn = this.selectedTextAnnotation();
    if (textAnn && !textAnn.locked) {
      this.state.updateAnnotation(textAnn.id, { fontFamily: family } as Partial<TextAnnotation>);
    }
    this.state.setTextFontFamily(family);
  }

  toggleTextBold(): void {
    const textAnn = this.selectedTextAnnotation();
    if (textAnn && !textAnn.locked) {
      const nextWeight = textAnn.fontWeight >= 700 ? 400 : 700;
      this.state.updateAnnotation(textAnn.id, { fontWeight: nextWeight } as Partial<TextAnnotation>);
    }
    this.state.toggleTextBold();
  }

  toggleTextItalic(): void {
    const textAnn = this.selectedTextAnnotation();
    if (textAnn && !textAnn.locked) {
      this.state.updateAnnotation(textAnn.id, { italic: !textAnn.italic } as Partial<TextAnnotation>);
    }
    this.state.toggleTextItalic();
  }

  toggleTextUnderline(): void {
    const textAnn = this.selectedTextAnnotation();
    if (textAnn && !textAnn.locked) {
      this.state.updateAnnotation(textAnn.id, { underline: !textAnn.underline } as Partial<TextAnnotation>);
    }
  }

  setTextAlign(align: 'left' | 'center' | 'right'): void {
    const textAnn = this.selectedTextAnnotation();
    if (textAnn && !textAnn.locked) {
      this.state.updateAnnotation(textAnn.id, { align } as Partial<TextAnnotation>);
    }
  }

  rotateSelectedAnnotation(deg = 90): void {
    const sel = this.selectedAnnotation();
    if (sel && !sel.locked) {
      const nextRot = ((sel.rotation || 0) + deg) % 360;
      this.state.updateAnnotation(sel.id, { rotation: nextRot });
    }
  }

  setTextColor(color: string): void {
    const textAnn = this.selectedTextAnnotation();
    if (textAnn && !textAnn.locked) {
      this.state.updateAnnotation(textAnn.id, { color } as Partial<TextAnnotation>);
    }
    this.state.setTextColor(color);
  }

  setShapeStrokeColor(color: string): void {
    const sel = this.selectedAnnotation();
    if (sel && sel.type === 'shape' && !sel.locked) {
      this.state.updateAnnotation(sel.id, { strokeColor: color } as Partial<ShapeAnnotation>);
    }
    this.state.setShapeStrokeColor(color);
  }

  setShapeStrokeWidth(w: number): void {
    const sel = this.selectedAnnotation();
    if (sel && sel.type === 'shape' && !sel.locked) {
      this.state.updateAnnotation(sel.id, { strokeWidth: w } as Partial<ShapeAnnotation>);
    }
    this.state.setShapeStrokeWidth(w);
  }

  toggleShapeFill(): void {
    const sel = this.selectedAnnotation();
    if (sel && sel.type === 'shape' && !sel.locked) {
      const current = (sel as ShapeAnnotation).fillColor;
      const isTransparent = !current || current === 'transparent';
      const nextFill = isTransparent ? 'rgba(37,99,235,0.12)' : 'transparent';
      this.state.updateAnnotation(sel.id, { fillColor: nextFill } as Partial<ShapeAnnotation>);
    }
    this.state.toggleShapeFill();
  }

  setShapeFillColor(color: string): void {
    const sel = this.selectedAnnotation();
    if (sel && sel.type === 'shape' && !sel.locked) {
      this.state.updateAnnotation(sel.id, { fillColor: color } as Partial<ShapeAnnotation>);
    }
    this.state.setShapeFillColor(color);
  }

  setHighlightColor(color: string): void {
    const sel = this.selectedAnnotation();
    if (
      sel &&
      (sel.type === 'highlight' || sel.type === 'underline' || sel.type === 'strikethrough') &&
      !sel.locked
    ) {
      this.state.updateAnnotation(sel.id, { color } as Partial<HighlightAnnotation>);
    }
    const t = this.state.tool();
    if (t === 'underline') {
      this.state.setUnderlineColor(color);
    } else if (t === 'strikethrough') {
      this.state.setStrikethroughColor(color);
    } else {
      this.state.setHighlightColor(color);
    }
  }

  readonly hasQuickProps = computed(() => {
    const t = this.state.tool();
    const hasSelection = this.state.selectedIds().length > 0;
    return (
      hasSelection ||
      t === 'pen' ||
      t === 'freehand' ||
      t === 'eraser' ||
      t === 'highlight' ||
      t === 'underline' ||
      t === 'strikethrough' ||
      t === 'rectangle' ||
      t === 'circle' ||
      t === 'arrow' ||
      t === 'line' ||
      t === 'text' ||
      t === 'select'
    );
  });

  setPenColor(c: string): void {
    this.state.setPenColor(c);
  }
  setPenWidth(w: number): void {
    this.state.setPenStrokeWidth(w);
  }
  setFreehandColor(c: string): void {
    this.state.setFreehandColor(c);
  }
  setFreehandWidth(w: number): void {
    this.state.setFreehandStrokeWidth(w);
  }
  setEraserSize(s: number): void {
    this.state.setEraserSize(s);
  }
  setEraserMode(m: 'segment' | 'stroke'): void {
    this.state.setEraserMode(m);
  }
  setEraserTarget(t: 'all' | 'drawing' | 'highlight'): void {
    this.state.setEraserTarget(t);
  }
  setSelectMode(m: 'none' | 'box' | 'lasso'): void {
    this.state.setSelectMode(m);
  }
  selectAllAnnotations(): void {
    this.state.selectAllAnnotations(this.currentPageId());
  }
  clearSelection(): void {
    this.state.selectAnnotation(null);
  }
  setDrawingMode(m: DrawingMode): void {
    this.state.setDrawingMode(m);
  }

  readonly toolGroups = computed(() => {
    const groups: Record<string, typeof this.tools> = {};
    for (const t of this.tools) {
      (groups[t.group] ??= []).push(t);
    }
    return groups;
  });
  readonly shapeCategories = SHAPE_CATEGORIES;
  readonly shapeDefinitions = SHAPE_DEFINITIONS;
  readonly shapeMenuOpen = signal<boolean>(false);
  readonly selectedShapeCategory = signal<string>('all');
  readonly shapeSearchQuery = signal<string>('');

  readonly iconCategories = ICON_CATEGORIES;
  readonly iconDefinitions = ICON_DEFINITIONS;
  readonly iconMenuOpen = signal<boolean>(false);
  readonly selectedIconCategory = signal<string>('all');
  readonly iconSearchQuery = signal<string>('');

  readonly activeShapeDefinition = computed(() => {
    const sel = this.selectedAnnotation();
    const k = (sel && sel.type === 'shape' ? sel.kind : this.state.shapeKind()) || 'rectangle';
    return this.shapeDefinitions.find((s) => s.id === k) || ALL_SHAPE_DEFINITIONS.find((s) => s.id === k) || this.shapeDefinitions[0];
  });

  readonly activeIconDefinition = computed(() => {
    const sel = this.selectedAnnotation();
    const k = (sel && sel.type === 'shape' && sel.renderMode === 'icon' ? sel.kind : this.state.iconKind()) || 'ui-browser';
    return this.iconDefinitions.find((s) => s.id === k) || ALL_SHAPE_DEFINITIONS.find((s) => s.id === k) || this.iconDefinitions[0];
  });

  readonly filteredShapes = computed(() => {
    const q = this.shapeSearchQuery().trim().toLowerCase();
    const cat = this.selectedShapeCategory();
    return this.shapeDefinitions.filter((s) => {
      const matchCat = cat === 'all' || s.category === cat;
      const matchQuery = !q || s.label.toLowerCase().includes(q) || s.id.toLowerCase().includes(q);
      return matchCat && matchQuery;
    });
  });

  readonly filteredIcons = computed(() => {
    const q = this.iconSearchQuery().trim().toLowerCase();
    const cat = this.selectedIconCategory();
    return this.iconDefinitions.filter((s) => {
      const matchCat = cat === 'all' || s.category === cat;
      const matchQuery = !q || s.label.toLowerCase().includes(q) || s.id.toLowerCase().includes(q);
      return matchCat && matchQuery;
    });
  });

  readonly mobileCategoryShapes = computed(() => {
    const cat = this.selectedShapeCategory();
    if (cat === 'all') {
      return this.shapeDefinitions;
    }
    return this.shapeDefinitions.filter((s) => s.category === cat);
  });

  readonly mobileCategoryIcons = computed(() => {
    const cat = this.selectedIconCategory();
    if (cat === 'all') {
      return this.iconDefinitions;
    }
    return this.iconDefinitions.filter((s) => s.category === cat);
  });

  readonly mobileCategoryLabel = computed(() => {
    const catId = this.selectedShapeCategory();
    if (catId === 'all') return 'All';
    const c = this.shapeCategories.find((cat) => cat.id === catId);
    return c ? c.label : catId;
  });

  readonly mobileIconCategoryLabel = computed(() => {
    const catId = this.selectedIconCategory();
    if (catId === 'all') return 'All';
    const c = this.iconCategories.find((cat) => cat.id === catId);
    return c ? c.label : catId;
  });

  setMobileShapeCategory(catId: string): void {
    this.selectedShapeCategory.set(catId);
    const catShapes = catId === 'all' ? this.shapeDefinitions : this.shapeDefinitions.filter((s) => s.category === catId);
    if (catShapes.length > 0 && !catShapes.some((s) => s.id === this.state.shapeKind())) {
      this.state.setShapeKind(catShapes[0].id);
      const sel = this.selectedAnnotation();
      if (sel && sel.type === 'shape') {
        this.state.updateAnnotation(sel.id, { kind: catShapes[0].id, renderMode: 'shape' });
      }
    }
  }

  setMobileIconCategory(catId: string): void {
    this.selectedIconCategory.set(catId);
    const catIcons = catId === 'all' ? this.iconDefinitions : this.iconDefinitions.filter((s) => s.category === catId);
    if (catIcons.length > 0 && !catIcons.some((s) => s.id === this.state.iconKind())) {
      this.state.setIconKind(catIcons[0].id);
      const sel = this.selectedAnnotation();
      if (sel && sel.type === 'shape') {
        this.state.updateAnnotation(sel.id, { kind: catIcons[0].id, renderMode: 'icon' });
      }
    }
  }

  openCategoryShapes(catId: string): void {
    this.selectedShapeCategory.set(catId);
    this.shapeSearchQuery.set('');
    this.shapeMenuOpen.set(true);
  }

  openCategoryIcons(catId: string): void {
    this.selectedIconCategory.set(catId);
    this.iconSearchQuery.set('');
    this.iconMenuOpen.set(true);
  }

  toggleShapeMenu(): void {
    this.shapeMenuOpen.update((v) => !v);
  }

  closeShapeMenu(): void {
    this.shapeMenuOpen.set(false);
  }

  toggleIconMenu(): void {
    this.iconMenuOpen.update((v) => !v);
  }

  closeIconMenu(): void {
    this.iconMenuOpen.set(false);
  }

  onShapeToolClick(event?: Event): void {
    if (event) {
      event.stopPropagation();
    }
    const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
    this.selectTool('shape');
    if (!isMobile) {
      this.propertiesPanelCollapsed.set(false);
      this.closeShapeMenu();
    } else {
      this.closeShapeMenu();
    }
  }

  onIconToolClick(event?: Event): void {
    if (event) {
      event.stopPropagation();
    }
    const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
    this.selectTool('icon');
    if (!isMobile) {
      this.propertiesPanelCollapsed.set(false);
      this.closeIconMenu();
    } else {
      this.closeIconMenu();
    }
  }

  selectShapeKind(kind: ShapeKind): void {
    this.state.setShapeKind(kind);
    const sel = this.selectedAnnotation();
    if (sel && sel.type === 'shape') {
      this.state.updateAnnotation(sel.id, { kind, renderMode: 'shape' });
    }
    this.state.setTool('shape');
    this.closeShapeMenu();
  }

  selectShapeKindMobile(kind: ShapeKind): void {
    this.state.setShapeKind(kind);
    const sel = this.selectedAnnotation();
    if (sel && sel.type === 'shape') {
      this.state.updateAnnotation(sel.id, { kind, renderMode: 'shape' });
    }
    this.state.setTool('shape');
  }

  selectIconKind(kind: ShapeKind): void {
    this.state.setIconKind(kind);
    const sel = this.selectedAnnotation();
    if (sel && sel.type === 'shape') {
      this.state.updateAnnotation(sel.id, { kind, renderMode: 'icon' });
    }
    this.state.setTool('icon');
    this.closeIconMenu();
  }

  selectIconKindMobile(kind: ShapeKind): void {
    this.state.setIconKind(kind);
    const sel = this.selectedAnnotation();
    if (sel && sel.type === 'shape') {
      this.state.updateAnnotation(sel.id, { kind, renderMode: 'icon' });
    }
    this.state.setTool('icon');
  }

  toggleAnnotationRenderMode(ann: ShapeAnnotation): void {
    const next = (ann.renderMode || 'shape') === 'icon' ? 'shape' : 'icon';
    this.state.updateAnnotation(ann.id, { renderMode: next });
  }

  readonly iconStyleOptions = ICON_STYLE_OPTIONS;

  setAnnotationIconStyle(ann: ShapeAnnotation, style: IconStyleType): void {
    this.state.updateAnnotation(ann.id, { iconStyle: style });
  }

  getAnnotationIconStyle(ann: ShapeAnnotation): IconStyleType {
    return ann.iconStyle || this.state.iconStyle() || 'outlined';
  }

  iconLabelOf(kind: ShapeKind): string {
    const s = this.iconDefinitions.find((def) => def.id === kind) || ALL_SHAPE_DEFINITIONS.find((def) => def.id === kind);
    return s ? s.label : kind;
  }

  shapeLabelOf(kind: ShapeKind): string {
    const s = this.shapeDefinitions.find((def) => def.id === kind) || ALL_SHAPE_DEFINITIONS.find((def) => def.id === kind);
    return s ? s.label : kind;
  }

  getShapeIconClass(ann: ShapeAnnotation): string {
    const s = ALL_SHAPE_DEFINITIONS.find((def) => def.id === ann.kind);
    return s ? s.icon : 'fa-solid fa-shapes';
  }

  toggleAnnotationResizeMode(ann: ShapeAnnotation): void {
    const curr = ann.resizeMode || this.state.resizeMode();
    const modes: ResizeMode[] = ['fixed', 'item', 'free'];
    const idx = modes.indexOf(curr as ResizeMode);
    const next = modes[(idx + 1) % modes.length];
    this.state.updateAnnotation(ann.id, { resizeMode: next });
  }

  resizeModePillLabel(mode: ResizeMode): string {
    if (mode === 'fixed') return '1:1';
    if (mode === 'item') return 'Item';
    return 'Free';
  }

  resizeModePillTitle(mode: ResizeMode): string {
    if (mode === 'fixed') return 'Resize: Fixed 1:1 (Tap for Item Ratio)';
    if (mode === 'item') return 'Resize: Item Ratio (Tap for Free Hand)';
    return 'Resize: Free Hand (Tap for Fixed 1:1)';
  }

  resizeModePillIcon(mode: ResizeMode): string {
    if (mode === 'fixed') return 'fa-solid fa-square';
    if (mode === 'item') return 'fa-solid fa-lock';
    return 'fa-solid fa-arrows-up-down-left-right';
  }

  readonly docName = signal<string | null>(null);
  readonly loading = signal(false);
  readonly searchQuery = signal('');
  readonly searchMatches = signal<SearchMatch[]>([]);
  readonly currentMatchIndex = signal(-1);
  readonly searchHits = signal<number[]>([]);
  readonly searchTotal = computed(() => this.searchMatches().length);
  readonly searchHitIndex = computed(() => this.currentMatchIndex());

  readonly matchesByPage = computed<Map<string, SearchMatch[]>>(() => {
    const map = new Map<string, SearchMatch[]>();
    for (const m of this.searchMatches()) {
      const list = map.get(m.pageId);
      if (list) {
        list.push(m);
      } else {
        map.set(m.pageId, [m]);
      }
    }
    return map;
  });

  getSearchMatchesForPage(pageId: string): SearchMatch[] {
    return this.matchesByPage().get(pageId) || [];
  }

  hasSearchMatchesForPage(pageId: string): boolean {
    const matches = this.matchesByPage().get(pageId);
    return matches !== undefined && matches.length > 0;
  }

  isMatchActive(matchId: string): boolean {
    const idx = this.currentMatchIndex();
    const list = this.searchMatches();
    return idx >= 0 && idx < list.length && list[idx].id === matchId;
  }

  private readonly editorRef = viewChild<ElementRef<HTMLDivElement>>('editor');
  private readonly stageRef = viewChild<ElementRef<HTMLDivElement>>('stage');
  private readonly pagesStackRef = viewChild<ElementRef<HTMLElement>>('pagesStack');
  private readonly nativeTextEditRef = viewChild(NativeTextEditComponent);
  readonly imageInputRef = viewChild<ElementRef<HTMLInputElement>>('imageFileInput');
  readonly isSignatureModalOpen = signal<boolean>(false);
  readonly isStampModalOpen = signal<boolean>(false);
  readonly isExportModalOpen = signal<boolean>(false);
  readonly exportProgress = signal<ExportProgressUpdate | null>(null);
  readonly defaultExportFilename = computed<string>(() => {
    const name = this.docName();
    const suffix = localStorage.getItem('ipdfeditor.default-export-suffix') || '-edited';
    if (!name) return `document${suffix}.pdf`;
    return name.replace(/\.pdf$/i, '') + `${suffix}.pdf`;
  });
  readonly stageSize = signal<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  readonly baseSizes = signal<Map<number, PageSize>>(new Map());

  private loadedRef: LoadedFile | null = null;
  private searchTimer?: ReturnType<typeof setTimeout>;
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private ro?: ResizeObserver;
  private pageAnnotationViewports = new Map<
    string,
    { width: number; height: number; rotation?: number }
  >();

  readonly totalPages = this.pagesStore.pagesCount;
  readonly currentPageNumber = computed(() => this.pagesStore.currentIndex() + 1);
  readonly currentSourceIndex = computed(
    () => this.pagesStore.currentPage()?.sourceIndex ?? -1,
  );
  readonly currentRotation = computed(
    () => this.pagesStore.currentPage()?.rotation ?? 0,
  );

  readonly currentPageId = computed(() => this.pagesStore.currentId());
  readonly currentAnnotations = computed(() =>
    this.state.annotationsFor(this.currentPageId()),
  );

  getPageDisplaySize(page: EditorPage): { width: number; height: number; scale: number } {
    const idx = page.sourceIndex;
    const base = this.baseSizes().get(idx) ?? { width: 595.28, height: 841.89 };
    const rot = page.rotation;
    const rotatedW = rot % 180 === 0 ? base.width : base.height;
    const rotatedH = rot % 180 === 0 ? base.height : base.width;
    const stage = this.stageSize();
    const fit = this.state.fitMode();
    let scale: number;
    if (fit === 'width') {
      const padding = stage.width < 768 ? 36 : 48;
      scale = Math.max(0.1, (stage.width - padding) / rotatedW);
    } else if (fit === 'page') {
      const paddingX = stage.width < 768 ? 36 : 48;
      const paddingY = stage.width < 768 ? 32 : 48;
      scale = Math.min(
        (stage.width - paddingX) / rotatedW,
        (stage.height - paddingY) / rotatedH,
      );
    } else {
      scale = this.state.zoom();
    }
    const isMobile = stage.width < 768;
    const minZoom = isMobile ? 0.4 : 0.1;
    const maxZoom = isMobile ? 3.5 : 5.0;
    scale = Math.min(maxZoom, Math.max(minZoom, scale));
    return { width: Math.round(rotatedW * scale), height: Math.round(rotatedH * scale), scale };
  }

  readonly displaySize = computed<{
    width: number;
    height: number;
    scale: number;
  } | null>(() => {
    const curr = this.pagesStore.currentPage();
    return curr ? this.getPageDisplaySize(curr) : null;
  });

  readonly pinchLiveZoom = signal<number | null>(null);

  readonly renderWindow = computed(() => {
    const curr = this.pagesStore.currentIndex();
    const total = this.pagesStore.pagesCount();
    if (curr < 0 || total === 0) {
      return { min: 0, max: 2 };
    }
    return {
      min: Math.max(0, curr - 1),
      max: Math.min(total - 1, curr + 1),
    };
  });

  isPageInRenderWindow(idx: number): boolean {
    const w = this.renderWindow();
    return idx >= w.min && idx <= w.max;
  }

  readonly zoomLabel = computed(() => {
    const live = this.pinchLiveZoom();
    if (live !== null) {
      return `${Math.round(live * 100)}%`;
    }
    if (this.state.fitMode() === 'width') {
      return 'Fit width';
    }
    if (this.state.fitMode() === 'page') {
      return 'Fit page';
    }
    return `${Math.round(this.state.zoom() * 100)}%`;
  });

  readonly searchCountLabel = computed(() => {
    if (!this.searchQuery().trim()) {
      return '';
    }
    const total = this.searchTotal();
    if (total === 0) {
      return '0 of 0';
    }
    const curr = this.currentMatchIndex();
    return `${curr + 1} of ${total}`;
  });

  readonly eraserSvgSize = computed(() => {
    const s = Math.max(
      this.state.eraserSize(),
      this.state.eraserSize() * this.state.eraserTolerance(),
    );
    return s + 24;
  });

  readonly eraserSvgViewBox = computed(() => {
    const s = this.eraserSvgSize();
    const half = s / 2;
    return `-${half} -${half} ${s} ${s}`;
  });

  getAnnotationIcon(type: string): string {
    switch (type) {
      case 'hand':
        return 'fa-solid fa-hand';
      case 'select':
        return 'fa-solid fa-arrow-pointer';
      case 'pen':
        return 'fa-solid fa-pen';
      case 'freehand':
        return 'fa-solid fa-paintbrush';
      case 'eraser':
        return 'fa-solid fa-eraser';
      case 'rectangle':
        return 'fa-regular fa-square';
      case 'circle':
        return 'fa-regular fa-circle';
      case 'arrow':
        return 'fa-solid fa-arrow-right';
      case 'line':
        return 'fa-solid fa-minus';
      case 'text':
        return 'fa-solid fa-font';
      case 'content-edit':
        return 'fa-solid fa-i-cursor';
      case 'drawing':
        return 'fa-solid fa-pen-nib';
      case 'shape':
        return this.activeShapeDefinition().icon;
      case 'icon':
        return this.activeIconDefinition().icon;
      case 'highlight':
        return 'fa-solid fa-highlighter';
      case 'underline':
        return 'fa-solid fa-underline';
      case 'strikethrough':
        return 'fa-solid fa-strikethrough';
      case 'comment':
        return 'fa-solid fa-comment';
      case 'image':
        return 'fa-solid fa-image';
      case 'signature':
        return 'fa-solid fa-signature';
      case 'stamp':
        return 'fa-solid fa-stamp';
      default:
        return 'fa-solid fa-crop-simple';
    }
  }

  readonly currentToolName = computed(() => {
    const pending = this.state.pendingPlacement();
    if (pending) {
      return pending.type === 'image' ? 'Place Image' : 'Place Stamp';
    }
    const t = this.state.tool();
    const match = EDITOR_TOOLS.find((tool) => tool.id === t);
    return match ? `${match.label} Tool` : 'Tool';
  });

  readonly currentToolIcon = computed(() => {
    const pending = this.state.pendingPlacement();
    if (pending) {
      return pending.type === 'image' ? 'fa-solid fa-image' : 'fa-solid fa-stamp';
    }
    const t = this.state.tool();
    return this.getAnnotationIcon(t);
  });

  readonly currentToolHint = computed(() => {
    const pending = this.state.pendingPlacement();
    if (pending) {
      return pending.type === 'image'
        ? 'Tap page to place image'
        : 'Tap page to place stamp';
    }
    const t = this.state.tool();
    const selCount = this.state.selectedIds().length;
    if (selCount > 0) {
      return selCount === 1 ? '1 item selected' : `${selCount} items selected`;
    }
    switch (t) {
      case 'hand':
        return 'Pan & Pinch to zoom';
      case 'select':
        return 'Tap or drag box to select';
      case 'pen':
        return 'Natural ink pen';
      case 'freehand':
        return 'Freehand sketch';
      case 'eraser':
        return 'Cut segments or erase strokes';
      case 'text':
        return 'Tap page to add text';
      case 'content-edit':
        return 'Click PDF text to edit it natively';
      case 'shape':
        return 'Drag or tap to place shape';
      case 'icon':
        return 'Drag or tap to place icon';
      case 'highlight':
        return 'Highlight text area';
      case 'underline':
        return 'Underline text area';
      case 'strikethrough':
        return 'Strikethrough text area';
      case 'rectangle':
        return 'Draw rectangle';
      case 'circle':
        return 'Draw circle';
      case 'arrow':
        return 'Draw arrow';
      case 'line':
        return 'Draw line';
      default:
        return 'Active mode';
    }
  });

  readonly hasDrawingPanel = computed(() => {
    const t = this.state.tool();
    const hasSelection = this.state.selectedIds().length > 0;
    return (
      hasSelection ||
      t === 'select' ||
      t === 'pen' ||
      t === 'freehand' ||
      t === 'eraser' ||
      t === 'shape' ||
      t === 'icon' ||
      t === 'highlight' ||
      t === 'underline' ||
      t === 'strikethrough' ||
      t === 'rectangle' ||
      t === 'circle' ||
      t === 'arrow' ||
      t === 'line' ||
      t === 'text' ||
      t === 'content-edit'
    );
  });

  readonly activePropertiesSummary = computed(() => {
    const tool = this.state.tool();
    const pageId = this.currentPageId();
    const selectedList = this.state.getSelectedList(pageId);
    const selectedCount = selectedList.length;

    if (selectedCount > 0) {
      const first = selectedList[0];
      const hasGroup = selectedList.some((a) => Boolean(a.groupId));
      const groupId = first.groupId;
      const allSameGroup =
        Boolean(hasGroup && groupId) &&
        selectedList.every((a) => a.groupId === groupId);
      const isLocked = selectedList.every((a) => a.locked);

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const a of selectedList) {
        minX = Math.min(minX, a.rect.x);
        minY = Math.min(minY, a.rect.y);
        maxX = Math.max(maxX, a.rect.x + a.rect.width);
        maxY = Math.max(maxY, a.rect.y + a.rect.height);
      }
      const width = Math.round(maxX - minX);
      const height = Math.round(maxY - minY);

      return {
        type: 'selection' as const,
        tool,
        title:
          selectedCount === 1
            ? `Selected ${first.type.charAt(0).toUpperCase() + first.type.slice(1)}`
            : `${selectedCount} objects selected`,
        icon:
          selectedCount === 1
            ? this.getAnnotationIcon(first.type)
            : 'fa-solid fa-object-group',
        groupLabel: allSameGroup
          ? `Group (${groupId})`
          : hasGroup
            ? 'Mixed group'
            : 'Ungrouped',
        bounds: { x: Math.round(minX), y: Math.round(minY), width, height },
        isLocked,
        selectedCount,
        first,
      };
    }

    switch (tool) {
      case 'pen':
        return {
          type: 'pen' as const,
          tool,
          title: 'Pen Tool',
          icon: 'fa-solid fa-pen-nib',
          color: this.state.penColor(),
          strokeWidth: this.state.penStrokeWidth(),
          smoothing: this.state.penSmoothing(),
          drawingMode: this.state.drawingMode(),
          drawingModeLabel:
            this.state.drawingMode() === 'continuous'
              ? 'Natural Ink'
              : 'Border Area',
        };
      case 'freehand':
        return {
          type: 'freehand' as const,
          tool,
          title: 'Freehand Tool',
          icon: 'fa-solid fa-paintbrush',
          color: this.state.freehandColor(),
          strokeWidth: this.state.freehandStrokeWidth(),
          smoothing: this.state.penSmoothing(),
          drawingMode: this.state.drawingMode(),
          drawingModeLabel:
            this.state.drawingMode() === 'continuous'
              ? 'Natural Ink'
              : 'Border Area',
        };
      case 'eraser':
        return {
          type: 'eraser' as const,
          tool,
          title: 'Eraser Tool',
          icon: 'fa-solid fa-eraser',
          size: this.state.eraserSize(),
          eraserMode: this.state.eraserMode(),
          eraserModeLabel:
            this.state.eraserMode() === 'segment'
              ? 'Cut / Segment'
              : 'Whole Stroke',
          target: this.state.eraserTarget(),
          targetLabel:
            this.state.eraserTarget() === 'all'
              ? 'All Objects'
              : this.state.eraserTarget() === 'drawing'
                ? 'Ink Only'
                : 'Highlights',
        };
      case 'rectangle':
      case 'circle':
      case 'arrow':
      case 'line':
        return {
          type: 'shape' as const,
          tool,
          title:
            tool === 'rectangle'
              ? 'Rectangle Tool'
              : tool === 'circle'
                ? 'Circle Tool'
                : tool === 'arrow'
                  ? 'Arrow Tool'
                  : 'Line Tool',
          icon:
            tool === 'rectangle'
              ? 'fa-regular fa-square'
              : tool === 'circle'
                ? 'fa-regular fa-circle'
                : tool === 'arrow'
                  ? 'fa-solid fa-arrow-right'
                  : 'fa-solid fa-minus',
          strokeColor: localStorage.getItem('ipdfeditor.default-color') || '#000000',
          strokeWidth: 2,
          shapeKind: tool,
        };
      case 'text':
        return {
          type: 'text' as const,
          tool,
          title: 'Text Tool',
          icon: 'fa-solid fa-font',
          fontFamily: 'Inter',
          fontSize: parseInt(localStorage.getItem('ipdfeditor.default-font-size') || '16', 10) || 16,
          align: 'left',
          color: localStorage.getItem('ipdfeditor.default-color') || '#111827',
        };
      case 'highlight':
      case 'underline':
      case 'strikethrough':
        return {
          type: 'markup' as const,
          tool,
          title:
            tool === 'highlight'
              ? 'Highlight Tool'
              : tool === 'underline'
                ? 'Underline Tool'
                : 'Strikethrough Tool',
          icon:
            tool === 'highlight'
              ? 'fa-solid fa-highlighter'
              : tool === 'underline'
                ? 'fa-solid fa-underline'
                : 'fa-solid fa-strikethrough',
          color:
            tool === 'highlight'
              ? '#fef08a'
              : tool === 'underline'
                ? '#3b82f6'
                : '#ef4444',
          opacity: 0.6,
        };
      case 'hand':
        return {
          type: 'hand' as const,
          tool,
          title: 'Hand Tool',
          icon: 'fa-solid fa-hand',
          description: 'Drag or pinch to pan and explore page',
        };
      default:
        return {
          type: 'default' as const,
          tool,
          title: 'Select Tool',
          icon: 'fa-solid fa-arrow-pointer',
          annotationsCount: this.currentAnnotations().length,
          description:
            this.currentAnnotations().length > 0
              ? `${this.currentAnnotations().length} annotation${this.currentAnnotations().length !== 1 ? 's' : ''} on page`
              : 'Click on any annotation or drag to select',
        };
    }
  });

  constructor() {
    this.seo.updatePage(SEO_CONFIGS['editor']);

    effect(() => {
      const file = this.files.currentFiles()[0];
      if (!file || this.loadedRef === file) {
        return;
      }
      void this.load(file);
    });

    document.addEventListener('touchstart', this.onGlobalTouchStart, { passive: false });
    document.addEventListener('touchmove', this.onGlobalTouchStart, { passive: false });

    // On mobile, default to click-only selection (no drag marquee)
    if (window.innerWidth < 768) {
      this.state.setSelectMode('none');
    }

    // Auto-restore last-opened document from IndexedDB on page reload.
    // Runs once on init — if no file is currently loaded and auto-save is enabled,
    // attempt to restore the persisted document so it seamlessly survives a reload.
    if (this.files.currentFiles().length === 0) {
      const autoSaveEnabled =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem('ipdfeditor.auto-save') !== 'false'
          : true;
      if (autoSaveEnabled) {
        void this.files.restoreLastDocument();
      }
    }

    // Load recent files list from IndexedDB for landing page and dropdown
    void this.loadRecentEntries();

    // Connect silent auto-save handler to state service so tool actions trigger immediate saves
    this.state.setAutoSaveHandler(() => this.autoSaveSilently());

    effect(() => {
      this.pagesStore.currentId();
      this.state.clearSelection();
    });

    // Annotation rectangles use the same coordinate system as the PDF overlay.
    // Reproject them whenever fit-width/fit-page/zoom or window resize changes the rendered page.
    effect(() => {
      // Guard: do not scale while document is loading or stage is unmeasured
      if (
        this.loading() ||
        this.stageSize().width <= 0 ||
        this.stageSize().height <= 0
      ) {
        return;
      }

      // Track dependencies: zoom, fitMode, stageSize, baseSizes
      this.state.zoom();
      this.state.fitMode();
      this.stageSize();
      this.baseSizes();

      const pages = this.pagesStore.pages();
      if (pages.length === 0) {
        return;
      }

      for (const page of pages) {
        const size = this.getPageDisplaySize(page);
        if (!size || size.width <= 0 || size.height <= 0) {
          continue;
        }

        const previous = this.pageAnnotationViewports.get(page.id);
        if (!previous) {
          // Baseline established at settled layout size without scaling
          this.pageAnnotationViewports.set(page.id, {
            width: size.width,
            height: size.height,
            rotation: page.rotation,
          });
          continue;
        }

        // If page rotation changed, update baseline without scaling aspect ratios
        if (
          previous.rotation !== undefined &&
          previous.rotation !== page.rotation
        ) {
          this.pageAnnotationViewports.set(page.id, {
            width: size.width,
            height: size.height,
            rotation: page.rotation,
          });
          continue;
        }

        const scaleX = size.width / previous.width;
        const scaleY = size.height / previous.height;

        if (
          Number.isFinite(scaleX) &&
          Number.isFinite(scaleY) &&
          scaleX > 0 &&
          scaleY > 0 &&
          (Math.abs(scaleX - 1) > 0.001 || Math.abs(scaleY - 1) > 0.001)
        ) {
          this.state.scaleAnnotations(page.id, scaleX, scaleY);
          this.pageAnnotationViewports.set(page.id, {
            width: size.width,
            height: size.height,
            rotation: page.rotation,
          });
        }
      }
    });

    // The canvas stage is conditionally rendered only once a document is open,
    // so it does not exist at ngAfterViewInit. Re-create the ResizeObserver
    // whenever the stage element appears or disappears.
    effect(() => {
      this.stageRef();
      this.observeStage();
    });

    // Bridge export trigger from header / menu bar
    effect(() => {
      const trigger = this.state.exportTrigger();
      if (trigger > 0) {
        void this.exportPdf();
      }
    });

    // Entering/leaving native PDF text-edit mode.
    effect(() => {
      const tool = this.state.tool();
      if (tool !== 'content-edit') {
        untracked(() => {
          this.activeNativeEdit.set(null);
          this.nativeSelection.set(null);
        });
        return;
      }
      untracked(() => {
        void this.activateNativeTextEdit();
      });
    });

    // Keep every visible page extracted so the dotted section markers appear
    // as the user scrolls, without waiting for a click on each page.
    effect(() => {
      if (!this.contentEditMode()) {
        return;
      }
      const range = this.renderWindow();
      const pages = this.pagesStore.pages();
      untracked(() => {
        for (let i = range.min; i <= range.max; i++) {
          const page = pages[i];
          if (page) {
            void this.ensureNativeRuns(page);
          }
        }
      });
    });

    // Keep the inline editor glued to its text object when the page geometry
    // changes (zoom, fit mode, rotation or a panel collapse). Only geometry is
    // recomputed — the typed DOM value is left untouched.
    effect(() => {
      this.state.zoom();
      this.state.fitMode();
      this.stageSize();
      this.baseSizes();
      this.pagesStore.pages();
      untracked(() => {
        const edit = this.activeNativeEdit();
        if (!edit) {
          return;
        }
        const page = this.pagesStore.pages().find((p) => p.id === edit.pageId);
        if (!page) {
          this.activeNativeEdit.set(null);
          return;
        }
        const strokePx = this.nativeStrokePx(edit.run, page, edit.bold);
        const preview = {
          fontFamily: edit.fontFamily,
          text: edit.text,
          bold: edit.bold,
          italic: edit.italic,
          strokePx,
          fontIsDocument: edit.fontIsDocument,
        };
        this.activeNativeEdit.set({
          ...edit,
          ...(edit.block
            ? this.nativeBlockEditLayout(
                edit.block,
                page,
                preview,
                edit.boxOverridden ||
                edit.offsetX !== undefined ||
                edit.offsetY !== undefined
                  ? {
                      boxLeft: edit.boxOverridden ? edit.boxLeft : undefined,
                      boxRight: edit.boxOverridden ? edit.boxRight : undefined,
                      offsetX: edit.offsetX,
                      offsetY: edit.offsetY,
                    }
                  : undefined,
              )
            : this.nativeEditLayout(edit.run, page, preview)),
          // The font-family list is kept as-is so a loaded web font survives.
          fontFamily: edit.fontFamily,
          strokePx,
          // Layout returns the shifted box; keep the unshifted overrides.
          boxLeft: edit.boxLeft,
          boxRight: edit.boxRight,
        });
      });
    });

  }

  readonly isMobileSearchOpen = signal(false);

  toggleMobileSearch(): void {
    this.isMobileSearchOpen.update((v) => !v);
  }

  closeMobileSearch(): void {
    this.isMobileSearchOpen.set(false);
  }

  readonly Math = Math;

  toggleDrawingMode(): void {
    const next: DrawingMode =
      this.state.drawingMode() === 'continuous' ? 'autoselect' : 'continuous';
    this.state.setDrawingMode(next);
  }

  toggleEraserMode(): void {
    const next = this.state.eraserMode() === 'segment' ? 'stroke' : 'segment';
    this.state.setEraserMode(next);
  }

  openPropertiesSheet(): void {
    this.state.setMobilePropertiesOpen(true);
  }

  closePropertiesSheet(): void {
    this.state.setMobilePropertiesOpen(false);
  }

  getAnnotationColor(a: PdfAnnotation | undefined): string | null {
    if (!a) return null;
    if (a.type === 'drawing') return a.color;
    if (a.type === 'shape') return a.strokeColor;
    if (a.type === 'text') return a.color;
    if (a.type === 'highlight' || a.type === 'underline' || a.type === 'strikethrough') return a.color;
    return null;
  }

  getAnnotationStrokeWidth(a: PdfAnnotation | undefined): number | null {
    if (!a) return null;
    if (a.type === 'drawing') return a.strokeWidth;
    if (a.type === 'shape') return a.strokeWidth;
    return null;
  }

  setSelectionColor(c: string): void {
    const pageId = this.currentPageId();
    const list = this.state.getSelectedList(pageId);
    if (list.length === 0) return;
    for (const a of list) {
      if (a.locked) continue;
      if (a.type === 'drawing') {
        this.state.updateAnnotation(a.id, { color: c } as Partial<DrawingAnnotation>);
      } else if (a.type === 'shape') {
        this.state.updateAnnotation(a.id, { strokeColor: c } as Partial<ShapeAnnotation>);
      } else if (a.type === 'text') {
        this.state.updateAnnotation(a.id, { color: c } as Partial<TextAnnotation>);
      } else if (a.type === 'highlight' || a.type === 'underline' || a.type === 'strikethrough') {
        this.state.updateAnnotation(a.id, { color: c } as Partial<HighlightAnnotation>);
      }
    }
  }

  setSelectionWidth(w: number): void {
    const pageId = this.currentPageId();
    const list = this.state.getSelectedList(pageId);
    if (list.length === 0) return;
    for (const a of list) {
      if (a.locked) continue;
      if (a.type === 'drawing') {
        this.state.updateAnnotation(a.id, { strokeWidth: w } as Partial<DrawingAnnotation>);
      } else if (a.type === 'shape') {
        this.state.updateAnnotation(a.id, { strokeWidth: w } as Partial<ShapeAnnotation>);
      }
    }
  }

  deleteSelected(): void {
    this.state.deleteSelected(this.currentPageId());
  }

  duplicateSelected(): void {
    this.state.duplicateSelected(this.currentPageId());
  }

  toggleLockSelected(): void {
    const pageId = this.currentPageId();
    const list = this.state.getSelectedList(pageId);
    if (list.length === 1) {
      this.state.toggleLock(list[0].id);
    } else {
      this.state.toggleBatchLock(pageId);
    }
  }

  bringSelectedToFront(): void {
    this.state.bringSelectedToFront(this.currentPageId());
  }

  sendSelectedToBack(): void {
    this.state.sendSelectedToBack(this.currentPageId());
  }

  groupSelected(): void {
    this.state.groupSelected(this.currentPageId());
  }

  ungroupSelected(): void {
    this.state.ungroupSelected(this.currentPageId());
  }

  openPagesSheet(): void {
    this.state.setMobilePagesOpen(true);
  }

  closePagesSheet(): void {
    this.state.setMobilePagesOpen(false);
  }

  // ── Recent Files & File Switching ──────────────────────────────────

  /** Load recent file entries from IndexedDB. */
  async loadRecentEntries(): Promise<void> {
    const entries = await this.recentFiles.getAll();
    this.recentEntries.set(entries);
  }

  /** Format a timestamp as relative time for display. */
  getRelativeTime(timestamp: number): string {
    return formatRelativeTime(timestamp);
  }

  /** Toggle the recent files dropdown on desktop. */
  toggleRecentDropdown(): void {
    if (!this.showRecentDropdown()) {
      void this.loadRecentEntries();
    }
    this.showRecentDropdown.update((v) => !v);
  }

  /** Close the recent files dropdown. */
  closeRecentDropdown(): void {
    this.showRecentDropdown.set(false);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (this.showRecentDropdown() && !target?.closest('.editor__open-file-group')) {
      this.showRecentDropdown.set(false);
    }
    if (
      this.shapeMenuOpen() &&
      !target?.closest('.editor__tool-dropdown-wrap') &&
      !target?.closest('.editor__bottomsheet--shapes') &&
      !target?.closest('.editor__dp-pill') &&
      !target?.closest('.pf-shape-popover')
    ) {
      this.shapeMenuOpen.set(false);
    }
  }

  private readonly globalKeydownCaptureListener = (event: KeyboardEvent): void => {
    const isModifier = event.ctrlKey || event.metaKey;
    if (isModifier && event.key && event.key.toLowerCase() === 's' && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (this.docName()) {
        void this.onManualSaveClick();
      }
    }
  };

  async ngOnInit(): Promise<void> {
    this.state.setSaveLocallyHandler(() => this.saveDocumentLocally());
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.globalKeydownCaptureListener, { capture: true });
    }
    await this.loadRecentEntries();
  }

  private getStoredEditorState(): StoredEditorState {
    const pages = this.pagesStore.pages().map((p) => ({ ...p }));
    const viewports: Record<string, { width: number; height: number }> = {};
    for (const p of pages) {
      const sz = this.getPageDisplaySize(p);
      if (sz.width > 0 && sz.height > 0) {
        viewports[p.id] = { width: sz.width, height: sz.height };
        this.pageAnnotationViewports.set(p.id, {
          width: sz.width,
          height: sz.height,
          rotation: p.rotation,
        });
      }
    }
    return {
      pages,
      annotations: this.state.getSerializedAnnotations(),
      currentId: this.pagesStore.currentId(),
      viewports,
    };
  }

  /**
   * Silently auto-saves changes to IndexedDB when user loses cursor or touch.
   * Does NOT burn annotations into PDF bytes, does NOT reload the viewer, and does NOT flash toasts.
   */
  async autoSaveSilently(): Promise<void> {
    const file = this.files.currentFiles()[0];
    if (!file || this.loading() || !this.state.modified()) {
      return;
    }
    const autoSaveEnabled =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem('ipdfeditor.auto-save') !== 'false'
        : true;
    if (!autoSaveEnabled) {
      return;
    }

    this.state.setIsSaving(true);
    try {
      const editorState = this.getStoredEditorState();
      const pages = editorState.pages ?? [];

      await this.storage.saveDocument(file.name, file.data, editorState);
      await this.recentFiles.addOrUpdate(
        file.name,
        file.data,
        file.sizeBytes,
        pages.length,
        editorState,
      );
      if (this.loadedRef) {
        (this.loadedRef as { editorState?: unknown }).editorState = editorState;
      }
      this.state.markSaved();
    } catch (err) {
      console.warn('[Editor] Auto-save failed silently:', err);
    } finally {
      this.state.setIsSaving(false);
    }
  }

  readonly saving = signal(false);

  /**
   * Manual save triggered by the Save toolbar button or Ctrl/Cmd+S.
   */
  async onManualSaveClick(): Promise<void> {
    if (!this.docName() || this.saving()) {
      return;
    }
    this.saving.set(true);
    try {
      const saved = await this.saveDocumentLocally();
      if (saved) {
        this.toasts.success('Progress saved locally');
      }
    } finally {
      this.saving.set(false);
    }
  }

  /**
   * Saves current document and annotations locally to IndexedDB & Recent Files.
   * Preserves raw PDF data without re-triggering file loading or duplicating annotations.
   */
  async saveDocumentLocally(): Promise<boolean> {
    const file = this.files.currentFiles()[0];
    if (!file) {
      return false;
    }
    this.state.setIsSaving(true);
    try {
      const editorState = this.getStoredEditorState();
      const pages = editorState.pages ?? [];

      await this.recentFiles.addOrUpdate(
        file.name,
        file.data,
        file.sizeBytes,
        pages.length,
        editorState,
      );

      const autoSaveEnabled =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem('ipdfeditor.auto-save') !== 'false'
          : true;
      if (autoSaveEnabled) {
        await this.storage.saveDocument(file.name, file.data, editorState);
      }

      if (this.loadedRef) {
        (this.loadedRef as { editorState?: unknown }).editorState = editorState;
      }
      this.state.markSaved();
      await this.loadRecentEntries();
      return true;
    } catch (err) {
      console.error('[Editor] Could not save document locally:', err);
      const message =
        err instanceof Error ? err.message : 'Could not save changes locally.';
      this.toasts.error(message);
      return false;
    } finally {
      this.state.setIsSaving(false);
    }
  }

  /**
   * Open a new file with unsaved-changes guard.
   * Used by the "Open File" button on desktop and mobile.
   */
  async openNewFile(): Promise<void> {
    if (this.state.modified()) {
      const result = await this.dialog.confirm({
        title: 'Unsaved Changes',
        message:
          'You have unsaved edits in this document. What would you like to do?',
        confirmLabel: 'Save & Open',
        secondaryLabel: "Don't Save",
        cancelLabel: 'Cancel',
        destructive: false,
      });

      if (!result.confirmed && !result.secondary) {
        // User clicked Cancel
        return;
      }

      if (result.confirmed) {
        // User clicked "Save & Open" — save locally without downloading
        const saved = await this.saveDocumentLocally();
        if (!saved) {
          return; // Abort switching if save failed
        }
      }
      // If secondary ("Don't Save"), fall through to file picker
    }

    const picked = await this.files.pickFile(false);
    if (picked.length > 0) {
      await this.files.loadFiles(picked);
    }
  }

  /**
   * Open a specific recent file entry with unsaved-changes guard.
   * If it matches the stored document in IndexedDB, restores it directly.
   * Otherwise opens file picker to reload the document from disk.
   */
  async openRecentFile(entry: RecentFileEntry): Promise<void> {
    if (this.state.modified()) {
      const result = await this.dialog.confirm({
        title: 'Unsaved Changes',
        message:
          'You have unsaved edits in this document. What would you like to do?',
        confirmLabel: 'Save & Open',
        secondaryLabel: "Don't Save",
        cancelLabel: 'Cancel',
        destructive: false,
      });

      if (!result.confirmed && !result.secondary) {
        return;
      }

      if (result.confirmed) {
        const saved = await this.saveDocumentLocally();
        if (!saved) {
          return; // Abort switching if save failed
        }
      }
    }

    // 1. Load document data directly from RecentFilesService
    const recentDoc = await this.recentFiles.getFileData(entry.id) ?? await this.recentFiles.getFileDataByName(entry.name);
    if (recentDoc && recentDoc.data) {
      const blob = new Blob([recentDoc.data], { type: 'application/pdf' });
      const file = new File([blob], recentDoc.name, { type: 'application/pdf' });
      const loaded: LoadedFile = {
        file,
        name: recentDoc.name,
        sizeBytes: recentDoc.data.byteLength,
        data: recentDoc.data,
        loadedAt: Date.now(),
        editorState: recentDoc.editorState,
      };
      this.files.setCurrent([loaded]);
      return;
    }

    // 2. Fallback: Check last-document in storage
    const lastDoc = await this.storage.loadDocument();
    if (lastDoc && lastDoc.name.toLowerCase() === entry.name.toLowerCase()) {
      const blob = new Blob([lastDoc.data], { type: 'application/pdf' });
      const file = new File([blob], lastDoc.name, { type: 'application/pdf' });
      const loaded: LoadedFile = {
        file,
        name: lastDoc.name,
        sizeBytes: lastDoc.data.byteLength,
        data: lastDoc.data,
        loadedAt: Date.now(),
        editorState: lastDoc.editorState,
      };
      this.files.setCurrent([loaded]);
      return;
    }

    // 3. Fallback: Prompt user if file data is not available in storage
    this.toasts.info(`Please select "${entry.name}" from your device to reopen.`);
    const picked = await this.files.pickFile(false);
    if (picked.length > 0) {
      await this.files.loadFiles(picked);
    }
  }

  /** Toggle pinned state for a recent file entry. */
  async togglePin(id: string, event: Event): Promise<void> {
    event.stopPropagation();
    await this.recentFiles.togglePin(id);
    await this.loadRecentEntries();
  }

  onRecentSearchInput(value: string): void {
    this.recentSearch.set(value);
  }

  /** Remove a file from the recent list. */
  async removeRecentEntry(id: string): Promise<void> {
    await this.recentFiles.remove(id);
    await this.loadRecentEntries();
  }

  /** Clear all recent file entries. */
  async clearRecentEntries(): Promise<void> {
    const result = await this.dialog.confirm({
      title: 'Clear Recent Documents',
      message:
        'Are you sure you want to clear your local recent documents history? Files on your device will remain intact.',
      confirmLabel: 'Clear All',
      cancelLabel: 'Cancel',
      destructive: true,
    });
    if (!result.confirmed) {
      return;
    }
    await this.recentFiles.clearAll();
    this.recentEntries.set([]);
    this.toasts.info('Recent history cleared');
  }

  /** Browser close/reload protection when document has unsaved changes. */
  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.state.modified()) {
      event.preventDefault();
    }
  }

  /** Navigate to /tools with unsaved-changes confirmation. */
  async onToolsClick(event: MouseEvent): Promise<void> {
    if (this.state.modified()) {
      event.preventDefault();
      const result = await this.dialog.confirm({
        title: 'Unsaved Changes',
        message:
          'You have unsaved edits in this document. What would you like to do before leaving?',
        confirmLabel: 'Save & Leave',
        secondaryLabel: "Don't Save",
        cancelLabel: 'Cancel',
        destructive: false,
      });

      if (!result.confirmed && !result.secondary) {
        return;
      }

      if (result.confirmed) {
        const saved = await this.saveDocumentLocally();
        if (!saved) {
          return;
        }
      }
      void this.router.navigate(['/tools']);
    }
  }

  private currentStageElement: HTMLElement | null = null;
  private isPinchActive = false;
  private pinchStartDist = 0;
  private pinchStartScale = 1;
  private pinchCurrentScale = 1;
  private pinchTargetPageId = '';
  private pinchFocalPageX = 0;
  private pinchFocalPageY = 0;
  private pinchStartFocalDocX = 0;
  private pinchStartFocalDocY = 0;
  private pinchCurrentMidX = 0;
  private pinchCurrentMidY = 0;
  private pinchInitialStackLeft = 0;
  private pinchInitialStackTop = 0;
  private pinchRafId: number | null = null;

  private onGlobalTouchStart = (event: TouchEvent): void => {
    if (event.touches.length >= 2) {
      const target = event.target as Element | null;
      const insideStage = target?.closest('.editor__canvas-stage');
      if (!insideStage) {
        event.preventDefault();
      }
    }
  };

  private onTouchStart = (event: TouchEvent): void => {
    if (event.touches.length === 2) {
      const t1 = event.touches[0];
      const t2 = event.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      if (dist < 5) {
        return;
      }
      event.preventDefault();

      const stage = this.stageRef()?.nativeElement;
      const stack = this.pagesStackRef()?.nativeElement;
      if (!stage || !stack) {
        return;
      }

      const stageRect = stage.getBoundingClientRect();
      const stackRect = stack.getBoundingClientRect();
      const midX = (t1.clientX + t2.clientX) / 2;
      const midY = (t1.clientY + t2.clientY) / 2;

      // Find the page element directly under the pinch midpoint, or the closest active page
      let targetWrapper = document
        .elementFromPoint(midX, midY)
        ?.closest('.editor__page-wrapper') as HTMLElement | null;

      if (!targetWrapper) {
        const activeId = this.pagesStore.currentId();
        targetWrapper = activeId
          ? stage.querySelector<HTMLElement>(`#page-wrapper-${activeId}`)
          : stage.querySelector<HTMLElement>('.editor__page-wrapper');
      }

      const pageId =
        targetWrapper?.getAttribute('data-page-id') ||
        this.pagesStore.currentId() ||
        '';
      const pageFrame = targetWrapper?.querySelector<HTMLElement>(
        '.editor__page-frame',
      );
      const pageRect = pageFrame
        ? pageFrame.getBoundingClientRect()
        : stackRect;

      const currentScale = this.displaySize()?.scale ?? this.state.zoom();

      // Focal point relative to the specific target page
      const focalPageX = (midX - pageRect.left) / currentScale;
      const focalPageY = (midY - pageRect.top) / currentScale;

      // Physical document coordinates relative to the pages stack root (for live GPU transform)
      const focalDocX = (midX - stackRect.left) / currentScale;
      const focalDocY = (midY - stackRect.top) / currentScale;

      this.isPinchActive = true;
      this.pinchStartDist = dist;
      this.pinchStartScale = currentScale;
      this.pinchCurrentScale = currentScale;
      this.pinchTargetPageId = pageId;
      this.pinchFocalPageX = focalPageX;
      this.pinchFocalPageY = focalPageY;
      this.pinchStartFocalDocX = focalDocX;
      this.pinchStartFocalDocY = focalDocY;
      this.pinchCurrentMidX = midX;
      this.pinchCurrentMidY = midY;
      this.pinchInitialStackLeft = stackRect.left;
      this.pinchInitialStackTop = stackRect.top;
      this.pinchLiveZoom.set(currentScale);

      stack.classList.add('editor__pages-stack--pinching');
    }
  };

  private onTouchMove = (event: TouchEvent): void => {
    if (this.isPinchActive && event.touches.length === 2) {
      event.preventDefault();
      const t1 = event.touches[0];
      const t2 = event.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const ratio = dist / this.pinchStartDist;
      const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
      const minZoom = isMobile ? 0.4 : 0.25;
      const maxZoom = isMobile ? 3.5 : 5.0;
      this.pinchCurrentScale = Math.min(maxZoom, Math.max(minZoom, this.pinchStartScale * ratio));
      this.pinchCurrentMidX = (t1.clientX + t2.clientX) / 2;
      this.pinchCurrentMidY = (t1.clientY + t2.clientY) / 2;
      this.pinchLiveZoom.set(this.pinchCurrentScale);

      if (!this.pinchRafId) {
        this.pinchRafId = requestAnimationFrame(() => {
          this.pinchRafId = null;
          this.applyPinchTransform();
        });
      }
    }
  };

  private applyPinchTransform(): void {
    if (!this.isPinchActive) {
      return;
    }
    const stack = this.pagesStackRef()?.nativeElement;
    if (!stack) {
      return;
    }

    const effectiveRatio = this.pinchCurrentScale / this.pinchStartScale;
    const localFocalX = this.pinchStartFocalDocX * this.pinchStartScale;
    const localFocalY = this.pinchStartFocalDocY * this.pinchStartScale;

    const tx = this.pinchCurrentMidX - this.pinchInitialStackLeft - localFocalX * effectiveRatio;
    const ty = this.pinchCurrentMidY - this.pinchInitialStackTop - localFocalY * effectiveRatio;

    stack.style.transformOrigin = '0 0';
    stack.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${effectiveRatio})`;
  }

  private onTouchEnd = (event: TouchEvent): void => {
    if (this.isPinchActive && event.touches.length < 2) {
      this.isPinchActive = false;
      this.pinchLiveZoom.set(null);
      if (this.pinchRafId) {
        cancelAnimationFrame(this.pinchRafId);
        this.pinchRafId = null;
      }

      const stage = this.stageRef()?.nativeElement;
      const stack = this.pagesStackRef()?.nativeElement;
      if (!stage || !stack) {
        return;
      }

      const finalScale = this.pinchCurrentScale;
      const targetPageId = this.pinchTargetPageId;
      const focalPageX = this.pinchFocalPageX;
      const focalPageY = this.pinchFocalPageY;
      const releaseMidX = this.pinchCurrentMidX;
      const releaseMidY = this.pinchCurrentMidY;

      // Prevent onStageScroll from interfering during commit
      this.isAutoScrolling = true;

      // Clean up temporary GPU styles
      stack.style.transform = '';
      stack.style.transformOrigin = '';
      stack.classList.remove('editor__pages-stack--pinching');

      // Commit final scale and active page
      this.state.setZoom(finalScale);
      if (targetPageId) {
        this.pagesStore.setCurrent(targetPageId);
      }

      // Synchronize exact scroll position after DOM layout renders new page sizes
      requestAnimationFrame(() => {
        const targetWrapper = targetPageId
          ? stage.querySelector<HTMLElement>(`#page-wrapper-${targetPageId}`)
          : null;

        if (targetWrapper) {
          const frame = targetWrapper.querySelector<HTMLElement>(
            '.editor__page-frame',
          );
          const frameRect = frame
            ? frame.getBoundingClientRect()
            : targetWrapper.getBoundingClientRect();

          // Compute exact scroll delta needed to keep focal point under fingers
          const currentFocalScreenX = frameRect.left + focalPageX * finalScale;
          const currentFocalScreenY = frameRect.top + focalPageY * finalScale;

          const deltaX = currentFocalScreenX - releaseMidX;
          const deltaY = currentFocalScreenY - releaseMidY;

          stage.scrollLeft = Math.max(0, Math.round(stage.scrollLeft + deltaX));
          stage.scrollTop = Math.max(0, Math.round(stage.scrollTop + deltaY));
        }

        setTimeout(() => {
          this.isAutoScrolling = false;
          if (targetPageId) {
            this.pagesStore.setCurrent(targetPageId);
          }
        }, 60);
      });
    }
  };

  private observeStage(): void {
    const stage = this.stageRef()?.nativeElement;
    if (this.currentStageElement && this.currentStageElement !== stage) {
      this.currentStageElement.removeEventListener('touchstart', this.onTouchStart);
      this.currentStageElement.removeEventListener('touchmove', this.onTouchMove);
      this.currentStageElement.removeEventListener('touchend', this.onTouchEnd);
      this.currentStageElement.removeEventListener('touchcancel', this.onTouchEnd);
    }
    this.ro?.disconnect();
    this.ro = undefined;
    if (!stage) {
      this.currentStageElement = null;
      return;
    }
    this.currentStageElement = stage;
    stage.addEventListener('touchstart', this.onTouchStart, { passive: false });
    stage.addEventListener('touchmove', this.onTouchMove, { passive: false });
    stage.addEventListener('touchend', this.onTouchEnd, { passive: false });
    stage.addEventListener('touchcancel', this.onTouchEnd, { passive: false });

    this.ro = new ResizeObserver(() => {
      this.stageSize.set({
        width: stage.clientWidth,
        height: stage.clientHeight,
      });
    });
    this.ro.observe(stage);
    this.stageSize.set({
      width: stage.clientWidth,
      height: stage.clientHeight,
    });
  }

  ngOnDestroy(): void {
    if (this.pinchRafId) {
      cancelAnimationFrame(this.pinchRafId);
      this.pinchRafId = null;
    }
    if (this.scrollRafId) {
      cancelAnimationFrame(this.scrollRafId);
      this.scrollRafId = null;
    }
    document.removeEventListener('touchstart', this.onGlobalTouchStart);
    document.removeEventListener('touchmove', this.onGlobalTouchStart);
    if (this.currentStageElement) {
      this.currentStageElement.removeEventListener('touchstart', this.onTouchStart);
      this.currentStageElement.removeEventListener('touchmove', this.onTouchMove);
      this.currentStageElement.removeEventListener('touchend', this.onTouchEnd);
      this.currentStageElement.removeEventListener('touchcancel', this.onTouchEnd);
      this.currentStageElement = null;
    }
    this.ro?.disconnect();
    if (this.docUrl) {
      URL.revokeObjectURL(this.docUrl);
      this.docUrl = null;
    }
    this.viewer.reset();
    this.textEdit.reset();
    this.nativeFonts.set([]);
    if (this.recentPersistTimer !== null) {
      clearTimeout(this.recentPersistTimer);
      this.recentPersistTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.globalKeydownCaptureListener, { capture: true });
    }
    this.state.setAutoSaveHandler(null);
  }

  selectTool(id: PdfToolId): void {
    if (id === 'image') {
      const input = this.imageInputRef()?.nativeElement;
      if (input) {
        input.value = '';
        input.click();
      }
      return;
    }
    if (id === 'signature') {
      this.isSignatureModalOpen.set(true);
      return;
    }
    if (id === 'stamp') {
      this.isStampModalOpen.set(true);
      return;
    }
    if (id === 'shape') {
      const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
      if (!isMobile) {
        this.propertiesPanelCollapsed.set(false);
      }
    }
    this.state.setTool(id);
  }

  async onImageFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    const file = input.files[0];
    if (!file.type.startsWith('image/')) {
      this.toasts.error('Please select a valid image file (PNG, JPEG, WebP, SVG).');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onload = () => {
        const pageId = this.pagesStore.currentId() ?? 'p0';
        const pageIndex = this.pagesStore.currentIndex();
        const pageSize = this.baseSizes().get(pageIndex) || { width: 595, height: 842 };

        const naturalW = img.naturalWidth || 200;
        const naturalH = img.naturalHeight || 150;
        const aspect = naturalW / Math.max(1, naturalH);

        let targetW = Math.min(260, naturalW);
        let targetH = targetW / aspect;
        if (targetH > 220) {
          targetH = 220;
          targetW = targetH * aspect;
        }

        this.state.setPendingPlacement({
          type: 'image',
          dataUrl,
          naturalWidth: naturalW,
          naturalHeight: naturalH,
          width: Math.round(targetW),
          height: Math.round(targetH),
        });
        this.state.setTool('image');
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }

  onSignatureSelected(result: SignatureResult): void {
    this.isSignatureModalOpen.set(false);
    const pageId = this.pagesStore.currentId() ?? 'p0';
    const pageIndex = this.pagesStore.currentIndex();
    const pageSize = this.baseSizes().get(pageIndex) || { width: 595, height: 842 };

    const posX = Math.max(20, Math.round((pageSize.width - result.width) / 2));
    const posY = Math.max(40, Math.round((pageSize.height - result.height) / 2));

    const ann: SignatureAnnotation = {
      id: crypto.randomUUID(),
      type: 'signature',
      pageIndex,
      rect: {
        x: posX,
        y: posY,
        width: result.width,
        height: result.height,
      },
      rotation: 0,
      opacity: 1,
      createdAt: Date.now(),
      dataUrl: result.dataUrl,
      naturalWidth: result.width,
      naturalHeight: result.height,
    };

    this.state.addAnnotation(pageId, ann);
    this.state.setTool('select');
    this.state.selectAnnotation(ann.id);
    this.toasts.success('Signature placed on page.');
  }

  private consumePendingSignature(): void {
    const pending = this.signatureHandoff.peek();
    if (!pending) {
      return;
    }

    const pageId = this.pagesStore.currentId();
    if (!pageId) {
      // Keep the handoff pending until a document is open.
      return;
    }

    const pageIndex = this.pagesStore.currentIndex();
    const pageSize = this.baseSizes().get(pageIndex) || {
      width: 595,
      height: 842,
    };

    const maxWidth = Math.max(80, pageSize.width * 0.5);
    const maxHeight = Math.max(40, pageSize.height * 0.25);
    const scale = Math.min(
      1,
      maxWidth / Math.max(1, pending.width),
      maxHeight / Math.max(1, pending.height),
    );
    const width = Math.max(40, Math.round(pending.width * scale));
    const height = Math.max(20, Math.round(pending.height * scale));

    const ann: SignatureAnnotation = {
      id: crypto.randomUUID(),
      type: 'signature',
      pageIndex,
      rect: {
        x: Math.max(20, Math.round((pageSize.width - width) / 2)),
        y: Math.max(40, Math.round((pageSize.height - height) / 2)),
        width,
        height,
      },
      rotation: 0,
      opacity: 1,
      createdAt: Date.now(),
      dataUrl: pending.dataUrl,
      naturalWidth: pending.width,
      naturalHeight: pending.height,
    };

    this.signatureHandoff.take();
    this.state.addAnnotation(pageId, ann);
    this.state.setTool('select');
    this.state.selectAnnotation(ann.id);
    this.toasts.success('Signature placed. Drag to position it on the page.');
  }

  onStampSelected(result: StampResult): void {
    this.isStampModalOpen.set(false);
    const stampW = Math.max(160, Math.min(260, result.text.length * 14 + 40));
    const stampH = 54;

    this.state.setPendingPlacement({
      type: 'stamp',
      text: result.text,
      color: result.color,
      width: stampW,
      height: stampH,
    });
    this.state.setTool('stamp');
  }

  cancelPendingPlacement(): void {
    this.state.setPendingPlacement(null);
    this.state.setTool('select');
  }

  // ── Native PDF text editing ───────────────────────────────────────────────

  private nativeRunKey(page: EditorPage): string {
    return `${page.sourceIndex}:${page.rotation || 0}`;
  }

  /**
   * Duplicated editor pages share one source page until export, so a native
   * edit would change every copy. Block editing on those pages instead.
   */
  private hasDuplicateSourcePage(page: EditorPage): boolean {
    const pages = this.pagesStore.pages();
    let count = 0;
    for (const candidate of pages) {
      if (candidate.sourceIndex === page.sourceIndex) {
        count++;
        if (count > 1) {
          return true;
        }
      }
    }
    return false;
  }

  getNativeRunsForPage(page: EditorPage): MappedNativeTextRun[] {
    return this.nativeRunsByKey().get(this.nativeRunKey(page)) ?? [];
  }

  /** Remembers the exact lines a block edit wrote, so they stay one section. */
  private setNativeReflowGroup(
    pageIndex: number,
    lines: readonly { readonly objectIndices: readonly number[] }[],
  ): void {
    if (lines.length < 2) {
      return;
    }
    const pointers = new Set<number>();
    for (const line of lines) {
      for (const pointer of line.objectIndices) {
        if (pointer) {
          pointers.add(pointer);
        }
      }
    }
    if (pointers.size === 0) {
      return;
    }
    this.nativeReflowGroups.set(++this.nativeReflowGroupId, {
      pageIndex,
      pointers,
    });
  }

  private clearNativeReflowGroups(pageIndex?: number): void {
    if (pageIndex === undefined) {
      this.nativeReflowGroups.clear();
      return;
    }
    for (const [id, group] of this.nativeReflowGroups) {
      if (group.pageIndex === pageIndex) {
        this.nativeReflowGroups.delete(id);
      }
    }
  }

  /**
   * Re-joins blocks that an edit wrote as one paragraph.
   *
   * `buildTextBlocks` has to guess paragraphs from geometry. A reflowed
   * section can defeat that guess after the commit (different first glyphs,
   * centred lines, or slightly different leading). The committed object
   * handles are exact, so merge those lines back into the section the user
   * actually edited.
   */
  private mergeNativeReflowBlocks(
    blocks: readonly MappedNativeTextBlock[],
    pageIndex: number,
    runs: readonly MappedNativeTextRun[],
  ): MappedNativeTextBlock[] {
    if (this.nativeReflowGroups.size === 0) {
      return [...blocks];
    }
    const present = new Set<number>();
    for (const run of runs) {
      for (const pointer of run.objectIndices) {
        present.add(pointer);
      }
    }
    const groupByPointer = new Map<number, number>();
    for (const [id, group] of this.nativeReflowGroups) {
      if (group.pageIndex !== pageIndex) {
        continue;
      }
      let complete = true;
      for (const pointer of group.pointers) {
        if (!present.has(pointer)) {
          complete = false;
          break;
        }
      }
      if (!complete) {
        this.nativeReflowGroups.delete(id);
        continue;
      }
      for (const pointer of group.pointers) {
        groupByPointer.set(pointer, id);
      }
    }
    if (groupByPointer.size === 0) {
      return [...blocks];
    }

    const groupedLines = new Map<number, MappedNativeTextBlockLine[]>();
    const others: MappedNativeTextBlock[] = [];
    for (const block of blocks) {
      if (block.kind === 'cell') {
        others.push(block);
        continue;
      }
      const lineGroups = block.lines.map((line) => {
        const ids = new Set<number>();
        let ungrouped = false;
        for (const run of line.runs) {
          for (const pointer of run.objectIndices) {
            const id = groupByPointer.get(pointer);
            if (id === undefined) {
              ungrouped = true;
            } else {
              ids.add(id);
            }
          }
        }
        return ids.size === 1 && !ungrouped ? Array.from(ids)[0] : null;
      });
      const first = lineGroups[0];
      if (first === null || lineGroups.some((id) => id !== first)) {
        others.push(block);
        continue;
      }
      const lines = groupedLines.get(first) ?? [];
      lines.push(...block.lines);
      groupedLines.set(first, lines);
    }

    for (const [id, lines] of groupedLines) {
      if (lines.length === 0) {
        continue;
      }
      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const line of lines) {
        const r = line.normRect;
        minX = Math.min(minX, r.x);
        minY = Math.min(minY, r.y);
        maxX = Math.max(maxX, r.x + r.width);
        maxY = Math.max(maxY, r.y + r.height);
      }
      const sorted = [...lines].sort(
        (a, b) => a.normRect.y - b.normRect.y || a.normRect.x - b.normRect.x,
      );
      others.push({
        id: `${pageIndex}:reflow:${id}`,
        pageIndex,
        kind: sorted.length > 1 ? 'paragraph' : 'line',
        lines: sorted,
        normRect: {
          x: minX,
          y: minY,
          width: maxX - minX,
          height: maxY - minY,
        },
        tableRect: null,
        label:
          sorted.length > 1
            ? `Paragraph · ${sorted.length} lines`
            : 'Text line',
      });
    }

    return others.sort(
      (a, b) => a.normRect.y - b.normRect.y || a.normRect.x - b.normRect.x,
    );
  }

  /**
   * Clickable paragraph / line / table-cell groups for a page.
   *
   * Runs are grouped the way a reader sees them: lines share a baseline,
   * paragraphs keep a normal leading and left edge, and multi-column rows are
   * treated as table cells. Quarter-turned pages fall back to run editing
   * because their normalized geometry is rotated.
   */
  getNativeBlocksForPage(page: EditorPage): MappedNativeTextBlock[] {
    if ((page.rotation || 0) % 180 !== 0) {
      return [];
    }
    const runs = this.getNativeRunsForPage(page);
    if (runs.length === 0) {
      return [];
    }
    const cached = this.nativeBlocksCache.get(runs);
    if (cached) {
      return cached;
    }
    const blocks = this.mergeNativeReflowBlocks(
      buildTextBlocks(runs, page.sourceIndex),
      page.sourceIndex,
      runs,
    );
    this.nativeBlocksCache.set(runs, blocks);
    return blocks;
  }

  /** Drops cached runs/blocks for one source page after objects changed. */
  private invalidateNativePage(pageIndex: number): void {
    this.nativeRunsByKey.update((map) => {
      const next = new Map(map);
      for (const key of Array.from(next.keys())) {
        if (key.startsWith(`${pageIndex}:`)) {
          next.delete(key);
        }
      }
      return next;
    });
  }

  private nativeHitNormalized(
    event: MouseEvent,
    page: EditorPage,
  ): { nx: number; ny: number; blocks: MappedNativeTextBlock[] } | null {
    const layer = event.currentTarget as HTMLElement | null;
    if (!layer) {
      return null;
    }
    const rect = layer.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    return {
      nx: (event.clientX - rect.left) / rect.width,
      ny: (event.clientY - rect.top) / rect.height,
      blocks: this.getNativeBlocksForPage(page),
    };
  }

  /** Highlights the whole paragraph/cell the pointer is over. */
  onNativeTextHover(event: PointerEvent, page: EditorPage): void {
    if (this.textEdit.applying() || this.activeNativeEdit()) {
      return;
    }
    const hit = this.nativeHitNormalized(event, page);
    if (!hit) {
      return;
    }
    const block = blockAtPoint(hit.blocks, hit.nx, hit.ny);
    const current = this.hoveredNativeBlock();
    if (!block) {
      if (current) {
        this.hoveredNativeBlock.set(null);
      }
      return;
    }
    if (current?.block.id === block.id && current.pageId === page.id) {
      return;
    }
    this.hoveredNativeBlock.set({ pageId: page.id, block });
  }

  onNativeTextLeave(): void {
    if (this.hoveredNativeBlock()) {
      this.hoveredNativeBlock.set(null);
    }
  }

  /**
   * Breathing room, in CSS pixels, between a section's ink box and its frame.
   *
   * The dashed section markers and the border shown while editing share this
   * one value, so switching into edit mode never makes the frame jump.
   */
  readonly nativeFrameGap = 3;

  /** Ink box of a section expanded by the shared frame gap. */
  nativeFrameRect(
    rect: NormRect,
    page: EditorPage,
  ): { left: number; top: number; width: number; height: number } {
    const size = this.getPageDisplaySize(page);
    const gap = this.nativeFrameGap;
    return {
      left: Math.max(0, rect.x * size.width - gap),
      top: Math.max(0, rect.y * size.height - gap),
      width: rect.width * size.width + gap * 2,
      height: rect.height * size.height + gap * 2,
    };
  }

  /**
   * Frame drawn for a section.
   *
   * While the value is unchanged the frame stays exactly the dashed section
   * marker, so entering edit mode adds no gap around the glyphs. Once the text
   * changes the frame follows the painted text (new lines, wider lines) and
   * grows only when the edit needs more room than the original ink box.
   */
  nativeSectionFrame(
    block: MappedNativeTextBlock,
    page: EditorPage,
  ): { left: number; top: number; width: number; height: number } {
    const base = this.nativeFrameRect(block.normRect, page);
    if (!this.isNativeBlockEditing(block)) {
      return base;
    }
    const edit = this.activeNativeEdit();
    const offsetX = edit?.offsetX ?? 0;
    const offsetY = edit?.offsetY ?? 0;
    const moved = offsetX !== 0 || offsetY !== 0;
    if (
      !edit ||
      (edit.text === edit.initialText && !edit.boxOverridden && !moved)
    ) {
      return base;
    }
    const gap = this.nativeFrameGap;
    const scaleX = edit.scaleX > 0 ? edit.scaleX : 1;
    const inkLeft = edit.inkLeft ?? edit.left;
    const inkRight = edit.inkRight ?? edit.left + edit.width * scaleX;
    const inkTop = edit.inkTop ?? edit.top;
    const inkBottom = edit.inkBottom ?? edit.top + edit.height;
    // A dragged border defines the section box; its text may still be the
    // original value, so the frame has to follow the override width too.
    const boxLeft = edit.boxOverridden
      ? (edit.boxLeft ?? base.left + gap - offsetX) + offsetX
      : null;
    const boxRight = edit.boxOverridden
      ? (edit.boxRight ?? base.left + base.width - gap - offsetX) + offsetX
      : null;
    const exact = edit.boxOverridden || moved;
    const left =
      boxLeft !== null
        ? Math.max(0, boxLeft - gap)
        : exact
          ? inkLeft - gap
          : Math.min(base.left, inkLeft - gap);
    const top = exact ? inkTop - gap : Math.min(base.top, inkTop - gap);
    const right =
      boxRight !== null
        ? boxRight + gap
        : exact
          ? inkRight + gap
          : Math.max(base.left + base.width, inkRight + gap);
    const bottom = exact
      ? inkBottom + gap
      : Math.max(base.top + base.height, inkBottom + gap);
    return { left, top, width: right - left, height: bottom - top };
  }

  /**
   * Starts dragging the left or right border of the open section.
   *
   * `preventDefault` keeps focus in the inline field, so the same editing
   * session continues while the text reflows into the new width.
   */
  onNativeSectionResizeStart(
    event: PointerEvent,
    side: 'left' | 'right',
    block: MappedNativeTextBlock,
    page: EditorPage,
  ): void {
    const active = this.activeNativeEdit();
    if (!active || active.block?.id !== block.id) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    // Start from the border the user grabbed, not the layout's full column
    // width: the visible section frame hugs the text, so using the wider
    // internal box would jump the section to full width on the first move.
    const frame = this.nativeSectionFrame(block, page);
    const gap = this.nativeFrameGap;
    const offsetX = active.offsetX ?? 0;
    this.nativeResize = {
      side,
      pageId: page.id,
      blockId: block.id,
      clientX: event.clientX,
      // Box overrides stay in unshifted layout space; the position offset is
      // applied separately so dragging and resizing can be combined.
      boxLeft: frame.left + gap - offsetX,
      boxRight: Math.max(
        frame.left + gap + 32 - offsetX,
        frame.left + frame.width - gap - offsetX,
      ),
      offsetX,
    };
    (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(
      event.pointerId,
    );
    // Some browsers move focus before the pointerdown default is cancelled.
    // Returning it keeps the same edit session (and caret) alive.
    setTimeout(() => this.nativeTextEditRef()?.focusField(), 0);
  }

  /**
   * Turns a wrapped PDF section back into logical text before resizing.
   *
   * The extracted section stores one hard line break per visual line. Keeping
   * those breaks would only let a point shrink (each line wraps further), never
   * widen. A plain paragraph is joined into one line; a bullet/numbered section
   * joins only its continuation lines, so every point keeps its marker and
   * remains a separate point while still re-wrapping with the new width.
   */
  private nativeReflowParagraphForResize(
    active: ActiveNativeTextEdit,
    dx: number,
  ): ActiveNativeTextEdit {
    if (
      dx === 0 ||
      !active.block ||
      active.text !== active.initialText
    ) {
      return active;
    }
    const lines = active.text.split('\n');
    if (lines.length < 2) {
      return active;
    }
    const merged = reflowSectionLines(lines);
    if (merged === active.text) {
      return active;
    }
    // The field stays focused during the drag, so push the new value into it
    // explicitly; otherwise its stale hard breaks would wrap differently from
    // the frame the drag is producing.
    this.nativeTextEditRef()?.replaceText(merged);
    const selection = this.nativeSelection();
    if (selection?.block?.id === active.block.id) {
      this.nativeSelection.set({ ...selection, text: merged });
    }
    return { ...active, text: merged };
  }

  onNativeSectionResizeMove(event: PointerEvent): void {
    const resize = this.nativeResize;
    const active = this.activeNativeEdit();
    if (!resize || !active?.block || active.block.id !== resize.blockId) {
      return;
    }
    const page = this.pagesStore
      .pages()
      .find((candidate) => candidate.id === resize.pageId);
    if (!page) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const pageWidth = this.getPageDisplaySize(page).width;
    const dx = event.clientX - resize.clientX;
    const minWidth = 72;
    let left = resize.boxLeft;
    let right = resize.boxRight;
    if (resize.side === 'left') {
      left = Math.max(
        -resize.offsetX,
        Math.min(resize.boxRight - minWidth, resize.boxLeft + dx),
      );
    } else {
      right = Math.min(
        pageWidth - resize.offsetX,
        Math.max(resize.boxLeft + minWidth, resize.boxRight + dx),
      );
    }
    const current = this.nativeReflowParagraphForResize(active, dx);
    const block = current.block;
    if (!block) {
      return;
    }
    const layout = this.nativeBlockEditLayout(
      block,
      page,
      {
        fontFamily: current.fontFamily,
        text: current.text,
        bold: current.bold,
        italic: current.italic,
        strokePx: current.strokePx,
        fontIsDocument: current.fontIsDocument,
      },
      {
        boxLeft: left,
        boxRight: right,
        offsetX: current.offsetX,
        offsetY: current.offsetY,
      },
    );
    this.activeNativeEdit.set({
      ...current,
      ...layout,
      boxLeft: left,
      boxRight: right,
      boxOverridden: true,
    });
  }

  onNativeSectionResizeEnd(event: PointerEvent): void {
    if (!this.nativeResize) {
      return;
    }
    this.nativeResize = null;
    (event.currentTarget as HTMLElement | null)?.releasePointerCapture?.(
      event.pointerId,
    );
  }

  /** Starts dragging the section to a new position on the page. */
  onNativeSectionMoveStart(
    event: PointerEvent,
    block: MappedNativeTextBlock,
    page: EditorPage,
  ): void {
    const active = this.activeNativeEdit();
    if (!active || active.block?.id !== block.id) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const frame = this.nativeSectionFrame(block, page);
    this.nativeMove = {
      pageId: page.id,
      blockId: block.id,
      clientX: event.clientX,
      clientY: event.clientY,
      offsetX: active.offsetX ?? 0,
      offsetY: active.offsetY ?? 0,
      frame: { ...frame },
    };
    (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(
      event.pointerId,
    );
    setTimeout(() => this.nativeTextEditRef()?.focusField(), 0);
  }

  onNativeSectionMove(event: PointerEvent): void {
    const move = this.nativeMove;
    const active = this.activeNativeEdit();
    if (!move || !active?.block || active.block.id !== move.blockId) {
      return;
    }
    const page = this.pagesStore
      .pages()
      .find((candidate) => candidate.id === move.pageId);
    if (!page) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const size = this.getPageDisplaySize(page);
    // Keep the dragged section inside the page while it follows the pointer.
    const dx = Math.max(
      -move.frame.left,
      Math.min(
        size.width - (move.frame.left + move.frame.width),
        event.clientX - move.clientX,
      ),
    );
    const dy = Math.max(
      -move.frame.top,
      Math.min(
        size.height - (move.frame.top + move.frame.height),
        event.clientY - move.clientY,
      ),
    );
    const offsetX = move.offsetX + dx;
    const offsetY = move.offsetY + dy;
    const layout = this.nativeBlockEditLayout(
      active.block,
      page,
      {
        fontFamily: active.fontFamily,
        text: active.text,
        bold: active.bold,
        italic: active.italic,
        strokePx: active.strokePx,
        fontIsDocument: active.fontIsDocument,
      },
      {
        boxLeft: active.boxOverridden ? active.boxLeft : undefined,
        boxRight: active.boxOverridden ? active.boxRight : undefined,
        offsetX,
        offsetY,
      },
    );
    this.activeNativeEdit.set({
      ...active,
      ...layout,
      // Keep the unshifted resize overrides; the offsets are applied on top.
      boxLeft: active.boxLeft,
      boxRight: active.boxRight,
      offsetX,
      offsetY,
    });
  }

  onNativeSectionMoveEnd(event: PointerEvent): void {
    if (!this.nativeMove) {
      return;
    }
    this.nativeMove = null;
    (event.currentTarget as HTMLElement | null)?.releasePointerCapture?.(
      event.pointerId,
    );
  }

  /**
   * Whether a block contains the objects the open field is editing.
   *
   * Object handles can outlive a block id when another section's commit makes
   * the page re-extract while this field is still open. Falling back to the
   * handles keeps the active frame attached instead of drawing a second
   * outline around the field.
   */
  private nativeBlockOwnsActive(
    block: MappedNativeTextBlock,
    active: ActiveNativeTextEdit,
  ): boolean {
    if (active.block) {
      if (active.block.id === block.id) {
        return true;
      }
      const hidden = new Set(active.hiddenObjectIndices ?? []);
      if (hidden.size === 0) {
        return false;
      }
      const present = new Set<number>();
      for (const line of block.lines) {
        for (const run of line.runs) {
          for (const pointer of run.objectIndices) {
            present.add(pointer);
          }
        }
      }
      // Every active object must be in this block. A block that only owns a
      // split-off line should not also get the active frame.
      for (const pointer of hidden) {
        if (!present.has(pointer)) {
          return false;
        }
      }
      return true;
    }
    const pointers = active.run.objectIndices;
    if (pointers.length === 0) {
      return false;
    }
    const present = new Set<number>();
    for (const line of block.lines) {
      for (const run of line.runs) {
        for (const pointer of run.objectIndices) {
          present.add(pointer);
        }
      }
    }
    return pointers.every((pointer) => present.has(pointer));
  }

  /** Whether this section is the one currently open in the inline editor. */
  isNativeBlockEditing(block: MappedNativeTextBlock): boolean {
    const active = this.activeNativeEdit();
    if (!active) {
      return false;
    }
    return this.nativeBlockOwnsActive(block, active);
  }

  /**
   * Whether the active field already has a section frame drawn around it.
   * Rotated pages have no blocks, so their run editor draws its own border.
   */
  nativeEditHasMarkedFrame(page: EditorPage): boolean {
    const active = this.activeNativeEdit();
    if (!active || active.pageId !== page.id) {
      return false;
    }
    return this.getNativeBlocksForPage(page).some((block) =>
      this.nativeBlockOwnsActive(block, active),
    );
  }

  /** Label shown in the hover tag over the block that a click will edit. */
  nativeBlockLabel(block: MappedNativeTextBlock): string {
    if (block.kind === 'cell') {
      return 'Table cell · click to edit';
    }
    if (block.kind === 'paragraph') {
      return `${block.label} · click to edit`;
    }
    return 'Text · click to edit';
  }

  /** Boots the PDFium engine and extracts text objects for nearby pages. */
  async activateNativeTextEdit(): Promise<void> {
    const file = this.files.currentFiles()[0];
    if (!file || !this.docName()) {
      return;
    }
    try {
      await this.textEdit.ensureOpen(file.data);
    } catch (error) {
      this.toasts.error(
        error instanceof Error
          ? error.message
          : 'Could not start the PDF text editor.',
      );
      this.state.setTool('select');
      return;
    }

    const pages = this.pagesStore.pages();
    if (pages.length === 0) {
      return;
    }
    // Fonts are catalogued as pages are extracted; this seeds the panel and
    // each extraction below widens the list.
    void this.loadNativeFonts();
    const windowRange = this.renderWindow();
    for (let i = windowRange.min; i <= windowRange.max; i++) {
      const page = pages[i];
      if (page) {
        void this.ensureNativeRuns(page);
      }
    }
  }

  private async loadNativeFonts(): Promise<void> {
    try {
      const fonts = await this.textEdit.listFonts();
      const current = this.nativeFonts();
      const unchanged =
        current.length === fonts.length &&
        current.every(
          (family, index) =>
            family.family === fonts[index].family &&
            family.faces.length === fonts[index].faces.length,
        );
      if (!unchanged) {
        this.nativeFonts.set(fonts);
      }
    } catch {
      this.nativeFonts.set([]);
    }
  }

  private async ensureNativeRuns(page: EditorPage): Promise<void> {
    if (this.textEdit.status() !== 'ready') {
      return;
    }
    const key = this.nativeRunKey(page);
    if (this.nativeRunsByKey().has(key) || this.nativeRunsLoading.has(key)) {
      return;
    }
    this.nativeRunsLoading.add(key);
    try {
      const info = await this.textEdit.extractPage(page.sourceIndex);
      const viewport = await this.viewer.getPageViewport(
        page.sourceIndex,
        page.rotation || 0,
      );
      const mapped: MappedNativeTextRun[] = info.runs.map((run) => ({
        ...run,
        pageId: page.id,
        normRect: pdfRectToNormRect(
          viewport,
          run.bbox.x,
          run.bbox.y,
          run.bbox.width,
          run.bbox.height,
        ),
      }));
      this.nativeRunsByKey.update((map) => {
        const next = new Map(map);
        next.set(key, mapped);
        return next;
      });
      // Extraction registers each page's fonts in the worker.
      void this.loadNativeFonts();
      if (mapped.length === 0 && page.id === this.pagesStore.currentId()) {
        this.toasts.info(
          'No editable text found on this page. Scanned pages need OCR first.',
        );
      } else if (info.warnings.length > 0) {
        console.warn('[NativeTextEdit]', info.warnings.join(' '));
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Could not read the text on this page.';
      this.toasts.error(message);
    } finally {
      this.nativeRunsLoading.delete(key);
    }
  }

  /** Click handler for the transparent native-edit hit layer. */
  onNativeTextClick(event: MouseEvent, page: EditorPage): void {
    void this.handleNativeTextClick(event, page);
  }

  /**
   * Opens the block under the click.
   *
   * When a page has not been extracted yet (first click, or the line right
   * after a commit), the extraction is awaited instead of swallowing the
   * click, so one click always starts editing.
   */
  private async handleNativeTextClick(
    event: MouseEvent,
    page: EditorPage,
  ): Promise<void> {
    if (this.textEdit.applying() || this.nativeClickPending) {
      return;
    }
    const hit = this.nativeHitNormalized(event, page);
    if (!hit) {
      return;
    }
    if (!this.nativeRunsByKey().has(this.nativeRunKey(page))) {
      this.nativeClickPending = true;
      try {
        await this.ensureNativeRuns(page);
      } finally {
        this.nativeClickPending = false;
      }
      if (this.state.tool() !== 'content-edit') {
        return;
      }
    }

    // One click targets the visual block, not the underlying PDF object. That
    // is what makes a whole paragraph (or a table cell) editable at once.
    const blocks = this.getNativeBlocksForPage(page);
    const block = blockAtPoint(blocks, hit.nx, hit.ny);
    // Every text section (single line or paragraph) opens in the block editor
    // so typing wraps inside the section and extra lines can be committed.
    // Table cells keep the run editor: reflowing a cell would cross the grid.
    if (block && block.kind !== 'cell') {
      if (this.hasDuplicateSourcePage(page)) {
        this.toasts.info(
          'This page is duplicated. Native text edits would change every copy, so it is read-only until the duplicate is removed.',
        );
        return;
      }
      this.openNativeBlockEditor(block, page);
      return;
    }

    // Table cell (or a rotated page with no blocks): keep the exact
    // run-level editor.
    let best: MappedNativeTextRun | null = null;
    const candidates = block
      ? block.lines.flatMap((line) => line.runs)
      : this.getNativeRunsForPage(page);
    for (const run of candidates) {
      const r = run.normRect;
      const pad = 0.004;
      if (
        hit.nx >= r.x - pad &&
        hit.nx <= r.x + r.width + pad &&
        hit.ny >= r.y - pad &&
        hit.ny <= r.y + r.height + pad
      ) {
        if (
          !best ||
          r.width * r.height < best.normRect.width * best.normRect.height
        ) {
          best = run;
        }
      }
    }

    if (!best) {
      this.activeNativeEdit.set(null);
      this.nativeSelection.set(null);
      return;
    }
    if (this.hasDuplicateSourcePage(page)) {
      this.toasts.info(
        'This page is duplicated. Native text edits would change every copy, so it is read-only until the duplicate is removed.',
      );
      return;
    }
    this.hoveredNativeBlock.set(null);
    this.openNativeEditor(best, page);
  }

  /**
   * Faux-bold stroke width in display pixels for the inline preview.
   *
   * PDFs emulate bold with a text render mode instead of a bold face, so the
   * preview paints that same stroke when `bold` does not refer to a real face.
   * Used for the first paint, every zoom relayout and the post-font upgrade so
   * those paths cannot diverge.
   */
  private nativeStrokePx(
    run: MappedNativeTextRun,
    page: EditorPage,
    bold: boolean,
  ): number {
    if (bold || !run.strokeBold) {
      return 0;
    }
    const scale = run.matrixScale > 0 ? run.matrixScale : 1;
    return Math.max(
      0.15,
      run.strokeWidth * scale * this.getPageDisplaySize(page).scale,
    );
  }

  /**
   * Places the inline editor on the run's real baseline.
   *
   * The field is a plain `<textarea>`, so the browser lays out its first line
   * from the top of the box. Measuring the font's ascent gives the exact
   * offset between the box top and the baseline, and measuring the text gives
   * a box that fits what the browser actually paints — the PDF advance table
   * (or the fallback font before the embedded face loads) can be a few percent
   * wider, which used to clip the last characters.
   */
  private nativeEditLayout(
    run: MappedNativeTextRun,
    page: EditorPage,
    preview: {
      readonly fontFamily: string;
      readonly text: string;
      readonly bold: boolean;
      readonly italic: boolean;
      readonly strokePx: number;
      readonly fontIsDocument: boolean;
    },
  ): {
    left: number;
    top: number;
    width: number;
    height: number;
    fontSizePx: number;
    scaleX: number;
    backdropRect: {
      left: number;
      top: number;
      width: number;
      height: number;
    };
    backdropRegion: {
      x: number;
      y: number;
      width: number;
      height: number;
    };
  } {
    const size = this.getPageDisplaySize(page);
    // Glyph height follows the matrix's vertical scale; the determinant-based
    // `matrixScale` mixes in the horizontal scale (`Tz`), so it is only the
    // fallback here.
    const verticalScale =
      Math.hypot(run.matrix[2] ?? 0, run.matrix[3] ?? 0) ||
      (run.matrixScale > 0 ? run.matrixScale : 1);
    const horizontalScale =
      Math.hypot(run.matrix[0] ?? 0, run.matrix[1] ?? 0) || verticalScale;
    const nominalFontSizePx = Math.max(
      1,
      Math.min(400, run.fontSize * verticalScale * size.scale),
    );
    const metrics = this.nativeFontMetrics({
      fontFamily: preview.fontFamily,
      fontSizePx: nominalFontSizePx,
      text: preview.text,
      // Calibrate against the run's original string so the size stays stable
      // while the user types characters with different ascenders/descenders.
      referenceText: run.text,
      bold: preview.bold,
      italic: preview.italic,
      strokePx: preview.strokePx,
      // With the document's own program the requested size is already the
      // size the page paints, so calibrating would only move glyph advances.
      // A substitute face still needs the ink-height correction.
      targetInkHeight: preview.fontIsDocument
        ? undefined
        : run.normRect.height * size.height,
    });

    // Place the preview so its glyphs land exactly where the page paints
    // them. The page's box starts at the first inked glyph, which is why the
    // browser's own left bearing is removed below; runs that start with
    // whitespace are the exception (see `leadingWhitespace`).
    const pageInkLeft = run.normRect.x * size.width;
    const pageInkTop = run.normRect.y * size.height;
    const pageInkWidth = run.normRect.width * size.width;
    // With the document face the PDF's own horizontal text scale reproduces
    // every glyph advance exactly, so the text only moves where it is edited.
    const tzScale = verticalScale > 0 ? horizontalScale / verticalScale : 1;
    // PDFium measures a text object from its *text origin* when the string
    // starts with whitespace: the leading spaces advance the pen but leave no
    // ink to trim, so the reported left edge is the origin, not the first
    // glyph. `metrics.inkLeft` is the browser's leading-space advance, and
    // subtracting it too would place the preview one indent to the left of the
    // page — the jump that made indented list items lose their white space.
    const leadingWhitespace = /^\s/.test(run.text);
    // `inkLeft` is the leading advance when the page text starts with
    // whitespace (positive) and the first glyph's side bearing otherwise
    // (negative or zero), so adding only its positive part keeps the fit
    // comparing the same extent the page's box covers.
    const measuredInk = metrics.inkWidth + Math.max(0, metrics.inkLeft);
    let scaleX = tzScale;
    if (!preview.fontIsDocument && measuredInk > 0.5 && pageInkWidth > 0) {
      // A substitute face has different advances; fit its ink box to the
      // run's so the line keeps the page's length.
      const fit = pageInkWidth / measuredInk;
      // A wild ratio means the measurement is unreliable (or the page paints
      // something else); the run's own text scale is the safer fallback.
      if (fit >= 0.5 && fit <= 2) {
        scaleX = fit;
      }
    }

    const backdrop = this.nativeBackdropGeometry(run, size);
    return {
      left: Math.max(
        0,
        pageInkLeft - (leadingWhitespace ? 0 : metrics.inkLeft * scaleX),
      ),
      top: Math.max(0, pageInkTop - (metrics.baselineOffset - metrics.inkAscent)),
      width: Math.max(24, metrics.textWidth + 10),
      height: metrics.lineHeight + 2 + preview.strokePx,
      fontSizePx: metrics.fontSizePx,
      scaleX,
      backdropRect: backdrop.rect,
      backdropRegion: backdrop.region,
    };
  }

  /**
   * Mask box for the run's glyphs: CSS pixels for layout and normalized
   * display coordinates for the PDFium patch render.
   *
   * The inline field is an HTML element, so the browser cannot replace the
   * glyphs inside the canvas. Painting the page's own background over the
   * run's ink box hides them, which is what makes the field read like the
   * text itself rather than an overlay on top of it.
   */
  private nativeBackdropGeometry(
    run: MappedNativeTextRun,
    size: { width: number; height: number },
  ): {
    rect: { left: number; top: number; width: number; height: number };
    region: { x: number; y: number; width: number; height: number };
  } {
    return this.nativeBackdropForRect(run.normRect, size);
  }

  private nativeBackdropForRect(
    box: { x: number; y: number; width: number; height: number },
    size: { width: number; height: number },
  ): {
    rect: { left: number; top: number; width: number; height: number };
    region: { x: number; y: number; width: number; height: number };
  } {
    // A few pixels of padding cover antialiasing and italic overhang.
    const pad = 3;
    const left = Math.max(0, box.x * size.width - pad);
    const top = Math.max(0, box.y * size.height - pad);
    const right = Math.min(
      size.width,
      (box.x + box.width) * size.width + pad,
    );
    const bottom = Math.min(
      size.height,
      (box.y + box.height) * size.height + pad,
    );
    const width = Math.max(0, right - left);
    const height = Math.max(0, bottom - top);
    return {
      rect: { left, top, width, height },
      region: {
        x: size.width > 0 ? left / size.width : 0,
        y: size.height > 0 ? top / size.height : 0,
        width: size.width > 0 ? width / size.width : 0,
        height: size.height > 0 ? height / size.height : 0,
      },
    };
  }

  /** Widest line of an edited block, in CSS pixels. */
  private measureNativeTextWidth(
    text: string,
    fontFamily: string,
    fontSizePx: number,
    bold: boolean,
    italic: boolean,
  ): number {
    if (!text) {
      return 0;
    }
    const ctx = nativeMeasureContext();
    if (!ctx) {
      return text.length * fontSizePx * 0.6;
    }
    try {
      ctx.font =
        `${italic ? 'italic ' : ''}${bold ? '700' : '400'} ` +
        `${fontSizePx}px ${fontFamily}`;
      // The field disables kerning to match PDF glyph advances, so the wrapper
      // must measure without kerning too or it predicts a narrower line than
      // the textarea paints.
      ctx.fontKerning = 'none';
      return ctx.measureText(text).width;
    } catch {
      return text.length * fontSizePx * 0.6;
    }
  }

  /**
   * Ink ascent/descent of one rendered line, in CSS pixels.
   *
   * Unlike the font box, this is the extent of the glyphs that are actually
   * painted, which is what the section frame must hug. Empty lines have no ink.
   */
  private nativeLineInk(
    text: string,
    fontFamily: string,
    fontSizePx: number,
    bold: boolean,
    italic: boolean,
  ): { ascent: number; descent: number } {
    if (!text) {
      return { ascent: 0, descent: 0 };
    }
    const ctx = nativeMeasureContext();
    if (!ctx) {
      return { ascent: fontSizePx * 0.8, descent: 0 };
    }
    try {
      ctx.font =
        `${italic ? 'italic ' : ''}${bold ? '700' : '400'} ` +
        `${fontSizePx}px ${fontFamily}`;
      ctx.fontKerning = 'none';
      const measured = ctx.measureText(text);
      const ascent =
        Number.isFinite(measured.actualBoundingBoxAscent) &&
        measured.actualBoundingBoxAscent > 0
          ? measured.actualBoundingBoxAscent
          : fontSizePx * 0.8;
      const descent =
        Number.isFinite(measured.actualBoundingBoxDescent) &&
        measured.actualBoundingBoxDescent > 0
          ? measured.actualBoundingBoxDescent
          : 0;
      return { ascent, descent };
    } catch {
      return { ascent: fontSizePx * 0.8, descent: 0 };
    }
  }

  /**
   * Right edge (normalized) that added text may flow to.
   *
   * A short paragraph should not wrap at its own footprint: the page's text
   * frame (and the column it belongs to) sets the width. A right-hand column
   * caps the flow so two-column pages do not run across the gutter.
   */
  private nativeSectionFlowRight(
    block: MappedNativeTextBlock,
    page: EditorPage,
  ): number {
    const ownRight = block.normRect.x + block.normRect.width;
    const blockTop = block.normRect.y;
    const blockBottom = blockTop + block.normRect.height;
    const blocks = this.getNativeBlocksForPage(page);
    let pageRight = ownRight;
    let textLeft = block.normRect.x;
    let rightColumnStart = Number.POSITIVE_INFINITY;
    // Only narrow sections can have a right-hand column beside them; a
    // full-width paragraph already defines the page's text edge.
    const detectColumns = block.normRect.width < 0.7;
    const columnThreshold =
      block.normRect.x + Math.max(0.08, block.normRect.width * 0.8);
    const nearbyHeight = Math.max(0.05, block.normRect.height * 1.5);
    for (const other of blocks) {
      const right = other.normRect.x + other.normRect.width;
      // Table cells do not form a body column, but their right edge still
      // shows where the page's text area ends.
      pageRight = Math.max(pageRight, right);
      if (other.kind === 'cell') {
        continue;
      }
      textLeft = Math.min(textLeft, other.normRect.x);
      // A block on a different part of the page (header, footer, caption
      // below) is not a second column; only nearby text can set a gutter.
      const gap = Math.max(
        0,
        other.normRect.y - blockBottom,
        blockTop - (other.normRect.y + other.normRect.height),
      );
      if (
        detectColumns &&
        gap <= nearbyHeight &&
        other.normRect.x > columnThreshold
      ) {
        rightColumnStart = Math.min(rightColumnStart, other.normRect.x);
      }
    }
    // No block proves where the text area ends to the right: mirror the page's
    // left text margin so the section can grow to the page's text width.
    pageRight = Math.max(pageRight, 1 - textLeft);
    if (Number.isFinite(rightColumnStart)) {
      const gutter = 0.015;
      return Math.min(
        pageRight,
        Math.max(ownRight, rightColumnStart - gutter),
      );
    }
    return pageRight;
  }

  /** Run that carries most of a line's characters (its visible style). */
  private nativeDominantRun(line: MappedNativeTextBlockLine): MappedNativeTextRun {
    let best = line.runs[0];
    let bestLength = -1;
    for (const run of line.runs) {
      const length = run.text.trim().length;
      if (length > bestLength) {
        bestLength = length;
        best = run;
      }
    }
    return best;
  }

  /**
   * The page's full text area in page CSS pixels.
   *
   * The editor has no explicit page margins, so the outermost text edges on the
   * page define them; the right side mirrors the left margin when no block
   * reaches the paper edge.
   */
  private nativePageTextFrame(
    block: MappedNativeTextBlock,
    page: EditorPage,
  ): { left: number; right: number } {
    const size = this.getPageDisplaySize(page);
    let left = block.normRect.x;
    let right = block.normRect.x + block.normRect.width;
    for (const other of this.getNativeBlocksForPage(page)) {
      left = Math.min(left, other.normRect.x);
      right = Math.max(right, other.normRect.x + other.normRect.width);
    }
    right = Math.max(right, 1 - left);
    // A lone title or caption does not define page margins. Fall back to a
    // normal text inset so "full page width" still means the page, not the
    // width of that one short block.
    if (right - left < 0.5) {
      const inset = 0.07;
      left = inset;
      right = 1 - inset;
    }
    return {
      left: Math.max(0, left * size.width),
      right: Math.min(size.width, right * size.width),
    };
  }

  /** Horizontal bounds of the text column the block sits in (normalized). */
  private nativeBlockColumn(
    block: MappedNativeTextBlock,
    page: EditorPage,
  ): { left: number; right: number } {
    const ownLeft = block.normRect.x;
    const ownRight = ownLeft + block.normRect.width;
    let left = ownLeft;
    for (const other of this.getNativeBlocksForPage(page)) {
      if (other.kind === 'cell') {
        continue;
      }
      const otherLeft = other.normRect.x;
      const otherRight = otherLeft + other.normRect.width;
      if (otherLeft < ownRight && otherRight > ownLeft) {
        left = Math.min(left, otherLeft);
      }
    }
    return { left, right: this.nativeSectionFlowRight(block, page) };
  }

  /**
   * Detects left/center/right alignment from the section's own line edges and
   * the text frame around it.
   *
   * Line edges are decisive: a paragraph whose lines share a left edge stays
   * left-aligned even when its page margins happen to be symmetric. Centering
   * is only reported with real evidence — ragged lines around a shared center,
   * or a short line centred inside a wider block.
   */
  private nativeBlockAlignment(
    block: MappedNativeTextBlock,
    page: EditorPage,
  ): NativeTextAlign {
    const size = this.getPageDisplaySize(page);
    const lines = block.lines;
    const lineHeightPx = this.nativeBlockLineHeightPx(block, page);
    const lineHeightNorm = Math.max(
      0.005,
      lineHeightPx / Math.max(1, size.height),
    );
    const tolerance = Math.max(0.008, lineHeightNorm * 0.7);
    // Line edges must agree far more tightly than "half a line": centred lines
    // of similar length can shift their left edge by several points while the
    // block is still centred, and that must not read as a left-aligned edge.
    const edgeTolerance = Math.max(
      0.0015,
      Math.min(
        0.005,
        ((lineHeightPx / 1.2) / Math.max(1, size.width)) * 0.15,
      ),
    );
    const lefts = lines.map((line) => line.normRect.x);
    const rights = lines.map(
      (line) => line.normRect.x + line.normRect.width,
    );
    const centers = lines.map(
      (line) => line.normRect.x + line.normRect.width / 2,
    );
    const spread = (values: readonly number[]): number =>
      Math.max(...values) - Math.min(...values);
    const boxLeft = Math.min(...lefts);
    const boxRight = Math.max(...rights);
    const boxCenter = (boxLeft + boxRight) / 2;
    const leftSpread = spread(lefts);
    const rightSpread = spread(rights);
    const centerSpread = spread(centers);

    // The section's own line edges decide first. Left-aligned paragraphs often
    // have ragged right edges, and their symmetric page margins must not read
    // as centering. Lines of equal width (both edges agree) are ambiguous: a
    // centred title with two same-length lines looks identical to a short left
    // block, so that case falls through to the page-context checks below.
    if (lines.length > 1) {
      const equalLeft = leftSpread <= edgeTolerance;
      const equalRight = rightSpread <= edgeTolerance;
      if (equalLeft && !equalRight) {
        return 'left';
      }
      if (equalRight && !equalLeft) {
        return 'right';
      }
      if (!equalLeft && !equalRight && centerSpread <= tolerance) {
        return 'center';
      }
    }

    const blocks = this.getNativeBlocksForPage(page).filter(
      (other) => other.id !== block.id && other.kind !== 'cell',
    );

    // The page's text frame. When no block defines the right edge, mirroring
    // the left text margin gives the width the page's own text area implies.
    let frameLeft = boxLeft;
    let frameRight = boxRight;
    for (const other of blocks) {
      frameLeft = Math.min(frameLeft, other.normRect.x);
      frameRight = Math.max(
        frameRight,
        other.normRect.x + other.normRect.width,
      );
    }
    frameRight = Math.max(frameRight, 1 - frameLeft);
    const frameWidth = Math.max(0.0001, frameRight - frameLeft);
    const paddingFloor = Math.max(tolerance * 2, lineHeightNorm * 1.5);

    // A short line centred inside a clearly wider, also-centred block is a
    // title or caption: the strongest centering signal for a single line.
    for (const other of blocks) {
      const otherLeft = other.normRect.x;
      const otherRight = otherLeft + other.normRect.width;
      const otherCenter = (otherLeft + otherRight) / 2;
      if (
        Math.abs(otherCenter - boxCenter) <= tolerance * 2 &&
        boxLeft - otherLeft >= paddingFloor &&
        otherRight - boxRight >= paddingFloor &&
        otherRight - otherLeft > boxRight - boxLeft
      ) {
        return 'center';
      }
    }

    // Body text that shares the page's left text edge stays left-aligned.
    if (
      blocks.some(
        (other) => Math.abs(other.normRect.x - boxLeft) <= edgeTolerance,
      )
    ) {
      return 'left';
    }

    const leftMargin = boxLeft - frameLeft;
    const rightMargin = frameRight - boxRight;
    if (leftMargin <= paddingFloor) {
      return 'left';
    }
    if (Math.abs(boxRight - frameRight) <= edgeTolerance * 2) {
      return 'right';
    }
    // A lone short line with even margins inside the text frame is a centred
    // title; every other ambiguous case stays left-aligned.
    if (
      leftMargin > paddingFloor &&
      rightMargin > paddingFloor &&
      Math.abs(leftMargin - rightMargin) <=
        Math.max(tolerance * 2, lineHeightNorm) &&
      boxRight - boxLeft < frameWidth * 0.85
    ) {
      return 'center';
    }
    return 'left';
  }

  /** Leading between two consecutive block lines, in CSS pixels. */
  private nativeBlockLineHeightPx(block: MappedNativeTextBlock, page: EditorPage): number {
    // Matrix translations are in page points, so one display scale converts
    // the exact baseline delta; bbox tops wobble with ascenders/descenders.
    const size = this.getPageDisplaySize(page);
    return Math.max(4, this.nativeBlockLineHeightPt(block) * size.scale);
  }

  /** Leading between block lines in PDF points (matrix space). */
  private nativeBlockLineHeightPt(block: MappedNativeTextBlock): number {
    const baselines = block.lines.map((line) => line.runs[0].matrix[5] ?? 0);
    const deltas: number[] = [];
    for (let i = 1; i < baselines.length; i++) {
      const delta = baselines[i - 1] - baselines[i];
      if (delta > 0) {
        deltas.push(delta);
      }
    }
    if (deltas.length === 0) {
      const run = block.lines[0].runs[0];
      const scale = run.matrixScale > 0 ? run.matrixScale : 1;
      return Math.max(1, run.fontSize * scale * 1.2);
    }
    deltas.sort((a, b) => a - b);
    return deltas[Math.floor(deltas.length / 2)];
  }

  /**
   * Lays out the whole-block field on the paragraph's first baseline and real
   * leading, so every line sits where the page paints it.
   */
  private nativeBlockEditLayout(
    block: MappedNativeTextBlock,
    page: EditorPage,
    preview: {
      readonly fontFamily: string;
      readonly text: string;
      readonly bold: boolean;
      readonly italic: boolean;
      readonly strokePx: number;
      readonly fontIsDocument: boolean;
    },
    overrideBox?: {
      readonly boxLeft?: number;
      readonly boxRight?: number;
      readonly offsetX?: number;
      readonly offsetY?: number;
    },
  ): {
    left: number;
    top: number;
    width: number;
    height: number;
    boxLeft: number;
    boxRight: number;
    /** Edges of the text column the section flows inside, page CSS px. */
    flowLeftPx: number;
    flowRightPx: number;
    fontSizePx: number;
    scaleX: number;
    lineHeightPx: number;
    align: NativeTextAlign;
    /** Painted extent of the current text, in page-frame CSS pixels. */
    inkLeft: number;
    inkRight: number;
    inkTop: number;
    inkBottom: number;
    backdropRect: {
      left: number;
      top: number;
      width: number;
      height: number;
    };
    backdropRegion: {
      x: number;
      y: number;
      width: number;
      height: number;
    };
  } {
    const size = this.getPageDisplaySize(page);
    const firstLine = block.lines[0];
    const styleRun = this.nativeDominantRun(firstLine);
    const verticalScale =
      Math.hypot(styleRun.matrix[2] ?? 0, styleRun.matrix[3] ?? 0) ||
      (styleRun.matrixScale > 0 ? styleRun.matrixScale : 1);
    const nominalFontSizePx = Math.max(
      1,
      Math.min(400, styleRun.fontSize * verticalScale * size.scale),
    );
    const metrics = this.nativeFontMetrics({
      fontFamily: preview.fontFamily,
      fontSizePx: nominalFontSizePx,
      text: firstLine.text,
      referenceText: firstLine.text,
      bold: preview.bold,
      italic: preview.italic,
      strokePx: preview.strokePx,
      targetInkHeight: preview.fontIsDocument
        ? undefined
        : firstLine.normRect.height * size.height,
    });

    const blockTops = block.lines.map((line) => line.normRect.y * size.height);
    const firstInkTop = blockTops[0];
    const firstBaseline = firstInkTop + metrics.inkAscent;
    let lineHeightPx = this.nativeBlockLineHeightPx(block, page);
    lineHeightPx = Math.max(metrics.lineHeight * 0.9, lineHeightPx);
    // `baselineOffset` describes a `line-height: 1` box. Shifting to the
    // block's real leading adds half of the extra space above the first line.
    const top = Math.max(
      0,
      firstBaseline -
        (metrics.baselineOffset + (lineHeightPx - metrics.fontSizePx) / 2),
    );

    // Match the PDF's horizontal text scale. A substitute face (before the
    // embedded program loads, or a non-embedded base font) also needs its ink
    // fitted to the first line, or selections drift away from the page glyphs.
    const horizontalScale =
      Math.hypot(styleRun.matrix[0] ?? 0, styleRun.matrix[1] ?? 0) ||
      verticalScale;
    const pageInkLeft = firstLine.normRect.x * size.width;
    const pageInkWidth = firstLine.normRect.width * size.width;
    const tzScale = verticalScale > 0 ? horizontalScale / verticalScale : 1;
    const leadingWhitespace = /^\s/.test(firstLine.text);
    const measuredInk = metrics.inkWidth + Math.max(0, metrics.inkLeft);
    let scaleX = tzScale;
    if (!preview.fontIsDocument && measuredInk > 0.5 && pageInkWidth > 0) {
      const fit = pageInkWidth / measuredInk;
      if (fit >= 0.5 && fit <= 2) {
        scaleX = fit;
      }
    }
    // Start left-aligned text on the run's real origin. Centered and
    // right-aligned sections need the whole column box so CSS can align them.
    const originLeft = Math.max(
      0,
      pageInkLeft - (leadingWhitespace ? 0 : metrics.inkLeft * scaleX),
    );
    // A short section may use the whole column it sits in, not just its own
    // half-width. The flow edge also stops at a right-hand column's gutter.
    const align = this.nativeBlockAlignment(block, page);
    const column = this.nativeBlockColumn(block, page);
    let flowLeft = column.left * size.width;
    let flowRight = column.right * size.width;
    let left = originLeft;
    let boxRight = flowRight;
    if (align === 'center') {
      const centers = block.lines
        .map(
          (line) =>
            (line.normRect.x + line.normRect.width / 2) * size.width,
        )
        .sort((a, b) => a - b);
      const centerPx = centers[Math.floor(centers.length / 2)];
      // Page-centered content gets the page's full text box, not just its own
      // narrow footprint, so added text can use the whole line.
      if (Math.abs(centerPx / Math.max(1, size.width) - 0.5) <= 0.08) {
        let globalLeft = block.normRect.x;
        let globalRight = block.normRect.x + block.normRect.width;
        for (const other of this.getNativeBlocksForPage(page)) {
          globalLeft = Math.min(globalLeft, other.normRect.x);
          globalRight = Math.max(
            globalRight,
            other.normRect.x + other.normRect.width,
          );
        }
        flowLeft = globalLeft * size.width;
        flowRight = globalRight * size.width;
      }
      const half = Math.max(
        16,
        Math.min(centerPx - flowLeft, flowRight - centerPx),
      );
      left = centerPx - half;
      boxRight = centerPx + half;
    } else if (align === 'right') {
      const rights = block.lines
        .map(
          (line) =>
            (line.normRect.x + line.normRect.width) * size.width,
        )
        .sort((a, b) => a - b);
      // Right-aligned text grows to the left, so the field reaches the page's
      // left text edge instead of wrapping at the section's own footprint.
      let frameLeft = block.normRect.x;
      for (const other of this.getNativeBlocksForPage(page)) {
        frameLeft = Math.min(frameLeft, other.normRect.x);
      }
      left = Math.min(flowLeft, Math.max(0, frameLeft * size.width));
      boxRight = rights[Math.floor(rights.length / 2)];
    }
    // Dragging a section border overrides the inferred box while keeping the
    // opposite edge (and therefore the alignment anchor) fixed.
    if (overrideBox?.boxLeft !== undefined) {
      left = overrideBox.boxLeft;
    }
    if (overrideBox?.boxRight !== undefined) {
      boxRight = overrideBox.boxRight;
    }
    left = Math.max(0, left);
    boxRight = Math.max(left + 32, boxRight);
    // Widths inside the field are unscaled font pixels; the host is scaled by
    // `scaleX` onto the page.
    const contentWidth = Math.max(
      32,
      (Math.max(left + 1, boxRight) - left) / Math.max(0.1, scaleX) + 2,
    );
    const wrappedLines = this.wrapNativeBlockText(preview.text, contentWidth, {
      fontFamily: preview.fontFamily,
      fontSizePx: metrics.fontSizePx,
      bold: preview.bold,
      italic: preview.italic,
    });
    // Widest painted line: the section frame hugs the text and only grows when
    // the edit actually needs more room than the original ink box.
    const widestLinePx = wrappedLines.reduce(
      (widest, line) =>
        Math.max(
          widest,
          this.measureNativeTextWidth(
            line,
            preview.fontFamily,
            metrics.fontSizePx,
            preview.bold,
            preview.italic,
          ),
        ),
      0,
    );
    const inkOffset =
      align === 'center'
        ? Math.max(0, (contentWidth - widestLinePx) / 2)
        : align === 'right'
          ? Math.max(0, contentWidth - widestLinePx)
          : 0;
    const inkLeft = left + inkOffset * scaleX;
    const inkRight = inkLeft + widestLinePx * scaleX;
    // Vertical ink of the painted lines, so the frame gap around the text is
    // the same while editing as the dashed section marker (no line-box or
    // field padding leaks into the border).
    const firstLineInk = this.nativeLineInk(
      wrappedLines[0] ?? '',
      preview.fontFamily,
      metrics.fontSizePx,
      preview.bold,
      preview.italic,
    );
    const lastLineInk = this.nativeLineInk(
      wrappedLines[wrappedLines.length - 1] ?? '',
      preview.fontFamily,
      metrics.fontSizePx,
      preview.bold,
      preview.italic,
    );
    const lastBaseline =
      firstBaseline + (wrappedLines.length - 1) * lineHeightPx;
    const inkTop = Math.min(
      firstInkTop,
      firstBaseline - Math.max(metrics.inkAscent, firstLineInk.ascent),
    );
    const inkBottom = lastBaseline + lastLineInk.descent;
    const lineCount = Math.max(wrappedLines.length, block.lines.length, 1);
    const blockBottom = Math.max(
      ...block.lines.map(
        (line) => (line.normRect.y + line.normRect.height) * size.height,
      ),
    );
    const height = Math.max(
      lineCount * lineHeightPx,
      blockBottom - firstInkTop,
      metrics.lineHeight,
    );

    const offsetX = overrideBox?.offsetX ?? 0;
    const offsetY = overrideBox?.offsetY ?? 0;
    const shiftedBoxLeft = left + offsetX;
    const shiftedBoxRight =
      left + Math.max(32, contentWidth) * Math.max(0.1, scaleX) + offsetX;
    const movedLeft = left + offsetX;
    const movedTop = top + offsetY;
    const movedInkLeft = inkLeft + offsetX;
    const movedInkRight = inkRight + offsetX;
    const movedInkTop = inkTop + offsetY;
    const movedInkBottom = inkBottom + offsetY;
    const backdrop = this.nativeBackdropForRect(block.normRect, size);
    return {
      left: movedLeft,
      top: movedTop,
      width: Math.max(32, contentWidth),
      height: Math.max(metrics.lineHeight, height) + 4,
      boxLeft: shiftedBoxLeft,
      boxRight: shiftedBoxRight,
      flowLeftPx: flowLeft + offsetX,
      flowRightPx: flowRight + offsetX,
      fontSizePx: metrics.fontSizePx,
      scaleX,
      lineHeightPx,
      align,
      inkLeft: movedInkLeft,
      inkRight: movedInkRight,
      inkTop: movedInkTop,
      inkBottom: movedInkBottom,
      // The mask stays over the page's original glyphs; the moved preview is
      // painted separately, so shifting the mask would uncover the old text.
      backdropRect: backdrop.rect,
      backdropRegion: backdrop.region,
    };
  }

  /** Opens the whole paragraph / table cell in one inline field. */
  private openNativeBlockEditor(
    block: MappedNativeTextBlock,
    page: EditorPage,
  ): void {
    const firstLine = block.lines[0];
    const styleRun = this.nativeDominantRun(firstLine);
    const originRun = firstLine.runs[0];
    const scale = styleRun.matrixScale > 0 ? styleRun.matrixScale : 1;
    const effectiveFontSize = Math.round(styleRun.fontSize * scale * 100) / 100;
    const faceBold = styleRun.fontBold;
    const faceItalic = styleRun.fontItalic;
    const fallbackFamily = this.nativeFontFamily(styleRun.fontFamily, styleRun.fontName);
    const strokePx = this.nativeStrokePx(styleRun, page, faceBold);
    const initialText = block.lines.map((line) => line.text).join('\n');
    const hiddenObjectIndices = Array.from(
      new Set(block.lines.flatMap((line) => line.runs.flatMap((run) => run.objectIndices))),
    );

    const layout = this.nativeBlockEditLayout(block, page, {
      fontFamily: fallbackFamily,
      text: initialText,
      bold: faceBold,
      italic: faceItalic,
      strokePx,
      fontIsDocument: false,
    });

    this.hoveredNativeBlock.set(null);
    this.nativeSelection.set({
      pageId: page.id,
      pageIndex: block.pageIndex,
      objectIndices: hiddenObjectIndices,
      baseMatrix: originRun.matrix,
      matrixScale: scale,
      objectFontSize: styleRun.fontSize,
      effectiveFontSize,
      text: initialText,
      fontName: styleRun.fontName,
      style: {
        fontFamily: 'original',
        fontSize: effectiveFontSize,
        bold: faceBold,
        italic: faceItalic,
        underline: false,
        strikethrough: false,
        color: styleRun.color,
      },
      lineTargets: block.lines.map((line) => {
        const lineStyle = this.nativeDominantRun(line);
        return {
          objectIndices: line.runs.flatMap((item) => item.objectIndices),
          matrix: line.runs[0].matrix,
          objectFontSize: lineStyle.fontSize,
          matrixScale:
            lineStyle.matrixScale > 0 ? lineStyle.matrixScale : 1,
          text: line.text,
          bold: lineStyle.fontBold,
          italic: lineStyle.fontItalic,
          color: lineStyle.color,
        };
      }),
      styleDirty: false,
      block,
      align: layout.align,
      wrapWidth: layout.width,
      leftFramePx: layout.flowLeftPx,
      rightFramePx: layout.flowRightPx,
      preview: {
        fontFamily: fallbackFamily,
        fontSizePx: layout.fontSizePx,
        bold: faceBold,
        italic: faceItalic,
      },
      scaleX: layout.scaleX,
      pageScale: this.getPageDisplaySize(page).scale,
    });
    this.activeNativeEdit.set({
      run: styleRun,
      block,
      hiddenObjectIndices,
      multiline: true,
      pageId: page.id,
      ...layout,
      initialText,
      text: initialText,
      fontFamily: fallbackFamily,
      fontIsDocument: false,
      backdrop: this.sampleRunBackdrop(originRun, page),
      color: `rgba(${styleRun.color.r}, ${styleRun.color.g}, ${styleRun.color.b}, ${
        styleRun.color.a / 255
      })`,
      bold: faceBold,
      italic: faceItalic,
      strokePx,
    });

    void this.textEdit.ensureFontFace(styleRun.fontName, styleRun.text).then((handle) => {
      const active = this.activeNativeEdit();
      if (!handle || !active || active.block?.id !== block.id) {
        return;
      }
      const current = this.pagesStore.pages().find((p) => p.id === page.id) ?? page;
      const family = `${handle.css}, ${fallbackFamily}`;
      const previewBold = faceBold || handle.bold;
      const previewItalic = faceItalic || handle.italic;
      const nextStrokePx = this.nativeStrokePx(styleRun, current, previewBold);
      const nextLayout = this.nativeBlockEditLayout(
        block,
        current,
        {
          fontFamily: family,
          text: active.text,
          bold: previewBold,
          italic: previewItalic,
          strokePx: nextStrokePx,
          fontIsDocument: true,
        },
        active.boxOverridden ||
        active.offsetX !== undefined ||
        active.offsetY !== undefined
          ? {
              boxLeft: active.boxOverridden
                ? (active.boxLeft ?? 0) + (active.offsetX ?? 0)
                : undefined,
              boxRight: active.boxOverridden
                ? (active.boxRight ?? 0) + (active.offsetX ?? 0)
                : undefined,
              offsetX: active.offsetX,
              offsetY: active.offsetY,
            }
          : undefined,
      );
      this.activeNativeEdit.set({
        ...active,
        ...nextLayout,
        fontFamily: family,
        fontIsDocument: true,
        bold: previewBold,
        italic: previewItalic,
        strokePx: nextStrokePx,
        boxLeft: active.boxLeft,
        boxRight: active.boxRight,
      });
      this.nativeSelection.update((selection) =>
        selection?.block?.id === block.id
          ? {
              ...selection,
              wrapWidth: nextLayout.width,
              boxLeft: active.boxOverridden
                ? nextLayout.boxLeft
                : selection.boxLeft,
              boxRight: active.boxOverridden
                ? nextLayout.boxRight
                : selection.boxRight,
              preview: {
                fontFamily: family,
                fontSizePx: nextLayout.fontSizePx,
                bold: previewBold,
                italic: previewItalic,
              },
              scaleX: nextLayout.scaleX,
              pageScale: this.getPageDisplaySize(current).scale,
            }
          : selection,
      );
    });
  }

  /**
   * Flat colour the page paints behind a run, sampled from its canvas.
   *
   * This is only the instantaneous fallback shown while the exact PDFium
   * patch (`NativeTextBackdropComponent`) renders, so flat paper looks masked
   * immediately. Samples come from a ring around the glyph box, so the run's
   * own ink and the antialiasing halo do not skew the estimate.
   */
  private sampleRunBackdrop(
    run: MappedNativeTextRun,
    page: EditorPage,
  ): string | null {
    if (typeof document === 'undefined') {
      return null;
    }
    const wrapper = document.getElementById(`page-wrapper-${page.id}`);
    const canvases = wrapper?.querySelectorAll<HTMLCanvasElement>(
      'app-pdf-page canvas, app-native-page-render canvas',
    );
    if (!canvases?.length) {
      return null;
    }

    // The PDFium overlay is painted after the pdf.js canvas, so the last
    // non-empty one is what the user actually sees under the run.
    let canvas: HTMLCanvasElement | null = null;
    for (const candidate of Array.from(canvases)) {
      if (candidate.width > 0 && candidate.height > 0) {
        canvas = candidate;
      }
    }
    if (!canvas) {
      return null;
    }

    const bounds = canvas.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) {
      return null;
    }
    const pixelsPerCssX = canvas.width / bounds.width;
    const pixelsPerCssY = canvas.height / bounds.height;
    if (
      !Number.isFinite(pixelsPerCssX) ||
      !Number.isFinite(pixelsPerCssY) ||
      pixelsPerCssX <= 0 ||
      pixelsPerCssY <= 0
    ) {
      return null;
    }

    const box = run.normRect;
    const boxLeft = box.x * bounds.width;
    const boxTop = box.y * bounds.height;
    const boxRight = (box.x + box.width) * bounds.width;
    const boxBottom = (box.y + box.height) * bounds.height;
    const pad = 8;
    const x0 = Math.max(0, Math.floor((boxLeft - pad) * pixelsPerCssX));
    const y0 = Math.max(0, Math.floor((boxTop - pad) * pixelsPerCssY));
    const x1 = Math.min(
      canvas.width,
      Math.ceil((boxRight + pad) * pixelsPerCssX),
    );
    const y1 = Math.min(
      canvas.height,
      Math.ceil((boxBottom + pad) * pixelsPerCssY),
    );
    const width = x1 - x0;
    const height = y1 - y0;
    if (width <= 0 || height <= 0) {
      return null;
    }

    let pixels: Uint8ClampedArray;
    try {
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) {
        return null;
      }
      pixels = context.getImageData(x0, y0, width, height).data;
    } catch {
      // Tainted or detached canvas: keep the transparent field.
      return null;
    }

    const samples: ColorSample[] = [];
    // Bound the work for page-wide runs; a few hundred samples are plenty.
    const step = Math.max(1, Math.ceil(Math.sqrt((width * height) / 1500)));
    for (let py = 0; py < height; py += step) {
      for (let px = 0; px < width; px += step) {
        const cssX = (x0 + px) / pixelsPerCssX;
        const cssY = (y0 + py) / pixelsPerCssY;
        const dx =
          cssX < boxLeft ? boxLeft - cssX : cssX > boxRight ? cssX - boxRight : 0;
        const dy =
          cssY < boxTop ? boxTop - cssY : cssY > boxBottom ? cssY - boxBottom : 0;
        // Skip the glyph box and the 1.5px antialiasing halo around it.
        if (Math.max(dx, dy) < 1.5) {
          continue;
        }
        const index = (py * width + px) * 4;
        if (pixels[index + 3] < 240) {
          continue;
        }
        samples.push({
          r: pixels[index],
          g: pixels[index + 1],
          b: pixels[index + 2],
        });
      }
    }
    return dominantColor(samples);
  }

  /**
   * Baseline offset, line height, painted width and ink box of the run's text.
   *
   * Measured from the font the browser will actually paint, which is the
   * embedded document program once `ensureFontFace()` has registered it. The
   * ink box (left bearing, width, ascent) lets the caller place the preview so
   * its glyphs start and end exactly where the page's glyphs do.
   */
  private nativeFontMetrics(preview: {
    readonly fontFamily: string;
    readonly fontSizePx: number;
    readonly text: string;
    readonly referenceText: string;
    readonly bold: boolean;
    readonly italic: boolean;
    readonly strokePx: number;
    readonly targetInkHeight?: number;
  }): {
    fontSizePx: number;
    baselineOffset: number;
    lineHeight: number;
    textWidth: number;
    /** Left edge of the ink relative to the text origin (px). */
    inkLeft: number;
    /** Painted width of the ink (px). */
    inkWidth: number;
    /** Baseline → top of the ink (px). */
    inkAscent: number;
  } {
    const measureAt = (size: number) => {
      const estimate = {
        ascent: size * 0.8,
        descent: size * 0.2,
        textWidth: size * 0.6 * Math.max(1, preview.text.length),
        inkHeight: size * 0.73,
        inkLeft: 0,
        inkWidth: size * 0.6 * Math.max(1, preview.referenceText.length),
        inkAscent: size * 0.8,
      };
      const ctx = nativeMeasureContext();
      if (!ctx) {
        return estimate;
      }
      try {
        // Mirror the textarea's exact CSS font: a synthesized bold or italic
        // is wider than the regular face, and the stroke adds to the ink box.
        ctx.font =
          `${preview.italic ? 'italic ' : ''}` +
          `${preview.bold ? '700' : '400'} ` +
          `${size}px ${preview.fontFamily}`;
        const line = ctx.measureText('Hg');
        const ascent =
          Number.isFinite(line.fontBoundingBoxAscent) &&
          line.fontBoundingBoxAscent > 0
            ? line.fontBoundingBoxAscent
            : estimate.ascent;
        const descent =
          Number.isFinite(line.fontBoundingBoxDescent) &&
          line.fontBoundingBoxDescent > 0
            ? line.fontBoundingBoxDescent
            : estimate.descent;
        let textWidth = estimate.textWidth;
        let inkHeight = estimate.inkHeight;
        let inkLeft = 0;
        let inkWidth = estimate.inkWidth;
        let inkAscent = estimate.inkAscent;
        if (preview.text) {
          const ink = ctx.measureText(preview.text);
          if (Number.isFinite(ink.width) && ink.width > 0) {
            textWidth = ink.width;
          }
        }
        // The ink box always comes from the original string, never from what
        // is currently typed: the calibration and fit must stay constant.
        if (preview.referenceText) {
          const reference = ctx.measureText(preview.referenceText);
          const referenceAscent = reference.actualBoundingBoxAscent;
          const referenceDescent = reference.actualBoundingBoxDescent;
          const referenceLeft = reference.actualBoundingBoxLeft;
          const referenceRight = reference.actualBoundingBoxRight;
          if (
            Number.isFinite(referenceAscent) &&
            Number.isFinite(referenceDescent) &&
            referenceAscent + Math.abs(referenceDescent) > 0
          ) {
            inkHeight = referenceAscent + Math.abs(referenceDescent);
          }
          if (
            Number.isFinite(referenceLeft) &&
            Number.isFinite(referenceRight) &&
            referenceRight + referenceLeft > 0
          ) {
            // `actualBoundingBoxLeft` is positive when the ink starts left of
            // the text origin, so the local left bearing is its negation.
            inkLeft = -referenceLeft - preview.strokePx / 2;
            inkWidth = referenceRight + referenceLeft + preview.strokePx;
          }
          if (Number.isFinite(referenceAscent) && referenceAscent > 0) {
            inkAscent = referenceAscent + preview.strokePx / 2;
          }
        }
        return { ascent, descent, textWidth, inkHeight, inkLeft, inkWidth, inkAscent };
      } catch {
        return estimate;
      }
    };

    let size = preview.fontSizePx;
    let metrics = measureAt(size);
    // Calibrate to the height the page actually paints: a fallback face
    // (before the embedded program loads, or a Type 1 program) has a different
    // cap/x-height at the same em size and would otherwise look larger.
    const target = preview.targetInkHeight ?? 0;
    if (target > 0 && metrics.inkHeight > 0) {
      const ratio = (target - preview.strokePx) / metrics.inkHeight;
      // Bounded so a bad bounds estimate can never double or halve the text.
      if (ratio >= 0.6 && ratio <= 1.6) {
        size = Math.max(1, Math.min(400, size * ratio));
        metrics = measureAt(size);
      }
    }

    return {
      fontSizePx: size,
      // CSS half-leading centres the font box in the `line-height: 1` line.
      baselineOffset: (size - (metrics.ascent + metrics.descent)) / 2 + metrics.ascent,
      lineHeight: metrics.ascent + metrics.descent,
      textWidth: metrics.textWidth + preview.strokePx,
      inkLeft: metrics.inkLeft,
      inkWidth: metrics.inkWidth,
      inkAscent: metrics.inkAscent,
    };
  }

  private openNativeEditor(run: MappedNativeTextRun, page: EditorPage): void {
    const scale = run.matrixScale > 0 ? run.matrixScale : 1;
    const effectiveFontSize = Math.round(run.fontSize * scale * 100) / 100;
    const faceBold = run.fontBold;
    const faceItalic = run.fontItalic;
    const fallbackFamily = this.nativeFontFamily(run.fontFamily, run.fontName);
    const strokePx = this.nativeStrokePx(run, page, faceBold);
    this.nativeSelection.set({
      pageId: page.id,
      pageIndex: run.pageIndex,
      objectIndices: run.objectIndices,
      baseMatrix: run.matrix,
      matrixScale: scale,
      objectFontSize: run.fontSize,
      effectiveFontSize,
      text: run.text,
      fontName: run.fontName,
      style: {
        fontFamily: 'original',
        // Text objects sometimes carry `Tf 1` plus a scaled matrix; the panel
        // shows the effective size the reader actually sees.
        fontSize: effectiveFontSize,
        // Reflect the embedded face: a `Carlito-Bold` run starts with Bold on
        // so applying it again cannot add another layer of emphasis.
        bold: faceBold,
        italic: faceItalic,
        underline: false,
        strikethrough: false,
        color: run.color,
      },
    });
    this.activeNativeEdit.set({
      run,
      pageId: page.id,
      ...this.nativeEditLayout(run, page, {
        fontFamily: fallbackFamily,
        text: run.text,
        bold: faceBold,
        italic: faceItalic,
        strokePx,
        fontIsDocument: false,
      }),
      initialText: run.text,
      text: run.text,
      fontFamily: fallbackFamily,
      fontIsDocument: false,
      backdrop: this.sampleRunBackdrop(run, page),
      color: `rgba(${run.color.r}, ${run.color.g}, ${run.color.b}, ${
        run.color.a / 255
      })`,
      bold: faceBold,
      italic: faceItalic,
      strokePx,
    });

    // Upgrade the preview to the document's own font program once the worker
    // has handed it over; the fallback stack is shown until then.
    void this.textEdit.ensureFontFace(run.fontName, run.text).then((handle) => {
      const active = this.activeNativeEdit();
      if (!handle || !active || active.run.id !== run.id) {
        return;
      }
      // Re-read the page: the user may have zoomed while the font loaded.
      const current =
        this.pagesStore.pages().find((p) => p.id === page.id) ?? page;
      const family = `${handle.css}, ${fallbackFamily}`;
      // Keep the run's emphasis even if the loaded program reports a plain
      // face: asking for 700 lets the browser synthesize the missing weight
      // instead of silently previewing regular text.
      const previewBold = faceBold || handle.bold;
      const previewItalic = faceItalic || handle.italic;
      const nextStrokePx = this.nativeStrokePx(run, current, previewBold);
      this.activeNativeEdit.set({
        ...active,
        ...this.nativeEditLayout(run, current, {
          fontFamily: family,
          text: active.text,
          bold: previewBold,
          italic: previewItalic,
          strokePx: nextStrokePx,
          fontIsDocument: true,
        }),
        fontFamily: family,
        fontIsDocument: true,
        bold: previewBold,
        italic: previewItalic,
        // A real bold face must not also be stroked, and a regular face that
        // the PDF strokes should show that stroke instead of synthetic bold.
        strokePx: nextStrokePx,
      });
    });
  }

  private nativeFontFamily(family: string, fontName: string): string {
    const name = `${family || ''} ${fontName || ''}`.toLowerCase();
    const generic = /mono|courier|consol/.test(name)
      ? 'monospace'
      : /serif|times|georgia|garamond|cambria/.test(name)
        ? 'serif'
        : 'sans-serif';
    // Prefer the family name so a locally installed copy is used verbatim; the
    // embedded program (when loadable) is prepended by openNativeEditor().
    const preferred = (family || '').trim();
    return preferred
      ? `"${preferred.replace(/"/g, '')}", ${generic}`
      : generic;
  }

  onNativeEditCancel(): void {
    this.nativeResize = null;
    this.nativeMove = null;
    this.activeNativeEdit.set(null);
    this.hoveredNativeBlock.set(null);
  }

  /** Closes the inline selection without leaving content-edit mode. */
  private dismissNativeSelection(): void {
    const active = this.activeNativeEdit();
    this.nativeResize = null;
    this.nativeMove = null;
    this.hoveredNativeBlock.set(null);
    if (!active) {
      this.nativeSelection.set(null);
      return;
    }
    const changed =
      active.text !== active.initialText ||
      !!active.boxOverridden ||
      !!active.offsetX ||
      !!active.offsetY;
    if (!changed) {
      this.activeNativeEdit.set(null);
      this.nativeSelection.set(null);
      return;
    }
    // A click-away has no blur, so commit explicitly. The commit reads the
    // selection synchronously before it queues worker work; clear the panel
    // right after that read and suppress its async restore.
    this.dismissNativeAfterCommit = true;
    const commit = this.onNativeEditCommit(active.text);
    this.nativeSelection.set(null);
    void commit;
  }

  /**
   * Widen the inline box while typing.
   *
   * The box is sized from the painted text so the preview exactly covers the
   * run it replaces; the field grows with the value instead of clipping it.
   */
  onNativeEditGrow(text: string): void {
    const edit = this.activeNativeEdit();
    if (!edit) {
      return;
    }
    const page = this.pagesStore.pages().find((p) => p.id === edit.pageId);
    if (!page) {
      return;
    }
    const preview = {
      fontFamily: edit.fontFamily,
      text,
      bold: edit.bold,
      italic: edit.italic,
      strokePx: edit.strokePx,
      fontIsDocument: edit.fontIsDocument,
    };
    this.activeNativeEdit.set({
      ...edit,
      text,
      ...(edit.block
        ? this.nativeBlockEditLayout(
            edit.block,
            page,
            preview,
            edit.boxOverridden ||
            edit.offsetX !== undefined ||
            edit.offsetY !== undefined
              ? {
                  boxLeft: edit.boxOverridden ? edit.boxLeft : undefined,
                  boxRight: edit.boxOverridden ? edit.boxRight : undefined,
                  offsetX: edit.offsetX,
                  offsetY: edit.offsetY,
                }
              : undefined,
          )
        : this.nativeEditLayout(edit.run, page, preview)),
      boxLeft: edit.boxLeft,
      boxRight: edit.boxRight,
    });
  }

  /** Builds the worker edit for a style, rebuilding from the original geometry. */
  private nativeEditFor(
    selection: NativeTextSelection,
    text: string,
    style: NativeTextStyle,
  ): PdfNativeTextEdit {
    const scale = selection.matrixScale > 0 ? selection.matrixScale : 1;
    // Untouched size goes back verbatim; a round-trip through the effective
    // size would resample the `Tf` operand on every text edit.
    const sizeUnchanged =
      Math.abs(style.fontSize - selection.effectiveFontSize) < 0.005;
    const objectFontSize = sizeUnchanged
      ? selection.objectFontSize
      : style.fontSize > 0
        ? style.fontSize / scale
        : selection.objectFontSize;
    return {
      objectIndices: selection.objectIndices,
      text,
      originalText: selection.text,
      fontSize: objectFontSize,
      fontFamily: style.fontFamily,
      bold: style.bold,
      italic: style.italic,
      underline: style.underline,
      strikethrough: style.strikethrough,
      fillColor: style.color,
      // The worker decides whether the resolved face needs a synthetic shear;
      // sending the base matrix keeps every re-apply idempotent.
      matrix: selection.baseMatrix,
    };
  }

  /** Builds one line's edit inside a whole-block selection. */
  private nativeLineEdit(
    target: NativeTextLineTarget,
    text: string,
    style: NativeTextStyle,
  ): PdfNativeTextEdit {
    const scale = target.matrixScale > 0 ? target.matrixScale : 1;
    const effectiveSize = target.objectFontSize * scale;
    const sizeUnchanged = Math.abs(style.fontSize - effectiveSize) < 0.005;
    const objectFontSize = sizeUnchanged
      ? target.objectFontSize
      : style.fontSize > 0
        ? style.fontSize / scale
        : target.objectFontSize;
    return {
      objectIndices: target.objectIndices,
      text,
      originalText: target.text,
      fontSize: objectFontSize,
      fontFamily: style.fontFamily,
      bold: style.bold,
      italic: style.italic,
      underline: style.underline,
      strikethrough: style.strikethrough,
      fillColor: style.color,
      matrix: target.matrix,
    };
  }

  /** One edit per line for block-wide style changes; one edit otherwise. */
  private nativeEditsFor(
    selection: NativeTextSelection,
    text: string,
    style: NativeTextStyle,
  ): PdfNativeTextEdit[] {
    // Synthetic bold is stored as a stroked render mode on the PDF object,
    // so turning it back off has to clear that stroke explicitly.
    const clearStroke = selection.style.bold && !style.bold;
    const targets = selection.lineTargets;
    if (!targets || targets.length === 0) {
      const edit = this.nativeEditFor(selection, text, style);
      return [clearStroke ? { ...edit, clearStroke } : edit];
    }
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    return targets.map((target, index) => {
      const edit = this.nativeLineEdit(
        target,
        index < lines.length ? lines[index] : target.text,
        style,
      );
      return clearStroke ? { ...edit, clearStroke } : edit;
    });
  }

  /** Greedy wrap so a longer paragraph keeps the block's original width. */
  private wrapNativeBlockText(
    text: string,
    maxWidthPx: number,
    preview: {
      readonly fontFamily: string;
      readonly fontSizePx: number;
      readonly bold: boolean;
      readonly italic: boolean;
    },
  ): string[] {
    const measure = (value: string): number =>
      this.measureNativeTextWidth(
        value,
        preview.fontFamily,
        preview.fontSizePx,
        preview.bold,
        preview.italic,
      );
    const output: string[] = [];
    const limit = Math.max(16, maxWidthPx);

    // Break one over-long token at the widest prefix that still fits.
    const breakToken = (token: string): string => {
      let rest = token;
      while (rest && measure(rest) > limit) {
        const chars = Array.from(rest);
        if (chars.length <= 1) {
          break;
        }
        let low = 1;
        let high = chars.length;
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          if (measure(chars.slice(0, mid).join('')) <= limit) {
            low = mid;
          } else {
            high = mid - 1;
          }
        }
        output.push(chars.slice(0, low).join(''));
        rest = chars.slice(low).join('');
      }
      return rest;
    };

    for (const logical of text.replace(/\r\n?/g, '\n').split('\n')) {
      if (!logical) {
        output.push('');
        continue;
      }
      if (measure(logical) <= limit) {
        output.push(logical);
        continue;
      }
      const parts = logical.split(/(\s+)/).filter((part) => part.length > 0);
      let current = '';
      let sawWord = false;
      const flush = (): void => {
        if (current) {
          output.push(current.trimEnd());
          current = '';
        }
      };
      for (const part of parts) {
        if (/^\s+$/.test(part)) {
          if (current) {
            current += part;
          }
          continue;
        }
        sawWord = true;
        if (measure(part) > limit) {
          flush();
          current = breakToken(part);
          continue;
        }
        const candidate = current + part;
        if (current && measure(candidate.trimEnd()) > limit) {
          flush();
          current = part;
        } else {
          current = candidate;
        }
      }
      flush();
      if (!sawWord) {
        output.push('');
      }
    }
    return output.length > 0 ? output : [''];
  }

  /**
   * Turns edited block text into one edit per original line plus insert-only
   * edits for any lines the paragraph gained.
   */
  private nativeBlockEdits(
    block: MappedNativeTextBlock,
    text: string,
    style: NativeTextStyle,
    options: {
      readonly wrapWidthPx?: number;
      readonly preview?: {
        readonly fontFamily: string;
        readonly fontSizePx: number;
        readonly bold: boolean;
        readonly italic: boolean;
      };
      readonly preserveLineStyle: boolean;
      readonly align: NativeTextAlign;
      readonly pageScale: number;
      readonly scaleX: number;
      /** Dragged section edges in page CSS pixels. */
      readonly boxLeftPx?: number;
      readonly boxRightPx?: number;
      /** Column left edge used when the panel changes alignment. */
      readonly leftAnchorPx?: number;
      /** Whole-section position offset in page CSS pixels. */
      readonly offsetXPx?: number;
      readonly offsetYPx?: number;
      /** Exact leading used by the inline preview, in page CSS pixels. */
      readonly lineHeightPx?: number;
    },
  ): PdfNativeTextEdit[] {
    let editedLines = text.replace(/\r\n?/g, '\n').split('\n');
    const preview = options.preview;
    // Every text section reflows to the field's column width, so the committed
    // PDF uses the same line breaks the user saw while typing.
    if (block.kind !== 'cell' && options.wrapWidthPx && preview) {
      editedLines = this.wrapNativeBlockText(
        text,
        options.wrapWidthPx,
        preview,
      );
    }
    const originals = block.lines;
    const firstLine = originals[0];
    const firstOrigin = firstLine.runs[0];
    const firstStyle = this.nativeDominantRun(firstLine);
    const lastOrigin = originals[originals.length - 1].runs[0];
    const anchorObjectIndex = firstStyle.objectIndices[0];
    // Reuse the field's measured leading: a single-line block only has a
    // font-size estimate, and a different commit spacing made wrapped lines
    // read as separate sections after the editor closed.
    const lineHeightPt =
      options.lineHeightPx && options.lineHeightPx > 0
        ? options.lineHeightPx / Math.max(0.01, options.pageScale)
        : this.nativeBlockLineHeightPt(block);
    const firstScale = firstStyle.matrixScale > 0 ? firstStyle.matrixScale : 1;
    const firstEffective = firstStyle.fontSize * firstScale;
    const fontSizeForUntouched = Math.abs(style.fontSize - firstEffective) < 0.005;
    const total = Math.max(editedLines.length, originals.length);

    // Alignment anchors in PDF points, from the original visual lines.
    const lineBounds = originals.map((line) => {
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      for (const run of line.runs) {
        minX = Math.min(minX, run.bbox.x);
        maxX = Math.max(maxX, run.bbox.x + run.bbox.width);
      }
      return { minX, maxX, center: (minX + maxX) / 2 };
    });
    const median = (values: number[]): number =>
      values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
    const centerPt = median(lineBounds.map((bounds) => bounds.center));
    const rightPt = median(lineBounds.map((bounds) => bounds.maxX));
    const leftX = firstOrigin.matrix[4] ?? 0;
    const pageScale = options.pageScale > 0 ? options.pageScale : 1;
    // Moving a section to Left uses the text column's edge, not each line's
    // current origin: a centred or right-aligned paragraph would otherwise
    // stay exactly where it was and the button would look broken.
    const leftAnchorPt =
      options.leftAnchorPx !== undefined
        ? options.leftAnchorPx / pageScale
        : null;
    const offsetXPt = (options.offsetXPx ?? 0) / pageScale;
    const offsetYPt = (options.offsetYPx ?? 0) / pageScale;
    // A resized section re-anchors every line to its dragged box instead of
    // the original ink extents.
    const hasBox =
      options.boxLeftPx !== undefined || options.boxRightPx !== undefined;
    const boxLeftPt =
      options.boxLeftPx !== undefined ? options.boxLeftPx / pageScale : leftX;
    const boxRightPt =
      options.boxRightPx !== undefined
        ? options.boxRightPx / pageScale
        : rightPt;
    const anchorCenterPt = hasBox
      ? (boxLeftPt + boxRightPt) / 2
      : centerPt;
    const anchorRightPt = hasBox ? boxRightPt : rightPt;

    const alignedX = (
      value: string,
      lineStyle: MappedNativeTextRun,
    ): number => {
      if (options.align === 'left' || !preview || !value) {
        return hasBox ? boxLeftPt : (leftAnchorPt ?? leftX);
      }
      const lineScale =
        lineStyle.matrixScale > 0 ? lineStyle.matrixScale : 1;
      const lineEffective = lineStyle.fontSize * lineScale;
      const fontPx =
        firstEffective > 0
          ? preview.fontSizePx * (lineEffective / firstEffective)
          : preview.fontSizePx;
      const widthHost = this.measureNativeTextWidth(
        value,
        preview.fontFamily,
        fontPx,
        options.preserveLineStyle ? lineStyle.fontBold : preview.bold,
        options.preserveLineStyle ? lineStyle.fontItalic : preview.italic,
      );
      const widthPt = (widthHost * options.scaleX) / pageScale;
      return options.align === 'center'
        ? anchorCenterPt - widthPt / 2
        : anchorRightPt - widthPt;
    };

    const edits: PdfNativeTextEdit[] = [];
    for (let index = 0; index < total; index++) {
      const original = originals[index];
      const lineText = index < editedLines.length ? editedLines[index] : '';
      if (original) {
        const origin = original.runs[0];
        const lineStyle = this.nativeDominantRun(original);
        const scale =
          lineStyle.matrixScale > 0 ? lineStyle.matrixScale : 1;
        const lineEffective = lineStyle.fontSize * scale;
        const sizeUnchanged = Math.abs(style.fontSize - lineEffective) < 0.005;
        const objectFontSize = options.preserveLineStyle
          ? lineStyle.fontSize
          : sizeUnchanged
            ? lineStyle.fontSize
            : style.fontSize > 0
              ? style.fontSize / scale
              : lineStyle.fontSize;
        const x =
          options.align === 'left'
            ? hasBox
              ? boxLeftPt
              : (leftAnchorPt ?? (origin.matrix[4] ?? leftX))
            : alignedX(lineText, lineStyle);
        const matrix: readonly number[] = [
          origin.matrix[0] ?? 1,
          origin.matrix[1] ?? 0,
          origin.matrix[2] ?? 0,
          origin.matrix[3] ?? 1,
          x + offsetXPt,
          // Display Y grows down; PDF text matrices grow up.
          (origin.matrix[5] ?? 0) - offsetYPt,
        ];
        edits.push({
          objectIndices: original.runs.flatMap((item) => item.objectIndices),
          text: lineText,
          originalText: original.text,
          fontSize: objectFontSize,
          fontFamily: options.preserveLineStyle ? 'original' : style.fontFamily,
          bold: options.preserveLineStyle ? lineStyle.fontBold : style.bold,
          italic: options.preserveLineStyle
            ? lineStyle.fontItalic
            : style.italic,
          underline: options.preserveLineStyle ? false : style.underline,
          strikethrough: options.preserveLineStyle
            ? false
            : style.strikethrough,
          fillColor: options.preserveLineStyle
            ? lineStyle.color
            : style.color,
          matrix,
        });
        continue;
      }

      // The section grew: continue the original leading below the last line.
      const offset = index - (originals.length - 1);
      const x =
        options.align === 'left'
          ? hasBox
            ? boxLeftPt
            : (leftAnchorPt ?? (firstOrigin.matrix[4] ?? 0))
          : alignedX(lineText, firstStyle);
      const matrix: readonly number[] = [
        firstOrigin.matrix[0] ?? 1,
        firstOrigin.matrix[1] ?? 0,
        firstOrigin.matrix[2] ?? 0,
        firstOrigin.matrix[3] ?? 1,
        x + offsetXPt,
        (lastOrigin.matrix[5] ?? 0) - lineHeightPt * offset - offsetYPt,
      ];
      edits.push({
        objectIndices: [],
        anchorObjectIndex,
        text: lineText,
        fontSize: options.preserveLineStyle
          ? firstStyle.fontSize
          : fontSizeForUntouched
            ? firstStyle.fontSize
            : style.fontSize > 0
              ? style.fontSize / firstScale
              : firstStyle.fontSize,
        fontFamily: options.preserveLineStyle ? 'original' : style.fontFamily,
        bold: options.preserveLineStyle ? firstStyle.fontBold : style.bold,
        italic: options.preserveLineStyle
          ? firstStyle.fontItalic
          : style.italic,
        underline: options.preserveLineStyle ? false : style.underline,
        strikethrough: options.preserveLineStyle
          ? false
          : style.strikethrough,
        fillColor: options.preserveLineStyle ? firstStyle.color : style.color,
        matrix,
      });
    }

    return edits;
  }

  /** Stable identity of a run across style-only edits (matrix origin). */
  private nativeCoalesceKey(selection: NativeTextSelection): string {
    return `${selection.pageIndex}:${(selection.baseMatrix[4] ?? 0).toFixed(
      2,
    )}:${(selection.baseMatrix[5] ?? 0).toFixed(2)}`;
  }

  /** Serialises native edits so a blur-commit always lands before a style. */
  private runNativeTask(task: () => Promise<void>): void {
    const next = this.nativeChain.then(task, task);
    this.nativeChain = next.catch(() => undefined);
  }

  onNativeStyleChange(patch: Partial<NativeTextStyle>): void {
    this.runNativeTask(async () => {
      const selection = this.nativeSelection();
      if (!selection || !this.contentEditMode()) {
        return;
      }
      const style: NativeTextStyle = { ...selection.style, ...patch };
      const file = this.files.currentFiles()[0];
      if (!file) {
        return;
      }
      // Show the requested style immediately; the page re-render confirms it.
      this.nativeSelection.set({ ...selection, style, styleDirty: true });
      try {
        const { bytes, result } = await this.textEdit.applyEdits(
          selection.pageIndex,
          this.nativeEditsFor(selection, selection.text, style),
          // Consecutive style tweaks of one block are one undoable step.
          { coalesceKey: this.nativeCoalesceKey(selection) },
        );
        const outcome = result.outcomes[0];
        const aligned =
          result.outcomes.length === (selection.lineTargets?.length ?? 1);
        if (selection.lineTargets && !aligned) {
          // A skipped line would shift handles; force a fresh pick instead of
          // styling the wrong object on the next change.
          this.nativeSelection.set(null);
        } else if (selection.lineTargets) {
          const targets = selection.lineTargets.map((target, index) => {
            const lineOutcome = result.outcomes[index];
            return {
              ...target,
              objectIndices: lineOutcome?.objectIndices?.length
                ? lineOutcome.objectIndices
                : target.objectIndices,
              objectFontSize:
                lineOutcome?.fontSize ?? target.objectFontSize,
              bold: style.bold,
              italic: style.italic,
              color: style.color,
            };
          });
          if (selection.block && selection.block.kind !== 'cell') {
            this.setNativeReflowGroup(selection.pageIndex, targets);
          }
          this.nativeSelection.set({
            ...selection,
            style,
            styleDirty: true,
            lineTargets: targets,
            objectIndices: targets.flatMap((target) => target.objectIndices),
            fontName: outcome?.fontName || selection.fontName,
          });
        } else {
          this.nativeSelection.set({
            ...selection,
            style,
            styleDirty: true,
            objectIndices: outcome?.objectIndices?.length
              ? outcome.objectIndices
              : selection.objectIndices,
            fontName: outcome?.fontName || selection.fontName,
          });
        }
        if (result.warnings.length > 0) {
          this.toasts.warning(result.warnings[0]);
        }
        // A style change replaces the text objects under the open field.
        this.activeNativeEdit.set(null);
        this.hoveredNativeBlock.set(null);
        this.applyNativeBytesInPlace(bytes, [selection.pageIndex], file);
      } catch (error) {
        // The worker reopens the last good bytes on failure, which invalidates
        // every object handle — drop the selection so the user re-picks the run.
        this.nativeSelection.set(null);
        this.toasts.error(
          error instanceof Error
            ? error.message
            : 'Could not style the PDF text.',
        );
      }
    });
  }

  /**
   * Refreshes a selected section's block from the current line handles.
   *
   * A commit can add lines, and the original block geometry no longer lists
   * them. Rebuilding from `lineTargets` keeps panel edits from rewriting the
   * original lines while leaving previously inserted text objects untouched.
   */
  private nativeBlockFromSelection(
    selection: NativeTextSelection,
  ): MappedNativeTextBlock | null {
    const base = selection.block;
    if (!base) {
      return null;
    }
    const targets = selection.lineTargets;
    if (!targets || targets.length === 0) {
      return base;
    }
    const page = this.pagesStore.pages().find((p) => p.id === selection.pageId);
    const display = page ? this.getPageDisplaySize(page) : null;
    const preview = selection.preview;
    const pageScale = display?.scale ?? selection.pageScale ?? 1;
    const scaleX = selection.scaleX ?? 1;
    const firstEffective =
      targets[0].objectFontSize *
      (targets[0].matrixScale > 0 ? targets[0].matrixScale : 1);
    const toNorm = (x: number, y: number, width: number, height: number) =>
      display
        ? {
            x: (x * pageScale) / Math.max(1, display.width),
            y: (y * pageScale) / Math.max(1, display.height),
            width: (width * pageScale) / Math.max(1, display.width),
            height: (height * pageScale) / Math.max(1, display.height),
          }
        : { x: 0, y: 0, width: 0, height: 0 };

    const lines: MappedNativeTextBlockLine[] = targets.map((target, index) => {
      const effective =
        target.objectFontSize *
        (target.matrixScale > 0 ? target.matrixScale : 1);
      const fontPx =
        preview && firstEffective > 0
          ? preview.fontSizePx * (effective / firstEffective)
          : Math.max(1, effective * pageScale);
      const widthHost = preview
        ? this.measureNativeTextWidth(
            target.text,
            preview.fontFamily,
            fontPx,
            target.bold,
            target.italic,
          )
        : target.text.length * fontPx * 0.6;
      const widthPt = (widthHost * scaleX) / Math.max(0.01, pageScale);
      const x = target.matrix[4] ?? 0;
      const baselineY = target.matrix[5] ?? 0;
      const heightPt = Math.max(1, effective);
      const bbox = {
        x,
        y: baselineY - heightPt,
        width: Math.max(1, widthPt),
        height: heightPt,
      };
      const normRect = toNorm(bbox.x, bbox.y, bbox.width, bbox.height);
      const run: MappedNativeTextRun = {
        id:
          target.objectIndices[0] !== undefined
            ? `${target.objectIndices[0]}`
            : `${base.id}:line:${index}`,
        pageIndex: base.pageIndex,
        pageId: selection.pageId,
        objectIndices: target.objectIndices,
        text: target.text,
        fontSize: target.objectFontSize,
        matrixScale: target.matrixScale,
        matrix: target.matrix,
        renderMode: 0,
        fontName: selection.fontName,
        fontFamily: base.lines[0]?.runs[0]?.fontFamily ?? '',
        fontBold: target.bold,
        fontItalic: target.italic,
        strokeBold: false,
        strokeWidth: 0,
        color: target.color,
        bbox,
        normRect,
      };
      return {
        runs: [run],
        text: target.text,
        normRect,
        effectiveFontSize: effective,
      };
    });

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const line of lines) {
      minX = Math.min(minX, line.normRect.x);
      minY = Math.min(minY, line.normRect.y);
      maxX = Math.max(maxX, line.normRect.x + line.normRect.width);
      maxY = Math.max(maxY, line.normRect.y + line.normRect.height);
    }
    return {
      ...base,
      lines,
      normRect: Number.isFinite(minX)
        ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
        : base.normRect,
    };
  }

  /**
   * Builds a commit payload for a section selected in the properties panel.
   *
   * The inline field is gone by then, but the block geometry, alignment and
   * preview metrics captured when it opened let the panel re-apply text and
   * alignment exactly like the field would.
   */
  private nativeActiveFromSelection(
    selection: NativeTextSelection,
    text: string,
    align?: NativeTextAlign,
    alignChanged = false,
  ): ActiveNativeTextEdit | null {
    const block = this.nativeBlockFromSelection(selection);
    if (!block) {
      return null;
    }
    const firstLine = block.lines[0];
    const styleRun = this.nativeDominantRun(firstLine);
    const page = this.pagesStore.pages().find((p) => p.id === selection.pageId);
    const fallbackFamily = this.nativeFontFamily(
      styleRun.fontFamily,
      styleRun.fontName,
    );
    const preview: NativeTextPreview = selection.preview ?? {
      fontFamily: fallbackFamily,
      fontSizePx: Math.max(
        1,
        styleRun.fontSize *
          (styleRun.matrixScale > 0 ? styleRun.matrixScale : 1) *
          (page ? this.getPageDisplaySize(page).scale : 1),
      ),
      bold: styleRun.fontBold,
      italic: styleRun.fontItalic,
    };
    const scaleX = selection.scaleX ?? 1;
    const pageWidth = page ? this.getPageDisplaySize(page).width : 0;
    const wrapWidth =
      selection.wrapWidth ??
      Math.max(32, (block.normRect.width * pageWidth) / Math.max(0.1, scaleX));
    const color = selection.style.color;
    return {
      run: styleRun,
      block,
      pageId: selection.pageId,
      hiddenObjectIndices: selection.objectIndices,
      multiline: true,
      align: align ?? selection.align ?? 'left',
      alignChanged,
      width: wrapWidth,
      boxLeft: selection.boxLeft,
      boxRight: selection.boxRight,
      boxOverridden:
        selection.boxLeft !== undefined || selection.boxRight !== undefined,
      left: selection.boxLeft ?? 0,
      top: 0,
      height: 0,
      initialText: '\u0000',
      text,
      fontSizePx: preview.fontSizePx,
      fontFamily: preview.fontFamily,
      scaleX,
      color: `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a / 255})`,
      bold: preview.bold,
      italic: preview.italic,
      strokePx: 0,
      fontIsDocument: false,
      backdrop: null,
      backdropRect: { left: 0, top: 0, width: 0, height: 0 },
      backdropRegion: { x: 0, y: 0, width: 0, height: 0 },
    };
  }

  /** Applies text typed in the properties panel to the selected PDF run. */
  onNativeTextChange(text: string): void {
    // Queue behind any inline commit/style change still in flight so the
    // selection read here describes the page the worker currently holds.
    this.runNativeTask(async () => {
      const selection = this.nativeSelection();
      if (!selection || !this.contentEditMode()) {
        return;
      }
      const normalized = text.replace(/\r\n?/g, '\n');
      if (normalized === selection.text) {
        return;
      }
      if (selection.block) {
        const active = this.nativeActiveFromSelection(selection, normalized);
        if (active) {
          this.activeNativeEdit.set(active);
          void this.onNativeEditCommit(normalized);
        }
        return;
      }
      this.applyNativeRunText(selection, normalized);
    });
  }

  /** Applies a paragraph alignment chosen in the properties panel. */
  onNativeAlignChange(align: NativeTextAlign): void {
    this.runNativeTask(async () => {
      const selection = this.nativeSelection();
      if (!selection || !this.contentEditMode() || !selection.block) {
        return;
      }
      if ((selection.align ?? 'left') === align) {
        return;
      }
      // A centred layout is only as wide as its centred box; left alignment
      // must reflow against the whole text column instead. After a page-scope
      // placement, that target is the dragged/placed section box.
      const columnWidth =
        selection.boxLeft !== undefined &&
        selection.boxRight !== undefined
          ? Math.max(
              16,
              (selection.boxRight - selection.boxLeft) /
                Math.max(0.1, selection.scaleX ?? 1),
            )
          : selection.leftFramePx !== undefined &&
              selection.rightFramePx !== undefined
            ? Math.max(
                16,
                (selection.rightFramePx - selection.leftFramePx) /
                  Math.max(0.1, selection.scaleX ?? 1),
              )
            : selection.wrapWidth;
      const nextSelection: NativeTextSelection = {
        ...selection,
        align,
        wrapWidth: align === 'left' ? columnWidth : selection.wrapWidth,
      };
      this.nativeSelection.set(nextSelection);
      const active = this.nativeActiveFromSelection(
        nextSelection,
        nextSelection.text,
        align,
        true,
      );
      if (active) {
        this.activeNativeEdit.set(active);
        void this.onNativeEditCommit(selection.text);
      }
    });
  }

  /**
   * Places the whole section inside the page's text frame.
   *
   * This is the page-scope counterpart to text alignment: the section box is
   * moved (or widened for `full`) while its internal line alignment is kept,
   * so Left + Full gives page-margin text and Center + Full gives a centred
   * block that still wraps at the page width.
   */
  onNativePageAlignChange(align: NativeTextPageAlign): void {
    this.runNativeTask(async () => {
      const selection = this.nativeSelection();
      if (!selection || !this.contentEditMode() || !selection.block) {
        return;
      }
      const page = this.pagesStore.pages().find((p) => p.id === selection.pageId);
      const block = this.nativeBlockFromSelection(selection);
      if (!page || !block) {
        return;
      }
      const size = this.getPageDisplaySize(page);
      const gap = this.nativeFrameGap;
      const active = this.activeNativeEdit();
      const sameBlock = active?.block?.id === block.id;
      const frame = sameBlock ? this.nativeSectionFrame(block, page) : null;
      const currentLeft = frame
        ? frame.left + gap
        : (selection.boxLeft ??
          Math.max(0, block.normRect.x * size.width));
      const currentRight = frame
        ? frame.left + frame.width - gap
        : (selection.boxRight ??
          Math.min(
            size.width,
            (block.normRect.x + block.normRect.width) * size.width,
          ));
      const currentWidth = Math.max(32, currentRight - currentLeft);
      const pageFrame = this.nativePageTextFrame(block, page);
      const pageWidth = Math.max(32, pageFrame.right - pageFrame.left);
      const width = Math.min(currentWidth, pageWidth);
      let left: number;
      let right: number;
      if (align === 'full') {
        left = pageFrame.left;
        right = pageFrame.right;
      } else if (align === 'left') {
        left = pageFrame.left;
        right = pageFrame.left + width;
      } else if (align === 'right') {
        right = pageFrame.right;
        left = pageFrame.right - width;
      } else {
        const center = (pageFrame.left + pageFrame.right) / 2;
        left = center - width / 2;
        right = center + width / 2;
      }
      // Keep the section inside the page text frame after preserving its width.
      if (left < pageFrame.left) {
        right += pageFrame.left - left;
        left = pageFrame.left;
      }
      if (right > pageFrame.right) {
        left -= right - pageFrame.right;
        right = pageFrame.right;
      }

      const text = sameBlock && active ? active.text : selection.text;
      const nextSelection: NativeTextSelection = {
        ...selection,
        text,
        boxLeft: left,
        boxRight: right,
        // The page-placed box is now the alignment target for later text-align
        // changes, so left alignment does not snap back to the old column.
        leftFramePx: left,
        rightFramePx: right,
      };
      this.nativeSelection.set(nextSelection);
      const nextActive = this.nativeActiveFromSelection(
        nextSelection,
        text,
        selection.align,
        false,
      );
      if (!nextActive?.block) {
        return;
      }
      const layout = this.nativeBlockEditLayout(
        nextActive.block,
        page,
        {
          fontFamily: nextActive.fontFamily,
          text,
          bold: nextActive.bold,
          italic: nextActive.italic,
          strokePx: nextActive.strokePx,
          fontIsDocument: nextActive.fontIsDocument,
        },
        { boxLeft: left, boxRight: right },
      );
      this.activeNativeEdit.set({
        ...nextActive,
        ...layout,
        boxLeft: left,
        boxRight: right,
        boxOverridden: true,
      });
      void this.onNativeEditCommit(text);
    });
  }

  /** Single-run text edit from the panel (table cells, rotated pages). */
  private applyNativeRunText(
    selection: NativeTextSelection,
    text: string,
  ): void {
    const file = this.files.currentFiles()[0];
    if (!file) {
      return;
    }
    const pageIndex = selection.pageIndex;
    this.runNativeTask(async () => {
      try {
        const { bytes, result } = await this.textEdit.applyEdit(
          pageIndex,
          this.nativeEditFor(selection, text, selection.style),
        );
        const outcome = result.outcomes[0];
        this.invalidateNativePage(pageIndex);
        if (text.trim()) {
          this.nativeSelection.set({
            ...selection,
            text,
            objectIndices: outcome?.objectIndices?.length
              ? outcome.objectIndices
              : selection.objectIndices,
            fontName: outcome?.fontName || selection.fontName,
          });
        } else {
          this.nativeSelection.set(null);
        }
        if (result.substitutedFonts > 0) {
          this.toasts.info(
            'Font substituted for characters the original font lacks.',
          );
        } else if (result.warnings.length > 0) {
          this.toasts.warning(result.warnings[0]);
        } else {
          this.toasts.success('PDF text updated.');
        }
        this.applyNativeBytesInPlace(bytes, [pageIndex], file);
      } catch (error) {
        this.nativeSelection.set(null);
        this.toasts.error(
          error instanceof Error
            ? error.message
            : 'Could not update the PDF text.',
        );
      }
    });
  }

  async onNativeEditCommit(text: string): Promise<void> {
    const dismissAfterCommit = this.dismissNativeAfterCommit;
    this.dismissNativeAfterCommit = false;
    const active = this.activeNativeEdit();
    if (!active) {
      if (dismissAfterCommit) {
        this.nativeSelection.set(null);
      }
      return;
    }
    if (
      text === active.initialText &&
      !active.boxOverridden &&
      !active.offsetX &&
      !active.offsetY
    ) {
      this.activeNativeEdit.set(null);
      if (dismissAfterCommit) {
        this.nativeSelection.set(null);
      }
      return;
    }
    this.activeNativeEdit.set(null);

    // Whole paragraph / table cell: every original line is replaced in one
    // worker call, and extra lines are inserted from the first line's anchor.
    if (active.block) {
      const block = active.block;
      const pageIndex = block.pageIndex;
      const file = this.files.currentFiles()[0];
      if (!file) {
        if (dismissAfterCommit) {
          this.nativeSelection.set(null);
        }
        return;
      }
      const styleRun = this.nativeDominantRun(block.lines[0]);
      const firstScale = styleRun.matrixScale > 0 ? styleRun.matrixScale : 1;
      const selection = this.nativeSelection();
      const style: NativeTextStyle = selection?.style ?? {
        fontFamily: 'original',
        fontSize: Math.round(styleRun.fontSize * firstScale * 100) / 100,
        bold: styleRun.fontBold,
        italic: styleRun.fontItalic,
        underline: false,
        strikethrough: false,
        color: styleRun.color,
      };
      const preserveLineStyle = !selection?.styleDirty;
      const page = this.pagesStore.pages().find((p) => p.id === active.pageId);
      const edits = this.nativeBlockEdits(block, text, style, {
        wrapWidthPx: Math.max(16, active.width),
        preview: {
          fontFamily: active.fontFamily,
          fontSizePx: active.fontSizePx,
          bold: active.bold,
          italic: active.italic,
        },
        preserveLineStyle,
        align: active.align ?? selection?.align ?? 'left',
        pageScale: page ? this.getPageDisplaySize(page).scale : 1,
        scaleX: active.scaleX,
        boxLeftPx: active.boxOverridden ? active.boxLeft : undefined,
        boxRightPx: active.boxOverridden ? active.boxRight : undefined,
        leftAnchorPx: active.alignChanged
          ? selection?.leftFramePx
          : undefined,
        offsetXPx: active.offsetX,
        offsetYPx: active.offsetY,
        lineHeightPx: active.lineHeightPx ?? undefined,
      });

      this.runNativeTask(async () => {
        try {
          const { bytes, result } = await this.textEdit.applyEdits(
            pageIndex,
            edits,
          );
          this.invalidateNativePage(pageIndex);

          // Outcomes are aligned to input edits only when every edit produced
          // one; a partial batch would shift the handles of later lines.
          const aligned = result.outcomes.length === edits.length;
          const targets: NativeTextLineTarget[] = [];
          edits.forEach((edit, index) => {
            const outcome = aligned ? result.outcomes[index] : undefined;
            if (!outcome || outcome.objectIndices.length === 0) {
              return;
            }
            const original = block.lines[index];
            const originalStyle = original
              ? this.nativeDominantRun(original)
              : styleRun;
            const matrixScale =
              originalStyle.matrixScale > 0
                ? originalStyle.matrixScale
                : firstScale;
            targets.push({
              objectIndices: outcome.objectIndices,
              matrix: edit.matrix ?? styleRun.matrix,
              objectFontSize: outcome.fontSize,
              matrixScale,
              text: edit.text,
              bold: preserveLineStyle ? originalStyle.fontBold : style.bold,
              italic: preserveLineStyle
                ? originalStyle.fontItalic
                : style.italic,
              color: preserveLineStyle ? originalStyle.color : style.color,
            });
          });
          if (block.kind !== 'cell' && aligned) {
            this.setNativeReflowGroup(pageIndex, targets);
          }

          // The committed page is the wrapped text, not necessarily the raw
          // field value; keep the panel's target aligned with real lines.
          const committedText = edits
            .filter((edit) => edit.text.trim().length > 0)
            .map((edit) => edit.text)
            .join('\n');
          if (dismissAfterCommit) {
            this.nativeSelection.set(null);
          } else if (committedText && targets.length > 0) {
            this.nativeSelection.set({
              pageId: active.pageId,
              pageIndex,
              objectIndices: targets.flatMap((target) => target.objectIndices),
              baseMatrix: targets[0].matrix,
              matrixScale: targets[0].matrixScale,
              objectFontSize: targets[0].objectFontSize,
              effectiveFontSize: block.lines[0].effectiveFontSize,
              text: committedText,
              fontName: result.outcomes[0]?.fontName || styleRun.fontName,
              style,
              lineTargets: targets,
              styleDirty: false,
              block,
              align: active.align ?? selection?.align ?? 'left',
              wrapWidth: Math.max(16, active.width),
              // A moved section keeps its new position when the panel aligns
              // it later, instead of snapping back to the old text column.
              leftFramePx:
                selection?.leftFramePx !== undefined
                  ? selection.leftFramePx + (active.offsetX ?? 0)
                  : undefined,
              rightFramePx:
                selection?.rightFramePx !== undefined
                  ? selection.rightFramePx + (active.offsetX ?? 0)
                  : undefined,
              boxLeft: active.boxOverridden ? active.boxLeft : undefined,
              boxRight: active.boxOverridden ? active.boxRight : undefined,
              preview: {
                fontFamily: active.fontFamily,
                fontSizePx: active.fontSizePx,
                bold: active.bold,
                italic: active.italic,
              },
              scaleX: active.scaleX,
              pageScale: page
                ? this.getPageDisplaySize(page).scale
                : selection?.pageScale,
            });
          } else {
            this.nativeSelection.set(null);
          }

          if (result.substitutedFonts > 0) {
            this.toasts.info(
              'Font substituted for characters the original font lacks.',
            );
          } else if (result.warnings.length > 0) {
            this.toasts.warning(result.warnings[0]);
          } else {
            this.toasts.success(
              block.kind === 'cell'
                ? 'Table cell updated.'
                : 'Paragraph updated.',
            );
          }
          this.applyNativeBytesInPlace(bytes, [pageIndex], file);
        } catch (error) {
          this.nativeSelection.set(null);
          this.toasts.error(
            error instanceof Error
              ? error.message
              : 'Could not update the PDF text block.',
          );
        }
      });
      return;
    }

    const pageIndex = active.run.pageIndex;
    const file = this.files.currentFiles()[0];
    if (!file) {
      if (dismissAfterCommit) {
        this.nativeSelection.set(null);
      }
      return;
    }
    // Capture the run *now*: a click on another run may replace the selection
    // before the queued task runs, and this commit must target what the user
    // actually edited.
    const selectedNow = this.nativeSelection();
    const sameHandles =
      !!selectedNow &&
      selectedNow.objectIndices.length === active.run.objectIndices.length &&
      selectedNow.objectIndices.every(
        (ptr, i) => ptr === active.run.objectIndices[i],
      );
    const matched =
      selectedNow && selectedNow.pageIndex === pageIndex && sameHandles
        ? selectedNow
        : null;
    const style: NativeTextStyle =
      matched?.style ?? {
        fontFamily: 'original',
        fontSize:
          active.run.fontSize *
          (active.run.matrixScale > 0 ? active.run.matrixScale : 1),
        bold: false,
        italic: false,
        underline: false,
        strikethrough: false,
        color: active.run.color,
      };
    const fallbackScale =
      active.run.matrixScale > 0 ? active.run.matrixScale : 1;
    const base: NativeTextSelection =
      matched ?? {
        pageId: active.pageId,
        pageIndex,
        objectIndices: active.run.objectIndices,
        baseMatrix: active.run.matrix,
        matrixScale: fallbackScale,
        objectFontSize: active.run.fontSize,
        effectiveFontSize:
          Math.round(active.run.fontSize * fallbackScale * 100) / 100,
        text: active.run.text,
        fontName: active.run.fontName,
        style,
      };

    this.runNativeTask(async () => {
      try {
        const { bytes, result } = await this.textEdit.applyEdit(
          pageIndex,
          this.nativeEditFor(base, text, style),
        );
        const outcome = result.outcomes[0];

        // Object handles changed; drop every cached run for the page.
        this.invalidateNativePage(pageIndex);

        if (dismissAfterCommit) {
          this.nativeSelection.set(null);
        } else if (text.trim()) {
          this.nativeSelection.set({
            ...base,
            text,
            style,
            objectIndices: outcome?.objectIndices?.length
              ? outcome.objectIndices
              : base.objectIndices,
            fontName: outcome?.fontName || base.fontName,
          });
        } else {
          this.nativeSelection.set(null);
        }

        if (result.substitutedFonts > 0) {
          this.toasts.info('Font substituted for characters the original font lacks.');
        } else if (result.warnings.length > 0) {
          this.toasts.warning(result.warnings[0]);
        } else {
          this.toasts.success('PDF text updated.');
        }

        this.applyNativeBytesInPlace(bytes, [pageIndex], file);
      } catch (error) {
        // The worker reopens the last good bytes on failure, which invalidates
        // every object handle — drop the selection so the user re-picks the run.
        this.nativeSelection.set(null);
        this.toasts.error(
          error instanceof Error ? error.message : 'Could not update the PDF text.',
        );
      }
    });
  }

  async nativeUndo(): Promise<void> {
    const file = this.files.currentFiles()[0];
    this.activeNativeEdit.set(null);
    this.nativeSelection.set(null);
    this.hoveredNativeBlock.set(null);
    this.runNativeTask(async () => {
      try {
        const restored = await this.textEdit.undo();
        if (restored) {
          this.clearNativeReflowGroups(restored.pageIndex);
          this.applyNativeBytesInPlace(restored.bytes, [restored.pageIndex], file);
        }
      } catch (error) {
        this.toasts.error(
          error instanceof Error ? error.message : 'Could not undo the text edit.',
        );
      }
    });
  }

  async nativeRedo(): Promise<void> {
    const file = this.files.currentFiles()[0];
    this.activeNativeEdit.set(null);
    this.nativeSelection.set(null);
    this.hoveredNativeBlock.set(null);
    this.runNativeTask(async () => {
      try {
        const restored = await this.textEdit.redo();
        if (restored) {
          this.clearNativeReflowGroups(restored.pageIndex);
          this.applyNativeBytesInPlace(restored.bytes, [restored.pageIndex], file);
        }
      } catch (error) {
        this.toasts.error(
          error instanceof Error ? error.message : 'Could not redo the text edit.',
        );
      }
    });
  }

  exitContentEditMode(): void {
    const active = this.activeNativeEdit();
    // A width drag only lives in the preview until the block is committed;
    // leaving the tool must not silently discard it.
    if (active?.boxOverridden || active?.offsetX || active?.offsetY) {
      void this.onNativeEditCommit(active.text);
    }
    this.nativeResize = null;
    this.nativeMove = null;
    this.activeNativeEdit.set(null);
    this.nativeSelection.set(null);
    this.state.setTool('select');
  }

  isNativePageOverridden(pageIndex: number): boolean {
    return this.nativeRenderVersions().has(pageIndex);
  }

  nativePageVersion(pageIndex: number): number {
    return this.nativeRenderVersions().get(pageIndex) ?? 0;
  }

  /**
   * Debounced recent-file write. Style clicks fire per control, so writing the
   * whole document to IndexedDB (and re-reading every recent record) on each
   * one would stall the UI; the last state wins.
   */
  private recentPersistTimer: ReturnType<typeof setTimeout> | null = null;

  private scheduleRecentPersist(
    name: string,
    bytes: ArrayBuffer,
    editorState: StoredEditorState,
  ): void {
    if (this.recentPersistTimer !== null) {
      clearTimeout(this.recentPersistTimer);
    }
    this.recentPersistTimer = setTimeout(() => {
      this.recentPersistTimer = null;
      void this.recentFiles
        .addOrUpdate(name, bytes, bytes.byteLength, this.totalPages(), editorState)
        .then((entries) => {
          // addOrUpdate already returned the refreshed metadata: no second read.
          if (entries.length > 0) {
            this.recentEntries.set(entries);
          }
        });
    }, 600);
  }

  /**
   * Publishes native-edited bytes without reloading the viewer. The affected
   * page is re-rendered from PDFium in place, so undo/redo and commits only
   * refresh that page's canvas.
   */
  private applyNativeBytesInPlace(
    bytes: ArrayBuffer,
    pageIndices: readonly number[],
    expectedFile?: LoadedFile,
  ): void {
    const file = this.files.currentFiles()[0];
    if (!file || (expectedFile && file !== expectedFile)) {
      return;
    }
    const editorState = this.getStoredEditorState();
    this.files.patchCurrentData(bytes, editorState);
    // Do not close an editor for a different section here: a pending commit
    // can finish after the user has already opened the next one.

    for (const pageIndex of pageIndices) {
      this.nativeRenderVersions.update((map) => {
        const next = new Map(map);
        next.set(pageIndex, (next.get(pageIndex) ?? 0) + 1);
        return next;
      });
      // Object handles changed; drop cached runs for the page.
      this.nativeRunsByKey.update((map) => {
        const next = new Map(map);
        for (const key of Array.from(next.keys())) {
          if (key.startsWith(`${pageIndex}:`)) {
            next.delete(key);
          }
        }
        return next;
      });
      // Re-extract immediately so the next click (and hover highlight) works
      // without a throw-away click that only loads the page.
      if (this.contentEditMode()) {
        const editorPage = this.pagesStore
          .pages()
          .find((candidate) => candidate.sourceIndex === pageIndex);
        if (editorPage) {
          void this.ensureNativeRuns(editorPage);
        }
      }
    }

    // Persist the edited bytes + current annotations without a viewer reload.
    this.scheduleRecentPersist(file.name, bytes, editorState);
    const autoSaveEnabled =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem('ipdfeditor.auto-save') !== 'false'
        : true;
    if (autoSaveEnabled) {
      void this.storage
        .saveDocument(file.name, bytes, editorState)
        .catch(() => undefined);
    }
    this.state.markSaved();
  }

  async toggleFullscreen(): Promise<void> {
    const editor = this.editorRef()?.nativeElement;
    if (!editor) {
      return;
    }
    try {
      if (document.fullscreenElement === editor) {
        await document.exitFullscreen();
      } else {
        await editor.requestFullscreen();
      }
    } catch {
      this.toasts.error('Fullscreen mode is not available in this browser.');
    }
  }

  @HostListener('document:fullscreenchange')
  onFullscreenChange(): void {
    this.isFullscreen.set(document.fullscreenElement === this.editorRef()?.nativeElement);
  }

  togglePagesPanel(): void {
    this.pagesPanelCollapsed.update((collapsed) => !collapsed);
  }

  togglePropertiesPanel(): void {
    this.propertiesPanelCollapsed.update((collapsed) => !collapsed);
  }

  private async load(file: LoadedFile): Promise<void> {
    this.loadedRef = file;
    this.loading.set(true);
    this.state.reset();
    this.viewer.reset();
    this.activeNativeEdit.set(null);
    this.nativeSelection.set(null);
    // A genuinely new document: drop the PDFium document + native history.
    this.textEdit.reset();
    this.nativeFonts.set([]);
    this.nativeRunsByKey.set(new Map());
    this.nativeRenderVersions.set(new Map());
    this.clearNativeReflowGroups();
    this.pageAnnotationViewports.clear();
    this.isAutoScrolling = true;
    if (this.docUrl) {
      URL.revokeObjectURL(this.docUrl);
    }
    this.docUrl = URL.createObjectURL(
      new File([file.data], file.name, { type: 'application/pdf' }),
    );
    this.docName.set(null);
    this.docSrc.set(this.docUrl);
  }

  async onPagesLoaded(event: PagesLoadedEvent): Promise<void> {
    const doc = (event as unknown as { source: { pdfDocument: unknown } })
      .source.pdfDocument;
    this.viewer.setDocument(doc);
    const count = event.pagesCount;
    this.docName.set(this.loadedRef?.name ?? null);

    // Prefetch all page base sizes before initializing layout so sizes are accurate
    await this.prefetch(count);

    // If we have saved editor state (pages and annotations), restore them!
    const savedState = this.loadedRef?.editorState;
    if (savedState && savedState.pages && savedState.pages.length > 0) {
      this.pagesStore.restoreState(
        savedState.pages.map((p) => ({ ...p })),
        undefined,
        savedState.currentId,
      );
      if (savedState.annotations) {
        this.state.restoreAnnotations(savedState.annotations);
      }
      this.pageAnnotationViewports.clear();
      if (savedState.viewports) {
        for (const [pId, vp] of Object.entries(savedState.viewports)) {
          if (vp && vp.width > 0 && vp.height > 0) {
            this.pageAnnotationViewports.set(pId, {
              width: vp.width,
              height: vp.height,
            });
          }
        }
      }
    } else {
      this.pagesStore.init(count);
      this.pageAnnotationViewports.clear();
    }

    this.clearSearch();
    if (this.loadedRef) {
      this.toasts.success(`Opened ${this.loadedRef.name}`);
      // Register in recent files and reset dirty state
      void this.recentFiles.addOrUpdate(
        this.loadedRef.name,
        this.loadedRef.data,
        this.loadedRef.sizeBytes,
        count,
        savedState,
      ).then(() => this.loadRecentEntries());
      this.state.markSaved();
    }
    this.loading.set(false);

    // Ensure document always starts on page 1 or saved active page with top scroll
    this.isAutoScrolling = true;
    const initialPageId =
      (savedState?.currentId && this.pagesStore.pages().some((p) => p.id === savedState.currentId))
        ? savedState.currentId
        : this.pagesStore.pages()[0]?.id;

    if (initialPageId) {
      this.pagesStore.setCurrent(initialPageId);
    }

    this.consumePendingSignature();

    setTimeout(() => {
      const stage = this.stageRef()?.nativeElement;
      if (stage) {
        stage.scrollTop = 0;
        stage.scrollLeft = 0;
      }
      if (initialPageId) {
        this.pagesStore.setCurrent(initialPageId);
      }
      setTimeout(() => {
        this.isAutoScrolling = false;
      }, 100);
    }, 50);
  }

  private async prefetch(count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      try {
        const size = await this.viewer.getPageSize(i, 0);
        this.baseSizes.update((m) => new Map(m).set(i, size));
      } catch {
        /* ignore per-page size errors */
      }
    }
  }

  /* Page navigation */
  scrollToPage(pageId: string, smooth = true): void {
    const stage = this.stageRef()?.nativeElement;
    const el = document.getElementById(`page-wrapper-${pageId}`);
    if (stage && el) {
      this.isAutoScrolling = true;
      el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'center' });
      setTimeout(() => {
        this.isAutoScrolling = false;
      }, 400);
    }
  }

  onPageSelectFromPanel(pageId: string): void {
    this.scrollToPage(pageId);
    if (this.state.mobilePagesOpen()) {
      this.closePagesSheet();
    }
  }

  nextPage(): void {
    const idx = this.pagesStore.currentIndex();
    const pages = this.pagesStore.pages();
    if (idx < pages.length - 1) {
      const nextId = pages[idx + 1].id;
      this.pagesStore.setCurrent(nextId);
      this.scrollToPage(nextId);
    }
  }

  prevPage(): void {
    const idx = this.pagesStore.currentIndex();
    if (idx > 0) {
      const prevId = this.pagesStore.pages()[idx - 1].id;
      this.pagesStore.setCurrent(prevId);
      this.scrollToPage(prevId);
    }
  }

  openExportModal(): void {
    if (!this.docName()) {
      this.toasts.warning('Please open a PDF document first.');
      return;
    }
    this.isExportModalOpen.set(true);
  }

  closeExportModal(): void {
    if (this.exporting()) return;
    this.isExportModalOpen.set(false);
    this.exportProgress.set(null);
  }

  async confirmExportModal(options: DetailedExportOptions): Promise<boolean> {
    const file = this.files.currentFiles()[0];
    if (!file) {
      this.toasts.error('No document is loaded.');
      return false;
    }
    this.exporting.set(true);
    this.state.setIsExporting(true);
    try {
      const allPages = this.pagesStore.pages();
      let targetPages = allPages;

      if (options.pageRange === 'current') {
        const curId = this.pagesStore.currentId();
        const cur = allPages.find((p) => p.id === curId) || allPages[0];
        targetPages = cur ? [cur] : allPages;
      } else if (options.pageRange === 'selected') {
        const selIds = this.pagesStore.selected();
        if (selIds.size > 0) {
          targetPages = allPages.filter((p) => selIds.has(p.id));
        }
      }

      const pageSpecs = targetPages.map((p) => {
        const dispSize = this.getPageDisplaySize(p);
        const anns = this.state.annotationsFor(p.id);
        return {
          sourceIndex: p.sourceIndex,
          rotation: p.rotation,
          annotations: anns,
          baseWidth: dispSize.width,
          baseHeight: dispSize.height,
        };
      });

      // ── Annotation + page layout export ────────────────────────────────────
      const bytes = await this.exporter.exportDocument(
        new Uint8Array(file.data.slice(0)),
        pageSpecs,
        options,
        (progress) => {
          this.exportProgress.set(progress);
        },
      );

      const editorState = this.getStoredEditorState();
      const buffer = bytes.slice().buffer;
      await this.recentFiles.addOrUpdate(
        file.name,
        buffer,
        bytes.byteLength,
        pageSpecs.length,
        editorState,
      );
      const autoSaveEnabled =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem('ipdfeditor.auto-save') !== 'false'
          : true;
      if (autoSaveEnabled) {
        await this.storage.saveDocument(file.name, buffer, editorState);
      }

      const downloadFilename = sanitizePdfFilename(options.filename);
      this.downloads.download(
        new Blob([bytes.slice()], { type: 'application/pdf' }),
        downloadFilename,
      );
      this.toasts.success(`Exported "${downloadFilename}" successfully!`);
      this.state.markSaved();
      this.closeExportModal();
      return true;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not export the document.';
      this.toasts.error(message);
      return false;
    } finally {
      this.exporting.set(false);
      this.state.setIsExporting(false);
      this.exportProgress.set(null);
    }
  }

  async exportPdf(): Promise<boolean> {
    this.openExportModal();
    return true;
  }

  /* Zoom */
  zoomIn(): void {
    this.zoomBy(1.1);
  }

  zoomOut(): void {
    this.zoomBy(1 / 1.1);
  }

  private zoomBy(factor: number, clientX?: number, clientY?: number): void {
    const stage = this.stageRef()?.nativeElement;
    const current = this.displaySize()?.scale ?? this.state.zoom();
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const minZoom = isMobile ? 0.4 : 0.25;
    const maxZoom = isMobile ? 3.5 : 5.0;
    const next = Math.min(maxZoom, Math.max(minZoom, current * factor));
    if (!stage) {
      this.state.setZoom(next);
      return;
    }

    const stageRect = stage.getBoundingClientRect();
    const focalScreenX =
      typeof clientX === 'number'
        ? clientX
        : stageRect.left + stageRect.width / 2;
    const focalScreenY =
      typeof clientY === 'number'
        ? clientY
        : stageRect.top + stageRect.height / 2;

    // Find the page under focal point or current active page
    let targetWrapper = document
      .elementFromPoint(focalScreenX, focalScreenY)
      ?.closest('.editor__page-wrapper') as HTMLElement | null;

    if (!targetWrapper) {
      const activeId = this.pagesStore.currentId();
      targetWrapper = activeId
        ? stage.querySelector<HTMLElement>(`#page-wrapper-${activeId}`)
        : stage.querySelector<HTMLElement>('.editor__page-wrapper');
    }

    const targetPageId =
      targetWrapper?.getAttribute('data-page-id') ||
      this.pagesStore.currentId() ||
      '';
    const pageFrame = targetWrapper?.querySelector<HTMLElement>(
      '.editor__page-frame',
    );
    const frameRect = pageFrame
      ? pageFrame.getBoundingClientRect()
      : stageRect;

    const focalPageX = (focalScreenX - frameRect.left) / current;
    const focalPageY = (focalScreenY - frameRect.top) / current;

    this.isAutoScrolling = true;
    this.state.setZoom(next);
    if (targetPageId) {
      this.pagesStore.setCurrent(targetPageId);
    }

    requestAnimationFrame(() => {
      const updatedWrapper = targetPageId
        ? stage.querySelector<HTMLElement>(`#page-wrapper-${targetPageId}`)
        : null;
      if (updatedWrapper) {
        const frame = updatedWrapper.querySelector<HTMLElement>(
          '.editor__page-frame',
        );
        const fRect = frame
          ? frame.getBoundingClientRect()
          : updatedWrapper.getBoundingClientRect();

        const currentFocalScreenX = fRect.left + focalPageX * next;
        const currentFocalScreenY = fRect.top + focalPageY * next;

        const deltaX = currentFocalScreenX - focalScreenX;
        const deltaY = currentFocalScreenY - focalScreenY;

        stage.scrollLeft = Math.max(0, Math.round(stage.scrollLeft + deltaX));
        stage.scrollTop = Math.max(0, Math.round(stage.scrollTop + deltaY));
      }

      setTimeout(() => {
        this.isAutoScrolling = false;
        if (targetPageId) {
          this.pagesStore.setCurrent(targetPageId);
        }
      }, 60);
    });
  }

  /** Ctrl/Cmd + wheel also receives trackpad pinch gestures in modern browsers. */
  onWorkspaceWheel(event: WheelEvent): void {
    if (!event.ctrlKey && !event.metaKey) {
      return;
    }
    event.preventDefault();
    const factor = Math.min(
      1.2,
      Math.max(0.8, Math.exp(-event.deltaY * 0.001)),
    );
    this.zoomBy(factor, event.clientX, event.clientY);
  }

  setFit(mode: 'width' | 'page'): void {
    this.state.setFit(mode);
  }

  toggleFit(): void {
    const current = this.state.fitMode();
    const next = current === 'width' ? 'page' : 'width';
    this.state.setFit(next);
  }

  resetZoom(): void {
    this.state.resetZoom();
  }

  readonly isPanning = signal(false);
  readonly isSpacePanning = signal(false);
  private panStart: { x: number; y: number; scrollLeft: number; scrollTop: number } | null = null;

  /**
   * Closes the active section when the pointer goes down outside its visible
   * frame.
   *
   * The inline textarea spans the whole text column so paragraphs can wrap,
   * which leaves an invisible input area to the right of a short section. This
   * page-level check makes that area behave like the rest of the page instead
   * of letting the textarea swallow the click.
   */
  private dismissNativeIfOutsideFrame(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    const edit = this.activeNativeEdit();
    if (!edit?.block || this.nativeResize || this.nativeMove) {
      return;
    }
    const page = this.pagesStore.pages().find((p) => p.id === edit.pageId);
    if (!page) {
      return;
    }
    const pageFrame = document
      .getElementById(`page-wrapper-${edit.pageId}`)
      ?.querySelector<HTMLElement>('.editor__page-frame');
    if (!pageFrame) {
      return;
    }
    const frame = this.nativeSectionFrame(edit.block, page);
    const rect = pageFrame.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const inside =
      x >= frame.left &&
      x <= frame.left + frame.width &&
      y >= frame.top &&
      y <= frame.top + frame.height;
    if (!inside) {
      this.dismissNativeSelection();
    }
  }

  onStagePointerDown(event: PointerEvent): void {
    if (this.contentEditMode()) {
      this.dismissNativeIfOutsideFrame(event);
    }
    if (event.pointerType === 'touch') {
      return;
    }
    const isHand =
      this.state.tool() === 'hand' ||
      this.isSpacePanning() ||
      event.button === 1;
    if (!isHand) {
      return;
    }
    const stage = this.stageRef()?.nativeElement;
    if (!stage) {
      return;
    }
    this.isPanning.set(true);
    this.panStart = {
      x: event.clientX,
      y: event.clientY,
      scrollLeft: stage.scrollLeft,
      scrollTop: stage.scrollTop,
    };
    stage.setPointerCapture?.(event.pointerId);
  }

  onStagePointerMove(event: PointerEvent): void {
    if (!this.isPanning() || !this.panStart) {
      return;
    }
    const stage = this.stageRef()?.nativeElement;
    if (!stage) {
      return;
    }
    const dx = event.clientX - this.panStart.x;
    const dy = event.clientY - this.panStart.y;
    stage.scrollLeft = this.panStart.scrollLeft - dx;
    stage.scrollTop = this.panStart.scrollTop - dy;
  }

  private isAutoScrolling = false;
  private scrollRafId: number | null = null;

  onStageScroll(event: Event): void {
    if (this.isAutoScrolling) {
      return;
    }

    if (this.scrollRafId === null) {
      this.scrollRafId = requestAnimationFrame(() => {
        this.scrollRafId = null;
        this.detectActivePageInViewport();
      });
    }
  }

  private detectActivePageInViewport(): void {
    const stage = this.stageRef()?.nativeElement;
    if (!stage || this.isAutoScrolling) {
      return;
    }

    const stageRect = stage.getBoundingClientRect();
    const centerX = stageRect.left + stageRect.width / 2;
    const centerY = stageRect.top + stageRect.height / 2;

    const el = document.elementFromPoint(centerX, centerY);
    const wrapper = el?.closest('.editor__page-wrapper') as HTMLElement | null;

    if (wrapper) {
      const pageId = wrapper.getAttribute('data-page-id');
      if (pageId && pageId !== this.pagesStore.currentId()) {
        this.pagesStore.setCurrent(pageId);
      }
    }
  }

  onPagePointerDown(pageId: string): void {
    if (this.pagesStore.currentId() !== pageId) {
      this.pagesStore.setCurrent(pageId);
    }
  }

  onStagePointerUp(event: PointerEvent): void {
    if (this.isPanning()) {
      this.isPanning.set(false);
      this.panStart = null;
      const stage = this.stageRef()?.nativeElement;
      stage?.releasePointerCapture?.(event.pointerId);
    }
    if (this.state.modified()) {
      void this.autoSaveSilently();
    }
  }

  onStagePointerLeave(_event: PointerEvent): void {
    if (this.state.modified()) {
      void this.autoSaveSilently();
    }
  }

  @HostListener('window:pointerup')
  @HostListener('window:touchend')
  onWindowPointerEnd(): void {
    if (this.state.modified()) {
      void this.autoSaveSilently();
    }
  }

  @HostListener('window:blur')
  onWindowBlur(): void {
    if (this.state.modified()) {
      void this.autoSaveSilently();
    }
  }

  @HostListener('window:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (this.state.pendingPlacement()) {
        this.cancelPendingPlacement();
        return;
      }
      if (this.contentEditMode()) {
        this.exitContentEditMode();
        return;
      }
      if (this.isFullscreen()) {
        void document.exitFullscreen();
        return;
      }
    }

    const target = event.target as HTMLElement | null;
    const isInput =
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable);

    if (event.code === 'Space' && !isInput && !this.isSpacePanning()) {
      event.preventDefault();
      this.isSpacePanning.set(true);
      return;
    }

    const hasZoomModifier = event.ctrlKey || event.metaKey;

    // Ctrl/Cmd+O — Open new file
    if (hasZoomModifier && event.key.toLowerCase() === 'o') {
      event.preventDefault();
      void this.openNewFile();
      return;
    }

    // Ctrl/Cmd+S — Save current document progress locally
    if (hasZoomModifier && event.key.toLowerCase() === 's' && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (this.docName()) {
        void this.onManualSaveClick();
      }
      return;
    }

    const isZoomIn = event.key === '+' || event.key === '=' || event.code === 'NumpadAdd';
    const isZoomOut = event.key === '-' || event.key === '_' || event.code === 'NumpadSubtract';
    if (hasZoomModifier && (isZoomIn || isZoomOut)) {
      event.preventDefault();
      this.zoomBy(isZoomIn ? 1.1 : 1 / 1.1);
      return;
    }

    if (isInput) {
      return;
    }

    // Undo / Redo keyboard shortcuts
    const isUndo = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.shiftKey;
    const isRedo = (event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === 'y' || (event.key.toLowerCase() === 'z' && event.shiftKey));
    if (isUndo) {
      event.preventDefault();
      if (this.contentEditMode() && this.textEdit.canUndo()) {
        void this.nativeUndo();
        return;
      }
      const res = this.state.undo();
      if (res.success && res.description) {
        this.toasts.info(`Undone: ${res.description}`);
      }
      return;
    }
    if (isRedo) {
      event.preventDefault();
      if (this.contentEditMode() && this.textEdit.canRedo()) {
        void this.nativeRedo();
        return;
      }
      const res = this.state.redo();
      if (res.success && res.description) {
        this.toasts.info(`Redone: ${res.description}`);
      }
      return;
    }

    const hasModifier = event.ctrlKey || event.metaKey;
    const selectedIds = this.state.selectedIds();

    if (!hasModifier && !isInput && selectedIds.length === 0) {
      const k = event.key.toLowerCase();
      if (event.shiftKey && k === 'e') { this.selectTool('content-edit'); return; }
      if (k === 'v') { this.selectTool('select'); return; }
      if (k === 'h') { this.selectTool('hand'); return; }
      if (k === 't') { this.selectTool('text'); return; }
      if (k === 'p') { this.selectTool('pen'); return; }
      if (k === 'e' && !event.shiftKey) { this.selectTool('eraser'); return; }
      if (k === 's') { this.onShapeToolClick(); return; }
      if (k === 'i') { this.onIconToolClick(); return; }
    }

    if (selectedIds.length === 0) {
      return;
    }

    if (hasModifier && event.key.toLowerCase() === 'g') {
      event.preventDefault();
      const pageId = this.currentPageId();
      if (event.shiftKey) {
        this.state.ungroupSelected(pageId);
      } else if (event.altKey) {
        this.state.regroupSelected(pageId);
      } else {
        this.state.groupSelected(pageId);
      }
      return;
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      this.state.deleteSelected(this.currentPageId());
      return;
    }

    if (
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown'
    ) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      let dx = 0;
      let dy = 0;
      if (event.key === 'ArrowLeft') dx = -step;
      if (event.key === 'ArrowRight') dx = step;
      if (event.key === 'ArrowUp') dy = -step;
      if (event.key === 'ArrowDown') dy = step;
      for (const id of selectedIds) {
        this.state.nudgeAnnotation(id, dx, dy);
      }
    }
  }

  @HostListener('window:keyup', ['$event'])
  onKeyup(event: KeyboardEvent): void {
    if (event.code === 'Space') {
      this.isSpacePanning.set(false);
      if (this.isPanning()) {
        this.isPanning.set(false);
        this.panStart = null;
      }
    }
  }

  /* Search */
  private offscreenMeasureCtx: CanvasRenderingContext2D | null = null;

  private getMeasureContext(): CanvasRenderingContext2D | null {
    if (!this.offscreenMeasureCtx && typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      this.offscreenMeasureCtx = c.getContext('2d');
    }
    return this.offscreenMeasureCtx;
  }

  onSearch(value: string): void {
    this.searchQuery.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.runSearch(value), 300);
  }

  onSearchKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey) {
        this.searchPrev();
      } else {
        this.searchNext();
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.clearSearch();
    }
  }

  private async runSearch(query: string): Promise<void> {
    const q = query.trim().toLowerCase();
    if (!q) {
      this.clearSearch();
      return;
    }

    const pages = this.pagesStore.pages();
    const allMatches: SearchMatch[] = [];
    const hitPageIndices: number[] = [];
    const ctx = this.getMeasureContext();

    for (let pIdx = 0; pIdx < pages.length; pIdx++) {
      const page = pages[pIdx];
      const pageId = page.id;
      let pageHasHit = false;

      // 1. Search PDF document embedded text
      try {
        const textData = await this.viewer.getPageTextData(page.sourceIndex, page.rotation || 0);
        for (let sIdx = 0; sIdx < textData.spans.length; sIdx++) {
          const span = textData.spans[sIdx];
          const spanLower = span.str.toLowerCase();
          let pos = spanLower.indexOf(q);
          while (pos !== -1) {
            const endPos = pos + q.length;
            const normRect = calcMatchNormRect(
              span,
              pos,
              endPos,
              textData.viewport,
              ctx,
            );
            allMatches.push({
              id: `sm-${pageId}-span-${sIdx}-${pos}`,
              pageIndex: page.sourceIndex,
              pageId: page.id,
              normRect,
              text: span.str.slice(pos, endPos),
            });
            pageHasHit = true;
            pos = spanLower.indexOf(q, endPos);
          }
        }
      } catch {
        /* skip unreadable page */
      }

      // 2. Search user-added overlay text annotations on this page
      const annotations = this.state.annotationsFor(pageId);
      const dispSize = this.getPageDisplaySize(page);
      for (const ann of annotations) {
        if (ann.type === 'text' && ann.text) {
          const textAnn = ann as TextAnnotation;
          const textLower = textAnn.text.toLowerCase();
          let pos = textLower.indexOf(q);
          const totalW = textAnn.rect.width;
          const totalH = textAnn.rect.height;
          const strLen = textAnn.text.length;

          while (pos !== -1 && strLen > 0) {
            const endPos = pos + q.length;
            let startFrac = pos / strLen;
            let endFrac = endPos / strLen;
            if (ctx) {
              ctx.font = `${textAnn.fontSize}px ${textAnn.fontFamily || 'sans-serif'}`;
              const fullMeas = ctx.measureText(textAnn.text).width;
              if (fullMeas > 0) {
                startFrac = ctx.measureText(textAnn.text.slice(0, pos)).width / fullMeas;
                endFrac = ctx.measureText(textAnn.text.slice(0, endPos)).width / fullMeas;
              }
            }
            const matchPixelX = textAnn.rect.x + startFrac * totalW;
            const matchPixelW = (endFrac - startFrac) * totalW;
            const matchPixelY = textAnn.rect.y;
            const matchPixelH = totalH;

            allMatches.push({
              id: `sm-${pageId}-ann-${ann.id}-${pos}`,
              pageIndex: page.sourceIndex,
              pageId: page.id,
              normRect: {
                x: Math.max(0, matchPixelX / (dispSize.width || 1)),
                y: Math.max(0, matchPixelY / (dispSize.height || 1)),
                width: Math.max(0.002, matchPixelW / (dispSize.width || 1)),
                height: Math.max(0.005, matchPixelH / (dispSize.height || 1)),
              },
              text: textAnn.text.slice(pos, endPos),
            });
            pageHasHit = true;
            pos = textLower.indexOf(q, endPos);
          }
        }
      }

      if (pageHasHit) {
        hitPageIndices.push(pIdx);
      }
    }

    this.searchMatches.set(allMatches);
    this.searchHits.set(hitPageIndices);

    if (allMatches.length > 0) {
      this.currentMatchIndex.set(0);
      const first = allMatches[0];
      this.pagesStore.setCurrent(first.pageId);
      this.scrollToMatch(first);
    } else {
      this.currentMatchIndex.set(-1);
    }
  }

  searchNext(): void {
    const list = this.searchMatches();
    if (!list.length) {
      return;
    }
    const nextIdx = (this.currentMatchIndex() + 1) % list.length;
    this.currentMatchIndex.set(nextIdx);
    const target = list[nextIdx];
    this.pagesStore.setCurrent(target.pageId);
    this.scrollToMatch(target);
  }

  searchPrev(): void {
    const list = this.searchMatches();
    if (!list.length) {
      return;
    }
    const prevIdx = (this.currentMatchIndex() - 1 + list.length) % list.length;
    this.currentMatchIndex.set(prevIdx);
    const target = list[prevIdx];
    this.pagesStore.setCurrent(target.pageId);
    this.scrollToMatch(target);
  }

  clearSearch(): void {
    this.searchQuery.set('');
    this.searchMatches.set([]);
    this.searchHits.set([]);
    this.currentMatchIndex.set(-1);
  }

  scrollToMatch(match: SearchMatch): void {
    const stage = this.stageRef()?.nativeElement;
    const pageEl = document.getElementById(`page-wrapper-${match.pageId}`);
    if (!stage || !pageEl) {
      return;
    }
    const page = this.pagesStore.pages().find((p) => p.id === match.pageId);
    if (!page) {
      return;
    }
    const dispSize = this.getPageDisplaySize(page);
    const matchPixelY = pageEl.offsetTop + match.normRect.y * dispSize.height;
    const matchH = match.normRect.height * dispSize.height;
    const targetScrollTop = matchPixelY - stage.clientHeight / 2 + matchH / 2;

    this.isAutoScrolling = true;
    stage.scrollTo({
      top: Math.max(0, targetScrollTop),
      behavior: 'smooth',
    });
    setTimeout(() => {
      this.isAutoScrolling = false;
    }, 400);
  }
}
