import { buildFP, POS_TO_STATE, STATE_TO_POS, r2 } from './constants.js';
import { alignOutputOrder, buildSummary, parseDateMonthYear } from './calculator.js';

export const meeshoFiles = ['tcs_sales', 'tcs_sales_return', 'Tax_invoice_details'];
export function readyForGeneration(rows = {}) {
  const count = meeshoFiles.filter(key => rows[key]?.length).length;
  return count === 3 || (!count && Boolean(rows.flipkart?.length || rows.amazon?.length));
}

function number(row, field) {
  const raw = row[field];
  const value = Number(String(raw ?? '').trim().replaceAll(',', ''));
  if (raw == null || String(raw).trim() === '' || !Number.isFinite(value)) {
    throw Error(`Missing or invalid number in "${field}".`);
  }
  return value;
}

function destination(value) {
  const state = String(value ?? '').toUpperCase().trim();
  const code = STATE_TO_POS[state] || (POS_TO_STATE[state.padStart(2, '0')] && state.padStart(2, '0'));
  if (!code) throw Error(`Unknown place of supply "${value}".`);
  return code;
}

function requirePeriod(date, month, year, amazon = false) {
  // Amazon's US-style numeric dates use month/day/year.
  const us = amazon && typeof date === 'string' && date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const stamp = us ? { m: +us[1], y: +us[3] } : parseDateMonthYear(date);
  if (stamp?.m !== month || stamp?.y !== year) throw Error(`Date "${date}" falls outside the selected month or is unreadable.`);
}

function readMeesho(row, sign, settings) {
  const { gstin, month, year, hsnCorrections } = settings;
  if (row.gstin !== gstin || +row.month_number !== month || +row.financial_year !== year) {
    throw Error('Check the selected client and month against the Meesho report.');
  }
  const pos = destination(row.end_customer_state_new);
  const tax = sign * number(row, 'tax_amount');
  const intra = pos === gstin.slice(0, 2);
  const rawHsn = String(row.hsn_code ?? '').trim();
  return { invoiceKey: row.sub_order_num, gross: Math.abs(number(row,'total_invoice_value')), etin: row.eco_tcs_gstin, pos, rt: number(row, 'gst_rate'),
    hsn: hsnCorrections?.[rawHsn] || rawHsn,
    qty: sign * number(row, 'quantity'), txval: sign * number(row, 'total_taxable_sale_value'),
    iamt: intra ? 0 : tax, camt: intra ? tax / 2 : 0, samt: intra ? tax / 2 : 0, csamt: 0 };
}

