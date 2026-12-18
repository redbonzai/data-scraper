# Usability Standard

Lead Engine is used by busy sales and operations people, not developers. A screen is done when someone new can use it correctly without asking. Reviewed in the Definition of Done ([`AGENTS.md`](../../../../AGENTS.md#definition-of-done)).

## Every screen

- **Four states**, always: loading (`LoadingState`), empty (`EmptyState` saying what fills it and how), error (`ErrorState` with *Try again*), and the result. A mutation shows success (`role="status"`) or failure (`role="alert"`) next to the control that caused it.
- **One clear next step.** The main action is a primary button; secondary actions are secondary buttons; destructive ones are visually distinct.
- **Plain words** from the ubiquitous language in [`domain-design.md`](../../analysis/domain-design.md): "Job posting", "Hiring contact", "Do-not-contact list", "Approval queue". No internal names (`enrichment_lookups`, `paragraphFallback`) on screen.
- Dates and times in the admin's locale; money with currency; counts with thousands separators; phone numbers formatted and clickable (`tel:`).

## Errors and refusals

- Say **what happened, why, and how to fix it**: "Add warehousejobs.com's postal address (outreach.postal_address in the project config) before activating: every email must carry it."
- Name the field or setting. Validation errors from the API (`422`) are shown as the API wrote them, so write API messages for admins.
- Never show stack traces, ids without context, or "Something went wrong" alone.

## Money, people and irreversible actions

- Anything that spends credits, contacts a person or can't be undone shows what will happen first: how many, how much, to whom (search plan cost before a run; Backfill preview; draft counts before approval; the full email text with footer before approving).
- It needs a deliberate action (a named button, not a side effect of navigation), and super-admin rights where the security standard says so.
- After it runs, say what was done ("3 new drafts to approve, 1 added to the call list. On the do-not-contact list: 2.").
- Automatic behaviour (schedules, automatic outreach) is off by default and visibly labelled when on.

## Forms

- Labels on every field (`<label>` or `aria-label`), sensible defaults, help text for anything non-obvious (merge fields, cron, "the footer is added automatically").
- Validate in the browser for format, on the server for everything; keep the user's input when the server refuses it.
- Disable the submit button while saving; never allow double submission of money- or people-affecting actions.

## Accessibility

- Every control reachable and operable by keyboard; visible focus.
- Semantic elements (`button`, `a`, `table`, `nav`, `article`) and accessible names; icons have text or `aria-label`.
- Text contrast at least WCAG AA (4.5:1); status never shown by colour alone (badges carry words).
- Tests query by role and label ([frontend testing](../testing/frontend.md)); a control a test can't find by role is usually inaccessible.

## Lists

- Server-side pagination with the total shown; filters in the URL or kept when paging; empty results after filtering say so and offer to clear filters.
- Long text wraps; the important column (company, contact) comes first.

## Performance as usability

- Show something within 200 ms (skeleton or previous data); keep the previous page while the next loads.
- Long work runs in the background with visible progress (run status, counts) rather than a spinner that can time out.
