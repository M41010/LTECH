# LTECH — AI language tutor

A personal language tutor that runs a daily conversation session with you, assesses your CEFR level per skill,
tracks your recurring mistakes until you overcome them, and turns new expressions into spaced-repetition
flashcards (FSRS).

Built for a native Spanish speaker living in Ireland:

- **English** in *refinement* mode — near-native fluency, sounding natural, professional and technical English
  (cybersecurity, automation, programming, job interviews).
- **Italian, French and German** *from scratch* — a CEFR-guided curriculum (A1 → A2 → B1 → B2 → C1), with explanations in
  Spanish at first and progressively more in the target language as the level rises.

Adding a language is data, not code: one JSON file with its error categories and curriculum.

> Versión en español: [README.es.md](README.es.md).

## Screenshots

The interface is in Spanish (the author's language). Demo data for a fictional account, with the deterministic fake
AI provider.

<p>
  <img src="docs/capturas/conversacion.png" width="49%" alt="Chat session in English: the tutor's replies streamed in, one of them pointing out a recurring mistake">
  <img src="docs/capturas/leccion-oscuro.png" width="49%" alt="Daily Italian lesson in dark mode: title, objective, explanation and examples">
</p>
<p>
  <img src="docs/capturas/resumen.png" width="49%" alt="Session summary: what went well, mistakes with their corrections and new expressions added as flashcards">
  <img src="docs/capturas/progreso.png" width="49%" alt="Progress dashboard: day streak, 90-day activity calendar and CEFR level per skill over time">
</p>
<p>
  <img src="docs/capturas/repaso-movil.png" width="24%" alt="Flashcard review on a phone: the expression, its translation and the four FSRS grade buttons with their intervals">
  <img src="docs/capturas/inicio-movil-oscuro.png" width="24%" alt="Home on a phone in dark mode: English profile with its level and today's session">
</p>

More in [`docs/capturas/`](docs/capturas/) (home and admin pages); `node scripts/capturas.mjs` regenerates them all.

## How a session works

1. **Before** — the API builds the tutor's context: current level, the most frequent active mistakes,
   vocabulary due for review, and today's curriculum unit.
2. **During** — turn-based chat, streamed token by token (SSE). The tutor doesn't break your flow for minor
   slips, but corrects repeated mistakes and those that change the meaning on the spot.
3. **After** — a second model call analyses the transcript and returns **schema-validated JSON**: mistakes
   (each with a stable pattern key), new expressions, strengths, a summary and tomorrow's task. Repeated mistakes
   bump their counter; mistakes absent for 5 analysed sessions become *overcome*; new expressions become flashcards.
4. **Assessment** — an adaptive written placement test when you create a profile, and a **reassessment every 30
   days** (configurable; snooze it for a week or take it early) that starts from your previous levels and shows what
   changed, skill by skill, with examples. Listening stays *pending*; speaking is estimated only if you answer by voice.
5. **Voice (optional)** — dictate instead of typing: the transcript lands in the text box, editable, with the
   words the recogniser was unsure about highlighted; the analysis adds cautious pronunciation notes from them. Every
   tutor message has a *Listen* button, and *Read replies aloud* plays each new reply. Audio is never stored.

## Architecture

```
browser ──► web (Next.js 16) ──/api/* rewrite──► api (Express 5) ──► PostgreSQL (internal network)
                ▲                                    ├──► Claude (Anthropic API)   IA_PROVEEDOR=anthropic
mobile app ─────┘ (Bearer token)                     ├──► Ollama (local model)     IA_PROVEEDOR=ollama
                                                     └──► voz (Whisper + Piper)    optional, internal network
```

| Folder | What it is |
|---|---|
| `api/` | Express 5 + `pg`, TypeScript ESM. Migrations applied on boot, auth, encryption, AI provider abstraction, sessions, analysis. Tests with `tsx --test`. |
| `web/` | Next.js 16 + React 19 + Tailwind 4 + TanStack Query. Tests with Vitest. |
| `web/src/lib/` | **Shared core** — contract types, CEFR helpers, FSRS-6, curriculum helpers. No DOM, no Node, no network, no dependencies; used by the web, the API and the mobile app. |
| `movil/` | Expo SDK 58 + Expo Router app: today's session, streamed tutor chat, flashcard reviews and a daily local reminder. Bearer-token sessions kept in the OS keystore. Logic tested with Vitest. |
| `voz/` | Python 3.12 voice service: speech-to-text with faster-whisper and text-to-speech with Piper, models baked into the image, no internet access. Only the API calls it. Tests with pytest. |

- **Pluggable AI provider** (`api/src/ia/`): Claude (default `claude-opus-5-5`, structured outputs, prompt
  caching, server-side refusal fallbacks), Ollama for a free local model, and a deterministic fake provider for
  tests and keyless development.
- **Versioned prompts** in `api/src/ia/prompts/<use>/vN.md`; every session stores the model and prompt version.
- **FSRS-6** implemented from the published algorithm, verified step by step against `ts-fsrs`.

Details: [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) · API contract: [docs/API.md](docs/API.md) ·
Decisions (ADRs): [docs/decisiones/](docs/decisiones/).

## Security and privacy

The author is a cybersecurity auditor, so this is taken seriously:

- scrypt password hashing (OWASP parameters) plus a local breached-password list; opaque session tokens stored
  only as SHA-256, `HttpOnly`/`SameSite` cookies, idle and absolute expiry, `Origin` checks, login rate limiting
  kept in PostgreSQL with HMAC-keyed rows (survives restarts, shared across API replicas, fails closed — ADR 0019).
- **Several users, no snooping**: invitation-only sign-up, `admin`/`alumno` roles, and no account — not even the
  admin's — can read another one's data; every user can export their data and delete their account.
- **Transcripts are personal data**: encrypted at rest with AES-256-GCM at the application layer, never logged,
  deletable per session.
- Hardened containers (`cap_drop: ALL`, `no-new-privileges`, read-only root filesystems), database on an internal
  network, a non-superuser database role for the API, ports bound to `127.0.0.1` only.

See [SECURITY.md](SECURITY.md), including where transcripts go with each AI provider.

## Quick start

Requirements: Docker with Compose, Node 24 (only for the helper scripts).

```bash
node scripts/preparar-env.mjs     # creates .env with random secrets (keep CLAVE_CIFRADO safe)
docker compose up --build -d
```

Open <http://localhost:3300>, create your account (the first one is the admin's; after it, sign-up is by
invitation only, from `/admin`) and start your first session. By default `IA_PROVEEDOR=falso` (canned replies) so the whole flow works without a key. To use
Claude, set in `.env`:

