import React, { useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';

interface PinModalProps {
  title: string;
  description: string;
  expectedPin: string;
  confirmLabel?: string;
  onSuccess: () => void;
  onCancel: () => void;
}

export const PinModal: React.FC<PinModalProps> = ({
  title,
  description,
  expectedPin,
  confirmLabel = 'Unlock',
  onSuccess,
  onCancel,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.trim() === expectedPin.trim()) {
      setError('');
      onSuccess();
    } else {
      setError('Incorrect invigilator PIN. Please try again.');
      setPin('');
      inputRef.current?.focus();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-modal-title"
      onKeyDown={(e) => {
        // Keep keyboard events inside modal so candidate keyboard listener does not intercept PIN typing
        e.stopPropagation();
        if (e.key === 'Escape') {
          onCancel();
        }
      }}
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl text-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-900 shrink-0">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 id="pin-modal-title" className="text-lg font-bold text-slate-900">
              {title}
            </h2>
            <p className="text-sm text-slate-600">{description}</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="invigilator-pin-input" className="block text-sm font-semibold text-slate-800">
              Invigilator PIN
            </label>
            <input
              ref={inputRef}
              id="invigilator-pin-input"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onChange={(e) => {
                setPin(e.target.value);
                if (error) setError('');
              }}
              placeholder="Enter invigilator PIN"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-base font-mono tracking-widest text-slate-900 focus:border-emerald-700"
            />
            {error && (
              <p className="mt-2 text-sm font-medium text-red-700" role="alert">
                {error}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 cursor-pointer"
            >
              {confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
