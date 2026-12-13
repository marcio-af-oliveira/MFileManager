package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/marcio-af-oliveira/mfilemanager/agent/internal/fsops"
)

const testToken = "0123456789abcdef0123456789abcdef"

type reply struct {
	status int
	body   string
	header http.Header
}

type fixture struct {
	ts *httptest.Server
	rw string
	ro string
}

func newFixture(t *testing.T) fixture {
	t.Helper()
	rwDir := t.TempDir()
	roDir := t.TempDir()
	rwRoot, err := fsops.NewRoot(rwDir, fsops.ModeRW)
	if err != nil {
		t.Fatal(err)
	}
	roRoot, err := fsops.NewRoot(roDir, fsops.ModeRO)
	if err != nil {
		t.Fatal(err)
	}
	handler, err := New([]fsops.Root{rwRoot, roRoot}, testToken, "test")
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(handler)
	t.Cleanup(ts.Close)
	return fixture{ts: ts, rw: rwDir, ro: roDir}
}

// call sends a request with the valid token unless headers override it.
func (f fixture) call(t *testing.T, method, route string, body io.Reader, headers map[string]string) reply {
	t.Helper()
	req, err := http.NewRequest(method, f.ts.URL+route, body)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+testToken)
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return reply{status: resp.StatusCode, body: string(data), header: resp.Header}
}

// q builds a route with the root and path query parameters.
func q(root, path string) string {
	return "?root=" + url.QueryEscape(root) + "&path=" + url.QueryEscape(path)
}

func errorCode(t *testing.T, r reply) string {
	t.Helper()
	var payload struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal([]byte(r.body), &payload); err != nil {
		t.Fatalf("error body is not JSON: %q", r.body)
	}
	return payload.Code
}

func expectStatus(t *testing.T, r reply, want int) {
	t.Helper()
	if r.status != want {
		t.Fatalf("status: want %d, got %d (%s)", want, r.status, r.body)
	}
}

func TestNewRejectsShortToken(t *testing.T) {
	root, err := fsops.NewRoot(t.TempDir(), fsops.ModeRW)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := New([]fsops.Root{root}, "short", "test"); err == nil {
		t.Fatal("a short token must be rejected")
	}
}

func TestRequestsWithoutValidTokenAreRejected(t *testing.T) {
	f := newFixture(t)
	for name, headers := range map[string]map[string]string{
		"missing": {"Authorization": ""},
		"wrong":   {"Authorization": "Bearer not-the-token"},
		"basic":   {"Authorization": "Basic " + testToken},
	} {
		r := f.call(t, "GET", "/v1/health", nil, headers)
		expectStatus(t, r, http.StatusUnauthorized)
		if code := errorCode(t, r); code != "AUTH_FAILED" {
			t.Errorf("%s token: want AUTH_FAILED, got %s", name, code)
		}
	}
}

func TestHealthAcceptsValidToken(t *testing.T) {
	f := newFixture(t)
	r := f.call(t, "GET", "/v1/health", nil, nil)
	expectStatus(t, r, http.StatusOK)
	if !strings.Contains(r.body, `"status":"ok"`) {
		t.Fatalf("unexpected health body: %s", r.body)
	}
}

func TestWriteListReadWithRange(t *testing.T) {
	f := newFixture(t)
	expectStatus(t, f.call(t, "PUT", "/v1/fs/write"+q(f.rw, "/notes.txt"), strings.NewReader("0123456789"), nil), http.StatusNoContent)

	list := f.call(t, "GET", "/v1/fs/list"+q(f.rw, "/"), nil, nil)
	expectStatus(t, list, http.StatusOK)
	if !strings.Contains(list.body, `"name":"notes.txt"`) || !strings.Contains(list.body, `"sizeBytes":10`) {
		t.Fatalf("list does not show the written file: %s", list.body)
	}

	full := f.call(t, "GET", "/v1/fs/read"+q(f.rw, "/notes.txt"), nil, nil)
	expectStatus(t, full, http.StatusOK)
	if full.body != "0123456789" {
		t.Fatalf("read: got %q", full.body)
	}

	partial := f.call(t, "GET", "/v1/fs/read"+q(f.rw, "/notes.txt"), nil, map[string]string{"Range": "bytes=2-4"})
	expectStatus(t, partial, http.StatusPartialContent)
	if partial.body != "234" {
		t.Fatalf("range read: got %q", partial.body)
	}
}