function readRetail(row, market, settings) {
  const amazon = market === 'amazon';
  const r = Object.fromEntries(Object.entries(row).map(([k,v]) => [k.toLowerCase(), v]));
  const kind = String(r[amazon ? 'transaction type' : 'event type']).trim().toLowerCase();
  const returned = kind === (amazon ? 'refund' : 'return');
  if (!returned && kind !== (amazon ? 'shipment' : 'sale')) throw Error(`Unsupported transaction "${kind}". Review this report before filing.`);
  if (r['seller gstin'] !== settings.gstin) throw Error('Seller GSTIN does not match this client.');
  if ([r['business gst number'], r['buyer gstin'], r['customer bill to gstid']].some(v => v && !/^(na|n\/a|-)$/i.test(String(v).trim()))) throw Error('Use a B2C report. This row identifies a registered buyer.');
  if (r['ship to country'] && !/^(in|india)$/i.test(r['ship to country'])) throw Error('Export transactions require separate reporting.');
  const date = amazon ? (returned ? r['credit note date'] || r['invoice date'] : r['invoice date']) : r['buyer invoice date'];
  requirePeriod(date, settings.month, settings.year, amazon);
  const pos = destination(r[amazon ? 'ship to state' : "customer's delivery state"]);
  const sign = returned ? -1 : 1;
  const signed = field => sign * Math.abs(number(r, field));
  const hsn = String(r[amazon ? 'hsn/sac' : 'hsn code'] ?? '').trim();
  const txval = signed(amazon ? 'tax exclusive gross' : 'taxable value (final invoice amount -taxes)');
  const qty = signed(amazon ? 'quantity' : 'item quantity');
  let rt, iamt, camt, samt, csamt;
  if (amazon) {
    const rates = ['igst rate', 'cgst rate', 'sgst rate', 'utgst rate'].map(k => number(r,k));
    rt = r2(100 * rates.reduce((a,b) => a+b, 0));
    const total = signed('total tax amount' in r ? 'total tax amount' : 'total tax');
    if (Number(r['compensatory cess rate']) || Number(r['compensatory cess tax'])) throw Error('Amazon cess transactions need separate review.');
    if (rates[0] && rates.slice(1).some(Boolean)) throw Error('Conflicting interstate and intrastate rates.');
    if (!rates.some(Boolean) && total !== 0) throw Error('Tax amount with no applicable rate.');
    iamt = rates[0] ? total : 0;
    camt = rt && !rates[0] ? r2(total * rates[1] / (rt / 100)) : 0;
    samt = r2(total - iamt - camt);
    csamt = 0;
  } else {
    rt = r2(number(r,'igst rate') + number(r,'cgst rate') + number(r,'sgst rate (or utgst as applicable)'));
    iamt = signed('igst amount');
    camt = signed('cgst amount');
    samt = signed('sgst amount (or utgst as applicable)');
    csamt = signed('luxury cess amount');
  }
  const id = amazon ? (returned ? r['credit note no.'] || r['credit note number'] || r['credit note no'] : r['invoice number']) : r['buyer invoice id'];
  if ((amazon || !returned) && !id) throw Error('The report is missing an invoice or credit note number.');
  return { invoiceKey: id || r['buyer invoice id'], gross: Math.abs(number(r,amazon ? 'invoice amount' : 'buyer invoice amount')), hsn, qty, pos, txval, rt, iamt, camt, samt, csamt,
    etin: settings[market], document: (amazon || !returned) ? { id: String(id), credit: returned } : null };
}

function documentRanges(documents) {
  return [false,true].flatMap(credit => {
    const series = new Map();
    for (const doc of documents.filter(d => d.credit === credit)) {
      const id = String(doc.id ?? '').trim();
      if (!id) throw Error('A document number is missing.');
      const match = id.match(/^(.*?)(\d+)$/);
      const prefix = match ? match[1] : id;
      const digits = match ? match[2] : '';
      const key = JSON.stringify([prefix,digits.length]);
      if (!series.has(key)) series.set(key, new Set());
      series.get(key).add(id);
    }
    const groups = [...series.values()].map(set => {
      const ids = [...set].sort();
      const from = ids[0], to = ids.at(-1);
      const total = from === to ? 1 : Number(BigInt(to.match(/\d+$/)[0]) - BigInt(from.match(/\d+$/)[0]) + 1n);
      if (!Number.isSafeInteger(total)) throw Error('Invoice range exceeds supported precision.');
      return { from, to, totnum: total, cancel: total - ids.length, net_issue: ids.length };
    }).sort((a,b) => a.from.localeCompare(b.from, 'en', { numeric: true }));
    return groups.length ? [{ doc_num: credit ? 5 : 1, doc_typ: credit ? 'Credit Note' : 'Invoices for outward supply',
      docs: groups.map((r,i) => ({ num: i+1, ...r })) }] : [];
  });
}

const amounts = ['txval','iamt','samt','camt','csamt'];
function accumulate(groups, key, fields, row) {
  if (!groups.has(key)) groups.set(key, { ...fields, txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 });
  const group = groups.get(key);
  for (const k of amounts) group[k] += row[k];
  if ('qty' in group) group.qty += row.qty;
}
function rounded(groups) {
  return [...groups.values()].map(g => ({ ...g, ...Object.fromEntries(amounts.map(k => [k, r2(g[k])])) }));
}

