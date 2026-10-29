// "Row › Choice" context of a line in the target language. The extractors build
// ctx from plain titles cut to 60 chars (icc_keys / dw_keys build_units); titles are lines too, so
// each part is looked up among them and replaced by its current translation.

import { useMemo } from 'react';
import type { Unit } from './api';
import type { Desk } from './deskContext';
import { plain } from './text';

export function useCtxLabel(d: Desk): (u: Unit | undefined) => string {
  const titles = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of d.units) {
      if (u.f !== 'title') continue;
      const k = plain(u.src).slice(0, 60);
      const v = plain(d.current(u.u));
      if (k && v && !m.has(k)) m.set(k, v);
    }
    return m;
  }, [d]);
  return (u) => {
    const c = u?.ctx ?? '';
    if (!c) return c;
    return c.split(' › ').map((part) => titles.get(part) ?? part).join(' › ');
  };
}
