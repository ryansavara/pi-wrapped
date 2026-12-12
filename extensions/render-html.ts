/**
 * HTML artifact + share card renderers for Pi Wrapped.
 *
 * Pure templating: the extension prepares HtmlView data with preformatted
 * strings and raw bar values, this module turns it into self-contained pages.
 */

export interface HtmlTick {
	value: number;
	decimals: number;
	prefix?: string;
	suffix?: string;
}

export interface HtmlStat {
	label: string;
	value: string;
	note: string;
	tick?: HtmlTick;
}

export interface HtmlBadge {
	name: string;
	detail: string;
}

export interface HtmlFact {
	label: string;
	value: string;
	note: string;
}

export interface HtmlRankItem {
	name: string;
	value: number;
	display: string;
	cells?: string[];
	full?: string;
}

export interface HtmlRankGroup {
	title: string;
	headers?: string[];
	items: HtmlRankItem[];
}

export interface HtmlRankRow {
	title: string;
	groups: HtmlRankGroup[];
	facts?: HtmlFact[];
}

export interface HtmlMonth {
	label: string;
	prompts: number;
	sessions: number;
	tokens: number;
	cost: number;
}

export interface HtmlCompare {
	label: string;
	value: string;
	delta: string;
}

export interface HtmlArchetype {
	name: string;
	tagline: string;
	blurb: string;
}

export interface HtmlView {
	year: number;
	kicker: string;
	headlineStat: { value: string; label: string; note: string; tick?: HtmlTick };
	standfirst: string;
	meta: string;
	emptyText: string | null;
	archetype: HtmlArchetype;
	stats: HtmlStat[];
	awards: HtmlAward[];
	badges: HtmlBadge[];
	highlights: HtmlFact[];
	rankRows: HtmlRankRow[];
	months: HtmlMonth[];
	days: Array<{ day: string; prompts: number }>;
	hourHistogram: number[];
	peakHour: number | null;
	weekdays: HtmlRankItem[];
	busiestWeekday: string | null;
	thinking: HtmlRankItem[];
	compare: HtmlCompare[] | null;
}

export interface HtmlAward {
	label: string;
	value: string;
	detail: string;
}

const PI_LOGO = `<svg class="pi-logo" viewBox="0 0 800 800" role="img" aria-label="Pi">
  <path fill="#F09082" d="M165.29 165.29H517.36V400H400V282.65H165.29Z"></path>
  <path fill="#4D9ABF" d="M165.29 282.65H282.65V400H400V517.36H282.65V634.72H165.29Z"></path>
  <path fill="#F1BE58" d="M517.36 400H634.72V634.72H517.36Z"></path>
</svg>`;

