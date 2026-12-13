// Package config loads the agent's configuration file.
package config

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"

	"github.com/marcio-af-oliveira/mfilemanager/agent/internal/fsops"
	"gopkg.in/yaml.v3"
)

// DefaultListen is used when the config file does not set listen.
const DefaultListen = ":7070"

// Config is the validated agent configuration.
type Config struct {
	Listen  string
	Token   string
	TLSCert string
	TLSKey  string
	Roots   []fsops.Root
}

type rootEntry struct {
	Path string `yaml:"path"`
	Mode string `yaml:"mode"`
}

type tlsEntry struct {
	Cert string `yaml:"cert"`
	Key  string `yaml:"key"`
}

type file struct {
	Listen string      `yaml:"listen"`
	Token  string      `yaml:"token"`
	TLS    *tlsEntry   `yaml:"tls"`
	Roots  []rootEntry `yaml:"roots"`
}

// DefaultPath returns the per-OS location of config.yaml.
func DefaultPath() string {
	switch runtime.GOOS {
	case "darwin":
		return "/Library/Application Support/fm-agent/config.yaml"
	case "windows":
		return filepath.Join(os.Getenv("ProgramData"), "fm-agent", "config.yaml")
	default:
		return "/etc/fm-agent/config.yaml"
	}
}

// Load reads config.yaml and returns validated settings and roots. Unknown keys are rejected so typos fail loudly.
// The token is not checked here; the server validates it when it starts.
func Load(path string) (Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return Config{}, fmt.Errorf("reading config: %w", err)
	}

	var parsed file
	decoder := yaml.NewDecoder(bytes.NewReader(data))
	decoder.KnownFields(true)
	if err := decoder.Decode(&parsed); err != nil {
		return Config{}, fmt.Errorf("parsing %s: %w", path, err)
	}

	cfg := Config{Listen: parsed.Listen, Token: parsed.Token}
	if cfg.Listen == "" {
		cfg.Listen = DefaultListen
	}
	if parsed.TLS != nil {
		if parsed.TLS.Cert == "" || parsed.TLS.Key == "" {
			return Config{}, errors.New("tls requires both cert and key")
		}
		cfg.TLSCert = parsed.TLS.Cert
		cfg.TLSKey = parsed.TLS.Key
	}

	cfg.Roots = make([]fsops.Root, 0, len(parsed.Roots))
	for _, entry := range parsed.Roots {
		mode := fsops.Mode(entry.Mode)
		if entry.Mode == "" {
			mode = fsops.ModeRW
		}
		root, err := fsops.NewRoot(entry.Path, mode)
		if errors.Is(err, fs.ErrNotExist) {
			// Missing now, for example an unplugged drive. The server checks it again on every request.
			root, err = fsops.Root{Name: filepath.Clean(entry.Path), Mode: mode}, nil
		}
		if err != nil {
			return Config{}, err
		}
		cfg.Roots = append(cfg.Roots, root)
	}
	return cfg, nil
}

// LoadRoots returns the validated roots from config.yaml.
func LoadRoots(path string) ([]fsops.Root, error) {
	cfg, err := Load(path)
	if err != nil {
		return nil, err
	}
	return cfg.Roots, nil
}
