# iPDFEditor — Agent Engineering Guide

Authoritative instructions for AI agents and humans working in this repository.
**MUST / MUST NOT** = non-negotiable. Everything else is a strong default; deviate only with a documented reason.
If this file disagrees with the code or `package.json`, trust the code, then fix this file.

---

## 1. Product & Non-Negotiables

iPDFEditor is a free, accountless, **privacy-first, browser-only** PDF editor and tool suite.

**MUST**
- Run 100% in the browser. Process PDFs locally; files never leave the device.
- Stay free and accountless: no login, signup, pricing, paywalls, or account UI.
- Keep UI, document state, rendering, and PDF processing separated.
- Be honest: ship/advertise only what the underlying library can actually do.
- Be responsive (320px → desktop), accessible (WCAG 2.2 AA), and performant on large PDFs.

**MUST NOT**
- Add a backend, API, database server, auth, cloud storage, or server-side PDF processing.
- Send PDF bytes, extracted text, passwords, signatures, document images, or document metadata over the network (including analytics/telemetry).
- Log document content, passwords, signatures, extracted text, or large buffers.
- Implement fake functionality, fake converters, or fabricated results (e.g. invented compression percentages).
- Use `any` without a documented technical reason (prefer `unknown` + narrowing).
- Use `alert()/confirm()/prompt()` — use `ToastService` / `DialogService`.

Allowed network: static app assets and bundled fonts/icons/WASM/workers only. Audit every new dependency for hidden network calls.

---

## 2. Tech Stack (verify in `package.json` before changing)

| Concern | Technology |
|---|---|
| Framework | Angular 22 (standalone, lazy routes), TypeScript 6 (`strict`, `strictTemplates`, `noImplicitReturns`, `noImplicitOverride`) |
| State | Signals + RxJS; `immer` for immutable updates. No NgRx unless justified. |
| UI | Bootstrap 5, Font Awesome Free, Angular CDK; tokens in `src/styles/_tokens.scss` |
| Viewing | `ngx-extended-pdf-viewer` (pdf.js) |
| Editing/export | `pdf-lib`, `@embedpdf/pdfium` (WASM text edit/layout), `@neslinesli93/qpdf-wasm` (encrypt/decrypt/repair), `fontkit` |
| Canvas overlay | `fabric` |
| Workers | Web Workers + `comlink` |
| Misc | `tesseract.js`, `mammoth`, `pptxgenjs`, `fflate`, `node-forge`, `signature_pad`, `idb` (IndexedDB) |
| Tests | Karma + Jasmine (`ng test`) |

- `@angular/material` is installed but **legacy — do not add new usages**. New UI = Bootstrap + tokens. No additional UI/icon libraries.
- Do not upgrade Angular or major deps without a compatibility check.
- App currently runs with zone.js. Write **zoneless-compatible** code (signals, `OnPush`, no reliance on patched timers).

### Dependency policy (before `npm install`)
1. Does the repo or a platform API already solve it? (DRY/YAGNI)
2. Angular-compatible, maintained, permissive license?
3. Fully offline/in-browser, no network calls?
4. Bundle impact acceptable? Lazy-load heavy libs (tesseract, pdfium, mammoth, pptxgenjs).
5. State why in the commit message.

---

## 3. Repository Map

```
src/app/
  core/        # UI-free, app-wide
    constants/   # pdf-tools.ts (tool catalog), tools.ts (nav/editor tools), tool-seo.ts, seo-data.ts, shapes.ts
    errors/      # pdf-errors.ts (PdfError hierarchy)
    models/      # typed domain models
    services/    # pdf/, file/, storage/, download/, worker/, ocr/, seo/, toast, dialog, theme, signature-handoff
    utilities/   # pure functions (*.util.ts) + specs
  layout/      # header, footer, shells (marketing-shell, editor-shell)
  shared/      # presentational components & directives (tool-shell, dropzone, export-modal, pdf-card-grid, dialog, toast, ...)
  features/    # one folder per route/tool (editor, merge, split, compress, convert, security, ocr-pdf, ...)
  workers/     # pdf.worker.ts, pdfium/*.worker.ts  (compiled via tsconfig.worker.json)
src/styles/_tokens.scss   # single source for color/spacing/radius/shadow
public/                   # static assets, wasm, pdf.worker, _headers, _redirects, sitemap
scripts/generate-static-pages.mjs   # post-build prerender of tool pages
graphify-out/             # knowledge graph (§11)
```

