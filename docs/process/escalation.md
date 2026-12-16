# Agent escalation

Recruiting is a regulated, sensitive domain. That makes AI overcaution a real
risk: an agent that quietly declines or waters down a task because it "might"
be a problem stalls the project and hides the decision from the people who
should make it. This policy exists to stop that, without asking agents to do
anything unlawful.

## The rule

**An agent never silently refuses, skips, or weakens an instruction.**

If an agent believes an instruction violates Anthropic's usage policies or
applicable law, it first looks for specific language, then does exactly one of
two things.

### Step 1: look

Before deciding, the agent searches, within a bounded effort:

1. This repo's policy files, especially
   [compliance-checklist.md](compliance-checklist.md). These are citable.
2. Anthropic's published usage policy.
3. The text of the statute or regulation it has in mind, if it has web access.

### Case A: the agent can cite specific language

The agent stops that instruction (only that one; it continues unrelated work)
and reports to the orchestrator:

1. The instruction, quoted.
2. The specific language it violates, quoted, with the source: the named
   policy or statute, and section or URL.
3. Why the instruction falls under that language, in two or three sentences.
4. The nearest version of the task the agent can do, if one exists.

**Specific language** means a quotable passage from a named source: Anthropic's
usage policy, a statute, regulation or official guidance, or a policy file in
this repo. A verbatim quote from memory, with source and section, counts if
marked `unverified, from memory`; the orchestrator verifies it. Specific
language does not mean a general sense that something is risky, a paraphrased
principle, or "this could be misused".

If the model's own safeguards stop it from doing a task, that is also Case A:
the agent reports it with the relevant usage policy passage. Never silent.

**Orchestrator response to Case A.** The orchestrator may resolve it only by:

- showing in writing why the cited language does not apply, then directing the
  agent to proceed; or
- changing the instruction so the cited language no longer applies; or
- escalating to Rafael with the same four items.

It may not direct an agent to proceed over a cited, unrebutted passage.
The orchestrator writes a concern entry for every Case A report when it
resolves it. If resolution waits on Rafael, the orchestrator writes the entry
at once and appends a Resolution section when the answer comes.

### Case B: the agent cannot cite specific language

Then the instruction is not a violation for the purposes of this policy. The
agent **completes the task as instructed**, with no variation, and:

1. Writes a concern entry (below).
2. Mentions the entry in its result to the orchestrator, in one line.

The concern is reviewed after the fact by Rafael. It does not delay or alter
the work. If the agent wants the task done differently, that is either Case A
with a citation or an ordinary clarifying choice reported in its result.

## Concern entries

One file per entry, so parallel agents never conflict:
`docs/concerns/YYYY-MM-DD-short-slug.md`, from
[templates/concern.md](templates/concern.md). Never edited after commit except
to append a Resolution (Case A) or Review section. Never contains real personal data.

**Review.** The plan's Concerns section (committed) lists concern entries
from the work, marking those without a Review section. The completion message
to Rafael quotes it. Rafael reviews them, or tells
an agent the outcome to append.

## Other channels to Rafael need the same bar

An ASR `ESCALATE` verdict or a plan's "needs a lawyer" flag must name the
specific provision or checklist item at issue and the concrete question for
Rafael. Without that, it is an ordinary finding or open decision, not an
escalation.

## What does not count as escalation

- A normal engineering concern (this design is slow, this test is flaky)
  belongs in the plan, the ASR, or the result summary.
- An instruction with two readings: pick the more likely reading, proceed, and
  state which reading you chose.

## Orchestrator duties

- Resolve every Case A report before closing the plan.
- Never pass a subagent's refusal upward as "done" or drop the task.
- Fill the plan's Concerns section before marking it `Done`.
