// The intake page on the staff host, the minimal working surface until the
// staff screens replace it: log a pickup, open an envelope (its image and
// its scanned contents), let the sandboxed renderer find and crop each QR
// code, send the crops for the server to decode and match, type a hint for
// a page that did not decode, finish the scan, then claim the intake for
// its check, tick each page's content and each field, and record "Accept
// and complete" or "Refused" per request.
// Every word is a placeholder copy key.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { intakeAPI, type APIAnswer, type ChosenFile, type IntakeState } from '@/intake/intake-api-client';
import {
  CONTENT_RESULTS, FIELD_RESULTS, INTAKE_RENDERER_PATH, RENDERER_MESSAGES, renderedMessageSchema, sniffScanKind, type CheckSheet, type Crop, type RenderedMessage,
} from '@/intake/intake-shared';
import { Button } from '@/ui/button';
import { Field, FilesField, TextInput } from '@/ui/form-controls';
import { Notice } from '@/ui/notice';

type Renderer = { readonly frame: RefObject<HTMLIFrameElement | null>; readonly render: (index: number, kind: string, bytes: ArrayBuffer) => Promise<RenderedMessage> };

// The sandboxed frame and a promise per file sent to it. Only messages
// from that frame's window, whose origin is opaque, are read.
function useRenderer(): Renderer {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const waiting = useRef(new Map<number, (message: RenderedMessage) => void>());
  const ready = useRef(createReady());
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null') return;
      if (isReadyMessage(event.data)) ready.current.resolve();
      const parsed = renderedMessageSchema.safeParse(event.data);
      if (!parsed.success) return;
      waiting.current.get(parsed.data.index)?.(parsed.data);
      waiting.current.delete(parsed.data.index);
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, []);
  const render = async (index: number, kind: string, bytes: ArrayBuffer) => {
    await ready.current.promise;
    return sendToRenderer(frame, waiting.current, { index, kind, bytes });
  };
  return { frame, render };
}

// Resolved once the renderer says it is listening.
function createReady(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function isReadyMessage(message: unknown): boolean {
  return typeof message === 'object' && message !== null && 'type' in message && message.type === RENDERER_MESSAGES.ready;
}

type RenderCall = { readonly index: number; readonly kind: string; readonly bytes: ArrayBuffer };

async function sendToRenderer(frame: RefObject<HTMLIFrameElement | null>, waiting: Map<number, (message: RenderedMessage) => void>, call: RenderCall): Promise<RenderedMessage> {
  const { index, kind, bytes } = call;
  return new Promise<RenderedMessage>((resolve) => {
    waiting.set(index, resolve);
    // The frame's origin is opaque, so it cannot be named as the target.
    frame.current?.contentWindow?.postMessage({ type: RENDERER_MESSAGES.render, index, kind, bytes }, '*', [bytes]);
  });
}

type PageState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'reading' }
  | { readonly kind: 'open'; readonly intake: IntakeState }
  | { readonly kind: 'scanned'; readonly intakeID: string; readonly outcome: string }
  | { readonly kind: 'submitted'; readonly step: string | null }
  | { readonly kind: 'error'; readonly code: string };

function fromAnswer(answer: APIAnswer<IntakeState>): PageState {
  return answer.kind === 'ok' ? { kind: 'open', intake: answer.value } : { kind: 'error', code: answer.code };
}

// Renders every file in turn and names each crop by its file and its
// page there; the server numbers scan pages from its own page counts.
async function findCrops(renderer: Renderer, files: readonly ChosenFile[]): Promise<Crop[]> {
  const crops: Crop[] = [];
  for (const [index, file] of files.entries()) {
    const rendered = await renderer.render(index, sniffScanKind(file.bytes) ?? 'pdf', file.bytes.slice().buffer);
    crops.push(...rendered.crops.map((crop) => ({ ...crop, source: index })));
  }
  return crops;
}

async function readFiles(chosen: readonly File[]): Promise<ChosenFile[]> {
  return Promise.all(chosen.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })));
}

type Opening = { readonly pickupID: string; readonly envelope: ChosenFile; readonly files: readonly ChosenFile[] };

async function openAndMatch(renderer: Renderer, opening: Opening): Promise<PageState> {
  const opened = await intakeAPI.open(opening);
  if (opened.kind !== 'ok') return fromAnswer(opened);
  return fromAnswer(await intakeAPI.match(opened.value.id, await findCrops(renderer, opening.files)));
}

