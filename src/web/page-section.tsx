import type { ReactNode } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';

export function PageSection({ title, children }: { title: CopyKey; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl">{readCopy(title)}</h2>
      {children}
    </section>
  );
}