func TestMkdirCopyMoveRemoveLifecycle(t *testing.T) {
	f := newFixture(t)
	expectStatus(t, f.call(t, "POST", "/v1/fs/mkdir"+q(f.rw, "/docs"), nil, nil), http.StatusNoContent)
	expectStatus(t, f.call(t, "PUT", "/v1/fs/write"+q(f.rw, "/docs/a.txt"), strings.NewReader("doc"), nil), http.StatusNoContent)

	copyBody := `{"from":"/docs","to":"/docs-copy"}`
	expectStatus(t, f.call(t, "POST", "/v1/fs/copy"+q(f.rw, "/"), strings.NewReader(copyBody), nil), http.StatusNoContent)
	if _, err := os.Stat(filepath.Join(f.rw, "docs-copy", "a.txt")); err != nil {
		t.Fatalf("copy did not create the folder: %v", err)
	}

	conflict := f.call(t, "POST", "/v1/fs/copy"+q(f.rw, "/"), strings.NewReader(copyBody), nil)
	expectStatus(t, conflict, http.StatusConflict)
	if code := errorCode(t, conflict); code != "ALREADY_EXISTS" {
		t.Fatalf("paste onto existing name: want ALREADY_EXISTS, got %s", code)
	}

	moveBody := `{"from":"/docs-copy","to":"/archive"}`
	expectStatus(t, f.call(t, "POST", "/v1/fs/move"+q(f.rw, "/"), strings.NewReader(moveBody), nil), http.StatusNoContent)

	expectStatus(t, f.call(t, "DELETE", "/v1/fs/remove"+q(f.rw, "/archive"), nil, nil), http.StatusNoContent)
	gone := f.call(t, "GET", "/v1/fs/read"+q(f.rw, "/archive/a.txt"), nil, nil)
	expectStatus(t, gone, http.StatusNotFound)
	if code := errorCode(t, gone); code != "PATH_NOT_FOUND" {
		t.Fatalf("want PATH_NOT_FOUND, got %s", code)
	}
}

func TestReadOnlyRootRejectsWrites(t *testing.T) {
	f := newFixture(t)
	r := f.call(t, "PUT", "/v1/fs/write"+q(f.ro, "/new.txt"), strings.NewReader("data"), nil)
	expectStatus(t, r, http.StatusForbidden)
	if code := errorCode(t, r); code != "PERMISSION_DENIED" {
		t.Fatalf("want PERMISSION_DENIED, got %s", code)
	}
	if _, err := os.Stat(filepath.Join(f.ro, "new.txt")); err == nil {
		t.Fatal("write reached a read-only root")
	}
}

func TestTraversalAndUnknownRootAreRejected(t *testing.T) {
	f := newFixture(t)

	escape := f.call(t, "GET", "/v1/fs/list"+q(f.rw, "/../"), nil, nil)
	expectStatus(t, escape, http.StatusBadRequest)
	if code := errorCode(t, escape); code != "INVALID_PATH" {
		t.Fatalf("traversal: want INVALID_PATH, got %s", code)
	}

	unknown := f.call(t, "GET", "/v1/fs/list"+q("/nope", "/"), nil, nil)
	expectStatus(t, unknown, http.StatusNotFound)
	if code := errorCode(t, unknown); code != "ROOT_NOT_FOUND" {
		t.Fatalf("unknown root: want ROOT_NOT_FOUND, got %s", code)
	}
	if !strings.Contains(unknown.body, f.rw) {
		t.Fatalf("error should list configured roots: %s", unknown.body)
	}
}

func TestSearchSizeAndUsage(t *testing.T) {
	f := newFixture(t)
	expectStatus(t, f.call(t, "PUT", "/v1/fs/write"+q(f.rw, "/Notes.txt"), strings.NewReader("abc"), nil), http.StatusNoContent)

	search := f.call(t, "GET", "/v1/fs/search"+q(f.rw, "/")+"&q=notes&type=files", nil, nil)
	expectStatus(t, search, http.StatusOK)
	if !strings.Contains(search.body, `"name":"Notes.txt"`) {
		t.Fatalf("search did not find the file: %s", search.body)
	}

	badType := f.call(t, "GET", "/v1/fs/search"+q(f.rw, "/")+"&q=notes&type=links", nil, nil)
	expectStatus(t, badType, http.StatusBadRequest)

	size := f.call(t, "GET", "/v1/fs/size"+q(f.rw, "/"), nil, nil)
	expectStatus(t, size, http.StatusOK)
	if !strings.Contains(size.body, `"sizeBytes":3`) {
		t.Fatalf("size: %s", size.body)
	}

	if runtime.GOOS == "linux" {
		usage := f.call(t, "GET", "/v1/fs/usage?root="+url.QueryEscape(f.rw), nil, nil)
		expectStatus(t, usage, http.StatusOK)
		if !strings.Contains(usage.body, `"totalBytes"`) {
			t.Fatalf("usage: %s", usage.body)
		}
	}
}
