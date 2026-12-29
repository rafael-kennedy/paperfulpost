// The loading and error states of one read, then its value.
import type { ReactNode } from 'react';
import { readCopy } from '@/copy/copy-shared';
import type { APICall } from '@/web/api-client';
import { ErrorNotice } from '@/web/error-notice';

export function QueryResult<T>({ answer, children }: { answer: APICall<T> | undefined; children: (value: T) => ReactNode }) {
  if (answer === undefined) return <p>{readCopy('COPY_DASH_LOADING')}</p>;
  if (answer.kind === 'error') return <ErrorNotice code={answer.code} />;
  return children(answer.value);
}
