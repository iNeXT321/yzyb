const assert = require("node:assert/strict");
const { test } = require("node:test");
const { signIn } = require("../miniprogram/utils/api");
const config = require("../miniprogram/config");

let loginPage;
global.Page = (page) => { loginPage = page; };
require("../miniprogram/pages/login/index");
delete global.Page;

function setup(t, callContainer) {
  global.wx = {
    cloud: { callContainer: t.mock.fn(callContainer) },
    getStorageSync: () => "",
    setStorageSync: t.mock.fn(),
    reLaunch: t.mock.fn(),
  };
  t.after(() => { delete global.wx; });
  return {
    ...loginPage,
    data: { ...loginPage.data },
    setData(fields) { Object.assign(this.data, fields); },
  };
}

const credentials = { username: "test-user", password: "test-password" };
const submit = { detail: { value: credentials } };

test("wakes the container without credentials before submitting a single login", async (t) => {
  const warmup = Promise.withResolvers();
  const page = setup(t, async ({ path }) => {
    if (path === "/healthz") return warmup.promise;
    return { statusCode: 200, data: { token: "session" } };
  });
  await page.onLoad();
  const pending = page.login(submit);
  await page.login(submit);
  const calls = wx.cloud.callContainer.mock;
  assert.equal(calls.callCount(), 1);
  const [health] = calls.calls[0].arguments;
  assert.equal(health.path, "/healthz");
  assert.equal(health.method, "GET");
  assert.equal(health.data, undefined);
  assert.equal(health.header.Authorization, undefined);
  assert.equal(health.timeout, 15000);
  warmup.resolve({ statusCode: 200, data: { ready: true } });
  await pending;
  assert.equal(calls.callCount(), 2);
  const [login] = calls.calls[1].arguments;
  assert.equal(login.config.env, config.envId);
  assert.equal(login.header["X-WX-SERVICE"], config.service);
  assert.equal(login.path, "/api/login");
  assert.equal(login.method, "POST");
  assert.deepEqual(login.data, credentials);
  assert.deepEqual(wx.setStorageSync.mock.calls[0].arguments, ["chenghe-session", "session"]);
  assert.equal(wx.reLaunch.mock.calls[0].arguments[0].url, "/pages/search/index");
  assert.equal(page.data.busy, false);
});

test("a cold-start timeout still allows login and preserves a real rejection", async (t) => {
  const page = setup(t, async ({ path }) => {
    if (path === "/healthz") throw { errCode: 102002 };
    return { statusCode: 401, data: { message: "账号或密码错误" } };
  });
  await page.onLoad();
  await page.login(submit);
  assert.equal(page.data.error, "账号或密码错误");
  assert.equal(wx.cloud.callContainer.mock.callCount(), 2);
  assert.equal(wx.setStorageSync.mock.callCount(), 0);
  assert.equal(wx.reLaunch.mock.callCount(), 0);
  assert.equal(page.data.busy, false);
});

test("recognizes a legacy WeChat login service without falling back to WeChat sign-in", async (t) => {
  setup(t, async () => ({ statusCode: 400, data: { message: "缺少微信登录凭证" } }));
  await assert.rejects(signIn(credentials.username, credentials.password), /登录服务版本不匹配/);
  assert.equal(wx.cloud.callContainer.mock.callCount(), 1);
  assert.equal(wx.setStorageSync.mock.callCount(), 0);
});

test("does not replay the password, expose raw WeChat errors or save an invalid token", async (t) => {
  setup(t, async () => { throw { errMsg: "errCode: -601031 | errMsg: internal data" }; });
  const login = () => signIn(credentials.username, credentials.password);
  await assert.rejects(login, { message: "配件服务暂不可用，请联系管理员（-601031）" });
  wx.cloud.callContainer.mock.mockImplementation(async () => { throw { errCode: 102002 }; });
  await assert.rejects(login, /超时/);
  wx.cloud.callContainer.mock.mockImplementation(async () => ({ statusCode: 200, data: {} }));
  await assert.rejects(login, /返回异常/);
  assert.equal(wx.cloud.callContainer.mock.callCount(), 3);
  assert.equal(wx.setStorageSync.mock.callCount(), 0);
});
