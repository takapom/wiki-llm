#!/usr/bin/env node

const path = require("node:path");

const {
  formatTimestamp,
  getWikiPages,
  loadConfig,
  normalizeArray,
  rootDir,
  toPosix,
  writeFile
} = require("./lib/wiki");

const config = loadConfig();
const pages = getWikiPages();

const groups = new Map();
for (const [type, meta] of Object.entries(config.pageTypes)) {
  groups.set(type, {
    label: meta.label,
    dir: meta.dir,
    pages: []
  });
}
groups.set("unclassified", {
  label: "Unclassified",
  dir: null,
  pages: []
});

for (const page of pages) {
  const type = page.data.type;
  const group = groups.get(type) || groups.get("unclassified");
  group.pages.push(page);
}

for (const group of groups.values()) {
  group.pages.sort((a, b) => {
    const titleA = String(a.data.title || a.relativePath);
    const titleB = String(b.data.title || b.relativePath);
    return titleA.localeCompare(titleB);
  });
}

const generatedAt = formatTimestamp();
const lines = [
  "# Wiki Index",
  "",
  "Read this file first when answering questions against the wiki.",
  "",
  `- Repository SoT: [${config.sourceOfTruth}](../${config.sourceOfTruth})`,
  "- Knowledge source layer: [../raw/](../raw/)",
  "- Extracted artifact layer: [../extracted/](../extracted/)",
  "- Operations log: [log.md](log.md)",
  `- Last rebuilt: ${generatedAt}`,
  `- Page count: ${pages.length}`,
  ""
];

for (const [type, group] of groups.entries()) {
  if (!group.pages.length && type === "unclassified") {
    continue;
  }

  lines.push(`## ${group.label}`);
  lines.push("");

  if (!group.pages.length) {
    lines.push("- No pages yet.");
    lines.push("");
    continue;
  }

  for (const page of group.pages) {
    const title = page.data.title || path.basename(page.relativePath, ".md");
    const summary = page.data.summary || "No summary provided.";
    const updated = page.data.updated || "unknown";
    const sourceCount = normalizeArray(page.data.source_ids).length;
    const relativeToWiki = toPosix(path.relative(path.join(rootDir, "wiki"), page.absolutePath));
    const meta = [`updated: ${updated}`];
    if (sourceCount > 0) {
      meta.push(`sources: ${sourceCount}`);
    }
    meta.push(`status: ${page.data.status || "unknown"}`);
    lines.push(`- [${title}](${relativeToWiki}) - ${summary} (${meta.join("; ")})`);
  }

  lines.push("");
}

writeFile(config.specialFiles.index, `${lines.join("\n").trimEnd()}\n`);
console.log(`Rebuilt ${config.specialFiles.index} with ${pages.length} pages.`);
