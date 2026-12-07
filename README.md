# VoiceExam NG — Accessible Offline Audio Exam System (Studio & Station)

**VoiceExam NG** is an offline-first, audio-only examination suite designed for **blind university candidates in Nigeria**. A candidate sits at a laptop wearing headphones and completes multiple-choice and True/False exams independently using home-row keys—never needing a screen or a human reader.

The product is split into **two separate, isolated web apps** sharing one core engine:

- **Exam Studio** (`/studio` or `/studio.html`) — used by **Lecturers**, **Exam Officers**, and **Admins** to create/import exams, verify audio pronunciation and diagram descriptions, approve every question, export AES-256-GCM encrypted `.vxpkg` exam packages, and unseal/score `.vxres` candidate results.
- **Exam Station** (`/station` or `/station.html`) — installed on exam-hall laptops. Ships as a strictly isolated bundle containing **zero** Studio code, **zero** import/editing tools, **zero** answer keys, and **zero** link to Studio.

---

## 1. Running Locally & Offline (PWA)

```bash
npm install
npm run dev      # Local dev server on http://localhost:3000
npm run build    # Production multi-entry PWA build (index.html, studio.html, station.html)
npm run preview  # Serve production build locally
```

- **App Launcher**: `http://localhost:3000/`
- **Exam Studio**: `http://localhost:3000/studio` (or `/studio.html`)
- **Exam Station**: `http://localhost:3000/station` (or `/station.html`)

### Zero Runtime CDN Dependency & Offline PWA
- All JavaScript libraries (`xlsx` / SheetJS, `mammoth`, `lucide-react`, Web Crypto helpers), styles, icons, and sample files are bundled locally—**zero external CDN calls** occur at runtime.
- Install as a desktop PWA via the **Install App Offline** button in the top bar (or browser install prompt). Once loaded once, both Studio and Station run 100% offline.
- Ensure each Station laptop has an **offline OS English speech voice** installed (Windows Speech voices / macOS voices / Linux Speech Dispatcher). VoiceExam NG prefers `en-NG` when available and warns on the Station screen if only online cloud voices are present.

---

## 2. Exam Studio: Local Users & Roles

On first launch, Exam Studio prompts you to create the initial **Admin** account. Passwords are hashed locally with `PBKDF2-SHA256` (210,000 iterations + random salt) and stored in IndexedDB.

| Role | Capabilities |
| :--- | :--- |
| **Lecturer** | Create/edit exams, import questions, fix audio pronunciation & diagram descriptions, add candidates. Cannot approve/export `.vxpkg` packages or import final results. |
| **Exam Officer** | Everything a Lecturer can do, plus officially approve exams, export/regenerate `.vxpkg` packages, import/verify `.vxres` sealed results, and export consolidated marks. |
| **Admin** | Full Exam Officer access plus managing local Studio user accounts and roles. |

> **Honest note on local login:** Because Studio runs completely offline with no backend server, local login prevents accidental role mistakes and casual shared-desk access—it does not protect against someone with full operating-system access inspecting browser IndexedDB.

---

## 3. Question Import Pipeline & Sample Data

Every import follows the strict rule-based pipeline:
`Upload / Paste -> Read -> Convert -> Check -> HUMAN REVIEW -> Approve`

No AI is used during import. Missing answer keys are **never guessed** (they block approval until a human enters them), and visual/diagram references are **never auto-described**.

### Supported Formats (Plugin Architecture in `src/studio/importers/`)
1. **Typed Question Form** — MCQ (2–5 options) and True/False, optional spoken overrides, marks, topic, notes.
2. **Paste Text** — Numbered questions (`1.` / `Q1.`), options `A.`–`E.`, inline `Answer: C` or an end-of-document `Answer Key`.
3. **Excel / CSV (`.xlsx`, `.csv`)** — Locally bundled SheetJS with downloadable `.xlsx` and `.csv` templates. Columns:
   `id, type, question, option_a, option_b, option_c, option_d, option_e, correct, spoken_question, spoken_a..e, image_description, marks, topic`
4. **Word Document (`.docx`)** — Locally bundled Mammoth extractor supporting numbered paragraphs, inline or end Answer Key, **bold/asterisk answer markers**, and embedded raster image extraction (forces a human-written spoken `imageDescription`).
5. **Moodle GIFT (`.gift`, `.txt`)** — MCQ (`=` correct, `~` distractor) and True/False (`{T}`/`{F}`); unsupported types (essay, matching, numerical) are skipped and listed transparently.
6. **Moodle XML (`.xml`)** — `multichoice` and `truefalse` questions with embedded `<file encoding="base64">` raster image extraction; unsupported question types are skipped and reported.

