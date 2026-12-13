// The live home page keeps its own search panel and bar; the ♥ / ☑ / All saved buttons sit in that bar, but their
// clicks belong to the shelf below (it knows its folder and the "updated" view). The shelf registers its handler
// here; with no shelf on screen the bar falls back to changing the URL.
import { createContext } from 'react';
import type { Mark } from './filters';

export type MarkHandler = (key: Mark | 'all') => void;
export const FavBridge = createContext<{ current: MarkHandler | null }>({ current: null });
