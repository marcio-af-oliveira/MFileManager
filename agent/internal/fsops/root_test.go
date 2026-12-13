package fsops

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func newTestRoot(t *testing.T, mode Mode) (Root, string) {
	t.Helper()
	dir := t.TempDir()
	root, err := NewRoot(dir, mode)
	if err != nil {
		t.Fatalf("NewRoot: %v", err)
	}
	return root, dir
}

func TestResolveRejectsDotDot(t *testing.T) {
	root, _ := newTestRoot(t, ModeRW)
	for _, p := range []string{"../etc/passwd", "a/../../x", "/../x"} {
		if _, err := root.Resolve(p); !errors.Is(err, ErrOutsideRoot) {
			t.Errorf("Resolve(%q): want ErrOutsideRoot, got %v", p, err)
		}
	}
}

func TestResolveRejectsNul(t *testing.T) {
	root, _ := newTestRoot(t, ModeRW)
	if _, err := root.Resolve("a\x00b"); !errors.Is(err, ErrOutsideRoot) {
		t.Errorf("want ErrOutsideRoot for NUL, got %v", err)
	}
}

func TestResolveAllowsNonexistentChild(t *testing.T) {
	root, _ := newTestRoot(t, ModeRW)
	got, err := root.Resolve("/new/deeper/file.txt")
	if err != nil {
		t.Fatalf("Resolve: %v", err)
	}
	want := filepath.Join(root.Path, "new", "deeper", "file.txt")
	if got != want {
		t.Errorf("Resolve = %q, want %q", got, want)
	}
}

func TestSiblingPrefixIsNotInsideRoot(t *testing.T) {
	base := t.TempDir()
	data := filepath.Join(base, "data")
	sibling := filepath.Join(base, "data2")
	for _, d := range []string{data, sibling} {
		if err := os.Mkdir(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	root, err := NewRoot(data, ModeRW)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS == "windows" {
		t.Skip("symlink test needs Unix privileges")
	}
	if err := os.Symlink(sibling, filepath.Join(data, "escape")); err != nil {
		t.Fatal(err)
	}
	if _, err := root.Resolve("/escape"); !errors.Is(err, ErrOutsideRoot) {
		t.Errorf("symlink to sibling prefix: want ErrOutsideRoot, got %v", err)
	}
	if _, err := root.Resolve("/escape/file"); !errors.Is(err, ErrOutsideRoot) {
		t.Errorf("child through escaping symlink: want ErrOutsideRoot, got %v", err)
	}
}

func TestNewRootRejectsInvalidMode(t *testing.T) {
	if _, err := NewRoot(t.TempDir(), Mode("rwx")); err == nil {
		t.Error("want error for invalid mode")
	}
}

func TestNewRootRejectsFile(t *testing.T) {
	file := filepath.Join(t.TempDir(), "f")
	if err := os.WriteFile(file, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := NewRoot(file, ModeRW); err == nil {
		t.Error("want error when root is a file")
	}
}
