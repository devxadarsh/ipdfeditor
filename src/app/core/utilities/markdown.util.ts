export interface MarkdownTextItem {
  readonly str?: string;
  readonly fontName?: string;
  readonly height?: number;
  readonly transform?: readonly number[];
}

interface Span {
  readonly text: string;
  readonly x: number;
  readonly size: number;
  readonly bold: boolean;
}

interface Line {
  y: number;
  size: number;
  readonly spans: Span[];
}

function escapeMarkdown(text: string): string {
  return text.replace(/([\\`*_{}[\]()#+\-!|>])/g, '\\$1');
}

function lineText(line: Line): string {
  return line.spans
    .map((span) => span.text.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function median(values: readonly number[]): number {
  if (!values.length) return 12;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function pageToMarkdown(items: readonly MarkdownTextItem[]): string {
  const lines: Line[] = [];

  for (const item of items) {
    const text = item.str ?? '';
    if (!text.trim()) continue;
    const transform = item.transform;
    const x = transform?.[4] ?? 0;
    const y = transform?.[5] ?? 0;
    const size =
      Math.abs(transform?.[3] ?? 0) ||
      Math.abs(item.height ?? 0) ||
      12;
    const bold = /bold|black|heavy|semibold/i.test(item.fontName ?? '');

    const existing = lines.find((line) => Math.abs(line.y - y) < Math.max(2, size * 0.45));
    const span: Span = { text: text.trim(), x, size, bold };
    if (existing) {
      existing.spans.push(span);
      existing.size = Math.max(existing.size, size);
    } else {
      lines.push({ y, size, spans: [span] });
    }
  }

  lines.sort((a, b) => b.y - a.y);
  const typicalSize = median(lines.map((line) => line.size));
  const output: string[] = [];

  for (const line of lines) {
    line.spans.sort((a, b) => a.x - b.x);
    const text = lineText(line);
    if (!text) continue;

    if (/^[•●▪◦‣-]\s+/.test(text)) {
      output.push(`- ${escapeMarkdown(text.replace(/^[•●▪◦‣-]\s+/, ''))}`);
      continue;
    }
    const numbered = /^(\d+[.)]\s+)(.*)$/.exec(text);
    if (numbered) {
      output.push(`${numbered[1]}${escapeMarkdown(numbered[2])}`);
      continue;
    }

    const ratio = line.size / (typicalSize || 12);
    if (ratio >= 1.55) {
      output.push(`# ${escapeMarkdown(text)}`);
    } else if (ratio >= 1.28) {
      output.push(`## ${escapeMarkdown(text)}`);
    } else if (ratio >= 1.12) {
      output.push(`### ${escapeMarkdown(text)}`);
    } else if (line.spans.every((span) => span.bold) && text.length < 120) {
      output.push(`**${escapeMarkdown(text)}**`);
    } else {
      output.push(escapeMarkdown(text));
    }
  }

  return output.join('\n\n');
}

export function buildMarkdownFromPages(
  pages: ReadonlyArray<readonly MarkdownTextItem[]>,
): string {
  return pages
    .map((page, index) => {
      const content = pageToMarkdown(page);
      if (!content.trim()) return '';
      return index === 0 ? content : `---\n\n${content}`;
    })
    .filter(Boolean)
    .join('\n\n');
}
