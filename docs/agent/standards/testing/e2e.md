# E2E Testing Standard

- Supertest against the full `AppModule` on real Postgres + Redis (same Docker services as integration).
- Specs: `test/e2e/**/*.e2e-spec.ts`; config `test/jest-e2e.json`.
- Build the app with `createTestApp()` and sign in with `signInAs(app, email)`, which creates a real session row and returns the cookie. It lives in `test/helpers/` and never ships in production code. `owner@example.org` is a super admin in tests; any other allowed email is a regular admin.
- Send the `CSRF` header (`X-Requested-With: lead-engine`) on every mutating request, and test that a mutation without it gets 403.
- Every controller gets: 401 without a session, 403 for a regular admin on `@SuperAdmin()` routes, 422 for invalid input, 404 for a missing id, and the happy path. Public routes get a test without a session and a test with a forged token.
- Assert the error body shape `{ error: { code, message } }` on failures.
- Truncate tables in `beforeEach`.

```typescript
describe("GET /api/v1/access-rules (e2e)", () => {
  it("401 without a session", () =>
    request(app.getHttpServer()).get("/api/v1/access-rules").expect(401));

  it("200 for a super admin", async () => {
    const cookie = await signInAs(app, "owner@example.org"); // super admin in tests
    await request(app.getHttpServer()).get("/api/v1/access-rules").set("Cookie", cookie).expect(200);
  });
});
```
