const fs = require("node:fs/promises");
const path = require("node:path");
const { createCatalog, loadCatalog } = require("./catalog");

function problem(message, status = 400) {
  return Object.assign(new Error(message), { status, expose: true });
}

function localStorage(filename) {
  let state = { revision: 0, edits: [] };
  return {
    async read() {
      if (!filename) return state;
      try {
        return JSON.parse(await fs.readFile(filename, "utf8"));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return state;
      }
    },
    async save(next) {
      if (filename) {
        await fs.writeFile(filename + ".tmp", JSON.stringify(next), { mode: 0o600 });
        await fs.rename(filename + ".tmp", filename);
      }
      state = next;
      return true;
    },
  };
}

function mysqlStorage(env, id = 1) {
  const [host, port] = env.MYSQL_ADDRESS.split(":");
  const pool = require("mysql2/promise").createPool({
    host, port: Number(port || 3306), user: env.MYSQL_USERNAME, password: env.MYSQL_PASSWORD,
    connectionLimit: 4, connectTimeout: 4000, charset: "utf8mb4",
  });
  const table = "chenghe_parts.catalog_changes";
  const assets = "chenghe_parts.catalog_assets";
  async function initialize() {
    await pool.query("CREATE DATABASE IF NOT EXISTS chenghe_parts CHARACTER SET utf8mb4");
    await pool.query("CREATE TABLE IF NOT EXISTS " + table +
      " (id INT PRIMARY KEY, revision INT NOT NULL, edits LONGTEXT NOT NULL) ENGINE=InnoDB");
    await pool.execute("INSERT IGNORE INTO " + table + " VALUES (?, 0, '[]')", [id]);
    await pool.query("CREATE TABLE IF NOT EXISTS " + assets +
      " (filename VARCHAR(80) PRIMARY KEY, contents MEDIUMBLOB NOT NULL) ENGINE=InnoDB");
  }

  async function readAsset(filename) {
    const [[asset]] = await pool.execute("SELECT contents FROM " + assets + " WHERE filename=?", [filename]);
    return asset?.contents;
  }

  let ready;
  return {
    readAsset,
    async addAsset(filename, bytes) {
      await pool.execute("INSERT IGNORE INTO " + assets + " (filename, contents) VALUES (?,?)", [filename, bytes]);
    },
    async read() {
      ready ??= initialize().catch(error => { ready = null; throw error; });
      await ready;
      const [[row]] = await pool.execute("SELECT revision, edits FROM " + table + " WHERE id=?", [id]);
      return { revision: row.revision, edits: JSON.parse(row.edits) };
    },
    async save({ revision, edits }) {
      const [result] = await pool.execute(
        "UPDATE " + table + " SET edits=?, revision=? WHERE id=? AND revision=?",
        [JSON.stringify(edits), revision, id, revision - 1]
      );
      return result.affectedRows === 1;
    },
  };
}

function configuredStorage(env = process.env) {
  if (env.MYSQL_ADDRESS) return mysqlStorage(env);
  if (env.NODE_ENV === "production") throw new Error("请配置云托管 MySQL");
  return localStorage(path.join(__dirname, "../data/changes.json"));
}

function createStore(base, storage = localStorage()) {
  const original = base?.products || [];
  let queue = Promise.resolve();

  async function read() {
    const { revision, edits } = await storage.read();
    const products = new Map(original.map(product => [product.id, product]));
    for (const product of edits) products.set(product.id, product);
    const catalog = edits.length || !base ? createCatalog([...products.values()], base?.imageDir) : base;
    return { revision, edits, catalog };
  }

  function change(plan) {
    const pending = queue.then(async () => {
      const { revision, edits, catalog } = await read();
      const { updates, result } = plan(catalog, revision);
      if (!updates.length) return result;
      const merged = new Map(edits.map(product => [product.id, product]));
      for (const product of updates) merged.set(product.id, product);
      const saved = await storage.save({ revision: revision + 1, edits: [...merged.values()] });
      if (!saved) throw problem("目录刚刚发生变化，请刷新后重试", 409);
      return result;
    });
    queue = pending.catch(() => {});
    return pending;
  }

  return { read, change };
}

async function initialCatalog(storage, directory) {
  await storage.read();
  if (!storage.readAsset) return loadCatalog(directory);
  const manifest = "catalog.json";
  let bytes = await storage.readAsset(manifest);
  if (!bytes) {
    const seed = loadCatalog(directory);
    if (!seed) throw new Error("云端无初始目录，请先部署包含数据的代码包");
    const photos = new Set(seed.products.flatMap(product => (product.photos || []).map(photo => photo.file)));
    for (const filename of photos) {
      if (!/^[0-9a-f]{16}\.jpg$/.test(filename)) throw new Error("配件图片文件名无效");
      await storage.addAsset(filename, await fs.readFile(path.join(seed.imageDir, filename)));
    }
    await storage.addAsset(manifest, Buffer.from(JSON.stringify(seed.products)));
    bytes = await storage.readAsset(manifest);
  }
  const products = JSON.parse(bytes.toString("utf8"));
  if (!Array.isArray(products) || !products.length) throw new Error("云端初始目录为空");
  return createCatalog(products, storage.readAsset);
}

function reviewStorage(env = process.env) {
  return env.MYSQL_ADDRESS ? mysqlStorage(env, 2) : localStorage();
}

module.exports = { createStore, configuredStorage, reviewStorage, localStorage, initialCatalog, problem };
