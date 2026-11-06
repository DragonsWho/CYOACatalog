export type Card = {
  id: string;
  name: string;
  text: string;
  translation: string;
  cost: number;
  x: number;
  y: number;
  w: number;
  h: number;
  checked: boolean;
};
export type Sheet = { id: string; image: string; name: string; cards: Card[] };
export type Entry = { id: string; text: string; kind: 'note' | 'roll' | 'choice'; time: string };
export type LabState = {
  version: 1;
  title: string;
  sheets: Sheet[];
  selected: string[];
  budget: number;
  adjustment: number;
  log: Entry[];
};
const descriptions = [
  [
    'The Wayfinder',
    'You always know the way home. Read the stars, follow forgotten paths, and never lose your bearings.',
    'Vous connaissez toujours le chemin du retour. Lisez les etoiles et suivez les sentiers oublies.',
    3,
  ],
  [
    'A Familiar',
    'A small companion with a very large personality. Choose its shape. It understands every word you say.',
    'Un petit compagnon avec une grande personnalite. Choisissez sa forme. Il vous comprend.',
    2,
  ],
  [
    'Wild Magic',
    'The forest listens when you speak. Coax a seed into bloom, or ask an ancient tree to share its memories.',
    'La foret vous ecoute. Faites fleurir une graine ou interrogez les souvenirs des arbres.',
    4,
  ],
  [
    'The Quiet Hearth',
    'A cottage at the edge of the woods. There is always a warm meal, a spare room, and time to rest.',
    'Une maison au bord des bois. Un repas chaud et une chambre vous attendent toujours.',
    3,
  ],
  [
    'A Second Chance',
    'Once on your journey, turn back the clock by a single day. Only you remember what happened before.',
    'Une fois, remontez le temps d\u2019un jour. Vous seul vous souvenez de ce qui est arrive.',
    5,
  ],
  [
    'Travel Light',
    'Leave your old life behind. You arrive with only what fits in your pockets. Gain 2 extra points.',
    'Quittez votre ancienne vie. Emportez seulement le contenu de vos poches. Gagnez 2 points.',
    -2,
  ],
] as const;
export function initialState(): LabState {
  return {
    version: 1,
    title: 'The Willow Between Worlds',
    sheets: [
      {
        id: 'demo',
        image: '',
        name: 'A new beginning',
        cards: descriptions.map((d, i) => ({
          id: `demo-${i}`,
          name: d[0],
          text: d[1],
          translation: d[2],
          cost: d[3],
          x: 6 + (i % 2) * 46,
          y: 29 + Math.floor(i / 2) * 22,
          w: 42,
          h: 20,
          checked: false,
        })),
      },
    ],
    selected: [],
    budget: 12,
    adjustment: 0,
    log: [],
  };
}
export const uid = () => crypto.randomUUID();
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
export function remaining(state: LabState) {
  return (
    state.budget +
    state.adjustment -
    state.sheets
      .flatMap((s) => s.cards)
      .filter((c) => state.selected.includes(c.id))
      .reduce((sum, c) => sum + c.cost, 0)
  );
}
// Review packs are untrusted files, including coordinates used directly by the viewer.
export function parsePack(value: unknown): LabState {
  const v = value as LabState;
  if (
    !v ||
    v.version !== 1 ||
    typeof v.title !== 'string' ||
    !Array.isArray(v.sheets) ||
    !v.sheets.length ||
    v.sheets.length > 30
  )
    throw new Error('Invalid review pack.');
  const ids = new Set<string>();
  const sheetIds = new Set<string>();
  for (const s of v.sheets) {
    if (
      typeof s.id !== 'string' ||
      sheetIds.has(s.id) ||
      typeof s.name !== 'string' ||
      typeof s.image !== 'string' ||
      (s.image && !/^data:image\/(png|jpeg|webp);base64,/.test(s.image)) ||
      !Array.isArray(s.cards) ||
      s.cards.length > 500
    )
      throw new Error('Invalid page.');
    sheetIds.add(s.id);
    for (const c of s.cards) {
      if (
        !c ||
        typeof c.id !== 'string' ||
        ids.has(c.id) ||
        !['name', 'text', 'translation'].every((k) => typeof c[k as keyof Card] === 'string') ||
        ![c.x, c.y, c.w, c.h, c.cost].every(Number.isFinite) ||
        c.x < 0 ||
        c.y < 0 ||
        c.w < 1 ||
        c.h < 1 ||
        c.x + c.w > 100.01 ||
        c.y + c.h > 100.01
      )
        throw new Error('Invalid card.');
      ids.add(c.id);
      c.checked = c.checked === true;
    }
  }
  if (
    !Number.isFinite(v.budget) ||
    !Number.isFinite(v.adjustment) ||
    !Array.isArray(v.selected) ||
    !v.selected.every((id) => typeof id === 'string') ||
    !Array.isArray(v.log) ||
    v.log.some(
      (e) =>
        !e ||
        typeof e.text !== 'string' ||
        typeof e.id !== 'string' ||
        typeof e.time !== 'string' ||
        !['note', 'roll', 'choice'].includes(e.kind),
    )
  )
    throw new Error('Invalid build.');
  return { ...v, selected: v.selected.filter((id) => ids.has(id)) };
}
export async function storage(action: 'read' | 'write', state?: LabState): Promise<LabState | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('static-lab-5-sol', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('workspace');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('workspace', action === 'read' ? 'readonly' : 'readwrite');
      const req =
        action === 'read'
          ? tx.objectStore('workspace').get('current')
          : tx.objectStore('workspace').put(state, 'current');
      tx.oncomplete = () => resolve(action === 'read' ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
