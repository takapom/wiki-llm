#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "../..");

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function loadConfig() {
  const configPath = path.join(rootDir, "config/wiki.config.json");
  return JSON.parse(fs.readFileSync(configPath, "utf8"));
}

function toPosix(inputPath) {
  return inputPath.split(path.sep).join("/");
}

function walkMarkdownFiles(dirPath) {
  const output = [];
  if (!fs.existsSync(dirPath)) {
    return output;
  }

  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const absolutePath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      output.push(...walkMarkdownFiles(absolutePath));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith(".md")) {
      output.push(absolutePath);
    }
  }

  return output.sort((a, b) => a.localeCompare(b));
}

function normalizeSourcePath(inputPath) {
  const absolutePath = path.isAbsolute(inputPath)
    ? inputPath
    : path.join(rootDir, inputPath);
  return toPosix(path.relative(rootDir, absolutePath));
}

function stripQuotes(value) {
  const match = value.match(/^["'](.*)["']$/);
  return match ? match[1] : value;
}

function parseScalar(rawValue) {
  const value = rawValue.trim();
  if (!value) {
    return "";
  }
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  if (/^-?\d+(\.\d+)?$/.test(value)) {
    return Number(value);
  }
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1).trim();
    if (!inner) {
      return [];
    }
    return inner.split(",").map((item) => stripQuotes(item.trim())).filter(Boolean);
  }
  return stripQuotes(value);
}

function parseFrontmatter(markdown) {
  if (!markdown.startsWith("---\n")) {
    return { data: {}, body: markdown };
  }

  const endIndex = markdown.indexOf("\n---\n", 4);
  if (endIndex === -1) {
    return { data: {}, body: markdown };
  }

  const frontmatter = markdown.slice(4, endIndex).split("\n");
  const body = markdown.slice(endIndex + 5);
  const data = {};
  let currentKey = null;

  for (const line of frontmatter) {
    if (!line.trim()) {
      continue;
    }

    const listMatch = line.match(/^\s*-\s+(.*)$/);
    if (listMatch && currentKey) {
      if (!Array.isArray(data[currentKey])) {
        data[currentKey] = [];
      }
      data[currentKey].push(parseScalar(listMatch[1]));
      continue;
    }

    const keyMatch = line.match(/^([A-Za-z0-9_-]+):(?:\s*(.*))?$/);
    if (!keyMatch) {
      currentKey = null;
      continue;
    }

    const [, key, rawValue = ""] = keyMatch;
    if (rawValue === "") {
      data[key] = [];
      currentKey = key;
      continue;
    }

    data[key] = parseScalar(rawValue);
    currentKey = key;
  }

  return { data, body };
}

function normalizeArray(value) {
  if (Array.isArray(value)) {
    return value.filter(Boolean).map(String);
  }
  if (value === undefined || value === null || value === "") {
    return [];
  }
  return [String(value)];
}

function readMarkdownPage(absolutePath) {
  const markdown = fs.readFileSync(absolutePath, "utf8");
  const { data, body } = parseFrontmatter(markdown);
  return {
    absolutePath,
    relativePath: toPosix(path.relative(rootDir, absolutePath)),
    markdown,
    body,
    data
  };
}

function getWikiPages() {
  const config = loadConfig();
  const wikiRoot = path.join(rootDir, config.wikiRoot);
  const specialPaths = new Set(
    Object.values(config.specialFiles).map((relativePath) => toPosix(relativePath))
  );

  return walkMarkdownFiles(wikiRoot)
    .map(readMarkdownPage)
    .filter((page) => !specialPaths.has(page.relativePath));
}

function slugify(input) {
  return String(input)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

function formatDate(date = new Date()) {
  return formatTimestamp(date).slice(0, 10);
}

function formatTimestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());

  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absOffset = Math.abs(offsetMinutes);
  const offsetHours = pad(Math.floor(absOffset / 60));
  const offsetRest = pad(absOffset % 60);

  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}${sign}${offsetHours}:${offsetRest}`;
}

function formatTimestampForFilename(date = new Date()) {
  return formatTimestamp(date).replace(/:/g, "-");
}

function resolveMarkdownTarget(sourcePage, targetPath) {
  if (!targetPath || targetPath.startsWith("http://") || targetPath.startsWith("https://")) {
    return null;
  }

  const cleanTarget = targetPath.split("#")[0];
  if (!cleanTarget.endsWith(".md")) {
    return null;
  }

  const sourceDir = path.dirname(sourcePage.absolutePath);
  const absoluteTarget = path.resolve(sourceDir, cleanTarget);
  return toPosix(path.relative(rootDir, absoluteTarget));
}

function extractLinks(page) {
  const markdownLinks = [];
  const wikiLinks = [];

  const markdownLinkRegex = /\[[^\]]+\]\(([^)]+)\)/g;
  let markdownMatch;
  while ((markdownMatch = markdownLinkRegex.exec(page.body)) !== null) {
    markdownLinks.push(markdownMatch[1]);
  }

  const wikiLinkRegex = /\[\[([^\]#|]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
  let wikiMatch;
  while ((wikiMatch = wikiLinkRegex.exec(page.body)) !== null) {
    wikiLinks.push(wikiMatch[1].trim());
  }

  return { markdownLinks, wikiLinks };
}

function writeFile(relativePath, content) {
  const absolutePath = path.join(rootDir, relativePath);
  ensureDir(path.dirname(absolutePath));
  fs.writeFileSync(absolutePath, content);
  return absolutePath;
}

function classifySourcePath(inputPath) {
  const config = loadConfig();
  const relativePath = normalizeSourcePath(inputPath);
  const extension = path.extname(relativePath).toLowerCase();

  for (const [name, meta] of Object.entries(config.sourceProfiles || {})) {
    if ((meta.extensions || []).includes(extension)) {
      return { name, extension, meta };
    }
  }

  return {
    name: "unknown",
    extension,
    meta: {}
  };
}

module.exports = {
  classifySourcePath,
  ensureDir,
  extractLinks,
  formatDate,
  formatTimestamp,
  formatTimestampForFilename,
  getWikiPages,
  loadConfig,
  normalizeArray,
  normalizeSourcePath,
  parseFrontmatter,
  readMarkdownPage,
  resolveMarkdownTarget,
  rootDir,
  slugify,
  toPosix,
  walkMarkdownFiles,
  writeFile
};
