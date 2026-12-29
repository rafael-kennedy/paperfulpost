// The install and exec commands in a text, and what is wrong with each: a
// registry name that is not ours, or an exec with no pinned version, which
// would fetch whatever the registry holds under that name today.

export type InstallCommand = { readonly command: string; readonly problem: 'foreign_name' | 'unpinned_exec' | null };

const VERBS = /\b(?:npx|pnpm dlx|pnpm add|npm i|npm install|npm add|pip install|uv pip install|uv add|cargo add|cargo install)(?![\w-])/gu;
const EXEC_VERB = /^(?:npx|pnpm dlx)$/u;
// Where a command ends on its line: a closing backtick, another command, a comment.
const COMMAND_END = /[`;|#]|&&/u;
// An MCP client's "args" array, which may span lines.
const MCP_ARGS = /"args"\s*:\s*\[([^\]]*)\]/gu;

function judge(words: readonly string[], isExec: boolean): InstallCommand['problem'] {
  if (words.some((word) => /^paperful(?!post)/u.test(word) || word.startsWith('@paperful/'))) return 'foreign_name';
  const unpinned = words.some((word) => /^paperfulpost(?:-mcp)?(?:$|@(?!\d+\.\d+\.\d+))/u.test(word));
  return isExec && unpinned ? 'unpinned_exec' : null;
}

function readWords(text: string): string[] {
  return text.split(/\s+/u).map((word) => word.replaceAll(/^["'(]+|["'),.:]+$/gu, '')).filter((word) => word !== '');
}

export function findInstallCommands(text: string): InstallCommand[] {
  // A trailing backslash continues the command on the next line.
  const lines = text.replaceAll(/\\\r?\n/gu, ' ').split('\n');
  const typed = lines.flatMap((line) =>
    [...line.matchAll(VERBS)].map((match) => {
      const rest = line.slice(match.index + match[0].length).split(COMMAND_END)[0] ?? '';
      return { command: `${match[0]}${rest}`.trim(), problem: judge(readWords(rest), EXEC_VERB.test(match[0])) };
    }),
  );
  const configured = [...text.matchAll(MCP_ARGS)].map((match) => {
    const words = [...(match[1] ?? '').matchAll(/"([^"]*)"/gu)].map((quoted) => quoted[1] ?? '');
    return { command: `args ${words.join(' ')}`, problem: judge(words, true) };
  });
  return [...typed, ...configured];
}
