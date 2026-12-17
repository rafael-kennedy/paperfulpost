// The MCP tools' file_path (verify-33, V33-2). A model chooses the path,
// and text it has read can steer that choice, so the server reads only a
// regular file inside one directory (PAPERFUL_MCP_FILES_DIR, by default the
// directory the server starts in), at most 100 MB, that starts with %PDF-.
// The path is resolved with realpath first, so a symlink that points out
// of the directory is refused, and the file is opened without following a
// link and checked on the open handle, which is the one the upload reads.
import { constants } from 'node:fs';
import { open, realpath, type FileHandle } from 'node:fs/promises';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import type { uploadFromPath } from 'paperful/node';

export const MAX_PDF_BYTES = 100 * 1024 * 1024;

type UploadSource = ReturnType<typeof uploadFromPath>;

export type ConfinedPDF = { readonly file: UploadSource; readonly close: () => Promise<void> };

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

async function resolveInside(root: string, requested: string): Promise<string | { readonly refusal: string }> {
  let rootReal: string;
  try {
    rootReal = await realpath(root);
  } catch {
    return { refusal: `The files directory ${root} does not exist. Set PAPERFUL_MCP_FILES_DIR to a directory.` };
  }
  let real: string;
  try {
    real = await realpath(resolve(rootReal, requested));
  } catch (error) {
    return { refusal: hasCode(error, 'ENOENT') ? `No file at ${requested}.` : `${requested} cannot be read.` };
  }
  const inside = relative(rootReal, real);
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    return { refusal: `file_path must name a file inside ${rootReal} (PAPERFUL_MCP_FILES_DIR). ${requested} is outside it.` };
  }
  return real;
}

async function checkOpenedFile(pdfHandle: FileHandle, requested: string): Promise<{ readonly size: number } | { readonly refusal: string }> {
  const stats = await pdfHandle.stat();
  if (!stats.isFile()) return { refusal: `${requested} is not a regular file.` };
  if (stats.size > MAX_PDF_BYTES) return { refusal: `${requested} is larger than 100 MB.` };
  const head = new Uint8Array(5);
  const { bytesRead } = await pdfHandle.read(head, 0, 5, 0);
  if (bytesRead < 5 || new TextDecoder().decode(head) !== '%PDF-') return { refusal: `${requested} is not a PDF (it does not start with %PDF-).` };
  return { size: stats.size };
}

// A refusal is a sentence for the model; nothing has been sent.
export async function openConfinedPDF(root: string, requested: string): Promise<ConfinedPDF | string> {
  const real = await resolveInside(root, requested);
  if (typeof real !== 'string') return real.refusal;
  let pdfHandle: FileHandle;
  try {
    // O_NONBLOCK: opening a FIFO with no writer returns at once (and is
    // then refused as not a regular file) instead of hanging.
    pdfHandle = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return `${requested} cannot be opened.`;
  }
  const checked = await checkOpenedFile(pdfHandle, requested);
  if ('refusal' in checked) {
    await pdfHandle.close();
    return checked.refusal;
  }
  // The size read at the check bounds every read, so a file that grows
  // after it cannot send more.
  const end = Math.max(checked.size - 1, 0);
  return {
    file: { name: basename(real), type: 'application/pdf', open: () => pdfHandle.createReadStream({ start: 0, end, autoClose: false }), replayable: true },
    close: async () => pdfHandle.close(),
  };
}
