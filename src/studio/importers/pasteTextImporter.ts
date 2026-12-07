import { ExamQuestion, OptionLetter, QuestionImageAttachment } from '../../types/exam';
import { ExamImporterPlugin, ImporterInput, ImporterResult, UnparsedBlock } from './types';

/**
 * Deterministic, rule-based parser for pasted lecturer text and extracted Word (.docx) text.
 *
 * Supported patterns:
 * - Numbered questions: `1. ...`, `1) ...`, `Q1. ...`, `Q1) ...`, `Question 1: ...`
 * - Options: `A. ...`, `A) ...`, `(A) ...`, `(a) ...`, `a. ...`, `a) ...` (A through E)
 * - Inline answer keys: `Answer: B`, `Ans: B`, `Correct: B`, `Key: B`, `Answer: True`
 * - End-of-document answer keys: `Answer Key: 1-B, 2-C, 3-A` or `1. B`, `2) C`
 *
 * Never guesses missing answer keys: flags missing answers as `needs_attention`.
 * Unparseable or ambiguous blocks are surfaced in `unparsedBlocks` for human review.
 */

const OPTION_LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D', 'E'];

const QUESTION_START_RE = /^\s*(?:(?:Q(?:uestion)?\s*\.?\s*)?(\d+)\s*[.):-]\s+)(.+)$/i;
const OPTION_LINE_RE = /^\s*(?:\(([A-Ea-e])\)|([A-Ea-e])\s*[.):])\s+(.+)$/;
const INLINE_ANSWER_RE =
  /^\s*(?:answer|ans|correct(?:\s+answer)?|key)\s*[:=-]?\s*\(?([A-Ea-e]|true|false)\)?\.?\s*$/i;
const ANSWER_KEY_HEADER_RE = /^\s*(?:answer\s*key|answers|marking\s*scheme|key)\s*[:=-]?\s*(.*)$/i;
const IMAGE_TOKEN_RE = /\[\[VOICEEXAM_IMG_(\d+)\]\]/g;

export interface TextParseContext {
  format?: 'paste_text' | 'docx';
  fileName?: string;
  extractedImages?: Record<number, QuestionImageAttachment>;
}

/**
 * Extracts end-of-document answer keys like:
 *   Answer Key: 1-B, 2-C, 3-A
 *   or:
 *   Answers:
 *   1. B
 *   2. C
 */
function extractEndAnswerKey(lines: string[]): {
  bodyLines: string[];
  keyMap: Map<number, OptionLetter>;
} {
  const keyMap = new Map<number, OptionLetter>();
  let cutIndex = lines.length;

  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line) continue;

    const headerMatch = line.match(ANSWER_KEY_HEADER_RE);
    if (headerMatch) {
      const tailText = [headerMatch[1], ...lines.slice(i + 1)].join(' ');
      const pairRegex = /(?:Q\s*)?(\d+)\s*[-.):=\s]\s*\(?([A-Ea-e]|true|false)\)?\b/gi;
      let match: RegExpExecArray | null;
      while ((match = pairRegex.exec(tailText)) !== null) {
        const qNum = Number(match[1]);
        const val = match[2].toUpperCase();
        const letter: OptionLetter | null =
          val === 'TRUE'
            ? 'A'
            : val === 'FALSE'
              ? 'B'
              : OPTION_LETTERS.includes(val as OptionLetter)
                ? (val as OptionLetter)
                : null;
        if (qNum > 0 && letter) {
          keyMap.set(qNum, letter);
        }
      }
      if (keyMap.size > 0) {
        cutIndex = i;
        break;
      }
    }
  }

  return { bodyLines: lines.slice(0, cutIndex), keyMap };
}

function normalizeAnswerToken(raw: string): OptionLetter | '' {
  const upper = raw.trim().toUpperCase();
  if (upper === 'TRUE' || upper === 'T') return 'A';
  if (upper === 'FALSE' || upper === 'F') return 'B';
  if (OPTION_LETTERS.includes(upper as OptionLetter)) return upper as OptionLetter;
  return '';
}

