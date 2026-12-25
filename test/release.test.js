const assert = require("node:assert/strict");
const { test } = require("node:test");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { createApp } = require("../index");
const { createSessions, hashPassword } = require("../lib/auth");
const { createCatalog } = require("../lib/catalog");
const { initialCatalog, localStorage } = require("../lib/store");
const { createReview } = require("../lib/review");

test("repository deployment restores private products and photos only after a complete seed", async context => {
  const dir = await fs.mkdtemp(join(tmpdir(), "release-"));
  context.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = "0123456789abcdef.jpg";
  const products = [{ id: "101", denso: "1234", price: "500", photos: [{ file }] }];
  const assets = new Map();
  const storage = {
    ...localStorage(),
    async readAsset(key) { return assets.get(key); },
    async addAsset(key, bytes) { if (!assets.has(key)) assets.set(key, bytes); },
  };
  await assert.rejects(initialCatalog(storage, dir), /无初始目录/);
  await fs.writeFile(join(dir, "catalog.json"), JSON.stringify(products));
  await assert.rejects(initialCatalog(storage, dir), /ENOENT/);
  assert.ok(!assets.has("catalog.json"));
  await fs.mkdir(join(dir, "images"));
  await fs.writeFile(join(dir, "images", file), "sample");
  await initialCatalog(storage, dir);
  const restored = await initialCatalog(storage, join(dir, "empty"));
  assert.equal(restored.get("101").price, "500");
  assert.equal((await restored.photo("101", 0)).base64, Buffer.from("sample").toString("base64"));
});

test("distinct aliases do not match a sequence spanning two numbers", () => {
  const catalog = createCatalog([{ id: "1", denso: "095000-8970/8972\n293200-6891", oem: "16600-AW40C/40A/401" }]);
  assert.equal(catalog.search("89722932", 1).total, 0);
  assert.equal(catalog.search("8970897", 1).total, 0);
  assert.equal(catalog.search("095000 8972", 1).results[0].exact, true);
  assert.equal(catalog.search("16600-aw401", 1).results[0].exact, true);
});

test("review login and writes are isolated; the deadline also closes existing sessions", async context => {
  let now = 100;
  const secret = "test-only-signing-secret-32-bytes-long";
  const password = "local-release-test";
  const review = createReview({
    username: "sample", hash: await hashPassword(password), issued: 0, expires: 5000,
    image: Buffer.from("test").toString("base64"),
  }, secret, localStorage(), () => now);
  const sessions = createSessions(secret);
  const app = createApp({
    catalog: createCatalog([{ id: "real", denso: "999", photos: [] }]),
    sessions, login: async () => null, review,
  });
  const server = app.listen(0, "127.0.0.1");
  context.after(() => server.close());
  await once(server, "listening");
  const send = (path, token, body) => fetch("http://127.0.0.1:" + server.address().port + "/api/" + path, {
    method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: body ? JSON.stringify(body) : undefined,
  });
  const login = () => send("login", "", { username: "sample", password });
  const { token } = await (await login()).json();
  assert.ok(token);
  assert.equal((await send("products/real", token)).status, 404);
  assert.equal((await send("products/real/photos/0", token)).status, 404);
  assert.equal((await send("products/sample-0/photos/0", token)).status, 200);
  assert.equal((await send("products", token, { series: "A", category: "B", denso: "17" })).status, 201);
  assert.equal((await (await send("products/stats", token)).json()).total, 5);
  assert.equal((await (await send("products/stats", sessions.issue("real"))).json()).total, 1);
  now = 5000;
  assert.equal((await send("products/stats", token)).status, 401);
  assert.equal((await login()).status, 401);
});

test("keyboard confirmation uses the current value and discards stale results", async context => {
  let page;
  global.Page = definition => { page = { ...definition, setData(values) { Object.assign(this.data, values); } }; };
  require("../miniprogram/pages/search/index");
  delete global.Page;
  const previous = Promise.withResolvers();
  global.wx = {
    getStorageSync: () => "session",
    cloud: {
      callContainer: ({ path }) => {
        if (path.endsWith("q=old&page=1")) return previous.promise;
        assert.match(path, /q=1234&page=1/);
        return { statusCode: 200, data: { total: 1, results: [{ id: "right", denso: "12-34" }] } };
      },
    },
  };
  context.after(() => { delete global.wx; });
  const pending = page.submit({ detail: { value: "old" } });
  await page.submit({ detail: { value: "1234" } });
  previous.resolve({ statusCode: 200, data: { total: 0, results: [] } });
  await pending;
  assert.equal(page.data.results[0].id, "right");
  assert.equal(page.data.results[0].rows[0].parts[0].hit, true);
  page.clearQuery();
  assert.equal(page.data.state, "idle");
});
