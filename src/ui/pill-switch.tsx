import { joinClassNames } from '@/ui/class-names';

export type PillOption<Value extends string> = { readonly value: Value; readonly label: string };

// A choice between a few options, the chosen one in the logo's green pill.
export function PillSwitch<Value extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly PillOption<Value>[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex gap-1 rounded-full border border-rule-strong p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={joinClassNames('rounded-full px-3 py-1 text-sm font-medium', option.value === value ? 'bg-brand-green text-ink' : 'text-ink-soft hover:bg-paper-deep')}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