### Included Sample Files (`/sample-data/` & downloadable inside Studio Import Wizard)
- `sample-data/sample-exam-10q.csv` — 10-question exam (8 MCQ + 2 True/False)
- `sample-data/sample-exam-10q.docx` — Identical 10-question exam in valid OOXML Word format
- `sample-data/sample-exam-10q.gift` — Identical 10-question exam in Moodle GIFT
- `sample-data/sample-exam-10q.xml` — Identical 10-question exam in Moodle XML
- `sample-data/messy-warnings-sample.txt` — Deliberately messy file triggering missing answer key, `"See Figure 3 below"` without image description, `"Both A and B"` / `"All of the above"`, symbols (`H2SO4`, `mmol/L`, `m/s²`, `>=`), overly long stem (>45 words), duplicate option text, and an unparseable block.

---

## 4. Audio Readiness Checks & Human Approval

Before an exam can be exported to `.vxpkg`, **every question** must pass human review (`Approved`) with zero blocking issues:

- **Blocking (prevents approval & export):**
  - Missing or invalid answer key
  - Visual/diagram reference (`"See Figure..."`, `"diagram below"`, `"graph above"`, or embedded image) without a human-written `imageDescription`
  - Duplicate options or invalid option count (True/False must have 2 options; MCQ must have 2–5)
- **Advisory (warnings & one-click helpers):**
  - Math/chemistry symbols (`H2SO4`, `mmol/L`, `m/s²`, `≥`, `%`, etc.) with suggested spoken phrasing and one-click addition to the Pronunciation Dictionary
  - Visual phrasing like `"All of the above"` / `"Both A and B"` that increases cognitive load in audio-only exams
  - Long question stems or options (configurable word threshold)
- **Listen Before Approving:** Each question card has per-question and per-option **LISTEN** buttons using the exact same `speechEngine` and Pronunciation Dictionary that Station uses.

---

## 5. Candidate Mode Key Layout (Phase 1 Preserved)

All bindings live in one remappable config (`src/config/keyMap.ts`) and can be remapped on Station for USB number pads or custom keypads:

- **Left Hand (Options):** `A` = Option A, `S` = Option B, `D` = Option C, `F` (tactile bump) = Option D, `G` = Option E (when 5-option MCQ). True/False limits input to A & B.
- **Preview-then-Confirm:** First press plays a unique pitch tone and reads the option (unsaved); second press of the same key confirms and saves immediately.
- **Right Hand (Navigation):** `J` (tactile bump) = Previous, `K` = Repeat Question & Options, `L` = Next, `;` = Status (question number, answered count, time left).
- **Global Controls:** `Spacebar` = Spoken Help Guide, `+` / `-` = Speech Speed, `Enter` (twice in Review stage) = Final Submit.
- **Left-Hand Mode:** Swaps hands cleanly so options sit on the right hand and navigation on the left.

---

## 6. Security Model (Part 4: `.vxpkg` & `.vxres`)

