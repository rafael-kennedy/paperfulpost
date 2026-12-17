import { joinClassNames } from '@/ui/class-names';

export type CodeSample = { readonly label: string; readonly code: string };

function Lines({ code }: { readonly code: string }) {
  return (
    <pre className="code-lines m-0 overflow-x-auto py-4 pr-4 font-mono text-sm leading-relaxed" tabIndex={0}>
      <code>{code.split('\n').map((line, index) => <span key={index} className="code-line">{line}{'\n'}</span>)}</code>
    </pre>
  );
}

// Code in an editor-style panel: a tab bar and numbered lines, readable
// without scripts. Several samples become tabs that switch with CSS alone
// (radio inputs), so the page still runs no script. `name` must be unique
// on the page. No syntax colouring: code is shown as typed.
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
          <Lines code={sample.code} />
        </figure>
      ))}
    </div>
  );
}
