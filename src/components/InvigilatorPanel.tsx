import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Keyboard,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  Volume2,
  WifiOff,
} from 'lucide-react';
import { speechEngine, VoiceInspection } from '../audio/speechEngine';
import { toneEngine } from '../audio/tones';
import { ACTION_LABELS, buildKeyMap } from '../config/keyMap';
import { DEFAULT_PRONUNCIATION_DICTIONARY } from '../config/pronunciation';
import { validateExamJson } from '../data/examValidator';
import { SAMPLE_EXAM } from '../data/sampleExam';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  ActionName,
  ActiveExamSession,
  CandidateInfo,
  ExamDefinition,
  InvigilatorSettings,
} from '../types/exam';
import { triggerFileDownload } from '../utils/exportResults';
import { PinModal } from './PinModal';
import { PWAInstallButton } from './PWAInstallButton';
import { ResumeSessionCard } from './ResumeSessionCard';

interface InvigilatorPanelProps {
  selectedExam: ExamDefinition;
  candidate: CandidateInfo;
  durationOverride: number;
  settings: InvigilatorSettings;
  interruptedSession: { session: ActiveExamSession; gapSeconds: number } | null;
  lastCompletedSession: ActiveExamSession | null;
  onSelectExam: (exam: ExamDefinition) => void;
  onCandidateChange: (candidate: CandidateInfo) => void;
  onDurationChange: (minutes: number) => void;
  onUpdateSettings: (partial: Partial<InvigilatorSettings>) => void;
  onStartPractice: () => void;
  onStartExam: () => void;
  onResumeInterrupted: (extraMinutes: number) => void;
  onEndInterruptedAndScore: () => void;
  onDiscardInterrupted: () => void;
  onOpenLastResults: () => void;
}

const ALL_ACTIONS: ActionName[] = [
  'OPTION_A',
  'OPTION_B',
  'OPTION_C',
  'OPTION_D',
  'PREV_QUESTION',
  'REPEAT_QUESTION',
  'NEXT_QUESTION',
  'STATUS',
  'HELP',
  'SPEED_UP',
  'SPEED_DOWN',
  'SUBMIT_CONFIRM',
];