Dependency direction (no cycles): `features → shared → core`, `features → core`, `layout → shared/core`.
**`core` never imports `features`/`shared`/`layout`.** Features never import another feature's internals — extract to `core` or `shared`.

---

## 4. Engineering Principles

### DRY
- Search first (graphify, §11). Reuse or generalize before writing.
- Rule of three: tolerate one duplicate; extract on the third.
- Tool pages **compose** `tool-shell`, `dropzone`, `export-modal`, `pdf-card-grid`, `pdf-page-preview`; never re-create upload/preview/export UI per tool.
- Tool metadata lives in `core/constants/pdf-tools.ts` (`PdfToolDefinition`) — add tools by data, not scattered strings.
- Centralize limits, MIME types, routes, storage keys, DB names. No magic strings/numbers.

### SOLID
- **S** — Components orchestrate/render; services hold logic; utilities are pure. One reason to change.
- **O** — Extend via registry/strategy/new data, not by growing `switch`/`if` chains. Use discriminated unions with exhaustive `never` checks.
- **L** — Implementations are drop-in substitutable; never throw "not supported" from an override — split the interface.
- **I** — Small role-specific interfaces/tokens (`PdfExporter`, not a god `PdfService`).
- **D** — Depend on abstractions (`InjectionToken`/abstract class) for storage, workers, downloads, file I/O where it aids testing. `inject()` only; never `new` a service.

### Other
- KISS, YAGNI, composition over inheritance, Law of Demeter, fail fast, make illegal states unrepresentable.
- Size smell: file > ~300 lines or > 1 responsibility → split. (See §12 for known violations — never make them bigger.)
- Immutability by default; mutate only in `immer` producers or local scope.
- No mutable module-level state; singletons only via Angular DI.

### Design patterns — only when they remove complexity
| Need | Pattern |
|---|---|
| Undo/redo | **Command** (execute/undo, bounded stack, patches not full PDFs) |
| Per-tool/format behavior (export, convert, annotation render) | **Strategy** + registry |
| Creating annotations/tools/pages | **Factory** |
| Export/processing jobs | **Pipeline** (read → page ops → overlays → images → signatures → serialize) |
| Worker RPC | **Facade/Proxy** (`comlink` behind a typed service, e.g. `PdfWorkerService`) |
| Storage/download/file access | **Repository / Adapter** over IndexedDB & browser APIs |
| Reactive state | **Observer** via Signals/RxJS; derive with `computed` |
| Cross-feature handoff | **Mediator** service (e.g. `SignatureHandoffService`), not component coupling |

---

## 5. Angular Standards

- Standalone components only; no NgModules. Every feature route is lazy (`loadComponent`/`loadChildren`).
- `ChangeDetectionStrategy.OnPush` on every new/touched component.
- Use `inject()`, `input()`/`output()`/`model()`, `viewChild()`, `computed()`; `effect()` sparingly, never to sync state `computed` can derive.
- Built-in control flow (`@if`, `@for` with `track`, `@switch`). No `*ngIf/*ngFor` in new code.
- Templates: no heavy expressions or method calls; precompute with `computed`/pipes.
- Subscriptions via `takeUntilDestroyed`, `async`, or `toSignal`. Release listeners, observers, object URLs, canvases, workers in `DestroyRef.onDestroy`.
- Strict typing: typed events, forms, DI tokens, route data. `readonly` by default; prefer discriminated unions over `Record<string, unknown>`.
- Naming: kebab-case files (`*.component.ts`, `*.service.ts`, `*.util.ts`, `*.model(s).ts`, `*.worker.ts`, `*.spec.ts`), `PascalCase` types, `camelCase` members, `UPPER_SNAKE` constants, signals without `$`, observables with `$`.
- Feature layout: `components/`, `services/`, `state/`, `models/` as needed; specs co-located. A feature's public surface is its route component.
- Presentational components: inputs/outputs only — no PDF logic, storage, or worker access.

