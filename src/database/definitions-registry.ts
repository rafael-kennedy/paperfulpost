// Canonical SQL definitions, applied in this order after every migration
// run. Policies first need the identity helpers; feature functions and
// triggers then need app_audit. The dev intake's grants and policies come
// last, since they name the other features' tables and functions.
export const DEFINITION_FILES = [
  'src/database/identity-helpers.sql',
  'src/database/base-policies.sql',
  'src/database/account-policies.sql',
  'src/accounts/accounts-functions.sql',
  'src/requests/requests-functions.sql',
  'src/signer/signer-functions.sql',
  'src/webhooks/webhooks-functions.sql',
  'src/custody/custody-functions.sql',
  'src/intake/intake-functions.sql',
] as const;
