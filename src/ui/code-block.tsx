import type { ElementContent, RootContent } from 'hast';
import { createLowlight } from 'lowlight';
import bash from 'highlight.js/lib/languages/bash';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import typescript from 'highlight.js/lib/languages/typescript';
import type { ReactNode } from 'react';
import { joinClassNames } from '@/ui/class-names';

export type CodeLanguage = 'bash' | 'ts' | 'python' | 'json' | 'markdown';

export type CodeSample = { readonly label: string; readonly language: CodeLanguage; readonly code: string };

// Highlighting runs where the page renders (at build time for the static
// site), as class names the stylesheet colours, so the browser runs no
// script and the CSP needs no inline styles.
const lowlight = createLowlight({ bash, json, markdown, python, typescript });
const GRAMMAR: Readonly<Record<CodeLanguage, string>> = { bash: 'bash', ts: 'typescript', python: 'python', json: 'json', markdown: 'markdown' };

// Highlighted code is only text and <span class> elements.
function renderNode(node: RootContent | ElementContent, key: number): ReactNode {
  if (node.type === 'text') return node.value;
  if (node.type !== 'element') return null;
  const className = node.properties['className'];
  return <span key={key} className={Array.isArray(className) ? className.join(' ') : undefined}>{node.children.map(renderNode)}</span>;
}

function Highlighted({ sample }: { readonly sample: CodeSample }) {
  return <>{lowlight.highlight(GRAMMAR[sample.language], sample.code).children.map(renderNode)}</>;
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
