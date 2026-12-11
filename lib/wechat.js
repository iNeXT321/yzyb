const { createHmac, timingSafeEqual } = require("node:crypto");

function createSessions(secret, now = Date.now) {
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error("请设置至少 32 字节的 SESSION_SECRET");
  }

  function sign(payload) {
    return createHmac("sha256", secret).update(payload).digest();
  }

  return {
    issue(openid) {
      const exp = now() + 7 * 24 * 60 * 60 * 1000;
      const payload = Buffer.from(JSON.stringify({ sub: openid, exp })).toString("base64url");
      return `${payload}.${sign(payload).toString("base64url")}`;
    },
    verify(token) {
      const match = /^([A-Za-z0-9_-]{1,512})\.([A-Za-z0-9_-]{43})$/.exec(token || "");
      if (!match) return false;
      const [, payload, signature] = match;
      const received = Buffer.from(signature, "base64url");
      if (!timingSafeEqual(received, sign(payload))) return false;

      const session = JSON.parse(Buffer.from(payload, "base64url").toString());
      return typeof session.sub === "string" && Number.isSafeInteger(session.exp) && session.exp > now();
    },
  };
}

function createWechatLogin(appid, secret) {
  if (!appid || !secret) throw new Error("请设置 WECHAT_APP_ID 和 WECHAT_APP_SECRET");

  return async function login(code) {
    const url = new URL("https://api.weixin.qq.com/sns/jscode2session");
    url.search = new URLSearchParams({ appid, secret, js_code: code, grant_type: "authorization_code" });
    const response = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!response.ok) throw new Error("微信登录接口暂不可用");
    const data = await response.json();

    if ([40029, 40163, 40226].includes(data.errcode)) return null;
    if (typeof data.openid !== "string" || !data.openid) {
      throw new Error(`微信登录接口返回错误 ${Number(data.errcode) || "unknown"}`);
    }
    return data.openid;
  };
}

module.exports = { createSessions, createWechatLogin };
