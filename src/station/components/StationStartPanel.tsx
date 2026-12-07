import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Keyboard,
  Lock,
  Play,
  RotateCcw,
  ShieldCheck,
  Upload,
  Volume2,
  WifiOff,
} from 'lucide-react';
import { speechEngine, VoiceInspection } from '../../audio/speechEngine';
import { toneEngine } from '../../audio/tones';
import { PinModal } from '../../components/PinModal';
import { PWAInstallButton } from '../../components/PWAInstallButton';
import { ResumeSessionCard } from '../../components/ResumeSessionCard';
import { ACTION_LABELS, buildKeyMap } from '../../config/keyMap';
import {
  checkPackageTimeWindow,
  decryptExamPackage,
  isEncryptedExamPackage,
} from '../../crypto/cryptoUtils';
import { validateExamJson } from '../../data/examValidator';
import { SAMPLE_EXAM } from '../../data/sampleExam';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import {
  ActionName,
  ActiveExamSession,
  CandidateInfo,
  EncryptedSessionEnvelope,
  ExamDefinition,
  InvigilatorSettings,
  StoredSealedExportRecord,
  StudioCandidateRecord,
  VoiceExamPackage,
} from '../../types/exam';

export interface UnlockedSealedMeta {
  packageId: string;
  examCode: string;
  resultsPublicKeyJwk: JsonWebKey;
  resultsKeyId: string;
}

interface StationStartPanelProps {
  unlockedExam: ExamDefinition | null;
  isSealedPackageLoaded: boolean;
  candidate: CandidateInfo;
  durationMinutes: number;
  settings: InvigilatorSettings;
  interruptedSession: { session: ActiveExamSession; gapSeconds: number } | null;
  interruptedEncrypted: { envelope: EncryptedSessionEnvelope; gapSeconds: number } | null;
  lastCompletedSession: ActiveExamSession | null;
  sealedExports: StoredSealedExportRecord[];
  sealedBannerMessage?: string;
  onUnlockExam: (
    exam: ExamDefinition,
    mergedDictionary?: InvigilatorSettings['pronunciationDictionary'],
    sealedMeta?: UnlockedSealedMeta
  ) => void;
  onCandidateChange: (candidate: CandidateInfo) => void;
  onDurationChange: (minutes: number) => void;
  onUpdateSettings: (partial: Partial<InvigilatorSettings>) => void;
  onStartPractice: () => void;
  onStartExam: () => void;
  onResumeInterrupted: (extraMinutes: number, examCode?: string) => void | Promise<void>;
  onEndInterruptedAndScore: (examCode?: string) => void | Promise<void>;
  onDiscardInterrupted: () => void;
  onOpenLastResults: () => void;
  onReexportSealedRecord: (record: StoredSealedExportRecord) => void;
  onClearSealedRecords: () => void;
}

const STATION_KEY_ACTIONS: ActionName[] = [
  'OPTION_A',
  'OPTION_B',
  'OPTION_C',
  'OPTION_D',
  'OPTION_E',
  'PREV_QUESTION',
  'REPEAT_QUESTION',
  'NEXT_QUESTION',
  'STATUS',
  'HELP',
  'SPEED_UP',
  'SPEED_DOWN',
  'SUBMIT_CONFIRM',
];

/**
 * Exam Station Start Screen (Delivery Only).
 *
 * Strictly isolated from Exam Studio:
 * - No import tools, no question editing, no question list, no answer keys, and no link to Studio.
 * - Shows ONLY: Load `.vxpkg` package -> Enter Exam Code -> Candidate details -> Practice / Start.
 * - Allows re-exporting already-sealed `.vxres` files without reading or editing them.
 */
