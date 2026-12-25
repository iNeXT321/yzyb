const express = require("express");
const { name, version } = require("./package.json");
const { normalize } = require("./lib/catalog");
const { createSessions, createAccountLogin } = require("./lib/auth");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { createStore, configuredStorage, initialCatalog, problem } = require("./lib/store");
const { addProduct, importPlan } = require("./lib/products");
const { uploadedWorkbook } = require("./lib/workbook");
const { loadReview } = require("./lib/review");

const loginWindowMs = 60_000;
const loginAttemptLimit = 20;

function createApp({ catalog, sessions, login, storage, review }) {
  const app = express();
  const production = { catalog, sessions, login, store: createStore(catalog, storage) };
  let loginWindow = { expiresAt: 0, attempts: 0 };
  app.disable("x-powered-by");
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  app.get(["/", "/healthz"], async (req, res) => {
    await production.store.read();
    res.json({ service: name, version, loginMode: "account", ready: true });
  });

  app.post("/api/login", express.json({ limit: "4kb" }), async (req, res) => {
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
    const scope = review?.active() && username === review.username ? review : production;
    const account = await scope.login(username, password);
    if (!account) return res.status(401).json({ message: "账号或密码错误" });
    window.attempts -= 1;
    res.json({ token: scope.sessions.issue(account) });
  });

  app.use("/api", (req, res, next) => {
    const token = req.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (sessions.verify(token)) req.scope = production;
    else if (review?.active() && review.sessions.verify(token)) req.scope = review;
    else return res.status(401).json({ message: "请先登录" });
    next();
  });
  app.get("/api/session", (req, res) => res.json({ authenticated: true }));

  app.get("/api/products/template", async (req, res) => {
    const template = await readFile(join(__dirname, "lib/product-template.xlsx"));
    res.json({ base64: template.toString("base64") });
  });

  app.post("/api/products", express.json({ limit: "16kb" }), async (req, res) => {
    res.status(201).json(await req.scope.store.change(current => addProduct(current, req.body)));
  });

  app.post("/api/products/import", express.json({ limit: "1mb" }), async (req, res) => {
    const { base64, digest } = req.body || {};
    const { store } = req.scope;
    const data = await uploadedWorkbook(base64);
    if (digest === undefined) {
      const snapshot = await store.read();
      return res.json(importPlan(snapshot.catalog, snapshot.revision, data).result);
    }
    const result = await store.change((current, revision) => {
      const plan = importPlan(current, revision, data);
      if (digest !== plan.result.digest) throw problem("文件或目录已变化，请重新预览", 409);
      return plan;
    });
    res.json(result);
  });

  app.get("/api/products/stats", async (req, res) => {
    res.json((await req.scope.store.read()).catalog.summary());
  });

  app.get("/api/products", async (req, res) => {
    const { q = "", page = "1", series, category, priced } = req.query;
    if (typeof q !== "string" || q.length > 64 || (q && !normalize(q))) {
      return res.status(400).json({ message: "请输入型号、车型或类别" });
    }
    if ([series, category].some(value => value !== undefined && (typeof value !== "string" || value.length > 48))
        || ![undefined, "yes", "no"].includes(priced)) {
      return res.status(400).json({ message: "筛选条件无效" });
    }
    if (typeof page !== "string" || !/^[1-9]\d{0,5}$/.test(page)) {
      return res.status(400).json({ message: "页码无效" });
    }
    res.json((await req.scope.store.read()).catalog.search(q, Number(page), { series, category, priced }));
  });

  app.get("/api/products/:id", async (req, res) => {
    const product = (await req.scope.store.read()).catalog.get(req.params.id);
    if (!product) return res.status(404).json({ message: "未找到这条配件记录" });
    res.json(product);
  });

  app.get("/api/products/:id/photos/:index", async (req, res) => {
    const index = req.params.index;
    const photo = /^\d{1,2}$/.test(index) && await req.scope.catalog?.photo(req.params.id, Number(index));
    if (!photo) return res.status(404).json({ message: "未找到这张配件图片" });
    res.json(photo);
  });

  app.use((req, res) => res.status(404).json({ message: "页面不存在" }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.expose && !error.type) return res.status(error.status).json({ message: error.message });
    if (error.status === 400 || error.status === 413) {
      return res.status(error.status).json({ message: "请求格式无效" });
    }
    console.error("服务错误", error.code || error.name);
    res.status(500).json({ message: "服务暂不可用，请稍后再试" });
  });
  return app;
}

async function start() {
  const { LOGIN_USERNAME, LOGIN_PASSWORD_HASH, SESSION_SECRET, PORT = "8080" } = process.env;
  const storage = configuredStorage();
  const app = createApp({
    catalog: await initialCatalog(storage),
    review: await loadReview(storage, version),
    storage,
    sessions: createSessions(SESSION_SECRET),
    login: createAccountLogin(LOGIN_USERNAME, LOGIN_PASSWORD_HASH),
  });
  app.listen(Number(PORT), "0.0.0.0", (error) => {
    if (error) {
      console.error("程赫配件查询服务启动失败", error);
      process.exit(1);
    }
    console.log(`程赫配件查询服务已启动，端口 ${PORT}`);
  });
}

if (require.main === module) {
  start().catch(error => {
    console.error("程赫目录初始化失败", error.code || error.name);
    process.exit(1);
  });
}

module.exports = { createApp };
