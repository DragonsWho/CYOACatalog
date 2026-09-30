package main

import _ "embed"

// Translation desk shim, injected into a hosted game's index.html for ?__tr=1 (hosting.go) and
// served from every author subdomain at /__tr/shim.js. See tr_shim.js and tr_desk.go.
const trShimPath = "__tr/shim.js"

//go:embed tr_shim.js
var trShimJS string
