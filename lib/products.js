const { randomUUID, createHash } = require("node:crypto");
const { normalize, summarize } = require("./catalog");
const { problem } = require("./store");

const fields = {
  series: ["系列", 48], category: ["产品类别", 48], denso: ["产品型号", 512],
  oem: ["主机号", 512], price: ["价格", 160], unit: ["单位", 16],
  vehicle: ["适用车型", 512], engine: ["适用发动机", 512],
};

function validate(input) {
  const product = {};
  for (const [key, [label, limit]] of Object.entries(fields)) {
    const value = input?.[key] ?? "";
    if (typeof value !== "string" && typeof value !== "number") throw problem(label + "格式错误");
    product[key] = String(value).trim();
    if (product[key].length > limit) throw problem(label + "最多 " + limit + " 个字符");
  }
  if (!product.category || !product.series) throw problem("请填写系列和产品类别");
  if (!normalize(product.denso) && !normalize(product.oem)) throw problem("请至少填写一个产品型号或主机号");
  if (/^[-−]\s*\d/.test(product.price)) throw problem("价格不能为负数");
  if (input.modelLabel === "卡特号") product.modelLabel = "卡特号";
  return product;
}

function identity(product) {
  const key = value => (value || "").normalize("NFKC").toUpperCase().replace(/[\s‐‑‒–—−-]/g, "");
  return JSON.stringify([product.series, product.category, key(product.denso), key(product.oem)]);
}

function addProduct(catalog, input) {
  const product = validate(input);
  if (catalog.products.some(row => identity(row) === identity(product))) {
    throw problem("该系列和类别下已存在相同型号与主机号，更新报价请用 Excel 导入", 409);
  }
  const id = randomUUID();
  return { updates: [{ ...product, id, photos: [] }], result: { id } };
}

function importPlan(catalog, revision, { rows, errors, sheets }) {
  const groups = Map.groupBy(catalog.products, identity);
  const incoming = Map.groupBy(rows, entry => identity(entry.product));
  const updates = [];
  const issues = [...errors];
  let added = 0, updated = 0, unchanged = 0;
  for (const { product, location } of rows) {
    const key = identity(product);
    const matches = groups.get(key) || [];
    const existing = matches.find(item => Object.entries(product).every(([field, value]) =>
      !value || item[field] === value));
    if (existing) {
      unchanged++;
      continue;
    }
    if (matches.length > 1 || incoming.get(key).length > 1) {
      issues.push(location + " 编号重复，无法确定对应产品");
      continue;
    }
    if (matches.length) {
      const changes = Object.fromEntries(Object.entries(product).filter(([, value]) => value !== ""));
      updates.push({ ...matches[0], ...changes });
      updated++;
    } else {
      updates.push({ ...product, id: randomUUID(), photos: [] });
      added++;
    }
  }
  const summary = summarize(rows.map(row => row.product));
  const digest = createHash("sha256").update(JSON.stringify([revision, rows, issues])).digest("hex");
  const result = { ...summary, sheets, added, updated, unchanged, skipped: issues.length, issues: issues.slice(0, 10), digest };
  return { updates, result };
}

module.exports = { validate, addProduct, importPlan };
