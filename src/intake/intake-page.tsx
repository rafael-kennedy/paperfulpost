// The dev intake page (plan 0002, unit 5p, R4-1 to R4-3): upload a scan,
// let the sandboxed renderer find and crop each QR code, send the crops
// for the server to decode and match, type a hint for a page that did not
// decode, then "Accept and complete" or "Refused". The mail stand-in's
// letters are listed below. Every word is a placeholder copy key.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { readCopy } from '@/copy/copy-shared';
import { intakeAPI, type IntakeCall, type IntakeState } from '@/intake/intake-api-client';
import {
  INTAKE_API_PATH, INTAKE_RENDERER_PATH, RENDERER_MESSAGES, renderedMessageSchema, sniffScanKind, type Crop, type RenderedMessage,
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
  | { readonly kind: 'refused'; readonly requests: readonly string[] }
  | { readonly kind: 'error'; readonly code: string };

function fromCall(call: IntakeCall): PageState {
  if (call.kind === 'ok') return { kind: 'open', intake: call.intake };
  if (call.kind === 'refused') return { kind: 'refused', requests: call.requests };
  return { kind: 'error', code: call.code };
}

type ReadFile = { readonly name: string; readonly bytes: Uint8Array };

// Renders every file in turn and numbers its crops by scan page.
async function findCrops(renderer: Renderer, files: readonly ReadFile[]): Promise<Crop[]> {
  const crops: Crop[] = [];
  let offset = 0;
  for (const [index, file] of files.entries()) {
    const rendered = await renderer.render(index, sniffScanKind(file.bytes) ?? 'pdf', file.bytes.slice().buffer);
    crops.push(...rendered.crops.map(({ page, ...crop }) => ({ ...crop, scan_page: offset + page })));
    offset += rendered.page_count;
  }
  return crops;
}

async function readScan(renderer: Renderer, chosen: readonly File[]): Promise<PageState> {
  const files = await Promise.all(chosen.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })));
  const uploaded = await intakeAPI.upload(files);
  if (uploaded.kind !== 'ok') return fromCall(uploaded);
  return fromCall(await intakeAPI.match(uploaded.intake.id, await findCrops(renderer, files)));
}

function HintForm({ intake, scanPage, onDone }: { readonly intake: IntakeState; readonly scanPage: number; readonly onDone: (state: PageState) => void }) {
  const [hint, setHint] = useState('');
  const [requestID, setRequestID] = useState('');
  const [failed, setFailed] = useState(false);
  const submit = async () => {
    const call = await intakeAPI.matchHint(intake.id, { scanPage, hint, requestID: intake.request_id === null ? requestID.trim() : null });
    setFailed(call.kind === 'ok' && call.intake.matched === false);
    onDone(fromCall(call));
  };
  return (
    <div className="grid gap-2">
      <Field label={readCopy('COPY_INTAKE_HINT')}>{({ id }) => <TextInput id={id} value={hint} onChange={(event) => setHint(event.target.value)} />}</Field>
      {intake.request_id === null ? (
        <Field label={readCopy('COPY_INTAKE_REQUEST_ID')}>{({ id }) => <TextInput id={id} value={requestID} onChange={(event) => setRequestID(event.target.value)} />}</Field>
      ) : null}
      <Button tone="secondary" size="small" onClick={() => void submit()}>{readCopy('COPY_INTAKE_MATCH_HINT')}</Button>
      {failed ? <Notice tone="danger">{readCopy('COPY_INTAKE_HINT_FAILED')}</Notice> : null}
    </div>
  );
}

function ScanPages({ intake, onDone }: { readonly intake: IntakeState; readonly onDone: (state: PageState) => void }) {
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
                {intake.state === 'open' ? <HintForm intake={intake} scanPage={scanPage} onDone={onDone} /> : null}
              </>
            ) : <p>{readCopy('COPY_INTAKE_MATCHED', { page: matched.page, method: matched.match_method })}</p>}
          </li>
        );
      })}
    </ol>
  );
}

