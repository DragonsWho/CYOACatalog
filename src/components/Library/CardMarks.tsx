// Lazy: the viewer's marks (♥ / note / bookmark) in a catalog card's byline row.
import { useEffect } from 'react';
import type { Game } from '../../pocketbase/pocketbase';
import { Overlay } from './lab/CatalogPreview';
import { useLibrary } from './LibraryStore';
import { LibraryScope } from './scope';

const NO_EXTRA = {};

export default function CardMarks({ game }: { game: Game }) {
  const lib = useLibrary();
  const signedIn = !!lib?.uid;
  useEffect(() => { if (signedIn) lib?.ensureLiked(); }, [lib, signedIn]);
  // ⚙ "My marks on catalog cards" off – nothing here
  if (lib?.st && !lib.st.prefs.catalogMarks) return null;
  return <LibraryScope extra={NO_EXTRA}><Overlay g={game} inline /></LibraryScope>;
}