export function parseStructuredExamText(
  rawText: string,
  context: TextParseContext = {}
): ImporterResult {
  const format = context.format ?? 'paste_text';
  const formatLabel = format === 'docx' ? 'Word (.docx)' : 'Paste Text';
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const allLines = normalized.split('\n');

  const { bodyLines, keyMap } = extractEndAnswerKey(allLines);

  // Split into candidate blocks by numbered question headers OR blank-line separation
  const rawBlocks: Array<{
    startLine: number;
    qNumber?: number;
    lines: string[];
  }> = [];

  const hasNumberedQuestions = bodyLines.some((l) => QUESTION_START_RE.test(l));

  if (hasNumberedQuestions) {
    let current: { startLine: number; qNumber?: number; lines: string[] } | null = null;
    bodyLines.forEach((line, idx) => {
      const match = line.match(QUESTION_START_RE);
      if (match) {
        if (current) rawBlocks.push(current);
        current = {
          startLine: idx + 1,
          qNumber: Number(match[1]),
          lines: [match[2].trim()],
        };
      } else if (line.trim().length > 0) {
        if (!current) {
          current = { startLine: idx + 1, lines: [line.trim()] };
        } else {
          current.lines.push(line.trim());
        }
      }
    });
    if (current) rawBlocks.push(current);
  } else {
    // Fallback: blank-line separated blocks
    let current: { startLine: number; lines: string[] } | null = null;
    bodyLines.forEach((line, idx) => {
      if (line.trim().length === 0) {
        if (current) {
          rawBlocks.push(current);
          current = null;
        }
      } else {
        if (!current) {
          current = { startLine: idx + 1, lines: [line.trim()] };
        } else {
          current.lines.push(line.trim());
        }
      }
    });
    if (current) rawBlocks.push(current);
  }

  const questions: ExamQuestion[] = [];
  const unparsedBlocks: UnparsedBlock[] = [];
  const warnings: string[] = [];

  rawBlocks.forEach((block, blockIdx) => {
    const location = `Line ${block.startLine}${block.qNumber ? ` (Q${block.qNumber})` : ` (Block ${blockIdx + 1})`}`;
    const stemParts: string[] = [];
    const parsedOptions: Array<{ letter: OptionLetter; text: string }> = [];
    let inlineAnswer: OptionLetter | '' = '';
    let attachedImage: QuestionImageAttachment | undefined;
    const importWarnings: string[] = [];

    const extractImageMarker = (text: string): string => {
      return text
        .replace(IMAGE_TOKEN_RE, (_full, idxStr: string) => {
          const imgIdx = Number(idxStr);
          if (!attachedImage && context.extractedImages?.[imgIdx]) {
            attachedImage = context.extractedImages[imgIdx];
          }
          return '[image]';
        })
        .trim();
    };

    for (const rawLine of block.lines) {
      const cleanedLine = extractImageMarker(rawLine);

      const ansMatch = cleanedLine.match(INLINE_ANSWER_RE);
      if (ansMatch) {
        inlineAnswer = normalizeAnswerToken(ansMatch[1]);
        continue;
      }

      const optMatch = cleanedLine.match(OPTION_LINE_RE);
      if (optMatch) {
        const letter = (optMatch[1] || optMatch[2]).toUpperCase() as OptionLetter;
        const optText = optMatch[3].trim();
        parsedOptions.push({ letter, text: optText });
        continue;
      }

      // If options have already started, append continuation lines to the last option
      if (parsedOptions.length > 0) {
        parsedOptions[parsedOptions.length - 1].text += ` ${cleanedLine}`;
      } else {
        stemParts.push(cleanedLine);
      }
    }

    const questionText = stemParts.join(' ').trim();
    const fallbackEndKey = block.qNumber ? keyMap.get(block.qNumber) ?? '' : '';
    const finalAnswer: OptionLetter | '' = inlineAnswer || fallbackEndKey;

    // Detect implicit True/False without explicit A/B lines (e.g. "True or False: ...")
    const looksLikeTrueFalseStem = /^\s*true\s*(?:or|\/)\s*false\b/i.test(questionText);

    if (!questionText) {
      unparsedBlocks.push({
        location,
        rawText: block.lines.join('\n'),
        reason: 'Could not find question text in this block.',
      });
      return;
    }

    let options: string[] = [];
    let questionType: 'mcq' | 'truefalse' = 'mcq';

    if (parsedOptions.length === 0 && looksLikeTrueFalseStem) {
      questionType = 'truefalse';
      options = ['True', 'False'];
    } else if (parsedOptions.length < 2) {
      unparsedBlocks.push({
        location,
        rawText: block.lines.join('\n'),
        reason: `Found only ${parsedOptions.length} option(s). Expected options labelled A, B, C, D (or True/False).`,
      });
      return;
    } else {
      // Check for out-of-order or duplicate option letters
      const expectedSeq = OPTION_LETTERS.slice(0, parsedOptions.length);
      const actualLetters = parsedOptions.map((o) => o.letter);
      const hasOrderMismatch = actualLetters.some((l, i) => l !== expectedSeq[i]);
      if (hasOrderMismatch) {
        importWarnings.push(
          `Option labels (${actualLetters.join(', ')}) were not sequential A–${expectedSeq[expectedSeq.length - 1]}. Verify option order.`
        );
      }

      if (parsedOptions.length > 5) {
        importWarnings.push(
          `Found ${parsedOptions.length} options; trimmed to the first 5 (A–E). Verify options.`
        );
      }

      options = parsedOptions.slice(0, 5).map((o) => o.text);
      if (
        options.length === 2 &&
        options[0].toLowerCase() === 'true' &&
        options[1].toLowerCase() === 'false'
      ) {
        questionType = 'truefalse';
      }
    }

    if (!finalAnswer) {
      importWarnings.push('Missing answer key — never guessed automatically. Please select the correct answer.');
    }

    if (attachedImage) {
      importWarnings.push(
        'Embedded image detected in Word document. Write a clear image description before approving.'
      );
    }

    const qId = block.qNumber ? `q${block.qNumber}` : `q${questions.length + 1}`;
    const needsAttention = !finalAnswer || Boolean(attachedImage) || importWarnings.length > 0;

    questions.push({
      id: qId,
      type: questionType,
      text: questionText,
      options,
      correct: finalAnswer,
      marks: 1,
      status: needsAttention ? 'needs_attention' : 'draft',
      importWarnings,
      ...(attachedImage ? { imageAttachment: attachedImage } : {}),
      source: {
        format,
        fileName: context.fileName,
        location,
      },
    });
  });

  if (questions.length === 0 && unparsedBlocks.length === 0) {
    warnings.push('No questions were found in the input text.');
  }

  return {
    formatId: format,
    formatLabel,
    questions,
    unparsedBlocks,
    skippedItems: [],
    warnings,
  };
}

export const pasteTextImporter: ExamImporterPlugin = {
  id: 'paste_text',
  label: 'Paste Text (Rule-Based)',
  shortDescription: 'Paste numbered questions with A–E options and Answer: X lines or an end answer key.',
  acceptedExtensions: ['.txt'],
  inputMode: 'text',
  async parse(input: ImporterInput): Promise<ImporterResult> {
    return parseStructuredExamText(input.textContent ?? '', {
      format: 'paste_text',
      fileName: input.fileName ?? 'Pasted text',
    });
  },
};
