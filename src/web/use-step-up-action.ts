// A write that may need a fresh password or authenticator check first:
// steppingUp shows the prompt, and confirming it runs the write again with
// the same input.
import { useState } from 'react';
import type { APICall } from '@/web/api-client';
import { isStepUpRequired } from '@/web/step-up-code';
import { useAction } from '@/web/use-action';

export function useStepUpAction<Input, T>(call: (input: Input) => Promise<APICall<T>>, onDone: (value: T) => void) {
  const action = useAction(call);
  const [pending, setPending] = useState<{ readonly input: Input } | null>(null);
  const run = async (input: Input): Promise<void> => {
    setPending(null);
    const answer = await action.run(input);
    if (answer.kind === 'ok') onDone(answer.value);
    else if (isStepUpRequired(answer.code)) setPending({ input });
  };
  return {
    busy: action.busy,
    errorCode: action.errorCode,
    steppingUp: pending !== null,
    run: (input: Input) => void run(input),
    retry: () => {
      if (pending !== null) void run(pending.input);
    },
    cancel: () => setPending(null),
  };
}
