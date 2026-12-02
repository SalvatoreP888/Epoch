// EPOCH opens its embedded game in the default browser over a stable local origin.
package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	"embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path"
	"runtime"
	"strings"
	"time"
)

//go:embed all:game
var bundle embed.FS

const (
	address    = "127.0.0.1:42731"
	gameURL    = "http://" + address + "/"
	healthPath = "/.well-known/epoch-launcher"
)

func gameHandler(game fs.FS, identity string) http.Handler {
	files := http.FileServer(http.FS(game))
	types := map[string]string{
		".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
		".html": "text/html; charset=utf-8", ".webp": "image/webp",
		".svg": "image/svg+xml", ".ttf": "font/ttf",
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != address {
			http.Error(w, "Unknown host", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-cache")
		if r.URL.Path == healthPath {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			fmt.Fprint(w, identity)
			return
		}
		name := strings.TrimPrefix(r.URL.Path, "/")
		if name == "" {
			name = "index.html"
		}
		info, err := fs.Stat(game, name)
		if !fs.ValidPath(name) || err != nil || info.IsDir() {
			http.NotFound(w, r)
			return
		}
		if contentType := types[path.Ext(name)]; contentType != "" {
			w.Header().Set("Content-Type", contentType)
		}
		files.ServeHTTP(w, r)
	})
}

func runningBuild() string {
	client := &http.Client{
		Timeout: 800 * time.Millisecond,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	resp, err := client.Get("http://" + address + healthPath)
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return ""
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 128))
	if err != nil {
		return ""
	}
	return string(body)
}

func openGame() {
	var command *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		command = exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", gameURL)
	case "darwin":
		command = exec.Command("/usr/bin/open", gameURL)
	default:
		command = exec.Command("xdg-open", gameURL)
	}
	if err := command.Run(); err != nil {
		fmt.Fprintf(os.Stderr, "Open %s in your browser to play.\n", gameURL)
	}
}

func run() error {
	game, err := fs.Sub(bundle, "game")
	if err != nil {
		return err
	}
	index, err := fs.ReadFile(game, "index.html")
	if err != nil {
		return err
	}
	identity := fmt.Sprintf("EPOCH/1 %x", sha256.Sum256(index))
	listener, err := net.Listen("tcp4", address)
	if err != nil {
		active := runningBuild()
		if active == identity {
			fmt.Printf("EPOCH is already running at %s\n", gameURL)
			openGame()
			return nil
		}
		if strings.HasPrefix(active, "EPOCH/1 ") {
			return fmt.Errorf("another EPOCH build is running. Close its launcher window and open this one again")
		}
		return fmt.Errorf("cannot start EPOCH at %s: %w", address, err)
	}
	defer listener.Close()
	server := &http.Server{
		Handler: gameHandler(game, identity), ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout: 60 * time.Second,
	}
	done := make(chan error, 1)
	go func() { done <- server.Serve(listener) }()
	fmt.Printf("EPOCH\n\nOpening %s in your default browser.\n", gameURL)
	fmt.Println("Keep this window open while playing. Press Ctrl+C to stop.")
	go openGame()

	stop, cancel := signal.NotifyContext(context.Background(), os.Interrupt)
	defer cancel()
	select {
	case err := <-done:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	case <-stop.Done():
		deadline, release := context.WithTimeout(context.Background(), 2*time.Second)
		defer release()
		return server.Shutdown(deadline)
	}
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		if input, statErr := os.Stdin.Stat(); statErr == nil && input.Mode()&os.ModeCharDevice != 0 {
			fmt.Fprintln(os.Stderr, "Press Enter to close.")
			_, _ = bufio.NewReader(os.Stdin).ReadString('\n')
		}
		os.Exit(1)
	}
}
