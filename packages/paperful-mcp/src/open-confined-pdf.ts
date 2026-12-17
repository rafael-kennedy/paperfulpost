// The MCP tools' file_path (verify-33, V33-2; verify-34, V34-1 and V34-2).
// A model chooses the path, and text it has read can steer that choice, so
// the server reads only a regular file inside one directory
// (PAPERFUL_MCP_FILES_DIR), at most 100 MB, that starts with %PDF-. There
// is no default directory: desktop clients start servers in / or the home
// directory, so with the variable unset file_path is refused, and a files
// directory that is a filesystem root, the home directory or one of its
// parents is refused too.
//
// The path is resolved with realpath, so a symlink that points out of the
// directory is refused, and the file is opened without following a last
// link. A process that can write inside the directory could still swap a
// folder for a link between the two calls, so on Linux the opened handle's
// /proc/self/fd path must be inside the directory; elsewhere file_path
// must name a file directly in it (checkHandleInside). A file with a
// second hard link is refused, since the other name can be outside. The
// checks run on the handle the upload reads, and only the size read at the
// check is sent. The directory and its parents must still not be writable
// by processes you do not trust.
import { constants } from 'node:fs';
import { lstat, open, readlink, realpath, type FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path';
import type { uploadFromPath } from 'paperful/node';

export const MAX_PDF_BYTES = 100 * 1024 * 1024;

const FILES_DIRECTORY_UNSET = 'file_path is off: PAPERFUL_MCP_FILES_DIR is not set. Set it to a directory that holds only the PDFs this server may send, then restart the server. file (a file_ ID or https URL) and page_count still work.';

type UploadSource = ReturnType<typeof uploadFromPath>;

export type ConfinedPDF = { readonly file: UploadSource; readonly close: () => Promise<void> };

type Refusal = { readonly refusal: string };

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

function isInside(rootReal: string, candidate: string): boolean {
  const inside = relative(rootReal, candidate);
  return !(inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside));
}

async function readHomeReal(): Promise<string | null> {
  try {
    return await realpath(homedir());
  } catch {
    return null;
  }
}

// A filesystem root, the home directory or a folder that holds it would
// let file_path reach every PDF the user has.
async function checkRoot(root: string): Promise<string | Refusal> {
  let rootReal: string;
  try {
    rootReal = await realpath(root);
  } catch {
    return { refusal: `The files directory ${root} does not exist. Set PAPERFUL_MCP_FILES_DIR to a directory.` };
  }
  const homeReal = await readHomeReal();
  const holdsHome = homeReal !== null && (homeReal === rootReal || isInside(rootReal, homeReal));
  if (parse(rootReal).root === rootReal || holdsHome) {
    return { refusal: `file_path is off: PAPERFUL_MCP_FILES_DIR is ${root}, which is a filesystem root, the home directory or a folder that holds it. Set it to a directory that holds only the PDFs this server may send.` };
  }
  return rootReal;
}

async function resolveInside(rootReal: string, requested: string): Promise<string | Refusal> {
  let real: string;
  try {
    real = await realpath(resolve(rootReal, requested));
  } catch (error) {
    return { refusal: hasCode(error, 'ENOENT') ? `No file at ${requested}.` : `${requested} cannot be read.` };
  }
  if (!isInside(rootReal, real)) return { refusal: outsideRefusal(rootReal, requested) };
  return real;
}

function outsideRefusal(rootReal: string, requested: string): string {
  return `file_path must name a file inside ${rootReal} (PAPERFUL_MCP_FILES_DIR). ${requested} is outside it.`;
}

// Where the open handle is, not where the name pointed a moment before.
// Linux names the handle's file in /proc/self/fd. Elsewhere Node has no
// such name and no openat, and any check by path can be raced the same
// way the open was, so file_path must name a file directly in the
// directory (checked before the open): its only folder is the directory
// itself, which a writer inside it cannot swap, and O_NOFOLLOW covers the
// last name. The device and inode must then match that name's own entry.
async function checkHandleInside(pdfHandle: FileHandle, paths: { readonly rootReal: string; readonly real: string; readonly requested: string }): Promise<Refusal | null> {
  const outside = { refusal: outsideRefusal(paths.rootReal, paths.requested) };
  if (process.platform === 'linux') {
    const opened = await readlink(`/proc/self/fd/${String(pdfHandle.fd)}`);
    return isInside(paths.rootReal, opened) ? null : outside;
  }
  const [named, held] = await Promise.all([lstat(paths.real), pdfHandle.stat()]);
  return named.dev === held.dev && named.ino === held.ino ? null : outside;
}

function checkDirectChild(paths: { readonly rootReal: string; readonly real: string; readonly requested: string }): Refusal | null {
  if (process.platform === 'linux' || dirname(paths.real) === paths.rootReal) return null;
  return { refusal: `On this system file_path must name a file directly in ${paths.rootReal} (PAPERFUL_MCP_FILES_DIR), not in a folder inside it. Move ${paths.requested} up.` };
}

async function checkOpenedFile(pdfHandle: FileHandle, requested: string): Promise<{ readonly size: number } | Refusal> {
  const stats = await pdfHandle.stat();
  if (!stats.isFile()) return { refusal: `${requested} is not a regular file.` };
  if (stats.nlink > 1) return { refusal: `${requested} has more than one hard link, and another one can be outside the files directory. Copy the file instead.` };
  if (stats.size > MAX_PDF_BYTES) return { refusal: `${requested} is larger than 100 MB.` };
  const head = new Uint8Array(5);
  const { bytesRead } = await pdfHandle.read(head, 0, 5, 0);
  if (bytesRead < 5 || new TextDecoder().decode(head) !== '%PDF-') return { refusal: `${requested} is not a PDF (it does not start with %PDF-).` };
  return { size: stats.size };
}

async function checkHandle(pdfHandle: FileHandle, paths: { readonly rootReal: string; readonly real: string; readonly requested: string }): Promise<{ readonly size: number } | Refusal> {
  const placed = await checkHandleInside(pdfHandle, paths);
  return placed ?? checkOpenedFile(pdfHandle, paths.requested);
}

// A refusal is a sentence for the model; nothing has been sent.
export async function openConfinedPDF(root: string | undefined, requested: string): Promise<ConfinedPDF | string> {
  if (root === undefined || root === '') return FILES_DIRECTORY_UNSET;
  const rootReal = await checkRoot(root);
  if (typeof rootReal !== 'string') return rootReal.refusal;
  const real = await resolveInside(rootReal, requested);
  if (typeof real !== 'string') return real.refusal;
  const paths = { rootReal, real, requested };
  const nested = checkDirectChild(paths);
  if (nested !== null) return nested.refusal;
  let pdfHandle: FileHandle;
  try {
    // O_NONBLOCK: opening a FIFO with no writer returns at once (and is
    // then refused as not a regular file) instead of hanging.
    pdfHandle = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return `${requested} cannot be opened.`;
  }
  const checked = await checkHandle(pdfHandle, paths).catch(() => ({ refusal: `${requested} cannot be read.` }));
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
