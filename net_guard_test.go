package main

import (
	"errors"
	"testing"
	"time"
)

func TestPublicClientRefusesPrivate(t *testing.T) {
	for _, u := range []string{"http://127.0.0.1:1/x", "http://169.254.169.254/metadata/v1/", "http://localhost/", "http://10.0.0.1/"} {
		_, err := publicHTTPClient(2 * time.Second).Get(u)
		if !errors.Is(err, errPrivateAddr) {
			t.Errorf("%s: want errPrivateAddr, got %v", u, err)
		}
	}
}
