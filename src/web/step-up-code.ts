// Whether an error asks for a fresh password or authenticator check: the
// dashboard API and the auth Worker spell it differently.
export function isStepUpRequired(code: string | null): boolean {
  return code === 'step_up_required' || code === 'ERR_STEP_UP_REQUIRED';
}
