// Loads .env for local runs; CI provides variables directly. Unit tests never need real services.
import { config } from "dotenv";
import { resolve } from "node:path";

process.env.NODE_ENV = "test"; // set before .env so dotenv cannot override it (no pretty-print transport in tests)
process.env.LOG_LEVEL = process.env.LOG_LEVEL ?? "silent";
config({ path: resolve(__dirname, "../../.env"), quiet: true });
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.QUEUE_PREFIX = "le-test";
// Offline search provider; no paid API calls from tests.
process.env.SEARCH_FAKE = "true";
