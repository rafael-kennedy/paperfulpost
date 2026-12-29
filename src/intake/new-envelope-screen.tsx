// New envelope: its image, its scanned contents and what is printed on it.
// Opening it claims the intake; the sandboxed renderer then finds and crops
// each QR code and the crops go to the server to decode and match.
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { readCopy } from '@/copy/copy-shared';
import { EMPTY_DETAILS, EnvelopeDetailsFields, readDetails } from '@/intake/envelope-details';
import { intakeAPI, type ChosenFile, type Opening } from '@/intake/intake-api-client';
import { INTAKE_RENDERER_PATH } from '@/intake/intake-shared';
import { useRenderer, type Renderer } from '@/intake/use-renderer-browser';
import { Button } from '@/ui/button';
import { Field, FilesField, TextInput } from '@/ui/form-controls';
import { Notice } from '@/ui/notice';

const ACCEPT = 'application/pdf,image/jpeg,image/png';

async function readFiles(chosen: readonly File[]): Promise<ChosenFile[]> {
  return Promise.all(chosen.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })));
}

type Outcome = { readonly kind: 'open'; readonly intakeID: string } | { readonly kind: 'error'; readonly code: string };

// A failed match leaves the intake open and claimed: its screen matches by
// the printed hint.
async function openAndMatch(renderer: Renderer, opening: Opening): Promise<Outcome> {
  const opened = await intakeAPI.open(opening);
  if (opened.kind !== 'ok') return { kind: 'error', code: opened.code };
  const crops = await renderer.findCrops(opening.files.map((file) => file.bytes));
  const matched = await intakeAPI.match(opened.value.id, crops);
  return matched.kind === 'ok' ? { kind: 'open', intakeID: opened.value.id } : { kind: 'error', code: matched.code };
}

export function NewEnvelopeScreen({ pickupID, onPickupID }: { readonly pickupID: string; readonly onPickupID: (pickupID: string) => void }) {
  const renderer = useRenderer();
  const navigate = useNavigate();
  const [envelope, setEnvelope] = useState<ChosenFile | null>(null);
  const [files, setFiles] = useState<readonly ChosenFile[]>([]);
  const [details, setDetails] = useState(EMPTY_DETAILS);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (envelope === null || files.length === 0) return;
    setReading(true);
    setError(null);
    const opening = { pickupID: pickupID.trim(), envelope, files, details: readDetails(details) };
    const outcome = await openAndMatch(renderer, opening).catch((): Outcome => ({ kind: 'error', code: 'ERR_INTERNAL' }));
    setReading(false);
    if (outcome.kind === 'error') setError(outcome.code);
    else void navigate(`/intakes/${outcome.intakeID}`);
  };
  return (
    <section className="grid gap-3">
      <h2 className="text-xl">{readCopy('COPY_STAFF_NAV_ENVELOPE')}</h2>
      <Field label={readCopy('COPY_STAFF_PICKUP_ID')}>{({ id }) => <TextInput id={id} value={pickupID} onChange={(event) => onPickupID(event.target.value)} />}</Field>
      <FilesField label={readCopy('COPY_INTAKE_ENVELOPE')} accept={ACCEPT} onChoose={(chosen) => void readFiles(chosen.slice(0, 1)).then((read) => setEnvelope(read[0] ?? null))} />
      <FilesField label={readCopy('COPY_INTAKE_UPLOAD')} accept={ACCEPT} onChoose={(chosen) => void readFiles(chosen).then(setFiles)} />
      <EnvelopeDetailsFields draft={details} onChange={setDetails} />
      <Button busy={reading} disabled={pickupID.trim() === '' || envelope === null || files.length === 0} onClick={() => void submit()}>
        {readCopy('COPY_STAFF_OPEN_ENVELOPE')}
      </Button>
      {reading ? <p role="status">{readCopy('COPY_INTAKE_READING')}</p> : null}
      {error === null ? null : <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code: error })}</Notice>}
      <iframe ref={renderer.frame} src={INTAKE_RENDERER_PATH} sandbox="allow-scripts" title="renderer" hidden />
    </section>
  );
}
