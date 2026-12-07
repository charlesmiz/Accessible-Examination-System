import { applyPronunciationDictionary } from '../../config/pronunciation';
import { OPTION_LETTERS } from '../../engine/examStateMachine';
import { ExamQuestion, PronunciationEntry } from '../../types/exam';

export type ReadinessSeverity = 'blocking' | 'advisory';

export type ReadinessCategory =
  | 'missing_answer_key'
  | 'invalid_answer_key'
  | 'truefalse_options'
  | 'options_invalid'
  | 'duplicate_options'
  | 'duplicate_question'
  | 'image_description_required'
  | 'cross_reference_option'
  | 'symbol_or_formula'
  | 'too_long';

export interface SymbolSuggestion {
  term: string;
  suggestedSpoken: string;
  target: 'question' | 'option';
  optionIndex?: number;
}

export interface ReadinessIssue {
  id: string;
  questionId: string;
  severity: ReadinessSeverity;
  category: ReadinessCategory;
  message: string;
  suggestedFix: string;
  symbolSuggestion?: SymbolSuggestion;
}

export interface QuestionReadinessResult {
  questionId: string;
  issues: ReadinessIssue[];
  blockingCount: number;
  advisoryCount: number;
  canApprove: boolean;
  questionWordCount: number;
}

export interface ExamReadinessReport {
  overallScore: number;
  totalQuestions: number;
  readyToApproveCount: number;
  approvedCount: number;
  blockingCount: number;
  advisoryCount: number;
  byQuestionId: Record<string, QuestionReadinessResult>;
  allIssues: ReadinessIssue[];
}

export interface ReadinessConfig {
  maxQuestionWords: number;
  maxOptionWords: number;
}

export const DEFAULT_READINESS_CONFIG: ReadinessConfig = {
  maxQuestionWords: 45,
  maxOptionWords: 20,
};

/** Patterns indicating visual/tabular content requiring a human-written image_description. */
const VISUAL_REFERENCE_PATTERNS: RegExp[] = [
  /\bsee\s+(the\s+)?(fig(ure)?|diagram|chart|graph|table|image|picture|map|illustration)\b/i,
  /\b(fig(ure)?\.?\s*\d+|diagram\s+(below|above|shown)|table\s+(below|above|shown)|chart\s+(below|above)|graph\s+(below|above))\b/i,
  /\brefer\s+to\s+(the\s+)?(fig(ure)?|diagram|table|chart|graph|image)\b/i,
  /\b(as\s+shown\s+(below|above|in\s+the\s+(diagram|figure|table|graph|image)))\b/i,
  /\[(image|img|figure|fig|diagram|table|chart|graph)\b[^\]]*\]/i,
];

/** Patterns for cross-referencing options that break under shuffling and confuse audio listeners. */
const CROSS_REFERENCE_PATTERNS: RegExp[] = [
  /\bboth\s+[a-e]\s+and\s+[a-e]\b/i,
  /\ball\s+of\s+the\s+above\b/i,
  /\ball\s+the\s+above\b/i,
  /\bnone\s+of\s+the\s+above\b/i,
  /\bnone\s+of\s+the\s+options\b/i,
  /\bneither\s+[a-e]\s+nor\s+[a-e]\b/i,
  /\b[a-e]\s+and\s+[a-e]\s+only\b/i,
  /\boptions?\s+[a-e]\s+and\s+[a-e]\b/i,
];

