// Under a button whose action may need a step-up: the prompt while one is
// asked for, otherwise the last error.
import { ErrorNotice } from '@/web/error-notice';
import { StepUpPrompt } from '@/web/step-up-prompt';

export function StepUpOutcome({ action }: { action: { steppingUp: boolean; errorCode: string | null; retry: () => void; cancel: () => void } }) {
  return action.steppingUp ? <StepUpPrompt onConfirmed={action.retry} onCancel={action.cancel} /> : <ErrorNotice code={action.errorCode} />;
}
