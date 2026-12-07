import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Maximize2, Pause, Play, ShieldAlert, Volume2, VolumeX } from 'lucide-react';
import { speechEngine } from '../audio/speechEngine';
import { toneEngine } from '../audio/tones';
import {
  buildKeyMap,
  buildSpokenHelpGuide,
  isBlockedBrowserShortcut,
  resolveKeyAction,
} from '../config/keyMap';
import { buildPracticeExam } from '../data/sampleExam';
import {
  actionToOptionLetter,
  buildQuestionReadSegments,
  buildReviewAnnouncement,
  buildStatusAnnouncement,
  findNextUnansweredIndex,
  getOptionText,
} from '../engine/examStateMachine';
import {
  ActiveExamSession,
  EventLogType,
  InvigilatorSettings,
  OptionLetter,
} from '../types/exam';
import { formatDurationMMSS } from '../utils/exportResults';
import { PinModal } from './PinModal';

interface CandidateViewProps {
  session: ActiveExamSession;
  settings: InvigilatorSettings;
  isResumedSession: boolean;
  sealedExportFileName?: string;
  onReexportSealedResults?: () => void;
  onUpdateSettings: (partial: Partial<InvigilatorSettings>) => void;
  onLogEvent: (
    type: EventLogType,
    payload?: {
      questionId?: string;
      questionNumber?: number;
      detail?: string;
      meta?: Record<string, string | number | boolean | null>;
    }
  ) => void;
  onConfirmAnswer: (questionId: string, letter: OptionLetter) => { previous?: OptionLetter };
  onNavigate: (newIndex: number, newPhase?: ActiveExamSession['phase']) => void;
  onSetPhase: (phase: ActiveExamSession['phase']) => void;
  onStartRealExamFromPractice: () => void;
  onSubmitExam: (reason: 'candidate_submit' | 'time_expired' | 'invigilator_ended') => void;
  onUnlockResults: () => void;
  onExitToSetup: () => void;
}

const IGNORED_MODIFIER_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'NumLock',
  'ScrollLock',
]);