export function marketplaceReturn(rows, settings, reference = null) {
  const { gstin, month, year } = settings;
  if (!readyForGeneration(rows)) throw Error('Complete the reports for each uploaded marketplace.');
  const transactions = [], documents = [];
  for (const [type, sign] of [['tcs_sales',1],['tcs_sales_return',-1]]) {
    for (const row of rows[type] || []) transactions.push(readMeesho(row, sign, settings));
  }
  for (const row of rows.Tax_invoice_details || []) {
    const kind = String(row.Type).trim().replaceAll('_',' ').toUpperCase();
    if (!['INVOICE','CREDIT NOTE'].includes(kind)) continue;
    const date = parseDateMonthYear(row['Order Date']);
    if (date?.m === month && date.y === year) documents.push({ id: row['Invoice No.'], credit: kind === 'CREDIT NOTE' });
  }
  for (const market of ['flipkart','amazon']) {
    for (const [index,row] of (rows[market] || []).entries()) {
      try {
        const item = readRetail(row,market,settings);
        transactions.push(item);
        if (item.document) documents.push(item.document);
      } catch (e) { throw Error(`${market} row ${index + 2}: ${e.message}`); }
    }
  }
  const invoices = new Map();
  const largeInvoiceThreshold = year * 100 + month >= 202408 ? 100000 : 250000;
  const b2cs = new Map(), hsn = new Map(), operators = new Map();
  for (const row of transactions) {
    const { etin, pos, rt } = row;
    if (!/^\d{2}[A-Z0-9]{13}$/.test(etin || '')) throw Error('Enter the TCS operator GSTIN for each uploaded marketplace.');
    if (!/^\d{4}(?:\d{2}){0,2}$/.test(row.hsn)) throw Error(`Review HSN "${row.hsn}" before generating.`);
    if (pos !== gstin.slice(0,2) && row.invoiceKey) {
      const invoice = JSON.stringify([etin, row.invoiceKey, row.qty < 0]);
      const gross = (invoices.get(invoice) || 0) + row.gross;
      if (gross > largeInvoiceThreshold) throw Error(`Invoice ${row.invoiceKey} needs a large interstate B2C review.`);
      invoices.set(invoice, gross);
    }
    // The November reference retains four decimal places per line in the state totals.
    accumulate(b2cs, `${pos}|${rt}`, { sply_ty: pos === gstin.slice(0,2) ? 'INTRA' : 'INTER', rt, typ:'OE', pos }, { ...row, txval: Number(row.txval.toFixed(4)) });
    accumulate(hsn, `${row.hsn}|${rt}`, { hsn_sc: row.hsn, uqc:'PCS', qty:0, rt }, row);
    accumulate(operators, etin, { etin }, row);
  }
  const stateOrder = new Map([...new Set(transactions.map(row => row.pos))].map((pos,i) => [pos,i]));
  const output = alignOutputOrder({ gstin, fp: buildFP(month,year),
    b2cs: rounded(b2cs).sort((a,b) => stateOrder.get(a.pos) - stateOrder.get(b.pos)).filter(g => amounts.some(k => g[k] !== 0)).map(g => {
      const intra = g.sply_ty === 'INTRA';
      const half = intra ? r2(g.txval * g.rt / 200) : 0;
      return { ...g, iamt: intra ? 0 : r2(g.txval * g.rt / 100), camt: half, samt: half };
    }),
    doc_issue: { doc_det: documentRanges(documents) },
    supeco: { clttx: rounded(operators).map(g => ({ etin:g.etin, suppval:Math.round(operators.get(g.etin).txval),
      igst:g.iamt, cgst:g.camt, sgst:g.samt, cess:g.csamt, flag:'N' })) },
    hsn: { hsn_b2c: rounded(hsn).filter(g => g.qty || amounts.some(k => g[k])).sort((a,b) => a.hsn_sc.localeCompare(b.hsn_sc))
      .map((g,i) => ({ num:i+1, ...g })) }
  }, reference);
  const summary = buildSummary([], [], output);
  for (const row of transactions) {
    if (row.qty < 0) { summary.returnCount++; summary.totalReturnTsv -= row.txval; }
    else { summary.salesCount++; summary.totalSalesTsv += row.txval; }
  }
  summary.netTsv = r2(summary.totalSalesTsv - summary.totalReturnTsv);
  summary.totalSalesTsv = r2(summary.totalSalesTsv);
  summary.totalReturnTsv = r2(summary.totalReturnTsv);
  return { output, summary };
}
