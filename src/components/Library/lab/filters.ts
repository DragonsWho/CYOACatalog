// Negative filters apply to saved games, never to the entire public catalog.
export const marks = ['liked', 'want', 'built'] as const;
export type Mark = typeof marks[number];
export type MarkState = '1' | '-1' | null;
export type Filters = Record<Mark, MarkState>;

export function readFilters(params: URLSearchParams, want: boolean, built: boolean): Filters {
  const read = (k: Mark) => {
    const value = params.get(k);
    return value === '1' || value === '-1' ? value : null;
  };
  return {
    liked: read('liked'),
    want: want ? read('want') : null,
    built: built ? read('built') ?? (params.get('unbuilt') === '1' ? '-1' : null) : null,
  };
}

export function nextMark(value: MarkState): MarkState {
  return value === '1' ? '-1' : value === '-1' ? null : '1';
}

export function matchesMarks(row: { liked: boolean; wantAt?: number; built: boolean }, filters: Filters) {
  return marks.every((key) => {
    const state = filters[key];
    const present = key === 'want' ? !!row.wantAt : row[key];
    return !state || present === (state === '1');
  });
}
