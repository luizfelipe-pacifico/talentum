# Best Practices and Development Guide

This document is the single development reference for Talentum: how the repository is organized, the engineering and documentation rules every change follows, and the practical guide to installing, configuring, running, testing and contributing to the project. It must evolve with the product requirements, architecture and technology stack. Statements carry the status labels defined in [README.md](README.md#status-labels). The architecture itself is described in [ARCHITECTURE.md](ARCHITECTURE.md), security rules in [SECURITY.md](SECURITY.md), the local schema in [DATABASE.md](DATABASE.md), interface rules in [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md), product scope in [PRODUCT.md](PRODUCT.md) and delivery order in [ROADMAP.md](ROADMAP.md).

## Contents

- [Repository state](#repository-state)
- [Project organization](#project-organization)
- [Documentation rules](#documentation-rules)
- [Product and planning](#product-and-planning)
- [Repository and dependencies](#repository-and-dependencies)
- [Icons and assets](#icons-and-assets)
- [Requirements and installation](#requirements-and-installation)
- [Environment and configuration files](#environment-and-configuration-files)
- [Commands](#commands)
- [Running locally](#running-locally)
- [Docker](#docker)
- [Local database workflow](#local-database-workflow)
- [Cloudflare development](#cloudflare-development)
- [Design tooling and agent skills](#design-tooling-and-agent-skills)
- [Tests](#tests)
- [Bug fixes and regression tests](#bug-fixes-and-regression-tests)
- [Git hooks](#git-hooks)
- [Automated quality](#automated-quality)
- [Branches and review](#branches-and-review)
- [Commits](#commits)
- [Implementation flow](#implementation-flow)
- [Security](#security)
- [Configuration and operations](#configuration-and-operations)
- [Releases](#releases)
- [Desktop packages](#desktop-packages)
- [Definition of done](#definition-of-done)
- [References](#references)

## Repository state

Status: **Current** (pre-alpha). What exists and what does not is owned by [ROADMAP.md, Current state](ROADMAP.md#current-state-pre-alpha); the directory tree is in [ARCHITECTURE.md §1.4](ARCHITECTURE.md#14-repository-layout). In short: the local Next.js application in `src/` (UI and local API under `src/app/api`, server-only code in `src/server`), the Electron shell in `electron/`, the landing page and BFF in `apps/web/`, and the Cloudflare Worker in `cloudflare/`.

## Project organization

Status: **Current**. The directory tree, with the responsibility of each top-level path, is in [ARCHITECTURE.md §1.4](ARCHITECTURE.md#14-repository-layout). The repository has no `packages/` directory and no `turbo.json`; `.github/` holds the CI workflow (`.github/workflows/ci.yml`) and the community files, and `LICENSE` is at the root.

### Organization rules

- There are two Next.js applications, and only two: the local application rooted at the repository root and the public landing page in `apps/web`. `apps/web` must stay free of Electron, Prisma/SQLite, parsers and the financial domain. Do not add further applications without an ADR.
- Keep one Next.js configuration per Next.js application: `next.config.ts` at the repository root for the local application and `apps/web/next.config.ts` for the landing page.
- The current source layout is layer-based: `src/server` (server-only code), `src/lib` (client utilities), `src/components` and `src/hooks`. Extend these directories rather than creating parallel trees.
- Keep entry points (route handlers, pages, Electron main) thin and move business rules into independently testable modules, as `src/server/dashboard-metrics.ts` does.
- All tests live in `tests/` as `*.test.mjs` files, matched by the `pnpm test` glob; regression tests live in `tests/regression/`. Do not place tests beside their sources, because the test runner would not find them.
- Store architectural decision records under `docs/decisions/` as described in [Documentation rules](#documentation-rules).
- Never store secrets in configuration, fixtures, examples, logs or documentation.
- Do not create empty directories in advance. Add each directory when it has a real responsibility.
- Before creating a new file or directory, check whether an equivalent one already exists and reuse or extend it instead of duplicating structure. Do not create empty directories or speculative abstractions.
- Markdown at the repository root is limited to `README.md`, `CLAUDE.md` and `AGENTS.md`. Every other Markdown document belongs in `docs/`; do not create per-app READMEs or instruction files. The only exception is `.claude/skills/` and `.claude/agents/`, because Claude Code discovers skills only at that path (see [Design tooling and agent skills](#design-tooling-and-agent-skills)).
- Keep a single local `.env` and its secret-free `.env.example` at the repository root. The Worker's own development secrets are the documented exception, in the ignored `cloudflare/.dev.vars` with the synthetic `cloudflare/.dev.vars.example`. Do not create other environment files inside individual directories unless the architecture is deliberately changed and documented.

### Layer-based vs. feature-based organization

There are two common ways to group source code, and the right choice depends on project size:

- **Layer-based** (package-by-type): files are grouped by technical role (`controllers/`, `models/`, `services/`). Simple and fine for small projects, but related code for a single feature ends up scattered across many folders as the app grows.
- **Feature-based** (package-by-feature or domain-driven): files are grouped by business capability (for example `modules/billing/`, `modules/auth/`), with each feature folder holding its own logic, tests and types. This keeps related code together, reduces merge conflicts between contributors and scales better with team size.

**Current:** Talentum's local application is layer-based (`src/server`, `src/lib`, `src/components`, `src/hooks`), which fits its present size.

**Planned:** as financial modules (import, categorization, reconciliation, obligations) grow, group them by capability. Start each module with a flat, simple internal structure and add sub-layers only once a module is large enough to need them. Do not pre-create layered scaffolding for empty modules; moving to feature-based modules is a deliberate, documented change, not something to start speculatively.

### Naming and depth conventions

- Use short, descriptive, unambiguous names (`email-templates`, not `templates`); avoid vague suffixes like `new`, `final` or `v2`.
- Keep folder nesting shallow; three or four levels deep is a reasonable ceiling before it should be reconsidered.
- Use consistent casing per ecosystem convention (`kebab-case` for folders and files in JS/TS) and keep it uniform. Product route segments and some script names are in Portuguese (for example `/extratos`, `scripts/gerar-estados.mjs`) and stay as they are in code.
- Give every top-level folder a single, clear responsibility; do not mix source code, documentation, configuration and generated assets in the same directory.

## Documentation rules

Rule.

- Documentation is part of the change: every material change updates the affected document in the same change set (see `CLAUDE.md`).
- Documents are few and comprehensive. Extend an existing document before creating a new one; create a new one only for a genuinely new responsibility, and update `docs/README.md` whenever a document is added, removed, renamed or changes responsibility.
- File names in `docs/` are uppercase English: `README.md`, `ARCHITECTURE.md`, `SECURITY.md`, `DATABASE.md`, `DESIGN-SYSTEM.md`, `PRODUCT.md`, `ROADMAP.md`, `BEST_PRACTICES.md`, `MEMORY-AI.md` and `ARCA-VISION.md`.
- ADRs live in `docs/decisions/` and are named `NNNN-kebab-case.md` with a sequential four-digit number (for example `0001-web-hosting.md`). Record meaningful alternatives and consequences there.
- Content is written in English. Portuguese UI copy, route segments and code identifiers are quoted exactly as they appear in code.
- Mark every statement of state as **Current**, **Planned** or **Open**; never present planned work as implemented.
- Documentation must let contributors understand, reproduce, test and review the change without disclosing secrets, personal data, local paths or infrastructure metadata.
- Update the root `README.md` when setup, commands, product scope or onboarding change.

## Product and planning

- Record the problem, target audience, constraints and expected outcome before implementation.
- Split large requirements into small, independently verifiable deliveries.
- Define objective acceptance criteria for every feature.
- Record important architectural decisions and their trade-offs.

## Repository and dependencies

- Keep `README.md` synchronized with setup, commands, configuration and behavior.
- Declare and lock dependencies through `package.json` and `pnpm-lock.yaml`; the package manager is pinned with `packageManager` (`pnpm@11.1.2`) and the Node.js floor with `engines` (`>=22.13.0`).
- Do not rely on globally installed packages or undocumented machine state.
- Keep deploy-specific configuration in environment variables and provide a secret-free `.env.example`.
- Do not version generated artifacts, caches, installed dependencies, local databases or personal editor settings.

### Dependencies confirmed against the source document

Status: **Current** for what is installed; usage noted per item.

- Next.js App Router, React, Electron, Prisma (through the libSQL adapter, [ADR 0009](decisions/0009-local-vault-and-encrypted-database.md)) and PDF.js (`pdfjs-dist`, used by the PDF import in an isolated worker thread, [ADR 0006](decisions/0006-pdf-import.md)) are installed and used. Tailwind CSS is installed and wired into PostCSS but not imported anywhere; the interface is hand-written CSS.
- The generic "Node-OFX" had been made concrete as `ofx-data-extractor`. When Feature 4 was implemented the library proved unsuitable: it fails on OFX 1.x/SGML, the format Brazilian banks export, and normalizes money to `number`, which [DATABASE.md](DATABASE.md) forbids. The dependency was **removed** and replaced by an own bounded reader in `src/server/import/ofx.ts`; the decision, with alternatives and consequences, is [ADR 0002](decisions/0002-own-ofx-parser.md).
- AES-256-GCM uses `node:crypto` and needs no extra library.
- **Planned:** Workers AI and Ollama are future HTTP integrations and need no SDK now.
- **Current:** `electron-builder` is the packager for the Windows NSIS installer, the macOS DMG and ZIP, and the Linux AppImage and `deb` ([ADR 0004](decisions/0004-electron-packaging.md)).

## Icons and assets

- Use [Bootstrap Icons](https://icons.getbootstrap.com/) for interface icons instead of mixing icon sets, hand-drawn SVGs or assets copied from unrelated sites. **Current:** `bootstrap-icons` is the only icon dependency; the former `lucide-react` dependency has been removed.
- Bootstrap Icons is distributed under the MIT License. Keep its source and license traceable when assets are copied into the repository (the landing page icon map is generated from the package by `pnpm lp:icones`).
- When Bootstrap Icons genuinely lacks the required symbol, install and use Lucide (`lucide-react`, ISC License) for that icon and record it in the icon exceptions table in [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md). **Planned on need:** Lucide is not installed today.
- New flat illustrations are generated with Gemini through the Claude in Chrome extension, moved from the Downloads folder into `design/`, and vectorized to SVG with a transparent background before use; the full process is in [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md).
- Brand marks and state illustrations are generated from versioned sources (`pnpm marca:gerar`, `pnpm estados:gerar`); every theme-specific asset must exist for both light and dark themes. See [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md).

## Requirements and installation

Requirements:

- Node.js 22.13 or later (required for native type stripping and `node:sqlite` in tests);
- pnpm 11.1.2;
- Git;
- Docker Desktop or Docker Engine with Compose, for the container flow;
- Windows or Linux for the initial targets.

Install:

```bash
pnpm install
cp .env.example .env
pnpm prisma:generate
pnpm prisma:migrate
pnpm hooks:install
```

Never copy real values into `.env.example`. The local `.env` must not be versioned.

## Environment and configuration files

Status: **Current**.

| File | Responsibility | Versioned |
| --- | --- | --- |
| `.env` | local SQLite URL, SQLite path inside Docker, and the landing page/BFF access to the Worker | no |
| `.env.example` | the same names with synthetic placeholders | yes |
| `cloudflare/.dev.vars` | the Worker's own development secrets | no |
| `cloudflare/.dev.vars.example` | Worker variable names with synthetic placeholders | yes |
| `cloudflare/wrangler.jsonc` | `DB` binding, D1 `database_id` and public variables | yes |

The full list of variables, with kind, purpose and location in every environment, is in [ARCHITECTURE.md §3.7](ARCHITECTURE.md#37-configuration-variables-names-and-locations). What matters for local development (names only; values never appear in documentation):

- `DATABASE_URL` is the host SQLite database, resolved relative to `prisma/`. The default used by the dev script is `file:../temp/talentum-local.db`, that is `temp/talentum-local.db` at the repository root, which Git ignores.
- `DOCKER_DATABASE_URL` is the path inside the `talentum-local` container and must point into the `talentum-data` volume. Both exist because the host `temp/` directory does not exist inside the image; changing it without changing the Compose volume leaves the database outside the volume, and the data does not survive container recreation.
- `CLOUDFLARE_API_BASE_URL` is the Worker as seen from the host (the local `pnpm cloudflare:dev` Worker in development; in production the public Worker URL is configured in the Vercel runtime, not in `.env`).
- `DOCKER_CLOUDFLARE_API_BASE_URL` is the same Worker as seen from inside the `talentum-web` container (`host.docker.internal`), for the same reason as the two SQLite URLs.
- `CLOUDFLARE_BFF_SHARED_SECRET` authenticates the landing page BFF to the Worker and must be identical to the Worker's `BFF_SHARED_SECRET`; a mismatch makes every Worker route answer 403.

`CLOUDFLARE_API_BASE_URL` and `CLOUDFLARE_BFF_SHARED_SECRET` are the landing page's only access to the edge. No financial data is configured in or travels through the edge: D1 is accessed only by the Worker. The landing page reads the root `.env` even when it runs from `apps/web` (`process.loadEnvFile` in `apps/web/next.config.ts`); variables already set in the environment take precedence. In `cloudflare/.dev.vars`, `PUBLIC_WEB_URL` and `ALLOWED_ORIGIN` point to the local landing page and override the production values during `wrangler dev`. Secret handling and production Worker secrets are covered in [SECURITY.md](SECURITY.md).

## Commands

Status: **Current**. This table lists every script in the root `package.json`.

| Command | Current behavior |
| --- | --- |
| `pnpm dev` | runs `scripts/dev.mjs`: frees port 3000, waits for it, removes `.next` and starts `next dev` on `127.0.0.1:3000`. Migrations are applied by the backend at unlock, through the encrypted connection |
| `pnpm dev:all` | runs `scripts/dev-all.mjs`: opens Electron on `http://localhost:3000`, attaching to a server that already answers or starting its own |
| `pnpm dev:web` | runs `next dev` for the landing page in `apps/web`, bound to `127.0.0.1:3100` |
| `pnpm desktop:prepare` | runs `scripts/desktop-prepare.mjs`: `prisma generate`, a standalone `next build` and a copy of `.next/static` and `public/` into the standalone output |
| `pnpm desktop:build:win` | `desktop:prepare`, then `electron-builder --win nsis --x64` into the ignored `release/` directory (unsigned) |
| `pnpm desktop:build:linux` | `desktop:prepare`, then `electron-builder --linux AppImage deb --x64` into `release/` (unsigned) |
| `pnpm desktop:smoke` | runs `scripts/desktop-smoke.mjs` against the package in `release/` (see [Desktop packages](#desktop-packages)) |
| `pnpm release:keygen --out <file>` | generates the Ed25519 release key; the private key goes only to `<file>` outside the repository, the public key is printed (see [Release key](#release-key)) |
| `pnpm release:manifest create\|sign\|verify …` | builds, signs or checks `talentum-release-manifest.json` (see [Release manifest](#release-manifest)) |
| `pnpm instalador:gerar` | regenerates the installer screens in `packaging/instalador/` (see DESIGN-SYSTEM, Installer screens) |
| `pnpm desktop:build:mac` | on a Mac only: `desktop:prepare`, then `electron-builder --mac dmg zip` for the Mac's own architecture (`arm64` on Apple silicon, `x64` on Intel) into `release/`; unsigned and not notarized without an Apple Developer ID |
| `pnpm docker:build` | builds the isolated images of the local application and the landing page |
| `pnpm docker:up` | builds and starts the application on `127.0.0.1:3000` and the landing page on `127.0.0.1:3100` |
| `pnpm docker:up:detached` | starts both services in the background and waits for their healthchecks |
| `pnpm docker:down` | stops the containers without deleting the SQLite volume |
| `pnpm build` | runs `next build` for the local application |
| `pnpm start` | serves the build with `next start` on port 3000 |
| `pnpm lint` | runs the Biome linter (`biome lint .`) with the rules in `biome.json` |
| `pnpm format` | formats the code with Biome (`biome format --write .`); see Automated quality before running it on the whole tree |
| `pnpm format:check` | reports files whose formatting differs from `biome.json`, without changing them |
| `pnpm typecheck` | regenerates the Prisma Client only when the schema changed, then runs `tsc --noEmit` |
| `pnpm test` | runs `node --experimental-strip-types --test "tests/**/*.test.mjs"` |
| `pnpm test:e2e` | runs the Playwright end-to-end tests in `tests/e2e/` against an isolated server (see Tests) |
| `pnpm test:e2e:install` | downloads the Chromium build Playwright uses (once per machine) |
| `pnpm test:manual` | starts the isolated server (fresh encrypted database, `127.0.0.1:3210`, vault created with the synthetic test password) for manual testing through the Claude in Chrome extension |
| `pnpm prisma:generate` | runs `prisma generate` |
| `pnpm prisma:validate` | runs `prisma validate` |
| `pnpm prisma:migrate` | runs `scripts/migrate-dev.mjs`: `prisma migrate dev` against a disposable plaintext scratch database in `temp/`, to create a new migration folder; the encrypted database receives it at the next unlock |
| `pnpm lp:lut` | generates Talentum's default image LUT (`.cube`), matching the landing page's CSS and SVG image filter |
| `pnpm lp:icones` | generates the landing page SVG icon map from `bootstrap-icons` |
| `pnpm lp:telas` | generates the 640 px variants of the screenshots shown on the landing page |
| `pnpm cloudflare:dev` | starts the Worker with local D1 (`wrangler dev`) |
| `pnpm cloudflare:build` | validates and bundles the Worker without publishing (`wrangler deploy --dry-run`) |
| `pnpm cloudflare:types` | generates Worker binding types (`wrangler types`) |
| `pnpm cloudflare:migrations:list:local` | lists pending migrations on local D1 |
| `pnpm cloudflare:migrations:apply:local` | applies migrations to local D1 |
| `pnpm cloudflare:migrations:list:remote` | lists pending migrations on remote D1 |
| `pnpm cloudflare:migrations:apply:remote` | applies reviewed migrations to remote D1 |
| `pnpm cloudflare:deploy` | publishes the Worker (requires an authenticated Wrangler) |
| `pnpm cloudflare:test` | runs only `tests/cloud-contracts.test.mjs` (Worker contracts, runtime migration and landing page isolation) |
| `pnpm web:typecheck` | type-checks the isolated landing page/BFF |
| `pnpm web:build` | builds the isolated landing page intended for Vercel |
| `pnpm hooks:install` | runs `scripts/install-hooks.mjs`: sets `core.hooksPath` to `.githooks/` and marks the hooks executable (typecheck and tests before commit and push) |
| `pnpm marca:gerar` | generates the vector brand (light, dark and seal SVG) and the `.ico` files for the app, the landing page and the window |
| `pnpm estados:gerar` | generates the per-theme state illustrations from the masters in `design/estados-vetor/` |

The landing page has its own scripts in `apps/web/package.json`; run it on the host with `pnpm dev:web` (port 3100). The system and the landing page never share a port: the system answers on 3000 and the landing page only on 3100. The former `/lp` preview route inside the system was removed so the two are never confused (`tests/regression/lp-own-port.test.mjs`). Commands that publish or change remote resources (`cloudflare:deploy`, `cloudflare:migrations:apply:remote`) run only when explicitly requested, per `CLAUDE.md`.

## Running locally

Status: **Current**.

- The local database is encrypted and opens only with the local password ([ADR 0009](decisions/0009-local-vault-and-encrypted-database.md)). The first time you open `http://127.0.0.1:3000` the app asks you to create the password ("Proteja seus dados") and shows a recovery code once; an existing plaintext database in `temp/` is encrypted in that step. After that, every start shows "Desbloquear o Talentum". Pending migrations, including the destructive-migration gate (`TALENTUM_VERIFIED_BACKUP_ID`), are applied by the backend at unlock.
- `scripts/dev.mjs` terminates whatever process holds port 3000 (on Windows via `netstat`/`taskkill`, elsewhere via `lsof`/`kill`), waits up to five seconds for the port to be free, removes `.next` and starts `next dev` bound to `127.0.0.1:3000`. It no longer runs `prisma migrate deploy`, which would create a plaintext database beside the vault.
- Electron runs on the host and points to `http://localhost:3000`, both for `pnpm dev` and for the server started by Compose. `TALENTUM_URL` overrides the address when necessary.
- `pnpm dev:all` checks `GET /api/health/live` first. When the local backend already answers, the window attaches to it and no new server starts; closing the window in that mode does not stop the container or the other terminal. When nothing answers, the script starts the server and stops it together with the window.
- `pnpm start` runs `next start` on the host.

### Ports shared with other projects

Talentum's servers listen only on IPv4 loopback (`127.0.0.1`). Another local server started with `--hostname localhost` can hold the same port on IPv6 (`[::1]`), and the browser, which tries IPv6 first when resolving `localhost`, opens that other project. When `http://localhost:<port>` shows a page that is not Talentum, use `http://127.0.0.1:<port>` or stop the other server. To see who is listening, use `Get-NetTCPConnection -LocalPort 3000,3001,3100 -State Listen` on Windows or `lsof -iTCP -sTCP:LISTEN` on Linux.

## Docker

Status: **Current**. Docker is a **development tool only**. It is not a self-hosting option and not a way to distribute Talentum to people: the desktop installers for Windows, Linux and macOS never require Docker and never will ([ADR 0004](decisions/0004-electron-packaging.md), [ADR 0009](decisions/0009-local-vault-and-encrypted-database.md)).

- `compose.yaml` defines two services: `talentum-local` (the local backend and desktop interface) published on `127.0.0.1:3000`, and `talentum-web` (only the landing page/BFF from `apps/web`) published on `127.0.0.1:3100`. Both have healthchecks and `restart: unless-stopped`.
- `Dockerfile` (local application) uses an Ubuntu 24.04 base with Node.js 22 copied from the official image, runs as a non-root user, installs only the system packages needed for TLS/Prisma, and serves the Next.js standalone output directly, avoiding pnpm symlink incompatibilities on Windows. On start the container only runs `node server.js`: the database `/data/talentum-local.db` is encrypted the same way as on the host, the vault file `talentum-local.vault` sits next to it in the volume, and migrations (with the destructive-migration gate) are applied by the backend at unlock. The port stays bound to `127.0.0.1` only. The named volume `talentum-data` preserves SQLite across container recreation. Electron does not run inside the image.
- `Dockerfile.web` (landing page) uses `node:22-bookworm-slim`, builds `apps/web` and runs its standalone output as a non-root user. Its build stage runs `COPY . .`, so the whole repository (minus `.dockerignore` entries) enters the build context; see the isolation finding in [decisions/0001-web-hosting.md](decisions/0001-web-hosting.md).
- Inside the container, the landing page reaches the Worker at `host.docker.internal:8787` by default (mapped with `extra_hosts` so it also works on Linux), overridable with `DOCKER_CLOUDFLARE_API_BASE_URL`. Local integration values belong in the ignored `.env`, never in the versioned Compose file.

### Local database inside Docker

To make `http://localhost:3000` use the database inside Docker, start the application through Compose (`pnpm docker:up:detached`). The encrypted SQLite file and its vault then live in the `talentum-data` volume (`/data/talentum-local.db`, `/data/talentum-local.vault`), not on the host; the first visit asks for a password for that volume, independent of the host's. Afterwards, `pnpm dev:all` detects the container through the healthcheck and only opens the Electron window on it. Do not run `pnpm dev` while the container is up: the script frees port 3000 by terminating the process that holds it, which includes Docker's port forwarding, and would switch to the host's `temp/talentum-local.db`. The database remains SQLite; replacing it with a database server would contradict the local-first model described in [ARCHITECTURE.md](ARCHITECTURE.md).

## Local database workflow

Status: **Current**.

- The local schema is `prisma/schema.prisma`; see [DATABASE.md](DATABASE.md) before any schema work.
- Create migrations with `pnpm prisma:migrate --name <name>`. Do not use `prisma db push` as a project workflow.
- Migrations that were already applied are immutable; a contract test enforces this.
- The models and migrations of the local database are listed in [DATABASE.md](DATABASE.md). The local device key `talentum-local.key` and the vault file `talentum-local.vault` live next to the database file and are ignored by Git ([ADR 0003](decisions/0003-local-device-key.md), [ADR 0009](decisions/0009-local-vault-and-encrypted-database.md)). The database is encrypted, so `prisma studio` and SQLite tools cannot open it; inspect data through the app or the local API.
- `pnpm typecheck` compares `prisma/schema.prisma` with the copy stored in the generated client and runs `prisma generate` only when they differ. On Windows the development server locks the Prisma DLL, and regenerating while it was open failed with `EPERM`; if the schema changed, stop the server before running the typecheck.

## Cloudflare development

Status: **Current** for the commands; operational setup, deployment and secret provisioning are described in [ARCHITECTURE.md](ARCHITECTURE.md) and [SECURITY.md](SECURITY.md).

- Copy `cloudflare/.dev.vars.example` to the ignored `cloudflare/.dev.vars` and fill it with local values (including `MFA_ENCRYPTION_KEY`; leave `TURNSTILE_SECRET_KEY` empty or use Cloudflare's documented test keys); then run `pnpm cloudflare:dev` to start the Worker with local D1. To see news locally, start the Worker with `pnpm exec wrangler dev --config cloudflare/wrangler.jsonc --test-scheduled` and trigger the cron with `curl "http://127.0.0.1:8787/__scheduled"`, and point the local app at the Worker with `TALENTUM_CLOUD_API_URL`.
- Apply D1 migrations locally with `pnpm cloudflare:migrations:apply:local` (list first with `:list:local`). D1 holds minimal identity, consents, sessions, encrypted two-step verification secrets, action codes, releases, download grants, community content and public news; it never holds financial data.
- Validate the bundle with `pnpm cloudflare:build` and the contracts with `pnpm cloudflare:test` before proposing Worker changes.
- Remote migrations and deploys (`:apply:remote`, `cloudflare:deploy`) change remote resources and run only on explicit request, after review.

## Design tooling and agent skills

Status: **Current**.

`.claude/skills/` and `.claude/agents/` version third-party design skills used by Claude Code in this repository. They are support tools, not normative sources: in any conflict, [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md), [PRODUCT.md](PRODUCT.md) and the other rules in `docs/` prevail. They are a deliberate exception to the rule of keeping Markdown only in `docs/`, because Claude Code discovers them only at that path.

| Source | License | Revision | Installed content |
| --- | --- | --- | --- |
| [`emilkowalski/skills`](https://github.com/emilkowalski/skills) | MIT | `2d22863` | the 15 skills from `skills/` (animation, design engineering, UI) |
| [`pbakaus/impeccable`](https://github.com/pbakaus/impeccable) | Apache-2.0 | `658b4ce` | `.claude/skills/impeccable` and the four `impeccable-*` agents |
| [`Leonxlnx/taste-skill`](https://github.com/Leonxlnx/taste-skill) | MIT | `12af471` | `skills/taste-skill` |

Each skill ships with its source `LICENSE`. Installation decisions:

- The Impeccable hooks (the source repository's `.claude/settings.json`) were **not** installed. They would run a downloaded binary on every edit and at the end of every session. Record the decision before enabling them.
- `.claude/skills/impeccable/scripts/impeccable` downloads its binary from GitHub Releases on first run and executes it only after checking the published SHA-256.
- The taste-skill scripts (including the inspector at `.claude/skills/taste-skill/scripts/inspect.mjs`) query public image APIs (Openverse, Wikimedia, the Met, AIC, Internet Archive, NASA) and write history to `~/.taste-skill`. No financial or repository data is sent.

To update a skill, clone the source into a temporary directory, review the diff (especially scripts, hooks and network access), replace the folder and update the revision in this table.

## Tests

Status: **Current**.

- `pnpm test` uses Node's built-in runner (`node --test`) with no extra library. Every test file lives in `tests/` and ends in `.test.mjs`; the glob `tests/**/*.test.mjs` picks up both top-level and `tests/regression/` files.
- The financial formulas live in `src/server/dashboard-metrics.ts`, a pure module without Prisma and without an implicit clock, and are tested directly: Node strips types natively and imports the `.ts` file without a build step. `--experimental-strip-types` is passed explicitly for compatibility from Node 22.13; from Node 22.18 it is unnecessary.
- Worker tests do not read the source text: `tests/regression/helpers/worker.mjs` builds an in-memory D1 with `node:sqlite` and the real migrations from `cloudflare/migrations`, and imports `cloudflare/src/index.ts` directly. This requires Node with `node:sqlite` (22.13 or later).
- Contract tests read the source code and check invariants that must not regress silently: the `X-Action-Code` requirement, `profileId` scoping in every `where` clause, no formatted monetary text in the backend, no Prisma in the frontend and immutability of applied migrations. Feature-level contract tests: `onboarding-contracts.test.mjs` (relational migration, action code, profile scoping, optimistic concurrency and the four steps), `financial-planning-contracts.test.mjs` (categories, income, obligations and deterministic rules), `transaction-detail-contracts.test.mjs` (detail, edit and history), `reconciliation-contracts.test.mjs`, `timeline-contracts.test.mjs` and `electron-security.test.mjs`.
- No test depends on a credential or a personal service.
- End-to-end tests use Playwright (`playwright.config.ts`, files `tests/e2e/*.spec.ts`, which the `pnpm test` glob does not pick up). `pnpm test:e2e` starts `scripts/e2e-server.mjs`: a fresh encrypted SQLite database in `temp/e2e/`, a server on `127.0.0.1:3210` (`TALENTUM_E2E_PORT` changes the port for both the server and Playwright) and the build directory `.next-e2e`, so it never touches your database or a running `pnpm dev`. The server has two modes, chosen by `TALENTUM_E2E_SERVER`: `dev` (`next dev`, the default outside CI, which follows your edits) and `production` (`next build`, then `next start`, the server the installed app runs; the default in CI). CI uses the production build because the suite (656 tests) on `next dev` exceeded the 20-minute job: `next dev` compiles each route on demand and its memory grows with every page served, so tests slowed from 4 to 20 seconds each on the 4-core runner (`tests/regression/e2e-suite-exceeds-ci-time-on-next-dev.test.mjs`). In CI Playwright runs 4 workers; locally it picks its own default. The server creates the vault with the synthetic test password (below) and sets auto-lock to 60 minutes; `tests/e2e/global-setup.ts` unlocks it and saves the session cookie to `temp/e2e/storage-state.json`, which every test loads. `tests/e2e/vault.spec.ts` and the `bloqueio` viewport case start without that cookie to check the lock screen. If something already answers on the port outside CI, Playwright reuses it. The global teardown restores `next-env.d.ts`, which Next rewrites for the other build directory.
- `tests/e2e/smoke.spec.ts` covers the basic flows on an empty database (Início without amounts, the empty Dashboard never showing `R$ 0,00`, action codes required and single-use, the not-found page). `tests/e2e/viewports.spec.ts` renders the main screens at the twelve viewport classes in both themes and fails on horizontal scroll or visible text below 12 px. It automates two checks of the visual QA procedure in [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md#test-procedure); it does not replace looking at the screens.
- End-to-end tests are not in the Git hooks (they take a few minutes and need the downloaded browser). Run them before committing any interface or local API change; `TALENTUM_E2E_SERVER=production pnpm test:e2e` reproduces the CI run.

### Manual testing in the browser

Status: **Current**. Mandatory for every interface or local API change, after the automated tests pass. It does not replace them: it finds what scripted tests do not look for, such as confusing copy, a step that feels broken, a missing focus state or an error the person cannot recover from.

1. Run `pnpm test:manual`. It starts the same isolated server as the end-to-end tests (`scripts/e2e-server.mjs`): a fresh encrypted SQLite database in `temp/e2e/`, `next dev` on `http://127.0.0.1:3210`, and `next-env.d.ts` restored when the server stops. Never test against `pnpm dev`, whose database may hold real data.
   - **Logging in.** As soon as the server answers, the script creates the vault with the synthetic test password `cofre sintetico de teste 3210` (defined in `scripts/e2e-vault.mjs`, overridable with `TALENTUM_E2E_VAULT_PASSWORD`, used only for this throwaway database) and sets auto-lock to 60 minutes. Open the app, type that password on "Desbloquear o Talentum" and select Desbloquear. The first unlock shows a new recovery code because the scripted setup did not keep the first one: check "Guardei o código" and continue.
   - **First run.** To test "Proteja seus dados" itself, start with `TALENTUM_E2E_SKIP_VAULT_SETUP=1 pnpm test:manual`: no vault is created and the first screen is the password setup.
2. Open the app through the Claude in Chrome extension in a new tab and use each affected flow from start to finish as a person would: reach it from the navigation, click, type, submit, cancel, undo, and use the keyboard (Tab, Enter, Esc).
3. Try what a person gets wrong: empty and invalid fields, double clicks on submit, the back button, reloading in the middle of a flow.
4. Read the console and the network requests; any error, failed request or rejected action code is a finding.
5. Repeat the main flow in the dark and the light theme and at least at one mobile and one desktop width.
6. Use only synthetic data. Avoid controls that open native browser dialogs (`alert`, `confirm`), which block the extension.
7. Report each flow tested, its result and what was not covered. A defect found here follows [Bug fixes and regression tests](#bug-fixes-and-regression-tests).

The statement importer is tested in layers:

| File | Layer | Needs a running server? |
| --- | --- | --- |
| `import-values.test.mjs` | monetary value and civil date | no |
| `import-csv.test.mjs` | dialect, quoting, mapping and encoding | no |
| `import-ofx.test.mjs` | OFX in SGML and in XML | no |
| `import-inspect.test.mjs` | full inspection and security limits | no |
| `import-pdf.test.mjs` | PDF extraction, layout readers, confidence and hostile synthetic PDFs | no |
| `import-pdf-worker.test.mjs` | PDF worker isolation: hard deadline, heap limit, crash, reply validation, empty environment (fixture threads in `tests/helpers/pdf-workers/`) | no |
| `import-e2e.test.mjs` | real HTTP flow and security controls | **yes** |

The dashboard, accounts and color validation have their own suites:

| File | Layer | Needs a running server? |
| --- | --- | --- |
| `dashboard-metrics.test.mjs` | indicator formulas | no |
| `dashboard-charts.test.mjs` | cash projection and monthly flow | no |
| `palette.test.mjs` | palette validator | no |
| `pix.test.mjs` | Pix identifier normalization and cryptography | no |
| `accounts-e2e.test.mjs` | accounts, balances and Pix keys | **yes** |

`tests/palette.test.mjs` does not only check that the validator runs: it requires its **verdicts to reproduce** those recorded in the dashboard specification of [PRODUCT.md](PRODUCT.md), the D-5 failures and the R-15 passes in both themes. If the validator disagrees with the document, one of the two is wrong and the test fails.

The end-to-end tests run against the running backend and are **skipped automatically** when no server answers, so `pnpm test` stays green offline. Because the database is encrypted, they also need a session (`tests/live-backend.mjs`): against the isolated server on port 3210 they unlock with the synthetic test password; against any other address only when `TALENTUM_E2E_VAULT_PASSWORD` is set, otherwise they are skipped without trying a password, so they never add failed attempts to your own vault. They never create a vault. They create their own synthetic profile and account and undo the batches they create. Use `TALENTUM_E2E_URL` to point to another address. CI does not start a backend, so these two files are skipped there.

The pure modules in `src/server/import/` use explicit `.ts` extensions in relative imports. This lets the Node runner import them directly without a build step, which is why `allowImportingTsExtensions` is enabled in `tsconfig.json`. For the same reason they do not use *parameter properties*: Node's `strip-only` mode does not support them.

### Minimum quality by area

- Financial rules: unit tests for limits and rounding.
- Persistence: migration and rollback tests. **Planned** for rollback; applied-migration immutability is **Current**.
- Importers: synthetic fixtures and duplicate-detection tests. **Current** for CSV and OFX (see the table above).
- External integrations: simulated in tests.
- Critical flows: integration coverage before distribution.

### Test data

Use only synthetic names, institutions, documents, accounts and values. Do not superficially anonymize a real statement; build an artificial fixture that represents the required format.

## Bug fixes and regression tests

Rule (mandatory; this section is the owner, and `CLAUDE.md` points here). Every bug fix follows this order, without exception:

1. Write a regression test that reproduces the bug and name it after the defect.
2. Run it and confirm it fails for the reason described. A test that passes before the fix does not reproduce the bug.
3. Fix the code.
4. Run the regression test again and confirm it passes, then run the complete suite.
5. Never delete or weaken an existing regression test to make a change pass.

Regression tests live in `tests/regression/` and run with `pnpm test`. The whole suite, regression tests included, must pass before every commit and every push so that a bug that already existed can never ship again.

## Git hooks

Status: **Current**.

`.githooks/pre-commit` and `.githooks/pre-push` run `pnpm typecheck`, `pnpm lint` and `pnpm test` and block the operation on any failure. Install them once per clone with `pnpm hooks:install`, which sets `core.hooksPath` and marks both hooks executable. Git silently skips a hook without the executable bit and only prints a `hint`, so the hooks are versioned as `100755` and `tests/regression/git-hooks-executable.test.mjs` keeps them that way. To confirm the installation, `git config --get core.hooksPath` must print `.githooks`. Never bypass them with `--no-verify`. The mandatory [security gate in SECURITY.md](SECURITY.md#mandatory-pre-commit-and-pre-push-security-gate) applies in addition to the hooks.

## Automated quality

- **Current:** type checking (`pnpm typecheck`), linting with Biome (`pnpm lint`, recommended rules; per-file exceptions are listed with their reason in `biome.json`), the Node test suite, the Playwright end-to-end suite and the Git hooks above. Third-party skills in `.claude/` are excluded from linting. Why Biome and Playwright: [decisions/0005-biome-and-playwright.md](decisions/0005-biome-and-playwright.md).
- **Current:** continuous integration in `.github/workflows/ci.yml`, on pushes to `main` and on pull requests, with read-only `contents` permission. On Ubuntu 24.04 with Node 22.13.0 and pnpm 11.1.2 it runs `pnpm install --frozen-lockfile`, `pnpm audit --prod --audit-level high`, `prisma:generate`, `prisma:validate`, `typecheck`, `lint`, `test`, end-to-end tests (`playwright install --with-deps chromium`, then `test:e2e`), `build`, `web:typecheck`, `web:build`, the Vercel build isolation check (`node scripts/web-isolation-check.mjs`), `cloudflare:build` and `cloudflare:test`. A second workflow, `.github/workflows/security.yml`, runs gitleaks, dependency review (pull requests) and CodeQL, and `.github/dependabot.yml` schedules weekly npm and GitHub Actions updates. Its supply-chain hardening (actions pinned by SHA, `persist-credentials: false`) is owned by [SECURITY.md](SECURITY.md#supply-chain-ci-and-release-integrity).
- **Planned:** enforcing the Biome formatter. The formatter is configured in `biome.json` (2 spaces, single quotes, semicolons, trailing commas, 140 columns), but the existing code was never formatted consistently and a first run rewrites about 170 files. That one-time formatting commit waits until the `feat/conclusao-mvp` integration lands, so it does not conflict with it; after it, `pnpm format:check` joins the hooks. Until then, do not run `pnpm format` on the whole tree.
- **Planned:** the GitHub repository settings that enforce those workflows (required checks, push protection, Dependabot alerts).
- Cover business rules with unit tests and critical flows with integration or end-to-end tests.
- Do not use coverage percentage as the only quality measure; verify meaningful behavior and edge cases.
- Interface changes are validated in both the light and the dark theme, as required by `CLAUDE.md` and detailed in [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md).

## Branches and review

- Keep `main` stable and use short-lived branches for features and fixes.
- Make pull requests small and include context, scope, risks and verification instructions.
- Require checks and review before merging application changes. CI exists (**Current**); making it a required status check through branch protection is a repository setting this repository cannot prove (**Open**). Until confirmed, the local hooks and reviewer verification remain the gate.
- Resolve review conversations and avoid unrelated refactors in the same change.
- Protect `main` against deletion, force pushes and merges that bypass required checks.
- Documentation-only changes may go directly to `main`; all other changes use a dedicated branch by default. When the maintainer explicitly asks for a commit to `main`, commit there; the hooks and the security gate still apply.

Suggested branch names:

```text
feat/short-name
fix/short-name
docs/short-name
refactor/short-name
```

## Commits

Keep commits small and self-contained. Use Conventional Commits:

```text
<type>(<optional-scope>): <description>
```

Common types include `feat`, `fix`, `docs`, `test`, `refactor`, `chore` and `ci`.

Example: `feat(auth): add password recovery`.

Never commit or push until the [security gate in SECURITY.md](SECURITY.md#mandatory-pre-commit-and-pre-push-security-gate) and its offensive security review have completed successfully.

## Implementation flow

1. Confirm the requirement in the product documentation ([PRODUCT.md](PRODUCT.md), [ROADMAP.md](ROADMAP.md)).
2. Update or create the necessary technical decision (ADR).
3. Implement a small vertical capability.
4. Add tests proportional to the risk; for bug fixes, follow the test-first order above.
5. Run the available checks: `pnpm typecheck`, `pnpm test`, the relevant builds (`pnpm build`, `pnpm web:build`, `pnpm cloudflare:build`) and, for Worker changes, `pnpm cloudflare:test`.
6. Update the affected source of truth in `docs/`. Before creating structure, search for an equivalent and add only directories with an immediate responsibility; the architecture overview is in [ARCHITECTURE.md](ARCHITECTURE.md).
7. Use Conventional Commits.

## Security

The normative rules, including the pre-commit gate, are in [SECURITY.md](SECURITY.md). Development baseline:

- Never commit passwords, tokens, keys, credentials or connection strings.
- Validate all untrusted input on the server, preferably with allowlists.
- Use parameterized queries and context-appropriate output encoding.
- Enforce authentication and authorization on trusted systems and apply least privilege.
- Keep dependencies current. **Current:** CI fails on high or critical production advisories (`pnpm audit`). **Planned:** dependency alerts, code scanning and secret scanning in CI.
- Never write sensitive data to logs. Rotate any exposed secret immediately.

## Configuration and operations

- Keep code separate from deploy-specific configuration.
- Make development, staging and production environments as similar as practical.
- Separate build, release and run stages.
- Produce structured logs with diagnostic context but no confidential information.
- Design services for fast startup and graceful shutdown.

## Releases

Status: **Partial** (2026-11-30). **Current** in the repository: version and channel rules, the signed release manifest and its verification in the app, the key and manifest scripts, and the `Release` workflow that builds a draft GitHub Release. **Planned**, because they need the maintainer: the release key, the `RELEASE_SIGNING_KEY` secret, operating-system code signing (Authenticode, Developer ID with notarization) and the first published release. Until the release key exists, the app refuses to install any update by itself and points to the release page.

### Versions and channels

Versions follow Semantic Versioning (`MAJOR.MINOR.PATCH`: incompatible changes, compatible features, compatible fixes). The `version` in `package.json` is the release version, and a release tag is exactly `v<version>`.

| Channel | Version form | GitHub Release | Who receives the notice |
| --- | --- | --- | --- |
| Stable | `1.2.0` | normal release | everyone (default) |
| Beta | `1.2.0-beta.3` | marked **pre-release** | only people who chose `Versões beta também` in Configurações > Atualizações |

No other pre-release identifier exists (`-rc.1`, `-alpha.1` and build metadata are ignored by the app and refused by the workflow). A beta precedes its stable version (`1.2.0-beta.3` < `1.2.0`). The app ignores a release whose tag and pre-release flag disagree. Never modify or replace an already published version; fix forward with a new version. Record meaningful changes in the release notes.

### Release manifest

Every release carries `talentum-release-manifest.json` and, when signed, `talentum-release-manifest.json.sig`. The format and the verification live in one place, `electron/update-verify.cjs`, used by the app and by the scripts:

```json
{
  "schema": "talentum-release-manifest/v1",
  "repository": "luizfelipe-pacifico/talentum",
  "version": "1.2.0",
  "channel": "stable",
  "minimumVersion": "1.0.0",
  "assets": [{ "name": "Talentum-1.2.0-Windows-x64.exe", "size": 123456789, "sha256": "<64 lowercase hex>" }]
}
```

- `channel` must match the version form; `minimumVersion` is the oldest installed version that may update directly to this one (`0.0.0` accepts any) and must be lower than `version`. An installation older than it is told to install an intermediate version first.
- `assets` lists every release file except the manifest and its signature: the seven installers and the SBOM.
- The signature is Ed25519 over the UTF-8 text `talentum-release-manifest:v1\n` followed by the exact manifest bytes, stored as base64 in the `.sig` file. Reformatting the JSON invalidates it.

Before downloading, the Electron main process checks, in this order: the signature against `UPDATE_SIGNING_PUBLIC_KEY`, the strict schema (no extra field, the official repository, valid names, sizes and lowercase SHA-256), the requested version, the channel, that the version is newer than the installed one (no downgrade, so an old signed manifest cannot be replayed), the minimum version, and that the platform's installer is listed. After downloading, the installer's size and SHA-256 must equal the manifest entry and, when GitHub publishes a digest for the asset, that digest too. Any failure deletes the file and runs nothing. Tests: `tests/release-manifest.test.mjs` and `tests/updates.test.mjs`.

**Not implemented: differential updates.** Every update downloads the full installer. A differential update (a binary patch applied to the installed files) would need a second signed format, patch generation per pair of versions, and a verification of the rebuilt files before running them; with NSIS and DMG installers, the full installer is the unit that the manifest signs and that the operating system checks. The size saving does not justify a second verification path for now; revisit with an ADR if installers grow enough to matter.

### Release key

The release key is an Ed25519 key pair, separate from any operating-system code-signing certificate. The maintainer generates it once, offline:

```sh
pnpm release:keygen --out ~/talentum-release-signing.key
```

The script writes the private key (PKCS#8 PEM, mode `0600`) only to the given path, refuses any path inside the repository and never overwrites an existing file. It prints only the public key. Then:

1. paste the public key into `UPDATE_SIGNING_PUBLIC_KEY` in `electron/update-verify.cjs` (a reviewed commit; every installer built after it accepts manifests signed by that key);
2. create the GitHub Actions secret `RELEASE_SIGNING_KEY` in the `release` environment with the private key file's content, and require a reviewer for that environment (Settings > Environments > release);
3. keep an offline backup of the private key (a password manager or encrypted storage). Losing it means installed copies can no longer update by themselves; see [Incident response](SECURITY.md#incident-response) for rotation.

To sign or check a manifest by hand:

```sh
pnpm release:manifest create --dir <folder with the release files> --version 1.2.0 --minimum 1.0.0
pnpm release:manifest sign --manifest <folder>/talentum-release-manifest.json --key-file ~/talentum-release-signing.key
pnpm release:manifest verify --manifest <folder>/talentum-release-manifest.json --public-key <public key file>
```

`sign` also accepts `--key-env <VARIABLE>`; the key is never printed.

### Release workflow

`.github/workflows/release.yml` runs only on manual dispatch (with an optional `minimum-version` input) or on a pushed tag `vX.Y.Z` or `vX.Y.Z-beta.N`; never on pull requests. It:

1. checks that the tag, when there is one, equals `v<package.json version>`, and derives the channel (`scripts/release-version.mjs`);
2. calls the `Desktop` workflow through `workflow_call` (the same matrix that builds and smoke-tests each package on its own system, see [Desktop packages](#desktop-packages)), with read-only permissions and no secrets;
3. in the `publish` job, environment `release`, with `contents: write`, `id-token: write` and `attestations: write` only: collects the seven installers and fails if one is missing or another version is present; writes a CycloneDX SBOM with pnpm's built-in `pnpm sbom` (no added dependency; it lists development dependencies too, because Electron and electron-builder are development dependencies that make up the installer); creates the manifest; signs it only when `RELEASE_SIGNING_KEY` exists (otherwise a warning says the manifest is unsigned and the run continues); writes `SHA256SUMS.txt` over every file; records build provenance with `actions/attest-build-provenance` over those checksums (public repositories only, where the feature is free); and creates a **draft** release, marked pre-release for a beta, with GitHub's generated notes. It refuses to run when a release with that tag already exists.

Publishing the draft is a manual decision on the releases page, after editing the notes and checking the files. The draft's installers are not code-signed by the operating system until certificates exist (see below).

To verify a downloaded file:

```sh
sha256sum -c SHA256SUMS.txt --ignore-missing            # Linux; macOS: shasum -a 256 -c
gh attestation verify Talentum-1.2.0-Windows-x64.exe -R luizfelipe-pacifico/talentum
```

### Asset names

Release assets keep the names in `build.*.artifactName`, because the app looks them up by name: `Talentum-<version>-Windows-x64.exe`, `Talentum-<version>-macOS-arm64.dmg`, `Talentum-<version>-macOS-x64.dmg` (plus the `.zip` of each Mac architecture), `Talentum-<version>-Linux-x86_64.AppImage` and `Talentum-<version>-Linux-amd64.deb` (electron-builder names the AppImage architecture `x86_64` and the `deb` architecture `amd64`), plus `Talentum-<version>-sbom.cdx.json`, the manifest, its signature and `SHA256SUMS.txt`. The app installs updates by itself on Windows and macOS; on Linux the notice links to the release page.

### Rolling back

The app never installs an older version by itself: a downgrade is refused even with a valid signature. Configurações > Atualizações explains the manual path and links to the release list. To go back, make an encrypted backup (Perfil > Dados e backup), download the previous version's installer from the release list and install it over the current one; installing keeps the data folder (`deleteAppDataOnUninstall` is off and the `deb` keeps the user's profile). **Open:** an older version does not detect a database migrated by a newer one, and the migration runner only moves forward, so after a release with a schema migration the older version may fail to open the data; in that case reinstall the newer version. A rollback that also restores the pre-migration restore point needs its own design.

To withdraw a bad release, follow [Incident response](SECURITY.md#incident-response), "Compromised or broken release".

### First installer: installation, first use, security and known limitations

This is the text the first release notes and the downloads page must carry (in pt-BR there), kept here as the source.

**Install**

| System | File | Steps | Warning you will see while the installer is not code-signed |
| --- | --- | --- | --- |
| Windows 10/11 x64 | `Talentum-<v>-Windows-x64.exe` | run it, choose the folder, finish | SmartScreen: "O Windows protegeu o computador". Check the SHA-256 first, then `Mais informações` > `Executar assim mesmo` |
| macOS 13 or later (Electron 45), Apple silicon or Intel | `Talentum-<v>-macOS-arm64.dmg` or `-x64.dmg` (pick the Mac's chip: Apple menu > Sobre este Mac) | open the DMG, drag Talentum to Aplicativos | Gatekeeper blocks it as unidentified. After checking the SHA-256: try to open it once, then Ajustes do Sistema > Privacidade e Segurança > `Abrir Mesmo Assim` (on macOS 15 the Control-click shortcut no longer bypasses it) |
| Ubuntu/Debian x64 | `Talentum-<v>-Linux-amd64.deb` (recommended) | `sudo apt install ./Talentum-<v>-Linux-amd64.deb` | none |
| Other Linux x64 | `Talentum-<v>-Linux-x86_64.AppImage` | `chmod +x` and run | on Ubuntu 24.04 and later it does not start (Chromium sandbox under AppArmor); use the `deb` |

**First use.** Talentum opens locked: create the local password and write down the one-time recovery code (nobody, including the project, can recover the data without one of them), optionally add an authenticator app, then answer the first-access questions. Everything stays in the encrypted database on the computer; there is no account to create for local use.

**Security.** Financial data never leaves the computer. The update check reads only GitHub's public release list and sends no personal data. An update is installed only after the signed manifest and the file hash check out; otherwise the app links to the release page. Check every downloaded file against `SHA256SUMS.txt`.

**Known limitations.** Installers are not code-signed by Windows or Apple yet (warnings above). In-app installation works only after the release key exists. No automatic installation on Linux; the notice links to the release page. No differential updates. Rolling back across a database migration is not supported (see above). The bare AppImage does not start on Ubuntu 24.04+.

### Operating-system code signing (Planned)

**macOS.** Building requires a Mac; build each architecture on a Mac of that architecture (Apple silicon for `arm64`, Intel for `x64`), so the Prisma engines bundled match. `build.mac` enables the hardened runtime with `packaging/entitlements.mac.plist` (only `com.apple.security.cs.allow-jit`) and `notarize: true`. Signing needs a Developer ID Application certificate in the Mac's keychain (or `CSC_LINK`/`CSC_KEY_PASSWORD`), and notarization reads Apple credentials only from the environment (`APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`, preferred, or `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`). None of these values ever enters the repository, `.env.example` or a log. Without them the build is unsigned, Gatekeeper blocks it on other Macs, and it serves only for local testing. Without a Mac, the `Desktop` workflow builds both architectures on GitHub's macOS runners ([Desktop packages](#desktop-packages)).

**Windows.** Authenticode signing needs a code-signing certificate (an EV or cloud-HSM certificate builds SmartScreen reputation fastest). Neither the certificate nor its password enters the repository; when it exists, the `Desktop` workflow gains a signing step reading it from the `release` environment only.

## Desktop packages

Status: **Current** in code (backend in `utilityProcess`, `runAsNode` off and `app.asar` since 2026-11-30). The workflow built and smoke-tested all four packages green on pull requests #27 and #28 with the earlier `ELECTRON_RUN_AS_NODE` backend; its first run with the `utilityProcess` backend and the ASAR fuses is still to be seen (**Open**).

Each package is built on its own system, so the libSQL and Prisma native binaries inside it are that system's. The `Desktop` workflow (`.github/workflows/desktop.yml`) runs on manual dispatch, on pull requests or `main` pushes that touch `electron/`, `packaging/`, `prisma/`, the desktop scripts, `next.config.ts`, `package.json` or the lockfile, and as a reusable workflow (`workflow_call`) from the `Release` workflow, which builds every release with these same jobs ([Releases](#release-workflow)):

| Job | Runner | Output |
| --- | --- | --- |
| Windows x64 | `windows-2025` | `Talentum-<v>-Windows-x64.exe` (NSIS) |
| macOS arm64 | `macos-15` | `Talentum-<v>-macOS-arm64.dmg` and `.zip`, ad hoc signed |
| macOS x64 | `macos-15-intel` | `Talentum-<v>-macOS-x64.dmg` and `.zip`, ad hoc signed |
| Linux x64 | `ubuntu-24.04` | `Talentum-<v>-Linux-x86_64.AppImage` and `Talentum-<v>-Linux-amd64.deb` |

Every job runs `pnpm desktop:prepare`, `electron-builder … --publish never`, then `pnpm desktop:smoke` (the Linux job first installs the `deb` with `apt`, checks the installed `.desktop` entry and icon, and tests the installed app in `/opt/Talentum`), writes `SHA256SUMS.txt` and keeps the files as a workflow artifact for 14 days (the Windows and macOS jobs also keep a screenshot of the open window). The workflow reads no secret and looks for no certificate (`CSC_IDENTITY_AUTO_DISCOVERY=false`). The macOS jobs sign ad hoc (`mac.identity=-`, required to run on Apple silicon) with the hardened runtime and notarization turned off: ad hoc signing with the hardened runtime would need `disable-library-validation`, which the Developer ID build does not need, so the hardened configuration is exercised only when a Developer ID exists.

`scripts/desktop-smoke.mjs` opens the package itself, with data in a temporary directory, never the person's profile:

1. reads the fuse wire from the built binary (the executable on Windows and Linux, `Electron Framework` on macOS) and fails unless every fuse equals `build.electronFuses` (`runAsNode` off); checks that the app is an `app.asar`, that `resources/standalone/talentum-backend-entry.cjs` and `resources/migrations` exist;
2. starts the package's backend in a utility process exactly as `electron/main.cjs` does (`startBackend` from `electron/backend.cjs`), from `scripts/desktop-smoke-host.cjs` running on the repository's Electron, the same version electron-builder packages. The packaged executable cannot do this for the test: with `runAsNode` off it no longer runs `server.js` as Node, and it gives its bootstrap secret to nobody but its own window. The host opens no window and loads no web content; on Linux it runs headless (`--ozone-platform=headless`) and with `--no-sandbox`, which only this host uses, because Ubuntu 24.04 refuses Chromium's sandbox for the Electron inside `node_modules`. Then it checks health, `403 BOOTSTRAP_DENIED` without the secret, vault setup, an encrypted database file (the libSQL native binary loaded), profile and account creation, a synthetic PDF read in the isolated thread, lock and unlock;
3. opens the executable with a planted `TALENTUM_VAULT_FILE`, finds the loopback port its process tree listens on, checks health, that the app's own backend answers `403 BOOTSTRAP_DENIED` to a caller without the secret, the start page, and that the window stays open; on Linux it also reads the backend's `/proc/<pid>` entries: the process runs the package's executable, and its initial environment holds neither the bootstrap secret, nor `ELECTRON_RUN_AS_NODE`, nor the planted variable. Then it closes the app.

The workflow sets `pnpm_config_node_linker=hoisted` in the job environment, so every pnpm command (pnpm checks and reinstalls dependencies before each script) keeps a flat `node_modules` without symbolic links, as electron-builder recommends for pnpm; a `--node-linker` flag on `pnpm install` alone is undone by the next script: the Windows package lost the links of pnpm's default layout, and replacing them with copies breaks pnpm's resolution (the server no longer finds `styled-jsx`). Development keeps the default layout. `desktop:prepare` also copies the libSQL native package of the building system (`@libsql/<target>`), which Next's file tracing cannot see because libsql builds its name at run time (`tests/regression/packaged-app-loses-pnpm-links-and-native-libsql.test.mjs`).

**Linux package per distribution (Current).** Ubuntu 24.04 and later restrict unprivileged user namespaces through AppArmor, and Chromium refuses to start its sandbox there unless `chrome-sandbox` is owned by root with mode 4755 or an AppArmor profile allows the app. The `deb` handles both in its post-install script; a bare AppImage cannot. So the `deb` is the package for Ubuntu, Debian, Linux Mint and Pop!_OS, and the AppImage serves distributions without that restriction (Fedora, Arch, openSUSE and others). `/downloads` says so on each package (`package_format`, D1 migration `0005`), and the workflow tests the AppImage with the restriction lifted, as on those distributions. Turning the sandbox off (`--no-sandbox`) is not an accepted workaround.

**What people install is what gets tested.** After the build, Windows runs the real NSIS wizard (three screens photographed), installs silently for the current user (`%LOCALAPPDATA%\Programs\Talentum`, Start menu shortcut checked) and smoke-tests the installed app; macOS opens the DMG's Finder window (photographed), copies `Talentum.app` to `/Applications` and smoke-tests it there; Linux installs the `deb` with `apt` and tests `/opt/Talentum`, then extracts and tests the AppImage. Screenshots go to the small artifact `telas-<system>-<arch>`.

**Signing (Planned: needs certificates).** `scripts/desktop-build.mjs` signs when the repository secrets exist and leaves the build unsigned otherwise. The workflow passes the secrets only to builds of `main` or manual runs from `main`, never to pull requests, so unreviewed code never reaches a certificate. After a signed build it checks `Get-AuthenticodeSignature` on Windows and `codesign --verify --deep --strict` plus `spctl --assess` on macOS, and fails if the signature is not valid. Secrets, set only by the maintainer in the repository settings:

| Secret | Content |
| --- | --- |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Windows code signing certificate (`.pfx`, base64) and its password. Options: a commercial OV/EV certificate, Azure Trusted Signing, or the free SignPath Foundation programme for open-source projects (needs electron-builder's custom signing hook instead of a `.pfx`) |
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD` | "Developer ID Application" certificate (`.p12`, base64) and its password, from the Apple Developer Program (paid yearly membership) |
| `APPLE_API_KEY_P8`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | App Store Connect API key (contents of the `.p8`), its key ID and issuer ID, for notarization |

**Licenses shipped with every package (Current).** `desktop:prepare` runs `scripts/third-party-notices.mjs`, which writes `THIRD_PARTY_NOTICES.txt` (name, version, licence, page and licence text of each production dependency, from `pnpm licenses list --prod`; about 156 packages under MIT, Apache-2.0, BSD, ISC, MPL-2.0, CC-BY-4.0, OFL-1.1 and LGPL-3.0) and copies `LICENSE`; both go to `resources/licencas`. Electron and Chromium add `LICENSE.electron.txt` and `LICENSES.chromium.html`. The LGPL-3.0 component is libvips, loaded dynamically by `sharp`; its notice and source page are in the file (`tests/regression/installers-missing-third-party-licenses.test.mjs`).

Test artifacts are not releases: they are unsigned, Windows SmartScreen warns about them, and on macOS Gatekeeper blocks them until they are allowed in Ajustes do Sistema > Privacidade e Segurança > `Abrir Mesmo Assim` (macOS 15 removed the Control-click shortcut) or the quarantine attribute is removed (`xattr -dr com.apple.quarantine /Applications/Talentum.app`). Run them only on test machines.

## Definition of done

- [ ] Acceptance criteria are satisfied.
- [ ] The implementation is simple and readable.
- [ ] Appropriate tests exist (a failing-first regression test for every bug fix) and `pnpm typecheck` and `pnpm test` pass.
- [ ] Interface changes were validated in both the light and the dark theme.
- [ ] Interface and local API changes were tested by hand through the Claude in Chrome extension ([Manual testing in the browser](#manual-testing-in-the-browser)).
- [ ] No secrets, personal data or known vulnerabilities were introduced.
- [ ] Relevant documentation was updated in the same change set.
- [ ] The change was reviewed and can be safely released or reverted.

## References

- [GitHub Docs: Best practices for repositories](https://docs.github.com/en/repositories/creating-and-managing-repositories/best-practices-for-repositories)
- [GitHub Docs: Managing and standardizing pull requests](https://docs.github.com/en/pull-requests/reference/managing-and-standardizing-pull-requests)
- [GitHub Docs: Continuous integration](https://docs.github.com/en/actions/get-started/continuous-integration)
- [The Twelve-Factor App](https://12factor.net/)
- [Folder Structure Best Practices: The Complete Guide](https://www.suitefiles.com/guide/the-guide-to-folder-structures-best-practices-for-professional-service-firms-and-more/)
- [Organizing Project Folder Structure: Function-Based vs Feature-Based](https://medium.com/@ikonija.bogojevic/organizing-project-folder-structure-function-based-vs-feature-based-168596b6d169)
- [Standard Go Project Layout](https://github.com/golang-standards/project-layout)
- [Bootstrap Icons](https://icons.getbootstrap.com/)
- [OWASP Secure Coding Practices Checklist](https://owasp.org/www-project-secure-coding-practices-quick-reference-guide/stable-en/02-checklist/05-checklist)
- [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/)
- [Semantic Versioning 2.0.0](https://semver.org/)
