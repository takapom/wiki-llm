#!/usr/bin/env node

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const {
  ensureDir,
  formatTimestamp,
  loadConfig,
  normalizeSourcePath,
  rootDir,
  slugify,
  toPosix
} = require("../../../../scripts/lib/wiki");

const OFFICE_EXTENSIONS = new Set([".pptx", ".docx", ".xlsx"]);

function decodeXml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'");
}

function sanitizeName(value) {
  const cleaned = slugify(value);
  return cleaned || "unnamed";
}

function readText(filePath) {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
}

function readFileHash(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function ensureEmptyDir(dirPath) {
  if (fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
  fs.mkdirSync(dirPath, { recursive: true });
}

function unzipToTemp(sourceFilePath) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "llm-wiki-office-"));
  execFileSync("unzip", ["-q", sourceFilePath, "-d", tempDir], { stdio: "pipe" });
  return tempDir;
}

function extractXmlText(xml, options = {}) {
  const {
    breakTagPattern = /<w:br\/>|<a:br\/>|<text:line-break\/>/g,
    tabTagPattern = /<w:tab\/>|<a:tab\/>/g,
    textPattern = /<(?:w:t|a:t|t)>([\s\S]*?)<\/(?:w:t|a:t|t)>/g
  } = options;

  const working = String(xml || "")
    .replace(breakTagPattern, "\n")
    .replace(tabTagPattern, "\t");
  const parts = [];
  let match;
  while ((match = textPattern.exec(working)) !== null) {
    parts.push(decodeXml(match[1]));
  }
  return parts.join(" ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function normalizeParagraphText(value) {
  return value.replace(/\s+/g, " ").trim();
}

function csvEscape(value) {
  const stringValue = String(value ?? "");
  if (/[,"\n]/.test(stringValue)) {
    return `"${stringValue.replace(/"/g, "\"\"")}"`;
  }
  return stringValue;
}

function renderMarkdownTable(rows) {
  if (!rows.length) {
    return "- No table rows extracted.";
  }
  const normalizedRows = rows.map((row) => row.map((cell) => String(cell || "").replace(/\n/g, " ").trim()));
  const columnCount = Math.max(1, ...normalizedRows.map((row) => row.length));
  const paddedRows = normalizedRows.map((row) => {
    const output = [...row];
    while (output.length < columnCount) {
      output.push("");
    }
    return output;
  });
  const header = paddedRows[0];
  const separator = Array.from({ length: columnCount }, () => "---");
  const body = paddedRows.slice(1);
  return [
    `| ${header.join(" | ")} |`,
    `| ${separator.join(" | ")} |`,
    ...body.map((row) => `| ${row.join(" | ")} |`)
  ].join("\n");
}

function numericSuffix(fileName) {
  const match = String(fileName).match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

function splitCellRef(ref) {
  const match = String(ref).match(/^([A-Z]+)(\d+)$/);
  if (!match) {
    return { row: 0, col: 0 };
  }
  const [, letters, rowText] = match;
  let col = 0;
  for (const letter of letters) {
    col = col * 26 + (letter.charCodeAt(0) - 64);
  }
  return { row: Number(rowText), col };
}

function trimTrailingEmptyCells(row) {
  const copy = [...row];
  while (copy.length && copy[copy.length - 1] === "") {
    copy.pop();
  }
  return copy;
}

function parseSharedStrings(xml) {
  const strings = [];
  if (!xml) {
    return strings;
  }
  const items = xml.match(/<si\b[\s\S]*?<\/si>/g) || [];
  for (const item of items) {
    const parts = [];
    const textMatches = item.match(/<t(?:\s+xml:space="preserve")?>([\s\S]*?)<\/t>/g) || [];
    for (const raw of textMatches) {
      const match = raw.match(/<t(?:\s+xml:space="preserve")?>([\s\S]*?)<\/t>/);
      if (match) {
        parts.push(decodeXml(match[1]));
      }
    }
    strings.push(parts.join(""));
  }
  return strings;
}

function parseRelationships(xml) {
  const relationships = {};
  const matches = xml.match(/<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g) || [];
  for (const item of matches) {
    const match = item.match(/Id="([^"]+)"[^>]*Target="([^"]+)"/);
    if (match) {
      relationships[match[1]] = match[2];
    }
  }
  return relationships;
}

function parseWorkbookSheets(xml) {
  const sheets = [];
  const matches = xml.match(/<sheet\b[^>]*name="[^"]+"[^>]*r:id="[^"]+"[^>]*\/>/g) || [];
  for (const item of matches) {
    const nameMatch = item.match(/name="([^"]+)"/);
    const relMatch = item.match(/r:id="([^"]+)"/);
    if (nameMatch && relMatch) {
      sheets.push({
        name: decodeXml(nameMatch[1]),
        relId: relMatch[1]
      });
    }
  }
  return sheets;
}

function parseWorksheet(xml, sharedStrings) {
  const cellMap = new Map();
  let maxRow = 0;
  let maxCol = 0;
  let formulaCount = 0;
  const cellMatches = xml.match(/<c\b[\s\S]*?<\/c>/g) || [];
  for (const cellXml of cellMatches) {
    const refMatch = cellXml.match(/\br="([A-Z]+[0-9]+)"/);
    if (!refMatch) {
      continue;
    }
    const ref = refMatch[1];
    const { row, col } = splitCellRef(ref);
    maxRow = Math.max(maxRow, row);
    maxCol = Math.max(maxCol, col);
    const typeMatch = cellXml.match(/\bt="([^"]+)"/);
    const type = typeMatch ? typeMatch[1] : "n";
    if (/<f[\s>]/.test(cellXml)) {
      formulaCount += 1;
    }
    let value = "";
    if (type === "s") {
      const match = cellXml.match(/<v>([\s\S]*?)<\/v>/);
      const index = match ? Number(match[1]) : -1;
      value = index >= 0 ? sharedStrings[index] || "" : "";
    } else if (type === "inlineStr") {
      value = extractXmlText(cellXml, { textPattern: /<t>([\s\S]*?)<\/t>/g });
    } else if (type === "b") {
      const match = cellXml.match(/<v>([\s\S]*?)<\/v>/);
      value = match && match[1] === "1" ? "TRUE" : "FALSE";
    } else {
      const match = cellXml.match(/<v>([\s\S]*?)<\/v>/);
      value = match ? decodeXml(match[1]) : "";
    }
    cellMap.set(`${row}:${col}`, value);
  }

  const rows = [];
  for (let rowIndex = 1; rowIndex <= maxRow; rowIndex += 1) {
    const row = [];
    let hasValue = false;
    for (let colIndex = 1; colIndex <= maxCol; colIndex += 1) {
      const value = cellMap.get(`${rowIndex}:${colIndex}`) || "";
      if (value !== "") {
        hasValue = true;
      }
      row.push(value);
    }
    if (hasValue) {
      rows.push(trimTrailingEmptyCells(row));
    }
  }

  return { rows, maxColumns: maxCol, formulaCount };
}

