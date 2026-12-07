import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCbtQuestionSegments,
  buildConnectedReviewAnnouncement,
  buildConnectedStatusAnnouncement,
  checkAuthoritativeTimeWarning,
  formatCourseCodeForSpeech,
  formatDigitalClock,
} from '../../accessibility/questionAudioRenderer';
import { speechEngine } from '../../audio/speechEngine';
import { toneEngine } from '../../audio/tones';
import {
  buildKeyMap,
  buildSpokenHelpGuide,
  isBlockedBrowserShortcut,
  resolveKeyAction,
} from '../../config/keyMap';
import {
  CbtAttemptMetadata,
  CbtConnectorError,
  CbtQuestion,
  CbtRecordedAnswer,
  CbtSubmitExamResponse,
  CbtTimingState,
  ICbtConnector,
} from '../../cbt/types';
import { ActionName, OptionLetter } from '../../types/exam';
import { StationEventLogger } from '../stationLogger';

interface ConnectedExamStageProps {
  connector: ICbtConnector;
  logger: StationEventLogger;
  sessionToken: string;
  attempt: CbtAttemptMetadata;
  speechRate: number;
  leftHandMode: boolean;
  isBrowserOnline: boolean;
  onChangeSpeechRate: (nextRate: number) => void;
  onToggleLeftHandMode: () => void;
  onRestartSession: () => void;
  onStatusAnnouncement?: (text: string) => void;
}

type ExamSubStage = 'active' | 'review' | 'submitted';
type ConnectionState = 'connected' | 'syncing' | 'checking' | 'error';

const ACTION_TO_LETTER: Partial<Record<ActionName, OptionLetter>> = {
  OPTION_A: 'A',
  OPTION_B: 'B',
  OPTION_C: 'C',
  OPTION_D: 'D',
  OPTION_E: 'E',
};

/**
 * Connected Audio-First Examination Stage.
 *
 * SECURITY & PRIVACY RULES:
 * - Strictly NEVER displays raw question text, option text, or speech transcripts on screen.
 * - Strictly NEVER stores or displays answer keys, marking schemes, or scores.
 * - Strictly NEVER announces "Answer recorded" before authoritative connector acknowledgement.
 * - Strictly NEVER announces final submission success before connector confirmation.
 */
