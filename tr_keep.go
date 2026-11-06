package main

// Translation desk "keep as is": lines that need no translation (a title, "BGM", a name) and would
// otherwise count as untranslated forever, blocking Ready. A trusted proofreader / coordinator marks
// them; the marks live in R2 next to the project files (<key>/keep.json, no PB schema) and are cached
// in memory (the hub's project list counts leftovers of every game).

import (
	"encoding/json"
	"sync"
)

type trKeepMark struct {
	By string `json:"by"`
	At string `json:"at"`
}

var trKeepCache sync.Map // project key → map[string]trKeepMark

func trKeepPath(key string) string { return key + "/keep.json" }

func trLoadKeep(store trStore, key string) map[string]trKeepMark {
	if v, ok := trKeepCache.Load(key); ok {
		return v.(map[string]trKeepMark)
	}
	out := map[string]trKeepMark{}
	if data, err := store.get(trKeepPath(key)); err == nil {
		_ = json.Unmarshal(data, &out)
	}
	trKeepCache.Store(key, out)
	return out
}

func trSaveKeep(store trStore, key string, m map[string]trKeepMark) error {
	data, err := json.Marshal(m)
	if err != nil {
		return err
	}
	if err := store.put(trKeepPath(key), data); err != nil {
		return err
	}
	trKeepCache.Store(key, m)
	trTouch(key) // leftovers count keep marks
	return nil
}
