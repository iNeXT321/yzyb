const express = require("express");
const { loadCatalog, normalize } = require("./lib/catalog");
const { createSessions, createWechatLogin } = require("./lib/wechat");

function createApp({ catalog, sessions, login }) {
  const app = express();
  app.disable("x-powered-by");
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(express.json({ limit: "4kb" }));

  app.get(["/", "/healthz"], (req, res) => {
    res.json({ service: "chenghe-parts", ready: Boolean(catalog) });
  });

  app.post("/api/login", async (req, res) => {
    const code = req.body?.code;
    if (typeof code !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(code)) {
      return res.status(400).json({ message: "缺少微信登录凭证" });
    }
    let openid;
    try {
      openid = await login(code);
    } catch (error) {
      console.error("微信登录失败", error.message);
      return res.status(502).json({ message: "微信登录服务暂不可用，请稍后再试" });
    }
    if (!openid) return res.status(401).json({ message: "微信登录已失效，请重新点击登录" });
    res.json({ token: sessions.issue(openid) });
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
  const { WECHAT_APP_ID, WECHAT_APP_SECRET, SESSION_SECRET, PORT = "80" } = process.env;
  const app = createApp({
    catalog: loadCatalog(),
    sessions: createSessions(SESSION_SECRET),
    login: createWechatLogin(WECHAT_APP_ID, WECHAT_APP_SECRET),
  });
  app.listen(Number(PORT), "0.0.0.0", () => console.log(`程赫配件查询服务已启动，端口 ${PORT}`));
}

module.exports = { createApp };
