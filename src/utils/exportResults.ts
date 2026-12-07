import { ActiveExamSession, ExamScoreSummary } from '../types/exam';

export function calculateExamScore(session: ActiveExamSession): ExamScoreSummary {
  const totalQuestions = session.exam.questions.length;
  let answeredCount = 0;
  let correctCount = 0;
  let earnedMarks = 0;
  let totalMarks = 0;

  for (const question of session.exam.questions) {
    const qMarks = question.marks && question.marks > 0 ? question.marks : 1;
    totalMarks += qMarks;
    const answer = session.answers[question.id];
    if (answer) {
      answeredCount += 1;
      if (question.correct && answer.selectedOption === question.correct) {
        correctCount += 1;
        earnedMarks += qMarks;
      }
    }
  }

  const unansweredCount = totalQuestions - answeredCount;
  const incorrectCount = answeredCount - correctCount;
  const percentage = totalMarks > 0 ? Math.round((earnedMarks / totalMarks) * 1000) / 10 : 0;

  return {
    totalQuestions,
    answeredCount,
    unansweredCount,
    correctCount,
    incorrectCount,
    percentage,
    earnedMarks,
    totalMarks,
  };
}

export function buildResultsJsonPayload(session: ActiveExamSession) {
  const score = calculateExamScore(session);

  const answersList = session.exam.questions.map((q, index) => {
    const record = session.answers[q.id];
    return {
      questionNumber: index + 1,
      questionId: q.id,
      type: q.type,
      selectedOption: record?.selectedOption ?? null,
      correctOption: q.correct,
      isCorrect: record ? record.selectedOption === q.correct : false,
      confirmedAt: record?.confirmedAt ?? null,
      changeCount: record?.changeCount ?? 0,
    };
  });

  return {
    exportVersion: '1.0',
    exportedAt: new Date().toISOString(),
    candidate: session.candidate,
    exam: {
      id: session.exam.id ?? null,
      title: session.exam.title,
      configuredDurationMinutes: session.exam.durationMinutes,
      totalAllowedSeconds: session.totalDurationSeconds,
      elapsedActiveSeconds: session.elapsedActiveSeconds,
    },
    timing: {
      startedAt: session.startedAt,
      submittedAt: session.submittedAt ?? null,
      submissionReason: session.submissionReason ?? null,
    },
    score,
    answers: answersList,
    interruptions: session.interruptions,
    eventLog: session.eventLog,
  };
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildResultsCsv(session: ActiveExamSession): string {
  const header = ['question_id', 'answer', 'correct', 'is_correct', 'timestamp'];
  const rows = session.exam.questions.map((q) => {
    const record = session.answers[q.id];
    const selected = record?.selectedOption ?? '';
    const isCorrect = record ? record.selectedOption === q.correct : false;
    const timestamp = record?.confirmedAt ?? '';
    return [
      escapeCsvCell(q.id),
      escapeCsvCell(selected),
      escapeCsvCell(q.correct),
      escapeCsvCell(isCorrect ? 'true' : 'false'),
      escapeCsvCell(timestamp),
    ].join(',');
  });

  return [header.join(','), ...rows].join('\n');
}

function sanitizeFilePart(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'candidate';
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadResultsJson(session: ActiveExamSession): void {
  const payload = buildResultsJsonPayload(session);
  const namePart = sanitizeFilePart(session.candidate.id || session.candidate.name);
  const datePart = new Date().toISOString().slice(0, 10);
  triggerFileDownload(
    `voiceexam-results-${namePart}-${datePart}.json`,
    JSON.stringify(payload, null, 2),
    'application/json'
  );
}

export function downloadResultsCsv(session: ActiveExamSession): void {
  const csv = buildResultsCsv(session);
  const namePart = sanitizeFilePart(session.candidate.id || session.candidate.name);
  const datePart = new Date().toISOString().slice(0, 10);
  triggerFileDownload(`voiceexam-results-${namePart}-${datePart}.csv`, csv, 'text/csv;charset=utf-8');
}

export function formatDurationMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatSpokenTimeRemaining(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;

  const parts: string[] = [];
  if (hours > 0) {
    parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  }
  if (mins > 0) {
    parts.push(`${mins} ${mins === 1 ? 'minute' : 'minutes'}`);
  }
  if (hours === 0 && (secs > 0 || parts.length === 0)) {
    parts.push(`${secs} ${secs === 1 ? 'second' : 'seconds'}`);
  }
  return parts.join(' and ');
}
