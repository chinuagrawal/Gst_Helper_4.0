import assert from 'node:assert/strict';
import { parseExcelFile, detectFileByColumns } from '../src/utils/excelParser.js';
import { marketplaceReturn, readyForGeneration } from '../src/utils/marketplaceReports.js';

const csv = [
  'Seller Gstin,Transaction Type,Invoice Number,Invoice Date,Credit Note No.,Credit Note Date,Ship To State,Hsn/sac,Quantity,Tax Exclusive Gross,Total Tax Amount,Cgst Rate,Sgst Rate,Utgst Rate,Igst Rate,Invoice Amount',
  '08TESTX0000A1Z1,Shipment,IN-01,11/05/2026,,,Delhi,3307,2,100,18,0,0,0,0.18,118',
  '08TESTX0000A1Z1,Refund,IN-01,10/05/2026,CN-01,11/10/2026,Delhi,3307,1,-30,-5.40,0,0,0,0.18,-35.40',
].join('\n');
const amazon = await parseExcelFile(new File([csv], 'amazon.csv'));
const settings = { gstin: '08TESTX0000A1Z1', month: 11, year: 2026, amazon: '08TESTX0000A1CO' };
assert.equal(detectFileByColumns(amazon), 'amazon');
assert.equal(readyForGeneration({ amazon }), true);
assert.equal(readyForGeneration({ amazon, tcs_sales: [{}] }), false);
const { output, summary } = marketplaceReturn({ amazon }, settings);
assert.equal(output.b2cs[0].rt, 18);
assert.equal(output.b2cs[0].txval, 70);
assert.equal(output.supeco.clttx[0].igst, 12.6);
assert.equal(output.hsn.hsn_b2c[0].qty, 1);
assert.equal(summary.returnCount, 1);
assert.deepEqual(output.doc_issue.doc_det.map(d => d.docs[0].from), ['IN-01','CN-01']);
assert.throws(() => marketplaceReturn({ amazon }, { ...settings, month: 12 }), /selected month/);
assert.throws(() => marketplaceReturn({ amazon }, { ...settings, amazon: '' }), /operator GSTIN/);
assert.throws(() => marketplaceReturn({ amazon: [{ ...amazon[0], 'Transaction Type': 'Unknown' }] }, settings), /Unsupported transaction/);
console.log('PASS: optional Amazon CSV import, sale and refund netting, document periods, operator and input checks.');
