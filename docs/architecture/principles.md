# Architecture principles

## 1. Scale to zero

With no traffic, the system costs nothing except the allowed items below.

- No always-on servers, VMs, containers with minimum instances above zero, or
  provisioned database capacity.
- Allowed idle costs: storage of data we must keep (database storage, backups,
  file storage, logs within retention), domain names, and fixed-price
  subscriptions or plan minimums Rafael has approved.
- Not allowed without Rafael's approval: per-month or per-hour resource fees
  that accrue with no traffic. Examples: NAT gateways, managed keys, secret
  stores priced per secret, DNS zones, monitoring tiers, static IPs, load
  balancers.
- Every plan's **Cost impact** section states idle cost. Anything above the
  allowed list needs Rafael's approval recorded in the plan.

## 2. Cost predictability over cost minimum

A slightly higher bill we can forecast beats a lower one that can spike.

- Prefer per-request pricing with published rates over tiered, credit or
  "contact sales" pricing.
- Every paid usage path (compute, database reads, email, LLM, storage egress)
  has a hard spend cap where the vendor offers one, set when the path is
  created. Paths that can spike (LLM, email, egress) must have one; if the
  vendor offers none, we build it (a counter that stops calls). Other paths
  may use an alert, and the plan names who receives it and what they do.
- No unbounded fan-out: a single user action triggers a bounded, known number
  of paid operations. Plans state that number for new paths.
- Background jobs have a max run time and max retries.
- Rate-limit every unauthenticated endpoint and every endpoint that triggers a
  paid call.
- Avoid features with surprise billing (auto-scaling replicas without caps,
  egress-heavy designs, per-seat add-ons that grow silently).

## 3. Boring and few

- Fewest moving parts that meet the need. A new service, queue, cache or
  vendor is a plan-level decision with a reason.
- Prefer managed services with SOC2 reports of their own. Their report becomes
  part of our evidence.
- One database until there is a measured reason for a second.

## 4. Security and privacy by structure

- Tenant isolation is enforced in one place, as low in the stack as possible
  (for example database row-level security or a single query layer), not
  remembered at each call site.
- `restricted` data (see `docs/process/compliance-checklist.md`) is separated
  structurally, so ordinary queries cannot reach it by accident.
- Audit logging is a library call, not a pattern each feature reinvents.

## 5. Local equals test equals prod, as far as cost allows

The same database engine locally, in tests and in production. Differences are
listed in one file, with a reason for each.
