package service_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/service"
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

var ordinaryVariables = map[string]string{
	"HOME":                "/Users/cami",
	"PATH":                "/Users/cami/.local/bin:/usr/bin:/bin",
	"LANG":                "en_GB.UTF-8",
	"LC_CTYPE":            "UTF-8",
	"SSH_AUTH_SOCK":       "/private/tmp/com.apple.launchd.abc/Listeners",
	"GH_TOKEN":            "gh-marker",
	"GITHUB_TOKEN":        "github-marker",
	"TERM":                "xterm-256color",
	"EDITOR":              "nvim",
	"CLAUDE_CONFIG_DIR":   "/Users/cami/.claude",
	"NODE_EXTRA_CA_CERTS": "/etc/ssl/extra.pem",
	"HTTPS_PROXY":         "http://proxy.example:8080",
	"GOPATH":              "/Users/cami/go",
	"EMPTY":               "",
	"WITH_EQUALS":         "a=b=c",
}

const claudePath = "/Users/cami/.local/bin/claude"

func serviceEnvironment() []string {
	var env []string
	for name, value := range ordinaryVariables {
		env = append(env, name+"="+value)
	}
	for _, name := range blockedBillingVariables {
		env = append(env, name+"=marker-"+strings.ToLower(name))
	}
	return env
}

func lookup(env []string, name string) (string, int) {
	var value string
	count := 0
	for _, entry := range env {
		if k, v, ok := strings.Cut(entry, "="); ok && k == name {
			value = v
			count++
		}
	}
	return value, count
}

func TestAdapterEnvironmentRemovesEveryBlockedBillingVariable(t *testing.T) {
	env := service.AdapterEnvironment(serviceEnvironment(), claudePath)

	for _, name := range blockedBillingVariables {
		if _, count := lookup(env, name); count != 0 {
			t.Errorf("found %s in the adapter's environment, want it removed", name)
		}
	}
	for _, entry := range env {
		if strings.Contains(entry, "marker-") {
			t.Errorf("found the entry %q holding a removed variable's value, want none", entry)
		}
	}
}

func TestAdapterEnvironmentRemovesRepeatedBlockedVariables(t *testing.T) {
	env := service.AdapterEnvironment([]string{
		"ANTHROPIC_API_KEY=first",
		"PATH=/bin",
		"ANTHROPIC_API_KEY=second",
	}, claudePath)

	if _, count := lookup(env, "ANTHROPIC_API_KEY"); count != 0 {
		t.Errorf("found ANTHROPIC_API_KEY %d times in %q, want none", count, env)
	}
}

func TestAdapterEnvironmentPassesOrdinaryVariablesThroughUnchanged(t *testing.T) {
	env := service.AdapterEnvironment(serviceEnvironment(), claudePath)

	for name, want := range ordinaryVariables {
		got, count := lookup(env, name)
		if count != 1 || got != want {
			t.Errorf("found %s %d times with %q, want once with %q", name, count, got, want)
		}
	}
}

func TestAdapterEnvironmentSetsTheServicesVariables(t *testing.T) {
	env := service.AdapterEnvironment(serviceEnvironment(), claudePath)

	want := map[string]string{
		"CLAUDE_CODE_EXECUTABLE":    claudePath,
		"CLAUDE_AGENT_ACP_PROTOCOL": "v1",
	}
	for name, value := range want {
		got, count := lookup(env, name)
		if count != 1 || got != value {
			t.Errorf("found %s %d times with %q, want once with %q", name, count, got, value)
		}
	}
}

func TestAdapterEnvironmentReplacesInheritedServiceVariables(t *testing.T) {
	env := service.AdapterEnvironment([]string{
		"CLAUDE_CODE_EXECUTABLE=/somewhere/else/claude",
		"CLAUDE_AGENT_ACP_PROTOCOL=v2",
	}, claudePath)

	if got, count := lookup(env, "CLAUDE_CODE_EXECUTABLE"); count != 1 || got != claudePath {
		t.Errorf("found CLAUDE_CODE_EXECUTABLE %d times with %q, want once with %q", count, got, claudePath)
	}
	if got, count := lookup(env, "CLAUDE_AGENT_ACP_PROTOCOL"); count != 1 || got != "v1" {
		t.Errorf("found CLAUDE_AGENT_ACP_PROTOCOL %d times with %q, want once with %q", count, got, "v1")
	}
}

func TestAdapterEnvironmentLeavesItsInputAlone(t *testing.T) {
	in := serviceEnvironment()
	before := slices.Clone(in)

	service.AdapterEnvironment(in, claudePath)

	if !slices.Equal(in, before) {
		t.Errorf("the service's environment became %q, want it unchanged as %q", in, before)
	}
}

func TestAdapterEnvironmentKeepsTheServicesOrder(t *testing.T) {
	env := service.AdapterEnvironment([]string{"B=2", "ANTHROPIC_API_KEY=x", "A=1", "C=3"}, claudePath)

	want := []string{"B=2", "A=1", "C=3", "CLAUDE_CODE_EXECUTABLE=" + claudePath, "CLAUDE_AGENT_ACP_PROTOCOL=v1"}
	if !slices.Equal(env, want) {
		t.Errorf("the adapter's environment is %q, want %q", env, want)
	}
}

func TestBlockedBillingVariablesAreTheNamedList(t *testing.T) {
	got := slices.Sorted(slices.Values(service.BlockedBillingVariables()))
	want := slices.Sorted(slices.Values(blockedBillingVariables))
	if !slices.Equal(got, want) {
		t.Errorf("the blocked billing variables are %q, want %q", got, want)
	}
}
