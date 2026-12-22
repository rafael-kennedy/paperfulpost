// One staff call at a time, with its busy flag and its error code, and one
// read that a screen can repeat after a change.
import { useCallback, useEffect, useState } from 'react';
import type { z } from 'zod';
import { staffAPI, type StaffAnswer } from '@/web/staff-api';

export function useStaffAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async <T>(call: () => Promise<StaffAnswer<T>>, onDone: (value: T) => void) => {
    setBusy(true);
    const answer = await call();
    setBusy(false);
    setError(answer.kind === 'ok' ? null : answer.code);
    if (answer.kind === 'ok') onDone(answer.value);
  };
  return { busy, error, run };
}

// The schema must be a module constant, so the read runs once per path.
export function useStaffRead<T>(path: string, schema: z.ZodType<T>) {
  const [answer, setAnswer] = useState<StaffAnswer<T> | null>(null);
  const reload = useCallback(async () => setAnswer(await staffAPI.get(path, schema)), [path, schema]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { answer, reload };
}
