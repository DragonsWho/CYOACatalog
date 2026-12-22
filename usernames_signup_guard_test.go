package main

import (
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"
)

// Create and update share one policy for server-managed profile fields.
func TestSignupRejectsProtectedFields(t *testing.T) {
	factory := func(t testing.TB) *tests.TestApp {
		app, err := tests.NewTestApp()
		if err != nil {
			t.Fatal(err)
		}
		users, err := app.FindCollectionByNameOrId("users")
		if err != nil {
			t.Fatal(err)
		}
		users.CreateRule = types.Pointer("")
		for _, f := range []core.Field{
			&core.BoolField{Name: "isModerator"},
			&core.BoolField{Name: "is_reserved"},
			&core.NumberField{Name: "hosting_max_games"},
			&core.TextField{Name: "hosting_slug"},
		} {
			if users.Fields.GetByName(f.GetName()) == nil {
				users.Fields.Add(f)
			}
		}
		if err := app.Save(users); err != nil {
			t.Fatal(err)
		}
		registerUsernameHooks(app)
		return app
	}
	body := func(extra string) string {
		return `{"username":"newbie_1","email":"newbie@example.com","password":"12345678","passwordConfirm":"12345678"` + extra + `}`
	}
	cases := []struct {
		name, extra string
		status      int
	}{
		{"plain signup", ``, 200},
		{"moderator", `,"isModerator":true`, 403},
		{"moderator, append modifier", `,"isModerator+":true`, 403},
		{"hosting limit", `,"hosting_max_games":999`, 403},
		{"hosting limit, number modifier", `,"hosting_max_games+":999`, 403},
		{"reserved slug", `,"hosting_slug":"someauthor"`, 403},
	}
	for _, c := range cases {
		want := `"id":`
		if c.status != 200 {
			want = `can't be set`
		}
		s := tests.ApiScenario{
			Name:            c.name,
			Method:          http.MethodPost,
			URL:             "/api/collections/users/records",
			Body:            strings.NewReader(body(c.extra)),
			Headers:         map[string]string{"Content-Type": "application/json"},
			ExpectedStatus:  c.status,
			ExpectedContent: []string{want},
			TestAppFactory:  factory,
		}
		s.Test(t)
	}
}

func TestProtectedFieldIn(t *testing.T) {
	for k, want := range map[string]string{
		"isModerator":               "isModerator",
		"hosting_max_games+":        "hosting_max_games",
		"+hosting_max_games":        "hosting_max_games",
		"hosting_max_games-":        "hosting_max_games",
		"hosting_slug:autogenerate": "hosting_slug",
		"username":                  "",
		"blocked_tags+":             "",
	} {
		if got := protectedFieldIn(map[string]any{k: 1}); got != want {
			t.Errorf("protectedFieldIn(%q) = %q, want %q", k, got, want)
		}
	}
}

func TestRequestIPIgnoresSpoofedForwardedFor(t *testing.T) {
	r, _ := http.NewRequest(http.MethodGet, "/", nil)
	r.RemoteAddr = "10.0.0.1:1234"
	r.Header.Set("X-Forwarded-For", "192.0.2.66, 198.51.100.7")
	r.Header.Set("CF-Connecting-IP", "198.51.100.7")
	if got := requestIP(r); got != "198.51.100.7" {
		t.Fatalf("requestIP = %q, want the Cloudflare address", got)
	}
}
