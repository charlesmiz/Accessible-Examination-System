import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  FileUp,
  RotateCcw,
} from 'lucide-react';
import { ExamQuestion, PronunciationEntry } from '../../types/exam';
import { IMPORTER_PLUGINS } from '../importers/importerRegistry';
import { downloadSpreadsheetTemplate } from '../importers/spreadsheetImporter';
import { ImporterResult } from '../importers/types';
import { analyzeExamReadiness, ReadinessConfig } from '../readiness/audioReadiness';

interface ImportWizardProps {
  dictionary: PronunciationEntry[];
  readinessConfig: ReadinessConfig;
  onCompleteImport: (questions: ExamQuestion[]) => void;
}

const SAMPLE_PASTE_TEXT = `1. Which strong mineral acid has the chemical formula H2SO4?
A. Hydrochloric acid
B. Nitric acid
C. Sulfuric acid
D. Phosphoric acid
Answer: C

2. See Figure 2 below. Which enzyme catalyzes the first committed step of glycolysis?
A. Hexokinase
B. Phosphofructokinase-1
C. Both A and B
D. All of the above

3. True or False: The normal fasting blood glucose concentration is approximately 4.0 to 5.5 mmol/L.
A. True
B. False
Answer: A`;

export const ImportWizard: React.FC<ImportWizardProps> = ({
  dictionary,
  readinessConfig,
  onCompleteImport,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedPluginId, setSelectedPluginId] = useState<string>(IMPORTER_PLUGINS[0].id);
  const [pasteText, setPasteText] = useState('');
  const [fileName, setFileName] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState('');
  const [result, setResult] = useState<ImporterResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedPlugin = useMemo(
    () => IMPORTER_PLUGINS.find((p) => p.id === selectedPluginId) ?? IMPORTER_PLUGINS[0],
    [selectedPluginId]
  );

  // Run Audio Readiness preview on parsed questions to compute accurate Ready vs Needs Attention counts
  const previewReadiness = useMemo(() => {
    if (!result) return null;
    return analyzeExamReadiness(result.questions, dictionary, readinessConfig);
  }, [result, dictionary, readinessConfig]);

  const handleRunTextParse = async () => {
    setParseError('');
    if (!pasteText.trim()) {
      setParseError('Paste your exam questions into the text box before continuing.');
      return;
    }
    setParsing(true);
    try {
      const parsed = await selectedPlugin.parse({
        fileName: 'Pasted text',
        textContent: pasteText,
      });
      setResult(parsed);
      setStep(3);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Failed to parse pasted text.');
    } finally {
      setParsing(false);
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setParseError('');
    setFileName(file.name);
    setParsing(true);

    try {
      const isBinary =
        selectedPlugin.id === 'spreadsheet' || selectedPlugin.id === 'docx';
      if (isBinary) {
        const buffer = await file.arrayBuffer();
        const parsed = await selectedPlugin.parse({
          fileName: file.name,
          arrayBuffer: buffer,
        });
        setResult(parsed);
      } else {
        const text = await file.text();
        const parsed = await selectedPlugin.parse({
          fileName: file.name,
          textContent: text,
        });
        setResult(parsed);
      }
      setStep(3);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Could not read uploaded file.');
    } finally {
      setParsing(false);
    }
  };

  const handleConfirmImport = () => {
    if (!result || result.questions.length === 0) return;

    // Ensure any question with blocking Audio Readiness issues starts in 'needs_attention'
    const normalizedQuestions: ExamQuestion[] = result.questions.map((q, idx) => {
      const readiness = previewReadiness?.byQuestionId[q.id];
      const hasBlocking = readiness ? readiness.blockingCount > 0 : false;
      return {
        ...q,
        id: `${q.id}_${Date.now().toString().slice(-4)}_${idx + 1}`,
        status: hasBlocking || q.status === 'needs_attention' ? 'needs_attention' : 'draft',
      };
    });

    onCompleteImport(normalizedQuestions);
  };

  const resetWizard = () => {
    setStep(1);
    setResult(null);
    setParseError('');
    setFileName('');
  };

  const readyCount = previewReadiness?.readyToApproveCount ?? 0;
  const needsAttentionCount =
    result && previewReadiness
      ? result.questions.length - previewReadiness.readyToApproveCount
      : 0;
  const skippedCount =
    (result?.skippedItems.length ?? 0) + (result?.unparsedBlocks.length ?? 0);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
      {/* Pipeline Step Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg font-bold text-slate-950">Unified Import Wizard</h2>
          <p className="text-sm text-slate-600">
            Upload or Paste &rarr; Read &rarr; Convert &rarr; Check &rarr; Human Review
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs font-semibold">
          <span className={step === 1 ? 'text-emerald-800' : 'text-slate-500'}>
            1. Choose Source
          </span>
          <span aria-hidden="true" className="text-slate-300">/</span>
          <span className={step === 2 ? 'text-emerald-800' : 'text-slate-500'}>
            2. Upload or Paste
          </span>
          <span aria-hidden="true" className="text-slate-300">/</span>
          <span className={step === 3 ? 'text-emerald-800' : 'text-slate-500'}>
            3. Preview &amp; Send to Review
          </span>
        </div>
      </div>

      {/* STEP 1: Choose Source Plugin */}
      {step === 1 && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {IMPORTER_PLUGINS.map((plugin) => {
              const active = plugin.id === selectedPluginId;
              return (
                <button
                  key={plugin.id}
                  type="button"
                  onClick={() => setSelectedPluginId(plugin.id)}
                  className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                    active
                      ? 'border-emerald-700 bg-emerald-50/50'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <p className="text-sm font-bold text-slate-950">{plugin.label}</p>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    {plugin.shortDescription}
                  </p>
                  <p className="mt-2 text-xs font-mono text-slate-500">
                    {plugin.inputMode === 'text'
                      ? 'Direct text paste'
                      : plugin.acceptedExtensions.join(', ')}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
            <p className="text-xs font-bold text-slate-900">
              Offline Sample Files (Same 10-Question Exam Across All Formats + Messy Warnings File)
            </p>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {[
                { href: '/sample-data/sample-exam-10q.csv', label: 'sample-exam-10q.csv' },
                { href: '/sample-data/sample-exam-10q.docx', label: 'sample-exam-10q.docx' },
                { href: '/sample-data/sample-exam-10q.gift', label: 'sample-exam-10q.gift' },
                { href: '/sample-data/sample-exam-10q.xml', label: 'sample-exam-10q.xml' },
                {
                  href: '/sample-data/messy-warnings-sample.txt',
                  label: 'messy-warnings-sample.txt (triggers warnings)',
                },
              ].map((file) => (
                <a
                  key={file.href}
                  href={file.href}
                  download
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                >
                  <Download className="h-3 w-3 text-emerald-700" aria-hidden="true" />
                  {file.label}
                </a>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 pt-4">
            <p className="text-xs text-slate-500">
              All importers run 100% locally offline with deterministic rules—no AI guessing.
            </p>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 cursor-pointer"
            >
              Continue with {selectedPlugin.label}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: Upload or Paste */}
      {step === 2 && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-950">{selectedPlugin.label}</h3>
              <p className="text-xs text-slate-600">{selectedPlugin.shortDescription}</p>
            </div>
            <button
              type="button"
              onClick={() => setStep(1)}
              className="text-xs font-semibold text-slate-600 hover:text-slate-950 cursor-pointer"
            >
              &larr; Change Source
            </button>
          </div>

          {selectedPlugin.id === 'spreadsheet' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="text-xs text-slate-700 space-y-1 max-w-2xl">
                <p className="font-semibold text-slate-900">
                  Spreadsheet Columns (one row per question)
                </p>
                <p className="font-mono text-slate-600">
                  id, type, question, option_a, option_b, option_c, option_d, option_e, correct,
                  spoken_question, spoken_a..e, image_description, marks, topic
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => downloadSpreadsheetTemplate('xlsx')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  Download .xlsx Template
                </button>
                <button
                  type="button"
                  onClick={() => downloadSpreadsheetTemplate('csv')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-slate-700" aria-hidden="true" />
                  Download .csv Template
                </button>
              </div>
            </div>
          )}

          {selectedPlugin.inputMode === 'text' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="paste-import-area" className="text-sm font-semibold text-slate-800">
                  Paste Questions (numbered 1. / Q1., options A–E, inline &ldquo;Answer: B&rdquo; or end Answer Key)
                </label>
                <button
                  type="button"
                  onClick={() => setPasteText(SAMPLE_PASTE_TEXT)}
                  className="text-xs font-semibold text-emerald-800 hover:underline cursor-pointer"
                >
                  Load Example Text
                </button>
              </div>
              <textarea
                id="paste-import-area"
                rows={11}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={SAMPLE_PASTE_TEXT}
                className="w-full rounded-lg border border-slate-300 bg-white p-3.5 font-mono text-xs leading-relaxed text-slate-900"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={parsing}
                  onClick={() => void handleRunTextParse()}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                >
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  {parsing ? 'Parsing...' : 'Parse & Preview Questions'}
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-8 text-center space-y-4">
              <FileUp className="mx-auto h-8 w-8 text-slate-500" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Choose a {selectedPlugin.acceptedExtensions.join(' or ')} file from your computer
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Processed completely offline in your browser—no file leaves this machine.
                </p>
              </div>
              <div>
                <button
                  type="button"
                  disabled={parsing}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  <FileUp className="h-4 w-4" aria-hidden="true" />
                  {parsing ? 'Reading file...' : `Select ${selectedPlugin.label} File`}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={selectedPlugin.acceptedExtensions.join(',')}
                  className="hidden"
                  onChange={(e) => {
                    void handleFileSelected(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>
          )}

          {parseError && (
            <p role="alert" className="text-sm font-semibold text-red-700">
              {parseError}
            </p>
          )}
        </div>
      )}

      {/* STEP 3: Preview Parsed Results */}
      {step === 3 && result && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-950">
                Import Preview — {result.formatLabel}
                {fileName ? ` (${fileName})` : ''}
              </h3>
              <p className="text-xs text-slate-600">
                Review counts below before adding these questions to the human Review screen.
              </p>
            </div>
            <button
              type="button"
              onClick={resetWizard}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-950 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Start Over
            </button>
          </div>

          {/* 4-Column Counts Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-600">Questions Found</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-950">
                {result.questions.length}
              </p>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-4">
              <p className="text-xs font-medium text-emerald-900">Ready for Review</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-800">
                {readyCount}
              </p>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4">
              <p className="text-xs font-medium text-amber-900">Needs Attention</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-800">
                {needsAttentionCount}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-600">Skipped / Unparsed</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {skippedCount}
              </p>
            </div>
          </div>

          {result.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 space-y-1">
              <p className="font-bold">Parser Notes:</p>
              <ul className="list-disc pl-5 space-y-0.5">
                {result.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Unparsed / Ambiguous Blocks */}
          {result.unparsedBlocks.length > 0 && (
            <div className="rounded-lg border border-red-200 bg-red-50/70 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-bold text-red-900">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Unparsed or Ambiguous Blocks ({result.unparsedBlocks.length}) — Not Guessed
                </span>
              </div>
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {result.unparsedBlocks.map((block, i) => (
                  <div key={i} className="rounded-lg border border-red-200 bg-white p-3 text-xs">
                    <p className="font-semibold text-red-800">
                      {block.location}: {block.reason}
                    </p>
                    <pre className="mt-1 whitespace-pre-wrap font-mono text-slate-700">
                      {block.rawText}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Skipped Unsupported Question Types */}
          {result.skippedItems.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 space-y-2">
              <p className="text-sm font-bold text-amber-950">
                Skipped Unsupported Question Types ({result.skippedItems.length})
              </p>
              <ul className="space-y-1.5 text-xs text-slate-800 max-h-48 overflow-y-auto">
                {result.skippedItems.map((item, i) => (
                  <li key={i} className="flex flex-wrap gap-x-2">
                    <span className="font-mono font-semibold text-amber-900">{item.location}</span>
                    {item.title && <span className="font-semibold">({item.title})</span>}
                    <span className="text-slate-600">[{item.type}] — {item.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Quick preview of parsed questions */}
          {result.questions.length > 0 && (
            <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-200">
              {result.questions.map((q, idx) => {
                const qReady = previewReadiness?.byQuestionId[q.id];
                return (
                  <div key={q.id} className="p-3.5 text-xs flex items-start justify-between gap-4">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-semibold text-slate-950">
                        {idx + 1}. {q.text}
                      </p>
                      <p className="text-slate-600">
                        {q.options.length} options · Answer:{' '}
                        <span className="font-mono font-bold text-slate-900">
                          {q.correct || 'MISSING'}
                        </span>
                        {q.source?.location ? ` · ${q.source.location}` : ''}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 font-semibold ${
                        qReady?.canApprove ? 'text-emerald-800' : 'text-amber-800'
                      }`}
                    >
                      {qReady?.canApprove ? 'Ready' : `${qReady?.blockingCount ?? 1} blocking`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              Back
            </button>

            <button
              type="button"
              disabled={result.questions.length === 0}
              onClick={handleConfirmImport}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Import {result.questions.length} Question{result.questions.length === 1 ? '' : 's'} &amp;
              Continue to Review Screen
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
