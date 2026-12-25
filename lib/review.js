const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { createHmac } = require("node:crypto");
const { createSessions, createAccountLogin } = require("./auth");
const { createCatalog } = require("./catalog");
const { createStore, reviewStorage } = require("./store");

function createReview(config, secret, storage, now = Date.now) {
  const { username, hash, issued, expires, image } = config;
  if (!Number.isSafeInteger(issued) || !Number.isSafeInteger(expires) ||
      expires <= issued || expires - issued > 7 * 86400000) throw new Error("审核有效期无效");
  const samples = [
    ["丰田系列", "喷油器", "095000-5600", "1465A041", "400", "支", "样例车型", "4D56"],
    ["丰田系列", "喷油器", "095000-8970/8972", "DEMO-2002", "再制造750元", "支", "样例车型", ""],
    ["G4", "喷油器", "295700-0220/0221", "DEMO-3003", "", "支", "", ""],
    ["电装", "油泵", "DEMO-4004", "DEMO-5005", "500-550", "套", "", ""],
  ];
  const products = samples.map(([series, category, denso, oem, price, unit, vehicle, engine], index) => ({
    id: "sample-" + index, series, category, denso, oem, price, unit, vehicle, engine,
    photos: index === 0 && image ? [{ file: "0000000000000000.jpg", shared: false }] : [],
  }));
  const catalog = createCatalog(products, async () => Buffer.from(image, "base64"));
  const signingKey = createHmac("sha256", secret).update("review:" + hash).digest("hex");
  return {
    username, active: () => now() >= issued && now() < expires,
    login: createAccountLogin(username, hash), sessions: createSessions(signingKey, now),
    store: createStore(catalog, storage), catalog,
  };
}

async function loadReview(storage, version) {
  if (!storage.readAsset) return null;
  const name = "review-" + version + ".json";
  let bytes = await storage.readAsset(name);
  if (!bytes) {
    try {
      bytes = await readFile(join(__dirname, "../data/review.json"));
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    if (JSON.parse(bytes).version !== version) return null;
    await storage.addAsset(name, bytes);
    bytes = await storage.readAsset(name);
  }
  const config = JSON.parse(bytes);
  if (config.version !== version || config.expires <= Date.now() || config.username === process.env.LOGIN_USERNAME) return null;
  return createReview(config, process.env.SESSION_SECRET, reviewStorage());
}

module.exports = { createReview, loadReview };
