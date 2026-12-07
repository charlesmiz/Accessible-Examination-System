import { SpeechSegment } from '../audio/speechEngine';
import {
  ActiveExamSession,
  ActionName,
  ExamQuestion,
  KeyMapConfig,
  OptionLetter,
} from '../types/exam';
import { formatSpokenTimeRemaining } from '../utils/exportResults';

/**
 * Pure Exam Flow State Machine Helpers.
 *
 * Centralizes all question speech phrasing, review/unanswered jumping logic,
 * option preview/confirm transitions, and automatic time warning threshold checks.
 */

export const OPTION_LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D', 'E'];

export function actionToOptionLetter(action: ActionName): OptionLetter | null {
  switch (action) {
    case 'OPTION_A':
      return 'A';
    case 'OPTION_B':
      return 'B';
    case 'OPTION_C':
      return 'C';
    case 'OPTION_D':
      return 'D';
    case 'OPTION_E':
      return 'E';
    default:
      return null;
  }
}

export function getOptionText(question: ExamQuestion, letter: OptionLetter): {
  displayText: string;
  spokenText: string;
  audioSrc?: string;
} | null {
  const idx = OPTION_LETTERS.indexOf(letter);
  if (idx < 0 || idx >= question.options.length) {
    return null;
  }

  return {
    displayText: question.options[idx],
    spokenText: question.optionsSpoken?.[idx] ?? question.options[idx],
    audioSrc: question.audio?.options?.[idx],
  };
}

/**
 * Builds the speech segment sequence for reading a question and all its options.
 * Automatically prefers pre-recorded audio paths when supplied on the question,
 * and reads any lecturer-authored imageDescription aloud right after the question stem.
 */
export function buildQuestionReadSegments(
  question: ExamQuestion,
  questionIndex: number,
  totalQuestions: number,
  confirmedOption?: OptionLetter,
  prefixAnnouncement?: string
): SpeechSegment[] {
  const segments: SpeechSegment[] = [];
  const qNum = questionIndex + 1;

  if (prefixAnnouncement) {
    segments.push({ text: prefixAnnouncement });
  }

  const questionPrefix =
    question.type === 'truefalse'
      ? `Question ${qNum} of ${totalQuestions}. True or False.`
      : `Question ${qNum} of ${totalQuestions}.`;

  // If pre-recorded question audio exists, read the short location header first, then play audio
  if (question.audio?.question) {
    segments.push({ text: questionPrefix });
    segments.push({
      text: question.spoken ?? question.text,
      audioSrc: question.audio.question,
      pauseBeforeMs: 120,
    });
  } else {
    segments.push({
      text: `${questionPrefix} ${question.spoken ?? question.text}`,
    });
  }

  const imgDesc = (question.imageDescription ?? question.diagramDescription ?? '').trim();
  if (imgDesc) {
    segments.push({
      text: `Image description: ${imgDesc}`,
      pauseBeforeMs: 180,
    });
  }

  question.options.forEach((opt, idx) => {
    const letter = OPTION_LETTERS[idx];
    const spokenOpt = question.optionsSpoken?.[idx] ?? opt;
    const audioOpt = question.audio?.options?.[idx];

    if (audioOpt) {
      segments.push({ text: `Option ${letter}:`, pauseBeforeMs: 160 });
      segments.push({ text: spokenOpt, audioSrc: audioOpt });
    } else {
      segments.push({
        text: `Option ${letter}: ${spokenOpt}.`,
        pauseBeforeMs: 160,
      });
    }
  });

  if (confirmedOption) {
    segments.push({
      text: `Your current selected answer is Option ${confirmedOption}.`,
      pauseBeforeMs: 200,
    });
  }

  return segments;
}

/**
 * Returns 0-based indices of all unanswered questions in the session.
 */
export function getUnansweredIndices(session: ActiveExamSession): number[] {
  const unanswered: number[] = [];
  session.exam.questions.forEach((q, idx) => {
    if (!session.answers[q.id]) {
      unanswered.push(idx);
    }
  });
  return unanswered;
}

/**
 * Builds the spoken summary when entering the Review stage.
 */
export function buildReviewAnnouncement(session: ActiveExamSession, keyMap: KeyMapConfig): string {
  const total = session.exam.questions.length;
  const unanswered = getUnansweredIndices(session);
  const answered = total - unanswered.length;

  const nextFinger = keyMap.bindings.NEXT_QUESTION.fingerDescription;
  const prevFinger = keyMap.bindings.PREV_QUESTION.fingerDescription;

  if (unanswered.length === 0) {
    return [
      `Review stage. You have answered all ${total} of ${total} questions.`,
      `Press ${prevFinger} to go back to the last question.`,
      `Or press the Enter key twice to submit. You cannot change answers after this.`,
    ].join(' ');
  }

  const unansweredNumbers = unanswered.map((i) => i + 1).join(', ');
  return [
    `Review stage. You have answered ${answered} of ${total} questions.`,
    `Unanswered: ${unansweredNumbers}.`,
    `Press Next, ${nextFinger}, to jump directly to the next unanswered question.`,
    `Or press the Enter key twice to submit. You cannot change answers after this.`,
  ].join(' ');
}

