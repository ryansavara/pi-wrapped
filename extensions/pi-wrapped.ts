/**
 * pi-wrapped — Pi Wrapped — a year-in-review for your Pi usage.
 *
 * Scans the JSONL session logs Pi writes during normal use and reports on
 * tools, projects, models, tokens, habits and other things you did that year.
 *
 * Usage:
 *   /wrapped             pick format + year interactively
 *   /wrapped 2025        year preset, still asks for format
 *   /wrapped 2025 serve  year + format preset (chat | serve | md)
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Dirent } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";
import { renderHtml as renderHtmlArtifact, renderShareCard } from "./render-html.ts";
import type { HtmlCompare, HtmlFact, HtmlRankItem, HtmlRankRow, HtmlStat, HtmlTick, HtmlView } from "./render-html.ts";

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

type Counter = Map<string, number>;

const MAX_SESSION_MS = 12 * 60 * 60 * 1000; // cap idle sessions when summing "time with pi"
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

function bump(counter: Counter, key: string, amount = 1): void {
	if (!key) return;
	counter.set(key, (counter.get(key) ?? 0) + amount);
}

function topN(counter: Counter, n = 5): Array<{ name: string; count: number }> {
	return [...counter.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, n)
		.map(([name, count]) => ({ name, count }));
}

function fmtInt(n: number): string {
	return Math.round(n).toLocaleString("en-US");
}

function fmtCompact(n: number): string {
	if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B`;
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
	return fmtInt(n);
}

function fmtMoney(n: number): string {
	if (n === 0) return "$0.00";
	if (n < 1) return `$${n.toFixed(2)}`;
	return `$${n.toFixed(2)}`;
}

function times(n: number): string {
	return n === 1 ? "once" : `${fmtInt(n)} times`;
}

function plural(n: number, one: string, many = `${one}s`): string {
	return `${fmtInt(n)} ${n === 1 ? one : many}`;
}

function fmtLatency(ms: number): string {
	if (!Number.isFinite(ms) || ms <= 0) return "0ms";
	if (ms < 1000) return `${Math.round(ms)}ms`;
	if (ms < 60_000) return `${(ms / 1000).toFixed(1).replace(/\.0$/, "")}s`;
	return fmtDuration(ms);
}

function fmtDuration(ms: number): string {
	const hours = ms / 3_600_000;
	if (hours < 1) return `${Math.max(1, Math.round(ms / 60_000))}m`;
	if (hours < 100) return `${hours.toFixed(1).replace(/\.0$/, "")}h`;
	return `${fmtInt(hours)}h`;
}

function pct(part: number, whole: number): string {
	if (whole <= 0) return "0%";
	const value = (part / whole) * 100;
	return `${value >= 10 ? Math.round(value) : value.toFixed(1)}%`;
}

function hourLabel(hour: number): string {
	const suffix = hour < 12 ? "am" : "pm";
	const display = hour % 12 === 0 ? 12 : hour % 12;
	return `${display}${suffix}`;
}

function localDayKey(ms: number): string {
	const d = new Date(ms);
	const month = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${d.getFullYear()}-${month}-${day}`;
}

function shortDay(key: string): string {
	const [year, month, day] = key.split("-").map(Number);
	return new Date(year, month - 1, day).toLocaleDateString("en-US", {
		weekday: "short",
		month: "short",
		day: "numeric",
	});
}

/** Keep home directories readable and paths short-ish. */
function prettyPath(input: string): string {
	const home = homedir();
	let value = input;
	if (home && value.startsWith(home)) value = `~${value.slice(home.length)}`;
	return value;
}

function projectName(cwd: string): string {
	if (!cwd) return "unknown";
	const trimmed = cwd.replace(/[\\/]+$/, "");
	const name = basename(trimmed);
	const parent = basename(dirname(trimmed));
	if (!parent || parent === "." || parent === "/" || trimmed === homedir()) return prettyPath(trimmed || cwd);
	// `api` vs `ui` under the same parent stays readable; collisions are rare.
	return name;
}

function argString(args: unknown, ...keys: string[]): string | undefined {
	let value = args;
	if (typeof value === "string") {
		try {
			value = JSON.parse(value);
		} catch {
			return undefined;
		}
	}
	if (!value || typeof value !== "object") return undefined;
	for (const key of keys) {
		const candidate = (value as Record<string, unknown>)[key];
		if (typeof candidate === "string" && candidate.length > 0) return candidate;
	}
	return undefined;
}

function argObject(args: unknown): Record<string, any> | null {
	let value = args;
	if (typeof value === "string") {
		try {
			value = JSON.parse(value);
		} catch {
			return null;
		}
	}
	return value && typeof value === "object" ? (value as Record<string, any>) : null;
}

function contentStats(content: unknown): { text: string; images: number } {
	if (typeof content === "string") return { text: content, images: 0 };
	if (!Array.isArray(content)) return { text: "", images: 0 };
	let text = "";
	let images = 0;
	for (const block of content) {
		if (!block || typeof block !== "object") continue;
		const item = block as Record<string, unknown>;
		if (item.type === "text" && typeof item.text === "string") text += item.text;
		if (item.type === "image") images += 1;
	}
	return { text, images };
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface UsageTotals {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	totalTokens: number;
}

interface ModelAgg {
	provider: string;
	model: string;
	messages: number;
	tokens: number;
	cost: number;
}

interface ProjectAgg {
	path: string;
	name: string;
	sessions: number;
	prompts: number;
	toolCalls: number;
	tokens: number;
}

export interface SessionStats {
	path: string;
	id: string;
	isSubagent: boolean;
	cwd: string;
	startedAt: number;
	endedAt: number;
	entryCount: number;
	prompts: number;
	promptChars: number;
	images: number;
	assistantMessages: number;
	toolCalls: number;
	toolResults: number;
	toolErrors: number;
	tools: Counter;
	toolErrorsByName: Counter;
	bashCommands: Counter;
	userBash: number;
	readFiles: Counter;
	editedFiles: Counter;
	searchPatterns: Counter;
	fetchHosts: Counter;
	webQueries: Counter;
	models: Map<string, ModelAgg>;
	modelChanges: number;
	thinking: Counter;
	reasoningTokens: number;
	tokens: UsageTotals;
	cost: number;
	compactions: number;
	compactionTokens: number;
	branches: number;
	customTypes: Counter;
	subagentTypes: Counter;
	subagentLaunches: number;
	skills: Counter;
	slashCommands: Counter;
	promptTimes: number[];
	userWords: number;
	assistantWords: number;
	linesAdded: number;
	linesRemoved: number;
	toolWaitMs: number;
	toolWaitCount: number;
	toolWaits: Counter;
	latencyMs: number;
	latencyCount: number;
	languages: Counter;
}

interface Totals {
	sessions: number;
	subagentSessions: number;
	prompts: number;
	promptChars: number;
	images: number;
	assistantMessages: number;
	toolCalls: number;
	toolResults: number;
	toolErrors: number;
	tokens: UsageTotals;
	cost: number;
	reasoningTokens: number;
	activeMs: number;
	compactions: number;
	compactionTokens: number;
	branches: number;
	modelChanges: number;
	userBash: number;
	subagentLaunches: number;
	userWords: number;
	assistantWords: number;
	linesAdded: number;
	linesRemoved: number;
	toolWaitMs: number;
	toolWaitCount: number;
	latencyMs: number;
	latencyCount: number;
}

export interface Badge {
	name: string;
	detail: string;
}

export interface Archetype {
	name: string;
	tagline: string;
	blurb: string;
}

export interface MonthStats {
	month: number;
	sessions: number;
	prompts: number;
	tokens: number;
	cost: number;
}

export interface Report {
	year: number;
	isCurrentYear: boolean;
	generatedAt: number;
	availableYears: number[];
	sourceDirs: string[];
	firstSessionAt: number | null;
	lastSessionAt: number | null;
	totals: Totals;
	cacheHitRate: number;
	modelsUsed: number;
	avgPromptsPerSession: number;
	avgTokensPerPrompt: number;
	avgSessionMs: number;
	biggestSession: SessionStats | null;
	projects: ProjectAgg[];
	models: ModelAgg[];
	toolList: Array<{ name: string; calls: number; errors: number }>;
	bashCommands: Array<{ name: string; count: number }>;
	readFiles: Array<{ name: string; count: number }>;
	editedFiles: Array<{ name: string; count: number }>;
	searchPatterns: Array<{ name: string; count: number }>;
	fetchHosts: Array<{ name: string; count: number }>;
	webQueries: Array<{ name: string; count: number }>;
	subagentTypes: Array<{ name: string; count: number }>;
	skills: Array<{ name: string; count: number }>;
	slashCommands: Array<{ name: string; count: number }>;
	thinking: Array<{ name: string; count: number }>;
	customTypes: Array<{ name: string; count: number }>;
	languages: Array<{ name: string; count: number }>;
	slowTools: Array<{ name: string; count: number }>;
	months: MonthStats[];
	days: Array<{ day: string; prompts: number }>;
	archetype: Archetype;
	badges: Badge[];
	headline: { value: string; label: string; note: string; tick?: HtmlTick };
	toolWallMs: number;
	toolWaitCount: number;
	avgLatencyMs: number;
	latencySamples: number;
	hourHistogram: number[];
	weekdayHistogram: number[];
	busiestHour: number | null;
	busiestWeekday: number | null;
	busiestDay: { day: string; prompts: number } | null;
	activeDays: number;
	longestStreak: number;
	bestStreak: string[];
	nightPrompts: number;
	previous: { sessions: number; prompts: number; tokens: number; cost: number } | null;
}

// ---------------------------------------------------------------------------
// Session discovery + parsing
// ---------------------------------------------------------------------------

function candidateSessionDirs(): string[] {
	const dirs: string[] = [];
	const add = (dir: string | undefined): void => {
		if (dir && !dirs.includes(dir) && existsSync(dir)) dirs.push(dir);
	};
	add(process.env.PI_CODING_AGENT_SESSION_DIR);
	add(process.env.PI_CODING_AGENT_DIR ? join(process.env.PI_CODING_AGENT_DIR, "sessions") : undefined);
	add(join(homedir(), ".pi", "agent", "sessions"));
	add(join(homedir(), ".config", "pi", "agent", "sessions"));
	return dirs;
}

function walkSessionFiles(dir: string, found: string[], depth = 0): void {
	if (depth > 6) return;
	let entries: Dirent[];
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const entry of entries) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) walkSessionFiles(full, found, depth + 1);
		else if (entry.isFile() && entry.name.endsWith(".jsonl")) found.push(full);
	}
}

const emptyUsage = (): UsageTotals => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 });

function addUsage(target: UsageTotals, usage: unknown): number {
	if (!usage || typeof usage !== "object") return 0;
	const value = usage as Record<string, unknown>;
	const num = (key: string): number => (typeof value[key] === "number" ? (value[key] as number) : 0);
	target.input += num("input");
	target.output += num("output");
	target.cacheRead += num("cacheRead");
	target.cacheWrite += num("cacheWrite");
	const total = num("totalTokens") || num("input") + num("output") + num("cacheRead") + num("cacheWrite");
	target.totalTokens += total;
	const cost = value.cost as Record<string, unknown> | undefined;
	return cost && typeof cost.total === "number" ? cost.total : 0;
}

function emptySession(path: string): SessionStats {
	const stats: SessionStats = {
		path,
		id: "",
		isSubagent: /[\\/]tasks[\\/][^\\/]+\.jsonl$/.test(path) || /[\\/]tasks[\\/]/.test(path),
		cwd: "",
		startedAt: 0,
		endedAt: 0,
		entryCount: 0,
		prompts: 0,
		promptChars: 0,
		images: 0,
		assistantMessages: 0,
		toolCalls: 0,
		toolResults: 0,
		toolErrors: 0,
		tools: new Map(),
		toolErrorsByName: new Map(),
		bashCommands: new Map(),
		userBash: 0,
		readFiles: new Map(),
		editedFiles: new Map(),
		searchPatterns: new Map(),
		fetchHosts: new Map(),
		webQueries: new Map(),
		models: new Map(),
		modelChanges: 0,
		thinking: new Map(),
		reasoningTokens: 0,
		tokens: emptyUsage(),
		cost: 0,
		compactions: 0,
		compactionTokens: 0,
		branches: 0,
		customTypes: new Map(),
		subagentTypes: new Map(),
		subagentLaunches: 0,
		skills: new Map(),
		slashCommands: new Map(),
		promptTimes: [],
		userWords: 0,
		assistantWords: 0,
		linesAdded: 0,
		linesRemoved: 0,
		toolWaitMs: 0,
		toolWaitCount: 0,
		toolWaits: new Map(),
		latencyMs: 0,
		latencyCount: 0,
		languages: new Map(),
	};
	return stats;
}

