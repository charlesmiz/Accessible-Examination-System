import { CbtCourse, CbtQuestion } from './types';

/**
 * DEVELOPMENT-ONLY DEMONSTRATION FIXTURES FOR MockCbtConnector.
 *
 * IMPORTANT:
 * - These courses, credentials, and questions are synthetic demonstration values ONLY.
 * - They are NOT connected to UNILORIN or any real university CBT platform.
 * - Strictly NO correct answers, answer keys, marking schemes, or scores exist in
 *   candidate question payloads.
 */

export const DEMO_ENVIRONMENT_LABEL =
  'DEMONSTRATION MODE — NOT CONNECTED TO A UNIVERSITY CBT';

/**
 * Fictitious local demonstration candidate account.
 * Eligible for BCH101; ineligible for CSC003 and ENG001; BUS004 is unavailable.
 */
export const DEMO_CANDIDATE_ACCOUNT = {
  matricNumber: 'DEMO/2026/001',
  password: 'VoiceExam-Demo-2026!',
  candidateRef: 'cand-demo-2026-001',
  displayName: 'Demonstration Candidate',
  eligibleCourseIds: ['course-bch101'],
} as const;

export const DEMO_COURSES: CbtCourse[] = [
  {
    courseId: 'course-csc003',
    courseCode: 'CSC003',
    title: 'Introduction to Computer Science',
    faculty: 'Communication and Information Sciences',
    available: true,
  },
  {
    courseId: 'course-eng001',
    courseCode: 'ENG001',
    title: 'Use of English and Communication Skills',
    faculty: 'Arts',
    available: true,
  },
  {
    courseId: 'course-bus004',
    courseCode: 'BUS004',
    title: 'Principles of Business Management',
    faculty: 'Management Sciences',
    available: false, // Used to test the "examination not currently available" scenario
  },
  {
    courseId: 'course-bch101',
    courseCode: 'BCH101',
    title: 'Introductory Biochemistry',
    faculty: 'Life Sciences',
    available: true,
  },
];

/**
 * Synthetic 10-question demonstration exam for BCH101.
 * Includes:
 * - Standard 4-option MCQs (A-D)
 * - 5-option MCQs (A-E) to verify full Option E accessibility
 * - True/False questions (A-B only)
 * - Spoken overrides for formulas/scientific terms
 * - Human-authored accessible diagram description
 * - ZERO answer keys, ZERO correct flags, ZERO marks/scores
 */
