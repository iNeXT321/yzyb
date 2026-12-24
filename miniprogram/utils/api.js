const config = require("../config");
const sessionKey = "chenghe-session";

function getToken() {
  return wx.getStorageSync(sessionKey) || "";
}

function logout() {
  wx.removeStorageSync(sessionKey);
  wx.reLaunch({ url: "/pages/login/index" });
}

function cloudError(error) {
  const text = String(error?.errMsg || error?.message || error);
  const code = String(error?.errCode || text.match(/errCode:\s*(-?\d+)/i)?.[1] || "");
  if (code === "102002" || /timeout|timed out|请求超时/i.test(text)) {
    return new Error("连接配件服务超时，请重试");
  }
  if (["-601027", "-601031", "-601034", "-606003"].includes(code)) {
    return new Error(`配件服务暂不可用，请联系管理员（${code}）`);
  }
  const detail = /^-?\d{1,8}$/.test(code) ? `（${code}）` : "";
  return new Error("连接配件服务失败，请稍后重试" + detail);
}

async function request(path, { method = "GET", data, publicRoute = false } = {}) {
  if (!config.envId || !config.service) {
    throw new Error("请先配置小程序的微信云托管环境");
  }
  if (typeof wx.cloud?.callContainer !== "function") {
    throw new Error("当前微信版本不支持配件服务，请升级微信后重试");
  }

  const token = publicRoute ? "" : getToken();
  if (!publicRoute && !token) {
    logout();
    throw new Error("请先登录");
  }

  const header = { "X-WX-SERVICE": config.service, "content-type": "application/json" };
  if (token) header.Authorization = `Bearer ${token}`;
  let response;
  try {
    response = await wx.cloud.callContainer({
      config: { env: config.envId }, path, method, data, header, timeout: 15000,
    });
  } catch (error) {
    throw cloudError(error);
  }
  const { statusCode, data: body } = response;
  if (path === "/api/login" && statusCode === 400 && body?.message === "缺少微信登录凭证") {
    throw new Error("登录服务版本不匹配，请联系管理员更新云托管服务");
  }
  if (statusCode === 401 && token && token === getToken()) logout();
  if (statusCode < 200 || statusCode >= 300 || typeof statusCode !== "number") {
    throw new Error(body && body.message || "请求失败，请稍后重试");
  }
  return body;
}

async function signIn(username, password) {
  const result = await request("/api/login", {
    method: "POST",
    publicRoute: true,
    data: { username, password },
  });
  if (typeof result?.token !== "string" || !result.token.trim()) {
    throw new Error("登录服务返回异常，请联系管理员");
  }
  wx.setStorageSync(sessionKey, result.token);
}

module.exports = { getToken, logout, request, signIn };
