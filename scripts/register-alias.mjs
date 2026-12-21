// Lets Node run the TypeScript scripts with the same @/ imports as src
// (node --import ./scripts/register-alias.mjs).
import { register } from 'node:module';

register('./alias-hooks.mjs', import.meta.url);
