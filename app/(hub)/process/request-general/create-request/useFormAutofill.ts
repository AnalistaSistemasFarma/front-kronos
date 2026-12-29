import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from 'react';
import { autofillFields, headerUpdates, itemCode, rowUpdates, type AutofillValues } from '../../../../../lib/requests-general/autofill';
import type { FieldValues, FormField } from '../../../../../lib/requests-general/requestForm';
import type { TableRow } from '../../../../../lib/requests-general/tableField';

type Answer = { customer: AutofillValues | null; items: Record<string, AutofillValues> };

const DEBOUNCE_MS = 350;

/**
 * Proposes values from the master when the customer or an item is chosen (lib/requests-general/autofill.ts).
 * Each customer, item and row is filled ONCE: if the person then clears or changes a proposed value, it is
 * not proposed again. Does nothing in processes whose fields have no «autofill» configuration.
 */
export function useFormAutofill(fields: FormField[], values: FieldValues, setValues: Dispatch<SetStateAction<FieldValues>>) {
  const rules = useMemo(() => autofillFields(fields), [fields]);
  const customerRule = rules.find((r) => r.rule.role === 'customer');
  const itemRules = useMemo(() => rules.filter((r) => r.rule.role === 'item'), [rules]);
  const done = useRef(new Set<string>());
  const valuesRef = useRef(values);
  useEffect(() => {
    valuesRef.current = values;
  }, [values]);

  useEffect(() => {
    done.current = new Set();
  }, [fields]);

  const customer = customerRule ? String(values[customerRule.field.id] ?? '').trim() : '';
  const codes = [
    ...new Set(
      itemRules.flatMap(({ field, rule }) => {
        const rows = values[field.id];
        return Array.isArray(rows) ? rows.map((r) => itemCode(r[rule.match!])).filter(Boolean) : [];
      })
    ),
  ].sort();
  const source = rules[0]?.rule.source;
  const key = `${customer}|${codes.join(',')}`;

  useEffect(() => {
    if (!source || (!customer && codes.length === 0)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      let answer: Answer;
      try {
        const qs = new URLSearchParams({ source, customer, items: codes.join(',') });
        const res = await fetch(`/api/requests-general/autofill?${qs}`, { signal: controller.signal });
        if (!res.ok) return;
        answer = (await res.json()) as Answer;
      } catch {
        return; // a proposal that does not arrive is not an error: the person types the data
      }
      if (controller.signal.aborted) return;

      // Decide here (outside the state updater) what is new, so StrictMode's double call stays pure.
      const current = valuesRef.current;
      const seen = done.current;
      const headerFrom: { rule: (typeof rules)[number]['rule']; found: AutofillValues }[] = [];
      if (customerRule && answer.customer && customer && !seen.has(`c:${customer}`)) {
        seen.add(`c:${customer}`);
        headerFrom.push({ rule: customerRule.rule, found: answer.customer });
      }
      const rowsAllowed = new Map<number, Set<number>>();
      for (const { field, rule } of itemRules) {
        const rows = current[field.id];
        if (!Array.isArray(rows)) continue;
        const allowed = new Set<number>();
        rows.forEach((row, index) => {
          const code = itemCode(row[rule.match!]);
          const found = code ? answer.items[code] : undefined;
          if (!found) return;
          if (!seen.has(`i:${field.id}:${code}`)) {
            seen.add(`i:${field.id}:${code}`);
            headerFrom.push({ rule, found });
          }
          if (!seen.has(`r:${field.id}:${index}:${code}`)) {
            seen.add(`r:${field.id}:${index}:${code}`);
            allowed.add(index);
          }
        });
        if (allowed.size) rowsAllowed.set(field.id, allowed);
      }
      if (headerFrom.length === 0 && rowsAllowed.size === 0) return;

      setValues((prev) => {
        let next = prev;
        for (const { rule, found } of headerFrom) {
          const upd = headerUpdates(fields, next, rule, found);
          if (Object.keys(upd).length) next = { ...next, ...upd };
        }
        for (const { field, rule } of itemRules) {
          const allowed = rowsAllowed.get(field.id);
          const rows = next[field.id];
          if (!allowed || !Array.isArray(rows)) continue;
          const updated = rowUpdates(rows as TableRow[], rule, (item, index) =>
            allowed.has(index) ? answer.items[itemCode(item)] : undefined
          );
          if (updated) next = { ...next, [field.id]: updated };
        }
        return next;
      });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // key sums up customer and items; the rest is read through refs on purpose.
  }, [key, source]);
}
