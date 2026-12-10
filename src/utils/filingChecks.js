import { allTaxRows, combineBilling } from './billingReports.js';
import { validateOutputStructure } from "./compare.js";
import { POS_TO_STATE } from "./constants.js";

export function gstinChecksum(gstin = "") {
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin))
    return false;
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const sum = [...gstin.slice(0, 14)].reduce((total, char, index) => {
    const value = alphabet.indexOf(char) * (index % 2 ? 2 : 1);
    return total + Math.floor(value / 36) + (value % 36);
  }, 0);
  return alphabet[(36 - (sum % 36)) % 36] === gstin[14];
}
const total = (rows, field) =>
  rows.reduce((n, row) => n + Number(row[field] || 0), 0);
export function filingChecks(output, rows, options = {}, comparison = null, directory = null) {
  if (!output) return [];
  const hsn = [...(output.hsn?.hsn_b2c || []), ...(output.hsn?.hsn_b2b || [])];
  const allSales = allTaxRows(output);
  let billingTaxable = 0, billingError = '';
  if (rows.billing?.length) {
    try { billingTaxable = total(combineBilling(null, rows.billing, { ...options, gstin: output.gstin, month: Number(output.fp.slice(0, 2)), year: Number(output.fp.slice(2)) }).b2cs, 'txval'); }
    catch (error) { billingError = error.message; }
  }
  const b2cs = output.b2cs || [];
  const operators = output.supeco?.clttx || [];
  const docs = (output.doc_issue?.doc_det || []).flatMap(
    (group) => group.docs || [],
  );
  const minimum = options.turnover === "above" ? 6 : 4;
  const check = (group, label, ok, detail = "", warning = false) => ({
    group,
    label,
    status: ok ? "pass" : warning ? "review" : "fail",
    detail,
  });
  return [
    check(
      "Files",
      "Recognised reports or billing invoices",
      Object.values(rows).some((list) => list?.length),
    ),
    check(
      "Filing setup",
      "Flipkart report period confirmed",
      !rows.flipkart?.some((r) => r.reportType === "flipkart-gstr") ||
        options.periodConfirmed === "YES",
      "The Flipkart GSTR workbook has no transaction dates. Confirm that it covers the selected month.",
      true,
    ),
    ...(rows.billing?.length ? [
      check('Billing', 'Billing invoices validated', !billingError, billingError),
      check('Billing', 'Billing and marketplace duplicates reviewed', options.billingReviewed === 'YES', 'Review included billing invoices and exclude any sales already in marketplace reports.', true),
    ] : []),
    check("GSTIN", "Seller GSTIN check digit", gstinChecksum(output.gstin)),
    check(
      "HSN codes",
      `HSN format: ${minimum} to 8 digits`,
      hsn.every((r) => new RegExp(`^\\d{${minimum},8}$`).test(r.hsn_sc)),
      "Review the codes against the turnover selected.",
    ),
    ...(directory ? [check(
      "HSN codes",
      "Every HSN exists in the GST directory",
      hsn.every((r) => directory.byCode.has(String(r.hsn_sc))),
      `Missing codes: ${hsn.filter((r) => !directory.byCode.has(String(r.hsn_sc))).map((r) => r.hsn_sc).join(", ")}. Choose a valid code in Review.`,
    )] : []),
    check(
      "HSN codes",
      "Product classifications reviewed",
      options.hsnConfirmed === "YES",
      "Confirm that each directory code describes the product you sold.",
      true,
    ),
    check(
      "Tax and place of supply",
      "Recognised state codes",
      b2cs.every((r) => POS_TO_STATE[r.pos]) && [...(output.b2b || []), ...(output.b2cl || [])].every(g => g.inv.every(i => POS_TO_STATE[i.pos || g.pos])),
    ),
    check(
      "Tax and place of supply",
      "Central and state tax agree",
      [...allSales, ...hsn].every((r) => Math.abs(r.camt - r.samt) < 0.01),
      "CGST and SGST amounts differ. Review the source report before filing.",
    ),
    check(
      "HSN codes",
      "Service units and quantities",
      hsn.every((r) => !String(r.hsn_sc).startsWith("99") || (r.uqc === "NA" && r.qty === 0)),
      "Service codes require unit NA and quantity zero. Regenerate this saved return.",
    ),
    check(
      "Tax and place of supply",
      "Numeric taxable values and tax amounts",
      [...allSales, ...hsn].every((r) =>
        ["txval", "iamt", "camt", "samt", "rt"].every((k) =>
          Number.isFinite(r[k]),
        ),
      ),
    ),
    check(
      "Documents issued",
      "Document counts reconcile",
      docs.length > 0 &&
        docs.every(
          (r) => r.totnum - r.cancel === r.net_issue && r.net_issue >= 0,
        ),
    ),
    check(
      "Documents issued",
      "Invoice series gaps",
      docs.every((r) => r.cancel === 0),
      `${total(docs, "cancel")} numbers are recorded as cancelled / gaps. Review Table 13 against your invoice records.`,
      true,
    ),
    check(
      "Marketplace supplies",
      "TCS operator GSTINs present",
      (!["tcs_sales", "flipkart", "amazon"].some(k => rows[k]?.length) || (output.supeco?.clttx || []).length > 0) &&
        output.supeco.clttx.every((r) => /^\d{2}[A-Z0-9]{13}$/.test(r.etin)),
    ),
    check(
      "Reconciliation",
      "HSN and all sales taxable totals",
      Math.abs(total(hsn, "txval") - total(allSales, "txval")) <= 1,
      "Difference exceeds the one-rupee review tolerance.",
    ),
    check(
      "Reconciliation",
      "HSN and all sales tax totals",
      Math.abs(
        total(hsn, "iamt") + total(hsn, "camt") + total(hsn, "samt") -
        total(allSales, "iamt") - total(allSales, "camt") - total(allSales, "samt"),
      ) <= 1,
      "HSN tax and state-wise tax differ by more than one rupee.",
    ),
    check(
      "Reconciliation",
      "Table 14 matches marketplace sales only",
      Math.abs(total(operators, "suppval") - (total(b2cs, "txval") - billingTaxable)) <=
        Math.max(1, operators.length / 2 + 0.01),
      "Operator supplies differ from state-wise sales beyond whole-rupee rounding.",
    ),
    check(
      "Reconciliation",
      "Required JSON fields present",
      validateOutputStructure(output).length === 0,
    ),
    ...(comparison
      ? [
          check(
            "Reference comparison",
            "Exact match to uploaded reference",
            comparison.ok,
            `${comparison.diffs.length} field differences. Review before downloading.`,
          ),
        ]
      : []),
  ];
}
