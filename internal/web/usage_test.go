package web

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestUsageFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.json")
	get := func() *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		usageFile(path)(w, httptest.NewRequest("GET", "/usage.json", nil))
		return w
	}
	if w := get(); w.Code != 404 {
		t.Errorf("no file yet: %d", w.Code)
	}
	if err := os.WriteFile(path, []byte(`{"version":1}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if w := get(); w.Code != 200 || w.Body.String() != `{"version":1}` {
		t.Errorf("%d %q", w.Code, w.Body)
	}
}
