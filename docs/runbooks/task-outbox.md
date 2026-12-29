# Task outbox: dead letters and unsent tasks

Plan: [docs/plans/0008-paperfulpost-exec-c/plan.md](../plans/0008-paperfulpost-exec-c/plan.md)

The `pfp-tasks` queue carries two tasks: `send_letter` (a mailed request's
letter to Lob) and `close_account` (a closed account's refunds). Each is a
`task_outbox` row first. The api Worker's minute sweep sends rows that
were never received, but only within 15 minutes of the last write to the
`outbox:last_write` KV key, so the database can sleep when nothing
happens. `pnpm admin` writes that key for you.

Every command here runs from your own machine with `--production`, in a
shell with `PFP_ADMIN_URL`, `CLOUDFLARE_ACCOUNT_ID` and
`PFP_CLOUDFLARE_API_TOKEN` loaded (see `first-deploy.md`, Before you
start).

## A task dead-lettered

The alert is `ALERT_LETTER_DEAD_LETTER` (with the request ID) or
`ALERT_CLOSE_DEAD_LETTER` (with the account ID). The queue gave up after
its retries. A letter's request stays at `printing` (it cannot be
canceled or expired, since Lob may hold the letter); a closing account
stays `closing`, or its late money stays unrefunded.

1. Find the cause in the api Worker's logs (`ERR_` codes for the task)
   and fix it first: Lob or Stripe down, a refused credential
   (`ALERT_LOB_CREDENTIALS`), or a bug.
2. Send the task again:

   ```sh
   pnpm admin task:redrive send_letter <request_id> --production
   pnpm admin task:redrive close_account <account_id> --production
   ```

   This marks the subject's latest task row unsent (audited as
   `AUDIT_TASK_REDRIVEN`) and opens the sweep, which sends it within a
   minute. Both tasks are safe to repeat: a letter is posted with its
   request ID as Lob's idempotency key (and looked up by it after 23
   hours), and each pending refund carries its own idempotency key.
3. Watch for the task's outcome: the request leaves `printing`, or the
   account reaches `closed`. If it dead-letters again, go back to step 1.

The message left in `pfp-tasks-dlq` has no consumer and expires with the
queue's retention. It needs no action.

## Tasks left unsent after a queue outage

If `pfp-tasks` refused sends for longer than 15 minutes, rows written
during the outage wait for the next write anywhere on the platform. Once
the queue is back:

```sh
pnpm admin tasks:sweep --production
```

## A ledger adjustment to a closed account

`pnpm admin ledger:adjust` with money for a closed account prints the
`close_account` task it made and opens the sweep itself. If that step
failed (for example the Cloudflare token was not loaded), run
`pnpm admin tasks:sweep --production`.
