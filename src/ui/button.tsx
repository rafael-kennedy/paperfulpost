import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { joinClassNames } from '@/ui/class-names';

const buttonVariants = cva(
  'inline-flex self-start justify-self-start items-center justify-center gap-2 rounded-[var(--radius-sheet)] border px-4 py-2 text-base font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60',
  {
    variants: {
      tone: {
        primary: 'border-ink bg-ink text-paper hover:bg-ink-soft',
        secondary: 'border-rule-strong bg-paper text-ink hover:bg-paper-deep',
        danger: 'border-ink-red bg-paper text-ink-red hover:bg-paper-deep',
        quiet: 'border-transparent bg-transparent text-ink-blue underline underline-offset-4 hover:text-ink px-0',
      },
      size: { normal: '', small: 'px-3 py-1 text-sm' },
    },
    compoundVariants: [{ tone: 'quiet', className: 'px-0' }],
    defaultVariants: { tone: 'primary', size: 'normal' },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants> & { readonly busy?: boolean };

export function Button({ className, tone, size, busy = false, disabled, type = 'button', children, ...props }: ButtonProps) {
  return (
    <button type={type} className={joinClassNames(buttonVariants({ tone, size }), className)} disabled={disabled === true || busy} aria-busy={busy} {...props}>
      {children}
    </button>
  );
}