export const CandidateView: React.FC<CandidateViewProps> = ({
  session,
  settings,
  isResumedSession,
  sealedExportFileName,
  onReexportSealedResults,
  onUpdateSettings,
  onLogEvent,
  onConfirmAnswer,
  onNavigate,
  onSetPhase,
  onStartRealExamFromPractice,
  onSubmitExam,
  onUnlockResults,
  onExitToSetup,
}) => {
  const keyMap = useMemo(
    () => buildKeyMap(settings.leftHandMode, settings.customKeyBindings),
    [settings.leftHandMode, settings.customKeyBindings]
  );

  // Guided 3-question practice exam (never recorded in actual exam results)
  const practiceExam = useMemo(() => buildPracticeExam(keyMap), [keyMap]);
  const [practiceIndex, setPracticeIndex] = useState(0);
  const [practiceAnswers, setPracticeAnswers] = useState<Record<string, OptionLetter>>({});

  // Unconfirmed option preview (cleared on confirm or navigation)
  const [previewOption, setPreviewOption] = useState<OptionLetter | null>(null);

  // Visual speech monitor for sighted invigilator only
  const [lastSpoken, setLastSpoken] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);

  // Fullscreen & Invigilator PIN modal states
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pinAction, setPinAction] = useState<'menu' | 'results' | null>(null);
  const [showInvigilatorDrawer, setShowInvigilatorDrawer] = useState(false);

  // Track whether we already spoke the initial intro for the current phase
  const hasSpokenIntroRef = useRef<string | null>(null);

  const isPractice = session.phase === 'PRACTICE_ACTIVE' || session.phase === 'PRACTICE_COMPLETE';
  const activeQuestions = isPractice ? practiceExam.questions : session.exam.questions;
  const activeIndex = isPractice ? practiceIndex : session.currentQuestionIndex;
  const activeQuestion = activeQuestions[activeIndex];
  const confirmedOption: OptionLetter | undefined = activeQuestion
    ? isPractice
      ? practiceAnswers[activeQuestion.id]
      : session.answers[activeQuestion.id]?.selectedOption
    : undefined;

  const speechOpts = useCallback(
    (logSpeech = true) => ({
      voiceURI: settings.voiceURI,
      rate: settings.speechRate,
      pronunciationDictionary: settings.pronunciationDictionary,
      onStart: (spokenText: string) => {
        if (logSpeech && !isPractice && session.phase !== 'SUBMITTED') {
          onLogEvent('speech_start', {
            questionId: activeQuestion?.id,
            questionNumber: activeIndex + 1,
            detail: spokenText.slice(0, 120),
          });
        }
      },
    }),
    [
      settings.voiceURI,
      settings.speechRate,
      settings.pronunciationDictionary,
      isPractice,
      session.phase,
      onLogEvent,
      activeQuestion?.id,
      activeIndex,
    ]
  );

  // Subscribe to speech status for visual captioning (invigilator only)
  useEffect(() => {
    return speechEngine.subscribe((text, speaking) => {
      if (text) setLastSpoken(text);
      setIsSpeaking(speaking);
    });
  }, []);

  // Attempt fullscreen entry on mount & listen for fullscreen changes
  const requestFullscreen = useCallback(() => {
    const el = document.documentElement;
    if (el.requestFullscreen && !document.fullscreenElement) {
      el.requestFullscreen().catch(() => {
        // Browsers may block fullscreen if not triggered by direct click; handled gracefully
      });
    }
  }, []);

  useEffect(() => {
    requestFullscreen();
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, [requestFullscreen]);

  // Block right-click context menu throughout candidate mode
  useEffect(() => {
    const blockContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    window.addEventListener('contextmenu', blockContextMenu);
    return () => window.removeEventListener('contextmenu', blockContextMenu);
  }, []);

  // Helper to read a question aloud
  const speakQuestionAt = useCallback(
    (index: number, prefixAnnouncement?: string, practiceModeOverride?: boolean) => {
      const inPractice = practiceModeOverride ?? isPractice;
      const list = inPractice ? practiceExam.questions : session.exam.questions;
      const q = list[index];
      if (!q) return;

      const confirmed = inPractice
        ? practiceAnswers[q.id]
        : session.answers[q.id]?.selectedOption;

      if (!inPractice) {
        onLogEvent('question_read', {
          questionId: q.id,
          questionNumber: index + 1,
        });
      }

      const segments = buildQuestionReadSegments(
        q,
        index,
        list.length,
        confirmed,
        prefixAnnouncement
      );
      void speechEngine.speakSequence(segments, speechOpts(true));
    },
    [isPractice, practiceExam.questions, session.exam.questions, practiceAnswers, session.answers, onLogEvent, speechOpts]
  );

  // Speak initial welcome + first question when entering Practice or Exam
  useEffect(() => {
    const key = `${session.sessionId}:${session.phase}:${isResumedSession ? 'resumed' : 'fresh'}`;
    if (hasSpokenIntroRef.current === key) return;

    if (session.phase === 'PRACTICE_ACTIVE') {
      hasSpokenIntroRef.current = key;
      const welcome = `Welcome ${session.candidate.name}. Press space at any time for help. ${practiceExam.instructions}`;
      speakQuestionAt(0, welcome, true);
    } else if (session.phase === 'EXAM_ACTIVE' && !hasSpokenIntroRef.current?.includes(':EXAM_ACTIVE:')) {
      hasSpokenIntroRef.current = key;
      const totalQ = session.exam.questions.length;
      const remainingMins = Math.ceil(
        Math.max(0, session.totalDurationSeconds - session.elapsedActiveSeconds) / 60
      );

      if (isResumedSession) {
        const resumeIntro = `Welcome back ${session.candidate.name}. Your exam has resumed right where you left off. All your confirmed answers are saved. You have ${remainingMins} minutes remaining. Press space at any time for help.`;
        speakQuestionAt(session.currentQuestionIndex, resumeIntro, false);
      } else {
        const instructionsPart = session.exam.instructions ? `${session.exam.instructions} ` : '';
        const examIntro = `Welcome ${session.candidate.name}. Press space at any time for help. Starting ${session.exam.title}. ${instructionsPart}There are ${totalQ} questions and you have ${session.exam.durationMinutes} minutes.`;
        speakQuestionAt(session.currentQuestionIndex, examIntro, false);
      }
    } else if (isResumedSession && session.phase === 'REVIEW' && !hasSpokenIntroRef.current?.includes(':REVIEW:')) {
      hasSpokenIntroRef.current = key;
      const remainingMins = Math.ceil(
        Math.max(0, session.totalDurationSeconds - session.elapsedActiveSeconds) / 60
      );
      const reviewResumeIntro = `Welcome back ${session.candidate.name}. Your exam has resumed in the review stage with ${remainingMins} minutes remaining. ${buildReviewAnnouncement(session, keyMap)}`;
      void speechEngine.speak(reviewResumeIntro, speechOpts(true));
    }
  }, [
    session.sessionId,
    session.phase,
    session.candidate.name,
    session.exam.title,
    session.exam.instructions,
    session.exam.questions.length,
    session.exam.durationMinutes,
    session.totalDurationSeconds,
    session.elapsedActiveSeconds,
    session.currentQuestionIndex,
    isResumedSession,
    practiceExam.instructions,
    speakQuestionAt,
  ]);

  // Stop speech if component unmounts
  useEffect(() => {
    return () => {
      speechEngine.stop();
    };
  }, []);

  // Main keyboard event handler (audio-first, zero-mouse operation)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // Allow typing normally when Invigilator PIN modal or drawer is open
      if (pinAction !== null || showInvigilatorDrawer) {
        return;
      }

      // Secret invigilator chord: Ctrl+Shift+I opens PIN prompt
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyI') {
        event.preventDefault();
        event.stopPropagation();
        setPinAction('menu');
        return;
      }

      // Ignore bare modifier keys (e.g. Shift held before '+') so they don't trigger unused-key alerts
      if (IGNORED_MODIFIER_KEYS.has(event.key)) {
        return;
      }

      // Prevent key auto-repeat from spamming speech or double-confirming accidentally
      if (event.repeat) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      // Block disruptive browser shortcuts (Tab, F5, Backspace, Ctrl+R, etc.)
      if (isBlockedBrowserShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        speechEngine.stop();
        void toneEngine.playErrorTone().then(() => {
          void speechEngine.speak('That key is not used. Press space for help.', speechOpts(false));
        });
        if (!isPractice && session.phase !== 'SUBMITTED') {
          onLogEvent('unused_key', {
            questionId: activeQuestion?.id,
            questionNumber: activeIndex + 1,
            detail: `Blocked key: ${event.code}`,
          });
        }
        return;
      }

      const action = resolveKeyAction(event, keyMap);

      // Always call preventDefault on mapped keys and unused keys during candidate mode
      event.preventDefault();
      event.stopPropagation();

      // EVERY key press immediately interrupts current speech
      speechEngine.stop();

      // Handle locked / paused states first
      if (session.phase === 'SUBMITTED') {
        void speechEngine.speak(
          'Your exam has been submitted and locked. Please wait for your invigilator.',
          speechOpts(false)
        );
        return;
      }

      if (session.phase === 'PAUSED') {
        void speechEngine.speak(
          'Your exam is currently paused by the invigilator. Please wait.',
          speechOpts(false)
        );
        return;
      }

      // Unknown / unused key -> always give clear audible feedback
      if (!action) {
        if (!isPractice) {
          onLogEvent('unused_key', {
            questionId: activeQuestion?.id,
            questionNumber: activeIndex + 1,
            detail: `Unused key: ${event.code}`,
          });
        }
        void toneEngine.playErrorTone().then(() => {
          void speechEngine.speak('That key is not used. Press space for help.', speechOpts(false));
        });
        return;
      }

      // Global actions available across Practice, Exam, and Review: HELP, SPEED_UP, SPEED_DOWN, STATUS
      if (action === 'HELP') {
        if (!isPractice) {
          onLogEvent('help_requested', {
            questionId: activeQuestion?.id,
            questionNumber: activeIndex + 1,
          });
        }
        void speechEngine.speak(buildSpokenHelpGuide(keyMap), speechOpts(true));
        return;
      }

      if (action === 'SPEED_UP' || action === 'SPEED_DOWN') {
        const delta = action === 'SPEED_UP' ? 0.15 : -0.15;
        const nextRate = Math.round(Math.min(1.8, Math.max(0.6, settings.speechRate + delta)) * 100) / 100;
        const hitLimit = nextRate === settings.speechRate;
        if (!hitLimit) {
          onUpdateSettings({ speechRate: nextRate });
        }
        if (!isPractice) {
          onLogEvent('speed_changed', {
            questionId: activeQuestion?.id,
            questionNumber: activeIndex + 1,
            detail: `Speech rate ${nextRate}x`,
          });
        }
        const msg = hitLimit
          ? action === 'SPEED_UP'
            ? 'Maximum speech speed reached.'
            : 'Minimum speech speed reached.'
          : action === 'SPEED_UP'
            ? `Speech faster. ${nextRate} times speed.`
            : `Speech slower. ${nextRate} times speed.`;
        void speechEngine.speak(msg, { ...speechOpts(false), rate: nextRate });
        return;
      }

      if (action === 'STATUS') {
        if (!isPractice) {
          onLogEvent('status_check', {
            questionId: activeQuestion?.id,
            questionNumber: activeIndex + 1,
          });
        }
        const practiceSessionView: ActiveExamSession = {
          ...session,
          exam: practiceExam,
          currentQuestionIndex: practiceIndex,
          answers: Object.fromEntries(
            Object.entries(practiceAnswers).map(([qId, opt]) => [
              qId,
              { questionId: qId, selectedOption: opt, confirmedAt: '', changeCount: 0 },
            ])
          ),
        };
        const statusMsg = buildStatusAnnouncement(
          isPractice ? practiceSessionView : session,
          isPractice
        );
        void speechEngine.speak(statusMsg, speechOpts(true));
        return;
      }

      // PRACTICE_COMPLETE phase -> Next or Enter begins the real exam
      if (session.phase === 'PRACTICE_COMPLETE') {
        if (action === 'NEXT_QUESTION' || action === 'SUBMIT_CONFIRM') {
          setPreviewOption(null);
          void toneEngine.playNavigationTone();
          onStartRealExamFromPractice();
          return;
        }
        if (action === 'PREV_QUESTION') {
          setPreviewOption(null);
          const lastPracticeIdx = practiceExam.questions.length - 1;
          setPracticeIndex(lastPracticeIdx);
          onSetPhase('PRACTICE_ACTIVE');
          void toneEngine.playNavigationTone().then(() => {
            speakQuestionAt(lastPracticeIdx, undefined, true);
          });
          return;
        }
        void speechEngine.speak(
          `Practice complete. Press Next, ${keyMap.bindings.NEXT_QUESTION.fingerDescription}, or Enter to start your real examination.`,
          speechOpts(false)
        );
        return;
      }

      // SUBMIT_CONFIRM phase -> Require Enter a SECOND time to finalize
      if (session.phase === 'SUBMIT_CONFIRM') {
        if (action === 'SUBMIT_CONFIRM') {
          setPreviewOption(null);
          void toneEngine.playSubmitTone().then(() => {
            void speechEngine.speak(
              session.isSealedPackageMode
                ? 'Results saved. Give the file to the exam officer.'
                : 'Your exam has been submitted. Thank you.',
              speechOpts(false)
            );
          });
          onSubmitExam('candidate_submit');
          return;
        }
        // Any other key cancels the submit confirmation and returns to REVIEW
        onSetPhase('REVIEW');
        void toneEngine.playNavigationTone().then(() => {
          void speechEngine.speak(
            `Submission cancelled. ${buildReviewAnnouncement(session, keyMap)}`,
            speechOpts(true)
          );
        });
        return;
      }

      // REVIEW phase
      if (session.phase === 'REVIEW') {
        if (action === 'SUBMIT_CONFIRM') {
          onLogEvent('submit_prompted', { detail: 'First Enter press in review stage' });
          onSetPhase('SUBMIT_CONFIRM');
          void toneEngine.playNavigationTone().then(() => {
            void speechEngine.speak(
              'Press the Enter key again to submit. You cannot change answers after this.',
              speechOpts(true)
            );
          });
          return;
        }

        if (action === 'NEXT_QUESTION') {
          const nextUnanswered = findNextUnansweredIndex(session);
          if (nextUnanswered !== null) {
            setPreviewOption(null);
            onLogEvent('navigate_next', {
              questionId: session.exam.questions[nextUnanswered].id,
              questionNumber: nextUnanswered + 1,
              detail: 'Review jump to unanswered question',
            });
            onNavigate(nextUnanswered, 'EXAM_ACTIVE');
            void toneEngine.playNavigationTone().then(() => {
              speakQuestionAt(nextUnanswered, 'Jumping to unanswered question.', false);
            });
          } else {
            void speechEngine.speak(
              `All ${session.exam.questions.length} questions have been answered. Press the Enter key twice to submit. You cannot change answers after this.`,
              speechOpts(true)
            );
          }
          return;
        }

        if (action === 'PREV_QUESTION') {
          const lastIdx = session.exam.questions.length - 1;
          setPreviewOption(null);
          onLogEvent('navigate_prev', {
            questionId: session.exam.questions[lastIdx].id,
            questionNumber: lastIdx + 1,
            detail: 'Returned from review to last question',
          });
          onNavigate(lastIdx, 'EXAM_ACTIVE');
          void toneEngine.playNavigationTone().then(() => {
            speakQuestionAt(lastIdx, undefined, false);
          });
          return;
        }

        if (action === 'REPEAT_QUESTION') {
          onLogEvent('repeat_question', { detail: 'Repeated review summary' });
          void speechEngine.speak(buildReviewAnnouncement(session, keyMap), speechOpts(true));
          return;
        }

        // Option key pressed while in review
        void speechEngine.speak(
          `You are in the review stage. Press Next, ${keyMap.bindings.NEXT_QUESTION.fingerDescription}, to jump to an unanswered question, Previous to return to the last question, or press Enter twice to submit.`,
          speechOpts(false)
        );
        return;
      }

      // ACTIVE QUESTION PHASE (PRACTICE_ACTIVE or EXAM_ACTIVE)
      if (!activeQuestion) return;

      const optionLetter = actionToOptionLetter(action);
      if (optionLetter) {
        // True/False 2-option guard
        if (
          activeQuestion.type === 'truefalse' &&
          (optionLetter === 'C' || optionLetter === 'D' || optionLetter === 'E')
        ) {
          if (!isPractice) {
            onLogEvent('invalid_option', {
              questionId: activeQuestion.id,
              questionNumber: activeIndex + 1,
              detail: `Pressed ${optionLetter} on True/False question`,
            });
          }
          void toneEngine.playErrorTone().then(() => {
            void speechEngine.speak('This question has only two options.', speechOpts(false));
          });
          return;
        }

        const optionData = getOptionText(activeQuestion, optionLetter);
        if (!optionData) {
          void toneEngine.playErrorTone().then(() => {
            void speechEngine.speak(
              `This question has only ${activeQuestion.options.length} options.`,
              speechOpts(false)
            );
          });
          return;
        }

        // SECOND PRESS OF SAME OPTION -> CONFIRM
        if (previewOption === optionLetter) {
          setPreviewOption(null);
          if (isPractice) {
            const prev = practiceAnswers[activeQuestion.id];
            setPracticeAnswers((curr) => ({ ...curr, [activeQuestion.id]: optionLetter }));
            const confirmMsg =
              prev && prev !== optionLetter
                ? `Answer changed from ${prev} to ${optionLetter}.`
                : `Option ${optionLetter} selected.`;
            void toneEngine.playConfirmTone().then(() => {
              void speechEngine.speak(confirmMsg, speechOpts(false));
            });
          } else {
            const { previous } = onConfirmAnswer(activeQuestion.id, optionLetter);
            const confirmMsg =
              previous && previous !== optionLetter
                ? `Answer changed from ${previous} to ${optionLetter}.`
                : `Option ${optionLetter} selected.`;
            void toneEngine.playConfirmTone().then(() => {
              void speechEngine.speak(confirmMsg, speechOpts(true));
            });
          }
          return;
        }

        // FIRST PRESS (or switching preview to a different option) -> PREVIEW ONLY, NOT SAVED
        setPreviewOption(optionLetter);
        if (!isPractice) {
          onLogEvent('option_preview', {
            questionId: activeQuestion.id,
            questionNumber: activeIndex + 1,
            detail: `Previewed Option ${optionLetter}`,
          });
        }

        void toneEngine.playOptionTone(optionLetter).then(() => {
          if (optionData.audioSrc) {
            void speechEngine.speakSequence(
              [
                { text: `Option ${optionLetter}:` },
                { text: optionData.spokenText, audioSrc: optionData.audioSrc },
              ],
              speechOpts(true)
            );
          } else {
            void speechEngine.speak(
              `Option ${optionLetter}: ${optionData.spokenText}`,
              speechOpts(true)
            );
          }
        });
        return;
      }

      // Navigation & Repeat during active question
      if (action === 'REPEAT_QUESTION') {
        if (!isPractice) {
          onLogEvent('repeat_question', {
            questionId: activeQuestion.id,
            questionNumber: activeIndex + 1,
          });
        }
        speakQuestionAt(activeIndex, undefined, isPractice);
        return;
      }

      if (action === 'PREV_QUESTION') {
        setPreviewOption(null);
        if (activeIndex === 0) {
          void toneEngine.playErrorTone().then(() => {
            void speechEngine.speak(
              `You are already on Question 1 of ${activeQuestions.length}.`,
              speechOpts(false)
            );
          });
          return;
        }

        const prevIdx = activeIndex - 1;
        if (isPractice) {
          setPracticeIndex(prevIdx);
        } else {
          onLogEvent('navigate_prev', {
            questionId: activeQuestions[prevIdx].id,
            questionNumber: prevIdx + 1,
          });
          onNavigate(prevIdx, 'EXAM_ACTIVE');
        }
        void toneEngine.playNavigationTone().then(() => {
          speakQuestionAt(prevIdx, undefined, isPractice);
        });
        return;
      }

      if (action === 'NEXT_QUESTION') {
        setPreviewOption(null);
        if (activeIndex < activeQuestions.length - 1) {
          const nextIdx = activeIndex + 1;
          if (isPractice) {
            setPracticeIndex(nextIdx);
          } else {
            onLogEvent('navigate_next', {
              questionId: activeQuestions[nextIdx].id,
              questionNumber: nextIdx + 1,
            });
            onNavigate(nextIdx, 'EXAM_ACTIVE');
          }
          void toneEngine.playNavigationTone().then(() => {
            speakQuestionAt(nextIdx, undefined, isPractice);
          });
          return;
        }

        // Next on the LAST question
        if (isPractice) {
          onLogEvent('practice_completed', { detail: 'Completed 3-question practice round' });
          onSetPhase('PRACTICE_COMPLETE');
          void toneEngine.playSubmitTone().then(() => {
            void speechEngine.speak(
              `Practice round complete. None of these practice answers were recorded. Press Next, ${keyMap.bindings.NEXT_QUESTION.fingerDescription}, or press Enter to begin your real examination.`,
              speechOpts(false)
            );
          });
        } else {
          onLogEvent('review_entered', {
            detail: `Entered review with ${Object.keys(session.answers).length}/${session.exam.questions.length} answered`,
          });
          onSetPhase('REVIEW');
          void toneEngine.playNavigationTone().then(() => {
            void speechEngine.speak(buildReviewAnnouncement(session, keyMap), speechOpts(true));
          });
        }
        return;
      }

      if (action === 'SUBMIT_CONFIRM') {
        void toneEngine.playErrorTone().then(() => {
          void speechEngine.speak(
            `You can submit from the review stage after Question ${activeQuestions.length}. Press Next, ${keyMap.bindings.NEXT_QUESTION.fingerDescription}, to move forward, or press space for help.`,
            speechOpts(false)
          );
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [
    pinAction,
    showInvigilatorDrawer,
    keyMap,
    isPractice,
    session,
    settings.speechRate,
    activeQuestion,
    activeQuestions,
    activeIndex,
    previewOption,
    practiceExam,
    practiceIndex,
    practiceAnswers,
    onLogEvent,
    onUpdateSettings,
    onConfirmAnswer,
    onNavigate,
    onSetPhase,
    onStartRealExamFromPractice,
    onSubmitExam,
    speechOpts,
    speakQuestionAt,
  ]);

  const remainingSeconds = Math.max(0, session.totalDurationSeconds - session.elapsedActiveSeconds);
  const answeredCount = isPractice
    ? Object.keys(practiceAnswers).length
    : Object.keys(session.answers).length;

  const phaseLabel =
    session.phase === 'PRACTICE_ACTIVE'
      ? 'Guided Practice Round (Not Graded)'
      : session.phase === 'PRACTICE_COMPLETE'
        ? 'Practice Complete — Ready for Exam'
        : session.phase === 'REVIEW'
          ? 'Review Stage'
          : session.phase === 'SUBMIT_CONFIRM'
            ? 'Confirm Submission (Press Enter Again)'
            : session.phase === 'PAUSED'
              ? 'Paused by Invigilator'
              : session.phase === 'SUBMITTED'
                ? 'Examination Submitted & Locked'
                : 'Examination In Progress';

  return (
    <div className="min-h-screen bg-black text-white flex flex-col justify-between select-none p-6 md:p-10">
      {/* Top minimal invigilator monitoring bar */}
      <header className="flex items-center justify-between gap-6 border-b border-neutral-800 pb-5">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-amber-300 tracking-wide">{phaseLabel}</p>
          <p className="mt-1 text-base text-neutral-300 truncate">
            {session.candidate.name} · {session.candidate.id} · {session.exam.title}
          </p>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          {!isPractice && (
            <div className="text-right">
              <p className="text-xs text-neutral-400">Time Remaining</p>
              <p
                className={`text-3xl md:text-4xl font-bold font-mono tabular-nums ${
                  remainingSeconds <= 300 ? 'text-amber-300' : 'text-white'
                }`}
              >
                {formatDurationMMSS(remainingSeconds)}
              </p>
            </div>
          )}

          {!isFullscreen && (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                requestFullscreen();
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-neutral-200 hover:bg-neutral-800 whitespace-nowrap cursor-pointer"
            >
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
              Fullscreen
            </button>
          )}

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              setPinAction('menu');
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-neutral-200 hover:bg-neutral-800 whitespace-nowrap cursor-pointer"
          >
            <ShieldAlert className="h-4 w-4 text-amber-300" aria-hidden="true" />
            Invigilator Controls
          </button>
        </div>
      </header>

      {/* Center focal anchor: ultra high-contrast location & selection status for invigilator */}
      <main className="my-auto flex flex-col items-center justify-center py-12 text-center">
        {session.phase === 'SUBMITTED' ? (
          <div className="max-w-2xl space-y-6">
            <h1 className="text-5xl md:text-6xl font-bold tracking-tight text-white">
              {session.isSealedPackageMode ? 'Results Saved' : 'Exam Submitted'}
            </h1>
            {session.isSealedPackageMode ? (
              <>
                <p className="text-2xl font-semibold text-emerald-300 leading-relaxed">
                  Results saved. Give the file to the exam officer.
                </p>
                {sealedExportFileName && (
                  <p className="text-base font-mono text-neutral-300">
                    Sealed file: {sealedExportFileName}
                  </p>
                )}
                <p className="text-sm text-neutral-400">
                  Results are encrypted to Exam Studio&apos;s public key. Scores and answers cannot
                  be viewed or edited on this Station laptop.
                </p>
                <div className="pt-4 flex flex-wrap items-center justify-center gap-4">
                  {onReexportSealedResults && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onReexportSealedResults();
                      }}
                      className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-6 py-4 text-base font-bold text-black hover:bg-emerald-400 cursor-pointer"
                    >
                      <Download className="h-5 w-5" aria-hidden="true" />
                      Re-export Sealed Results (.vxres)
                    </button>
                  )}
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setPinAction('menu');
                    }}
                    className="rounded-xl border border-neutral-600 bg-neutral-900 px-6 py-4 text-base font-bold text-white hover:bg-neutral-800 cursor-pointer"
                  >
                    Invigilator: Finish &amp; Return to Start
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-xl text-neutral-300 leading-relaxed">
                  Thank you, {session.candidate.name}. Your answers have been safely saved and
                  locked. Please keep your seat and wait for the invigilator.
                </p>
                <div className="pt-4">
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setPinAction('results');
                    }}
                    className="rounded-xl bg-amber-400 px-7 py-4 text-base font-bold text-black hover:bg-amber-300 cursor-pointer"
                  >
                    Invigilator: Unlock Results with PIN
                  </button>
                </div>
              </>
            )}
          </div>
        ) : session.phase === 'PRACTICE_COMPLETE' ? (
          <div className="max-w-2xl space-y-6">
            <h1 className="text-5xl md:text-6xl font-bold tracking-tight text-white">
              Practice Complete
            </h1>
            <p className="text-xl text-neutral-300">
              Press Next ({keyMap.bindings.NEXT_QUESTION.keyLabel}) or Enter to begin the real exam.
            </p>
            <div className="pt-4">
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onStartRealExamFromPractice();
                }}
                className="rounded-xl bg-emerald-500 px-7 py-4 text-base font-bold text-black hover:bg-emerald-400 cursor-pointer"
              >
                Start Real Exam Now
              </button>
            </div>
          </div>
        ) : session.phase === 'REVIEW' || session.phase === 'SUBMIT_CONFIRM' ? (
          <div className="max-w-3xl space-y-6">
            <p className="text-2xl font-semibold text-amber-300">
              {session.phase === 'SUBMIT_CONFIRM' ? 'Press Enter Again to Submit' : 'Review Stage'}
            </p>
            <h1 className="text-5xl md:text-7xl font-bold tracking-tight font-mono tabular-nums text-white">
              {answeredCount} / {activeQuestions.length} Answered
            </h1>
            <p className="text-xl text-neutral-300">
              Press Next ({keyMap.bindings.NEXT_QUESTION.keyLabel}) to jump to unanswered questions,
              or press Enter twice to submit.
            </p>
          </div>
        ) : (
          <div className="max-w-4xl space-y-8">
            <h1 className="text-6xl md:text-8xl font-bold tracking-tight font-mono tabular-nums text-white">
              Question {activeIndex + 1} <span className="text-neutral-500">of</span>{' '}
              {activeQuestions.length}
            </h1>

            <div className="flex flex-wrap items-center justify-center gap-8 pt-2">
              <div className="min-w-60 rounded-2xl border-2 border-neutral-700 bg-neutral-950 px-8 py-6">
                <p className="text-sm font-medium text-neutral-400">Confirmed Answer</p>
                <p className="mt-2 text-5xl font-bold font-mono text-white">
                  {confirmedOption ? `Option ${confirmedOption}` : 'None'}
                </p>
              </div>

              <div className="min-w-60 rounded-2xl border-2 border-amber-400/70 bg-neutral-950 px-8 py-6">
                <p className="text-sm font-medium text-amber-300">Current Preview (Unsaved)</p>
                <p className="mt-2 text-5xl font-bold font-mono text-amber-300">
                  {previewOption ? `Option ${previewOption}` : '—'}
                </p>
              </div>
            </div>

            <p className="text-base text-neutral-400 font-mono tabular-nums">
              {activeQuestion?.type === 'truefalse' ? 'True / False Question (A / B)' : 'Multiple Choice (A / B / C / D)'}{' '}
              · Answered: {answeredCount} of {activeQuestions.length} · Speed: {settings.speechRate}x
            </p>
          </div>
        )}
      </main>

      {/* Bottom quiet audio monitor for invigilator (never displays correct answers) */}
      <footer className="border-t border-neutral-800 pt-4 flex flex-col gap-2 md:flex-row md:items-center md:justify-between text-sm text-neutral-400">
        <div className="flex items-center gap-2.5 min-w-0">
          {isSpeaking ? (
            <Volume2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
          ) : (
            <VolumeX className="h-4 w-4 text-neutral-500 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">
            {lastSpoken ? `Audio: "${lastSpoken}"` : 'Audio ready — waiting for candidate input'}
          </span>
        </div>

        <div className="text-xs font-mono text-neutral-500 shrink-0 whitespace-nowrap">
          Keys: {keyMap.bindings.OPTION_A.keyLabel}/{keyMap.bindings.OPTION_B.keyLabel}/
          {keyMap.bindings.OPTION_C.keyLabel}/{keyMap.bindings.OPTION_D.keyLabel} Options ·{' '}
          {keyMap.bindings.PREV_QUESTION.keyLabel}/{keyMap.bindings.REPEAT_QUESTION.keyLabel}/
          {keyMap.bindings.NEXT_QUESTION.keyLabel}/{keyMap.bindings.STATUS.keyLabel} Nav · Space Help
        </div>
      </footer>

      {/* PIN Modal for Invigilator actions */}
      {pinAction && (
        <PinModal
          title={
            pinAction === 'results'
              ? 'Unlock Examination Results'
              : 'Unlock Invigilator Controls'
          }
          description={
            pinAction === 'results'
              ? 'Enter the invigilator PIN to view scores and export candidate results.'
              : 'Enter the invigilator PIN to pause, end the exam early, or return to setup.'
          }
          expectedPin={settings.invigilatorPin}
          onCancel={() => setPinAction(null)}
          onSuccess={() => {
            const action = pinAction;
            setPinAction(null);
            if (action === 'results') {
              onUnlockResults();
            } else {
              setShowInvigilatorDrawer(true);
            }
          }}
        />
      )}

      {/* Unlocked Invigilator Control Drawer */}
      {showInvigilatorDrawer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="invigilator-drawer-title"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setShowInvigilatorDrawer(false);
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl space-y-5">
            <div>
              <h2 id="invigilator-drawer-title" className="text-lg font-bold text-slate-950">
                Invigilator Controls
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {session.candidate.name} ({session.candidate.id}) — {phaseLabel}
              </p>
            </div>

            <div className="space-y-3">
              {!isPractice && session.phase !== 'SUBMITTED' && (
                <button
                  type="button"
                  onClick={() => {
                    if (session.phase === 'PAUSED') {
                      onLogEvent('exam_resumed', { detail: 'Resumed from invigilator pause' });
                      onSetPhase('EXAM_ACTIVE');
                      setShowInvigilatorDrawer(false);
                      void speechEngine.speak('Exam resumed by invigilator.', speechOpts(false));
                    } else {
                      speechEngine.stop();
                      onLogEvent('exam_paused', { detail: 'Paused by invigilator' });
                      onSetPhase('PAUSED');
                      setShowInvigilatorDrawer(false);
                      void speechEngine.speak('Exam paused by invigilator.', speechOpts(false));
                    }
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
                >
                  {session.phase === 'PAUSED' ? (
                    <>
                      <Play className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                      Resume Exam Timer
                    </>
                  ) : (
                    <>
                      <Pause className="h-4 w-4 text-amber-700" aria-hidden="true" />
                      Pause Exam Timer
                    </>
                  )}
                </button>
              )}

              {isPractice && (
                <button
                  type="button"
                  onClick={() => {
                    setShowInvigilatorDrawer(false);
                    onStartRealExamFromPractice();
                  }}
                  className="w-full rounded-lg bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                >
                  Skip Practice &amp; Start Real Exam
                </button>
              )}

              {!isPractice && session.phase !== 'SUBMITTED' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowInvigilatorDrawer(false);
                    speechEngine.stop();
                    onLogEvent('invigilator_early_end', {
                      detail: 'Invigilator ended and submitted exam early',
                    });
                    onSubmitExam('invigilator_ended');
                    if (!session.isSealedPackageMode) {
                      onUnlockResults();
                    }
                  }}
                  className="w-full rounded-lg bg-red-700 px-4 py-3 text-sm font-semibold text-white hover:bg-red-800 cursor-pointer"
                >
                  {session.isSealedPackageMode
                    ? 'End Exam Early & Seal Results (.vxres)'
                    : 'End Exam Early & View Results'}
                </button>
              )}

              {session.phase === 'SUBMITTED' && !session.isSealedPackageMode && (
                <button
                  type="button"
                  onClick={() => {
                    setShowInvigilatorDrawer(false);
                    onUnlockResults();
                  }}
                  className="w-full rounded-lg bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                >
                  View Results &amp; Export
                </button>
              )}

              {session.phase === 'SUBMITTED' && session.isSealedPackageMode && onReexportSealedResults && (
                <button
                  type="button"
                  onClick={() => {
                    setShowInvigilatorDrawer(false);
                    onReexportSealedResults();
                  }}
                  className="w-full rounded-lg bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                >
                  Re-export Sealed Results (.vxres)
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setShowInvigilatorDrawer(false);
                  speechEngine.stop();
                  onExitToSetup();
                }}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
              >
                Return to Invigilator Panel
              </button>
            </div>

            <div className="border-t border-slate-200 pt-3 flex justify-end">
              <button
                type="button"
                onClick={() => setShowInvigilatorDrawer(false)}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                Close Controls
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
