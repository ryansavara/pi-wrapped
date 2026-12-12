# Pi Wrapped

**Pi Wrapped is a year-in-review for the [Pi coding agent](https://pi.dev).** It reads the session logs Pi already writes and turns them into a personal annual report: tools, projects, models, tokens, spend, habits, archetypes, badges, and a shareable 4:5 card.

A year-in-review report for Pi — built for `pi-coding-agent`, entirely local. No network calls, no telemetry, no account.

## Highlights

- **Year in review** — sessions, prompts, tool calls, tool errors, tokens, cache hit rate, spend, reasoning tokens, active days and streaks.
- **What you actually did** — top tools, shell commands, projects, files read and edited, languages, lines written, subagent runs, skills, sites fetched and web searches.
- **Models and cost** — replies, tokens, cost and share per model and provider, plus model-switching frequency.
- **Work habits** — peak hour, weekday rhythm, night-owl index, busiest day, busiest month, longest streak.
- **Personality** — a scored archetype (Night Owl, Delegator, Builder, Explorer, Specialist, …) with a headline stat that explains it.
- **Achievements** — badges for streaks, prompt volume, tool breadth, cache reuse, lines written and more.
- **Local preview server** — `/wrapped serve` opens a report, share card, JSON and markdown over a localhost URL.
- **Share card** — a static 1080×1350 page designed for screenshots on Twitter, Reddit or Slack.
- **Drill-down** — every list in the HTML report expands to show all entries, not just the top five.

## Install

Requires [Pi](https://pi.dev) and `git`.

```bash
pi install git:github.com/<owner>/pi-wrapped

# pin a release
pi install git:github.com/<owner>/pi-wrapped@v0.1.0
```

## Usage

```text
/wrapped
```

The command asks for a format, then a year (blank = current year, any 4-digit year accepted).

Skip the prompts with arguments:

```text
/wrapped 2025            # year preset, still asks for format
/wrapped 2025 serve      # serve locally and open the browser
/wrapped 2025 md         # write pi-wrapped-2025.md
```

| Format | Output |
|---|---|
| `serve` | In-memory localhost server; opens `/` and notifies the URL |
| `chat` | Markdown report in the conversation |
| `md` | `pi-wrapped-<year>.md` in the working directory |

The extension also registers a `pi_wrapped` tool, so you can ask in plain language:

> show me my Pi wrapped for 2025 as an HTML page

The tool also accepts `html`, `card`, `json` and `serve`, and writes `pi-wrapped-<year>.{html,card.html,json}` when asked.

### Preview server

`/wrapped serve` starts an HTTP server on `127.0.0.1` (random port; set `PI_WRAPPED_PORT` to pin one) and opens it in your browser.

| Route | Content |
|---|---|
| `/` | Interactive HTML report |
| `/card` | 1080×1350 share card |
| `/data.json` | All computed stats as JSON |
| `/report.md` | Markdown report |

The report has a **Close server** button (or press `Esc`). It stops the server, counts down five seconds and tries to close the tab; browsers may block auto-close for externally opened tabs. The card scales to fit the window so it never scrolls. The server is localhost-only and shuts down when the Pi session exits or reloads.

## What it measures

Everything is derived from Pi's local JSONL session files plus the arguments recorded on tool calls.

| Area | Metrics |
|---|---|
| Sessions | Main sessions, subagent sessions, prompts, assistant replies, images |
| Tools | Calls and errors per tool, top tools, bash command mix, slowest tools by wall clock |
| Files | Most read and edited files, languages, lines added and removed |
| Projects | Sessions, prompts, tool calls and tokens per working directory |
| Models | Replies, tokens, cost and share per provider/model, model switches |
| Tokens | Input, output, cache reads, cache hit rate, reasoning tokens |
| Timing | Peak hour, weekday rhythm, night-owl share, active days, streaks, busiest day and month |
| Craft | Words written by you vs Pi, average first-reply latency, time spent in tools |
| Delegation | Subagent runs and types, skills, compactions, context summarized |
| Personality | Scored archetype, headline stat, earned badges |

Filtering uses the local year of each session's start timestamp.

## Privacy

- Everything runs on your machine.
- No network calls, telemetry or accounts.
- Reports are generated from local files only.
- The HTML report and share card can include project names, file paths and search patterns. Review before sharing.
- The preview server binds to `127.0.0.1` only.

## Notes and limitations

- Costs come from provider-reported usage; free models show `$0.00`.
- Token totals include cache reads, matching Pi's `totalTokens`.
- Session time is wall-clock time from session start to last entry, capped at 12 hours per session.
- Tool errors include blocked and canceled calls.
- Lines written counts edited hunks, not net diff lines.
- Numbers include the current session and change while you use Pi.

## Development

Node 22.6+ for the standalone renderer (Node 23+ strips TypeScript by default).

```bash
node scripts/preview.mjs 2026
```

Writes `/tmp/pi-wrapped-2026.{md,html,card.html,json}` and prints the markdown.

```text
extensions/pi-wrapped.ts      extension: parser, stats, command, tool, preview server
extensions/render-html.ts     report and share-card renderers
scripts/preview.mjs           offline renderer
.pi/extensions/pi-wrapped.ts  project-local loader for development
```

To test in this repository only, the project loader exposes `/wrapped` and `pi_wrapped` after `/reload`.

## FAQ

**Does it upload anything?**
No. There is no network code in the extension.

**Which years can I wrap?**
Any 4-digit year with session data, via `/wrapped 2025` or the year prompt.

**Why does the server use a random port?**
To avoid conflicts. Set `PI_WRAPPED_PORT` to pin a port, or use the printed URL.

## License

MIT. See [LICENSE](LICENSE).
