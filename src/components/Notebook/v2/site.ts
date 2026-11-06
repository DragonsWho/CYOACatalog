// The notebook on the site (not the lab): whose it is – the logged-in account, or this browser's guest –, the old
// calculator's saves taken in (legacy.ts), and the sync to notebook.go. nbSiteStart() once before the notebook
// mounts (the game page, when it replaces CyoaPage/CyoaCompanionDrawer). Logging in later moves the guest's notebook
// into the account's (store nbConfigure); logging out shows the guest's again, the account's stays in its own key.

import { authedFetch, pb } from '../../../pocketbase/pocketbase';
import { nbConfigure, nbSetOwner } from './store';
import { importOldSaves } from './legacy';
import { nbSyncStart, NbTransport } from './sync';

const PREFIX = 'nb2.data';
const PB_ID = /^[a-z0-9]{15}$/; // cyoa_save_<games id>; the static labs' saves (bundle keys) stay where they are

const uid = (): string | null => (pb.authStore.isValid ? (pb.authStore.model?.id as string | undefined) ?? null : null);

const transport: NbTransport = async (body, keepalive) => {
  const res = await authedFetch('/api/custom/notebook/sync', { method: 'POST', body: JSON.stringify(body), keepalive });
  let json = null;
  try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, json };
};

let started = false;
export function nbSiteStart() {
  if (started) return;
  started = true;
  nbConfigure(PREFIX, uid());
  importOldSaves(`${PREFIX}.legacy`, (g) => PB_ID.test(g));
  pb.authStore.onChange(() => nbSetOwner(uid()));
  nbSyncStart(transport);
}