```bash
IA_PROVEEDOR=anthropic
ANTHROPIC_API_KEY=sk-ant-...
```

…and run `docker compose up -d` again. For a local model: `IA_PROVEEDOR=ollama`, `OLLAMA_MODELO=<model>`,
`docker compose --profile ollama up -d` and `docker compose exec ollama ollama pull <model>`.

**Check the real AI provider in one minute** before your first session: one streamed chat call and one structured
call (the real assessment schema) through the API's own adapter, printing the model, latency and token usage. With
Anthropic it costs a few cents (two short answers at `low` effort); on failure it shows the provider's raw error.

```bash
node scripts/probar-ia.mjs                       # on this machine (needs `npm ci` in api/); reads env and .env
node scripts/probar-ia.mjs --docker              # inside the running api container, with its exact config
node scripts/probar-ia.mjs --todos-los-esquemas  # also the other four structured-output schemas (one call each)
```

It picks Ollama with `IA_PROVEEDOR=ollama` (outside Docker use `OLLAMA_URL=http://localhost:11434`), otherwise
Anthropic when `ANTHROPIC_API_KEY` is set.

**Voice** (speech-to-text with faster-whisper, text-to-speech with Piper, all local and offline):

```bash
docker compose --profile voz up -d --build   # builds the voice image (~1.3 GB, models included)
```

The chat shows the microphone once the voice service answers (`GET /api/capacidades`). Browsers only allow the
microphone on `localhost` or over HTTPS. See [ADR 0011](docs/decisiones/0011-servicio-de-voz.md) and
[ADR 0013](docs/decisiones/0013-integracion-de-la-voz.md). Without the `voz` profile the API simply reports no
voice and the chat stays text-only; `VOZ_URL=` (empty) in `.env` turns voice off entirely.

**Mobile app** (Expo): see [movil/README.md](movil/README.md) to run it against your local stack with Expo Go or a
development build. With the `voz` profile running, the app shows the microphone and *Listen* too.

## Development

```bash
docker compose -f compose.yaml -f compose.dev.yaml up --build --watch   # hot reload
node scripts/ci.mjs                 # lint, types and tests of every folder
node scripts/ci.mjs --api-db        # plus API tests against a throwaway PostgreSQL
node scripts/prueba-humo.mjs URL    # end-to-end smoke test (assessment, chat, lesson, review, progress) against a disposable stack
node scripts/e2e.mjs                # browser tests (Playwright): full user journey, 375 px layout and axe, on a disposable stack
node scripts/capturas.mjs           # README screenshots (docs/capturas/) with demo data, on another disposable stack
```

`node scripts/e2e.mjs` needs Docker: it builds and starts its own stack (Compose project `ltech-e2e`, web on port
3303, `IA_PROVEEDOR=falso`, no voice, random secrets in a temporary env file), runs the tests in [`e2e/`](e2e/) and
always tears everything down (containers, volumes and images). It takes a few minutes, so it is not part of
`ci.mjs`; on GitHub Actions it runs as a separate `e2e` job that uploads the Playwright report on failure.
`node scripts/capturas.mjs` reuses the same disposable-stack code (project `ltech-capturas`, port 3304): it seeds a
fictional account through the API (an English profile with assessments, conversations about cybersecurity work,
mistakes and reviewed flashcards; an Italian profile with lessons), spreads the dates over the last five weeks in
that throwaway database so the charts have history, and saves the screenshots.

