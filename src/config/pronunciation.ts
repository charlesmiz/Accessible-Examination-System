import { PronunciationEntry } from '../types/exam';

/**
 * Default pronunciation dictionary tailored for Nigerian university examinations,
 * biochemistry/chemistry notation, and common acronyms so SpeechSynthesis reads
 * them clearly without spelling errors or awkward syllable merges.
 */
export const DEFAULT_PRONUNCIATION_DICTIONARY: PronunciationEntry[] = [
  { term: 'H2SO4', spoken: 'H-two-S-O-four' },
  { term: 'H2O', spoken: 'H-two-O' },
  { term: 'CO2', spoken: 'C-O-two' },
  { term: 'O2', spoken: 'O-two' },
  { term: 'C6H12O6', spoken: 'C-six-H-twelve-O-six' },
  { term: 'NaCl', spoken: 'sodium chloride, N-A-C-L' },
  { term: 'ATP', spoken: 'A-T-P' },
  { term: 'ADP', spoken: 'A-D-P' },
  { term: 'NADH', spoken: 'N-A-D-H' },
  { term: 'DNA', spoken: 'D-N-A' },
  { term: 'RNA', spoken: 'R-N-A' },
  { term: 'mRNA', spoken: 'messenger R-N-A' },
  { term: 'pH', spoken: 'P-H' },
  { term: 'Km', spoken: 'K-M' },
  { term: 'Vmax', spoken: 'V-max' },
  { term: 'ECOWAS', spoken: 'Ek-oh-wass' },
  { term: 'JAMB', spoken: 'Jamb' },
  { term: 'NUC', spoken: 'N-U-C' },
  { term: 'UNILAG', spoken: 'You-nee-lag' },
  { term: 'ABU', spoken: 'A-B-U' },
  { term: '≠', spoken: 'is not equal to' },
  { term: '≥', spoken: 'is greater than or equal to' },
  { term: '≤', spoken: 'is less than or equal to' },
  { term: '°C', spoken: 'degrees Celsius' },
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Applies the active pronunciation dictionary to text right before speech synthesis.
 * Matches longer terms first so e.g. `H2SO4` is replaced before `H2O`.
 */
export function applyPronunciationDictionary(
  text: string,
  dictionary: PronunciationEntry[]
): string {
  if (!text || !dictionary.length) {
    return text;
  }

  const sorted = [...dictionary]
    .filter((entry) => entry.term.trim().length > 0 && entry.spoken.trim().length > 0)
    .sort((a, b) => b.term.length - a.term.length);

  let processed = text;
  for (const entry of sorted) {
    const escaped = escapeRegex(entry.term.trim());
    // Use word boundaries when the term starts/ends with alphanumeric characters
    const startsWord = /^[A-Za-z0-9]/.test(entry.term.trim());
    const endsWord = /[A-Za-z0-9]$/.test(entry.term.trim());
    const pattern = `${startsWord ? '\\b' : ''}${escaped}${endsWord ? '\\b' : ''}`;
    const regex = new RegExp(pattern, 'g');
    processed = processed.replace(regex, entry.spoken.trim());
  }

  return processed;
}