export const DEMO_BCH101_QUESTIONS: CbtQuestion[] = [
  {
    questionId: 'bch101-q01',
    index: 0,
    type: 'mcq',
    text: 'Which cellular organelle is the primary site of adenosine triphosphate production through oxidative phosphorylation?',
    spokenOverride:
      'Which cellular organelle is the primary site of adenosine triphosphate, A-T-P, production through oxidative phosphorylation?',
    options: [
      { optionId: 'bch101-q01-a', label: 'A', text: 'Ribosome' },
      { optionId: 'bch101-q01-b', label: 'B', text: 'Mitochondrion' },
      { optionId: 'bch101-q01-c', label: 'C', text: 'Golgi apparatus' },
      { optionId: 'bch101-q01-d', label: 'D', text: 'Lysosome' },
    ],
  },
  {
    questionId: 'bch101-q02',
    index: 1,
    type: 'mcq',
    text: 'Which strong mineral acid has the chemical formula H2SO4?',
    spokenOverride: 'Which strong mineral acid has the chemical formula H-two-S-O-four?',
    options: [
      { optionId: 'bch101-q02-a', label: 'A', text: 'Hydrochloric acid' },
      { optionId: 'bch101-q02-b', label: 'B', text: 'Nitric acid' },
      { optionId: 'bch101-q02-c', label: 'C', text: 'Sulfuric acid' },
      { optionId: 'bch101-q02-d', label: 'D', text: 'Phosphoric acid' },
    ],
  },
  {
    questionId: 'bch101-q03',
    index: 2,
    type: 'truefalse',
    text: 'True or False: In deoxyribonucleic acid base pairing, adenine pairs with cytosine.',
    spokenOverride: 'In D-N-A base pairing, adenine pairs with cytosine.',
    options: [
      { optionId: 'bch101-q03-a', label: 'A', text: 'True' },
      { optionId: 'bch101-q03-b', label: 'B', text: 'False' },
    ],
  },
  {
    questionId: 'bch101-q04',
    index: 3,
    type: 'mcq',
    text: 'In Michaelis-Menten enzyme kinetics, what does the constant Km represent?',
    spokenOverride: 'In Michaelis-Menten enzyme kinetics, what does the constant K-M represent?',
    imageDescription:
      'A rectangular curve plots reaction velocity on the vertical axis against substrate concentration on the horizontal axis, rising steeply and leveling off near V-max. A dashed line marks half of V-max on the vertical axis and drops down to the label K-M on the horizontal axis.',
    options: [
      { optionId: 'bch101-q04-a', label: 'A', text: 'The maximum velocity of the enzyme reaction' },
      {
        optionId: 'bch101-q04-b',
        label: 'B',
        text: 'The substrate concentration at which reaction velocity is half of Vmax',
        spokenOverride: 'The substrate concentration at which reaction velocity is half of V-max',
      },
      {
        optionId: 'bch101-q04-c',
        label: 'C',
        text: 'The optimum temperature of the enzyme in degrees Celsius',
      },
      {
        optionId: 'bch101-q04-d',
        label: 'D',
        text: 'The total number of active sites on an enzyme molecule',
      },
    ],
  },
  {
    questionId: 'bch101-q05',
    index: 4,
    type: 'mcq',
    text: 'Which of the following amino acids contains a sulfur atom in its side chain? This question has five options, A through E.',
    options: [
      { optionId: 'bch101-q05-a', label: 'A', text: 'Glycine' },
      { optionId: 'bch101-q05-b', label: 'B', text: 'Alanine' },
      { optionId: 'bch101-q05-c', label: 'C', text: 'Serine' },
      { optionId: 'bch101-q05-d', label: 'D', text: 'Leucine' },
      { optionId: 'bch101-q05-e', label: 'E', text: 'Methionine' },
    ],
  },
  {
    questionId: 'bch101-q06',
    index: 5,
    type: 'truefalse',
    text: 'A physiological buffer solution with a pH of 7.4 is slightly alkaline compared to pure neutral water at 25 degrees Celsius.',
    spokenOverride:
      'A physiological buffer solution with a P-H of 7 point 4 is slightly alkaline compared to pure neutral water at 25 degrees Celsius.',
    options: [
      { optionId: 'bch101-q06-a', label: 'A', text: 'True' },
      { optionId: 'bch101-q06-b', label: 'B', text: 'False' },
    ],
  },
  {
    questionId: 'bch101-q07',
    index: 6,
    type: 'mcq',
    text: 'Which carbohydrate has the molecular formula C6H12O6 and serves as the primary substrate for glycolysis?',
    spokenOverride:
      'Which carbohydrate has the molecular formula C-six-H-twelve-O-six and serves as the primary substrate for glycolysis?',
    options: [
      { optionId: 'bch101-q07-a', label: 'A', text: 'Sucrose' },
      { optionId: 'bch101-q07-b', label: 'B', text: 'Glucose' },
      { optionId: 'bch101-q07-c', label: 'C', text: 'Cellulose' },
      { optionId: 'bch101-q07-d', label: 'D', text: 'Glycogen' },
    ],
  },
  {
    questionId: 'bch101-q08',
    index: 7,
    type: 'mcq',
    text: 'Which bond links adjacent amino acids together to form the primary structure of a polypeptide chain?',
    options: [
      { optionId: 'bch101-q08-a', label: 'A', text: 'Glycosidic bond' },
      { optionId: 'bch101-q08-b', label: 'B', text: 'Phosphodiester bond' },
      { optionId: 'bch101-q08-c', label: 'C', text: 'Peptide bond' },
      { optionId: 'bch101-q08-d', label: 'D', text: 'Hydrogen bond' },
    ],
  },
  {
    questionId: 'bch101-q09',
    index: 8,
    type: 'mcq',
    text: 'Which vitamin deficiency is most directly associated with impaired synthesis of collagen and scurvy? This question has five options, A through E.',
    options: [
      { optionId: 'bch101-q09-a', label: 'A', text: 'Vitamin A' },
      { optionId: 'bch101-q09-b', label: 'B', text: 'Vitamin B12' },
      { optionId: 'bch101-q09-c', label: 'C', text: 'Vitamin C' },
      { optionId: 'bch101-q09-d', label: 'D', text: 'Vitamin D' },
      { optionId: 'bch101-q09-e', label: 'E', text: 'Vitamin K' },
    ],
  },
  {
    questionId: 'bch101-q10',
    index: 9,
    type: 'mcq',
    text: 'Which metabolic pathway takes place in the cytoplasm and converts one molecule of glucose into two molecules of pyruvate?',
    options: [
      { optionId: 'bch101-q10-a', label: 'A', text: 'Beta oxidation' },
      { optionId: 'bch101-q10-b', label: 'B', text: 'Glycolysis' },
      { optionId: 'bch101-q10-c', label: 'C', text: 'Urea cycle' },
      { optionId: 'bch101-q10-d', label: 'D', text: 'Citric acid cycle' },
    ],
  },
];
