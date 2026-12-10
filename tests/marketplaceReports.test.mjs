import assert from "node:assert/strict";
import {
  parseExcelFile,
  detectFileByColumns,
} from "../src/utils/excelParser.js";
import {
  marketplaceReturn,
  readyForGeneration,
} from "../src/utils/marketplaceReports.js";

const csv = [
  "Seller Gstin,Transaction Type,Invoice Number,Invoice Date,Credit Note No.,Credit Note Date,Ship To State,Hsn/sac,Quantity,Tax Exclusive Gross,Total Tax Amount,Cgst Rate,Sgst Rate,Utgst Rate,Igst Rate,Invoice Amount",
  "08TESTX0000A1Z1,Shipment,IN-01,11/05/2026,,,Delhi,3307,2,100,18,0,0,0,0.18,118",
  "08TESTX0000A1Z1,Refund,IN-01,10/05/2026,CN-01,11/10/2026,Delhi,3307,1,-30,-5.40,0,0,0,0.18,-35.40",
].join("\n");
const amazon = await parseExcelFile(new File([csv], "amazon.csv"));
const settings = {
  gstin: "08TESTX0000A1Z1",
  month: 11,
  year: 2026,
  amazon: "08TESTX0000A1CO",
};
assert.equal(detectFileByColumns(amazon), "amazon");
assert.equal(readyForGeneration({ amazon }), true);
assert.equal(readyForGeneration({ amazon, tcs_sales: [{}] }), false);
const { output, summary } = marketplaceReturn({ amazon }, settings);
assert.equal(output.b2cs[0].rt, 18);
assert.equal(output.b2cs[0].txval, 70);
assert.equal(output.supeco.clttx[0].igst, 12.6);
assert.equal(output.hsn.hsn_b2c[0].qty, 1);
assert.equal(summary.returnCount, 1);
assert.deepEqual(
  output.doc_issue.doc_det.map((d) => d.docs[0].from),
  ["IN-01", "CN-01"],
);
assert.throws(
  () => marketplaceReturn({ amazon }, { ...settings, month: 12 }),
  /selected month/,
);
assert.throws(
  () => marketplaceReturn({ amazon }, { ...settings, amazon: "" }),
  /operator GSTIN/,
);
assert.throws(
  () =>
    marketplaceReturn(
      { amazon: [{ ...amazon[0], "Transaction Type": "Unknown" }] },
      settings,
    ),
  /Unsupported transaction/,
);
console.log(
  "PASS: optional Amazon CSV import, sale and refund netting, document periods, operator and input checks.",
);

// Flipkart exports can advertise a header-only range while containing data cells.
const XLSX = await import("xlsx");
const workbook = XLSX.utils.book_new();
const seller = "08EKGPA4015M1Z8";
const sections = {
  "Section 7(B)(2) in GSTR-1": [
    {
      GSTIN: seller,
      "Aggregate Taxable Value Rs.": 100,
      "IGST %": 18,
      "IGST Amount Rs.": 18,
      "CESS Amount Rs.": 0,
      "Delivered State (PoS)": "Delhi",
      "Delivered State Code": "07",
    },
  ],
  "Section 12 in GSTR-1": [
    {
      "HSN Number": 3307,
      "Total Quantity in Nos.": 1,
      "Total Taxable Value Rs.": 100,
      "IGST Amount Rs.": 18,
      "CGST Amount Rs.": 0,
      "SGST Amount Rs.": 0,
      "Cess Rs.": 0,
    },
  ],
  "Section 13 in GSTR-1": [
    {
      "Invoice Series From": "A1",
      "Invoice Series To": "A1",
      "Total Number of Invoices": 1,
      "Cancelled if any": 0,
      "Net invoices Issued": 1,
    },
  ],
  "Section 3 in GSTR-8": [
    {
      "Net Taxable Value": 100,
      "Gross Taxable Value Rs.": 100,
      "Taxable Sales Return Value Rs.": 0,
      "IGST Amount Rs.": 18,
      "CGST Amount Rs.": 0,
      "SGST Amount Rs.": 0,
    },
  ],
};
for (const [name, list] of Object.entries(sections)) {
  const sheet = XLSX.utils.json_to_sheet(
    list.map((row) => ({ GSTIN: seller, ...row })),
  );
  XLSX.utils.book_append_sheet(workbook, sheet, name);
}
const { unzipSync, zipSync, strFromU8, strToU8 } = await import("fflate");
const archive = unzipSync(
  new Uint8Array(XLSX.write(workbook, { type: "array", bookType: "xlsx" })),
);
for (const name of Object.keys(archive).filter((name) =>
  /^xl\/worksheets\/sheet\d+\.xml$/.test(name),
)) {
  archive[name] = strToU8(
    strFromU8(archive[name]).replace(
      /(<dimension ref="[^"]*)2("\/?>)/,
      "$11$2",
    ),
  );
}
const flipkart = await parseExcelFile(
  new File([zipSync(archive)], "flipkart.xlsx"),
);
assert.equal(detectFileByColumns(flipkart), "flipkart");
assert.equal(flipkart[0].sections["Section 12 in GSTR-1"].length, 1);
const fk = marketplaceReturn(
  { flipkart },
  {
    gstin: seller,
    month: 11,
    year: 2026,
    flipkart: "08AACCF0683K1CS",
    hsnCorrections: { 3307: "330749" },
  },
);
assert.equal(fk.output.b2cs[0].txval, 100);
assert.equal(fk.output.hsn.hsn_b2c[0].hsn_sc, "330749");
console.log(
  "PASS: Flipkart multi-sheet workbook, header-only range recovery and HSN correction.",
);

