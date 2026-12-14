# E2E Testing Standard

- Supertest against the full `AppModule` on real Postgres + Redis (same Docker services as integration).
- Specs: `test/e2e/**/*.e2e-spec.ts`; config `test/jest-e2e.json`.
- Sign in through the test helper `signInAs(app, email)`, which creates a real session row and returns the cookie. It is only available when `NODE_ENV=test`; it never ships in production code paths.
- Every controller gets: 401 without a session, 403 for a signed-in non-admin where relevant (`@SuperAdmin()`), and the happy path.
- Assert the error body shape `{ error: { code, message } }` on failures.
- Truncate tables in `beforeEach`.

```typescript
describe("GET /api/v1/access-rules (e2e)", () => {
  it("401 without a session", () =>
    request(app.getHttpServer()).get("/api/v1/access-rules").expect(401));

  it("200 for a super admin", async () => {
    const cookie = await signInAs(app, "owner@warehousejobs.com", { superAdmin: true });
    await request(app.getHttpServer()).get("/api/v1/access-rules").set("Cookie", cookie).expect(200);
  });
});
```