function extractDocx(unzippedDir, outputDir, sourceId) {
  const warnings = [];
  const documentXml = readText(path.join(unzippedDir, "word/document.xml"));
  if (!documentXml) {
    throw new Error("word/document.xml was not found in the docx package.");
  }

  const paragraphs = [];
  const tables = [];
  const paragraphMatches = documentXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
  let paragraphIndex = 0;
  for (const block of paragraphMatches) {
    const text = normalizeParagraphText(extractXmlText(block));
    if (!text) {
      continue;
    }
    paragraphIndex += 1;
    const styleMatch = block.match(/<w:pStyle[^>]*w:val="([^"]+)"/);
    paragraphs.push({
      id: `paragraph-${String(paragraphIndex).padStart(3, "0")}`,
      style: styleMatch ? styleMatch[1] : "Paragraph",
      text
    });
  }

  const tableMatches = documentXml.match(/<w:tbl\b[\s\S]*?<\/w:tbl>/g) || [];
  const tablesDir = path.join(outputDir, "tables");
  if (tableMatches.length) {
    ensureDir(tablesDir);
  }
  let tableIndex = 0;
  for (const tableXml of tableMatches) {
    tableIndex += 1;
    const rows = [];
    const rowMatches = tableXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
    for (const rowXml of rowMatches) {
      const cells = [];
      const cellMatches = rowXml.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
      for (const cellXml of cellMatches) {
        cells.push(normalizeParagraphText(extractXmlText(cellXml)));
      }
      if (cells.some(Boolean)) {
        rows.push(cells);
      }
    }
    const tableId = `table-${String(tableIndex).padStart(2, "0")}`;
    tables.push({ id: tableId, rows });
    fs.writeFileSync(path.join(tablesDir, `${tableId}.csv`), rows.map((row) => row.map(csvEscape).join(",")).join("\n") + "\n");
  }

  if (!paragraphs.length) {
    warnings.push("missing_text");
  }

  const lines = [
    `# Normalized Document: ${sourceId}`,
    "",
    `- source_id: ${sourceId}`,
    "- source_type: docx",
    `- primary_locator_scheme: ${sourceId}#paragraph-001`,
    ""
  ];

  if (paragraphs.length) {
    lines.push("## Paragraphs", "");
    for (const paragraph of paragraphs) {
      const headingLevel = paragraph.style.match(/^Heading([1-6])$/);
      if (headingLevel) {
        lines.push(`${"#".repeat(Number(headingLevel[1]) + 1)} ${paragraph.text}`, "");
      } else {
        lines.push(`### ${paragraph.id}`, "", `- locator: ${sourceId}#${paragraph.id}`, `- style: ${paragraph.style}`, "", paragraph.text, "");
      }
    }
  }

  if (tables.length) {
    lines.push("## Tables", "");
    for (const table of tables) {
      lines.push(`### ${table.id}`, "", `- locator: ${sourceId}#${table.id}`, `- extracted_csv: tables/${table.id}.csv`, "", renderMarkdownTable(table.rows), "");
    }
  }

  return {
    type: "docx",
    warnings,
    structure: {
      type: "docx",
      paragraphCount: paragraphs.length,
      tableCount: tables.length,
      paragraphs,
      tables: tables.map((table) => ({
        id: table.id,
        rowCount: table.rows.length,
        columnCount: Math.max(0, ...table.rows.map((row) => row.length))
      }))
    },
    canonicalMarkdown: lines.join("\n").trimEnd() + "\n"
  };
}