export function ConnectedExamStage({
  connector,
  logger,
  sessionToken,
  attempt,
  speechRate,
  leftHandMode,
  isBrowserOnline,
  onChangeSpeechRate,
  onToggleLeftHandMode,
  onRestartSession,
  onStatusAnnouncement,
}: ConnectedExamStageProps) {
  const keyMap = useMemo(() => buildKeyMap(leftHandMode), [leftHandMode]);
  const keyMapRef = useRef(keyMap);
  keyMapRef.current = keyMap;

  const speechRateRef = useRef(speechRate);
  speechRateRef.current = speechRate;

  const [subStage, setSubStage] = useState<ExamSubStage>(
    attempt.status === 'submitted' ? 'submitted' : 'active'
  );
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentQuestion, setCurrentQuestion] = useState<CbtQuestion | null>(null);
  const [loadingQuestion, setLoadingQuestion] = useState(true);
  const [questionError, setQuestionError] = useState<string | null>(null);

  const [recordedAnswers, setRecordedAnswers] = useState<Record<string, CbtRecordedAnswer>>(
    () => ({ ...attempt.recordedAnswers })
  );
  const [previewedOption, setPreviewedOption] = useState<OptionLetter | null>(null);
  const [pendingSubmitConfirm, setPendingSubmitConfirm] = useState(false);

  const [connectionState, setConnectionState] = useState<ConnectionState>('connected');
  const [syncNotice, setSyncNotice] = useState<string>('Ready');
  const [submissionResult, setSubmissionResult] = useState<CbtSubmitExamResponse | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Authoritative timing state synced from connector responses
  const [remainingSeconds, setRemainingSeconds] = useState<number>(attempt.timing.remainingSeconds);
  const expiresAtMsRef = useRef<number>(Date.parse(attempt.timing.expiresAtIso));
  const clockOffsetMsRef = useRef<number>(Date.parse(attempt.timing.serverNowIso) - Date.now());
  const durationSecondsRef = useRef<number>(attempt.timing.durationSeconds);
  const announcedWarningsRef = useRef<Set<string>>(new Set());
  const expiryHandledRef = useRef<boolean>(false);

  // Maps questionIndex -> questionId as questions are visited so review knows unanswered slots
  const questionIdByIndexRef = useRef<Record<number, string>>({});

  // Operation locks & idempotency keys
  const isSubmittingAnswerRef = useRef(false);
  const isSubmittingExamRef = useRef(false);
  const opCounterRef = useRef(0);
  const pendingFinalSubmitKeyRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  // Latest-value refs for stable keyboard handler
  const subStageRef = useRef(subStage);
  subStageRef.current = subStage;
  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;
  const currentQuestionRef = useRef(currentQuestion);
  currentQuestionRef.current = currentQuestion;
  const loadingQuestionRef = useRef(loadingQuestion);
  loadingQuestionRef.current = loadingQuestion;
  const questionErrorRef = useRef(questionError);
  questionErrorRef.current = questionError;
  const recordedAnswersRef = useRef(recordedAnswers);
  recordedAnswersRef.current = recordedAnswers;
  const previewedOptionRef = useRef(previewedOption);
  previewedOptionRef.current = previewedOption;
  const pendingSubmitConfirmRef = useRef(pendingSubmitConfirm);
  pendingSubmitConfirmRef.current = pendingSubmitConfirm;
  const remainingSecondsRef = useRef(remainingSeconds);
  remainingSecondsRef.current = remainingSeconds;
  const submitErrorRef = useRef(submitError);
  submitErrorRef.current = submitError;

  const syncTiming = useCallback((timing: CbtTimingState) => {
    const serverNowMs = Date.parse(timing.serverNowIso);
    const expiresMs = Date.parse(timing.expiresAtIso);
    if (!Number.isNaN(serverNowMs) && !Number.isNaN(expiresMs)) {
      clockOffsetMsRef.current = serverNowMs - Date.now();
      expiresAtMsRef.current = expiresMs;
      durationSecondsRef.current = timing.durationSeconds;
      const computed = Math.max(0, Math.ceil((expiresMs - (Date.now() + clockOffsetMsRef.current)) / 1000));
      setRemainingSeconds(computed);
    } else {
      setRemainingSeconds(Math.max(0, timing.remainingSeconds));
    }
  }, []);

  const getUnansweredIndices = useCallback((): number[] => {
    const unanswered: number[] = [];
    for (let i = 0; i < attempt.totalQuestions; i += 1) {
      const qId = questionIdByIndexRef.current[i];
      if (!qId || !recordedAnswersRef.current[qId]) {
        unanswered.push(i);
      }
    }
    return unanswered;
  }, [attempt.totalQuestions]);

  const loadQuestionAtIndex = useCallback(
    async (index: number, prefixAnnouncement?: string) => {
      setLoadingQuestion(true);
      setQuestionError(null);
      setPreviewedOption(null);
      setPendingSubmitConfirm(false);
      setConnectionState('syncing');
      setSyncNotice(`Loading Question ${index + 1}...`);
      setCurrentIndex(index);

      try {
        const question = await connector.getQuestion(sessionToken, attempt.attemptId, index);
        if (!mountedRef.current) return;

        questionIdByIndexRef.current[question.index] = question.questionId;
        setCurrentQuestion(question);
        setLoadingQuestion(false);
        setConnectionState('connected');
        setSyncNotice('Connected');
        logger.log('question_fetched', { index: question.index, questionId: question.questionId });

        const recorded = recordedAnswersRef.current[question.questionId]?.optionLabel;
        const segments = buildCbtQuestionSegments(
          question,
          attempt.totalQuestions,
          recorded,
          prefixAnnouncement
        );
        void speechEngine.speakSequence(segments, { rate: speechRateRef.current });
      } catch (err) {
        if (!mountedRef.current) return;
        const msg =
          'We could not retrieve the next question from the examination system. Press Repeat or Enter to try again.';
        setLoadingQuestion(false);
        setQuestionError(msg);
        setConnectionState('error');
        setSyncNotice('Question retrieval failed');
        logger.log('question_fetch_failed', {
          index,
          code: err instanceof CbtConnectorError ? err.code : 'UNKNOWN',
        });
        onStatusAnnouncement?.(msg);
        void toneEngine.playErrorTone();
        void speechEngine.speak(msg, { rate: speechRateRef.current });
      }
    },
    [attempt.attemptId, attempt.totalQuestions, connector, logger, onStatusAnnouncement, sessionToken]
  );

  // Initial exam start: fetch Question 1 and speak brief start confirmation
  useEffect(() => {
    mountedRef.current = true;
    logger.log('attempt_started', {
      attemptId: attempt.attemptId,
      courseCode: attempt.courseCode,
    });

    const spokenCode = formatCourseCodeForSpeech(attempt.courseCode);
    onStatusAnnouncement?.(`${attempt.courseCode} examination started.`);
    void loadQuestionAtIndex(
      0,
      `Starting ${spokenCode} examination. Press Space at any time for the key guide.`
    );

    return () => {
      mountedRef.current = false;
      speechEngine.stop();
    };
  }, [attempt.attemptId, attempt.courseCode, loadQuestionAtIndex, logger, onStatusAnnouncement]);

  const enterReviewStage = useCallback(() => {
    setSubStage('review');
    setPreviewedOption(null);
    setPendingSubmitConfirm(false);
    logger.log('review_entered', {
      answeredCount: Object.keys(recordedAnswersRef.current).length,
      totalQuestions: attempt.totalQuestions,
    });

    const unansweredNumbers = getUnansweredIndices().map((idx) => idx + 1);
    const announcement = buildConnectedReviewAnnouncement(
      attempt.totalQuestions,
      Object.keys(recordedAnswersRef.current).length,
      unansweredNumbers,
      keyMapRef.current
    );
    onStatusAnnouncement?.('Review stage entered. Press Enter twice to submit.');
    void toneEngine.playNavigationTone();
    void speechEngine.speak(announcement, { rate: speechRateRef.current });
  }, [attempt.totalQuestions, getUnansweredIndices, logger, onStatusAnnouncement]);

  const finalizeSubmittedUI = useCallback(
    (result: CbtSubmitExamResponse) => {
      setSubmissionResult(result);
      setSubStage('submitted');
      setSubmitError(null);
      setPendingSubmitConfirm(false);
      setPreviewedOption(null);
      setConnectionState('connected');
      setSyncNotice('Submitted');
      pendingFinalSubmitKeyRef.current = null;

      const spoken = 'Your examination has been successfully submitted. Thank you.';
      onStatusAnnouncement?.(spoken);
      void toneEngine.playSubmitTone();
      void speechEngine.speak(spoken, { rate: speechRateRef.current });
    },
    [onStatusAnnouncement]
  );

  const performFinalSubmission = useCallback(
    async (triggeredByExpiry = false) => {
      if (isSubmittingExamRef.current || subStageRef.current === 'submitted') return;
      isSubmittingExamRef.current = true;
      setConnectionState('syncing');
      setSubmitError(null);
      setSyncNotice('Submitting examination...');

      if (!pendingFinalSubmitKeyRef.current) {
        opCounterRef.current += 1;
        pendingFinalSubmitKeyRef.current = `submit-${attempt.attemptId}-${Date.now()}-${opCounterRef.current}`;
      }
      const idempotencyKey = pendingFinalSubmitKeyRef.current;

      logger.log('submit_sent', { triggeredByExpiry });

      try {
        const res = await connector.submitExamination(
          sessionToken,
          attempt.attemptId,
          idempotencyKey
        );
        if (!mountedRef.current) return;

        if (res.submitted === true) {
          logger.log('submit_confirmed', { confirmationRef: res.confirmationRef });
          finalizeSubmittedUI(res);
          return;
        }
      } catch (err) {
        if (!mountedRef.current) return;
        logger.log('submit_failed', {
          code: err instanceof CbtConnectorError ? err.code : 'UNKNOWN',
        });

        setConnectionState('checking');
        setSyncNotice('Checking submission status...');
        const checkMsg =
          'Your examination has not yet been confirmed as submitted. Please wait while we check the examination system.';
        onStatusAnnouncement?.(checkMsg);
        void speechEngine.speak(checkMsg, { rate: speechRateRef.current });

        try {
          const state = await connector.getAttemptState(sessionToken, attempt.attemptId);
          if (!mountedRef.current) return;

          setRecordedAnswers({ ...state.recordedAnswers });
          syncTiming(state.timing);

          if (state.status === 'submitted') {
            logger.log('submit_reconciled', { submitted: true });
            finalizeSubmittedUI({
              submitted: true,
              attemptId: state.attemptId,
              submittedAtIso: state.submittedAtIso ?? state.timing.serverNowIso,
              confirmationRef: state.confirmationRef ?? `RECONCILED-${state.attemptId}`,
            });
            return;
          }

          logger.log('submit_reconciled', { submitted: false });
          const retryMsg =
            'Your examination has not been submitted yet. Press Enter to try submitting again.';
          setPendingSubmitConfirm(false);
          setConnectionState('error');
          setSubmitError(retryMsg);
          setSyncNotice('Submission not confirmed — press Enter to retry');
          onStatusAnnouncement?.(retryMsg);
          void toneEngine.playErrorTone();
          void speechEngine.speak(retryMsg, { rate: speechRateRef.current });
        } catch {
          if (!mountedRef.current) return;
          logger.log('submit_reconciled', { submitted: 'unknown' });
          const retryMsg =
            'Your examination has not been confirmed as submitted. Press Enter to try submitting again.';
          setPendingSubmitConfirm(false);
          setConnectionState('error');
          setSubmitError(retryMsg);
          setSyncNotice('Connection error during submission — press Enter to retry');
          onStatusAnnouncement?.(retryMsg);
          void toneEngine.playErrorTone();
          void speechEngine.speak(retryMsg, { rate: speechRateRef.current });
        }
      } finally {
        isSubmittingExamRef.current = false;
      }
    },
    [attempt.attemptId, connector, finalizeSubmittedUI, logger, onStatusAnnouncement, sessionToken, syncTiming]
  );

  // Authoritative countdown timer & time warning milestones
  useEffect(() => {
    if (subStage === 'submitted') return;

    const timerId = window.setInterval(() => {
      const serverNowApprox = Date.now() + clockOffsetMsRef.current;
      const nextRemaining = Math.max(0, Math.ceil((expiresAtMsRef.current - serverNowApprox) / 1000));
      setRemainingSeconds(nextRemaining);

      if (nextRemaining > 0) {
        const warning = checkAuthoritativeTimeWarning(
          durationSecondsRef.current,
          nextRemaining,
          announcedWarningsRef.current
        );
        if (warning) {
          announcedWarningsRef.current.add(warning.key);
          logger.log('time_warning', { milestone: warning.key, remainingSeconds: nextRemaining });
          void toneEngine.playTimeWarningTone().then(() => {
            if (!mountedRef.current) return;
            void speechEngine.speak(warning.spokenMessage, {
              rate: speechRateRef.current,
              interrupt: false,
            });
          });
        }
        return;
      }

      if (nextRemaining <= 0 && !expiryHandledRef.current) {
        expiryHandledRef.current = true;
        logger.log('exam_expired', { attemptId: attempt.attemptId });
        void (async () => {
          try {
            const state = await connector.getAttemptState(sessionToken, attempt.attemptId);
            if (!mountedRef.current) return;
            syncTiming(state.timing);
            if (!state.timing.isExpired && state.status === 'in_progress') {
              // Server clock still has time left; unlock expiry guard
              expiryHandledRef.current = false;
              return;
            }
            if (state.status === 'submitted') {
              finalizeSubmittedUI({
                submitted: true,
                attemptId: state.attemptId,
                submittedAtIso: state.submittedAtIso ?? state.timing.serverNowIso,
                confirmationRef: state.confirmationRef ?? `EXPIRED-${state.attemptId}`,
              });
              return;
            }
            void speechEngine.speak(
              'Examination time has expired. Submitting your examination now.',
              { rate: speechRateRef.current }
            );
            await performFinalSubmission(true);
          } catch {
            if (!mountedRef.current) return;
            void performFinalSubmission(true);
          }
        })();
      }
    }, 1000);

    return () => window.clearInterval(timerId);
  }, [
    attempt.attemptId,
    connector,
    finalizeSubmittedUI,
    logger,
    performFinalSubmission,
    sessionToken,
    subStage,
    syncTiming,
  ]);

  const handleOptionPress = useCallback(
    async (letter: OptionLetter) => {
      if (subStageRef.current !== 'active' || loadingQuestionRef.current || isSubmittingAnswerRef.current) {
        return;
      }
      const question = currentQuestionRef.current;
      if (!question) return;

      setPendingSubmitConfirm(false);
      setSubmitError(null);

      // True/False strictly limits options to A and B
      if (question.type === 'truefalse' && letter !== 'A' && letter !== 'B') {
        void toneEngine.playErrorTone();
        void speechEngine.speak(
          'This is a True or False question. Only Option A for True and Option B for False are available.',
          { rate: speechRateRef.current }
        );
        return;
      }

      const option = question.options.find((o) => o.label === letter);
      if (!option) {
        const lastLabel = question.options[question.options.length - 1]?.label ?? 'D';
        void toneEngine.playErrorTone();
        void speechEngine.speak(
          `Option ${letter} is not available for this question. Valid options are A to ${lastLabel}.`,
          { rate: speechRateRef.current }
        );
        return;
      }

      // First press = PREVIEW ONLY (never recorded)
      if (previewedOptionRef.current !== letter) {
        previewedOptionRef.current = letter;
        setPreviewedOption(letter);
        setSyncNotice(`Previewing Option ${letter} — press again to confirm`);
        logger.log('option_previewed', {
          questionId: question.questionId,
          optionLabel: letter,
        });

        const optSpoken = option.spokenOverride?.trim() || option.text;
        await toneEngine.playOptionTone(letter);
        if (!mountedRef.current || previewedOptionRef.current !== letter) return;
        void speechEngine.speak(
          `Option ${letter}: ${optSpoken}. Press the same key again to confirm.`,
          { rate: speechRateRef.current }
        );
        return;
      }

      // Second consecutive press = CONFIRM & SUBMIT TO CBT CONNECTOR
      const existingRecorded = recordedAnswersRef.current[question.questionId];
      if (!attempt.rules.allowAnswerChange && existingRecorded) {
        setPreviewedOption(null);
        void toneEngine.playErrorTone();
        void speechEngine.speak(
          'Changing a recorded answer is not allowed in this examination.',
          { rate: speechRateRef.current }
        );
        return;
      }

      isSubmittingAnswerRef.current = true;
      previewedOptionRef.current = null;
      setPreviewedOption(null);
      setConnectionState('syncing');
      setSyncNotice(`Recording Option ${letter}...`);
      opCounterRef.current += 1;
      const idempotencyKey = `ans-${attempt.attemptId}-${question.questionId}-${option.optionId}-${Date.now()}-${opCounterRef.current}`;

      logger.log('answer_submit_sent', {
        questionId: question.questionId,
        optionLabel: letter,
      });

      try {
        const response = await connector.submitAnswer(sessionToken, {
          attemptId: attempt.attemptId,
          questionId: question.questionId,
          optionId: option.optionId,
          optionLabel: letter,
          idempotencyKey,
        });

        if (!mountedRef.current) return;

        // Only update recorded state & announce success AFTER authoritative acknowledgement
        if (response.acknowledged === true) {
          isSubmittingAnswerRef.current = false;
          setRecordedAnswers((prev) => ({
            ...prev,
            [response.questionId]: {
              questionId: response.questionId,
              optionId: response.optionId,
              optionLabel: response.optionLabel,
              recordedAtIso: response.recordedAtIso,
            },
          }));
          syncTiming(response.timing);
          setConnectionState('connected');
          setSyncNotice(`Option ${response.optionLabel} recorded`);
          logger.log('answer_acknowledged', {
            questionId: response.questionId,
            optionLabel: response.optionLabel,
          });
          void toneEngine.playConfirmTone().then(() => {
            if (!mountedRef.current) return;
            void speechEngine.speak(`Answer recorded. Option ${response.optionLabel}.`, {
              rate: speechRateRef.current,
            });
          });
        }
      } catch (err) {
        if (!mountedRef.current) return;

        logger.log('answer_submit_failed', {
          questionId: question.questionId,
          optionLabel: letter,
          code: err instanceof CbtConnectorError ? err.code : 'UNKNOWN',
        });

        if (err instanceof CbtConnectorError && err.code === 'RULE_VIOLATION') {
          isSubmittingAnswerRef.current = false;
          setConnectionState('connected');
          setSyncNotice('Answer change not allowed');
          void toneEngine.playErrorTone();
          void speechEngine.speak(err.message, { rate: speechRateRef.current });
          return;
        }

        // Uncertain ACK or connection failure: reconcile with authoritative server state
        setConnectionState('checking');
        setSyncNotice('Checking examination system...');
        const checkingMsg =
          'I could not confirm whether your answer was recorded. Checking the examination system.';
        onStatusAnnouncement?.(checkingMsg);
        void speechEngine.speak(checkingMsg, { rate: speechRateRef.current });

        try {
          const state = await connector.getAttemptState(sessionToken, attempt.attemptId);
          if (!mountedRef.current) return;
          isSubmittingAnswerRef.current = false;

          setRecordedAnswers({ ...state.recordedAnswers });
          syncTiming(state.timing);

          if (state.status === 'submitted') {
            finalizeSubmittedUI({
              submitted: true,
              attemptId: state.attemptId,
              submittedAtIso: state.submittedAtIso ?? state.timing.serverNowIso,
              confirmationRef: state.confirmationRef ?? `CLOSED-${state.attemptId}`,
            });
            return;
          }

          const serverAnswer = state.recordedAnswers[question.questionId];
          if (serverAnswer && serverAnswer.optionId === option.optionId) {
            setConnectionState('connected');
            setSyncNotice(`Option ${serverAnswer.optionLabel} confirmed`);
            logger.log('answer_reconciled', {
              questionId: question.questionId,
              optionLabel: serverAnswer.optionLabel,
              recorded: true,
            });
            void toneEngine.playConfirmTone().then(() => {
              if (!mountedRef.current) return;
              void speechEngine.speak('Your answer has been recorded.', {
                rate: speechRateRef.current,
              });
            });
          } else {
            setConnectionState('error');
            setSyncNotice('Answer not confirmed — please try again');
            logger.log('answer_reconciled', {
              questionId: question.questionId,
              optionLabel: letter,
              recorded: false,
            });
            void toneEngine.playErrorTone().then(() => {
              if (!mountedRef.current) return;
              void speechEngine.speak('Your answer has not been confirmed. Please try again.', {
                rate: speechRateRef.current,
              });
            });
          }
        } catch {
          if (!mountedRef.current) return;
          isSubmittingAnswerRef.current = false;
          setConnectionState('error');
          setSyncNotice('Connection error — answer not confirmed');
          logger.log('answer_reconciled', {
            questionId: question.questionId,
            optionLabel: letter,
            recorded: 'unknown',
          });
          void toneEngine.playErrorTone().then(() => {
            if (!mountedRef.current) return;
            void speechEngine.speak('Your answer has not been confirmed. Please try again.', {
              rate: speechRateRef.current,
            });
          });
        }
      } finally {
        isSubmittingAnswerRef.current = false;
      }
    },
    [
      attempt.attemptId,
      attempt.rules.allowAnswerChange,
      connector,
      finalizeSubmittedUI,
      logger,
      onStatusAnnouncement,
      sessionToken,
      syncTiming,
    ]
  );

  // Active examination home-row keyboard handler
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (subStageRef.current === 'submitted') {
        if (event.code === 'Space' || event.code === 'KeyK') {
          event.preventDefault();
          void speechEngine.speak(
            'Your examination has been successfully submitted. Thank you.',
            { rate: speechRateRef.current }
          );
        }
        return;
      }

      if (isBlockedBrowserShortcut(event)) {
        event.preventDefault();
        return;
      }

      if (event.repeat) {
        event.preventDefault();
        return;
      }

      if (event.code === 'Escape') {
        event.preventDefault();
        if (pendingSubmitConfirmRef.current) {
          setPendingSubmitConfirm(false);
          void toneEngine.playNavigationTone();
          void speechEngine.speak('Submission cancelled.', { rate: speechRateRef.current });
        } else if (previewedOptionRef.current) {
          setPreviewedOption(null);
          void toneEngine.playNavigationTone();
          void speechEngine.speak('Option preview cancelled.', { rate: speechRateRef.current });
        }
        return;
      }

      const action = resolveKeyAction(event, keyMapRef.current);
      if (!action) {
        // Ignore pure modifier keys without annoying error tones
        if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) {
          return;
        }
        event.preventDefault();
        void toneEngine.playErrorTone();
        void speechEngine.speak('Unused key. Press Space for the key guide.', {
          rate: speechRateRef.current,
        });
        return;
      }

      event.preventDefault();

      // Speed controls always work
      if (action === 'SPEED_UP') {
        const next = Math.min(1.8, Math.round((speechRateRef.current + 0.1) * 10) / 10);
        onChangeSpeechRate(next);
        logger.log('accessibility_preference_changed', { speechRate: next });
        void speechEngine.speak(`Speech speed ${Math.round(next * 100)} percent.`, {
          rate: next,
        });
        return;
      }

      if (action === 'SPEED_DOWN') {
        const next = Math.max(0.6, Math.round((speechRateRef.current - 0.1) * 10) / 10);
        onChangeSpeechRate(next);
        logger.log('accessibility_preference_changed', { speechRate: next });
        void speechEngine.speak(`Speech speed ${Math.round(next * 100)} percent.`, {
          rate: next,
        });
        return;
      }

      if (action === 'HELP') {
        const guide = buildSpokenHelpGuide(keyMapRef.current, {
          allowBackwardNavigation: attempt.rules.allowBackwardNavigation,
          allowReviewStage: attempt.rules.allowReviewStage,
        });
        void speechEngine.speak(guide, { rate: speechRateRef.current });
        return;
      }

      if (action === 'STATUS') {
        const statusText = buildConnectedStatusAnnouncement({
          attempt,
          currentQuestionIndex: currentIndexRef.current,
          inReview: subStageRef.current === 'review',
          recordedAnswers: recordedAnswersRef.current,
          currentQuestionId: currentQuestionRef.current?.questionId,
          remainingSeconds: remainingSecondsRef.current,
        });
        void speechEngine.speak(statusText, { rate: speechRateRef.current });
        return;
      }

      // Option keys A–E
      const letter = ACTION_TO_LETTER[action];
      if (letter) {
        void handleOptionPress(letter);
        return;
      }

      if (action === 'REPEAT_QUESTION') {
        if (questionErrorRef.current) {
          void loadQuestionAtIndex(currentIndexRef.current);
          return;
        }
        if (pendingSubmitConfirmRef.current) {
          void speechEngine.speak(
            'You are about to submit your examination. Press Enter again to confirm.',
            { rate: speechRateRef.current }
          );
          return;
        }
        if (subStageRef.current === 'review') {
          const unanswered = getUnansweredIndices().map((idx) => idx + 1);
          void speechEngine.speak(
            buildConnectedReviewAnnouncement(
              attempt.totalQuestions,
              Object.keys(recordedAnswersRef.current).length,
              unanswered,
              keyMapRef.current
            ),
            { rate: speechRateRef.current }
          );
          return;
        }
        const q = currentQuestionRef.current;
        if (q) {
          const recorded = recordedAnswersRef.current[q.questionId]?.optionLabel;
          void speechEngine.speakSequence(
            buildCbtQuestionSegments(q, attempt.totalQuestions, recorded),
            { rate: speechRateRef.current }
          );
        }
        return;
      }

      if (action === 'NEXT_QUESTION') {
        if (isSubmittingAnswerRef.current || isSubmittingExamRef.current) return;
        setPendingSubmitConfirm(false);
        setPreviewedOption(null);

        if (subStageRef.current === 'review') {
          const unanswered = getUnansweredIndices();
          if (unanswered.length === 0) {
            void speechEngine.speak(
              'All questions have recorded answers. Press Enter twice to submit your examination.',
              { rate: speechRateRef.current }
            );
            return;
          }
          const targetIdx = unanswered[0];
          setSubStage('active');
          logger.log('navigation_next', { toIndex: targetIdx, fromReview: true });
          void toneEngine.playNavigationTone();
          void loadQuestionAtIndex(targetIdx, `Jumping to unanswered question ${targetIdx + 1}.`);
          return;
        }

        if (currentIndexRef.current + 1 < attempt.totalQuestions) {
          const nextIdx = currentIndexRef.current + 1;
          logger.log('navigation_next', { toIndex: nextIdx });
          void toneEngine.playNavigationTone();
          void loadQuestionAtIndex(nextIdx);
          return;
        }

        if (attempt.rules.allowReviewStage) {
          enterReviewStage();
        } else {
          void speechEngine.speak(
            'You are on the final question. Press Enter twice to submit your examination.',
            { rate: speechRateRef.current }
          );
        }
        return;
      }

      if (action === 'PREV_QUESTION') {
        if (isSubmittingAnswerRef.current || isSubmittingExamRef.current) return;
        setPendingSubmitConfirm(false);
        setPreviewedOption(null);

        if (!attempt.rules.allowBackwardNavigation) {
          logger.log('navigation_blocked', { direction: 'prev' });
          void toneEngine.playErrorTone();
          void speechEngine.speak(
            'Previous question navigation is not allowed in this examination.',
            { rate: speechRateRef.current }
          );
          return;
        }

        if (subStageRef.current === 'review') {
          const lastIdx = attempt.totalQuestions - 1;
          setSubStage('active');
          logger.log('navigation_prev', { toIndex: lastIdx, fromReview: true });
          void toneEngine.playNavigationTone();
          void loadQuestionAtIndex(lastIdx);
          return;
        }

        if (currentIndexRef.current > 0) {
          const prevIdx = currentIndexRef.current - 1;
          logger.log('navigation_prev', { toIndex: prevIdx });
          void toneEngine.playNavigationTone();
          void loadQuestionAtIndex(prevIdx);
          return;
        }

        void toneEngine.playErrorTone();
        void speechEngine.speak('You are already on the first question.', {
          rate: speechRateRef.current,
        });
        return;
      }

      if (action === 'SUBMIT_CONFIRM') {
        if (questionErrorRef.current) {
          void loadQuestionAtIndex(currentIndexRef.current);
          return;
        }

        if (submitErrorRef.current) {
          void performFinalSubmission(false);
          return;
        }

        if (!pendingSubmitConfirmRef.current) {
          pendingSubmitConfirmRef.current = true;
          setPendingSubmitConfirm(true);
          previewedOptionRef.current = null;
          setPreviewedOption(null);
          logger.log('submit_confirm_prompted', {
            answeredCount: Object.keys(recordedAnswersRef.current).length,
          });
          void toneEngine.playNavigationTone();
          void speechEngine.speak(
            'You are about to submit your examination. Press Enter again to confirm.',
            { rate: speechRateRef.current }
          );
          return;
        }

        void performFinalSubmission(false);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    attempt,
    enterReviewStage,
    getUnansweredIndices,
    handleOptionPress,
    loadQuestionAtIndex,
    logger,
    onChangeSpeechRate,
    performFinalSubmission,
  ]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen restrictions in embedded frames
    }
  };

  const currentRecordedLetter = currentQuestion
    ? recordedAnswers[currentQuestion.questionId]?.optionLabel
    : undefined;
  const answeredCount = Object.keys(recordedAnswers).length;

  const connectionDisplay = !isBrowserOnline
    ? 'Offline'
    : connectionState === 'connected'
    ? 'Connected'
    : connectionState === 'syncing'
    ? 'Syncing'
    : connectionState === 'checking'
    ? 'Checking System'
    : 'Attention Needed';

  if (subStage === 'submitted') {
    return (
      <main
        className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center"
        aria-labelledby="submitted-heading"
      >
        <div className="w-full max-w-xl space-y-8 rounded-xl border-2 border-emerald-400 bg-zinc-950 p-10">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-300">
            Examination Submitted
          </p>
          <h1 id="submitted-heading" className="text-3xl font-bold text-white sm:text-4xl">
            Your Examination Has Been Successfully Submitted
          </h1>
          <p className="text-lg text-zinc-200">
            Thank you. Your responses have been received by the examination system.
          </p>

          <dl className="grid grid-cols-2 gap-4 border-y border-zinc-800 py-5 text-left">
            <div>
              <dt className="text-xs uppercase tracking-wide text-zinc-400">Course</dt>
              <dd className="mt-1 font-mono text-xl font-bold text-white">{attempt.courseCode}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-zinc-400">Answered</dt>
              <dd className="mt-1 font-mono text-xl font-bold tabular-nums text-white">
                {answeredCount} / {attempt.totalQuestions}
              </dd>
            </div>
            {submissionResult?.confirmationRef && (
              <div className="col-span-2">
                <dt className="text-xs uppercase tracking-wide text-zinc-400">
                  Confirmation Reference
                </dt>
                <dd className="mt-1 font-mono text-base font-semibold text-emerald-300">
                  {submissionResult.confirmationRef}
                </dd>
              </div>
            )}
          </dl>

          <button
            type="button"
            onClick={onRestartSession}
            className="w-full rounded-xl bg-white px-6 py-4 text-lg font-bold text-black hover:bg-zinc-200 focus:outline-none focus:ring-4 focus:ring-amber-400"
          >
            Return to Start
          </button>
        </div>
      </main>
    );
  }

  return (
    <main
      className="flex flex-1 flex-col justify-between px-6 py-8"
      aria-labelledby="exam-stage-heading"
    >
      {/* Minimal High-Contrast Operational Telemetry — ZERO Question/Option Text */}
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center space-y-8">
        <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-zinc-800 pb-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
              {subStage === 'review'
                ? 'Review Stage'
                : pendingSubmitConfirm
                ? 'Confirm Submission'
                : 'Examination in Progress'}
            </p>
            <h1 id="exam-stage-heading" className="mt-1 font-mono text-3xl font-bold text-white">
              {attempt.courseCode}
            </h1>
          </div>

          <div className="text-right">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
              Time Remaining
            </p>
            <p
              className={`mt-1 font-mono text-4xl font-bold tabular-nums ${
                remainingSeconds <= 300 ? 'text-amber-300' : 'text-white'
              }`}
              data-testid="exam-countdown"
            >
              {formatDigitalClock(remainingSeconds)}
            </p>
          </div>
        </div>

        {/* Core Focal Status Grid */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-6">
            <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
              Position
            </p>
            <p className="mt-2 font-mono text-3xl font-bold tabular-nums text-white" data-testid="question-position">
              {subStage === 'review'
                ? 'Review'
                : `${currentIndex + 1} / ${attempt.totalQuestions}`}
            </p>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-6">
            <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
              Recorded Answer
            </p>
            <p
              className="mt-2 font-mono text-3xl font-bold text-emerald-300"
              data-testid="recorded-answer"
            >
              {subStage === 'review'
                ? `${answeredCount} / ${attempt.totalQuestions}`
                : currentRecordedLetter
                ? `Option ${currentRecordedLetter}`
                : 'None'}
            </p>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-6">
            <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
              Preview / Sync
            </p>
            <p className="mt-2 font-mono text-2xl font-bold text-amber-300" data-testid="preview-state">
              {previewedOption ? `Option ${previewedOption}` : connectionDisplay}
            </p>
          </div>
        </div>

        {/* Concise Operational Status Notice (never question text) */}
        <div
          className={`rounded-xl border p-5 text-center ${
            questionError || submitError || connectionState === 'error'
              ? 'border-amber-400 bg-amber-950/30 text-amber-200'
              : pendingSubmitConfirm
              ? 'border-emerald-400 bg-emerald-950/30 text-emerald-200'
              : 'border-zinc-800 bg-zinc-950 text-zinc-300'
          }`}
          data-testid="exam-sync-notice"
        >
          <p className="text-base font-semibold">
            {questionError
              ? questionError
              : submitError
              ? submitError
              : pendingSubmitConfirm
              ? 'Press Enter again to confirm final submission, or Escape to cancel.'
              : loadingQuestion
              ? 'Retrieving question from the examination system...'
              : syncNotice}
          </p>
        </div>

        <p className="text-center text-sm text-zinc-400">
          Audio-only examination mode · Press <kbd className="rounded border border-zinc-700 px-1.5 py-0.5 font-mono text-zinc-200">Space</kbd> for spoken key guide
          {' · '}
          <kbd className="rounded border border-zinc-700 px-1.5 py-0.5 font-mono text-zinc-200">;</kbd> for status
        </p>
      </div>

      {/* Minimal Accessibility Preference Footer */}
      <footer className="mx-auto mt-8 flex w-full max-w-3xl flex-wrap items-center justify-between gap-3 border-t border-zinc-900 pt-4 text-xs text-zinc-400">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onToggleLeftHandMode}
            tabIndex={-1}
            className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-semibold text-zinc-200 hover:border-zinc-600"
          >
            Layout: {leftHandMode ? 'Left-Hand' : 'Standard'}
          </button>

          <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1">
            <span className="px-1 text-zinc-400">Speed</span>
            <button
              type="button"
              tabIndex={-1}
              onClick={() =>
                onChangeSpeechRate(Math.max(0.6, Math.round((speechRate - 0.1) * 10) / 10))
              }
              className="rounded px-2 py-1 font-mono font-bold text-zinc-200 hover:bg-zinc-800"
              aria-label="Decrease speech speed"
            >
              -
            </button>
            <span className="w-12 text-center font-mono tabular-nums text-white">
              {Math.round(speechRate * 100)}%
            </span>
            <button
              type="button"
              tabIndex={-1}
              onClick={() =>
                onChangeSpeechRate(Math.min(1.8, Math.round((speechRate + 0.1) * 10) / 10))
              }
              className="rounded px-2 py-1 font-mono font-bold text-zinc-200 hover:bg-zinc-800"
              aria-label="Increase speech speed"
            >
              +
            </button>
          </div>
        </div>

        <button
          type="button"
          tabIndex={-1}
          onClick={() => void toggleFullscreen()}
          className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-semibold text-zinc-200 hover:border-zinc-600"
        >
          Fullscreen
        </button>
      </footer>
    </main>
  );
}
