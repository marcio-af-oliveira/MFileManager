// Package fsops implements filesystem operations restricted to configured roots.
// Every path a caller supplies is virtual (slash-separated, relative to the root)
// and is resolved here, so the rules live in one place regardless of transport.
package fsops

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// Mode is the access level of a root.
type Mode string

const (
	ModeRW Mode = "rw"
	ModeRO Mode = "ro"
)

// ErrOutsideRoot is returned for traversal attempts and symlinks that leave the root.
var ErrOutsideRoot = errors.New("path is outside the allowed root")

// ErrPermissionDenied is returned when a write is attempted on a ro root.
var ErrPermissionDenied = errors.New("PERMISSION_DENIED: root is read-only")

// ErrRootItself is returned when an operation would remove, rename, overwrite, or copy the root directory.
var ErrRootItself = errors.New("operation not allowed on the root itself")

// Root is a configured directory the agent may access. Name is the path as written in the config
// (the app uses it to pick a root). Path is symlink-resolved at construction.
type Root struct {
	Name string
	Path string
	Mode Mode
}

// NewRoot validates a configured root and resolves its real path.
func NewRoot(configured string, mode Mode) (Root, error) {
	if mode != ModeRW && mode != ModeRO {
		return Root{}, fmt.Errorf("invalid mode %q for root %s: must be rw or ro", mode, configured)
	}
	if !filepath.IsAbs(configured) {
		return Root{}, fmt.Errorf("root path must be absolute: %s", configured)
	}
	real, err := filepath.EvalSymlinks(configured)
	if err != nil {
		return Root{}, fmt.Errorf("root %s: %w", configured, err)
	}
	info, err := os.Stat(real)
	if err != nil {
		return Root{}, fmt.Errorf("root %s: %w", configured, err)
	}
	if !info.IsDir() {
		return Root{}, fmt.Errorf("root is not a directory: %s", configured)
	}
	return Root{Name: filepath.Clean(configured), Path: filepath.Clean(real), Mode: mode}, nil
}

// Resolve maps a virtual path to an absolute host path. It rejects ".." segments,
// NUL bytes, and any path whose real location (after resolving symlinks) is outside the root.
func (r Root) Resolve(virtual string) (string, error) {
	if strings.ContainsRune(virtual, 0) {
		return "", ErrOutsideRoot
	}
	for _, segment := range strings.Split(virtual, "/") {
		if segment == ".." {
			return "", ErrOutsideRoot
		}
	}
	clean := path.Clean("/" + virtual)
	candidate := filepath.Join(r.Path, filepath.FromSlash(clean))

	resolved, err := resolveExisting(candidate)
	if err != nil {
		return "", err
	}
	if !within(r.Path, resolved) {
		return "", ErrOutsideRoot
	}
	return resolved, nil
}

// requireWritable returns ErrPermissionDenied for ro roots.
func (r Root) requireWritable() error {
	if r.Mode != ModeRW {
		return ErrPermissionDenied
	}
	return nil
}

// resolveExisting resolves symlinks in the longest existing prefix of p and re-appends
// the remaining (not yet created) components. This lets callers resolve targets for new files.
func resolveExisting(p string) (string, error) {
	existing := p
	var missing []string
	for {
		_, err := os.Lstat(existing)
		if err == nil {
			break
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return "", err
		}
		parent := filepath.Dir(existing)
		if parent == existing {
			return "", ErrOutsideRoot
		}
		missing = append([]string{filepath.Base(existing)}, missing...)
		existing = parent
	}
	real, err := filepath.EvalSymlinks(existing)
	if err != nil {
		return "", err
	}
	return filepath.Join(append([]string{real}, missing...)...), nil
}

// within reports whether p is root itself or inside it. Comparing path segments avoids
// the prefix bug where /mnt/data would accept /mnt/data2.
func within(root, p string) bool {
	rel, err := filepath.Rel(root, p)
	if err != nil || filepath.IsAbs(rel) {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}
