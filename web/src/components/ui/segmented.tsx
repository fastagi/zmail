/**
 * @component Segmented
 * @category UI
 * @status Stable
 * @description A row of joined buttons of which one is pressed, looking like TabsList.
 * @usage Use to switch what one area shows without tab panels, such as the language of a sample.
 * @example
 * <Segmented label="Language" options={[{ value: 'curl', label: 'cURL' }]} value={value} onChange={setValue} />
 */
import type { ReactNode } from 'react';

import { cn } from '@/utils';

export function Segmented<Value extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  /** The group's accessible name. */
  label: string;
  options: readonly { value: Value; label: ReactNode }[];
  value: Value;
  onChange: (value: Value) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} data-slot="segmented" className={cn('segmented h-8', className)}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className="segmented-item focus-ring focus-inset"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
