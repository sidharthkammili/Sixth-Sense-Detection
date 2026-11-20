import { useRef, useState } from 'react';
import type { ReactNode } from 'react';

export function Notice({ children, kind = 'info', retry }: {
  children: ReactNode; kind?: 'info' | 'error' | 'success'; retry?: () => void;
}) {
  return <div className={`notice notice-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
    <span>{children}</span>
    {retry && <button className="button button-secondary" onClick={retry}>Try again</button>}
  </div>;
}

export function Panel({ title, detail, action, children }: {
  title: string; detail?: string; action?: ReactNode; children: ReactNode;
}) {
  return <section className="panel">
    <div className="panel-heading">
      <div><h2>{title}</h2>{detail && <p>{detail}</p>}</div>
      {action}
    </div>
    {children}
  </section>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

export function useAction() {
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function run(work: () => Promise<void>, message = '') {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await work();
      setSuccess(message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The request failed.');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  return { busy, run, error, success };
}

export function Feedback({ action }: { action: ReturnType<typeof useAction> }) {
  if (action.error) return <Notice kind="error">{action.error}</Notice>;
  if (action.success) return <Notice kind="success">{action.success}</Notice>;
  return null;
}

export function stringField(form: FormData, field: string) {
  const value = form.get(field);
  return typeof value === 'string' ? value.trim() : '';
}

export function numberField(form: FormData, field: string, label: string) {
  const value = stringField(form, field);
  const number = Number(value);
  if (!value || !Number.isFinite(number)) throw new Error(`Enter a number for ${label.toLowerCase()}.`);
  return number;
}

export function NumberField({ name, label, initial, min, max }: {
  name: string; label: string; initial?: number; min?: number; max?: number;
}) {
  return <Field label={label}><input name={name} type="number" inputMode="decimal" required step="any"
    min={min} max={max} defaultValue={initial} /></Field>;
}

export function formatTime(value: string | number) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export function displayNumber(value: number, digits = 1) {
  return value.toLocaleString(undefined, { maximumFractionDigits: digits });
}

export function percentage(value: number | null | undefined) {
  return value == null ? 'Unavailable' : `${displayNumber(value * 100)}%`;
}
