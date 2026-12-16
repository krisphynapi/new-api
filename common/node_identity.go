package common

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
)

// NodeTraceID correlates response headers with local logs without publishing
// internal hostnames. The release gate assigns each active slot a NODE_NAME.
var NodeTraceID string

const NodeTraceHeader = "X-New-Api-Node"

type NodeIdentity struct {
	Name                    string `json:"name"`
	Source                  string `json:"source"`
	ManuallyConfigured      bool   `json:"manually_configured"`
	ShouldConfigureManually bool   `json:"should_configure_manually"`
}

func initNodeNameIdentity() {
	if envNodeName := os.Getenv("NODE_NAME"); envNodeName != "" {
		NodeName = envNodeName
		NodeNameSource = NodeNameSourceManual
		NodeNameManuallyConfigured = true
	} else {
		NodeName, _ = os.Hostname()
		NodeNameSource = NodeNameSourceHostname
		NodeNameManuallyConfigured = false
	}
	traceName := os.Getenv("NODE_TRACE_NAME")
	if traceName == "" {
		traceName = NodeName
	}
	digest := sha256.Sum256([]byte(traceName))
	NodeTraceID = hex.EncodeToString(digest[:6])
}

func GetNodeIdentity() NodeIdentity {
	return NodeIdentity{
		Name:                    NodeName,
		Source:                  NodeNameSource,
		ManuallyConfigured:      NodeNameManuallyConfigured,
		ShouldConfigureManually: !NodeNameManuallyConfigured,
	}
}
