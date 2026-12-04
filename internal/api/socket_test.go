package api

import (
	"strings"
	"testing"
)

func TestTheSocketPathLimitIs103Bytes(t *testing.T) {
	if MaxSocketPathBytes != 103 {
		t.Errorf("the limit is %d bytes, want 103", MaxSocketPathBytes)
	}
}

func TestSocketPathsUpToTheLimitPass(t *testing.T) {
	for _, n := range []int{20, 102, 103} {
		path := "/" + strings.Repeat("a", n-1)
		if err := CheckSocketPath(path); err != nil {
			t.Errorf("CheckSocketPath of a %d-byte path returned %v, want no error", n, err)
		}
	}
}

func TestASocketPathOverTheLimitFailsNamingIt(t *testing.T) {
	path := "/" + strings.Repeat("b", 103)
	err := CheckSocketPath(path)
	if err == nil {
		t.Fatalf("CheckSocketPath of a 104-byte path returned no error, want one")
	}
	for _, want := range []string{path, "104", "103"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("CheckSocketPath returned %q, want it to mention %q", err, want)
		}
	}
}

func TestTheLimitCountsBytesNotCharacters(t *testing.T) {
	path := "/" + strings.Repeat("é", 52)
	if err := CheckSocketPath(path); err == nil {
		t.Errorf("CheckSocketPath of a %d-byte path of %d characters returned no error, want one", len(path), 53)
	}
}
