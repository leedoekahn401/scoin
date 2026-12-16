## What

<!-- One or two sentences. -->

## Requirements covered

<!-- FR-xxx-xx, and the criteria delivered: US-xxx-xx-AC1… (docs/user-stories.md) -->

## Checklist

- [ ] Tests added or updated (unit and/or e2e), named with the criterion they check
- [ ] Schema changed? One new migration in this PR, no edits to applied ones
- [ ] API changed? `pnpm api:generate` run and the regenerated client committed
- [ ] Money stays in integer credits; "today" uses `vn-day.ts`
- [ ] UI changed? Follows `docs/frontend/DESIGN.md`, `pnpm lint:design` passes, before/after screenshots attached