function CompleteForm({ intake, onDone }: { readonly intake: IntakeState; readonly onDone: (state: PageState) => void }) {
  const [busy, setBusy] = useState(false);
  const run = async (call: () => Promise<IntakeCall>) => {
    setBusy(true);
    onDone(fromCall(await call()));
    setBusy(false);
  };
  if (intake.state !== 'open') return null;
  return (
    <div className="flex flex-wrap gap-3">
      <Button busy={busy} disabled={intake.request_id === null} onClick={() => void run(async () => intakeAPI.complete(intake.id, 'signed'))}>{readCopy('COPY_INTAKE_ACCEPT')}</Button>
      <Button tone="secondary" busy={busy} disabled={intake.request_id === null} onClick={() => void run(async () => intakeAPI.complete(intake.id, 'refused'))}>{readCopy('COPY_INTAKE_REFUSE')}</Button>
      <Button tone="danger" busy={busy} onClick={() => void run(async () => intakeAPI.discard(intake.id))}>{readCopy('COPY_INTAKE_DISCARD')}</Button>
    </div>
  );
}

function IntakeView({ intake, onDone }: { readonly intake: IntakeState; readonly onDone: (state: PageState) => void }) {
  return (
    <section aria-labelledby="intake-scan" className="grid gap-3">
      <h2 id="intake-scan" className="text-xl">{readCopy('COPY_INTAKE_STATE', { state: intake.state })}</h2>
      {intake.request_id === null ? null : <p>{readCopy('COPY_INTAKE_REQUEST', { request: intake.request_id, missing: intake.missing_pages ?? 0 })}</p>}
      {intake.result_url === null ? null : <p><a href={intake.result_url}>{readCopy('COPY_INTAKE_RESULT')}</a></p>}
      <ScanPages intake={intake} onDone={onDone} />
      <CompleteForm intake={intake} onDone={onDone} />
    </section>
  );
}

function StateView({ state, onDone }: { readonly state: PageState; readonly onDone: (state: PageState) => void }) {
  switch (state.kind) {
    case 'idle':
      return null;
    case 'reading':
      return <p role="status">{readCopy('COPY_INTAKE_READING')}</p>;
    case 'refused':
      return <Notice tone="danger">{readCopy('COPY_INTAKE_MULTIPLE', { requests: state.requests.join(', ') })}</Notice>;
    case 'error':
      return <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code: state.code })}</Notice>;
    case 'open':
      return <IntakeView intake={state.intake} onDone={onDone} />;
  }
}

function Letters({ refresh }: { readonly refresh: number }) {
  const [letters, setLetters] = useState<Awaited<ReturnType<typeof intakeAPI.listLetters>>>([]);
  useEffect(() => {
    void intakeAPI.listLetters().then(setLetters);
  }, [refresh]);
  return (
    <section aria-labelledby="intake-letters" className="grid gap-2 border-t border-rule pt-4">
      <h2 id="intake-letters" className="text-xl">{readCopy('COPY_INTAKE_LETTERS')}</h2>
      {letters.length === 0 ? <p className="text-ink-soft">{readCopy('COPY_INTAKE_NO_LETTERS')}</p> : (
        <ul className="grid gap-1">
          {letters.map((letter) => (
            <li key={letter.request_id}>
              <a href={`${INTAKE_API_PATH}/letters/${letter.request_id}.pdf`}>{readCopy('COPY_INTAKE_LETTER', { request: letter.request_id, tracking: letter.tracking_id ?? '' })}</a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function IntakePage() {
  const renderer = useRenderer();
  const [state, setState] = useState<PageState>({ kind: 'idle' });
  const onChoose = async (files: File[]) => {
    if (files.length === 0) return;
    setState({ kind: 'reading' });
    setState(await readScan(renderer, files).catch((): PageState => ({ kind: 'error', code: 'ERR_INTERNAL' })));
  };
  return (
    <main className="mx-auto grid max-w-2xl gap-4 px-6 py-10">
      <Notice tone="danger">{readCopy('COPY_INTAKE_DEV_ONLY')}</Notice>
      <h1 className="text-3xl">{readCopy('COPY_INTAKE_TITLE')}</h1>
      <FilesField label={readCopy('COPY_INTAKE_UPLOAD')} accept="application/pdf,image/jpeg,image/png" disabled={state.kind === 'reading'} onChoose={(files) => void onChoose(files)} />
      <StateView state={state} onDone={setState} />
      <Letters refresh={state.kind === 'open' ? state.intake.pages.length : 0} />
      <iframe ref={renderer.frame} src={INTAKE_RENDERER_PATH} sandbox="allow-scripts" title="renderer" hidden />
    </main>
  );
}
