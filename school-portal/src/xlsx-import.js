import { unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 8 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 100;
const decoder = new TextDecoder("utf-8", { fatal: true });
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseTagValue: false,
  trimValues: true,
  processEntities: false,
});

function fail(message) {
  throw new Error(message);
}

function u16(bytes, offset) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(offset, true);
}

function u32(bytes, offset) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}

// Inspect local headers and the central directory before inflation.
function inspectZip(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 22 || bytes.byteLength > MAX_UPLOAD_BYTES) {
    fail("The Excel file is empty or exceeds the 2 MB upload limit.");
  }
  const min = Math.max(0, bytes.length - 65557);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= min; i -= 1) {
    if (u32(bytes, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0 || u16(bytes, eocd + 4) !== 0 || u16(bytes, eocd + 6) !== 0) {
    fail("This Excel file is not a supported standard .xlsx archive.");
  }
  const diskEntries = u16(bytes, eocd + 8);
  const entries = u16(bytes, eocd + 10);
  const centralSize = u32(bytes, eocd + 12);
  const centralOffset = u32(bytes, eocd + 16);
  const commentLength = u16(bytes, eocd + 20);
  if (commentLength !== bytes.length - eocd - 22 ||
      entries < 1 || entries > MAX_ZIP_ENTRIES || diskEntries !== entries ||
      entries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff ||
      centralOffset + centralSize !== eocd) {
    fail("The Excel archive contains too many or invalid entries.");
  }

  let cursor = centralOffset;
  let expandedTotal = 0;
  const names = new Set();
  const localRanges = [];
  for (let i = 0; i < entries; i += 1) {
    if (cursor + 46 > eocd || u32(bytes, cursor) !== 0x02014b50) {
      fail("The Excel archive directory is invalid.");
    }
    const flags = u16(bytes, cursor + 8);
    const method = u16(bytes, cursor + 10);
    const compressed = u32(bytes, cursor + 20);
    const expanded = u32(bytes, cursor + 24);
    const nameLength = u16(bytes, cursor + 28);
    const extraLength = u16(bytes, cursor + 30);
    const commentBytes = u16(bytes, cursor + 32);
    const localOffset = u32(bytes, cursor + 42);
    const end = cursor + 46 + nameLength + extraLength + commentBytes;
    if (end > eocd || (flags & 1) !== 0 || (method !== 0 && method !== 8) ||
        compressed === 0xffffffff || expanded === 0xffffffff || localOffset === 0xffffffff ||
        localOffset + 30 > centralOffset || u32(bytes, localOffset) !== 0x04034b50) {
      fail("The Excel archive uses an unsupported, encrypted, or invalid entry.");
    }
    let name;
    try { name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength)); }
    catch { fail("The Excel archive contains an invalid file name."); }
    if (!name || name.startsWith("/") || name.includes("\\") || name.split("/").includes("..") || names.has(name)) {
      fail("The Excel archive contains an unsafe or duplicate path.");
    }

    const localFlags = u16(bytes, localOffset + 6);
    const localMethod = u16(bytes, localOffset + 8);
    const localNameLength = u16(bytes, localOffset + 26);
    const localExtraLength = u16(bytes, localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    let localName;
    try { localName = decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength)); }
    catch { fail("The Excel archive contains an invalid local file name."); }
    if (localFlags !== flags || localMethod !== method || localName !== name ||
        dataStart > centralOffset || dataStart + compressed > centralOffset ||
        ((flags & 8) === 0 &&
          (u32(bytes, localOffset + 18) !== compressed || u32(bytes, localOffset + 22) !== expanded))) {
      fail("The Excel archive local file headers are inconsistent.");
    }
    localRanges.push([localOffset, dataStart + compressed]);
    names.add(name);
    expandedTotal += expanded;
    if (expandedTotal > MAX_EXPANDED_BYTES || (expanded > 0 && (compressed === 0 || expanded / compressed > 200))) {
      fail("The Excel archive expands beyond the allowed size.");
    }
    cursor = end;
  }
  if (cursor !== centralOffset + centralSize) fail("The Excel archive directory is inconsistent.");
  localRanges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < localRanges.length; i += 1) {
    if (localRanges[i][0] < localRanges[i - 1][1]) fail("The Excel archive contains overlapping file entries.");
  }
}

