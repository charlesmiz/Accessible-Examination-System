import { ExamQuestion, OptionLetter } from '../../types/exam';
import {
  ExamImporterPlugin,
  ImporterInput,
  ImporterResult,
  SkippedImportItem,
  UnparsedBlock,
} from './types';

/**
 * Offline Moodle GIFT format importer (.gift / .txt).
 *
 * Supports:
 * - Single-answer Multiple Choice (`=Correct ~Wrong ~Wrong`)
 * - True / False (`{T}`, `{F}`, `{TRUE}`, `{FALSE}`)
 *
 * Explicitly skips and reports unsupported types:
 * - Essay (`{}`), Matching (`->`), Numerical (`{#...}`), Multi-answer (partial `%` weights),
 *   Short Answer (multiple `=` with no `~`), and Description blocks (no `{...}`).
 */

const OPTION_LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D', 'E'];

function unescapeGift(text: string): string {
  return text
    .replace(/\\([~=#{}:\\])/g, '$1')
    .replace(/\\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const moodleGiftImporter: ExamImporterPlugin = {
  id: 'moodle_gift',
  label: 'Moodle GIFT (.gift / .txt)',
  shortDescription: 'Import Moodle GIFT multiple-choice and True/False banks; flags unsupported types.',
  acceptedExtensions: ['.gift', '.txt'],
  inputMode: 'file',

  async parse(input: ImporterInput): Promise<ImporterResult> {
    const raw = (input.textContent ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const questions: ExamQuestion[] = [];
    const skippedItems: SkippedImportItem[] = [];
    const unparsedBlocks: UnparsedBlock[] = [];
    const warnings: string[] = [];

    // Strip full-line comments starting with // while keeping blank lines for block splitting
    const cleanedLines = raw
      .split('\n')
      .map((line) => (line.trim().startsWith('//') ? '' : line));

    // Split into blocks separated by one or more blank lines
    const blocks: Array<{ startLine: number; text: string }> = [];
    let currentLines: string[] = [];
    let currentStart = 1;

    cleanedLines.forEach((line, idx) => {
      if (line.trim().length === 0) {
        if (currentLines.length > 0) {
          blocks.push({ startLine: currentStart, text: currentLines.join('\n').trim() });
          currentLines = [];
        }
      } else {
        if (currentLines.length === 0) currentStart = idx + 1;
        currentLines.push(line);
      }
    });
    if (currentLines.length > 0) {
      blocks.push({ startLine: currentStart, text: currentLines.join('\n').trim() });
    }

    blocks.forEach((block, idx) => {
      const location = `Line ${block.startLine}`;
      let text = block.text;

      // Ignore Moodle $CATEGORY: directives
      if (/^\$CATEGORY:/i.test(text)) {
        return;
      }

      // Extract optional ::Title::
      let title = `GIFT #${idx + 1}`;
      const titleMatch = text.match(/^::([\s\S]*?)::\s*/);
      if (titleMatch) {
        title = unescapeGift(titleMatch[1]) || title;
        text = text.slice(titleMatch[0].length).trim();
      }

      // Strip optional format prefix like [html], [markdown], [plain], [moodle]
      text = text.replace(/^\[(html|markdown|plain|moodle)\]\s*/i, '');

      // Find the unescaped answer block `{ ... }`
      const openIdx = text.search(/(?<!\\)\{/);
      const closeIdx = text.search(/(?<!\\)\}/);

      if (openIdx === -1 || closeIdx === -1 || closeIdx < openIdx) {
        skippedItems.push({
          location,
          title,
          type: 'description',
          reason: 'Description / info block without an answer section (not a question).',
        });
        return;
      }

      const stemBefore = text.slice(0, openIdx).trim();
      const stemAfter = text.slice(closeIdx + 1).trim();
      const answerBody = text.slice(openIdx + 1, closeIdx).trim();

      const stem = unescapeGift(
        stemAfter ? `${stemBefore} _____ ${stemAfter}` : stemBefore
      );

      // 1. Essay: empty `{}`
      if (answerBody.length === 0) {
        skippedItems.push({
          location,
          title,
          type: 'essay',
          reason: 'Essay questions are not supported in Phase 1 (MCQ and True/False only).',
        });
        return;
      }

      // 2. Numerical: starts with `#`
      if (answerBody.startsWith('#')) {
        skippedItems.push({
          location,
          title,
          type: 'numerical',
          reason: 'Numerical questions are not supported in Phase 1.',
        });
        return;
      }

      // 3. Matching: contains `->`
      if (answerBody.includes('->')) {
        skippedItems.push({
          location,
          title,
          type: 'matching',
          reason: 'Matching questions are not supported in Phase 1.',
        });
        return;
      }

      // 4. True/False: `{T}`, `{F}`, `{TRUE}`, `{FALSE}` (with optional feedback `#...`)
      const tfMatch = answerBody.match(/^(TRUE|FALSE|T|F)(?:\s*#[\s\S]*)?$/i);
      if (tfMatch) {
        const isTrue = tfMatch[1].toUpperCase().startsWith('T');
        questions.push({
          id: `gift_${questions.length + 1}`,
          type: 'truefalse',
          text: stem,
          options: ['True', 'False'],
          correct: isTrue ? 'A' : 'B',
          marks: 1,
          topic: title !== `GIFT #${idx + 1}` ? title : undefined,
          status: 'draft',
          importWarnings: [],
          source: {
            format: 'moodle_gift',
            fileName: input.fileName ?? 'moodle.gift',
            location,
          },
        });
        return;
      }

      // 5. Multiple choice / Short answer / Multi-answer
      // Split options on unescaped `=` or `~`
      const tokens = answerBody.match(/(?:^|(?<!\\))[=~][^=~]*/g) ?? [];
      if (tokens.length === 0) {
        unparsedBlocks.push({
          location,
          rawText: block.text,
          reason: 'Could not parse GIFT answer choices inside { ... }.',
        });
        return;
      }

      const hasTilde = tokens.some((t) => t.trim().startsWith('~'));
      const equalsCount = tokens.filter((t) => t.trim().startsWith('=')).length;

      // Short answer: only `=` entries and no `~` distractors
      if (!hasTilde) {
        skippedItems.push({
          location,
          title,
          type: 'short_answer',
          reason: 'Short-answer questions are not supported in Phase 1.',
        });
        return;
      }

      // Multi-answer check: multiple `=` OR percentage weights like ~%50% without a single 100%
      const parsedChoices = tokens.map((tok) => {
        const trimmed = tok.trim();
        const prefix = trimmed[0];
        let body = trimmed.slice(1).trim();
        // Strip optional feedback after unescaped `#`
        const feedbackIdx = body.search(/(?<!\\)#/);
        if (feedbackIdx !== -1) {
          body = body.slice(0, feedbackIdx).trim();
        }
        // Check weight `%100%` or `%50%`
        let weight: number | null = null;
        const weightMatch = body.match(/^%(-?\d+(?:\.\d+)?)%\s*/);
        if (weightMatch) {
          weight = Number(weightMatch[1]);
          body = body.slice(weightMatch[0].length).trim();
        }
        const isCorrect = prefix === '=' || weight === 100;
        const isPartial = weight !== null && weight > 0 && weight < 100;
        return { text: unescapeGift(body), isCorrect, isPartial };
      });

      const correctIndices = parsedChoices
        .map((c, i) => (c.isCorrect ? i : -1))
        .filter((i) => i >= 0);
      const hasPartial = parsedChoices.some((c) => c.isPartial);

      if (equalsCount > 1 || correctIndices.length > 1 || hasPartial) {
        skippedItems.push({
          location,
          title,
          type: 'multi_answer',
          reason: 'Multi-select / partial-credit MCQ is not supported in Phase 1 (single-answer MCQ only).',
        });
        return;
      }

      const importWarnings: string[] = [];
      let trimmedChoices = parsedChoices;
      if (parsedChoices.length > 5) {
        importWarnings.push(
          `Question had ${parsedChoices.length} choices in GIFT; truncated to 5 (A–E). Verify options.`
        );
        trimmedChoices = parsedChoices.slice(0, 5);
      }

      const correctIdx = trimmedChoices.findIndex((c) => c.isCorrect);
      const correct: OptionLetter | '' =
        correctIdx >= 0 && correctIdx < OPTION_LETTERS.length ? OPTION_LETTERS[correctIdx] : '';

      if (!correct) {
        importWarnings.push('No correct option (= or %100%) was found in GIFT block. Select manually.');
      }

      questions.push({
        id: `gift_${questions.length + 1}`,
        type: 'mcq',
        text: stem,
        options: trimmedChoices.map((c) => c.text),
        correct,
        marks: 1,
        topic: title !== `GIFT #${idx + 1}` ? title : undefined,
        status: importWarnings.length > 0 ? 'needs_attention' : 'draft',
        importWarnings,
        source: {
          format: 'moodle_gift',
          fileName: input.fileName ?? 'moodle.gift',
          location,
        },
      });
    });

    if (questions.length === 0 && skippedItems.length === 0 && unparsedBlocks.length === 0) {
      warnings.push('No GIFT questions were found in this file.');
    }

    return {
      formatId: 'moodle_gift',
      formatLabel: 'Moodle GIFT',
      questions,
      unparsedBlocks,
      skippedItems,
      warnings,
    };
  },
};
