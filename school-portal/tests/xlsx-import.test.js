import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { parseStudentXlsx } from "../src/xlsx-import.js";

function workbook(sheetXml, sharedStringsXml = "") {
  const files = {
    "xl/workbook.xml": strToU8('<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Students" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8(sheetXml),
  };
  if (sharedStringsXml) files["xl/sharedStrings.xml"] = strToU8(sharedStringsXml);
  return zipSync(files);
}

function findSignature(bytes, signature) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i <= bytes.length - 4; i += 1) {
    if (view.getUint32(i, true) === signature) return i;
  }
  return -1;
}

test("reads a basic student worksheet with shared and inline strings", () => {
  const bytes = workbook(
    '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Full Name</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="inlineStr"><is><t>Student One</t></is></c></row></sheetData></worksheet>',
    '<sst><si><t>Admission No</t></si><si><t>ADM-001</t></si></sst>',
  );
  assert.deepEqual(parseStudentXlsx(bytes).map((row) => row.cells.slice(0, 2)), [
    ["Admission No", "Full Name"],
    ["ADM-001", "Student One"],
  ]);
});

test("rejects XML with DTD or entity declarations", () => {
  const bytes = workbook('<!DOCTYPE worksheet [<!ENTITY x "bad">]><worksheet><sheetData/></worksheet>');
  assert.throws(() => parseStudentXlsx(bytes), /unsupported XML declarations/i);
});

test("rejects non-ZIP and oversized uploads", () => {
  assert.throws(() => parseStudentXlsx(new Uint8Array(22)), /supported standard/i);
  assert.throws(() => parseStudentXlsx(new Uint8Array(2 * 1024 * 1024 + 1)), /2 MB upload limit/i);
});

test("rejects invalid shared string indexes without crashing", () => {
  const bytes = workbook('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>99</v></c></row></sheetData></worksheet>', '<sst><si><t>Only one</t></si></sst>');
  assert.deepEqual(parseStudentXlsx(bytes), []);
});

test("caps imports at 500 non-empty student rows", () => {
  const rows = Array.from({ length: 501 }, (_, index) =>
    `<row r="${index + 1}"><c r="A${index + 1}" t="inlineStr"><is><t>ADM-${index + 1}</t></is></c></row>`,
  ).join("");
  const bytes = workbook(`<worksheet><sheetData>${rows}</sheetData></worksheet>`);
  assert.throws(() => parseStudentXlsx(bytes), /maximum of 500 non-empty rows/i);
});

test("ignores columns beyond the supported 64-column import range", () => {
  const bytes = workbook(
    '<worksheet><sheetData><row r="1"><c r="BM1" t="inlineStr"><is><t>Ignored</t></is></c><c r="A1" t="inlineStr"><is><t>Admission No</t></is></c></row></sheetData></worksheet>',
  );
  const parsed = parseStudentXlsx(bytes);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].cells[0], "Admission No");
  assert.equal(parsed[0].cells[64], undefined);
});

test("rejects trailing bytes that are not declared as a ZIP comment", () => {
  const valid = workbook('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>ADM-1</t></is></c></row></sheetData></worksheet>');
  const tampered = new Uint8Array(valid.length + 1);
  tampered.set(valid);
  tampered[tampered.length - 1] = 0x41;
  assert.throws(() => parseStudentXlsx(tampered), /too many or invalid entries/i);
});

test("rejects local ZIP headers that disagree with the central directory", () => {
  const tampered = new Uint8Array(workbook('<worksheet><sheetData/></worksheet>'));
  const localHeader = findSignature(tampered, 0x04034b50);
  assert.notEqual(localHeader, -1);
  const view = new DataView(tampered.buffer, tampered.byteOffset, tampered.byteLength);
  const originalMethod = view.getUint16(localHeader + 8, true);
  view.setUint16(localHeader + 8, originalMethod === 0 ? 8 : 0, true);
  assert.throws(() => parseStudentXlsx(tampered), /local file headers are inconsistent/i);
});

test("rejects ZIP end records with inconsistent per-disk entry counts", () => {
  const tampered = new Uint8Array(workbook('<worksheet><sheetData/></worksheet>'));
  const eocd = findSignature(tampered, 0x06054b50);
  assert.notEqual(eocd, -1);
  const view = new DataView(tampered.buffer, tampered.byteOffset, tampered.byteLength);
  view.setUint16(eocd + 8, view.getUint16(eocd + 8, true) - 1, true);
  assert.throws(() => parseStudentXlsx(tampered), /too many or invalid entries/i);
});

test("imports the workbook's first listed worksheet, not the lowest sheet filename", () => {
  const bytes = zipSync({
    "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Admissions" sheetId="2" r:id="rId2"/><sheet name="Archive" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>OLD-ROW</t></is></c></row></sheetData></worksheet>'),
    "xl/worksheets/sheet2.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>FIRST-ROW</t></is></c></row></sheetData></worksheet>'),
  });
  assert.equal(parseStudentXlsx(bytes)[0].cells[0], "FIRST-ROW");
});

test("rejects an external first worksheet relationship", () => {
  const bytes = zipSync({
    "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Students" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="https://example.invalid/sheet.xml" TargetMode="External"/></Relationships>'),
  });
  assert.throws(() => parseStudentXlsx(bytes), /relationship is invalid/i);
});
