import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Plus,
  Square,
  Trash2,
  Volume2,
  Wand2,
} from 'lucide-react';
import { speechEngine } from '../../audio/speechEngine';
import { toneEngine } from '../../audio/tones';
import { buildQuestionReadSegments, OPTION_LETTERS } from '../../engine/examStateMachine';
import {
  ExamQuestion,
  InvigilatorSettings,
  OptionLetter,
  PronunciationEntry,
  QuestionReviewStatus,
} from '../../types/exam';
import {
  analyzeExamReadiness,
  computeFinalSpokenPreview,
  ReadinessConfig,
  ReadinessIssue,
} from '../readiness/audioReadiness';

interface ReviewScreenProps {
  questions: ExamQuestion[];
  settings: InvigilatorSettings;
  readinessConfig: ReadinessConfig;
  onUpdateReadinessConfig: (config: ReadinessConfig) => void;
  onUpdateQuestion: (questionId: string, updater: (q: ExamQuestion) => ExamQuestion) => void;
  onDeleteQuestion: (questionId: string) => void;
  onApproveAllReady: () => void;
  onAddPronunciationEntry: (entry: PronunciationEntry) => void;
}

export const ReviewScreen: React.FC<ReviewScreenProps> = ({
  questions,
  settings,
  readinessConfig,
  onUpdateReadinessConfig,
  onUpdateQuestion,
  onDeleteQuestion,
  onApproveAllReady,
  onAddPronunciationEntry,
}) => {
  const [filter, setFilter] = useState<'all' | 'needs_attention' | 'draft' | 'approved'>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [playingKey, setPlayingKey] = useState<string | null>(null);

  const report = useMemo(
    () => analyzeExamReadiness(questions, settings.pronunciationDictionary, readinessConfig),
    [questions, settings.pronunciationDictionary, readinessConfig]
  );

  const stopAudio = () => {
    speechEngine.stop();
    setPlayingKey(null);
  };

  const listenToQuestion = (q: ExamQuestion, idx: number) => {
    stopAudio();
    const key = `q:${q.id}`;
    setPlayingKey(key);
    const segments = buildQuestionReadSegments(q, idx, questions.length);
    void speechEngine.speakSequence(segments, {
      voiceURI: settings.voiceURI,
      rate: settings.speechRate,
      pronunciationDictionary: settings.pronunciationDictionary,
      onEnd: () => setPlayingKey((curr) => (curr === key ? null : curr)),
    });
  };

  const listenToOption = async (q: ExamQuestion, optIdx: number) => {
    stopAudio();
    const letter = OPTION_LETTERS[optIdx];
    const key = `opt:${q.id}:${letter}`;
    setPlayingKey(key);
    const spokenText = q.optionsSpoken?.[optIdx]?.trim() || q.options[optIdx];
    await toneEngine.playOptionTone(letter);
    void speechEngine.speak(`Option ${letter}: ${spokenText}`, {
      voiceURI: settings.voiceURI,
      rate: settings.speechRate,
      pronunciationDictionary: settings.pronunciationDictionary,
      onEnd: () => setPlayingKey((curr) => (curr === key ? null : curr)),
    });
  };

  const handleAcceptSymbolSuggestion = (
    q: ExamQuestion,
    issue: ReadinessIssue,
    addToDictionary: boolean
  ) => {
    const sug = issue.symbolSuggestion;
    if (!sug) return;

    if (addToDictionary) {
      onAddPronunciationEntry({ term: sug.term, spoken: sug.suggestedSpoken });
      return;
    }

    // Or apply directly to this question/option spoken override
    onUpdateQuestion(q.id, (curr) => {
      if (sug.target === 'question') {
        const base = curr.spoken?.trim() || curr.text;
        return {
          ...curr,
          spoken: base.split(sug.term).join(sug.suggestedSpoken),
        };
      }
      if (sug.target === 'option' && sug.optionIndex !== undefined) {
        const nextSpoken = curr.options.map((_, i) => curr.optionsSpoken?.[i]);
        const base = nextSpoken[sug.optionIndex]?.trim() || curr.options[sug.optionIndex];
        nextSpoken[sug.optionIndex] = base.split(sug.term).join(sug.suggestedSpoken);
        return { ...curr, optionsSpoken: nextSpoken };
      }
      return curr;
    });
  };

  const getEffectiveStatus = (q: ExamQuestion): QuestionReviewStatus => {
    const qReadiness = report.byQuestionId[q.id];
    if (qReadiness && !qReadiness.canApprove) return 'needs_attention';
    return q.status ?? 'draft';
  };

  const filteredQuestions = questions
    .map((q, idx) => ({ q, idx, effectiveStatus: getEffectiveStatus(q) }))
    .filter((item) => {
      if (filter === 'all') return true;
      return item.effectiveStatus === filter;
    });

  const needsAttentionTotal = questions.filter((q) => getEffectiveStatus(q) === 'needs_attention').length;
  const draftTotal = questions.filter((q) => getEffectiveStatus(q) === 'draft').length;
  const approvedTotal = questions.filter((q) => getEffectiveStatus(q) === 'approved').length;

  return (
    <div className="space-y-6">
      {/* Audio Readiness Report Banner */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-950">Audio Readiness Report</h2>
            <p className="mt-1 text-sm text-slate-600">
              Runs automatically on every import and edit. Every question must be{' '}
              <strong>Approved</strong> with zero blocking issues before an exam package can be
              exported.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {playingKey && (
              <button
                type="button"
                onClick={stopAudio}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                <Square className="h-3.5 w-3.5 text-red-700" aria-hidden="true" />
                Stop Audio
              </button>
            )}
            <button
              type="button"
              disabled={report.readyToApproveCount === approvedTotal || questions.length === 0}
              onClick={onApproveAllReady}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Approve All Ready ({report.readyToApproveCount - approvedTotal})
            </button>
          </div>
        </div>

        {/* 4-column Readiness KPI Strip */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-medium text-slate-600">Overall Readiness Score</p>
            <p
              className={`mt-1 text-3xl font-bold font-mono tabular-nums ${
                report.overallScore >= 85
                  ? 'text-emerald-800'
                  : report.overallScore >= 60
                    ? 'text-amber-700'
                    : 'text-red-700'
              }`}
            >
              {report.overallScore}%
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-medium text-slate-600">Approved Progress</p>
            <p className="mt-1 text-3xl font-bold font-mono tabular-nums text-slate-950">
              {approvedTotal} / {questions.length}
            </p>
          </div>

          <div className="rounded-lg border border-red-200 bg-red-50/50 p-4">
            <p className="text-xs font-medium text-red-900">Blocking Issues</p>
            <p className="mt-1 text-3xl font-bold font-mono tabular-nums text-red-700">
              {report.blockingCount}
            </p>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-4">
            <p className="text-xs font-medium text-amber-900">Advisory Suggestions</p>
            <p className="mt-1 text-3xl font-bold font-mono tabular-nums text-amber-800">
              {report.advisoryCount}
            </p>
          </div>
        </div>

        {/* Configurable Word Limits + Filter Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                ['all', `All (${questions.length})`],
                ['needs_attention', `Needs Attention (${needsAttentionTotal})`],
                ['draft', `Draft (${draftTotal})`],
                ['approved', `Approved (${approvedTotal})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  filter === key
                    ? 'bg-white text-slate-950 shadow-sm'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <label className="flex items-center gap-2">
              <span className="font-semibold">Max question words:</span>
              <input
                type="number"
                min={10}
                max={200}
                value={readinessConfig.maxQuestionWords}
                onChange={(e) =>
                  onUpdateReadinessConfig({
                    ...readinessConfig,
                    maxQuestionWords: Math.max(10, Number(e.target.value) || 45),
                  })
                }
                className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 font-mono tabular-nums"
              />
            </label>
            <label className="flex items-center gap-2">
              <span className="font-semibold">Max option words:</span>
              <input
                type="number"
                min={5}
                max={100}
                value={readinessConfig.maxOptionWords}
                onChange={(e) =>
                  onUpdateReadinessConfig({
                    ...readinessConfig,
                    maxOptionWords: Math.max(5, Number(e.target.value) || 20),
                  })
                }
                className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 font-mono tabular-nums"
              />
            </label>
          </div>
        </div>
      </section>

      {/* Question Review Cards */}
      {filteredQuestions.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-600">
          {questions.length === 0
            ? 'No questions in this exam yet. Use the "Add & Import" tab to type or import questions.'
            : 'No questions match the selected filter.'}
        </div>
      ) : (
        <div className="space-y-5">
          {filteredQuestions.map(({ q, idx, effectiveStatus }) => {
            const qReadiness = report.byQuestionId[q.id];
            const spokenPreview = computeFinalSpokenPreview(q, settings.pronunciationDictionary);
            const isEditing = editingId === q.id;
            const statusText =
              effectiveStatus === 'approved'
                ? 'Approved'
                : effectiveStatus === 'needs_attention'
                  ? 'Needs attention'
                  : 'Draft';

            return (
              <article
                key={q.id}
                className={`rounded-xl border bg-white p-6 space-y-4 ${
                  effectiveStatus === 'needs_attention'
                    ? 'border-amber-300'
                    : effectiveStatus === 'approved'
                      ? 'border-emerald-200'
                      : 'border-slate-200'
                }`}
              >
                {/* Card Header */}
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-3.5">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600">
                      <span className="font-mono font-bold text-slate-950">
                        Question {idx + 1} ({q.id})
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{q.type === 'truefalse' ? 'True / False' : 'Multiple Choice'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{q.marks ?? 1} mark(s)</span>
                      {q.topic && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{q.topic}</span>
                        </>
                      )}
                      {q.source && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-slate-500">
                            Source: {q.source.fileName ? `${q.source.fileName} (${q.source.location ?? q.source.format})` : q.source.location ?? q.source.format}
                          </span>
                        </>
                      )}
                    </div>

                    <p
                      className={`text-xs font-bold ${
                        effectiveStatus === 'approved'
                          ? 'text-emerald-800'
                          : effectiveStatus === 'needs_attention'
                            ? 'text-amber-800'
                            : 'text-slate-600'
                      }`}
                    >
                      Status: {statusText}
                      {q.correct
                        ? ` · Answer Key: Option ${q.correct}`
                        : ' · Answer Key: MISSING (Required)'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => listenToQuestion(q, idx)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                      Listen Question
                    </button>

                    <button
                      type="button"
                      onClick={() => setEditingId(isEditing ? null : q.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        isEditing
                          ? 'bg-slate-900 text-white'
                          : 'border border-slate-300 bg-white text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                      {isEditing ? 'Done Editing' : 'Edit'}
                    </button>

                    <button
                      type="button"
                      disabled={!qReadiness?.canApprove}
                      onClick={() =>
                        onUpdateQuestion(q.id, (curr) => ({
                          ...curr,
                          status: effectiveStatus === 'approved' ? 'draft' : 'approved',
                        }))
                      }
                      title={
                        !qReadiness?.canApprove
                          ? 'Resolve all blocking issues before approving this question'
                          : 'Toggle Approved status'
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        effectiveStatus === 'approved'
                          ? 'border border-emerald-700 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                          : 'bg-emerald-700 text-white hover:bg-emerald-800'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {effectiveStatus === 'approved' ? 'Approved' : 'Approve'}
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteQuestion(q.id)}
                      className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                      title="Delete question"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      <span className="sr-only">Delete question {idx + 1}</span>
                    </button>
                  </div>
                </div>

                {/* Embedded Image Attachment (from .docx / Moodle XML) */}
                {q.imageAttachment?.dataUrl && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                    <img
                      src={q.imageAttachment.dataUrl}
                      alt={q.imageDescription || 'Imported exam diagram awaiting human description'}
                      className="max-h-36 w-auto rounded border border-slate-200 bg-white object-contain"
                    />
                    <div className="text-xs text-slate-700 space-y-1">
                      <p className="font-semibold text-slate-900">
                        Imported Image Attachment ({q.imageAttachment.filename ?? 'diagram'})
                      </p>
                      <p>
                        Blind candidates cannot see this image. Write a clear human description below
                        (never auto-generated).
                      </p>
                    </div>
                  </div>
                )}

                {/* Display vs Spoken Side-by-Side (when not editing) */}
                {!isEditing ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-slate-500">Displayed Text</p>
                        <p className="text-sm font-medium text-slate-950 leading-relaxed">
                          {q.text}
                        </p>
                        {(q.imageDescription || q.diagramDescription) && (
                          <p className="text-xs text-slate-700 pt-1">
                            <strong>Image description:</strong>{' '}
                            {q.imageDescription ?? q.diagramDescription}
                          </p>
                        )}
                      </div>

                      <div className="rounded-lg bg-slate-50 p-3.5 space-y-1">
                        <p className="text-xs font-semibold text-emerald-800">
                          Exact Spoken Audio (after dictionary &amp; overrides)
                        </p>
                        <p className="text-sm text-slate-800 leading-relaxed">
                          &ldquo;Question {idx + 1} of {questions.length}.{' '}
                          {q.type === 'truefalse' ? 'True or False. ' : ''}
                          {spokenPreview.questionSpoken}
                          {spokenPreview.imageDescriptionSpoken
                            ? ` ${spokenPreview.imageDescriptionSpoken}`
                            : ''}
                          &rdquo;
                        </p>
                      </div>
                    </div>

                    {/* Options with individual LISTEN buttons */}
                    <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                      {q.options.map((opt, optIdx) => {
                        const letter = OPTION_LETTERS[optIdx];
                        const isCorrect = q.correct === letter;
                        const optSpoken = spokenPreview.optionsSpoken[optIdx];
                        const differsFromDisplay =
                          optSpoken.toLowerCase() !== opt.trim().toLowerCase();

                        return (
                          <div
                            key={letter}
                            className={`flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm ${
                              isCorrect ? 'bg-emerald-50/60' : 'bg-white'
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <p className="text-slate-950">
                                <span className="font-mono font-bold mr-2">{letter}.</span>
                                <span>{opt}</span>
                                {isCorrect && (
                                  <span className="ml-2 text-xs font-bold text-emerald-800">
                                    (Correct Answer)
                                  </span>
                                )}
                              </p>
                              {differsFromDisplay && (
                                <p className="text-xs text-slate-600 pl-6">
                                  Spoken: &ldquo;{optSpoken}&rdquo;
                                </p>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => void listenToOption(q, optIdx)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100 shrink-0 cursor-pointer"
                            >
                              <Volume2 className="h-3 w-3 text-emerald-700" aria-hidden="true" />
                              Listen {letter}
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {q.notes && (
                      <p className="text-xs text-slate-500">
                        <strong>Setter notes:</strong> {q.notes}
                      </p>
                    )}
                  </div>
                ) : (
                  /* Inline Editor */
                  <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-800">
                          Question Text (Displayed)
                        </label>
                        <textarea
                          rows={3}
                          value={q.text}
                          onChange={(e) =>
                            onUpdateQuestion(q.id, (curr) => ({
                              ...curr,
                              text: e.target.value,
                              status: 'draft',
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-800">
                          Spoken Override (Optional)
                        </label>
                        <textarea
                          rows={3}
                          value={q.spoken ?? ''}
                          onChange={(e) =>
                            onUpdateQuestion(q.id, (curr) => ({
                              ...curr,
                              spoken: e.target.value || undefined,
                              status: 'draft',
                            }))
                          }
                          placeholder="Leave blank to use displayed text + dictionary"
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        />
                      </div>
                    </div>

                    {/* Inline Options */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-800">
                          Options ({q.options.length})
                        </span>
                        {q.type === 'mcq' && q.options.length < 5 && (
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateQuestion(q.id, (curr) => ({
                                ...curr,
                                options: [...curr.options, ''],
                                status: 'draft',
                              }))
                            }
                            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            Add Option {OPTION_LETTERS[q.options.length]}
                          </button>
                        )}
                      </div>

                      {q.options.map((opt, optIdx) => {
                        const letter = OPTION_LETTERS[optIdx];
                        return (
                          <div key={letter} className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center">
                            <div className="sm:col-span-6 flex items-center gap-2">
                              <span className="w-6 font-mono text-xs font-bold text-slate-700">
                                {letter}
                              </span>
                              <input
                                type="text"
                                value={opt}
                                onChange={(e) =>
                                  onUpdateQuestion(q.id, (curr) => {
                                    const next = [...curr.options];
                                    next[optIdx] = e.target.value;
                                    return { ...curr, options: next, status: 'draft' };
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                              />
                            </div>
                            <div className="sm:col-span-5">
                              <input
                                type="text"
                                value={q.optionsSpoken?.[optIdx] ?? ''}
                                onChange={(e) =>
                                  onUpdateQuestion(q.id, (curr) => {
                                    const nextSpoken = curr.options.map(
                                      (_, i) => curr.optionsSpoken?.[i]
                                    );
                                    nextSpoken[optIdx] = e.target.value || undefined;
                                    return { ...curr, optionsSpoken: nextSpoken, status: 'draft' };
                                  })
                                }
                                placeholder={`Spoken override for ${letter}`}
                                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div className="sm:col-span-1 flex justify-end">
                              {q.type === 'mcq' && q.options.length > 2 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateQuestion(q.id, (curr) => {
                                      const nextOpts = curr.options.filter((_, i) => i !== optIdx);
                                      const nextSpoken = curr.optionsSpoken?.filter(
                                        (_, i) => i !== optIdx
                                      );
                                      const nextCorrect =
                                        curr.correct &&
                                        OPTION_LETTERS.indexOf(curr.correct) >= nextOpts.length
                                          ? ''
                                          : curr.correct;
                                      return {
                                        ...curr,
                                        options: nextOpts,
                                        optionsSpoken: nextSpoken,
                                        correct: nextCorrect,
                                        status: 'draft',
                                      };
                                    })
                                  }
                                  className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                                  title={`Remove Option ${letter}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-800">
                          Question Type
                        </label>
                        <select
                          value={q.type}
                          onChange={(e) => {
                            const nextType = e.target.value as 'mcq' | 'truefalse';
                            onUpdateQuestion(q.id, (curr) => ({
                              ...curr,
                              type: nextType,
                              options: nextType === 'truefalse' ? ['True', 'False'] : curr.options,
                              correct:
                                nextType === 'truefalse' &&
                                curr.correct !== 'A' &&
                                curr.correct !== 'B'
                                  ? ''
                                  : curr.correct,
                              status: 'draft',
                            }));
                          }}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                        >
                          <option value="mcq">Multiple Choice</option>
                          <option value="truefalse">True / False</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-800">
                          Correct Answer Key
                        </label>
                        <select
                          value={q.correct}
                          onChange={(e) =>
                            onUpdateQuestion(q.id, (curr) => ({
                              ...curr,
                              correct: e.target.value as OptionLetter | '',
                              status: 'draft',
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                        >
                          <option value="">-- Missing (select) --</option>
                          {OPTION_LETTERS.slice(0, q.options.length).map((l) => (
                            <option key={l} value={l}>
                              Option {l}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-800">Marks</label>
                        <input
                          type="number"
                          min={1}
                          value={q.marks ?? 1}
                          onChange={(e) =>
                            onUpdateQuestion(q.id, (curr) => ({
                              ...curr,
                              marks: Math.max(1, Number(e.target.value) || 1),
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-800">Topic</label>
                        <input
                          type="text"
                          value={q.topic ?? ''}
                          onChange={(e) =>
                            onUpdateQuestion(q.id, (curr) => ({
                              ...curr,
                              topic: e.target.value || undefined,
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-800">
                          Image / Diagram Description (Spoken to Candidate)
                        </label>
                        <input
                          type="text"
                          value={q.imageDescription ?? q.diagramDescription ?? ''}
                          onChange={(e) =>
                            onUpdateQuestion(q.id, (curr) => ({
                              ...curr,
                              imageDescription: e.target.value || undefined,
                              status: 'draft',
                            }))
                          }
                          placeholder="Write an objective description of the figure/table/diagram..."
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-800">
                          Internal Setter Notes
                        </label>
                        <input
                          type="text"
                          value={q.notes ?? ''}
                          onChange={(e) =>
                            onUpdateQuestion(q.id, (curr) => ({
                              ...curr,
                              notes: e.target.value || undefined,
                            }))
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Per-Question Audio Readiness Issues */}
                {qReadiness && qReadiness.issues.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {qReadiness.issues.map((issue) => (
                      <div
                        key={issue.id}
                        className={`rounded-lg border p-3 text-xs flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between ${
                          issue.severity === 'blocking'
                            ? 'border-red-200 bg-red-50/70 text-red-950'
                            : 'border-amber-200 bg-amber-50/70 text-amber-950'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          {issue.severity === 'blocking' ? (
                            <AlertOctagon
                              className="mt-0.5 h-4 w-4 text-red-700 shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <AlertTriangle
                              className="mt-0.5 h-4 w-4 text-amber-700 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <div>
                            <p className="font-semibold">
                              {issue.severity === 'blocking' ? 'Blocking: ' : 'Advisory: '}
                              {issue.message}
                            </p>
                            <p className="mt-0.5 text-slate-700">{issue.suggestedFix}</p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {issue.symbolSuggestion && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleAcceptSymbolSuggestion(q, issue, true)}
                                className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 whitespace-nowrap cursor-pointer"
                              >
                                <Wand2 className="h-3 w-3" aria-hidden="true" />
                                Add to Dictionary
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAcceptSymbolSuggestion(q, issue, false)}
                                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                              >
                                Apply Here Only
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setEditingId(q.id)}
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                          >
                            Edit Question
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
