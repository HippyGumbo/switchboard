## Summary

<!-- What changes and why. Lead with the outcome. -->

## Spec

<!-- Link docs/specs/<spec-name>/ and the requirement IDs covered, or "n/a" for trivial fixes. -->

## Testing

<!-- How you verified the change beyond the checklist below. -->

## Checklist

- [ ] `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build` and `pnpm test` pass
- [ ] Follows the architecture rules in `AGENTS.md` (engine owns state, context boundaries)
- [ ] README, ADRs and glossary updated if a boundary, invariant or term changed
- [ ] Spec `drift.md` and `validation.md` are current (feature work only)
