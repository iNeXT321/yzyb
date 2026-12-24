const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { mkdtemp, rm, writeFile } = require("node:fs/promises");
const { once } = require("node:events");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");
const { createApp } = require("../index");
const { createCatalog } = require("../lib/catalog");
const { createAccountLogin, createSessions, hashPassword } = require("../lib/auth");

test("requires a verified, unexpired session on search, detail and photo endpoints", async (t) => {
  let now = 0;
  const secret = "test-key-used-for-session-signing";
  const sessions = createSessions(secret, () => now);
  const username = "test-user";
  const password = "test-catalog-password";
  const login = createAccountLogin(username, await hashPassword(password));
  const imageDir = await mkdtemp(join(tmpdir(), "chenghe-test-"));
  t.after(() => rm(imageDir, { recursive: true, force: true }));
  const file = "acbd1234567890ef.jpg";
  const image = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  await writeFile(join(imageDir, file), image);

  const catalog = createCatalog([{
    id: "1-5", denso: "095000-5600", oem: "1465A041", photos: [{ file, shared: true }],
  }], imageDir);
  const app = createApp({ catalog, sessions, login });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");

  function request(path, options) {
    return fetch(`http://127.0.0.1:${server.address().port}${path}`, options);
  }

  const search = "/api/products?q=1465a041";
  const detail = "/api/products/1-5";
  const photo = detail + "/photos/0";
  for (const path of [search, detail, photo]) {
    const response = await request(path);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }

  const headers = { "Content-Type": "application/json" };
  const signIn = (body) => request("/api/login", { method: "POST", headers, body: JSON.stringify(body) });
  const health = await request("/healthz");
  assert.deepEqual(await health.json(), {
    service: "chenghe-parts", version: require("../package.json").version, loginMode: "account", ready: true,
  });
  const emptyLogin = await signIn({});
  assert.equal(emptyLogin.status, 400);
  assert.deepEqual(await emptyLogin.json(), { message: "请输入有效的账号和密码" });
  assert.equal((await signIn({ code: "old-wechat-code" })).status, 400);
  assert.equal((await signIn({ username, password: "incorrect" })).status, 401);
  assert.equal((await signIn({ username: "other", password })).status, 401);
  const signedIn = await signIn({ username, password });
  assert.equal(signedIn.status, 200);
  const { token } = await signedIn.json();

  const oldPayload = Buffer.from(JSON.stringify({ sub: "test-openid", exp: 1000 })).toString("base64url");
  const oldSignature = createHmac("sha256", secret).update(oldPayload).digest("base64url");
  const oldSession = { headers: { Authorization: `Bearer ${oldPayload}.${oldSignature}` } };
  assert.equal((await request(search, oldSession)).status, 401);

  const options = { headers: { Authorization: `Bearer ${token}` } };
  assert.equal((await request("/api/session", options)).status, 200);
  assert.equal((await request("/api/products?q=-", options)).status, 400);
  assert.equal((await request("/api/products?q=095000&page=0", options)).status, 400);
  assert.equal((await (await request(search, options)).json()).results[0].id, "1-5");
  assert.deepEqual((await (await request(detail, options)).json()).photos, [{ index: 0, shared: true }]);
  assert.equal((await (await request(photo, options)).json()).base64, image.toString("base64"));
  assert.equal((await request(detail + "/photos/1", options)).status, 404);
  assert.equal((await request("/api/products/unknown", options)).status, 404);
  assert.equal((await request(search, { headers: { Authorization: `Bearer x${token}` } })).status, 401);

  now += 7 * 24 * 60 * 60 * 1000;
  assert.equal((await request(search, options)).status, 401);
});

test("limits consecutive login attempts", async (t) => {
  const app = createApp({ login: async () => null });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/api/login`;
  const options = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "test-user", password: "incorrect" }),
  };
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await fetch(url, options);
    assert.equal(response.status, 401);
    await response.json();
  }
  const limited = await fetch(url, options);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
});
