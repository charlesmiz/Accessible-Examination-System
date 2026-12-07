import { MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import { formatCourseCodeForSpeech } from '../../accessibility/questionAudioRenderer';
import { speechEngine } from '../../audio/speechEngine';
import { toneEngine } from '../../audio/tones';
import { CbtAttemptMetadata, CbtCourse, ICbtConnector } from '../../cbt/types';
import { StationEventLogger } from '../stationLogger';

type AuthOutcomeState =
  | { kind: 'authenticating' }
  | { kind: 'ready'; sessionToken: string; attempt: CbtAttemptMetadata }
  | { kind: 'invalid_credentials'; message: string }
  | { kind: 'ineligible'; message: string }
  | { kind: 'exam_unavailable'; message: string }
  | { kind: 'connection_error'; message: string };

interface AuthStatusStageProps {
  connector: ICbtConnector;
  logger: StationEventLogger;
  selectedCourse: CbtCourse;
  matricNumber: string;
  /** Transient password handoff ref; read once and immediately wiped to null. */
  pendingPasswordRef: MutableRefObject<string | null>;
  speechRate: number;
  onBeginExamination: (sessionToken: string, attempt: CbtAttemptMetadata) => void;
  onRetryCredentials: () => void;
  onChooseAnotherCourse: () => void;
  onStatusAnnouncement?: (text: string) => void;
}

export function AuthStatusStage({
  connector,
  logger,
  selectedCourse,
  matricNumber,
  pendingPasswordRef,
  speechRate,
  onBeginExamination,
  onRetryCredentials,
  onChooseAnotherCourse,
  onStatusAnnouncement,
}: AuthStatusStageProps) {
  const [outcome, setOutcome] = useState<AuthOutcomeState>({ kind: 'authenticating' });
  const outcomeRef = useRef<AuthOutcomeState>(outcome);
  outcomeRef.current = outcome;

  const hasExecutedRef = useRef(false);
  const beginStartedRef = useRef(false);

  const spokenCourse = formatCourseCodeForSpeech(selectedCourse.courseCode);

  const speakOutcomePrompt = useCallback(
    (state: AuthOutcomeState) => {
      switch (state.kind) {
        case 'authenticating':
          void speechEngine.speak('Authenticating and verifying your examination eligibility. Please wait.', {
            rate: speechRate,
          });
          break;
        case 'ready':
          void speechEngine.speak(
            `Authentication successful. You are eligible for the ${spokenCourse} examination. Your ${spokenCourse} examination is ready. ${state.attempt.totalQuestions} questions, ${state.attempt.durationMinutes} minutes. Press Enter to begin.`,
            { rate: speechRate }
          );
          break;
        case 'invalid_credentials':
          void speechEngine.speak(
            'Authentication unsuccessful. Please check your matriculation number and password. Press Enter to try again, or Escape to choose another course.',
            { rate: speechRate }
          );
          break;
        case 'ineligible':
          void speechEngine.speak(
            'You are not eligible to take this examination. Please contact the examination officer. Press Enter to choose another course.',
            { rate: speechRate }
          );
          break;
        case 'exam_unavailable':
          void speechEngine.speak(
            'This examination is not currently available. Press Enter to choose another course.',
            { rate: speechRate }
          );
          break;
        case 'connection_error':
          void speechEngine.speak(
            'We cannot connect to the examination system. Your examination has not started. Press Enter to try again, or Escape to choose another course.',
            { rate: speechRate }
          );
          break;
      }
    },
    [speechRate, spokenCourse]
  );

  useEffect(() => {
    if (hasExecutedRef.current) return;
    hasExecutedRef.current = true;

    // Immediately consume and wipe the transient password reference
    const transientPassword = pendingPasswordRef.current ?? '';
    pendingPasswordRef.current = null;

    let cancelled = false;

    const runVerification = async () => {
      onStatusAnnouncement?.('Signing in and checking examination eligibility.');
      void speechEngine.speak('Signing in and checking your examination eligibility. Please wait.', {
        rate: speechRate,
      });
      logger.log('auth_attempt', {
        courseCode: selectedCourse.courseCode,
        matricNumber,
      });

      try {
        const authResult = await connector.authenticateCandidate({
          matricNumber,
          password: transientPassword,
        });

        if (cancelled) return;

        if (authResult.status === 'connection_error') {
          const nextState: AuthOutcomeState = {
            kind: 'connection_error',
            message: 'We cannot connect to the examination system. Your examination has not started.',
          };
          logger.log('auth_connection_error', { courseCode: selectedCourse.courseCode });
          setOutcome(nextState);
          onStatusAnnouncement?.(nextState.message);
          void toneEngine.playErrorTone();
          speakOutcomePrompt(nextState);
          return;
        }

        if (authResult.status !== 'authenticated' || !authResult.sessionToken) {
          const nextState: AuthOutcomeState = {
            kind: 'invalid_credentials',
            message:
              'Authentication unsuccessful. Please check your matriculation number and password.',
          };
          logger.log('auth_failed', { courseCode: selectedCourse.courseCode });
          setOutcome(nextState);
          onStatusAnnouncement?.(nextState.message);
          void toneEngine.playErrorTone();
          speakOutcomePrompt(nextState);
          return;
        }

        logger.log('auth_success', {
          courseCode: selectedCourse.courseCode,
          candidateRef: authResult.candidateRef ?? null,
        });

        const eligibility = await connector.verifyEligibility(
          authResult.sessionToken,
          selectedCourse.courseId
        );

        if (cancelled) return;

        logger.log('eligibility_checked', {
          courseCode: selectedCourse.courseCode,
          status: eligibility.status,
        });

        if (eligibility.status === 'connection_error') {
          const nextState: AuthOutcomeState = {
            kind: 'connection_error',
            message: 'We cannot connect to the examination system. Your examination has not started.',
          };
          setOutcome(nextState);
          onStatusAnnouncement?.(nextState.message);
          void toneEngine.playErrorTone();
          speakOutcomePrompt(nextState);
          return;
        }

        if (eligibility.status === 'exam_unavailable') {
          const nextState: AuthOutcomeState = {
            kind: 'exam_unavailable',
            message: 'This examination is not currently available.',
          };
          setOutcome(nextState);
          onStatusAnnouncement?.(nextState.message);
          void toneEngine.playErrorTone();
          speakOutcomePrompt(nextState);
          return;
        }

        if (eligibility.status !== 'eligible') {
          const nextState: AuthOutcomeState = {
            kind: 'ineligible',
            message:
              'You are not eligible to take this examination. Please contact the examination officer.',
          };
          setOutcome(nextState);
          onStatusAnnouncement?.(nextState.message);
          void toneEngine.playErrorTone();
          speakOutcomePrompt(nextState);
          return;
        }

        const attempt = await connector.createOrResumeAttempt(
          authResult.sessionToken,
          selectedCourse.courseId
        );

        if (cancelled) return;

        logger.log('attempt_ready', {
          attemptId: attempt.attemptId,
          courseCode: attempt.courseCode,
          totalQuestions: attempt.totalQuestions,
        });

        const readyState: AuthOutcomeState = {
          kind: 'ready',
          sessionToken: authResult.sessionToken,
          attempt,
        };
        setOutcome(readyState);
        onStatusAnnouncement?.(
          `Authentication successful. Your ${attempt.courseCode} examination is ready. Press Enter to begin.`
        );
        void toneEngine.playConfirmTone();
        speakOutcomePrompt(readyState);
      } catch {
        if (cancelled) return;
        const nextState: AuthOutcomeState = {
          kind: 'connection_error',
          message: 'We cannot connect to the examination system. Your examination has not started.',
        };
        logger.log('auth_connection_error', { courseCode: selectedCourse.courseCode });
        setOutcome(nextState);
        onStatusAnnouncement?.(nextState.message);
        void toneEngine.playErrorTone();
        speakOutcomePrompt(nextState);
      }
    };

    void runVerification();

    return () => {
      cancelled = true;
      pendingPasswordRef.current = null;
    };
  }, [
    connector,
    logger,
    matricNumber,
    onStatusAnnouncement,
    pendingPasswordRef,
    selectedCourse.courseCode,
    selectedCourse.courseId,
    speakOutcomePrompt,
    speechRate,
  ]);

  const handlePrimaryAction = useCallback(() => {
    const current = outcomeRef.current;
    if (current.kind === 'authenticating') return;

    if (current.kind === 'ready') {
      if (beginStartedRef.current) return;
      beginStartedRef.current = true;
      void toneEngine.playConfirmTone();
      onBeginExamination(current.sessionToken, current.attempt);
      return;
    }

    if (current.kind === 'invalid_credentials' || current.kind === 'connection_error') {
      void toneEngine.playNavigationTone();
      onRetryCredentials();
      return;
    }

    void toneEngine.playNavigationTone();
    onChooseAnotherCourse();
  }, [onBeginExamination, onChooseAnotherCourse, onRetryCredentials]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;

      if (event.code === 'Enter' || event.code === 'NumpadEnter') {
        event.preventDefault();
        handlePrimaryAction();
        return;
      }

      if (event.code === 'Escape') {
        if (outcomeRef.current.kind !== 'authenticating') {
          event.preventDefault();
          void toneEngine.playNavigationTone();
          onChooseAnotherCourse();
        }
        return;
      }

      if (event.code === 'Space' || event.code === 'KeyK') {
        event.preventDefault();
        speakOutcomePrompt(outcomeRef.current);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handlePrimaryAction, onChooseAnotherCourse, speakOutcomePrompt]);

  return (
    <main
      className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center"
      aria-labelledby="auth-status-heading"
    >
      <div className="w-full max-w-xl space-y-8">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400">
          {selectedCourse.courseCode} · {matricNumber}
        </p>

        {outcome.kind === 'authenticating' && (
          <div className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-950 p-10">
            <h1 id="auth-status-heading" className="text-3xl font-bold text-white">
              Signing In...
            </h1>
            <p className="text-base text-zinc-300">
              Checking your credentials and eligibility with the examination system.
            </p>
          </div>
        )}

        {outcome.kind === 'ready' && (
          <div className="space-y-6 rounded-xl border-2 border-emerald-400 bg-zinc-950 p-10">
            <p className="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-300">
              Authentication Successful
            </p>
            <h1 id="auth-status-heading" className="text-3xl font-bold text-white sm:text-4xl">
              {outcome.attempt.courseCode} Examination Ready
            </h1>
            <div className="grid grid-cols-2 gap-4 border-y border-zinc-800 py-4 text-left">
              <div>
                <p className="text-xs uppercase tracking-wide text-zinc-400">Questions</p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-white">
                  {outcome.attempt.totalQuestions}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-zinc-400">Duration</p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-white">
                  {outcome.attempt.durationMinutes} min
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={handlePrimaryAction}
                className="flex-1 rounded-xl bg-white px-6 py-4 text-lg font-bold text-black hover:bg-zinc-200 focus:outline-none focus:ring-4 focus:ring-amber-400"
              >
                Begin Examination (Enter)
              </button>
              <button
                type="button"
                onClick={onChooseAnotherCourse}
                className="rounded-xl border border-zinc-700 bg-black px-5 py-4 text-sm font-semibold text-zinc-300 hover:bg-zinc-900 focus:outline-none focus:ring-4 focus:ring-amber-400"
              >
                Cancel (Esc)
              </button>
            </div>
          </div>
        )}

        {(outcome.kind === 'invalid_credentials' ||
          outcome.kind === 'ineligible' ||
          outcome.kind === 'exam_unavailable' ||
          outcome.kind === 'connection_error') && (
          <div
            role="alert"
            className="space-y-6 rounded-xl border-2 border-amber-400 bg-zinc-950 p-10"
          >
            <h1 id="auth-status-heading" className="text-3xl font-bold text-amber-200">
              {outcome.kind === 'invalid_credentials'
                ? 'Authentication Unsuccessful'
                : outcome.kind === 'ineligible'
                ? 'Not Eligible for Examination'
                : outcome.kind === 'exam_unavailable'
                ? 'Examination Unavailable'
                : 'Cannot Connect to Examination System'}
            </h1>
            <p className="text-lg text-zinc-200">{outcome.message}</p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={handlePrimaryAction}
                className="flex-1 rounded-xl bg-white px-6 py-4 text-lg font-bold text-black hover:bg-zinc-200 focus:outline-none focus:ring-4 focus:ring-amber-400"
              >
                {outcome.kind === 'invalid_credentials' || outcome.kind === 'connection_error'
                  ? 'Try Again (Enter)'
                  : 'Choose Another Course (Enter)'}
              </button>
              {(outcome.kind === 'invalid_credentials' || outcome.kind === 'connection_error') && (
                <button
                  type="button"
                  onClick={onChooseAnotherCourse}
                  className="rounded-xl border border-zinc-700 bg-black px-5 py-4 text-sm font-semibold text-zinc-300 hover:bg-zinc-900 focus:outline-none focus:ring-4 focus:ring-amber-400"
                >
                  Change Course (Esc)
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
