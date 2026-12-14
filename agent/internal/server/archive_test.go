package server

import (
	"archive/zip"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// pollJob waits until the job leaves the running state, failing the test after two seconds.
func pollJob(t *testing.T, f fixture, jobID string) reply {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for {
		r := f.call(t, "GET", "/v1/fs/jobs?id="+jobID, nil, nil)
		expectStatus(t, r, http.StatusOK)
		var status struct {
			Status string `json:"status"`
		}
		if err := json.Unmarshal([]byte(r.body), &status); err != nil {
			t.Fatalf("job status body is not JSON: %q", r.body)
		}
		if status.Status != "running" || time.Now().After(deadline) {
			return r
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestCompressAndExtractJobEndpoints(t *testing.T) {
	f := newFixture(t)
	// Seed a folder with one file.
	expectStatus(t, f.call(t, "PUT", "/v1/fs/write"+q(f.rw, "/docs/a.txt"), strings.NewReader("alpha"), nil), http.StatusNoContent)

	compress := f.call(t, "POST", "/v1/fs/compress"+q(f.rw, "/"), strings.NewReader(`{"sources":["/docs"],"to":"/docs.zip"}`), nil)
	expectStatus(t, compress, http.StatusOK)
	var started struct {
		JobID string `json:"jobId"`
	}
	if err := json.Unmarshal([]byte(compress.body), &started); err != nil || started.JobID == "" {
		t.Fatalf("compress did not return a jobId: %q", compress.body)
	}
	final := pollJob(t, f, started.JobID)
	if !strings.Contains(final.body, `"status":"completed"`) || !strings.Contains(final.body, `"processedBytes":5`) {
		t.Fatalf("unexpected final compress job: %s", final.body)
	}

	if _, err := os.Stat(filepath.Join(f.rw, "docs.zip")); err != nil {
		t.Fatalf("compress did not create the archive: %v", err)
	}

	extract := f.call(t, "POST", "/v1/fs/extract"+q(f.rw, "/"), strings.NewReader(`{"archive":"/docs.zip","to":"/restored"}`), nil)
	expectStatus(t, extract, http.StatusOK)
	if err := json.Unmarshal([]byte(extract.body), &started); err != nil || started.JobID == "" {
		t.Fatalf("extract did not return a jobId: %q", extract.body)
	}
	pollJob(t, f, started.JobID)

	data, err := os.ReadFile(filepath.Join(f.rw, "restored", "a.txt"))
	if err != nil || string(data) != "alpha" {
		t.Errorf("restored a.txt: %q, %v", data, err)
	}
}

func TestCompressEndpointValidatesInput(t *testing.T) {
	f := newFixture(t)
	r := f.call(t, "POST", "/v1/fs/compress"+q(f.rw, "/"), strings.NewReader(`{"to":"/x.zip"}`), nil)
	expectStatus(t, r, http.StatusBadRequest)
	if code := errorCode(t, r); code != "INVALID_REQUEST" {
		t.Errorf("want INVALID_REQUEST, got %s", code)
	}
}

func TestExtractRejectsUnknownFields(t *testing.T) {
	f := newFixture(t)
	r := f.call(t, "POST", "/v1/fs/extract"+q(f.rw, "/"), strings.NewReader(`{"archive":"/a.zip","to":"/out","extra":1}`), nil)
	expectStatus(t, r, http.StatusBadRequest)
}

func TestJobStatusRejectsUnknownJob(t *testing.T) {
	f := newFixture(t)
	r := f.call(t, "GET", "/v1/fs/jobs?id=missing", nil, nil)
	expectStatus(t, r, http.StatusNotFound)
}

// TestExtractEndpointRejectsZipSlip builds a hostile archive on disk and confirms the job fails
// without writing outside the destination.
func TestExtractEndpointRejectsZipSlip(t *testing.T) {
	f := newFixture(t)
	archivePath := filepath.Join(f.rw, "evil.zip")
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

	r := f.call(t, "POST", "/v1/fs/extract"+q(f.rw, "/"), strings.NewReader(`{"archive":"/evil.zip","to":"/out"}`), nil)
	expectStatus(t, r, http.StatusOK)
	var started struct {
		JobID string `json:"jobId"`
	}
	if err := json.Unmarshal([]byte(r.body), &started); err != nil || started.JobID == "" {
		t.Fatalf("extract did not return a jobId: %q", r.body)
	}
	final := pollJob(t, f, started.JobID)
	if !strings.Contains(final.body, `"status":"failed"`) {
		t.Fatalf("zip-slip job should fail, got: %s", final.body)
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(f.rw), "escaped.txt")); err == nil {
		t.Error("zip-slip entry was written outside the root")
	}
}
