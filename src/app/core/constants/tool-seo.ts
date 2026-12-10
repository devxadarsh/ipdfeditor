import { PDF_TOOLS, PdfToolDefinition } from './pdf-tools';
import {
  PageSeoConfig,
  SEO_CONFIGS,
  SITE_NAME,
} from './seo-data';

const ALIASED_SEO_KEYS: Record<string, string> = {
  'pdf-to-word': 'pdfToWord',
  'jpg-to-pdf': 'jpgToPdf',
  'pdf-to-jpg': 'pdfToJpg',
  sign: 'signature',
  edit: 'editor',
};

function generatedToolConfig(tool: PdfToolDefinition): PageSeoConfig {
  const title = `${tool.title} — Free Client-Side PDF Tool`;
  const metaDescription = `${tool.description} 100% free and private: files stay on your device and are never uploaded.`;
  return {
    title: `${title} | ${SITE_NAME}`,
    metaDescription,
    keywords: `pdf, ${tool.keywords.join(', ')}, free pdf tools, private pdf editor`,
    canonicalPath: tool.slug,
    breadcrumbs: [
      { label: 'Home', path: '/' },
      { label: 'PDF Tools', path: '/tools' },
      { label: tool.title, path: tool.slug },
    ],
    heading: tool.title,
    subHeading: tool.description,
    howToTitle: `How to use ${tool.title}`,
    steps: [
      {
        stepNumber: 1,
        title: 'Open your file',
        description: 'Choose or drop a file. It loads directly into browser memory.',
        icon: 'fa-solid fa-folder-open',
      },
      {
        stepNumber: 2,
        title: 'Configure the tool',
        description: 'Pick the pages, options and output format you need.',
        icon: 'fa-solid fa-sliders',
      },
      {
        stepNumber: 3,
        title: 'Download the result',
        description: 'Process locally and save the finished file to your device.',
        icon: 'fa-solid fa-download',
      },
    ],
    benefitsTitle: `Why use ${SITE_NAME} for ${tool.title}`,
    benefits: [
      {
        title: 'Private by architecture',
        description: 'Files are processed in your browser and never uploaded to a server.',
        icon: 'fa-solid fa-shield-halved',
      },
      {
        title: 'Free and accountless',
        description: 'No sign-up, subscription, watermark or page limit.',
        icon: 'fa-solid fa-infinity',
      },
      {
        title: 'Works on modern browsers',
        description: 'Runs locally on desktop, tablet and mobile with WebAssembly and Canvas.',
        icon: 'fa-solid fa-laptop',
      },
    ],
    faqsTitle: `${tool.title} FAQ`,
    faqs: [
      {
        question: 'Are my files uploaded to a server?',
        answer: 'No. The tool runs entirely in your browser. Your document bytes stay on your device.',
      },
      {
        question: 'Is this tool free?',
        answer: 'Yes. The tool is free to use with no account, watermark or page limit.',
      },
      {
        question: 'What are the limitations?',
        answer:
          tool.badge === 'Best-effort' || tool.badge === 'Limited'
            ? 'This tool provides a best-effort local result. Complex layouts, fonts or unsupported source formats may look different from a desktop office suite.'
            : 'Very large or encrypted PDFs may need to be unlocked first, and browser memory limits still apply.',
      },
    ],
    relatedTools: PDF_TOOLS.filter(
      (candidate) => candidate.category === tool.category && candidate.id !== tool.id,
    )
      .slice(0, 3)
      .map((candidate) => ({
        title: candidate.title,
        description: candidate.description,
        icon: candidate.icon,
        path: candidate.slug,
        badge: candidate.badge,
      })),
  };
}

export const GENERATED_TOOL_SEO: Record<string, PageSeoConfig> = {};

for (const tool of PDF_TOOLS) {
  const alias = ALIASED_SEO_KEYS[tool.id];
  const source = alias ? SEO_CONFIGS[alias] : SEO_CONFIGS[tool.id];
  GENERATED_TOOL_SEO[tool.id] = source
    ? {
        ...source,
        canonicalPath: tool.slug,
        breadcrumbs: [
          { label: 'Home', path: '/' },
          { label: 'PDF Tools', path: '/tools' },
          { label: tool.title, path: tool.slug },
        ],
      }
    : generatedToolConfig(tool);
}

export function toolSeo(toolId: string): PageSeoConfig {
  return (
    GENERATED_TOOL_SEO[toolId] ??
    SEO_CONFIGS[toolId] ??
    SEO_CONFIGS['tools']
  );
}
