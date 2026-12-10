import {
  PDF_TOOLS,
  PDF_TOOL_CATEGORIES,
} from './pdf-tools';

describe('PDF tool registry', () => {
  it('contains the complete iLovePDF-style catalog without workflows', () => {
    expect(PDF_TOOLS.length).toBe(31);
    expect(PDF_TOOLS.some((tool) => /workflow/i.test(tool.title))).toBeFalse();
  });

  it('has unique ids and slugs', () => {
    expect(new Set(PDF_TOOLS.map((tool) => tool.id)).size).toBe(PDF_TOOLS.length);
    expect(new Set(PDF_TOOLS.map((tool) => tool.slug)).size).toBe(PDF_TOOLS.length);
  });

  it('assigns every tool to a non-empty category', () => {
    for (const category of PDF_TOOL_CATEGORIES) {
      expect(category.items.length).toBeGreaterThan(0);
    }
    expect(
      PDF_TOOL_CATEGORIES.reduce((total, category) => total + category.items.length, 0),
    ).toBe(PDF_TOOLS.length);
  });

  it('uses root-relative canonical slugs', () => {
    for (const tool of PDF_TOOLS) {
      expect(tool.slug.startsWith('/')).toBeTrue();
      expect(tool.slug.includes(' ')).toBeFalse();
    }
  });
});
