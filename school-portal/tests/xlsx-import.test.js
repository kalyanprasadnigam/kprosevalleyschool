import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { parseStudentXlsx } from "../src/xlsx-import.js";

function workbook(sheetXml, sharedStringsXml = "") {
  const files = {
    "xl/workbook.xml": strToU8('<?xml version="1.0"?><workbook><sheets><sheet name="Students" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/worksheets/sheet1.xml": strToU8(sheetXml),
  };
  if (sharedStringsXml) files["xl/sharedStrings.xml"] = strToU8(sharedStringsXml);
  return zipSync(files);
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
