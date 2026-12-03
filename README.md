# FuelShift

FuelShift is a role-based web application for managing fuel-station shifts, nozzle meter readings, payment collections, reconciliation, manager review and audit history.

- **Live application:** https://fuel-shift.vercel.app
- **Source repository:** https://github.com/Nobil-libon/FuelShift
- **Database:** Supabase PostgreSQL 17
- **Primary roles:** `ATTENDANT` and `MANAGER`

> **Release status (3 December 2026):** This release branch includes M001–M009, manager daily summaries, Petrol/Diesel charting, individual shift PDF export, and navigation responsiveness improvements. See [Verification status and known limitations](#verification-status-and-known-limitations) and [docs/NAVIGATION-BASELINE.md](docs/NAVIGATION-BASELINE.md) for verified local scope. Production M009 execution and deployment are not part of this release publication.

---

## Product overview

FuelShift replaces fragmented shift-end records with a single workflow:

1. An attendant opens a shift and receives opening meter readings.
2. The attendant records closing readings for each active nozzle.
3. Fuel sales are calculated using the shift's opening readings and snapshotted nozzle prices.
4. The attendant enters cash, UPI and card collections and reviews reconciliation.
5. The attendant saves a draft or submits the completed shift.
6. A manager reviews the submission and either returns it with a remark or approves it.
7. Shift actions are retained in an audit history.

The system is designed around one unresolved shift at a time for the station.

## Roles and application routes

### Attendant

| Route | Purpose |
| --- | --- |
| `/attendant` | Attendant dashboard |
| `/attendant/open` | Open a shift |
| `/attendant/shift` | Enter readings, collections, save draft and submit |
| `/attendant/history` | View previous shifts |
| `/attendant/history/[id]` | View an owned shift and export its PDF |

Attendants can edit an open or returned shift assigned to them. Submitted shifts are not editable unless a manager returns them.

### Manager

| Route | Purpose |
| --- | --- |
| `/manager` | Manager dashboard, IST daily summary and Petrol/Diesel sales chart |
| `/manager/reviews` | Review submitted shifts |
| `/manager/reviews/[id]` | Inspect a shift, review it and export its PDF |
| `/manager/config` | Manage nozzle and station settings |
| `/manager/history` | Review shift history |
| `/manager/audit` | Inspect audit events |

Managers can return a shift with a required remark or approve it. Approval is intended to make the shift immutable.

### Authentication routes

- `/login` — Email/password sign-in.
- `/` — Resolves the authenticated user's active profile and routes to the correct role home.
- `/unauthorized` — Access-denied destination.

Role authorization is performed using the trusted server-side profile, not user-editable `user_metadata`.

---

## Architecture and technology stack

- **Framework:** Next.js 16.4.6 (App Router)
- **UI:** React 19.3.1, TypeScript 6.0.3, Tailwind CSS 4, Radix UI
- **Forms and validation:** React Hook Form, Zod 4
- **Backend:** Supabase Auth, `@supabase/ssr`, `@supabase/supabase-js`
- **Database:** PostgreSQL 17
- **Testing:** Node test runner through `tsx`, Playwright
- **PDF generation:** Server-side `pdf-lib`; `/api/shifts/[id]/pdf` requires an active manager or the shift owner

### High-level architecture

```text
Attendant / Manager browser
          |
          v
Next.js App Router
  - Role-protected pages/layouts
  - Server actions and validation
  - Supabase SSR session handling
          |
          v
Supabase Auth + PostgreSQL
  - Trusted profiles and roles
  - Row Level Security
  - Secured database RPCs
  - Shift records and audit history
```

Business mutations are designed to use secured database RPCs rather than direct client-side table writes. RLS and database function privileges provide defense in depth.

---

## Core business rules

### Shift lifecycle

```text
OPEN
  |
  v
DRAFT SAVED (repeatable; version increases)
  |
  v
SUBMITTED
  |             \
  v              v
RETURNED       APPROVED
  |              |
  v              v
Correct and    Locked / immutable
resubmit
```

- Only one unresolved shift is allowed station-wide.
- A returned shift can be corrected by its attendant.
- A manager must provide a remark when returning a shift.
- An approved shift cannot be edited.

### Meter and sales calculations

For each nozzle:

```text
Litres sold = Closing reading - Opening reading
Nozzle sales = Rounded(Litres sold x Snapshotted price per litre)
```

- Closing readings cannot be lower than opening readings.
- Meter readings support three decimal places.
- Sales are rounded per nozzle before summing nozzle sales.
- A shift retains its opening reading and price snapshots; later changes to nozzle master data must not rewrite the shift's historical calculation.

### Collections and reconciliation

```text
Total collections = Cash + UPI + Card
Discrepancy       = Total collections - Total sales
```

- Negative discrepancy indicates a shortage.
- Positive discrepancy indicates an excess.
- A shift is flagged when the absolute discrepancy is strictly greater than the configured threshold. A discrepancy exactly equal to the threshold is not over the threshold.

### Time handling

Database timestamps are stored in UTC. The application presents timestamps in the station's configured/local timezone.

---

## Stretch Features & Reporting

- **Daily Summary Across Shifts (`/manager`):** Powered by `public.get_manager_daily_summary(text)` (`M009`), grouping shifts by `opened_at` in `Asia/Kolkata` (`00:00–23:59 IST`). Separately displays all-status shift counts (`Approved`, `Submitted`, `Returned`, `Open`) while aggregating Petrol/Diesel litres & INR, Cash/UPI/Card collections, total collections, and net discrepancy strictly across `APPROVED` shifts.
- **Sales by Product Chart (`/manager`):** Responsive inline SVG bar visualization synchronized to the Daily Summary date filter without extra charting dependencies, with Sales (INR) / Volume (Litres) toggle, keyboard/touch tooltips, actual totals summary, loading skeleton, and empty/error states.
- **Individual Shift PDF Export (`/api/shifts/[id]/pdf`):** Multi-page A4 report generated server-side via `pdf-lib` from persisted shift readings (using historical `price_snapshot`), Petrol/Diesel totals, Cash/UPI/Card collections, discrepancy/threshold/flagged outcome, review remark, and audit timeline with repeated column headers across page breaks. Role and ownership are enforced by `get_shift_detail` and `get_shift_audit`.

---

## Database migrations

The repository contains these forward migrations:

| Migration | Scope |
| --- | --- |
| M001 | Foundation, profiles, role resolution and baseline security |
| M002 | Nozzle/system configuration and audit foundation |
| M003 | Shift domain and lifecycle foundation |
| M004 | Shift opening and reading operations |
| M005 | Draft saving and reconciliation |
| M006 | Manager review, return and approval |
| M007 | Dashboard, nozzle and history read operations |
| M008 | Authenticated RPC grants |
| M009 | Manager-only IST daily summary and approved-only product/collection totals |

Migration files are under `supabase/migrations/`. Do not edit a migration that has already been applied. Make schema or policy changes through a reviewed forward migration.

**Production target:** Supabase project `myejcmouwulpsmwvbbcz` only. Local automated checks use the disposable loopback Supabase stack.

**Rollout prerequisite:** M009 is absent from production. A read-only review found that M002–M008 have different recorded production migration IDs from the local filenames, while the compared schema definitions match. Reconcile migration history through a separately authorized rollout plan before any production push; do not replay M001–M008 or rename/edit applied migrations casually. Apply M009 before deploying its UI. The release branch has automatic Vercel deployment disabled in `vercel.json`.

---

## Local setup

### Requirements

- Node.js 22 LTS or 24 LTS
- npm
- Access to the approved Supabase project
- Git

### Install

```bash
git clone https://github.com/Nobil-libon/FuelShift.git
cd FuelShift
npm ci
```

Create the local environment file:

**macOS / Linux**
```bash
cp .env.example .env.local
```

**Windows PowerShell**
```powershell
Copy-Item .env.example .env.local
```

Set the public Supabase configuration in `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://myejcmouwulpsmwvbbcz.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your_supabase_publishable_key
```

Use the project's public publishable key. Never put a service-role key, database password or other server secret in a `NEXT_PUBLIC_*` variable or commit it to Git.

Start the development server:

```bash
npm run dev
```

Open http://localhost:3000.

---

## Quality checks and tests

Run the following from the repository root:

```bash
npm run lint
npm run typecheck
npm test
npm run build
npx playwright test
npx playwright test --config tests/stretch/playwright.stretch.config.ts
```

Available npm scripts:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Next.js development server |
| `npm run lint` | ESLint checks for `src` and `tests` |
| `npm run typecheck` | Generate Next.js route types and run TypeScript checks |
| `npm test` | Run unit tests in `tests/unit/*.test.ts` |
| `npm run build` | Create a production build |
| `npx playwright test` | Run Playwright end-to-end tests |

Test sources include authentication, migration invariants, shift workflows, exact product totals, multi-page PDF content, and authorization checks. The default Playwright command runs the offline shell. The stretch suite uses a mock backend on port 54321; it must run separately from the local Supabase gateway. The performance suite uses disposable real Supabase fixtures and an isolated production-build copy for RLS, role permissions, navigation and workflow checks. Its copy relaxes the production URL guard for loopback testing only and must never be deployed.

> **Important:** A test file existing in the repository does not mean the test has passed. Record the command output, date and commit SHA when reporting test results. The offline shell test does not prove live Supabase Auth or PostgreSQL RLS behavior.

---

## Security and operational safeguards

- Resolve identity using Supabase Auth and the trusted profile.
- Enforce role checks on protected server routes and mutations.
- Keep RLS enabled and use least-privilege database permissions.
- Route business mutations through the intended secured RPCs.
- Keep service-role keys and database credentials out of browser code, Git and public documentation.
- Do not create production nozzles, shifts, settings or operational records using invented station data.
- Do not share demo-account passwords publicly. Provision separate test accounts and distribute credentials only through an approved private channel.

---

## Verification status and known limitations

The following distinctions are important when evaluating the project:

1. **Implemented in repository:** M001–M009 migration files, attendant and manager workflows, daily summaries, product charts, PDF export, unit tests and browser suites are present on this release branch.
2. **Manual workflow evidence:** The project owner has exercised the live attendant and manager workflows. Supplied screenshots show shift opening, readings, collections, draft saving, submission, manager return with a remark, correction and resubmission. The shown reconciliation example totals INR 20,675.00 sales and INR 20,675.00 collections, with zero discrepancy.
3. **Automated test execution:** Do not treat the presence of test files as a passing test report. Attach fresh output from lint, typecheck, unit tests, build and Playwright before claiming a clean automated run.
4. **Security acceptance:** Structural database security checks and application role guards are part of the design. A fresh end-to-end acceptance run using real authenticated attendant and manager sessions, including negative authorization cases, should be retained as evidence before claiming complete production security acceptance.
5. **Manager approval:** Capture a successful live approval and a subsequent attempt to edit the approved shift before claiming that final approval immutability has been demonstrated end to end.
6. **Client discovery:** No real client interview answers are claimed in this repository. Station-specific operating assumptions (nozzle count, fuel products, payment process and discrepancy tolerance) must be confirmed with the actual station operator.
7. **Production data:** Use real station-approved nozzle prices and meter readings only. Never treat illustrative values used in testing as actual market prices or station readings.

---

## Project links

- Live application: https://fuel-shift.vercel.app
- GitHub repository: https://github.com/Nobil-libon/FuelShift
