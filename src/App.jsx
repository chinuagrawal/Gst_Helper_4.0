import { useState, useCallback, useEffect } from "react";
import {
  parseExcelFile,
  detectFileByColumns,
  detectFilingPeriod,
  unpackReports,
} from "./utils/excelParser.js";
import {
  generateOutput,
  buildSummary,
  alignOutputOrder,
} from "./utils/calculator.js";
import { buildFP } from "./utils/constants.js";
import {
  compareToReference,
  validateOutputStructure,
} from "./utils/compare.js";
import "./App.css";
import FilingWorkflow from "./FilingWorkflow.jsx";
import "./theme.css";
import useTableKeyboard from "./useTableKeyboard.js";
import ShortcutHelp from "./ShortcutHelp.jsx";
import FirebaseGate from "./FirebaseGate.jsx";
import { useAccount } from "./accountContext.js";
import { readRoute, routeHash, canNavigateBack } from "./utils/navigation.js";
import ClientHome from "./ClientHome.jsx";
import { filingKey, restoreFiling, saveFiling } from "./utils/filingStorage.js";
import { downloadFileName } from "./utils/filingDashboard.js";

import {
  marketplaceReturn,
  readyForGeneration,
} from "./utils/marketplaceReports.js";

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
  const [format, setFormat] = useState("marketplace");
  const [options, setOptions] = useState({});
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [restoreError, setRestoreError] = useState("");
  const [cloudReady, setCloudReady] = useState(false);
  const [restored, setRestored] = useState(false);
  const [saveStatus, setSaveStatus] = useState("Loading saved uploads…");
  const [output, setOutput] = useState(null);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [reference, setReference] = useState(null);
  const [referenceName, setReferenceName] = useState("");
  const [comparison, setComparison] = useState(null);
  const [structureIssues, setStructureIssues] = useState([]);

  useEffect(() => {
    let cancelled = false;
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              "Loading saved uploads timed out. Check your connection and retry.",
            ),
          ),
        20000,
      );
    });
    Promise.race([restoreFiling(filingKey(client.id, month, year)), timeout])
      .then((saved) => {
        if (cancelled) return;
        if (saved) {
          setFormat(saved.format || "repotic");
          setOptions(saved.options || {});
          setFiles(saved.files || {});
          setFileNames(saved.fileNames || {});
          setRows(saved.rows || {});
          setOutput(saved.output);
          setSummary(saved.summary);
          setReference(saved.reference);
          setReferenceName(saved.referenceName);
          setComparison(saved.comparison);
          setStructureIssues(saved.structureIssues || []);
        }
        setCloudReady(true);
        setRestored(true);
        setSaveStatus(
          saved
            ? "Saved uploads restored for this month."
            : "Uploads will be saved for this month.",
        );
      })
      .catch((err) => {
        if (!cancelled) {
          setRestored(true);
          setCloudReady(false);
          setRestoreError(err.message || "Unable to restore uploads.");
          setSaveStatus(
            "Cloud unavailable. Upload, generate and download are available. This session is not saved to the cloud.",
          );
        }
      })
      .finally(() => clearTimeout(timer));
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client.id, month, year, restoreAttempt]);

  useEffect(() => {
    if (!restored || !cloudReady) return;
    let cancelled = false;
    // This effect synchronizes the save indicator with the browser database.
    // eslint-disable-next-line react/set-state-in-effect
    setSaveStatus("Saving…");
    saveFiling(filingKey(client.id, month, year), {
      files,
      fileNames,
      rows,
      output,
      summary,
      reference,
      referenceName,
      comparison,
      structureIssues,
      format,
      options,
    })
      .then(() => {
        if (!cancelled)
          setSaveStatus("Saved to your Firebase account for this month.");
      })
      .catch(() => {
        if (!cancelled)
          setSaveStatus(
            "Uploads could not be saved. Check browser storage before leaving.",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [
    restored,
    cloudReady,
    client.id,
    month,
    year,
    files,
    fileNames,
    rows,
    output,
    summary,
    reference,
    referenceName,
    comparison,
    structureIssues,
    format,
    options,
  ]);

  const handleFileChange = useCallback(
    async (selectedFiles) => {
      setError("");
      const selected = Array.from(selectedFiles || []);
      if (!selected.length) return;
      try {
        setLoading(true);
        const uploaded = {},
          parsedRows = {},
          names = {};
        for (const file of selected) {
          for (const source of await unpackReports(file)) {
            const parsed = await parseExcelFile(source);
            const detected = detectFileByColumns(parsed);
            if (!detected)
              throw new Error(
                "The spreadsheet is empty or has unrecognized columns.",
              );
            if (detected === "tcs_sales" || detected === "tcs_sales_return") {
              const period = detectFilingPeriod(parsed);
              if (period && (period.month !== month || period.year !== year)) {
                throw new Error(
                  `Select ${MONTHS[period.month - 1].label} ${period.year} before uploading this file.`,
                );
              }
              if (
                parsed.some((row) => row.gstin && row.gstin !== client.gstin)
              ) {
                throw new Error(
                  "The spreadsheet GST number does not match this client.",
                );
              }
            }
            if (
              format === "repotic" &&
              ["amazon", "flipkart"].includes(detected)
            )
              throw Error("Choose Marketplace GSTR-1 to upload this report.");
            if (uploaded[detected])
              throw Error("Duplicate workbooks found for the same report.");
            uploaded[detected] = source;
            parsedRows[detected] = parsed;
            names[detected] = source.name;
          }
        }
        setOptions((prev) => ({
          ...prev,
          periodConfirmed: "NO",
          hsnConfirmed: "NO",
        }));
        setFiles((prev) => ({ ...prev, ...uploaded }));
        setRows((prev) => ({ ...prev, ...parsedRows }));
        setFileNames((prev) => ({ ...prev, ...names }));
        setOutput(null);
        setSummary(null);
        setComparison(null);
        setStructureIssues([]);
      } catch (err) {
        setError(`Error parsing reports: ${err.message}`);
      } finally {
        setLoading(false);
      }
    },
    [month, year, client.gstin, format],
  );

  const handleGenerate = useCallback(
    (overrideOptions) => {
      setError("");
      if (!month || !year) {
        setError("Please select month and year");
        return;
      }
      try {
        setLoading(true);
        const fp = buildFP(month, year);
        let out, sum;
        if (format === "marketplace") {
          const chosen = overrideOptions || options;
          const settings = {
            ...chosen,
            gstin: client.gstin,
            month,
            year,
            flipkart:
              chosen.flipkart ??
              (client.gstin.startsWith("08") ? "08AACCF0683K1CS" : ""),
          };
          const result = marketplaceReturn(rows, settings, reference);
          out = result.output;
          sum = result.summary;
        } else {
          out = generateOutput(
            rows.tcs_sales,
            rows.tcs_sales_return,
            rows.Tax_invoice_details,
            fp,
            month,
            year,
            reference,
          );
          if (out.gstin !== client.gstin)
            throw Error("The uploaded GSTIN does not match this client.");
          sum = buildSummary(rows.tcs_sales, rows.tcs_sales_return, out);
        }
        const issues = validateOutputStructure(out);
        setOutput(out);
        setSummary(sum);
        setStructureIssues(issues);
        const cmp = reference ? compareToReference(out, reference) : null;
        setComparison(cmp);
        return true;
      } catch (err) {
        setError(`Error generating output: ${err.message}`);
        console.error(err);
      } finally {
        setLoading(false);
      }
    },
    [rows, month, year, reference, client.gstin, format, options],
  );

  const handleReferenceChange = useCallback(
    async (file) => {
      setError("");
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (validateOutputStructure(parsed).length) {
          throw new Error(
            "The reference must contain all required GSTR-1 sections.",
          );
        }
        setReference(parsed);
        setReferenceName(file.name);
        if (output) {
          const aligned = alignOutputOrder(output, parsed);
          setOutput(aligned);
          const cmp = compareToReference(aligned, parsed);
          setComparison(cmp);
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
    setOutput(null);
    setSummary(null);
    setStructureIssues([]);
    setComparison(null);
    setError("");
  }
  function updateOption(key, value) {
    setOptions((prev) => ({
      ...prev,
      [key]: key === "turnover" ? value : value.trim().toUpperCase(),
    }));
    if (
      !key.startsWith("portal_") &&
      !["turnover", "periodConfirmed", "hsnConfirmed"].includes(key)
    )
      invalidateOutput();
  }

  const downloadAllowed =
    output && structureIssues.length === 0 && (!reference || comparison?.ok);

  return (
    <FilingWorkflow
      client={client}
      month={month}
      year={year}
      onPeriodChange={onPeriodChange}
      onBack={onBack}
      canGoBack={canGoBack}
      rows={rows}
      fileNames={fileNames}
      restored={restored}
      loading={loading}
      saveStatus={saveStatus}
      restoreError={restoreError}
      onRetry={() => {
        setRestoreError("");
        setSaveStatus("Loading saved uploads…");
        setRestored(false);
        setRestoreAttempt((value) => value + 1);
      }}
      onUpload={handleFileChange}
      onRemove={(type) => {
        setFiles((prev) => ({ ...prev, [type]: null }));
        setFileNames((prev) => ({ ...prev, [type]: "" }));
        setRows((prev) => ({ ...prev, [type]: null }));
        invalidateOutput();
      }}
      format={format}
      onFormat={(value) => {
        setFormat(value);
        invalidateOutput();
      }}
      options={options}
      onOption={updateOption}
      onCorrection={(code, value) => {
        const corrections = Object.fromEntries(
          Object.entries(options.hsnCorrections || {}).map(
            ([source, target]) => [source, target === code ? value : target],
          ),
        );
        const next = {
          ...options,
          hsnConfirmed: "NO",
          hsnCorrections: { ...corrections, [code]: value },
        };
        setOptions(next);
        return handleGenerate(next);
      }}
      onGenerate={handleGenerate}
      onReset={handleReset}
      onDownload={handleDownload}
      onReference={handleReferenceChange}
      referenceName={referenceName}
      output={output}
      summary={summary}
      error={error}
      comparison={comparison}
      structureIssues={structureIssues}
      downloadAllowed={downloadAllowed}
      isReady={isReady}
    />
  );
}

function Workspace() {
  useTableKeyboard();
  const { clients } = useAccount();
  const [route, setRoute] = useState(() => readRoute(window.location.hash));
  useEffect(() => {
    const syncRoute = () => setRoute(readRoute(window.location.hash));
    const keyboardBack = (event) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      if (event.key !== "Escape" && event.key !== "Backspace") return;
      const target = event.target;
      if (
        target instanceof Element &&
        (target.closest('dialog, input, textarea, select, [role="textbox"]') ||
          target.isContentEditable)
      )
        return;
      event.preventDefault();
      if (canNavigateBack(window.history.state)) window.history.back();
    };
    window.history.replaceState(
      {
        ...window.history.state,
        gstHelperDepth: window.history.state?.gstHelperDepth || 0,
      },
      "",
      window.location.hash || routeHash({ screen: "dashboard" }),
    );
    window.addEventListener("popstate", syncRoute);
    window.addEventListener("hashchange", syncRoute);
    window.addEventListener("keydown", keyboardBack);
    return () => {
      window.removeEventListener("popstate", syncRoute);
      window.removeEventListener("hashchange", syncRoute);
      window.removeEventListener("keydown", keyboardBack);
    };
  }, []);
  const navigate = (next) => {
    const hash = routeHash(next);
    if (window.location.hash !== hash)
      window.history.pushState(
        { gstHelperDepth: (window.history.state?.gstHelperDepth || 0) + 1 },
        "",
        hash,
      );
    setRoute(next);
  };
  const goBack = () => {
    if (window.history.state?.gstHelperDepth > 0) window.history.back();
    else
      navigate({ screen: route.screen === "filing" ? "clients" : "dashboard" });
  };
  let selectedClient = null;
  if (route.screen === "filing") {
    try {
      selectedClient = Array.isArray(clients)
        ? clients.find((client) => client.id === route.clientId)
        : null;
    } catch {
      /* show the client list if this client cannot be loaded */
    }
  }
  const period = { month: route.month, year: route.year };
  const changePeriod = (month, year) => {
    navigate({ screen: "filing", clientId: selectedClient.id, month, year });
    try {
      localStorage.setItem(
        `gst-helper-period-${selectedClient.id}`,
        JSON.stringify({ month, year }),
      );
    } catch {
      /* uploads use IndexedDB */
    }
  };
  const openClient = (client, selectedPeriod) => {
    let next = { month: new Date().getMonth() + 1, year: getCurrentYear() };
    try {
      const saved = JSON.parse(
        localStorage.getItem(`gst-helper-period-${client.id}`),
      );
      if (
        saved &&
        Number.isInteger(saved.month) &&
        saved.month >= 1 &&
        saved.month <= 12 &&
        Number.isInteger(saved.year)
      )
        next = saved;
    } catch {
      /* keep the current period */
    }
    if (selectedPeriod)
      next = { month: selectedPeriod.month, year: selectedPeriod.year };
    try {
      localStorage.setItem(
        `gst-helper-period-${client.id}`,
        JSON.stringify(next),
      );
    } catch {
      /* optional preference */
    }
    navigate({ screen: "filing", clientId: client.id, ...next });
  };
  return (
    <>
      <ShortcutHelp onNavigate={navigate} />
      {selectedClient ? (
        <Generator
          key={filingKey(selectedClient.id, period.month, period.year)}
          client={selectedClient}
          month={period.month}
          year={period.year}
          onPeriodChange={changePeriod}
          onBack={goBack}
          canGoBack={window.history.state?.gstHelperDepth > 0}
        />
      ) : (
        <ClientHome
          key={routeHash(route)}
          newClient={route.newClient}
          view={route.screen === "dashboard" ? "dashboard" : "clients"}
          onNavigate={navigate}
          onOpen={openClient}
          onBack={goBack}
          canGoBack={window.history.state?.gstHelperDepth > 0}
        />
      )}
    </>
  );
}

export default function App() {
  return (
    <FirebaseGate>
      <Workspace />
    </FirebaseGate>
  );
}
