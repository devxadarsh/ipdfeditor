import { buildMarkdownFromPages } from './markdown.util';

const item = (str: string, x: number, y: number, size: number) => ({
  str,
  fontName: 'Helvetica',
  height: size,
  transform: [size, 0, 0, size, x, y],
});

describe('buildMarkdownFromPages', () => {
  it('detects headings from relative font size', () => {
    const markdown = buildMarkdownFromPages([
      [
        item('Big Heading', 0, 700, 24),
        item('Body text on the page.', 0, 650, 10),
        item('More body text follows.', 0, 630, 10),
      ],
    ]);
    expect(markdown).toContain('# Big Heading');
    expect(markdown).toContain('Body text on the page.');
  });

  it('renders bullet lines, numbered lists and page separators', () => {
    const markdown = buildMarkdownFromPages([
      [
        item('- First item', 0, 700, 10),
        item('1) Numbered *item*', 0, 690, 10),
        item('- Second item', 0, 680, 10),
      ],
      [item('Next page text that is long enough.', 0, 700, 10)],
    ]);
    expect(markdown).toContain('- First item');
    expect(markdown).toContain('1) Numbered \\*item\\*');
    expect(markdown).toContain('---');
  });

  it('escapes markdown control characters', () => {
    const markdown = buildMarkdownFromPages([[item('Use *stars* and _underscores_', 0, 700, 10)]]);
    expect(markdown).toContain('\\*stars\\*');
  });
});
