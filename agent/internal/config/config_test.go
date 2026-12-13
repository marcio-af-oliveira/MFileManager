package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeConfig(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "config.yaml")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestLoadAppliesDefaults(t *testing.T) {
	dir := t.TempDir()
	path := writeConfig(t, "roots:\n  - path: "+dir+"\n    mode: ro\n")

	cfg, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Listen != DefaultListen {
		t.Errorf("listen: want %s, got %s", DefaultListen, cfg.Listen)
	}
	if cfg.TLSCert != "" || cfg.TLSKey != "" {
		t.Errorf("tls should be off by default")
	}
	if len(cfg.Roots) != 1 || cfg.Roots[0].Name != dir {
		t.Fatalf("roots: unexpected %+v", cfg.Roots)
	}
}

func TestLoadAllowsNoRootsAndDefaultsModeToRW(t *testing.T) {
	cfg, err := Load(writeConfig(t, "token: abc\n"))
	if err != nil {
		t.Fatalf("a config without roots must load: %v", err)
	}
	if len(cfg.Roots) != 0 {
		t.Fatalf("roots: want none, got %+v", cfg.Roots)
	}

	dir := t.TempDir()
	cfg, err = Load(writeConfig(t, "roots:\n  - path: "+dir+"\n"))
	if err != nil {
		t.Fatal(err)
	}
	if string(cfg.Roots[0].Mode) != "rw" {
		t.Fatalf("mode: want rw by default, got %q", cfg.Roots[0].Mode)
	}
}

func TestLoadReadsListenTokenAndTLS(t *testing.T) {
	dir := t.TempDir()
	path := writeConfig(t, "listen: 0.0.0.0:9000\ntoken: abc\ntls:\n  cert: /c.pem\n  key: /k.pem\nroots:\n  - path: "+dir+"\n    mode: rw\n")

	cfg, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Listen != "0.0.0.0:9000" || cfg.Token != "abc" || cfg.TLSCert != "/c.pem" || cfg.TLSKey != "/k.pem" {
		t.Fatalf("unexpected config %+v", cfg)
	}
}

func TestLoadRejectsUnknownKeys(t *testing.T) {
	dir := t.TempDir()
	path := writeConfig(t, "lisen: 0.0.0.0:9000\nroots:\n  - path: "+dir+"\n    mode: rw\n")

	if _, err := Load(path); err == nil {
		t.Fatal("a misspelled key must fail")
	}
}

func TestLoadRequiresBothTLSFiles(t *testing.T) {
	dir := t.TempDir()
	path := writeConfig(t, "tls:\n  cert: /c.pem\nroots:\n  - path: "+dir+"\n    mode: rw\n")

	_, err := Load(path)
	if err == nil || !strings.Contains(err.Error(), "cert and key") {
		t.Fatalf("want error about cert and key, got %v", err)
	}
}
