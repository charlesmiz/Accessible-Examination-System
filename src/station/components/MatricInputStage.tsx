import { FormEvent, KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from 'react';
import {
  formatCourseCodeForSpeech,
  formatIdentifierForSpeech,
} from '../../accessibility/questionAudioRenderer';
import { speechEngine } from '../../audio/speechEngine';
import { toneEngine } from '../../audio/tones';
import { CbtCourse } from '../../cbt/types';

interface MatricInputStageProps {
  selectedCourse: CbtCourse;
  initialValue: string;
  speechRate: number;
  onContinue: (matricNumber: string) => void;
  onBack: () => void;
  onStatusAnnouncement?: (text: string) => void;
}

/**
 * Matriculation Number Entry Stage.
 *
 * KEYBOARD ISOLATION RULE:
 * Home-row examination shortcuts (A, S, D, F, G, J, K, L, ;) are strictly INACTIVE here.
 * Every letter, digit, slash, and hyphen types naturally into the input field.
 */
export function MatricInputStage({
  selectedCourse,
  initialValue,
  speechRate,
  onContinue,
  onBack,
  onStatusAnnouncement,
}: MatricInputStageProps) {
  const [value, setValue] = useState(initialValue);
  const [validationError, setValidationError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const spokenCode = formatCourseCodeForSpeech(selectedCourse.courseCode);
    onStatusAnnouncement?.(`Enter your university matriculation number for ${selectedCourse.courseCode}.`);
    void speechEngine.speak(
      `Course ${spokenCode}. Enter your university matriculation number. Press Enter to continue, F2 to hear what you entered, or Escape to choose another course.`,
      { rate: speechRate }
    );
  }, [onStatusAnnouncement, selectedCourse.courseCode, speechRate]);

  const handleReadBack = () => {
    const trimmed = value.trim();
    if (!trimmed) {
      void speechEngine.speak('Matriculation number field is empty.', { rate: speechRate });
      return;
    }
    void speechEngine.speak(
      `Matriculation number entered: ${formatIdentifierForSpeech(trimmed)}.`,
      { rate: speechRate }
    );
  };

  const handleClear = () => {
    setValue('');
    setValidationError(null);
    inputRef.current?.focus();
    void toneEngine.playDeleteTone();
    void speechEngine.speak('Matriculation number cleared.', { rate: speechRate });
  };

  const handleSubmit = (event?: FormEvent) => {
    event?.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      const msg = 'Please enter your matriculation number before continuing.';
      setValidationError(msg);
      void toneEngine.playErrorTone();
      void speechEngine.speak(msg, { rate: speechRate });
      inputRef.current?.focus();
      return;
    }

    setValidationError(null);
    void toneEngine.playConfirmTone();
    onContinue(trimmed);
  };

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      void toneEngine.playNavigationTone();
      onBack();
      return;
    }

    if (event.key === 'F2' || (event.ctrlKey && event.key.toLowerCase() === 'k')) {
      event.preventDefault();
      handleReadBack();
      return;
    }

    if (event.key === 'Backspace' && event.ctrlKey) {
      event.preventDefault();
      handleClear();
      return;
    }

    if (event.key === 'Backspace') {
      if (value.length === 0) {
        void speechEngine.speak('Field is empty.', { rate: speechRate });
      } else {
        const input = event.currentTarget;
        const pos = input.selectionStart ?? value.length;
        const deletedChar = pos > 0 ? value[pos - 1] : value[value.length - 1];
        void toneEngine.playDeleteTone();
        if (deletedChar) {
          void speechEngine.speak(`Deleted ${formatIdentifierForSpeech(deletedChar)}.`, {
            rate: speechRate,
          });
        }
      }
    }
  };

  return (
    <main
      className="flex flex-1 flex-col items-center justify-center px-6 py-10"
      aria-labelledby="matric-heading"
    >
      <div className="w-full max-w-xl space-y-8">
        <div className="space-y-2 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400">
            Step 2 of 3 · {selectedCourse.courseCode}
          </p>
          <h1 id="matric-heading" className="text-3xl font-bold text-white sm:text-4xl">
            Enter Matriculation Number
          </h1>
          <p className="text-base text-zinc-300">
            Use the full keyboard to type your university matriculation number.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6" noValidate>
          <div className="space-y-2">
            <label
              htmlFor="matric-number-input"
              className="block text-sm font-semibold uppercase tracking-wide text-zinc-300"
            >
              Matriculation Number
            </label>
            <input
              ref={inputRef}
              id="matric-number-input"
              name="matricNumber"
              type="text"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="characters"
              spellCheck={false}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                if (validationError) setValidationError(null);
              }}
              onKeyDown={handleInputKeyDown}
              aria-describedby={validationError ? 'matric-error' : 'matric-hint'}
              aria-invalid={validationError ? 'true' : 'false'}
              placeholder="e.g. DEMO/2026/001"
              className="w-full rounded-xl border-2 border-zinc-600 bg-zinc-950 px-5 py-4 font-mono text-2xl text-white placeholder:text-zinc-600 focus:border-white focus:outline-none focus:ring-4 focus:ring-amber-400"
            />
            {validationError ? (
              <p id="matric-error" role="alert" className="text-sm font-semibold text-amber-300">
                {validationError}
              </p>
            ) : (
              <p id="matric-hint" className="text-sm text-zinc-400">
                Press Enter to continue · F2 to read back · Ctrl+Backspace to clear · Escape for courses
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="flex-1 rounded-xl bg-white px-6 py-4 text-lg font-bold text-black hover:bg-zinc-200 focus:outline-none focus:ring-4 focus:ring-amber-400"
            >
              Continue (Enter)
            </button>
            <button
              type="button"
              onClick={handleReadBack}
              className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-4 text-sm font-semibold text-white hover:bg-zinc-800 focus:outline-none focus:ring-4 focus:ring-amber-400"
            >
              Read Back (F2)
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
              onClick={() => {
                void toneEngine.playNavigationTone();
                onBack();
              }}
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
