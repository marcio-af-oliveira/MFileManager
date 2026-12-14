// Package server exposes the configured roots over an authenticated HTTP API for the app's agent driver.
// Every route requires `Authorization: Bearer <token>`. Paths are virtual and resolved by package fsops.
package server

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"github.com/marcio-af-oliveira/mfilemanager/agent/internal/discovery"
	"github.com/marcio-af-oliveira/mfilemanager/agent/internal/fsops"
)

// MinTokenLength is the shortest accepted bearer token.
const MinTokenLength = 32

const (
	maxJSONBody        = 64 << 10
	defaultSearchLimit = 100
	maxSearchLimit     = 1000
	// Completed jobs are kept briefly so a late poll still finds them.
	maxFinishedJobs = 100
)

type server struct {
	roots      []fsops.Root
	readMounts func() ([]discovery.Drive, error)
	tokenHash  [sha256.Size]byte
	version    string

	jobsMu  sync.Mutex
	jobs    map[string]*archiveJob
	jobSeq  uint64
}

// archiveJob tracks a compress or extract running on the agent. totalBytes is measured from the
// sources (compress) or the archive headers (extract), so the app can show a percentage.
type archiveJob struct {
	id            string
	status        string // running, completed, failed
	processedByte int64
	totalBytes    int64
	errMessage    string
}

// New returns the API handler for the given configured roots. The token must be at least MinTokenLength characters.
// Mounted removable drives are served too, so the agent can run with no configured roots.
func New(roots []fsops.Root, token, version string) (http.Handler, error) {
	return newServer(roots, discovery.Mounts, token, version)
}

func newServer(roots []fsops.Root, readMounts func() ([]discovery.Drive, error), token, version string) (http.Handler, error) {
	if len(token) < MinTokenLength {
		return nil, fmt.Errorf("token must be at least %d characters; generate one with: openssl rand -hex 32", MinTokenLength)
	}

	s := &server{roots: roots, readMounts: readMounts, tokenHash: sha256.Sum256([]byte(token)), version: version, jobs: make(map[string]*archiveJob)}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/health", s.health)
	mux.HandleFunc("GET /v1/drives", s.drives)
	mux.HandleFunc("GET /v1/fs/list", s.list)
	mux.HandleFunc("GET /v1/fs/read", s.read)
	mux.HandleFunc("PUT /v1/fs/write", s.write)
	mux.HandleFunc("POST /v1/fs/mkdir", s.mkdir)
	mux.HandleFunc("DELETE /v1/fs/remove", s.remove)
	mux.HandleFunc("POST /v1/fs/copy", s.copy)
	mux.HandleFunc("POST /v1/fs/move", s.move)
	mux.HandleFunc("POST /v1/fs/compress", s.compress)
	mux.HandleFunc("POST /v1/fs/extract", s.extract)
	mux.HandleFunc("GET /v1/fs/jobs", s.jobStatus)
	mux.HandleFunc("GET /v1/fs/size", s.size)
	mux.HandleFunc("GET /v1/fs/search", s.search)
	mux.HandleFunc("GET /v1/fs/usage", s.usage)
	return s.authenticate(mux), nil
}

func (s *server) authenticate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		sum := sha256.Sum256([]byte(token))
		if !ok || subtle.ConstantTimeCompare(sum[:], s.tokenHash[:]) != 1 {
			writeError(w, &apiError{status: http.StatusUnauthorized, code: "AUTH_FAILED", message: "missing or invalid bearer token"})
			return
		}
		next.ServeHTTP(w, r)
	})
}

type apiError struct {
	status  int
	code    string
	message string
}

func (e *apiError) Error() string { return e.message }

func badRequest(code, message string) error {
	return &apiError{status: http.StatusBadRequest, code: code, message: message}
}

