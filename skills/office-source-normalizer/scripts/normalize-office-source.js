#!/usr/bin/env node

const { normalizeOfficeSource } = require("./lib/office-normalizer");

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
    console.error("Usage: node skills/office-source-normalizer/scripts/normalize-office-source.js --source <path> [--force]");
    process.exit(1);
  }

  const result = await normalizeOfficeSource({
    sourcePath: args.source,
    force: Boolean(args.force)
  });

  console.log(JSON.stringify({
    source: result.relativeSourcePath,
    sourceId: result.sourceId,
    extractedPath: result.relativeOutputDir,
    canonicalPath: result.relativeCanonicalPath,
    manifestPath: result.relativeManifestPath,
    structurePath: result.relativeStructurePath,
    warnings: result.warnings
  }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
