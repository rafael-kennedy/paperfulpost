import { joinClassNames } from '@/ui/class-names';

// A block of code with its label, readable without scripts. No syntax
// colouring: code is shown as typed, in the mono token.
export function CodeBlock({ label, code, className }: { readonly label: string; readonly code: string; readonly className?: string | undefined }) {
  return (
    <figure className={joinClassNames('m-0 overflow-hidden rounded-card border border-ink bg-ink text-paper', className)}>
      <figcaption className="border-b border-ink-soft px-4 py-2 font-mono text-sm text-rule">{label}</figcaption>
      <pre className="m-0 overflow-x-auto px-4 py-4 font-mono text-sm leading-relaxed"><code>{code}</code></pre>
    </figure>
  );
}