### State
One small signal-based service per concern: document, editor (tool/selection), viewport, history, UI, settings, recent docs, processing. No giant store. Expose `asReadonly()` signals; mutate via intent-named methods.

---

## 6. PDF Architecture

```
Component → Feature state service → Core PDF service (facade) → Worker (comlink) → pdf-lib / pdfium / qpdf / pdf.js
```

- **Rendering** (pdf.js, `pdf-render.service`) ≠ **editing model** (annotations/overlay; Fabric + typed models) ≠ **export** (`pdf-export.service`). The viewer DOM is never the source of truth.
- Separate *overlay content* from *modifying embedded content* (native text edit via pdfium). Never claim original-text editing beyond what pdfium/pdf-lib safely do.
- **Workers** for anything that can block the UI (render batches, merge/split/compress, OCR, conversion, pdfium, encryption). Only structured-cloneable data crosses; **transfer** `ArrayBuffer`s. No DOM/Angular objects in workers. Terminate when idle/destroyed. Worker code must pass `tsconfig.worker.json`.
- **Memory**: no duplicate buffers/needless clones; release object URLs, canvases, pdf.js docs/pages (`destroy()`/`cleanup()`); render only visible pages; low-res thumbnails; history as patches; batch large jobs incrementally.
- **Export**: single composable pipeline → Blob → `DownloadService`. Filenames `<name>-edited.pdf`, `-merged`, `-compressed`, …, sanitized.
- **Honesty**: compression reports real before/after sizes and limits; security uses only what pdf-lib/qpdf support, with clear limitation messages; OCR/Office conversions state fidelity limits.
- **Errors**: throw typed errors from `core/errors/pdf-errors.ts` (`PdfError` base; `InvalidPdfError`, `PdfLoadError`, `PdfRenderError`, `PdfExportError`, `FileValidationError`, `UnsupportedPdfOperationError`). Add new subclasses there (and a `StorageError` if storage failures need distinguishing). Map to toast/dialog **only at the UI boundary**. No stack traces in UI; never swallow silently; handle password-protected PDFs explicitly.
- **Logging**: none in production paths. No `console.log`; existing `console.warn/error` must not include document data. Use a dev-only logger if needed.

---

## 7. UX, Design System, Accessibility

- Visual language = Stitch design + `_tokens.scss`. **Never hard-code colors, radii, shadows, spacing** — use tokens/CSS variables. Support light, dark, system, and high-contrast.
- Use Bootstrap grid/utilities/breakpoints; don't duplicate its CSS or let raw Bootstrap override the brand.
- Icons: Font Awesome only; icon-only buttons need `aria-label` + tooltip (`mobile-tooltip` directive).
- Responsive and all-device support is mandatory for every feature — see §7.1.
- A11y: semantic HTML, full keyboard operability, visible focus, dialog focus trap + return, ARIA only when native semantics fall short, AA contrast, no color-only state, `prefers-reduced-motion`, live regions for toasts/progress.
- Every feature has empty, loading, processing (progress if determinable), success, and error states. No blank screens.
- Pointer Events for all interaction.
- Frictionless core flow (open → edit/process → export): no interstitials, signup, or upload confirmations.
- Shortcuts must not break browser/a11y defaults (Ctrl/Cmd+Z, Shift+Z, F).

### 7.1 All-Device Requirements (apply to EVERY feature, even if the prompt doesn't say so)

Every new or changed feature MUST work well, and be optimized, on phones, tablets, laptops, and large desktops — in portrait and landscape, with touch, mouse, pen, and keyboard. "Desktop first, mobile later" is not acceptable; design **mobile-first**, then enhance upward. A feature is not done until it is verified on all device classes below.

