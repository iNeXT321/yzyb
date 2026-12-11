const fs = require("node:fs");
const path = require("node:path");

function normalize(value) {
  return value.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function modelAliases(text = "") {
  const tokens = text.normalize("NFKC").toUpperCase().matchAll(
    /([/、,]\s*)?([A-Z0-9#]+(?:[-‐‑‒–—−][A-Z0-9#]+)*)/g
  );
  const aliases = new Set();
  let fullCode = "";

  for (const [, separator, raw] of tokens) {
    const token = raw.replace(/[-‐‑‒–—−]/g, "-");
    const code = normalize(token);
    if (!/[0-9]/.test(code)) continue;

    aliases.add(code);
    if (token.includes("-")) {
      fullCode = token;
    } else if (separator && fullCode && /^\w+#?$/.test(token)) {
      const boundary = fullCode.lastIndexOf("-") + 1;
      const suffix = fullCode.slice(boundary);
      if (token.length <= suffix.length) {
        aliases.add(normalize(fullCode.slice(0, fullCode.length - token.length) + token));
      } else {
        fullCode = "";
      }
    } else {
      fullCode = "";
    }
  }

  return [...aliases];
}

function createCatalog(products, imageDir) {
  const byId = new Map(products.map((product) => [product.id, product]));
  if (byId.size !== products.length) throw new Error("目录中有重复的产品 ID");

  const index = products.map((product) => ({
    product,
    codes: [...modelAliases(product.denso), ...modelAliases(product.oem)],
  }));

  function search(query, page) {
    const code = normalize(query);
    const matches = [];

    for (const { product, codes } of index) {
      let rank = 3;
      if (codes.includes(code)) rank = 0;
      else if (codes.some((alias) => alias.startsWith(code))) rank = 1;
      else if (codes.some((alias) => alias.includes(code))) rank = 2;
      if (rank < 3) matches.push({ product, rank });
    }

    matches.sort((left, right) => left.rank - right.rank);
    const pageSize = 24;
    const start = (page - 1) * pageSize;
    const results = matches.slice(start, start + pageSize).map(({ product, rank }) => ({
      id: product.id,
      denso: product.denso,
      oem: product.oem,
      category: product.category,
      series: product.series,
      vehicle: product.vehicle,
      engine: product.engine,
      exact: rank === 0,
    }));
    return { results, total: matches.length, hasMore: start + pageSize < matches.length };
  }

  function get(id) {
    const product = byId.get(id);
    if (!product) return null;
    const { photos = [], ...fields } = product;
    return { ...fields, photos: photos.map(({ shared }, index) => ({ index, shared })) };
  }

  async function photo(id, index) {
    const entry = byId.get(id)?.photos?.[index];
    if (!entry || !/^[0-9a-f]{16}\.jpg$/.test(entry.file)) return null;
    const bytes = await fs.promises.readFile(path.join(imageDir, entry.file));
    return { base64: bytes.toString("base64") };
  }

  return { search, get, photo };
}

function loadCatalog(directory = path.join(__dirname, "..", "data")) {
  const filename = path.join(directory, "catalog.json");
  try {
    const products = JSON.parse(fs.readFileSync(filename, "utf8"));
    if (!Array.isArray(products) || !products.length) throw new Error("配件目录为空");
    return createCatalog(products, path.join(directory, "images"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    console.warn("未导入配件目录，型号查询暂不可用。");
    return null;
  }
}

module.exports = { createCatalog, loadCatalog, normalize };
