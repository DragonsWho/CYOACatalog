package main

// The client and the server keep their own copies of the markup contract (limits, rule kinds, card look fields).
// When they drift, players' edits are refused for things the client let them do – lost for everyone else.
// These tests read the client sources and fail on drift.

import (
	"os"
	"regexp"
	"sort"
	"strconv"
	"testing"
)

func readClient(t *testing.T, rel string) string {
	b, err := os.ReadFile("src/components/Markup/" + rel)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestMarkupContractLimits(t *testing.T) {
	src := readClient(t, "fit.ts")
	m := regexp.MustCompile(`(?s)export const LIM = \{(.*?)\} as const`).FindStringSubmatch(src)
	if m == nil {
		t.Fatal("LIM not found in fit.ts")
	}
	got := map[string]float64{}
	for _, kv := range regexp.MustCompile(`(\w+):\s*([0-9.e]+)`).FindAllStringSubmatch(m[1], -1) {
		got[kv[1]], _ = strconv.ParseFloat(kv[2], 64)
	}
	want := map[string]float64{
		"batchOps": float64(markupLim.BatchOps), "name": float64(markupLim.Name), "ruleText": float64(markupLim.RuleText),
		"why": float64(markupLim.WhyMax), "words": float64(markupLim.Words), "prices": float64(markupLim.Prices),
		"unit": float64(markupLim.Unit), "takes": float64(markupLim.Takes), "groupNum": float64(markupLim.GroupNum),
		"ruleCards": float64(markupLim.RuleCards), "shapePts": float64(markupLim.ShapePts), "ups": float64(markupLim.Ups), "delta": markupLim.Delta,
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("fit.ts LIM.%s = %v, server %v", k, got[k], v)
		}
	}
}

func TestMarkupContractRuleKinds(t *testing.T) {
	src := readClient(t, "model.ts")
	var client []string
	for _, m := range regexp.MustCompile(`\{ k: '(\w+)', label:`).FindAllStringSubmatch(src, -1) {
		client = append(client, m[1])
	}
	var server []string
	for k := range markupRuleKinds {
		server = append(server, k)
	}
	sort.Strings(client)
	sort.Strings(server)
	if len(client) == 0 || fmtList(client) != fmtList(server) {
		t.Fatalf("rule kinds: client %v, server %v", client, server)
	}
}

func TestMarkupContractStyleFields(t *testing.T) {
	src := readClient(t, "looks.ts")
	m := regexp.MustCompile(`const BASE: CardStyle = \{(.*?)\};`).FindStringSubmatch(src)
	if m == nil {
		t.Fatal("BASE not found in looks.ts")
	}
	var client []string
	for _, kv := range regexp.MustCompile(`(\w+):`).FindAllStringSubmatch(m[1], -1) {
		client = append(client, kv[1])
	}
	var server []string
	for k := range markupStyleNums {
		server = append(server, k)
	}
	for k := range markupStyleCols {
		server = append(server, k)
	}
	for k := range markupStyleEnums {
		server = append(server, k)
	}
	sort.Strings(client)
	sort.Strings(server)
	if fmtList(client) != fmtList(server) {
		t.Fatalf("card look fields: client %v, server %v", client, server)
	}
}

func fmtList(a []string) string {
	s := ""
	for _, x := range a {
		s += x + ","
	}
	return s
}

func TestMarkupContractGroupRuleKinds(t *testing.T) {
	src := readClient(t, "model.ts")
	m := regexp.MustCompile(`export const GROUP_RULES = \[(.*?)\];`).FindStringSubmatch(src)
	if m == nil {
		t.Fatal("GROUP_RULES not found in model.ts")
	}
	var client []string
	for _, k := range regexp.MustCompile(`'(\w+)'`).FindAllStringSubmatch(m[1], -1) {
		client = append(client, k[1])
	}
	var server []string
	for k := range markupGroupRuleKinds {
		server = append(server, k)
	}
	sort.Strings(client)
	sort.Strings(server)
	if len(client) == 0 || fmtList(client) != fmtList(server) {
		t.Fatalf("group rule kinds: client %v, server %v", client, server)
	}
}
