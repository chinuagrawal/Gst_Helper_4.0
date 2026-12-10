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
  return zipSync(
    Object.fromEntries(
      Object.entries(sections).map(([name, rows]) => [
        name,
        strToU8(reportCSV(rows)),
      ]),
    ),
  );
}
