export type DiffKind = 'same' | 'add' | 'remove';

export interface DiffSegment {
  readonly kind: DiffKind;
  readonly text: string;
}

function tokenize(text: string): string[] {
  return text.split(/(\s+)/).filter((token) => token.length > 0);
}

/**
 * Word-level LCS diff. Whitespace tokens are preserved so the result can be
 * rendered as readable text. Inputs are capped by the caller for very large
 * documents.
 */
export function diffWords(before: string, after: string): DiffSegment[] {
  const a = tokenize(before);
  const b = tokenize(after);

  if (a.length * b.length > 2_000_000) {
    return [
      { kind: 'remove', text: before },
      { kind: 'add', text: after },
    ];
  }

  const lengths: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );

  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i][j] =
        a[i] === b[j]
          ? lengths[i + 1][j + 1] + 1
          : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }

  const segments: DiffSegment[] = [];
  let i = 0;
  let j = 0;

  const push = (kind: DiffKind, text: string): void => {
    if (!text) return;
    const last = segments[segments.length - 1];
    if (last && last.kind === kind) {
      segments[segments.length - 1] = { kind, text: last.text + text };
    } else {
      segments.push({ kind, text });
    }
  };

  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push('same', a[i]);
      i++;
      j++;
    } else if (lengths[i + 1][j] >= lengths[i][j + 1]) {
      push('remove', a[i]);
      i++;
    } else {
      push('add', b[j]);
      j++;
    }
  }
  while (i < a.length) {
    push('remove', a[i]);
    i++;
  }
  while (j < b.length) {
    push('add', b[j]);
    j++;
  }

  return segments;
}

export function diffStats(segments: readonly DiffSegment[]): {
  added: number;
  removed: number;
  unchanged: number;
} {
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  for (const segment of segments) {
    const count = segment.text.trim() ? segment.text.trim().split(/\s+/).length : 0;
    if (segment.kind === 'add') added += count;
    else if (segment.kind === 'remove') removed += count;
    else unchanged += count;
  }
  return { added, removed, unchanged };
}
