# @sb/&lt;name&gt;

<!-- Copy to <package>/README.md and add <package>/CLAUDE.md containing only `@./README.md`.
     Keep it to the why and the must-nots; the code says what. Aim for 20-40 lines. -->

One paragraph: what this package is for, and what it deliberately does not do.

## Boundaries

- May import: …
- Must not import: … (enforced by dependency-cruiser)

## Invariants

- Rules that must stay true, and why.

## Key decisions

- Links to ADRs in `docs/adr/` and sections of `docs/architecture.md`.

## Entry points

`src/index.ts`: the only public surface.
