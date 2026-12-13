package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/marcio-af-oliveira/mfilemanager/agent/internal/discovery"
	"github.com/marcio-af-oliveira/mfilemanager/agent/internal/fsops"
)

func TestRemovableDrivesAreServedWhileMounted(t *testing.T) {
	usbDir := t.TempDir()
	lockedDir := t.TempDir()
	internalDir := t.TempDir()
	all := []discovery.Drive{
		{MountPoint: usbDir, Removable: true},
		{MountPoint: lockedDir, Removable: true, ReadOnly: true},
		{MountPoint: internalDir, Removable: false},
	}
	mounts := all
	drives := func() ([]discovery.Drive, error) { return mounts, nil }

	handler, err := newServer(nil, drives, testToken, "test")
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(handler)
	t.Cleanup(ts.Close)
	f := fixture{ts: ts}

	// A mounted removable drive is rw.
	expectStatus(t, f.call(t, http.MethodPut, "/v1/fs/write"+q(usbDir, "/note.txt"), strings.NewReader("hi"), nil), http.StatusNoContent)

	// A removable drive the kernel mounted read-only stays read-only.
	expectStatus(t, f.call(t, http.MethodPut, "/v1/fs/write"+q(lockedDir, "/note.txt"), strings.NewReader("hi"), nil), http.StatusForbidden)

	// Internal disks are not exposed, and the drive list shows only what can be served.
	expectStatus(t, f.call(t, http.MethodGet, "/v1/fs/list"+q(internalDir, "/"), nil, nil), http.StatusNotFound)
	listed := f.call(t, http.MethodGet, "/v1/drives", nil, nil)
	expectStatus(t, listed, http.StatusOK)
	if !strings.Contains(listed.body, `"mountPath":"`+usbDir+`"`) || strings.Contains(listed.body, internalDir) {
		t.Fatalf("drive list should show only served drives: %s", listed.body)
	}

	// Unplugging a drive removes it on the next request, without a restart.
	mounts = nil
	unplugged := f.call(t, http.MethodGet, "/v1/fs/list"+q(usbDir, "/"), nil, nil)
	expectStatus(t, unplugged, http.StatusNotFound)
	if code := errorCode(t, unplugged); code != "ROOT_NOT_FOUND" {
		t.Fatalf("code: want ROOT_NOT_FOUND, got %s", code)
	}

	// Plugging it back in makes it available again.
	mounts = all
	expectStatus(t, f.call(t, http.MethodGet, "/v1/fs/list"+q(usbDir, "/"), nil, nil), http.StatusOK)
}

// The root filesystem is always served and listed, even when no other drive is mounted.
func TestSystemRootIsAlwaysServed(t *testing.T) {
	noMounts := func() ([]discovery.Drive, error) { return nil, nil }
	handler, err := newServer(nil, noMounts, testToken, "test")
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(handler)
	t.Cleanup(ts.Close)
	f := fixture{ts: ts}

	expectStatus(t, f.call(t, http.MethodGet, "/v1/fs/list"+q("/", "/"), nil, nil), http.StatusOK)
	listed := f.call(t, http.MethodGet, "/v1/drives", nil, nil)
	expectStatus(t, listed, http.StatusOK)
	if !strings.Contains(listed.body, `"mountPath":"/"`) {
		t.Fatalf("drive list should include /: %s", listed.body)
	}
}

// A configured root is served only while its directory exists, and comes back when it reappears.
func TestConfiguredRootIsCheckedOnEveryRequest(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "rasp2_usb")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	root, err := fsops.NewRoot(dir, fsops.ModeRW)
	if err != nil {
		t.Fatal(err)
	}
	noMounts := func() ([]discovery.Drive, error) { return nil, nil }
	handler, err := newServer([]fsops.Root{root}, noMounts, testToken, "test")
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(handler)
	t.Cleanup(ts.Close)
	f := fixture{ts: ts}

	expectStatus(t, f.call(t, http.MethodGet, "/v1/fs/list"+q(dir, "/"), nil, nil), http.StatusOK)

	if err := os.RemoveAll(dir); err != nil {
		t.Fatal(err)
	}
	gone := f.call(t, http.MethodGet, "/v1/fs/list"+q(dir, "/"), nil, nil)
	expectStatus(t, gone, http.StatusNotFound)
	if code := errorCode(t, gone); code != "ROOT_NOT_FOUND" || !strings.Contains(gone.body, "configured but not available") {
		t.Fatalf("missing configured root: got %s %s", code, gone.body)
	}

	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	expectStatus(t, f.call(t, http.MethodGet, "/v1/fs/list"+q(dir, "/"), nil, nil), http.StatusOK)
}
