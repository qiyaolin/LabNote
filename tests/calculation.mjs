import assert from 'node:assert/strict';
import test from 'node:test';
import HyperFormula from '../scripts/private_editor/formula.js';
import {inspector} from '../scripts/private_editor/calculation.js';

const book = data => HyperFormula.buildFromSheets(data, {licenseKey: 'gpl-v3'});
const cell = (sheet, col, row=0) => ({sheet, col, row});
const pending = missing => ({kind:'pending', text:'待填写', missing});
const number = text => ({kind:'number', text, missing:null});

test('explicit zero, blank and literal labels remain distinct', () => {
  const hf = book({Costs: [['0.00', '', null, 'Desk', '=A1+1', '=B1', '=C1*2', '=1/A1', '=1/C1']]});
  const read = inspector(hf);
  assert.deepEqual(read(cell(0,0)), number('0.00'));
  assert.deepEqual(read(cell(0,1)), {kind:'empty', text:'', missing:null});
  assert.deepEqual(read(cell(0,3)), {kind:'text', text:'Desk', missing:null});
  assert.deepEqual(read(cell(0,4)), number('1'));
  assert.deepEqual(read(cell(0,5)), pending(cell(0,1)));
  assert.deepEqual(read(cell(0,6)), pending(cell(0,2)));
  assert.deepEqual(read(cell(0,7)), {kind:'error', text:'#DIV/0!', missing:null});
  assert.deepEqual(read(cell(0,8)), pending(cell(0,2)));
  hf.destroy();
});

test('bounded sums and cross-sheet references trace the first missing source after each edit', () => {
  const hf = book({
    'Office costs': [['1.20', null], ['0', null]],
    Totals: [["=SUM('Office costs'!A1:B2)", "='Office costs'!B1"]],
    Report: [['=Totals!A1', '=A1+10', '=Totals!B1']],
  });
  let read = inspector(hf);
  const report = cell(2,1);
  assert.deepEqual(read(report), pending(cell(0,1)));
  assert.deepEqual(read(cell(2,2)), pending(cell(0,1)));
  assert.equal(hf.getCellValue(report), 11.2);
  hf.setCellContents(cell(0,1), '0.00');
  read = inspector(hf);
  assert.deepEqual(read(report), pending(cell(0,1,1)));
  assert.deepEqual(read(cell(2,2)), number('0'));
  hf.setCellContents(cell(0,1,1), '2.30');
  assert.deepEqual(inspector(hf)(report), number('13.5'));
  hf.setCellContents(cell(0,1,1), null);
  assert.deepEqual(inspector(hf)(report), pending(cell(0,1,1)));
  hf.destroy();
});

test('explicit blank handling and open-ended totals retain engine semantics', () => {
  const hf = book({Office: [[null, '=IF(ISBLANK(A1),"n/a",A1)', '=IFERROR(1/A1,3)', '=COUNT(A1:A3)',
    '=ISBLANK(A1)', '=IF(1=1,7,A1)', '=SUM(A:A)', '=COUNTBLANK(A1:A3)', '=F1+1'], ['4']]});
  const read = inspector(hf);
  assert.deepEqual(read(cell(0,1)), {kind:'text', text:'n/a', missing:null});
  assert.deepEqual(read(cell(0,4)), {kind:'text', text:'TRUE', missing:null});
  for (const [col,n] of [[2,3],[3,1],[5,7],[6,4],[7,2],[8,8]])
    assert.deepEqual(read(cell(0,col)), number(String(n)));
  hf.destroy();
});

test('a quoted name or a text literal is not an empty-aware function', () => {
  const hf = book({"IF(only)": [[null]], Report: [["='IF(only)'!A1", '=C1+LEN("COUNT(")']]});
  const read = inspector(hf);
  assert.deepEqual(read(cell(1,0)), pending(cell(0,0)));
  assert.deepEqual(read(cell(1,1)), pending(cell(1,2)));
  hf.destroy();
});

test('engine errors show only their error codes', () => {
  const hf = book({Office: [['=B1', '=A1', '=1/0', '=1+(', '=Unknown!A1', '=C1+1']]});
  const read = inspector(hf);
  for (const [col,text] of ['#CYCLE!', '#CYCLE!', '#DIV/0!', '#ERROR!', '#REF!', '#DIV/0!'].entries())
    assert.deepEqual(read(cell(0,col)), {kind:'error', text, missing:null});
  hf.destroy();
});

test('deep chains and a large bounded area resolve without recursive calls', () => {
  const chain = Array.from({length:500}, (_,row) => Array.from({length:10}, (_,col) => {
    if (row) return '='+String.fromCharCode(65+col)+row+'+1';
    return col ? '='+String.fromCharCode(64+col)+'500' : null;
  }));
  const hf = book({Ledger:chain, Report:[['=SUM(Ledger!A1:AZ500)']]});
  const read = inspector(hf);
  assert.deepEqual(read(cell(0,9,499)), pending(cell(0,0)));
  assert.deepEqual(read(cell(1,0)), pending(cell(0,0)));
  hf.destroy();
});
