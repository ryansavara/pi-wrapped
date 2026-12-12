#!/usr/bin/env node
/**
 * Preview Pi Wrapped without starting Pi.
 *
 *   node scripts/preview.mjs [year]
 *
 * Writes /tmp/pi-wrapped-<year>.{md,html,card.html,json}.
 */
import { writeFileSync } from "node:fs";
import { buildReport, renderCard, renderHtml, renderMarkdown, scanSessions, toJsonReport } from "../extensions/pi-wrapped.ts";

const year = Number(process.argv[2]) || new Date().getFullYear();
const scan = scanSessions();
const report = buildReport(scan.sessions, year);
report.sourceDirs = scan.dirs;

const markdown = renderMarkdown(report);
const html = renderHtml(report);
const card = renderCard(report);
const json = toJsonReport(report);

writeFileSync(`/tmp/pi-wrapped-${year}.md`, markdown, "utf8");
writeFileSync(`/tmp/pi-wrapped-${year}.html`, html, "utf8");
writeFileSync(`/tmp/pi-wrapped-${year}.card.html`, card, "utf8");
writeFileSync(`/tmp/pi-wrapped-${year}.json`, json, "utf8");

console.log(markdown);
console.error(`\nScanned ${scan.files} files in ${scan.dirs.join(", ")}`);
console.error(`Wrote /tmp/pi-wrapped-${year}.{md,html,card.html,json}`);
