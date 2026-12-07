import { describe, expect, it } from 'vitest';
import { MockCbtConnector } from './mockCbtConnector';
import {
  DEMO_BCH101_QUESTIONS,
  DEMO_CANDIDATE_ACCOUNT,
  DEMO_ENVIRONMENT_LABEL,
} from './mockCbtData';
import { CbtConnectorError } from './types';

describe('MockCbtConnector (Stage 1 Simulated CBT)', () => {
  it('exposes explicit simulation metadata and 4 demo courses', async () => {
    const connector = new MockCbtConnector({ baseDelayMs: 0 });
    expect(connector.isSimulated).toBe(true);
    expect(connector.environmentLabel).toBe(DEMO_ENVIRONMENT_LABEL);

    const courses = await connector.getAvailableCourses();
    expect(courses.map((c) => c.courseCode)).toEqual(['CSC003', 'ENG001', 'BUS004', 'BCH101']);
    expect(courses.find((c) => c.courseCode === 'BUS004')?.available).toBe(false);
  });

  it('authenticates valid demo credentials and rejects invalid credentials', async () => {
    const connector = new MockCbtConnector({ baseDelayMs: 0 });

    const invalid = await connector.authenticateCandidate({
      matricNumber: DEMO_CANDIDATE_ACCOUNT.matricNumber,
      password: 'wrong-password',
    });
    expect(invalid.status).toBe('invalid_credentials');
    expect(invalid.sessionToken).toBeUndefined();

    const valid = await connector.authenticateCandidate({
      matricNumber: DEMO_CANDIDATE_ACCOUNT.matricNumber,
      password: DEMO_CANDIDATE_ACCOUNT.password,
    });
    expect(valid.status).toBe('authenticated');
    expect(valid.sessionToken).toBeTruthy();
  });

  it('distinguishes eligible, ineligible, and unavailable courses', async () => {
    const connector = new MockCbtConnector({ baseDelayMs: 0 });
    const auth = await connector.authenticateCandidate({
      matricNumber: DEMO_CANDIDATE_ACCOUNT.matricNumber,
      password: DEMO_CANDIDATE_ACCOUNT.password,
    });
    const token = auth.sessionToken!;

    const eligible = await connector.verifyEligibility(token, 'course-bch101');
    expect(eligible.status).toBe('eligible');

    const ineligible = await connector.verifyEligibility(token, 'course-csc003');
    expect(ineligible.status).toBe('ineligible');

    const unavailable = await connector.verifyEligibility(token, 'course-bus004');
    expect(unavailable.status).toBe('exam_unavailable');
  });

  it('handles server unavailability before authentication', async () => {
    const connector = new MockCbtConnector({
      baseDelayMs: 0,
      serverUnavailableBeforeAuth: true,
    });

    await expect(connector.getAvailableCourses()).rejects.toThrow(CbtConnectorError);

    const auth = await connector.authenticateCandidate({
      matricNumber: DEMO_CANDIDATE_ACCOUNT.matricNumber,
      password: DEMO_CANDIDATE_ACCOUNT.password,
    });
    expect(auth.status).toBe('connection_error');
  });

  it('delivers 10 candidate questions with zero answer keys, marking schemes, or scores', async () => {
    const connector = new MockCbtConnector({ baseDelayMs: 0 });
    const auth = await connector.authenticateCandidate({
      matricNumber: DEMO_CANDIDATE_ACCOUNT.matricNumber,
      password: DEMO_CANDIDATE_ACCOUNT.password,
    });
    const token = auth.sessionToken!;
    const attempt = await connector.createOrResumeAttempt(token, 'course-bch101');

    expect(attempt.totalQuestions).toBe(DEMO_BCH101_QUESTIONS.length);
    expect(attempt.totalQuestions).toBe(10);

    for (let i = 0; i < attempt.totalQuestions; i += 1) {
      const q = await connector.getQuestion(token, attempt.attemptId, i);
      const rawJson = JSON.stringify(q);
      expect(rawJson).not.toMatch(/"correct"|"answerKey"|"score"|"marks"/i);
    }

    const q3 = await connector.getQuestion(token, attempt.attemptId, 2);
    expect(q3.type).toBe('truefalse');
    expect(q3.options.map((o) => o.label)).toEqual(['A', 'B']);

    const q5 = await connector.getQuestion(token, attempt.attemptId, 4);
    expect(q5.options.map((o) => o.label)).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('supports idempotent answer submission and enforces allowAnswerChange=false', async () => {
    const connector = new MockCbtConnector({
      baseDelayMs: 0,
      rulesOverride: { allowAnswerChange: false },
    });
    const auth = await connector.authenticateCandidate({
      matricNumber: DEMO_CANDIDATE_ACCOUNT.matricNumber,
      password: DEMO_CANDIDATE_ACCOUNT.password,
    });
    const token = auth.sessionToken!;
    const attempt = await connector.createOrResumeAttempt(token, 'course-bch101');
    const q1 = await connector.getQuestion(token, attempt.attemptId, 0);

    const first = await connector.submitAnswer(token, {
      attemptId: attempt.attemptId,
      questionId: q1.questionId,
      optionId: q1.options[1].optionId,
      optionLabel: 'B',
      idempotencyKey: 'key-q1-b',
    });
    expect(first.acknowledged).toBe(true);

    // Same idempotency key replays cleanly
    const replay = await connector.submitAnswer(token, {
      attemptId: attempt.attemptId,
      questionId: q1.questionId,
      optionId: q1.options[1].optionId,
      optionLabel: 'B',
      idempotencyKey: 'key-q1-b',
    });
    expect(replay.recordedAtIso).toBe(first.recordedAtIso);

    // Attempting to change answer when locked throws RULE_VIOLATION
    await expect(
      connector.submitAnswer(token, {
        attemptId: attempt.attemptId,
        questionId: q1.questionId,
        optionId: q1.options[0].optionId,
        optionLabel: 'A',
        idempotencyKey: 'key-q1-a',
      })
    ).rejects.toMatchObject({ code: 'RULE_VIOLATION' });
  });

  it('simulates lost answer ACK after server recording and reconciles via getAttemptState', async () => {
    const connector = new MockCbtConnector({
      baseDelayMs: 0,
      dropNextAnswerAckCount: 1,
    });
    const auth = await connector.authenticateCandidate({
      matricNumber: DEMO_CANDIDATE_ACCOUNT.matricNumber,
      password: DEMO_CANDIDATE_ACCOUNT.password,
    });
    const token = auth.sessionToken!;
    const attempt = await connector.createOrResumeAttempt(token, 'course-bch101');
    const q1 = await connector.getQuestion(token, attempt.attemptId, 0);

    await expect(
      connector.submitAnswer(token, {
        attemptId: attempt.attemptId,
        questionId: q1.questionId,
        optionId: q1.options[1].optionId,
        optionLabel: 'B',
        idempotencyKey: 'key-drop-ack',
      })
    ).rejects.toMatchObject({ code: 'ACK_UNCERTAIN' });

    const state = await connector.getAttemptState(token, attempt.attemptId);
    expect(state.recordedAnswers[q1.questionId]?.optionLabel).toBe('B');
  });

  it('handles failed and lost-ACK final submission and authoritative expiration', async () => {
    let now = 1_700_000_000_000;
    const connector = new MockCbtConnector({
      baseDelayMs: 0,
      durationMinutes: 10,
      failNextFinalSubmitCount: 1,
      dropNextFinalSubmitAckCount: 1,
      nowMs: () => now,
    });
    const auth = await connector.authenticateCandidate({
      matricNumber: DEMO_CANDIDATE_ACCOUNT.matricNumber,
      password: DEMO_CANDIDATE_ACCOUNT.password,
    });
    const token = auth.sessionToken!;
    const attempt = await connector.createOrResumeAttempt(token, 'course-bch101');

    // First submit fails before server marks submitted
    await expect(
      connector.submitExamination(token, attempt.attemptId, 'sub-1')
    ).rejects.toMatchObject({ code: 'CONNECTION_ERROR' });
    const midState = await connector.getAttemptState(token, attempt.attemptId);
    expect(midState.status).toBe('in_progress');

    // Second submit succeeds server-side but drops ACK
    await expect(
      connector.submitExamination(token, attempt.attemptId, 'sub-1')
    ).rejects.toMatchObject({ code: 'ACK_UNCERTAIN' });

    // Authoritative reconciliation proves attempt was submitted
    const finalState = await connector.getAttemptState(token, attempt.attemptId);
    expect(finalState.status).toBe('submitted');
    expect(finalState.confirmationRef).toMatch(/^DEMO-BCH101-/);

    // Verify clock expiration on a fresh connector
    now += 15 * 60 * 1000;
    const expiredConnector = new MockCbtConnector({
      baseDelayMs: 0,
      durationMinutes: 5,
      nowMs: () => now,
    });
    const auth2 = await expiredConnector.authenticateCandidate({
      matricNumber: DEMO_CANDIDATE_ACCOUNT.matricNumber,
      password: DEMO_CANDIDATE_ACCOUNT.password,
    });
    const attempt2 = await expiredConnector.createOrResumeAttempt(
      auth2.sessionToken!,
      'course-bch101'
    );
    now += 6 * 60 * 1000;
    const expiredState = await expiredConnector.getAttemptState(
      auth2.sessionToken!,
      attempt2.attemptId
    );
    expect(expiredState.timing.isExpired).toBe(true);
    expect(expiredState.status).toBe('expired');
  });
});
