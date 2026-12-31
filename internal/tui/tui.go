// Package tui is the Bubble Tea office: one room per machine, one animated
// Clawd head per Claude Code session.
package tui

import (
	"fmt"
	"path/filepath"
	"sort"
	"strings"
	"time"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/charmbracelet/x/ansi"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/client"
	"github.com/tungsten-w/clawd-office/internal/config"
	"github.com/tungsten-w/clawd-office/internal/sprites"
)

// Room is one machine.
type Room struct {
	Key      string // unique: the daemon address, or "local"
	Machine  string // NetBird short name
	IP       string
	Local    bool // scanned in-process instead of through a daemon
	Online   bool
	Seen     bool // received at least one snapshot
	Err      string
	Snapshot claudestate.Snapshot
}

// UpdateMsg carries a daemon update into the program.
type UpdateMsg struct {
	Key    string
	Update client.Update
}

type tickMsg time.Time

type animKey struct{ room, session string }

type animState struct {
	state claudestate.State
	since time.Time
}

// Model is the Bubble Tea model.
type Model struct {
	rooms       []*Room
	cfg         *config.Config
	profile     sprites.Profile
	showOffline bool

	anim   map[animKey]animState
	width  int
	height int
	scroll int
	now    time.Time
}

// New builds the model for the given rooms (order is kept).
func New(rooms []*Room, cfg *config.Config, profile sprites.Profile, showOffline bool) *Model {
	if profile == sprites.ANSI256 {
		// A floor colour that is exact in the 256 palette (grey 235), so
		// sprite backgrounds and Lip Gloss backgrounds round identically.
		floor, floorHex = sprites.RGB{R: 0x26, G: 0x26, B: 0x26}, lipgloss.Color("235")
	}
	return &Model{rooms: rooms, cfg: cfg, profile: profile, showOffline: showOffline,
		anim: map[animKey]animState{}, width: 100, height: 40, now: time.Now()}
}

func tick() tea.Cmd {
	return tea.Tick(80*time.Millisecond, func(t time.Time) tea.Msg { return tickMsg(t) })
}

func (m *Model) Init() tea.Cmd { return tick() }

func (m *Model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.KeyMsg:
		switch msg.String() {
		case "q", "ctrl+c", "esc":
			return m, tea.Quit
		case "j", "down":
			m.scroll++
		case "k", "up":
			if m.scroll > 0 {
				m.scroll--
			}
		case "g", "home":
			m.scroll = 0
		case "o":
			m.showOffline = !m.showOffline
		}
	case tea.WindowSizeMsg:
		m.width, m.height = msg.Width, msg.Height
	case tickMsg:
		m.now = time.Time(msg)
		return m, tick()
	case UpdateMsg:
		m.apply(msg)
	}
	return m, nil
}

func (m *Model) apply(msg UpdateMsg) {
	for _, r := range m.rooms {
		if r.Key != msg.Key {
			continue
		}
		if msg.Update.Err != nil {
			r.Online = false
			r.Err = msg.Update.Err.Error()
			return
		}
		r.Online, r.Seen, r.Err = true, true, ""
		r.Snapshot = msg.Update.Snapshot
		for _, a := range r.Snapshot.Agents {
			k := animKey{r.Key, a.SessionID}
			if cur, ok := m.anim[k]; !ok || cur.state != a.State {
				m.anim[k] = animState{a.State, m.now}
			}
		}
	}
}

// ── palette ────────────────────────────────────────────────────────────

var (
	floor     = sprites.RGB{R: 0x26, G: 0x2a, B: 0x35}
	floorHex  = lipgloss.Color("#262a35")
	wallHex   = lipgloss.Color("#35304a")
	trimHex   = lipgloss.Color("#4a4363")
	borderHex = lipgloss.Color("#6b6f86")
	dimHex    = lipgloss.Color("#8a8fa3")
	textHex   = lipgloss.Color("#e6e6ef")
	glassHex  = lipgloss.Color("#7fb4d6")
	plantHex  = lipgloss.Color("#8cc084")
	woodHex   = lipgloss.Color("#8a5a3c")
)