func toAPIError(err error) *apiError {
	var api *apiError
	switch {
	case errors.As(err, &api):
		return api
	case errors.Is(err, fsops.ErrOutsideRoot), errors.Is(err, fsops.ErrRootItself):
		return &apiError{status: http.StatusBadRequest, code: "INVALID_PATH", message: err.Error()}
	case errors.Is(err, fsops.ErrPermissionDenied), errors.Is(err, fs.ErrPermission):
		return &apiError{status: http.StatusForbidden, code: "PERMISSION_DENIED", message: err.Error()}
	case errors.Is(err, fsops.ErrIsDirectory):
		return &apiError{status: http.StatusBadRequest, code: "IS_DIRECTORY", message: err.Error()}
	case errors.Is(err, fs.ErrNotExist):
		return &apiError{status: http.StatusNotFound, code: "PATH_NOT_FOUND", message: err.Error()}
	case errors.Is(err, fs.ErrExist):
		return &apiError{status: http.StatusConflict, code: "ALREADY_EXISTS", message: err.Error()}
	default:
		return &apiError{status: http.StatusInternalServerError, code: "INTERNAL", message: err.Error()}
	}
}

func writeError(w http.ResponseWriter, err error) {
	api := toAPIError(err)
	writeJSON(w, api.status, map[string]string{"code": api.code, "message": api.message})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

// rootFor selects the configured root named by the `root` query parameter.
func (s *server) rootFor(r *http.Request) (fsops.Root, error) {
	raw := r.URL.Query().Get("root")
	if raw == "" {
		return fsops.Root{}, badRequest("INVALID_REQUEST", "root is required")
	}
	name := filepath.Clean(raw)
	roots := s.allRoots()
	names := make([]string, 0, len(roots))
	for _, root := range roots {
		if root.Name == name {
			return root, nil
		}
		names = append(names, root.Name)
	}
	for _, spec := range s.roots {
		if spec.Name == name {
			return fsops.Root{}, &apiError{
				status:  http.StatusNotFound,
				code:    "ROOT_NOT_FOUND",
				message: fmt.Sprintf("root %s is configured but not available; connect and mount the drive, or create the folder", name),
			}
		}
	}
	served := "none"
	if len(names) > 0 {
		served = strings.Join(names, ", ")
	}
	return fsops.Root{}, &apiError{
		status:  http.StatusNotFound,
		code:    "ROOT_NOT_FOUND",
		message: fmt.Sprintf("agent has no root %s; served roots: %s. Add it to roots in config.yaml or connect a removable drive", name, served),
	}
}

// systemRoot is the root filesystem. It is always served as rw, unless the config sets its own mode for it.
const systemRoot = "/"

// allRoots returns the roots served right now. Everything is checked on every request, so a drive that is
// plugged in or removed is picked up without restarting the agent.
// The system root is served first. A configured root whose directory is missing is skipped. A configured root
// under a removable location is served only while mounted: after an unplug, the empty folder left behind would
// send writes to the system disk. Mounted removable drives follow; they are rw unless the kernel mounted them
// read-only.
func (s *server) allRoots() []fsops.Root {
	mounts, mountsErr := s.readMounts()
	mounted := make(map[string]bool, len(mounts))
	for _, drive := range mounts {
		mounted[drive.MountPoint] = true
	}

	configured := make(map[string]bool, len(s.roots))
	for _, spec := range s.roots {
		configured[spec.Name] = true
	}

	roots := make([]fsops.Root, 0, len(s.roots)+1)
	if !configured[systemRoot] {
		if root, err := fsops.NewRoot(systemRoot, fsops.ModeRW); err == nil {
			roots = append(roots, root)
		}
	}
	for _, spec := range s.roots {
		if mountsErr == nil && discovery.IsRemovableLocation(spec.Name) && !mounted[spec.Name] {
			continue
		}
		root, err := fsops.NewRoot(spec.Name, spec.Mode)
		if err != nil {
			continue // missing or not mounted; served again once it appears
		}
		roots = append(roots, root)
	}
	if mountsErr != nil {
		return roots
	}

	for _, drive := range mounts {
		if !drive.Removable || configured[drive.MountPoint] {
			continue
		}
		mode := fsops.ModeRW
		if drive.ReadOnly {
			mode = fsops.ModeRO
		}
		root, err := fsops.NewRoot(drive.MountPoint, mode)
		if err != nil {
			continue // unplugged between reading the mount table and opening it
		}
		roots = append(roots, root)
	}
	return roots
}

// virtualPath returns the `path` query parameter, defaulting to the root itself.
func virtualPath(r *http.Request) string {
	if p := r.URL.Query().Get("path"); p != "" {
		return p
	}
	return "/"
}

func (s *server) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "version": s.version})
}