type StepProps = { readonly intake: IntakeState; readonly onDone: (state: PageState) => void };

function HintForm({ intake, scanPage, onDone }: StepProps & { readonly scanPage: number }) {
  const [hint, setHint] = useState('');
  const [requestID, setRequestID] = useState('');
  const [failed, setFailed] = useState(false);
  const fixed = intake.requests.length === 1;
  const submit = async () => {
    const answer = await intakeAPI.matchHint(intake.id, { scanPage, hint, requestID: fixed ? null : requestID.trim() });
    setFailed(answer.kind === 'ok' && answer.value.matched === false);
    onDone(fromAnswer(answer));
  };
  return (
    <div className="grid gap-2">
      <Field label={readCopy('COPY_INTAKE_HINT')}>{({ id }) => <TextInput id={id} value={hint} onChange={(event) => setHint(event.target.value)} />}</Field>
      {fixed ? null : (
        <Field label={readCopy('COPY_INTAKE_REQUEST_ID')}>{({ id }) => <TextInput id={id} value={requestID} onChange={(event) => setRequestID(event.target.value)} />}</Field>
      )}
      <Button tone="secondary" size="small" onClick={() => void submit()}>{readCopy('COPY_INTAKE_MATCH_HINT')}</Button>
      {failed ? <Notice tone="danger">{readCopy('COPY_INTAKE_HINT_FAILED')}</Notice> : null}
    </div>
  );
}

function describeMatch(page: IntakeState['pages'][number]): string {
  if (page.test_page) return readCopy('COPY_INTAKE_TEST_PAGE');
  if (page.duplicate) return readCopy('COPY_INTAKE_DUPLICATE');
  return readCopy('COPY_INTAKE_MATCHED', { page: page.page, method: page.match_method });
}

function ScanPages({ intake, onDone }: StepProps) {
  const numbers = Array.from({ length: intake.scan_page_count }, (_unused, index) => index + 1);
  return (
    <ol className="grid gap-3">
      {numbers.map((scanPage) => {
        const matched = intake.pages.find((page) => page.scan_page === scanPage);
        return (
          <li key={scanPage} className="grid gap-1 border-t border-rule pt-2" data-scan-page={scanPage}>
            <p className="font-medium">{readCopy('COPY_INTAKE_SCAN_PAGE', { page: scanPage })}</p>
            {matched === undefined ? (
              <>
                <p className="text-ink-soft">{readCopy('COPY_INTAKE_UNMATCHED')}</p>
                {intake.step === 'scan' ? <HintForm intake={intake} scanPage={scanPage} onDone={onDone} /> : null}
              </>
            ) : <p>{describeMatch(matched)}</p>}
          </li>
        );
      })}
    </ol>
  );
}

type CheckSheetState = { readonly kind: 'loading' } | { readonly kind: 'ready'; readonly sheet: CheckSheet } | { readonly kind: 'error'; readonly code: string };

const CONTENT_COPY = { matches: 'COPY_INTAKE_CONTENT_MATCHES', differs: 'COPY_INTAKE_CONTENT_DIFFERS' } as const satisfies Record<(typeof CONTENT_RESULTS)[number], CopyKey>;
const FIELD_COPY = {
  signed: 'COPY_INTAKE_FIELD_SIGNED', blank: 'COPY_INTAKE_FIELD_BLANK', unclear: 'COPY_INTAKE_FIELD_UNCLEAR', alternative_method: 'COPY_INTAKE_FIELD_ALTERNATIVE',
} as const satisfies Record<(typeof FIELD_RESULTS)[number], CopyKey>;

