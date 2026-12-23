const { createHmac, randomBytes, scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");

const deriveKey = promisify(scrypt);
const passwordOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const passwordKeyLength = 64;

function createSessions(secret, now = Date.now) {
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error("请设置至少 32 字节的 SESSION_SECRET");
  }

  function sign(payload) {
    return createHmac("sha256", secret).update("account-session-v1.").update(payload).digest();
  }

  return {
    issue(username) {
      const exp = now() + 7 * 24 * 60 * 60 * 1000;
      const payload = Buffer.from(JSON.stringify({ sub: username, exp })).toString("base64url");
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

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, passwordKeyLength, passwordOptions);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

function createAccountLogin(username, passwordHash) {
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(username || "")) {
    throw new Error("请设置有效的 LOGIN_USERNAME");
  }
  if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash || "")) {
    throw new Error("请设置有效的 LOGIN_PASSWORD_HASH");
  }
  const [salt, expectedKey] = passwordHash.split(":").map((hex) => Buffer.from(hex, "hex"));

  return async function login(account, password) {
    const key = await deriveKey(password, salt, passwordKeyLength, passwordOptions);
    return timingSafeEqual(key, expectedKey) && account === username ? username : null;
  };
}

module.exports = { createSessions, createAccountLogin, hashPassword };
