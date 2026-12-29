// Form controls, from OnlyHuman's src/ui/form-controls.tsx: the text input
// and labelled field as they are there, the checkbox field for the auth
// pages' legal documents, and the file field taking several files for the
// dev intake. Only what this repo uses is copied.
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { useId } from 'react';
import { joinClassNames } from '@/ui/class-names';

const CONTROL =
  'w-full rounded-[var(--radius-sheet)] border border-rule-strong bg-paper px-3 py-2 text-base text-ink placeholder:text-ink-faint aria-[invalid=true]:border-ink-red';

export function TextInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={joinClassNames(CONTROL, className)} {...props} />;
}

export type FieldProps = {
  readonly label: ReactNode;
  readonly hint?: ReactNode;
  readonly error?: ReactNode;
  readonly children: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
};

export function SelectInput({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={joinClassNames(CONTROL, className)} {...props} />;
}

// A labelled control with its hint and error wired for screen readers.
export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const hintID = hint === undefined ? undefined : `${id}-hint`;
  const errorID = error === undefined || error === null ? undefined : `${id}-error`;
  const describedBy = [hintID, errorID].filter((value) => value !== undefined).join(' ') || undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">{label}</label>
      {hint === undefined ? null : <p id={hintID} className="text-sm text-ink-soft">{hint}</p>}
      {children({ id, describedBy, invalid: errorID !== undefined })}
      {errorID === undefined ? null : <p id={errorID} className="text-sm text-ink-red">{error}</p>}
    </div>
  );
}

export function CheckboxField({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <input id={id} type="checkbox" className="mt-1 size-4 accent-ink" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

export function FilesField({ label, accept, disabled = false, onChoose }: { label: ReactNode; accept: string; disabled?: boolean; onChoose: (files: File[]) => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-medium">{label}</span>
      <input type="file" multiple accept={accept} disabled={disabled} onChange={(event) => onChoose(Array.from(event.target.files ?? []))} />
    </label>
  );
}
