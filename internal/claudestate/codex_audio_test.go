package claudestate

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCodexAudio(t *testing.T) {
	d := t.TempDir()
	path := filepath.Join(d, "rollout-2026-12-30T13-42-42-01a2c6f9-628e-70b0-9086-d0394e721b2e.jsonl")
	turn := func(model string) string {
		return `{"timestamp":"2026-12-30T12:00:00Z","type":"turn_context","payload":{"model":"` + model + `"}}` + "\n"
	}
	user := func(content string) string {
		return `{"timestamp":"2026-12-30T12:00:00Z","type":"response_item","payload":{"type":"message","role":"user","content":[` + content + `]}}` + "\n"
	}
	hears := func(want, transcript string) {
		t.Helper()
		must(t, os.WriteFile(path, []byte(transcript), 0o600))
		if got := CodexHears(Options{CodexDir: d}, path); got != want {
			t.Errorf("%s, want %s", got, want)
		}
	}
	hears("yes", turn("old")) // no list: Codex will say
	must(t, os.WriteFile(filepath.Join(d, "models_cache.json"), []byte(`{"models":[{"slug":"ears","input_modalities":["text","audio"]},{"slug":"old","input_modalities":["text"]},{"slug":"mystery"}]}`), 0o600))
	hears("no", turn("ears")+turn("old"))
	hears("yes", turn("old")+turn("ears"))
	hears("yes", turn("mystery"))
	hears("yes", "")

	// Long recordings do not hide the conversation.
	sound := user(`{"type":"input_text","text":"<audio name=[Audio #1] path=\"/u/a.webm\">"},{"type":"input_audio","audio_url":"data:audio/webm;base64,` + strings.Repeat("A", 2<<20) + `"},{"type":"input_text","text":"</audio>"},{"type":"input_text","text":"and this"}`)
	must(t, os.WriteFile(path, []byte(user(`{"type":"input_text","text":"first"}`)+sound+user(`{"type":"input_text","text":"look\n`+VoiceAsk+`/c/uploads/0a1b2c3d-voice.webm"}`)), 0o600))
	var got []string
	for _, m := range Conversation(path, 1<<20, 160) {
		got = append(got, m.Text)
	}
	if want := "first|" + VoiceShown + "\nand this|look\n" + VoiceShown; strings.Join(got, "|") != want {
		t.Errorf("%q, want %q", got, want)
	}
}