function esc(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function rankList(items: HtmlRankItem[], limit = 5, empty = "No data recorded."): string {
	if (items.length === 0) return `<p class="empty">${esc(empty)}</p>`;
	const sliced = items.slice(0, limit);
	const max = Math.max(...sliced.map((item) => item.value), 1);
	return `<ol class="rank">${sliced
		.map(
			(item, index) => `<li>
        <span class="rank-num">${String(index + 1).padStart(2, "0")}</span>
        <span class="rank-name" title="${esc(item.full ?? item.name)}">${esc(item.name)}</span>
        <span class="rank-track"><span class="rank-bar" style="width:${Math.max(2, (item.value / max) * 100).toFixed(1)}%"></span></span>
        <span class="rank-value" title="${esc(item.display)}">${esc(item.display)}</span>
      </li>`,
		)
		.join("")}</ol>`;
}

function detailTable(group: HtmlRankGroup): string {
	if (group.items.length <= 5) return "";
	const headers = group.headers ?? [group.title, "Count"];
	const head = headers.map((header) => `<th>${esc(header)}</th>`).join("");
	const rows = group.items
		.map((item) => {
			const cells = item.cells ?? [item.display];
			return `<tr><td class="cell-name" title="${esc(item.full ?? item.name)}">${esc(item.full ?? item.name)}</td>${cells
				.map((cell) => `<td>${esc(cell)}</td>`)
				.join("")}</tr>`;
		})
		.join("");
	return `<details class="more">
        <summary>Show all ${group.items.length}</summary>
        <div class="table-wrap">
          <table>
            <thead><tr>${head}</tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </details>`;
}

function sectionHeading(index: string, title: string, note?: string): string {
	return `<div class="section-head">
        <span class="section-index">${esc(index)}</span>
        <h2>${esc(title)}</h2>
        ${note ? `<span class="section-note">${esc(note)}</span>` : ""}
      </div>`;
}

function sectionStart(index: string, title: string, note?: string): string {
	return `<section class="section" style="--s:${Number(index)}">${sectionHeading(index, title, note)}`;
}

function tickAttrs(tick: HtmlTick | undefined): string {
	if (!tick) return "";
	const { value, decimals, prefix = "", suffix = "" } = tick;
	return ` data-tick-value="${value}" data-tick-decimals="${decimals}" data-tick-prefix="${esc(prefix)}" data-tick-suffix="${esc(suffix)}"`;
}

function factsGrid(facts: HtmlFact[]): string {
	if (facts.length === 0) return "";
	return `<dl class="facts">${facts
		.map(
			(fact) => `<div>
        <dt>${esc(fact.label)}</dt>
        <dd>${esc(fact.value)}</dd>
        <span>${esc(fact.note)}</span>
      </div>`,
		)
		.join("")}</dl>`;
}

function calendars(days: Array<{ day: string; prompts: number }>, year: number): {
	cells: string;
	months: string;
	columns: number;
} {
	const counts = new Map(days.map((entry) => [entry.day, entry.prompts]));
	const max = Math.max(...counts.values(), 1);
	const key = (date: Date): string =>
		`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
	const start = new Date(year, 0, 1);
	start.setDate(start.getDate() - start.getDay());
	const end = new Date(year, 11, 31);
	const cells: string[] = [];
	const weekMonths: number[] = [];
	let week = 0;
	let day = 0;
	for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
		const inYear = cursor.getFullYear() === year;
		const count = inYear ? counts.get(key(cursor)) ?? 0 : 0;
		const level = count === 0 ? 0 : count / max <= 0.25 ? 1 : count / max <= 0.5 ? 2 : count / max <= 0.75 ? 3 : 4;
		const title = inYear
			? `${cursor.toLocaleDateString("en-US", { month: "short", day: "numeric" })}: ${count} prompt${count === 1 ? "" : "s"}`
			: "";
		cells.push(
			`<span class="cal-cell l${level}${inYear ? "" : " out"}"${title ? ` title="${esc(title)}"` : ""}></span>`,
		);
		if (cursor.getDay() === 0) {
			weekMonths[week] = inYear ? cursor.getMonth() : -1;
			week += 1;
		}
		day += 1;
	}
	while (day % 7 !== 0) {
		cells.push(`<span class="cal-cell out"></span>`);
		day += 1;
	}
	const columns = Math.ceil(day / 7);
	const labels: string[] = [];
	let last = -1;
	for (let index = 0; index < columns; index += 1) {
		const month = weekMonths[index];
		if (month === undefined || month < 0 || month === last) continue;
		last = month;
		labels.push(
			`<span style="grid-column:${index + 1}">${esc(new Date(year, month, 1).toLocaleDateString("en-US", { month: "short" }))}</span>`,
		);
	}
	return { cells: cells.join(""), months: labels.join(""), columns };
}

function hourChart(view: HtmlView): string {
	const max = Math.max(...view.hourHistogram, 1);
	return view.hourHistogram
		.map((value, hour) => {
			const peak = view.peakHour === hour;
			const label = hour % 6 === 0 ? String(hour) : hour === 23 ? "23" : "";
			return `<div class="hour${peak ? " peak" : ""}" title="${hour}:00 — ${value} prompts">
          <span class="hour-bar" style="--i:${hour}; height:${Math.max(2, (value / max) * 100).toFixed(1)}%"></span>
          <span class="hour-label">${label}</span>
        </div>`;
		})
		.join("");
}

function monthsChart(months: HtmlMonth[]): string {
	if (months.length === 0) return `<p class="empty">No monthly data.</p>`;
	const max = Math.max(...months.map((month) => month.prompts), 1);
	return `<div class="months" role="img" aria-label="Prompts per month">${months
		.map(
			(month, index) => `<div class="month" title="${esc(month.label)}: ${month.prompts} prompts, ${month.sessions} sessions">
        <span class="month-bar" style="--i:${index}; height:${month.prompts === 0 ? 0 : Math.max(3, (month.prompts / max) * 100).toFixed(1)}%"></span>
        <span class="month-label">${esc(month.label.slice(0, 3))}</span>
      </div>`,
		)
		.join("")}</div>`;
}

function shareMeta(view: HtmlView): string {
	return `${esc(view.kicker)} · ${esc(String(view.year))}`;
}

export function renderHtml(view: HtmlView): string {
	const title = `Pi Wrapped ${view.year}`;
	let sectionNumber = 0;
	const nextIndex = (): string => String(++sectionNumber).padStart(2, "0");
	const calendar = calendars(view.days, view.year);
	const rankRows = view.rankRows.filter((row) => row.groups.length > 0);
	const tallyFillers = (4 - (view.stats.length % 4)) % 4;

	const body = view.emptyText
		? `<p class="empty-state">${esc(view.emptyText)}</p>`
		: `<section class="tally" aria-label="Headline numbers">
      ${view.stats
				.map(
					(stat) => `<div class="tally-item">
          <span class="tally-value"${tickAttrs(stat.tick)}>${esc(stat.value)}</span>
          <span class="tally-label">${esc(stat.label)}</span>
          <span class="tally-note">${esc(stat.note)}</span>
        </div>`,
				)
				.join("")}${Array.from({ length: tallyFillers }, () => `<div class="tally-item filler"></div>`).join("")}
    </section>

    ${sectionStart(nextIndex(), "The awards")}
      <ol class="awards">
        ${view.awards
					.map(
						(award, index) => `<li>
          <span class="award-index">${String(index + 1).padStart(2, "0")}</span>
          <div class="award-body">
            <div class="award-label">${esc(award.label)}</div>
            <div class="award-value">${esc(award.value)}</div>
            <div class="award-detail">${esc(award.detail)}</div>
          </div>
        </li>`,
					)
					.join("")}
      </ol>
    </section>

    ${rankRows
			.map((row) => {
				const index = nextIndex();
				const columns = row.groups.length >= 3 ? "three" : "two";
				return `${sectionStart(index, row.title)}
      ${row.facts ? factsGrid(row.facts) : ""}
      <div class="columns ${columns}">
        ${row.groups
					.map(
						(group) => `<div class="col">
          <h3 class="subhead">${esc(group.title)}</h3>
          ${rankList(group.items)}
          ${detailTable(group)}
        </div>`,
					)
					.join("")}
      </div>
    </section>`;
			})
			.join("\n")}

    ${
			view.badges.length > 0
				? `${sectionStart(nextIndex(), "Badges", `${view.badges.length} earned`)}
      <ul class="badges">
        ${view.badges
					.map(
						(badge) => `<li><span class="badge-name">${esc(badge.name)}</span><span class="badge-detail">${esc(badge.detail)}</span></li>`,
					)
					.join("")}
      </ul>
    </section>`
				: ""
		}

    ${sectionStart(nextIndex(), "Calendar", "prompts per day, local time")}
      <div class="calendar-wrap">
        <div class="cal-months" style="grid-template-columns:repeat(${calendar.columns}, 12px)">${calendar.months}</div>
        <div class="cal-body">
          <div class="cal-weekdays"><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span></span></div>
          <div class="heatmap" style="grid-template-columns:repeat(${calendar.columns}, 12px)">${calendar.cells}</div>
        </div>
      </div>
      <div class="months-wrap">
        <h3 class="subhead">By month</h3>
        ${monthsChart(view.months)}
      </div>
    </section>

    ${sectionStart(nextIndex(), "When you work", "prompts per hour, local time")}
      <div class="rhythm">
        <div class="hours-wrap">
          <div class="hours" role="img" aria-label="Prompt distribution across the day">${hourChart(view)}</div>
          <p class="caption">${esc(view.peakHour !== null ? `Peak at ${String(view.peakHour).padStart(2, "0")}:00` : "No timing data")}<span>0–23h</span></p>
        </div>
        <div class="weekday">
          <h3 class="subhead">Week rhythm</h3>
          ${rankList(view.weekdays, 7)}
          ${view.busiestWeekday ? `<p class="caption">Busiest on ${esc(view.busiestWeekday)}s</p>` : ""}
        </div>
      </div>
    </section>

    ${
			view.thinking.length > 0
				? `${sectionStart(nextIndex(), "Thinking budget", "recorded reasoning levels")}
      ${rankList(view.thinking, 10)}
    </section>`
				: ""
		}
    ${
			view.compare && view.compare.length > 0
				? `${sectionStart(nextIndex(), "Against last year")}
      <dl class="compare">
        ${view.compare
					.map(
						(item) => `<div>
          <dt>${esc(item.label)}</dt>
          <dd>${esc(item.value)}<span>${esc(item.delta)}</span></dd>
        </div>`,
					)
					.join("")}
      </dl>
    </section>`
				: ""
		}`;

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Cache-Control" content="no-store" />
<meta http-equiv="Pragma" content="no-cache" />
<meta name="description" content="${esc(shareMeta(view))}" />
<title>${esc(title)}</title>
<style>
${PAGE_CSS}
</style>
</head>
<body>
<button class="server-close" id="close-server" type="button" hidden>Close server</button>
<div class="intro" id="intro" role="dialog" aria-label="Pi Wrapped introduction">
  <div class="intro-inner">
    <div class="gift" aria-hidden="true">
      <span class="burst"></span>
      <span class="spark"></span><span class="spark"></span><span class="spark"></span><span class="spark"></span>
      <span class="spark"></span><span class="spark"></span><span class="spark"></span><span class="spark"></span>
      <div class="gift-box">
        <span class="ribbon ribbon-v"></span>
        <span class="ribbon ribbon-h"></span>
      </div>
      <div class="gift-lid">
        <span class="lid-ribbon"></span>
        <span class="gift-bow"><i class="bow-loop bow-left"></i><i class="bow-loop bow-right"></i><i class="bow-knot"></i></span>
      </div>
    </div>
    <p class="intro-kicker">Pi Wrapped</p>
    <p class="intro-year">${esc(String(view.year))}</p>
    <p class="intro-hint">Click or press space to unwrap</p>
  </div>
</div>
<main>
  <header>
    <div class="head-top">
      <p class="kicker"><span class="dot"></span>${esc(view.kicker)}</p>
      ${PI_LOGO}
    </div>
    <div class="year-row">
      <div class="head-main">
        <h1 class="year">${esc(String(view.year))}</h1>
        <div class="archetype-block">
          <p class="archetype">You are <span class="archetype-name">${esc(view.archetype.name)}</span></p>
          <p class="archetype-tagline">${esc(view.archetype.tagline)}</p>
        </div>
        <p class="standfirst">${esc(view.standfirst)}</p>
        <p class="meta">${esc(view.meta)}</p>
      </div>
      <aside class="head-tokens">
        <span class="head-tokens-value"${tickAttrs(view.headlineStat.tick)}>${esc(view.headlineStat.value)}</span>
        <span class="head-tokens-label">${esc(view.headlineStat.label)}</span>
        <span class="head-tokens-note">${esc(view.headlineStat.note)}</span>
      </aside>
    </div>
  </header>

  ${body}

  <footer>
    <p>Session time capped at 12h per session</p>
    <p>Tokens and costs from recorded model usage</p>
  </footer>
</main>
${TICK_SCRIPT}
</body>
</html>`;
}

/** Single-image share card: 1080x1350 (4:5), no scrolling. */
export function renderShareCard(view: HtmlView): string {
	const tools = view.rankRows[0]?.groups[0];
	const projects = view.rankRows[0]?.groups[1];
	const models = view.rankRows[1]?.groups[0];
	const calendar = calendars(view.days, view.year);
	const excluded = view.headlineStat.label.toLowerCase();
	const stats = ["Sessions", "Prompts", "Tokens", "Spend", "Tool calls"]
		.filter((label) => label.toLowerCase() !== excluded)
		.slice(0, 4)
		.map((label) => view.stats.find((stat) => stat.label === label))
		.filter((stat): stat is HtmlStat => stat !== undefined);
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(`Pi Wrapped ${view.year}`)}</title>
<style>
${CARD_CSS}
</style>
</head>
<body class="card-page">
<main class="card">
  <header class="card-head">
    <div class="head-top">
      <p class="kicker"><span class="dot"></span>${esc(view.kicker)}</p>
      ${PI_LOGO}
    </div>
    <div class="year-row">
      <h1 class="year">${esc(String(view.year))}</h1>
      <aside class="head-tokens">
        <span class="head-tokens-value">${esc(view.headlineStat.value)}</span>
        <span class="head-tokens-label">${esc(view.headlineStat.label)}</span>
        <span class="head-tokens-note">${esc(view.headlineStat.note)}</span>
      </aside>
    </div>
    <div class="archetype-block">
      <p class="archetype">You are <span class="archetype-name">${esc(view.archetype.name)}</span></p>
      <p class="archetype-tagline">${esc(view.archetype.tagline)}</p>
    </div>
    <p class="standfirst">${esc(view.standfirst)}</p>
  </header>

  <section class="card-stats">
    ${stats
			.map(
				(stat) => `<div class="card-stat">
        <span class="tally-value">${esc(stat.value)}</span>
        <span class="tally-label">${esc(stat.label)}</span>
      </div>`,
			)
			.join("")}
  </section>

  <section class="card-facts">
    ${factsGrid(view.highlights)}
  </section>

  <section class="card-lists">
    <div>
      <h3 class="subhead">Top tools</h3>
      ${rankList(tools?.items ?? [], 5)}
    </div>
    <div>
      <h3 class="subhead">Models</h3>
      ${rankList(models?.items ?? [], 5)}
    </div>
    <div>
      <h3 class="subhead">Projects</h3>
      ${rankList(projects?.items ?? [], 5)}
    </div>
  </section>

  <section class="card-craft">
    ${factsGrid(view.rankRows.find((row) => row.title === "The craft")?.facts ?? [])}
  </section>

  <section class="card-months">
    <h3 class="subhead">By month</h3>
    ${monthsChart(view.months)}
  </section>

  <section class="card-cal">
    <h3 class="subhead">Calendar</h3>
    <div class="heatmap compact" style="grid-template-columns:repeat(${calendar.columns}, 13px)">${calendar.cells}</div>
    <p class="caption"><span>${esc(view.archetype.blurb)}</span></p>
  </section>

  ${
		view.badges.length > 0
			? `<section class="card-badges">
    <span class="badges-label">Badges</span>
    ${view.badges
			.slice(0, 6)
			.map(
				(badge) =>
					`<span class="chip" title="${esc(`${badge.name} — ${badge.detail}`)}">${esc(badge.name)}</span>`,
			)
			.join("")}
  </section>`
			: ""
	}

  <footer class="card-foot">
    <span>${view.highlights[3] ? esc(`Busiest day: ${view.highlights[3].value} (${view.highlights[3].note})`) : ""}</span>
    <span>${esc(view.meta)}</span>
  </footer>
</main>
${TICK_SCRIPT}
</body>
</html>`;
}

const TICK_SCRIPT = `<script>
(() => {
  const root = document.documentElement;
  const intro = document.getElementById("intro");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const nodes = Array.from(document.querySelectorAll("[data-tick-value]"));
  const format = (node, value) => {
    const decimals = Number(node.dataset.tickDecimals || 0);
    const prefix = node.dataset.tickPrefix || "";
    const suffix = node.dataset.tickSuffix || "";
    const text = value.toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    node.textContent = prefix + text + suffix;
  };
  const target = (node) => Number(node.dataset.tickValue);

  if (document.body.classList.contains("card-page")) {
    const card = document.querySelector(".card");
    if (card) {
      const fitCard = () => {
        const scale = Math.min(1, (window.innerWidth - 16) / 1080, (window.innerHeight - 16) / 1350);
        document.body.style.zoom = String(scale);
      };
      fitCard();
      window.addEventListener("resize", fitCard);
    }
  }

  const closeButton = document.getElementById("close-server");
  if (closeButton && location.protocol.startsWith("http")) {
    closeButton.hidden = false;
    let stopping = false;
    const stopServer = async () => {
      if (stopping) return;
      stopping = true;
      closeButton.disabled = true;
      closeButton.textContent = "Stopping…";
      try {
        await fetch("/shutdown", { method: "POST" });
      } catch {
        // Server may already be gone.
      }
      closeButton.remove();
      const note = document.createElement("div");
      note.className = "server-stopped";
      const title = document.createElement("strong");
      title.textContent = "Server stopped.";
      const countdown = document.createElement("div");
      countdown.className = "server-countdown";
      countdown.textContent = "5";
      const hint = document.createElement("span");
      hint.textContent = "Closing this tab…";
      note.append(title, countdown, hint);
      document.body.appendChild(note);

      let remaining = 5;
      const timer = window.setInterval(() => {
        remaining -= 1;
        countdown.textContent = String(Math.max(0, remaining));
        if (remaining > 0) return;
        window.clearInterval(timer);
        try {
          window.open("", "_self");
        } catch {
          // Ignore; close below is best-effort.
        }
        window.close();
        window.setTimeout(() => {
          hint.textContent = "Auto-close was blocked. Close the tab manually.";
        }, 300);
      }, 1000);
    };
    closeButton.addEventListener("click", stopServer);
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !document.getElementById("intro")) stopServer();
    });
  }
  let ticked = false;
  const tick = () => {
    if (ticked || nodes.length === 0) return;
    ticked = true;
    if (reduceMotion) {
      nodes.forEach((node) => format(node, target(node)));
      return;
    }
    const duration = 1500;
    const start = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 4);
    nodes.forEach((node) => format(node, 0));
    const frame = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = ease(t);
      for (const node of nodes) format(node, target(node) * eased);
      if (t < 1) requestAnimationFrame(frame);
      else nodes.forEach((node) => format(node, target(node)));
    };
    requestAnimationFrame(frame);
  };
  let unwrapping = false;
  const reveal = () => {
    if (unwrapping || root.classList.contains("revealed")) return;
    unwrapping = true;
    intro.classList.add("unwrap");
    const revealDelay = reduceMotion ? 260 : 620;
    window.setTimeout(() => {
      root.classList.add("revealed");
      intro.classList.add("leaving");
      tick();
    }, revealDelay);
    window.setTimeout(() => intro.remove(), revealDelay + 700);
  };

  if (!intro) {
    root.classList.add("revealed");
    tick();
    return;
  }

  root.classList.add("intro-ready");
  intro.addEventListener("click", reveal);
  intro.addEventListener("touchend", reveal);
  window.addEventListener("keydown", (event) => {
    if (root.classList.contains("revealed")) return;
    if (event.key === " " || event.key === "Spacebar" || event.key === "Enter" || event.code === "Space") {
      event.preventDefault();
      reveal();
    }
  });
})();
</script>`;

const BASE_CSS = `
  :root {
    color-scheme: light dark;
    --paper: #f4f1ea;
    --ink: #16150f;
    --muted: #5f5a4d;
    --faint: #6b6658;
    --rule: rgba(22, 21, 15, 0.16);
    --rule-soft: rgba(22, 21, 15, 0.08);
    --accent: #4d9abf;
    --accent-strong: #2f6f8b;
    --accent-ink: #f2fbfd;
    --serif: "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif;
    --sans: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    --mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --paper: #0f0e0b;
      --ink: #ece7da;
      --muted: #a29b8a;
      --faint: #7b7567;
      --rule: rgba(236, 231, 218, 0.18);
      --rule-soft: rgba(236, 231, 218, 0.08);
      --accent: #7cc4e3;
      --accent-strong: #9bd6ea;
      --accent-ink: #06171f;
    }
  }
  * { box-sizing: border-box; }
  .pi-logo { width: 74px; height: 74px; flex: none; display: block; }
  html { background: var(--paper); }
  body {
    margin: 0;
    background: var(--paper);
    color: var(--ink);
    font-family: var(--sans);
    font-size: 18.5px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
  }
  ::selection { background: var(--accent); color: var(--accent-ink); }
  .kicker {
    display: flex; align-items: center; gap: 10px;
    margin: 0 0 26px;
    font-family: var(--mono); font-size: 13px; letter-spacing: 0.16em;
    text-transform: uppercase; color: var(--muted);
  }
  .kicker .dot { width: 7px; height: 7px; background: var(--accent); border-radius: 50%; }
  h1.year {
    margin: 0;
    font-family: var(--serif); font-weight: 400;
    font-size: clamp(88px, 17vw, 200px);
    line-height: 0.82; letter-spacing: -0.045em;
    font-variant-numeric: lining-nums;
  }
  .archetype-block { margin: 26px 0 0; }
  .archetype { margin: 0; font-size: 22px; color: var(--muted); }
  .archetype-name {
    font-family: var(--serif); font-size: 44px; line-height: 1; letter-spacing: -0.02em;
    color: var(--ink);
    text-decoration: underline; text-decoration-color: var(--accent);
    text-decoration-thickness: 3px; text-underline-offset: 8px;
  }
  .archetype-tagline { margin: 14px 0 0; font-family: var(--mono); font-size: 12.5px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--faint); }
  .standfirst { margin: 18px 0 0; max-width: 40ch; font-size: 23px; line-height: 1.45; text-wrap: balance; }
  .meta {
    margin: 16px 0 0;
    font-family: var(--mono); font-size: 13.5px; line-height: 1.75;
    color: var(--faint); text-transform: uppercase; letter-spacing: 0.06em;
    overflow-wrap: anywhere;
  }
  .subhead {
    margin: 0 0 10px; font-family: var(--mono); font-size: 12.5px; font-weight: 500;
    letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted);
  }
  .tally-value {
    display: block; font-family: var(--mono); font-size: 38px; line-height: 1.05;
    letter-spacing: -0.02em; font-variant-numeric: tabular-nums;
  }
  .tally-label {
    display: block; margin-top: 10px;
    font-family: var(--mono); font-size: 12.5px; letter-spacing: 0.14em;
    text-transform: uppercase; color: var(--muted);
  }
  .tally-note { display: block; margin-top: 4px; font-size: 14.5px; color: var(--faint); }
  .caption {
    display: flex; justify-content: space-between; gap: 16px;
    margin: 10px 0 0; font-family: var(--mono); font-size: 12.5px;
    color: var(--faint); text-transform: uppercase; letter-spacing: 0.08em;
  }
  .rank { list-style: none; margin: 0; padding: 0; }
  .rank li {
    display: grid;
    grid-template-columns: 1.9rem minmax(5rem, 17rem) minmax(0, 1fr) 4.2rem;
    align-items: center; gap: 12px; padding: 10px 0;
    border-bottom: 1px solid var(--rule-soft);
  }
  .rank-num { font-family: var(--mono); font-size: 11.5px; color: var(--faint); font-variant-numeric: tabular-nums; }
  .rank-name { font-size: 16.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rank-track { height: 4px; background: var(--rule-soft); }
  .rank-bar { display: block; height: 100%; background: var(--ink); opacity: 0.22; }
  .rank li:first-child .rank-bar { background: var(--accent); opacity: 1; }
  .rank-value { font-family: var(--mono); font-size: 13.5px; color: var(--muted); text-align: right; font-variant-numeric: tabular-nums; }
  .empty, .empty-state {
    font-family: var(--mono); font-size: 15px; color: var(--faint);
    padding: 14px 0; border-bottom: 1px solid var(--rule-soft);
  }
  .empty-state { margin-top: 48px; max-width: 60ch; }
  .facts {
    margin: 0 0 26px; display: grid; gap: 20px;
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .facts dt { font-family: var(--mono); font-size: 11.5px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); }
  .facts dd { margin: 6px 0 0; font-family: var(--mono); font-size: 24px; font-variant-numeric: tabular-nums; }
  .facts span { display: block; margin-top: 3px; font-size: 13.5px; color: var(--faint); }
  .badges { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
  .badges li { display: flex; justify-content: space-between; gap: 14px; align-items: baseline; padding: 10px 0; border-bottom: 1px solid var(--rule-soft); }
  .badge-name { font-weight: 600; font-size: 16.5px; }
  .badge-detail { font-family: var(--mono); font-size: 12.5px; color: var(--faint); text-align: right; }
  .more { margin-top: 6px; }
  .more summary {
    cursor: pointer; font-family: var(--mono); font-size: 11px; letter-spacing: 0.08em;
    text-transform: uppercase; color: var(--accent-strong); padding: 6px 0; list-style: none;
  }
  .more summary::-webkit-details-marker { display: none; }
  .more summary::before { content: "+ "; }
  .more[open] summary::before { content: "− "; }
  .table-wrap { overflow-x: auto; margin-top: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 14.5px; }
  th, td { text-align: left; padding: 7px 10px 7px 0; border-bottom: 1px solid var(--rule-soft); vertical-align: top; }
  th { font-family: var(--mono); font-size: 11.5px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); font-weight: 500; }
  td { font-variant-numeric: tabular-nums; }
  th:not(:first-child), td:not(:first-child) { text-align: right; white-space: nowrap; }
  .cell-name { overflow-wrap: anywhere; }
  .calendar-wrap { margin-bottom: 26px; overflow-x: auto; padding-bottom: 4px; }
  .cal-months, .heatmap { display: grid; grid-auto-flow: column; gap: 3px; width: max-content; }
  .cal-months { grid-template-rows: 14px; margin-left: 28px; }
  .cal-months span { font-family: var(--mono); font-size: 10.5px; color: var(--faint); white-space: nowrap; }
  .cal-body { display: flex; gap: 8px; }
  .cal-weekdays {
    display: grid; grid-template-rows: repeat(7, 12px); gap: 3px;
    font-family: var(--mono); font-size: 10.5px; color: var(--faint); line-height: 12px;
  }
  .heatmap { grid-template-rows: repeat(7, 12px); grid-auto-columns: 12px; }
  .cal-cell { width: 12px; height: 12px; background: var(--rule-soft); }
  .cal-cell.out { background: transparent; }
  .cal-cell.l1 { background: var(--accent); opacity: 0.2; }
  .cal-cell.l2 { background: var(--accent); opacity: 0.42; }
  .cal-cell.l3 { background: var(--accent); opacity: 0.68; }
  .cal-cell.l4 { background: var(--accent); }
  .months { display: flex; align-items: flex-end; gap: 8px; height: 110px; padding-top: 8px; border-bottom: 1px solid var(--rule); }
  .month { flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; }
  .month-bar { width: 100%; max-width: 34px; background: var(--ink); opacity: 0.24; }
  .month:last-child .month-bar, .month:nth-last-child(2) .month-bar { background: var(--accent); opacity: 0.85; }
  .month-label { height: 18px; line-height: 18px; font-family: var(--mono); font-size: 11px; color: var(--faint); }
  .server-close {
    position: fixed; right: 18px; bottom: 18px; z-index: 60;
    font-family: var(--mono); font-size: 10.5px; letter-spacing: 0.1em; text-transform: uppercase;
    color: var(--muted); background: var(--paper); border: 1px solid var(--rule);
    padding: 7px 12px; border-radius: 999px; cursor: pointer;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.08);
  }
  .server-close:hover { color: var(--ink); border-color: var(--ink); }
  .server-stopped {
    position: fixed; inset: 0; z-index: 70; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 10px; padding: 24px;
    background: var(--paper); color: var(--ink); text-align: center;
  }
  .server-stopped strong { font-family: var(--serif); font-weight: 400; font-size: 34px; }
  .server-stopped span { font-family: var(--mono); font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); }
  .server-countdown { font-family: var(--mono); font-size: 36px; line-height: 1; color: var(--accent); font-variant-numeric: tabular-nums; }
  @media print { .server-close { display: none; } }
