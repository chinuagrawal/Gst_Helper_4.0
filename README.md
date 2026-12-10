# GST Helper

The app now lives directly in this project root.

## Development

Run `npm ci`, then `npm run dev` from this folder.

Phone OTP login and private cloud storage use the supplied `gstfiling-66d45` project configuration. Follow [Firebase setup](docs/firebase-setup.md) to enable the services and publish rules. Optional `.env.local` values override the included web configuration.

- `npm test` — local application tests.
- `npm run lint` — source checks.
- `npm run build` — production build in `dist`.
- `npm run preview` — preview the production build.
- `npm run test:repotic` — optional comparison requiring the original external September 2026 dataset.

## Vercel

Use the repository root as the Root Directory. The included `vercel.json` selects Vite, installs with `npm ci`, builds with `npm run build`, and serves `dist`.

Hash navigation needs no server rewrites. Authorize the deployed hostname in Firebase Authentication. Clients and monthly uploads are stored under the signed-in account. Existing browser data can be explicitly imported from the old origin after login.

## Folders

- `src/` — app code and styles.
- `public/` — favicon.
- `tests/` — regression tests.
- `docs/` — workflow notes.
- `samples/legacy/` — original sample inputs.
- `outputs/` — retained generated JSON examples.

## Filing workflow

The filing screen uses Upload → Review → Checks → Download. Meesho, Flipkart and Amazon are separate optional channels. Meesho currently requires its sales, returns and invoice workbooks. Flipkart accepts Sales Reports and multi-sheet GSTR workbooks, including exports with incorrect worksheet dimensions. Amazon B2C MTR remains beta: only synthetic Amazon fixtures have been verified.

Review includes state/rate totals, editable HSN codes, document ranges and e-commerce operator values. Corrections regenerate the return and remain in the monthly cloud snapshot. Checks distinguish blocking errors, required confirmations and invoice-gap notes. Flipkart aggregate reports require a month confirmation because they contain no dates. JSON, CSV ZIP, review JSON and print actions are available on the final screen. TCS portal values can be entered for comparison and saved with the month.

The review screen bundles a searchable GST portal HSN/SAC directory from `https://tutorial.gst.gov.in/downloads/HSN_SAC.xlsx` (downloaded 2026-11-05, SHA-256 `051108e31063f1ef0d6dfb005a622bcc848878fa2d94fae51a73e67f8916871e`). Search by code or description; unknown codes block download. The directory provides code descriptions, not tax rates or product-specific classification. Check the current GST master and confirm each code against your products before filing. Refresh `public/data/hsn_sac.json` when the portal publishes a new directory.

Limits: the workflow is monthly; it does not implement quarterly consolidation or portal submission/AutoFile. Multi-rate Flipkart GSTR reports require the transaction-level Sales Report because the aggregate HSN sheet lacks rate detail. No claim is made that every private rule or feature of the reference service has been reproduced.

Verification: the supplied November 2026 Meesho + Flipkart workbooks produce taxable value 100070.00 and GST 17035.91. With the user-reviewed 392401 → 392410 HSN correction, output fields match the supplied GST Didi reference (array ordering is aligned for comparison). Private customer input files and local browser-test fixtures are not committed.


## Billing integration

Open a client/month and choose **Connect billing account**. The popup at https://billing-software-agd.vercel.app requires Billing sign-in and confirmation for the matching business GSTIN. No passwords, service account keys or tokens are saved in GST Helper. The Billing API verifies both Firebase identities during linking and only permits the linked GST Helper user to read invoices for that GSTIN. Connections are stored in the Billing project's server-only `gstHelperLinks` collection; existing Firestore rules deny browser access to it.

Invoices sync when a filing period opens and when returning to its browser window (3-second debounce), or using Refresh invoices. Drafts are omitted, reopened numbered drafts block filing, and cancelled bills contribute only to document counts. Repeated source IDs are deduplicated. Include/exclude choices and invoice snapshots persist with the client/month; changing source invoices clears the generated return and requires review again. Disconnect stops further automatic reads but retains imported records in saved filings. Exclude those records if they must not be used.

Ordinary domestic B2B, B2CS and B2CL billing invoices merge with marketplace output; HSN summaries are split by customer type and direct sales do not enter Table 14. Source invoice numbers and document ranges are checked for collisions; a review confirmation covers sales recorded under different numbers. Zero-rate billing lines currently block generation because the billing model does not distinguish nil/exempt/non-GST supplies. Credit/debit notes, exports, SEZ, reverse charge and amendments require additional source modelling and are not inferred. The Billing API limits a month's query to 10,000 records and never exports payment, bank or address details. The first real account connection must be confirmed by its owner.
