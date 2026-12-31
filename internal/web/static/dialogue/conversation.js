'use strict';
// How a transcript is shown. Same rendering as the talk panel of the office
// (app.js), which keeps its own copy.
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
// ─── conversation, written for a human ─────────────────────────────────
// The transcript is a flat list (prompt, text, tool call, tool result…).
// It is shown as turns: your message, then what the Claude did, step by
// step in plain words (a description, a status, the raw command and its
// output folded away), then its answer.
const baseName = (p) => String(p || '').replace(/\/+$/, '').split('/').pop() || String(p || '');
const dirName = (p) => { const s = String(p || ''); const i = s.lastIndexOf('/'); return i > 0 ? s.slice(0, i).replace(/^\/home\/[^/]+/, '~') : ''; };
const hostOf = (u) => { try { return new URL(u).host; } catch (_) { return String(u || ''); } };
const firstLine = (s, n = 110) => { const l = String(s || '').trim().split('\n')[0]; return l.length > n ? l.slice(0, n - 1) + '…' : l; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function inDuration(s) {
  if (!(s > 0)) return '';
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 360) / 10} h`;
}
// Works on escaped text.
function table(src) {
  const rows = src.trim().split('\n').map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
  if (rows.length < 2 || !rows[1].every((c) => /^:?-+:?$/.test(c))) return src;
  const tr = (r, t) => `<tr>${r.map((c) => `<${t}>${c}</${t}>`).join('')}</tr>`;
  return `<table>${tr(rows[0], 'th')}${rows.slice(2).map((r) => tr(r, 'td')).join('')}</table>`;
}
// What an edit replaces. Long ones arrive cut (…).
function diffHtml(i) {
  const was = i.old_string, now = i.new_string ?? i.content ?? i.new_source;
  if (was == null && now == null) return '';
  const a = was ? was.split('\n') : [], b = now ? now.split('\n') : [];
  let h = 0, t = 0;
  while (h < a.length && h < b.length && a[h] === b[h]) h++;
  while (t < a.length - h && t < b.length - h && a[a.length - 1 - t] === b[b.length - 1 - t]) t++;
  const row = (c, m) => (l) => `<div class="${c}">${m} ${esc(l)}</div>`;
  return `<pre class="diff">${[...a.slice(0, h).map(row('', ' ')), ...a.slice(h, a.length - t).map(row('del', '-')), ...b.slice(h, b.length - t).map(row('add', '+')), ...a.slice(a.length - t).map(row('', ' '))].join('')}</pre>`;
}
// Tiny, safe markdown: code blocks, `code`, **bold**, headings, bullets.
function miniMd(src) {
  return String(src || '').split(/```[^\n]*\n?/).map((part, i) => {
    if (i % 2) return `<pre class="code">${esc(part.replace(/\n$/, ''))}</pre>`;
    return esc(part)
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/^#{1,6} +(.+)$/gm, '<b class="h">$1</b>')
      .replace(/^(\s*)[-*] +/gm, '$1• ')
      .replace(/^(?:-{3,}|\*{3,})$/gm, '<hr>')
      .replace(/(^|[\s(])\*([^*\s][^*\n]*)\*(?=[\s).,;:!?]|$)/gm, '$1<i>$2</i>')
      .replace(/((?:^\|.*\|[ \t]*(?:\n|$)){2,})/gm, table)
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)<]+)\)|https?:\/\/(?:(?!&(?:quot|#39|gt|lt);)[^\s<])+/g, (u, label, to) => {
        if (to) return `<a href="${to}" target="_blank" rel="noopener noreferrer">${label}</a>`;
        const end = (u.match(/[.,;:!?)]+$/) || [''])[0], url = end ? u.slice(0, -end.length) : u; return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${end}`; })
      .replace(/^\n+|\n+$/g, '');
  }).join('');
}
// A Bash command without a description, said in words from its first
// program ("cd x && " skipped): "Lit app.js", "Git : commit", "Lance build.sh"…
function explainCmd(cmd) {
  // Heredoc bodies are data, not commands.
  const flat = String(cmd || '').replace(/(<<-?\s*['"]?(\w+)['"]?[^\n]*)\n[^]*?\n\s*\2(?=\s|$)/g, '$1');
  const parts = flat.split(/\s*(?:&&|\|\||;|\n)\s*/).map((p) => p.trim()).filter((p) => p && !/^(cd|export|set|source|\.)\s/.test(p) && !/^[A-Z_]+=\S*$/.test(p));
  if (!parts.length) return firstLine(cmd, 80);
  const p = parts[0].replace(/^(sudo|env|time|nohup)\s+/, '').replace(/^([A-Z_]+=\S+\s+)+/, '');
  const out = p.match(/[^2&]>>?\s*([^\s|&;<>]+)/);
  // Words of the first program only: no pipe, no redirections, no flags.
  const w = p.split('|')[0].replace(/\d?>>?&?\s*\S+|<<-?\s*\S+|<\s*\S+/g, ' ').trim().split(/\s+/);
  const prog = baseName(w[0]), args = w.slice(1).join(' ').replace(/(^|\s)-C\s+\S+/g, ' ').split(/\s+/).filter(Boolean).filter((a) => !a.startsWith('-')).map((a) => a.replace(/^['"]|['"]$/g, ''));
  const file = args.length ? baseName(args[args.length - 1]) : '';
  const others = parts.slice(1).filter((x) => !/^(echo|printf|sleep|true|done|fi|then|do)\b/.test(x)).length;
  const say = (s) => s + (others ? ', etc.' : '');
  if (/^(for|while|until|if|case)$/.test(prog)) return say('Run a small shell loop');
  switch (prog) {
    case 'ls': case 'tree': return say(`Look inside ${file || 'this folder'}`);
    case 'cat': return say(out && /<</.test(p) ? `Write ${baseName(out[1])}` : `Read ${file || 'a file'}`);
    case 'head': case 'tail': case 'less': case 'more': case 'wc': return say(`Read ${file || 'a file'}`);
    case 'sed': return say(/\s-i/.test(p) ? `Edit ${file}` : `Read part of ${file || 'a file'}`);
    case 'grep': case 'rg': case 'ag': return say('Search in files');
    case 'find': case 'fd': case 'locate': return say('Search for files');
    case 'git': return say(`Git: ${({ status: 'check the status', diff: 'look at the changes', log: 'read the history', show: 'look at a commit', add: 'stage files', commit: 'make a commit', push: 'push commits', pull: 'fetch commits', fetch: 'fetch commits', checkout: 'switch branch', switch: 'switch branch', branch: 'manage branches', stash: 'stash changes', rebase: 'rebase', merge: 'fusionne', clone: 'clone a repository', reset: 'undo changes' })[args[0]] || args[0] || ''}`);
    case 'gh': return say(`GitHub: ${args.slice(0, 2).join(' ')}`);
    case 'npm': case 'pnpm': case 'yarn': case 'bun': return say(args[0] === 'install' || args[0] === 'i' || !args.length ? 'Install dependencies' : /^(test|t)$/.test(args[0]) ? 'Run the tests' : `Run ${prog} ${args.slice(0, 2).join(' ')}`);
    case 'go': case 'cargo': return say(args[0] === 'test' ? 'Run the tests' : args[0] === 'build' ? 'Build the project' : args[0] === 'run' ? 'Run the program' : `${prog} ${args[0] || ''}`);
    case 'make': return say(`Run make ${args[0] || ''}`.trim());
    case 'pytest': return say('Run the tests');
    case 'python': case 'python3': case 'node': case 'bash': case 'sh': case 'deno': return say(/\s-c\s|\s-e\s|<</.test(p) ? `Run a small script ${prog === 'node' ? 'JS' : prog.startsWith('python') ? 'Python' : 'shell'}` : `Run ${file || prog}`);
    case 'curl': case 'wget': case 'http': { const u = p.match(/https?:\/\/[^\s'"]+/); return say(`Query ${u ? hostOf(u[0]) : 'a server'}`); }
    case 'ssh': return say(`Connect to ${args[0] || 'a machine'}`);
    case 'scp': case 'rsync': return say('Copy files to another machine');
    case 'mkdir': return say(`Create folder ${file}`);
    case 'cp': return say(`Copy ${args[0] ? baseName(args[0]) : 'files'}`);
    case 'mv': return say(`Move ${args[0] ? baseName(args[0]) : 'files'}`);
    case 'rm': return say(`Delete ${file || 'files'}`);
    case 'touch': return say(`Create ${file}`);
    case 'chmod': case 'chown': return say(`Change permissions of ${file}`);
    case 'echo': case 'printf': return say(out ? `Write to ${baseName(out[1])}` : 'Print a message');
    case 'systemctl': case 'journalctl': case 'service': return say(prog === 'journalctl' ? 'Read the system logs' : `Service ${args[args.length - 1] || ''} : ${args[0] || ''}`);
    case 'docker': case 'podman': return say(`Docker: ${args.slice(0, 2).join(' ')}`);
    case 'tmux': return say('Drive tmux');
    case 'kill': case 'pkill': case 'killall': return say('Stop a process');
    case 'ps': case 'pgrep': case 'top': case 'htop': return say('Look at processes');
    case 'df': case 'du': case 'free': return say('Check disk / memory space');
    case 'sleep': return say('Wait a bit');
    case 'which': case 'type': case 'command': return say(`Check that ${file} is installed`);
    case 'diff': return say('Compare files');
    case 'tar': case 'unzip': case 'zip': case 'gzip': return say('Pack or unpack an archive');
    case 'install': return say(`Install ${file}`);
    case 'jq': return say('Read JSON');
    case 'apt': case 'apt-get': case 'pacman': case 'brew': case 'dnf': case 'pip': case 'pip3': return say(`Install packages (${prog})`);
  }
  return say(`Run ${prog}`);
}
// Older daemons send "!" shell commands as raw user text.
function normalizeMsgs(msgs) {
  const out = [];
  for (const m of msgs) {
    const t = m.role === 'user' ? (m.text || '') : '';
    if (t.startsWith('<bash-input>')) out.push({ ...m, role: 'shell', text: t.replace(/<\/?bash-input>/g, '') });
    else if (/^<bash-std(out|err)>/.test(t)) {
      const o = (t.match(/<bash-stdout>([^]*?)<\/bash-stdout>/) || [])[1] || '', e = (t.match(/<bash-stderr>([^]*?)<\/bash-stderr>/) || [])[1] || '';
      out.push({ ...m, role: 'result', ref: 'shell', text: (o.trim() + '\n' + e.trim()).trim(), error: !!e.trim() });
    } else if (t.startsWith('This session is being continued from a previous conversation')) out.push({ ...m, role: 'compact' });
    else out.push(m);
  }
  return out;
}
// What a tool call does, in words: { icon, title, detail (raw, monospace), kind }.
// kind: read | edit | cmd | web | agent | plan | other (for the group summary).
function describeTool(m) {
  const n = m.tool || '', i = m.input || {}, raw = m.text || '';
  const file = i.file_path || i.notebook_path || (/^(Read|Edit|Write|MultiEdit|NotebookEdit)$/.test(n) ? raw : '');
  switch (n) {
    case 'Bash': {
      const cmd = i.command || raw;
      return { icon: '⌨️', title: i.description || explainCmd(cmd), detail: cmd, kind: 'cmd', bg: !!i.run_in_background };
    }
    case 'Read': {
      const range = i.offset ? ` · lines ${i.offset}–${i.offset + (i.limit || 0)}` : '';
      return { icon: '📖', title: `Read ${baseName(file)}${range}`, where: dirName(file), kind: 'read' };
    }
    case 'Edit': {
      const d = i.new_string_lines != null ? ` (${i.old_string_lines} → ${i.new_string_lines} line${i.new_string_lines > 1 ? 's' : ''})` : '';
      return { icon: '✏️', title: `Edit ${baseName(file)}${d}`, where: dirName(file), kind: 'edit' };
    }
    case 'MultiEdit': return { icon: '✏️', title: `Edit ${baseName(file)}${i.edits ? ` (${plural(i.edits, 'edit', 'edits')})` : ''}`, where: dirName(file), kind: 'edit' };
    case 'Write': return { icon: '📝', title: `Write ${baseName(file)}${i.content_lines ? ` (${i.content_lines} lines)` : ''}`, where: dirName(file), kind: 'edit' };
    case 'NotebookEdit': return { icon: '📓', title: `Edit notebook ${baseName(file)}`, where: dirName(file), kind: 'edit' };
    case 'Grep': return { icon: '🔎', title: `Search “${i.pattern || raw}”${i.path ? ' in ' + baseName(i.path) : ''}${i.glob ? ' (' + i.glob + ')' : ''}`, kind: 'read' };
    case 'Glob': return { icon: '🗂️', title: `Find files ${i.pattern || raw}${i.path ? ' in ' + baseName(i.path) : ''}`, kind: 'read' };
    case 'WebSearch': return { icon: '🌐', title: `Search the web: “${i.query || raw}”`, kind: 'web' };
    case 'WebFetch': return { icon: '🌐', title: `Read page ${hostOf(i.url || raw)}`, detail: i.url || raw, kind: 'web' };
    case 'Agent': case 'Task': return { icon: '🤖', title: `Give a task to a subagent: ${i.description || firstLine(i.prompt || raw, 80)}`, detail: i.prompt, kind: 'agent' };
    case 'TodoWrite': return { icon: '📋', title: 'Update its to-do list', todos: i.todos, kind: 'plan' };
    case 'AskUserQuestion': return { icon: '❓', title: `Asks you a question: ${i.question || ''}`, kind: 'plan' };
    case 'ExitPlanMode': return { icon: '📐', title: 'Suggests a plan to you', detail: i.plan, kind: 'plan' };
    case 'EnterPlanMode': return { icon: '📐', title: 'Plan before acting', kind: 'plan' };
    case 'Skill': return { icon: '🧩', title: `Use the skill “${i.skill || raw}”`, kind: 'other' };
    case 'ScheduleWakeup': return { icon: '⏰', title: `Go back to sleep${i.delaySeconds ? ', wake-up in ' + inDuration(i.delaySeconds) : ''}`, where: i.reason, kind: 'other' };
    case 'ToolSearch': return { icon: '🧰', title: 'Load new tools', kind: 'other' };
    case 'BashOutput': case 'TaskOutput': case 'Monitor': return { icon: '👀', title: 'Watch a background task', kind: 'cmd' };
    case 'KillShell': case 'KillBash': case 'TaskStop': return { icon: '🛑', title: 'Stop a background task', kind: 'cmd' };
    case 'Artifact': return { icon: '🖼️', title: 'Publish a page', kind: 'other' };
    case 'SendMessage': return { icon: '✉️', title: `Write to ${i.to || 'another agent'}`, kind: 'agent' };
  }
  const mcp = n.match(/^mcp__(.+?)__(.+)$/);
  if (mcp) {
    const srv = mcp[1].replace(/^claude_ai_/, '').replace(/_/g, ' '), what = mcp[2].replace(/[_-]+/g, ' ');
    const arg = Object.entries(i).find(([, v]) => typeof v === 'string' && v && v.length < 120);
    return { icon: '🔌', title: `${srv} · ${what}${arg ? ' : ' + arg[1] : ''}`, kind: 'other' };
  }
  return { icon: '⚙️', title: n || 'Tool', detail: raw, kind: 'other' };
}
const KIND_WORDS = { read: ['read', 'reads'], edit: ['edit', 'edits'], cmd: ['command', 'commands'], web: ['web search', 'web searches'], agent: ['subagent', 'subagents'], plan: ['plan', 'plans'], other: ['other', 'others'] };
function groupSummary(steps) {
  const c = {};
  for (const s of steps) c[s.d.kind] = (c[s.d.kind] || 0) + 1;
  const parts = Object.keys(KIND_WORDS).filter((k) => c[k]).map((k) => plural(c[k], ...KIND_WORDS[k]));
  const errs = steps.filter((s) => s.res && s.res.error).length;
  return parts.join(' · ') + (errs ? ` · <span class="bad">${plural(errs, 'failure', 'failures')}</span>` : '');
}
function hhmm(t) { return t ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''; }
function renderStep(s, live) {
  const d = s.d, r = s.res;
  const status = r ? (r.error ? '<span class="st bad" title="failure">✗</span>' : '<span class="st ok" title="fait">✓</span>')
    : live ? '<span class="st run" title="running">⏳</span>' : '<span class="st" title="no result">·</span>';
  const errLine = r && r.error ? `<div class="step-err">${esc(firstLine(r.text, 160))}</div>` : '';
  const todos = d.todos && d.todos.length ? `<ul class="todos">${d.todos.map((x) => `<li class="${esc(x.status)}">${x.status === 'completed' ? '☑' : x.status === 'in_progress' ? '▶' : '☐'} ${esc(x.content)}</li>`).join('')}</ul>` : '';
  const more = [s.diff || '', d.detail ? `<pre class="cmd">${esc(d.detail)}</pre>` : '', r && r.text ? `<pre class="out${r.error ? ' bad' : ''}">${esc(r.text)}</pre>` : ''].join('');
  const head = `${status}<span class="ic">${d.icon}</span><span class="tt">${esc(d.title)}${d.bg ? ' <i>(background)</i>' : ''}${d.where ? ` <span class="where">${esc(d.where)}</span>` : ''}</span>`;
  const body = errLine + todos;
  // The error line and the to-do list stay visible; command and output fold.
  if (!more) return `<div class="step">${head}</div>${body}`;
  return `<details class="step" data-k="${esc(s.id)}"><summary>${head}</summary><div class="step-more">${more}</div></details>${body}`;
}
function renderConversation(msgs, live, who, me = 'You') {
  msgs = normalizeMsgs(msgs);
  const results = new Map();
  for (const m of msgs) if (m.role === 'result' && m.ref) results.set(m.ref, m);
  const out = [], seenPrompts = new Set();
  let group = null, lastT = 0, shellCmd = null;
  const flush = (isLast) => {
    if (!group) return;
    const steps = group, n = steps.length, k = 'g' + steps[0].id;
    const running = isLast && live && steps.some((s) => !s.res);
    const list = steps.map((s, i) => renderStep(s, running && i === n - 1)).join('');
    if (n <= 3 || isLast) out.push(`<div class="steps">${list}</div>`);
    else out.push(`<details class="steps folded" data-k="${esc(k)}"><summary><span class="ic">🛠️</span> ${n} steps — ${groupSummary(steps)} <span class="last">last: ${esc(steps[n - 1].d.title)}</span></summary>${list}</details>`);
    group = null;
  };
  msgs.forEach((m, idx) => {
    const t = m.time ? Date.parse(m.time) : 0;
    if (t && lastT && t - lastT > 15 * 60e3) { flush(false); out.push(`<div class="sep"><span>${hhmm(m.time)}</span></div>`); }
    if (t) lastT = t;
    if (m.role === 'tool') {
      (group ||= []).push({ id: m.id || 'i' + idx, d: describeTool(m), diff: diffHtml(m.input || {}), res: m.id ? results.get(m.id) : (msgs[idx + 1]?.role === 'result' ? msgs[idx + 1] : null) });
      return;
    }
    if (m.role === 'result') {
      if (m.ref === 'shell' && shellCmd) { shellCmd.res = m; out.push(renderStep(shellCmd, false)); shellCmd = null; }
      return; // shown inside its step
    }
    flush(false);
    if (shellCmd) { out.push(renderStep(shellCmd, false)); shellCmd = null; }
    if (m.role === 'shell') { shellCmd = { id: 'sh' + idx, d: { icon: '💲', title: 'You typed in its terminal: ' + firstLine(m.text, 90), detail: m.text, kind: 'cmd' } }; return; }
    if (m.role === 'output') { out.push(`<pre class="output${m.error ? ' bad' : ''}">${esc(m.text)}</pre>`); return; }
    if (m.role === 'compact') { out.push(`<details class="compact"><summary>🗜️ Conversation summarized to free memory</summary><div class="md">${miniMd(m.text)}</div></details>`); return; }
    if (m.role === 'out') { out.push(m.html); return; }
    if (m.role === 'user') {
      const txt = m.text || '';
      if (txt === '⏹ interrupted') { out.push('<div class="sep stop"><span>⏹ interrupted</span></div>'); return; }
      const again = seenPrompts.has(txt); seenPrompts.add(txt);
      if (again && txt.length > 60) { out.push(`<div class="msg user again" title="${hhmm(m.time)}">⟳ ${esc(firstLine(txt, 60))} <span class="where">(same prompt, sent again)</span></div>`); return; }
      const long = txt.length > 400;
      out.push(`<div class="msg user"><div class="who">${esc(me)} · ${hhmm(m.time)}</div>${long ? `<details><summary>${esc(firstLine(txt, 140))}</summary><div class="md">${miniMd(txt)}</div></details>` : `<div class="md">${miniMd(txt)}</div>`}</div>`);
      return;
    }
    if (m.role === 'assistant') out.push(`<div class="msg assistant"><div class="who">${esc(who)} · ${hhmm(m.time)}</div><div class="md">${miniMd(m.text)}</div></div>`);
  });
  if (shellCmd) out.push(renderStep(shellCmd, false));
  flush(true);
  return out.join('');
}
