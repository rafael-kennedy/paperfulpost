// One write at a time, keeping the error code of the last one.
import { useState } from 'react';
import type { APICall } from '@/web/api-client';

export function useAction<Input, T>(call: (input: Input) => Promise<APICall<T>>) {
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const run = async (input: Input): Promise<APICall<T>> => {
    setBusy(true);
    setErrorCode(null);
    const answer = await call(input);
    setErrorCode(answer.kind === 'error' ? answer.code : null);
    setBusy(false);
    return answer;
  };
  return { busy, errorCode, run };
}
