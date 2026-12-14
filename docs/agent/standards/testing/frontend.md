# Frontend Testing Standard (web/)

- Vitest + React Testing Library + jsdom; specs co-located as `*.test.ts(x)` in `web/src/`.
- Cover: API client functions (mock `fetch`), hooks' loading/error/success branches, and interactive components (forms, dialogs, drag and drop).
- Query by role and label, not by class names or test ids, unless no accessible name exists.
- No real network: mock the API client module.
- Run: `npm --prefix web test`; coverage target 80% for `web/src/lib` and `web/src/components`.
