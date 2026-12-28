// Runs the built Void app inside workerd for tests, through Wrangler's test
// harness. test/build.ts builds it into dist/ first.

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createTestHarness } from "wrangler"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

export interface TestWorker {
  /** Sends a GET and returns status, headers and body text. */
  readonly get: (
    path: string,
    init?: { readonly headers?: Record<string, string>; readonly cf?: Record<string, unknown> },
  ) => Promise<{ status: number; headers: Headers; text: string }>
  readonly dispose: () => Promise<void>
}

export const startWorker = async (): Promise<TestWorker> => {
  const harness = createTestHarness({ root: ROOT, workers: [{ configPath: join(ROOT, "dist/ssr/wrangler.json") }] })
  await harness.listen()
  return {
    get: async (path, init = {}) => {
      const response = await harness.fetch(`https://tools.test${path}`, {
        headers: init.headers ?? {},
        ...(init.cf ? { cf: init.cf } : {}),
        redirect: "manual",
      })
      // React separates neighbouring pieces of text with empty comments; a reader doesn't see them.
      const text = (await response.text()).replaceAll("<!-- -->", "")
      return { status: response.status, headers: response.headers as unknown as Headers, text }
    },
    dispose: () => harness.close(),
  }
}
