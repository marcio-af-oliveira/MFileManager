package fsops

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReadOnlyRootRejectsEveryWrite(t *testing.T) {
	root, dir := newTestRoot(t, ModeRO)
	if err := os.WriteFile(filepath.Join(dir, "keep.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	checks := map[string]error{
		"mkdir":  root.Mkdir("/new"),
		"write":  root.WriteAtomic("/new.txt", strings.NewReader("data")),
		"remove": root.Remove("/keep.txt"),
		"rename": root.Rename("/keep.txt", "/moved.txt"),
	}
	for name, err := range checks {
		if !errors.Is(err, ErrPermissionDenied) {
			t.Errorf("%s on ro root: want ErrPermissionDenied, got %v", name, err)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "keep.txt")); err != nil {
		t.Errorf("ro root file was changed: %v", err)
	}
}

func TestListReturnsVirtualPaths(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	if err := os.Mkdir(filepath.Join(dir, "docs"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}

	entries, err := root.List("/")
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	byName := map[string]Entry{}
	for _, e := range entries {
		byName[e.Name] = e
	}
	if byName["docs"].Type != "folder" || byName["docs"].Path != "/docs" {
		t.Errorf("docs entry = %+v", byName["docs"])
	}
	if byName["a.txt"].Type != "file" || byName["a.txt"].Size != 5 {
		t.Errorf("a.txt entry = %+v", byName["a.txt"])
	}
}

func TestWriteAtomicReplacesAndKeepsMode(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	target := filepath.Join(dir, "note.txt")
	if err := os.WriteFile(target, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}

	if err := root.WriteAtomic("/note.txt", strings.NewReader("new content")); err != nil {
		t.Fatalf("WriteAtomic: %v", err)
	}
	data, err := os.ReadFile(target)
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != "new content" {
		t.Errorf("content = %q", data)
	}
	info, err := os.Stat(target)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Errorf("mode = %v, want 0600 preserved", info.Mode().Perm())
	}
	leftovers, _ := filepath.Glob(filepath.Join(dir, ".fm-agent-*.tmp"))
	if len(leftovers) != 0 {
		t.Errorf("temp files left behind: %v", leftovers)
	}
}

func TestRemoveRefusesRoot(t *testing.T) {
	root, _ := newTestRoot(t, ModeRW)
	if err := root.Remove("/"); err == nil {
		t.Error("removing the root itself must fail")
	}
}

func TestRemoveDeletesTree(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	nested := filepath.Join(dir, "a", "b")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := root.Remove("/a"); err != nil {
		t.Fatalf("Remove: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "a")); !os.IsNotExist(err) {
		t.Errorf("folder still exists: %v", err)
	}
}