function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function textOf(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).join("");
  if (!value || typeof value !== "object") return "";
  if (typeof value["#text"] === "string") return value["#text"];
  if (value.t !== undefined) return textOf(value.t);
  return Object.entries(value).filter(([key]) => !key.startsWith("@_")).map(([, child]) => textOf(child)).join("");
}

function columnIndex(cellRef) {
  const letters = String(cellRef || "").match(/^[A-Z]+/i)?.[0]?.toUpperCase();
  if (!letters) return -1;
  let value = 0;
  for (const char of letters) value = value * 26 + char.charCodeAt(0) - 64;
  return value - 1;
}

function parseXml(bytes, path) {
  if (!bytes) fail("The Excel workbook is missing a required worksheet file.");
  let xml;
  try { xml = decoder.decode(bytes); } catch { fail("The Excel workbook contains invalid XML text."); }
  if (xml.length > 2 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml)) {
    fail("The Excel workbook contains unsupported XML declarations or oversized content.");
  }
  try { return parser.parse(xml); } catch { fail("The Excel workbook XML could not be read."); }
}

function firstWorksheetPath(files, workbook) {
  const firstSheet = asArray(workbook.workbook?.sheets?.sheet)[0];
  const relationshipId = firstSheet?.["@_r:id"];
  if (!relationshipId || !files["xl/_rels/workbook.xml.rels"]) {
    fail("The workbook is missing its first worksheet relationship.");
  }
  const relationships = parseXml(files["xl/_rels/workbook.xml.rels"], "xl/_rels/workbook.xml.rels");
  const matches = asArray(relationships.Relationships?.Relationship)
    .filter((item) => item["@_Id"] === relationshipId);
  if (matches.length !== 1 || !String(matches[0]["@_Type"] || "").endsWith("/worksheet") ||
      matches[0]["@_TargetMode"] === "External") {
    fail("The workbook's first worksheet relationship is invalid.");
  }
  const target = String(matches[0]["@_Target"] || "");
  if (!target || target.includes("\\") || /[%?#:]/.test(target)) {
    fail("The workbook's first worksheet path is invalid.");
  }
  const normalized = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  if (!/^xl\/worksheets\/sheet\d+\.xml$/i.test(normalized) || !files[normalized]) {
    fail("The workbook's first worksheet file is missing or unsupported.");
  }
  return normalized;
}

export function parseStudentXlsx(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  inspectZip(bytes);
  let files;
  try { files = unzipSync(bytes); } catch { fail("The Excel file is damaged or cannot be opened."); }

  if (!files["xl/workbook.xml"]) fail("This file does not contain a standard Excel workbook.");
  const workbook = parseXml(files["xl/workbook.xml"], "xl/workbook.xml");
  if (!workbook.workbook?.sheets?.sheet) fail("The workbook has no readable worksheet.");
  const worksheetPath = firstWorksheetPath(files, workbook);
  const shared = files["xl/sharedStrings.xml"]
    ? asArray(parseXml(files["xl/sharedStrings.xml"], "xl/sharedStrings.xml").sst?.si).map(textOf)
    : [];
  const sheet = parseXml(files[worksheetPath], worksheetPath);
  const rowNodes = asArray(sheet.worksheet?.sheetData?.row);
  if (!rowNodes.length) fail("The first worksheet is empty.");
  if (rowNodes.length > 10000) fail("The worksheet contains too many row entries.");

  const rows = [];
  for (const rowNode of rowNodes) {
    const cells = Array(64).fill("");
    for (const cell of asArray(rowNode.c)) {
      const index = columnIndex(cell["@_r"]);
      if (index < 0 || index >= cells.length) continue;
      const type = cell["@_t"];
      const raw = textOf(cell.v ?? cell.is ?? "");
      if (type === "s") {
        const sharedIndex = Number(raw);
        cells[index] = Number.isInteger(sharedIndex) && sharedIndex >= 0 ? (shared[sharedIndex] ?? "") : "";
      } else {
        cells[index] = raw;
      }
    }
    if (cells.some((value) => String(value).trim() !== "")) {
      rows.push({ rowNumber: Number(rowNode["@_r"]) || rows.length + 1, cells });
      if (rows.length > 500) fail("A maximum of 500 non-empty rows is allowed per import.");
    }
  }
  return rows;
}
