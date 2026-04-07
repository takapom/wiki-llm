#!/usr/bin/env node

const path = require("node:path");

const {
  classifySourcePath,
  normalizeSourcePath,
  rootDir
} = require("./lib/wiki");

const {
  normalizeOfficeSource
} = require("../skills/office-source-normalizer/scripts/lib/office-normalizer");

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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.source) {
    console.error("Usage: node scripts/normalize-source.js --source <path> [--force]");
    process.exit(1);
  }

  const sourcePath = normalizeSourcePath(args.source);
  const profile = classifySourcePath(sourcePath);

  if (profile.name === "extracted-office") {
    const result = await normalizeOfficeSource({
      sourcePath,
      force: Boolean(args.force)
    });
    console.log(JSON.stringify({
      source: sourcePath,
      profile: profile.name,
      skill: profile.meta.skill || null,
      extractedPath: result.relativeOutputDir,
      canonicalPath: result.relativeCanonicalPath,
      manifestPath: result.relativeManifestPath,
      warnings: result.warnings
    }, null, 2));
    return;
  }

  console.log(JSON.stringify({
    source: sourcePath,
    profile: profile.name,
    skill: profile.meta.skill || null,
    message: profile.name === "manual-extraction"
      ? "No automatic normalization is implemented for this profile yet."
      : "No extracted artifact is required. Read the raw source directly."
  }, null, 2));
}

main().catch((error) => {
  const relativeRoot = path.relative(process.cwd(), rootDir) || ".";
  console.error(`normalize-source failed in ${relativeRoot}: ${error.message}`);
  process.exit(1);
});
