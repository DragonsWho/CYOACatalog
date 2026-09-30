package main

import "testing"

func TestPublicLinkDropsInternalKeys(t *testing.T) {
	cases := map[string]string{
		"local-static://3b9e3e65667f":     "",
		"":                                "",
		"  https://imgchest.com/p/abc ":   "https://imgchest.com/p/abc",
		"HTTP://example.neocities.org/x/": "HTTP://example.neocities.org/x/",
		"file:///data/games/x":            "",
	}
	for in, want := range cases {
		if got := publicLink(in); got != want {
			t.Errorf("publicLink(%q) = %q, want %q", in, got, want)
		}
	}
}
