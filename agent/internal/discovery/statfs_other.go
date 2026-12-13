//go:build !linux

package discovery

import "errors"

// Usage is not implemented on this OS yet. Drives report this as their error reason.
func Usage(mountPoint string) (total, used, free uint64, err error) {
	return 0, 0, 0, errors.New("statfs is not implemented on this OS yet")
}
