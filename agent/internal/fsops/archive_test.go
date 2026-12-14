package fsops

import (
	"archive/zip"
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeTree(t *testing.T, dir string) {
	t.Helper()
	if err := os.Mkdir(filepath.Join(dir, "docs"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "docs", "a.txt"), []byte("alpha"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "b.txt"), []byte("beta"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func zipNames(t *testing.T, path string) map[string]string {
	t.Helper()
	reader, err := zip.OpenReader(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	names := make(map[string]string)
	for _, file := range reader.File {
		data, err := readFileEntry(file)
		if err != nil {
			t.Fatal(err)
		}
		names[strings.TrimSuffix(file.Name, "/")] = string(data)
	}
	return names
}

func readFileEntry(file *zip.File) ([]byte, error) {
	in, err := file.Open()
	if err != nil {
		return nil, err
	}
	defer in.Close()
	var out bytes.Buffer
	if _, err := out.ReadFrom(in); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func TestCompressSingleFolderPutsContentsAtRoot(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	writeTree(t, dir)

	if err := root.Compress([]string{"/docs"}, "/docs.zip"); err != nil {
		t.Fatal(err)
	}
	names := zipNames(t, filepath.Join(dir, "docs.zip"))
	if got, want := names["a.txt"], "alpha"; got != want {
		t.Errorf("zip entry a.txt: want %q, got %q", want, got)
	}
	if _, ok := names["docs/a.txt"]; ok {
		t.Errorf("single folder source should not keep the folder name in the zip: %v", names)
	}
}

func TestCompressSeveralSourcesKeepsBaseNames(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	writeTree(t, dir)

	if err := root.Compress([]string{"/docs", "/b.txt"}, "/archive.zip"); err != nil {
		t.Fatal(err)
	}
	names := zipNames(t, filepath.Join(dir, "archive.zip"))
	if got, want := names["docs/a.txt"], "alpha"; got != want {
		t.Errorf("zip entry docs/a.txt: want %q, got %q", want, got)
	}
	if got, want := names["b.txt"], "beta"; got != want {
		t.Errorf("zip entry b.txt: want %q, got %q", want, got)
	}
}

func TestCompressRefusesExistingDestinationAndOutsideRoot(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	writeTree(t, dir)
	if err := os.WriteFile(filepath.Join(dir, "keep.zip"), []byte("do not touch"), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := root.Compress([]string{"/docs"}, "/keep.zip"); err == nil {
		t.Error("compress onto an existing file should fail")
	}
	data, err := os.ReadFile(filepath.Join(dir, "keep.zip"))
	if err != nil || string(data) != "do not touch" {
		t.Errorf("existing destination was modified: %q, %v", data, err)
	}
	if err := root.Compress([]string{"/docs"}, "/../escape.zip"); err == nil {
		t.Error("compress outside the root should fail")
	}
}

func TestCompressRejectsReadOnlyRoot(t *testing.T) {
	root, _ := newTestRoot(t, ModeRO)
	if err := root.Compress([]string{"/x"}, "/x.zip"); err == nil {
		t.Error("compress on a ro root should fail")
	}
}

func TestExtractZipRoundTrip(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	writeTree(t, dir)
	if err := root.Compress([]string{"/docs"}, "/out.zip"); err != nil {
		t.Fatal(err)
	}

	extracted, err := root.Extract("/out.zip", "/restored")
	if err != nil {
		t.Fatal(err)
	}
	if extracted == 0 {
		t.Error("extract should report the entries it created")
	}
	data, err := os.ReadFile(filepath.Join(dir, "restored", "a.txt"))
	if err != nil || string(data) != "alpha" {
		t.Errorf("restored a.txt: %q, %v", data, err)
	}
}

func TestExtractRejectsZipSlip(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	// Hand-build an archive with a traversal entry; compress never produces one.
	archivePath := filepath.Join(dir, "evil.zip")
	file, err := os.Create(archivePath)
	if err != nil {
		t.Fatal(err)
	}
	writer := zip.NewWriter(file)
	entry, err := writer.Create("../escaped.txt")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := entry.Write([]byte("evil")); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}

	if _, err := root.Extract("/evil.zip", "/out"); err == nil {
		t.Error("zip-slip entry should be rejected")
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(dir), "escaped.txt")); err == nil {
		t.Error("zip-slip entry was written outside the destination")
	}
}

func TestExtractUnsupportedFormat(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	if err := os.WriteFile(filepath.Join(dir, "data.rar"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := root.Extract("/data.rar", "/out"); err == nil {
		t.Error("rar should be reported as unsupported")
	}
}

func TestCompressAndExtractReportProgress(t *testing.T) {
	root, dir := newTestRoot(t, ModeRW)
	writeTree(t, dir)

	var lastDone, lastTotal int64
	if err := root.CompressProgress([]string{"/docs", "/b.txt"}, "/out.zip", func(done, total int64) {
		lastDone, lastTotal = done, total
	}); err != nil {
		t.Fatal(err)
	}
	// alpha (5) + beta (4) = 9 bytes of source content.
	if lastDone != 9 || lastTotal != 9 {
		t.Errorf("compress progress: want done=9 total=9, got done=%d total=%d", lastDone, lastTotal)
	}

	lastDone, lastTotal = 0, 0
	if _, err := root.ExtractProgress("/out.zip", "/restored", func(done, total int64) {
		lastDone, lastTotal = done, total
	}); err != nil {
		t.Fatal(err)
	}
	if lastDone != 9 || lastTotal != 9 {
		t.Errorf("extract progress: want done=9 total=9, got done=%d total=%d", lastDone, lastTotal)
	}
}
