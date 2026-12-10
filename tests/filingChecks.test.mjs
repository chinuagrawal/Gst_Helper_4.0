import assert from "node:assert/strict";
import { gstinChecksum, filingChecks } from "../src/utils/filingChecks.js";
import { reportBundle, reportCSV } from "../src/utils/reportDownloads.js";
import { unzipSync, strFromU8 } from "fflate";
import { readFileSync } from "node:fs";
import { prepareHSNDirectory, searchHSN } from "../src/utils/hsnDirectory.js";
import { mapHSN_UQC } from "../src/utils/constants.js";
const directory = prepareHSNDirectory(JSON.parse(readFileSync(new URL("../public/data/hsn_sac.json", import.meta.url))));
assert.ok(directory.entries.length > 20000);
assert.equal(directory.byCode.has("392410"), true);
assert.equal(directory.byCode.has("392401"), false);
assert.equal(mapHSN_UQC("392401").hsn_sc, "392401");
assert.equal(searchHSN(directory, "392410")[0].code, "392410");
assert.ok(searchHSN(directory, "tableware").some((item) => item.code === "392410"));
assert.equal(gstinChecksum("08EKGPA4015M1Z8"), true);
assert.equal(gstinChecksum("08EKGPA4015M1Z9"), false);
const amounts = { txval: 100, iamt: 18, camt: 0, samt: 0, csamt: 0, rt: 18 };
const output = {
  gstin: "08EKGPA4015M1Z8",
  fp: "112026",
  b2cs: [{ ...amounts, pos: "07", sply_ty: "INTER", typ: "OE" }],
  hsn: {
    hsn_b2c: [{ ...amounts, num: 1, hsn_sc: "392410", uqc: "PCS", qty: 1 }],
  },
  doc_issue: {
    doc_det: [
      {
        doc_num: 1,
        doc_typ: "Invoices for outward supply",
        docs: [
          { num: 1, from: "A1", to: "A1", totnum: 1, cancel: 0, net_issue: 1 },
        ],
      },
    ],
  },
  supeco: {
    clttx: [
      {
        etin: "08AACCF0683K1CS",
        suppval: 100,
        igst: 18,
        cgst: 0,
        sgst: 0,
        cess: 0,
        flag: "N",
      },
    ],
  },
};
const rows = { flipkart: [{ reportType: "flipkart-gstr" }] };
assert.equal(
  filingChecks(output, rows).filter((c) => c.status === "review").length,
  2,
);
assert.equal(
  filingChecks(output, rows, {
    periodConfirmed: "YES",
    hsnConfirmed: "YES",
  }, null, directory).every((c) => c.status === "pass"),
  true,
);
output.hsn.hsn_b2c[0].hsn_sc = "392401";
assert.equal(
  filingChecks(output, rows, {}, null, directory).some(
    (c) => c.label === "Every HSN exists in the GST directory" && c.status === "fail",
  ),
  true,
);
output.hsn.hsn_b2c[0].hsn_sc = "3307";
assert.equal(
  filingChecks(output, rows, { turnover: "above" }).some(
    (c) => c.label.startsWith("HSN format") && c.status === "fail",
  ),
  true,
);
output.doc_issue.doc_det[0].docs[0].cancel = 1;
assert.equal(
  filingChecks(output, rows).some(
    (c) => c.label === "Document counts reconcile" && c.status === "fail",
  ),
  true,
);
output.hsn.hsn_b2c[0].iamt = 20;
assert.equal(
  filingChecks(output, rows).some(
    (c) => c.label === "HSN and all sales tax totals" && c.status === "fail",
  ),
  true,
);
output.hsn.hsn_b2c[0].iamt = 18;
output.supeco.clttx[0].suppval = 110;
assert.equal(
  filingChecks(output, rows).some(
    (c) => c.label === "Table 14 matches marketplace sales only" && c.status === "fail",
  ),
  true,
);
output.supeco.clttx[0].suppval = 100;
const zip = unzipSync(await reportBundle(output));
assert.equal(Object.keys(zip).length, 4);
assert.match(strFromU8(zip["B2C_others.csv"]), /100/);
assert.match(reportCSV([{ a: "=1+2", b: -30 }]), /"'=1\+2","-30"/);
console.log(
  "PASS: filing gates, GSTIN checksum, turnover/HSN checks, confirmations and CSV export.",
);