function countWords(text: string): number {
	const matches = text.trim().match(/\S+/g);
	return matches ? matches.length : 0;
}

function countLines(text: string | undefined): number {
	if (!text) return 0;
	return text.split("\n").length;
}

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
	ts: "TypeScript",
	tsx: "TypeScript",
	mts: "TypeScript",
	cts: "TypeScript",
	js: "JavaScript",
	jsx: "JavaScript",
	mjs: "JavaScript",
	cjs: "JavaScript",
	py: "Python",
	go: "Go",
	rs: "Rust",
	java: "Java",
	kt: "Kotlin",
	kts: "Kotlin",
	rb: "Ruby",
	php: "PHP",
	c: "C",
	h: "C/C++",
	cc: "C++",
	cpp: "C++",
	hpp: "C++",
	cs: "C#",
	swift: "Swift",
	sh: "Shell",
	bash: "Shell",
	zsh: "Shell",
	fish: "Shell",
	sql: "SQL",
	html: "HTML",
	css: "CSS",
	scss: "SCSS",
	sass: "Sass",
	less: "Less",
	md: "Markdown",
	mdx: "MDX",
	json: "JSON",
	yaml: "YAML",
	yml: "YAML",
	toml: "TOML",
	xml: "XML",
	proto: "Protobuf",
	tf: "Terraform",
	hcl: "HCL",
	vue: "Vue",
	svelte: "Svelte",
	astro: "Astro",
	ex: "Elixir",
	exs: "Elixir",
	erl: "Erlang",
	hs: "Haskell",
	clj: "Clojure",
	lua: "Lua",
	dart: "Dart",
	scala: "Scala",
	zig: "Zig",
	nix: "Nix",
	dockerfile: "Dockerfile",
	makefile: "Makefile",
	txt: "Text",
};

