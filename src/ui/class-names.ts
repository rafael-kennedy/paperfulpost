import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

// shadcn's class joiner: later Tailwind classes win over earlier ones.
export function joinClassNames(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
