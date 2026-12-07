import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileJson,
  KeyRound,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  encryptExamPackage,
  generateExamCode,
  generateResultsKeyPair,
  isSealedResultsFile,
  unsealAndVerifyVxRes,
} from '../../crypto/cryptoUtils';
import {
  ActiveExamSession,
  ExamDefinition,
  ExamQuestion,
  ImportedSealedResultRecord,
  InvigilatorSettings,
  PronunciationEntry,
  StudioCandidateRecord,
  StudioUser,
} from '../../types/exam';
import { calculateExamScore, triggerFileDownload } from '../../utils/exportResults';
import { analyzeExamReadiness, ReadinessConfig } from '../readiness/audioReadiness';
import { ImportWizard } from './ImportWizard';
import { ReviewScreen } from './ReviewScreen';
import { TypedQuestionForm } from './TypedQuestionForm';

interface ExamWorkspaceProps {
  exam: ExamDefinition;
  currentUser: StudioUser;
  settings: InvigilatorSettings;
  readinessConfig: ReadinessConfig;
  onUpdateReadinessConfig: (config: ReadinessConfig) => void;
  onUpdateExam: (updater: (exam: ExamDefinition) => ExamDefinition) => void;
  onAddPronunciationEntry: (entry: PronunciationEntry) => void;
  onBackToDashboard: () => void;
}

interface OneTimeExamCodeSlip {
  examCode: string;
  fileName: string;
  packageId: string;
  createdAt: string;
  notBefore?: string;
  expiresAt?: string;
}

function buildVxPkgFileName(exam: ExamDefinition, exportNumber: number): string {
  const course = (exam.courseCode || exam.title || 'EXAM')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toUpperCase()
    .slice(0, 14);
  const year = new Date().getFullYear();
  return `${course || 'EXAM'}-${year}-${exportNumber}.vxpkg`;
}

