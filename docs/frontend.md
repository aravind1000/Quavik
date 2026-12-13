# Frontend maintenance and verification

The reference-oriented interface uses blue/black and blue/light surfaces, a compact floating header, a scrollable workspace sidebar and local Monaco editors. Plus Jakarta Sans and Space Grotesk are self-hosted through pinned Fontsource Variable 5.3.0 packages; font licenses ship under `frontend/public/licenses`. Product identity, price and integration availability come from `/api/config`. Account credentials never enter browser storage; authentication uses HttpOnly sessions and CSRF headers. New visits default to dark; an explicit saved light preference is preserved.

## Visual design and motion

The landing page lives in `src/landing.tsx`, and its original layered CSS 3D scene in `src/motion.tsx`. It uses perspective, real cube faces, layered source/evidence cards and mouse-driven tilt. Automatic decorative entrances settle within 2.1 seconds. There is no animation pause button; the OS reduced-motion preference disables decorative animation, transitions and pointer tilt. The visual is decorative and hidden from assistive technology, with fictional scenario wording visible on the page. There is no WebGL renderer, frame loop, autoplay video or runtime CDN asset.

`src/styles.css` retains the established learning-workspace layout contracts; `src/design.css` defines the shared palette, typography, surfaces, responsive landing and component styling. Shell-specific polish is isolated in `src/shell-polish.css`. Keep focus outlines, readable foregrounds and opaque fallbacks when changing glass surfaces. The mobile workspace drawer traps focus, closes on Escape and restores focus to its trigger. Its breakpoint is 1024px. Planner pause controls are functional study-planning actions and are unrelated to animation.

The current reference-oriented overrides are `src/reference.css` and `src/reference-landing.css`; bounded feature previews live in `home-features.tsx`. `personal-space.tsx` implements the backed lists/code/bugs/focus pages. `explore.tsx` implements aptitude, catalogue/private/aptitude search, resources, moderated community, milestones, support and moderation. Only valid published core content IDs can enter plans/lists; the separately versioned aptitude bank has its own history. Full reference coverage limits are in [reference-parity.md](reference-parity.md).