function extractPptx(unzippedDir, outputDir, sourceId) {
  const warnings = [];
  const slidesDir = path.join(unzippedDir, "ppt/slides");
  const notesDir = path.join(unzippedDir, "ppt/notesSlides");
  if (!fs.existsSync(slidesDir)) {
    throw new Error("ppt/slides directory was not found in the pptx package.");
  }

  const slideFiles = fs.readdirSync(slidesDir)
    .filter((file) => /^slide\d+\.xml$/.test(file))
    .sort((a, b) => numericSuffix(a) - numericSuffix(b));

  const slides = slideFiles.map((fileName, index) => {
    const slideNumber = index + 1;
    const slideXml = readText(path.join(slidesDir, fileName));
    const notesXml = readText(path.join(notesDir, `notesSlide${slideNumber}.xml`));
    const allText = extractXmlText(slideXml, {
      breakTagPattern: /<a:br\/>/g,
      tabTagPattern: /<a:tab\/>/g,
      textPattern: /<a:t>([\s\S]*?)<\/a:t>/g
    });
    const noteText = extractXmlText(notesXml, {
      breakTagPattern: /<a:br\/>/g,
      tabTagPattern: /<a:tab\/>/g,
      textPattern: /<a:t>([\s\S]*?)<\/a:t>/g
    });
    const textLines = allText.split(/\n+/).map((line) => normalizeParagraphText(line)).filter(Boolean);
    return {
      id: `slide-${String(slideNumber).padStart(2, "0")}`,
      title: textLines[0] || `Slide ${String(slideNumber).padStart(2, "0")}`,
      bodyLines: textLines.slice(1),
      notes: noteText
    };
  });

  if (!slides.length) {
    warnings.push("missing_text");
  }
  warnings.push("slide_images_not_rendered");

  const lines = [
    `# Normalized Deck: ${sourceId}`,
    "",
    `- source_id: ${sourceId}`,
    "- source_type: pptx",
    `- primary_locator_scheme: ${sourceId}#slide-01`,
    ""
  ];

  for (const slide of slides) {
    lines.push(`## ${slide.id}: ${slide.title}`, "", `- locator: ${sourceId}#${slide.id}`, "", "### Slide Text", "");
    if (slide.bodyLines.length) {
      for (const line of slide.bodyLines) {
        lines.push(`- ${line}`);
      }
    } else {
      lines.push("- No body text extracted.");
    }
    lines.push("", "### Speaker Notes", "", slide.notes || "No speaker notes extracted.", "");
  }

  return {
    type: "pptx",
    warnings,
    structure: {
      type: "pptx",
      slideCount: slides.length,
      slides: slides.map((slide) => ({
        id: slide.id,
        title: slide.title,
        bodyLineCount: slide.bodyLines.length,
        hasNotes: Boolean(slide.notes)
      }))
    },
    canonicalMarkdown: lines.join("\n").trimEnd() + "\n"
  };
}

