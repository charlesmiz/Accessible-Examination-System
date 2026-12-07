import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCbtQuestionSegments,
  formatCourseCodeForSpeech,
  formatIdentifierForSpeech,
} from './questionAudioRenderer';
import { chunkTextForSpeech, speechEngine } from '../audio/speechEngine';
import { buildKeyMap, buildSpokenHelpGuide } from '../config/keyMap';
import { DEMO_BCH101_QUESTIONS } from '../cbt/mockCbtData';

describe('Shared Accessibility Layer', () => {
  const originalSpeechSynthesis = window.speechSynthesis;
  const originalUtterance = window.SpeechSynthesisUtterance;

  afterEach(() => {
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      writable: true,
      value: originalSpeechSynthesis,
    });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      writable: true,
      value: originalUtterance,
    });
    speechEngine.stop();
  });

  it('chunks long speech passages cleanly at sentence boundaries', () => {
    const longText =
      'Question one of ten. In cellular respiration, oxidative phosphorylation occurs across the inner mitochondrial membrane. ' +
      'Electrons pass through complexes one to four to establish an electrochemical proton gradient. ' +
      'Finally, adenosine triphosphate synthase harnesses proton flow to phosphorylate adenosine diphosphate into adenosine triphosphate.';

    const chunks = chunkTextForSpeech(longText, 140);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(140);
    }
    expect(chunks.join(' ')).toBe(longText);
  });

  it('formats course codes and matriculation identifiers unmistakably for TTS', () => {
    expect(formatCourseCodeForSpeech('BCH101')).toBe('B-C-H, one zero one');
    expect(formatCourseCodeForSpeech('CSC003')).toBe('C-S-C, zero zero three');
    expect(formatCourseCodeForSpeech('ENG001')).toBe('E-N-G, zero zero one');
    expect(formatCourseCodeForSpeech('BUS004')).toBe('B-U-S, zero zero four');

    expect(formatIdentifierForSpeech('DEMO/2026/001')).toBe(
      'D, E, M, O, slash, two, zero, two, six, slash, zero, zero, one'
    );
  });

  it('includes Option E in spoken help guide for Standard and Left-Hand modes and reflects restricted navigation', () => {
    const standardGuide = buildSpokenHelpGuide(buildKeyMap(false));
    expect(standardGuide).toContain('Option E');
    expect(standardGuide).toContain('one key right of the raised bump');

    const leftHandGuide = buildSpokenHelpGuide(buildKeyMap(true), {
      allowBackwardNavigation: false,
    });
    expect(leftHandGuide).toContain('Option E');
    expect(leftHandGuide).toContain('one key left of the raised bump');
    expect(leftHandGuide).toContain('Previous question navigation is disabled in this examination.');
  });

  it('renders spoken overrides and image descriptions into speech segments', () => {
    const q4 = DEMO_BCH101_QUESTIONS[3];
    const segments = buildCbtQuestionSegments(q4, 10, 'B');
    const fullText = segments.map((s) => s.text).join(' ');

    expect(fullText).toContain('K-M');
    expect(fullText).toContain('Image description:');
    expect(fullText).toContain('Your current recorded answer is Option B.');
  });

  it('explicitly reports SpeechSynthesis unavailability instead of failing silently', async () => {
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      writable: true,
      value: undefined,
    });

    // Delete property so `'speechSynthesis' in window` is false
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete (window as unknown as Record<string, unknown>).speechSynthesis;

    expect(speechEngine.isSupported()).toBe(false);

    const onError = vi.fn();
    await speechEngine.speak('Welcome to VoiceExam NG.', { onError });
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'UNAVAILABLE',
      })
    );
  });
});