export const StationStartPanel: React.FC<StationStartPanelProps> = ({
  unlockedExam,
  isSealedPackageLoaded,
  candidate,
  durationMinutes,
  settings,
  interruptedSession,
  interruptedEncrypted,
  lastCompletedSession,
  sealedExports,
  sealedBannerMessage,
  onUnlockExam,
  onCandidateChange,
  onDurationChange,
  onUpdateSettings,
  onStartPractice,
  onStartExam,
  onResumeInterrupted,
  onEndInterruptedAndScore,
  onDiscardInterrupted,
  onOpenLastResults,
  onReexportSealedRecord,
  onClearSealedRecords,
}) => {
  const [viewMode, setViewMode] = useState<'station' | 'keys'>('station');
  const [pendingPackage, setPendingPackage] = useState<VoiceExamPackage | null>(null);
  const [examCode, setExamCode] = useState('');
  const [failedCodeAttempts, setFailedCodeAttempts] = useState(0);
  const [windowBlockedReason, setWindowBlockedReason] = useState('');
  const [packageStatus, setPackageStatus] = useState('');
  const [packageErrors, setPackageErrors] = useState<string[]>([]);
  const [unlocking, setUnlocking] = useState(false);
  const [selectedRosterId, setSelectedRosterId] = useState<string>('');
  const [activeAccommodationNote, setActiveAccommodationNote] = useState('');
  const [startError, setStartError] = useState('');
  const [showResultsPin, setShowResultsPin] = useState(false);
  const [showClearSealedPin, setShowClearSealedPin] = useState(false);
  const [remappingAction, setRemappingAction] = useState<ActionName | null>(null);

  const [voiceInfo, setVoiceInfo] = useState<VoiceInspection>(() => speechEngine.inspectVoices());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isOnline = useOnlineStatus();

  const keyMap = useMemo(
    () => buildKeyMap(settings.leftHandMode, settings.customKeyBindings),
    [settings.leftHandMode, settings.customKeyBindings]
  );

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

  // Capture key remapping for USB numpads / custom pads
  useEffect(() => {
    if (!remappingAction) return;
    const onCapture = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRemappingAction(null);
        return;
      }
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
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
    window.addEventListener('keydown', onCapture, true);
    return () => window.removeEventListener('keydown', onCapture, true);
  }, [remappingAction, keyMap.bindings, settings.customKeyBindings, onUpdateSettings]);

  const handleLoadPackageFile = async (file: File | undefined) => {
    if (!file) return;
    setPackageErrors([]);
    setPackageStatus('');
    setPendingPackage(null);
    setExamCode('');
    setFailedCodeAttempts(0);
    setWindowBlockedReason('');
    setSelectedRosterId('');
    setActiveAccommodationNote('');

    try {
      const parsed = JSON.parse(await file.text()) as unknown;

      // 1. Encrypted VoiceExam package (.vxpkg v2)
      if (isEncryptedExamPackage(parsed)) {
        const windowCheck = checkPackageTimeWindow(parsed);
        setPendingPackage(parsed);
        if (!windowCheck.allowed) {
          setWindowBlockedReason(windowCheck.reason || 'This exam package is outside its allowed time window.');
          setPackageErrors([windowCheck.reason || 'This exam package is outside its allowed time window.']);
          return;
        }
        setPackageStatus(
          `Loaded encrypted package: "${parsed.header.title}" (${parsed.header.questionCount} questions). Enter the Exam Code to decrypt in memory.`
        );
        return;
      }

      // 2. Backward-compatible Phase 1 plain exam JSON
      const validation = validateExamJson(parsed);
      if (!validation.valid || !validation.exam) {
        setPackageErrors(validation.errors);
        return;
      }

      onUnlockExam(validation.exam);
      setPackageStatus(
        `Loaded Phase 1 exam file: "${validation.exam.title}" (${validation.exam.questions.length} questions, ${validation.exam.durationMinutes} min).`
      );
    } catch {
      setPackageErrors([
        'Could not read file. Select a valid .vxpkg encrypted exam package or a Phase 1 exam JSON file.',
      ]);
    }
  };

  const handleUnlockEncryptedPackage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingPackage) return;

    const windowCheck = checkPackageTimeWindow(pendingPackage);
    if (!windowCheck.allowed) {
      const msg = windowCheck.reason || 'This exam package is outside its allowed time window.';
      setWindowBlockedReason(msg);
      setPackageErrors([msg]);
      return;
    }

    setPackageErrors([]);
    setUnlocking(true);

    try {
      const decrypted = await decryptExamPackage(pendingPackage, examCode);
      const validation = validateExamJson(decrypted.exam, { allowMissingCorrectKeys: true });
      if (!validation.valid || !validation.exam) {
        setPackageErrors(validation.errors);
        return;
      }

      const mergedDict =
        decrypted.pronunciationDictionary && decrypted.pronunciationDictionary.length > 0
          ? decrypted.pronunciationDictionary
          : undefined;

      onUnlockExam(validation.exam, mergedDict, {
        packageId: pendingPackage.packageId,
        examCode: examCode.trim(),
        resultsPublicKeyJwk: pendingPackage.header.resultsPublicKeyJwk,
        resultsKeyId: pendingPackage.header.resultsKeyId,
      });

      setPendingPackage(null);
      setExamCode('');
      setFailedCodeAttempts(0);
      setPackageStatus(
        `Decrypted & hash-verified in memory: "${validation.exam.title}" (${validation.exam.questions.length} questions, ${validation.exam.durationMinutes} min).`
      );
    } catch (err) {
      const nextAttempts = failedCodeAttempts + 1;
      setFailedCodeAttempts(nextAttempts);
      const baseMsg = err instanceof Error ? err.message : 'Incorrect exam code.';
      setPackageErrors([`${baseMsg} (Failed attempt ${nextAttempts})`]);
    } finally {
      setUnlocking(false);
    }
  };

  const handleSelectRegisteredCandidate = (candId: string) => {
    setSelectedRosterId(candId);
    setActiveAccommodationNote('');
    if (!unlockedExam || !candId) return;

    const record: StudioCandidateRecord | undefined = unlockedExam.candidates?.find(
      (c) => c.id === candId
    );
    if (!record) return;

    onCandidateChange({ name: record.name, id: record.id });
    const baseMin = unlockedExam.durationMinutes;
    const totalMin = baseMin + (record.extraTimeMinutes || 0);
    onDurationChange(totalMin);
    onUpdateSettings({
      speechRate: record.defaultSpeechRate || 1.0,
      leftHandMode: Boolean(record.leftHandMode),
    });

    const notes: string[] = [];
    if (record.extraTimeMinutes > 0) notes.push(`+${record.extraTimeMinutes} min extra time (${totalMin} min total)`);
    if (record.defaultSpeechRate !== 1.0) notes.push(`${record.defaultSpeechRate}x speech speed`);
    if (record.leftHandMode) notes.push('Left-hand mode enabled');
    setActiveAccommodationNote(
      notes.length > 0 ? `Accommodations applied: ${notes.join(' · ')}` : 'Standard timing and key layout applied.'
    );
  };

  const handleTestAudio = async () => {
    speechEngine.stop();
    await toneEngine.playOptionTone('A');
    await new Promise((r) => setTimeout(r, 90));
    await toneEngine.playOptionTone('B');
    await new Promise((r) => setTimeout(r, 90));
    await toneEngine.playOptionTone('C');
    await new Promise((r) => setTimeout(r, 90));
    await toneEngine.playOptionTone('D');
    await new Promise((r) => setTimeout(r, 130));
    void speechEngine.speak(
      'Audio check complete. Headphones, voice speed, and option tones are ready for the candidate.',
      {
        voiceURI: settings.voiceURI,
        rate: settings.speechRate,
        pronunciationDictionary: settings.pronunciationDictionary,
      }
    );
  };

  const ensureReady = (): boolean => {
    if (!unlockedExam) {
      setStartError('Load and unlock an exam package before starting.');
      return false;
    }
    if (!candidate.name.trim() || !candidate.id.trim()) {
      setStartError('Enter the candidate full name and ID before starting.');
      return false;
    }
    if (!settings.invigilatorPin.trim() || settings.invigilatorPin.trim().length < 4) {
      setStartError('Set an invigilator PIN of at least 4 digits.');
      return false;
    }
    setStartError('');
    return true;
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Clean 3-zone Top Bar — ZERO link to Exam Studio */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-8 px-6 py-4">
          <span className="text-lg font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0">
            VoiceExam Station
          </span>

          <nav aria-label="Station navigation" className="flex items-center gap-6 text-sm font-semibold">
            <button
              type="button"
              onClick={() => setViewMode('station')}
              className={`py-1 whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'station'
                  ? 'text-emerald-800 border-b-2 border-emerald-700'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              Exam Delivery
            </button>
            <button
              type="button"
              onClick={() => setViewMode('keys')}
              className={`py-1 whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'keys'
                  ? 'text-emerald-800 border-b-2 border-emerald-700'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              Key Remap
            </button>
            {lastCompletedSession && !lastCompletedSession.isSealedPackageMode && (
              <button
                type="button"
                onClick={() => setShowResultsPin(true)}
                className="py-1 text-slate-600 hover:text-slate-950 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Last Phase 1 Results
              </button>
            )}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton />
            {!isOnline && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 whitespace-nowrap">
                <WifiOff className="h-4 w-4" aria-hidden="true" />
                Offline Ready
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-8 px-6 py-8">
        {sealedBannerMessage && (
          <section
            role="status"
            className="rounded-xl border border-emerald-300 bg-emerald-50 p-5 flex items-start gap-3"
          >
            <ShieldCheck className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="text-sm font-bold text-emerald-950">{sealedBannerMessage}</p>
              <p className="mt-1 text-xs text-slate-700">
                The sealed `.vxres` file is encrypted to Exam Studio&apos;s public key. You can
                re-download it below if needed before clearing this laptop.
              </p>
            </div>
          </section>
        )}

        {interruptedEncrypted && (
          <ResumeSessionCard
            encryptedEnvelope={interruptedEncrypted.envelope}
            detectedGapSeconds={interruptedEncrypted.gapSeconds}
            expectedPin={settings.invigilatorPin}
            maxRecoveryMinutes={settings.maxRecoveryMinutes}
            onResume={onResumeInterrupted}
            onEndAndScore={onEndInterruptedAndScore}
            onDiscard={onDiscardInterrupted}
          />
        )}

        {!interruptedEncrypted && interruptedSession && (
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

        {!voiceInfo.hasOfflineCapableVoice && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <p className="font-semibold">No offline-capable OS speech voice detected</p>
              <p className="mt-0.5 text-xs text-slate-700">
                Install a local OS English voice so speech continues without internet access.
              </p>
            </div>
          </div>
        )}

        {viewMode === 'keys' ? (
          <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold text-slate-950">Station Key Map (USB Pad / Remap)</h1>
                <p className="text-sm text-slate-600">{keyMap.name}</p>
              </div>
              <button
                type="button"
                onClick={() => onUpdateSettings({ customKeyBindings: {} })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset Defaults
              </button>
            </div>

            {remappingAction && (
              <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm font-semibold text-emerald-950">
                Press any key to bind <strong>{ACTION_LABELS[remappingAction]}</strong> (Escape to
                cancel)...
              </div>
            )}

            <div className="divide-y divide-slate-200 border-t border-slate-200">
              {STATION_KEY_ACTIONS.map((action) => {
                const binding = keyMap.bindings[action];
                return (
                  <div key={action} className="flex flex-wrap items-center justify-between gap-4 py-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-950">{ACTION_LABELS[action]}</p>
                      <p className="text-xs text-slate-600">{binding.fingerDescription}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <kbd className="rounded border border-slate-300 bg-slate-100 px-2.5 py-1 font-mono text-xs font-semibold">
                        {binding.keyLabel} ({binding.code})
                      </kbd>
                      <button
                        type="button"
                        onClick={() =>
                          setRemappingAction(remappingAction === action ? null : action)
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                      >
                        <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
                        {remappingAction === action ? 'Listening...' : 'Remap'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : (
          <div className="space-y-6">
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-slate-950">
                Exam-Day Delivery Station
              </h1>
              <p className="mt-1.5 text-sm text-slate-600">
                Load the encrypted `.vxpkg` exam package, enter the Exam Code, confirm candidate
                details, and hand the headphones and keyboard to the candidate.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
              {/* Step 1 & 2: Load Package + Exam Code + Candidate */}
              <div className="lg:col-span-7 space-y-6">
                <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-lg font-bold text-slate-950">1. Load Exam Package</h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer"
                      >
                        <Upload className="h-4 w-4" aria-hidden="true" />
                        Load .vxpkg Package
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPendingPackage(null);
                          setPackageErrors([]);
                          setWindowBlockedReason('');
                          onUnlockExam(SAMPLE_EXAM);
                          setPackageStatus(
                            `Loaded built-in Phase 1 sample exam (${SAMPLE_EXAM.questions.length} questions, ${SAMPLE_EXAM.durationMinutes} min).`
                          );
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                      >
                        Built-In Sample
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".vxpkg,.json,application/json"
                        className="hidden"
                        onChange={(e) => {
                          void handleLoadPackageFile(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                    </div>
                  </div>

                  {/* Step 2: Enter Exam Code if Encrypted Package Loaded */}
                  {pendingPackage && (
                    <form
                      onSubmit={(e) => void handleUnlockEncryptedPackage(e)}
                      className="rounded-lg border border-slate-300 bg-slate-50 p-4 space-y-3"
                    >
                      <div>
                        <p className="text-sm font-bold text-slate-950">
                          {pendingPackage.header.courseCode
                            ? `${pendingPackage.header.courseCode} — `
                            : ''}
                          {pendingPackage.header.title}
                        </p>
                        <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                          Encrypted `.vxpkg` · {pendingPackage.header.questionCount} questions ·{' '}
                          {pendingPackage.header.durationMinutes} min · Hash-verified
                        </p>
                        {(pendingPackage.header.notBefore || pendingPackage.header.expiresAt) && (
                          <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-slate-700">
                            <Clock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                            <span>
                              Allowed window:{' '}
                              {pendingPackage.header.notBefore
                                ? new Date(pendingPackage.header.notBefore).toLocaleString()
                                : 'Any time'}{' '}
                              →{' '}
                              {pendingPackage.header.expiresAt
                                ? new Date(pendingPackage.header.expiresAt).toLocaleString()
                                : 'No expiry'}
                            </span>
                          </p>
                        )}
                      </div>

                      {!windowBlockedReason && (
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <input
                            type="password"
                            autoComplete="off"
                            value={examCode}
                            onChange={(e) => setExamCode(e.target.value)}
                            placeholder="Enter Exam Code (e.g. K7M9-P4X2-R8W5)"
                            className="flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono tracking-wider"
                          />
                          <button
                            type="submit"
                            disabled={unlocking}
                            className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                          >
                            <Lock className="h-4 w-4" aria-hidden="true" />
                            {unlocking ? 'Decrypting...' : 'Unlock Exam'}
                          </button>
                        </div>
                      )}
                    </form>
                  )}

                  {unlockedExam && !pendingPackage && (
                    <div className="border-t border-slate-200 pt-4">
                      <div className="flex items-center gap-2 text-emerald-800 text-sm font-bold">
                        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>
                          {unlockedExam.courseCode ? `${unlockedExam.courseCode} — ` : ''}
                          {unlockedExam.title}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600 tabular-nums">
                        {unlockedExam.questions.length} questions · Duration: {durationMinutes} min ·{' '}
                        {isSealedPackageLoaded
                          ? 'Sealed .vxpkg mode: no answer keys on Station; results seal directly to .vxres.'
                          : 'Legacy Phase 1 JSON mode.'}
                      </p>
                    </div>
                  )}

                  {packageStatus && !unlockedExam && !pendingPackage && (
                    <p className="text-xs font-medium text-slate-700">{packageStatus}</p>
                  )}

                  {packageErrors.length > 0 && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-900 space-y-1"
                    >
                      {packageErrors.map((err, i) => (
                        <p key={i} className="font-semibold">
                          {err}
                        </p>
                      ))}
                    </div>
                  )}
                </section>

                {/* Step 2: Candidate Details */}
                <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                  <h2 className="text-lg font-bold text-slate-950">2. Candidate Details</h2>

                  {unlockedExam?.candidates && unlockedExam.candidates.length > 0 && (
                    <div>
                      <label htmlFor="station-roster" className="block text-xs font-semibold text-slate-700">
                        Select Registered Candidate (auto-applies accommodations)
                      </label>
                      <select
                        id="station-roster"
                        value={selectedRosterId}
                        onChange={(e) => handleSelectRegisteredCandidate(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="">-- Choose from exam candidate list or type below --</option>
                        {unlockedExam.candidates.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.id})
                            {c.extraTimeMinutes > 0 ? ` · +${c.extraTimeMinutes}m` : ''}
                            {c.leftHandMode ? ' · Left-hand' : ''}
                          </option>
                        ))}
                      </select>
                      {activeAccommodationNote && (
                        <p className="mt-1.5 text-xs font-semibold text-emerald-800">
                          {activeAccommodationNote}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="st-cand-name" className="block text-sm font-semibold text-slate-800">
                        Candidate Full Name
                      </label>
                      <input
                        id="st-cand-name"
                        type="text"
                        value={candidate.name}
                        onChange={(e) => {
                          onCandidateChange({ ...candidate, name: e.target.value });
                          if (startError) setStartError('');
                        }}
                        placeholder="e.g. Chinedu Okafor"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="st-cand-id" className="block text-sm font-semibold text-slate-800">
                        Matric / Candidate ID
                      </label>
                      <input
                        id="st-cand-id"
                        type="text"
                        value={candidate.id}
                        onChange={(e) => {
                          onCandidateChange({ ...candidate, id: e.target.value });
                          if (startError) setStartError('');
                        }}
                        placeholder="e.g. UNI/2026/BCH/042"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4 pt-1">
                    <div>
                      <label htmlFor="st-pin" className="block text-sm font-semibold text-slate-800">
                        Invigilator PIN (session lock)
                      </label>
                      <input
                        id="st-pin"
                        type="text"
                        inputMode="numeric"
                        value={settings.invigilatorPin}
                        onChange={(e) => onUpdateSettings({ invigilatorPin: e.target.value })}
                        className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tracking-widest"
                      />
                    </div>
                    <div>
                      <label htmlFor="st-dur" className="block text-sm font-semibold text-slate-800">
                        Candidate Duration (min)
                      </label>
                      <input
                        id="st-dur"
                        type="number"
                        min={1}
                        max={480}
                        value={durationMinutes}
                        onChange={(e) => onDurationChange(Math.max(1, Number(e.target.value) || 1))}
                        className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-3 flex flex-wrap gap-x-6 gap-y-2.5">
                    <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.runPracticeFirst}
                        onChange={(e) => onUpdateSettings({ runPracticeFirst: e.target.checked })}
                        className="h-4 w-4 rounded accent-emerald-700"
                      />
                      Run practice round first
                    </label>
                    <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.leftHandMode}
                        onChange={(e) => onUpdateSettings({ leftHandMode: e.target.checked })}
                        className="h-4 w-4 rounded accent-emerald-700"
                      />
                      Left-hand mode
                    </label>
                    <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.clearDataAfterExport !== false}
                        onChange={(e) =>
                          onUpdateSettings({ clearDataAfterExport: e.target.checked })
                        }
                        className="h-4 w-4 rounded accent-emerald-700"
                      />
                      Clear decrypted exam data after sealing results
                    </label>
                  </div>
                </section>

                {/* Re-export Sealed Results (.vxres) — encrypted blobs only, Station cannot read them */}
                {sealedExports.length > 0 && (
                  <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-slate-950">
                          Sealed Results Ready for Handover (.vxres)
                        </h2>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Encrypted to Exam Studio&apos;s public key. Station cannot read or edit
                          these files.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowClearSealedPin(true)}
                        className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                      >
                        Clear List
                      </button>
                    </div>

                    <div className="divide-y divide-slate-200 border-t border-slate-200">
                      {sealedExports.map((rec) => (
                        <div
                          key={rec.resultId}
                          className="flex flex-wrap items-center justify-between gap-3 py-3"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-950 truncate">
                              {rec.candidateName}{' '}
                              <span className="font-mono text-xs text-slate-600">
                                ({rec.candidateId})
                              </span>
                            </p>
                            <p className="text-xs text-slate-600 truncate">
                              {rec.examTitle} · Sealed {new Date(rec.sealedAt).toLocaleTimeString()}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onReexportSealedRecord(rec)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                            Re-export .vxres
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>

              {/* Right Column: Headphone Check + Launch */}
              <div className="lg:col-span-5 space-y-6">
                <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                  <h2 className="text-lg font-bold text-slate-950">3. Audio Check</h2>

                  <div>
                    <label htmlFor="st-voice" className="block text-xs font-semibold text-slate-800">
                      Voice
                    </label>
                    <select
                      id="st-voice"
                      value={settings.voiceURI ?? ''}
                      onChange={(e) => onUpdateSettings({ voiceURI: e.target.value || null })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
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
                  </div>

                  <div>
                    <label
                      htmlFor="st-rate"
                      className="flex items-center justify-between text-xs font-semibold text-slate-800"
                    >
                      <span>Speech Speed</span>
                      <span className="font-mono tabular-nums text-emerald-800">
                        {settings.speechRate.toFixed(2)}x
                      </span>
                    </label>
                    <input
                      id="st-rate"
                      type="range"
                      min={0.6}
                      max={1.8}
                      step={0.05}
                      value={settings.speechRate}
                      onChange={(e) => onUpdateSettings({ speechRate: Number(e.target.value) })}
                      className="mt-2 w-full accent-emerald-700"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleTestAudio()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
                  >
                    <Volume2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                    Test Headphones &amp; Tones
                  </button>
                </section>

                <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                  <h2 className="text-lg font-bold text-slate-950">4. Begin Candidate Session</h2>

                  {startError && (
                    <p role="alert" className="text-sm font-semibold text-red-700">
                      {startError}
                    </p>
                  )}

                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (ensureReady()) onStartPractice();
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl border-2 border-emerald-700 bg-white px-5 py-3.5 text-base font-bold text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                    >
                      <Play className="h-5 w-5" aria-hidden="true" />
                      Start Practice
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (ensureReady()) onStartExam();
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 py-4 text-base font-bold text-white hover:bg-emerald-800 cursor-pointer"
                    >
                      <Play className="h-5 w-5" aria-hidden="true" />
                      {settings.runPracticeFirst
                        ? 'Start Practice, Then Exam'
                        : `Start Exam (${durationMinutes} min)`}
                    </button>
                  </div>
                </section>
              </div>
            </div>
          </div>
        )}
      </main>

      {showResultsPin && (
        <PinModal
          title="Unlock Last Phase 1 Results"
          description="Enter the invigilator PIN to view and export the submitted Phase 1 candidate report."
          expectedPin={settings.invigilatorPin}
          onCancel={() => setShowResultsPin(false)}
          onSuccess={() => {
            setShowResultsPin(false);
            onOpenLastResults();
          }}
        />
      )}

      {showClearSealedPin && (
        <PinModal
          title="Clear Sealed Results List"
          description="Enter the invigilator PIN only after all .vxres files have been copied safely to the exam officer's USB drive."
          expectedPin={settings.invigilatorPin}
          onCancel={() => setShowClearSealedPin(false)}
          onSuccess={() => {
            setShowClearSealedPin(false);
            onClearSealedRecords();
          }}
        />
      )}
    </div>
  );
};