var stateInfo = map[claudestate.State]struct {
	label, icon string
	color       lipgloss.Color
}{
	claudestate.Working:    {"working", "⚙", "#f0a35e"},
	claudestate.Thinking:   {"thinking", "…", "#c79bd8"},
	claudestate.Delegating: {"delegating", "⇉", "#88c0d0"},
	claudestate.Waiting:    {"needs input", "?", "#ebcb8b"},
	claudestate.Idle:       {"idle", "☕", "#a3be8c"},
	claudestate.Sleeping:   {"asleep", "z", "#6c7488"},
	claudestate.Error:      {"error", "!", "#e06c75"},
}

// StateLabel is the French label for a state (also used by --plain).
func StateLabel(s claudestate.State) string {
	if i, ok := stateInfo[s]; ok {
		return i.label
	}
	return string(s)
}

// ── view ───────────────────────────────────────────────────────────────

const cellW = 25 // 23 sprite columns + 1 column each side

func (m *Model) View() string {
	var lines []string
	agents, online := 0, 0
	var offline []string
	for _, r := range m.rooms {
		if r.Online {
			online++
			agents += len(r.Snapshot.Agents)
		}
		if !r.Online && !m.showOffline {
			offline = append(offline, r.Machine)
			continue
		}
		lines = append(lines, m.room(r)...)
		lines = append(lines, "")
	}
	if online == 0 && !m.showOffline {
		lines = append(lines, lipgloss.NewStyle().Foreground(dimHex).Render("  No daemon reachable for now… (o: show offline machines)"))
	}

	header := lipgloss.NewStyle().Bold(true).Foreground(textHex).Render(" clawd-office") +
		lipgloss.NewStyle().Foreground(dimHex).Render(fmt.Sprintf("  ·  %d machine(s) online  ·  %d agent(s)  ·  %s", online, agents, m.now.Format("15:04:05")))
	header = ansi.Truncate(header, m.width, "…")
	foot := " q quit · ↑↓ scroll · o offline"
	if len(offline) > 0 {
		foot += "  ·  offline: " + strings.Join(offline, ", ")
	}
	footer := lipgloss.NewStyle().Foreground(dimHex).Render(ansi.Truncate(foot, m.width, "…"))

	avail := m.height - 2
	if avail < 1 {
		avail = 1
	}
	if m.scroll > len(lines)-avail {
		m.scroll = max(0, len(lines)-avail)
	}
	end := min(len(lines), m.scroll+avail)
	body := lines[m.scroll:end]
	for len(body) < avail {
		body = append(body, "")
	}
	return header + "\n" + strings.Join(body, "\n") + "\n" + footer
}

func (m *Model) innerWidth() int {
	return max(cellW, m.width-2)
}

func (m *Model) room(r *Room) []string {
	inner := m.innerWidth()
	ml := m.cfg.Machine(r.Machine)
	title := first(ml.Name, r.Machine)
	sub := r.IP
	if r.Local {
		sub = "local"
	}
	if ml.Role != "" {
		sub += " · " + ml.Role
	}
	right := ""
	switch {
	case r.Online:
		right = fmt.Sprintf("%d agent(s)", len(r.Snapshot.Agents))
	case !r.Seen:
		right = "connexion…"
	default:
		right = "offline"
	}
	b := lipgloss.NewStyle().Foreground(borderHex)
	t := " " + lipgloss.NewStyle().Bold(true).Foreground(textHex).Render(title) + lipgloss.NewStyle().Foreground(dimHex).Render(" "+sub) + " "
	rt := " " + lipgloss.NewStyle().Foreground(dimHex).Render(right) + " "
	fill := inner - 1 - ansi.StringWidth(t) - ansi.StringWidth(rt) - 1
	if fill < 0 {
		t = ansi.Truncate(t, inner-ansi.StringWidth(rt)-4, "…")
		fill = inner - 1 - ansi.StringWidth(t) - ansi.StringWidth(rt) - 1
	}
	out := []string{b.Render("╭─") + t + b.Render(strings.Repeat("─", max(0, fill))) + rt + b.Render("─╮")}
	side := b.Render("│")
	wrap := func(s string) string { return side + s + side }

	for _, l := range m.wall(inner, ml.Service) {
		out = append(out, wrap(l))
	}
	if !r.Online {
		msg := "  daemon unreachable"
		if r.Err != "" {
			msg += " — " + r.Err
		}
		out = append(out, wrap(floorLine(ansi.Truncate(lipgloss.NewStyle().Foreground(dimHex).Background(floorHex).Render(msg), inner, "…"), inner)))
	} else if len(r.Snapshot.Agents) == 0 {
		out = append(out, wrap(floorLine(lipgloss.NewStyle().Foreground(dimHex).Background(floorHex).Render("  empty office — no active session"), inner)))
	} else {
		for _, row := range m.agentRows(r, inner) {
			out = append(out, wrap(row))
		}
	}
	out = append(out, b.Render("╰"+strings.Repeat("─", inner)+"╯"))
	return out
}

