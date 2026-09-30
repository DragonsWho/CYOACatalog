package main

import "testing"

func TestParseWorkerSchedule(t *testing.T) {
	got, errs := parseWorkerSchedule(`intake|0 11,23 * * *|hub|{"job":"community-intake"}; assets|0 5 * * 0|asset_check ;bad; x|* * * * *|Bad-Kind; intake|0 1 * * *|hub`)
	if len(got) != 2 || len(errs) != 3 {
		t.Fatalf("got %d entries, %d errors: %+v %v", len(got), len(errs), got, errs)
	}
	if got[0].Payload["job"] != "community-intake" || got[0].Payload["schedule"] != "intake" || got[0].Cron != "0 11,23 * * *" {
		t.Fatalf("entry 0: %+v", got[0])
	}
	if got[1].Kind != "asset_check" || got[1].Payload["schedule"] != "assets" {
		t.Fatalf("entry 1: %+v", got[1])
	}
}