| Class | Width | Layout expectation |
|---|---|---|
| Small phone | 320–479px | Single column, full-width canvas/cards, bottom toolbar/bottom sheets, no sidebars |
| Phone / large phone | 480–767px | Single column, collapsible panels, sticky bottom actions |
| Tablet | 768–1023px | Two-pane where useful, collapsible side panels, touch-sized controls |
| Laptop/desktop | 1024–1439px | Full toolbar + side panels |
| Large/ultra-wide | ≥1440px | Constrain content max-width; no stretched or lost layouts |

**Layout**
- Use Bootstrap breakpoints/grid/flex utilities and token-based spacing; no fixed widths/heights that break layouts; use `min()/max()/clamp()`, `rem`, `%`, `fr`, container/media queries.
- Zero horizontal overflow at any width (check 320px). Long filenames/text must wrap or truncate with a tooltip.
- Use `dvh/svh` (not `100vh`) for full-height layouts so mobile browser chrome and on-screen keyboards don't clip UI. Respect safe areas (`env(safe-area-inset-*)`) for notched devices and bottom bars.
- Support portrait and landscape and window resize/split-screen without losing state.
- Desktop-only patterns (hover menus, right-click-only actions, tiny icon toolbars, drag-only flows) MUST have touch/keyboard equivalents.

**Input**
- Pointer Events only (no separate mouse/touch code paths); set `touch-action` deliberately on canvases to avoid scroll/gesture conflicts; support pinch-zoom and pan on the document canvas, long-press where right-click would be used.
- Touch targets ≥ 44×44px with adequate spacing; hover is an enhancement, never the only way to reveal functionality.
- Inputs use correct `type`/`inputmode`/`autocomplete` and ≥16px font on mobile to prevent iOS zoom.
- File intake works via picker, drag-and-drop (desktop), paste, and mobile camera/files app where relevant.

**Performance (device-aware)**
- Assume low-end phones: limited RAM/CPU, slow networks for first load. Keep the initial bundle small; lazy-load heavy libs and WASM only when a tool needs them.
- Scale render resolution to `devicePixelRatio` with a cap and to the visible viewport; use lower-resolution thumbnails; virtualize long page lists; render only visible pages; free canvases on scroll-out.
- Guard memory-heavy operations: check file size/page count, warn or process in chunks on constrained devices, never freeze the main thread (workers), and show progress with a cancel option for long jobs.
- Avoid layout thrash, large re-renders, and animations that aren't `transform/opacity`; honor `prefers-reduced-motion`.
- Use `@defer`, lazy routes, `NgOptimizedImage`/proper image sizing, and responsive images where applicable. Don't regress Core Web Vitals (LCP, INP, CLS).

**Adaptive UX**
- Adapt, don't just shrink: toolbars → bottom bars/overflow menus, side panels → bottom sheets/drawers, modals → full-screen sheets on small screens, tables → stacked cards.
- Keep primary action reachable (thumb zone) on phones and always visible (sticky) during long forms/previews.
- Handle offline/background-tab/orientation-change/low-memory failures gracefully with clear messages (typed errors, §6).
- Support light/dark/high-contrast and text scaling up to 200% without clipping.

**Verification (required before claiming done)**
- Check at 320, 375, 768, 1024, 1280, and ≥1440px widths, both orientations for phone/tablet, using browser device emulation (touch + throttled CPU/network where practical).
- Verify: no overflow, tappable controls, working touch gestures, keyboard-only path, no layout shift, acceptable performance on throttled CPU with a large PDF.
- State explicitly in the final report which device classes were verified and which could not be.

Unless the user explicitly scopes a request to one device class, **assume all device classes are in scope**. Add component specs for responsive logic (e.g. breakpoint-driven state) where it exists.

---

## 8. Adding or Changing a Tool (checklist)

1. Add a `PdfToolDefinition` in `core/constants/pdf-tools.ts` (slug, category, engine, keywords, accept/multiple).
2. Add SEO entries in `tool-seo.ts` / `seo-data.ts`.
3. Add a lazy route with `title` in `app.routes.ts`.
4. Build the feature under `features/<tool>/` composing shared components; put logic in a core service (worker-backed if heavy).
5. Add `public/sitemap.xml` entry; run `npm run build` (includes prerender).
6. Add specs (service/util first), then component specs for non-trivial UI.
7. Honest limitations copy for anything lossy.

