package web

import (
	"net/http"
	"os"
)

// usageFile serves the token usage that the Noctalia plugin of one machine
// pushes next to the decoration (its office-export script): totals only. Like
// /mesh, it is open to whoever can open the office.
func usageFile(path string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		data, err := os.ReadFile(path)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(data)
	}
}
