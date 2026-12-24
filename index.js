const express = require("express");
const { name, version } = require("./package.json");
const { loadCatalog, normalize } = require("./lib/catalog");
const { createSessions, createAccountLogin } = require("./lib/auth");

const loginWindowMs = 60_000;
const loginAttemptLimit = 20;

function createApp({ catalog, sessions, login }) {
  const app = express();
  let loginWindow = { expiresAt: 0, attempts: 0 };
  app.disable("x-powered-by");
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(express.json({ limit: "4kb" }));

  app.get(["/", "/healthz"], (req, res) => {
    res.json({ service: name, version, loginMode: "account", ready: Boolean(catalog) });
  });

  app.post("/api/login", async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== "string" || !username.length || username.length > 64 ||
        typeof password !== "string" || !password.length || password.length > 128) {
      return res.status(400).json({ message: "请输入有效的账号和密码" });
    }

    const now = Date.now();
    if (now >= loginWindow.expiresAt) loginWindow = { expiresAt: now + loginWindowMs, attempts: 0 };
    const window = loginWindow;
    if (window.attempts >= loginAttemptLimit) {
      res.set("Retry-After", String(Math.ceil((window.expiresAt - now) / 1000)));
      return res.status(429).json({ message: "登录尝试过多，请稍后再试" });
    }
    window.attempts += 1;
    const account = await login(username, password);
    if (!account) return res.status(401).json({ message: "账号或密码错误" });
    window.attempts -= 1;
    res.json({ token: sessions.issue(account) });
  });

  app.use("/api", (req, res, next) => {
    const token = req.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!sessions.verify(token)) return res.status(401).json({ message: "请先登录" });
    next();
  });
  app.get("/api/session", (req, res) => res.json({ authenticated: true }));

  app.use("/api/products", (req, res, next) => {
    if (!catalog) return res.status(503).json({ message: "配件目录暂未导入，请联系管理员" });
    next();
  });

  app.get("/api/products", (req, res) => {
    const { q, page = "1" } = req.query;
    if (typeof q !== "string" || q.length > 64 || normalize(q).length < 2) {
      return res.status(400).json({ message: "请输入至少 2 位型号字符" });
    }
    if (typeof page !== "string" || !/^[1-9]\d{0,5}$/.test(page)) {
      return res.status(400).json({ message: "页码无效" });
    }
    res.json(catalog.search(q, Number(page)));
  });

  app.get("/api/products/:id", (req, res) => {
    const product = catalog.get(req.params.id);
    if (!product) return res.status(404).json({ message: "未找到这条配件记录" });
    res.json(product);
  });

  app.get("/api/products/:id/photos/:index", async (req, res) => {
    const index = req.params.index;
    const photo = /^\d{1,2}$/.test(index) && await catalog.photo(req.params.id, Number(index));
    if (!photo) return res.status(404).json({ message: "未找到这张配件图片" });
    res.json(photo);
  });

  app.use((req, res) => res.status(404).json({ message: "页面不存在" }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 400 || error.status === 413) {
      return res.status(error.status).json({ message: "请求格式无效" });
    }
    console.error(error.message);
    res.status(500).json({ message: "服务暂不可用，请稍后再试" });
  });
  return app;
}

if (require.main === module) {
  const { LOGIN_USERNAME, LOGIN_PASSWORD_HASH, SESSION_SECRET, PORT = "8080" } = process.env;
  const app = createApp({
    catalog: loadCatalog(),
    sessions: createSessions(SESSION_SECRET),
    login: createAccountLogin(LOGIN_USERNAME, LOGIN_PASSWORD_HASH),
  });
  app.listen(Number(PORT), "0.0.0.0", (error) => {
    if (error) {
      console.error("程赫配件查询服务启动失败", error);
      process.exitCode = 1;
      return;
    }
    console.log(`程赫配件查询服务已启动，端口 ${PORT}`);
  });
}

module.exports = { createApp };