SEO/hosting: static on Cloudflare Pages. Keep security headers in `public/_headers`; never loosen CSP/permissions without reason. Immutable caching only for hashed assets; unhashed WASM stays revalidated.

---

## 9. Testing & Quality Gates

```
npm run check   # ngc (app) + tsc (worker), no emit — fast gate
npm test -- --watch=false --browsers=ChromeHeadless
npm run build   # ng build + static page generation
```

- **Never leave check/build broken; never claim "done" without running them** (and tests for behavior changes). If something can't be run, say so.
- Every behavior change ships tests. Priority: pure utils/services → component tests → workflow integration (open → annotate → undo/redo → export; select → reorder → merge → download).
- Test behavior, not implementation. Fake workers/storage/download via DI. Deterministic (no real timers/network). Bug fix ⇒ failing regression test first.
- Before finishing verify: no console errors, no unexpected network requests, responsive at 320/768/1280, keyboard path, dark mode, no leaked URLs/workers.
- **Definition of Done**: UI + state + interaction + validation + processing + error handling + a11y + **all-device responsive & optimized (§7.1)** + export/result + tests.

---

## 10. Workflow Rules for Agents

1. **Inspect first** via graphify (§11); don't assume structure.
2. **Smallest coherent change.** No drive-by refactors; don't mix refactor and feature. Preserve conventions.
3. **Reuse before creating.** Extend shared pieces over parallel new ones.
4. **Boy-scout rule, bounded:** when touching a legacy file, follow current standards for the code you change (OnPush, control flow, typed errors) — don't rewrite the rest.
5. **Every feature targets all devices** (§7.1) by default — design mobile-first and verify across breakpoints without being asked.
6. **Validate** with check/test/build. Fix root causes; no `@ts-ignore`, `any`, disabled tests, or suppressed errors to pass.
7. **Privacy/security review** for anything touching files, workers, storage, or dependencies.
8. **Comments** explain *why*. TSDoc on non-obvious public APIs. Remove dead code and stray `console.log`; no commented-out blocks.
9. **Commits**: Conventional Commits (`feat(scope):`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`), small and focused. Never commit `dist/`, `node_modules/`, secrets, or user documents. Don't commit unless asked.
10. **Final report** (brief): what changed, files, dependencies (+reason), validation + results, device classes verified, limitations, next step. Never overstate.
11. If a request is ambiguous or conflicts with §1, ask or push back.

---

## 11. graphify (codebase knowledge graph)

Graph lives in `graphify-out/`. On `/graphify`, use the graphify skill first.

- Codebase questions: `graphify query "<question>"` first when `graphify-out/graph.json` exists; `graphify path "<A>" "<B>"` for relationships; `graphify explain "<concept>"` for one symbol.
- Task→file workflow: `graphify query "<task>" --budget 1200` → open each `NODE`'s `source_file` at `source_location` → use `--dfs`/`path` for call chains → `explain` for named symbols → grep/glob only if no match or graph is stale.
- Dirty `graphify-out/` is expected; don't skip graphify because of it.
- Broad navigation: `graphify-out/wiki/index.md` if present; `GRAPH_REPORT.md` only for architecture reviews.
- After code changes run `graphify update .` (AST-only, free). A post-commit hook also refreshes it.
- Vendored/generated files are excluded via `.graphifyignore`.

---

## 12. Known Debt (don't worsen; pay down opportunistically)

- `features/editor/editor.component.ts` is ~7,300 lines — a god component. Never add logic to it; extract into `features/editor/services|state|components` (history/Command, tool strategies, export orchestration).
- `pdf-export.service.ts` (~800 lines) should move toward the pipeline-stage design in §4/§6.
- Most components lack `OnPush` (only a minority use it) and a couple of files still use `*ngIf/*ngFor`; migrate when touching them.
- Some `console.warn/error` calls remain in services; replace with typed errors/toasts or a dev-only logger.
- `@angular/material` should be phased out in favor of Bootstrap + tokens.
- Zone.js is still enabled; the goal is zoneless.
