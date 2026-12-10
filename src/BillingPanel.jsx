export default function BillingPanel({ invoices = [], options, status, onSync, onConnect, onDisconnect, onExclude, onConfirm }) {
  const excluded = options.billingExcluded || [];
  return <section className="fw-card">
    <h3>Billing software · direct sales</h3>
    <p>Issued B2B and B2C invoices for this client and month. Drafts are excluded; cancelled invoice numbers remain in the document summary.</p>
    <div className="fw-actions">
      <button onClick={onConnect} disabled={status.busy}>Connect billing account</button>
      <button onClick={onSync} disabled={status.busy}>Refresh invoices</button>
      {status.connected && <button onClick={onDisconnect} disabled={status.busy}>Disconnect</button>}
    </div>
    <p role="status">{status.message}</p>
    {invoices.length > 0 && <>
      <div className="fw-table-scroll"><table><thead><tr><th>Include</th><th>Invoice</th><th>Date</th><th>Buyer</th><th>Type</th><th>Status</th></tr></thead><tbody>
        {invoices.map(i => <tr key={i.id}><td><input type="checkbox" aria-label={`Include ${i.number}`} checked={!excluded.includes(i.id)} onChange={e => onExclude(i.id, !e.target.checked)} /></td><td>{i.number}</td><td>{i.date}</td><td>{i.customerName}</td><td>{i.customerType}</td><td>{i.status}</td></tr>)}
      </tbody></table></div>
      <label className="fw-checkbox"><input type="checkbox" checked={options.billingReviewed === 'YES'} onChange={e => onConfirm(e.target.checked)} />
        <span>I reviewed these invoices and excluded any sales already present in marketplace reports.</span></label>
      <p className="fw-small">Changes to synced invoices require a new review and regeneration. Changed invoices clear the previous generated output so you can review and regenerate.</p>
    </>}
  </section>;
}
