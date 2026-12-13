package fsops

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestCopyDuplicatesFolderTree(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	writeFile(t, filepath.Join(dir, "src", "sub", "a.txt"), "alpha")

	if err := root.Copy("/src", "/dst"); err != nil {
		t.Fatalf("copy: %v", err)
	}
	got, err := os.ReadFile(filepath.Join(dir, "dst", "sub", "a.txt"))
	if err != nil || string(got) != "alpha" {
		t.Fatalf("copied file: got %q, %v", got, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "src", "sub", "a.txt")); err != nil {
		t.Fatalf("source was changed: %v", err)
	}
}

func TestCopyNeverOverwritesExistingDestination(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	writeFile(t, filepath.Join(dir, "a.txt"), "new")
	writeFile(t, filepath.Join(dir, "b.txt"), "keep")

	err := root.Copy("/a.txt", "/b.txt")
	if !errors.Is(err, fs.ErrExist) {
		t.Fatalf("want fs.ErrExist, got %v", err)
	}
	got, _ := os.ReadFile(filepath.Join(dir, "b.txt"))
	if string(got) != "keep" {
		t.Fatalf("destination was overwritten: %q", got)
	}
}

func TestCopyRefusesFolderIntoItself(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	writeFile(t, filepath.Join(dir, "src", "a.txt"), "x")

	if err := root.Copy("/src", "/src/inner"); err == nil {
		t.Fatal("copying a folder into itself must fail")
	}
}

func TestCopyRefusesRootAndReadOnlyRoot(t *testing.T) {
	rw, rwDir := newTestRoot(t, ModeRW)
	writeFile(t, filepath.Join(rwDir, "a.txt"), "x")
	if err := rw.Copy("/", "/elsewhere"); !errors.Is(err, ErrRootItself) {
		t.Fatalf("copy of root: want ErrRootItself, got %v", err)
	}

	ro, roDir := newTestRoot(t, ModeRO)
	writeFile(t, filepath.Join(roDir, "a.txt"), "x")
	if err := ro.Copy("/a.txt", "/b.txt"); !errors.Is(err, ErrPermissionDenied) {
		t.Fatalf("copy on ro root: want ErrPermissionDenied, got %v", err)
	}
}

func TestRenameRefusesExistingDestination(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	writeFile(t, filepath.Join(dir, "a.txt"), "moving")
	writeFile(t, filepath.Join(dir, "b.txt"), "target")

	if err := root.Rename("/a.txt", "/b.txt"); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("want fs.ErrExist, got %v", err)
	}
	if got, _ := os.ReadFile(filepath.Join(dir, "b.txt")); string(got) != "target" {
		t.Fatalf("destination was overwritten: %q", got)
	}
	if _, err := os.Stat(filepath.Join(dir, "a.txt")); err != nil {
		t.Fatalf("source was moved: %v", err)
	}
}

func TestSearchMatchesNamesAndHonoursKindAndLimit(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	writeFile(t, filepath.Join(dir, "Report.txt"), "1")
	writeFile(t, filepath.Join(dir, "reports", "q3.txt"), "2")
	writeFile(t, filepath.Join(dir, "other.txt"), "3")

	all, err := root.Search("/", "REPORT", "all", 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 2 {
		t.Fatalf("all: want 2 matches, got %d", len(all))
	}

	files, err := root.Search("/", "report", "files", 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 1 || files[0].Name != "Report.txt" || files[0].Path != "/Report.txt" {
		t.Fatalf("files: unexpected result %+v", files)
	}

	limited, err := root.Search("/", "report", "all", 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(limited) != 1 {
		t.Fatalf("limit: want 1 match, got %d", len(limited))
	}
}

func TestSizeSumsRegularFiles(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	writeFile(t, filepath.Join(dir, "docs", "a.txt"), strings.Repeat("a", 3))
	writeFile(t, filepath.Join(dir, "docs", "deep", "b.txt"), strings.Repeat("b", 4))

	total, err := root.Size("/docs")
	if err != nil {
		t.Fatal(err)
	}
	if total != 7 {
		t.Fatalf("size: want 7, got %d", total)
	}
}
