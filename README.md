# LTECH — AI language tutor

> Work in progress (phase 1: text MVP). Full README at the end of phase 1. Versión en español: [README.es.md](README.es.md).

A personal language tutor that runs a daily session with you, assesses your CEFR level per skill, tracks your
recurring mistakes until you overcome them, and schedules vocabulary with spaced repetition (FSRS).

- **English** in `refinement` mode (near-native fluency, professional and technical English).
- **Italian, French and German** from scratch, guided by CEFR levels.

Stack: Express 5 + PostgreSQL API, Next.js 16 web app, Expo mobile app (phase 2), Python voice service (phase 2),
Docker Compose. Pluggable AI provider: Claude (Anthropic API) or a local model (Ollama).

See [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) (architecture) and [docs/decisiones/](docs/decisiones/) (ADRs).
