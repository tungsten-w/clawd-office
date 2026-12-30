// Command server gives the browser tests a private demo on an ephemeral port.
// Closing stdin shuts it down, even if the test process exits unexpectedly.
package main

import (
	"fmt"
	"io"
	"net/http/httptest"
	"os"

	"github.com/tungsten-w/clawd-office/internal/web"
)

func main() {
	s := httptest.NewServer(web.Demo())
	defer s.Close()
	fmt.Println(s.URL)
	io.Copy(io.Discard, os.Stdin)
}
