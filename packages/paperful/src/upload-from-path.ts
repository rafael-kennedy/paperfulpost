// Node only (import from "paperfulpost/node"): a PDF on disk as an upload
// that is read in chunks as it is sent, and reopened for each retry.
import { createReadStream } from 'node:fs';
import { basename } from 'node:path';
import type { UploadSource } from './upload-input.ts';

export function uploadFromPath(path: string, type = 'application/pdf'): UploadSource {
  return { name: basename(path), type, open: () => createReadStream(path), replayable: true };
}
