import { ExamDefinition, ExamQuestion, OptionLetter, StudioCandidateRecord } from '../types/exam';
import { migrateExamToCurrentSchema } from './schemaMigration';

export interface ValidationResult {
  valid: boolean;
  exam?: ExamDefinition;
  errors: string[];
  warnings: string[];
}

export interface ValidateExamOptions {
  /** True ONLY when Station validates a decrypted `.vxpkg` package whose answer keys were intentionally stripped. */
  allowMissingCorrectKeys?: boolean;
}

const VALID_MCQ_LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D', 'E'];
const VALID_TF_LETTERS: OptionLetter[] = ['A', 'B'];

/**
 * Validates an uploaded JSON object against the VoiceExam NG schema
 * (backward compatible with Phase 1 exam JSON files and extended Studio/Station v2 fields).
 */
export function validateExamJson(raw: unknown, options: ValidateExamOptions = {}): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      valid: false,
      errors: ['Exam file must be a JSON object with "title", "durationMinutes", and "questions".'],
      warnings,
    };
  }

  const data = raw as Record<string, unknown>;

  if (typeof data.title !== 'string' || data.title.trim().length === 0) {
    errors.push('Missing or empty "title" (must be a non-empty text string).');
  }

  if (
    typeof data.durationMinutes !== 'number' ||
    !Number.isFinite(data.durationMinutes) ||
    data.durationMinutes < 1 ||
    data.durationMinutes > 480
  ) {
    errors.push('Invalid "durationMinutes" (must be a number between 1 and 480 minutes).');
  }

  if (data.instructions !== undefined && typeof data.instructions !== 'string') {
    errors.push('Optional "instructions" field must be a string when provided.');
  }

  if (!Array.isArray(data.questions) || data.questions.length === 0) {
    errors.push('Field "questions" must be a non-empty array of question objects.');
    return { valid: false, errors, warnings };
  }

  const seenIds = new Set<string>();
  const normalizedQuestions: ExamQuestion[] = [];

  data.questions.forEach((item, idx) => {
    const label = `Question #${idx + 1}`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`${label} must be an object.`);
      return;
    }

    const q = item as Record<string, unknown>;

    if (typeof q.id !== 'string' || q.id.trim().length === 0) {
      errors.push(`${label}: missing or empty string "id".`);
    } else if (seenIds.has(q.id.trim())) {
      errors.push(`${label}: duplicate question id "${q.id.trim()}". Every question must have a unique id.`);
    } else {
      seenIds.add(q.id.trim());
    }

    const type = q.type;
    if (type !== 'mcq' && type !== 'truefalse') {
      errors.push(`${label}: "type" must be either "mcq" or "truefalse" (received "${String(type)}").`);
    }

    if (typeof q.text !== 'string' || q.text.trim().length === 0) {
      errors.push(`${label}: missing or empty "text".`);
    }

    if (q.spoken !== undefined && typeof q.spoken !== 'string') {
      errors.push(`${label}: optional "spoken" field must be a string.`);
    }

    if (!Array.isArray(q.options)) {
      errors.push(`${label}: "options" must be an array of strings.`);
    } else {
      const invalidOpt = q.options.some((opt) => typeof opt !== 'string' || opt.trim().length === 0);
      if (invalidOpt) {
        errors.push(`${label}: every item in "options" must be a non-empty string.`);
      }

      if (type === 'mcq' && (q.options.length < 2 || q.options.length > 5)) {
        errors.push(`${label}: MCQ questions must have between 2 and 5 options (found ${q.options.length}).`);
      } else if (type === 'mcq' && q.options.length !== 4 && q.options.length !== 5) {
        warnings.push(`${label} (${String(q.id)}): has ${q.options.length} options instead of 4 or 5.`);
      }

      if (type === 'truefalse' && q.options.length !== 2) {
        errors.push(`${label}: True/False questions must have exactly 2 options (e.g. ["True", "False"]).`);
      }
    }

    const correctRaw = typeof q.correct === 'string' ? q.correct.trim().toUpperCase() : '';
    const allowedLetters = type === 'truefalse' ? VALID_TF_LETTERS : VALID_MCQ_LETTERS;
    if (correctRaw === '' && options.allowMissingCorrectKeys) {
      // Valid for Station `.vxpkg` packages where answer keys were intentionally stripped.
    } else if (!allowedLetters.includes(correctRaw as OptionLetter)) {
      errors.push(
        `${label}: "correct" must be one of ${allowedLetters.join(', ')} (received "${String(q.correct)}").`
      );
    } else if (Array.isArray(q.options)) {
      const correctIdx = VALID_MCQ_LETTERS.indexOf(correctRaw as OptionLetter);
      if (correctIdx >= q.options.length) {
        errors.push(`${label}: "correct" option "${correctRaw}" does not exist in "options".`);
      }
    }

    if (q.audio !== undefined) {
      if (!q.audio || typeof q.audio !== 'object' || Array.isArray(q.audio)) {
        errors.push(`${label}: optional "audio" field must be an object with "question" and/or "options".`);
      } else {
        const audioObj = q.audio as Record<string, unknown>;
        if (audioObj.question !== undefined && typeof audioObj.question !== 'string') {
          errors.push(`${label}: "audio.question" must be a string path/URL.`);
        }
        if (audioObj.options !== undefined && !Array.isArray(audioObj.options)) {
          errors.push(`${label}: "audio.options" must be an array of file paths.`);
        }
      }
    }

    if (errors.length === 0) {
      normalizedQuestions.push({
        id: (q.id as string).trim(),
        type: type as 'mcq' | 'truefalse',
        text: (q.text as string).trim(),
        ...(typeof q.spoken === 'string' && q.spoken.trim() ? { spoken: q.spoken.trim() } : {}),
        options: (q.options as string[]).map((o) => o.trim()),
        ...(Array.isArray(q.optionsSpoken) ? { optionsSpoken: q.optionsSpoken as Array<string | undefined> } : {}),
        correct: (correctRaw as OptionLetter | '') || '',
        ...(q.audio ? { audio: q.audio as ExamQuestion['audio'] } : {}),
        ...(typeof q.imageDescription === 'string' && q.imageDescription.trim()
          ? { imageDescription: q.imageDescription.trim() }
          : {}),
        ...(typeof q.diagramDescription === 'string' && q.diagramDescription.trim()
          ? { diagramDescription: q.diagramDescription.trim() }
          : {}),
        ...(typeof q.marks === 'number' && Number.isFinite(q.marks) && q.marks > 0 ? { marks: q.marks } : {}),
        ...(typeof q.topic === 'string' && q.topic.trim() ? { topic: q.topic.trim() } : {}),
        ...(typeof q.notes === 'string' && q.notes.trim() ? { notes: q.notes.trim() } : {}),
        ...(q.status === 'draft' || q.status === 'needs_attention' || q.status === 'approved'
          ? { status: q.status }
          : {}),
        ...(Array.isArray(q.importWarnings) ? { importWarnings: q.importWarnings as string[] } : {}),
        ...(q.source && typeof q.source === 'object' ? { source: q.source as ExamQuestion['source'] } : {}),
      });
    }
  });

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  const migrated = migrateExamToCurrentSchema({
    schemaVersion: typeof data.schemaVersion === 'number' ? data.schemaVersion : 1,
    id: typeof data.id === 'string' && data.id.trim() ? data.id.trim() : `exam-${Date.now()}`,
    title: (data.title as string).trim(),
    ...(typeof data.courseCode === 'string' && data.courseCode.trim()
      ? { courseCode: data.courseCode.trim() }
      : {}),
    ...(typeof data.department === 'string' && data.department.trim()
      ? { department: data.department.trim() }
      : {}),
    durationMinutes: Math.round(data.durationMinutes as number),
    instructions: typeof data.instructions === 'string' ? data.instructions.trim() : undefined,
    ...(typeof data.practiceRoundEnabled === 'boolean'
      ? { practiceRoundEnabled: data.practiceRoundEnabled }
      : {}),
    ...(typeof data.maxRecoveryMinutes === 'number' && Number.isFinite(data.maxRecoveryMinutes)
      ? { maxRecoveryMinutes: Math.max(0, Math.round(data.maxRecoveryMinutes)) }
      : {}),
    ...(Array.isArray(data.candidates)
      ? { candidates: data.candidates as StudioCandidateRecord[] }
      : {}),
    questions: normalizedQuestions,
  });

  return {
    valid: true,
    exam: migrated.exam,
    errors: [],
    warnings: [...warnings, ...migrated.notes],
  };
}
