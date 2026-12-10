import { diffStats, diffWords } from './diff.util';

describe('diffWords', () => {
  it('marks inserted words', () => {
    const segments = diffWords('hello world', 'hello brave world');
    expect(segments.some((segment) => segment.kind === 'add' && segment.text.includes('brave'))).toBeTrue();
    expect(diffStats(segments).added).toBe(1);
  });

  it('marks removed words', () => {
    const segments = diffWords('one two three', 'one three');
    expect(segments.some((segment) => segment.kind === 'remove' && segment.text.includes('two'))).toBeTrue();
    expect(diffStats(segments).removed).toBe(1);
  });

  it('returns identical text as unchanged', () => {
    const segments = diffWords('same text', 'same text');
    expect(segments.every((segment) => segment.kind === 'same')).toBeTrue();
    expect(diffStats(segments).unchanged).toBe(2);
  });
});