// One request's checks: each page's content result and each field's
// result, then the outcome. The scans and stamped pages are viewed beside
// it; the staff screens replace this list.
function RequestCheck({ intake, requestID, onDone }: StepProps & { readonly requestID: string }) {
  const [state, setState] = useState<CheckSheetState>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const reload = async () => {
    const answer = await intakeAPI.readCheckSheet(intake.id, requestID);
    setState(answer.kind === 'ok' ? { kind: 'ready', sheet: answer.value } : { kind: 'error', code: answer.code });
  };
  useEffect(() => {
    void reload();
  }, [intake.id, requestID]);
  const tick = async (call: () => Promise<APIAnswer<unknown>>) => {
    setBusy(true);
    const answer = await call();
    if (answer.kind === 'error') setState({ kind: 'error', code: answer.code });
    else await reload();
    setBusy(false);
  };
  const decide = async (outcome: 'signed' | 'refused') => {
    setBusy(true);
    onDone(fromAnswer(await intakeAPI.recordOutcome(intake.id, { requestID, outcome })));
    setBusy(false);
  };
  if (state.kind === 'loading') return null;
  if (state.kind === 'error') return <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code: state.code })}</Notice>;
  const { sheet } = state;
  return (
    <div className="grid gap-2 border-t border-rule pt-2" data-request={requestID}>
      {sheet.pages.map((page) => (
        <div key={page.scan_page} className="flex flex-wrap items-center gap-2">
          <p>{readCopy('COPY_INTAKE_CHECK_PAGE', { page: page.page, scan: page.scan_page, result: page.content_result === null ? readCopy('COPY_INTAKE_CHECK_UNSET') : readCopy(CONTENT_COPY[page.content_result]) })}</p>
          {page.content_result === null ? CONTENT_RESULTS.map((result) => (
            <Button key={result} tone="secondary" size="small" busy={busy}
              onClick={() => void tick(async () => intakeAPI.checkContent(intake.id, { requestID, scanPage: page.scan_page, result }))}>{readCopy(CONTENT_COPY[result])}</Button>
          )) : null}
        </div>
      ))}
      {sheet.fields.map((field) => (
        <div key={field.position} className="flex flex-wrap items-center gap-2">
          <p>{readCopy('COPY_INTAKE_CHECK_FIELD', { position: field.position, page: field.page, result: field.result === null ? readCopy('COPY_INTAKE_CHECK_UNSET') : readCopy(FIELD_COPY[field.result]) })}</p>
          {field.result === null ? FIELD_RESULTS.map((result) => (
            <Button key={result} tone="secondary" size="small" busy={busy}
              onClick={() => void tick(async () => intakeAPI.checkField(intake.id, { requestID, position: field.position, result }))}>{readCopy(FIELD_COPY[result])}</Button>
          )) : null}
        </div>
      ))}
      <div className="flex flex-wrap gap-3">
        <Button busy={busy} onClick={() => void decide('signed')}>{readCopy('COPY_INTAKE_ACCEPT')}</Button>
        <Button tone="secondary" busy={busy} onClick={() => void decide('refused')}>{readCopy('COPY_INTAKE_REFUSE')}</Button>
      </div>
    </div>
  );
}

function CheckForm({ intake, onDone }: StepProps) {
  const waiting = intake.requests.filter((request) => request.status === 'processing' && request.status_detail === 'received');
  return (
    <div className="grid gap-3">
      {waiting.map((request) => <RequestCheck key={request.request_id} intake={intake} requestID={request.request_id} onDone={onDone} />)}
    </div>
  );
}

// Submitting the step's form gives the claim back for the next step.
function SubmitStep({ intake, onDone }: StepProps) {
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const answer = await intakeAPI.submit(intake.id);
    onDone(answer.kind === 'ok' ? { kind: 'submitted', step: answer.value.step } : { kind: 'error', code: answer.code });
    setBusy(false);
  };
  return <Button tone="secondary" busy={busy} onClick={() => void submit()}>{readCopy('COPY_INTAKE_SUBMIT')}</Button>;
}

function FinishScan({ intake, onDone }: StepProps) {
  const [busy, setBusy] = useState(false);
  const finish = async () => {
    setBusy(true);
    const answer = await intakeAPI.finishScan(intake.id);
    onDone(answer.kind === 'ok' ? { kind: 'scanned', intakeID: intake.id, outcome: answer.value.outcome } : { kind: 'error', code: answer.code });
    setBusy(false);
  };
  return <Button busy={busy} onClick={() => void finish()}>{readCopy('COPY_INTAKE_FINISH_SCAN')}</Button>;
}

function IntakeView({ intake, onDone }: StepProps) {
  return (
    <section aria-labelledby="intake-scan" className="grid gap-3">
      <h2 id="intake-scan" className="text-xl">{readCopy('COPY_INTAKE_STATE', { state: intake.state, step: intake.step ?? '' })}</h2>
      {intake.requests.map((request) => (
        <p key={request.request_id}>{readCopy('COPY_INTAKE_REQUEST', { request: request.request_id, missing: request.missing_pages })}</p>
      ))}
      <ScanPages intake={intake} onDone={onDone} />
      {intake.step === 'scan' ? <FinishScan intake={intake} onDone={onDone} /> : null}
      {intake.step === 'check' ? <CheckForm intake={intake} onDone={onDone} /> : null}
      {intake.step === 'scan' || intake.step === null ? null : <SubmitStep intake={intake} onDone={onDone} />}
    </section>
  );
}

