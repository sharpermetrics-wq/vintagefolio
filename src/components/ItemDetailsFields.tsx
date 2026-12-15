'use client';

import { PREDEFINED_AESTHETICS } from '@/lib/types';
import { cn } from '@/lib/utils';

export interface ItemFormValues {
  itemNumber: string;
  title: string;
  askingPrice: string;
  aesthetic: string;
  dateListed: string;
  description: string;
  purchasePrice: string;
  storageLocation: string;
  conditionNotes: string;
}

interface FieldsProps {
  values: ItemFormValues;
  onChange: (patch: Partial<ItemFormValues>) => void;
  /** Workspace currency label ("CAD" / "USD"); defaults to USD. */
  currency?: string;
}

/** Paid / Location / Condition notes row (shared by the Single and Batch tabs). */
export function PurchaseFields({ values, onChange, currency = 'USD' }: FieldsProps) {
  return (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-line">
            <label className="block">
              <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                Paid ({currency})
              </span>
              <input
                type="number"
                step="0.01"
                inputMode="decimal"
                value={values.purchasePrice}
                onChange={(e) => onChange({ purchasePrice: e.target.value })}
                placeholder="0.00"
                className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px] text-ink tabular-nums"
              />
            </label>

            <label className="block">
              <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                Location
              </span>
              <input
                type="text"
                value={values.storageLocation}
                onChange={(e) => onChange({ storageLocation: e.target.value })}
                placeholder="Bin B3..."
                className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px] text-ink"
              />
            </label>

            <label className="block">
              <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                Condition notes
              </span>
              <input
                type="text"
                value={values.conditionNotes}
                onChange={(e) => onChange({ conditionNotes: e.target.value })}
                placeholder="Flea bites, hairline..."
                className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px] text-ink"
              />
            </label>
          </div>
  );
}

interface DetailsProps extends FieldsProps {
  heading: string;
  aestheticAuto: string | null;
  /** Drafts get their SKU number on "Add to inventory", so the field is hidden for them. */
  showItemNumber: boolean;
}

/** The editable details block (title, asking, aesthetic, number, date, description). */
export function ItemDetailsFields({
  values,
  onChange,
  heading,
  aestheticAuto,
  showItemNumber,
  currency = 'USD',
}: DetailsProps) {
  return (
                <section className="rounded-[20px] bg-surface p-4 sm:p-5 shadow-e1 border border-line grid grid-cols-1 sm:grid-cols-2 gap-4">
          <h2 className="text-[16px] font-semibold text-ink sm:col-span-2">
            {heading}
          </h2>

          <label className="block sm:col-span-2">
            <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
              Title
            </span>
            <input
              type="text"
              maxLength={80}
              value={values.title}
              onChange={(e) => onChange({ title: e.target.value })}
              placeholder="e.g. Pyrex Butterprint 404 mixing bowl"
              className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px] text-ink"
            />
          </label>

          <label className="block">
            <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
              Asking ({currency})
            </span>
            <input
              type="number"
              step="0.01"
              inputMode="decimal"
              value={values.askingPrice}
              onChange={(e) => onChange({ askingPrice: e.target.value })}
              placeholder="0.00"
              className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px] text-ink tabular-nums"
            />
          </label>

          <label className="block">
            <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
              Aesthetic
            </span>
            <select
              value={values.aesthetic}
              onChange={(e) => onChange({ aesthetic: e.target.value })}
              className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px] text-ink"
            >
              {PREDEFINED_AESTHETICS.map((a) => (
                <option key={a} value={a}>
                  {a}
                  {aestheticAuto === a ? ' (suggested)' : ''}
                </option>
              ))}
            </select>
          </label>

          {showItemNumber && (
            <label className="block">
              <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                Item number
              </span>
              <input
                type="text"
                value={values.itemNumber}
                onChange={(e) => onChange({ itemNumber: e.target.value })}
                className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 font-mono text-[16px] text-ink"
              />
            </label>
          )}

          <label className={cn('block', !showItemNumber && 'sm:col-span-2')}>
            <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
              Date listed
            </span>
            <input
              type="date"
              value={values.dateListed}
              onChange={(e) => onChange({ dateListed: e.target.value })}
              className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px] text-ink"
            />
          </label>

          <label className="block sm:col-span-2">
            <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
              Description
            </span>
            <textarea
              rows={3}
              value={values.description}
              onChange={(e) => onChange({ description: e.target.value })}
              placeholder="Measurements, maker mark, era, notable details..."
              className="w-full rounded-[8px] border border-line-strong bg-paper p-3 text-[16px] text-ink"
            />
          </label>
        </section>
  );
}