/**
 * Finds the next unanswered question index when pressing Next from Review
 * (or cycling through unanswered items).
 */
export function findNextUnansweredIndex(
  session: ActiveExamSession,
  afterIndex?: number
): number | null {
  const unanswered = getUnansweredIndices(session);
  if (unanswered.length === 0) return null;
  if (afterIndex === undefined) return unanswered[0];

  const nextAfter = unanswered.find((idx) => idx > afterIndex);
  return nextAfter !== undefined ? nextAfter : unanswered[0];
}

/**
 * Builds the spoken status report (triggered by the Status key).
 */
export function buildStatusAnnouncement(
  session: ActiveExamSession,
  isPractice: boolean
): string {
  const total = session.exam.questions.length;
  const answered = Object.keys(session.answers).length;
  const remainingSec = Math.max(0, session.totalDurationSeconds - session.elapsedActiveSeconds);

  if (isPractice) {
    const qNum = session.currentQuestionIndex + 1;
    const currentQ = session.exam.questions[session.currentQuestionIndex];
    const currentAns = currentQ ? session.answers[currentQ.id]?.selectedOption : undefined;
    const ansPart = currentAns
      ? `Your selected answer is Option ${currentAns}.`
      : 'No answer selected for this question yet.';
    return `Practice status. Question ${qNum} of ${total}. ${ansPart} Practice time is not graded.`;
  }

  const timeSpoken = formatSpokenTimeRemaining(remainingSec);

  if (session.phase === 'REVIEW' || session.phase === 'SUBMIT_CONFIRM') {
    const unanswered = getUnansweredIndices(session);
    const unansweredPart =
      unanswered.length === 0
        ? 'All questions are answered.'
        : `Unanswered questions: ${unanswered.map((i) => i + 1).join(', ')}.`;
    return `Status. You are in the review stage. You have answered ${answered} of ${total} questions. ${unansweredPart} Time remaining: ${timeSpoken}.`;
  }

  const qNum = session.currentQuestionIndex + 1;
  const currentQ = session.exam.questions[session.currentQuestionIndex];
  const currentAns = currentQ ? session.answers[currentQ.id]?.selectedOption : undefined;
  const ansPart = currentAns
    ? `Your selected answer is Option ${currentAns}.`
    : 'No answer selected yet.';

  return `Status. Question ${qNum} of ${total}. ${ansPart} You have answered ${answered} of ${total} questions. Time remaining: ${timeSpoken}.`;
}

export interface TimeWarningTrigger {
  key: string;
  spokenMessage: string;
}

/**
 * Checks whether an automatic time-remaining announcement should fire:
 * - Half time
 * - 30 minutes left (if total exam > 30 min)
 * - 10 minutes left (if total exam > 10 min)
 * - 5 minutes left (if total exam > 5 min)
 * - 1 minute left (if total exam > 1 min)
 */
export function checkTimeWarning(session: ActiveExamSession): TimeWarningTrigger | null {
  const total = session.totalDurationSeconds;
  const remaining = Math.max(0, total - session.elapsedActiveSeconds);
  const announced = new Set(session.announcedTimeWarnings);

  if (remaining <= 0) return null;

  const candidates: Array<{ key: string; atRemaining: number; message: string; eligible: boolean }> = [
    {
      key: '1m',
      atRemaining: 60,
      message: 'Time notice. One minute remaining.',
      eligible: total > 90,
    },
    {
      key: '5m',
      atRemaining: 300,
      message: 'Time notice. Five minutes remaining.',
      eligible: total > 360,
    },
    {
      key: '10m',
      atRemaining: 600,
      message: 'Time notice. Ten minutes remaining.',
      eligible: total > 660,
    },
    {
      key: '30m',
      atRemaining: 1800,
      message: 'Time notice. Thirty minutes remaining.',
      eligible: total > 1860,
    },
    {
      key: 'half',
      atRemaining: Math.floor(total / 2),
      message: `Time notice. Half time reached. ${formatSpokenTimeRemaining(Math.floor(total / 2))} remaining.`,
      eligible: total >= 120,
    },
  ];

  // Check from most urgent (1m) to earliest so we always announce the most relevant active milestone
  for (const item of candidates) {
    if (!item.eligible || announced.has(item.key)) continue;
    // Trigger within a 2-second crossing window so heartbeat/timer jitter never misses it
    if (remaining <= item.atRemaining && remaining >= item.atRemaining - 2) {
      return { key: item.key, spokenMessage: item.message };
    }
  }

  return null;
}
