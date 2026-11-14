package main

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

func TestIsBuildComment(t *testing.T) {
	for content, want := range map[string]bool{
		"nice game":                              false,
		"```json\n{\"cyoaBuild\":1}\n```":        true,
		"my run\n```cyoa-notebook\nBuild 1\n```": true,
	} {
		if got := isBuildComment(content); got != want {
			t.Errorf("isBuildComment(%q) = %v, want %v", content, got, want)
		}
	}
}

func TestBuildNotificationTypeFallsBack(t *testing.T) {
	col := core.NewBaseCollection("notifications")
	sel := &core.SelectField{Name: "type", MaxSelect: 1, Values: []string{"comment_on_game", "reply"}}
	col.Fields.Add(sel)
	if got := buildNotificationType(col); got != "comment_on_game" {
		t.Fatalf("without the select value: %q", got)
	}
	sel.Values = append(sel.Values, "build_on_game")
	if got := buildNotificationType(col); got != "build_on_game" {
		t.Fatalf("with the select value: %q", got)
	}
}
