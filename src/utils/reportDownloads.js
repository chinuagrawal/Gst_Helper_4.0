export function reportCSV(rows) {
  if (!rows.length) return "";
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const cell = (value) => {
    let text = String(value ?? "");
    if (typeof value === "string" && /^\s*[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return (
    "\uFEFF" +
    [keys, ...rows.map((row) => keys.map((key) => row[key]))]
      .map((row) => row.map(cell).join(","))
      .join("\r\n")
  );
}
export async function reportBundle(output) {
  const { zipSync, strToU8 } = await import("fflate");
  const sections = {
    "B2C_others.csv": output.b2cs || [],
    "HSN_summary.csv": output.hsn?.hsn_b2c || [],
    "Documents_issued.csv": (output.doc_issue?.doc_det || []).flatMap((g) =>
      g.docs.map((row) => ({ type: g.doc_typ, ...row })),
    ),
    "Ecommerce_operators.csv": output.supeco?.clttx || [],
  };
  if (output.b2b?.length) sections['B2B.csv'] = output.b2b.flatMap(g => g.inv.flatMap(i => i.itms.map(t => ({ gstin: g.ctin, invoice: i.inum, date: i.idt, value: i.val, pos: i.pos, ...t.itm_det }))));
  if (output.b2cl?.length) sections['B2CL.csv'] = output.b2cl.flatMap(g => g.inv.flatMap(i => i.itms.map(t => ({ pos: g.pos, invoice: i.inum, date: i.idt, value: i.val, ...t.itm_det }))));
  if (output.hsn?.hsn_b2b?.length) sections['HSN_B2B.csv'] = output.hsn.hsn_b2b;
  return zipSync(
    Object.fromEntries(
      Object.entries(sections).map(([name, rows]) => [
        name,
        strToU8(reportCSV(rows)),
      ]),
    ),
  );
}
