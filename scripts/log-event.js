#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");

const { formatTimestamp, loadConfig, rootDir, toPosix } = require("./lib/wiki");

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const current = argv[index];
    if (!current.startsWith("--")) {
      continue;
    }
    const key = current.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
      continue;
    }
    args[key] = next;
    index += 1;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!args.kind || !args.title) {
  console.error("Usage: node scripts/log-event.js --kind <kind> --title <title> [--summary <text>] [--pages <csv>] [--sources <csv>]");
  process.exit(1);
}

const config = loadConfig();
const logPath = path.join(rootDir, config.specialFiles.log);
const timestamp = args.timestamp || formatTimestamp();
const pages = (args.pages || "")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean)
  .map((item) => toPosix(item.replace(/^wiki\//, "")));
const sources = (args.sources || "")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);

let content = "";
if (fs.existsSync(logPath)) {
  content = fs.readFileSync(logPath, "utf8").trimEnd();
}

if (!content) {
  content = "# Operations Log\n\nAppend-only timeline of ingests, queries, health checks, and schema updates.";
}

const entryLines = [
  "",
  "",
  `## [${timestamp}] ${args.kind} | ${args.title}`,
  "",
  `- summary: ${args.summary || "n/a"}`,
  `- pages: ${pages.length ? pages.join(", ") : "n/a"}`,
  `- sources: ${sources.length ? sources.join(", ") : "n/a"}`
];

fs.writeFileSync(logPath, `${content}${entryLines.join("\n")}\n`);
console.log(`Appended ${args.kind} event to ${config.specialFiles.log}.`);

