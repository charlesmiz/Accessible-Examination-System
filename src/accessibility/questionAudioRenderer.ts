import { SpeechSegment } from '../audio/speechEngine';
import {
  CbtAttemptMetadata,
  CbtCourse,
  CbtQuestion,
  CbtRecordedAnswer,
} from '../cbt/types';
import { KeyMapConfig, OptionLetter } from '../types/exam';

/**
 * Shared Accessibility Audio Renderer (Provider-Neutral).
 *
 * Converts normalized CBT courses, identifiers, questions, options, timing, and
 * review states into clear spoken phrasing for blind candidates.
 *
 * Strictly never handles answer keys, marking schemes, or scores.
 */

const DIGIT_WORDS: Record<string, string> = {
  '0': 'zero',
  '1': 'one',
  '2': 'two',
  '3': 'three',
  '4': 'four',
  '5': 'five',
  '6': 'six',
  '7': 'seven',
  '8': 'eight',
  '9': 'nine',
};

/**
 * Formats a course code such as "BCH101" or "CSC003" so TTS pronounces every
 * letter and digit unmistakably ("B-C-H, one zero one").
 */
export function formatCourseCodeForSpeech(courseCode: string): string {
  const clean = courseCode.trim().toUpperCase();
  if (!clean) return '';

  const match = clean.match(/^([A-Z]+)\s*-?\s*(\d+)([A-Z]*)$/);
  if (!match) {
    return clean
      .split('')
      .map((ch) => DIGIT_WORDS[ch] ?? ch)
      .join(' ');
  }

  const letters = match[1].split('').join('-');
  const digits = match[2]
    .split('')
    .map((d) => DIGIT_WORDS[d] ?? d)
    .join(' ');
  const suffix = match[3] ? ` ${match[3].split('').join('-')}` : '';

  return `${letters}, ${digits}${suffix}`;
}

/**
 * Formats a matriculation number character-by-character for accessible read-back.
 */
export function formatIdentifierForSpeech(identifier: string): string {
  const clean = identifier.trim();
  if (!clean) return 'empty';
  return clean
    .split('')
    .map((ch) => {
      if (ch === '/') return 'slash';
      if (ch === '-') return 'dash';
      if (ch === ' ') return 'space';
      if (DIGIT_WORDS[ch]) return DIGIT_WORDS[ch];
      return ch.toUpperCase();
    })
    .join(', ');
}

