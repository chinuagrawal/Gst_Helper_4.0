import { r2, POS_TO_STATE } from './constants.js';
import { gstinChecksum } from './filingChecks.js';

const fields = ['txval', 'iamt', 'camt', 'samt', 'csamt'];
const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
export function invoiceTaxRows(output) {
  return [...(output?.b2b || []), ...(output?.b2cl || [])].flatMap(g => g.inv.flatMap(i => i.itms.map(t => t.itm_det)));
}
export function allTaxRows(output) { return [...(output?.b2cs || []), ...invoiceTaxRows(output)]; }
function mergeRows(rows, additions, key) {
  const map = new Map(rows.map(row => [key(row), { ...row }]));
  for (const row of additions) {
    const id = key(row), old = map.get(id);
    if (!old) map.set(id, { ...row });
    else {
      for (const k of fields) old[k] = r2(old[k] + row[k]);
      if ('qty' in row) old.qty = r2(old.qty + row.qty);
    }
  }
  return [...map.values()];
}
export function combineBilling(base, invoices, settings, marketplaceRows = {}) {
  const output = structuredClone(base || { gstin: settings.gstin, fp: `${String(settings.month).padStart(2, '0')}${settings.year}`, b2cs: [], hsn: { hsn_b2c: [] }, doc_issue: { doc_det: [] }, supeco: { clttx: [] } });
  const excluded = new Set(settings.billingExcluded || []);
  const selected = invoices.filter(i => !excluded.has(i.id));
  const month = `${settings.year}-${String(settings.month).padStart(2, '0')}`;
  const seen = new Map(), numbers = new Set();
  const b2b = new Map(), b2cl = new Map(), b2cs = [], hsnB2B = [], hsnB2C = [], docs = [];
  const sourceNumbers = new Set([
    ...(marketplaceRows.Tax_invoice_details || []).map(i => i['Invoice No.']),
    ...(marketplaceRows.amazon || []).map(i => Object.fromEntries(Object.entries(i).map(([k,v]) => [k.toLowerCase(),v]))['invoice number']),
    ...(marketplaceRows.flipkart || []).map(i => Object.fromEntries(Object.entries(i).map(([k,v]) => [k.toLowerCase(),v]))['buyer invoice id']),
  ].filter(Boolean).map(String));
  for (const invoice of selected) {
    if (invoice.gstin !== settings.gstin || !invoice.date?.startsWith(month + '-')) throw Error('Billing GSTIN or filing month does not match. Sync invoices again.');
    if (!invoice.id || !['draft', 'issued', 'void'].includes(invoice.status)) throw Error('Invalid billing invoice.');
    if (seen.has(invoice.id)) {
      if (seen.get(invoice.id) !== JSON.stringify(invoice)) throw Error('Conflicting copies of a billing invoice. Sync again.');
      continue;
    }
    seen.set(invoice.id, JSON.stringify(invoice));
    if (invoice.status === 'draft') {
      if (invoice.number && invoice.number !== 'DRAFT') throw Error(`Reissue or cancel reopened invoice ${invoice.number} before filing.`);
      continue;
    }
    if (!/^[A-Za-z0-9/-]{1,16}$/.test(invoice.number)) throw Error(`Billing invoice number ${invoice.number} must contain 1–16 letters, digits, / or -.`);
    if (numbers.has(invoice.number) || sourceNumbers.has(invoice.number)) throw Error(`Invoice ${invoice.number} appears more than once. Exclude its billing copy if it is already in a marketplace report.`);
    numbers.add(invoice.number);
    // Check aggregate marketplace document ranges where individual IDs are unavailable.
    for (const group of output.doc_issue?.doc_det || []) for (const d of group.docs || []) {
      const a = String(d.from).match(/^(.*?)(\d+)$/), b = String(d.to).match(/^(.*?)(\d+)$/), n = invoice.number.match(/^(.*?)(\d+)$/);
      if (group.doc_num === 1 && (invoice.number === d.from || (a && b && n && a[1] === n[1] && b[1] === n[1] && BigInt(n[2]) >= BigInt(a[2]) && BigInt(n[2]) <= BigInt(b[2])))) throw Error(`Billing invoice ${invoice.number} overlaps a marketplace invoice range. Review and exclude the duplicate.`);
    }
    docs.push({ from: invoice.number, to: invoice.number, totnum: 1, cancel: invoice.status === 'void' ? 1 : 0, net_issue: invoice.status === 'void' ? 0 : 1 });
    if (invoice.status === 'void') continue;
    if (!POS_TO_STATE[invoice.placeOfSupply]) throw Error(`Invalid place of supply on ${invoice.number}.`);
    const registered = invoice.customerType === 'B2B';
    if (!['B2B', 'B2C'].includes(invoice.customerType) || (registered && !gstinChecksum(invoice.customerGstin)) || (!registered && invoice.customerGstin)) throw Error(`Review buyer GSTIN and B2B/B2C type on ${invoice.number}.`);
    const intra = invoice.placeOfSupply === settings.gstin.slice(0, 2);
    if (!invoice.items?.length) throw Error(`Invoice ${invoice.number} has no items.`);
    const lines = invoice.items.map(item => {
      if (![item.qty, item.price, item.discount, item.gst].every(Number.isFinite) || item.qty <= 0 || item.price < 0 || item.discount < 0 || item.discount > 100 || item.gst < 0 || item.gst > 100) throw Error(`Invalid amount on ${invoice.number}.`);
      if (!item.gst) throw Error(`Invoice ${invoice.number} has zero-rate items. Classify nil-rated/exempt supplies separately before combining.`);
      const hsn = settings.hsnCorrections?.[item.hsn] || String(item.hsn || '');
      const uqc = hsn.startsWith('99') ? 'NA' : String(item.unit).toUpperCase();
      if (!['PCS', 'NOS', 'KGS', 'MTR', 'LTR', 'BOX', 'SET', 'NA'].includes(uqc)) throw Error(`Review unit ${item.unit} on ${invoice.number}.`);
      const gross = round(item.qty * item.price), txval = round(gross - round(gross * item.discount / 100));
      return { hsn_sc: hsn, uqc, qty: uqc === 'NA' ? 0 : item.qty, rt: item.gst, txval, iamt: intra ? 0 : round(txval * item.gst / 100), camt: intra ? round(txval * item.gst / 200) : 0, samt: intra ? round(txval * item.gst / 200) : 0, csamt: 0 };
    });
    const rounding = invoice.roundOff || 0;
    if (!Number.isFinite(rounding) || Math.abs(rounding) > 0.5) throw Error(`Invalid round-off on ${invoice.number}.`);
    const val = round(lines.reduce((n, l) => n + l.txval + l.iamt + l.camt + l.samt, 0) + rounding);
    const large = !registered && !intra && val > (month >= '2024-08' ? 100000 : 250000);
    const rateLines = mergeRows([], lines, l => l.rt);
    if (registered || large) {
      const map = registered ? b2b : b2cl, key = registered ? invoice.customerGstin : invoice.placeOfSupply;
      if (!map.has(key)) map.set(key, registered ? { ctin: key, inv: [] } : { pos: key, inv: [] });
      map.get(key).inv.push({ inum: invoice.number, idt: invoice.date.split('-').reverse().join('-'), val,
        ...(registered ? { pos: invoice.placeOfSupply, rchrg: 'N', inv_typ: 'R' } : {}),
        itms: rateLines.map((line, index) => ({ num: index + 1, itm_det: Object.fromEntries(['rt', ...fields].map(k => [k, line[k]])) })) });
    } else for (const line of rateLines) b2cs.push({ sply_ty: intra ? 'INTRA' : 'INTER', typ: 'OE', pos: invoice.placeOfSupply, ...Object.fromEntries(['rt', ...fields].map(k => [k, line[k]])) });
    (registered ? hsnB2B : hsnB2C).push(...lines);
  }
  if (b2b.size) output.b2b = [...b2b.values()];
  if (b2cl.size) output.b2cl = [...b2cl.values()];
  output.b2cs = mergeRows(output.b2cs, b2cs, l => `${l.pos}|${l.rt}|${l.typ}`);
  const hsnKey = l => `${l.hsn_sc}|${l.rt}|${l.uqc}`;
  output.hsn.hsn_b2c = mergeRows(output.hsn.hsn_b2c, hsnB2C, hsnKey).map((l, i) => ({ ...l, num: i + 1 }));
  if (hsnB2B.length) output.hsn.hsn_b2b = mergeRows([], hsnB2B, hsnKey).map((l, i) => ({ ...l, num: i + 1 }));
  if (docs.length) {
    let group = output.doc_issue.doc_det.find(g => g.doc_num === 1);
    if (!group) { group = { doc_num: 1, doc_typ: 'Invoices for outward supply', docs: [] }; output.doc_issue.doc_det.push(group); }
    group.docs = [...group.docs, ...docs].map((d, i) => ({ ...d, num: i + 1 }));
  }
  return output;
}
