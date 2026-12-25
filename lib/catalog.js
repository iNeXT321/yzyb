const fs = require("node:fs");
const path = require("node:path");

function normalize(value) {
  return value.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9\u3400-\u9fff]/g, "");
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
    if (!code) continue;

    if (token.includes("-")) {
      aliases.add(code);
      fullCode = token;
    } else if (separator && fullCode && /^\w+#?$/.test(token)) {
      const boundary = fullCode.lastIndexOf("-") + 1;
      const suffix = fullCode.slice(boundary);
      if (token.length <= suffix.length) {
        aliases.add(normalize(fullCode.slice(0, fullCode.length - token.length) + token));
      } else {
        aliases.add(code);
        fullCode = "";
      }
    } else {
      aliases.add(code);
      fullCode = "";
    }
  }

  return [...aliases];
}

function summarize(products) {
  function counts(field) {
    return Object.entries(Object.groupBy(products, product => product[field] || "未分类"))
      .map(([name, items]) => ({ name, count: items.length, priced: items.filter(hasPrice).length }));
  }
  return {
    total: products.length, priced: products.filter(hasPrice).length,
    categories: counts("category"), series: counts("series"),
  };
}

function hasPrice(product) {
  return product.price != null && product.price !== "";
}

function createCatalog(products, imageDir) {
  const byId = new Map(products.map((product) => [product.id, product]));
  if (byId.size !== products.length) throw new Error("目录中有重复的产品 ID");

  const index = products.map((product) => ({
    product,
    codes: [product.denso, product.oem].filter(Boolean).flatMap(value => [
      ...modelAliases(value),
      ...value.split(/[\r\n/、,，=;；]+/).map(normalize).filter(Boolean),
    ]),
    labels: [product.vehicle, product.engine, product.category, product.series].filter(Boolean).map(normalize),
  }));

  function search(query, page, { category, series, priced } = {}) {
    const code = normalize(query);
    const matches = [];

    for (const { product, codes, labels } of index) {
      if (category && product.category !== category || series && product.series !== series) continue;
      if (priced && hasPrice(product) !== (priced === "yes")) continue;
      let rank;
      if (!code) rank = 4;
      else if (codes.includes(code)) rank = 0;
      else if (codes.some((alias) => alias.startsWith(code))) rank = 1;
      else if (codes.some((alias) => alias.includes(code))) rank = 2;
      else if (labels.some(label => label.includes(code))) rank = 3;
      else continue;
      matches.push({ product, rank });
    }

    matches.sort((left, right) => left.rank - right.rank);
    const pageSize = 24;
    const start = (page - 1) * pageSize;
    const results = matches.slice(start, start + pageSize).map(({ product, rank }) => ({
      id: product.id,
      denso: product.denso,
      oem: product.oem,
      modelLabel: product.modelLabel,
      price: product.price,
      unit: product.unit,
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
    const bytes = typeof imageDir === "function"
      ? await imageDir(entry.file)
      : await fs.promises.readFile(path.join(imageDir, entry.file));
    if (!bytes) return null;
    return { base64: bytes.toString("base64") };
  }

  return { search, get, photo, summary: () => summarize(products), products, imageDir };
}

function loadCatalog(directory = path.join(__dirname, "..", "data")) {
  const filename = path.join(directory, "catalog.json");
  try {
    const products = JSON.parse(fs.readFileSync(filename, "utf8"));
    if (!Array.isArray(products) || !products.length) throw new Error("配件目录为空");
    return createCatalog(products, path.join(directory, "images"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    console.warn("未提供初始产品目录，将从已保存的录入记录加载。");
    return null;
  }
}

module.exports = { createCatalog, loadCatalog, normalize, summarize };
