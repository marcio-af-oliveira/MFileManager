package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/marcio-af-oliveira/mfilemanager/agent/internal/discovery"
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

	// Internal disks are not exposed.
	expectStatus(t, f.call(t, http.MethodGet, "/v1/fs/list"+q(internalDir, "/"), nil, nil), http.StatusNotFound)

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