The codebase, commits and docs are in Spanish (the author's working language); this README is the exception.

## Roadmap

1. **MVP (done)** — monorepo, Docker Compose, auth, full data model, text sessions, placement test,
   post-session analysis, mistake tracking, seed data for 4 languages.
   - **Ahead of phase 3 (done)** — flashcard reviews: a card-by-card review screen (Again / Hard / Good / Easy,
     keyboard 1–4, each button showing the interval FSRS would give) and a searchable vocabulary list.
   - **Ahead of phase 3 (done)** — the daily lesson: in *from scratch* languages, today's session is a lesson on
     the current curriculum unit (explanation, examples, exercises with folded solutions, a short dialogue) followed
     by guided practice; the analysis decides whether the unit's objectives were met and moves you to the next
     unit. In English, curriculum units pick the register to practise.
2. Voice (faster-whisper + Piper) and the Expo mobile app with daily reminder.
   - **Voice (done)** — a separate local service (`voz/`, ADR 0011) and its integration in the web chat (ADR 0013):
     dictation with editable transcripts and low-confidence words highlighted, cautious pronunciation notes in the
     analysis, and *Listen* / *Read replies aloud* for the tutor's messages. The mobile app has the same voice
     features (ADR 0018): it records M4A/AAC with `expo-audio`, asks for the microphone only after explaining why,
     and deletes every recording and audio file from the phone as soon as it has been sent or played.
   - **Mobile app (done)** — Expo SDK 58 app (`movil/`): home with each language's level, streak, "today's
     session" and due reviews; the text session with the tutor streamed over SSE (`expo/fetch`), resend after a
     failure, end-of-session summary; big-button FSRS reviews; and a daily **local** notification at the time you
     choose, using yesterday's homework as its text. Sessions use a bearer token kept in the Keychain/Keystore,
     typed per client and exempt from the `Origin` check only when no cookie is present (no ambient credentials, no
     CSRF) — see ADR 0014.
3. Full IT/FR/DE curriculum and progress dashboard.
   - **IT/FR/DE curriculum A1–C1 (done)** — ten units per level for each language, each with its objectives; at
     B2, congiuntivo and periodo ipotetico, subjonctif and concordance des temps, Konjunktiv I and II, passive and
     nominal style, plus arguing, negotiating, the news, formal writing and idioms; at C1, nuance and hedging,
     complex subordination, emphasis and rhetoric, summarising and mediating, academic and professional writing,
     job interviews, incident reports, explaining technical decisions, figurative language and regional varieties.
     English has B2 and C1 registers. C2 for Italian, French and German is still to come.
   - **Progress dashboard (done)** — day streak (current and best, counted in your own time zone), a 90-day
     activity calendar, level per skill over time on a CEFR A1–C2 step axis, active vs overcome mistakes per week,
     the most frequent mistake categories, and flashcards by FSRS state with the review success rate. Hand-made SVG
     charts (no charting library), colour-blind-checked palette for light and dark mode, tooltips that also work
     with the keyboard, and a data table behind every chart. Every number comes from plain SQL over unencrypted
     columns: nothing is decrypted to count.
4. Monthly reassessment and multi-user readiness (in progress: invitations and open registration are not done yet).
   - **Monthly reassessment (done)** — 30 days after the last assessment (`REEVALUACION_DIAS`), today's session
     becomes the reassessment, with a "Start" / "Remind me in a week" prompt on the web and the app (it can also be
     taken early). The examiner starts from your previous levels; the result compares each skill before → now
     (up / same / down, shown with arrows and words, not colour alone) with an encrypted comment that quotes the
     test, and the progress dashboard marks reassessments apart from the placement test. Deleting a reassessment
     restores the previous levels — see ADR 0015.
   - **Multi-user (done)** — invitation-only sign-up: the admin creates single-use, expiring links (optionally bound
     to an email; only their SHA-256 is stored) from `/admin` or the console (`node scripts/crear-invitacion.mjs`),
     and sees who has an account, when they joined and when they last used it — never their content. An optional
     `TOKEN_PRIMERA_CUENTA` protects the first (admin) account. Every user can change their password (revoking their
     other web and app sessions), **download all their data** as decrypted, streamed JSON and **delete their account**
     with everything in it, effective immediately (GDPR access, portability and erasure). Integration tests walk every
     endpoint with another user's cookie and bearer token, admin included — see ADR 0016.

## License

Proprietary — all rights reserved. See [LICENSE](LICENSE).
