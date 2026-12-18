# Frontend Testing Standard (web/)

- Vitest + React Testing Library + jsdom; specs co-located as `*.test.ts(x)` in `web/src/`.
- Cover: API client functions (mock `fetch`), hooks' loading/error/success branches, and interactive components (forms, dialogs, drag and drop).
- Query by role and label, not by class names or test ids, unless no accessible name exists.
- No real network: mock the API client module.
- Mock the API with `mockApi({ "METHOD /v1/path": response })` and render a route with `renderAt("/path")` (`web/src/test/render.tsx`); assert on the request bodies the screen sends.
- Every screen test covers the four states (loading, empty, error, success) and any refusal message from the API.
- Run: `npm --prefix web test`; coverage target 80% for `web/src/lib`, `web/src/components` and `web/src/routes`.
