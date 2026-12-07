import {
  CURRENT_EXAM_SCHEMA_VERSION,
  ExamDefinition,
  ExamQuestion,
} from '../types/exam';

/**
 * Exam Schema Versioning & Migration Path.
 *
 * Cleanly migrates Phase 1 (v1, unversioned) exam JSON files into the current
 * Schema v2 structure without breaking or dropping any Phase 1 fields.
 */

export interface MigrationReport {
  fromVersion: number;
  toVersion: number;
  migrated: boolean;
  notes: string[];
  exam: ExamDefinition;
}

export function migrateExamToCurrentSchema(raw: ExamDefinition): MigrationReport {
  const fromVersion = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 1;
  const notes: string[] = [];

  if (fromVersion >= CURRENT_EXAM_SCHEMA_VERSION) {
    return {
      fromVersion,
      toVersion: CURRENT_EXAM_SCHEMA_VERSION,
      migrated: false,
      notes: [],
      exam: raw,
    };
  }

  // Migrate v1 (Phase 1) -> v2 (Studio/Station)
  const migratedQuestions: ExamQuestion[] = raw.questions.map((q) => {
    const imgDesc = q.imageDescription ?? q.diagramDescription;
    return {
      ...q,
      marks: q.marks && q.marks > 0 ? q.marks : 1,
      ...(imgDesc ? { imageDescription: imgDesc } : {}),
      status: q.status ?? (q.correct ? 'approved' : 'needs_attention'),
      source: q.source ?? {
        format: 'json',
        fileName: 'Phase 1 JSON',
        location: q.id,
      },
    };
  });

  notes.push('Migrated Phase 1 (v1) exam JSON to Schema v2.');
  if (raw.questions.some((q) => q.diagramDescription && !q.imageDescription)) {
    notes.push('Mapped legacy `diagramDescription` fields to `imageDescription`.');
  }

  const migratedExam: ExamDefinition = {
    ...raw,
    schemaVersion: CURRENT_EXAM_SCHEMA_VERSION,
    id: raw.id || `exam-v1-${Date.now()}`,
    practiceRoundEnabled: raw.practiceRoundEnabled ?? true,
    maxRecoveryMinutes: raw.maxRecoveryMinutes ?? 15,
    workflowStatus: raw.workflowStatus ?? 'draft',
    questions: migratedQuestions,
  };

  return {
    fromVersion,
    toVersion: CURRENT_EXAM_SCHEMA_VERSION,
    migrated: true,
    notes,
    exam: migratedExam,
  };
}
