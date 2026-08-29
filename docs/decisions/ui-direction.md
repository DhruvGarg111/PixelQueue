# Decision: UI direction and mobile annotation policy

**Status:** adopted for the redesign work packages.

**Context:** The [modular monolith and UI/UX plan](../modular-monolith-ui-ux-plan.md)
offered three interface directions (Standard, Advanced, Avant-Garde) and a
mobile authoring question. The warm paper/ink/terracotta system is already
partially in place from the current redesign branch.

**Decision:**

- Adopt the **Advanced** direction: an "annotation operations desk" that is
  project-centered, compact, task-driven, and canvas-first, keeping the warm
  palette and functional density. No decorative gradients, filler icons, fake
  statistics, glassmorphism, or motion that does not explain a state change.
- Mobile policy for the first redesign release: view/upload/review support on
  narrow screens; full geometry authoring is deferred unless a later
  touch-canvas milestone proves it reliable. Below 768px the annotation route
  supports inspection, status, and upload only.
- Typography stays Instrument Sans (body) / Sora (display) / DM Mono
  (identifiers, timestamps, revisions) with fonts and Material Symbols
  self-hosted so the self-hosted product never depends on Google Fonts.
- 16px desktop body text, 40px desktop controls, 44px touch targets,
  120–220ms transitions, WCAG 2.2 AA contrast, and `prefers-reduced-motion`
  support are hard requirements for every UI work package.

**Consequences:**

- Stable URLs (`/projects`, `/projects/:id`, `.../annotate`, `.../review`,
  `.../exports`) are preserved inside a persistent project shell.
- Dark theme stays out of scope until the primary light workflow is coherent.
- Page-level workflow rewrites (annotate, review, exports) land after the
  shared shell/tokens work package, each behind reviewable diffs with
  behavior contracts preserved.
