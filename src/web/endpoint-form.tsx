// A webhook endpoint's URL and the events it takes, for adding one and for
// changing one.
import { useState, type SyntheticEvent } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { EVENT_TYPES } from '@/events/events-shared';
import { Button } from '@/ui/button';
import { CheckboxField, Field, TextInput } from '@/ui/form-controls';

// ["*"] is every event type.
const ALL_EVENTS = '*';

export type EndpointInput = { readonly url: string; readonly enabled_events: string[] };

export function EndpointForm({ initial, submitLabel, busy, onSubmit }: {
  initial: EndpointInput;
  submitLabel: CopyKey;
  busy: boolean;
  onSubmit: (input: EndpointInput) => void;
}) {
  const [url, setURL] = useState(initial.url);
  const [events, setEvents] = useState<readonly string[]>(initial.enabled_events);
  const all = events.includes(ALL_EVENTS);
  const toggle = (type: string, checked: boolean) => setEvents(checked ? [...events, type] : events.filter((entry) => entry !== type));
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    onSubmit({ url, enabled_events: [...events] });
  };
  return (
    <form className="flex max-w-xl flex-col gap-3" onSubmit={submit}>
      <Field label={readCopy('COPY_DASH_WEBHOOKS_URL')}>
        {({ id }) => <TextInput id={id} type="url" required maxLength={2048} placeholder="https://" value={url} onChange={(event) => setURL(event.target.value)} />}
      </Field>
      <fieldset className="flex flex-col gap-1">
        <legend className="font-medium">{readCopy('COPY_DASH_WEBHOOKS_EVENTS')}</legend>
        <CheckboxField label={readCopy('COPY_DASH_WEBHOOKS_ALL_EVENTS')} checked={all} onChange={(checked) => setEvents(checked ? [ALL_EVENTS] : [])} />
        {all ? null : EVENT_TYPES.map((type) => (
          <CheckboxField key={type} label={<code>{type}</code>} checked={events.includes(type)} onChange={(checked) => toggle(type, checked)} />
        ))}
      </fieldset>
      <Button type="submit" busy={busy} disabled={events.length === 0}>{readCopy(submitLabel)}</Button>
    </form>
  );
}
