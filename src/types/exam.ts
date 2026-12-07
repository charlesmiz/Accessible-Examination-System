/**
 * Core domain types for VoiceExam NG (Schema v2, Package Format v2, Sealed Results v1).
 *
 * Backward compatible with Phase 1 (v1) exam JSON files via `migrateExamToCurrentSchema`.
 *
 * EXTENSION POINTS (Future Phases):
 * - QuestionType: Extend with 'theory_spoken' when adding speech-to-text answers.
 * - AnswerRecord: Add optional `audioBlobKey` and `transcript` fields for spoken answers.
 * - ExamImporterPlugin: Add PDF text extraction or optional AI-assisted parser plugins
 *   in `src/studio/importers/importerRegistry.ts`.
 */

export const CURRENT_EXAM_SCHEMA_VERSION = 2;
export const CURRENT_PACKAGE_FORMAT_VERSION = 2;
export const CURRENT_RESULTS_FORMAT_VERSION = 1;

export type OptionLetter = 'A' | 'B' | 'C' | 'D' | 'E';

export type QuestionType = 'mcq' | 'truefalse';

export type QuestionReviewStatus = 'draft' | 'needs_attention' | 'approved';

export type ExamWorkflowStatus =
  | 'draft'
  | 'in_review'
  | 'approved'
  | 'package_exported'
  | 'results_received';

export type StudioRole = 'admin' | 'exam_officer' | 'lecturer';

export interface QuestionAudioPaths {
  /** Optional path or embedded data URL to pre-recorded question audio (e.g. Nigerian-accent MP3/WAV). */
  question?: string;
  /** Optional paths or embedded data URLs to pre-recorded audio for each option, matching `options` order. */
  options?: Array<string | undefined>;
}

export interface QuestionSourceRef {
  format: 'typed' | 'paste_text' | 'spreadsheet' | 'docx' | 'moodle_gift' | 'moodle_xml' | 'json';
  fileName?: string;
  location?: string;
}

export interface QuestionImageAttachment {
  /** Validated raster image data URL (`data:image/png|jpeg|gif|webp;base64,...`). */
  dataUrl: string;
  filename?: string;
  mimeType?: string;
}

export interface ExamQuestion {
  id: string;
  type: QuestionType;
  /** Displayed text (for invigilator/lecturer reference and exports). */
  text: string;
  /** Optional speech override for math/chemical formulas (e.g. "H2SO4" -> "H-two-S-O-four"). */
  spoken?: string;
  /** Option labels: 2 items for 'truefalse' (["True", "False"]), 2-5 items for 'mcq'. */
  options: string[];
  /** Optional speech overrides per option, matching `options` indices. */
  optionsSpoken?: Array<string | undefined>;
  /**
   * Correct option letter: 'A' | 'B' for truefalse; 'A'..'E' for mcq.
   * - May be empty ('') during Studio drafting/import (NEVER guessed; blocks export).
   * - OMITTED (empty) inside encrypted `.vxpkg` packages delivered to Station so Station
   *   cannot see answer keys or scores.
   */
  correct: OptionLetter | '';
  /** Optional pre-recorded audio paths or embedded data URLs. Falls back to SpeechSynthesis if unavailable. */
  audio?: QuestionAudioPaths;
  /** Human-written spoken description of any diagram/image/table in this question. */
  imageDescription?: string;
  /** Legacy Phase 1 alias preserved for backward compatibility. */
  diagramDescription?: string;
  /** Optional image extracted from .docx or Moodle XML import (requires human imageDescription). */
  imageAttachment?: QuestionImageAttachment;
  /** Marks allocated to this question (default 1). */
  marks?: number;
  /** Optional subject topic or syllabus unit. */
  topic?: string;
  /** Optional internal lecturer notes (not spoken to candidate, stripped from Station packages). */
  notes?: string;
  /** Human review status in Studio. All questions must be 'approved' before export. */
  status?: QuestionReviewStatus;
  /** Import-time warnings recorded by the parser plugin. */
  importWarnings?: string[];
  /** Traceability back to the uploaded file / row / line or typed entry. */
  source?: QuestionSourceRef;
}

export interface StudioCandidateRecord {
  id: string;
  name: string;
  extraTimeMinutes: number;
  defaultSpeechRate: number;
  leftHandMode: boolean;
}

/** Per-exam RSA-OAEP 2048-bit keypair generated in Studio. Private key never leaves Studio. */
export interface ExamResultsKeyPairJwk {
  keyId: string;
  algorithm: 'RSA-OAEP';
  hash: 'SHA-256';
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
}

export type ResultIntegrityStatus = 'valid' | 'tampered' | 'missing_events';

