// Imported FIRST by tests/setup.ts, before anything that loads lib/env.
// Tests use the real local Redis but a separate logical database (15), so FLUSHDB between tests
// never touches development cache or rate-limit keys.
const TEST_REDIS_DB = "15";

const url = process.env.REDIS_URL;
if (url) {
  try {
    const parsed = new URL(url);
    parsed.pathname = `/${TEST_REDIS_DB}`;
    process.env.REDIS_URL = parsed.toString();
  } catch {
    // Leave it: lib/env reports the invalid URL by name.
  }
}