`;

const PAGE_CSS = `${BASE_CSS}
  main { max-width: 1060px; margin: 0 auto; padding: 64px 28px 96px; }
  .head-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; }
  .head-top .kicker { margin-bottom: 0; }
  .year-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 48px; margin-top: 22px; }
  .head-main { min-width: 0; }
  .head-tokens { text-align: right; padding-top: clamp(110px, 13.5vw, 172px); flex: none; }
  .head-tokens-value { display: block; font-family: var(--mono); font-size: clamp(58px, 7vw, 96px); line-height: 0.95; letter-spacing: -0.04em; color: var(--accent); font-variant-numeric: tabular-nums; }
  .head-tokens-label { display: block; margin-top: 10px; font-family: var(--mono); font-size: 12.5px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); }
  .head-tokens-note { display: block; margin-top: 6px; font-family: var(--mono); font-size: 12.5px; color: var(--faint); }
  .tally {
    display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1px; margin: 34px 0 0;
    border-top: 1px solid var(--rule); border-bottom: 1px solid var(--rule);
    background: var(--rule-soft);
  }
  .tally-item { background: var(--paper); padding: 20px 18px 22px 0; }
  .tally-item + .tally-item { padding-left: 18px; }
  .section { margin-top: 64px; }
  .section-head {
    display: flex; align-items: baseline; gap: 14px;
    padding-top: 12px; border-top: 1px solid var(--rule);
    margin-bottom: 22px;
  }
  .section-index { font-family: var(--mono); font-size: 12.5px; color: var(--accent-strong); font-variant-numeric: tabular-nums; }
  .section-head h2 { margin: 0; font-family: var(--mono); font-size: 13.5px; font-weight: 500; letter-spacing: 0.16em; text-transform: uppercase; }
  .section-note { margin-left: auto; font-family: var(--mono); font-size: 12.5px; color: var(--faint); text-transform: uppercase; letter-spacing: 0.1em; }
  .awards {
    list-style: none; margin: 0; padding: 0;
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 56px;
  }
  .awards li { display: grid; grid-template-columns: 2.2rem minmax(0, 1fr); padding: 15px 0 16px; border-bottom: 1px solid var(--rule-soft); }
  .award-index { font-family: var(--mono); font-size: 11.5px; color: var(--faint); font-variant-numeric: tabular-nums; padding-top: 3px; }
  .award-label { font-family: var(--mono); font-size: 12.5px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); }
  .award-value { margin-top: 6px; font-size: 22px; font-weight: 600; overflow-wrap: anywhere; }
  .award-detail { margin-top: 5px; font-family: var(--mono); font-size: 14px; color: var(--faint); overflow-wrap: anywhere; }
  .columns { display: grid; gap: 40px 56px; }
  .columns.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .columns.three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .rhythm { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 56px; }
  .hours { display: flex; align-items: flex-end; gap: 3px; height: 132px; padding-top: 10px; border-bottom: 1px solid var(--rule); }
  .hour { flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; }
  .hour-bar { width: 100%; min-height: 2px; max-height: calc(100% - 18px); background: var(--ink); opacity: 0.22; }
  .hour.peak .hour-bar { background: var(--accent); opacity: 1; }
  .hour-label { height: 16px; line-height: 16px; font-family: var(--mono); font-size: 11.5px; color: var(--faint); }
  .compare { margin: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 24px; }
  .compare dt { font-family: var(--mono); font-size: 12.5px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); }
  .compare dd { margin: 6px 0 0; font-family: var(--mono); font-size: 26px; font-variant-numeric: tabular-nums; }
  .compare dd span { display: block; margin-top: 2px; font-size: 13.5px; color: var(--faint); }
  footer {
    margin-top: 72px; padding-top: 14px; border-top: 1px solid var(--rule);
    display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px;
    font-family: var(--mono); font-size: 12.5px; line-height: 1.85;
    color: var(--faint); text-transform: uppercase; letter-spacing: 0.06em;
  }
  footer p { margin: 0; overflow-wrap: anywhere; }

  /* Intro overlay: gift unwrap */
  .intro {
    display: none; position: fixed; inset: 0; z-index: 50;
    background: var(--paper); color: var(--ink);
    align-items: center; justify-content: center; text-align: center;
    padding: 32px; cursor: pointer;
  }
  html.intro-ready .intro { display: flex; }
  html.intro-ready:not(.revealed) body { overflow: hidden; }
  html.intro-ready:not(.revealed) main * { animation-play-state: paused !important; }
  .intro-inner { max-width: 620px; }
  .gift {
    position: relative; width: 230px; height: 206px;
    margin: 0 auto 14px;
    animation: gift-float 3.2s ease-in-out infinite;
  }
  .gift::before {
    content: ""; position: absolute; left: 24px; right: 24px; bottom: -14px; height: 16px;
    background: var(--ink); opacity: 0.18; filter: blur(8px); border-radius: 50%;
  }
  .gift-box {
    position: absolute; left: 15px; right: 15px; bottom: 0; height: 132px;
    background: var(--ink); border-radius: 8px;
    box-shadow: inset 0 -10px 0 rgba(0, 0, 0, 0.12);
  }
  .ribbon { position: absolute; background: var(--accent); }
  .ribbon-v { left: 50%; top: 0; bottom: 0; width: 34px; transform: translateX(-50%); }
  .ribbon-h { top: 50%; left: 0; right: 0; height: 34px; transform: translateY(-50%); }
  .gift-lid {
    position: absolute; left: 0; right: 0; top: 34px; height: 56px; z-index: 2;
    background: var(--ink); border-radius: 8px;
    box-shadow: 0 6px 0 rgba(0, 0, 0, 0.12);
  }
  .lid-ribbon { position: absolute; left: 50%; top: 0; bottom: 0; width: 34px; background: var(--accent); transform: translateX(-50%); }
  .gift-bow { position: absolute; left: 50%; top: -56px; width: 104px; height: 62px; transform: translateX(-50%); z-index: 3; }
  .bow-loop { position: absolute; top: 14px; width: 46px; height: 34px; background: var(--accent); border-radius: 65% 65% 45% 45%; }
  .bow-left { left: 2px; transform: rotate(-25deg); }
  .bow-right { right: 2px; transform: rotate(25deg); }
  .bow-knot { position: absolute; left: 50%; top: 20px; width: 22px; height: 24px; background: var(--accent-strong); border-radius: 4px; transform: translateX(-50%); }
  .spark {
    position: absolute; left: 50%; top: 48%; width: 9px; height: 9px;
    background: var(--accent); border-radius: 2px; opacity: 0;
  }
  .burst {
    position: absolute; left: 50%; top: 58%; width: 120px; height: 120px;
    margin: -60px 0 0 -60px; border: 2px solid var(--accent); border-radius: 50%;
    opacity: 0; transform: scale(0.3);
  }
  .intro.unwrap .burst { animation: burst 0.85s ease-out 0.12s forwards; }
  @keyframes burst { 0% { opacity: 0.55; transform: scale(0.3); } 100% { opacity: 0; transform: scale(2.1); } }
  .spark:nth-child(2) { --tx: -120px; --ty: -90px; }
  .spark:nth-child(3) { --tx: 110px; --ty: -100px; }
  .spark:nth-child(4) { --tx: -150px; --ty: 10px; }
  .spark:nth-child(5) { --tx: 150px; --ty: 0px; }
  .spark:nth-child(6) { --tx: -90px; --ty: 70px; }
  .spark:nth-child(7) { --tx: 100px; --ty: 80px; }
  .spark:nth-child(8) { --tx: -40px; --ty: -140px; }
  .spark:nth-child(9) { --tx: 40px; --ty: -145px; }
  .intro-kicker {
    margin: 0 0 14px; font-family: var(--mono); font-size: 12px;
    letter-spacing: 0.3em; text-transform: uppercase; color: var(--muted);
    animation: intro-fade 0.8s ease-out 0.25s both;
  }
  .intro-year {
    margin: 0; font-family: var(--serif); font-weight: 400;
    font-size: clamp(64px, 11vw, 132px); line-height: 0.9; letter-spacing: -0.04em;
    animation: intro-rise 0.9s cubic-bezier(0.2, 0.8, 0.2, 1) 0.35s both;
  }
  .intro-hint {
    margin: 26px 0 0; font-family: var(--mono); font-size: 11.5px;
    letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted);
    animation: intro-hint 2.2s ease-in-out 1.2s infinite;
  }
  .intro.unwrap .gift { animation: gift-shake 0.45s ease-in-out both; }
  .intro.unwrap .gift-lid { animation: lid-fly 0.85s cubic-bezier(0.2, 0.7, 0.25, 1) 0.08s forwards; }
  .intro.unwrap .gift-bow { animation: bow-fly 0.85s cubic-bezier(0.2, 0.7, 0.25, 1) 0.05s forwards; }
  .intro.unwrap .ribbon-v { animation: ribbon-left 0.7s cubic-bezier(0.2, 0.7, 0.25, 1) 0.12s forwards; }
  .intro.unwrap .ribbon-h { animation: ribbon-right 0.7s cubic-bezier(0.2, 0.7, 0.25, 1) 0.12s forwards; }
  .intro.unwrap .gift-box { animation: box-open 0.9s cubic-bezier(0.2, 0.7, 0.25, 1) 0.15s forwards; }
  .intro.unwrap .spark { animation: spark-out 0.9s ease-out forwards; }
  .intro.unwrap .spark:nth-child(3) { animation-delay: 0.22s; }
  .intro.unwrap .spark:nth-child(4) { animation-delay: 0.3s; }
  .intro.unwrap .spark:nth-child(5) { animation-delay: 0.18s; }
  .intro.unwrap .spark:nth-child(6) { animation-delay: 0.34s; }
  .intro.unwrap .spark:nth-child(7) { animation-delay: 0.26s; }
  .intro.unwrap .spark:nth-child(8) { animation-delay: 0.38s; }
  .intro.unwrap .spark:nth-child(9) { animation-delay: 0.2s; }
  .intro.leaving { animation: intro-out 0.55s ease-in forwards; pointer-events: none; }
  .intro.leaving .intro-inner { animation: intro-content-out 0.28s ease-in forwards; }
  @keyframes gift-float { 0%, 100% { transform: translateY(0) rotate(-0.4deg); } 50% { transform: translateY(-8px) rotate(0.4deg); } }
  @keyframes gift-shake {
    0%, 100% { transform: translateX(0); }
    20% { transform: translateX(-6px) rotate(-1deg); }
    40% { transform: translateX(6px) rotate(1deg); }
    60% { transform: translateX(-4px); }
    80% { transform: translateX(4px); }
  }
  @keyframes lid-fly { 0% { transform: none; opacity: 1; } 100% { transform: translateY(-150px) rotate(-18deg); opacity: 0; } }
  @keyframes bow-fly { 0% { transform: translateX(-50%); opacity: 1; } 100% { transform: translate(-50%, -190px) rotate(24deg); opacity: 0; } }
  @keyframes ribbon-left { 0% { transform: translateX(-50%); opacity: 1; } 100% { transform: translateX(-190px) rotate(-14deg); opacity: 0; } }
  @keyframes ribbon-right { 0% { transform: translateY(-50%); opacity: 1; } 100% { transform: translate(200px, -50%) rotate(12deg); opacity: 0; } }
  @keyframes box-open { 0% { transform: scale(1); opacity: 1; } 40% { transform: scale(1.06); opacity: 1; } 100% { transform: scale(1.02); opacity: 0; } }
  @keyframes spark-out {
    0% { opacity: 0; transform: translate(0, 0) scale(0.4) rotate(0deg); }
    20% { opacity: 1; }
    100% { opacity: 0; transform: translate(var(--tx), var(--ty)) scale(1) rotate(45deg); }
  }
  @keyframes intro-rise { from { opacity: 0; transform: translateY(24px); } to { opacity: 1; transform: none; } }
  @keyframes intro-fade { from { opacity: 0; } to { opacity: 1; } }
  @keyframes intro-hint { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
  @keyframes intro-out { to { opacity: 0; } }
  @keyframes intro-content-out { to { opacity: 0; transform: translateY(-8px); } }

  @keyframes enter { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
  @keyframes grow { from { width: 0; } }
  @keyframes rise { from { height: 0; } }
  @media (prefers-reduced-motion: no-preference) {
    .kicker, h1.year, .archetype-block, .standfirst, .meta { animation: enter 0.7s cubic-bezier(0.2, 0.7, 0.2, 1) both; }
    h1.year { animation-delay: 0.05s; }
    .archetype-block { animation-delay: 0.1s; }
    .standfirst { animation-delay: 0.18s; }
    .meta { animation-delay: 0.22s; }
    .tally { animation: enter 0.7s cubic-bezier(0.2, 0.7, 0.2, 1) 0.26s both; }
    .section {
      animation: enter 0.7s cubic-bezier(0.2, 0.7, 0.2, 1) both;
      animation-delay: calc(var(--s, 0) * 70ms + 280ms);
    }
    .rank-bar { animation: grow 0.9s cubic-bezier(0.2, 0.7, 0.2, 1) both; }
    .rank li:nth-child(2) .rank-bar { animation-delay: 0.07s; }
    .rank li:nth-child(3) .rank-bar { animation-delay: 0.14s; }
    .rank li:nth-child(4) .rank-bar { animation-delay: 0.21s; }
    .rank li:nth-child(5) .rank-bar { animation-delay: 0.28s; }
    .hour-bar { animation: rise 0.8s cubic-bezier(0.2, 0.7, 0.2, 1) calc(var(--i, 0) * 18ms + 300ms) both; }
    .month-bar { animation: rise 0.7s cubic-bezier(0.2, 0.7, 0.2, 1) calc(var(--i, 0) * 40ms + 320ms) both; }
  }
  @media (prefers-reduced-motion: reduce) {
    .intro:not(.unwrap) .gift { animation: none !important; }
    .intro:not(.unwrap) .intro-hint { animation: none !important; opacity: 0.6; }
  }
  @media print {
    * { animation: none !important; transition: none !important; }
    .more { display: none; }
  }
  @media (max-width: 860px) {
    .year-row { flex-direction: column; align-items: flex-start; gap: 22px; }
    .head-tokens { text-align: left; padding: 18px 0 0; border-top: 1px solid var(--rule); width: 100%; }
    .pi-logo { width: 64px; height: 64px; }
    .columns.three { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .rhythm { grid-template-columns: 1fr; }
    .tally { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .compare, .facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (max-width: 640px) {
    main { padding: 44px 20px 64px; }
    .awards { grid-template-columns: 1fr; }
    .columns.two, .columns.three { grid-template-columns: 1fr; gap: 32px; }
    .rank li { grid-template-columns: 1.5rem minmax(4rem, 8rem) 1fr 3.4rem; gap: 9px; }
    .tally-item, .tally-item + .tally-item { padding: 16px 14px 18px 0; }
    .tally-item + .tally-item { padding-left: 14px; }
    .tally-value { font-size: 31px; }
    .section { margin-top: 48px; }
    .standfirst { font-size: 21px; }
    .archetype-name { font-size: 30px; }
  }
`;

const CARD_CSS = `${BASE_CSS}
  body { margin: 0; padding: 0; background: var(--paper); }
  .card {
    width: 1080px; height: 1350px; margin: 0 auto; padding: 40px 56px 30px;
    display: flex; flex-direction: column; justify-content: space-between; overflow: hidden;
  }
  .card * { animation: none !important; }
  .card .head-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; }
  .card-head .kicker { margin-bottom: 0; }
  .year-row { display: flex; align-items: flex-end; justify-content: space-between; gap: 32px; margin-top: 4px; }
  .card .year { font-size: 136px; line-height: 0.8; }
  .head-tokens { text-align: right; padding-bottom: 4px; }
  .head-tokens-value { display: block; font-family: var(--mono); font-size: 76px; line-height: 1; letter-spacing: -0.04em; color: var(--accent); font-variant-numeric: tabular-nums; }
  .head-tokens-label { display: block; margin-top: 10px; font-family: var(--mono); font-size: 12.5px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); }
  .head-tokens-note { display: block; margin-top: 6px; font-family: var(--mono); font-size: 12.5px; color: var(--faint); }
  .card .archetype-block { margin: 6px 0 0; }
  .card .archetype { font-size: 18px; }
  .card .archetype-name { font-size: 29px; text-decoration-thickness: 2px; text-underline-offset: 6px; }
  .card .archetype-tagline { margin-top: 7px; }
  .card .standfirst { margin-top: 8px; max-width: 62ch; font-size: 19px; }
  .card-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 1px; margin-top: 10px; background: var(--rule-soft); border-top: 1px solid var(--rule); border-bottom: 1px solid var(--rule); }
  .card-stat { background: var(--paper); padding: 10px 16px 12px 0; }
  .card-stat + .card-stat { padding-left: 16px; }
  .card-stats .tally-value { font-size: 33px; }
  .card-lists { display: grid; grid-template-columns: repeat(3, 1fr); gap: 32px; margin-top: 8px; }
  .card-lists .rank li { grid-template-columns: 1.5rem minmax(0, 1fr) 3.2rem; padding: 5px 0; }
  .card-lists .rank-track { display: none; }
  .card-lists .rank-name { font-size: 14.5px; }
  .card-facts { margin-top: 12px; }
  .card-facts .facts { margin: 0; }
  .card-facts .facts dd { font-size: 23px; }
  .card-craft { margin-top: 12px; }
  .card-craft .facts { margin: 0; }
  .card-craft .facts dd { font-size: 23px; }
  .card-months { margin-top: 10px; }
  .card-months .months { height: 42px; padding-top: 4px; gap: 6px; }
  .card-months .month-label { font-size: 9px; height: 14px; line-height: 14px; }
  .card-cal { margin-top: 0; padding-top: 8px; }
  .heatmap.compact { grid-template-rows: repeat(7, 13px); grid-auto-columns: 13px; gap: 3px; overflow: hidden; }
  .heatmap.compact .cal-cell { width: 13px; height: 13px; }
  .card-badges { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
  .badges-label { font-family: var(--mono); font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); margin-right: 4px; }
  .chip { font-family: var(--mono); font-size: 11.5px; letter-spacing: 0.08em; text-transform: uppercase; border: 1px solid var(--rule); padding: 5px 9px; color: var(--muted); }
  .card-foot { display: flex; justify-content: space-between; gap: 20px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--rule); font-family: var(--mono); font-size: 11.5px; color: var(--faint); text-transform: uppercase; letter-spacing: 0.06em; }
`;
