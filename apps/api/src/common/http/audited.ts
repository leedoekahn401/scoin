/**
 * Result of changing something that already existed: route() answers with `after` and writes both
 * to the audit log (FR-AUD-01). Build `before` in the same shape as `after`.
 */
export class Audited<T> {
  constructor(
    readonly after: T,
    readonly before: unknown,
  ) {}
}
