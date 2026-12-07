import { OptionLetter } from '../types/exam';

/**
 * Provider-Neutral CBT Connector Contract (Stage 1).
 *
 * Defines logical integration operations between VoiceExam NG and an
 * authoritative university CBT platform.
 *
 * IMPORTANT:
 * - These are logical operations, NOT assumed vendor URLs or endpoints.
 * - Candidate Station question models NEVER contain answer keys, marking schemes,
 *   or official scores.
 * - Raw candidate passwords must NEVER be stored or logged.
 */

export type CbtQuestionType = 'mcq' | 'truefalse';

export interface CbtCourse {
  courseId: string;
  courseCode: string;
  title: string;
  faculty?: string;
  available: boolean;
}

export interface CbtCredentials {
  matricNumber: string;
  password: string;
}

export type CbtAuthStatus = 'authenticated' | 'invalid_credentials' | 'connection_error';

export interface CbtAuthResult {
  status: CbtAuthStatus;
  sessionToken?: string;
  candidateRef?: string;
  candidateDisplayName?: string;
  message: string;
}

export type CbtEligibilityStatus =
  | 'eligible'
  | 'ineligible'
  | 'exam_unavailable'
  | 'connection_error';

export interface CbtEligibilityResult {
  status: CbtEligibilityStatus;
  courseId: string;
  courseCode: string;
  existingAttemptId?: string;
  message: string;
}

export interface CbtExamRules {
  deliveryMode: 'single' | 'paginated' | 'session';
  allowBackwardNavigation: boolean;
  allowAnswerChange: boolean;
  allowReviewStage: boolean;
  requireDoubleEnterSubmit: boolean;
}

export interface CbtTimingState {
  serverNowIso: string;
  startedAtIso: string;
  expiresAtIso: string;
  durationSeconds: number;
  remainingSeconds: number;
  isExpired: boolean;
}

export interface CbtOption {
  optionId: string;
  label: OptionLetter;
  text: string;
  spokenOverride?: string;
  audioSrc?: string;
}

/**
 * Candidate-facing normalized question payload.
 * Intentionally omits any `correct`, `answerKey`, `marks`, or scoring fields.
 */
export interface CbtQuestion {
  questionId: string;
  index: number;
  type: CbtQuestionType;
  text: string;
  spokenOverride?: string;
  imageDescription?: string;
  audioSrc?: string;
  options: CbtOption[];
}

export type CbtAttemptStatus = 'in_progress' | 'submitted' | 'expired';

export interface CbtRecordedAnswer {
  questionId: string;
  optionId: string;
  optionLabel: OptionLetter;
  recordedAtIso: string;
}

export interface CbtAttemptMetadata {
  attemptId: string;
  examId: string;
  courseId: string;
  courseCode: string;
  examTitle: string;
  totalQuestions: number;
  durationMinutes: number;
  instructions: string;
  rules: CbtExamRules;
  timing: CbtTimingState;
  status: CbtAttemptStatus;
  recordedAnswers: Record<string, CbtRecordedAnswer>;
}

export interface CbtAttemptState {
  attemptId: string;
  status: CbtAttemptStatus;
  recordedAnswers: Record<string, CbtRecordedAnswer>;
  timing: CbtTimingState;
  confirmationRef?: string;
  submittedAtIso?: string;
}

export interface CbtSubmitAnswerRequest {
  attemptId: string;
  questionId: string;
  optionId: string;
  optionLabel: OptionLetter;
  idempotencyKey: string;
}

export interface CbtSubmitAnswerResponse {
  acknowledged: true;
  attemptId: string;
  questionId: string;
  optionId: string;
  optionLabel: OptionLetter;
  recordedAtIso: string;
  timing: CbtTimingState;
}

export interface CbtSubmitExamResponse {
  submitted: true;
  attemptId: string;
  submittedAtIso: string;
  confirmationRef: string;
}

export type CbtErrorCode =
  | 'CONNECTION_ERROR'
  | 'ACK_UNCERTAIN'
  | 'UNAUTHORIZED'
  | 'RULE_VIOLATION'
  | 'ATTEMPT_CLOSED'
  | 'NOT_FOUND';

export class CbtConnectorError extends Error {
  readonly code: CbtErrorCode;

  constructor(code: CbtErrorCode, message: string) {
    super(message);
    this.name = 'CbtConnectorError';
    this.code = code;
  }
}

export interface ICbtConnector {
  readonly isSimulated: boolean;
  readonly environmentLabel: string;

  getAvailableCourses(): Promise<CbtCourse[]>;

  authenticateCandidate(credentials: CbtCredentials): Promise<CbtAuthResult>;

  verifyEligibility(sessionToken: string, courseId: string): Promise<CbtEligibilityResult>;

  createOrResumeAttempt(sessionToken: string, courseId: string): Promise<CbtAttemptMetadata>;

  getQuestion(
    sessionToken: string,
    attemptId: string,
    questionIndex: number
  ): Promise<CbtQuestion>;

  getAttemptState(sessionToken: string, attemptId: string): Promise<CbtAttemptState>;

  submitAnswer(
    sessionToken: string,
    request: CbtSubmitAnswerRequest
  ): Promise<CbtSubmitAnswerResponse>;

  submitExamination(
    sessionToken: string,
    attemptId: string,
    idempotencyKey: string
  ): Promise<CbtSubmitExamResponse>;
}
