# Life Insurance Sizing Analysis

`/lisa` adds the accumulation-design checklist to the existing Expo app. It is linked from the main navigation and `/insurance`. It includes a PDF picker (and web drop target), source-page inspection, five checklist sections, cash-value/premium/NAR chart and ledger, efficiency metrics, revision email, and page-grounded chat. Two explicitly fictional samples demonstrate passing GPT and automatic-fail CVAT designs.

## Verification rules

The shared deterministic engine lives in `src/lib/lisa/`. An automatic failure overrides other results. Unknown or unreadable disclosures remain unresolved; failed extraction is never proof that a disclosure is absent. A passing verdict requires the user to review the extracted values against the original PDF.

The statutory corridor reuses `src/domain/insurance/corridor.ts`, including the statutory age-45/50/55 anchors (215/185/150%). The shorthand age-41–55 interpolation in the supplied specification was not used. CVAT is a lawful alternative tax test but fails this particular GPT accumulation-design checklist. Funding buffers, fee targets, mandatory switches and the 20% early NAR-decline threshold are checklist preferences.

IRR uses cash surrender value, exact contiguous policy years, documented premium timing, and established absence of loans/withdrawals. Bisection handles these conventional cashflows without Newton convergence failures. Gross return minus IRR is labeled a **return gap**, not a measurement of annual fees. The all-in fee KPI requires an explicitly disclosed all-in figure. Guaranteed 0% and non-guaranteed stress scenarios are kept separate.

## API and privacy

The static Expo site uses a separate Cloudflare Worker, `investing-order-lisa-api`, on `raosrendezvous.com/api/lisa/*`. No AI secret is shipped in the client. Native builds default to the same HTTPS API; `EXPO_PUBLIC_LISA_API_URL` can override the base origin.

- `POST /api/lisa/session` creates a random bearer capability and a two-hour expiry.
- `POST /api/lisa/parse` accepts multipart field `file`, with the bearer token.
- `POST /api/lisa/sample` accepts `{ "kind": "pass" | "cvat" }`.
- `POST /api/lisa/chat` accepts `{ "question": "..." }`, with the bearer token.
- `DELETE /api/lisa/session` revokes the capability and clears extracted data.
- `GET /api/lisa/health` reports readiness and limits.

PDF bytes are processed in memory. Page text and structured results are held in a SQLite Durable Object with a two-hour deletion alarm; they are not saved to account plans or browser storage. Tokens stay in component memory and Authorization headers. Clear aborts the client request, clears the local preview/cache copy, deletes server data, and prevents a late request from recreating a cleared session. Unmount attempts deletion; the alarm handles disconnected clients. This deletes the application's active data; it does not promise physical deletion from provider backups.

Cloudflare Workers AI performs text conversion, JSON-schema extraction, and grounded chat using `@cf/google/gemma-4-26b-a4b-it`. The UI asks for consent before upload. Logs contain only processing stages and counts, never document contents, questions or tokens. Usage is bounded to 10 PDF sessions and 20 sample sessions per IP hash per hour, and 40 questions per session. These limits are abuse controls, not authentication or a substitute for account-level billing controls.

## Extraction limits

PDFs must be at most 25 MB and 120 pages, with at most 350,000 extracted characters. The complete document is converted in one request, with original page boundaries verified before citations are assigned. Common full-page JPEG scans receive vision transcription, capped at 12 pages per upload to keep the request budget bounded; remaining scans, other image encodings and illegible cells remain unresolved. OCR-derived extractions always require verification and cannot automatically pass. Password-protected PDFs must be unlocked first. Large or incomplete model responses return an error rather than a partial verdict.

Only one clearly identified current/non-guaranteed ledger is extracted. Numeric metadata and ledger amounts must be found in literal source quotes; duplicate or unverifiable rows are excluded. These checks reduce hallucinations but do not establish semantic correctness. Compare source columns and every important value with the original PDF. The analysis is educational and is not a carrier certification, legal opinion, or suitability recommendation.

Chat retrieves at most six pages. Returned citations must identify supplied pages and have literal supporting quotes. Unsupported answers are withheld. The revision email is copyable; the application does not send it to an agent.

## Development and deployment

```sh
npm ci
npm run lisa:build
npm run lisa:typecheck
npm run typecheck
npm run lint
npm test
```

`lisa:build` generates the Worker bundle and environment types under ignored `.lisa-build/`. `workers/lisa/deployment.json` describes the API bindings and initial SQLite class migration. The existing Cloudflare static-site build continues to export the Expo website independently. API changes require a separate deployment.

To deploy the API with a scoped Cloudflare API token, set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`, then run `node scripts/deploy-lisa-worker.cjs`. Use `--initial` only on the first deployment in a new account, to apply the class migration. The deployment script uploads the API; configure the `/api/lisa/*` route separately when installing in another zone. Keep the public site origin in the Worker's CORS allowlist.

The PDF parser is configured with unlimited objects per tick because artificial PDF processing timers can stall inside Workers. PDF limits still bound the input size. Automated tests cover fail precedence, unresolved evidence, fee/funding boundaries, statutory corridors, IRR timing, stress-rate separation and fabricated citations. Live API smoke checks should additionally exercise text PDFs, JPEG scans, unsupported answers and session revocation.
