import { ExamDefinition, KeyMapConfig } from '../types/exam';

/**
 * Built-in 10-question sample exam for Nigerian university candidates.
 * Includes:
 * - Nigerian general knowledge & academic foundation questions
 * - Biochemistry questions with chemical/math `spoken` overrides (H2SO4, C6H12O6, Km, ATP)
 * - 3 True/False questions (exceeding the minimum of 2)
 * - Optional `audio` schema field demonstrated (omitted or undefined falls back to TTS)
 */
export const SAMPLE_EXAM: ExamDefinition = {
  id: 'ng-uni-sample-2026',
  title: 'General Studies & Introductory Biochemistry (Sample University Exam)',
  durationMinutes: 30,
  instructions:
    'This examination contains 10 questions, including multiple-choice and True or False questions. Listen carefully to each question and press an answer key once to preview, then press the same key again to confirm.',
  questions: [
    {
      id: 'q1',
      type: 'mcq',
      text: 'Which city became the official Federal Capital Territory of Nigeria in December 1991?',
      options: ['Lagos', 'Abuja', 'Kaduna', 'Enugu'],
      correct: 'B',
    },
    {
      id: 'q2',
      type: 'mcq',
      text: 'In cellular biochemistry, what is the primary energy currency molecule produced during oxidative phosphorylation?',
      spoken:
        'In cellular biochemistry, what is the primary energy currency molecule produced during oxidative phosphorylation?',
      options: ['Glucose (C6H12O6)', 'Adenosine triphosphate (ATP)', 'Lactic acid', 'Cholesterol'],
      optionsSpoken: [
        'Glucose, C-six-H-twelve-O-six',
        'Adenosine triphosphate, A-T-P',
        'Lactic acid',
        'Cholesterol',
      ],
      correct: 'B',
    },
    {
      id: 'q3',
      type: 'truefalse',
      text: 'True or False: The River Niger and the River Benue meet at Lokoja in Kogi State.',
      options: ['True', 'False'],
      correct: 'A',
    },
    {
      id: 'q4',
      type: 'mcq',
      text: 'Which strong mineral acid has the chemical formula H2SO4?',
      spoken: 'Which strong mineral acid has the chemical formula H-two-S-O-four?',
      options: ['Hydrochloric acid', 'Nitric acid', 'Sulfuric acid', 'Phosphoric acid'],
      correct: 'C',
    },
    {
      id: 'q5',
      type: 'mcq',
      text: 'In Michaelis-Menten enzyme kinetics, what does the constant Km represent?',
      spoken: 'In Michaelis-Menten enzyme kinetics, what does the constant K-M represent?',
      options: [
        'The maximum velocity of the enzyme reaction',
        'The substrate concentration at which reaction velocity is half of Vmax',
        'The optimum temperature of the enzyme in degrees Celsius',
        'The total number of active sites on an enzyme molecule',
      ],
      optionsSpoken: [
        'The maximum velocity of the enzyme reaction',
        'The substrate concentration at which reaction velocity is half of V-max',
        'The optimum temperature of the enzyme in degrees Celsius',
        'The total number of active sites on an enzyme molecule',
      ],
      correct: 'B',
    },
    {
      id: 'q6',
      type: 'truefalse',
      text: 'True or False: In DNA base pairing, adenine pairs with cytosine.',
      spoken: 'True or False: In D-N-A base pairing, adenine pairs with cytosine.',
      options: ['True', 'False'],
      correct: 'B',
    },
    {
      id: 'q7',
      type: 'mcq',
      text: 'Which Nigerian author won the 1986 Nobel Prize in Literature?',
      options: ['Chinua Achebe', 'Wole Soyinka', 'Chimamanda Ngozi Adichie', 'Ben Okri'],
      correct: 'B',
    },
    {
      id: 'q8',
      type: 'mcq',
      text: 'Which organelle is the primary site of the citric acid cycle (Krebs cycle) in eukaryotic cells?',
      options: ['Ribosome', 'Golgi apparatus', 'Mitochondrion', 'Lysosome'],
      correct: 'C',
    },
    {
      id: 'q9',
      type: 'truefalse',
      text: 'True or False: A buffer solution with a pH of 7.4 is slightly alkaline compared to pure neutral water.',
      spoken:
        'True or False: A buffer solution with a P-H of 7 point 4 is slightly alkaline compared to pure neutral water.',
      options: ['True', 'False'],
      correct: 'A',
    },
    {
      id: 'q10',
      type: 'mcq',
      text: 'Which regional economic bloc has its headquarters in Abuja, Nigeria?',
      options: [
        'Southern African Development Community',
        'East African Community',
        'Economic Community of West African States (ECOWAS)',
        'Arab Maghreb Union',
      ],
      optionsSpoken: [
        'Southern African Development Community',
        'East African Community',
        'Economic Community of West African States, Ek-oh-wass',
        'Arab Maghreb Union',
      ],
      correct: 'C',
    },
  ],
};

/**
 * Generates the guided 3-question practice round tailored to the candidate's
 * active key layout (Standard vs Left-Hand mode). Practice answers are NEVER
 * saved into actual exam results.
 */
export function buildPracticeExam(keyMap: KeyMapConfig): ExamDefinition {
  const b = keyMap.bindings;
  const bumpOptionText = keyMap.leftHandMode
    ? `Find the raised bump on the key under ${b.OPTION_A.fingerDescription}. That is Option A. Your middle, ring, and little fingers on the same hand are Options B, C, and D.`
    : `Find the raised bump on the key under ${b.OPTION_D.fingerDescription}. That is Option D. Moving outward on the same hand, your middle finger is Option C, your ring finger is Option B, and your little finger is Option A.`;

  return {
    id: 'guided-practice-round',
    title: 'Guided Practice Round',
    durationMinutes: 10,
    instructions: `Practice round. None of these practice answers are graded. ${bumpOptionText} Press an option key once to hear a tone and preview it, then press the same key a second time to confirm your choice.`,
    questions: [
      {
        id: 'p1',
        type: 'mcq',
        text: 'Practice 1: Feel the raised bump under your index finger. Try previewing an option, then press the same key again to select the capital of Nigeria.',
        spoken: `Practice question 1. ${bumpOptionText} Try pressing an answer key once to preview it, then press the same key again to select: What is the capital of Nigeria?`,
        options: ['Kano', 'Abuja', 'Ibadan', 'Port Harcourt'],
        correct: 'B',
      },
      {
        id: 'p2',
        type: 'mcq',
        text: 'Practice 2: Practice changing an answer and using navigation keys. Which key repeats the question?',
        spoken: `Practice question 2. You moved forward using ${b.NEXT_QUESTION.fingerDescription}. To hear a question again, press ${b.REPEAT_QUESTION.fingerDescription}. To check status and time left, press ${b.STATUS.fingerDescription}. Now select an answer, then try changing it to another option: How many days are in a week?`,
        options: ['Five', 'Six', 'Seven', 'Eight'],
        correct: 'C',
      },
      {
        id: 'p3',
        type: 'truefalse',
        text: 'Practice 3 (True or False): On True or False questions, only Option A for True and Option B for False are used. Nigeria is in West Africa.',
        spoken: `Practice question 3. This is a True or False question. Use ${b.OPTION_A.fingerDescription} for True, or ${b.OPTION_B.fingerDescription} for False. If you press Option C or D, the system will remind you there are only two options. Statement: Nigeria is in West Africa.`,
        options: ['True', 'False'],
        correct: 'A',
      },
    ],
  };
}
