export async function parseExcelFile(file) {
  const XLSX = await import('xlsx');
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: "array", cellDates: true, raw: true });
  const sheetName = workbook.SheetNames.find(name => name.trim().toLowerCase() === "sales report") || workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  // Some Flipkart exports declare just the header even when data cells follow.
  if (sheetName.trim().toLowerCase() === 'sales report') {
    const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1');
    for (const address of Object.keys(sheet)) {
      if (address.startsWith('!')) continue;
      const cell = XLSX.utils.decode_cell(address);
      range.e.r = Math.max(range.e.r, cell.r);
      range.e.c = Math.max(range.e.c, cell.c);
    }
    sheet['!ref'] = XLSX.utils.encode_range(range);
  }
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
  return rows.map(row => Object.fromEntries(Object.entries(row).map(
    ([key, value]) => [key.trim(), value]
  )));
}

export function detectFilingPeriod(rows) {
  const periods = new Set((rows || []).map(r =>
    `${Number(r.month_number)}|${Number(r.financial_year)}`));
  if (periods.size !== 1) return null;
  const [month, year] = [...periods][0].split('|').map(Number);
  return month >= 1 && month <= 12 && year >= 2000 ? { month, year } : null;
}

export function detectFileByColumns(rows) {
  if (!rows || rows.length === 0) return null;
  const cols = Object.keys(rows[0]);
  const lower = cols.map(c => c.toLowerCase());
  if (lower.includes('seller gstin') && lower.includes('event type') && lower.includes('buyer invoice id')) return 'flipkart';
  if (lower.includes('seller gstin') && lower.includes('transaction type') && lower.includes('tax exclusive gross')) return 'amazon';
  if (cols.includes('end_customer_state_new') && cols.includes('total_taxable_sale_value') && cols.includes('cancel_return_date')) {
    return 'tcs_sales_return';
  }
  if (cols.includes('end_customer_state_new') && cols.includes('total_taxable_sale_value') && cols.includes('hsn_code')) {
    return 'tcs_sales';
  }
  if (cols.includes('HSN') && cols.includes('Suborder No.') && cols.includes('Product Description')) {
    return 'Tax_invoice_details';
  }
  return null;
}


export async function unpackReports(file) {
  if (!/\.zip$/i.test(file.name)) return [file];
  const { unzipSync } = await import('fflate');
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: entry => /(?:^|\/)(tcs_sales|tcs_sales_return|Tax_invoice_details)\.xlsx$/i.test(entry.name)
  });
  const reports = Object.entries(entries).map(([name, bytes]) =>
    new File([bytes], name.split('/').pop(), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  if (!reports.length) throw Error('No Meesho sales, returns or invoice workbook was found in this ZIP.');
  return reports;
}
