import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SpeechEngineError, speechEngine } from '../audio/speechEngine';
import { defaultMockCbtConnector } from '../cbt/mockCbtConnector';
import { CbtAttemptMetadata, CbtCourse, ICbtConnector } from '../cbt/types';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { AuthStatusStage } from './components/AuthStatusStage';
import { ConnectedExamStage } from './components/ConnectedExamStage';
import { CourseSelectStage } from './components/CourseSelectStage';
import { MatricInputStage } from './components/MatricInputStage';
import { PasswordInputStage } from './components/PasswordInputStage';
import { WelcomeStage } from './components/WelcomeStage';
import { StationEventLogger } from './stationLogger';

type StationStage =
  | 'WELCOME'
  | 'COURSE_SELECT'
  | 'MATRIC_INPUT'
  | 'PASSWORD_INPUT'
  | 'AUTH_STATUS'
  | 'EXAM_ACTIVE';

export interface CandidateStationAppProps {
  /** Injectable provider-neutral CBT connector (defaults to development-only MockCbtConnector). */
  connector?: ICbtConnector;
  /** Optional injected in-memory logger for tests. */
  logger?: StationEventLogger;
  /** Initial Left-Hand keyboard mode (defaults to Standard home-row). */
  initialLeftHandMode?: boolean;
}

/**
 * VoiceExam NG — Independent Candidate Station (Stage 1).
 *
 * Candidate Journey:
 * WELCOME -> COURSE_SELECT -> MATRIC_INPUT -> PASSWORD_INPUT -> AUTH_STATUS -> EXAM_ACTIVE
 *
 * Strictly isolated from Exam Studio, authoring, local package export, and grading tools.
 */