/** Rule-based suggestions for common scientific symbols, formulas, units, and abbreviations. */
const KNOWN_SYMBOL_RULES: Array<{ pattern: RegExp; term: string; spoken: string }> = [
  { pattern: /\bH2SO4\b/g, term: 'H2SO4', spoken: 'H-two-S-O-four' },
  { pattern: /\bC6H12O6\b/g, term: 'C6H12O6', spoken: 'C-six-H-twelve-O-six' },
  { pattern: /\bH2O2\b/g, term: 'H2O2', spoken: 'H-two-O-two' },
  { pattern: /\bH2O\b/g, term: 'H2O', spoken: 'H-two-O' },
  { pattern: /\bCO2\b/g, term: 'CO2', spoken: 'C-O-two' },
  { pattern: /\bNH3\b/g, term: 'NH3', spoken: 'N-H-three' },
  { pattern: /\bNaOH\b/g, term: 'NaOH', spoken: 'sodium hydroxide, N-A-O-H' },
  { pattern: /\bHCl\b/g, term: 'HCl', spoken: 'H-C-L' },
  { pattern: /\bHNO3\b/g, term: 'HNO3', spoken: 'H-N-O-three' },
  { pattern: /\bH3PO4\b/g, term: 'H3PO4', spoken: 'H-three-P-O-four' },
  { pattern: /\bKm\b/g, term: 'Km', spoken: 'K-M' },
  { pattern: /\bVmax\b/g, term: 'Vmax', spoken: 'V-max' },
  { pattern: /\bpH\b/g, term: 'pH', spoken: 'P-H' },
  { pattern: /\bpKa\b/g, term: 'pKa', spoken: 'P-K-A' },
  { pattern: /\bATP\b/g, term: 'ATP', spoken: 'A-T-P' },
  { pattern: /\bADP\b/g, term: 'ADP', spoken: 'A-D-P' },
  { pattern: /\bNADH\b/g, term: 'NADH', spoken: 'N-A-D-H' },
  { pattern: /\bFADH2\b/g, term: 'FADH2', spoken: 'F-A-D-H-two' },
  { pattern: /\bDNA\b/g, term: 'DNA', spoken: 'D-N-A' },
  { pattern: /\bRNA\b/g, term: 'RNA', spoken: 'R-N-A' },
  { pattern: /\bmRNA\b/g, term: 'mRNA', spoken: 'messenger R-N-A' },
  { pattern: /\bmmol\/L\b/gi, term: 'mmol/L', spoken: 'millimoles per litre' },
  { pattern: /\bmg\/dL\b/gi, term: 'mg/dL', spoken: 'milligrams per decilitre' },
  { pattern: /\bmol\/L\b/gi, term: 'mol/L', spoken: 'moles per litre' },
  { pattern: /\bg\/mol\b/gi, term: 'g/mol', spoken: 'grams per mole' },
  { pattern: /\bm\/s²|\bm\/s\^2/g, term: 'm/s²', spoken: 'metres per second squared' },
  { pattern: /°C/g, term: '°C', spoken: 'degrees Celsius' },
  { pattern: /%/g, term: '%', spoken: 'percent' },
  { pattern: /≤|<=/g, term: '≤', spoken: 'is less than or equal to' },
  { pattern: /≥|>=/g, term: '≥', spoken: 'is greater than or equal to' },
  { pattern: /≠|!=/g, term: '≠', spoken: 'is not equal to' },
  { pattern: /±/g, term: '±', spoken: 'plus or minus' },
  { pattern: /(?<![!<>=])<(?!=)/g, term: '<', spoken: 'is less than' },
  { pattern: /(?<![!<>=])>(?!=)/g, term: '>', spoken: 'is greater than' },
  { pattern: /(?<![!<>=])=(?!=)/g, term: '=', spoken: 'equals' },
  { pattern: /\^2|²/g, term: '²', spoken: 'squared' },
  { pattern: /\^3|³/g, term: '³', spoken: 'cubed' },
  { pattern: /[₀₁₂₃₄₅₆₇₈₉]/g, term: 'subscript', spoken: 'spelled out digit by digit' },
];

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function normalizeForDuplicateCheck(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Returns the exact spoken text that SpeechSynthesis will speak for a question
 * and each of its options after applying spoken overrides and the pronunciation dictionary.
 */
export function computeFinalSpokenPreview(
  question: ExamQuestion,
  dictionary: PronunciationEntry[]
): {
  questionSpoken: string;
  imageDescriptionSpoken: string;
  optionsSpoken: string[];
} {
  const rawQuestion = question.spoken?.trim() || question.text;
  const questionSpoken = applyPronunciationDictionary(rawQuestion, dictionary);
  const rawImgDesc = (question.imageDescription ?? question.diagramDescription ?? '').trim();
  const imageDescriptionSpoken = rawImgDesc
    ? applyPronunciationDictionary(`Image description: ${rawImgDesc}`, dictionary)
    : '';
  const optionsSpoken = question.options.map((opt, idx) => {
    const rawOpt = question.optionsSpoken?.[idx]?.trim() || opt;
    return applyPronunciationDictionary(rawOpt, dictionary);
  });

  return { questionSpoken, imageDescriptionSpoken, optionsSpoken };
}

/**
 * Generates a suggested spoken override by replacing detected symbols/formulas
 * in the raw text with spoken phrases.
 */
export function buildSuggestedSpokenText(rawText: string, dictionary: PronunciationEntry[]): string {
  let result = applyPronunciationDictionary(rawText, dictionary);
  for (const rule of KNOWN_SYMBOL_RULES) {
    if (rule.term === 'subscript') continue;
    result = result.replace(rule.pattern, ` ${rule.spoken} `);
  }
  return result.replace(/\s+/g, ' ').trim();
}

function detectUnresolvedSymbols(
  rawText: string,
  hasSpokenOverride: boolean,
  dictionary: PronunciationEntry[]
): Array<{ term: string; suggestedSpoken: string }> {
  // If the lecturer already wrote a custom spoken override, only check the override if needed
  if (hasSpokenOverride) return [];

  const dictTerms = new Set(dictionary.map((d) => d.term.trim().toLowerCase()));
  const found: Array<{ term: string; suggestedSpoken: string }> = [];
  const seen = new Set<string>();

  for (const rule of KNOWN_SYMBOL_RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(rawText)) {
      const key = rule.term.toLowerCase();
      if (seen.has(key)) continue;
      // Skip if already covered by the active pronunciation dictionary
      if (dictTerms.has(key)) continue;
      seen.add(key);
      found.push({ term: rule.term, suggestedSpoken: rule.spoken });
    }
  }

  // Also detect generic chemical-like tokens such as MgCl2, Fe2O3 not in the dictionary
  const chemMatches = rawText.match(/\b[A-Z][a-z]?\d+(?:[A-Z][a-z]?\d*)+\b/g) ?? [];
  for (const token of chemMatches) {
    const key = token.toLowerCase();
    if (seen.has(key) || dictTerms.has(key)) continue;
    seen.add(key);
    const spokenParts = token
      .replace(/([A-Z][a-z]?)/g, ' $1 ')
      .replace(/(\d+)/g, ' $1 ')
      .trim()
      .replace(/\s+/g, '-');
    found.push({ term: token, suggestedSpoken: spokenParts });
  }

  return found;
}

