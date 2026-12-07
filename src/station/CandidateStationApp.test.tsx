import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { speechEngine } from '../audio/speechEngine';
import { MockCbtConnector } from '../cbt/mockCbtConnector';
import {
  DEMO_BCH101_QUESTIONS,
  DEMO_CANDIDATE_ACCOUNT,
  DEMO_ENVIRONMENT_LABEL,
} from '../cbt/mockCbtData';
import { CandidateStationApp } from './CandidateStationApp';
import { StationEventLogger } from './stationLogger';

class FakeUtterance {
  text: string;
  lang = 'en-NG';
  rate = 1;
  pitch = 1;
  volume = 1;
  voice: SpeechSynthesisVoice | null = null;
  onend: (() => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

describe('CandidateStationApp — Stage 1 Full Journey, Isolation & Fault Recovery', () => {
  let spokenTexts: string[] = [];

  beforeEach(() => {
    spokenTexts = [];
    localStorage.clear();
    sessionStorage.clear();

    const fakeSpeechSynthesis = {
      paused: false,
      speaking: false,
      pending: false,
      getVoices: vi.fn(() => [
        {
          voiceURI: 'en-NG-local',
          name: 'Nigerian English',
          lang: 'en-NG',
          localService: true,
          default: true,
        } as SpeechSynthesisVoice,
      ]),
      cancel: vi.fn(),
      resume: vi.fn(),
      pause: vi.fn(),
      speak: vi.fn((utterance: FakeUtterance) => {
        spokenTexts.push(utterance.text);
        queueMicrotask(() => {
          utterance.onend?.();
        });
      }),
    };

    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      writable: true,
      value: fakeSpeechSynthesis,
    });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      writable: true,
      value: FakeUtterance,
    });

    // Lightweight Web Audio mock so tones never throw or stall in jsdom
    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator = vi.fn(() => ({
        type: 'sine',
        frequency: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      }));
      createGain = vi.fn(() => ({
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      }));
    }

    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: FakeAudioContext,
    });
  });

  afterEach(() => {
    speechEngine.stop();
  });

  /** Helper: completes Welcome -> Course Select (by index) -> Matric -> Password -> Ready -> Begin */
  async function enterBch101Exam(
    connector: MockCbtConnector,
    options?: { logger?: StationEventLogger; leftHandMode?: boolean }
  ) {
    const logger = options?.logger ?? new StationEventLogger();
    render(
      <CandidateStationApp
        connector={connector}
        logger={logger}
        initialLeftHandMode={options?.leftHandMode ?? false}
      />
    );

    // 1. Welcome -> Enter
    expect(screen.getByText('VOICEEXAM NG')).toBeInTheDocument();
    expect(screen.getByTestId('environment-label')).toHaveTextContent(DEMO_ENVIRONMENT_LABEL);
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });

    // 2. Course select loads 4 courses; move 3 times with L to focus BCH101
    await screen.findByText('BCH101');
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l' }); // ENG001
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l' }); // BUS004
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l' }); // BCH101
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' }); // preview
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' }); // confirm

    // 3. Matriculation input
    const matricInput = await screen.findByLabelText(/matriculation number/i, { selector: 'input' });
    fireEvent.change(matricInput, { target: { value: DEMO_CANDIDATE_ACCOUNT.matricNumber } });
    fireEvent.submit(matricInput.closest('form')!);

    // 4. Password input
    const passwordInput = await screen.findByLabelText(/examination portal password/i);
    fireEvent.change(passwordInput, { target: { value: DEMO_CANDIDATE_ACCOUNT.password } });
    fireEvent.submit(passwordInput.closest('form')!);

    // 5. Ready screen -> Enter to begin
    await screen.findByText(/BCH101 Examination Ready/i);
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });

    // Wait for Question 1 to load
    await waitFor(() => {
      expect(screen.getByTestId('question-position')).toHaveTextContent('1 / 10');
      expect(screen.getByTestId('exam-sync-notice')).toHaveTextContent('Connected');
    });

    return { logger };
  }

  it('opens directly into Candidate Station with zero Studio or administration links', () => {
    const connector = new MockCbtConnector({ baseDelayMs: 0 });
    render(<CandidateStationApp connector={connector} />);

    expect(screen.getByText('VOICEEXAM NG')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'START' })).toBeInTheDocument();
    expect(screen.getByTestId('environment-label')).toHaveTextContent(DEMO_ENVIRONMENT_LABEL);

    const bodyText = document.body.textContent ?? '';
    expect(bodyText).not.toMatch(/Exam Studio|Question Import|User Management|Package Export|Results Management/i);
    expect(document.querySelector('a[href*="studio"]')).toBeNull();
  });

  it('enforces full keyboard isolation in credential inputs and keeps passwords silent and masked', async () => {
    const connector = new MockCbtConnector({ baseDelayMs: 0 });
    render(<CandidateStationApp connector={connector} />);

    // Start -> Course Select -> select CSC003 -> Matric
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    await screen.findByText('CSC003');
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });

    const matricInput = (await screen.findByLabelText(/matriculation number/i, { selector: 'input' })) as HTMLInputElement;
    // Type home-row keys (a, s, d, f, j, k, l) into matric input — must behave as normal text
    fireEvent.keyDown(matricInput, { code: 'KeyA', key: 'a' });
    fireEvent.keyDown(matricInput, { code: 'KeyL', key: 'l' });
    fireEvent.change(matricInput, { target: { value: 'asdfjkl/2026' } });
    expect(matricInput.value).toBe('asdfjkl/2026');
    // Still on matric screen (not hijacked by navigation shortcuts)
    expect(screen.getByRole('heading', { name: /Enter Matriculation Number/i })).toBeInTheDocument();

    // Test F2 read-back
    spokenTexts = [];
    fireEvent.keyDown(matricInput, { code: 'F2', key: 'F2' });
    await waitFor(() => {
      expect(spokenTexts.some((t) => t.includes('Matriculation number entered'))).toBe(true);
    });

    // Continue to Password
    fireEvent.submit(matricInput.closest('form')!);
    const passwordInput = (await screen.findByLabelText(
      /examination portal password/i
    )) as HTMLInputElement;
    expect(passwordInput.type).toBe('password');

    spokenTexts = [];
    fireEvent.keyDown(passwordInput, { code: 'KeyA', key: 'a' });
    fireEvent.change(passwordInput, { target: { value: 'asdfjklSecret99!' } });
    expect(passwordInput.value).toBe('asdfjklSecret99!');

    // Request character count with F1 — announces count only, NEVER characters
    fireEvent.keyDown(passwordInput, { code: 'F1', key: 'F1' });
    await waitFor(() => {
      expect(spokenTexts.some((t) => t.includes('16 characters entered.'))).toBe(true);
    });
    expect(spokenTexts.join(' ')).not.toContain('asdfjklSecret99!');
    expect(spokenTexts.join(' ')).not.toContain('Secret');
  });

  it('handles invalid credentials, ineligible course, unavailable course, and connection error before auth', async () => {
    // 1. Connection failure before auth
    const offlineConnector = new MockCbtConnector({
      baseDelayMs: 0,
      serverUnavailableBeforeAuth: true,
    });
    const { unmount: unmountOffline } = render(<CandidateStationApp connector={offlineConnector} />);
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    const alertBanner = await screen.findByRole('alert');
    expect(alertBanner).toHaveTextContent(/We cannot connect to the examination system/i);
    unmountOffline();

    // 2. Invalid credentials
    const connector = new MockCbtConnector({ baseDelayMs: 0 });
    render(<CandidateStationApp connector={connector} />);
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    await screen.findByText('CSC003');
    // Select CSC003
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    const matric = await screen.findByLabelText(/matriculation number/i, { selector: 'input' });
    fireEvent.change(matric, { target: { value: DEMO_CANDIDATE_ACCOUNT.matricNumber } });
    fireEvent.submit(matric.closest('form')!);
    const pw = await screen.findByLabelText(/examination portal password/i);
    fireEvent.change(pw, { target: { value: 'WrongPassword!' } });
    fireEvent.submit(pw.closest('form')!);

    await screen.findByRole('heading', { name: /Authentication Unsuccessful/i });
    expect(
      spokenTexts.some((t) =>
        t.includes('Authentication unsuccessful. Please check your matriculation number and password.')
      )
    ).toBe(true);

    // Retry with valid credentials on CSC003 -> Ineligible
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    const matricRetry = await screen.findByLabelText(/matriculation number/i, { selector: 'input' });
    fireEvent.submit(matricRetry.closest('form')!);
    const pwRetry = await screen.findByLabelText(/examination portal password/i);
    fireEvent.change(pwRetry, { target: { value: DEMO_CANDIDATE_ACCOUNT.password } });
    fireEvent.submit(pwRetry.closest('form')!);

    await screen.findByRole('heading', { name: /Not Eligible for Examination/i });
    expect(
      spokenTexts.some((t) =>
        t.includes('You are not eligible to take this examination. Please contact the examination officer.')
      )
    ).toBe(true);

    // Choose another course -> BUS004 (unavailable)
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    await screen.findByText('BUS004');
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l' }); // ENG001
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l' }); // BUS004
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    const matricBus = await screen.findByLabelText(/matriculation number/i, { selector: 'input' });
    fireEvent.submit(matricBus.closest('form')!);
    const pwBus = await screen.findByLabelText(/examination portal password/i);
    fireEvent.change(pwBus, { target: { value: DEMO_CANDIDATE_ACCOUNT.password } });
    fireEvent.submit(pwBus.closest('form')!);

    await screen.findByRole('heading', { name: /Examination Unavailable/i });
    expect(
      spokenTexts.some((t) => t.includes('This examination is not currently available.'))
    ).toBe(true);
  });

  it('completes full BCH101 exam: preview-then-confirm, answer change, True/False rules, Option E, double-Enter submit, and strict privacy', async () => {
    const connector = new MockCbtConnector({ baseDelayMs: 0 });
    const logger = new StationEventLogger();
    await enterBch101Exam(connector, { logger });

    // Privacy check: raw question & option text MUST NOT be displayed on screen
    const visibleText = document.body.textContent ?? '';
    expect(visibleText).not.toContain(DEMO_BCH101_QUESTIONS[0].text);
    expect(visibleText).not.toContain('Mitochondrion');
    expect(visibleText).not.toContain('oxidative phosphorylation');

    // Preview Option B (1st press does NOT record)
    fireEvent.keyDown(window, { code: 'KeyS', key: 's' });
    await waitFor(() => {
      expect(screen.getByTestId('preview-state')).toHaveTextContent('Option B');
    });
    expect(screen.getByTestId('recorded-answer')).toHaveTextContent('None');

    // Confirm Option B (2nd press records via connector ACK)
    spokenTexts = [];
    fireEvent.keyDown(window, { code: 'KeyS', key: 's' });
    await waitFor(() => {
      expect(screen.getByTestId('recorded-answer')).toHaveTextContent('Option B');
      expect(spokenTexts.some((t) => t.includes('Answer recorded.'))).toBe(true);
    });

    // Change Q1 answer to Option A
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    await waitFor(() => {
      expect(screen.getByTestId('recorded-answer')).toHaveTextContent('Option A');
    });

    // Navigate to Q3 (True/False)
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l' });
    await waitFor(() => expect(screen.getByTestId('question-position')).toHaveTextContent('2 / 10'));
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l' });
    await waitFor(() => expect(screen.getByTestId('question-position')).toHaveTextContent('3 / 10'));

    // Reject Option C on True/False
    spokenTexts = [];
    fireEvent.keyDown(window, { code: 'KeyD', key: 'd' });
    await waitFor(() => {
      expect(
        spokenTexts.some((t) => t.includes('Only Option A for True and Option B for False'))
      ).toBe(true);
    });
    expect(screen.getByTestId('recorded-answer')).toHaveTextContent('None');

    // Navigate to Q5 (5-option MCQ) and confirm Option E (`KeyG`)
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l' });
    await waitFor(() => expect(screen.getByTestId('question-position')).toHaveTextContent('4 / 10'));
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l' });
    await waitFor(() => expect(screen.getByTestId('question-position')).toHaveTextContent('5 / 10'));

    fireEvent.keyDown(window, { code: 'KeyG', key: 'g' });
    await waitFor(() => expect(screen.getByTestId('preview-state')).toHaveTextContent('Option E'));
    fireEvent.keyDown(window, { code: 'KeyG', key: 'g' });
    await waitFor(() => expect(screen.getByTestId('recorded-answer')).toHaveTextContent('Option E'));

    // Advance to Review stage (after Q10)
    for (let next = 6; next <= 10; next += 1) {
      fireEvent.keyDown(window, { code: 'KeyL', key: 'l' });
      await waitFor(() =>
        expect(screen.getByTestId('question-position')).toHaveTextContent(`${next} / 10`)
      );
    }
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l' });
    await waitFor(() => expect(screen.getByTestId('question-position')).toHaveTextContent('Review'));

    // Double-Enter final submission
    spokenTexts = [];
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    await waitFor(() => {
      expect(
        spokenTexts.some((t) =>
          t.includes('You are about to submit your examination. Press Enter again to confirm.')
        )
      ).toBe(true);
    });

    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    await screen.findByRole('heading', {
      name: /Your Examination Has Been Successfully Submitted/i,
    });
    await waitFor(() => {
      expect(
        spokenTexts.some((t) =>
          t.includes('Your examination has been successfully submitted. Thank you.')
        )
      ).toBe(true);
    });
    expect(screen.getByText(/DEMO-BCH101-/i)).toBeInTheDocument();

    // Strict security & privacy assertions
    const finalDom = document.body.textContent ?? '';
    expect(finalDom).not.toMatch(/Score:|Marks:|Correct Answer/i);
    expect(JSON.stringify(localStorage)).not.toContain(DEMO_CANDIDATE_ACCOUNT.password);
    expect(JSON.stringify(sessionStorage)).not.toContain(DEMO_CANDIDATE_ACCOUNT.password);
    expect(JSON.stringify(logger.getEntries())).not.toContain(DEMO_CANDIDATE_ACCOUNT.password);
    expect(spokenTexts.join(' ')).not.toContain(DEMO_CANDIDATE_ACCOUNT.password);
  });

  it('supports Left-Hand Mode and enforces restricted backward navigation', async () => {
    const connector = new MockCbtConnector({
      baseDelayMs: 0,
      rulesOverride: { allowBackwardNavigation: false },
    });
    await enterBch101Exam(connector, { leftHandMode: true });

    // In Left-Hand mode: KeyK = Option B, KeyS = Next, KeyF = Previous
    fireEvent.keyDown(window, { code: 'KeyK', key: 'k' });
    fireEvent.keyDown(window, { code: 'KeyK', key: 'k' });
    await waitFor(() => {
      expect(screen.getByTestId('recorded-answer')).toHaveTextContent('Option B');
    });

    fireEvent.keyDown(window, { code: 'KeyS', key: 's' });
    await waitFor(() => {
      expect(screen.getByTestId('question-position')).toHaveTextContent('2 / 10');
    });

    // Previous (KeyF in Left-Hand mode) must be blocked by CBT rule
    spokenTexts = [];
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    await waitFor(() => {
      expect(
        spokenTexts.some((t) =>
          t.includes('Previous question navigation is not allowed in this examination.')
        )
      ).toBe(true);
    });
    expect(screen.getByTestId('question-position')).toHaveTextContent('2 / 10');
  });

  it('recovers from question fetch failure, failed answer submit, lost answer ACK, and failed final submit', async () => {
    const connector = new MockCbtConnector({ baseDelayMs: 0 });
    await enterBch101Exam(connector);

    // 1. Answer submission failure (server did NOT record) -> must NOT announce "Answer recorded"
    connector.updateFaultConfig({ failNextAnswerSubmitCount: 1 });
    spokenTexts = [];
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' }); // preview A
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' }); // confirm A (fails)
    await waitFor(() => {
      expect(
        spokenTexts.some((t) => t.includes('Your answer has not been confirmed. Please try again.'))
      ).toBe(true);
    });
    expect(spokenTexts.some((t) => t.includes('Answer recorded.'))).toBe(false);
    expect(screen.getByTestId('recorded-answer')).toHaveTextContent('None');

    // 2. Lost answer ACK (server DID record) -> reconciles via getAttemptState and confirms!
    connector.updateFaultConfig({ dropNextAnswerAckCount: 1 });
    spokenTexts = [];
    fireEvent.keyDown(window, { code: 'KeyS', key: 's' }); // preview B
    fireEvent.keyDown(window, { code: 'KeyS', key: 's' }); // confirm B (ACK dropped)
    await waitFor(() => {
      expect(
        spokenTexts.some((t) =>
          t.includes('I could not confirm whether your answer was recorded. Checking the examination system.')
        )
      ).toBe(true);
      expect(spokenTexts.some((t) => t.includes('Your answer has been recorded.'))).toBe(true);
    });
    expect(screen.getByTestId('recorded-answer')).toHaveTextContent('Option B');

    // 3. Question fetch failure + retry via Repeat (KeyK)
    connector.updateFaultConfig({ failNextQuestionFetchCount: 1 });
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l' });
    await waitFor(() => {
      expect(screen.getByTestId('exam-sync-notice')).toHaveTextContent(
        /could not retrieve the next question/i
      );
    });
    fireEvent.keyDown(window, { code: 'KeyK', key: 'k' });
    await waitFor(() => {
      expect(screen.getByTestId('question-position')).toHaveTextContent('2 / 10');
      expect(screen.getByTestId('exam-sync-notice')).toHaveTextContent('Connected');
    });

    // 4. Failed final submission -> retains recoverable state, never claims success, retries cleanly
    connector.updateFaultConfig({ failNextFinalSubmitCount: 1 });
    spokenTexts = [];
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' }); // 1st Enter
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' }); // 2nd Enter (fails)
    await waitFor(() => {
      expect(
        spokenTexts.some((t) =>
          t.includes('Your examination has not been submitted yet. Press Enter to try submitting again.')
        )
      ).toBe(true);
    });
    expect(
      spokenTexts.some((t) => t.includes('Your examination has been successfully submitted'))
    ).toBe(false);

    // Retry submit via Enter -> succeeds!
    fireEvent.keyDown(window, { code: 'Enter', key: 'Enter' });
    await screen.findByRole('heading', {
      name: /Your Examination Has Been Successfully Submitted/i,
    });
  });
});