export function CandidateStationApp({
  connector = defaultMockCbtConnector,
  logger: injectedLogger,
  initialLeftHandMode = false,
}: CandidateStationAppProps) {
  const logger = useMemo(() => injectedLogger ?? new StationEventLogger(), [injectedLogger]);
  const isBrowserOnline = useOnlineStatus();

  const [stage, setStage] = useState<StationStage>('WELCOME');
  const [selectedCourse, setSelectedCourse] = useState<CbtCourse | null>(null);
  const [matricNumber, setMatricNumber] = useState<string>('');
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [activeAttempt, setActiveAttempt] = useState<CbtAttemptMetadata | null>(null);

  const [speechRate, setSpeechRate] = useState<number>(1.0);
  const [leftHandMode, setLeftHandMode] = useState<boolean>(initialLeftHandMode);
  const [speechWarning, setSpeechWarning] = useState<string | null>(() =>
    speechEngine.isSupported()
      ? null
      : 'Speech synthesis is unavailable in this browser. Please use a browser with local English speech voices enabled.'
  );
  // Short, non-duplicating ARIA status for stage/error transitions ONLY (never raw questions)
  const [liveStatus, setLiveStatus] = useState<string>('');

  // Transient password handoff ref (never stored in React state, browser storage, or logs)
  const pendingPasswordRef = useRef<string | null>(null);

  useEffect(() => {
    const unsubErrors = speechEngine.subscribeErrors((err: SpeechEngineError) => {
      logger.log('speech_error', { code: err.code });
      if (err.code === 'AUTOPLAY_BLOCKED') {
        setSpeechWarning(
          'Browser blocked automatic audio. Press Enter or Space to start speech.'
        );
      } else {
        setSpeechWarning(err.message);
      }
    });

    return () => {
      unsubErrors();
      pendingPasswordRef.current = null;
      speechEngine.stop();
    };
  }, [logger]);

  const handleStatusAnnouncement = useCallback((text: string) => {
    setLiveStatus(text);
  }, []);

  const handleStartFromWelcome = useCallback(() => {
    setSpeechWarning(
      speechEngine.isSupported()
        ? null
        : 'Speech synthesis is unavailable in this browser. Please use a browser with local English speech voices enabled.'
    );
    logger.log('station_started', { simulated: connector.isSimulated });
    setStage('COURSE_SELECT');
  }, [connector.isSimulated, logger]);

  const handleCourseConfirmed = useCallback((course: CbtCourse) => {
    setSelectedCourse(course);
    setStage('MATRIC_INPUT');
  }, []);

  const handleMatricContinue = useCallback(
    (matric: string) => {
      setMatricNumber(matric);
      logger.log('matric_entered', { length: matric.length });
      setStage('PASSWORD_INPUT');
    },
    [logger]
  );

  const handlePasswordSubmit = useCallback((password: string) => {
    pendingPasswordRef.current = password;
    setStage('AUTH_STATUS');
  }, []);

  const handleBeginExamination = useCallback(
    (token: string, attempt: CbtAttemptMetadata) => {
      pendingPasswordRef.current = null;
      setSessionToken(token);
      setActiveAttempt(attempt);
      setStage('EXAM_ACTIVE');
    },
    []
  );

  const handleRetryCredentials = useCallback(() => {
    pendingPasswordRef.current = null;
    setStage('MATRIC_INPUT');
  }, []);

  const handleChooseAnotherCourse = useCallback(() => {
    pendingPasswordRef.current = null;
    setSessionToken(null);
    setActiveAttempt(null);
    setStage('COURSE_SELECT');
  }, []);

  const handleRestartSession = useCallback(() => {
    pendingPasswordRef.current = null;
    setSelectedCourse(null);
    setMatricNumber('');
    setSessionToken(null);
    setActiveAttempt(null);
    speechEngine.stop();
    setStage('WELCOME');
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-black text-white selection:bg-amber-300 selection:text-black">
      {/* Minimal Header (hidden on Welcome so Welcome remains maximally uncluttered) */}
      {stage !== 'WELCOME' && (
        <header className="border-b border-zinc-900 bg-black px-6 py-4">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-4">
            <span className="font-mono text-base font-bold tracking-wider text-white">
              VOICEEXAM NG
            </span>
            {connector.isSimulated && (
              <span
                className="text-xs font-semibold uppercase tracking-[0.14em] text-amber-300"
                data-testid="environment-label"
              >
                {connector.environmentLabel}
              </span>
            )}
          </div>
        </header>
      )}

      {/* Explicit Speech Availability / Error Alert (never fails silently) */}
      {speechWarning && (
        <div
          role="alert"
          className="border-b border-amber-500/60 bg-amber-950/50 px-6 py-3 text-center text-sm font-semibold text-amber-200"
        >
          {speechWarning}
        </div>
      )}

      {/* Non-duplicating polite live region for short stage/error notices only */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      {stage === 'WELCOME' && (
        <WelcomeStage
          environmentLabel={connector.environmentLabel}
          isSimulated={connector.isSimulated}
          speechRate={speechRate}
          onStart={handleStartFromWelcome}
          onStatusAnnouncement={handleStatusAnnouncement}
        />
      )}

      {stage === 'COURSE_SELECT' && (
        <CourseSelectStage
          connector={connector}
          logger={logger}
          speechRate={speechRate}
          onCourseConfirmed={handleCourseConfirmed}
          onStatusAnnouncement={handleStatusAnnouncement}
        />
      )}

      {stage === 'MATRIC_INPUT' && selectedCourse && (
        <MatricInputStage
          selectedCourse={selectedCourse}
          initialValue={matricNumber}
          speechRate={speechRate}
          onContinue={handleMatricContinue}
          onBack={handleChooseAnotherCourse}
          onStatusAnnouncement={handleStatusAnnouncement}
        />
      )}

      {stage === 'PASSWORD_INPUT' && selectedCourse && (
        <PasswordInputStage
          selectedCourse={selectedCourse}
          matricNumber={matricNumber}
          speechRate={speechRate}
          onSubmitPassword={handlePasswordSubmit}
          onBack={() => setStage('MATRIC_INPUT')}
          onStatusAnnouncement={handleStatusAnnouncement}
        />
      )}

      {stage === 'AUTH_STATUS' && selectedCourse && (
        <AuthStatusStage
          connector={connector}
          logger={logger}
          selectedCourse={selectedCourse}
          matricNumber={matricNumber}
          pendingPasswordRef={pendingPasswordRef}
          speechRate={speechRate}
          onBeginExamination={handleBeginExamination}
          onRetryCredentials={handleRetryCredentials}
          onChooseAnotherCourse={handleChooseAnotherCourse}
          onStatusAnnouncement={handleStatusAnnouncement}
        />
      )}

      {stage === 'EXAM_ACTIVE' && sessionToken && activeAttempt && (
        <ConnectedExamStage
          connector={connector}
          logger={logger}
          sessionToken={sessionToken}
          attempt={activeAttempt}
          speechRate={speechRate}
          leftHandMode={leftHandMode}
          isBrowserOnline={isBrowserOnline}
          onChangeSpeechRate={setSpeechRate}
          onToggleLeftHandMode={() => {
            setLeftHandMode((prev) => {
              const next = !prev;
              logger.log('accessibility_preference_changed', { leftHandMode: next });
              return next;
            });
          }}
          onRestartSession={handleRestartSession}
          onStatusAnnouncement={handleStatusAnnouncement}
        />
      )}
    </div>
  );
}

export default CandidateStationApp;
