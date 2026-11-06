package main

// Translation desk: users a coordinator shut out (vandalism). Any signed-in user becomes a member on
// their first request, so removing the tr_members row can't keep anyone out. The list lives in R2
// (tr-desk/_blocked.json: user id → who/when; no PB schema, "_" can't start a project key) and is
// cached in memory. A blocked user reads like a guest and can't write.

import (
	"encoding/json"
	"sync"
)

const trRoleBlocked = "blocked"

var (
	trBlockedMu    sync.Mutex
	trBlockedCache map[string]trKeepMark
)

const trBlockedPath = "_blocked.json"

func trLoadBlocked(store trStore) map[string]trKeepMark {
	trBlockedMu.Lock()
	defer trBlockedMu.Unlock()
	return trBlockedLocked(store)
}

func trBlockedLocked(store trStore) map[string]trKeepMark {
	if trBlockedCache != nil {
		return trBlockedCache
	}
	out := map[string]trKeepMark{}
	if data, err := store.get(trBlockedPath); err == nil {
		_ = json.Unmarshal(data, &out)
	}
	trBlockedCache = out
	return out
}

// trSetBlocked adds (on) or removes a user; the cached map is replaced, never changed in place.
func trSetBlocked(store trStore, uid string, on bool, by string) error {
	trBlockedMu.Lock()
	defer trBlockedMu.Unlock()
	cur := trBlockedLocked(store)
	if _, has := cur[uid]; has == on {
		return nil
	}
	next := make(map[string]trKeepMark, len(cur)+1)
	for k, v := range cur {
		next[k] = v
	}
	if on {
		next[uid] = trKeepMark{By: by, At: trNow()}
	} else {
		delete(next, uid)
	}
	data, err := json.Marshal(next)
	if err != nil {
		return err
	}
	if err := store.put(trBlockedPath, data); err != nil {
		return err
	}
	trBlockedCache = next
	return nil
}
