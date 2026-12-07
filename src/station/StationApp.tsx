import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { speechEngine } from '../audio/speechEngine';
import { toneEngine } from '../audio/tones';
import { CandidateView } from '../components/CandidateView';
import { ResultsView } from '../components/ResultsView';
import {
  decryptSessionEnvelope,
  encryptSessionEnvelope,
  sealResultsVxRes,
} from '../crypto/cryptoUtils';
import { checkTimeWarning } from '../engine/examStateMachine';
import { appendEvent } from '../logging/eventLog';
import { DEFAULT_SETTINGS, examStorage } from '../storage/examStorage';
import {
  ActiveExamSession,
  CandidateInfo,
  EncryptedSessionEnvelope,
  EventLogType,
  ExamDefinition,
  InvigilatorSettings,
  OptionLetter,
  SealedResultsFile,
  StoredSealedExportRecord,
} from '../types/exam';
import { StationStartPanel, UnlockedSealedMeta } from './components/StationStartPanel';

type StationScreen = 'start' | 'candidate' | 'results';

function buildVxResFileName(session: ActiveExamSession): string {
  const course = (session.exam.courseCode || session.exam.id || 'EXAM')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();
  const cand = (session.candidate.id || 'CANDIDATE')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();
  return `${course}-${cand}.vxres`;
}

