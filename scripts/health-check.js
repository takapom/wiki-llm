#!/usr/bin/env node

const path = require("node:path");
const { execFileSync } = require("node:child_process");

const {
  extractLinks,
  formatTimestamp,
  formatTimestampForFilename,
  getWikiPages,
  loadConfig,
  normalizeArray,
  resolveMarkdownTarget,
  rootDir,
  slugify,
  toPosix,
  writeFile
} = require("./lib/wiki");

const config = loadConfig();
const requiredFields = config.requiredFrontmatter;
const pages = getWikiPages();
const pageByRelativePath = new Map(pages.map((page) => [page.relativePath, page]));
const stemToPages = new Map();

for (const page of pages) {
  const stem = path.basename(page.relativePath, ".md");
  if (!stemToPages.has(stem)) {
    stemToPages.set(stem, []);
  }
  stemToPages.get(stem).push(page);
}

const inboundCount = new Map(pages.map((page) => [page.relativePath, 0]));
const brokenMarkdownReferences = [];
const missingWikiPageCandidates = new Map();
const missingFrontmatter = [];
const missingSourceAttribution = [];
const lowLinkPages = [];
const draftPages = [];

for (const page of pages) {
  const { markdownLinks, wikiLinks } = extractLinks(page);
  const resolvedTargets = [];

  for (const targetPath of markdownLinks) {
    const resolved = resolveMarkdownTarget(page, targetPath);
    if (!resolved) {
      continue;
    }
    if (!pageByRelativePath.has(resolved)) {
      brokenMarkdownReferences.push({
        from: page.relativePath,
        target: targetPath
      });
      continue;
    }
    resolvedTargets.push(resolved);
  }

  for (const wikiTarget of wikiLinks) {
    let resolved = null;
    if (wikiTarget.includes("/")) {
      const normalized = wikiTarget.endsWith(".md") ? wikiTarget : `${wikiTarget}.md`;
      resolved = toPosix(path.join(config.wikiRoot, normalized));
    } else {
      const candidates = stemToPages.get(slugify(wikiTarget)) || stemToPages.get(wikiTarget) || [];
      if (candidates.length === 1) {
        resolved = candidates[0].relativePath;
      }
    }

    if (!resolved || !pageByRelativePath.has(resolved)) {
      const key = wikiTarget.trim();
      if (!missingWikiPageCandidates.has(key)) {
        missingWikiPageCandidates.set(key, []);
      }
      missingWikiPageCandidates.get(key).push(page.relativePath);
      continue;
    }
    resolvedTargets.push(resolved);
  }

  for (const field of requiredFields) {
    const value = page.data[field];
    const isEmptyArray = Array.isArray(value) && value.length === 0;
    const allowEmptyArray = page.data.type === "health-check" && field === "source_ids";
    if (value === undefined || value === "" || (isEmptyArray && !allowEmptyArray)) {
      missingFrontmatter.push({
        page: page.relativePath,
        field
      });
    }
  }

  if (page.data.type !== "health-check" && normalizeArray(page.data.source_ids).length === 0) {
    missingSourceAttribution.push(page.relativePath);
  }

  if (page.data.type !== "health-check" && page.data.status === "draft") {
    draftPages.push(page.relativePath);
  }

  if (page.data.type !== "health-check" && new Set(resolvedTargets).size === 0) {
    lowLinkPages.push(page.relativePath);
  }

  for (const target of new Set(resolvedTargets)) {
    inboundCount.set(target, (inboundCount.get(target) || 0) + 1);
  }
}

const orphanPages = pages
  .filter((page) => page.data.type !== "health-check")
  .filter((page) => (inboundCount.get(page.relativePath) || 0) === 0)
  .map((page) => page.relativePath)
  .sort((a, b) => a.localeCompare(b));

lowLinkPages.sort((a, b) => a.localeCompare(b));
draftPages.sort((a, b) => a.localeCompare(b));

