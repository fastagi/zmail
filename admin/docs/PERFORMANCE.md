# Admin Console Performance

## Build Budgets

`pnpm build` measures compressed production assets:

| Metric                        |  Budget |
| ----------------------------- | ------: |
| Total JavaScript gzip         | 345 KiB |
| Largest JavaScript chunk gzip | 180 KiB |
| Total CSS gzip                |  50 KiB |

The build also fails when source maps or a server bundle appear. Budget changes
must include before/after production measurements and a clear user-facing
reason.

Budget history for total JavaScript gzip:

- 300 KiB to 335 KiB with the multi-provider AI copilot and operator observability
  pages (4c9e4125); that change did not record measurements here.
- 335 KiB to 345 KiB on 2026-12-10 for the operator Mail providers page (PR #290):
  SES account summary, identity check, test send, and delivery events, with
  their en-US and zh-Hans copy. Measured with `pnpm build`, before PR #290:
  329,309 B total JavaScript gzip, largest chunk 132,260 B; after: 346,187 B,
  largest chunk 140,034 B. The route already loads lazily (automatic code
  splitting); this budget sums every chunk, so splitting cannot lower it. About
  7.0 KB is the route chunk and the rest is the eagerly bundled translation
  resources and generated API types.

## Implementation Rules

- Keep TanStack Router automatic code splitting enabled.
- Route entries import feature pages; avoid importing all optional features
  through the root layout.
- Use TanStack Query for remote cache behavior instead of duplicate global
  stores.
- Keep provider composition small and stable.
- Prefer native platform APIs and existing dependencies over another runtime
  package.
- Import icons by name and avoid broad barrel imports for large libraries.
- Treat `index.html` as revalidated and content-hashed assets as immutable.

## Evidence

Build budgets are synthetic engineering evidence, not field Web Vitals.
Production applications should collect LCP, INP, and CLS at the 75th
percentile under an explicit device/reporting policy before making user
performance claims.

Use a bundle analyzer only when a shared dependency or route regression needs
diagnosis. Do not add analyzer runtime to the default production graph.
