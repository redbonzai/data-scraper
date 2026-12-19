// Loads .env for local runs; CI provides variables directly. Unit tests never need real services.
import { config } from "dotenv";
import { resolve } from "node:path";

process.env.NODE_ENV = "test"; // set before .env so dotenv cannot override it (no pretty-print transport in tests)
process.env.LOG_LEVEL = process.env.LOG_LEVEL ?? "silent";
// No paid Claude calls from any test, even when .env holds a real key: set empty before .env is read (dotenv never
// overrides). Tests of the Claude client set their own fake key.
process.env.ANTHROPIC_API_KEY = "";
process.env.EXTRACTION_MODEL = "";
config({ path: resolve(__dirname, "../../.env"), quiet: true });
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
// Unit tests never connect, but modules that load the config validate the environment on import. A placeholder
// keeps them independent of .env and of the CI job's variables (integration and E2E set a real test database).
process.env.DATABASE_URL ??= "postgresql://unit:unit@127.0.0.1:1/unit_tests_never_connect";
process.env.QUEUE_PREFIX = "le-test";
// Offline search provider; no paid API calls from tests.
process.env.SEARCH_FAKE = "true";
// Fake Apollo: tests never spend enrichment credits, even when .env holds a real APOLLO_API_KEY.
process.env.ENRICHMENT_FAKE = "true";
// Fake Gmail: tests never send real email, even when .env holds Google credentials.
process.env.GMAIL_FAKE = "true";
process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