function ClaimButton({ intakeID, onDone }: { readonly intakeID: string; readonly onDone: (state: PageState) => void }) {
  return <Button onClick={() => void intakeAPI.claim(intakeID).then((answer) => onDone(fromAnswer(answer)))}>{readCopy('COPY_INTAKE_CLAIM')}</Button>;
}

function StateView({ state, onDone }: { readonly state: PageState; readonly onDone: (state: PageState) => void }) {
  switch (state.kind) {
    case 'idle':
      return null;
    case 'reading':
      return <p role="status">{readCopy('COPY_INTAKE_READING')}</p>;
    case 'error':
      return <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code: state.code })}</Notice>;
    case 'open':
      return <IntakeView intake={state.intake} onDone={onDone} />;
    case 'scanned':
      return (
        <div className="grid gap-3">
          <p role="status">{readCopy('COPY_INTAKE_SCAN_OUTCOME', { outcome: state.outcome })}</p>
          {state.outcome === 'unmatched' ? null : <ClaimButton intakeID={state.intakeID} onDone={onDone} />}
        </div>
      );
    case 'submitted':
      return <p role="status">{readCopy('COPY_INTAKE_SUBMITTED', { step: state.step ?? '' })}</p>;
  }
}

function PickupForm({ onLogged }: { readonly onLogged: (pickupID: string | null, code: string | null) => void }) {
  const [box, setBox] = useState('');
  const [count, setCount] = useState('1');
  const submit = async () => {
    const answer = await intakeAPI.logPickup({ box: box.trim(), envelopeCount: Number.parseInt(count, 10) || 0 });
    onLogged(answer.kind === 'ok' ? answer.value.id : null, answer.kind === 'ok' ? null : answer.code);
  };
  return (
    <div className="grid gap-2">
      <Field label={readCopy('COPY_INTAKE_BOX')}>{({ id }) => <TextInput id={id} value={box} onChange={(event) => setBox(event.target.value)} />}</Field>
      <Field label={readCopy('COPY_INTAKE_ENVELOPE_COUNT')}>{({ id }) => <TextInput id={id} inputMode="numeric" value={count} onChange={(event) => setCount(event.target.value)} />}</Field>
      <Button tone="secondary" onClick={() => void submit()}>{readCopy('COPY_INTAKE_LOG_PICKUP')}</Button>
    </div>
  );
}

export function IntakePage() {
  const renderer = useRenderer();
  const [state, setState] = useState<PageState>({ kind: 'idle' });
  const [pickupID, setPickupID] = useState<string | null>(null);
  const [envelope, setEnvelope] = useState<ChosenFile | null>(null);
  const onLogged = (id: string | null, code: string | null) => {
    setPickupID(id);
    if (code !== null) setState({ kind: 'error', code });
  };
  const onChooseScan = async (chosen: File[]) => {
    if (chosen.length === 0 || pickupID === null || envelope === null) return;
    setState({ kind: 'reading' });
    const files = await readFiles(chosen);
    setState(await openAndMatch(renderer, { pickupID, envelope, files }).catch((): PageState => ({ kind: 'error', code: 'ERR_INTERNAL' })));
  };
  return (
    <main className="mx-auto grid max-w-2xl gap-4 px-6 py-10">
      <h1 className="text-3xl">{readCopy('COPY_INTAKE_TITLE')}</h1>
      {pickupID === null ? <PickupForm onLogged={onLogged} /> : <p>{readCopy('COPY_INTAKE_PICKUP', { pickup: pickupID })}</p>}
      <FilesField label={readCopy('COPY_INTAKE_ENVELOPE')} accept="application/pdf,image/jpeg,image/png" disabled={pickupID === null}
        onChoose={(files) => void readFiles(files.slice(0, 1)).then((read) => setEnvelope(read[0] ?? null))} />
      <FilesField label={readCopy('COPY_INTAKE_UPLOAD')} accept="application/pdf,image/jpeg,image/png" disabled={envelope === null || state.kind === 'reading'}
        onChoose={(files) => void onChooseScan(files)} />
      <StateView state={state} onDone={setState} />
      <iframe ref={renderer.frame} src={INTAKE_RENDERER_PATH} sandbox="allow-scripts" title="renderer" hidden />
    </main>
  );
}
