// The live site's testers (cyoa.cafe/?beta=1) get the game lab's page features on /game/<id> – the bundle pages,
// card markup, credits – with TESTER_FLAGS and without the lab's panel. Everyone else: no context, the page as before.

import type { ReactNode } from 'react';
import { useBeta } from '../../utils/beta';
import { GameLabContext, TESTER_FLAGS } from './flags';

export default function BetaLab({ children }: { children: ReactNode }) {
  const beta = useBeta();
  return <GameLabContext.Provider value={beta ? TESTER_FLAGS : null}>{children}</GameLabContext.Provider>;
}
