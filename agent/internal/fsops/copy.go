package fsops

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
)

// Copy duplicates a file or folder tree inside the root. The destination must not exist, so a paste onto
// an existing name fails with fs.ErrExist instead of overwriting data. Symbolic links inside a copied
// folder are recreated as links. A failed copy removes what it created.
func (r Root) Copy(fromVirtual, toVirtual string) error {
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
	info, err := os.Stat(from)
	if err != nil {
		return err
	}
	if info.IsDir() && within(from, to) {
		return errors.New("cannot copy a folder into itself")
	}
	if _, err := os.Lstat(to); err == nil {
		return &fs.PathError{Op: "copy", Path: toVirtual, Err: fs.ErrExist}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if err := copyTree(from, to); err != nil {
		if !errors.Is(err, fs.ErrExist) {
			_ = os.RemoveAll(to)
		}
		return err
	}
	return nil
}

func copyTree(src, dst string) error {
	return filepath.WalkDir(src, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		rel, err := filepath.Rel(src, p)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		kind := d.Type()
		switch {
		case kind&fs.ModeSymlink != 0:
			link, err := os.Readlink(p)
			if err != nil {
				return err
			}
			return os.Symlink(link, target)
		case d.IsDir():
			return os.Mkdir(target, 0o755)
		case kind.IsRegular():
			info, err := d.Info()
			if err != nil {
				return err
			}
			return copyFile(p, target, info.Mode().Perm())
		default:
			return fmt.Errorf("cannot copy %s: not a regular file, folder or link", d.Name())
		}
	})
}

func copyFile(src, dst string, perm fs.FileMode) (err error) {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, perm)
	if err != nil {
		return err
	}
	defer func() {
		if closeErr := out.Close(); err == nil {
			err = closeErr
		}
	}()

	_, err = io.Copy(out, in)
	return err
}