export function formatSpokenTime(remainingSeconds: number): string {
  const safe = Math.max(0, Math.floor(remainingSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) {
    return `${secs} ${secs === 1 ? 'second' : 'seconds'}`;
  }
  if (secs === 0) {
    return `${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  }
  return `${mins} ${mins === 1 ? 'minute' : 'minutes'} and ${secs} ${secs === 1 ? 'second' : 'seconds'}`;
}

export function formatDigitalClock(remainingSeconds: number): string {
  const safe = Math.max(0, Math.floor(remainingSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function buildCourseListAnnouncement(courses: CbtCourse[]): string {
  if (courses.length === 0) {
    return 'No examinations are currently available. Press Enter to try again.';
  }

  const spokenCodes = courses.map((c) => formatCourseCodeForSpeech(c.courseCode));
  const joined =
    spokenCodes.length === 1
      ? spokenCodes[0]
      : `${spokenCodes.slice(0, -1).join('; ')}; and ${spokenCodes[spokenCodes.length - 1]}`;

  return `Select the course you are taking. Available courses are ${joined}. Use L or Down Arrow for next, J or Up Arrow for previous, K to repeat, Space for instructions, and Enter to select.`;
}

export function buildCourseFocusAnnouncement(
  course: CbtCourse,
  index: number,
  total: number
): string {
  const spokenCode = formatCourseCodeForSpeech(course.courseCode);
  return `Currently selected: ${spokenCode}, ${course.title}. Course ${index + 1} of ${total}. Press Enter to select.`;
}

export function buildCbtQuestionSegments(
  question: CbtQuestion,
  totalQuestions: number,
  recordedOption?: OptionLetter,
  prefixAnnouncement?: string
): SpeechSegment[] {
  const segments: SpeechSegment[] = [];
  const qNum = question.index + 1;

  if (prefixAnnouncement) {
    segments.push({ text: prefixAnnouncement });
  }

  const header =
    question.type === 'truefalse'
      ? `Question ${qNum} of ${totalQuestions}. True or False.`
      : `Question ${qNum} of ${totalQuestions}.`;

  const spokenBody = question.spokenOverride?.trim() || question.text;
  if (question.audioSrc) {
    segments.push({ text: header });
    segments.push({ text: spokenBody, audioSrc: question.audioSrc, pauseBeforeMs: 120 });
  } else {
    segments.push({ text: `${header} ${spokenBody}` });
  }

  if (question.imageDescription?.trim()) {
    segments.push({
      text: `Image description: ${question.imageDescription.trim()}`,
      pauseBeforeMs: 180,
    });
  }

  question.options.forEach((opt) => {
    const optSpoken = opt.spokenOverride?.trim() || opt.text;
    if (opt.audioSrc) {
      segments.push({ text: `Option ${opt.label}:`, pauseBeforeMs: 150 });
      segments.push({ text: optSpoken, audioSrc: opt.audioSrc });
    } else {
      segments.push({
        text: `Option ${opt.label}: ${optSpoken}.`,
        pauseBeforeMs: 150,
      });
    }
  });

  if (recordedOption) {
    segments.push({
      text: `Your current recorded answer is Option ${recordedOption}.`,
      pauseBeforeMs: 180,
    });
  }

  return segments;
}

export function buildConnectedStatusAnnouncement(params: {
  attempt: CbtAttemptMetadata;
  currentQuestionIndex: number;
  inReview: boolean;
  recordedAnswers: Record<string, CbtRecordedAnswer>;
  currentQuestionId?: string;
  remainingSeconds: number;
}): string {
  const {
    attempt,
    currentQuestionIndex,
    inReview,
    recordedAnswers,
    currentQuestionId,
    remainingSeconds,
  } = params;

  const answeredCount = Object.keys(recordedAnswers).length;
  const total = attempt.totalQuestions;
  const timeText = formatSpokenTime(remainingSeconds);

  if (inReview) {
    const unansweredCount = Math.max(0, total - answeredCount);
    return `Status. You are in the review stage. You have recorded answers for ${answeredCount} of ${total} questions. ${
      unansweredCount === 0
        ? 'All questions are answered.'
        : `${unansweredCount} ${unansweredCount === 1 ? 'question is' : 'questions are'} unanswered.`
    } Time remaining: ${timeText}.`;
  }

  const currentAnswer = currentQuestionId ? recordedAnswers[currentQuestionId]?.optionLabel : undefined;
  const answerText = currentAnswer
    ? `Your recorded answer is Option ${currentAnswer}.`
    : 'No answer recorded for this question yet.';
  const navText = attempt.rules.allowBackwardNavigation
    ? ''
    : ' Previous question navigation is disabled in this examination.';

  return `Status. Question ${currentQuestionIndex + 1} of ${total}. ${answerText} You have answered ${answeredCount} of ${total} questions. Time remaining: ${timeText}.${navText}`;
}

export function buildConnectedReviewAnnouncement(
  totalQuestions: number,
  recordedCount: number,
  unansweredNumbers: number[],
  keyMap: KeyMapConfig
): string {
  const nextFinger = keyMap.bindings.NEXT_QUESTION.fingerDescription;
  const prevFinger = keyMap.bindings.PREV_QUESTION.fingerDescription;

  if (unansweredNumbers.length === 0) {
    return `Review stage. You have recorded answers for all ${totalQuestions} of ${totalQuestions} questions. Press ${prevFinger} to return to the last question, or press Enter twice to submit your examination.`;
  }

  return `Review stage. You have recorded answers for ${recordedCount} of ${totalQuestions} questions. Unanswered questions: ${unansweredNumbers.join(', ')}. Press Next, ${nextFinger}, to jump to the next unanswered question, or press Enter twice to submit your examination.`;
}

export interface ConnectedTimeWarning {
  key: string;
  spokenMessage: string;
}

/**
 * Checks authoritative remaining seconds against standard exam timing milestones.
 */
export function checkAuthoritativeTimeWarning(
  totalDurationSeconds: number,
  remainingSeconds: number,
  alreadyAnnounced: Set<string>
): ConnectedTimeWarning | null {
  if (remainingSeconds <= 0) return null;

  const milestones: Array<{ key: string; atSec: number; message: string; eligible: boolean }> = [
    {
      key: '1m',
      atSec: 60,
      message: 'Time notice. One minute remaining.',
      eligible: totalDurationSeconds > 90,
    },
    {
      key: '5m',
      atSec: 300,
      message: 'Time notice. Five minutes remaining.',
      eligible: totalDurationSeconds > 360,
    },
    {
      key: '10m',
      atSec: 600,
      message: 'Time notice. Ten minutes remaining.',
      eligible: totalDurationSeconds > 660,
    },
    {
      key: '30m',
      atSec: 1800,
      message: 'Time notice. Thirty minutes remaining.',
      eligible: totalDurationSeconds > 1860,
    },
    {
      key: 'half',
      atSec: Math.floor(totalDurationSeconds / 2),
      message: `Time notice. Half time reached. ${formatSpokenTime(Math.floor(totalDurationSeconds / 2))} remaining.`,
      eligible: totalDurationSeconds >= 120,
    },
  ];

  for (const m of milestones) {
    if (!m.eligible || alreadyAnnounced.has(m.key)) continue;
    if (remainingSeconds <= m.atSec && remainingSeconds >= m.atSec - 3) {
      return { key: m.key, spokenMessage: m.message };
    }
  }

  return null;
}
