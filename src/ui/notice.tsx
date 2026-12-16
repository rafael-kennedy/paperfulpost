import type { ReactNode } from 'react';
import { joinClassNames } from '@/ui/class-names';

export type NoticeTone = 'plain' | 'success' | 'danger';

const TONES: Record<NoticeTone, string> = {
  plain: 'border-rule-strong text-ink',
  success: 'border-ink-green text-ink-green',
  danger: 'border-ink-red text-ink-red',
};

// A note pinned to the page. Danger notices are announced immediately.
export function Notice({ tone = 'plain', title, children }: { tone?: NoticeTone; title?: ReactNode; children?: ReactNode }) {
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={joinClassNames('border-l-2 bg-paper-deep px-4 py-3', TONES[tone])}>
      {title === undefined ? null : <p className="font-semibold">{title}</p>}
      {children === undefined ? null : <div className="text-ink">{children}</div>}
    </div>
  );
}
