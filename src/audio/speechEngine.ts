import { applyPronunciationDictionary } from '../config/pronunciation';
import { PronunciationEntry } from '../types/exam';
import { toneEngine } from './tones';

/**
 * Modular Speech & Pre-Recorded Audio Engine (`speak(text, options)`).
 *
 * Features:
 * - Prefers English (Nigeria) `en-NG`, then locally available English voices (`en-GB`/`en-US`),
 *   then any English voice.
 * - Sentence-aware speech chunking so long questions or help text never stall Chromium TTS.
 * - Explicit SpeechSynthesis availability & error detection (never silently swallows failures).
 * - Reliable immediate interruption on candidate key press.
 * - Optional pre-recorded audio playback with clean fallback to TTS.
 */

export interface SpeechOptions {
  voiceURI?: string | null;
  rate?: number;
  pitch?: number;
  volume?: number;
  pronunciationDictionary?: PronunciationEntry[];
  /** If true (default), immediately cancels any currently playing speech/audio first. */
  interrupt?: boolean;
  onStart?: (spokenText: string) => void;
  onEnd?: () => void;
  onError?: (error: SpeechEngineError) => void;
}

export interface SpeechSegment {
  /** Fallback text spoken via TTS if `audioSrc` is omitted or fails to load. */
  text: string;
  /** Optional path/URL to pre-recorded audio file (e.g. Nigerian-accent WAV/MP3). */
  audioSrc?: string;
  /** Optional pause in milliseconds before speaking this segment. */
  pauseBeforeMs?: number;
}

export interface SpeechEngineError {
  code: 'UNAVAILABLE' | 'AUTOPLAY_BLOCKED' | 'SYNTHESIS_ERROR' | 'STALLED';
  message: string;
}

export interface VoiceInspection {
  voices: SpeechSynthesisVoice[];
  recommendedVoice: SpeechSynthesisVoice | null;
  hasNigerianVoice: boolean;
  hasOfflineCapableVoice: boolean;
  isSupported: boolean;
}

/**
 * Splits long passages into natural sentence/clause chunks (<= maxChunkChars) so browser
 * SpeechSynthesis engines (notably Chromium's ~15s continuous utterance bug) stay reliable.
 */
export function chunkTextForSpeech(rawText: string, maxChunkChars = 180): string[] {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChunkChars) return [cleaned];

  // Split at sentence-ending punctuation while keeping the punctuation attached
  const sentences = cleaned.match(/[^.!?]+(?:[.!?]+|$)/g)?.map((s) => s.trim()).filter(Boolean) ?? [
    cleaned,
  ];

  const chunks: string[] = [];
  let buffer = '';

  const flushBuffer = () => {
    if (buffer.trim()) {
      chunks.push(buffer.trim());
      buffer = '';
    }
  };

  for (const sentence of sentences) {
    if (sentence.length <= maxChunkChars) {
      const candidate = buffer ? `${buffer} ${sentence}` : sentence;
      if (candidate.length <= maxChunkChars) {
        buffer = candidate;
      } else {
        flushBuffer();
        buffer = sentence;
      }
      continue;
    }

    // Sentence itself exceeds maxChunkChars: split on commas/semicolons/colons, then words
    flushBuffer();
    const clauses = sentence.split(/(?<=[,;:])\s+/);
    for (const clause of clauses) {
      if (clause.length <= maxChunkChars) {
        const candidate = buffer ? `${buffer} ${clause}` : clause;
        if (candidate.length <= maxChunkChars) {
          buffer = candidate;
        } else {
          flushBuffer();
          buffer = clause;
        }
      } else {
        flushBuffer();
        const words = clause.split(/\s+/);
        for (const word of words) {
          const candidate = buffer ? `${buffer} ${word}` : word;
          if (candidate.length <= maxChunkChars) {
            buffer = candidate;
          } else {
            flushBuffer();
            buffer = word;
          }
        }
      }
    }
    flushBuffer();
  }

  flushBuffer();
  return chunks;
}

class SpeechEngine {
  private currentAudio: HTMLAudioElement | null = null;
  private playbackGeneration = 0;
  private activeTimer: number | null = null;
  private watchdogTimer: number | null = null;
  private speechListeners: Array<(text: string, isSpeaking: boolean) => void> = [];
  private errorListeners: Array<(error: SpeechEngineError) => void> = [];
  private unlocked = false;

