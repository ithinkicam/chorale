// Package service is Chorale's background service, which holds agent sessions for its clients.
package service

import (
	"slices"
	"strings"
)

var blockedBillingVariables = []string{
	"ANTHROPIC_API_KEY",
	"ANTHROPIC_AUTH_TOKEN",
	"ANTHROPIC_BASE_URL",
	"CLAUDE_CODE_OAUTH_TOKEN",
	"ANTHROPIC_PROFILE",
	"OPENAI_API_KEY",
	"CLAUDE_CODE_USE_BEDROCK",
	"CLAUDE_CODE_USE_VERTEX",
	"CLAUDE_CODE_USE_FOUNDRY",
	"CLAUDE_CODE_USE_MANTLE",
	"CLAUDE_CODE_USE_ANTHROPIC_AWS",
	"CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD",
	"CLAUDE_CODE_USE_GATEWAY",
}

const (
	claudeExecutableVariable = "CLAUDE_CODE_EXECUTABLE"
	protocolVariable         = "CLAUDE_AGENT_ACP_PROTOCOL"
	protocolVersion          = "v1"
)

// BlockedBillingVariables returns the variables that could move Claude Code off Cami's subscription.
func BlockedBillingVariables() []string {
	return slices.Clone(blockedBillingVariables)
}

// AdapterEnvironment returns the environment for the adapter and the claude checks: the
// service's environment without the blocked billing variables, with the service's own variables
// set to run the claude command at claudePath.
func AdapterEnvironment(serviceEnv []string, claudePath string) []string {
	env := make([]string, 0, len(serviceEnv)+2)
	for _, entry := range serviceEnv {
		name, _, _ := strings.Cut(entry, "=")
		if slices.Contains(blockedBillingVariables, name) || name == claudeExecutableVariable || name == protocolVariable {
			continue
		}
		env = append(env, entry)
	}
	return append(env,
		claudeExecutableVariable+"="+claudePath,
		protocolVariable+"="+protocolVersion,
	)
}