// wall draws the back wall: windows, a clock, a plant and the service sign.
func (m *Model) wall(w int, service string) []string {
	wall := lipgloss.NewStyle().Background(wallHex)
	glass := lipgloss.NewStyle().Background(wallHex).Foreground(glassHex)
	frame := lipgloss.NewStyle().Background(wallHex).Foreground(trimHex)
	plant := lipgloss.NewStyle().Background(wallHex).Foreground(plantHex)
	wood := lipgloss.NewStyle().Background(wallHex).Foreground(woodHex)
	sign := lipgloss.NewStyle().Background(trimHex).Foreground(textHex).Bold(true)
	clock := lipgloss.NewStyle().Background(wallHex).Foreground(dimHex)

	type item struct {
		x     int
		lines [2]string
	}
	var items []item
	signFrom, signTo := -1, -1
	if service != "" && w > 60 {
		s := " " + ansi.Truncate(service, 18, "…") + " "
		signFrom = w/2 - ansi.StringWidth(s)/2
		signTo = signFrom + ansi.StringWidth(s)
		items = append(items, item{signFrom, [2]string{sign.Render(s), ""}})
	}
	for x := 3; x+8 < w-14; x += 26 {
		if x+8 > signFrom-2 && x < signTo+2 {
			continue // keep the service sign clear
		}
		items = append(items, item{x, [2]string{frame.Render("▐") + glass.Render("▒▒│▒▒") + frame.Render("▌"), frame.Render("▐") + glass.Render("░░│░░") + frame.Render("▌")}})
	}
	if w > 30 {
		items = append(items, item{w - 12, [2]string{clock.Render("◷ " + m.now.Format("15:04")), ""}})
		items = append(items, item{w - 3, [2]string{plant.Render("✿"), wood.Render("▆")}})
	}
	sort.Slice(items, func(i, j int) bool { return items[i].x < items[j].x })

	lines := make([]string, 2)
	for li := range lines {
		var sb strings.Builder
		x := 0
		for _, it := range items {
			s := it.lines[li]
			if s == "" || it.x < x {
				continue
			}
			sb.WriteString(wall.Render(strings.Repeat(" ", it.x-x)))
			sb.WriteString(s)
			x = it.x + ansi.StringWidth(s)
		}
		if x < w {
			sb.WriteString(wall.Render(strings.Repeat(" ", w-x)))
		}
		lines[li] = ansi.Truncate(sb.String(), w, "")
	}
	// Baseboard between wall and floor.
	lines = append(lines, lipgloss.NewStyle().Foreground(trimHex).Background(floorHex).Render(strings.Repeat("▀", w)))
	return lines
}

func floorLine(s string, w int) string {
	pad := w - ansi.StringWidth(s)
	if pad <= 0 {
		return ansi.Truncate(s, w, "")
	}
	return s + lipgloss.NewStyle().Background(floorHex).Render(strings.Repeat(" ", pad))
}

// agentRows lays the agents out in a grid of cells.
func (m *Model) agentRows(r *Room, inner int) []string {
	cols := max(1, inner/cellW)
	agents := r.Snapshot.Agents
	labels := m.labels(r)
	var out []string
	for start := 0; start < len(agents); start += cols {
		end := min(len(agents), start+cols)
		var cells [][]string
		for i := start; i < end; i++ {
			cells = append(cells, m.cell(r, agents[i], labels[i]))
		}
		used := len(cells) * cellW
		lead := (inner - used) / 2
		if len(agents) > cols {
			lead = (inner - cols*cellW) / 2
		}
		leadS := lipgloss.NewStyle().Background(floorHex).Render(strings.Repeat(" ", max(0, lead)))
		for li := range cells[0] {
			var sb strings.Builder
			sb.WriteString(leadS)
			for _, c := range cells {
				sb.WriteString(c[li])
			}
			out = append(out, floorLine(sb.String(), inner))
		}
	}
	return out
}

