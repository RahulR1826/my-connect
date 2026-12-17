# MY CONNECT: ERP expansion audit and plan

Written 17 Dec 2026, one day before the CS-03 final. This answers the "Ultimate master prompt"
(nine ERP modules). Nothing in this plan has been built yet: it waits for the team's approval.
API keys, `.env` and other secrets are not touched by any step.

## 1. The key finding: most of the prompt is outside the problem statement

`docs/PROBLEM_STATEMENT.md` (the final authority) asks for a **telecalling** ERP and CRM: branches,
departments, employees, CRM, central telephony, recordings, follow-ups, notifications and reports.
It does not mention finance, accounting, inventory, procurement, payroll, attendance or leave.

| Prompt module | In the problem statement? | Exists today |
|---|---|---|
| 1. Organization (branches, teams, hierarchy) | Yes | Branches, teams, roles: built |
| 1. Departments | **Yes ("branches, departments, employees")** | **Not built: a real gap** |
| 2. HRMS: employee directory, extensions | Yes | Built (People page) |
| 2. HRMS: attendance, leave, shifts, payroll | No | Not built |
| 3. CRM | Yes | Built; no kanban pipeline board |
| 4. Cloud telephony | Yes | Built; Exotel live; transfer simulator-only; Plivo not built |
| 5. Finance and accounting | No | Not built |
| 6. Inventory | No | Not built |
| 7. Procurement | No | Not built |
| 8. Operations: tasks, approvals | No (follow-ups are) | Follow-ups built |
| 9. BI and analytics | Yes (reports) | Built; Excel, CSV and PDF export built |
| Notifications | Yes | Live incoming-call alerts built; no inbox; push not configured |
| Security and compliance | Yes | Built (Compliance Centre, audit log, isolation) |
| Flutter app | Yes | Android built; iOS not built |

Judges score against the problem statement. Finance, inventory and procurement would not earn
marks there, and building six new modules in one day would put the working demo at risk.

## 2. Recommended order

### Tier 1: before the final (today, small and additive)

Status 17 Dec: departments and the notification inbox are built and tested (see `docs/PROGRESS.md`
section 4a). ARIA live on Exotel still needs the team's Exotel steps.

1. **ARIA live on Exotel** (team actions in `docs/PROGRESS.md` section 5). The main differentiator.
2. **Departments.** New `departments` table, `department_id` on users (nullable, additive), CRUD for
   Super Admin and Branch Admin within their branch, a department filter on People and Reports,
   tests including cross-branch refusal. Closes the only named gap in the problem statement.
3. **Notification inbox.** Store the alerts the app already sends (follow-up due, lead assigned,
   missed call) and show them under a bell in the top bar. Additive table and endpoint.

Each step: database, API, screen, permission checks, tests, full regression run. No existing
endpoint, table column or business rule changes.

### Tier 2: after the final (one module at a time, each a full vertical slice)

| Phase | Module | Notes |
|---|---|---|
| A | Lead pipeline (kanban) and duplicate detection | Uses existing lead statuses |
| B | Attendance and leave | Feeds agent availability for call routing: **changes routing logic, needs approval** |
| C | Tasks and approvals (operations) | Shared approval service reused by later modules |
| D | Finance: invoices, payments, double-entry ledger | Integer paise, posted entries immutable, reversals only. Tax rates entered by the business, never assumed |
| E | Inventory and warehouses | Transactional stock movements |
| F | Procurement | Request, approval, PO, goods receipt, supplier invoice, payment; uses C, D, E |
| G | Payroll | Configurable components only; no statutory assumptions |
| H | Executive BI across modules | Only metrics with real data behind them |
| I | Unified shell with module navigation | After the modules exist, so no empty menu items |
| J | Multi-tenancy | Needs its own design: an organization id on every owned table |

## 3. Logic changes that need approval before they happen

- Using attendance or leave to mark people unavailable for incoming-call routing.
- Any change to lead assignment, scoring or the routing order.
- Moving dates from text to datetime columns (a migration of existing data).
- Making call transfer work on live Exotel calls (new provider behaviour; must be tested on the line).
- Multi-tenancy (adds ownership to every table).

## 4. Rules kept throughout

- Existing APIs, tables and the four roles keep working; migrations are additive.
- `.env`, API keys, tokens and provider settings are never edited.
- Back up the database before any migration.
- Nothing is pushed or deployed without the team's say-so.
- Nothing is called "working" until it has been tested, and provider features only after a live test.