### How Exam Packages (`.vxpkg`, Format v2) Work
1. When an **Exam Officer** exports an Approved exam from Studio:
   - Studio strips all `correct` answer keys, internal `notes`, and Studio private keys from the exam payload.
   - Studio ensures a per-exam **RSA-OAEP (2048-bit, SHA-256)** keypair exists (private key stays inside Studio's IndexedDB; only the **public key** goes in the `.vxpkg` header).
   - Studio generates a random unambiguous **3×4 Exam Code** (e.g., `K7M9-P4X2-R8W5`), derives an **AES-256-GCM** key via **PBKDF2-SHA256 (310,000 iterations + random 16-byte salt)**, computes a **SHA-256 content hash** of the canonical payload, and downloads e.g. `MATH101-2026-1.vxpkg`.
   - The Exam Code is **NOT stored** in the `.vxpkg` file or in Studio. It is shown **ONCE** with a **Copy** button and a **Print Exam Code Slip** button.
   - Optional advisory `notBefore` and `expiresAt` timestamps may be set in the header.
2. When **Station** opens a `.vxpkg` file:
   - Station checks the advisory time window first and refuses to open outside it.
   - Invigilator enters the Exam Code. Wrong attempts display a plain error and increment an attempt counter.
   - Station decrypts in memory only, verifies the SHA-256 `contentHash`, and never displays questions, answer keys, or scores.
   - During the sitting, every confirmed answer and 5-second heartbeat is autosaved to IndexedDB **encrypted with AES-256-GCM** derived from the in-memory Exam Code.
   - After a power cut, the invigilator enters both the **Invigilator PIN** and the **Exam Code** to decrypt and resume with capped disorientation give-back time.
3. When the candidate submits (or time expires / invigilator ends early):
   - Station finalizes a **SHA-256 hash chain** over the entire append-only event log (bound to session ID, exam ID, and candidate ID).
   - Station generates a fresh ephemeral **AES-256-GCM** key, encrypts the answers, timestamps, interruptions, give-back decisions, and chained event log, and wraps that AES key with Studio's **RSA-OAEP public key** into `<COURSE>-<CANDIDATE-ID>.vxres`.
   - Station downloads the `.vxres` file, announces & displays: **"Results saved. Give the file to the exam officer."**, keeps only the unreadable sealed ciphertext for optional re-export, and wipes the decrypted exam and Exam Code from memory and active storage (configurable, default ON).
4. When **Studio** imports one or many `.vxres` files:
   - Studio decrypts using the exam's stored RSA-OAEP private key, verifies AES-GCM authentication, verifies header-to-payload consistency, recomputes the entire SHA-256 event-log hash chain, and checks that every confirmed answer corresponds to logged events.
   - Studio flags each file as **Valid**, **Tampered**, or **Missing Events**, matches candidates against the exam roster, scores against Studio's official answer key, displays the interruption report, and exports consolidated **CSV** and **JSON**.

### Key Management Notes
- **Lost Exam Code:** A `.vxpkg` package cannot be decrypted without its Exam Code. An Exam Officer can click **Regenerate Package with New Exam Code (.vxpkg)** in Studio to issue a new package and new Exam Code while preserving the same exam results keypair.
- **Studio Private Key:** The RSA-OAEP private key lives only in the Studio browser's IndexedDB. Do not clear browser storage on the Studio machine until all `.vxres` files have been imported and final marks exported.

### What IS Protected vs. What Is NOT Protected
- **Protected:**
  - Exam confidentiality in transit (USB drives, local network shares, downloads) before exam day.
  - Answer-key secrecy on Station laptops (answer keys are never shipped to Station).
  - Active session answers at rest in Station IndexedDB (encrypted with AES-256-GCM).
  - Post-submission result confidentiality and tamper-evidence (`.vxres` hybrid RSA-OAEP + AES-256-GCM + SHA-256 event-log hash chain; Station cannot read or modify results after sealing).
- **NOT Protected (Honest Threat-Model Limits):**
  - **Advisory time windows:** `notBefore` and `expiresAt` rely on the Station laptop's local clock, which an operator with OS privileges could change offline.
  - **Live OS / Physical attacks:** VoiceExam Station runs in a standard web browser, not a hardware-locked OS kiosk. During an unlocked exam, someone with physical or root access to the laptop could record audio from the headphone jack or inspect live browser memory.
  - **Studio workstation compromise:** Anyone with OS access to the Exam Officer's Studio workstation can inspect local IndexedDB storage. Physical security and OS user accounts on the Studio laptop remain essential.

---

## 7. Schema & Package Versioning

- **Exam Schema Version (`schemaVersion: 2`):** Backward-compatible migration (`src/data/schemaMigration.ts`) automatically upgrades Phase 1 (`v1`) JSON files on load without breaking existing exams.
- **Encrypted Package Format (`version: 2`, `.vxpkg`)**
- **Sealed Results Format (`version: 1`, `.vxres`)**

---

## 8. Manual Test Checklist

Use this checklist to verify all Phase 1 and Parts 1–4 behaviors end-to-end:

1. **Multi-format clean import parity:**
   - Open `/studio`, create an Admin account, create a new exam (e.g. `GST101`).
   - Import `sample-data/sample-exam-10q.csv`, then test `sample-exam-10q.docx`, `sample-exam-10q.gift`, and `sample-exam-10q.xml`. Confirm each produces the exact same 10 questions (8 MCQ + 2 True/False).
2. **Messy import & Audio Readiness gating:**
   - Paste `sample-data/messy-warnings-sample.txt` into Paste Text import.
   - Verify the unformatted paragraph appears in **Unparsed Blocks** (never guessed).
   - Verify Review screen blocks approval for missing answer key, `"See Figure 3 below"` without `imageDescription`, and duplicate options, and flags symbols (`H2SO4`, `mmol/L`, `m/s²`) and `"Both A and B"` / `"All of the above"`.
   - Fix each issue, click **LISTEN** on questions/options, approve all questions, and confirm Export unlocks only once 100% are Approved.
3. **Encrypted `.vxpkg` export & one-time Exam Code:**
   - In Studio (`Export & Results`), set an optional time window, click **Generate Exam Code & Export .vxpkg**.
   - Verify a `.vxpkg` file downloads, the 3×4 Exam Code is shown once with **Copy** and **Print Exam Code Slip**, and inspecting the `.vxpkg` JSON shows zero plaintext questions and zero answer keys.
   - Test **Regenerate Package with New Exam Code** produces a brand-new code and `.vxpkg`.
4. **Station time-window & wrong-code checks:**
   - Open `/station` (confirm zero Studio UI and zero link to Studio).
   - Load a `.vxpkg` whose `notBefore` is in the future (or `expiresAt` in the past) -> verify Station refuses to open it with a plain error.
   - Load a valid `.vxpkg`, enter a wrong Exam Code twice -> verify plain error message and attempt counter (`Attempt 1`, `Attempt 2`).
5. **Full candidate sitting & `.vxres` sealing:**
   - Enter the correct Exam Code -> verify Station unlocks in memory without showing any questions or answer keys.
   - Run through practice + real exam with headphones and home-row keys (`A/S/D/F`, `J/K/L/;`, `Space`, `+/-`, double-`Enter` in Review).
   - Verify Station automatically downloads `<COURSE>-<CANDIDATE-ID>.vxres`, speaks & displays **"Results saved. Give the file to the exam officer."**, hides all scores/answers, clears decrypted data, and offers **Re-export Sealed Results (.vxres)**.
6. **Power-cut recovery with encrypted IndexedDB autosave:**
   - Start a `.vxpkg` exam, confirm 2 answers, wait 6 seconds (for heartbeat), then close/refresh the browser tab.
   - Reopen `/station` -> verify **Interrupted Exam Detected** appears showing encrypted recovery.
   - Enter Invigilator PIN + wrong Exam Code -> rejected. Enter Invigilator PIN + right Exam Code + 2 min give-back -> resumes at exact question with confirmed answers intact, then submit & seal `.vxres`.
7. **Studio `.vxres` unsealing, scoring & tamper detection:**
   - In Studio (`Package & Results`), import the `.vxres` file(s). Verify **Integrity Status: Valid**, correct score against Studio's answer key, roster match status, interruption report with restored minutes, and CSV/JSON consolidated exports.
   - Duplicate a `.vxres` file in a text editor, alter 1 character inside `crypto.ciphertext` (or alter `header.candidateId`), and import into Studio -> verify Studio flags **Integrity Status: Tampered**.
8. **Full offline test:**
   - Disconnect Wi-Fi / enable DevTools Offline mode. Reload `/studio` and `/station` and run through import, `.vxpkg` export, Station exam delivery, and `.vxres` import with zero network requests.

---

## 9. What Was Not Built & Suggested Next Steps

Clean extension points are marked in the codebase (`src/types/exam.ts`, `src/studio/importers/importerRegistry.ts`, `src/config/keyMap.ts`) for future phases:

- **PDF Import Plugin:** Extracting exam questions from layout-heavy or scanned PDFs reliably offline (requires bundled PDF.js + optional offline OCR).
- **Optional AI-Assisted Import Helper:** An opt-in parser plugin for badly formatted legacy papers—strictly preserving human review & approval gating.
- **Spoken / Theory Answers & Speech-to-Text:** Recording candidate voice answers as local audio blobs for essay/short-answer exams (`QuestionType` extension point in `src/types/exam.ts`).
- **Tactile & Structured Diagram Workflows:** Pairing spoken `imageDescription` with Braille/swell-paper diagram packs and multi-step spatial audio descriptions.
- **Hardware Keypad Profiles:** Pre-built mapping presets for dedicated 10-key USB Braille exam pads.
- **Multi-Station Campus LAN Sync:** Optional local-network server for synchronized exam-hall start/stop and automatic `.vxres` collection without internet.
