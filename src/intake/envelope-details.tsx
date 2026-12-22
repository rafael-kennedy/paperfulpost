// What the receiver keys in from an envelope: its postmark, postage kind
// and return address. Every part may be absent from the envelope.
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import type { EnvelopeDetails } from '@/intake/intake-api-client';
import { POSTAGE_KINDS, type PostageKind, type ReturnAddress } from '@/intake/intake-shared';
import { Field, SelectInput, TextInput } from '@/ui/form-controls';

const ADDRESS_FIELDS = [
  { key: 'name', label: 'COPY_STAFF_ADDRESS_NAME' },
  { key: 'line1', label: 'COPY_STAFF_ADDRESS_LINE1' },
  { key: 'line2', label: 'COPY_STAFF_ADDRESS_LINE2' },
  { key: 'city', label: 'COPY_STAFF_ADDRESS_CITY' },
  { key: 'state', label: 'COPY_STAFF_ADDRESS_STATE' },
  { key: 'postal_code', label: 'COPY_STAFF_ADDRESS_POSTAL' },
] as const satisfies readonly { key: keyof ReturnAddress; label: CopyKey }[];

const POSTAGE_COPY = {
  stamp: 'COPY_STAFF_POSTAGE_STAMP', meter: 'COPY_STAFF_POSTAGE_METER', permit: 'COPY_STAFF_POSTAGE_PERMIT',
  prepaid_label: 'COPY_STAFF_POSTAGE_PREPAID', other: 'COPY_STAFF_POSTAGE_OTHER',
} as const satisfies Record<PostageKind, CopyKey>;

export type DetailsDraft = {
  readonly postmarkDate: string;
  readonly postmarkText: string;
  readonly postageKind: PostageKind | '';
  readonly address: Readonly<Record<keyof ReturnAddress, string>>;
};

export const EMPTY_DETAILS: DetailsDraft = {
  postmarkDate: '', postmarkText: '', postageKind: '', address: { name: '', line1: '', line2: '', city: '', state: '', postal_code: '' },
};

// A wholly blank address is none; the server refuses a partial one.
function readReturnAddress(typed: DetailsDraft['address']): ReturnAddress | null {
  if (Object.values(typed).every((value) => value.trim() === '')) return null;
  const name = typed.name.trim();
  const line2 = typed.line2.trim();
  return {
    ...(name === '' ? {} : { name }), line1: typed.line1.trim(), ...(line2 === '' ? {} : { line2 }),
    city: typed.city.trim(), state: typed.state.trim(), postal_code: typed.postal_code.trim(),
  };
}

export function readDetails(draft: DetailsDraft): EnvelopeDetails {
  return {
    postmarkDate: draft.postmarkDate || null,
    postmarkText: draft.postmarkText.trim() || null,
    postageKind: draft.postageKind || null,
    returnAddress: readReturnAddress(draft.address),
  };
}

export function EnvelopeDetailsFields({ draft, onChange }: { readonly draft: DetailsDraft; readonly onChange: (draft: DetailsDraft) => void }) {
  return (
    <div className="grid gap-3">
      <Field label={readCopy('COPY_STAFF_POSTMARK_DATE')}>
        {({ id }) => <TextInput id={id} type="date" value={draft.postmarkDate} onChange={(event) => onChange({ ...draft, postmarkDate: event.target.value })} />}
      </Field>
      <Field label={readCopy('COPY_STAFF_POSTMARK_TEXT')}>
        {({ id }) => <TextInput id={id} value={draft.postmarkText} onChange={(event) => onChange({ ...draft, postmarkText: event.target.value })} />}
      </Field>
      <Field label={readCopy('COPY_STAFF_POSTAGE_KIND')}>
        {({ id }) => (
          <SelectInput id={id} value={draft.postageKind} onChange={(event) => onChange({ ...draft, postageKind: POSTAGE_KINDS.find((kind) => kind === event.target.value) ?? '' })}>
            <option value="">{readCopy('COPY_STAFF_POSTAGE_NONE')}</option>
            {POSTAGE_KINDS.map((kind) => <option key={kind} value={kind}>{readCopy(POSTAGE_COPY[kind])}</option>)}
          </SelectInput>
        )}
      </Field>
      <p className="font-medium">{readCopy('COPY_STAFF_RETURN_ADDRESS')}</p>
      {ADDRESS_FIELDS.map(({ key, label }) => (
        <Field key={key} label={readCopy(label)}>
          {({ id }) => <TextInput id={id} value={draft.address[key]} onChange={(event) => onChange({ ...draft, address: { ...draft.address, [key]: event.target.value } })} />}
        </Field>
      ))}
    </div>
  );
}
