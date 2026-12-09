import { useState, useRef, useCallback, useEffect } from "react";
import { parseExcelFile, detectFileByColumns, detectFilingPeriod, unpackReports } from "./utils/excelParser.js";
import { generateOutput, buildSummary, alignOutputOrder } from "./utils/calculator.js";
import { POS_TO_STATE, buildFP } from "./utils/constants.js";
import {
  compareToReference,
  validateOutputStructure,
} from "./utils/compare.js";
import "./App.css";
import "./theme.css";
import useTableKeyboard from "./useTableKeyboard.js";
import ShortcutHelp from "./ShortcutHelp.jsx";
import NavigationBar from "./NavigationBar.jsx";
import FirebaseGate from "./FirebaseGate.jsx";
import { useAccount } from "./accountContext.js";
import { readRoute, routeHash, canNavigateBack } from "./utils/navigation.js";
import ClientHome from "./ClientHome.jsx";
import { filingKey, restoreFiling, saveFiling } from "./utils/filingStorage.js";
import { downloadFileName } from "./utils/filingDashboard.js";

import { marketplaceReturn, readyForGeneration } from "./utils/marketplaceReports.js";

const MONTHS = [
  { value: 1, label: "January" },
  { value: 2, label: "February" },
  { value: 3, label: "March" },
  { value: 4, label: "April" },
  { value: 5, label: "May" },
  { value: 6, label: "June" },
  { value: 7, label: "July" },
  { value: 8, label: "August" },
  { value: 9, label: "September" },
  { value: 10, label: "October" },
  { value: 11, label: "November" },
  { value: 12, label: "December" },
];

function getCurrentYear() {
  return new Date().getFullYear();
}

