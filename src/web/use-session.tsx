// Who is signed in. Every screen is for a signed-in user: the api client
// sends the browser to the sign in page when there is no session, so
// nothing renders until the session answers.
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import { sessionSchema } from '@/auth/auth-shared';
import { readCopy } from '@/copy/copy-shared';
import { authAPI } from '@/web/api-client';
import { ErrorNotice } from '@/web/error-notice';

export type Session = z.infer<typeof sessionSchema>;

const SESSION_QUERY_KEY = ['session'] as const;

export function RequireSignIn({ children }: { children: (session: Session) => ReactNode }) {
  const session = useQuery({ queryKey: SESSION_QUERY_KEY, queryFn: async () => authAPI.get('/session', sessionSchema) });
  if (session.data?.kind === 'ok') return children(session.data.value);
  if (session.data === undefined || session.data.code === 'ERR_NOT_SIGNED_IN') return <p className="p-6">{readCopy('COPY_DASH_LOADING')}</p>;
  return <ErrorNotice code={session.data.code} />;
}