function extractXlsx(unzippedDir, outputDir, sourceId) {
  const warnings = [];
  const workbookXml = readText(path.join(unzippedDir, "xl/workbook.xml"));
  const workbookRelsXml = readText(path.join(unzippedDir, "xl/_rels/workbook.xml.rels"));
  if (!workbookXml || !workbookRelsXml) {
    throw new Error("Workbook metadata was not found in the xlsx package.");
  }

  const sharedStrings = parseSharedStrings(readText(path.join(unzippedDir, "xl/sharedStrings.xml")));
  const relationshipMap = parseRelationships(workbookRelsXml);
  const sheetsMeta = parseWorkbookSheets(workbookXml);
  const sheetsDir = path.join(outputDir, "sheets");
  ensureDir(sheetsDir);

  const sheets = [];
  for (const meta of sheetsMeta) {
    const target = relationshipMap[meta.relId];
    if (!target) {
      warnings.push(`missing_sheet_relationship:${meta.name}`);
      continue;
    }
    const sheetXmlPath = path.join(unzippedDir, "xl", target.replace(/^\/?xl\//, ""));
    const sheetXml = readText(sheetXmlPath);
    if (!sheetXml) {
      warnings.push(`missing_sheet_xml:${meta.name}`);
      continue;
    }
    const sheet = parseWorksheet(sheetXml, sharedStrings);
    const csvName = `${sanitizeName(meta.name)}.csv`;
    fs.writeFileSync(path.join(sheetsDir, csvName), sheet.rows.map((row) => row.map(csvEscape).join(",")).join("\n") + "\n");
    sheets.push({
      id: sanitizeName(meta.name),
      name: meta.name,
      csvName,
      maxColumns: sheet.maxColumns,
      rowCount: sheet.rows.length,
      formulaCount: sheet.formulaCount,
      rows: sheet.rows
    });
  }

  if (!sheets.length) {
    warnings.push("missing_text");
  }
  if (sheets.some((sheet) => sheet.formulaCount > 0)) {
    warnings.push("formula_cells_present");
  }

  const lines = [
    `# Normalized Workbook: ${sourceId}`,
    "",
    `- source_id: ${sourceId}`,
    "- source_type: xlsx",
    `- primary_locator_scheme: ${sourceId}#sheet-name/A1:B12`,
    ""
  ];

  for (const sheet of sheets) {
    lines.push(`## Sheet: ${sheet.name}`, "", `- locator: ${sourceId}#sheet-${sheet.id}`, `- extracted_csv: sheets/${sheet.csvName}`, `- row_count: ${sheet.rowCount}`, `- max_columns: ${sheet.maxColumns}`, `- formula_count: ${sheet.formulaCount}`, "", "### Preview", "");
    if (!sheet.rows.length) {
      lines.push("- No rows extracted.", "");
      continue;
    }
    lines.push(renderMarkdownTable(sheet.rows.slice(0, 12)), "");
  }

  return {
    type: "xlsx",
    warnings,
    structure: {
      type: "xlsx",
      sheetCount: sheets.length,
      sheets: sheets.map((sheet) => ({
        id: sheet.id,
        name: sheet.name,
        csvName: sheet.csvName,
        rowCount: sheet.rowCount,
        maxColumns: sheet.maxColumns,
        formulaCount: sheet.formulaCount
      }))
    },
    canonicalMarkdown: lines.join("\n").trimEnd() + "\n"
  };
}

function detectMimeType(extension) {
  if (extension === ".docx") {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (extension === ".pptx") {
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  }
  if (extension === ".xlsx") {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  return "application/octet-stream";
}

async function normalizeOfficeSource({ sourcePath, force = false }) {
  const config = loadConfig();
  const relativeSourcePath = normalizeSourcePath(sourcePath);
  const absoluteSourcePath = path.join(rootDir, relativeSourcePath);
  if (!fs.existsSync(absoluteSourcePath)) {
    throw new Error(`Source file not found: ${relativeSourcePath}`);
  }

  const extension = path.extname(absoluteSourcePath).toLowerCase();
  if (!OFFICE_EXTENSIONS.has(extension)) {
    throw new Error(`Unsupported Office extension: ${extension}`);
  }

  const sourceId = sanitizeName(path.basename(relativeSourcePath, extension));
  const outputDir = path.join(rootDir, config.extractedRoot, sourceId);
  const relativeOutputDir = toPosix(path.relative(rootDir, outputDir));
  const canonicalPath = path.join(outputDir, "canonical.md");
  const structurePath = path.join(outputDir, "structure.json");
  const manifestPath = path.join(outputDir, "manifest.json");

  if (fs.existsSync(outputDir) && !force) {
    throw new Error(`Extracted output already exists: ${relativeOutputDir}. Re-run with --force to overwrite.`);
  }

  ensureEmptyDir(outputDir);
  ensureDir(path.join(outputDir, "images"));

  const unzippedDir = unzipToTemp(absoluteSourcePath);
  let extracted;
  try {
    if (extension === ".docx") {
      extracted = extractDocx(unzippedDir, outputDir, sourceId);
    } else if (extension === ".pptx") {
      extracted = extractPptx(unzippedDir, outputDir, sourceId);
    } else {
      extracted = extractXlsx(unzippedDir, outputDir, sourceId);
    }
  } finally {
    fs.rmSync(unzippedDir, { recursive: true, force: true });
  }

  const generatedAt = formatTimestamp();
  const manifest = {
    source_id: sourceId,
    source_type: extracted.type,
    source_profile: "extracted-office",
    raw_path: relativeSourcePath,
    mime_type: detectMimeType(extension),
    sha256: readFileHash(absoluteSourcePath),
    generated_at: generatedAt,
    generator: {
      skill: "office-source-normalizer",
      script: "skills/office-source-normalizer/scripts/normalize-office-source.js",
      version: "0.1.0"
    },
    outputs: {
      root: relativeOutputDir,
      canonical: toPosix(path.relative(rootDir, canonicalPath)),
      structure: toPosix(path.relative(rootDir, structurePath))
    },
    warnings: extracted.warnings
  };

  fs.writeFileSync(canonicalPath, extracted.canonicalMarkdown);
  fs.writeFileSync(structurePath, JSON.stringify(extracted.structure, null, 2) + "\n");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

  return {
    sourceId,
    warnings: extracted.warnings,
    relativeSourcePath,
    relativeOutputDir,
    relativeCanonicalPath: manifest.outputs.canonical,
    relativeStructurePath: manifest.outputs.structure,
    relativeManifestPath: toPosix(path.relative(rootDir, manifestPath))
  };
}

module.exports = {
  normalizeOfficeSource
};
