# Final test report

Date: 27 December 2026. Run on a local copy of the application with test
data (production was not touched). Each journey was driven through the real
screens in a browser, logged in as the person who does each step: customer
(portal), Operations Manager, the right officer for the job type, Finance
Manager, Super Admin.

Automated checks: 28 test files, 259 tests pass; type check clean; build
succeeds.

## Journeys

| Scenario | Result | What was checked |
|---|---|---|
| Import | Pass | Portal request → quotation from the request → customer accepts in portal → manager approves → job → officer assigned, budget → money request (approve, pay, receipt, spend with receipts, verify, return of unspent) → documents and steps → completed → manager sends to Finance → accepted → invoice → customer sees it → payment → closed. Books balance. |
| Export | Pass | Same journey through Export. Import pages never list Export jobs and vice versa. Charges pre-filled from the accepted quotation; invoice over the limit approved by a second person. Customer payment matched to the bank statement. |
| Top-up | Pass | Three numbers: two succeed with transaction IDs, one fails with a reason; one success reversed as a new linked row (original unchanged). Invoice billed only the successful, non-reversed top-up plus the fee ($15). |
| Tax exemption | Pass | Route Foreign Affairs → line ministry → Ministry of Finance (final). Approval refused until the authorisation number is recorded; delivery refused until where/when/who is recorded; delivered to seaport customs; invoiced, paid, closed. |
| Car rental | Pass | Vehicle reserved, handed over with odometer and fuel, extension asked by the officer and approved by the manager (return moved a day), return refused until odometer/fuel recorded, returned; extension charged; invoiced $750, paid, closed. |

## Financial controls

| Control | Result |
|---|---|
| Officer cannot approve their own money request | Pass |
| Finance cannot pay an unapproved request; a request can't be paid twice | Pass |
| Officer cannot change or cancel a paid request | Pass |
| Additional money needs approval | Pass |
| Over the budget: Operations Manager refused; Finance Manager only with a written reason | Pass |
| Staff advances are not recorded as costs until receipts are verified | Pass |
| Customer invoices show no internal receipts or money-request numbers | Pass |
| Customer A cannot open Customer B's jobs, invoices or quotations, or any staff page | Pass |
| Duplicate invoicing prevented | Pass |
| Duplicate customer payments prevented (paid invoice, repeated reference) | Pass |
| Every ledger entry balances | Pass |
| Every money request, invoice and payment has a history entry | Pass |

## Problems found and fixed during testing

1. A quotation prepared from a customer request was not tied to it, so
   accepting it would have created a second request. Now tied; the request
   can only be approved after the customer accepts.
2. Officers could send a job straight to Finance. Now only an Operations
   Manager can, and managers are notified when a job is completed.
3. The Finance handover offered an old agreed rate instead of the accepted
   quotation price. It now pre-fills the quotation for one-service requests.
4. Customer invoices showed internal money-request numbers. Removed.
5. The same customer payment could be recorded twice. Now refused.
6. A job could be given to someone whose access doesn't cover that job type
   (who then couldn't open it). Now only suitable staff are offered, and the
   server refuses anyone else.

## Not tested here

- File uploads (receipts, passports, documents) go to Vercel Blob, which is
  only available on the live site. On the test copy the file references were
  set directly. Please upload a receipt and a passport copy on the live site
  to confirm.
- Password-reset emails need the email service (Resend) configured on the
  live site.

## Re-check, 28 December 2026

After the dashboards, menu changes, email-only customers and the invoice
safeguards, run again on the test copy:

- **Every page as 8 roles** (Super Admin, Operations Manager, Finance
  Manager, Accountant, and the Logistics, Communication, Customs/Tax and
  Fleet officers): 175 pages and about 1,000 linked pages opened. No server
  error, broken link, browser error, or menu item leading to "no access".
- **Cross-department journey, email request:** officer enters the emailed
  request → manager quotes and records the email acceptance → approves →
  officer assigned, money request (approve, pay, receipts, verify, return)
  → steps and documents → completed → manager sends to Finance → accepted
  → invoice (second-person approval above the limit) → payment → closed.
  Books balance.
- **Controls:** all money controls, the Top-up flow and the job-assignment
  rule pass; customer logins are refused; a hand-made invoice can't bill a
  job Finance hasn't accepted.
- **Dashboards:** every card matches its list; 113 dashboard links open.
- **Code:** type check clean, no lint errors, 269 automated tests pass,
  production build succeeds, and the server logged no errors during the run.

## One job, start to end, checking each hand-over (28 December 2026)

One Inland Transport job (JOB-TRP-2026-0003, Acuity, 40ft to Afgoye) was
taken through every step on the test copy, each step done by the person
whose job it is. At every hand-over the next person was checked: did they
get a notification, and does the job show in their **My work**?

| Step | Done by | Next person told | In their My work |
| --- | --- | --- | --- |
| Emailed request entered with + New work | Logistics officer | Operations Manager | Review the customer's request |
| Quotation sent, email acceptance recorded, approved | Operations Manager | Officer | Start work |
| Money request 120 (fuel) | Officer | Operations Manager | Approve a money request |
| Approved | Operations Manager | Finance | Pay a money request |
| Paid | Finance | Officer | Confirm you received the money |
| Receipts sent, verified | Officer, Manager | Manager | Verify the receipts |
| Truck and driver, documents, 4 steps, completed | Officer | Operations Manager | Review the completed job and send it to Finance |
| Sent to Finance (charge 800 from the quotation) | Operations Manager | Finance | Check the job Operations sent |
| Accepted | Finance | Operations | Invoice the client |
| Invoice 920 (over the 500 limit), approval asked | Finance | Super Admin | Approve an invoice before it is issued |
| Approved, issued | Super Admin, Finance | Finance | Collect payment |
| Paid | Finance | -- | Close the job |
| Closed; books balance | Finance | Officer ("paid and closed") | -- |

**Gaps found and fixed:**

1. A request sent for approval told nobody. Managers now get a notification.
2. The officer wasn't told when their request was approved and the job
   opened. They now are (and so is whoever sent the request).
3. An invoice waiting for approval didn't appear in the approver's My work,
   and Finance's My work said "Issue the draft invoice" while it couldn't be
   issued yet. The approver now sees "Approve an invoice before it is
   issued"; Finance sees "Invoice waiting for approval".
4. After issuing, Finance's My work showed nothing. It now shows "Collect
   payment (amount due)".
5. After payment, it showed nothing. It now shows "Close the job".
6. Checklist tasks (such as "Assign trucks and drivers") stayed open after
   the job was completed. Completing the job now closes them, and History
   says how many.
7. A quotation made from a transport request was labelled "Import". The job
   type now follows the request's service (transport and other work:
   Domestic).

Second run with a new job: all 45 checks pass. 269 automated tests pass,
the production build succeeds, and the server logged no errors.