export const InvigilatorPanel: React.FC<InvigilatorPanelProps> = ({
  selectedExam,
  candidate,
  durationOverride,
  settings,
  interruptedSession,
  lastCompletedSession,
  onSelectExam,
  onCandidateChange,
  onDurationChange,
  onUpdateSettings,
  onStartPractice,
  onStartExam,
  onResumeInterrupted,
  onEndInterruptedAndScore,
  onDiscardInterrupted,
  onOpenLastResults,
}) => {
  const [activeTab, setActiveTab] = useState<'setup' | 'audio' | 'format'>('setup');
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [uploadWarnings, setUploadWarnings] = useState<string[]>([]);
  const [uploadSuccess, setUploadSuccess] = useState<string>('');
  const [validationError, setValidationError] = useState<string>('');
  const [showResultsPinModal, setShowResultsPinModal] = useState(false);

  // Voice inspection state
  const [voiceInfo, setVoiceInfo] = useState<VoiceInspection>(() => speechEngine.inspectVoices());

  // Key remapping capture state
  const [remappingAction, setRemappingAction] = useState<ActionName | null>(null);

  // Pronunciation dictionary add inputs
  const [newTerm, setNewTerm] = useState('');
  const [newSpoken, setNewSpoken] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const isOnline = useOnlineStatus();

  const keyMap = useMemo(
    () => buildKeyMap(settings.leftHandMode, settings.customKeyBindings),
    [settings.leftHandMode, settings.customKeyBindings]
  );

  // Refresh browser speech voices when async voiceschanged fires
  useEffect(() => {
    const refresh = () => {
      const info = speechEngine.inspectVoices();
      setVoiceInfo(info);
      if (!settings.voiceURI && info.recommendedVoice) {
        onUpdateSettings({ voiceURI: info.recommendedVoice.voiceURI });
      }
    };
    refresh();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener('voiceschanged', refresh);
      return () => window.speechSynthesis.removeEventListener('voiceschanged', refresh);
    }
  }, [settings.voiceURI, onUpdateSettings]);

  // Capture a single key press when remapping an action
  useEffect(() => {
    if (!remappingAction) return;

    const handleCapture = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRemappingAction(null);
        return;
      }
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) {
        return;
      }

      const keyLabel = e.key === ' ' ? 'Spacebar' : e.key.length === 1 ? e.key.toUpperCase() : e.code;
      const existingDesc = keyMap.bindings[remappingAction].fingerDescription;
      onUpdateSettings({
        customKeyBindings: {
          ...settings.customKeyBindings,
          [remappingAction]: {
            code: e.code,
            keyLabel,
            fingerDescription: `${existingDesc} (remapped key ${keyLabel})`,
          },
        },
      });
      setRemappingAction(null);
    };

    window.addEventListener('keydown', handleCapture, true);
    return () => window.removeEventListener('keydown', handleCapture, true);
  }, [remappingAction, keyMap.bindings, settings.customKeyBindings, onUpdateSettings]);

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    setUploadErrors([]);
    setUploadWarnings([]);
    setUploadSuccess('');

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const result = validateExamJson(parsed);
        if (!result.valid || !result.exam) {
          setUploadErrors(result.errors);
          return;
        }
        onSelectExam(result.exam);
        onDurationChange(result.exam.durationMinutes);
        setUploadWarnings(result.warnings);
        setUploadSuccess(
          `Loaded "${result.exam.title}" (${result.exam.questions.length} questions, ${result.exam.durationMinutes} min).`
        );
      } catch (err) {
        setUploadErrors([
          `Could not parse JSON file: ${err instanceof Error ? err.message : 'Invalid JSON syntax.'}`,
        ]);
      }
    };
    reader.onerror = () => {
      setUploadErrors(['Could not read the selected file from disk.']);
    };
    reader.readAsText(file);
  };

  const ensureCandidateReady = (): boolean => {
    if (!candidate.name.trim()) {
      setValidationError('Please enter the candidate full name before starting.');
      return false;
    }
    if (!candidate.id.trim()) {
      setValidationError('Please enter the candidate matric or examination ID before starting.');
      return false;
    }
    if (!settings.invigilatorPin.trim() || settings.invigilatorPin.trim().length < 4) {
      setValidationError('Set an invigilator PIN of at least 4 digits before starting.');
      return false;
    }
    setValidationError('');
    return true;
  };

  const handleTestVoiceAndTones = async () => {
    speechEngine.stop();
    await toneEngine.playOptionTone('A');
    await new Promise((r) => setTimeout(r, 90));
    await toneEngine.playOptionTone('B');
    await new Promise((r) => setTimeout(r, 90));
    await toneEngine.playOptionTone('C');
    await new Promise((r) => setTimeout(r, 90));
    await toneEngine.playOptionTone('D');
    await new Promise((r) => setTimeout(r, 140));
    void speechEngine.speak(
      'Audio check. Question 1. Which strong mineral acid has the formula H2SO4? Option A, Option B, Option C, Option D. Voice and option tones are ready.',
      {
        voiceURI: settings.voiceURI,
        rate: settings.speechRate,
        pronunciationDictionary: settings.pronunciationDictionary,
      }
    );
  };

  const handleAddPronunciation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTerm.trim() || !newSpoken.trim()) return;
    const updated = [
      { term: newTerm.trim(), spoken: newSpoken.trim() },
      ...settings.pronunciationDictionary.filter((d) => d.term !== newTerm.trim()),
    ];
    onUpdateSettings({ pronunciationDictionary: updated });
    setNewTerm('');
    setNewSpoken('');
  };

  const mcqCount = selectedExam.questions.filter((q) => q.type === 'mcq').length;
  const tfCount = selectedExam.questions.filter((q) => q.type === 'truefalse').length;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Clean 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <span className="text-lg font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0">
            VoiceExam NG
          </span>

          <nav aria-label="Invigilator sections" className="flex items-center gap-6 text-sm font-semibold">
            <button
              type="button"
              onClick={() => setActiveTab('setup')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'setup'
                  ? 'text-emerald-800 border-b-2 border-emerald-700'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              Exam Setup
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('audio')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'audio'
                  ? 'text-emerald-800 border-b-2 border-emerald-700'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              Audio &amp; Keys
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('format')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'format'
                  ? 'text-emerald-800 border-b-2 border-emerald-700'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              Exam Format
            </button>
            {lastCompletedSession && (
              <button
                type="button"
                onClick={() => setShowResultsPinModal(true)}
                className="py-1 text-slate-600 hover:text-slate-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Last Results
              </button>
            )}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton />
            {!isOnline && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 whitespace-nowrap shrink-0">
                <WifiOff className="h-4 w-4" aria-hidden="true" />
                Offline Ready
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-6 py-8">
        {/* Interrupted Session Recovery Banner */}
        {interruptedSession && (
          <ResumeSessionCard
            session={interruptedSession.session}
            detectedGapSeconds={interruptedSession.gapSeconds}
            expectedPin={settings.invigilatorPin}
            maxRecoveryMinutes={settings.maxRecoveryMinutes}
            onResume={onResumeInterrupted}
            onEndAndScore={onEndInterruptedAndScore}
            onDiscard={onDiscardInterrupted}
          />
        )}

        {/* Offline Voice Capability Warning */}
        {!voiceInfo.hasOfflineCapableVoice && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <p className="font-semibold">No offline-capable speech voice detected on this browser</p>
              <p className="mt-1 text-slate-700">
                Browser speech synthesis may stop if the internet disconnects. Install local OS
                English voices (Windows Speech / macOS Voices / Linux eSpeak-NG) or attach
                pre-recorded audio files in the exam JSON.
              </p>
            </div>
          </div>
        )}

        {activeTab === 'setup' && (
          <div className="space-y-8">
            <div className="max-w-3xl">
              <h1 className="text-3xl font-bold tracking-tight text-slate-950 text-balance">
                Invigilator Examination Panel
              </h1>
              <p className="mt-2 text-base text-slate-600 leading-relaxed">
                Load an examination file, verify headphones and speech settings, and hand the
                keyboard to the candidate. All answers and audit logs are saved locally offline.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
              {/* Left Column: Exam File + Candidate Info */}
              <div className="lg:col-span-7 space-y-6">
                {/* 1. Exam Selection */}
                <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-lg font-bold text-slate-950">1. Examination Paper</h2>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectExam(SAMPLE_EXAM);
                          onDurationChange(SAMPLE_EXAM.durationMinutes);
                          setUploadErrors([]);
                          setUploadWarnings([]);
                          setUploadSuccess('Loaded built-in 10-question sample exam.');
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                      >
                        Use Built-In Sample Exam
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                      >
                        <Upload className="h-4 w-4" aria-hidden="true" />
                        Load JSON File
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".json,application/json"
                        className="hidden"
                        onChange={(e) => {
                          handleFileUpload(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4">
                    <p className="text-base font-bold text-slate-950">{selectedExam.title}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
                      <span className="tabular-nums">{selectedExam.questions.length} questions</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{mcqCount} multiple choice</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{tfCount} True/False</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">Default {selectedExam.durationMinutes} min</span>
                    </div>
                  </div>

                  {uploadSuccess && (
                    <div className="flex items-center gap-2 text-sm font-medium text-emerald-800">
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{uploadSuccess}</span>
                    </div>
                  )}

                  {uploadWarnings.length > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-950 space-y-1">
                      <p className="font-semibold">File Warnings:</p>
                      <ul className="list-disc pl-5 space-y-0.5">
                        {uploadWarnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {uploadErrors.length > 0 && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900 space-y-1.5"
                    >
                      <p className="font-bold">Exam file validation failed:</p>
                      <ul className="list-disc pl-5 space-y-1">
                        {uploadErrors.map((err, i) => (
                          <li key={i}>{err}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>

                {/* 2. Candidate Details & Timing */}
                <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
                  <h2 className="text-lg font-bold text-slate-950">2. Candidate &amp; Exam Settings</h2>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="candidate-name" className="block text-sm font-semibold text-slate-800">
                        Candidate Full Name
                      </label>
                      <input
                        id="candidate-name"
                        type="text"
                        value={candidate.name}
                        onChange={(e) => {
                          onCandidateChange({ ...candidate, name: e.target.value });
                          if (validationError) setValidationError('');
                        }}
                        placeholder="e.g. Chinedu Okafor"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-950"
                      />
                    </div>

                    <div>
                      <label htmlFor="candidate-id" className="block text-sm font-semibold text-slate-800">
                        Candidate / Matric ID
                      </label>
                      <input
                        id="candidate-id"
                        type="text"
                        value={candidate.id}
                        onChange={(e) => {
                          onCandidateChange({ ...candidate, id: e.target.value });
                          if (validationError) setValidationError('');
                        }}
                        placeholder="e.g. UNI/2026/BCH/042"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base font-mono text-slate-950"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 pt-1">
                    <div>
                      <label htmlFor="exam-duration" className="block text-sm font-semibold text-slate-800">
                        Duration (minutes)
                      </label>
                      <input
                        id="exam-duration"
                        type="number"
                        min={1}
                        max={480}
                        value={durationOverride}
                        onChange={(e) => onDurationChange(Math.max(1, Number(e.target.value) || 1))}
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base font-mono tabular-nums text-slate-950"
                      />
                    </div>

                    <div>
                      <label htmlFor="invigilator-pin" className="block text-sm font-semibold text-slate-800">
                        Invigilator PIN
                      </label>
                      <input
                        id="invigilator-pin"
                        type="text"
                        inputMode="numeric"
                        value={settings.invigilatorPin}
                        onChange={(e) => onUpdateSettings({ invigilatorPin: e.target.value })}
                        placeholder="1234"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base font-mono tracking-widest text-slate-950"
                      />
                    </div>

                    <div>
                      <label htmlFor="max-recovery" className="block text-sm font-semibold text-slate-800">
                        Max Outage Recovery (min)
                      </label>
                      <input
                        id="max-recovery"
                        type="number"
                        min={0}
                        max={60}
                        value={settings.maxRecoveryMinutes}
                        onChange={(e) =>
                          onUpdateSettings({ maxRecoveryMinutes: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base font-mono tabular-nums text-slate-950"
                      />
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4 space-y-3">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.runPracticeFirst}
                        onChange={(e) => onUpdateSettings({ runPracticeFirst: e.target.checked })}
                        className="mt-1 h-4 w-4 rounded accent-emerald-700"
                      />
                      <span className="text-sm text-slate-800">
                        <strong className="font-semibold text-slate-950">
                          Run 3-question guided practice round first
                        </strong>{' '}
                        — Teaches tactile bump positions, preview/confirm logic, and True/False keys
                        before the real exam timer starts.
                      </span>
                    </label>

                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.leftHandMode}
                        onChange={(e) => onUpdateSettings({ leftHandMode: e.target.checked })}
                        className="mt-1 h-4 w-4 rounded accent-emerald-700"
                      />
                      <span className="text-sm text-slate-800">
                        <strong className="font-semibold text-slate-950">Left-hand mode</strong> —
                        Swaps the two hands (right hand selects Options A–D; left hand controls
                        navigation and status).
                      </span>
                    </label>
                  </div>
                </section>
              </div>

              {/* Right Column: Quick Audio Check + Primary Launch Actions */}
              <div className="lg:col-span-5 space-y-6">
                <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
                  <h2 className="text-lg font-bold text-slate-950">3. Quick Audio Check</h2>

                  <div>
                    <label htmlFor="quick-voice-select" className="block text-sm font-semibold text-slate-800">
                      Speech Voice
                    </label>
                    <select
                      id="quick-voice-select"
                      value={settings.voiceURI ?? ''}
                      onChange={(e) => onUpdateSettings({ voiceURI: e.target.value || null })}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-950"
                    >
                      {voiceInfo.voices.length === 0 ? (
                        <option value="">System Default Voice</option>
                      ) : (
                        voiceInfo.voices.map((v) => (
                          <option key={v.voiceURI} value={v.voiceURI}>
                            {v.name} ({v.lang}) {v.localService ? '— Offline' : '— Online'}
                          </option>
                        ))
                      )}
                    </select>
                    <p className="mt-1.5 text-xs text-slate-600">
                      {voiceInfo.hasNigerianVoice
                        ? 'English (Nigeria) voice detected and prioritized.'
                        : 'No en-NG voice installed on this OS; using best available English voice.'}
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="quick-rate-slider"
                      className="flex items-center justify-between text-sm font-semibold text-slate-800"
                    >
                      <span>Speech Speed</span>
                      <span className="font-mono tabular-nums text-emerald-800">
                        {settings.speechRate.toFixed(2)}x
                      </span>
                    </label>
                    <input
                      id="quick-rate-slider"
                      type="range"
                      min={0.6}
                      max={1.8}
                      step={0.05}
                      value={settings.speechRate}
                      onChange={(e) => onUpdateSettings({ speechRate: Number(e.target.value) })}
                      className="mt-2 w-full accent-emerald-700 cursor-pointer"
                    />
                    <div className="mt-1 flex justify-between text-xs text-slate-500 font-mono">
                      <span>0.6x Slower</span>
                      <span>1.0x Normal</span>
                      <span>1.8x Faster</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleTestVoiceAndTones()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
                  >
                    <Volume2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                    Test Headphones, Voice &amp; Option Tones
                  </button>
                </section>

                {/* Launch Box */}
                <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                  <h2 className="text-lg font-bold text-slate-950">4. Start Candidate Session</h2>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Entering candidate mode switches to fullscreen and locks disruptive browser
                    shortcuts. Use the Invigilator Controls button or{' '}
                    <kbd className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800">
                      Ctrl+Shift+I
                    </kbd>{' '}
                    with your PIN to intervene at any time.
                  </p>

                  {validationError && (
                    <p role="alert" className="text-sm font-semibold text-red-700">
                      {validationError}
                    </p>
                  )}

                  <div className="space-y-3 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (ensureCandidateReady()) onStartPractice();
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl border-2 border-emerald-700 bg-white px-5 py-3.5 text-base font-bold text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                    >
                      <Play className="h-5 w-5" aria-hidden="true" />
                      Start Practice Round (3 Questions)
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (ensureCandidateReady()) onStartExam();
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 py-4 text-base font-bold text-white hover:bg-emerald-800 cursor-pointer"
                    >
                      <Play className="h-5 w-5" aria-hidden="true" />
                      {settings.runPracticeFirst
                        ? 'Start Practice, Then Exam'
                        : `Start Exam (${durationOverride} min)`}
                    </button>
                  </div>
                </section>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'audio' && (
          <div className="space-y-8">
            <div className="max-w-3xl">
              <h1 className="text-2xl font-bold tracking-tight text-slate-950">
                Key Mapping &amp; Pronunciation Dictionary
              </h1>
              <p className="mt-1.5 text-sm text-slate-600">
                All candidate controls come from one configurable key map object so keys can be
                remapped for USB number pads or custom tactile hardware.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
              {/* Key Map Editor */}
              <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-950">Home-Row Key Layout</h2>
                    <p className="text-sm text-slate-600">{keyMap.name}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ customKeyBindings: {} })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Reset to Default Keys
                  </button>
                </div>

                {remappingAction && (
                  <div
                    role="status"
                    className="rounded-lg border border-emerald-300 bg-emerald-50 p-3.5 text-sm font-semibold text-emerald-950"
                  >
                    Press any key now to bind <strong>{ACTION_LABELS[remappingAction]}</strong>{' '}
                    (or press Escape to cancel)...
                  </div>
                )}

                <div className="divide-y divide-slate-200 border-t border-slate-200">
                  {ALL_ACTIONS.map((action) => {
                    const binding = keyMap.bindings[action];
                    const isCapturing = remappingAction === action;
                    return (
                      <div
                        key={action}
                        className="flex flex-wrap items-center justify-between gap-4 py-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-950">
                            {ACTION_LABELS[action]}
                          </p>
                          <p className="text-xs text-slate-600">
                            Spoken guide: &ldquo;{binding.fingerDescription}&rdquo;
                          </p>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <kbd className="rounded-md border border-slate-300 bg-slate-100 px-2.5 py-1 font-mono text-xs font-semibold text-slate-900">
                            {binding.keyLabel} ({binding.code})
                          </kbd>
                          <button
                            type="button"
                            onClick={() => setRemappingAction(isCapturing ? null : action)}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                              isCapturing
                                ? 'bg-emerald-700 text-white'
                                : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                            }`}
                          >
                            <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
                            {isCapturing ? 'Listening...' : 'Remap'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Pronunciation Dictionary */}
              <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 space-y-5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-950">Pronunciation Dictionary</h2>
                    <p className="text-sm text-slate-600">
                      Applied automatically before SpeechSynthesis reads text.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ pronunciationDictionary: DEFAULT_PRONUNCIATION_DICTIONARY })
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Restore Defaults
                  </button>
                </div>

                <form onSubmit={handleAddPronunciation} className="space-y-3 border-b border-slate-200 pb-4">
                  <div className="grid grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={newTerm}
                      onChange={(e) => setNewTerm(e.target.value)}
                      placeholder="Written (e.g. H2SO4)"
                      className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
                    />
                    <input
                      type="text"
                      value={newSpoken}
                      onChange={(e) => setNewSpoken(e.target.value)}
                      placeholder="Spoken (H-two-S-O-four)"
                      className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Add Pronunciation Rule
                  </button>
                </form>

                <div className="max-h-96 overflow-y-auto divide-y divide-slate-200">
                  {settings.pronunciationDictionary.map((entry) => (
                    <div
                      key={entry.term}
                      className="flex items-center justify-between gap-3 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-semibold text-slate-950">{entry.term}</span>
                        <span className="mx-2 text-slate-400">&rarr;</span>
                        <span className="text-slate-700">{entry.spoken}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSettings({
                            pronunciationDictionary: settings.pronunciationDictionary.filter(
                              (item) => item.term !== entry.term
                            ),
                          })
                        }
                        className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                        title={`Remove ${entry.term}`}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        <span className="sr-only">Remove {entry.term}</span>
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>
        )}

        {activeTab === 'format' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="max-w-2xl">
                <h1 className="text-2xl font-bold tracking-tight text-slate-950">
                  Exam JSON Format &amp; Sample Template
                </h1>
                <p className="mt-1.5 text-sm text-slate-600">
                  Prepare university exams offline as JSON files. Include optional{' '}
                  <code className="font-mono text-slate-900">spoken</code> text for formulas and
                  optional <code className="font-mono text-slate-900">audio</code> paths for
                  pre-recorded Nigerian-accent audio files.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  triggerFileDownload(
                    'voiceexam-sample-template.json',
                    JSON.stringify(SAMPLE_EXAM, null, 2),
                    'application/json'
                  )
                }
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 whitespace-nowrap cursor-pointer"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Download Sample Exam JSON
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-6">
              <pre className="overflow-x-auto text-xs font-mono leading-relaxed text-slate-800">
                {JSON.stringify(
                  {
                    title: 'BIO 101 — Introductory Biochemistry',
                    durationMinutes: 30,
                    instructions: 'Spoken aloud before Question 1.',
                    questions: [
                      {
                        id: 'q1',
                        type: 'mcq',
                        text: 'Which strong acid has the formula H2SO4?',
                        spoken: 'Which strong acid has the formula H-two-S-O-four?',
                        options: ['HCl', 'HNO3', 'H2SO4', 'H3PO4'],
                        optionsSpoken: [
                          'Hydrochloric acid',
                          'Nitric acid',
                          'Sulfuric acid',
                          'Phosphoric acid',
                        ],
                        correct: 'C',
                        audio: {
                          question: '/audio/q1.mp3',
                          options: [
                            '/audio/q1-a.mp3',
                            '/audio/q1-b.mp3',
                            '/audio/q1-c.mp3',
                            '/audio/q1-d.mp3',
                          ],
                        },
                      },
                      {
                        id: 'q2',
                        type: 'truefalse',
                        text: 'True or False: ATP is the primary cellular energy currency.',
                        options: ['True', 'False'],
                        correct: 'A',
                      },
                    ],
                  },
                  null,
                  2
                )}
              </pre>
            </div>
          </div>
        )}
      </main>

      {showResultsPinModal && (
        <PinModal
          title="View Last Exam Results"
          description="Enter the invigilator PIN to access the most recently submitted candidate report."
          expectedPin={settings.invigilatorPin}
          onCancel={() => setShowResultsPinModal(false)}
          onSuccess={() => {
            setShowResultsPinModal(false);
            onOpenLastResults();
          }}
        />
      )}
    </div>
  );
};
