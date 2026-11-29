# @sb/kernel

The shared kernel: the IDs (`PrRef`, `Sha`, `WorkItemId`, `FilePosition`), `Result`, the `DomainEvent` shape and the cross-cutting ports (`Clock`, `IdGenerator`, `Logger`) that every context and adapter may use. It holds types and tiny constructors only, no behaviour of any context.

## Boundaries

- May import: nothing outside `packages/kernel`, not even Node built-ins.
- Must not import: any other package or core module (`kernel-is-pure`, enforced by dependency-cruiser; tests are exempt).

## Invariants

- Contexts never import each other; they share only what is here. Adding a type here makes it shared by every context, so keep it to IDs and primitives.
- Branded IDs (`Sha`, `WorkItemId`) are plain strings at runtime; the brand only stops mixing them up at compile time.
- Event times (`DomainEvent.occurredAt`) are ISO-8601 UTC strings.

## Key decisions

- [Architecture: Domain model](../../docs/architecture.md#domain-model), [Repo structure](../../docs/architecture.md#repo-structure)

## Entry points

`src/index.ts`: the only public surface.
