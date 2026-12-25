import { readFileSync } from "node:fs";
import vm from "node:vm";
import { expect, it, vi } from "vitest";

const ORIGIN = "https://fintrack.test";

/** Runs public/sw.js and answers one navigation with it. */
async function navigate(path: string, openWindows: string[], online = true) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const fetch = vi.fn(async () => {
    if (!online) throw new TypeError("offline");
    return new Response("network");
  });
  vm.runInNewContext(readFileSync("public/sw.js", "utf8"), {
    self: {
      addEventListener: (type: string, fn: (event: unknown) => void) => (handlers[type] = fn),
      location: new URL(ORIGIN),
      clients: { matchAll: async () => openWindows.map((id) => ({ id })) },
    },
    caches: { match: async () => new Response("cached") },
    fetch,
    URL,
    Response,
  });
  let answer: Promise<Response> | undefined;
  handlers.fetch({
    request: { method: "GET", mode: "navigate", url: ORIGIN + path },
    resultingClientId: "new",
    respondWith: (r: Promise<Response>) => (answer = r),
  });
  return { body: await (await answer!).text(), fetch };
}

it("answers a cold launch without the network", async () => {
  for (const windows of [[], ["new"]]) {
    const { body, fetch } = await navigate("/", windows);
    expect(body).toContain("<title>FinTrack</title>");
    expect(fetch).not.toHaveBeenCalled();
  }
});

it("lets the launch screen's own navigation through, so it cannot loop", async () => {
  expect((await navigate("/", ["launch"])).body).toBe("network");
  expect((await navigate("/?launched=1", [])).body).toBe("network");
});

it("leaves every other page alone", async () => {
  expect((await navigate("/login", [])).body).toBe("network");
  expect((await navigate("/transactions?action=upload", [])).body).toBe("network");
});

it("still falls back to the cached shell offline", async () => {
  expect((await navigate("/", ["launch"], false)).body).toBe("cached");
});
