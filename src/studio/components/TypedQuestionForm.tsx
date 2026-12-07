import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { OPTION_LETTERS } from '../../engine/examStateMachine';
import { ExamQuestion, OptionLetter, QuestionType } from '../../types/exam';

interface TypedQuestionFormProps {
  existingCount: number;
  onAddQuestion: (question: ExamQuestion) => void;
}

export const TypedQuestionForm: React.FC<TypedQuestionFormProps> = ({
  existingCount,
  onAddQuestion,
}) => {
  const [type, setType] = useState<QuestionType>('mcq');
  const [text, setText] = useState('');
  const [spoken, setSpoken] = useState('');
  const [options, setOptions] = useState<string[]>(['', '', '', '']);
  const [optionsSpoken, setOptionsSpoken] = useState<string[]>(['', '', '', '']);
  const [correct, setCorrect] = useState<OptionLetter | ''>('');
  const [imageDescription, setImageDescription] = useState('');
  const [marks, setMarks] = useState<number>(1);
  const [topic, setTopic] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  const handleTypeChange = (nextType: QuestionType) => {
    setType(nextType);
    if (nextType === 'truefalse') {
      setOptions(['True', 'False']);
      setOptionsSpoken(['', '']);
      if (correct !== 'A' && correct !== 'B') setCorrect('');
    } else if (options.length < 4) {
      setOptions(['', '', '', '']);
      setOptionsSpoken(['', '', '', '']);
    }
  };

  const handleAddOptionSlot = () => {
    if (type === 'truefalse' || options.length >= 5) return;
    setOptions([...options, '']);
    setOptionsSpoken([...optionsSpoken, '']);
  };

  const handleRemoveOptionSlot = (idx: number) => {
    if (type === 'truefalse' || options.length <= 2) return;
    const next = options.filter((_, i) => i !== idx);
    const nextSpoken = optionsSpoken.filter((_, i) => i !== idx);
    setOptions(next);
    setOptionsSpoken(nextSpoken);
    if (correct && OPTION_LETTERS.indexOf(correct) >= next.length) {
      setCorrect('');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSavedNotice('');

    if (!text.trim()) {
      setError('Enter the question text.');
      return;
    }
    const cleanOptions = options.map((o) => o.trim());
    if (cleanOptions.some((o) => !o)) {
      setError('Fill in all visible option fields or remove extra blank options.');
      return;
    }

    const hasSpokenOpts = optionsSpoken.some((s) => s.trim().length > 0);
    const qId = `q${existingCount + 1}_${Date.now().toString().slice(-4)}`;

    const newQuestion: ExamQuestion = {
      id: qId,
      type,
      text: text.trim(),
      ...(spoken.trim() ? { spoken: spoken.trim() } : {}),
      options: cleanOptions,
      ...(hasSpokenOpts
        ? { optionsSpoken: optionsSpoken.map((s) => (s.trim() ? s.trim() : undefined)) }
        : {}),
      correct,
      ...(imageDescription.trim() ? { imageDescription: imageDescription.trim() } : {}),
      marks: marks > 0 ? marks : 1,
      ...(topic.trim() ? { topic: topic.trim() } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      status: correct ? 'draft' : 'needs_attention',
      importWarnings: correct ? [] : ['Answer key not selected yet.'],
      source: {
        format: 'typed',
        location: `Typed question #${existingCount + 1}`,
      },
    };

    onAddQuestion(newQuestion);

    // Reset form for rapid entry
    setText('');
    setSpoken('');
    setOptions(type === 'truefalse' ? ['True', 'False'] : ['', '', '', '']);
    setOptionsSpoken(type === 'truefalse' ? ['', ''] : ['', '', '', '']);
    setCorrect('');
    setImageDescription('');
    setNotes('');
    setSavedNotice('Question added to the Review queue.');
  };

  const allowedLetters = OPTION_LETTERS.slice(0, options.length);

  return (
    <form onSubmit={handleSubmit} className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg font-bold text-slate-950">Type a Question Manually</h2>
          <p className="text-sm text-slate-600">
            Create an MCQ (2–5 options) or True/False question. Audio Readiness checks run
            automatically after saving.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => handleTypeChange('mcq')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
              type === 'mcq' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            Multiple Choice (2–5)
          </button>
          <button
            type="button"
            onClick={() => handleTypeChange('truefalse')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
              type === 'truefalse'
                ? 'bg-white text-slate-950 shadow-sm'
                : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            True / False
          </button>
        </div>
      </div>

      <div className="space-y-4">
        <div>
          <label htmlFor="typed-q-text" className="block text-sm font-semibold text-slate-800">
            Question Text
          </label>
          <textarea
            id="typed-q-text"
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type the question clearly as it appears on paper..."
            className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-950"
          />
        </div>

        <div>
          <label htmlFor="typed-q-spoken" className="block text-sm font-semibold text-slate-800">
            Optional Spoken Override (for math, chemical formulas, or abbreviations)
          </label>
          <input
            id="typed-q-spoken"
            type="text"
            value={spoken}
            onChange={(e) => setSpoken(e.target.value)}
            placeholder="Leave blank to use question text + pronunciation dictionary"
            className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-950"
          />
        </div>

        {/* Options list */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-800">
              Options ({options.length})
            </span>
            {type === 'mcq' && options.length < 5 && (
              <button
                type="button"
                onClick={handleAddOptionSlot}
                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Option {OPTION_LETTERS[options.length]}
              </button>
            )}
          </div>

          {options.map((opt, idx) => {
            const letter = OPTION_LETTERS[idx];
            return (
              <div key={letter} className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center">
                <div className="sm:col-span-6 flex items-center gap-2">
                  <span className="w-7 text-center font-mono text-sm font-bold text-slate-700">
                    {letter}
                  </span>
                  <input
                    type="text"
                    value={opt}
                    readOnly={type === 'truefalse'}
                    onChange={(e) => {
                      const next = [...options];
                      next[idx] = e.target.value;
                      setOptions(next);
                    }}
                    placeholder={`Option ${letter} text`}
                    className={`w-full rounded-lg border border-slate-300 px-3 py-2 text-sm ${
                      type === 'truefalse' ? 'bg-slate-50 text-slate-700' : 'bg-white text-slate-950'
                    }`}
                  />
                </div>
                <div className="sm:col-span-5">
                  <input
                    type="text"
                    value={optionsSpoken[idx] ?? ''}
                    onChange={(e) => {
                      const next = [...optionsSpoken];
                      next[idx] = e.target.value;
                      setOptionsSpoken(next);
                    }}
                    placeholder={`Optional spoken override for ${letter}`}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-800"
                  />
                </div>
                <div className="sm:col-span-1 flex justify-end">
                  {type === 'mcq' && options.length > 2 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveOptionSlot(idx)}
                      className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                      title={`Remove Option ${letter}`}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      <span className="sr-only">Remove Option {letter}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Correct Answer, Marks, Topic */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 pt-1">
          <div>
            <label htmlFor="typed-correct" className="block text-sm font-semibold text-slate-800">
              Correct Answer Key
            </label>
            <select
              id="typed-correct"
              value={correct}
              onChange={(e) => setCorrect(e.target.value as OptionLetter | '')}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-950"
            >
              <option value="">-- Not set (flags Needs Attention) --</option>
              {allowedLetters.map((l) => (
                <option key={l} value={l}>
                  Option {l} {type === 'truefalse' ? (l === 'A' ? '(True)' : '(False)') : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="typed-marks" className="block text-sm font-semibold text-slate-800">
              Marks
            </label>
            <input
              id="typed-marks"
              type="number"
              min={1}
              max={100}
              value={marks}
              onChange={(e) => setMarks(Math.max(1, Number(e.target.value) || 1))}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
            />
          </div>

          <div>
            <label htmlFor="typed-topic" className="block text-sm font-semibold text-slate-800">
              Topic (optional)
            </label>
            <input
              id="typed-topic"
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. Enzyme Kinetics"
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="typed-img-desc" className="block text-sm font-semibold text-slate-800">
              Image / Diagram Description (required if referencing visuals)
            </label>
            <input
              id="typed-img-desc"
              type="text"
              value={imageDescription}
              onChange={(e) => setImageDescription(e.target.value)}
              placeholder="Describe any figure, chart, or table clearly for blind candidates"
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="typed-notes" className="block text-sm font-semibold text-slate-800">
              Internal Setter Notes (not spoken)
            </label>
            <input
              id="typed-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Verify unit with Head of Dept"
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm font-semibold text-red-700">
          {error}
        </p>
      )}
      {savedNotice && (
        <p role="status" className="text-sm font-semibold text-emerald-800">
          {savedNotice}
        </p>
      )}

      <div className="flex justify-end pt-2">
        <button
          type="submit"
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add Question to Exam
        </button>
      </div>
    </form>
  );
};
