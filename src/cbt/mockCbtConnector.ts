import {
  DEMO_BCH101_QUESTIONS,
  DEMO_CANDIDATE_ACCOUNT,
  DEMO_COURSES,
  DEMO_ENVIRONMENT_LABEL,
} from './mockCbtData';
import {
  CbtAttemptMetadata,
  CbtAttemptState,
  CbtAttemptStatus,
  CbtAuthResult,
  CbtConnectorError,
  CbtCourse,
  CbtCredentials,
  CbtEligibilityResult,
  CbtExamRules,
  CbtQuestion,
  CbtRecordedAnswer,
  CbtSubmitAnswerRequest,
  CbtSubmitAnswerResponse,
  CbtSubmitExamResponse,
  CbtTimingState,
  ICbtConnector,
} from './types';

/**
 * Development-Only Simulated CBT Connector.
 *
 * Implements `ICbtConnector` locally in memory so Stage 1 of the blind-candidate
 * experience can be demonstrated and thoroughly tested without connecting to any
 * real university CBT platform.
 *
 * Fault-injection hooks exist strictly as programmatic configuration for automated
 * tests and developer QA—never exposed as controls in the Candidate Station UI.
 */

export interface MockCbtFaultConfig {
  /** Simulates network/server outage before or during authentication & course loading. */
  serverUnavailableBeforeAuth?: boolean;
  /** Forces authentication to reject even valid demo credentials. */
  forceAuthFailure?: boolean;
  /** Additional course IDs to mark unavailable on eligibility checks. */
  unavailableCourseIds?: string[];
  /** Artificial latency (ms) applied to mock calls (default 60ms in browser, 0ms in tests). */
  baseDelayMs?: number;
  /** Extra artificial delay (ms) specifically on `getQuestion`. */
  questionFetchDelayMs?: number;
  /** Number of upcoming `getQuestion` calls that fail with CONNECTION_ERROR. */
  failNextQuestionFetchCount?: number;
  /** Number of upcoming `submitAnswer` calls that fail BEFORE the mock server records the answer. */
  failNextAnswerSubmitCount?: number;
  /**
   * Number of upcoming `submitAnswer` calls where the mock server DOES record the answer
   * authoritatively, but the acknowledgement response is lost (throws ACK_UNCERTAIN).
   */
  dropNextAnswerAckCount?: number;
  /** Number of upcoming `submitExamination` calls that fail BEFORE marking submitted. */
  failNextFinalSubmitCount?: number;
  /**
   * Number of upcoming `submitExamination` calls where the mock server DOES submit the attempt,
   * but the acknowledgement is lost (throws ACK_UNCERTAIN).
   */
  dropNextFinalSubmitAckCount?: number;
  /** Number of upcoming `getAttemptState` calls that fail with CONNECTION_ERROR. */
  failNextStateCheckCount?: number;
  /** Override examination duration in minutes (default 30). */
  durationMinutes?: number;
  /** Override authoritative CBT rules for testing restricted navigation / answer locking. */
  rulesOverride?: Partial<CbtExamRules>;
  /** Custom clock function for deterministic timing tests. */
  nowMs?: () => number;
}

interface InternalMockSession {
  token: string;
  candidateRef: string;
  displayName: string;
  eligibleCourseIds: string[];
}

interface InternalMockAttempt {
  attemptId: string;
  examId: string;
  courseId: string;
  courseCode: string;
  examTitle: string;
  sessionToken: string;
  startedAtMs: number;
  durationSeconds: number;
  status: CbtAttemptStatus;
  rules: CbtExamRules;
  questions: CbtQuestion[];
  recordedAnswers: Record<string, CbtRecordedAnswer>;
  processedAnswerKeys: Map<string, CbtSubmitAnswerResponse>;
  processedSubmitKey: string | null;
  confirmationRef?: string;
  submittedAtIso?: string;
}

