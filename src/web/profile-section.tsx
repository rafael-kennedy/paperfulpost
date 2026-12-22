// The business profile, the go-live checklist's second item. The website
// and support contact rules are the server's; a refused save says so.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SyntheticEvent } from 'react';
import { accountProfileViewSchema, type AccountProfileView } from '@/accounts/accounts-shared';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { Notice } from '@/ui/notice';
import { dashboardAPI } from '@/web/api-client';
import { ErrorNotice } from '@/web/error-notice';
import { QueryResult } from '@/web/query-result';
import { useAction } from '@/web/use-action';
import { GO_LIVE_QUERY_KEY } from '@/web/use-go-live';

const QUERY_KEY = ['account_profile'] as const;

type Draft = { name: string; website: string; support_contact: string; use_case: string };

const FIELDS: readonly { readonly name: keyof Draft; readonly label: CopyKey; readonly hint?: CopyKey; readonly maxLength: number }[] = [
  { name: 'name', label: 'COPY_DASH_PROFILE_NAME', maxLength: 200 },
  { name: 'website', label: 'COPY_DASH_PROFILE_WEBSITE', hint: 'COPY_DASH_PROFILE_WEBSITE_HINT', maxLength: 2048 },
  { name: 'support_contact', label: 'COPY_DASH_PROFILE_SUPPORT', hint: 'COPY_DASH_PROFILE_SUPPORT_HINT', maxLength: 320 },
  { name: 'use_case', label: 'COPY_DASH_PROFILE_USE_CASE', maxLength: 500 },
];

function ProfileForm({ profile }: { profile: AccountProfileView }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>({
    name: profile.name, website: profile.website ?? '', support_contact: profile.support_contact ?? '', use_case: profile.use_case ?? '',
  });
  const [saved, setSaved] = useState(false);
  const save = useAction(async (body: Draft) => dashboardAPI.post({ mode: 'test', path: '/account_profile', body }, accountProfileViewSchema));
  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setSaved(false);
    const answer = await save.run(draft);
    if (answer.kind === 'error') return;
    setSaved(true);
    await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    await queryClient.invalidateQueries({ queryKey: GO_LIVE_QUERY_KEY });
  };
  return (
    <form className="flex max-w-lg flex-col gap-3" onSubmit={(event) => void submit(event)}>
      {FIELDS.map((field) => (
        <Field key={field.name} label={readCopy(field.label)} {...(field.hint === undefined ? {} : { hint: readCopy(field.hint) })}>
          {({ id, describedBy }) => (
            <TextInput
              id={id} aria-describedby={describedBy} required maxLength={field.maxLength} value={draft[field.name]}
              onChange={(event) => setDraft({ ...draft, [field.name]: event.target.value })}
            />
          )}
        </Field>
      ))}
      <Button type="submit" busy={save.busy}>{readCopy('COPY_DASH_SAVE')}</Button>
      {saved ? <Notice tone="success" title={readCopy('COPY_DASH_SAVED')} /> : null}
      <ErrorNotice code={save.errorCode} />
    </form>
  );
}

export function ProfileSection() {
  const profile = useQuery({ queryKey: QUERY_KEY, queryFn: async () => dashboardAPI.get({ mode: 'test', path: '/account_profile' }, accountProfileViewSchema) });
  return <QueryResult answer={profile.data}>{(value) => <ProfileForm profile={value} />}</QueryResult>;
}