// drives lists the roots the agent serves, so the app only offers drives it can actually use.
func (s *server) drives(w http.ResponseWriter, _ *http.Request) {
	roots := s.allRoots()
	mounts, _ := s.readMounts() // without the mount table, drives are listed without FSType and Source
	details := make(map[string]discovery.Drive, len(mounts))
	for _, drive := range mounts {
		details[drive.MountPoint] = drive
	}

	served := make([]discovery.Drive, 0, len(roots))
	for _, root := range roots {
		drive := details[root.Name]
		drive.MountPoint = root.Name
		drive.ReadOnly = root.Mode == fsops.ModeRO
		total, used, free, err := discovery.Usage(root.Path)
		if err != nil {
			drive.ErrorMessage = err.Error()
		} else {
			drive.TotalBytes, drive.UsedBytes, drive.FreeBytes = total, used, free
		}
		served = append(served, drive)
	}
	writeJSON(w, http.StatusOK, served)
}

func (s *server) list(w http.ResponseWriter, r *http.Request) {
	root, err := s.rootFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	entries, err := root.List(virtualPath(r))
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, entries)
}

// read streams a file. http.ServeContent provides Range and conditional request support.
func (s *server) read(w http.ResponseWriter, r *http.Request) {
	root, err := s.rootFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	file, err := root.Open(virtualPath(r))
	if err != nil {
		writeError(w, err)
		return
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil {
		writeError(w, err)
		return
	}
	if info.IsDir() {
		writeError(w, fsops.ErrIsDirectory)
		return
	}
	http.ServeContent(w, r, info.Name(), info.ModTime(), file)
}

func (s *server) write(w http.ResponseWriter, r *http.Request) {
	root, err := s.rootFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := root.WriteAtomic(virtualPath(r), r.Body); err != nil {
		writeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) mkdir(w http.ResponseWriter, r *http.Request) {
	root, err := s.rootFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := root.Mkdir(virtualPath(r)); err != nil {
		writeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) remove(w http.ResponseWriter, r *http.Request) {
	root, err := s.rootFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := root.Remove(virtualPath(r)); err != nil {
		writeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type transferRequest struct {
	From string `json:"from"`
	To   string `json:"to"`
}

func decodeTransfer(w http.ResponseWriter, r *http.Request) (transferRequest, error) {
	var req transferRequest
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBody)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		return req, badRequest("INVALID_REQUEST", "body must be JSON with from and to")
	}
	return req, nil
}

func (s *server) copy(w http.ResponseWriter, r *http.Request) {
	root, err := s.rootFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	req, err := decodeTransfer(w, r)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := root.Copy(req.From, req.To); err != nil {
		writeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) move(w http.ResponseWriter, r *http.Request) {
	root, err := s.rootFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	req, err := decodeTransfer(w, r)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := root.Rename(req.From, req.To); err != nil {
		writeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// decodeJSON decodes a request body into value, rejecting unknown fields.
func decodeJSON[T any](w http.ResponseWriter, r *http.Request) (T, error) {
	var value T
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBody)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&value); err != nil {
		return value, badRequest("INVALID_REQUEST", "body is not valid JSON for this endpoint")
	}
	return value, nil
}

// startArchiveJob registers a job and runs work in the background, updating the job as
// onProgress fires. The caller responds with the job id immediately.
func (s *server) startArchiveJob(work func(onProgress func(done, total int64)) error) *archiveJob {
	s.jobsMu.Lock()
	defer s.jobsMu.Unlock()
	s.jobSeq++
	job := &archiveJob{id: fmt.Sprintf("job-%d", s.jobSeq), status: "running"}
	s.jobs[job.id] = job
	s.pruneJobsLocked()

	go func() {
		err := work(func(done, total int64) {
			s.jobsMu.Lock()
			job.processedByte, job.totalBytes = done, total
			s.jobsMu.Unlock()
		})
		s.jobsMu.Lock()
		if err != nil {
			job.status = "failed"
			job.errMessage = err.Error()
		} else {
			job.status = "completed"
			job.processedByte = job.totalBytes
		}
		s.jobsMu.Unlock()
	}()
	return job
}

// pruneJobsLocked drops the oldest finished jobs once too many pile up. Callers hold jobsMu.
func (s *server) pruneJobsLocked() {
	var finished []string
	for id, job := range s.jobs {
		if job.status != "running" {
			finished = append(finished, id)
		}
	}
	for len(finished) > maxFinishedJobs {
		delete(s.jobs, finished[0])
		finished = finished[1:]
	}
}

type compressRequest struct {
	Sources []string `json:"sources"`
	To      string   `json:"to"`
}

func (s *server) compress(w http.ResponseWriter, r *http.Request) {
	root, err := s.rootFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	req, err := decodeJSON[compressRequest](w, r)
	if err != nil {
		writeError(w, err)
		return
	}
	if len(req.Sources) == 0 || req.To == "" {
		writeError(w, badRequest("INVALID_REQUEST", "body must be JSON with sources and to"))
		return
	}
	job := s.startArchiveJob(func(onProgress func(done, total int64)) error {
		return root.CompressProgress(req.Sources, req.To, onProgress)
	})
	writeJSON(w, http.StatusOK, map[string]string{"jobId": job.id})
}

type extractRequest struct {
	Archive string `json:"archive"`
	To      string `json:"to"`
}

func (s *server) extract(w http.ResponseWriter, r *http.Request) {
	root, err := s.rootFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	req, err := decodeJSON[extractRequest](w, r)
	if err != nil {
		writeError(w, err)
		return
	}
	if req.Archive == "" || req.To == "" {
		writeError(w, badRequest("INVALID_REQUEST", "body must be JSON with archive and to"))
		return
	}
	job := s.startArchiveJob(func(onProgress func(done, total int64)) error {
		_, err := root.ExtractProgress(req.Archive, req.To, onProgress)
		return err
	})
	writeJSON(w, http.StatusOK, map[string]string{"jobId": job.id})
}

func (s *server) jobStatus(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	if id == "" {
		writeError(w, badRequest("INVALID_REQUEST", "id is required"))
		return
	}
	s.jobsMu.Lock()
	job, ok := s.jobs[id]
	var snapshot archiveJob
	if ok {
		snapshot = *job
	}
	s.jobsMu.Unlock()
	if !ok {
		writeError(w, &apiError{status: http.StatusNotFound, code: "JOB_NOT_FOUND", message: "no such job"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":             snapshot.id,
		"status":         snapshot.status,
		"processedBytes": snapshot.processedByte,
		"totalBytes":     snapshot.totalBytes,
		"error":          snapshot.errMessage,
	})
}

func (s *server) size(w http.ResponseWriter, r *http.Request) {
	root, err := s.rootFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	total, err := root.Size(virtualPath(r))
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"sizeBytes": total})
}

func (s *server) search(w http.ResponseWriter, r *http.Request) {
	root, err := s.rootFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	query := r.URL.Query()
	needle := strings.TrimSpace(query.Get("q"))
	if needle == "" {
		writeError(w, badRequest("INVALID_REQUEST", "q is required"))
		return
	}
	kind := query.Get("type")
	if kind == "" {
		kind = "all"
	}
	if kind != "all" && kind != "files" && kind != "folders" {
		writeError(w, badRequest("INVALID_REQUEST", "type must be all, files or folders"))
		return
	}
	limit := defaultSearchLimit
	if raw := query.Get("limit"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 {
			writeError(w, badRequest("INVALID_REQUEST", "limit must be a positive integer"))
			return
		}
		limit = min(parsed, maxSearchLimit)
	}
	entries, err := root.Search(virtualPath(r), needle, kind, limit)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, entries)
}

func (s *server) usage(w http.ResponseWriter, r *http.Request) {
	root, err := s.rootFor(r)
	if err != nil {
		writeError(w, err)
		return
	}
	total, _, free, err := discovery.Usage(root.Path)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]uint64{
		"totalBytes": total,
		"usedBytes":  total - free,
		"freeBytes":  free,
	})
}
