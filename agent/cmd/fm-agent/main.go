// Command fm-agent runs on each managed host and exposes configured roots to the app.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"syscall"
	"time"

	"github.com/marcio-af-oliveira/mfilemanager/agent/internal/config"
	"github.com/marcio-af-oliveira/mfilemanager/agent/internal/discovery"
	"github.com/marcio-af-oliveira/mfilemanager/agent/internal/fsops"
	"github.com/marcio-af-oliveira/mfilemanager/agent/internal/server"
)

// Set at build time with -ldflags "-X main.version=... -X main.gitSHA=... -X main.buildDate=...".
var (
	version   = "dev"
	gitSHA    = "unknown"
	buildDate = "unknown"
)

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	switch os.Args[1] {
	case "version":
		fmt.Printf("fm-agent %s (git %s, built %s, %s %s/%s)\n", version, gitSHA, buildDate, runtime.Version(), runtime.GOOS, runtime.GOARCH)
	case "doctor":
		os.Exit(runDoctor(os.Args[2:]))
	case "drives":
		os.Exit(runDrives())
	case "serve":
		os.Exit(runServe(os.Args[2:]))
	default:
		usage()
		os.Exit(2)
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, "usage: fm-agent <version|doctor|drives|serve> [--config PATH]")
}

// reporter prints one line per check and counts failures.
type reporter struct {
	failures int
}

func (r *reporter) ok(format string, args ...any)   { fmt.Printf("ok    "+format+"\n", args...) }
func (r *reporter) warn(format string, args ...any) { fmt.Printf("warn  "+format+"\n", args...) }
func (r *reporter) fail(format string, args ...any) {
	r.failures++
	fmt.Printf("FAIL  "+format+"\n", args...)
}

func runDoctor(args []string) int {
	flags := flag.NewFlagSet("doctor", flag.ContinueOnError)
	configPath := flags.String("config", config.DefaultPath(), "path to config.yaml")
	if err := flags.Parse(args); err != nil {
		return 2
	}

	r := &reporter{}
	if runtime.GOOS != "windows" {
		if os.Geteuid() != 0 {
			r.warn("agent runs as uid %d; Issue 8 requires root so it can read and write every root", os.Geteuid())
		} else {
			r.ok("running as root (uid 0)")
		}
	}

	roots, err := config.LoadRoots(*configPath)
	if err != nil {
		r.fail("config %s: %v", *configPath, err)
		return 1
	}
	r.ok("config %s loaded with %d root(s)", *configPath, len(roots))

	for _, spec := range roots {
		root, err := fsops.NewRoot(spec.Name, spec.Mode)
		if err != nil {
			r.warn("root %s is not available now (unplugged or not mounted); it is served when it appears: %v", spec.Name, err)
			continue
		}
		if _, err := os.ReadDir(root.Path); err != nil {
			r.fail("root %s is not readable: %v", root.Path, err)
			continue
		}
		if root.Mode == fsops.ModeRW {
			if err := probeWritable(root.Path); err != nil {
				r.fail("root %s (rw) is not writable: %v", root.Path, err)
				continue
			}
		}
		r.ok("root %s is readable (mode %s)", root.Path, root.Mode)
	}

	drives, err := discovery.Discover()
	if err != nil {
		r.warn("drive discovery unavailable: %v", err)
	} else {
		r.ok("%d real mount(s) discovered", len(drives))
	}

	if r.failures > 0 {
		fmt.Printf("\n%d check(s) failed\n", r.failures)
		return 1
	}
	fmt.Println("\nall checks passed")
	return 0
}

// probeWritable creates and removes a hidden file to confirm the root accepts writes.
func probeWritable(dir string) error {
	file, err := os.CreateTemp(dir, ".fm-agent-doctor-*")
	if err != nil {
		return err
	}
	name := file.Name()
	_ = file.Close()
	return os.Remove(name)
}

func runDrives() int {
	drives, err := discovery.Discover()
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		return 1
	}
	encoder := json.NewEncoder(os.Stdout)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(drives); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		return 1
	}
	return 0
}

// runServe starts the HTTP API. Large transfers stream, so there is no write timeout.
func runServe(args []string) int {
	flags := flag.NewFlagSet("serve", flag.ContinueOnError)
	configPath := flags.String("config", config.DefaultPath(), "path to config.yaml")
	if err := flags.Parse(args); err != nil {
		return 2
	}

	cfg, err := config.Load(*configPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		return 1
	}
	handler, err := server.New(cfg.Roots, cfg.Token, version)
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		return 1
	}
	for _, spec := range cfg.Roots {
		if _, err := fsops.NewRoot(spec.Name, spec.Mode); err != nil {
			fmt.Fprintf(os.Stderr, "warn: root %s is not available now; it is served when it appears\n", spec.Name)
		}
	}

	scheme := "https"
	if cfg.TLSCert == "" {
		scheme = "http"
		fmt.Fprintln(os.Stderr, "warn: TLS is not configured; the token is sent in clear text")
	}

	srv := &http.Server{
		Addr:              cfg.Listen,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
	}()

	fmt.Printf("fm-agent %s serving %d configured root(s) and removable drives on %s://%s\n", version, len(cfg.Roots), scheme, cfg.Listen)
	var serveErr error
	if cfg.TLSCert != "" {
		serveErr = srv.ListenAndServeTLS(cfg.TLSCert, cfg.TLSKey)
	} else {
		serveErr = srv.ListenAndServe()
	}
	if errors.Is(serveErr, http.ErrServerClosed) {
		return 0
	}
	fmt.Fprintln(os.Stderr, "error:", serveErr)
	return 1
}
