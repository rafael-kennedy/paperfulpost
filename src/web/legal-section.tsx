// The legal documents in effect, and accepting the ones not yet accepted
// (all at once).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { legalDocumentListSchema, type LegalDocumentList } from '@/legal/legal-shared';
import { Button } from '@/ui/button';
import { CheckboxField } from '@/ui/form-controls';
import { dashboardAPI } from '@/web/api-client';
import { ErrorNotice } from '@/web/error-notice';
import { QueryResult } from '@/web/query-result';
import { useAction } from '@/web/use-action';
import { GO_LIVE_QUERY_KEY } from '@/web/use-go-live';

const QUERY_KEY = ['legal_documents'] as const;

type LegalDocument = LegalDocumentList['data'][number];

const KIND_COPY: Record<LegalDocument['kind'], CopyKey> = {
  terms: 'COPY_DASH_LEGAL_TERMS', dpa: 'COPY_DASH_LEGAL_DPA', aup: 'COPY_DASH_LEGAL_AUP',
};

function Documents({ documents }: { documents: readonly LegalDocument[] }) {
  const queryClient = useQueryClient();
  const [agreed, setAgreed] = useState(false);
  const accept = useAction(async (ids: string[]) => dashboardAPI.post({ mode: 'test', path: '/legal_acceptances', body: { documents: ids } }, legalDocumentListSchema));
  const open = documents.filter((document) => !document.accepted).map((document) => document.id);
  const submit = async () => {
    const answer = await accept.run(open);
    if (answer.kind === 'error') return;
    await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    await queryClient.invalidateQueries({ queryKey: GO_LIVE_QUERY_KEY });
  };
  if (documents.length === 0) return <p className="text-ink-soft">{readCopy('COPY_DASH_LEGAL_NONE')}</p>;
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-1">
        {documents.map((document) => (
          <li key={document.id}>
            <a href={document.url} target="_blank" rel="noreferrer">{readCopy(KIND_COPY[document.kind])}</a>
            <span className="text-ink-soft">{` (${document.version}, ${readCopy(document.accepted ? 'COPY_DASH_LEGAL_ACCEPTED' : 'COPY_DASH_LEGAL_NOT_ACCEPTED')})`}</span>
          </li>
        ))}
      </ul>
      {open.length === 0 ? null : (
        <>
          <CheckboxField label={readCopy('COPY_DASH_LEGAL_AGREE')} checked={agreed} onChange={setAgreed} />
          <Button busy={accept.busy} disabled={!agreed} onClick={() => void submit()}>{readCopy('COPY_DASH_LEGAL_ACCEPT')}</Button>
        </>
      )}
      <ErrorNotice code={accept.errorCode} />
    </div>
  );
}

export function LegalSection() {
  const documents = useQuery({ queryKey: QUERY_KEY, queryFn: async () => dashboardAPI.get({ mode: 'test', path: '/legal_documents' }, legalDocumentListSchema) });
  return <QueryResult answer={documents.data}>{(value) => <Documents documents={value.data} />}</QueryResult>;
}
