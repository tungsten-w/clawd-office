// Package web serves the pixel-art office in a browser: static files, the
// Clawd animation data and the aggregated mesh state (/mesh, /mesh/events).
package web

import (
	"embed"
	"io/fs"
	"net/http"

	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/sprites"
)

//go:embed static
var static embed.FS

// Register adds the web routes to mux. talkLocal serves this machine's
// /talk routes; tokenPath is the shared talk token (see package talk).
func Register(mux *http.ServeMux, agg *mesh.Aggregator, talkLocal http.Handler, tokenPath string) {
	st, _ := fs.Sub(static, "static")
	files := http.FileServerFS(st)
	sp, _ := fs.Sub(sprites.DataFS(), "data")
	spriteFiles := http.StripPrefix("/sprites/", http.FileServerFS(sp))

	mux.Handle("GET /", noCache(files))
	mux.Handle("GET /sprites/", spriteFiles)
	mux.HandleFunc("GET /mesh", agg.Hub.ServeJSON)
	mux.Handle("GET /mesh/events", agg.Hub)
	proxy := talkProxy(agg, talkLocal, tokenPath)
	mux.HandleFunc("GET /mesh/talk/{machine}/{rest...}", proxy)
	mux.HandleFunc("POST /mesh/talk/{machine}/{rest...}", proxy)
	deco := newDecoStore(tokenPath)
	mux.HandleFunc("GET /deco", deco.get)
	mux.HandleFunc("PUT /deco", deco.put)
}

func noCache(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:")
		h.ServeHTTP(w, r)
	})
}
