package fsops

import (
	"archive/tar"
	"archive/zip"
	"compress/bzip2"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"
)

// Compress zips sources (files or folders) into destVirtual without progress reporting.
func (r Root) Compress(sources []string, destVirtual string) error {
	return r.CompressProgress(sources, destVirtual, nil)
}

// CompressProgress zips sources (files or folders) into destVirtual. With several sources each keeps its
// base name at the zip root; with a single source its contents sit at the zip root. The destination
// must not exist. Symbolic links are skipped, matching the size/search walks. A failed compress
// removes the partial archive. onProgress, when set, receives the number of source bytes zipped so far
// and the total source bytes measured before the walk.
func (r Root) CompressProgress(sources []string, destVirtual string, onProgress func(done, total int64)) error {
	if err := r.requireWritable(); err != nil {
		return err
	}
	if len(sources) == 0 {
		return errors.New("no sources to compress")
	}
	dest, err := r.Resolve(destVirtual)
	if err != nil {
		return err
	}
	if dest == r.Path {
		return ErrRootItself
	}
	if _, err := os.Lstat(dest); err == nil {
		return &fs.PathError{Op: "compress", Path: destVirtual, Err: fs.ErrExist}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}

	resolved := make([]string, 0, len(sources))
	for _, source := range sources {
		p, err := r.Resolve(source)
		if err != nil {
			return err
		}
		if p == r.Path {
			return ErrRootItself
		}
		resolved = append(resolved, p)
	}

	// Measure the sources up front so progress can report a percentage.
	sizes := make(map[string]int64)
	var total int64
	for _, sourcePath := range resolved {
		err = filepath.WalkDir(sourcePath, func(p string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil || !d.Type().IsRegular() {
				return nil
			}
			if info, err := d.Info(); err == nil {
				sizes[p] = info.Size()
				total += info.Size()
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	var done int64
	report := func(n int64) {
		if onProgress == nil {
			return
		}
		done += n
		onProgress(done, total)
	}

	out, err := os.Create(dest)
	if err != nil {
		return err
	}
	zipWriter := zip.NewWriter(out)
	for _, sourcePath := range resolved {
		prefix := ""
		if len(resolved) > 1 {
			prefix = filepath.Base(sourcePath)
		}
		if err := zipTree(zipWriter, sourcePath, prefix, sizes, report); err != nil {
			_ = zipWriter.Close()
			_ = out.Close()
			_ = os.Remove(dest)
			return err
		}
	}
	if err := zipWriter.Close(); err != nil {
		_ = out.Close()
		_ = os.Remove(dest)
		return err
	}
	return out.Close()
}

func zipTree(zipWriter *zip.Writer, sourcePath, prefix string, sizes map[string]int64, report func(int64)) error {
	return filepath.WalkDir(sourcePath, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			if p == sourcePath {
				return walkErr
			}
			return nil // entries that vanish during the walk are skipped, like List
		}
		if d.Type()&fs.ModeSymlink != 0 {
			return nil
		}
		rel, err := filepath.Rel(sourcePath, p)
		if err != nil {
			return err
		}
		name := path.Join(prefix, filepath.ToSlash(rel))
		if name == "." || name == "/" {
			return nil
		}
		if d.IsDir() {
			_, err := zipWriter.CreateHeader(&zip.FileHeader{Name: name + "/", Modified: time.Now()})
			return err
		}
		if !d.Type().IsRegular() {
			return fmt.Errorf("cannot compress %s: not a regular file or folder", d.Name())
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		header, err := zip.FileInfoHeader(info)
		if err != nil {
			return err
		}
		header.Name = name
		header.Method = zip.Deflate
		writer, err := zipWriter.CreateHeader(header)
		if err != nil {
			return err
		}
		in, err := os.Open(p)
		if err != nil {
			return err
		}
		defer in.Close()
		if _, err = io.Copy(writer, in); err != nil {
			return err
		}
		report(sizes[p])
		return nil
	})
}

// Extract unpacks an archive into destVirtual without progress reporting.
func (r Root) Extract(archiveVirtual, destVirtual string) (int, error) {
	return r.ExtractProgress(archiveVirtual, destVirtual, nil)
}

// ExtractProgress unpacks a zip or tar archive (plain, gzip or bzip2 compressed) into destVirtual,
// creating the destination if needed and overwriting existing entries, like 7z -y.
// Entry names are cleaned and checked against the destination, so archives cannot write
// outside the root ("zip slip"). Returns the number of extracted entries. onProgress, when set,
// receives the number of uncompressed bytes written so far and the archive's total uncompressed size.
func (r Root) ExtractProgress(archiveVirtual, destVirtual string, onProgress func(done, total int64)) (int, error) {
	if err := r.requireWritable(); err != nil {
		return 0, err
	}
	archivePath, err := r.Resolve(archiveVirtual)
	if err != nil {
		return 0, err
	}
	dest, err := r.Resolve(destVirtual)
	if err != nil {
		return 0, err
	}
	if err := os.MkdirAll(dest, 0o755); err != nil {
		return 0, err
	}

	name := strings.ToLower(filepath.Base(archivePath))
	switch {
	case strings.HasSuffix(name, ".zip"):
		return extractZipProgress(archivePath, dest, onProgress)
	case strings.HasSuffix(name, ".tar"),
		strings.HasSuffix(name, ".tar.gz"), strings.HasSuffix(name, ".tgz"),
		strings.HasSuffix(name, ".tar.bz2"), strings.HasSuffix(name, ".tbz2"):
		return extractTarProgress(archivePath, dest, onProgress)
	default:
		return 0, fmt.Errorf("unsupported archive format: %s", filepath.Base(archivePath))
	}
}

// archiveTarget maps an archive entry name to a host path inside dest, rejecting absolute
// names, ".." segments and any name that would land outside dest after symlink resolution.
func archiveTarget(dest, entryName string) (string, error) {
	if strings.ContainsRune(entryName, 0) {
		return "", ErrOutsideRoot
	}
	for _, segment := range strings.Split(filepath.ToSlash(entryName), "/") {
		if segment == ".." {
			return "", ErrOutsideRoot
		}
	}
	clean := path.Clean("/" + filepath.ToSlash(entryName))
	rel := strings.TrimPrefix(clean, "/")
	if rel == "" || rel == "." {
		return "", fmt.Errorf("invalid archive entry name: %s", entryName)
	}
	target := filepath.Join(dest, filepath.FromSlash(rel))
	if !within(dest, target) {
		return "", ErrOutsideRoot
	}
	return target, nil
}

func extractZipProgress(archivePath, dest string, onProgress func(done, total int64)) (int, error) {
	reader, err := zip.OpenReader(archivePath)
	if err != nil {
		return 0, err
	}
	defer reader.Close()

	var total int64
	for _, file := range reader.File {
		if !strings.HasSuffix(file.Name, "/") {
			total += int64(file.UncompressedSize64)
		}
	}
	var done int64
	report := func(n int64) {
		if onProgress != nil {
			done += n
			onProgress(done, total)
		}
	}

	extracted := 0
	for _, file := range reader.File {
		target, err := archiveTarget(dest, file.Name)
		if err != nil {
			return extracted, err
		}
		if strings.HasSuffix(file.Name, "/") {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return extracted, err
			}
			extracted++
			continue
		}
		if err := extractFile(file, target, file.Mode()); err != nil {
			return extracted, err
		}
		report(int64(file.UncompressedSize64))
		extracted++
	}
	return extracted, nil
}

func extractFile(file *zip.File, target string, mode fs.FileMode) (err error) {
	in, err := file.Open()
	if err != nil {
		return err
	}
	defer in.Close()

	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return err
	}
	if err := os.Remove(target); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	out, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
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

func extractTarProgress(archivePath, dest string, onProgress func(done, total int64)) (int, error) {
	// Tar headers carry each entry's size, so one extra pass measures the work before extracting.
	total, err := sumTarSizes(archivePath)
	if err != nil {
		return 0, err
	}
	var done int64
	report := func(n int64) {
		if onProgress != nil {
			done += n
			onProgress(done, total)
		}
	}

	file, err := os.Open(archivePath)
	if err != nil {
		return 0, err
	}
	defer file.Close()

	name := strings.ToLower(filepath.Base(archivePath))
	var stream io.Reader = file
	switch {
	case strings.HasSuffix(name, ".tar.gz"), strings.HasSuffix(name, ".tgz"):
		gz, err := gzip.NewReader(file)
		if err != nil {
			return 0, err
		}
		defer gz.Close()
		stream = gz
	case strings.HasSuffix(name, ".tar.bz2"), strings.HasSuffix(name, ".tbz2"):
		stream = bzip2.NewReader(file)
	}

	tarReader := tar.NewReader(stream)
	extracted := 0
	for {
		header, err := tarReader.Next()
		if errors.Is(err, io.EOF) {
			return extracted, nil
		}
		if err != nil {
			return extracted, err
		}
		target, err := archiveTarget(dest, header.Name)
		if err != nil {
			return extracted, err
		}
		switch header.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0o755); err != nil {
				return extracted, err
			}
		case tar.TypeReg:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return extracted, err
			}
			mode := fs.FileMode(header.Mode) & 0o777
			if err := writeFileStream(target, tarReader, mode); err != nil {
				return extracted, err
			}
			_ = os.Chtimes(target, time.Now(), header.ModTime)
			report(header.Size)
		case tar.TypeSymlink:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return extracted, err
			}
			_ = os.Remove(target)
			if err := os.Symlink(header.Linkname, target); err != nil {
				return extracted, err
			}
		default:
			continue // hard links, devices and fifos are skipped
		}
		extracted++
	}
}

// sumTarSizes reopens the archive and walks its headers to sum the regular-file sizes.
func sumTarSizes(archivePath string) (int64, error) {
	file, err := os.Open(archivePath)
	if err != nil {
		return 0, err
	}
	defer file.Close()

	name := strings.ToLower(filepath.Base(archivePath))
	var stream io.Reader = file
	switch {
	case strings.HasSuffix(name, ".tar.gz"), strings.HasSuffix(name, ".tgz"):
		gz, err := gzip.NewReader(file)
		if err != nil {
			return 0, err
		}
		defer gz.Close()
		stream = gz
	case strings.HasSuffix(name, ".tar.bz2"), strings.HasSuffix(name, ".tbz2"):
		stream = bzip2.NewReader(file)
	}

	var total int64
	tarReader := tar.NewReader(stream)
	for {
		header, err := tarReader.Next()
		if errors.Is(err, io.EOF) {
			return total, nil
		}
		if err != nil {
			return total, err
		}
		if header.Typeflag == tar.TypeReg {
			total += header.Size
		}
	}
}

func writeFileStream(target string, in io.Reader, mode fs.FileMode) (err error) {
	if err := os.Remove(target); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	out, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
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
