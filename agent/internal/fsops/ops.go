package fsops

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// ErrIsDirectory is returned when a file operation targets a folder.
var ErrIsDirectory = errors.New("path is a folder")

// Entry describes one item in a directory listing. Path is virtual (relative to the root).
type Entry struct {
	Path    string    `json:"path"`
	Name    string    `json:"name"`
	Type    string    `json:"type"`
	Size    int64     `json:"sizeBytes"`
	ModTime time.Time `json:"modifiedAt"`
}

// virtualOf converts a resolved host path back to a virtual path under root.
func (r Root) virtualOf(hostPath string) string {
	rel, err := filepath.Rel(r.Path, hostPath)
	if err != nil || rel == "." {
		return "/"
	}
	return "/" + filepath.ToSlash(rel)
}

// List returns the immediate children of a directory. Entries that vanish during the listing are skipped.
func (r Root) List(virtual string) ([]Entry, error) {
	dir, err := r.Resolve(virtual)
	if err != nil {
		return nil, err
	}
	children, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	entries := make([]Entry, 0, len(children))
	for _, child := range children {
		info, err := child.Info()
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			return nil, err
		}
		entry := Entry{
			Path:    r.virtualOf(filepath.Join(dir, child.Name())),
			Name:    child.Name(),
			Type:    "file",
			ModTime: info.ModTime().UTC(),
		}
		if info.IsDir() {
			entry.Type = "folder"
		} else {
			entry.Size = info.Size()
		}
		entries = append(entries, entry)
	}
	return entries, nil
}

// Open opens a file for reading. The caller owns the returned file and must close it.
func (r Root) Open(virtual string) (*os.File, error) {
	target, err := r.Resolve(virtual)
	if err != nil {
		return nil, err
	}
	return os.Open(target)
}

// Mkdir creates a directory and any missing parents.
func (r Root) Mkdir(virtual string) error {
	if err := r.requireWritable(); err != nil {
		return err
	}
	target, err := r.Resolve(virtual)
	if err != nil {
		return err
	}
	return os.MkdirAll(target, 0o755)
}

// Remove deletes a file or folder tree. The root itself cannot be removed.
func (r Root) Remove(virtual string) error {
	if err := r.requireWritable(); err != nil {
		return err
	}
	target, err := r.Resolve(virtual)
	if err != nil {
		return err
	}
	if target == r.Path {
		return ErrRootItself
	}
	return os.RemoveAll(target)
}

// Rename moves or renames an item within the root. The destination must not exist, so nothing is overwritten.
func (r Root) Rename(fromVirtual, toVirtual string) error {
	if err := r.requireWritable(); err != nil {
		return err
	}
	from, err := r.Resolve(fromVirtual)
	if err != nil {
		return err
	}
	to, err := r.Resolve(toVirtual)
	if err != nil {
		return err
	}
	if from == r.Path || to == r.Path {
		return ErrRootItself
	}
	if _, err := os.Lstat(to); err == nil {
		return &fs.PathError{Op: "rename", Path: toVirtual, Err: fs.ErrExist}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return os.Rename(from, to)
}

// WriteAtomic writes the reader's contents to a virtual path. Data goes to a temporary file in the
// same directory, is synced, and is then renamed over the target, so readers never see a partial file.
// An existing file keeps its permission bits. A failed write removes the temporary file.
func (r Root) WriteAtomic(virtual string, data io.Reader) error {
	if err := r.requireWritable(); err != nil {
		return err
	}
	target, err := r.Resolve(virtual)
	if err != nil {
		return err
	}
	if target == r.Path {
		return ErrRootItself
	}

	// The temporary file is created inside the target directory, so missing parents are created here.
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return err
	}

	mode := fs.FileMode(0o644)
	if info, err := os.Stat(target); err == nil {
		if info.IsDir() {
			return ErrIsDirectory
		}
		mode = info.Mode().Perm()
	}

	tmp, err := os.CreateTemp(filepath.Dir(target), ".fm-agent-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	committed := false
	defer func() {
		if !committed {
			_ = tmp.Close()
			_ = os.Remove(tmpName)
		}
	}()

	if _, err := io.Copy(tmp, data); err != nil {
		return err
	}
	if err := tmp.Sync(); err != nil {
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmpName, mode); err != nil {
		return err
	}
	if err := os.Rename(tmpName, target); err != nil {
		return err
	}
	committed = true
	return nil
}

// System disks are full of pseudo filesystems and huge caches that are noise for a file search
// and dominate the walk time. These names are pruned only when the search root is the system root.
var searchSkipAtRoot = map[string]bool{
	"proc": true, "sys": true, "dev": true, "run": true,
	"tmp": true, "snap": true, "lost+found": true, "var": true,
}

// Build and package-manager trees are pruned at any depth on a system root.
var searchSkipAnywhere = map[string]bool{
	"node_modules": true, ".git": true, "__pycache__": true,
	".venv": true, "venv": true, ".cache": true, ".npm": true,
}

// Search returns items under virtual whose names contain query (case-insensitive). kind is "all", "files" or
// "folders". Symbolic links are listed but not followed. Search stops after limit results. When the root is the
// system root, pseudo filesystems and cache trees are skipped.
func (r Root) Search(virtual, query, kind string, limit int) ([]Entry, error) {
	start, err := r.Resolve(virtual)
	if err != nil {
		return nil, err
	}
	needle := strings.ToLower(query)
	systemRoot := filepath.Clean(start) == string(filepath.Separator)
	results := []Entry{}
	err = filepath.WalkDir(start, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			if p == start {
				return walkErr
			}
			return nil
		}
		if p == start {
			return nil
		}
		isFolder := d.IsDir()
		if isFolder && systemRoot {
			lower := strings.ToLower(d.Name())
			rel, relErr := filepath.Rel(start, p)
			atRoot := relErr == nil && !strings.Contains(rel, string(filepath.Separator))
			if (atRoot && searchSkipAtRoot[lower]) || searchSkipAnywhere[lower] {
				return fs.SkipDir
			}
		}
		if (kind == "files" && isFolder) || (kind == "folders" && !isFolder) {
			return nil
		}
		if !strings.Contains(strings.ToLower(d.Name()), needle) {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		entry := Entry{
			Path:    r.virtualOf(p),
			Name:    d.Name(),
			Type:    "file",
			ModTime: info.ModTime().UTC(),
		}
		if isFolder {
			entry.Type = "folder"
		} else {
			entry.Size = info.Size()
		}
		results = append(results, entry)
		if len(results) >= limit {
			return fs.SkipAll
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return results, nil
}

// Size returns the total size in bytes of the regular files under virtual. Symbolic links are not followed.
func (r Root) Size(virtual string) (int64, error) {
	start, err := r.Resolve(virtual)
	if err != nil {
		return 0, err
	}
	var total int64
	err = filepath.WalkDir(start, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			if p == start {
				return walkErr
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		total += info.Size()
		return nil
	})
	return total, err
}
