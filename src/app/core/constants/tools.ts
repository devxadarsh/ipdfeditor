import { EditorTool, PdfToolId } from '../models/pdf.models';
import { PDF_TOOL_CATEGORIES } from './pdf-tools';

export interface NavItem {
  readonly label: string;
  readonly path: string;
  readonly icon: string;
}

export const NAV_ITEMS: NavItem[] = [
  { label: 'Home', path: '/', icon: 'fa-solid fa-house' },
  { label: 'Tools', path: '/tools', icon: 'fa-solid fa-toolbox' },
  { label: 'Editor', path: '/edit-pdf', icon: 'fa-solid fa-pen-to-square' },
  { label: 'Merge', path: '/merge-pdf', icon: 'fa-solid fa-object-group' },
  { label: 'Split', path: '/split-pdf', icon: 'fa-solid fa-scissors' },
  { label: 'Compress', path: '/compress-pdf', icon: 'fa-solid fa-compress' },
  { label: 'Convert', path: '/convert', icon: 'fa-solid fa-arrows-rotate' },
  {
    label: 'Protect',
    path: '/protect-pdf',
    icon: 'fa-solid fa-lock',
  },
  {
    label: 'Unlock',
    path: '/unlock-pdf',
    icon: 'fa-solid fa-lock-open',
  },
  { label: 'Signature', path: '/sign-pdf', icon: 'fa-solid fa-signature' },
  { label: 'Recent', path: '/recent', icon: 'fa-solid fa-clock-rotate-left' },
  { label: 'Settings', path: '/settings', icon: 'fa-solid fa-gear' },
  { label: 'Help', path: '/help', icon: 'fa-solid fa-circle-question' },
];

export const EDITOR_TOOLS: EditorTool[] = [
  {
    id: 'select',
    label: 'Select',
    icon: 'fa-solid fa-arrow-pointer',
    shortcut: 'V',
    group: 'navigation',
  },
  {
    id: 'hand',
    label: 'Hand',
    icon: 'fa-solid fa-hand',
    shortcut: 'H',
    group: 'navigation',
  },
  {
    id: 'text',
    label: 'Text',
    icon: 'fa-solid fa-font',
    shortcut: 'T',
    group: 'content',
  },
  {
    id: 'highlight',
    label: 'Highlight',
    icon: 'fa-solid fa-highlighter',
    shortcut: 'Shift+H',
    group: 'content',
  },
  {
    id: 'underline',
    label: 'Underline',
    icon: 'fa-solid fa-underline',
    group: 'content',
  },
  {
    id: 'strikethrough',
    label: 'Strikethrough',
    icon: 'fa-solid fa-strikethrough',
    group: 'content',
  },
  {
    id: 'content-edit',
    label: 'Edit PDF Text',
    icon: 'fa-solid fa-i-cursor',
    shortcut: 'Shift+E',
    group: 'content',
  },
  {
    id: 'pen',
    label: 'Pen',
    icon: 'fa-solid fa-pen',
    group: 'drawing',
  },
  {
    id: 'freehand',
    label: 'Freehand',
    icon: 'fa-solid fa-pen-ruler',
    group: 'drawing',
  },
  {
    id: 'eraser',
    label: 'Eraser',
    icon: 'fa-solid fa-eraser',
    group: 'drawing',
  },
  {
    id: 'shape',
    label: 'Shapes',
    icon: 'fa-solid fa-shapes',
    shortcut: 'S',
    group: 'shapes',
  },
  {
    id: 'icon',
    label: 'Icons',
    icon: 'fa-solid fa-icons',
    shortcut: 'I',
    group: 'shapes',
  },
  {
    id: 'image',
    label: 'Image',
    icon: 'fa-solid fa-image',
    group: 'media',
  },
  {
    id: 'signature',
    label: 'Signature',
    icon: 'fa-solid fa-signature',
    group: 'media',
  },
  {
    id: 'stamp',
    label: 'Stamp',
    icon: 'fa-solid fa-stamp',
    group: 'media',
  },
  {
    id: 'comment',
    label: 'Comment',
    icon: 'fa-solid fa-comment',
    group: 'media',
  },
];

export type ToolCardCategory =
  | 'edit'
  | 'organize'
  | 'optimize'
  | 'security'
  | 'convert-to'
  | 'convert-from';

export interface ToolCategory {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly icon: string;
  readonly items: ToolCard[];
}

export interface ToolCard {
  readonly title: string;
  readonly description: string;
  readonly icon: string;
  readonly path: string;
  readonly badge?: string;
  readonly category?: ToolCardCategory;
  readonly keywords?: readonly string[];
}

const CATEGORY_TOOL_THEME: Record<string, ToolCardCategory> = {
  organize: 'organize',
  optimize: 'optimize',
  'convert-to': 'optimize',
  'convert-from': 'optimize',
  edit: 'edit',
  security: 'security',
};

/**
 * Backwards-compatible catalog derived from the canonical PDF tool registry.
 * New code should import PDF_TOOLS / PDF_TOOL_CATEGORIES directly.
 */
export const TOOL_CATEGORIES: ToolCategory[] = PDF_TOOL_CATEGORIES.map((cat) => ({
  id: cat.id,
  title: cat.title,
  description: cat.description,
  icon: cat.icon,
  items: cat.items.map((tool) => ({
    title: tool.title,
    description: tool.description,
    icon: tool.icon,
    path: tool.slug,
    badge: tool.badge,
    category: CATEGORY_TOOL_THEME[cat.id] ?? 'edit',
    keywords: tool.keywords,
  })),
}));

export { PDF_TOOLS, PDF_TOOL_CATEGORIES, PDF_TOOLS_BY_SLUG } from './pdf-tools';
export type {
  PdfToolDefinition,
  PdfToolCategory,
  PdfToolCategoryId,
  PdfToolEngine,
} from './pdf-tools';
