//go:build linux

package discovery

import "syscall"

// Usage returns total, used, and free bytes for the filesystem at mountPoint, using statfs.
func Usage(mountPoint string) (total, used, free uint64, err error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(mountPoint, &st); err != nil {
		return 0, 0, 0, err
	}
	bsize := uint64(st.Bsize)
	total = st.Blocks * bsize
	free = st.Bfree * bsize
	if total >= free {
		used = total - free
	}
	return total, used, free, nil
}
