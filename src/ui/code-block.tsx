import { createHighlighterCoreSync, type ThemedToken } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import json from 'shiki/langs/json.mjs';
import markdown from 'shiki/langs/markdown.mjs';
import python from 'shiki/langs/python.mjs';
import shellscript from 'shiki/langs/shellscript.mjs';
import typescript from 'shiki/langs/typescript.mjs';
import { joinClassNames } from '@/ui/class-names';

export type CodeLanguage = 'bash' | 'ts' | 'python' | 'json' | 'markdown';

export type CodeSample = { readonly label: string; readonly language: CodeLanguage; readonly code: string };

// Highlighting runs where the page renders (at build time for the static
// site) with the TextMate grammars VS Code uses, so variables, properties,
// functions and types each get their own colour. The theme below assigns
// marker colours, not real ones: each marker maps to a class that the
// stylesheet colours from the ide tokens, so the browser runs no script
// and the CSP needs no inline styles.
const ROLES = ['keyword', 'function', 'string', 'value', 'variable', 'property', 'type', 'comment'] as const;
type CodeRole = (typeof ROLES)[number];
const MARKER: Readonly<Record<CodeRole, string>> = {
  keyword: '#000001', function: '#000002', string: '#000003', value: '#000004',
  variable: '#000005', property: '#000006', type: '#000007', comment: '#000008',
};
const ROLE_OF_MARKER = new Map<string, CodeRole>(ROLES.map((role) => [MARKER[role], role]));
const SCOPES: Readonly<Record<CodeRole, readonly string[]>> = {
  keyword: ['keyword', 'storage', 'constant.language', 'variable.language'],
  function: ['entity.name.function', 'support.function', 'meta.function-call entity.name.function'],
  string: ['string', 'markup.inline.raw'],
  value: ['constant.numeric', 'constant.other', 'support.constant', 'constant.character'],
  variable: ['variable', 'variable.other.readwrite', 'variable.other.constant', 'variable.parameter', 'meta.definition.variable', 'support.variable'],
  property: ['variable.other.property', 'variable.other.object.property', 'meta.object-literal.key', 'support.type.property-name', 'entity.other.attribute-name', 'meta.object.member'],
  type: ['entity.name.type', 'support.type', 'support.class', 'entity.name.class', 'markup.heading', 'entity.name.section'],
  comment: ['comment', 'punctuation.definition.comment'],
};

const highlighter = createHighlighterCoreSync({
  engine: createJavaScriptRegexEngine(),
  langs: [json, markdown, python, shellscript, typescript],
  themes: [{
    name: 'paperful-markers',
    type: 'dark',
    colors: { 'editor.foreground': '#000000', 'editor.background': '#000000' },
    tokenColors: ROLES.map((role) => ({ scope: [...SCOPES[role]], settings: { foreground: MARKER[role] } })),
  }],
});
const GRAMMAR: Readonly<Record<CodeLanguage, string>> = { bash: 'shellscript', ts: 'typescript', python: 'python', json: 'json', markdown: 'markdown' };

function Token({ token }: { readonly token: ThemedToken }) {
  const role = ROLE_OF_MARKER.get((token.color ?? '').toLowerCase());
  return role === undefined ? <>{token.content}</> : <span className={`tok-${role}`}>{token.content}</span>;
}

function Highlighted({ sample }: { readonly sample: CodeSample }) {
  const lines = highlighter.codeToTokensBase(sample.code, { lang: GRAMMAR[sample.language], theme: 'paperful-markers' });
  return <>{lines.map((line, row) => <span key={row}>{line.map((token, column) => <Token key={column} token={token} />)}{row < lines.length - 1 ? '\n' : null}</span>)}</>;
}

function Lines({ sample }: { readonly sample: CodeSample }) {
  const count = sample.code.split('\n').length;
  return (
    <div className="code-lines flex overflow-x-auto py-4 font-mono text-sm leading-relaxed" tabIndex={0}>
      <span className="code-gutter" aria-hidden="true">{Array.from({ length: count }, (_, index) => `${String(index + 1)}\n`).join('')}</span>
      <pre className="m-0 pr-4"><code>{<Highlighted sample={sample} />}</code></pre>
    </div>
  );
}

// Code in an editor-style panel: a tab bar, numbered lines and syntax
// colours, readable without scripts. Several samples become tabs that
// switch with CSS alone (radio inputs). `name` must be unique on the page.
export function CodeBlock({ samples, name, className }: { readonly samples: readonly CodeSample[]; readonly name: string; readonly className?: string | undefined }) {
  return (
    <div className={joinClassNames('code-panel m-0 overflow-hidden rounded-card bg-ide text-ide-text', className)}>
      {samples.map((sample, index) => (
        <input key={`input-${sample.label}`} className="code-tab-input" type="radio" name={name} id={`${name}-${String(index)}`} defaultChecked={index === 0} aria-label={sample.label} />
      ))}
      <div className="code-tabs flex overflow-x-auto bg-ide-bar font-mono text-sm" aria-hidden="true">
        {samples.map((sample, index) => <label key={sample.label} htmlFor={`${name}-${String(index)}`} className="code-tab">{sample.label}</label>)}
      </div>
      {samples.map((sample) => (
        <figure key={sample.label} className="code-pane m-0">
          <figcaption className="sr-only">{sample.label}</figcaption>
          <Lines sample={sample} />
        </figure>
      ))}
    </div>
  );
}
