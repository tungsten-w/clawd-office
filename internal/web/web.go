// Package web serves the pixel-art office in a browser: static files, the
// Clawd animation data and the aggregated mesh state (/mesh, /mesh/events) and the office journal (/journal).
package web

import (
	"embed"
	"fmt"
	"io/fs"
	"net/http"
	"path/filepath"
	"time"

	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/sprites"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

//go:embed static
var static embed.FS

// Demo serves only artwork and the simulated office. No local or mesh data.
func Demo() http.Handler {
	mux := http.NewServeMux()
	registerAssets(mux)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" && !r.URL.Query().Has("demo") {
			http.Redirect(w, r, "/?demo", http.StatusFound)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func registerAssets(mux *http.ServeMux) {
	st, _ := fs.Sub(static, "static")
	files := http.FileServerFS(st)
	sp, _ := fs.Sub(sprites.DataFS(), "data")
	spriteFiles := http.StripPrefix("/sprites/", http.FileServerFS(sp))

	mux.Handle("GET /", noCache(files))
	mux.HandleFunc("GET /sprites/moments/{variant}/{name}", func(w http.ResponseWriter, r *http.Request) {
		data, err := sprites.Moment(r.PathValue("variant"), r.PathValue("name"))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(data)
	})
	// A script, not data to fetch: the first frame drawn already needs it.
	mux.HandleFunc("GET /deepseek-art.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		fmt.Fprintf(w, "const DEEPSEEK_ART = %s;\n", sprites.DeepseekParts())
	})
	mux.HandleFunc("GET /go-chibis.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		fmt.Fprintf(w, "const GO_CHIBIS = %s;\n", sprites.GoChibis())
	})
	mux.Handle("GET /sprites/", spriteFiles)
}

// Register adds the web routes to mux. talkLocal serves this machine's
// /talk routes; gate says who may use them.
func Register(mux *http.ServeMux, agg *mesh.Aggregator, talkLocal http.Handler, gate talk.Gate) {
	registerAssets(mux)
	mux.HandleFunc("GET /mesh", agg.Hub.ServeJSON)
	mux.Handle("GET /mesh/events", agg.Hub)
	proxy := talkProxy(agg, talkLocal, gate)
	mux.HandleFunc("GET /mesh/talk/{machine}/{rest...}", proxy)
	mux.HandleFunc("POST /mesh/talk/{machine}/{rest...}", proxy)
	deco := newDecoStore(gate.TokenPath)
	// The office journal lives next to the decoration. Like /mesh, which it
	// is derived from, it is open to whoever can open the office.
	if agg.Journal == nil {
		agg.Journal = mesh.NewJournal(filepath.Join(filepath.Dir(deco.path), "journal.jsonl"), time.Now())
	}
	mux.Handle("GET /journal", agg.Journal)
	mux.HandleFunc("GET /deco", deco.get)
	mux.HandleFunc("PUT /deco", deco.put)
}

func noCache(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		if r.URL.Path == "/office.webmanifest" {
			w.Header().Set("Content-Type", "application/manifest+json")
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'")
		h.ServeHTTP(w, r)
	})
}