export interface ImportedSealedResultRecord {
  resultId: string;
  fileName: string;
  importedAt: string;
  packageId: string;
  examId: string;
  candidate: CandidateInfo;
  matchedRegisteredCandidate: boolean;
  integrityStatus: ResultIntegrityStatus;
  integrityDetails: string[];
  score?: ExamScoreSummary;
  session?: ActiveExamSession;
}

export interface ExamDefinition {
  /** Schema version (1 = Phase 1 legacy JSON, 2 = Studio/Station v2). */
  schemaVersion?: number;
  id?: string;
  title: string;
  courseCode?: string;
  department?: string;
  durationMinutes: number;
  instructions?: string;
  questions: ExamQuestion[];
  practiceRoundEnabled?: boolean;
  maxRecoveryMinutes?: number;
  workflowStatus?: ExamWorkflowStatus;
  candidates?: StudioCandidateRecord[];
  /** Stored ONLY in Studio IndexedDB; only `publicKeyJwk` is placed in `.vxpkg` headers. */
  resultsKeyPair?: ExamResultsKeyPairJwk;
  /** Number of `.vxpkg` packages exported (tracks regenerations with new exam codes). */
  packageExportCount?: number;
  lastPackageId?: string;
  lastPackageNotBefore?: string;
  lastPackageExpiresAt?: string;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
  approvedBy?: string;
  approvedAt?: string;
  exportedAt?: string;
  /** Sealed `.vxres` and legacy JSON results imported into Studio for this exam. */
  importedResults?: ImportedSealedResultRecord[];
  /** Legacy field preserved for backward compatibility. */
  receivedResults?: ActiveExamSession[];
}

export interface CandidateInfo {
  name: string;
  id: string;
}

export interface AnswerRecord {
  questionId: string;
  selectedOption: OptionLetter;
  confirmedAt: string; // ISO timestamp
  changeCount: number;
}

export type EventLogType =
  | 'practice_started'
  | 'practice_completed'
  | 'exam_started'
  | 'question_read'
  | 'speech_start'
  | 'option_preview'
  | 'option_confirm'
  | 'answer_change'
  | 'navigate_next'
  | 'navigate_prev'
  | 'repeat_question'
  | 'status_check'
  | 'help_requested'
  | 'speed_changed'
  | 'unused_key'
  | 'invalid_option'
  | 'review_entered'
  | 'submit_prompted'
  | 'submit'
  | 'auto_submit'
  | 'time_warning'
  | 'power_interruption'
  | 'exam_resumed'
  | 'exam_paused'
  | 'invigilator_early_end';

export interface EventLogEntry {
  seq: number;
  timestamp: string; // ISO 8601
  type: EventLogType;
  questionId?: string;
  questionNumber?: number;
  detail?: string;
  meta?: Record<string, string | number | boolean | null>;
  /** Hash of previous event (or genesis hash for seq 1) forming a tamper-evident chain. */
  prevHash?: string;
  /** SHA-256 hex hash of `prevHash` + canonical event fields. */
  hash?: string;
}

export interface InterruptionRecord {
  id: string;
  lastHeartbeatAt: string;
  detectedAt: string;
  gapSeconds: number;
  timeRestoredSeconds: number;
  resolvedAt?: string;
  note?: string;
}

export type ExamPhase =
  | 'IDLE'
  | 'PRACTICE_ACTIVE'
  | 'PRACTICE_COMPLETE'
  | 'EXAM_ACTIVE'
  | 'REVIEW'
  | 'SUBMIT_CONFIRM'
  | 'PAUSED'
  | 'SUBMITTED';

export type ActionName =
  | 'OPTION_A'
  | 'OPTION_B'
  | 'OPTION_C'
  | 'OPTION_D'
  | 'OPTION_E'
  | 'PREV_QUESTION'
  | 'REPEAT_QUESTION'
  | 'NEXT_QUESTION'
  | 'STATUS'
  | 'HELP'
  | 'SPEED_UP'
  | 'SPEED_DOWN'
  | 'SUBMIT_CONFIRM';

export interface KeyBinding {
  code: string;
  altCodes?: string[];
  keyLabel: string;
  fingerDescription: string;
}

export interface KeyMapConfig {
  id: string;
  name: string;
  leftHandMode: boolean;
  bindings: Record<ActionName, KeyBinding>;
}

export interface PronunciationEntry {
  term: string;
  spoken: string;
}

export interface InvigilatorSettings {
  voiceURI: string | null;
  speechRate: number;
  leftHandMode: boolean;
  customKeyBindings: Partial<Record<ActionName, KeyBinding>>;
  runPracticeFirst: boolean;
  invigilatorPin: string;
  maxRecoveryMinutes: number;
  pronunciationDictionary: PronunciationEntry[];
  /** Clear decrypted session data from Station immediately after sealing/exporting `.vxres`. */
  clearDataAfterExport?: boolean;
}

