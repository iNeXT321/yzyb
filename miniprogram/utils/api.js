const config = require("../config");
const sessionKey = "chenghe-session";

function getToken() {
  return wx.getStorageSync(sessionKey) || "";
}

function logout() {
  wx.removeStorageSync(sessionKey);
  wx.reLaunch({ url: "/pages/login/index" });
}

async function request(path, { method = "GET", data, publicRoute = false } = {}) {
  if (!config.envId || !wx.cloud || !wx.cloud.callContainer) {
    throw new Error("请先配置小程序的微信云托管环境");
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
      config: { env: config.envId }, path, method, data, header,
    });
  } catch (error) {
    throw new Error("连接配件服务失败，请稍后重试");
  }
  const { statusCode, data: body } = response;
  if (statusCode === 401 && token && token === getToken()) logout();
  if (statusCode < 200 || statusCode >= 300 || typeof statusCode !== "number") {
    throw new Error(body && body.message || "请求失败，请稍后重试");
  }
  return body;
}

async function signIn() {
  let credentials;
  try {
    credentials = await wx.login();
  } catch (error) {
    throw new Error("获取微信登录凭证失败，请重新登录");
  }

  const { token } = await request("/api/login", {
    method: "POST",
    publicRoute: true,
    data: { code: credentials.code },
  });
  wx.setStorageSync(sessionKey, token);
}

module.exports = { getToken, logout, request, signIn };