// Keep actual source taxes with their HSN and place of supply.
const intraAmazon = { ...amazon[0], "Invoice Number": "IN-02", "Ship To State": "Rajasthan", "Hsn/sac": "392410", "Igst Rate": 0, "Cgst Rate": 0.09, "Sgst Rate": 0.09 };
const mixedAmazon = marketplaceReturn({ amazon: [amazon[0], intraAmazon] }, settings).output;
for (const row of mixedAmazon.hsn.hsn_b2c) {
  const intra = row.hsn_sc === '392410';
  assert.equal(row.iamt, intra ? 0 : 18);
  assert.equal(row.camt, intra ? 9 : 0);
  assert.equal(row.samt, intra ? 9 : 0);
}
const service = marketplaceReturn({ amazon: [{ ...amazon[0], "Hsn/sac": "998599" }] }, settings).output.hsn.hsn_b2c[0];
assert.equal(service.uqc, "NA");
assert.equal(service.qty, 0);
assert.equal(service.txval, 100);
const fractional = marketplaceReturn({ amazon: [{ ...amazon[0], Quantity: 1.6 }] }, settings).output.hsn.hsn_b2c[0];
assert.equal(fractional.qty, 2);
console.log("PASS: service units, whole HSN quantities and Amazon source tax allocation.");

// Tax already rounded in a source report must not be recomputed from the rate.
const precise = marketplaceReturn({ amazon: [{ ...amazon[0], 'Tax Exclusive Gross': 186.44, 'Total Tax Amount': 33.55 }] }, settings).output;
assert.equal(precise.supeco.clttx[0].suppval, 186.44);
assert.equal(precise.b2cs[0].iamt, 33.55);
assert.equal(precise.hsn.hsn_b2c[0].iamt, 33.55);
assert.equal(precise.supeco.clttx[0].igst, 33.55);
const supplemented = marketplaceReturn({ amazon }, { ...settings, additionalCreditNotes: 'EXTRA-1\nEXTRA-3' }).output;
assert.deepEqual(supplemented.b2cs, output.b2cs);
assert.deepEqual(supplemented.hsn, output.hsn);
assert.deepEqual(supplemented.supeco, output.supeco);
const extraDocs = supplemented.doc_issue.doc_det.find(d => d.doc_num === 5).docs.slice(-2);
assert.equal(extraDocs.reduce((n,d) => n+d.net_issue, 0), 2);
assert.equal(extraDocs.reduce((n,d) => n+d.cancel, 0), 0);
for (const additionalCreditNotes of ['CN-01', 'EXTRA-1\nEXTRA-1']) {
  assert.throws(() => marketplaceReturn({ amazon }, { ...settings, additionalCreditNotes }), /already included/);
}
assert.throws(() => marketplaceReturn({ amazon }, { ...settings, additionalCreditNotes: 'invalid note!' }), /Invalid credit note/);
console.log('PASS: source tax precision, operator paise and document-only supplements without double deductions.');