function csvEscape(val: string | number | boolean): string {
  const s = String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const ExamWorkspace: React.FC<ExamWorkspaceProps> = ({
  exam,
  currentUser,
  settings,
  readinessConfig,
  onUpdateReadinessConfig,
  onUpdateExam,
  onAddPronunciationEntry,
  onBackToDashboard,
}) => {
  const [tab, setTab] = useState<'review' | 'import' | 'details' | 'candidates' | 'export'>(
    exam.questions.length > 0 ? 'review' : 'import'
  );
  const [importSubMode, setImportSubMode] = useState<'wizard' | 'typed'>('wizard');

  // Candidate entry state
  const [candName, setCandName] = useState('');
  const [candId, setCandId] = useState('');
  const [candExtraMin, setCandExtraMin] = useState(0);
  const [candRate, setCandRate] = useState(1.0);
  const [candLeftHand, setCandLeftHand] = useState(false);
  const [candNotice, setCandNotice] = useState('');

  // Package export state (Part 4a & 4d)
  const [notBeforeLocal, setNotBeforeLocal] = useState('');
  const [expiresAtLocal, setExpiresAtLocal] = useState('');
  const [exportError, setExportError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [oneTimeSlip, setOneTimeSlip] = useState<OneTimeExamCodeSlip | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Results import state (Part 4c)
  const [resultImportNotice, setResultImportNotice] = useState('');
  const [resultImportErrors, setResultImportErrors] = useState<string[]>([]);
  const [expandedResultId, setExpandedResultId] = useState<string | null>(null);

  const candidateCsvRef = useRef<HTMLInputElement>(null);
  const resultUploadRef = useRef<HTMLInputElement>(null);

  const canApproveAndExport = currentUser.role === 'admin' || currentUser.role === 'exam_officer';

  const readiness = useMemo(
    () => analyzeExamReadiness(exam.questions, settings.pronunciationDictionary, readinessConfig),
    [exam.questions, settings.pronunciationDictionary, readinessConfig]
  );

  const allQuestionsApproved =
    exam.questions.length > 0 &&
    readiness.blockingCount === 0 &&
    readiness.approvedCount === exam.questions.length;

  const totalMarks = useMemo(
    () => exam.questions.reduce((sum, q) => sum + (q.marks && q.marks > 0 ? q.marks : 1), 0),
    [exam.questions]
  );

  // Combine modern sealed `.vxres` results + any legacy receivedResults
  const allImportedResults: ImportedSealedResultRecord[] = useMemo(() => {
    const sealed = exam.importedResults ?? [];
    const legacy: ImportedSealedResultRecord[] = (exam.receivedResults ?? []).map((sess) => {
      const matched = (exam.candidates ?? []).some(
        (c) => c.id.trim().toLowerCase() === sess.candidate.id.trim().toLowerCase()
      );
      return {
        resultId: sess.sessionId,
        fileName: 'legacy-result.json',
        importedAt: sess.submittedAt ?? new Date().toISOString(),
        packageId: sess.packageId ?? 'phase1-plain',
        examId: exam.id ?? 'exam',
        candidate: sess.candidate,
        matchedRegisteredCandidate: matched,
        integrityStatus: 'valid',
        integrityDetails: ['Imported from legacy Phase 1 JSON export (unsigned).'],
        score: calculateExamScore({ ...sess, exam }),
        session: { ...sess, exam },
      };
    });
    return [...sealed, ...legacy];
  }, [exam]);

  const handleQuestionsAdded = (added: ExamQuestion[]) => {
    onUpdateExam((curr) => ({
      ...curr,
      questions: [...curr.questions, ...added],
      workflowStatus: curr.workflowStatus === 'draft' ? 'in_review' : curr.workflowStatus,
      updatedAt: new Date().toISOString(),
    }));
    setTab('review');
  };

  const handleUpdateQuestion = (qId: string, updater: (q: ExamQuestion) => ExamQuestion) => {
    onUpdateExam((curr) => ({
      ...curr,
      questions: curr.questions.map((q) => (q.id === qId ? updater(q) : q)),
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleDeleteQuestion = (qId: string) => {
    onUpdateExam((curr) => ({
      ...curr,
      questions: curr.questions.filter((q) => q.id !== qId),
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleApproveAllReady = () => {
    onUpdateExam((curr) => ({
      ...curr,
      questions: curr.questions.map((q) => {
        const qr = readiness.byQuestionId[q.id];
        return qr?.canApprove ? { ...q, status: 'approved' } : q;
      }),
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleAddCandidate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!candName.trim() || !candId.trim()) return;
    const record: StudioCandidateRecord = {
      id: candId.trim(),
      name: candName.trim(),
      extraTimeMinutes: Math.max(0, candExtraMin),
      defaultSpeechRate: candRate,
      leftHandMode: candLeftHand,
    };
    onUpdateExam((curr) => ({
      ...curr,
      candidates: [
        ...(curr.candidates ?? []).filter((c) => c.id !== record.id),
        record,
      ],
      updatedAt: new Date().toISOString(),
    }));
    setCandName('');
    setCandId('');
    setCandExtraMin(0);
    setCandRate(1.0);
    setCandLeftHand(false);
    setCandNotice(`Added candidate ${record.name} (${record.id}).`);
  };

  const handleImportCandidatesCsv = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const lines = text.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim().length > 0);
    if (lines.length === 0) return;

    const imported: StudioCandidateRecord[] = [];
    const startIdx = lines[0].toLowerCase().includes('name') ? 1 : 0;

    for (let i = startIdx; i < lines.length; i += 1) {
      const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      const [name, id, extraStr, rateStr, leftStr] = cols;
      if (!name || !id) continue;
      imported.push({
        name,
        id,
        extraTimeMinutes: Math.max(0, Number(extraStr) || 0),
        defaultSpeechRate: Math.min(1.8, Math.max(0.6, Number(rateStr) || 1.0)),
        leftHandMode:
          (leftStr ?? '').toLowerCase() === 'true' ||
          leftStr === '1' ||
          (leftStr ?? '').toLowerCase() === 'yes',
      });
    }

    if (imported.length > 0) {
      onUpdateExam((curr) => {
        const existingMap = new Map((curr.candidates ?? []).map((c) => [c.id, c]));
        imported.forEach((c) => existingMap.set(c.id, c));
        return {
          ...curr,
          candidates: Array.from(existingMap.values()),
          updatedAt: new Date().toISOString(),
        };
      });
      setCandNotice(`Imported ${imported.length} candidate(s) from ${file.name}.`);
    }
  };

  const handleMarkExamApproved = () => {
    if (!allQuestionsApproved || !canApproveAndExport) return;
    onUpdateExam((curr) => ({
      ...curr,
      workflowStatus: 'approved',
      approvedBy: currentUser.displayName,
      approvedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }));
  };

  /**
   * Generates a random 3x4 Exam Code, ensures a per-exam RSA-OAEP results keypair exists,
   * encrypts the Approved exam into `.vxpkg` (answer keys stripped!), downloads it,
   * and reveals the Exam Code ONCE with Copy & Printable Slip actions.
   */
  const handleGenerateAndExportVxPkg = async () => {
    setExportError('');
    setCopiedCode(false);

    if (!allQuestionsApproved) {
      setExportError('Every question must be Approved with zero blocking issues before export.');
      return;
    }
    if (!canApproveAndExport) {
      setExportError('Only an Exam Officer or Admin can export official `.vxpkg` packages.');
      return;
    }

    const notBeforeIso = notBeforeLocal ? new Date(notBeforeLocal).toISOString() : undefined;
    const expiresAtIso = expiresAtLocal ? new Date(expiresAtLocal).toISOString() : undefined;
    if (notBeforeIso && expiresAtIso && Date.parse(expiresAtIso) <= Date.parse(notBeforeIso)) {
      setExportError('"Expires" time must be later than the "Not before" time.');
      return;
    }

    setExporting(true);
    try {
      // Ensure per-exam RSA-OAEP 2048-bit results keypair exists in Studio
      const keyPair = exam.resultsKeyPair ?? (await generateResultsKeyPair());
      const freshExamCode = generateExamCode();
      const nextExportNumber = (exam.packageExportCount ?? 0) + 1;
      const fileName = buildVxPkgFileName(exam, nextExportNumber);

      const pkg = await encryptExamPackage(exam, freshExamCode, {
        resultsKeyPair: keyPair,
        exportedBy: currentUser.displayName,
        pronunciationDictionary: settings.pronunciationDictionary,
        notBefore: notBeforeIso,
        expiresAt: expiresAtIso,
      });

      triggerFileDownload(fileName, JSON.stringify(pkg, null, 2), 'application/json');

      const now = new Date().toISOString();
      onUpdateExam((curr) => ({
        ...curr,
        resultsKeyPair: keyPair,
        workflowStatus:
          curr.workflowStatus === 'results_received' ? 'results_received' : 'package_exported',
        packageExportCount: nextExportNumber,
        lastPackageId: pkg.packageId,
        lastPackageNotBefore: notBeforeIso,
        lastPackageExpiresAt: expiresAtIso,
        approvedBy: curr.approvedBy ?? currentUser.displayName,
        approvedAt: curr.approvedAt ?? now,
        exportedAt: now,
        updatedAt: now,
      }));

      setOneTimeSlip({
        examCode: freshExamCode,
        fileName,
        packageId: pkg.packageId,
        createdAt: pkg.header.createdAt,
        notBefore: notBeforeIso,
        expiresAt: expiresAtIso,
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Failed to encrypt exam package.');
    } finally {
      setExporting(false);
    }
  };

  /**
   * Imports one or many `.vxres` sealed results files (or legacy Phase 1 JSON results),
   * decrypts with Studio's RSA-OAEP private key, verifies SHA-256 hash chain & completeness,
   * matches against candidate roster, and scores against Studio's answer keys.
   */
  const handleImportSealedResultFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setResultImportNotice('');
    setResultImportErrors([]);

    const newlyImported: ImportedSealedResultRecord[] = [];
    const errors: string[] = [];

    for (const file of Array.from(files)) {
      try {
        const parsed = JSON.parse(await file.text()) as unknown;

        if (isSealedResultsFile(parsed)) {
          const verified = await unsealAndVerifyVxRes(parsed, exam);
          const candidateInfo = verified.session?.candidate ?? {
            name: parsed.header.candidateName,
            id: parsed.header.candidateId,
          };
          const matchedRoster = (exam.candidates ?? []).some(
            (c) => c.id.trim().toLowerCase() === candidateInfo.id.trim().toLowerCase()
          );
          const score = verified.session ? calculateExamScore(verified.session) : undefined;

          newlyImported.push({
            resultId: parsed.resultId,
            fileName: file.name,
            importedAt: new Date().toISOString(),
            packageId: parsed.header.packageId,
            examId: parsed.header.examId,
            candidate: candidateInfo,
            matchedRegisteredCandidate: matchedRoster,
            integrityStatus: verified.integrityStatus,
            integrityDetails: verified.integrityDetails,
            score,
            session: verified.session,
          });
          continue;
        }

        // Legacy Phase 1 JSON result fallback
        const obj = parsed as Record<string, unknown>;
        if (obj && obj.candidate && Array.isArray(obj.answers)) {
          const cand = obj.candidate as { name: string; id: string };
          const answersArr = obj.answers as Array<{
            questionId: string;
            selectedOption: string | null;
            confirmedAt: string | null;
            changeCount?: number;
          }>;
          const timing = (obj.timing ?? {}) as {
            startedAt?: string;
            submittedAt?: string;
            submissionReason?: ActiveExamSession['submissionReason'];
          };
          const examMeta = (obj.exam ?? {}) as {
            totalAllowedSeconds?: number;
            elapsedActiveSeconds?: number;
          };
          const answersMap: ActiveExamSession['answers'] = {};
          answersArr.forEach((row) => {
            if (row.selectedOption) {
              answersMap[row.questionId] = {
                questionId: row.questionId,
                selectedOption: row.selectedOption as 'A' | 'B' | 'C' | 'D' | 'E',
                confirmedAt: row.confirmedAt ?? new Date().toISOString(),
                changeCount: row.changeCount ?? 0,
              };
            }
          });
          const legacySess: ActiveExamSession = {
            sessionId: `legacy-${cand.id}-${Date.now()}`,
            exam,
            candidate: cand,
            phase: 'SUBMITTED',
            currentQuestionIndex: 0,
            totalDurationSeconds: examMeta.totalAllowedSeconds ?? exam.durationMinutes * 60,
            elapsedActiveSeconds: examMeta.elapsedActiveSeconds ?? 0,
            announcedTimeWarnings: [],
            answers: answersMap,
            eventLog: Array.isArray(obj.eventLog) ? (obj.eventLog as ActiveExamSession['eventLog']) : [],
            interruptions: Array.isArray(obj.interruptions)
              ? (obj.interruptions as ActiveExamSession['interruptions'])
              : [],
            startedAt: timing.startedAt ?? new Date().toISOString(),
            lastHeartbeatAt: timing.submittedAt ?? new Date().toISOString(),
            submittedAt: timing.submittedAt ?? new Date().toISOString(),
            submissionReason: timing.submissionReason ?? 'candidate_submit',
          };
          const matchedRoster = (exam.candidates ?? []).some(
            (c) => c.id.trim().toLowerCase() === cand.id.trim().toLowerCase()
          );
          newlyImported.push({
            resultId: legacySess.sessionId,
            fileName: file.name,
            importedAt: new Date().toISOString(),
            packageId: 'phase1-plain',
            examId: exam.id ?? 'exam',
            candidate: cand,
            matchedRegisteredCandidate: matchedRoster,
            integrityStatus: 'valid',
            integrityDetails: ['Imported from unsigned Phase 1 JSON result file.'],
            score: calculateExamScore(legacySess),
            session: legacySess,
          });
          continue;
        }

        errors.push(`${file.name}: Not a recognized .vxres sealed results file or Phase 1 JSON export.`);
      } catch {
        errors.push(`${file.name}: Could not parse file as valid JSON.`);
      }
    }

    if (newlyImported.length > 0) {
      onUpdateExam((curr) => {
        const byId = new Map((curr.importedResults ?? []).map((r) => [r.resultId, r]));
        newlyImported.forEach((rec) => byId.set(rec.resultId, rec));
        return {
          ...curr,
          workflowStatus: 'results_received',
          importedResults: Array.from(byId.values()),
          updatedAt: new Date().toISOString(),
        };
      });
      const validCount = newlyImported.filter((r) => r.integrityStatus === 'valid').length;
      const flaggedCount = newlyImported.length - validCount;
      setResultImportNotice(
        `Processed ${newlyImported.length} file(s): ${validCount} valid${flaggedCount > 0 ? `, ${flaggedCount} flagged for integrity review` : ''}.`
      );
    }

    if (errors.length > 0) {
      setResultImportErrors(errors);
    }
  };

  const handleExportConsolidatedCsv = () => {
    const header = [
      'candidate_id',
      'candidate_name',
      'roster_match',
      'integrity_status',
      'answered_count',
      'total_questions',
      'correct_count',
      'earned_marks',
      'total_marks',
      'percentage',
      'interruptions_count',
      'total_restored_minutes',
      'submitted_at',
      'source_file',
      'integrity_notes',
    ].join(',');

    const rows = allImportedResults.map((rec) => {
      const sc = rec.score;
      const interruptions = rec.session?.interruptions ?? [];
      const totalRestoredMin = Math.round(
        interruptions.reduce((sum, item) => sum + item.timeRestoredSeconds, 0) / 60
      );
      return [
        csvEscape(rec.candidate.id),
        csvEscape(rec.candidate.name),
        csvEscape(rec.matchedRegisteredCandidate ? 'Registered' : 'Walk-in'),
        csvEscape(rec.integrityStatus),
        csvEscape(sc ? sc.answeredCount : ''),
        csvEscape(sc ? sc.totalQuestions : exam.questions.length),
        csvEscape(sc ? sc.correctCount : ''),
        csvEscape(sc ? sc.earnedMarks : ''),
        csvEscape(sc ? sc.totalMarks : totalMarks),
        csvEscape(sc ? `${sc.percentage}%` : ''),
        csvEscape(interruptions.length),
        csvEscape(totalRestoredMin),
        csvEscape(rec.session?.submittedAt ?? ''),
        csvEscape(rec.fileName),
        csvEscape(rec.integrityDetails.join(' | ')),
      ].join(',');
    });

    const slug = (exam.courseCode || exam.title || 'exam')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    triggerFileDownload(
      `${slug}-final-results.csv`,
      [header, ...rows].join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  const handleExportConsolidatedJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      exportedBy: currentUser.displayName,
      exam: {
        id: exam.id,
        title: exam.title,
        courseCode: exam.courseCode,
        department: exam.department,
        durationMinutes: exam.durationMinutes,
        questionCount: exam.questions.length,
        totalMarks,
      },
      candidates: allImportedResults.map((rec) => ({
        resultId: rec.resultId,
        fileName: rec.fileName,
        candidate: rec.candidate,
        matchedRegisteredCandidate: rec.matchedRegisteredCandidate,
        integrityStatus: rec.integrityStatus,
        integrityDetails: rec.integrityDetails,
        score: rec.score ?? null,
        submittedAt: rec.session?.submittedAt ?? null,
        submissionReason: rec.session?.submissionReason ?? null,
        interruptions: rec.session?.interruptions ?? [],
        answers: rec.session?.answers ?? null,
        eventLogCount: rec.session?.eventLog.length ?? 0,
        eventLog: rec.session?.eventLog ?? [],
      })),
    };
    const slug = (exam.courseCode || exam.title || 'exam')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    triggerFileDownload(
      `${slug}-final-results.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
  };

  return (
    <div className="space-y-6">
      {/* Workspace Header */}
      <div className="no-print flex flex-col gap-4 border-b border-slate-200 pb-5 md:flex-row md:items-center md:justify-between">
        <div>
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-950 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Exams Dashboard
          </button>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-slate-950">
            {exam.courseCode ? `${exam.courseCode} — ` : ''}
            {exam.title}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            {exam.department && (
              <>
                <span>{exam.department}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="tabular-nums">{exam.questions.length} questions</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{totalMarks} total marks</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{exam.durationMinutes} min</span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-emerald-800">
              {readiness.approvedCount}/{exam.questions.length} Approved
            </span>
          </div>
        </div>

        {/* Workspace Tabs */}
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 shrink-0">
          {(
            [
              ['review', `Review & Readiness (${exam.questions.length})`],
              ['import', 'Add & Import'],
              ['details', 'Exam Details'],
              ['candidates', `Candidates (${exam.candidates?.length ?? 0})`],
              ['export', `Package & Results (${allImportedResults.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                tab === id
                  ? 'bg-white text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: REVIEW & AUDIO READINESS */}
      {tab === 'review' && (
        <div className="no-print">
          <ReviewScreen
            questions={exam.questions}
            settings={settings}
            readinessConfig={readinessConfig}
            onUpdateReadinessConfig={onUpdateReadinessConfig}
            onUpdateQuestion={handleUpdateQuestion}
            onDeleteQuestion={handleDeleteQuestion}
            onApproveAllReady={handleApproveAllReady}
            onAddPronunciationEntry={onAddPronunciationEntry}
          />
        </div>
      )}

      {/* TAB 2: ADD & IMPORT */}
      {tab === 'import' && (
        <div className="no-print space-y-6">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setImportSubMode('wizard')}
              className={`rounded-lg px-4 py-2 text-sm font-semibold cursor-pointer ${
                importSubMode === 'wizard'
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
              }`}
            >
              Import Wizard (Paste, Excel/CSV, Word, Moodle)
            </button>
            <button
              type="button"
              onClick={() => setImportSubMode('typed')}
              className={`rounded-lg px-4 py-2 text-sm font-semibold cursor-pointer ${
                importSubMode === 'typed'
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
              }`}
            >
              Type Single Question
            </button>
          </div>

          {importSubMode === 'wizard' ? (
            <ImportWizard
              dictionary={settings.pronunciationDictionary}
              readinessConfig={readinessConfig}
              onCompleteImport={handleQuestionsAdded}
            />
          ) : (
            <TypedQuestionForm
              existingCount={exam.questions.length}
              onAddQuestion={(q) => handleQuestionsAdded([q])}
            />
          )}
        </div>
      )}

      {/* TAB 3: EXAM DETAILS */}
      {tab === 'details' && (
        <section className="no-print rounded-xl border border-slate-200 bg-white p-6 space-y-5 max-w-3xl">
          <h2 className="text-lg font-bold text-slate-950">Examination Metadata &amp; Timing</h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-sm font-semibold text-slate-800">Exam Title</label>
              <input
                type="text"
                value={exam.title}
                onChange={(e) =>
                  onUpdateExam((c) => ({ ...c, title: e.target.value, updatedAt: new Date().toISOString() }))
                }
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-800">Course Code</label>
              <input
                type="text"
                value={exam.courseCode ?? ''}
                onChange={(e) =>
                  onUpdateExam((c) => ({ ...c, courseCode: e.target.value, updatedAt: new Date().toISOString() }))
                }
                placeholder="e.g. MATH101"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-800">Department</label>
              <input
                type="text"
                value={exam.department ?? ''}
                onChange={(e) =>
                  onUpdateExam((c) => ({ ...c, department: e.target.value, updatedAt: new Date().toISOString() }))
                }
                placeholder="e.g. Biochemistry"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-800">
                Standard Duration (minutes)
              </label>
              <input
                type="number"
                min={1}
                max={480}
                value={exam.durationMinutes}
                onChange={(e) =>
                  onUpdateExam((c) => ({
                    ...c,
                    durationMinutes: Math.max(1, Number(e.target.value) || 30),
                    updatedAt: new Date().toISOString(),
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-800">
                Max Power-Cut Give-Back (minutes)
              </label>
              <input
                type="number"
                min={0}
                max={60}
                value={exam.maxRecoveryMinutes ?? 15}
                onChange={(e) =>
                  onUpdateExam((c) => ({
                    ...c,
                    maxRecoveryMinutes: Math.max(0, Number(e.target.value) || 0),
                    updatedAt: new Date().toISOString(),
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-semibold text-slate-800">
                Spoken Pre-Exam Instructions
              </label>
              <textarea
                rows={4}
                value={exam.instructions ?? ''}
                onChange={(e) =>
                  onUpdateExam((c) => ({ ...c, instructions: e.target.value, updatedAt: new Date().toISOString() }))
                }
                placeholder="Spoken aloud to the candidate immediately before Question 1."
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>
          </div>

          <label className="flex items-center gap-3 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={exam.practiceRoundEnabled ?? true}
              onChange={(e) =>
                onUpdateExam((c) => ({
                  ...c,
                  practiceRoundEnabled: e.target.checked,
                  updatedAt: new Date().toISOString(),
                }))
              }
              className="h-4 w-4 rounded accent-emerald-700"
            />
            <span className="text-sm font-medium text-slate-800">
              Enable 3-question guided practice round before this exam starts
            </span>
          </label>
        </section>
      )}

      {/* TAB 4: CANDIDATES & ACCOMMODATIONS */}
      {tab === 'candidates' && (
        <div className="no-print grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-base font-bold text-slate-950">
                  Registered Candidates ({exam.candidates?.length ?? 0})
                </h2>
                <p className="text-xs text-slate-600">
                  Accommodations are embedded in the exported `.vxpkg` package and matched against
                  imported `.vxres` files.
                </p>
              </div>
              <button
                type="button"
                onClick={() => candidateCsvRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Import CSV
              </button>
              <input
                ref={candidateCsvRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  void handleImportCandidatesCsv(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>

            {candNotice && (
              <p className="px-5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border-b border-emerald-200">
                {candNotice}
              </p>
            )}

            {(exam.candidates?.length ?? 0) === 0 ? (
              <p className="p-6 text-sm text-slate-600">
                No candidates added yet. Invigilators can still type candidate details on exam day,
                or you can register candidates here with preset accommodations.
              </p>
            ) : (
              <div className="divide-y divide-slate-200">
                {(exam.candidates ?? []).map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm"
                  >
                    <div>
                      <p className="font-semibold text-slate-950">{c.name}</p>
                      <p className="text-xs text-slate-600 font-mono">
                        {c.id} · +{c.extraTimeMinutes} min extra · {c.defaultSpeechRate}x speed ·{' '}
                        {c.leftHandMode ? 'Left-hand mode' : 'Standard keys'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateExam((curr) => ({
                          ...curr,
                          candidates: (curr.candidates ?? []).filter((item) => item.id !== c.id),
                        }))
                      }
                      className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                      title={`Remove ${c.name}`}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-950">Add Candidate &amp; Accommodations</h2>
            <form onSubmit={handleAddCandidate} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-800">Full Name</label>
                <input
                  type="text"
                  value={candName}
                  onChange={(e) => setCandName(e.target.value)}
                  placeholder="e.g. Tunde Adeyemi"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-800">
                  Matric / Candidate ID
                </label>
                <input
                  type="text"
                  value={candId}
                  onChange={(e) => setCandId(e.target.value)}
                  placeholder="e.g. UNI/2026/LAW/109"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-800">
                    Extra Time (min)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={180}
                    value={candExtraMin}
                    onChange={(e) => setCandExtraMin(Math.max(0, Number(e.target.value) || 0))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-800">
                    Default Speech Speed
                  </label>
                  <input
                    type="number"
                    min={0.6}
                    max={1.8}
                    step={0.05}
                    value={candRate}
                    onChange={(e) => setCandRate(Number(e.target.value) || 1.0)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={candLeftHand}
                  onChange={(e) => setCandLeftHand(e.target.checked)}
                  className="h-4 w-4 rounded accent-emerald-700"
                />
                Enable Left-Hand Mode for this candidate
              </label>
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Candidate
              </button>
            </form>
            <p className="text-xs text-slate-500">
              CSV format: <code className="font-mono">name,id,extra_time_minutes,speech_rate,left_hand_mode</code>
            </p>
          </section>
        </div>
      )}

      {/* TAB 5: PART 4 — ENCRYPTED .vxpkg PACKAGE EXPORT & SEALED .vxres RESULTS */}
      {tab === 'export' && (
        <div className="space-y-8">
          {/* ONE-TIME PRINTABLE EXAM CODE SLIP (shown ONCE immediately after .vxpkg export) */}
          {oneTimeSlip && (
            <section
              role="region"
              aria-label="One-time Exam Code Slip"
              className="rounded-xl border-2 border-emerald-700 bg-white p-6 space-y-4 shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                    Official Exam Code Slip — Shown Once Only
                  </p>
                  <h2 className="mt-1 text-xl font-bold text-slate-950">
                    {exam.courseCode ? `${exam.courseCode} — ` : ''}
                    {exam.title}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600 font-mono">
                    Package: {oneTimeSlip.fileName} · ID: {oneTimeSlip.packageId} · Created:{' '}
                    {new Date(oneTimeSlip.createdAt).toLocaleString()}
                  </p>
                </div>
                <div className="no-print flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (navigator.clipboard?.writeText) {
                        void navigator.clipboard.writeText(oneTimeSlip.examCode);
                        setCopiedCode(true);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
                  >
                    {copiedCode ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        Copy Code
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    Print Exam Code Slip
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-300 bg-slate-50 px-6 py-5 text-center">
                <p className="text-xs font-semibold uppercase tracking-widest text-slate-600">
                  Exam Unlock Code (Give Separately to Exam-Day Invigilator)
                </p>
                <p className="mt-2 text-3xl md:text-4xl font-bold font-mono tracking-[0.2em] text-slate-950 select-all">
                  {oneTimeSlip.examCode}
                </p>
              </div>

              {(oneTimeSlip.notBefore || oneTimeSlip.expiresAt) && (
                <p className="text-xs text-slate-700">
                  <strong>Advisory Time Window:</strong>{' '}
                  {oneTimeSlip.notBefore ? new Date(oneTimeSlip.notBefore).toLocaleString() : 'Open immediately'}{' '}
                  &rarr;{' '}
                  {oneTimeSlip.expiresAt ? new Date(oneTimeSlip.expiresAt).toLocaleString() : 'No expiry'}{' '}
                  (Station refuses to open outside this window; advisory only since device clocks can be changed.)
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4">
                <p className="text-xs text-amber-900 font-semibold max-w-2xl">
                  This Exam Code is NOT stored in the `.vxpkg` file or inside Exam Studio. If it is
                  lost before the exam, the package cannot be opened—use &ldquo;Regenerate Package
                  with New Code&rdquo; below.
                </p>
                <button
                  type="button"
                  onClick={() => setOneTimeSlip(null)}
                  className="no-print rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                >
                  I Have Recorded This Code — Hide
                </button>
              </div>
            </section>
          )}

          <div className="no-print grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
            {/* LEFT: 4a & 4d Encrypted .vxpkg Export + Key Management */}
            <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 space-y-5">
              <div>
                <h2 className="text-lg font-bold text-slate-950">
                  1. Encrypted Exam Package (.vxpkg)
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  Bundles the approved exam (with answer keys stripped), audio files, image
                  descriptions, candidate accommodations, and Studio&apos;s results public key into
                  one AES-256-GCM encrypted file.
                </p>
              </div>

              {!allQuestionsApproved ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-1">
                  <p className="font-bold">Export Locked — Human Review Incomplete</p>
                  <p>
                    {readiness.approvedCount} of {exam.questions.length} questions are Approved, and{' '}
                    {readiness.blockingCount} blocking issue(s) remain. Resolve and approve every
                    question on <strong>Review &amp; Readiness</strong> first.
                  </p>
                </div>
              ) : !canApproveAndExport ? (
                <div className="rounded-lg border border-slate-300 bg-slate-50 p-4 text-sm text-slate-800">
                  All questions are Approved. Sign in with an <strong>Exam Officer</strong> or{' '}
                  <strong>Admin</strong> account to export encrypted `.vxpkg` packages.
                </div>
              ) : (
                <div className="space-y-4">
                  {exam.workflowStatus !== 'approved' &&
                    exam.workflowStatus !== 'package_exported' &&
                    exam.workflowStatus !== 'results_received' && (
                      <button
                        type="button"
                        onClick={handleMarkExamApproved}
                        className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-700 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        Mark Exam Officially Approved
                      </button>
                    )}

                  {/* Optional Advisory Time Window */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <p className="text-xs font-bold text-slate-900">
                      Optional Advisory Time Window (stored in package header)
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="pkg-not-before" className="block text-xs font-semibold text-slate-700">
                          Not before
                        </label>
                        <input
                          id="pkg-not-before"
                          type="datetime-local"
                          value={notBeforeLocal}
                          onChange={(e) => setNotBeforeLocal(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="pkg-expires-at" className="block text-xs font-semibold text-slate-700">
                          Expires at
                        </label>
                        <input
                          id="pkg-expires-at"
                          type="datetime-local"
                          value={expiresAtLocal}
                          onChange={(e) => setExpiresAtLocal(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Station refuses to open the package outside this window. Note: this check is
                      advisory because a laptop&apos;s clock can be changed offline.
                    </p>
                  </div>

                  {exportError && (
                    <p role="alert" className="text-sm font-semibold text-red-700">
                      {exportError}
                    </p>
                  )}

                  <div className="space-y-2.5">
                    <button
                      type="button"
                      disabled={exporting}
                      onClick={() => void handleGenerateAndExportVxPkg()}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                    >
                      {(exam.packageExportCount ?? 0) > 0 ? (
                        <>
                          <RefreshCw className="h-4 w-4" aria-hidden="true" />
                          {exporting
                            ? 'Encrypting Package...'
                            : 'Regenerate Package with New Exam Code (.vxpkg)'}
                        </>
                      ) : (
                        <>
                          <Lock className="h-4 w-4" aria-hidden="true" />
                          {exporting
                            ? 'Generating Keys & Encrypting...'
                            : 'Generate Exam Code & Export .vxpkg'}
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        triggerFileDownload(
                          `${(exam.courseCode || 'exam').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-phase1-plain.json`,
                          JSON.stringify(exam, null, 2),
                          'application/json'
                        );
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
                      Download Unencrypted Phase 1 Backup JSON (Includes Answer Keys)
                    </button>
                  </div>
                </div>
              )}

              {/* 4d. Key Management & Honest Threat-Model Notes */}
              <div className="border-t border-slate-200 pt-4 space-y-2 text-xs text-slate-600 leading-relaxed">
                <div className="flex items-center gap-1.5 font-bold text-slate-900">
                  <KeyRound className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  <span>Key Management &amp; Security Limits</span>
                </div>
                {exam.resultsKeyPair && (
                  <p className="font-mono text-[11px] text-emerald-800">
                    Studio RSA-OAEP Results Keypair active ({exam.resultsKeyPair.keyId}) ·{' '}
                    {exam.packageExportCount ?? 0} package(s) generated.
                  </p>
                )}
                <p>
                  <strong>If an Exam Code is lost:</strong> The `.vxpkg` file cannot be opened.
                  Click <em>Regenerate Package with New Exam Code</em> above to create a fresh
                  package while keeping the same Studio results decryption key.
                </p>
                <p>
                  <strong>Keep this Studio browser safe:</strong> The private key that unseals
                  `.vxres` files lives only in this browser&apos;s offline storage. Do not wipe
                  browser data before importing all candidate `.vxres` files and exporting final
                  marks.
                </p>
                <p>
                  <strong>Honest limits:</strong> Encryption protects exam files in transit and
                  seals results after submission. It does not lock down the laptop operating system
                  or prevent physical audio/screen recording during a sitting.
                </p>
              </div>
            </section>

            {/* RIGHT: 4c Sealed Results (.vxres) Import, Verification & Scoring */}
            <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-950">
                    2. Import Sealed Results (.vxres) &amp; Score
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">
                    Select one or many `.vxres` files returned from Station laptops. Studio decrypts
                    with this exam&apos;s private key, verifies the SHA-256 event hash chain, and
                    scores against the official answer key.
                  </p>
                </div>
                {canApproveAndExport && (
                  <>
                    <button
                      type="button"
                      onClick={() => resultUploadRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                    >
                      <Upload className="h-4 w-4" aria-hidden="true" />
                      Import .vxres Files
                    </button>
                    <input
                      ref={resultUploadRef}
                      type="file"
                      multiple
                      accept=".vxres,.json,application/json"
                      className="hidden"
                      onChange={(e) => {
                        void handleImportSealedResultFiles(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </>
                )}
              </div>

              {resultImportNotice && (
                <p role="status" className="text-xs font-semibold text-emerald-800">
                  {resultImportNotice}
                </p>
              )}

              {resultImportErrors.length > 0 && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900 space-y-1"
                >
                  {resultImportErrors.map((err, i) => (
                    <p key={i} className="font-semibold">
                      {err}
                    </p>
                  ))}
                </div>
              )}

              {allImportedResults.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-8 text-center">
                  <p className="text-sm font-semibold text-slate-900">
                    No sealed `.vxres` result files imported yet
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    After candidates submit on Station laptops, collect their `.vxres` files and
                    import them all here at once.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                          <th className="px-3 py-2.5 font-semibold">Candidate</th>
                          <th className="px-3 py-2.5 font-semibold">Score</th>
                          <th className="px-3 py-2.5 font-semibold">Outages</th>
                          <th className="px-3 py-2.5 font-semibold">Integrity</th>
                          <th className="px-3 py-2.5 font-semibold text-right">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {allImportedResults.map((rec) => {
                          const isExpanded = expandedResultId === rec.resultId;
                          const interruptions = rec.session?.interruptions ?? [];
                          const restoredMin = Math.round(
                            interruptions.reduce((sum, i) => sum + i.timeRestoredSeconds, 0) / 60
                          );
                          return (
                            <React.Fragment key={rec.resultId}>
                              <tr className="hover:bg-slate-50/70">
                                <td className="px-3 py-3">
                                  <p className="font-semibold text-slate-950">
                                    {rec.candidate.name}
                                  </p>
                                  <p className="font-mono text-[11px] text-slate-600">
                                    {rec.candidate.id} ·{' '}
                                    <span
                                      className={
                                        rec.matchedRegisteredCandidate
                                          ? 'text-emerald-800 font-semibold'
                                          : 'text-slate-500'
                                      }
                                    >
                                      {rec.matchedRegisteredCandidate ? 'Registered' : 'Walk-in'}
                                    </span>
                                  </p>
                                </td>
                                <td className="px-3 py-3 font-mono tabular-nums font-semibold">
                                  {rec.score ? (
                                    <span className="text-slate-950">
                                      {rec.score.earnedMarks}/{rec.score.totalMarks} (
                                      {rec.score.percentage}%)
                                    </span>
                                  ) : (
                                    <span className="text-red-700">Unreadable</span>
                                  )}
                                </td>
                                <td className="px-3 py-3 font-mono tabular-nums text-slate-700">
                                  {interruptions.length}
                                  {restoredMin > 0 ? ` (+${restoredMin}m)` : ''}
                                </td>
                                <td className="px-3 py-3 whitespace-nowrap">
                                  {rec.integrityStatus === 'valid' ? (
                                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-800">
                                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                      Valid
                                    </span>
                                  ) : rec.integrityStatus === 'missing_events' ? (
                                    <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                      Missing Events
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                                      Tampered
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-3 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedResultId(isExpanded ? null : rec.resultId)
                                    }
                                    className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-950 font-semibold cursor-pointer"
                                  >
                                    {isExpanded ? (
                                      <>
                                        Hide <ChevronUp className="h-3.5 w-3.5" />
                                      </>
                                    ) : (
                                      <>
                                        Inspect <ChevronDown className="h-3.5 w-3.5" />
                                      </>
                                    )}
                                  </button>
                                </td>
                              </tr>
                              {isExpanded && (
                                <tr>
                                  <td colSpan={5} className="bg-slate-50 px-4 py-3.5 space-y-3">
                                    <div>
                                      <p className="font-bold text-slate-900">
                                        Integrity Verification ({rec.fileName})
                                      </p>
                                      <ul className="mt-1 list-disc pl-4 space-y-0.5 text-slate-700">
                                        {rec.integrityDetails.map((d, idx) => (
                                          <li key={idx}>{d}</li>
                                        ))}
                                      </ul>
                                    </div>

                                    {interruptions.length > 0 && (
                                      <div>
                                        <p className="font-bold text-slate-900">
                                          Power Interruptions &amp; Give-Back Decisions
                                        </p>
                                        <ul className="mt-1 space-y-1 text-slate-700">
                                          {interruptions.map((item) => (
                                            <li key={item.id} className="font-mono text-[11px]">
                                              Gap: {Math.floor(item.gapSeconds / 60)}m{' '}
                                              {item.gapSeconds % 60}s · Restored: +
                                              {Math.round(item.timeRestoredSeconds / 60)} min ·{' '}
                                              {item.note || 'Logged'}
                                            </li>
                                          ))}
                                        </ul>
                                      </div>
                                    )}

                                    {rec.session && (
                                      <p className="text-[11px] font-mono text-slate-600">
                                        Submitted:{' '}
                                        {rec.session.submittedAt
                                          ? new Date(rec.session.submittedAt).toLocaleString()
                                          : '—'}{' '}
                                        · Reason: {rec.session.submissionReason ?? '—'} · Events
                                        logged: {rec.session.eventLog.length}
                                      </p>
                                    )}
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Consolidated Export Buttons */}
                  <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                    <button
                      type="button"
                      onClick={handleExportConsolidatedCsv}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Export Final Results CSV
                    </button>
                    <button
                      type="button"
                      onClick={handleExportConsolidatedJson}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
                    >
                      <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
                      Export Final Results JSON
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
