// Package discovery reads the host mount table and reports real filesystems.
// Parsing is platform-neutral; usage (statfs) is implemented per OS.
package discovery

import (
	"bufio"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

const mountInfoPath = "/proc/self/mountinfo"

// Drive is one mount reported to the app. A failing statfs keeps the drive with ErrorMessage set.
type Drive struct {
	MountPoint   string `json:"mountPath"`
	FSType       string `json:"fsType"`
	Source       string `json:"source"`
	ReadOnly     bool   `json:"readOnly"`
	Removable    bool   `json:"removable"`
	TotalBytes   uint64 `json:"totalBytes"`
	UsedBytes    uint64 `json:"usedBytes"`
	FreeBytes    uint64 `json:"freeBytes"`
	ErrorMessage string `json:"errorMessage,omitempty"`
}

// realFSTypes is an allowlist. Anything not listed (proc, sysfs, cgroup, overlay, squashfs, fuse.*, ...) is excluded.
var realFSTypes = map[string]bool{
	"ext2": true, "ext3": true, "ext4": true, "xfs": true, "btrfs": true, "zfs": true,
	"f2fs": true, "reiserfs": true, "jfs": true, "ntfs": true, "ntfs3": true, "fuseblk": true,
	"exfat": true, "vfat": true, "msdos": true, "hfsplus": true, "udf": true, "iso9660": true,
	"nfs": true, "nfs4": true, "cifs": true, "smb3": true, "apfs": true,
	"tmpfs": true,
}

// tmpfsExcludedPrefixes are the system tmpfs mounts that are not user storage.
var tmpfsExcludedPrefixes = []string{"/dev", "/proc", "/sys", "/run"}

// removablePrefixes mark mounts as removable by location.
var removablePrefixes = []string{"/media/", "/run/media/", "/Volumes/"}

// deviceRemovable reports whether a mount source device is flagged removable by the kernel.
// A name prefix is not used: /dev/sd* and /dev/nvme* also cover internal disks.
var deviceRemovable = deviceIsRemovable

// ParseMountInfo parses /proc/self/mountinfo format and returns only real, user-visible mounts.
// Each line has optional fields terminated by "-", followed by fstype, source, and superopts.
func ParseMountInfo(r io.Reader) ([]Drive, error) {
	var drives []Drive
	scanner := bufio.NewScanner(r)
	for scanner.Scan() {
		drive, ok := parseLine(scanner.Text())
		if ok {
			drives = append(drives, drive)
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	return drives, nil
}

func parseLine(line string) (Drive, bool) {
	fields := strings.Fields(line)
	// Fields 0-5 are fixed; the optional fields start at 6 and end at the "-" separator.
	if len(fields) < 6 {
		return Drive{}, false
	}
	sep := -1
	for i := 6; i < len(fields); i++ {
		if fields[i] == "-" {
			sep = i
			break
		}
	}
	if sep < 0 || len(fields) < sep+3 {
		return Drive{}, false
	}

	mountPoint := unescapeMountField(fields[4])
	fsType := fields[sep+1]
	source := unescapeMountField(fields[sep+2])
	readOnly := strings.Split(fields[5], ",")[0] == "ro"

	if !realFSTypes[fsType] {
		return Drive{}, false
	}
	if fsType == "tmpfs" && hasAnyPrefix(mountPoint, tmpfsExcludedPrefixes) {
		return Drive{}, false
	}
	if strings.HasPrefix(mountPoint, "/snap/") {
		return Drive{}, false
	}

	return Drive{
		MountPoint: mountPoint,
		FSType:     fsType,
		Source:     source,
		ReadOnly:   readOnly,
		Removable:  isRemovable(mountPoint, source),
	}, true
}

func isRemovable(mountPoint, source string) bool {
	return hasAnyPrefix(mountPoint, removablePrefixes) || deviceRemovable(source)
}

// IsRemovableLocation reports whether path is under a location where removable drives are mounted.
func IsRemovableLocation(path string) bool {
	return hasAnyPrefix(path, removablePrefixes)
}

// deviceIsRemovable reads /sys/class/block/<name>/removable for a /dev/<name> source.
// Partitions carry no flag, so the parent disk's flag is used. Returns false when sysfs is absent.
func deviceIsRemovable(source string) bool {
	if !strings.HasPrefix(source, "/dev/") {
		return false
	}
	device, err := filepath.EvalSymlinks(filepath.Join("/sys/class/block", strings.TrimPrefix(source, "/dev/")))
	if err != nil {
		return false
	}
	for _, dir := range []string{device, filepath.Dir(device)} {
		value, err := os.ReadFile(filepath.Join(dir, "removable"))
		if err == nil {
			return strings.TrimSpace(string(value)) == "1"
		}
	}
	return false
}

func hasAnyPrefix(value string, prefixes []string) bool {
	for _, prefix := range prefixes {
		if strings.HasPrefix(value, prefix) {
			return true
		}
	}
	return false
}

// unescapeMountField decodes the octal escapes mountinfo uses for spaces, tabs, newlines, and backslashes.
func unescapeMountField(value string) string {
	var b strings.Builder
	for i := 0; i < len(value); i++ {
		if value[i] == '\\' && i+3 < len(value) && isOctal(value[i+1:i+4]) {
			b.WriteByte(octalByte(value[i+1 : i+4]))
			i += 3
			continue
		}
		b.WriteByte(value[i])
	}
	return b.String()
}

func isOctal(s string) bool {
	for _, c := range s {
		if c < '0' || c > '7' {
			return false
		}
	}
	return len(s) == 3
}

func octalByte(s string) byte {
	var v byte
	for _, c := range s {
		v = v*8 + byte(c-'0')
	}
	return v
}

// Mounts reads the host mount table without querying usage, so it is cheap enough to call per request.
// It returns an error on systems without /proc/self/mountinfo.
func Mounts() ([]Drive, error) {
	file, err := os.Open(mountInfoPath)
	if err != nil {
		return nil, fmt.Errorf("reading %s: %w", mountInfoPath, err)
	}
	defer file.Close()
	return ParseMountInfo(file)
}

// Discover reads the host mount table and adds usage for each drive.
func Discover() ([]Drive, error) {
	drives, err := Mounts()
	if err != nil {
		return nil, err
	}
	for i := range drives {
		total, used, free, statErr := Usage(drives[i].MountPoint)
		if statErr != nil {
			drives[i].ErrorMessage = statErr.Error()
			continue
		}
		drives[i].TotalBytes = total
		drives[i].UsedBytes = used
		drives[i].FreeBytes = free
	}
	return drives, nil
}
