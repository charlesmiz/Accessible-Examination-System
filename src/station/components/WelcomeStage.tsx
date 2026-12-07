import { useCallback, useEffect, useRef } from 'react';
import { speechEngine } from '../../audio/speechEngine';
import { toneEngine } from '../../audio/tones';

interface WelcomeStageProps {
  environmentLabel: string;
  isSimulated: boolean;
  speechRate: number;
  onStart: () => void;
  onStatusAnnouncement?: (text: string) => void;
}

const WELCOME_PROMPT = 'Welcome to VoiceExam NG. Press Enter to start.';

export function WelcomeStage({
  environmentLabel,
  isSimulated,
  speechRate,
  onStart,
  onStatusAnnouncement,
}: WelcomeStageProps) {
  const startButtonRef = useRef<HTMLButtonElement | null>(null);
  const startedRef = useRef(false);

  const speakWelcome = useCallback(() => {
    void speechEngine.speak(WELCOME_PROMPT, { rate: speechRate });
  }, [speechRate]);

  const handleStart = useCallback(async () => {
    if (startedRef.current) return;
    startedRef.current = true;
    await speechEngine.unlock();
    void toneEngine.playNavigationTone();
    onStart();
  }, [onStart]);

  useEffect(() => {
    startButtonRef.current?.focus();
    onStatusAnnouncement?.('Welcome to VoiceExam NG. Press Enter to start.');
    speakWelcome();
  }, [onStatusAnnouncement, speakWelcome]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;

      if (event.code === 'Enter' || event.code === 'NumpadEnter') {
        event.preventDefault();
        void handleStart();
        return;
      }

      if (event.code === 'Space') {
        event.preventDefault();
        void speechEngine.unlock().then(() => {
          speakWelcome();
        });
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleStart, speakWelcome]);

  return (
    <main
      className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center"
      aria-labelledby="welcome-heading"
    >
      <div className="w-full max-w-xl space-y-10">
        {isSimulated && (
          <p
            className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300"
            data-testid="environment-label"
          >
            {environmentLabel}
          </p>
        )}

        <div className="space-y-4">
          <h1
            id="welcome-heading"
            className="text-5xl font-bold tracking-tight text-white sm:text-6xl"
          >
            VOICEEXAM NG
          </h1>
          <p className="text-lg text-zinc-300">
            Audio-First Accessible Examination Interface
          </p>
        </div>

        <div className="pt-2">
          <button
            ref={startButtonRef}
            type="button"
            onClick={() => void handleStart()}
            className="inline-flex min-w-[240px] items-center justify-center rounded-xl border-2 border-white bg-white px-10 py-5 text-2xl font-bold tracking-wide text-black transition-colors hover:bg-zinc-200 focus:outline-none focus:ring-4 focus:ring-amber-400 focus:ring-offset-4 focus:ring-offset-black"
          >
            START
          </button>
        </div>

        <p className="text-sm text-zinc-400">
          Press <kbd className="rounded border border-zinc-700 px-2 py-0.5 font-mono text-zinc-200">Enter</kbd> to start
          {' · '}
          Press <kbd className="rounded border border-zinc-700 px-2 py-0.5 font-mono text-zinc-200">Space</kbd> to repeat welcome
        </p>
      </div>
    </main>
  );
}
