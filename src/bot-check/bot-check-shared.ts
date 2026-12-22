// The tokens the local and test bot check understands, in place of a
// Turnstile token. The auth pages send the pass token when the Worker
// reports no Turnstile site key, which happens only locally.
export const LOCAL_BOT_PASS_TOKEN = 'local-pass';
export const LOCAL_BOT_FAIL_TOKEN = 'local-fail';
