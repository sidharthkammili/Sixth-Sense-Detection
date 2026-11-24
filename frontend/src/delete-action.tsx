import { useId, useRef } from 'react';
import { Feedback, useAction } from './ui';

export function DeleteAction({ kind, name, disabled, onDelete, onDeleted }: {
  kind: 'room' | 'cluster'; name: string; disabled: boolean;
  onDelete: () => Promise<void>; onDeleted: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const action = useAction();
  const label = `Delete ${kind}`;

  function confirmDelete() {
    void action.run(async () => {
      try {
        await onDelete();
      } finally {
        dialog.current?.close();
      }
      onDeleted();
    });
  }

  return <div className="mt-3 grid gap-2">
    <Feedback action={action} />
    <button type="button" className="button button-danger justify-self-start" disabled={disabled || action.busy}
      onClick={() => dialog.current?.showModal()}>{label}</button>
    <dialog ref={dialog} className="delete-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={event => { if (action.busy) event.preventDefault(); }}>
      <h2 id={titleId} className="font-bold text-slate-900">{label}</h2>
      <p id={descriptionId} className="mt-2 break-words text-sm text-slate-700">
        Deleting “{name}” is permanent. {kind === 'room' && 'The room’s clusters will also be deleted.'}
      </p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className="button button-secondary" disabled={action.busy}
          onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" className="button button-danger" disabled={action.busy}
          onClick={confirmDelete}>{action.busy ? 'Deleting…' : label}</button>
      </div>
    </dialog>
  </div>;
}