func (m *Model) labels(r *Room) []config.Label {
	ls := make([]config.Label, len(r.Snapshot.Agents))
	count := map[string]int{}
	for i, a := range r.Snapshot.Agents {
		ls[i] = m.cfg.AgentTyped(r.Machine, a.Cwd, a.Name, a.Project, a.AgentType)
		count[ls[i].Name]++
	}
	// Disambiguate several sessions sharing a project label.
	for i, a := range r.Snapshot.Agents {
		if count[ls[i].Name] > 1 && ls[i].Name != a.Name {
			ls[i].Name += " · " + a.Name
		}
	}
	return ls
}

// cell renders one agent: bubble, sprite, mat, name, role, detail.
func (m *Model) cell(r *Room, a claudestate.Agent, l config.Label) []string {
	info, ok := stateInfo[a.State]
	if !ok {
		info = stateInfo[claudestate.Idle]
	}
	st := m.anim[animKey{r.Key, a.SessionID}]
	key := string(a.State)
	if look := a.Look(); look != "" {
		key = look + "/" + key
	}
	anim := sprites.Get(key)
	frame := anim.FrameAt(m.now.Sub(st.since))

	fl := lipgloss.NewStyle().Background(floorHex)
	center := func(s string, style lipgloss.Style) string {
		s = ansi.Truncate(s, cellW-2, "…")
		w := ansi.StringWidth(s)
		left := (cellW - w) / 2
		return fl.Render(strings.Repeat(" ", left)) + style.Render(s) + fl.Render(strings.Repeat(" ", cellW-w-left))
	}

	badge := lipgloss.NewStyle().Background(floorHex).Foreground(info.color).Bold(true)
	out := []string{center(info.icon+" "+info.label, badge)}
	pad := fl.Render(" ")
	for _, l := range anim.Render(frame, floor, m.profile) {
		out = append(out, pad+l+pad)
	}
	mat := lipgloss.NewStyle().Background(floorHex).Foreground(info.color)
	out = append(out, pad+mat.Render(strings.Repeat("▀", cellW-2))+pad)
	out = append(out, center(l.Name, lipgloss.NewStyle().Background(floorHex).Foreground(textHex).Bold(true)))
	role := l.Role
	if l.Service != "" && l.Service != m.cfg.Machine(r.Machine).Service {
		role += " · " + l.Service
	}
	out = append(out, center(role, lipgloss.NewStyle().Background(floorHex).Foreground(dimHex)))
	out = append(out, center(Detail(a, m.now), lipgloss.NewStyle().Background(floorHex).Foreground(info.color)))
	return out
}

// Detail is the one-line activity summary (tool, file, wait reason, age).
func Detail(a claudestate.Agent, now time.Time) string {
	switch a.State {
	case claudestate.Working, claudestate.Waiting:
		s := a.Tool
		if a.File != "" {
			s += " " + filepath.Base(a.File)
		}
		if a.State == claudestate.Waiting && a.WaitingFor != "" {
			if s != "" {
				s += " · "
			}
			s += a.WaitingFor
		}
		if s == "" {
			s = "…"
		}
		return s
	case claudestate.Delegating:
		return "sous-agents"
	case claudestate.Idle, claudestate.Sleeping:
		if a.Limited { // beside the state, which the badge already gives
			return "se bave dessus"
		}
		if !a.Since.IsZero() {
			return "depuis " + Age(now.Sub(a.Since))
		}
	}
	return ""
}

// Age formats a duration compactly: 12s, 4m, 2h, 3j.
func Age(d time.Duration) string {
	switch {
	case d < time.Minute:
		return fmt.Sprintf("%ds", int(d.Seconds()))
	case d < time.Hour:
		return fmt.Sprintf("%dm", int(d.Minutes()))
	case d < 48*time.Hour:
		return fmt.Sprintf("%dh", int(d.Hours()))
	default:
		return fmt.Sprintf("%dj", int(d.Hours()/24))
	}
}

func first(a, b string) string {
	if a != "" {
		return a
	}
	return b
}
