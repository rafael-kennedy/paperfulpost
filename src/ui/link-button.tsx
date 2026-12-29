import { cva, type VariantProps } from 'class-variance-authority';
import type { AnchorHTMLAttributes } from 'react';
import { joinClassNames } from '@/ui/class-names';

const linkButtonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-[var(--radius-sheet)] border px-5 py-2.5 text-base font-medium no-underline transition-colors',
  {
    variants: {
      tone: {
        primary: 'border-ink bg-ink text-paper hover:bg-ink-soft',
        secondary: 'border-rule-strong bg-paper text-ink hover:bg-paper-deep',
      },
    },
    defaultVariants: { tone: 'primary' },
  },
);

export type LinkButtonProps = AnchorHTMLAttributes<HTMLAnchorElement> & VariantProps<typeof linkButtonVariants> & { readonly href: string };

// A link that looks like a Button, for navigation (a button never navigates).
export function LinkButton({ className, tone, children, ...props }: LinkButtonProps) {
  return <a className={joinClassNames(linkButtonVariants({ tone }), className)} {...props}>{children}</a>;
}