const DEFAULT_EXAM_RULES: CbtExamRules = {
  deliveryMode: 'single',
  allowBackwardNavigation: true,
  allowAnswerChange: true,
  allowReviewStage: true,
  requireDoubleEnterSubmit: true,
};

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class MockCbtConnector implements ICbtConnector {
  readonly isSimulated = true;
  readonly environmentLabel = DEMO_ENVIRONMENT_LABEL;

  private config: MockCbtFaultConfig;
  private sessions = new Map<string, InternalMockSession>();
  private attempts = new Map<string, InternalMockAttempt>();
  private attemptByCandidateCourse = new Map<string, string>();
  private tokenCounter = 0;
  private attemptCounter = 0;

  constructor(config: MockCbtFaultConfig = {}) {
    this.config = { ...config };
  }

  /** Programmatic test helper to adjust fault injection mid-session. */
  updateFaultConfig(partial: Partial<MockCbtFaultConfig>): void {
    this.config = { ...this.config, ...partial };
  }

  /** Programmatic test helper to read current authoritative mock server answer state. */
  inspectAuthoritativeAnswers(attemptId: string): Record<string, CbtRecordedAnswer> {
    const attempt = this.attempts.get(attemptId);
    if (!attempt) return {};
    return { ...attempt.recordedAnswers };
  }

  private nowMs(): number {
    return this.config.nowMs ? this.config.nowMs() : Date.now();
  }

  private baseDelay(): number {
    return this.config.baseDelayMs ?? 45;
  }

  private computeTiming(attempt: InternalMockAttempt): CbtTimingState {
    const now = this.nowMs();
    const expiresAtMs = attempt.startedAtMs + attempt.durationSeconds * 1000;
    const remainingSeconds = Math.max(0, Math.ceil((expiresAtMs - now) / 1000));
    const isExpired = remainingSeconds <= 0;

    if (isExpired && attempt.status === 'in_progress') {
      attempt.status = 'expired';
    }

    return {
      serverNowIso: new Date(now).toISOString(),
      startedAtIso: new Date(attempt.startedAtMs).toISOString(),
      expiresAtIso: new Date(expiresAtMs).toISOString(),
      durationSeconds: attempt.durationSeconds,
      remainingSeconds,
      isExpired,
    };
  }

  private requireSession(sessionToken: string): InternalMockSession {
    const session = this.sessions.get(sessionToken);
    if (!session) {
      throw new CbtConnectorError('UNAUTHORIZED', 'Session is invalid or has expired.');
    }
    return session;
  }

  private requireAttempt(sessionToken: string, attemptId: string): InternalMockAttempt {
    this.requireSession(sessionToken);
    const attempt = this.attempts.get(attemptId);
    if (!attempt || attempt.sessionToken !== sessionToken) {
      throw new CbtConnectorError('NOT_FOUND', 'Examination attempt was not found.');
    }
    return attempt;
  }

  async getAvailableCourses(): Promise<CbtCourse[]> {
    await delay(this.baseDelay());

    if (this.config.serverUnavailableBeforeAuth) {
      throw new CbtConnectorError(
        'CONNECTION_ERROR',
        'We cannot connect to the examination system. Your examination has not started.'
      );
    }

    const extraUnavailable = new Set(this.config.unavailableCourseIds ?? []);
    return DEMO_COURSES.map((course) => ({
      ...course,
      available: course.available && !extraUnavailable.has(course.courseId),
    }));
  }

  async authenticateCandidate(credentials: CbtCredentials): Promise<CbtAuthResult> {
    await delay(this.baseDelay());

    if (this.config.serverUnavailableBeforeAuth) {
      return {
        status: 'connection_error',
        message: 'We cannot connect to the examination system. Your examination has not started.',
      };
    }

    const normalizedMatric = credentials.matricNumber.trim().toUpperCase();
    const password = credentials.password;

    if (
      this.config.forceAuthFailure ||
      normalizedMatric !== DEMO_CANDIDATE_ACCOUNT.matricNumber.toUpperCase() ||
      password !== DEMO_CANDIDATE_ACCOUNT.password
    ) {
      return {
        status: 'invalid_credentials',
        message: 'Authentication unsuccessful. Please check your matriculation number and password.',
      };
    }

    this.tokenCounter += 1;
    const sessionToken = `mock-sess-${this.tokenCounter}-${this.nowMs()}`;
    this.sessions.set(sessionToken, {
      token: sessionToken,
      candidateRef: DEMO_CANDIDATE_ACCOUNT.candidateRef,
      displayName: DEMO_CANDIDATE_ACCOUNT.displayName,
      eligibleCourseIds: [...DEMO_CANDIDATE_ACCOUNT.eligibleCourseIds],
    });

    return {
      status: 'authenticated',
      sessionToken,
      candidateRef: DEMO_CANDIDATE_ACCOUNT.candidateRef,
      candidateDisplayName: DEMO_CANDIDATE_ACCOUNT.displayName,
      message: 'Authentication successful.',
    };
  }

  async verifyEligibility(sessionToken: string, courseId: string): Promise<CbtEligibilityResult> {
    await delay(this.baseDelay());

    if (this.config.serverUnavailableBeforeAuth) {
      return {
        status: 'connection_error',
        courseId,
        courseCode: '',
        message: 'We cannot connect to the examination system. Your examination has not started.',
      };
    }

    const session = this.requireSession(sessionToken);
    const course = DEMO_COURSES.find((c) => c.courseId === courseId);
    if (!course) {
      return {
        status: 'exam_unavailable',
        courseId,
        courseCode: '',
        message: 'This examination is not currently available.',
      };
    }

    const extraUnavailable = new Set(this.config.unavailableCourseIds ?? []);
    if (!course.available || extraUnavailable.has(course.courseId)) {
      return {
        status: 'exam_unavailable',
        courseId: course.courseId,
        courseCode: course.courseCode,
        message: 'This examination is not currently available.',
      };
    }

    if (!session.eligibleCourseIds.includes(course.courseId)) {
      return {
        status: 'ineligible',
        courseId: course.courseId,
        courseCode: course.courseCode,
        message:
          'You are not eligible to take this examination. Please contact the examination officer.',
      };
    }

    const existingAttemptId = this.attemptByCandidateCourse.get(
      `${session.candidateRef}:${course.courseId}`
    );

    return {
      status: 'eligible',
      courseId: course.courseId,
      courseCode: course.courseCode,
      existingAttemptId,
      message: `Authentication successful. You are eligible for the ${course.courseCode} examination.`,
    };
  }

  async createOrResumeAttempt(
    sessionToken: string,
    courseId: string
  ): Promise<CbtAttemptMetadata> {
    await delay(this.baseDelay());

    if (this.config.serverUnavailableBeforeAuth) {
      throw new CbtConnectorError(
        'CONNECTION_ERROR',
        'We cannot connect to the examination system. Your examination has not started.'
      );
    }

    const session = this.requireSession(sessionToken);
    const eligibility = await this.verifyEligibility(sessionToken, courseId);
    if (eligibility.status !== 'eligible') {
      throw new CbtConnectorError('RULE_VIOLATION', eligibility.message);
    }

    const course = DEMO_COURSES.find((c) => c.courseId === courseId)!;
    const key = `${session.candidateRef}:${course.courseId}`;
    const existingId = this.attemptByCandidateCourse.get(key);

    if (existingId) {
      const existing = this.attempts.get(existingId);
      if (existing) {
        existing.sessionToken = sessionToken;
        const timing = this.computeTiming(existing);
        return {
          attemptId: existing.attemptId,
          examId: existing.examId,
          courseId: existing.courseId,
          courseCode: existing.courseCode,
          examTitle: existing.examTitle,
          totalQuestions: existing.questions.length,
          durationMinutes: Math.round(existing.durationSeconds / 60),
          instructions:
            'Press an option key once to preview it, then press the same key again to record your answer.',
          rules: { ...existing.rules },
          timing,
          status: existing.status,
          recordedAnswers: { ...existing.recordedAnswers },
        };
      }
    }

    this.attemptCounter += 1;
    const durationMinutes = this.config.durationMinutes ?? 30;
    const attemptId = `mock-att-${this.attemptCounter}-${this.nowMs()}`;
    const attempt: InternalMockAttempt = {
      attemptId,
      examId: `mock-exam-${course.courseCode.toLowerCase()}`,
      courseId: course.courseId,
      courseCode: course.courseCode,
      examTitle: `${course.courseCode} — ${course.title}`,
      sessionToken,
      startedAtMs: this.nowMs(),
      durationSeconds: durationMinutes * 60,
      status: 'in_progress',
      rules: {
        ...DEFAULT_EXAM_RULES,
        ...(this.config.rulesOverride ?? {}),
      },
      questions: DEMO_BCH101_QUESTIONS.map((q) => ({
        ...q,
        options: q.options.map((o) => ({ ...o })),
      })),
      recordedAnswers: {},
      processedAnswerKeys: new Map(),
      processedSubmitKey: null,
    };

    this.attempts.set(attemptId, attempt);
    this.attemptByCandidateCourse.set(key, attemptId);

    const timing = this.computeTiming(attempt);
    return {
      attemptId: attempt.attemptId,
      examId: attempt.examId,
      courseId: attempt.courseId,
      courseCode: attempt.courseCode,
      examTitle: attempt.examTitle,
      totalQuestions: attempt.questions.length,
      durationMinutes,
      instructions:
        'Press an option key once to preview it, then press the same key again to record your answer.',
      rules: { ...attempt.rules },
      timing,
      status: attempt.status,
      recordedAnswers: {},
    };
  }

  async getQuestion(
    sessionToken: string,
    attemptId: string,
    questionIndex: number
  ): Promise<CbtQuestion> {
    await delay(this.baseDelay() + (this.config.questionFetchDelayMs ?? 0));

    if ((this.config.failNextQuestionFetchCount ?? 0) > 0) {
      this.config.failNextQuestionFetchCount = (this.config.failNextQuestionFetchCount ?? 1) - 1;
      throw new CbtConnectorError(
        'CONNECTION_ERROR',
        'Unable to retrieve question from the examination system.'
      );
    }

    const attempt = this.requireAttempt(sessionToken, attemptId);
    const question = attempt.questions[questionIndex];
    if (!question) {
      throw new CbtConnectorError('NOT_FOUND', `Question ${questionIndex + 1} does not exist.`);
    }

    // Return a clean clone (guaranteed zero answer keys or scores)
    return {
      ...question,
      options: question.options.map((o) => ({ ...o })),
    };
  }

  async getAttemptState(sessionToken: string, attemptId: string): Promise<CbtAttemptState> {
    await delay(this.baseDelay());

    if ((this.config.failNextStateCheckCount ?? 0) > 0) {
      this.config.failNextStateCheckCount = (this.config.failNextStateCheckCount ?? 1) - 1;
      throw new CbtConnectorError(
        'CONNECTION_ERROR',
        'Unable to check examination state on the server.'
      );
    }

    const attempt = this.requireAttempt(sessionToken, attemptId);
    const timing = this.computeTiming(attempt);

    return {
      attemptId: attempt.attemptId,
      status: attempt.status,
      recordedAnswers: { ...attempt.recordedAnswers },
      timing,
      confirmationRef: attempt.confirmationRef,
      submittedAtIso: attempt.submittedAtIso,
    };
  }

  async submitAnswer(
    sessionToken: string,
    request: CbtSubmitAnswerRequest
  ): Promise<CbtSubmitAnswerResponse> {
    await delay(this.baseDelay());

    if ((this.config.failNextAnswerSubmitCount ?? 0) > 0) {
      this.config.failNextAnswerSubmitCount = (this.config.failNextAnswerSubmitCount ?? 1) - 1;
      throw new CbtConnectorError(
        'CONNECTION_ERROR',
        'Connection lost before the examination server received your answer.'
      );
    }

    const attempt = this.requireAttempt(sessionToken, request.attemptId);
    const timing = this.computeTiming(attempt);

    if (attempt.status === 'submitted' || timing.isExpired) {
      throw new CbtConnectorError(
        'ATTEMPT_CLOSED',
        'This examination is already closed and cannot accept new answers.'
      );
    }

    // Idempotent replay check: return exact prior response without duplicating state mutations
    const prior = attempt.processedAnswerKeys.get(request.idempotencyKey);
    if (prior) {
      return { ...prior, timing };
    }

    const question = attempt.questions.find((q) => q.questionId === request.questionId);
    if (!question) {
      throw new CbtConnectorError('NOT_FOUND', 'Question not found in this attempt.');
    }

    const option = question.options.find(
      (o) => o.optionId === request.optionId && o.label === request.optionLabel
    );
    if (!option) {
      throw new CbtConnectorError('RULE_VIOLATION', 'Selected option is not valid for this question.');
    }

    const existingAnswer = attempt.recordedAnswers[question.questionId];
    if (
      existingAnswer &&
      existingAnswer.optionId !== option.optionId &&
      !attempt.rules.allowAnswerChange
    ) {
      throw new CbtConnectorError(
        'RULE_VIOLATION',
        'Changing a recorded answer is not allowed in this examination.'
      );
    }

    const recordedAtIso = new Date(this.nowMs()).toISOString();
    attempt.recordedAnswers[question.questionId] = {
      questionId: question.questionId,
      optionId: option.optionId,
      optionLabel: option.label,
      recordedAtIso,
    };

    const response: CbtSubmitAnswerResponse = {
      acknowledged: true,
      attemptId: attempt.attemptId,
      questionId: question.questionId,
      optionId: option.optionId,
      optionLabel: option.label,
      recordedAtIso,
      timing: this.computeTiming(attempt),
    };
    attempt.processedAnswerKeys.set(request.idempotencyKey, response);

    // Simulate lost acknowledgement AFTER authoritative server recording
    if ((this.config.dropNextAnswerAckCount ?? 0) > 0) {
      this.config.dropNextAnswerAckCount = (this.config.dropNextAnswerAckCount ?? 1) - 1;
      throw new CbtConnectorError(
        'ACK_UNCERTAIN',
        'The response from the examination server was lost.'
      );
    }

    return response;
  }

  async submitExamination(
    sessionToken: string,
    attemptId: string,
    idempotencyKey: string
  ): Promise<CbtSubmitExamResponse> {
    await delay(this.baseDelay());

    if ((this.config.failNextFinalSubmitCount ?? 0) > 0) {
      this.config.failNextFinalSubmitCount = (this.config.failNextFinalSubmitCount ?? 1) - 1;
      throw new CbtConnectorError(
        'CONNECTION_ERROR',
        'Connection lost before examination submission could be confirmed.'
      );
    }

    const attempt = this.requireAttempt(sessionToken, attemptId);

    if (attempt.status === 'submitted' && attempt.confirmationRef && attempt.submittedAtIso) {
      return {
        submitted: true,
        attemptId: attempt.attemptId,
        submittedAtIso: attempt.submittedAtIso,
        confirmationRef: attempt.confirmationRef,
      };
    }

    const submittedAtIso = new Date(this.nowMs()).toISOString();
    const confirmationRef = `DEMO-${attempt.courseCode}-${String(this.attemptCounter).padStart(4, '0')}`;
    attempt.status = 'submitted';
    attempt.submittedAtIso = submittedAtIso;
    attempt.confirmationRef = confirmationRef;
    attempt.processedSubmitKey = idempotencyKey;

    if ((this.config.dropNextFinalSubmitAckCount ?? 0) > 0) {
      this.config.dropNextFinalSubmitAckCount =
        (this.config.dropNextFinalSubmitAckCount ?? 1) - 1;
      throw new CbtConnectorError(
        'ACK_UNCERTAIN',
        'Submission acknowledgement was lost before reaching the station.'
      );
    }

    return {
      submitted: true,
      attemptId: attempt.attemptId,
      submittedAtIso,
      confirmationRef,
    };
  }
}

export const defaultMockCbtConnector = new MockCbtConnector({ baseDelayMs: 60 });