function languageOf(path: string): string | null {
	const clean = path.replace(/[?#].*$/, "");
	const base = basename(clean).toLowerCase();
	if (base === "dockerfile") return "Dockerfile";
	if (base === "makefile") return "Makefile";
	const dot = base.lastIndexOf(".");
	if (dot < 0 || dot === base.length - 1) return null;
	return LANGUAGE_BY_EXTENSION[base.slice(dot + 1)] ?? null;
}

export function parseSessionFile(path: string): SessionStats | null {	let raw: string;
	try {
		raw = readFileSync(path, "utf8");
	} catch {
		return null;
	}

	const stats = emptySession(path);
	const seenToolCalls = new Set<string>();
	const toolCallStarts = new Map<string, { name: string; at: number }>();
	let pendingPromptAt = 0;
	let firstTimestamp = 0;
	let lastTimestamp = 0;
	// A subagent run usually leaves both a tool call and a custom record; count it once.
	let recordLaunches = 0;
	let toolLaunches = 0;

	for (const line of raw.split("\n")) {
		if (!line.trim()) continue;
		let entry: Record<string, any>;
		try {
			entry = JSON.parse(line);
		} catch {
			continue;
		}
		if (!entry || typeof entry !== "object") continue;
		stats.entryCount += 1;

		const entryTime = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : NaN;
		if (Number.isFinite(entryTime)) {
			if (!firstTimestamp) firstTimestamp = entryTime;
			lastTimestamp = Math.max(lastTimestamp, entryTime);
		}

		switch (entry.type) {
			case "session": {
				stats.id = typeof entry.id === "string" ? entry.id : stats.id;
				stats.cwd = typeof entry.cwd === "string" ? entry.cwd : stats.cwd;
				const headerTime = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : NaN;
				if (Number.isFinite(headerTime) && !stats.startedAt) stats.startedAt = headerTime;
				break;
			}
			case "model_change":
				stats.modelChanges += 1;
				break;
			case "thinking_level_change":
				if (typeof entry.thinkingLevel === "string") bump(stats.thinking, entry.thinkingLevel);
				break;
			case "compaction":
				stats.compactions += 1;
				if (typeof entry.tokensBefore === "number") stats.compactionTokens += entry.tokensBefore;
				if (entry.usage) stats.cost += addUsage(stats.tokens, entry.usage);
				break;
			case "branch_summary":
				stats.branches += 1;
				if (entry.usage) stats.cost += addUsage(stats.tokens, entry.usage);
				break;
			case "usage": {
				if (entry.usage) stats.cost += addUsage(stats.tokens, entry.usage);
				if (typeof entry.provider === "string" && typeof entry.model === "string") {
					const key = `${entry.provider}/${entry.model}`;
					const model = stats.models.get(key) ?? {
						provider: entry.provider,
						model: entry.model,
						messages: 0,
						tokens: 0,
						cost: 0,
					};
					const scratch = emptyUsage();
					const cost = addUsage(scratch, entry.usage);
					model.tokens += scratch.totalTokens;
					model.cost += cost;
					stats.models.set(key, model);
				}
				break;
			}
			case "custom":
			case "custom_message": {
				if (typeof entry.customType === "string") bump(stats.customTypes, entry.customType);
				if (entry.customType === "subagents:record") {
					recordLaunches += 1;
					const type = entry.data && typeof entry.data.type === "string" ? entry.data.type : "subagent";
					bump(stats.subagentTypes, type);
				}
				break;
			}
			case "message":
				break;
			default:
				break;
		}

		const message = entry.type === "message" ? entry.message : undefined;
		if (!message || typeof message !== "object") continue;

		const messageTime = typeof message.timestamp === "number" ? message.timestamp : entryTime;
		if (Number.isFinite(messageTime)) {
			if (!firstTimestamp) firstTimestamp = messageTime;
			lastTimestamp = Math.max(lastTimestamp, messageTime);
		}

		switch (message.role) {
			case "user": {
				const { text, images } = contentStats(message.content);
				stats.prompts += 1;
				stats.promptChars += text.length;
				stats.userWords += countWords(text);
				stats.images += images;
				if (Number.isFinite(messageTime)) {
					stats.promptTimes.push(messageTime);
					pendingPromptAt = messageTime;
				}
				const slash = /^\s*\/([a-zA-Z][a-zA-Z0-9:_-]*)(?:\s|$)/.exec(text);
				if (slash) bump(stats.slashCommands, slash[1]);
				for (const match of text.matchAll(/<skill\s+name="([^"]+)"/g)) bump(stats.skills, match[1]);
				for (const match of text.matchAll(/\/skill:([a-zA-Z0-9_-]+)/g)) bump(stats.skills, match[1]);
				break;
			}
			case "assistant": {
				stats.assistantMessages += 1;
				if (pendingPromptAt && Number.isFinite(messageTime)) {
					const delta = messageTime - pendingPromptAt;
					if (delta >= 0 && delta <= 300_000) {
						stats.latencyMs += delta;
						stats.latencyCount += 1;
					}
					pendingPromptAt = 0;
				}
				if (Array.isArray(message.content)) {
					let assistantText = "";
					for (const part of message.content) {
						if (part && part.type === "text" && typeof part.text === "string") assistantText += part.text;
					}
					stats.assistantWords += countWords(assistantText);
				}
				const provider = typeof message.provider === "string" ? message.provider : "unknown";
				const modelId = typeof message.model === "string" ? message.model : "unknown";
				const key = `${provider}/${modelId}`;
				const model = stats.models.get(key) ?? { provider, model: modelId, messages: 0, tokens: 0, cost: 0 };
				model.messages += 1;
				const scratch = emptyUsage();
				const cost = addUsage(scratch, message.usage);
				model.tokens += scratch.totalTokens;
				model.cost += cost;
				stats.models.set(key, model);
				if (message.usage) {
					stats.cost += addUsage(stats.tokens, message.usage);
					if (typeof message.usage.reasoning === "number") stats.reasoningTokens += message.usage.reasoning;
				}
				if (typeof message.thinkingLevel === "string" && message.thinkingLevel !== "off") {
					bump(stats.thinking, message.thinkingLevel);
				}
				if (Array.isArray(message.content)) {
					for (const block of message.content) {
						if (!block || block.type !== "toolCall" || typeof block.name !== "string") continue;
						if (block.id && seenToolCalls.has(block.id)) continue;
						if (block.id) seenToolCalls.add(block.id);
						stats.toolCalls += 1;
						bump(stats.tools, block.name);
						if (block.id && Number.isFinite(messageTime)) {
							toolCallStarts.set(block.id, { name: block.name, at: messageTime });
						}
						const args = block.arguments;
						if (block.name === "bash" || block.name === "powershell") {
							const command = argString(args, "command") ?? "";
							const first = command.trim().split(/\s+/)[0] ?? "";
							if (first) bump(stats.bashCommands, first.replace(/^[({]+/, ""));
						} else if (block.name === "read") {
							const file = argString(args, "path", "file_path");
							if (file) bump(stats.readFiles, file);
						} else if (block.name === "edit") {
							const file = argString(args, "path", "file_path");
							if (file) bump(stats.editedFiles, file);
							const parsed = argObject(args);
							const edits = Array.isArray(parsed?.edits) ? parsed.edits : [];
							if (edits.length > 0) {
								for (const edit of edits) {
									if (!edit || typeof edit !== "object") continue;
									stats.linesRemoved += countLines(edit.oldText);
									stats.linesAdded += countLines(edit.newText);
								}
							} else if (parsed) {
								stats.linesRemoved += countLines(parsed.oldText);
								stats.linesAdded += countLines(parsed.newText);
							}
						} else if (block.name === "write") {
							const file = argString(args, "path", "file_path");
							if (file) bump(stats.editedFiles, file);
							const parsed = argObject(args);
							if (parsed) stats.linesAdded += countLines(parsed.content);
						} else if (block.name === "grep" || block.name === "find") {
							const pattern = argString(args, "pattern");
							if (pattern) bump(stats.searchPatterns, pattern);
						} else if (block.name === "webfetch") {
							const url = argString(args, "url") ?? "";
							try {
								if (url) bump(stats.fetchHosts, new URL(url).hostname.replace(/^www\./, ""));
							} catch {
								// ignore malformed urls
							}
						} else if (block.name === "websearch") {
							const query = argString(args, "query");
							if (query) bump(stats.webQueries, query.slice(0, 80));
						} else if (block.name === "subagent") {
							toolLaunches += 1;
							const type = argString(args, "subagent_type") ?? "subagent";
							bump(stats.subagentTypes, type);
						}
					}
				}
				break;
			}
			case "toolResult": {
				stats.toolResults += 1;
				const toolName = typeof message.toolName === "string" ? message.toolName : "unknown";
				if (typeof message.toolCallId === "string" && Number.isFinite(messageTime)) {
					const start = toolCallStarts.get(message.toolCallId);
					if (start) {
						const delta = messageTime - start.at;
						if (delta > 0 && delta <= 600_000) {
							stats.toolWaitMs += delta;
							stats.toolWaitCount += 1;
							bump(stats.toolWaits, start.name, delta);
						}
					}
				}
				if (message.isError === true) {
					stats.toolErrors += 1;
					bump(stats.toolErrorsByName, toolName);
				}
				if (message.usage) stats.cost += addUsage(stats.tokens, message.usage);
				break;
			}
			case "bashExecution": {
				stats.userBash += 1;
				if (typeof message.command === "string") {
					const first = message.command.trim().split(/\s+/)[0] ?? "";
					if (first) bump(stats.bashCommands, first.replace(/^[({]+/, ""));
				}
				break;
			}
			case "custom":
			case "hookMessage": {
				if (typeof message.customType === "string") bump(stats.customTypes, message.customType);
				if (message.customType === "subagents:record") {
					recordLaunches += 1;
					const type =
						message.details && typeof message.details.type === "string" ? message.details.type : "subagent";
					bump(stats.subagentTypes, type);
				}
				break;
			}
			default:
				break;
		}
	}

	stats.subagentLaunches = Math.max(recordLaunches, toolLaunches);

	for (const file of stats.editedFiles.keys()) {
		const language = languageOf(file);
		if (language) bump(stats.languages, language, 2);
	}
	for (const file of stats.readFiles.keys()) {
		const language = languageOf(file);
		if (language) bump(stats.languages, language, 1);
	}

	if (!firstTimestamp && !stats.startedAt) return null;
	stats.startedAt = stats.startedAt || firstTimestamp;
	stats.endedAt = Math.max(lastTimestamp, stats.startedAt);
	if (!stats.id) stats.id = basename(path).replace(/\.jsonl$/, "");
	return stats;
}

export interface ScanResult {
	sessions: SessionStats[];
	dirs: string[];
	files: number;
}

export function scanSessions(): ScanResult {
	const dirs = candidateSessionDirs();
	const files: string[] = [];
	for (const dir of dirs) walkSessionFiles(dir, files);
	const unique = [...new Set(files)];
	const sessions: SessionStats[] = [];
	for (const file of unique) {
		const stats = parseSessionFile(file);
		if (stats) sessions.push(stats);
	}
	return { sessions, dirs, files: unique.length };
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------

function aggregate(sessions: SessionStats[]): {
	totals: Totals;
	models: Map<string, ModelAgg>;
	projects: Map<string, ProjectAgg>;
	tools: Counter;
	toolErrors: Counter;
	bashCommands: Counter;
	readFiles: Counter;
	editedFiles: Counter;
	searchPatterns: Counter;
	fetchHosts: Counter;
	webQueries: Counter;
	subagentTypes: Counter;
	skills: Counter;
	slashCommands: Counter;
	thinking: Counter;
	customTypes: Counter;
	languages: Counter;
	toolWaits: Counter;
	months: Map<number, MonthStats>;
	hourHistogram: number[];
	weekdayHistogram: number[];
	dayPrompts: Map<string, number>;
	nightPrompts: number;
} {
	const totals: Totals = {
		sessions: 0,
		subagentSessions: 0,
		prompts: 0,
		promptChars: 0,
		images: 0,
		assistantMessages: 0,
		toolCalls: 0,
		toolResults: 0,
		toolErrors: 0,
		tokens: emptyUsage(),
		cost: 0,
		reasoningTokens: 0,
		activeMs: 0,
		compactions: 0,
		compactionTokens: 0,
		branches: 0,
		modelChanges: 0,
		userBash: 0,
		subagentLaunches: 0,
		userWords: 0,
		assistantWords: 0,
		linesAdded: 0,
		linesRemoved: 0,
		toolWaitMs: 0,
		toolWaitCount: 0,
		latencyMs: 0,
		latencyCount: 0,
	};
	const models = new Map<string, ModelAgg>();
	const projects = new Map<string, ProjectAgg>();
	const tools: Counter = new Map();
	const toolErrors: Counter = new Map();
	const bashCommands: Counter = new Map();
	const readFiles: Counter = new Map();
	const editedFiles: Counter = new Map();
	const searchPatterns: Counter = new Map();
	const fetchHosts: Counter = new Map();
	const webQueries: Counter = new Map();
	const subagentTypes: Counter = new Map();
	const skills: Counter = new Map();
	const slashCommands: Counter = new Map();
	const thinking: Counter = new Map();
	const customTypes: Counter = new Map();
	const languages: Counter = new Map();
	const toolWaits: Counter = new Map();
	const months = new Map<number, MonthStats>();
	const hourHistogram = new Array(24).fill(0);
	const weekdayHistogram = new Array(7).fill(0);
	const dayPrompts = new Map<string, number>();
	let nightPrompts = 0;

	for (const session of sessions) {
		if (session.isSubagent) totals.subagentSessions += 1;
		else totals.sessions += 1;

		totals.assistantMessages += session.assistantMessages;
		totals.toolCalls += session.toolCalls;
		totals.toolResults += session.toolResults;
		totals.toolErrors += session.toolErrors;
		totals.cost += session.cost;
		totals.reasoningTokens += session.reasoningTokens;
		totals.compactions += session.compactions;
		totals.compactionTokens += session.compactionTokens;
		totals.branches += session.branches;
		totals.modelChanges += session.modelChanges;
		totals.userBash += session.userBash;
		totals.subagentLaunches += session.subagentLaunches;
		totals.tokens.input += session.tokens.input;
		totals.tokens.output += session.tokens.output;
		totals.tokens.cacheRead += session.tokens.cacheRead;
		totals.tokens.cacheWrite += session.tokens.cacheWrite;
		totals.tokens.totalTokens += session.tokens.totalTokens;
		totals.userWords += session.userWords;
		totals.assistantWords += session.assistantWords;
		totals.linesAdded += session.linesAdded;
		totals.linesRemoved += session.linesRemoved;
		totals.toolWaitMs += session.toolWaitMs;
		totals.toolWaitCount += session.toolWaitCount;
		totals.latencyMs += session.latencyMs;
		totals.latencyCount += session.latencyCount;

		if (!session.isSubagent) {
			const monthIndex = new Date(session.startedAt).getMonth();
			const month = months.get(monthIndex) ?? { month: monthIndex, sessions: 0, prompts: 0, tokens: 0, cost: 0 };
			month.sessions += 1;
			month.prompts += session.prompts;
			month.tokens += session.tokens.totalTokens;
			month.cost += session.cost;
			months.set(monthIndex, month);
		}

		if (!session.isSubagent) {
			totals.activeMs += Math.max(0, Math.min(session.endedAt - session.startedAt, MAX_SESSION_MS));
			totals.prompts += session.prompts;
			totals.promptChars += session.promptChars;
			totals.images += session.images;
		}

		for (const [key, model] of session.models) {
			const existing = models.get(key) ?? { ...model, messages: 0, tokens: 0, cost: 0 };
			existing.messages += model.messages;
			existing.tokens += model.tokens;
			existing.cost += model.cost;
			models.set(key, existing);
		}

		if (!session.isSubagent && session.cwd) {
			const key = session.cwd;
			const project = projects.get(key) ?? {
				path: key,
				name: projectName(key),
				sessions: 0,
				prompts: 0,
				toolCalls: 0,
				tokens: 0,
			};
			project.sessions += 1;
			project.prompts += session.prompts;
			project.toolCalls += session.toolCalls;
			project.tokens += session.tokens.totalTokens;
			projects.set(key, project);
		}

		for (const [key, value] of session.tools) bump(tools, key, value);
		for (const [key, value] of session.toolErrorsByName) bump(toolErrors, key, value);
		for (const [key, value] of session.bashCommands) bump(bashCommands, key, value);
		for (const [key, value] of session.readFiles) bump(readFiles, key, value);
		for (const [key, value] of session.editedFiles) bump(editedFiles, key, value);
		for (const [key, value] of session.searchPatterns) bump(searchPatterns, key, value);
		for (const [key, value] of session.fetchHosts) bump(fetchHosts, key, value);
		for (const [key, value] of session.webQueries) bump(webQueries, key, value);
		for (const [key, value] of session.subagentTypes) bump(subagentTypes, key, value);
		for (const [key, value] of session.skills) bump(skills, key, value);
		for (const [key, value] of session.slashCommands) bump(slashCommands, key, value);
		for (const [key, value] of session.thinking) bump(thinking, key, value);
		for (const [key, value] of session.customTypes) bump(customTypes, key, value);
		for (const [key, value] of session.languages) bump(languages, key, value);
		for (const [key, value] of session.toolWaits) bump(toolWaits, key, value);

		if (session.isSubagent) continue;

		for (const time of session.promptTimes) {
			const date = new Date(time);
			hourHistogram[date.getHours()] += 1;
			weekdayHistogram[date.getDay()] += 1;
			const dayKey = localDayKey(time);
			dayPrompts.set(dayKey, (dayPrompts.get(dayKey) ?? 0) + 1);
			const hour = date.getHours();
			if (hour >= 22 || hour < 5) nightPrompts += 1;
		}
	}

	return {
		totals,
		models,
		projects,
		tools,
		toolErrors,
		bashCommands,
		readFiles,
		editedFiles,
		searchPatterns,
		fetchHosts,
		webQueries,
		subagentTypes,
		skills,
		slashCommands,
		thinking,
		customTypes,
		languages,
		toolWaits,
		months,
		hourHistogram,
		weekdayHistogram,
		dayPrompts,
		nightPrompts,
	};
}

function longestStreak(dayKeys: string[]): { length: number; days: string[] } {
	const days = [...new Set(dayKeys)].sort();
	let best: string[] = [];
	let current: string[] = [];
	for (const day of days) {
		if (current.length === 0) {
			current = [day];
			continue;
		}
		const previous = new Date(`${current[current.length - 1]}T00:00:00`);
		const next = new Date(`${day}T00:00:00`);
		const diff = Math.round((next.getTime() - previous.getTime()) / 86_400_000);
		if (diff === 1) {
			current.push(day);
		} else {
			if (current.length > best.length) best = current;
			current = [day];
		}
	}
	if (current.length > best.length) best = current;
	return { length: best.length, days: best };
}

function pickArchetype(input: {
	nightShare: number;
	morningShare: number;
	avgSessionMs: number;
	longestStreak: number;
	activeDays: number;
	toolsUsed: number;
	toolCalls: number;
	prompts: number;
	sessions: number;
	subagentLaunches: number;
	modelsUsed: number;
	editsPerPrompt: number;
	avgPromptsPerSession: number;
	readSearchPerPrompt: number;
	reads: number;
	searches: number;
	nightPrompts: number;
	morningPrompts: number;
	projects: number;
	topProjectShare: number;
	topProjectName: string;
}): Archetype {
	const clamp = (value: number): number => Math.max(0, Math.min(1, value));
	if (input.prompts < 20) {
		return {
			name: "The Dabbler",
			tagline: "Still warming up",
			blurb: `${fmtInt(input.prompts)} prompts across ${plural(input.sessions, "session")} — not enough yet to call it.`,
		};
	}
	interface Candidate {
		score: number;
		order: number;
		archetype: Archetype;
	}
	const candidates: Candidate[] = [];
	const add = (score: number, order: number, archetype: Archetype): void => {
		if (Number.isFinite(score)) candidates.push({ score: clamp(score), order, archetype });
	};

	add(input.nightPrompts >= 10 ? input.nightShare / 0.22 : 0, 0, {
		name: "The Night Owl",
		tagline: "Codes when the world sleeps",
		blurb: `${pct(input.nightShare * 100, 100)} of your prompts landed between 10pm and 5am.`,
	});
	add(input.subagentLaunches >= 5 ? input.subagentLaunches / 15 : 0, 1, {
		name: "The Delegator",
		tagline: "Never works alone",
		blurb: `${fmtInt(input.subagentLaunches)} subagent runs handed off to helpers.`,
	});
	add(input.activeDays >= 5 ? input.longestStreak / 10 : 0, 2, {
		name: "The Streak Keeper",
		tagline: "Shows up, every day",
		blurb: `${input.longestStreak} consecutive days with at least one prompt.`,
	});
	add(input.sessions >= 3 ? input.avgSessionMs / (50 * 60 * 1000) : 0, 3, {
		name: "The Marathoner",
		tagline: "Settles in for the long haul",
		blurb: `Sessions averaged ${fmtDuration(input.avgSessionMs)}, with ${fmtInt(input.toolCalls)} tool calls along the way.`,
	});
	add(input.editsPerPrompt / 1.5, 4, {
		name: "The Builder",
		tagline: "Always creating something",
		blurb: `Roughly ${input.editsPerPrompt.toFixed(1)} edits per prompt.`,
	});
	add(
		(input.readSearchPerPrompt / 6) * (1 - 0.5 * clamp(input.editsPerPrompt / 1.5)),
		5,
		{
			name: "The Explorer",
			tagline: "Reads more than it writes",
			blurb: `${fmtInt(input.reads)} files opened and ${fmtInt(input.searches)} searches — ${input.readSearchPerPrompt.toFixed(1)} looks per prompt.`,
		},
	);
	add(input.projects >= 4 ? input.projects / 10 : 0, 6, {
		name: "The Nomad",
		tagline: "Every project, once",
		blurb: `${fmtInt(input.projects)} projects touched this year.`,
	});
	add(input.sessions >= 5 && input.projects >= 2 ? input.topProjectShare / 0.7 : 0, 7, {
		name: "The Specialist",
		tagline: "One repo, all in",
		blurb: `${pct(input.topProjectShare * 100, 100)} of sessions in ${input.topProjectName}.`,
	});
	add(input.modelsUsed >= 3 ? input.modelsUsed / 7 : 0, 8, {
		name: "The Model Hopper",
		tagline: "Always shopping for the right brain",
		blurb: `${input.modelsUsed} different models answered your prompts.`,
	});
	add(input.sessions >= 5 && input.avgPromptsPerSession > 0 ? (4 - input.avgPromptsPerSession) / 3 : 0, 9, {
		name: "The Sprinter",
		tagline: "In, out, done",
		blurb: `Sessions averaged ${input.avgPromptsPerSession.toFixed(1)} prompts each.`,
	});
	add(input.morningPrompts >= 10 ? input.morningShare / 0.22 : 0, 10, {
		name: "The Early Bird",
		tagline: "Starts before the standup",
		blurb: `${pct(input.morningShare * 100, 100)} of prompts landed before 10am.`,
	});
	add(
		input.toolsUsed >= 10 && input.prompts >= 50
			? Math.min(
					input.toolsUsed / 12,
					input.toolCalls / input.prompts / 15,
				)
			: 0,
		11,
		{
			name: "The Tool Master",
			tagline: "Wields the full arsenal",
			blurb: `${input.toolsUsed} different tools, ${fmtInt(input.toolCalls)} calls, ${(input.toolCalls / Math.max(1, input.prompts)).toFixed(1)} per prompt.`,
		},
	);

	const best = candidates
		.filter((candidate) => candidate.score >= 0.6)
		.sort((a, b) => b.score - a.score || a.order - b.order)[0];
	return (
		best?.archetype ?? {
			name: "The Generalist",
			tagline: "A bit of everything",
			blurb: `${fmtInt(input.prompts)} prompts spread across sessions, tools and models.`,
		}
	);
}

function buildBadges(input: {
	nightShare: number;
	morningShare: number;
	avgSessionMs: number;
	longestStreak: number;
	toolsUsed: number;
	prompts: number;
	subagentLaunches: number;
	modelsUsed: number;
	skillsUsed: number;
	languages: number;
	linesAdded: number;
	compactionCount: number;
	cacheHitRate: number;
	errorRate: number;
	biggestSessionPrompts: number;
}): Badge[] {
	const badges: Badge[] = [];
	const add = (name: string, earned: boolean, detail: string): void => {
		if (earned) badges.push({ name, detail });
	};
	add("After Dark", input.nightShare >= 0.15, `${pct(input.nightShare * 100, 100)} after 10pm`);
	add("Early Riser", input.morningShare >= 0.2, `${pct(input.morningShare * 100, 100)} before 10am`);
	add("Long Hauler", input.avgSessionMs >= 45 * 60 * 1000, `${fmtDuration(input.avgSessionMs)} average session`);
	add("Week Streak", input.longestStreak >= 7, `${input.longestStreak}-day streak`);
	add("Month Streak", input.longestStreak >= 30, `${input.longestStreak}-day streak`);
	add("Century Club", input.prompts >= 100, `${fmtInt(input.prompts)} prompts`);
	add("Kilo Club", input.prompts >= 1000, `${fmtInt(input.prompts)} prompts`);
	add("Toolbelt", input.toolsUsed >= 8, `${input.toolsUsed} tools`);
	add("Polyglot", input.languages >= 3, `${input.languages} languages`);
	add("Many Hands", input.subagentLaunches >= 10, `${fmtInt(input.subagentLaunches)} subagent runs`);
	add("Compactor", input.compactionCount >= 1, `${fmtInt(input.compactionCount)} compactions`);
	add("Cache Whisperer", input.cacheHitRate >= 0.8, `${pct(input.cacheHitRate * 100, 100)} cache hit rate`);
	add("Surgeon", input.errorRate > 0 && input.errorRate <= 0.05, `${pct(input.errorRate * 100, 100)} tool errors`);
	add("Model Switcher", input.modelsUsed >= 5, `${input.modelsUsed} models`);
	add("Skill Collector", input.skillsUsed >= 3, `${input.skillsUsed} skills`);
	add("Line Cook", input.linesAdded >= 10000, `${fmtCompact(input.linesAdded)} lines added`);
	add("Deep Diver", input.biggestSessionPrompts >= 30, `${fmtInt(input.biggestSessionPrompts)} prompts in one session`);
	return badges;
}

export function buildReport(
	all: SessionStats[],
	year: number,
	now = Date.now(),
	knownCommands?: Set<string>,
): Report {
	const sessions = all.filter((s) => new Date(s.startedAt).getFullYear() === year);
	const previousYear = all.filter((s) => new Date(s.startedAt).getFullYear() === year - 1);
	const agg = aggregate(sessions);
	const prevAgg = aggregate(previousYear);

	const sorted = [...sessions].sort((a, b) => a.startedAt - b.startedAt);
	const mainSessions = sorted.filter((s) => !s.isSubagent);
	const biggest = mainSessions.reduce<SessionStats | null>((acc, s) => (!acc || s.prompts > acc.prompts ? s : acc), null);

	const toolList = [...agg.tools.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.map(([name, calls]) => ({ name, calls, errors: agg.toolErrors.get(name) ?? 0 }));

	const projectList = [...agg.projects.values()].sort(
		(a, b) => b.sessions - a.sessions || b.prompts - a.prompts || a.name.localeCompare(b.name),
	);
	const modelList = [...agg.models.values()].sort((a, b) => b.tokens - a.tokens || b.messages - a.messages);

	const dayKeys = [...agg.dayPrompts.keys()];
	const streak = longestStreak(dayKeys);
	const busiestDayEntry = [...agg.dayPrompts.entries()].sort((a, b) => b[1] - a[1])[0];

	const busiestHourIndex = agg.hourHistogram.reduce(
		(acc, value, index) => (value > agg.hourHistogram[acc] ? index : acc),
		0,
	);
	const busiestWeekdayIndex = agg.weekdayHistogram.reduce(
		(acc, value, index) => (value > agg.weekdayHistogram[acc] ? index : acc),
		0,
	);
	const hasHourData = agg.hourHistogram.some((v) => v > 0);

	const availableYears = [...new Set(all.map((s) => new Date(s.startedAt).getFullYear()))]
		.filter((y) => Number.isFinite(y))
		.sort((a, b) => b - a);

	const totalMain = agg.totals.sessions;
	const cacheDenominator = agg.totals.tokens.input + agg.totals.tokens.cacheRead;
	const averageSessionMs =
		mainSessions.length > 0
			? mainSessions.reduce((acc, s) => acc + Math.min(s.endedAt - s.startedAt, MAX_SESSION_MS), 0) /
				mainSessions.length
			: 0;

	const hasPrevious = previousYear.length > 0;

	const nightShare = agg.totals.prompts > 0 ? agg.nightPrompts / agg.totals.prompts : 0;
	const morningPrompts = agg.hourHistogram.slice(5, 10).reduce((acc, value) => acc + value, 0);
	const morningShare = agg.totals.prompts > 0 ? morningPrompts / agg.totals.prompts : 0;
	const editCalls = toolList
		.filter((tool) => tool.name === "edit" || tool.name === "write")
		.reduce((acc, tool) => acc + tool.calls, 0);
	const editsPerPrompt = agg.totals.prompts > 0 ? editCalls / agg.totals.prompts : 0;
	const readCalls = toolList.find((tool) => tool.name === "read")?.calls ?? 0;
	const searchCalls =
		(toolList.find((tool) => tool.name === "grep")?.calls ?? 0) +
		(toolList.find((tool) => tool.name === "find")?.calls ?? 0);
	const readSearchPerPrompt =
		agg.totals.prompts > 0 ? (readCalls + searchCalls) / agg.totals.prompts : 0;
	const projectCount = projectList.length;
	const topProject = projectList[0];
	const topProjectShare =
		agg.totals.sessions > 0 && topProject ? topProject.sessions / agg.totals.sessions : 0;

	const archetype = pickArchetype({
		nightShare,
		morningShare,
		avgSessionMs: averageSessionMs,
		longestStreak: streak.length,
		activeDays: dayKeys.length,
		toolsUsed: toolList.length,
		toolCalls: agg.totals.toolCalls,
		prompts: agg.totals.prompts,
		sessions: agg.totals.sessions,
		subagentLaunches: agg.totals.subagentLaunches,
		modelsUsed: agg.models.size,
		editsPerPrompt,
		avgPromptsPerSession: totalMain > 0 ? agg.totals.prompts / totalMain : 0,
		readSearchPerPrompt,
		reads: readCalls,
		searches: searchCalls,
		nightPrompts: agg.nightPrompts,
		morningPrompts,
		projects: projectCount,
		topProjectShare,
		topProjectName: topProject?.name ?? "one project",
	});

	const badges = buildBadges({
		nightShare,
		morningShare,
		avgSessionMs: averageSessionMs,
		longestStreak: streak.length,
		toolsUsed: toolList.length,
		prompts: agg.totals.prompts,
		subagentLaunches: agg.totals.subagentLaunches,
		modelsUsed: agg.models.size,
		skillsUsed: agg.skills.size,
		languages: agg.languages.size,
		linesAdded: agg.totals.linesAdded,
		compactionCount: agg.totals.compactions,
		cacheHitRate: cacheDenominator > 0 ? agg.totals.tokens.cacheRead / cacheDenominator : 0,
		errorRate: agg.totals.toolResults > 0 ? agg.totals.toolErrors / agg.totals.toolResults : 0,
		biggestSessionPrompts: biggest?.prompts ?? 0,
	});

	const headline = ((): { value: string; label: string; note: string } => {
		switch (archetype.name) {
			case "The Night Owl":
				return {
					value: pct(agg.nightPrompts, agg.totals.prompts),
					label: "of prompts after dark",
					note: `${fmtInt(agg.nightPrompts)} prompts between 10pm and 5am`,
					tick: percentTick(agg.nightPrompts, agg.totals.prompts),
				};
			case "The Early Bird":
				return {
					value: pct(morningPrompts, agg.totals.prompts),
					label: "of prompts before 10am",
					note: `${fmtInt(morningPrompts)} early prompts`,
					tick: percentTick(morningPrompts, agg.totals.prompts),
				};
			case "The Streak Keeper":
				return {
					value: fmtInt(streak.length),
					label: "day streak",
					note: `${fmtInt(dayKeys.length)} active days this year`,
					tick: intTick(streak.length),
				};
			case "The Marathoner":
				return {
					value: fmtDuration(averageSessionMs),
					label: "average session",
					note: `${fmtDuration(agg.totals.activeMs)} in total`,
					tick: durationTick(averageSessionMs),
				};
			case "The Delegator":
				return {
					value: fmtInt(agg.totals.subagentLaunches),
					label: "subagent runs",
					note: `${fmtInt(agg.totals.subagentSessions)} child sessions`,
					tick: intTick(agg.totals.subagentLaunches),
				};
			case "The Builder":
				return {
					value: fmtCompact(agg.totals.linesAdded),
					label: "lines written",
					note: `${fmtCompact(agg.totals.linesRemoved)} removed`,
					tick: compactTick(agg.totals.linesAdded),
				};
			case "The Model Hopper":
				return {
					value: fmtInt(agg.models.size),
					label: "models used",
					note: `${fmtCompact(agg.totals.tokens.totalTokens)} tokens across them`,
					tick: intTick(agg.models.size),
				};
			case "The Sprinter": {
				const perSession = totalMain > 0 ? agg.totals.prompts / totalMain : 0;
				return {
					value: perSession.toFixed(1),
					label: "prompts per session",
					note: `${fmtInt(agg.totals.sessions)} short sessions`,
					tick: { value: perSession, decimals: 1 },
				};
			}
			case "The Dabbler":
				return {
					value: fmtInt(agg.totals.prompts),
					label: "prompts",
					note: `${plural(agg.totals.sessions, "session")} so far`,
					tick: intTick(agg.totals.prompts),
				};
			case "The Explorer":
				return {
					value: fmtInt(readCalls),
					label: "files opened",
					note: `${fmtInt(searchCalls)} searches`,
					tick: intTick(readCalls),
				};
			case "The Nomad":
				return {
					value: fmtInt(projectCount),
					label: "projects",
					note: `${fmtInt(agg.totals.sessions)} sessions`,
					tick: intTick(projectCount),
				};
			case "The Specialist":
				return {
					value: pct(topProjectShare * 100, 100),
					label: "of sessions in one project",
					note: topProject?.name ?? "one project",
					tick: percentTick(topProjectShare * 1000, 1000),
				};
			default:
				return {
					value: fmtInt(agg.totals.toolCalls),
					label: "tool calls",
					note: `${toolList.length} different tools`,
					tick: intTick(agg.totals.toolCalls),
				};
		}
	})();

	return {
		year,
		isCurrentYear: new Date(now).getFullYear() === year,
		generatedAt: now,
		availableYears,
		sourceDirs: [],
		firstSessionAt: sorted[0]?.startedAt ?? null,
		lastSessionAt: sorted[sorted.length - 1]?.startedAt ?? null,
		totals: agg.totals,
		cacheHitRate: cacheDenominator > 0 ? agg.totals.tokens.cacheRead / cacheDenominator : 0,
		modelsUsed: agg.models.size,
		avgPromptsPerSession: totalMain > 0 ? agg.totals.prompts / totalMain : 0,
		avgTokensPerPrompt:
			agg.totals.prompts > 0 ? agg.totals.tokens.totalTokens / agg.totals.prompts : 0,
		avgSessionMs: averageSessionMs,
		biggestSession: biggest,
		projects: projectList,
		models: modelList,
		toolList,
		bashCommands: topN(agg.bashCommands, 50),
		readFiles: topN(agg.readFiles, 50),
		editedFiles: topN(agg.editedFiles, 50),
		searchPatterns: topN(agg.searchPatterns, 50),
		fetchHosts: topN(agg.fetchHosts, 50),
		webQueries: topN(agg.webQueries, 50),
		subagentTypes: topN(agg.subagentTypes, 20),
		skills: topN(agg.skills, 20),
		slashCommands: topN(agg.slashCommands, 20).filter((entry) => !knownCommands || knownCommands.has(entry.name)),
		thinking: topN(agg.thinking, 10),
		customTypes: topN(agg.customTypes, 20),
		languages: topN(agg.languages, 30),
		slowTools: topN(agg.toolWaits, 8),
		months: [...agg.months.values()].sort((a, b) => a.month - b.month),
		days: [...agg.dayPrompts.entries()]
			.map(([day, prompts]) => ({ day, prompts }))
			.sort((a, b) => a.day.localeCompare(b.day)),
		archetype,
		badges,
		headline,
		toolWallMs: agg.totals.toolWaitMs,
		toolWaitCount: agg.totals.toolWaitCount,
		avgLatencyMs: agg.totals.latencyCount > 0 ? agg.totals.latencyMs / agg.totals.latencyCount : 0,
		latencySamples: agg.totals.latencyCount,
		hourHistogram: agg.hourHistogram,
		weekdayHistogram: agg.weekdayHistogram,
		busiestHour: hasHourData ? busiestHourIndex : null,
		busiestWeekday: agg.weekdayHistogram.some((v) => v > 0) ? busiestWeekdayIndex : null,
		busiestDay: busiestDayEntry ? { day: busiestDayEntry[0], prompts: busiestDayEntry[1] } : null,
		activeDays: dayKeys.length,
		longestStreak: streak.length,
		bestStreak: streak.days,
		nightPrompts: agg.nightPrompts,
		previous: hasPrevious
			? {
					sessions: prevAgg.totals.sessions,
					prompts: prevAgg.totals.prompts,
					tokens: prevAgg.totals.tokens.totalTokens,
					cost: prevAgg.totals.cost,
				}
			: null,
	};
}

// ---------------------------------------------------------------------------
// Report -> shared text bits
// ---------------------------------------------------------------------------

interface Award {
	emoji: string;
	label: string;
	value: string;
	detail: string;
}

function awards(r: Report): Award[] {
	const out: Award[] = [];
	const tool = r.toolList[0];
	const project = r.projects[0];
	const model = r.models[0];
	const bash = r.bashCommands[0];
	const read = r.readFiles[0];
	const edit = r.editedFiles[0];
	const busiestMonth = [...r.months].sort((a, b) => b.prompts - a.prompts)[0];
	const host = r.fetchHosts[0];
	const skill = r.skills[0];
	const slash = r.slashCommands[0];
	const subagent = r.subagentTypes[0];

	if (tool) {
		out.push({
			emoji: "🧰",
			label: "Most used tool",
			value: tool.name,
			detail: `${fmtInt(tool.calls)} calls · ${pct(tool.calls, r.totals.toolCalls)} of all tool calls`,
		});
	}
	if (project) {
		out.push({
			emoji: "🗂️",
			label: "Home base",
			value: project.name,
			detail: `${fmtInt(project.sessions)} sessions · ${fmtCompact(project.tokens)} tokens`,
		});
	}
	if (model) {
		out.push({
			emoji: "🧠",
			label: "Model of choice",
			value: model.model,
			detail: `${fmtInt(model.messages)} replies · ${fmtCompact(model.tokens)} tokens${
				r.modelsUsed > 1 ? ` · ${r.modelsUsed} models total` : ""
			}`,
		});
	}
	if (bash) {
		out.push({
			emoji: "💻",
			label: "Command you leaned on",
			value: bash.name,
			detail: `${fmtInt(bash.count)} invocations`,
		});
	}
	if (read) {
		out.push({
			emoji: "📖",
			label: "Most revisited file",
			value: shortenPathLeft(read.name, 48),
			detail: `opened ${fmtInt(read.count)} times`,
		});
	}
	if (edit) {
		out.push({
			emoji: "✏️",
			label: "Most edited file",
			value: shortenPathLeft(edit.name, 48),
			detail: `${fmtInt(edit.count)} edits`,
		});
	}
	if (busiestMonth) {
		out.push({
			emoji: "📆",
			label: "Busiest month",
			value: MONTHS[busiestMonth.month],
			detail: `${fmtInt(busiestMonth.prompts)} prompts · ${plural(busiestMonth.sessions, "session")}`,
		});
	}
	if (host) {
		out.push({
			emoji: "🌐",
			label: "Most fetched site",
			value: host.name,
			detail: `${fmtInt(host.count)} fetches`,
		});
	}
	if (skill) {
		out.push({ emoji: "✨", label: "Go-to skill", value: skill.name, detail: `loaded ${times(skill.count)}` });
	}
	if (slash && slash.count >= 2) {
		out.push({ emoji: "⌨️", label: "Go-to command", value: `/${slash.name}`, detail: `run ${times(slash.count)}` });
	}
	if (subagent) {
		out.push({
			emoji: "🧑‍🤝‍🧑",
			label: "Delegation habit",
			value: subagent.name,
			detail: `${fmtInt(r.totals.subagentLaunches)} subagent runs`,
		});
	}
	if (r.busiestHour !== null) {
		out.push({
			emoji: "⏰",
			label: "Peak hour",
			value: `${hourLabel(r.busiestHour)}–${hourLabel((r.busiestHour + 1) % 24)}`,
			detail: `${fmtInt(r.hourHistogram[r.busiestHour])} prompts sent`,
		});
	}
	if (r.busiestDay) {
		out.push({
			emoji: "📅",
			label: "Busiest day",
			value: shortDay(r.busiestDay.day),
			detail: `${fmtInt(r.busiestDay.prompts)} prompts`,
		});
	}
	if (r.biggestSession) {
		out.push({
			emoji: "🧾",
			label: "Biggest session",
			value: `${fmtInt(r.biggestSession.prompts)} prompts`,
			detail: `${fmtInt(r.biggestSession.toolCalls)} tool calls · ${shortDay(localDayKey(r.biggestSession.startedAt))}`,
		});
	}
	if (r.longestStreak > 1) {
		out.push({
			emoji: "🔥",
			label: "Longest streak",
			value: `${r.longestStreak} days`,
			detail: `${shortDay(r.bestStreak[0])} → ${shortDay(r.bestStreak[r.bestStreak.length - 1])}`,
		});
	}
	if (r.totals.prompts > 0) {
		out.push({
			emoji: "🦉",
			label: "Night owl index",
			value: pct(r.nightPrompts, r.totals.prompts),
			detail: `${fmtInt(r.nightPrompts)} prompts between 10pm and 5am`,
		});
	}
	if (r.totals.compactions > 0) {
		out.push({
			emoji: "🗜️",
			label: "Context squeezed",
			value: `${fmtInt(r.totals.compactions)} compactions`,
			detail: `${fmtCompact(r.totals.compactionTokens)} tokens summarized away`,
		});
	}
	return out;
}

function shorten(value: string, max: number): string {
	const pretty = prettyPath(value);
	return pretty.length <= max ? pretty : `…${pretty.slice(pretty.length - (max - 1))}`;
}

/** Keep both ends: useful for regex patterns where prefix and suffix both matter. */
function shortenMiddle(value: string, max = 30): string {
	if (value.length <= max) return value;
	const head = Math.ceil((max - 1) / 2);
	const tail = Math.floor((max - 1) / 2);
	return `${value.slice(0, head)}…${value.slice(value.length - tail)}`;
}

/** Keep the trailing path segments (folder/file) instead of the leading directories. */
function shortenPathLeft(value: string, max = 34): string {
	const pretty = prettyPath(value).replace(/\\/g, "/");
	if (pretty.length <= max) return pretty;
	const parts = pretty.split("/").filter(Boolean);
	if (parts.length <= 2) return pretty;
	let start = parts.length - 2;
	while (start > 0 && parts.slice(start - 1).join("/").length <= max - 2) start -= 1;
	return `…/${parts.slice(start).join("/")}`;
}

function delta(current: number, previous: number): string {
	if (previous <= 0) return "new this year";
	const change = ((current - previous) / previous) * 100;
	if (!Number.isFinite(change)) return "";
	const rounded = Math.round(change);
	if (rounded === 0) return "flat vs last year";
	return `${rounded > 0 ? "+" : ""}${rounded}% vs last year`;
}

function headline(r: Report): string {
	if (r.totals.sessions === 0) return "No Pi sessions found for this year.";
	const bits = [
		`${fmtInt(r.totals.sessions)} sessions`,
		`${fmtInt(r.totals.prompts)} prompts`,
		`${fmtInt(r.totals.toolCalls)} tool calls`,
		`${fmtCompact(r.totals.tokens.totalTokens)} tokens`,
	];
	if (r.totals.cost > 0) bits.push(fmtMoney(r.totals.cost));
	return bits.join(" · ");
}

function emptyState(r: Report): string {
	const years = r.availableYears.length > 0 ? r.availableYears.join(", ") : "none yet";
	return `No sessions recorded in ${r.year}. Years with data: ${years}.`;
}

function summaryMarkdown(r: Report): string {
	if (r.totals.sessions === 0) return emptyState(r);
	const lines = [`**${headline(r)}**`, ""];
	for (const award of awards(r).slice(0, 6)) {
		lines.push(`- ${award.emoji} **${award.label}**: ${award.value} (${award.detail})`);
	}
	return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Markdown rendering (chat transcript + .md file)
// ---------------------------------------------------------------------------

export function renderMarkdown(r: Report): string {
	const lines: string[] = [];
	const title = `Pi Wrapped ${r.year}${r.isCurrentYear ? " (so far)" : ""}`;
	lines.push(`# 🎁 ${title}`);
	lines.push("");
	if (r.totals.sessions === 0) {
		lines.push(emptyState(r));
		return lines.join("\n");
	}

	const generated = new Date(r.generatedAt).toLocaleString("en-US", {
		dateStyle: "medium",
		timeStyle: "short",
	});
	lines.push(`*${headline(r)}*`);
	lines.push("");
	lines.push(`Generated ${generated} from ${fmtInt(r.totals.sessions + r.totals.subagentSessions)} session logs.`);
	lines.push("");
	lines.push(`**You are ${r.archetype.name}** — *${r.archetype.tagline}.*`);
	lines.push("");
	lines.push(r.archetype.blurb);
	lines.push("");

	lines.push("## The numbers");
	lines.push("");
	lines.push("| | |");
	lines.push("|---|---:|");
	lines.push(`| Sessions | ${fmtInt(r.totals.sessions)} |`);
	if (r.totals.subagentSessions > 0) lines.push(`| Subagent sessions | ${fmtInt(r.totals.subagentSessions)} |`);
	lines.push(`| Prompts sent | ${fmtInt(r.totals.prompts)} |`);
	lines.push(`| Assistant replies | ${fmtInt(r.totals.assistantMessages)} |`);
	lines.push(`| Tool calls | ${fmtInt(r.totals.toolCalls)} |`);
	lines.push(`| Tool errors | ${fmtInt(r.totals.toolErrors)} (${pct(r.totals.toolErrors, r.totals.toolResults)} of results) |`);
	lines.push(`| Tokens | ${fmtCompact(r.totals.tokens.totalTokens)} (in ${fmtCompact(r.totals.tokens.input)}, out ${fmtCompact(r.totals.tokens.output)}) |`);
	lines.push(`| Cache reads | ${fmtCompact(r.totals.tokens.cacheRead)} (${pct(r.totals.tokens.cacheRead, r.totals.tokens.cacheRead + r.totals.tokens.input)} hit rate) |`);
	if (r.totals.reasoningTokens > 0) lines.push(`| Reasoning tokens | ${fmtCompact(r.totals.reasoningTokens)} |`);
	if (r.totals.cost > 0) lines.push(`| Estimated spend | ${fmtMoney(r.totals.cost)} |`);
	lines.push(`| Time with Pi | ${fmtDuration(r.totals.activeMs)} across ${fmtInt(r.activeDays)} active days |`);
	lines.push(`| Average session | ${fmtDuration(r.avgSessionMs)} (${fmtInt(r.avgPromptsPerSession)} prompts) |`);
	lines.push(`| Lines written | ${fmtCompact(r.totals.linesAdded)} added, ${fmtCompact(r.totals.linesRemoved)} removed |`);
	lines.push(`| Words | ${fmtCompact(r.totals.userWords)} yours, ${fmtCompact(r.totals.assistantWords)} from Pi |`);
	if (r.avgLatencyMs > 0) lines.push(`| Average first reply | ${fmtLatency(r.avgLatencyMs)} |`);
	if (r.toolWallMs > 0) lines.push(`| Time in tools | ${fmtDuration(r.toolWallMs)} across ${fmtInt(r.toolWaitCount)} calls |`);
	if (r.biggestSession) {
		lines.push(
			`| Busiest session | ${fmtInt(r.biggestSession.prompts)} prompts · ${fmtInt(r.biggestSession.toolCalls)} tool calls on ${shortDay(localDayKey(r.biggestSession.startedAt))} |`,
		);
	}
	if (r.totals.images > 0) lines.push(`| Images attached | ${fmtInt(r.totals.images)} |`);
	if (r.totals.userBash > 0) lines.push(`| Shell commands you ran | ${fmtInt(r.totals.userBash)} |`);
	lines.push("");

	if (r.badges.length > 0) {
		lines.push("## Badges");
		lines.push("");
		for (const badge of r.badges) lines.push(`- **${badge.name}** — ${badge.detail}`);
		lines.push("");
	}

	const awardList = awards(r);
	if (awardList.length > 0) {
		lines.push("## Awards");
		lines.push("");
		lines.push("| | Award | Winner | Why |");
		lines.push("|---|---|---|---|");
		for (const award of awardList) {
			lines.push(`| ${award.emoji} | ${award.label} | **${escapePipes(award.value)}** | ${escapePipes(award.detail)} |`);
		}
		lines.push("");
	}

	if (r.projects.length > 1) {
		lines.push("## Projects");
		lines.push("");
		for (const project of r.projects.slice(0, 20)) {
			lines.push(
				`- **${project.name}** — ${plural(project.sessions, "session")}, ${plural(project.prompts, "prompt")}, ${fmtInt(project.toolCalls)} tool calls, ${fmtCompact(project.tokens)} tokens`,
			);
		}
		lines.push("");
	}

	if (r.models.length > 0) {
		lines.push("## Models");
		lines.push("");
		lines.push("| Model | Replies | Tokens | Cost | Share |");
		lines.push("|---|---:|---:|---:|---:|");
		for (const model of r.models.slice(0, 20)) {
			const share = r.totals.tokens.totalTokens > 0 ? model.tokens / r.totals.tokens.totalTokens : 0;
			lines.push(
				`| ${model.provider}/${model.model} | ${fmtInt(model.messages)} | ${fmtCompact(model.tokens)} | ${fmtMoney(model.cost)} | ${pct(share * 100, 100)} |`,
			);
		}
		if (r.models.length > 20) lines.push(`| …and ${r.models.length - 20} more | | | | |`);
		lines.push("");
	}

	if (r.languages.length > 0 || r.slowTools.length > 0) {
		lines.push("## The craft");
		lines.push("");
		if (r.languages.length > 0) {
			lines.push(`**Languages touched:** ${r.languages.map((l) => `${l.name} (${fmtInt(l.count)})`).join(", ")}`);
			lines.push("");
		}
		lines.push(
			`**Lines written:** ${fmtCompact(r.totals.linesAdded)} added, ${fmtCompact(r.totals.linesRemoved)} removed`,
		);
		lines.push("");
		lines.push(`**Words:** ${fmtCompact(r.totals.userWords)} yours, ${fmtCompact(r.totals.assistantWords)} from Pi`);
		lines.push("");
		if (r.avgLatencyMs > 0) {
			lines.push(`**Average first reply:** ${fmtLatency(r.avgLatencyMs)} (${fmtInt(r.latencySamples)} samples)`);
			lines.push("");
		}
		if (r.slowTools.length > 0) {
			lines.push("**Slowest tools (wall clock):**");
			lines.push("");
			for (const tool of r.slowTools.slice(0, 5)) {
				lines.push(`- ${tool.name} — ${fmtDuration(tool.count)}`);
			}
			lines.push("");
		}
	}

	if (r.months.length > 0) {
		lines.push("## Months");
		lines.push("");
		lines.push("| Month | Sessions | Prompts | Tokens |");
		lines.push("|---|---:|---:|---:|");
		for (const month of r.months) {
			lines.push(
				`| ${MONTHS[month.month]} | ${fmtInt(month.sessions)} | ${fmtInt(month.prompts)} | ${fmtCompact(month.tokens)} |`,
			);
		}
		lines.push("");
	}

	if (r.toolList.length > 0) {
		lines.push("## Tools");
		lines.push("");
		for (const tool of r.toolList.slice(0, 20)) {
			const errorNote = tool.errors > 0 ? `, ${fmtInt(tool.errors)} errors` : "";
			lines.push(`- **${tool.name}** — ${fmtInt(tool.calls)} calls (${pct(tool.calls, r.totals.toolCalls)})${errorNote}`);
		}
		lines.push("");
	}

	const extras: string[] = [];
	if (r.bashCommands.length > 0) extras.push(`**Top command:** \`${r.bashCommands[0].name}\` (${fmtInt(r.bashCommands[0].count)})`);
	if (r.searchPatterns.length > 0) extras.push(`**Top search pattern:** \`${shorten(r.searchPatterns[0].name, 40)}\` (${fmtInt(r.searchPatterns[0].count)})`);
	if (r.fetchHosts.length > 0) extras.push(`**Top site:** ${r.fetchHosts[0].name} (${fmtInt(r.fetchHosts[0].count)})`);
	if (r.webQueries.length > 0) extras.push(`**Top web search:** ${shorten(r.webQueries[0].name, 50)}`);
	if (r.thinking.length > 0) extras.push(`**Thinking levels:** ${r.thinking.map((t) => `${t.name} ×${t.count}`).join(", ")}`);
	if (r.slashCommands.length > 0 && r.slashCommands[0].count >= 2)
		extras.push(`**Top slash command:** /${r.slashCommands[0].name}`);
	if (r.skills.length > 0) extras.push(`**Top skill:** ${r.skills[0].name}`);
	if (extras.length > 0) {
		lines.push("## Habits");
		lines.push("");
		for (const extra of extras) lines.push(`- ${extra}`);
		lines.push("");
	}

	if (r.busiestWeekday !== null) {
		const max = Math.max(...r.weekdayHistogram, 1);
		lines.push("## Week rhythm");
		lines.push("");
		lines.push("```text");
		for (let i = 0; i < 7; i++) {
			const value = r.weekdayHistogram[i];
			const width = Math.round((value / max) * 24);
			lines.push(`${WEEKDAYS[i].slice(0, 3).padEnd(3)} ${"█".repeat(width).padEnd(24)} ${value}`);
		}
		lines.push("```");
		lines.push("");
	}

	if (r.previous) {
		lines.push("## Versus last year");
		lines.push("");
		lines.push(`- Sessions: ${fmtInt(r.totals.sessions)} (${delta(r.totals.sessions, r.previous.sessions)})`);
		lines.push(`- Prompts: ${fmtInt(r.totals.prompts)} (${delta(r.totals.prompts, r.previous.prompts)})`);
		lines.push(`- Tokens: ${fmtCompact(r.totals.tokens.totalTokens)} (${delta(r.totals.tokens.totalTokens, r.previous.tokens)})`);
		if (r.totals.cost > 0 || r.previous.cost > 0) {
			lines.push(`- Spend: ${fmtMoney(r.totals.cost)} (${delta(r.totals.cost, r.previous.cost)})`);
		}
		lines.push("");
	}

	lines.push("---");
	lines.push("*Session time is capped at 12h per session; tokens and costs come from recorded model usage.*");
	return lines.join("\n");
}

function escapePipes(value: string): string {
	return value.replace(/\|/g, "\\|");
}

export function toJsonReport(r: Report): string {
	return JSON.stringify(
		{
			year: r.year,
			generatedAt: new Date(r.generatedAt).toISOString(),
			isCurrentYear: r.isCurrentYear,
			archetype: r.archetype,
			badges: r.badges,
			totals: r.totals,
			cacheHitRate: r.cacheHitRate,
			modelsUsed: r.modelsUsed,
			avgPromptsPerSession: r.avgPromptsPerSession,
			avgTokensPerPrompt: r.avgTokensPerPrompt,
			avgSessionMs: r.avgSessionMs,
			avgLatencyMs: r.avgLatencyMs,
			latencySamples: r.latencySamples,
			toolWallMs: r.toolWallMs,
			toolWaitCount: r.toolWaitCount,
			activeDays: r.activeDays,
			longestStreak: r.longestStreak,
			bestStreak: r.bestStreak,
			nightPrompts: r.nightPrompts,
			busiestHour: r.busiestHour,
			busiestWeekday: r.busiestWeekday,
			busiestDay: r.busiestDay,
			sessions: r.totals.sessions,
			subagentSessions: r.totals.subagentSessions,
			hourHistogram: r.hourHistogram,
			weekdayHistogram: r.weekdayHistogram,
			months: r.months,
			days: r.days,
			languages: r.languages,
			projects: r.projects,
			models: r.models,
			tools: r.toolList,
			bashCommands: r.bashCommands,
			readFiles: r.readFiles,
			editedFiles: r.editedFiles,
			searchPatterns: r.searchPatterns,
			fetchHosts: r.fetchHosts,
			webQueries: r.webQueries,
			subagentTypes: r.subagentTypes,
			skills: r.skills,
			slashCommands: r.slashCommands,
			thinking: r.thinking,
			customTypes: r.customTypes,
			slowTools: r.slowTools,
			previous: r.previous,
			availableYears: r.availableYears,
			sourceDirs: r.sourceDirs.map((dir) => prettyPath(dir)),
		},
		null,
		2,
	);
}

// ---------------------------------------------------------------------------
// HTML rendering
// ---------------------------------------------------------------------------

function rankItems(items: Array<{ name: string; count: number }>, limit = 50): HtmlRankItem[] {
	return items.slice(0, limit).map((item) => ({
		name: item.name,
		value: item.count,
		display: fmtInt(item.count),
		cells: [fmtInt(item.count)],
	}));
}

function oneDecimal(value: number): { value: number; decimals: number } {
	const rounded = Math.round(value * 10) / 10;
	return { value: rounded, decimals: Number.isInteger(rounded) ? 0 : 1 };
}

function intTick(value: number): HtmlTick {
	return { value, decimals: 0 };
}

function compactTick(value: number): HtmlTick {
	if (value >= 1_000_000_000) return { ...oneDecimal(value / 1_000_000_000), suffix: "B" };
	if (value >= 1_000_000) return { ...oneDecimal(value / 1_000_000), suffix: "M" };
	if (value >= 1_000) return { ...oneDecimal(value / 1_000), suffix: "K" };
	return { value, decimals: 0 };
}

function durationTick(ms: number): HtmlTick {
	const hours = ms / 3_600_000;
	if (hours < 1) return { value: Math.max(1, Math.round(ms / 60_000)), decimals: 0, suffix: "m" };
	if (hours < 100) return { ...oneDecimal(hours), suffix: "h" };
	return { value: Math.round(hours), decimals: 0, suffix: "h" };
}

function percentTick(part: number, whole: number): HtmlTick {
	if (whole <= 0) return { value: 0, decimals: 0, suffix: "%" };
	const value = (part / whole) * 100;
	if (value >= 10) return { value: Math.round(value), decimals: 0, suffix: "%" };
	return { value: Math.round(value * 10) / 10, decimals: 1, suffix: "%" };
}

function buildHtmlView(r: Report): HtmlView {
	const generated = new Date(r.generatedAt).toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		year: "numeric",
	});

	const stats: HtmlStat[] = [
		{
			label: "Sessions",
			value: fmtInt(r.totals.sessions),
			tick: intTick(r.totals.sessions),
			note:
				r.totals.subagentSessions > 0
					? `${fmtInt(r.totals.subagentSessions)} subagent sessions`
					: "main sessions",
		},
		{
			label: "Prompts",
			value: fmtInt(r.totals.prompts),
			tick: intTick(r.totals.prompts),
			note: `${r.avgPromptsPerSession.toFixed(1)} per session`,
		},
		{
			label: "Tool calls",
			value: fmtInt(r.totals.toolCalls),
			tick: intTick(r.totals.toolCalls),
			note: `${(r.totals.toolCalls / Math.max(1, r.totals.prompts)).toFixed(1)} per prompt`,
		},
		{
			label: "Tokens",
			value: fmtCompact(r.totals.tokens.totalTokens),
			tick: compactTick(r.totals.tokens.totalTokens),
			note: `${fmtCompact(r.totals.tokens.input)} in · ${fmtCompact(r.totals.tokens.output)} out`,
		},
		{
			label: "Cache hit rate",
			value: pct(r.totals.tokens.cacheRead, r.totals.tokens.cacheRead + r.totals.tokens.input),
			tick: percentTick(r.totals.tokens.cacheRead, r.totals.tokens.cacheRead + r.totals.tokens.input),
			note: `${fmtCompact(r.totals.tokens.cacheRead)} cached reads`,
		},
		{
			label: "Time with Pi",
			value: fmtDuration(r.totals.activeMs),
			tick: durationTick(r.totals.activeMs),
			note: `${fmtInt(r.activeDays)} active days · ${fmtDuration(r.avgSessionMs)} avg`,
		},
		{
			label: "Spend",
			value: r.totals.cost > 0 ? fmtMoney(r.totals.cost) : "—",
			tick: r.totals.cost > 0 ? { value: r.totals.cost, decimals: 2, prefix: "$" } : undefined,
			note: r.totals.cost > 0 ? "recorded usage" : "no priced usage",
		},
	];

	if (r.totals.reasoningTokens > 0) {
		stats.push({
			label: "Reasoning",
			value: fmtCompact(r.totals.reasoningTokens),
			tick: compactTick(r.totals.reasoningTokens),
			note: "tokens spent thinking",
		});
	}
	if (r.totals.images > 0) {
		stats.push({
			label: "Images",
			value: fmtInt(r.totals.images),
			tick: intTick(r.totals.images),
			note: "attached to prompts",
		});
	}
	stats.push({
		label: "Lines written",
		value: fmtCompact(r.totals.linesAdded),
		tick: compactTick(r.totals.linesAdded),
		note: `${fmtCompact(r.totals.linesRemoved)} removed`,
	});
	stats.push({
		label: "Your words",
		value: fmtCompact(r.totals.userWords),
		tick: compactTick(r.totals.userWords),
		note: `Pi wrote ${fmtCompact(r.totals.assistantWords)}`,
	});
	stats.push({
		label: "Time in tools",
		value: fmtDuration(r.toolWallMs),
		tick: durationTick(r.toolWallMs),
		note: `${fmtInt(r.toolWaitCount)} calls`,
	});
	stats.push({
		label: "First reply",
		value: r.avgLatencyMs > 0 ? fmtLatency(r.avgLatencyMs) : "—",
		note: `${fmtInt(r.latencySamples)} samples`,
	});

	const row = (
		title: string,
		groups: Array<{ title: string; headers?: string[]; items: HtmlRankItem[] }>,
		facts?: HtmlFact[],
	): HtmlRankRow => ({
		title,
		groups: groups.filter((group) => group.items.length > 0),
		facts,
	});

	const rankRows: HtmlRankRow[] = [
		row("Where it went", [
			{
				title: "Top tools",
				headers: ["Tool", "Calls", "Errors"],
				items: r.toolList.slice(0, 40).map((tool) => ({
					name: tool.name,
					value: tool.calls,
					display: fmtInt(tool.calls),
					cells: [fmtInt(tool.calls), fmtInt(tool.errors)],
				})),
			},
			{
				title: "Projects",
				headers: ["Project", "Sessions", "Prompts", "Tokens"],
				items: r.projects.slice(0, 40).map((project) => ({
					name: project.name,
					value: project.sessions,
					display: fmtInt(project.sessions),
					cells: [fmtInt(project.sessions), fmtInt(project.prompts), fmtCompact(project.tokens)],
				})),
			},
		]),
		row("Brains and commands", [
			{
				title: "Models",
				headers: ["Model", "Tokens", "Replies", "Cost"],
				items: r.models.map((model) => ({
					name: model.model,
					value: model.tokens,
					display: fmtCompact(model.tokens),
					cells: [fmtCompact(model.tokens), fmtInt(model.messages), fmtMoney(model.cost)],
				})),
			},
			{ title: "Shell commands", headers: ["Command", "Runs"], items: rankItems(r.bashCommands) },
		]),
		row("Files", [
			{
				title: "Files edited",
				headers: ["File", "Edits"],
				items: r.editedFiles.map((file) => ({
					name: shortenPathLeft(file.name, 26),
					full: prettyPath(file.name),
					value: file.count,
					display: fmtInt(file.count),
					cells: [fmtInt(file.count)],
				})),
			},
			{
				title: "Files read",
				headers: ["File", "Reads"],
				items: r.readFiles.map((file) => ({
					name: shortenPathLeft(file.name, 26),
					full: prettyPath(file.name),
					value: file.count,
					display: fmtInt(file.count),
					cells: [fmtInt(file.count)],
				})),
			},
		]),
		row("Searches and sites", [
			{
				title: "Search patterns",
				headers: ["Pattern", "Searches"],
				items: r.searchPatterns.map((pattern) => ({
					name: shortenMiddle(pattern.name, 30),
					full: pattern.name,
					value: pattern.count,
					display: fmtInt(pattern.count),
					cells: [fmtInt(pattern.count)],
				})),
			},
			{ title: "Sites fetched", headers: ["Site", "Fetches"], items: rankItems(r.fetchHosts) },
		]),
		row("Delegation and helpers", [
			{ title: "Subagents", headers: ["Agent", "Runs"], items: rankItems(r.subagentTypes) },
			{ title: "Skills", headers: ["Skill", "Uses"], items: rankItems(r.skills) },
		]),
		row(
			"The craft",
			[
				{ title: "Languages", headers: ["Language", "References"], items: rankItems(r.languages) },
				{
					title: "Slowest tools",
					headers: ["Tool", "Wall clock"],
					items: r.slowTools.map((tool) => ({
						name: tool.name,
						value: tool.count,
						display: fmtDuration(tool.count),
						cells: [fmtDuration(tool.count)],
					})),
				},
			],
			[
				{
					label: "Lines written",
					value: fmtCompact(r.totals.linesAdded),
					note: `${fmtCompact(r.totals.linesRemoved)} removed`,
				},
				{
					label: "Words",
					value: fmtCompact(r.totals.userWords),
					note: `Pi wrote ${fmtCompact(r.totals.assistantWords)}`,
				},
				{
					label: "First reply",
					value: r.avgLatencyMs > 0 ? fmtLatency(r.avgLatencyMs) : "—",
					note: `${fmtInt(r.latencySamples)} samples`,
				},
				{
					label: "Time in tools",
					value: fmtDuration(r.toolWallMs),
					note: `${fmtInt(r.toolWaitCount)} calls`,
				},
			],
		),
	];

	const weekdays: HtmlRankItem[] = WEEKDAYS.map((name, index) => ({
		name,
		value: r.weekdayHistogram[index],
		display: fmtInt(r.weekdayHistogram[index]),
		cells: [fmtInt(r.weekdayHistogram[index])],
	}));

	const compare: HtmlCompare[] | null = r.previous
		? [
				{
					label: "Sessions",
					value: fmtInt(r.totals.sessions),
					delta: delta(r.totals.sessions, r.previous.sessions),
				},
				{
					label: "Prompts",
					value: fmtInt(r.totals.prompts),
					delta: delta(r.totals.prompts, r.previous.prompts),
				},
				{
					label: "Tokens",
					value: fmtCompact(r.totals.tokens.totalTokens),
					delta: delta(r.totals.tokens.totalTokens, r.previous.tokens),
				},
				{
					label: "Spend",
					value: fmtMoney(r.totals.cost),
					delta: delta(r.totals.cost, r.previous.cost),
				},
			]
		: null;

	const standfirst =
		r.totals.sessions === 0
			? `Nothing wrapped for ${r.year} yet.`
			: [
					`${fmtInt(r.totals.sessions)} sessions, ${fmtInt(r.totals.prompts)} prompts and ${fmtInt(r.totals.toolCalls)} tool calls.`,
					`${fmtCompact(r.totals.tokens.totalTokens)} tokens crossed the wire${r.totals.cost > 0 ? `, for ${fmtMoney(r.totals.cost)}` : ""}.`,
				].join(" ");

	return {
		year: r.year,
		kicker: "Pi Wrapped · Year in review",
		headlineStat: r.headline,
		standfirst,
		meta: r.totals.sessions === 0 ? `No sessions in ${r.year}` : generated,
		emptyText: r.totals.sessions === 0 ? emptyState(r) : null,
		archetype: r.archetype,
		stats,
		awards: awards(r).map((award) => ({ label: award.label, value: award.value, detail: award.detail })),
		badges: r.badges,
		highlights: [
			{
				label: "Longest streak",
				value: `${fmtInt(r.longestStreak)} days`,
				note: `${fmtInt(r.activeDays)} active days`,
			},
			{
				label: "Peak hour",
				value: r.busiestHour !== null ? hourLabel(r.busiestHour) : "—",
				note: r.busiestHour !== null ? `${fmtInt(r.hourHistogram[r.busiestHour])} prompts` : "no timing data",
			},
			{
				label: "Night owl",
				value: pct(r.nightPrompts, r.totals.prompts),
				note: "prompts 10pm–5am",
			},
			{
				label: "Busiest day",
				value: r.busiestDay ? shortDay(r.busiestDay.day) : "—",
				note: r.busiestDay ? `${fmtInt(r.busiestDay.prompts)} prompts` : "no activity",
			},
		],
		rankRows,
		months: Array.from({ length: 12 }, (_, index) => {
			const month = r.months.find((entry) => entry.month === index);
			return {
				label: MONTHS[index],
				prompts: month?.prompts ?? 0,
				sessions: month?.sessions ?? 0,
				tokens: month?.tokens ?? 0,
				cost: month?.cost ?? 0,
			};
		}),
		days: r.days,
		hourHistogram: r.hourHistogram,
		peakHour: r.busiestHour,
		weekdays,
		busiestWeekday: r.busiestWeekday !== null ? WEEKDAYS[r.busiestWeekday] : null,
		thinking: rankItems(r.thinking),
		compare,
	};
}

export function renderHtml(r: Report): string {
	return renderHtmlArtifact(buildHtmlView(r));
}

export function renderCard(r: Report): string {
	return renderShareCard(buildHtmlView(r));
}

// ---------------------------------------------------------------------------
// Command
// ---------------------------------------------------------------------------

type OutputFormat = "chat" | "md" | "html" | "card" | "json" | "serve";

const FORMAT_LABELS: Array<{ label: string; value: OutputFormat }> = [
	{ label: "Serve in browser (local URL)", value: "serve" },
	{ label: "Chat transcript (markdown)", value: "chat" },
	{ label: "Markdown file", value: "md" },
];
function parseYear(value: string): number | null {
	const trimmed = value.trim();
	if (!/^\d{4}$/.test(trimmed)) return null;
	const year = Number(trimmed);
	if (year < 1970 || year > 2100) return null;
	return year;
}

function parseArgs(args: string): { year: number | null; format: OutputFormat | null } {
	let year: number | null = null;
	let format: OutputFormat | null = null;
	for (const token of args.split(/\s+/)) {
		const clean = token.trim().toLowerCase();
		if (!clean) continue;
		const parsedYear = parseYear(clean);
		if (parsedYear) {
			year = parsedYear;
			continue;
		}
		if (clean === "chat" || clean === "markdown" || clean === "md") format = clean === "chat" ? "chat" : "md";
		else if (clean === "serve" || clean === "open" || clean === "browser") format = "serve";
	}
	return { year, format };
}

async function chooseFormat(ctx: ExtensionCommandContext): Promise<OutputFormat | null> {
	const labels = FORMAT_LABELS.map((f) => f.label);
	const choice = await ctx.ui.select("Pi Wrapped — how should I show the results?", labels);
	if (choice === undefined) return null;
	return FORMAT_LABELS.find((f) => f.label === choice)?.value ?? "chat";
}

async function resolveYear(
	year: number | null,
	ctx: ExtensionCommandContext,
): Promise<number | null | "cancel"> {
	if (year) return year;
	const current = new Date().getFullYear();
	if (!ctx.hasUI) return current;
	const answer = await ctx.ui.input(`Year to wrap (blank = ${current}):`, String(current));
	if (answer === undefined) return "cancel";
	const trimmed = answer.trim();
	if (!trimmed) return current;
	const parsed = parseYear(trimmed);
	if (!parsed) {
		ctx.ui.notify(`"${trimmed}" is not a 4-digit year; using ${current}.`, "warning");
		return current;
	}
	return parsed;
}

function writeReportFile(cwd: string, name: string, content: string): string {
	const path = join(cwd, name);
	writeFileSync(path, content, "utf8");
	return path;
}

function openArtifact(pi: ExtensionAPI, path: string): void {
	const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
	void pi.exec(command, [path]).catch(() => {
		// Opening is best-effort; the path is also printed.
	});
}

function generate(year: number, knownCommands?: Set<string>): Report {
	const scan = scanSessions();
	const report = buildReport(scan.sessions, year, Date.now(), knownCommands);
	report.sourceDirs = scan.dirs;
	return report;
}

function commandNames(pi: ExtensionAPI): Set<string> {
	try {
		return new Set(pi.getCommands().map((command) => command.name));
	} catch {
		return new Set();
	}
}

interface ServedArtifacts {
	report: string;
	card: string;
	markdown: string;
	json: string;
}

let servedArtifacts: ServedArtifacts | null = null;
let artifactServer: Server | null = null;
let artifactServerUrl = "";

function closeArtifactServer(): void {
	if (artifactServer) {
		artifactServer.close();
		artifactServer = null;
		artifactServerUrl = "";
		servedArtifacts = null;
	}
}

async function serveArtifacts(artifacts: ServedArtifacts): Promise<string> {
	servedArtifacts = artifacts;
	if (artifactServer && artifactServerUrl) return artifactServerUrl;

	return await new Promise<string>((resolve, reject) => {
		const server = createServer((request, response) => {
			const data = servedArtifacts;
			if (!data) {
				response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
				response.end("Nothing wrapped yet.");
				return;
			}
			const path = (request.url ?? "/").split("?")[0];
			const send = (body: string, type: string): void => {
				response.writeHead(200, { "content-type": type, "cache-control": "no-store" });
				response.end(body);
			};
			switch (path) {
				case "/":
				case "/report":
				case "/report.html":
					send(data.report, "text/html; charset=utf-8");
					break;
				case "/card":
				case "/card.html":
					send(data.card, "text/html; charset=utf-8");
					break;
				case "/data.json":
					send(data.json, "application/json; charset=utf-8");
					break;
				case "/report.md":
					send(data.markdown, "text/markdown; charset=utf-8");
					break;
				case "/favicon.ico":
					response.writeHead(204);
					response.end();
					break;
				case "/shutdown":
					response.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
					response.end("stopped");
					setTimeout(() => closeArtifactServer(), 50);
					break;
				default:
					response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
					response.end("Not found");
			}
		});
		server.on("error", reject);
		// PI_WRAPPED_PORT can pin the port; 0 picks a free one.
		const port = Number(process.env.PI_WRAPPED_PORT ?? 0);
		server.listen(Number.isFinite(port) ? port : 0, "127.0.0.1", () => {
			const address = server.address() as AddressInfo;
			artifactServer = server;
			artifactServerUrl = `http://127.0.0.1:${address.port}`;
			resolve(artifactServerUrl);
		});
	});
}

function buildArtifacts(report: Report): ServedArtifacts {
	return {
		report: renderHtml(report),
		card: renderCard(report),
		markdown: renderMarkdown(report),
		json: toJsonReport(report),
	};
}

const wrappedParameters = {
	type: "object",
	properties: {
		year: {
			type: "number",
			description: "4-digit year to wrap, for example 2025. Defaults to the current year.",
		},
		format: {
			type: "string",
			enum: ["chat", "md", "html", "card", "json", "serve"],
			description:
				"chat returns the report as markdown in the tool result. md, html, card and json write pi-wrapped-<year>.<ext> into the working directory. serve starts a local server and returns its URL.",
		},
	},
	additionalProperties: false,
} as unknown as TSchema;

type WrappedArgs = { year?: number; format?: OutputFormat };

export default function piWrapped(pi: ExtensionAPI) {
	pi.registerTool({
		name: "pi_wrapped",
		label: "Pi Wrapped",
		description:
			"Generate a year-in-review of the user's local Pi usage: sessions, prompts, tools, projects, models, tokens, spend, subagents, skills and work-time habits. Use when the user asks for their Pi Wrapped, yearly recap or usage stats.",
		promptSnippet: "Summarize the user's Pi usage for a year from local session logs",
		parameters: wrappedParameters,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const input = (params ?? {}) as WrappedArgs;
			const requested =
				typeof input.year === "number" && Number.isFinite(input.year)
					? Math.round(input.year)
					: new Date().getFullYear();
			const year = requested >= 1970 && requested <= 2100 ? requested : new Date().getFullYear();
			const format: OutputFormat = input.format ?? "chat";
			const report = generate(year, commandNames(pi));

			if (format === "chat") {
				return {
					content: [{ type: "text" as const, text: renderMarkdown(report) }],
					details: { year, format, sessions: report.totals.sessions },
				};
			}

			if (format === "serve") {
				if (!ctx.hasUI) {
					const path = writeReportFile(ctx.cwd, `pi-wrapped-${year}.html`, renderHtml(report));
					return {
						content: [{ type: "text" as const, text: `Wrote ${prettyPath(path)}` }],
						details: { year, format, sessions: report.totals.sessions, path },
					};
				}
				const url = await serveArtifacts(buildArtifacts(report));
				return {
					content: [
						{
							type: "text" as const,
							text: `Serving Pi Wrapped ${year} at ${url}\nCard: ${url}/card\nJSON: ${url}/data.json\n\n${summaryMarkdown(report)}`,
						},
					],
					details: { year, format, sessions: report.totals.sessions, url },
				};
			}

			const artifact =
				format === "html"
					? { name: `pi-wrapped-${year}.html`, content: renderHtml(report) }
					: format === "card"
						? { name: `pi-wrapped-${year}.card.html`, content: renderCard(report) }
						: format === "json"
							? { name: `pi-wrapped-${year}.json`, content: toJsonReport(report) }
							: { name: `pi-wrapped-${year}.md`, content: renderMarkdown(report) };
			const path = writeReportFile(ctx.cwd, artifact.name, artifact.content);
			return {
				content: [
					{
						type: "text" as const,
						text: `Wrote ${prettyPath(path)}\n\n${summaryMarkdown(report)}`,
					},
				],
				details: { year, format, sessions: report.totals.sessions, path },
			};
		},
	});

	pi.on("session_shutdown", () => {
		closeArtifactServer();
	});

	pi.registerCommand("wrapped", {
		description: "Pi Wrapped: your year in tools, projects, models and tokens",
		getArgumentCompletions: (prefix: string) => {
			const current = new Date().getFullYear();
			const values = [String(current), String(current - 1), "chat", "serve", "md"].filter(
				(value) => value.startsWith(prefix),
			);
			return values.length > 0 ? values.map((value) => ({ value, label: value })) : null;
		},
		handler: async (args, ctx) => {
			const parsed = parseArgs(args ?? "");
			const format = parsed.format ?? (ctx.hasUI ? await chooseFormat(ctx) : "md");
			if (!format) return;
			const year = await resolveYear(parsed.year, ctx);
			if (year === "cancel") return;

			ctx.ui.setStatus("pi-wrapped", "Crunching session logs…");
			let report: Report;
			try {
				report = generate(year, commandNames(pi));
			} catch (error) {
				ctx.ui.setStatus("pi-wrapped", undefined);
				ctx.ui.notify(`Pi Wrapped failed: ${error instanceof Error ? error.message : String(error)}`, "error");
				return;
			}
			ctx.ui.setStatus("pi-wrapped", undefined);

			const markdown = renderMarkdown(report);

			if (format === "chat") {
				if (ctx.hasUI) {
					pi.sendMessage({ customType: "pi-wrapped", content: markdown, display: true });
				} else {
					console.log(markdown);
				}
				return;
			}

			if (format === "serve") {
				if (!ctx.hasUI) {
					const path = writeReportFile(ctx.cwd, `pi-wrapped-${year}.html`, renderHtml(report));
					console.log(path);
					return;
				}
				try {
					const url = await serveArtifacts(buildArtifacts(report));
					if (ctx.hasUI) {
						ctx.ui.notify(`Pi Wrapped at ${url}  ·  card ${url}/card`, "info");
						openArtifact(pi, url);
					} else {
						console.log(`${url}\n${url}/card`);
					}
				} catch (error) {
					ctx.ui.notify(
						`Could not start server: ${error instanceof Error ? error.message : String(error)}`,
						"error",
					);
				}
				return;
			}

			if (format === "md") {
				const path = writeReportFile(ctx.cwd, `pi-wrapped-${year}.md`, markdown);
				if (ctx.hasUI) {
					ctx.ui.notify(`Wrote ${prettyPath(path)}`, "info");
				} else {
					console.log(path);
				}
			}
		},
	});
}