/**
 * Runs the full Audio Readiness Report across an exam's questions.
 * Deterministic and 100% rule-based (never uses AI).
 */
export function analyzeExamReadiness(
  questions: ExamQuestion[],
  dictionary: PronunciationEntry[],
  config: ReadinessConfig = DEFAULT_READINESS_CONFIG
): ExamReadinessReport {
  const byQuestionId: Record<string, QuestionReadinessResult> = {};
  const allIssues: ReadinessIssue[] = [];

  // Track duplicate question stems across the exam
  const stemCounts = new Map<string, string[]>();
  for (const q of questions) {
    const norm = normalizeForDuplicateCheck(q.text);
    if (norm.length > 0) {
      const list = stemCounts.get(norm) ?? [];
      list.push(q.id);
      stemCounts.set(norm, list);
    }
  }

  let readyToApproveCount = 0;
  let approvedCount = 0;
  let totalBlocking = 0;
  let totalAdvisory = 0;
  let scoreAccumulator = 0;

  questions.forEach((q, qIdx) => {
    const issues: ReadinessIssue[] = [];
    const addIssue = (
      severity: ReadinessSeverity,
      category: ReadinessCategory,
      message: string,
      suggestedFix: string,
      symbolSuggestion?: SymbolSuggestion
    ) => {
      issues.push({
        id: `${q.id}-${category}-${issues.length + 1}`,
        questionId: q.id,
        severity,
        category,
        message,
        suggestedFix,
        symbolSuggestion,
      });
    };

    // 1. Missing or invalid question text
    if (!q.text.trim()) {
      addIssue(
        'blocking',
        'options_invalid',
        'Question text is empty.',
        'Type the question text before approving.'
      );
    }

    // 2. True/False option count check
    if (q.type === 'truefalse' && q.options.length !== 2) {
      addIssue(
        'blocking',
        'truefalse_options',
        `True/False question has ${q.options.length} options (must have exactly 2: True and False).`,
        'Change question type to MCQ or reduce options to True and False.'
      );
    }

    // 3. Option count, empty options, duplicate options
    if (q.type === 'mcq' && (q.options.length < 2 || q.options.length > 5)) {
      addIssue(
        'blocking',
        'options_invalid',
        `Multiple-choice question must have between 2 and 5 options (currently ${q.options.length}).`,
        'Add or trim options so there are 2 to 5 clear choices.'
      );
    }

    const emptyOptIndices = q.options
      .map((opt, idx) => (!opt.trim() ? OPTION_LETTERS[idx] : null))
      .filter((x): x is typeof OPTION_LETTERS[number] => x !== null);
    if (emptyOptIndices.length > 0) {
      addIssue(
        'blocking',
        'options_invalid',
        `Empty option text in Option ${emptyOptIndices.join(', ')}.`,
        'Fill in all option text fields or remove unused options.'
      );
    }

    const seenOptions = new Map<string, string>();
    q.options.forEach((opt, idx) => {
      const norm = normalizeForDuplicateCheck(opt);
      if (!norm) return;
      const prevLetter = seenOptions.get(norm);
      if (prevLetter) {
        addIssue(
          'blocking',
          'duplicate_options',
          `Duplicate option text: Option ${OPTION_LETTERS[idx]} matches Option ${prevLetter}.`,
          'Edit one of the duplicate options so every choice is distinct.'
        );
      } else {
        seenOptions.set(norm, OPTION_LETTERS[idx]);
      }
    });

    // 4. Missing or invalid answer key (NEVER guessed)
    if (!q.correct) {
      addIssue(
        'blocking',
        'missing_answer_key',
        'Missing answer key. The system never guesses or auto-fills answers.',
        'Select the verified correct answer key before approving this question.'
      );
    } else {
      const allowedLetters =
        q.type === 'truefalse' ? OPTION_LETTERS.slice(0, 2) : OPTION_LETTERS.slice(0, q.options.length);
      if (!allowedLetters.includes(q.correct)) {
        addIssue(
          'blocking',
          'invalid_answer_key',
          `Answer key "${q.correct}" does not match the available options (${allowedLetters.join(', ')}).`,
          `Choose a valid correct answer from ${allowedLetters.join(', ')}.`
        );
      }
    }

    // 5. Duplicate question stem across exam
    const normStem = normalizeForDuplicateCheck(q.text);
    const matchingIds = stemCounts.get(normStem) ?? [];
    if (normStem && matchingIds.length > 1) {
      addIssue(
        'advisory',
        'duplicate_question',
        `Possible duplicate question text (appears ${matchingIds.length} times in this exam).`,
        'Verify whether this question was imported twice and remove duplicates.'
      );
    }

    // 6. Visual/diagram/table detection requiring human-authored image_description
    const combinedText = [q.text, ...q.options].join(' ');
    const hasVisualMarker = VISUAL_REFERENCE_PATTERNS.some((re) => re.test(combinedText));
    const hasImageAttachment = Boolean(q.imageAttachment?.dataUrl);
    const hasHumanDescription = Boolean((q.imageDescription ?? q.diagramDescription ?? '').trim());

    if ((hasVisualMarker || hasImageAttachment) && !hasHumanDescription) {
      addIssue(
        'blocking',
        'image_description_required',
        hasImageAttachment
          ? 'This question includes an imported image/diagram without a written audio description.'
          : 'This question or its options reference an image, table, or diagram without an audio description.',
        'Write a clear, concise image description by hand so blind candidates can understand the visual content without sight.'
      );
    }

    // 7. Cross-referencing options
    q.options.forEach((opt, idx) => {
      if (CROSS_REFERENCE_PATTERNS.some((re) => re.test(opt))) {
        addIssue(
          'advisory',
          'cross_reference_option',
          `Option ${OPTION_LETTERS[idx]} ("${opt}") references other options.`,
          'Cross-references break if options are shuffled and are hard to hold in memory by ear. Rewrite as a standalone statement.'
        );
      }
    });

    // 8. Symbols, formulas, units, abbreviations, superscripts/subscripts
    const qSymbols = detectUnresolvedSymbols(q.text, Boolean(q.spoken?.trim()), dictionary);
    for (const sym of qSymbols) {
      addIssue(
        'advisory',
        'symbol_or_formula',
        `Question contains symbol/formula "${sym.term}" which speech synthesis may mispronounce.`,
        `Suggested spoken form: "${sym.suggestedSpoken}". Accept to apply or add to the pronunciation dictionary.`,
        {
          term: sym.term,
          suggestedSpoken: sym.suggestedSpoken,
          target: 'question',
        }
      );
    }

    q.options.forEach((opt, idx) => {
      const optSymbols = detectUnresolvedSymbols(
        opt,
        Boolean(q.optionsSpoken?.[idx]?.trim()),
        dictionary
      );
      for (const sym of optSymbols) {
        addIssue(
          'advisory',
          'symbol_or_formula',
          `Option ${OPTION_LETTERS[idx]} contains symbol/formula "${sym.term}".`,
          `Suggested spoken form: "${sym.suggestedSpoken}". Accept or add to the pronunciation dictionary.`,
          {
            term: sym.term,
            suggestedSpoken: sym.suggestedSpoken,
            target: 'option',
            optionIndex: idx,
          }
        );
      }
    });

    // 9. Very long question or options (configurable word limits)
    const qWords = countWords(q.text);
    if (qWords > config.maxQuestionWords) {
      addIssue(
        'advisory',
        'too_long',
        `Question #${qIdx + 1} is ${qWords} words long (limit: ${config.maxQuestionWords} words).`,
        'Long questions strain working memory when heard aloud. Shorten sentences or split background details.'
      );
    }

    q.options.forEach((opt, idx) => {
      const optWords = countWords(opt);
      if (optWords > config.maxOptionWords) {
        addIssue(
          'advisory',
          'too_long',
          `Option ${OPTION_LETTERS[idx]} is ${optWords} words long (limit: ${config.maxOptionWords} words).`,
          'Shorten this option so blind candidates can compare choices quickly by ear.'
        );
      }
    });

    const blockingCount = issues.filter((i) => i.severity === 'blocking').length;
    const advisoryCount = issues.filter((i) => i.severity === 'advisory').length;
    const canApprove = blockingCount === 0;

    if (canApprove) readyToApproveCount += 1;
    if (q.status === 'approved' && canApprove) approvedCount += 1;
    totalBlocking += blockingCount;
    totalAdvisory += advisoryCount;

    // Score per question: starts at 100, -45 per blocking issue, -10 per advisory issue (min 0)
    const qScore = Math.max(0, 100 - blockingCount * 45 - advisoryCount * 10);
    scoreAccumulator += qScore;

    byQuestionId[q.id] = {
      questionId: q.id,
      issues,
      blockingCount,
      advisoryCount,
      canApprove,
      questionWordCount: qWords,
    };
    allIssues.push(...issues);
  });

  const overallScore =
    questions.length > 0 ? Math.round(scoreAccumulator / questions.length) : 100;

  return {
    overallScore,
    totalQuestions: questions.length,
    readyToApproveCount,
    approvedCount,
    blockingCount: totalBlocking,
    advisoryCount: totalAdvisory,
    byQuestionId,
    allIssues,
  };
}