  /** Returns true when Web Speech Synthesis API is available in the current browser. */
  isSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof SpeechSynthesisUtterance !== 'undefined'
    );
  }

  /**
   * Unlocks Web Audio & SpeechSynthesis after the first user interaction (Enter/Space/Click).
   */
  async unlock(): Promise<{ audioUnlocked: boolean; speechSupported: boolean }> {
    const audioUnlocked = await toneEngine.unlock();
    const speechSupported = this.isSupported();
    if (speechSupported) {
      try {
        window.speechSynthesis.getVoices();
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
      } catch {
        // Ignore resume quirks
      }
    }
    this.unlocked = true;
    return { audioUnlocked, speechSupported };
  }

  isUnlocked(): boolean {
    return this.unlocked;
  }

  /** Subscribe to live speech status updates (for non-sensitive status indicators & tests). */
  subscribe(listener: (text: string, isSpeaking: boolean) => void): () => void {
    this.speechListeners.push(listener);
    return () => {
      this.speechListeners = this.speechListeners.filter((l) => l !== listener);
    };
  }

  /** Subscribe to speech synthesis error or unavailability events. */
  subscribeErrors(listener: (error: SpeechEngineError) => void): () => void {
    this.errorListeners.push(listener);
    return () => {
      this.errorListeners = this.errorListeners.filter((l) => l !== listener);
    };
  }

  private emitState(text: string, isSpeaking: boolean): void {
    for (const listener of this.speechListeners) {
      listener(text, isSpeaking);
    }
  }

  private emitError(error: SpeechEngineError, options?: SpeechOptions): void {
    options?.onError?.(error);
    for (const listener of this.errorListeners) {
      listener(error);
    }
  }

  private clearTimers(): void {
    if (this.activeTimer !== null) {
      window.clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
    if (this.watchdogTimer !== null) {
      window.clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  /**
   * Immediately stops any active speech synthesis, pre-recorded audio, and queued segments.
   * Called on candidate interruption so audio is instant and responsive.
   */
  stop(): void {
    this.playbackGeneration += 1;
    this.clearTimers();

    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.currentTime = 0;
        this.currentAudio.src = '';
      } catch {
        // Ignore media teardown errors
      }
      this.currentAudio = null;
    }

    if (this.isSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore synthesis cancel errors
      }
    }

    this.emitState('', false);
  }

  /**
   * Inspects available SpeechSynthesis voices, preferring English (Nigeria) `en-NG`,
   * then local/offline English voices (`en-GB` then `en-US`), then any English voice.
   */
  inspectVoices(): VoiceInspection {
    if (!this.isSupported()) {
      return {
        voices: [],
        recommendedVoice: null,
        hasNigerianVoice: false,
        hasOfflineCapableVoice: false,
        isSupported: false,
      };
    }

    const voices = window.speechSynthesis.getVoices();
    const englishVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
    const nigerianVoices = voices.filter((v) => v.lang.toLowerCase().replace('_', '-') === 'en-ng');
    const offlineVoices = englishVoices.filter((v) => v.localService);

    let recommendedVoice: SpeechSynthesisVoice | null = null;
    if (nigerianVoices.length > 0) {
      recommendedVoice = nigerianVoices.find((v) => v.localService) ?? nigerianVoices[0];
    } else if (offlineVoices.length > 0) {
      recommendedVoice =
        offlineVoices.find((v) => v.lang.toLowerCase().startsWith('en-gb')) ??
        offlineVoices.find((v) => v.lang.toLowerCase().startsWith('en-us')) ??
        offlineVoices[0];
    } else if (englishVoices.length > 0) {
      recommendedVoice = englishVoices[0];
    } else if (voices.length > 0) {
      recommendedVoice = voices[0];
    }

    return {
      voices: englishVoices.length > 0 ? englishVoices : voices,
      recommendedVoice,
      hasNigerianVoice: nigerianVoices.length > 0,
      hasOfflineCapableVoice: offlineVoices.length > 0,
      isSupported: true,
    };
  }

  private resolveVoice(voiceURI?: string | null): SpeechSynthesisVoice | null {
    const { voices, recommendedVoice } = this.inspectVoices();
    if (voiceURI) {
      const exact = voices.find((v) => v.voiceURI === voiceURI);
      if (exact) return exact;
    }
    return recommendedVoice;
  }

  private playAudioFile(src: string, rate: number, generation: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (generation !== this.playbackGeneration) {
        resolve(false);
        return;
      }

      const audio = new Audio(src);
      audio.playbackRate = Math.min(2, Math.max(0.5, rate));
      this.currentAudio = audio;

      const cleanup = () => {
        if (this.currentAudio === audio) {
          this.currentAudio = null;
        }
      };

      audio.onended = () => {
        cleanup();
        resolve(true);
      };

      audio.onerror = () => {
        cleanup();
        resolve(false);
      };

      audio.play().catch(() => {
        cleanup();
        resolve(false);
      });
    });
  }

  private speakSingleChunk(
    chunkText: string,
    options: SpeechOptions,
    generation: number
  ): Promise<void> {
    return new Promise((resolve) => {
      if (generation !== this.playbackGeneration) {
        resolve();
        return;
      }

      if (!this.isSupported()) {
        const err: SpeechEngineError = {
          code: 'UNAVAILABLE',
          message:
            'Browser speech synthesis is unavailable on this device. Install or enable a local English voice.',
        };
        void toneEngine.playErrorTone();
        this.emitError(err, options);
        resolve();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(chunkText);
      const voice = this.resolveVoice(options.voiceURI);
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
      } else {
        utterance.lang = 'en-NG';
      }

      const rate = Math.min(2.0, Math.max(0.5, options.rate ?? 1.0));
      utterance.rate = rate;
      utterance.pitch = options.pitch ?? 1.0;
      utterance.volume = options.volume ?? 1.0;

      let settled = false;
      const clearWatchdog = () => {
        if (this.watchdogTimer !== null) {
          window.clearTimeout(this.watchdogTimer);
          this.watchdogTimer = null;
        }
      };

      const finish = () => {
        if (settled) return;
        settled = true;
        clearWatchdog();
        resolve();
      };

      // Safety watchdog: if Chromium freezes an utterance for longer than expected, recover cleanly
      const estimatedMs = Math.max(9000, Math.ceil((chunkText.length / (10 * rate)) * 1000) + 6000);
      this.watchdogTimer = window.setTimeout(() => {
        if (settled || generation !== this.playbackGeneration) return;
        try {
          if (window.speechSynthesis.paused) {
            window.speechSynthesis.resume();
          } else {
            window.speechSynthesis.cancel();
          }
        } catch {
          // Ignore recovery errors
        }
        this.emitError(
          {
            code: 'STALLED',
            message: 'Speech playback stalled and was reset. Press Repeat to hear the item again.',
          },
          options
        );
        finish();
      }, estimatedMs);

      utterance.onend = finish;
      utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
        const errCode = event?.error;
        // 'canceled' / 'interrupted' are expected whenever candidate presses a new key
        if (errCode !== 'canceled' && errCode !== 'interrupted') {
          const isAutoplay = errCode === 'not-allowed';
          const errorObj: SpeechEngineError = {
            code: isAutoplay ? 'AUTOPLAY_BLOCKED' : 'SYNTHESIS_ERROR',
            message: isAutoplay
              ? 'Browser blocked automatic audio. Press Enter or Space to start speech.'
              : `Speech synthesis failed (${errCode ?? 'unknown error'}).`,
          };
          if (!isAutoplay) {
            void toneEngine.playErrorTone();
          }
          this.emitError(errorObj, options);
        }
        finish();
      };

      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        const errorObj: SpeechEngineError = {
          code: 'SYNTHESIS_ERROR',
          message: 'Speech synthesis failed to start in this browser.',
        };
        void toneEngine.playErrorTone();
        this.emitError(errorObj, options);
        finish();
      }
    });
  }

  private async speakTTS(text: string, options: SpeechOptions, generation: number): Promise<void> {
    if (generation !== this.playbackGeneration) return;

    const processedText = applyPronunciationDictionary(
      text,
      options.pronunciationDictionary ?? []
    );

    this.emitState(processedText, true);
    options.onStart?.(processedText);

    const chunks = chunkTextForSpeech(processedText);
    for (const chunk of chunks) {
      if (generation !== this.playbackGeneration) return;
      await this.speakSingleChunk(chunk, options, generation);
    }

    if (generation === this.playbackGeneration) {
      this.emitState(processedText, false);
    }
  }

  /**
   * Public `speak(text, options)` abstraction.
   */
  async speak(text: string, options: SpeechOptions = {}): Promise<void> {
    await this.speakSequence([{ text }], options);
  }

  /**
   * Speaks an ordered sequence of segments, supporting optional pre-recorded audio
   * per segment with seamless automatic fallback to sentence-chunked SpeechSynthesis.
   */
  async speakSequence(segments: SpeechSegment[], options: SpeechOptions = {}): Promise<void> {
    if (options.interrupt !== false) {
      this.stop();
    }

    const generation = this.playbackGeneration;
    const rate = options.rate ?? 1.0;

    for (const segment of segments) {
      if (generation !== this.playbackGeneration) {
        return;
      }

      if (segment.pauseBeforeMs && segment.pauseBeforeMs > 0) {
        await new Promise<void>((res) => {
          this.activeTimer = window.setTimeout(() => {
            this.activeTimer = null;
            res();
          }, segment.pauseBeforeMs);
        });
      }

      if (generation !== this.playbackGeneration) {
        return;
      }

      if (segment.audioSrc && segment.audioSrc.trim().length > 0) {
        this.emitState(segment.text, true);
        options.onStart?.(segment.text);
        const played = await this.playAudioFile(segment.audioSrc.trim(), rate, generation);
        if (played) {
          if (generation === this.playbackGeneration) {
            this.emitState(segment.text, false);
          }
          continue;
        }
      }

      await this.speakTTS(segment.text, options, generation);
    }

    if (generation === this.playbackGeneration) {
      options.onEnd?.();
    }
  }
}

export const speechEngine = new SpeechEngine();

export function speak(text: string, options?: SpeechOptions): Promise<void> {
  return speechEngine.speak(text, options);
}
