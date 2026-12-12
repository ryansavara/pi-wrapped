# pi-wrapped

Pi Wrapped — a year-in-review for your Pi usage. It reads the session logs Pi already writes, then reports on the year: most used tool, project, model, command, file, site, skill, subagent, time-of-day habits, tokens, spend, streaks, and assorted curiosities.

No network calls. No telemetry. Just your local `~/.pi/agent/sessions` (or wherever `PI_CODING_AGENT_DIR` points).

## Install

As a Pi package from this directory:

```bash
pi install ./
```

Or load it for a single run:

```bash
pi -e ./extensions/pi-wrapped.ts
```

Or copy/symlink `extensions/pi-wrapped.ts` into `~/.pi/agent/extensions/`.

## Use

```
/wrapped
```

Asks two questions:

1. **How should I show the results?** Serve in browser, Chat transcript (markdown), or Markdown file.
2. **Which year?** Blank = current year. Any 4-digit year is accepted.

You can skip the prompts by passing arguments:

```
/wrapped 2025            # year preset, still asks for format
/wrapped 2025 serve      # serve locally and open the browser
/wrapped 2025 md         # year + format preset
/wrapped serve           # this year, serve
```

Command formats: `serve`, `chat` (render markdown in the transcript), `md`.

The `pi_wrapped` tool also accepts `html`, `card`, and `json` for writing those files.

`serve` starts an in-memory HTTP server on `127.0.0.1` (random port; set `PI_WRAPPED_PORT` to pin one), opens the browser, and notifies the URL. Routes: `/` (report), `/card`, `/data.json`, `/report.md`. The report has a **Close server** button (or press Esc) that stops the server, counts down 5 seconds and tries to close the tab (browsers may block this for externally opened tabs); the card auto-fits the window so it never scrolls. The server is localhost-only, updates on the next `/wrapped serve`, and closes when the Pi session shuts down or reloads. In non-interactive runs it writes `pi-wrapped-<year>.html` instead.

File outputs (via the tool or `md` format):

- `pi-wrapped-<year>.md`
- `pi-wrapped-<year>.html` — full report, expandable drill-down tables for every list (all models, tools, projects, files, patterns, sites, languages, slow tools)
- `pi-wrapped-<year>.card.html` — single 1080×1350 (4:5) share card for Twitter/Reddit, no scrolling
- `pi-wrapped-<year>.json` — every computed stat as plain JSON

The HTML is self-contained: system font stacks, no CDN, no external assets, light and dark via `prefers-color-scheme`. It opens with a full-screen gift that floats, then unwraps — lid flies off, ribbons split, spark burst — when you click or press Space/Enter, and the overlay fades out to reveal the report. A small inline script animates the headline numbers once revealed (1.5 s count-up plus staggered section reveals). Under `prefers-reduced-motion: reduce`, the gift skips its idle float and the report skips the count-up and staggered reveals.

The extension also registers a `pi_wrapped` tool, so you can just ask in plain language:

> show me my Pi wrapped for last year as an HTML page

## What gets measured

Everything below is derived from session JSONL entries, plus the arguments recorded on tool calls.

| Report item | Source |
|---|---|
| Sessions, subagent sessions | `session` headers; files under `.../tasks/` count as subagent sessions |
| Prompts, images, prompt size, slash commands, skills | `message` entries with role `user`; skills parsed from `<skill name="...">` blocks and `/skill:` mentions |
| Assistant replies, model usage, tokens, cost, reasoning tokens, thinking levels | `assistant` messages (`provider`, `model`, `usage`, `thinkingLevel`), plus `usage` entries and compaction/branch summary usage |
| Tools, tool errors | `toolCall` blocks and `toolResult` entries |
| Projects | `cwd` from each session header |
| Shell commands | first token of `bash` / `powershell` tool arguments and `bashExecution` messages |
| Files read / edited | `path` arguments of `read`, `edit`, `write` |
| Search patterns | `pattern` arguments of `grep` and `find` |
| Sites fetched, web searches | `webfetch` URLs and `websearch` queries |
| Subagents | `subagents:record` custom entries and `subagent` tool calls (counted once per run) |
| Compactions, branches, model switches | `compaction`, `branch_summary`, `model_change` entries |
| Night owl index, peak hour, weekday rhythm | timestamps of user prompts, in local time |
| Streaks, active days, busiest day | distinct local days with at least one prompt |
| Average session, time with Pi | session start to last entry, capped at 12 h per session |
| Versus last year | same aggregation for `year - 1` |
| Archetype | weighted, normalised scores over night/early share, streak, session length, tool breadth, edits per prompt, read/search ratio, project spread, model count, session size; highest score wins, fallback The Generalist |
| Badges | thresholds for streaks, prompts, tools, languages, subagents, cache hit rate, error rate, lines added |
| Calendar heatmap, monthly bars | prompt timestamps grouped by local day and month |
| Languages | file extensions of `read` / `edit` / `write` arguments |
| Lines written | `oldText` / `newText` pairs from `edit`, and `content` from `write` |
| Words | whitespace counts in user and assistant text blocks |
| Average first reply | user prompt timestamp to the first assistant message, capped at 5 min per sample |
| Time in tools / slowest tools | assistant tool-call timestamp to matching `toolResult.timestamp`, capped at 10 min |

Year filtering uses the local year of each session's start timestamp.

## Caveats

- Costs are whatever the provider reported in `usage.cost`; free models show `$0.00`, and missing prices show nothing.
- Token totals include cache reads, because that is what `totalTokens` records. The report shows the cache hit rate separately.
- "Time with Pi" is session wall-clock time capped at 12 h per session, not active typing time.
- Tool "errors" include blocked and user-cancelled runs, so destructive-command guards inflate the count.
- "Time in tools" adds per-call wall clock, so parallel tool batches can overlap and inflate it.
- Lines written counts edited hunks, not net diff lines; it is a rough volume signal.
- The share card contains aggregate numbers only (no prompts, no code), but it does show project names. Open the HTML report before sharing if you want to check.
- The chat format is injected as a custom message, so it becomes part of the conversation context. Use `md` or `html` for very large reports.
- Smoothing: numbers reflect the current session too, so they move while you look at them.

## Development

Preview without starting Pi (Node 22.6+; Node 23+ strips types by default):

```bash
node scripts/preview.mjs 2026
```

That prints the markdown report and writes `/tmp/pi-wrapped-2026.{md,html,card.html,json}`.

To try it in this repository only, `.pi/extensions/pi-wrapped.ts` re-exports the extension. Run `/reload` in an open Pi session (or restart Pi) and both `/wrapped` and the `pi_wrapped` tool are available here without a global install.

Layout:

```
extensions/pi-wrapped.ts   extension: session parser, aggregation, renderers, /wrapped command, pi_wrapped tool
.pi/extensions/pi-wrapped.ts  project-local loader for manual testing
scripts/preview.mjs        offline renderer for development
package.json               Pi package manifest
```

The parser is deliberately tolerant: unknown entry types are ignored, malformed lines are skipped, and missing fields degrade to `unknown` instead of failing the report.
