package main

import (
	"net/url"
	"testing"
)

func TestCatalogCardsInShell(t *testing.T) {
	for _, tc := range []struct {
		path, query string
		want        bool
	}{
		{"", "", true},
		{"", "utm_source=site&format=all&period=all&sort=feed", true},
		{"", "year=2020", false},
		{"", "seed=random", false},
		{"", "sort=top", false},
		{"", "sem=dream", false},
		{"", "tags=Static", false},
		{"", "authors=Alice", false},
		{"", "liked=1", false},
		{"", "format=link", false},
		{"", "dir=asc", false},
		{"search", "similar=id", false},
		{"search", "q=test", false},
		{"search", "utm_source=site", true},
	} {
		q, err := url.ParseQuery(tc.query)
		if err != nil {
			t.Fatal(err)
		}
		if got := needsCatalogCards(tc.path, q); got != tc.want {
			t.Errorf("/%s?%s: got cards=%v, want %v", tc.path, tc.query, got, tc.want)
		}
	}
}
