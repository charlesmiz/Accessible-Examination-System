import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Download, FileSpreadsheet, FileJson, XCircle, MinusCircle } from 'lucide-react';
import { ActiveExamSession } from '../types/exam';
import {
  calculateExamScore,
  downloadResultsCsv,
  downloadResultsJson,
  formatDurationMMSS,
} from '../utils/exportResults';

interface ResultsViewProps {
  session: ActiveExamSession;
  onReturnToSetup: () => void;
}

export const ResultsView: React.FC<ResultsViewProps> = ({ session, onReturnToSetup }) => {
  const [activeTab, setActiveTab] = useState<'answers' | 'events' | 'interruptions'>('answers');
  const score = calculateExamScore(session);

  const submissionReasonLabel =
    session.submissionReason === 'time_expired'
      ? 'Auto-submitted (Time Expired)'
      : session.submissionReason === 'invigilator_ended'
        ? 'Ended Early by Invigilator'
        : 'Submitted by Candidate';

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-6 py-8">
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="text-sm font-semibold text-emerald-800">Invigilator Result Summary</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
            {session.exam.title}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
            <span className="font-semibold text-slate-900">{session.candidate.name}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">ID: {session.candidate.id}</span>
            <span aria-hidden="true">·</span>
            <span>{submissionReasonLabel}</span>
            {session.submittedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>{new Date(session.submittedAt).toLocaleString()}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => downloadResultsCsv(session)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => downloadResultsJson(session)}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 whitespace-nowrap cursor-pointer"
          >
            <FileJson className="h-4 w-4" aria-hidden="true" />
            Export JSON (Full Log)
          </button>
          <button
            type="button"
            onClick={onReturnToSetup}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            New Exam Setup
          </button>
        </div>
      </div>

      {/* 4-column summary metrics strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm font-medium text-slate-600">Final Score</p>
          <p className="mt-2 text-3xl font-bold text-slate-950 font-mono tabular-nums">
            {score.correctCount} / {score.totalQuestions}
          </p>
          <p className="mt-1 text-sm font-semibold text-emerald-800 tabular-nums">
            {score.percentage}% correct
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm font-medium text-slate-600">Questions Answered</p>
          <p className="mt-2 text-3xl font-bold text-slate-950 font-mono tabular-nums">
            {score.answeredCount} / {score.totalQuestions}
          </p>
          <p className="mt-1 text-sm text-slate-600 tabular-nums">
            {score.unansweredCount} unanswered · {score.incorrectCount} incorrect
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm font-medium text-slate-600">Active Exam Time</p>
          <p className="mt-2 text-3xl font-bold text-slate-950 font-mono tabular-nums">
            {formatDurationMMSS(session.elapsedActiveSeconds)}
          </p>
          <p className="mt-1 text-sm text-slate-600 font-mono tabular-nums">
            Allowed: {formatDurationMMSS(session.totalDurationSeconds)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm font-medium text-slate-600">Power Interruptions</p>
          <p className="mt-2 text-3xl font-bold text-slate-950 font-mono tabular-nums">
            {session.interruptions.length}
          </p>
          <p className="mt-1 text-sm text-slate-600 tabular-nums">
            {session.eventLog.length} logged audit events
          </p>
        </div>
      </div>

      {/* Sub-navigation for detailed tables */}
      <div className="space-y-4">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('answers')}
            className={`rounded-md px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'answers'
                ? 'bg-white text-slate-950 shadow-sm'
                : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            Answer Breakdown ({score.totalQuestions})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('events')}
            className={`rounded-md px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'events'
                ? 'bg-white text-slate-950 shadow-sm'
                : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            Event Log ({session.eventLog.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('interruptions')}
            className={`rounded-md px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'interruptions'
                ? 'bg-white text-slate-950 shadow-sm'
                : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            Interruptions ({session.interruptions.length})
          </button>
        </div>

        {activeTab === 'answers' && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <th className="px-4 py-3 font-semibold">#</th>
                  <th className="px-4 py-3 font-semibold">ID</th>
                  <th className="px-4 py-3 font-semibold">Question</th>
                  <th className="px-4 py-3 font-semibold">Selected</th>
                  <th className="px-4 py-3 font-semibold">Correct</th>
                  <th className="px-4 py-3 font-semibold">Result</th>
                  <th className="px-4 py-3 font-semibold">Confirmed At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {session.exam.questions.map((q, index) => {
                  const ans = session.answers[q.id];
                  const isCorrect = ans ? ans.selectedOption === q.correct : false;
                  return (
                    <tr key={q.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-600">
                        {index + 1}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-700">{q.id}</td>
                      <td className="px-4 py-3 text-slate-900 max-w-md">{q.text}</td>
                      <td className="px-4 py-3 font-mono font-semibold text-slate-950">
                        {ans ? ans.selectedOption : '—'}
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-slate-700">
                        {q.correct}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {!ans ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-500">
                            <MinusCircle className="h-4 w-4" aria-hidden="true" />
                            Unanswered
                          </span>
                        ) : isCorrect ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-800">
                            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                            Correct
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-red-700">
                            <XCircle className="h-4 w-4" aria-hidden="true" />
                            Incorrect
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                        {ans ? new Date(ans.confirmedAt).toLocaleTimeString() : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'events' && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <th className="px-4 py-3 font-semibold">Seq</th>
                  <th className="px-4 py-3 font-semibold">Timestamp</th>
                  <th className="px-4 py-3 font-semibold">Event Type</th>
                  <th className="px-4 py-3 font-semibold">Question</th>
                  <th className="px-4 py-3 font-semibold">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {session.eventLog.map((ev) => (
                  <tr key={ev.seq} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-slate-500">
                      {ev.seq}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs font-semibold text-slate-900">
                      {ev.type}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-700">
                      {ev.questionNumber ? `Q${ev.questionNumber}` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{ev.detail ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'interruptions' && (
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            {session.interruptions.length === 0 ? (
              <p className="text-sm text-slate-600">
                No power interruptions or unexpected closures were recorded during this exam session.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-700">
                      <th className="pb-3 pr-4 font-semibold">Last Heartbeat</th>
                      <th className="pb-3 pr-4 font-semibold">Detected At</th>
                      <th className="pb-3 pr-4 font-semibold">Outage Gap</th>
                      <th className="pb-3 pr-4 font-semibold">Time Restored</th>
                      <th className="pb-3 font-semibold">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {session.interruptions.map((item) => (
                      <tr key={item.id}>
                        <td className="py-3 pr-4 font-mono text-xs tabular-nums">
                          {new Date(item.lastHeartbeatAt).toLocaleString()}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs tabular-nums">
                          {new Date(item.detectedAt).toLocaleString()}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs tabular-nums">
                          {formatDurationMMSS(item.gapSeconds)}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs tabular-nums text-emerald-800 font-semibold">
                          +{Math.round(item.timeRestoredSeconds / 60)} min
                        </td>
                        <td className="py-3 text-slate-700">{item.note ?? 'Recovered via PIN'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-slate-200 pt-4 text-xs text-slate-500">
        <span>All results are calculated and exported locally offline.</span>
        <button
          type="button"
          onClick={() => downloadResultsJson(session)}
          className="inline-flex items-center gap-1.5 font-semibold text-emerald-800 hover:underline cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Download Backup JSON
        </button>
      </div>
    </div>
  );
};