The reference [takeUforward](https://takeuforward.org/) was reviewed for product hierarchy and navigation. Layout, wording, learning content, branding and 3D artwork here are original. Font integration follows the [official self-hosting documentation](https://fontsource.org/docs/getting-started/variable).

## Run

Use Node 24 and the committed lockfile:

```powershell
cd frontend
npm ci
npm run dev
```

Open http://127.0.0.1:5173. Vite proxies `/api` to http://127.0.0.1:8080. Set `API_PROXY_TARGET` explicitly to use another native backend. Production serves the built frontend and API under one origin; there is no browser API-key configuration.

The project `.npmrc` selects the public npm registry and clears inherited proxy settings because the initial machine configuration referenced an unavailable internal proxy. Adapt this file if your own network requires a proxy; it contains no credentials.

## Checks

```powershell
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
npm audit
```

`lint` runs actual ESLint, separately from the TypeScript compiler. Prettier is pinned and `npm run format` formats source, tests and configuration. TypeScript 6.0.3 satisfies the installed TypeScript ESLint parser's declared peer range; newer TypeScript 7 was not forced into an incompatible dependency tree. Patched transitive DOMPurify and minimatch versions are pinned through documented package overrides. Dependency audit results reflect the registry at check time and should be repeated before deployment.

With native API and Vite running, install the matching Chromium revision and run real browser workflows:

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Resolve-Path ..) '.tools\playwright'
npx playwright install chromium
npm run e2e
```

The committed Playwright configuration defaults to that project-local browser location. `UI_BASE_URL` can select another same-origin frontend. The suite creates synthetic test accounts and an original administrator draft; it publishes and archives only that draft. Run it against development data. It checks signup/email verification, notes and code drafts across logout/login, planner persistence, unavailable hosted execution, progressive hints, self-reported incident reports, follow-up prerequisites, private portfolio preview/publication/revocation and administrator authoring. Screenshots are written to `frontend/screenshots`, JSON results to `frontend/test-results/results.json` and the interactive report to `frontend/playwright-report`.

The browser suite also checks 390px layouts for horizontal overflow, local Monaco initialization, dark Monaco theme, absence of external browser requests, and runtime page errors. The desktop and mobile screenshots are acceptance evidence, not proof of every accessibility criterion. Native labels, keyboard focus, skip navigation, reduced-motion behavior, visible error states and an accessible textarea editor alternative are implemented.

## Persistence and evidence boundaries

Private API query caches and browser-session drafts are scoped by account ID. Unsaved note, design, portfolio and administrator editing sessions survive internal navigation on the same device. Code and incident changes are protected on navigation and can be saved explicitly to the backend. Anonymous incident progress remains session-local until the learner explicitly attaches it after signup. The persistent server draft remains authoritative when a new browser session has no local draft.

Design answers save to the learner's private server draft and are restored when browser-session storage is empty. Planner days, daily minutes and target date hydrate from saved preferences once; early user edits and later refetches cannot overwrite form choices. Goals require explicit selection for each plan generation. Coding solution panels show the reviewed source separately from explanatory prose. Incident reference downloads are revealed with the reviewed approach. Authored incident interview questions and a subjective self-review rubric become available after a local report; these do not create automated grades or verified test facts.

Learning timestamps are displayed in the profile timezone. Date-only planner tasks stay date-only values. A fixed-boundary unit test covers Kiritimati and Pago Pago around different calendar dates, plus leap-year and year-end planning arithmetic.

Hosted execution and billing are read from server availability flags. API failures never become accepted tests or fabricated dashboard activity. Run Samples, Submit, self-reported local reports, self-completion and trusted verification stay visibly distinct. Progressive hint content and solutions are fetched through protected endpoints. Follow-ups require the backend's stated prerequisites. The backend owns authorization and entitlements.

Monaco is lazy-loaded and its Java/SQL syntax definitions and worker are bundled locally, with no CDN dependency. Its editor bundle is approximately 2.7 MB before gzip and produces a build-size warning; that is a performance limit to revisit before optimizing for slow networks. The accessible textarea remains available.

## Official API references checked

- [Vite getting started](https://vite.dev/guide/)
- [React Router declarative installation](https://reactrouter.com/start/declarative/installation)
- [TanStack Query v5 quick start](https://tanstack.com/query/latest/docs/framework/react/quick-start)
- [Tailwind Vite integration](https://tailwindcss.com/docs/installation/using-vite)
- [Monaco ESM integration](https://github.com/microsoft/monaco-editor/blob/main/docs/integrate-esm.md)

The installed Monaco package's export map and language registration source were also checked because the current release moved language registration paths.

## Recorded local results, 4 November 2026

`npm run typecheck`, `npm run lint`, `npm run format:check` and `npm run build` passed. `npm test` passed all 12 tests across five files; the [unit report](reports/frontend-unit.json) includes timezone boundaries, mounted account-switch draft isolation, blocked remote Markdown images, mailbox privacy and planner preservation. The dependency graph is unchanged from the recorded zero-vulnerability npm audit. Monaco retains its documented bundle-size warning.

The full native `npm run e2e` run passed 10 tests: four persisted workflows and six visual/motion/navigation checks; a later focused discovery/search test also passed. Reports: [native full run](reports/browser-e2e.json), [focused discovery](reports/reference-discovery-e2e.json). Twenty-nine reviewed captures are in the [gallery](screenshots/README.md). The workflows use the real native API, not mock successes, and cover source/draft persistence, lists, bugs, actual focus seconds, aptitude, consent/moderation, support privacy, sharing and admin authoring. Screenshot capture waits for content/fonts and finite entrances, then resets scroll so fixed navigation is captured correctly.

All 11 current tests passed against the latest compiled build using Vite preview on port 4173, including public tab keyboard behavior and aptitude search; [compiled report](reports/ui-production-preview.json). Tests cover loaded self-hosted fonts, CSS depth, pointer tilt/reset, reduced motion, no clipped actions, themes and focus trapping/restoration. State-changing suites require the API development flag before creating data. This is not Nginx/public-deployment proof. Main JavaScript is about 530.54 KB / 162.46 KB gzip, with learning/workspace/account/explore/personal-space modules deferred; Monaco remains a separate lazy chunk.

A final mailbox cache correction scopes the development mailbox query by account and disables it when signed out. Its focused regression renders account one's actual fetched response, switches the same mounted view and QueryClient to account two while its response is pending, and proves account one's message/token are absent. The separate [component regression report](reports/frontend-account-switch.json) preserves that result without overwriting the browser journey evidence.

During the final reference-feature handoff, both npm audit and npm audit --fetch-timeout=10000 --fetch-retries=0 exited 1 because the registry bulk advisory endpoint failed. The latest audit refresh is unavailable; the earlier zero result is not substituted for it. No dependencies changed during this feature extension. Rerun with a functioning registry connection before release. See docs/reports/npm-audit-current.json.
