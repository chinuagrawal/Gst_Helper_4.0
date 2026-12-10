import { allTaxRows, invoiceTaxRows } from './utils/billingReports.js';
import { useEffect, useState, useRef } from "react";
import { POS_TO_STATE } from "./utils/constants.js";
import { reportBundle } from "./utils/reportDownloads.js";
import { filingChecks } from "./utils/filingChecks.js";
import { loadHSNDirectory, searchHSN } from "./utils/hsnDirectory.js";
import "./FilingWorkflow.css";

const money = (value) =>
  Number(value || 0).toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
  });
const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);
const months = Array.from({ length: 12 }, (_, i) =>
  new Date(2026, i, 1).toLocaleString("en-IN", { month: "long" }),
);
const markets = [
  {
    name: "Meesho",
    logo: "/logos/meesho.png",
    color: "#cf3277",
    hint: "Sales, returns and tax invoice workbooks, or their ZIP files.",
    files: [
      ["tcs_sales", "TCS Sales"],
      ["tcs_sales_return", "TCS Sales Return"],
      ["Tax_invoice_details", "Tax Invoice Details"],
    ],
  },
  {
    name: "Flipkart",
    logo: "/logos/flipkart.png",
    color: "#2465cc",
    hint: "Sales Report or the multi-sheet GSTR report.",
    files: [["flipkart", "Flipkart Sales / GSTR Report"]],
  },
  {
    name: "Amazon",
    logo: "/logos/amazon.svg",
    color: "#283443",
    hint: "B2C Merchant Tax Report (CSV). Amazon support is beta.",
    files: [["amazon", "Amazon B2C MTR"]],
  },
];
function Table({ headers, children }) {
  return (
    <div className="fw-table-scroll" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
export default function FilingWorkflow(p) {
  const [stage, setStage] = useState(null);
  const [editCode, setEditCode] = useState("");
  const [replacement, setReplacement] = useState("");
  const [editError, setEditError] = useState("");
  const [directory, setDirectory] = useState(null);
  const [directoryError, setDirectoryError] = useState("");
  const [agreed, setAgreed] = useState(false);
  const heading = useRef(null);
  const output = p.output;
  useEffect(() => {
    let active = true;
    loadHSNDirectory()
      .then((data) => { if (active) { setDirectory(data); setDirectoryError(""); } })
      .catch(() => { if (active) setDirectoryError("The HSN directory could not be loaded. Check your connection and retry."); });
    return () => { active = false; };
  }, []);
  function retryDirectory() {
    setDirectoryError("");
    loadHSNDirectory()
      .then((data) => { setDirectory(data); setDirectoryError(""); })
      .catch(() => setDirectoryError("The HSN directory could not be loaded. Check your connection and retry."));
  }
  const current = output ? (stage ?? 1) : 0;
  const hsn = [...(output?.hsn?.hsn_b2c || []), ...(output?.hsn?.hsn_b2b || [])];
  const salesTotals = allTaxRows(output);
  const b2cs = output?.b2cs || [];
  const docs = (output?.doc_issue?.doc_det || []).flatMap((g) =>
    g.docs.map((r) => ({ ...r, type: g.doc_typ })),
  );
  const eco = output?.supeco?.clttx || [];
  const checks = filingChecks(output, p.rows, p.options, p.comparison, directory);
  const failures = checks.filter((c) => c.status === "fail");
  const confirmations = checks.filter(
    (c) => c.status === "review" && c.group !== "Documents issued",
  );
  const ready = !p.billingBusy && p.downloadAllowed && !!directory && !failures.length && !confirmations.length;
  const disabled = !p.restored || p.loading;
  function go(next) {
    setStage(next);
    setAgreed(false);
    requestAnimationFrame(() => {
      heading.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
        block: "start",
      });
      heading.current?.focus({ preventScroll: true });
    });
  }
  function generate() {
    if (p.onGenerate()) go(1);
  }
  function upload(files) {
    setAgreed(false);
    setStage(0);
    p.onUpload(files);
  }
  async function downloadCSV() {
    const blob = new Blob([await reportBundle(output)], {
      type: "application/zip",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${p.client.tradeName.replace(/[^a-z0-9]+/gi, "_")}_${output.fp}_reports.zip`;
    a.click();
    URL.revokeObjectURL(url);
  }
  function downloadSummary() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            gstin: output.gstin,
            period: output.fp,
            summary: p.summary,
            checks,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${p.client.tradeName.replace(/[^a-z0-9]+/gi, "_")}_${output.fp}_review.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div
      className="filing-workflow"
      data-keyboard-screen="generator"
      onKeyDown={(e) => {
        if (
          e.defaultPrevented ||
          e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          e.shiftKey ||
          e.target.closest("input,textarea,select") ||
          e.target.isContentEditable
        )
          return;
        if ((e.key === "Escape" || e.key === "Backspace") && current > 0) {
          e.preventDefault();
          go(current - 1);
        }
      }}
    >
      <div className="fw-topline">
        <span>GST HELPER</span>
        <span>Marketplace returns, made simpler</span>
      </div>
      <div className="fw-page">
        <header className="fw-heading">
          <div>
            {p.canGoBack && (
              <button className="fw-link" onClick={p.onBack}>
                ← Back
              </button>
            )}
            <p className="fw-eyebrow">MEESHO · FLIPKART · AMAZON</p>
            <h1>File your GSTR-1.</h1>
            <p>
              Bring your reports. Review the numbers. Download your filing JSON.
            </p>
          </div>
          <div className="fw-client">
            <strong>{p.client.tradeName}</strong>
            <span>{p.client.gstin}</span>
            <span>{p.client.partyName}</span>
          </div>
        </header>
        <div className="fw-intro">
          <div>
            <span className="fw-tag">Your workspace</span>
            <h2>One return. All your marketplaces.</h2>
            <p>
              Upload any combination of supported reports. Your client and month
              stay together.
            </p>
          </div>
          <div className="fw-intro-dark">
            <span className="fw-tag">You stay in control</span>
            <h2>Check first. File with confidence.</h2>
            <p>
              Review state-wise sales, HSN codes and invoice series before
              downloading.
            </p>
          </div>
        </div>
        <nav className="fw-steps" aria-label="Filing steps">
          {["Upload", "Review", "Checks", "Download"].map((label, i) => (
            <button
              key={label}
              aria-current={current === i ? "step" : undefined}
              disabled={(i > 0 && !output) || (i === 3 && !ready)}
              onClick={() => go(i)}
            >
              <b>{current > i ? "✓" : i + 1}</b>
              {label}
            </button>
          ))}
        </nav>
        <div className="fw-layout">
          <main>
            <h2 className="fw-stage-heading" ref={heading} tabIndex={-1}>
              {
                [
                  "Upload your reports",
                  "Review your return",
                  "Check before you download",
                  "Your return is ready",
                ][current]
              }
            </h2>
            <p className="fw-status" role="status">
              {p.saveStatus}
            </p>
            {p.restoreError && (
              <div className="fw-notice">
                <strong>Saved uploads could not be restored.</strong>
                <p>
                  {p.restoreError} You can still use new reports in this
                  session.
                </p>
                <button
                  disabled={Object.values(p.rows).some((r) => r?.length)}
                  onClick={p.onRetry}
                >
                  Retry saved uploads
                </button>
              </div>
            )}
            {p.error && (
              <div role="alert" className="fw-error">
                {p.error}
              </div>
            )}
            {p.billingPanel}
            {current === 0 && (
              <>
                <section className="fw-card fw-setup">
                  <h3>Your filing details</h3>
                  <div className="fw-fields">
                    <label>
                      GSTIN
                      <input value={p.client.gstin} readOnly />
                    </label>
                    <label>
                      State
                      <input
                        value={
                          POS_TO_STATE[p.client.gstin.slice(0, 2)] ||
                          p.client.gstin.slice(0, 2)
                        }
                        readOnly
                      />
                    </label>
                    <label>
                      Month
                      <select
                        value={p.month}
                        disabled={disabled || p.saveStatus === "Saving…"}
                        onChange={(e) =>
                          p.onPeriodChange(+e.target.value, p.year)
                        }
                      >
                        {months.map((m, i) => (
                          <option key={m} value={i + 1}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Year
                      <select
                        value={p.year}
                        disabled={disabled || p.saveStatus === "Saving…"}
                        onChange={(e) =>
                          p.onPeriodChange(p.month, +e.target.value)
                        }
                      >
                        {Array.from(
                          { length: 7 },
                          (_, i) => new Date().getFullYear() - 3 + i,
                        ).map((y) => (
                          <option key={y}>{y}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Annual turnover
                      <select
                        value={p.options.turnover || "upto"}
                        onChange={(e) => p.onOption("turnover", e.target.value)}
                      >
                        <option value="upto">Up to ₹5 crore</option>
                        <option value="above">Above ₹5 crore</option>
                      </select>
                    </label>
                    <label>
                      Report format
                      <select
                        value={p.format}
                        disabled={disabled}
                        onChange={(e) => p.onFormat(e.target.value)}
                      >
                        <option value="marketplace">Marketplace GSTR-1</option>
                        <option
                          value="repotic"
                          disabled={Boolean(
                            p.rows.flipkart?.length || p.rows.amazon?.length,
                          )}
                        >
                          Repotic · Meesho
                        </option>
                      </select>
                    </label>
                  </div>
                  <p className="fw-small">
                    Prepare one month at a time. This screen generates monthly
                    marketplace reports.
                  </p>
                </section>
                <label
                  className={`fw-bulk ${disabled ? "fw-disabled" : ""}`}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (!disabled) upload(Array.from(e.dataTransfer.files));
                  }}
                >
                  <span className="fw-upload-icon">↑</span>
                  <strong>Add all your marketplace reports</strong>
                  <span>
                    Drop files here or click to browse · XLSX, XLS, ZIP, CSV
                  </span>
                  <input
                    aria-label="Add all marketplace reports"
                    type="file"
                    multiple
                    disabled={disabled}
                    accept=".xlsx,.xls,.zip,.csv,.tsv,.txt"
                    onChange={(e) => {
                      upload(Array.from(e.target.files));
                      e.target.value = "";
                    }}
                  />
                </label>
                {markets
                  .filter(
                    (m) => p.format === "marketplace" || m.name === "Meesho",
                  )
                  .map((m) => (
                    <section key={m.name} className="fw-card fw-market">
                      <header>
                        <span
                          className="fw-market-mark"
                          style={{ background: m.color }}
                        >
                          <img src={m.logo} alt="" width="32" height="32" />
                        </span>
                        <div>
                          <h3>{m.name}</h3>
                          <p>{m.hint}</p>
                        </div>
                        <span className="fw-optional">Optional</span>
                      </header>
                      <div className="fw-file-grid">
                        {m.files.map(([key, label]) => (
                          <div
                            className={`fw-file ${p.fileNames[key] ? "fw-file-done" : ""}`}
                            key={key}
                          >
                            <label>
                              <span>
                                {p.fileNames[key]
                                  ? "✓ Report added"
                                  : "↑ Add report"}
                              </span>
                              <strong>{label}</strong>
                              <small>{p.fileNames[key] || "Choose file"}</small>
                              <input
                                aria-label={label}
                                type="file"
                                disabled={disabled}
                                accept=".xlsx,.xls,.zip,.csv,.tsv,.txt"
                                onChange={(e) => {
                                  upload(Array.from(e.target.files));
                                  e.target.value = "";
                                }}
                              />
                            </label>
                            {p.fileNames[key] && (
                              <button
                                className="fw-link"
                                disabled={disabled}
                                onClick={() => p.onRemove(key)}
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                      {m.name !== "Meesho" &&
                        p.rows[m.name.toLowerCase()]?.length > 0 && (
                          <label className="fw-operator">
                            Operator GSTIN (TCS)
                            <input
                              maxLength={15}
                              value={
                                p.options[m.name.toLowerCase()] ??
                                (m.name === "Flipkart" &&
                                p.client.gstin.startsWith("08")
                                  ? "08AACCF0683K1CS"
                                  : "")
                              }
                              onChange={(e) =>
                                p.onOption(m.name.toLowerCase(), e.target.value)
                              }
                            />
                          </label>
                        )}
                    </section>
                  ))}
                {p.rows.flipkart?.length > 0 && (
                  <section className="fw-card">
                    <h3>Additional credit notes · Table 13</h3>
                    <p>Flipkart reports may omit credit-note numbers even when returns are deducted. Check your credit-note register. Add only issued notes missing from the uploaded reports for this filing month, one number per line.</p>
                    <label htmlFor="additional-credit-notes">Missing credit-note numbers (optional)</label>
                    <textarea id="additional-credit-notes" rows={3}
                      value={p.options.additionalCreditNotes || ''} disabled={disabled}
                      onChange={e => p.onOption('additionalCreditNotes', e.target.value)} />
                    <p>This changes document counts only. Sales and tax are not deducted again.</p>
                  </section>
                )}
                <div className="fw-actions">
                  <button
                    className="fw-primary"
                    data-shortcut="g"
                    disabled={disabled || !p.isReady}
                    onClick={generate}
                  >
                    {p.loading ? "Reading reports…" : "Continue to review →"}
                  </button>
                  <button
                    className="fw-link"
                    disabled={disabled}
                    onClick={() => {
                      p.onReset();
                      go(0);
                    }}
                  >
                    Clear all
                  </button>
                </div>
                {!p.isReady && Object.values(p.rows).some((r) => r?.length) && (
                  <p className="fw-notice">
                    For Meesho, add its sales, returns and tax invoice
                    workbooks. Other marketplaces can be used independently.
                  </p>
                )}
              </>
            )}

            {current > 0 && output && (
              <>
                <div className="fw-total">
                  <span>
                    {months[p.month - 1]} {p.year} · {output.gstin}
                  </span>
                  <p>Net taxable sales · All sections</p>
                  <strong>{money(sum(salesTotals, "txval"))}</strong>
                  <div className="fw-metrics">
                    {[
                      [
                        "Total GST",
                        money(
                          sum(salesTotals, "iamt") +
                            sum(salesTotals, "camt") +
                            sum(salesTotals, "samt"),
                        ),
                      ],
                      ["IGST", money(sum(salesTotals, "iamt"))],
                      [
                        "CGST + SGST",
                        money(sum(salesTotals, "camt") + sum(salesTotals, "samt")),
                      ],
                      ["States", new Set([...b2cs.map(r => r.pos), ...(output.b2b || []).flatMap(g => g.inv.map(i => i.pos)), ...(output.b2cl || []).map(g => g.pos)]).size],
                    ].map(([k, v]) => (
                      <div key={k}>
                        <span>{k}</span>
                        <b>{v}</b>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
            {current === 1 && (
              <>
                <h3>How your return is organised</h3>
                <Table
                  headers={[
                    "Table",
                    "Count",
                    "Taxable",
                    "IGST",
                    "CGST",
                    "SGST",
                  ]}
                >
                  {[
                    ["4 · B2B", invoiceTaxRows({ b2b: output.b2b }), "txval", "iamt", "camt", "samt"],
                    ["5 · B2C (Large)", invoiceTaxRows({ b2cl: output.b2cl }), "txval", "iamt", "camt", "samt"],
                    ["7 · B2C (Others)", b2cs, "txval", "iamt", "camt", "samt"],
                    ["12 · HSN summary", hsn, "txval", "iamt", "camt", "samt"],
                    [
                      "14 · E-commerce operators",
                      eco,
                      "suppval",
                      "igst",
                      "cgst",
                      "sgst",
                    ],
                  ].map(([name, list, ...keys]) => (
                    <tr key={name}>
                      <td>{name}</td>
                      <td>{list.length}</td>
                      {keys.map((k) => (
                        <td key={k}>{money(sum(list, k))}</td>
                      ))}
                    </tr>
                  ))}
                  <tr>
                    <td>13 · Documents issued</td>
                    <td>{sum(docs, "net_issue")}</td>
                    <td colSpan={4}>Invoice and credit note series below</td>
                  </tr>
                </Table>
                <p className="fw-small">
                  Returns are netted against sales. Totals may differ by paise
                  due to rounding; operator supply values are rounded to whole
                  rupees.
                </p>
                <details className="fw-card">
                  <summary>Show all {b2cs.length} state-wise rows</summary>
                  <Table
                    headers={[
                      "State",
                      "Rate",
                      "Taxable",
                      "IGST",
                      "CGST",
                      "SGST",
                    ]}
                  >
                    {b2cs.map((r, i) => (
                      <tr key={i}>
                        <td>{POS_TO_STATE[r.pos] || r.pos}</td>
                        <td>{r.rt}%</td>
                        {["txval", "iamt", "camt", "samt"].map((k) => (
                          <td key={k}>{money(r[k])}</td>
                        ))}
                      </tr>
                    ))}
                  </Table>
                </details>
                {(output.b2b?.length > 0 || output.b2cl?.length > 0) && <>
                  <h3>Billing invoices · B2B and B2C large</h3>
                  <Table headers={['Section', 'Buyer GSTIN / State', 'Invoice', 'Date', 'Invoice value']}>
                    {[...(output.b2b || []).flatMap(g => g.inv.map(i => ({ ...i, section: 'B2B', buyer: g.ctin }))), ...(output.b2cl || []).flatMap(g => g.inv.map(i => ({ ...i, section: 'B2CL', buyer: g.pos })))].map(i => <tr key={`${i.section}-${i.buyer}-${i.inum}`}><td>{i.section}</td><td>{i.buyer}</td><td>{i.inum}</td><td>{i.idt}</td><td>{money(i.val)}</td></tr>)}
                  </Table>
                </>}
                <h3>HSN summary · Table 12 (B2C and B2B)</h3>
                <p className="fw-small">
                  Search the built-in GST HSN/SAC directory by code or product description.
                  Confirm that the description matches your product. Changes apply to this
                  return; update the seller panel separately.
                </p>
                <p className="fw-small">
                  {directory
                    ? `${directory.entries.length.toLocaleString("en-IN")} searchable codes · GST portal directory, downloaded ${directory.source.downloaded}`
                    : directoryError || "Loading GST HSN/SAC directory…"}
                  {directoryError && <button className="fw-link" onClick={retryDirectory}>Retry</button>}
                </p>
                <Table
                  headers={[
                    "HSN / SAC",
                    "Unit",
                    "Qty",
                    "Rate",
                    "Taxable",
                    "Tax",
                    "Edit",
                  ]}
                >
                  {hsn.map((r, i) => (
                    <tr
                      key={i}
                      className={directory && !directory.byCode.has(String(r.hsn_sc)) ? "fw-flagged" : ""}
                    >
                      <td>
                        <b>{r.hsn_sc}</b><small>{i < (output.hsn?.hsn_b2c?.length || 0) ? "B2C" : "B2B"}</small>
                        <small>{directory
                          ? directory.byCode.get(String(r.hsn_sc))?.description || "Not found in GST directory"
                          : "Directory loading…"}</small>
                      </td>
                      <td>{r.uqc}</td>
                      <td>{r.qty}</td>
                      <td>{r.rt}%</td>
                      <td>{money(r.txval)}</td>
                      <td>{money(r.iamt + r.camt + r.samt)}</td>
                      <td>
                        <button
                          className="fw-link"
                          onClick={() => {
                            setEditCode(r.hsn_sc);
                            setReplacement(r.hsn_sc);
                            setEditError("");
                          }}
                        >
                          Change
                        </button>
                      </td>
                    </tr>
                  ))}
                </Table>
                {editCode && (
                  <form
                    className="fw-card fw-edit"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!directory?.byCode.has(replacement.trim())) {
                        setEditError("Select an HSN/SAC code from the GST directory.");
                        return;
                      }
                      if (p.onCorrection(editCode, replacement.trim()))
                        setEditCode("");
                    }}
                  >
                    <h3>Change HSN {editCode}</h3>
                    <label>
                      Search HSN/SAC code or product description
                      <input
                        autoFocus
                        maxLength={100}
                        value={replacement}
                        onChange={(e) => { setReplacement(e.target.value); setEditError(""); }}
                      />
                    </label>
                    {directory && replacement.trim() && (
                      <div className="fw-hsn-results" aria-label="HSN search results">
                        {searchHSN(directory, replacement).map((item) => (
                          <button
                            type="button"
                            key={item.code}
                            className={replacement === item.code ? "fw-hsn-selected" : ""}
                            onClick={() => { setReplacement(item.code); setEditError(""); }}
                          >
                            <b>{item.code}</b><span>{item.description}</span>
                          </button>
                        ))}
                        {searchHSN(directory, replacement).length === 0 && (
                          <p className="fw-small">No matching directory codes. Try another description.</p>
                        )}
                      </div>
                    )}
                    {directoryError && <p role="alert">{directoryError} <button type="button" onClick={retryDirectory}>Retry</button></p>}
                    {editError && <p role="alert">{editError}</p>}
                    <div className="fw-actions">
                      <button className="fw-primary" type="submit">
                        Apply correction
                      </button>
                      <button type="button" onClick={() => setEditCode("")}>
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
                <h3>Documents issued · Table 13</h3>
                <Table
                  headers={[
                    "Type",
                    "From",
                    "To",
                    "Total",
                    "Cancelled",
                    "Issued",
                  ]}
                >
                  {docs.map((r, i) => (
                    <tr key={i}>
                      <td>{r.type}</td>
                      <td>{r.from}</td>
                      <td>{r.to}</td>
                      <td>{r.totnum}</td>
                      <td>{r.cancel}</td>
                      <td>{r.net_issue}</td>
                    </tr>
                  ))}
                </Table>
                <h3>Supplies through e-commerce operators · Table 14</h3>
                <Table
                  headers={[
                    "Operator GSTIN",
                    "Net supplies",
                    "IGST",
                    "CGST",
                    "SGST",
                    "Cess",
                  ]}
                >
                  {eco.map((r) => (
                    <tr key={r.etin}>
                      <td>{r.etin}</td>
                      {["suppval", "igst", "cgst", "sgst", "cess"].map((k) => (
                        <td key={k}>{money(r[k])}</td>
                      ))}
                    </tr>
                  ))}
                </Table>
                <details className="fw-card">
                  <summary>Advanced · reference comparison and JSON</summary>
                  <label className="fw-reference">
                    Upload reference JSON
                    <input
                      type="file"
                      accept=".json"
                      onChange={(e) => p.onReference(e.target.files?.[0])}
                    />
                  </label>
                  <p>{p.referenceName}</p>
                  {p.comparison && (
                    <>
                      <p>
                        {p.comparison.ok
                          ? "Exact match against the reference."
                          : `${p.comparison.diffs.length} differences. Download is blocked until resolved.`}
                      </p>
                      {!p.comparison.ok && (
                        <Table headers={["Field", "Generated", "Reference"]}>
                          {p.comparison.diffs.map((d, i) => (
                            <tr key={i}>
                              <td>{d.path}</td>
                              <td>{JSON.stringify(d.ours)}</td>
                              <td>{JSON.stringify(d.ref)}</td>
                            </tr>
                          ))}
                        </Table>
                      )}
                    </>
                  )}
                  <pre>{JSON.stringify(output, null, 2)}</pre>
                </details>
                <div className="fw-actions">
                  <button className="fw-primary" onClick={() => go(2)}>
                    Run all checks →
                  </button>
                  <button className="fw-link" onClick={() => go(0)}>
                    Change files
                  </button>
                </div>
              </>
            )}
            {current === 2 && (
              <>
                {!directory && <p className="fw-notice" role="status">
                  {directoryError || "Loading GST HSN/SAC directory…"}
                  {directoryError && <button className="fw-link" onClick={retryDirectory}>Retry</button>}
                </p>}
                <p className="fw-notice">
                  {failures.length
                    ? `${failures.length} check(s) need attention.`
                    : "No blocking errors in the checks below."}{" "}
                  Review confirmations before proceeding.
                </p>
                <div className="fw-check-grid">
                  {[...new Set(checks.map((c) => c.group))].map((group) => (
                    <section className="fw-card" key={group}>
                      <h3>
                        {group}
                        <small>
                          {
                            checks.filter(
                              (c) => c.group === group && c.status === "pass",
                            ).length
                          }
                          /{checks.filter((c) => c.group === group).length}
                        </small>
                      </h3>
                      <ul>
                        {checks
                          .filter((c) => c.group === group)
                          .map((c) => (
                            <li
                              key={c.label}
                              className={"fw-check-" + c.status}
                            >
                              <span aria-hidden="true">
                                {c.status === "pass"
                                  ? "✓"
                                  : c.status === "fail"
                                    ? "×"
                                    : "!"}
                              </span>
                              <div>
                                {c.label}
                                {c.status !== "pass" && c.detail && (
                                  <small>{c.detail}</small>
                                )}
                              </div>
                            </li>
                          ))}
                      </ul>
                    </section>
                  ))}
                </div>
                {failures.length > 0 && (
                  <div className="fw-error">
                    <strong>Fix before downloading</strong>
                    <ul>
                      {failures.map((c) => (
                        <li key={c.label}>
                          {c.label}:{" "}
                          {c.detail ||
                            "Return to review and correct the report."}
                        </li>
                      ))}
                    </ul>
                    <button onClick={() => go(1)}>Back to review</button>
                  </div>
                )}
                <section className="fw-card">
                  <h3>Read and confirm</h3>
                  {p.rows.flipkart?.some(
                    (r) => r.reportType === "flipkart-gstr",
                  ) && (
                    <label className="fw-checkbox">
                      <input
                        type="checkbox"
                        checked={p.options.periodConfirmed === "YES"}
                        onChange={(e) =>
                          p.onOption(
                            "periodConfirmed",
                            e.target.checked ? "YES" : "NO",
                          )
                        }
                      />
                      <span>
                        The Flipkart GSTR workbook covers {months[p.month - 1]}{" "}
                        {p.year}. It has no transaction dates to verify this
                        automatically.
                      </span>
                    </label>
                  )}
                  <label className="fw-checkbox">
                    <input
                      type="checkbox"
                      checked={p.options.hsnConfirmed === "YES"}
                      onChange={(e) =>
                        p.onOption(
                          "hsnConfirmed",
                          e.target.checked ? "YES" : "NO",
                        )
                      }
                    />
                    <span>
                      I have checked the HSN classifications against my products
                      and the GST master.
                    </span>
                  </label>
                </section>
                <div className="fw-actions">
                  <button
                    className="fw-primary"
                    disabled={!ready}
                    onClick={() => go(3)}
                  >
                    Get my GSTR-1 file →
                  </button>
                  <button className="fw-link" onClick={() => go(1)}>
                    Back to review
                  </button>
                </div>
              </>
            )}
            {current === 3 && (
              <section className="fw-card fw-download">
                <div className="fw-success-icon">✓</div>
                <h2>Your GSTR-1 JSON is ready.</h2>
                <p>
                  {p.client.tradeName} · {months[p.month - 1]} {p.year}
                </p>
                <p>
                  Download the file, upload it to the GST portal, then review
                  and submit your return there.
                </p>
                <label className="fw-checkbox">
                  <input
                    type="checkbox"
                    checked={agreed}
                    onChange={(e) => setAgreed(e.target.checked)}
                  />
                  <span>
                    I have reviewed the figures, HSN codes and document series
                    against my records.
                  </span>
                </label>
                <button
                  className="fw-primary"
                  data-shortcut="j"
                  disabled={!ready || !agreed}
                  onClick={p.onDownload}
                >
                  ↓ Download GSTR-1 JSON
                </button>
                <div className="fw-actions">
                  <button onClick={downloadCSV}>CSV bundle</button>
                  <button onClick={() => window.print()}>Print summary</button>
                  <button onClick={downloadSummary}>
                    Download review summary
                  </button>
                  <button className="fw-link" onClick={() => go(1)}>
                    Review again
                  </button>
                </div>
                <ol>
                  <li>
                    Open GSTR-1 for the same GSTIN and filing period on the GST
                    portal.
                  </li>
                  <li>Upload the JSON using the offline upload option.</li>
                  <li>
                    Review the portal summary and resolve any portal errors
                    before submitting.
                  </li>
                </ol>
                <h3>Reconcile marketplace TCS values</h3>
                <p className="fw-small">
                  Enter the net supplies shown in your marketplace TCS records
                  to compare them with Table 14.
                </p>
                <Table
                  headers={[
                    "Operator GSTIN",
                    "Table 14",
                    "Portal value",
                    "Difference",
                  ]}
                >
                  {eco.map((r) => {
                    const key = "portal_" + r.etin;
                    const entered = p.options[key] ?? "";
                    const valid =
                      entered !== "" && Number.isFinite(Number(entered));
                    return (
                      <tr key={r.etin}>
                        <td>{r.etin}</td>
                        <td>{money(r.suppval)}</td>
                        <td>
                          <input
                            aria-label={"Portal value for " + r.etin}
                            type="number"
                            step="0.01"
                            value={entered}
                            onChange={(e) => p.onOption(key, e.target.value)}
                          />
                        </td>
                        <td>
                          {valid ? money(Number(entered) - r.suppval) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </Table>
              </section>
            )}
          </main>
          <aside>
            <div className="fw-aside-card">
              <span className="fw-tag">A clear path to filing</span>
              <h2>
                Four steps.
                <br />
                Nothing hidden.
              </h2>
              <ol>
                {[
                  ["Upload", "Add only the marketplaces you used."],
                  ["Review", "Inspect sales, returns, HSN and documents."],
                  ["Checks", "Resolve errors and confirm your records."],
                  ["Download", "Take the JSON to the GST portal."],
                ].map(([a, b]) => (
                  <li key={a}>
                    <strong>{a}</strong>
                    <span>{b}</span>
                  </li>
                ))}
              </ol>
            </div>
            <p className="fw-small">
              Your existing account and monthly cloud saves remain connected.
              Downloading a file does not submit a return to the GST portal.
            </p>
          </aside>
        </div>
        <footer className="fw-footer">
          GST Helper · Your reports. Your review. Your return.
        </footer>
      </div>
    </div>
  );
}
