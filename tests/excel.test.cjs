'use strict';

// Offline parser regression tests with a synthetic OOXML ZIP fixture. Its
// second sheet has an example non-demo number, never a messaging target.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const WashExcel = require('../app/src/main/assets/excel.js');
const fixture = readFileSync(join(__dirname, 'fixtures/demo.xlsx'));

globalThis.fetch = () => { throw new Error('Network access is forbidden in parser tests'); };

// Browser File-like input, without requiring Node's experimental File class.
function file(name, content) {
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  return { name, size: bytes.byteLength,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
}

test('XLSX parser resolves worksheets in workbook order', async () => {
  const workbook = await WashExcel.read(file('demo.xlsx', fixture));
  assert.deepEqual(workbook.sheets.map(s => s.name), ['Customers', 'Second list']);
  assert.deepEqual(workbook.sheets[1].rows, [['Phone'], ['14155552671']]);
});

test('XLSX parser resolves shared/rich text, numeric and boolean literals, and sparse columns', async () => {
  const workbook = await WashExcel.read(file('demo.xlsx', fixture));
  const sheet = workbook.sheets[0];
  assert.deepEqual(sheet.rows[0], ['Full Name', 'Mobile Number', '', 'Verified']);
  assert.deepEqual(sheet.rows[1], ['Demo Customer', '2025550101', '', 'true']);
});

test('XLSX parser never imports cached formula-only values as literal customer data', async () => {
  const workbook = await WashExcel.read(file('demo.xlsx', fixture));
  // A third workbook row contains a formula with a stored result of 3.
  // It has no literal values, so it must be excluded entirely.
  assert.equal(workbook.sheets[0].rows.length, 2);
  assert.ok(!workbook.sheets[0].rows.flat().includes('3'));
});

test('CSV supports quoted commas, doubled quotes, multiline cells, CRLF, BOM and missing columns', async () => {
  const input = '\uFEFFName,Phone,Note\r\n"Demo, Customer",2025550102,"He said ""yes""\r\nSecond line"\r\nShort,2025550103\r\n';
  const workbook = await WashExcel.read(file('demo.csv', input));
  assert.deepEqual(workbook.sheets.map(s => s.name), ['demo.csv']);
  assert.deepEqual(workbook.sheets[0].rows, [
    ['Name', 'Phone', 'Note'],
    ['Demo, Customer', '2025550102', 'He said "yes"\r\nSecond line'],
    ['Short', '2025550103', ''],
  ]);
});

test('malformed CSV quotes fail closed', async () => {
  await assert.rejects(WashExcel.read(file('bad.csv', 'Name,Phone\n"unterminated,2025550104')), /quote/i);
  await assert.rejects(WashExcel.read(file('bad.csv', 'Name,Phone\n"Demo"Unexpected,2025550104')), /closing quote/i);
});

test('malformed and truncated .xlsx archives are rejected', async () => {
  await assert.rejects(WashExcel.read(file('bad.xlsx', 'not an xlsx workbook')), /valid XLSX/i);
  await assert.rejects(WashExcel.read(file('truncated.xlsx', fixture.subarray(0, fixture.length - 10))), /valid XLSX/i);
});

test('legacy .xls files are rejected even with XLSX content', async () => {
  await assert.rejects(WashExcel.read(file('old.xls', fixture)), /legacy|not supported/i);
});
