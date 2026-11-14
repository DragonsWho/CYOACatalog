package main

import "testing"

func TestTagNameKey(t *testing.T) {
	same := [][2]string{{"MalePov", "Male POV"}, {"  power   fantasy ", "Power Fantasy"}, {"Shape-Shifting", "Shapeshifting"}, {"Co-Op", "co op"}}
	for _, p := range same {
		if tagNameKey(p[0]) != tagNameKey(p[1]) {
			t.Errorf("%q and %q should match", p[0], p[1])
		}
	}
	if tagNameKey("Ts") == tagNameKey("TS2") || tagNameKey("Female POV") == tagNameKey("FemPov") {
		t.Error("different tags matched")
	}
	if tagNameKey("Мир") != "мир" {
		t.Error("non-latin letters must stay")
	}
}
