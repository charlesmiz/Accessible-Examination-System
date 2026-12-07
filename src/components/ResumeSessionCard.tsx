import React, { useState } from 'react';
import { AlertTriangle, Lock, Play, Trash2 } from 'lucide-react';
import { ActiveExamSession, EncryptedSessionEnvelope } from '../types/exam';
import { formatDurationMMSS } from '../utils/exportResults';

interface ResumeSessionCardProps {
  session?: ActiveExamSession;
  encryptedEnvelope?: EncryptedSessionEnvelope;
  detectedGapSeconds: number;
  expectedPin: string;
  maxRecoveryMinutes: number;
  onResume: (extraMinutesToRestore: number, examCode?: string) => void | Promise<void>;
  onEndAndScore: (examCode?: string) => void | Promise<void>;
  onDiscard: () => void;
}

export const ResumeSessionCard: React.FC<ResumeSessionCardProps> = ({
  session,
  encryptedEnvelope,
  detectedGapSeconds,
  expectedPin,
  maxRecoveryMinutes,
  onResume,
  onEndAndScore,
  onDiscard,
}) => {
  const [pin, setPin] = useState('');
  const [examCode, setExamCode] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [extraMinutes, setExtraMinutes] = useState(0);
  const [busy, setBusy] = useState(false);

  const isEncrypted = Boolean(encryptedEnvelope);
  const candidate = encryptedEnvelope ? encryptedEnvelope.candidate : session!.candidate;
  const currentQuestionNumber = encryptedEnvelope
    ? encryptedEnvelope.currentQuestionIndex + 1
    : session!.currentQuestionIndex + 1;
  const totalQuestions = encryptedEnvelope
    ? encryptedEnvelope.totalQuestions
    : session!.exam.questions.length;
  const answeredCount = encryptedEnvelope
    ? encryptedEnvelope.answeredCount
    : Object.keys(session!.answers).length;
  const remainingSeconds = encryptedEnvelope
    ? Math.max(0, encryptedEnvelope.totalDurationSeconds - encryptedEnvelope.elapsedActiveSeconds)
    : Math.max(0, session!.totalDurationSeconds - session!.elapsedActiveSeconds);
  const lastHeartbeatAt = encryptedEnvelope
    ? encryptedEnvelope.lastHeartbeatAt
    : session!.lastHeartbeatAt;

  const gapMinutes = Math.floor(detectedGapSeconds / 60);
  const gapRemainderSec = detectedGapSeconds % 60;

  const verifyPin = (): boolean => {
    if (pin.trim() !== expectedPin.trim()) {
      setErrorMsg('Enter the valid invigilator PIN to authorize this action.');
      return false;
    }
    setErrorMsg('');
    return true;
  };

  const handleResumeClick = async () => {
    if (!verifyPin()) return;
    if (isEncrypted && !examCode.trim()) {
      setErrorMsg('Enter the Exam Code to unlock the encrypted saved session.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      await onResume(extraMinutes, isEncrypted ? examCode : undefined);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not unlock interrupted session.');
    } finally {
      setBusy(false);
    }
  };

  const handleEndClick = async () => {
    if (!verifyPin()) return;
    if (isEncrypted && !examCode.trim()) {
      setErrorMsg('Enter the Exam Code to unlock and seal the interrupted session.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      await onEndAndScore(isEncrypted ? examCode : undefined);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not seal interrupted session.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="interrupted-session-heading"
      className="rounded-xl border border-amber-300 bg-amber-50/70 p-6"
    >
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-2 max-w-2xl">
          <div className="flex items-center gap-2 text-amber-900">
            <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <h2 id="interrupted-session-heading" className="text-lg font-bold">
              Interrupted Exam Detected — Ready to Resume
            </h2>
          </div>

          <p className="text-sm text-slate-800 leading-relaxed">
            {isEncrypted
              ? 'An encrypted unfinished examination was recovered from local offline storage. Enter the invigilator PIN and Exam Code to decrypt and resume right where the candidate stopped.'
              : 'An unfinished examination was recovered from local offline storage. The exam timer paused automatically while the browser was closed, and all confirmed answers are intact.'}
          </p>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-sm text-slate-800 font-medium">
            <span>Candidate: {candidate.name}</span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="font-mono">ID: {candidate.id}</span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="tabular-nums">
              Question {currentQuestionNumber} of {totalQuestions}
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="tabular-nums">
              Answered: {answeredCount}/{totalQuestions}
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="font-mono tabular-nums">
              Time Left: {formatDurationMMSS(remainingSeconds)}
            </span>
          </div>

          <p className="text-xs text-amber-900 font-mono tabular-nums">
            Last heartbeat: {new Date(lastHeartbeatAt).toLocaleTimeString()} · Detected gap:{' '}
            {gapMinutes}m {gapRemainderSec}s (logged as power interruption)
          </p>
        </div>

        <div className="w-full lg:w-96 space-y-4 border-t border-amber-200 pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
          <div>
            <label htmlFor="resume-extra-time" className="flex items-center justify-between text-sm font-semibold text-slate-900">
              <span>Give back disorientation time</span>
              <span className="font-mono tabular-nums text-emerald-800">
                +{extraMinutes} min (max {maxRecoveryMinutes} min)
              </span>
            </label>
            <input
              id="resume-extra-time"
              type="range"
              min={0}
              max={maxRecoveryMinutes}
              step={1}
              value={extraMinutes}
              onChange={(e) => setExtraMinutes(Number(e.target.value))}
              className="mt-2 w-full accent-emerald-700 cursor-pointer"
            />
            <p className="mt-1 text-xs text-slate-600">
              Elapsed time did not run during the outage. Add optional recovery time up to the cap.
            </p>
          </div>

          {isEncrypted && (
            <div>
              <label htmlFor="resume-exam-code-input" className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Lock className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                <span>Exam Code (required to decrypt saved answers)</span>
              </label>
              <input
                id="resume-exam-code-input"
                type="password"
                autoComplete="off"
                value={examCode}
                onChange={(e) => {
                  setExamCode(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="e.g. K7M9-P4X2-R8W5"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono tracking-wider text-slate-900"
              />
            </div>
          )}

          <div>
            <label htmlFor="resume-pin-input" className="block text-sm font-semibold text-slate-900">
              Invigilator PIN (required to resume or end)
            </label>
            <input
              id="resume-pin-input"
              type="password"
              inputMode="numeric"
              value={pin}
              onChange={(e) => {
                setPin(e.target.value);
                if (errorMsg) setErrorMsg('');
              }}
              placeholder="Enter PIN"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono tracking-widest text-slate-900"
            />
            {errorMsg && (
              <p className="mt-1.5 text-xs font-semibold text-red-700" role="alert">
                {errorMsg}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleResumeClick()}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              {busy ? 'Unlocking...' : 'Resume Exam'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleEndClick()}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {isEncrypted ? 'End & Seal' : 'End & Score'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (verifyPin()) onDiscard();
              }}
              title="Discard interrupted session"
              className="inline-flex items-center justify-center rounded-lg border border-red-200 bg-white p-2.5 text-red-700 hover:bg-red-50 cursor-pointer"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">Discard session</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