function Generator({ client, onBack, month, year, onPeriodChange, canGoBack }) {
  const [files, setFiles] = useState({
    tcs_sales: null,
    tcs_sales_return: null,
    Tax_invoice_details: null,
  });
  const [fileNames, setFileNames] = useState({
    tcs_sales: "",
    tcs_sales_return: "",
    Tax_invoice_details: "",
  });
  const [rows, setRows] = useState({
    tcs_sales: null,
    tcs_sales_return: null,
    Tax_invoice_details: null,
  });
  const [format, setFormat] = useState('marketplace');
  const [options, setOptions] = useState({});
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [restoreError, setRestoreError] = useState('');
  const [cloudReady, setCloudReady] = useState(false);
  const [restored, setRestored] = useState(false);
  const [saveStatus, setSaveStatus] = useState('Loading saved uploads…');
  const [manageFiles, setManageFiles] = useState(false);
  const [output, setOutput] = useState(null);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState("summary");
  const [reference, setReference] = useState(null);
  const [referenceName, setReferenceName] = useState("");
  const [comparison, setComparison] = useState(null);
  const [structureIssues, setStructureIssues] = useState([]);
  const referenceInput = useRef(null);
  const fileInputs = {
    tcs_sales: useRef(null),
    tcs_sales_return: useRef(null),
    Tax_invoice_details: useRef(null),
    amazon: useRef(null), flipkart: useRef(null),
  };

  useEffect(() => {
    let cancelled = false;
    setRestoreError('');
    setSaveStatus('Loading saved uploads…');
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Loading saved uploads timed out. Check your connection and retry.')), 20000);
    });
    Promise.race([restoreFiling(filingKey(client.id, month, year)), timeout]).then(saved => {
      if (cancelled) return;
      if (saved) {
        setFormat(saved.format || 'repotic'); setOptions(saved.options || {});
        setFiles(saved.files || {}); setFileNames(saved.fileNames || {}); setRows(saved.rows || {});
        setOutput(saved.output); setSummary(saved.summary);
        setReference(saved.reference); setReferenceName(saved.referenceName);
        setComparison(saved.comparison); setStructureIssues(saved.structureIssues || []);
      }
      setCloudReady(true);
      setRestored(true);
      setSaveStatus(saved ? 'Saved uploads restored for this month.' : 'Uploads will be saved for this month.');
    }).catch(err => {
      if (!cancelled) {
        setRestored(true);
        setCloudReady(false);
        setRestoreError(err.message || 'Unable to restore uploads.');
        setSaveStatus('Cloud unavailable. Upload, generate and download are available. This session is not saved to the cloud.');
      }
    }).finally(() => clearTimeout(timer));
    return () => { cancelled = true; clearTimeout(timer); };
  }, [client.id, month, year, restoreAttempt]);

  useEffect(() => {
    if (!restored || !cloudReady) return;
    let cancelled = false;
    // This effect synchronizes the save indicator with the browser database.
    // eslint-disable-next-line react/set-state-in-effect
    setSaveStatus('Saving…');
    saveFiling(filingKey(client.id, month, year), {
      files, fileNames, rows, output, summary, reference, referenceName, comparison, structureIssues, format, options,
    }).then(() => {
      if (!cancelled) setSaveStatus('Saved to your Firebase account for this month.');
    }).catch(() => {
      if (!cancelled) setSaveStatus('Uploads could not be saved. Check browser storage before leaving.');
    });
    return () => { cancelled = true; };
  }, [restored, cloudReady, client.id, month, year, files, fileNames, rows, output,
    summary, reference, referenceName, comparison, structureIssues, format, options]);

  const fileLabels = {
    ...(format === "marketplace" ? { flipkart: "Flipkart Sales / GSTR Report (optional)", amazon: "Amazon B2C MTR (optional)" } : {}),
    tcs_sales: "Meesho · tcs_sales.xlsx (optional)",
    tcs_sales_return: "tcs_sales_return.xlsx",
    Tax_invoice_details: "Tax_invoice_details.xlsx",
  };

  const handleFileChange = useCallback(async (selectedFiles) => {
    setError("");
    const selected = Array.from(selectedFiles || []);
    if (!selected.length) return;
    try {
      setLoading(true);
      const uploaded = {}, parsedRows = {}, names = {};
      for (const file of selected) {
      for (const source of await unpackReports(file)) {
        const parsed = await parseExcelFile(source);
        const detected = detectFileByColumns(parsed);
        if (!detected) throw new Error('The spreadsheet is empty or has unrecognized columns.');
        if (detected === 'tcs_sales' || detected === 'tcs_sales_return') {
          const period = detectFilingPeriod(parsed);
          if (period && (period.month !== month || period.year !== year)) {
            throw new Error(`Select ${MONTHS[period.month - 1].label} ${period.year} before uploading this file.`);
          }
          if (parsed.some(row => row.gstin && row.gstin !== client.gstin)) {
            throw new Error('The spreadsheet GST number does not match this client.');
          }
        }
        if (format === 'repotic' && ['amazon','flipkart'].includes(detected)) throw Error('Choose Marketplace GSTR-1 to upload this report.');
        if (uploaded[detected]) throw Error('Duplicate workbooks found for the same report.');
        uploaded[detected] = source;
        parsedRows[detected] = parsed;
        names[detected] = source.name;
      }
      }
      setFiles(prev => ({ ...prev, ...uploaded }));
      setRows(prev => ({ ...prev, ...parsedRows }));
      setFileNames(prev => ({ ...prev, ...names }));
      setManageFiles(false);
      setOutput(null);
      setSummary(null);
      setComparison(null);
      setStructureIssues([]);
    } catch (err) {
      setError(`Error parsing reports: ${err.message}`);
    } finally {
      setLoading(false);
    }
  }, [month, year, client.gstin, format]);

  const handleGenerate = useCallback(() => {
    setError("");
    if (!month || !year) {
      setError("Please select month and year");
      return;
    }
    try {
      setLoading(true);
      const fp = buildFP(month, year);
      let out, sum;
      if (format === 'marketplace') {
        const settings = { ...options, gstin: client.gstin, month, year,
          flipkart: options.flipkart ?? (client.gstin.startsWith('08') ? '08AACCF0683K1CS' : '') };
        const result = marketplaceReturn(rows, settings, reference);
        out = result.output;
        sum = result.summary;
      } else {
        out = generateOutput(rows.tcs_sales, rows.tcs_sales_return, rows.Tax_invoice_details, fp, month, year, reference);
        if (out.gstin !== client.gstin) throw Error('The uploaded GSTIN does not match this client.');
        sum = buildSummary(rows.tcs_sales, rows.tcs_sales_return, out);
      }
      const issues = validateOutputStructure(out);
      setOutput(out);
      setSummary(sum);
      setStructureIssues(issues);
      const cmp = reference ? compareToReference(out, reference) : null;
      setComparison(cmp);
      setActiveTab(cmp ? "compare" : "summary");
    } catch (err) {
      setError(`Error generating output: ${err.message}`);
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [rows, month, year, reference, client.gstin, format, options]);

  const handleReferenceChange = useCallback(
    async (file) => {
      setError("");
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (validateOutputStructure(parsed).length) {
          throw new Error('The reference must contain all required GSTR-1 sections.');
        }
        setReference(parsed);
        setReferenceName(file.name);
        if (output) {
          const aligned = alignOutputOrder(output, parsed);
          setOutput(aligned);
          const cmp = compareToReference(aligned, parsed);
          setComparison(cmp);
          setActiveTab("compare");
        }
      } catch (err) {
        setError(`Error parsing reference JSON: ${err.message}`);
        setReference(null);
        setReferenceName("");
        setComparison(null);
      }
    },
    [output],
  );

  const handleDownload = useCallback(() => {
    if (!output) return;
    const issues = validateOutputStructure(output);
    if (issues.length) {
      setError(
        "Download blocked: generated JSON is missing required GSTR-1 sections. " +
          issues.map((i) => i.path).join(", "),
      );
      setStructureIssues(issues);
      return;
    }
    if (reference) {
      const cmp = compareToReference(output, reference);
      setComparison(cmp);
      if (!cmp.ok) {
        setError(
          `Download blocked: ${cmp.diffs.length} difference(s) vs the reference. Review the Compare tab.`,
        );
        setActiveTab("compare");
        return;
      }
    }
    const jsonStr = JSON.stringify(output);
    const blob = new Blob([jsonStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadFileName(client, output.fp);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [output, reference, client]);

  const handleReset = useCallback(() => {
    setOptions({});
    setFiles({
      tcs_sales: null,
      tcs_sales_return: null,
      Tax_invoice_details: null,
    });
    setFileNames({
      tcs_sales: "",
      tcs_sales_return: "",
      Tax_invoice_details: "",
    });
    setRows({
      tcs_sales: null,
      tcs_sales_return: null,
      Tax_invoice_details: null,
    });
    setOutput(null);
    setSummary(null);
    setError("");
    setReference(null);
    setReferenceName("");
    setComparison(null);
    setStructureIssues([]);
  }, []);

  const isReady = readyForGeneration(rows);
  function invalidateOutput() {
    setOutput(null); setSummary(null); setStructureIssues([]); setComparison(null); setError('');
  }
  function updateOption(key, value) {
    setOptions(prev => ({ ...prev, [key]: value.trim().toUpperCase() }));
    invalidateOutput();
  }

  const downloadAllowed =
    output &&
    structureIssues.length === 0 &&
    (!reference || comparison?.ok);

  return (
    <div className="app">
      <header className="app-header">
        <h1>Marketplace GSTR-1 Generator</h1>
        <p className="subtitle">
          Prepare a monthly return from your marketplace reports
        </p>
      </header>

      <main className="container" data-keyboard-screen="generator">
        <NavigationBar onBack={onBack} canGoBack={canGoBack} disabled={loading || saveStatus === 'Saving…'} />
        <section className="card client-context">
          <div>
            <h2>{client.tradeName}</h2>
            <p>{client.partyName} · {client.gstin} · {client.returnFrequency} return</p>
          </div>
        <div className="compact-period">
          <span className="period-title">Filing period</span>
          <div className="period-row">
            <div className="field">
              <label htmlFor="filing-month">Month</label>
              <select
                id="filing-month" value={month}
                disabled={loading || saveStatus === 'Saving…'}
                onChange={(e) => onPeriodChange(Number(e.target.value), year)}
              >
                {MONTHS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="filing-year">Year</label>
              <select
                id="filing-year" value={year}
                disabled={loading || saveStatus === 'Saving…'}
                onChange={(e) => onPeriodChange(month, Number(e.target.value))}
              >
                {Array.from(
                  { length: 7 },
                  (_, i) => getCurrentYear() - 3 + i,
                ).map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <div className="field fp-preview">
              <label>FP (filing period)</label>
              <div className="fp-value">{buildFP(month, year)}</div>
            </div>
          </div>
        </div>
        </section>
        <section className="card">
          <div className="field"><label htmlFor="return-format">Report format</label>
            <select id="return-format" value={format} disabled={!restored || loading}
              onChange={e => { setFormat(e.target.value); invalidateOutput(); }}>
              <option value="marketplace">Marketplace GSTR-1</option>
              <option value="repotic" disabled={Boolean(rows.amazon || rows.flipkart)}>Repotic · Meesho only</option>
            </select>
          </div>
          {format === 'marketplace' && ['flipkart','amazon'].filter(key => rows[key]?.length).map(key =>
            <div className="field" key={key}>
              <label htmlFor={key + '-etin'}>{key === 'amazon' ? 'Amazon' : 'Flipkart'} operator GSTIN (TCS)</label>
              <input id={key + '-etin'} maxLength={15} value={options[key] ?? (key === 'flipkart' && client.gstin.startsWith('08') ? '08AACCF0683K1CS' : '')}
                onChange={e => updateOption(key, e.target.value)} />
            </div>)}
          {rows.flipkart?.[0]?.reportType === 'flipkart-gstr' && <p role="status">This Flipkart GSTR workbook has no transaction dates. Confirm that it belongs to the selected filing month. For multiple tax rates, use the Sales Report.</p>}
          {format === 'marketplace' && rows.tcs_sales && <details>
            <summary>Review Meesho HSN codes</summary>
            {[...new Set([...(rows.tcs_sales || []), ...(rows.tcs_sales_return || [])].map(r => String(r.hsn_code)))].sort().map(code =>
              <div className="field" key={code}><label htmlFor={'hsn-' + code}>Replacement for HSN {code}</label>
                <input id={'hsn-' + code} inputMode="numeric" maxLength={8} placeholder={code}
                  value={options.hsnCorrections?.[code] || ''} onChange={e => {
                    const replacement = e.target.value.trim();
                    setOptions(prev => ({ ...prev, hsnCorrections: { ...prev.hsnCorrections, [code]: replacement } }));
                    invalidateOutput();
                  }} /></div>)}
          </details>}
        </section>
        {(!isReady || manageFiles) && <section className="card upload-section">
          <h2>Upload marketplace reports</h2>
          <p>All marketplaces are optional. Upload Meesho, Flipkart, Amazon, or any combination used this month. If using Meesho, include its three workbooks or ZIP files.</p>
          <div className="field">
            <label htmlFor="all-reports">Add marketplace reports together</label>
            <input id="all-reports" type="file" multiple accept=".xlsx,.xls,.zip,.csv,.tsv,.txt"
              disabled={!restored || loading}
              onChange={e => { const selected = Array.from(e.target.files || []); e.target.value = ""; handleFileChange(selected); }} />
          </div>
          <div className="upload-grid">
            {Object.keys(fileLabels).map((type) => (
              <div
                key={type}
                className={`upload-box ${files[type] ? "has-file" : ""}`}
                role="button"
                tabIndex={restored && !loading ? 0 : -1}
                aria-disabled={!restored || loading}
                aria-label={`Upload ${fileLabels[type]}`}
                onKeyDown={event => {
                  if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    if (restored && !loading) fileInputs[type].current?.click();
                  }
                }}
                onClick={() => restored && !loading && fileInputs[type].current?.click()}
              >
                <input
                  ref={fileInputs[type]}
                  type="file"
                  disabled={!restored || loading}
                  accept={type === "amazon" ? ".csv,.tsv,.txt" : ".xlsx,.xls,.zip"}
                  style={{ display: "none" }}
                  onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; handleFileChange(file ? [file] : []); }}
                />
                <div className="upload-icon">📊</div>
                <div className="upload-title">{fileLabels[type]}</div>
                <div className="upload-subtitle">
                  {fileNames[type] || "Click to upload"}
                </div>
                {rows[type] && (
                  <div className="upload-status">
                    {rows[type].length} rows loaded ✓
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>}

        <section className="card action-section">
          <p className="client-storage-note" role="status">{saveStatus}</p>
          {restoreError && <div role="alert">
            <p>{restoreError}</p>
            <button className="btn btn-secondary" disabled={Object.values(rows).some(list => list?.length)}
              title="Finish this session before restoring cloud uploads"
              onClick={() => { setRestored(false); setRestoreAttempt(value => value + 1); }}>Retry saved uploads</button>
          </div>}
          <div className="actions-row">
            {isReady && (
              <button className="btn btn-secondary" onClick={() => setManageFiles(value => !value)}
                aria-expanded={manageFiles}>
                {manageFiles ? 'Hide files' : 'Manage files'}
              </button>
            )}
            <button
              className="btn btn-primary"
              onClick={handleGenerate}
              data-shortcut="g"
              disabled={!restored || !isReady || loading}
            >
              {loading ? "Processing..." : "⚡ Generate Output"}
            </button>
            {output && (
              <button
                className="btn btn-success"
                onClick={handleDownload}
                data-shortcut="j"
                disabled={!downloadAllowed}
                title={
                  !downloadAllowed
                    ? "Fix missing sections or reference mismatches before download"
                    : "Download output.json"
                }
              >
                💾 Download output.json
              </button>
            )}
            <button className="btn btn-secondary" disabled={!restored || loading} onClick={handleReset}>
              🔄 Reset
            </button>
          </div>
          <div className="ref-row">
            <input
              ref={referenceInput}
              type="file"
              disabled={!restored || loading}
              accept=".json,application/json"
              style={{ display: "none" }}
              onChange={(e) => handleReferenceChange(e.target.files?.[0])}
            />
            <button
              className="btn btn-secondary"
              onClick={() => referenceInput.current?.click()}
            >
              📎 Upload reference JSON
            </button>
            <span className="ref-status">
              {referenceName
                ? `Reference: ${referenceName}`
                : "Optional: compare field-by-field before download"}
            </span>
          </div>
          {error && <div className="error-msg">❌ {error}</div>}
          {output && structureIssues.length === 0 && !reference && (
            <div className="info-msg">
              Structure complete (gstin, fp, b2cs, doc_issue, supeco, hsn).
              Upload a reference JSON to compare field-by-field before download.
            </div>
          )}
          {comparison && (
            <div
              className={
                comparison.blockingDiffs?.length ? "error-msg" : comparison.ok ? "ok-msg" : "info-msg"
              }
            >
              {comparison.ok
                ? "✅ Exact match against the reference."
                : comparison.blockingDiffs?.length
                  ? `❌ ${comparison.blockingDiffs.length} field difference(s) vs the reference. Download is blocked.`
                  : `Compare complete: ${comparison.diffs.length} field difference(s). Download is blocked.`}
            </div>
          )}
        </section>

        {summary && output && (
          <section className="card result-section">
            <div className="tabs">
              <button
                className={`tab ${activeTab === "summary" ? "active" : ""}`}
                onClick={() => setActiveTab("summary")}
              >
                📊 Summary
              </button>
              <button
                className={`tab ${activeTab === "b2cs" ? "active" : ""}`}
                onClick={() => setActiveTab("b2cs")}
              >
                🏪 B2CS ({summary.b2csCount})
              </button>
              <button
                className={`tab ${activeTab === "hsn" ? "active" : ""}`}
                onClick={() => setActiveTab("hsn")}
              >
                🏷️ HSN ({summary.hsnCount})
              </button>
              <button
                className={`tab ${activeTab === "eco" ? "active" : ""}`}
                onClick={() => setActiveTab("eco")}
              >
                Supplies made through E-Commerce Operators
              </button>
              <button
                className={`tab ${activeTab === "docs" ? "active" : ""}`}
                onClick={() => setActiveTab("docs")}
              >
                📄 Documents
              </button>
              <button
                className={`tab ${activeTab === "compare" ? "active" : ""}`}
                onClick={() => setActiveTab("compare")}
              >
                ✅ Compare
                {comparison
                  ? comparison.ok
                    ? " (OK)"
                    : ` (${comparison.diffs.length})`
                  : ""}
              </button>
              <button
                className={`tab ${activeTab === "json" ? "active" : ""}`}
                onClick={() => setActiveTab("json")}
              >
                🔧 JSON Preview
              </button>
            </div>

            {activeTab === "summary" && (
              <div className="tab-content">
                <div className="summary-grid">
                  <div className="sum-card">
                    <div className="sum-label">Seller GSTIN</div>
                    <div className="sum-value big">{summary.gstin}</div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">ETIN (ECO)</div>
                    <div className="sum-value big">{summary.etin}</div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">Filing Period</div>
                    <div className="sum-value big">{summary.fp}</div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">Sales Rows</div>
                    <div className="sum-value">{summary.salesCount}</div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">Return Rows</div>
                    <div className="sum-value">{summary.returnCount}</div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">Gross Sales Taxable</div>
                    <div className="sum-value">
                      ₹{" "}
                      {summary.totalSalesTsv.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">Less: Returns</div>
                    <div className="sum-value negative">
                      ₹{" "}
                      {summary.totalReturnTsv.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  </div>
                  <div className="sum-card highlight">
                    <div className="sum-label">Net Taxable (NET)</div>
                    <div className="sum-value">
                      ₹{" "}
                      {summary.netTsv.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  </div>
                  <div className="sum-card accent">
                    <div className="sum-label">Total B2CS Taxable Value</div>
                    <div className="sum-value">
                      ₹{" "}
                      {summary.totalTxval.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">IGST</div>
                    <div className="sum-value">
                      ₹{" "}
                      {summary.totalIgst.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">CGST</div>
                    <div className="sum-value">
                      ₹{" "}
                      {summary.totalCgst.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">SGST</div>
                    <div className="sum-value">
                      ₹{" "}
                      {summary.totalSgst.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  </div>
                  <div className="sum-card highlight big-card">
                    <div className="sum-label">Total Tax Payable</div>
                    <div className="sum-value">
                      ₹{" "}
                      {summary.totalTax.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">B2CS Summary Lines</div>
                    <div className="sum-value">{summary.b2csCount}</div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">HSN Lines</div>
                    <div className="sum-value">{summary.hsnCount}</div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">INTER / INTRA Lines</div>
                    <div className="sum-value">
                      {summary.interCount} / {summary.intraCount}
                    </div>
                  </div>
                  <div className="sum-card">
                    <div className="sum-label">Unique States (POS)</div>
                    <div className="sum-value">{summary.uniqueStatesCount}</div>
                  </div>
                  {(summary.docIssue || []).map((d) => (
                    <div className="sum-card" key={`${d.doc_num}-${d.num}`}>
                      <div className="sum-label">
                        {d.doc_typ} (doc_num {d.doc_num})
                      </div>
                      <div className="sum-value">
                        {d.from} → {d.to}
                      </div>
                      <div className="sum-sub">
                        totnum {d.totnum} · cancel {d.cancel} · net {d.net_issue}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === "b2cs" && (
              <div className="tab-content">
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Type</th>
                        <th>POS</th>
                        <th>State</th>
                        <th>Rate</th>
                        <th>Taxable Value</th>
                        <th>IGST</th>
                        <th>CGST</th>
                        <th>SGST</th>
                      </tr>
                    </thead>
                    <tbody>
                      {output.b2cs.map((b, i) => (
                        <tr
                          key={`${b.pos}-${b.rt}-${i}`}
                          className={
                            b.sply_ty === "INTRA" ? "row-intra" : "row-inter"
                          }
                        >
                          <td>{i + 1}</td>
                          <td>
                            <span
                              className={`badge badge-${b.sply_ty.toLowerCase()}`}
                            >
                              {b.sply_ty}
                            </span>
                          </td>
                          <td>
                            <code>{b.pos}</code>
                          </td>
                          <td>{POS_TO_STATE[b.pos] || "-"}</td>
                          <td>{b.rt}%</td>
                          <td className="num">
                            {b.txval.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                          <td className="num">
                            {b.iamt.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                          <td className="num">
                            {b.camt.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                          <td className="num">
                            {b.samt.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                        </tr>
                      ))}
                      <tr className="row-total">
                        <td colSpan="5">
                          <strong>TOTAL</strong>
                        </td>
                        <td className="num">
                          <strong>
                            {summary.totalTxval.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </strong>
                        </td>
                        <td className="num">
                          <strong>
                            {summary.totalIgst.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </strong>
                        </td>
                        <td className="num">
                          <strong>
                            {summary.totalCgst.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </strong>
                        </td>
                        <td className="num">
                          <strong>
                            {summary.totalSgst.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </strong>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {activeTab === "hsn" && (
              <div className="tab-content">
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>HSN</th>
                        <th>UQC</th>
                        <th>Qty</th>
                        <th>Rate</th>
                        <th>Taxable Value</th>
                        <th>IGST</th>
                        <th>CGST</th>
                        <th>SGST</th>
                      </tr>
                    </thead>
                    <tbody>
                      {output.hsn.hsn_b2c.map((h) => (
                        <tr key={`${h.hsn_sc}-${h.uqc}-${h.rt}`}>
                          <td>{h.num}</td>
                          <td>
                            <code>{h.hsn_sc}</code>
                          </td>
                          <td>{h.uqc}</td>
                          <td className="num">{h.qty}</td>
                          <td>{h.rt}%</td>
                          <td className="num">
                            {h.txval.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                          <td className="num">
                            {h.iamt.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                          <td className="num">
                            {h.camt.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                          <td className="num">
                            {h.samt.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {activeTab === "eco" && (
              <div className="tab-content">
                <h3>14 - Supplies made through E-Commerce Operators</h3>
                <p>Liable to collect tax u/s 52 (TCS)</p>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>GSTIN of e-commerce operator</th>
                        <th>Trade/Legal Name</th>
                        <th>Net value of supplies (₹)</th>
                        <th>Integrated tax (₹)</th>
                        <th>Central tax (₹)</th>
                        <th>State/UT tax (₹)</th>
                        <th>Cess (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(output.supeco?.clttx || []).map((operator, i) => (
                        <tr key={`${operator.etin}-${i}`}>
                          <td><code>{operator.etin}</code></td>
                          <td>{operator.etin?.slice(2, 12) === "AARCM9332R"
                            ? "MEESHO TECHNOLOGIES PRIVATE LIMITED" : operator.etin?.slice(2,12) === 'AACCF0683K' ? 'Flipkart' : operator.etin === options.amazon ? 'Amazon' : '—'}</td>
                          {[operator.suppval, operator.igst, operator.cgst,
                            operator.sgst, operator.cess].map((amount, index) => (
                            <td className="num" key={index}>
                              {amount.toLocaleString("en-IN", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {activeTab === "docs" && (
              <div className="tab-content">
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>doc_num</th>
                        <th>doc_typ</th>
                        <th>from</th>
                        <th>to</th>
                        <th>totnum</th>
                        <th>cancel</th>
                        <th>net_issue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(output.doc_issue?.doc_det || []).flatMap(d => d.docs.map(row => {
                        return (
                          <tr key={`${d.doc_num}-${row.num}`}>
                            <td>{d.doc_num}</td>
                            <td>{d.doc_typ}</td>
                            <td>
                              <code>{row.from || "-"}</code>
                            </td>
                            <td>
                              <code>{row.to || "-"}</code>
                            </td>
                            <td className="num">{row.totnum}</td>
                            <td className="num">{row.cancel}</td>
                            <td className="num">{row.net_issue}</td>
                          </tr>
                        );
                      }))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {activeTab === "compare" && (
              <div className="tab-content">
                {!reference && (
                  <p className="ref-status">
                    Upload a reference JSON to compare gstin, fp, b2cs,
                    doc_issue, supeco, and hsn field-by-field.
                  </p>
                )}
                {structureIssues.length > 0 && (
                  <div className="error-msg">
                    Structure issues:{" "}
                    {structureIssues.map((i) => i.path).join(", ")}
                  </div>
                )}
                {comparison && comparison.ok && (
                  <div className="ok-msg">
                    All compared fields match the reference.
                  </div>
                )}
                {comparison && comparison.diffs.length > 0 && (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Path</th>
                          <th>Generated</th>
                          <th>Reference</th>
                        </tr>
                      </thead>
                      <tbody>
                        {comparison.diffs.map((d, i) => (
                          <tr key={`${d.path}-${i}`}>
                            <td>
                              <code>{d.path}</code>
                            </td>
                            <td>
                              {d.ours == null
                                ? "—"
                                : typeof d.ours === "object"
                                  ? JSON.stringify(d.ours)
                                  : String(d.ours)}
                            </td>
                            <td>
                              {d.ref == null
                                ? "—"
                                : typeof d.ref === "object"
                                  ? JSON.stringify(d.ref)
                                  : String(d.ref)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {activeTab === "json" && (
              <div className="tab-content">
                <div className="json-preview">
                  <pre>{JSON.stringify(output, null, 2)}</pre>
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      <footer className="app-footer">
        <p>GST Repotic Output Generator · FAST React App</p>
      </footer>
    </div>
  );
}

function Workspace() {
  useTableKeyboard();
  const { clients } = useAccount();
  const [route, setRoute] = useState(() => readRoute(window.location.hash));
  useEffect(() => {
    const syncRoute = () => setRoute(readRoute(window.location.hash));
    const keyboardBack = event => {
      if (event.defaultPrevented || event.isComposing || event.repeat ||
        event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (event.key !== 'Escape' && event.key !== 'Backspace') return;
      const target = event.target;
      if (target instanceof Element && (target.closest('dialog, input, textarea, select, [role="textbox"]') ||
        target.isContentEditable)) return;
      event.preventDefault();
      if (canNavigateBack(window.history.state)) window.history.back();
    };
    window.history.replaceState({ ...window.history.state, gstHelperDepth: window.history.state?.gstHelperDepth || 0 }, '', window.location.hash || routeHash({ screen: 'dashboard' }));
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('keydown', keyboardBack);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('keydown', keyboardBack);
    };
  }, []);
  const navigate = next => {
    const hash = routeHash(next);
    if (window.location.hash !== hash) window.history.pushState({ gstHelperDepth: (window.history.state?.gstHelperDepth || 0) + 1 }, '', hash);
    setRoute(next);
  };
  const goBack = () => {
    if (window.history.state?.gstHelperDepth > 0) window.history.back();
    else navigate({ screen: route.screen === 'filing' ? 'clients' : 'dashboard' });
  };
  let selectedClient = null;
  if (route.screen === 'filing') {
    try {
      selectedClient = Array.isArray(clients) ? clients.find(client => client.id === route.clientId) : null;
    } catch { /* show the client list if this client cannot be loaded */ }
  }
  const period = { month: route.month, year: route.year };
  const changePeriod = (month, year) => {
    navigate({ screen: 'filing', clientId: selectedClient.id, month, year });
    try { localStorage.setItem(`gst-helper-period-${selectedClient.id}`, JSON.stringify({ month, year })); } catch { /* uploads use IndexedDB */ }
  };
  const openClient = (client, selectedPeriod) => {
    let next = { month: new Date().getMonth() + 1, year: getCurrentYear() };
    try {
      const saved = JSON.parse(localStorage.getItem(`gst-helper-period-${client.id}`));
      if (saved && Number.isInteger(saved.month) && saved.month >= 1 && saved.month <= 12 && Number.isInteger(saved.year)) next = saved;
    } catch { /* keep the current period */ }
    if (selectedPeriod) next = { month: selectedPeriod.month, year: selectedPeriod.year };
    try { localStorage.setItem(`gst-helper-period-${client.id}`, JSON.stringify(next)); } catch { /* optional preference */ }
    navigate({ screen: 'filing', clientId: client.id, ...next });
  };
  return <><ShortcutHelp onNavigate={navigate} />{selectedClient
    ? <Generator key={filingKey(selectedClient.id, period.month, period.year)} client={selectedClient}
        month={period.month} year={period.year} onPeriodChange={changePeriod} onBack={goBack} canGoBack={window.history.state?.gstHelperDepth > 0} />
    : <ClientHome key={routeHash(route)} newClient={route.newClient} view={route.screen === 'dashboard' ? 'dashboard' : 'clients'} onNavigate={navigate} onOpen={openClient}
        onBack={goBack} canGoBack={window.history.state?.gstHelperDepth > 0} />}</>;
}

export default function App() {
  return <FirebaseGate><Workspace /></FirebaseGate>;
}