import {
  ChangeEvent,
  FormEvent,
  KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { speechEngine } from '../../audio/speechEngine';
import { toneEngine } from '../../audio/tones';
import { CbtCourse } from '../../cbt/types';

interface PasswordInputStageProps {
  selectedCourse: CbtCourse;
  matricNumber: string;
  speechRate: number;
  onSubmitPassword: (password: string) => void;
  onBack: () => void;
  onStatusAnnouncement?: (text: string) => void;
}

/**
 * Password Entry Stage.
 *
 * SECURITY & ACCESSIBILITY RULES:
 * - Standard masked `<input type="password">` — never revealed visually.
 * - Characters are NEVER spoken aloud during typing or deletion.
 * - Neutral audio click on character entry, distinct low tick on Backspace.
 * - Home-row shortcuts are strictly INACTIVE; full physical keyboard typing works normally.
 * - Password value is held only in transient React state, wiped immediately on submit,
 *   navigation back, or component unmount, and never written to browser storage or logs.
 */
export function PasswordInputStage({
  selectedCourse,
  matricNumber,
  speechRate,
  onSubmitPassword,
  onBack,
  onStatusAnnouncement,
}: PasswordInputStageProps) {
  const [password, setPassword] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    onStatusAnnouncement?.('Enter your university examination portal password.');
    void speechEngine.speak(
      'Enter your university examination portal password. For your privacy, characters are not spoken aloud. Press Enter to sign in, F1 for character count, or Escape to return to your matriculation number.',
      { rate: speechRate }
    );

    return () => {
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    };
  }, [onStatusAnnouncement, speechRate]);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextValue = event.target.value;
    if (nextValue.length > password.length) {
      void toneEngine.playKeyClickTone();
    }
    setPassword(nextValue);
    if (validationError) setValidationError(null);
  };

  const handleAnnounceCount = () => {
    const count = password.length;
    void speechEngine.speak(
      `${count} ${count === 1 ? 'character' : 'characters'} entered.`,
      { rate: speechRate }
    );
  };

  const handleClear = () => {
    setPassword('');
    setValidationError(null);
    if (inputRef.current) {
      inputRef.current.value = '';
      inputRef.current.focus();
    }
    void toneEngine.playDeleteTone();
    void speechEngine.speak('Password cleared.', { rate: speechRate });
  };

  const handleGoBack = () => {
    setPassword('');
    if (inputRef.current) {
      inputRef.current.value = '';
    }
    void toneEngine.playNavigationTone();
    onBack();
  };

  const handleSubmit = (event?: FormEvent) => {
    event?.preventDefault();
    if (password.length === 0) {
      const msg = 'Please enter your password before signing in.';
      setValidationError(msg);
      void toneEngine.playErrorTone();
      void speechEngine.speak(msg, { rate: speechRate });
      inputRef.current?.focus();
      return;
    }

    const transientSecret = password;
    // Immediately clear local state and DOM input before handing off to authentication
    setPassword('');
    if (inputRef.current) {
      inputRef.current.value = '';
    }
    setValidationError(null);
    void toneEngine.playNavigationTone();
    onSubmitPassword(transientSecret);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      handleGoBack();
      return;
    }

    if (event.key === 'F1' || (event.ctrlKey && event.key.toLowerCase() === 'h')) {
      event.preventDefault();
      handleAnnounceCount();
      return;
    }

    if (event.key === 'Backspace' && event.ctrlKey) {
      event.preventDefault();
      handleClear();
      return;
    }

    if (event.key === 'Backspace') {
      if (password.length === 0) {
        void speechEngine.speak('Password field is empty.', { rate: speechRate });
      } else {
        void toneEngine.playDeleteTone();
      }
    }
  };

  return (
    <main
      className="flex flex-1 flex-col items-center justify-center px-6 py-10"
      aria-labelledby="password-heading"
    >
      <div className="w-full max-w-xl space-y-8">
        <div className="space-y-2 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400">
            Step 3 of 3 · {selectedCourse.courseCode} · {matricNumber}
          </p>
          <h1 id="password-heading" className="text-3xl font-bold text-white sm:text-4xl">
            Enter Portal Password
          </h1>
          <p className="text-base text-zinc-300">
            Password characters are hidden and never spoken aloud.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6" noValidate>
          <div className="space-y-2">
            <label
              htmlFor="portal-password-input"
              className="block text-sm font-semibold uppercase tracking-wide text-zinc-300"
            >
              Examination Portal Password
            </label>
            <input
              ref={inputRef}
              id="portal-password-input"
              name="password"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={password}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              aria-describedby={validationError ? 'password-error' : 'password-hint'}
              aria-invalid={validationError ? 'true' : 'false'}
              className="w-full rounded-xl border-2 border-zinc-600 bg-zinc-950 px-5 py-4 font-mono text-2xl text-white focus:border-white focus:outline-none focus:ring-4 focus:ring-amber-400"
            />
            {validationError ? (
              <p id="password-error" role="alert" className="text-sm font-semibold text-amber-300">
                {validationError}
              </p>
            ) : (
              <p id="password-hint" className="text-sm text-zinc-400">
                Press Enter to sign in · F1 for character count · Ctrl+Backspace to clear · Escape to go back
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="flex-1 rounded-xl bg-white px-6 py-4 text-lg font-bold text-black hover:bg-zinc-200 focus:outline-none focus:ring-4 focus:ring-amber-400"
            >
              Sign In (Enter)
            </button>
            <button
              type="button"
              onClick={handleAnnounceCount}
              className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-4 text-sm font-semibold text-white hover:bg-zinc-800 focus:outline-none focus:ring-4 focus:ring-amber-400"
            >
              Character Count (F1)
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-4 text-sm font-semibold text-white hover:bg-zinc-800 focus:outline-none focus:ring-4 focus:ring-amber-400"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={handleGoBack}
              className="rounded-xl border border-zinc-700 bg-black px-4 py-4 text-sm font-semibold text-zinc-300 hover:bg-zinc-900 focus:outline-none focus:ring-4 focus:ring-amber-400"
            >
              Back (Esc)
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}
