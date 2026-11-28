export interface DomainEvent<T extends string = string, P = unknown> {
  readonly type: T
  readonly occurredAt: string
  readonly payload: P
}