const missingWikiPages = Array.from(missingWikiPageCandidates.entries()).sort((a, b) => a[0].localeCompare(b[0]));

const generatedAt = formatTimestamp();
const fileTimestamp = formatTimestampForFilename();
const reportRelativePath = path.join(
  config.pageTypes["health-check"].dir,
  `${fileTimestamp}-health-check.md`
);

const reportLines = [
  "---",
  `title: Health Check ${generatedAt}`,
  "type: health-check",
  "summary: Structural lint report with prompts for semantic review and follow-up investigation.",
  "status: draft",
  `updated: ${generatedAt}`,
  "source_ids: []",
  "---",
  "",
  `# Health Check ${generatedAt}`,
  "",
  "## Summary",
  "",
  `- Pages scanned: ${pages.length}`,
  `- Orphan pages: ${orphanPages.length}`,
  `- Broken markdown references: ${brokenMarkdownReferences.length}`,
  `- Missing wiki page candidates: ${missingWikiPages.length}`,
  `- Pages with no outbound internal links: ${lowLinkPages.length}`,
  `- Missing frontmatter fields: ${missingFrontmatter.length}`,
  `- Pages missing source attribution: ${missingSourceAttribution.length}`,
  `- Draft pages: ${draftPages.length}`,
  "",
  "## Orphan Pages",
  ""
];

if (!orphanPages.length) {
  reportLines.push("- None detected.");
} else {
  for (const page of orphanPages) {
    reportLines.push(`- [${path.basename(page)}](../${path.relative(config.pageTypes["health-check"].dir, page).split(path.sep).join("/")})`);
  }
}

reportLines.push("", "## Broken Markdown References", "");
if (!brokenMarkdownReferences.length) {
  reportLines.push("- None detected.");
} else {
  for (const item of brokenMarkdownReferences) {
    reportLines.push(`- ${item.from} -> ${item.target}`);
  }
}

reportLines.push("", "## Missing Wiki Page Candidates", "");
if (!missingWikiPages.length) {
  reportLines.push("- None detected.");
} else {
  for (const [target, refs] of missingWikiPages) {
    reportLines.push(`- [[${target}]] referenced from: ${refs.join(", ")}`);
  }
}

reportLines.push("", "## Pages With No Outbound Internal Links", "");
if (!lowLinkPages.length) {
  reportLines.push("- None detected.");
} else {
  for (const page of lowLinkPages) {
    reportLines.push(`- ${page}`);
  }
}

reportLines.push("", "## Missing Frontmatter", "");
if (!missingFrontmatter.length) {
  reportLines.push("- None detected.");
} else {
  for (const item of missingFrontmatter) {
    reportLines.push(`- ${item.page} is missing \`${item.field}\``);
  }
}

reportLines.push("", "## Missing Source Attribution", "");
if (!missingSourceAttribution.length) {
  reportLines.push("- None detected.");
} else {
  for (const page of missingSourceAttribution) {
    reportLines.push(`- ${page}`);
  }
}

reportLines.push(
  "",
  "## Draft Pages",
  ""
);
if (!draftPages.length) {
  reportLines.push("- None detected.");
} else {
  for (const page of draftPages) {
    reportLines.push(`- ${page}`);
  }
}

reportLines.push(
  "",
  "## Manual Review Required",
  "",
  "- Review semantic contradictions between related pages and note them explicitly instead of silently overwriting claims.",
  "- Check whether newer sources supersede older claims and update the affected synthesis pages.",
  "- Decide whether missing wiki page candidates should become concept or entity pages.",
  "- Record additional research questions, likely web-search tasks, and candidate new sources.",
  "- After fixing issues, rebuild `wiki/index.md` and append a `lint` event to `wiki/log.md`."
);

writeFile(reportRelativePath, `${reportLines.join("\n")}\n`);
execFileSync(process.execPath, [path.join(rootDir, "scripts/build-index.js")], {
  stdio: "inherit"
});
console.log(`Wrote health check report to ${toPosix(reportRelativePath)}.`);
