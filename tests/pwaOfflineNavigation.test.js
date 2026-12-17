import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

test("offline navigation keeps the complete installed version after seeing newer HTML online", async () => {
  const handlers = {};
  const scope = "https://kaizen.test/";
  const key = scope + "index.html";
  const oldHtml = '<script src="/assets/installed.js"></script>';
  const newHtml = '<script src="/assets/not-yet-installed.js"></script>';
  const cache = new Map([[key, oldHtml]]);
  let network = true;
  const source = await readFile(new URL("../src/kaizen-sw.js", import.meta.url), "utf8");
  vm.runInNewContext(source.replace("__KAIZEN_PRECACHE_MANIFEST__", "[]"), {
    self: { registration: { scope }, addEventListener: (name, handler) => { handlers[name] = handler; } },
    caches: { open: async () => ({
      match: async path => cache.has(path) ? new Response(cache.get(path)) : undefined,
      put: async (path, response) => cache.set(path, await response.text()),
    }) },
    fetch: async () => { if (!network) throw new TypeError("offline"); return new Response(newHtml); },
    URL,
    Response,
  });
  const navigate = () => {
    let result;
    handlers.fetch({
      request: { url: scope, method: "GET", mode: "navigate" },
      respondWith: promise => { result = promise; },
    });
    return result;
  };
  assert.equal(await (await navigate()).text(), newHtml);
  network = false;
  assert.equal(await (await navigate()).text(), oldHtml);
});