export interface ActiveExamSession {
  sessionId: string;
  /** Identifies whether this session came from a sealed `.vxpkg` package or legacy Phase 1 JSON. */
  packageId?: string;
  /** Studio's RSA-OAEP public key from the `.vxpkg` header (used to seal `.vxres` on submit). */
  resultsPublicKeyJwk?: JsonWebKey;
  resultsKeyId?: string;
  /** True when loaded from `.vxpkg`: Station holds NO answer keys and seals results to `.vxres`. */
  isSealedPackageMode?: boolean;
  exam: ExamDefinition;
  candidate: CandidateInfo;
  phase: ExamPhase;
  currentQuestionIndex: number;
  totalDurationSeconds: number;
  elapsedActiveSeconds: number;
  announcedTimeWarnings: string[];
  answers: Record<string, AnswerRecord>;
  eventLog: EventLogEntry[];
  interruptions: InterruptionRecord[];
  startedAt: string;
  lastHeartbeatAt: string;
  submittedAt?: string;
  submissionReason?: 'candidate_submit' | 'time_expired' | 'invigilator_ended';
}

export interface ExamScoreSummary {
  totalQuestions: number;
  answeredCount: number;
  unansweredCount: number;
  correctCount: number;
  incorrectCount: number;
  percentage: number;
  earnedMarks: number;
  totalMarks: number;
}

export interface StudioUser {
  id: string;
  username: string;
  displayName: string;
  role: StudioRole;
  passwordHash: string;
  createdAt: string;
}

/**
 * Encrypted Exam Package (`.vxpkg`, format version 2).
 * Exam Code is NEVER stored anywhere in this file.
 * Answer keys (`correct`) are stripped before encryption so Station never possesses them.
 */
export interface VoiceExamPackage {
  format: 'voiceexam-encrypted-package';
  version: 2;
  schemaVersion: number;
  packageId: string;
  header: {
    examId: string;
    title: string;
    courseCode?: string;
    department?: string;
    durationMinutes: number;
    questionCount: number;
    candidateCount: number;
    practiceRoundEnabled: boolean;
    maxRecoveryMinutes: number;
    createdAt: string;
    exportedBy?: string;
    /** Optional advisory time window (ISO-8601). Station refuses to open outside this window. */
    notBefore?: string;
    expiresAt?: string;
    /** SHA-256 hex hash of the canonical decrypted payload, verified by Station upon decryption. */
    contentHash: string;
    /** Studio's per-exam RSA-OAEP public key JWK used by Station to seal `.vxres` results. */
    resultsPublicKeyJwk: JsonWebKey;
    resultsKeyId: string;
  };
  kdf: {
    algorithm: 'PBKDF2';
    hash: 'SHA-256';
    iterations: number;
    salt: string;
  };
  cipher: {
    algorithm: 'AES-GCM';
    iv: string;
    ciphertext: string;
  };
}

/**
 * Sealed Candidate Results File (`.vxres`, format version 1).
 * Hybrid-encrypted with ephemeral AES-256-GCM key wrapped by Studio's RSA-OAEP public key.
 * Once sealed, Station cannot read it back or modify it without breaking verification.
 */
export interface SealedResultsFile {
  format: 'voiceexam-sealed-results';
  version: 1;
  resultId: string;
  header: {
    examId: string;
    packageId: string;
    examTitle: string;
    courseCode?: string;
    candidateId: string;
    candidateName: string;
    resultsKeyId: string;
    sealedAt: string;
  };
  crypto: {
    keyWrapAlgorithm: 'RSA-OAEP';
    keyWrapHash: 'SHA-256';
    wrappedAesKey: string; // Base64 RSA-OAEP encrypted 256-bit AES key
    cipherAlgorithm: 'AES-GCM';
    iv: string; // Base64 12-byte IV
    ciphertext: string; // Base64 AES-GCM ciphertext + auth tag
  };
}

/** Encrypted active session envelope persisted in Station IndexedDB for power-cut recovery. */
export interface EncryptedSessionEnvelope {
  format: 'voiceexam-encrypted-session';
  version: 1;
  sessionId: string;
  packageId: string;
  examTitle: string;
  candidate: CandidateInfo;
  currentQuestionIndex: number;
  totalQuestions: number;
  answeredCount: number;
  totalDurationSeconds: number;
  elapsedActiveSeconds: number;
  lastHeartbeatAt: string;
  startedAt: string;
  kdf: {
    algorithm: 'PBKDF2';
    hash: 'SHA-256';
    iterations: number;
    salt: string;
  };
  cipher: {
    algorithm: 'AES-GCM';
    iv: string;
    ciphertext: string;
  };
}

/** Stored sealed results blob in Station so invigilator can re-export `.vxres` later without reading it. */
export interface StoredSealedExportRecord {
  resultId: string;
  fileName: string;
  candidateName: string;
  candidateId: string;
  examTitle: string;
  sealedAt: string;
  sealedFile: SealedResultsFile;
}
