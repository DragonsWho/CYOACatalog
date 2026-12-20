// "Create a catalog card" on /create: cards in progress (DraftCreate) – every page uploaded on its own
// into a draft, published by the server. The classic one-request form was retired on 2026-12-20 (long
// statics froze the tab and overran the ~100 MB request limit).

import DraftCreate from './DraftCreate';
import type { HostedGame } from '../Hosting/Hosting';
import { AddLabPanel, useAddLab } from './lab/addLab';

export default function ManualCreate({ initialGame, onSeedUsed }: { initialGame?: HostedGame; onSeedUsed?: () => void }) {
  const [lab, setLab] = useAddLab();
  return (
    <>
      <AddLabPanel flags={lab} onChange={setLab} />
      <DraftCreate lab={lab} initialGame={initialGame} onSeedUsed={onSeedUsed} />
    </>
  );
}