function downloadJsonFile(fileName: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Exam Station Root Application (Delivery Bundle).
 *
 * Ships ONLY the shared core library + Station delivery + Candidate Mode.
 * Contains ZERO Exam Studio code, ZERO xlsx/mammoth importers, and ZERO link to Studio.
 *
 * Part 4 Security:
 * - `.vxpkg` exams are decrypted strictly in memory; answer keys are never present on Station.
 * - Active `.vxpkg` sessions are autosaved to IndexedDB encrypted with AES-256-GCM.
 * - On submit, results are sealed to Studio's RSA-OAEP public key (`.vxres`) with a SHA-256
 *   event-log hash chain, downloaded immediately, and cleared from local storage/memory.
 */
export default function StationApp() {
  const [screen, setScreen] = useState<StationScreen>('start');
  const [settings, setSettings] = useState<InvigilatorSettings>(DEFAULT_SETTINGS);
  const [unlockedExam, setUnlockedExam] = useState<ExamDefinition | null>(null);
  const [sealedMeta, setSealedMeta] = useState<UnlockedSealedMeta | null>(null);
  const [durationOverride, setDurationOverride] = useState<number>(30);
  const [candidate, setCandidate] = useState<CandidateInfo>({ name: '', id: '' });

  const [activeSession, setActiveSession] = useState<ActiveExamSession | null>(null);
  const [isResumedSession, setIsResumedSession] = useState(false);
  const [interruptedSession, setInterruptedSession] = useState<{
    session: ActiveExamSession;
    gapSeconds: number;
  } | null>(null);
  const [interruptedEncrypted, setInterruptedEncrypted] = useState<{
    envelope: EncryptedSessionEnvelope;
    gapSeconds: number;
  } | null>(null);
  const [completedSession, setCompletedSession] = useState<ActiveExamSession | null>(null);
  const [sealedExports, setSealedExports] = useState<StoredSealedExportRecord[]>([]);
  const [latestSealedRecord, setLatestSealedRecord] = useState<StoredSealedExportRecord | null>(null);
  const [sealedBannerMessage, setSealedBannerMessage] = useState('');

  // In-memory Exam Code ref for encrypted IndexedDB autosave (never persisted to disk!)
  const activeExamCodeRef = useRef<string>('');
  const encryptWriteInFlightRef = useRef<Promise<void>>(Promise.resolve());

  const sessionRef = useRef<ActiveExamSession | null>(null);
  sessionRef.current = activeSession;

  const settingsRef = useRef<InvigilatorSettings>(settings);
  settingsRef.current = settings;

  useEffect(() => {
    try {
      registerSW({ immediate: true });
    } catch {
      // Ignore in restricted preview contexts
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    async function hydrate() {
      const [savedSettings, savedActive, savedEncrypted, savedCompleted, savedSealed] =
        await Promise.all([
          examStorage.loadSettings(),
          examStorage.loadActiveSession(),
          examStorage.loadEncryptedSessionEnvelope(),
          examStorage.loadCompletedSession(),
          examStorage.loadSealedExportRecords(),
        ]);
      if (!mounted) return;
      setSettings(savedSettings);
      setSealedExports(savedSealed);
      if (savedCompleted && !savedCompleted.isSealedPackageMode) {
        setCompletedSession(savedCompleted);
      }
      if (savedEncrypted) {
        const lastBeatMs = Date.parse(savedEncrypted.lastHeartbeatAt || savedEncrypted.startedAt);
        const gapSeconds = Math.max(0, Math.round((Date.now() - lastBeatMs) / 1000));
        setInterruptedEncrypted({ envelope: savedEncrypted, gapSeconds });
      } else if (savedActive && savedActive.phase !== 'SUBMITTED' && savedActive.phase !== 'IDLE') {
        const lastBeatMs = Date.parse(savedActive.lastHeartbeatAt || savedActive.startedAt);
        const gapSeconds = Math.max(0, Math.round((Date.now() - lastBeatMs) / 1000));
        setInterruptedSession({ session: savedActive, gapSeconds });
      }
    }
    void hydrate();
    return () => {
      mounted = false;
    };
  }, []);

  const handleUpdateSettings = useCallback((partial: Partial<InvigilatorSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...partial };
      void examStorage.saveSettings(next);
      return next;
    });
  }, []);

  const handleUnlockExam = useCallback(
    (
      exam: ExamDefinition,
      mergedDictionary?: InvigilatorSettings['pronunciationDictionary'],
      nextSealedMeta?: UnlockedSealedMeta
    ) => {
      setUnlockedExam(exam);
      setSealedMeta(nextSealedMeta ?? null);
      activeExamCodeRef.current = nextSealedMeta?.examCode ?? '';
      setSealedBannerMessage('');
      setDurationOverride(exam.durationMinutes);
      handleUpdateSettings({
        ...(exam.practiceRoundEnabled !== undefined
          ? { runPracticeFirst: exam.practiceRoundEnabled }
          : {}),
        ...(exam.maxRecoveryMinutes !== undefined
          ? { maxRecoveryMinutes: exam.maxRecoveryMinutes }
          : {}),
        ...(mergedDictionary ? { pronunciationDictionary: mergedDictionary } : {}),
      });
    },
    [handleUpdateSettings]
  );

  /**
   * Saves active session to local offline storage.
   * - In `.vxpkg` sealed mode: encrypts with AES-256-GCM derived from in-memory Exam Code
   *   and saves ONLY to `examStorage.saveEncryptedSessionEnvelope` (never plaintext!).
   * - In legacy Phase 1 JSON mode: saves to `examStorage.saveActiveSession`.
   */
  const persistSessionToDisk = useCallback((session: ActiveExamSession) => {
    if (session.phase === 'PRACTICE_ACTIVE' || session.phase === 'PRACTICE_COMPLETE') {
      return;
    }
    if (session.isSealedPackageMode) {
      const code = activeExamCodeRef.current;
      if (!code) return;
      // Serialize encrypted writes so rapid actions never overwrite newer state out-of-order
      encryptWriteInFlightRef.current = encryptWriteInFlightRef.current
        .then(async () => {
          const envelope = await encryptSessionEnvelope(session, code);
          await examStorage.saveEncryptedSessionEnvelope(envelope);
        })
        .catch(() => {
          // Non-fatal fallback during rapid unmount
        });
    } else {
      void examStorage.saveActiveSession(session);
    }
  }, []);

  const persistSession = useCallback(
    (session: ActiveExamSession) => {
      setActiveSession(session);
      persistSessionToDisk(session);
    },
    [persistSessionToDisk]
  );

  const handleLogEvent = useCallback(
    (
      type: EventLogType,
      payload?: {
        questionId?: string;
        questionNumber?: number;
        detail?: string;
        meta?: Record<string, string | number | boolean | null>;
      }
    ) => {
      setActiveSession((prev) => {
        if (!prev) return prev;
        const updated: ActiveExamSession = {
          ...prev,
          eventLog: appendEvent(prev.eventLog, type, payload),
        };
        persistSessionToDisk(updated);
        return updated;
      });
    },
    [persistSessionToDisk]
  );

  const createFreshSession = useCallback(
    (initialPhase: ActiveExamSession['phase']): ActiveExamSession | null => {
      if (!unlockedExam) return null;
      const now = new Date().toISOString();
      const examWithDuration: ExamDefinition = {
        ...unlockedExam,
        durationMinutes: durationOverride,
      };
      const startEvent: EventLogType =
        initialPhase === 'PRACTICE_ACTIVE' ? 'practice_started' : 'exam_started';

      return {
        sessionId: `sess-${Date.now()}`,
        ...(sealedMeta
          ? {
              isSealedPackageMode: true,
              packageId: sealedMeta.packageId,
              resultsPublicKeyJwk: sealedMeta.resultsPublicKeyJwk,
              resultsKeyId: sealedMeta.resultsKeyId,
            }
          : {}),
        exam: examWithDuration,
        candidate: {
          name: candidate.name.trim(),
          id: candidate.id.trim(),
        },
        phase: initialPhase,
        currentQuestionIndex: 0,
        totalDurationSeconds: durationOverride * 60,
        elapsedActiveSeconds: 0,
        announcedTimeWarnings: [],
        answers: {},
        eventLog: appendEvent([], startEvent, {
          detail: `${examWithDuration.title} (${durationOverride} min)`,
        }),
        interruptions: [],
        startedAt: now,
        lastHeartbeatAt: now,
      };
    },
    [unlockedExam, sealedMeta, durationOverride, candidate]
  );

  const handleStartPractice = useCallback(() => {
    const session = createFreshSession('PRACTICE_ACTIVE');
    if (!session) return;
    setLatestSealedRecord(null);
    setIsResumedSession(false);
    setActiveSession(session);
    setScreen('candidate');
  }, [createFreshSession]);

  const handleStartExam = useCallback(() => {
    const initialPhase = settings.runPracticeFirst ? 'PRACTICE_ACTIVE' : 'EXAM_ACTIVE';
    const session = createFreshSession(initialPhase);
    if (!session) return;
    setLatestSealedRecord(null);
    setIsResumedSession(false);
    persistSession(session);
    setScreen('candidate');
  }, [settings.runPracticeFirst, createFreshSession, persistSession]);

  const handleStartRealExamFromPractice = useCallback(() => {
    setIsResumedSession(false);
    const now = new Date().toISOString();
    setActiveSession((prev) => {
      if (!prev) return prev;
      const realSession: ActiveExamSession = {
        ...prev,
        phase: 'EXAM_ACTIVE',
        currentQuestionIndex: 0,
        elapsedActiveSeconds: 0,
        announcedTimeWarnings: [],
        answers: {},
        startedAt: now,
        lastHeartbeatAt: now,
        eventLog: appendEvent(prev.eventLog, 'exam_started', {
          detail: `Real exam started after practice (${prev.exam.durationMinutes} min)`,
        }),
      };
      persistSessionToDisk(realSession);
      return realSession;
    });
  }, [persistSessionToDisk]);

  const handleConfirmAnswer = useCallback(
    (questionId: string, letter: OptionLetter): { previous?: OptionLetter } => {
      const current = sessionRef.current;
      const previous = current?.answers[questionId]?.selectedOption;
      const now = new Date().toISOString();

      setActiveSession((prev) => {
        if (!prev) return prev;
        const existing = prev.answers[questionId];
        const isChange = Boolean(existing && existing.selectedOption !== letter);
        const qNum = prev.exam.questions.findIndex((q) => q.id === questionId) + 1;

        const updated: ActiveExamSession = {
          ...prev,
          lastHeartbeatAt: now,
          answers: {
            ...prev.answers,
            [questionId]: {
              questionId,
              selectedOption: letter,
              confirmedAt: now,
              changeCount: existing ? existing.changeCount + (isChange ? 1 : 0) : 0,
            },
          },
          eventLog: appendEvent(prev.eventLog, isChange ? 'answer_change' : 'option_confirm', {
            questionId,
            questionNumber: qNum,
            detail: isChange
              ? `Changed answer from ${existing.selectedOption} to ${letter}`
              : `Confirmed Option ${letter}`,
          }),
        };

        persistSessionToDisk(updated);
        return updated;
      });

      return { previous };
    },
    [persistSessionToDisk]
  );

  const handleNavigate = useCallback(
    (newIndex: number, newPhase?: ActiveExamSession['phase']) => {
      setActiveSession((prev) => {
        if (!prev) return prev;
        const updated: ActiveExamSession = {
          ...prev,
          currentQuestionIndex: newIndex,
          phase: newPhase ?? prev.phase,
          lastHeartbeatAt: new Date().toISOString(),
        };
        persistSessionToDisk(updated);
        return updated;
      });
    },
    [persistSessionToDisk]
  );

  const handleSetPhase = useCallback(
    (phase: ActiveExamSession['phase']) => {
      setActiveSession((prev) => {
        if (!prev) return prev;
        const updated: ActiveExamSession = {
          ...prev,
          phase,
          lastHeartbeatAt: new Date().toISOString(),
        };
        persistSessionToDisk(updated);
        return updated;
      });
    },
    [persistSessionToDisk]
  );

  /**
   * Seals a finalized `.vxpkg` session into a `.vxres` file encrypted to Studio's public key,
   * downloads it immediately, saves ciphertext for re-export, and wipes decrypted session data.
   */
  const sealAndExportSession = useCallback(
    async (finalized: ActiveExamSession, speakConfirmation: boolean) => {
      const sealedFile: SealedResultsFile = await sealResultsVxRes(finalized);
      const fileName = buildVxResFileName(finalized);
      const record: StoredSealedExportRecord = {
        resultId: sealedFile.resultId,
        fileName,
        candidateName: finalized.candidate.name,
        candidateId: finalized.candidate.id,
        examTitle: finalized.exam.title,
        sealedAt: sealedFile.header.sealedAt,
        sealedFile,
      };

      await examStorage.saveSealedExportRecord(record);
      const allRecords = await examStorage.loadSealedExportRecords();
      setSealedExports(allRecords);
      setLatestSealedRecord(record);

      // Immediately export `.vxres`
      downloadJsonFile(fileName, sealedFile);

      // Clear active encrypted session from IndexedDB/localStorage
      await examStorage.clearEncryptedSessionEnvelope();
      await examStorage.clearActiveSession();

      // Clear decrypted exam & Exam Code from memory when clearDataAfterExport is enabled
      if (settingsRef.current.clearDataAfterExport !== false) {
        activeExamCodeRef.current = '';
        setUnlockedExam(null);
        setSealedMeta(null);
        // Strip questions/answers from in-memory submitted UI stub so Station retains zero readable answers
        setActiveSession((curr) =>
          curr && curr.phase === 'SUBMITTED'
            ? {
                ...curr,
                exam: { ...curr.exam, questions: [] },
                answers: {},
                eventLog: [],
              }
            : curr
        );
      }

      if (speakConfirmation) {
        void speechEngine.speak('Results saved. Give the file to the exam officer.', {
          voiceURI: settingsRef.current.voiceURI,
          rate: settingsRef.current.speechRate,
          pronunciationDictionary: settingsRef.current.pronunciationDictionary,
        });
      }
    },
    []
  );

  const handleSubmitExam = useCallback(
    (reason: 'candidate_submit' | 'time_expired' | 'invigilator_ended') => {
      const now = new Date().toISOString();
      const current = sessionRef.current;
      if (!current || current.phase === 'SUBMITTED') return;

      const eventType: EventLogType =
        reason === 'time_expired'
          ? 'auto_submit'
          : reason === 'invigilator_ended'
            ? 'invigilator_early_end'
            : 'submit';

      const finalized: ActiveExamSession = {
        ...current,
        phase: 'SUBMITTED',
        submittedAt: now,
        submissionReason: reason,
        lastHeartbeatAt: now,
        eventLog: appendEvent(current.eventLog, eventType, {
          detail: `Submitted (${reason}) with ${Object.keys(current.answers).length}/${current.exam.questions.length} answered`,
        }),
      };

      setActiveSession(finalized);

      if (finalized.isSealedPackageMode) {
        void sealAndExportSession(finalized, reason === 'invigilator_ended');
      } else {
        setCompletedSession(finalized);
        void examStorage.saveCompletedSession(finalized);
        void examStorage.clearActiveSession();
      }
    },
    [sealAndExportSession]
  );

  const handleResumeInterrupted = useCallback(
    async (extraMinutesToRestore: number, examCode?: string) => {
      const now = new Date().toISOString();
      const restoredSeconds = Math.max(0, extraMinutesToRestore) * 60;

      let session: ActiveExamSession;
      let gapSeconds: number;

      if (interruptedEncrypted) {
        if (!examCode) {
          throw new Error('Enter the Exam Code to decrypt the saved session.');
        }
        session = await decryptSessionEnvelope(interruptedEncrypted.envelope, examCode);
        gapSeconds = interruptedEncrypted.gapSeconds;
        activeExamCodeRef.current = examCode.trim();
        if (session.resultsPublicKeyJwk && session.resultsKeyId && session.packageId) {
          setSealedMeta({
            packageId: session.packageId,
            examCode: examCode.trim(),
            resultsPublicKeyJwk: session.resultsPublicKeyJwk,
            resultsKeyId: session.resultsKeyId,
          });
        }
      } else if (interruptedSession) {
        session = interruptedSession.session;
        gapSeconds = interruptedSession.gapSeconds;
      } else {
        return;
      }

      const interruptionRecord = {
        id: `int-${Date.now()}`,
        lastHeartbeatAt: session.lastHeartbeatAt,
        detectedAt: now,
        gapSeconds,
        timeRestoredSeconds: restoredSeconds,
        resolvedAt: now,
        note:
          extraMinutesToRestore > 0
            ? `Resumed by invigilator (+${extraMinutesToRestore} min restored)`
            : 'Resumed by invigilator (0 min added)',
      };

      const resumePhase: ActiveExamSession['phase'] =
        session.phase === 'REVIEW' || session.phase === 'SUBMIT_CONFIRM' ? 'REVIEW' : 'EXAM_ACTIVE';

      let nextLog = appendEvent(session.eventLog, 'power_interruption', {
        questionNumber: session.currentQuestionIndex + 1,
        detail: `Detected ${gapSeconds}s outage gap since last heartbeat`,
        meta: { gapSeconds },
      });
      nextLog = appendEvent(nextLog, 'exam_resumed', {
        questionNumber: session.currentQuestionIndex + 1,
        detail: `Exam resumed by invigilator (+${extraMinutesToRestore} min restored)`,
        meta: { timeRestoredSeconds: restoredSeconds },
      });

      const recoveredSession: ActiveExamSession = {
        ...session,
        phase: resumePhase,
        totalDurationSeconds: session.totalDurationSeconds + restoredSeconds,
        lastHeartbeatAt: now,
        interruptions: [...session.interruptions, interruptionRecord],
        eventLog: nextLog,
      };

      setInterruptedEncrypted(null);
      setInterruptedSession(null);
      setIsResumedSession(true);
      setUnlockedExam(recoveredSession.exam);
      setCandidate(recoveredSession.candidate);
      setDurationOverride(recoveredSession.exam.durationMinutes);
      persistSession(recoveredSession);
      setScreen('candidate');
    },
    [interruptedEncrypted, interruptedSession, persistSession]
  );

  const handleEndInterruptedAndScore = useCallback(
    async (examCode?: string) => {
      const now = new Date().toISOString();

      let session: ActiveExamSession;
      let gapSeconds: number;

      if (interruptedEncrypted) {
        if (!examCode) {
          throw new Error('Enter the Exam Code to decrypt and seal the saved session.');
        }
        session = await decryptSessionEnvelope(interruptedEncrypted.envelope, examCode);
        gapSeconds = interruptedEncrypted.gapSeconds;
      } else if (interruptedSession) {
        session = interruptedSession.session;
        gapSeconds = interruptedSession.gapSeconds;
      } else {
        return;
      }

      let log = appendEvent(session.eventLog, 'power_interruption', {
        detail: `Detected ${gapSeconds}s outage gap before invigilator ended exam`,
      });
      log = appendEvent(log, 'invigilator_early_end', {
        detail: session.isSealedPackageMode
          ? 'Exam ended and sealed from recovery screen'
          : 'Exam ended and scored from recovery screen',
      });

      const finalized: ActiveExamSession = {
        ...session,
        phase: 'SUBMITTED',
        submittedAt: now,
        submissionReason: 'invigilator_ended',
        interruptions: [
          ...session.interruptions,
          {
            id: `int-${Date.now()}`,
            lastHeartbeatAt: session.lastHeartbeatAt,
            detectedAt: now,
            gapSeconds,
            timeRestoredSeconds: 0,
            resolvedAt: now,
            note: session.isSealedPackageMode ? 'Ended and sealed on recovery' : 'Ended and scored on recovery',
          },
        ],
        eventLog: log,
      };

      setInterruptedEncrypted(null);
      setInterruptedSession(null);

      if (finalized.isSealedPackageMode) {
        await sealAndExportSession(finalized, true);
        setSealedBannerMessage(
          `Results saved (${buildVxResFileName(finalized)}). Give the file to the exam officer.`
        );
        setScreen('start');
      } else {
        setActiveSession(finalized);
        setCompletedSession(finalized);
        void examStorage.saveCompletedSession(finalized);
        void examStorage.clearActiveSession();
        setScreen('results');
      }
    },
    [interruptedEncrypted, interruptedSession, sealAndExportSession]
  );

  const handleDiscardInterrupted = useCallback(() => {
    setInterruptedEncrypted(null);
    setInterruptedSession(null);
    void examStorage.clearEncryptedSessionEnvelope();
    void examStorage.clearActiveSession();
  }, []);

  // Active Exam Timer & 5-Second Heartbeat Loop (identical to Phase 1, now supports encrypted autosave)
  useEffect(() => {
    const isExamClockRunning =
      screen === 'candidate' &&
      activeSession !== null &&
      (activeSession.phase === 'EXAM_ACTIVE' ||
        activeSession.phase === 'REVIEW' ||
        activeSession.phase === 'SUBMIT_CONFIRM');

    if (!isExamClockRunning) return;

    let ticksSinceHeartbeat = 0;

    const intervalId = window.setInterval(() => {
      const current = sessionRef.current;
      if (!current) return;
      if (
        current.phase !== 'EXAM_ACTIVE' &&
        current.phase !== 'REVIEW' &&
        current.phase !== 'SUBMIT_CONFIRM'
      ) {
        return;
      }

      const nextElapsed = current.elapsedActiveSeconds + 1;
      const remaining = Math.max(0, current.totalDurationSeconds - nextElapsed);
      ticksSinceHeartbeat += 1;

      if (remaining <= 0) {
        speechEngine.stop();
        void toneEngine.playTimeWarningTone().then(() => {
          void speechEngine.speak(
            current.isSealedPackageMode
              ? 'Time is up. Results saved. Give the file to the exam officer.'
              : 'Time is up. Your exam has been automatically submitted. Thank you.',
            {
              voiceURI: settingsRef.current.voiceURI,
              rate: settingsRef.current.speechRate,
              pronunciationDictionary: settingsRef.current.pronunciationDictionary,
            }
          );
        });
        handleSubmitExam('time_expired');
        return;
      }

      const candidateUpdated: ActiveExamSession = {
        ...current,
        elapsedActiveSeconds: nextElapsed,
      };

      const warning = checkTimeWarning(candidateUpdated);
      let nextAnnounced = current.announcedTimeWarnings;
      let nextEventLog = current.eventLog;

      if (warning) {
        nextAnnounced = [...current.announcedTimeWarnings, warning.key];
        nextEventLog = appendEvent(current.eventLog, 'time_warning', {
          questionNumber: current.currentQuestionIndex + 1,
          detail: warning.spokenMessage,
        });

        void toneEngine.playTimeWarningTone().then(() => {
          void speechEngine.speak(warning.spokenMessage, {
            voiceURI: settingsRef.current.voiceURI,
            rate: settingsRef.current.speechRate,
            pronunciationDictionary: settingsRef.current.pronunciationDictionary,
            interrupt: true,
          });
        });
      }

      const shouldWriteHeartbeat = ticksSinceHeartbeat >= 5 || Boolean(warning);
      const nextHeartbeat = shouldWriteHeartbeat
        ? new Date().toISOString()
        : current.lastHeartbeatAt;

      if (shouldWriteHeartbeat) ticksSinceHeartbeat = 0;

      const updated: ActiveExamSession = {
        ...candidateUpdated,
        announcedTimeWarnings: nextAnnounced,
        eventLog: nextEventLog,
        lastHeartbeatAt: nextHeartbeat,
      };

      setActiveSession(updated);
      if (shouldWriteHeartbeat) {
        persistSessionToDisk(updated);
      }
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [screen, activeSession?.phase, handleSubmitExam, persistSessionToDisk]);

  const handleReexportSealedRecord = useCallback((record: StoredSealedExportRecord) => {
    downloadJsonFile(record.fileName, record.sealedFile);
  }, []);

  if (screen === 'candidate' && activeSession) {
    return (
      <CandidateView
        session={activeSession}
        settings={settings}
        isResumedSession={isResumedSession}
        sealedExportFileName={latestSealedRecord?.fileName}
        onReexportSealedResults={
          latestSealedRecord
            ? () => handleReexportSealedRecord(latestSealedRecord)
            : undefined
        }
        onUpdateSettings={handleUpdateSettings}
        onLogEvent={handleLogEvent}
        onConfirmAnswer={handleConfirmAnswer}
        onNavigate={handleNavigate}
        onSetPhase={handleSetPhase}
        onStartRealExamFromPractice={handleStartRealExamFromPractice}
        onSubmitExam={handleSubmitExam}
        onUnlockResults={() => {
          if (activeSession.phase === 'SUBMITTED' && !activeSession.isSealedPackageMode) {
            setCompletedSession(activeSession);
            setScreen('results');
          }
        }}
        onExitToSetup={() => {
          if (
            activeSession.phase !== 'SUBMITTED' &&
            activeSession.phase !== 'PRACTICE_ACTIVE' &&
            activeSession.phase !== 'PRACTICE_COMPLETE'
          ) {
            if (activeSession.isSealedPackageMode) {
              void examStorage.loadEncryptedSessionEnvelope().then((env) => {
                if (env) setInterruptedEncrypted({ envelope: env, gapSeconds: 0 });
              });
            } else {
              setInterruptedSession({ session: activeSession, gapSeconds: 0 });
            }
          }
          if (activeSession.phase === 'SUBMITTED' && activeSession.isSealedPackageMode && latestSealedRecord) {
            setSealedBannerMessage(
              `Results saved (${latestSealedRecord.fileName}). Give the file to the exam officer.`
            );
          }
          setScreen('start');
        }}
      />
    );
  }

  // Legacy Phase 1 results view (NEVER shown for `.vxpkg` sealed exams)
  if (
    screen === 'results' &&
    (completedSession || activeSession) &&
    !(completedSession ?? activeSession)!.isSealedPackageMode
  ) {
    const targetSession = completedSession ?? activeSession!;
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900">
        <ResultsView
          session={targetSession}
          onReturnToSetup={() => {
            setScreen('start');
          }}
        />
      </div>
    );
  }

  return (
    <StationStartPanel
      unlockedExam={unlockedExam}
      isSealedPackageLoaded={Boolean(sealedMeta)}
      candidate={candidate}
      durationMinutes={durationOverride}
      settings={settings}
      interruptedSession={interruptedSession}
      interruptedEncrypted={interruptedEncrypted}
      lastCompletedSession={completedSession}
      sealedExports={sealedExports}
      sealedBannerMessage={sealedBannerMessage}
      onUnlockExam={handleUnlockExam}
      onCandidateChange={setCandidate}
      onDurationChange={setDurationOverride}
      onUpdateSettings={handleUpdateSettings}
      onStartPractice={handleStartPractice}
      onStartExam={handleStartExam}
      onResumeInterrupted={handleResumeInterrupted}
      onEndInterruptedAndScore={handleEndInterruptedAndScore}
      onDiscardInterrupted={handleDiscardInterrupted}
      onOpenLastResults={() => setScreen('results')}
      onReexportSealedRecord={handleReexportSealedRecord}
      onClearSealedRecords={() => {
        setSealedExports([]);
        setLatestSealedRecord(null);
        void examStorage.clearSealedExportRecords();
      }}
    />
  );
}
