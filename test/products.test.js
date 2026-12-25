const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mkdtemp, rm } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { once } = require("node:events");
const ExcelJS = require("exceljs");
const { createApp } = require("../index");
const { createCatalog } = require("../lib/catalog");
const { addProduct, importPlan } = require("../lib/products");
const { createStore, localStorage } = require("../lib/store");
const { parseWorkbook } = require("../lib/workbook");
const { normalize, highlight, priceText } = require("../miniprogram/utils/parts");
const { compactWorkbook } = require("../miniprogram/utils/xlsx");

const initial = {
  category: "喷油器", series: "丰田", denso: "095000-5600", oem: "0011",
  unit: "支", price: "700", vehicle: "帕杰罗", engine: "4D56",
};

test("manual edits survive reload, reject duplicates and preserve zero prices", async context => {
  const directory = await mkdtemp(join(tmpdir(), "parts-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, "edits.json");
  const store = createStore(null, localStorage(filename));
  const create = product => store.change(catalog => addProduct(catalog, product));
  await assert.rejects(create({ ...initial, denso: "", oem: "" }), /型号/);
  await assert.rejects(create({ ...initial, price: "-1" }), /负数/);
  const actions = await Promise.allSettled([create(initial), create({ ...initial, denso: "0950005600" })]);
  assert.deepEqual(actions.map(action => action.status), ["fulfilled", "rejected"]);
  await create({ ...initial, category: "油泵", price: 0 });
  await create({ ...initial, series: "G4", price: "" });
  const { catalog } = await createStore(null, localStorage(filename)).read();
  assert.equal(catalog.summary().total, 3);
  assert.equal(catalog.summary().priced, 2);
  assert.equal(catalog.search("帕", 1, { series: "G4" }).total, 1);
  assert.equal(catalog.search("", 1, { priced: "no" }).total, 1);
  assert.equal(catalog.search("4d56", 1, { category: "油泵" }).results[0].price, "0");
});

test("highlights alternate numbers, full-width text, repeated text and Chinese labels", () => {
  const hit = (value, query) => normalize(highlight(value, query).filter(part => part.hit).map(part => part.text).join(""));
  assert.equal(hit("095000-8970/8972", "０９５０００８９７２"), "0950008972");
  assert.equal(hit("16600-AW40C/40A/401", "16600-aw401"), "16600AW401");
  assert.equal(hit("A-10 / a-10", "A1"), "A1A1");
  assert.equal(hit("丰田系列", "丰田"), "丰田");
  assert.equal(priceText(0), "¥0");
  assert.equal(priceText("再制造750元"), "再制造750元");
  assert.equal(priceText(""), "暂无报价");
});

test("legacy quotes read unlabeled, merged and annotated prices across worksheets", async () => {
  const workbook = new ExcelJS.Workbook();
  for (const name of ["丰田系列", "G4", "Sheet2"]) {
    const sheet = workbook.addWorksheet(name);
    sheet.addRow([null, "电装号", "主机号", "单位", "外观图片"]);
    sheet.addRow(["喷油器z", "001", null, "支", null, "500-550"]);
    sheet.addRow([null, "002"]);
    sheet.mergeCells("F2:F3");
    sheet.addRow(["四 线 产 品"]);
    sheet.mergeCells("A4:G4");
    sheet.addRow([null, "003", null, null, "再制造500"]);
  }
  const data = await parseWorkbook(await workbook.xlsx.writeBuffer());
  assert.equal(data.rows.length, 9);
  assert.equal(data.rows[1].product.price, "500-550");
  assert.equal(data.rows[2].product.price, "再制造500");
  assert.equal(data.rows[8].product.series, "电装");
  assert.deepEqual(data.errors, []);
});

test("ambiguous updates never replace a quote or remove an existing photo", () => {
  const rows = [{ product: { ...initial, price: "800" }, location: "第 2 行" }];
  const ambiguous = importPlan({ products: [initial, initial] }, 0, { rows, errors: [] });
  assert.equal(ambiguous.result.skipped, 1);
  assert.equal(ambiguous.updates.length, 0);
  const photos = [{ file: "aabbccddeeff0000.jpg" }];
  const plan = importPlan({ products: [{ ...initial, photos }] }, 0, {
    rows: [{ product: { ...initial, price: "", unit: "件" } }], errors: [],
  });
  assert.equal(plan.updates[0].price, "700");
  assert.deepEqual(plan.updates[0].photos, photos);
});

test("authenticated template round trip previews without writes and rejects stale confirmation", async context => {
  const app = createApp({
    catalog: createCatalog([{ ...initial, id: "1-2" }]),
    sessions: { verify: token => token === "test" },
  });
  const server = app.listen(0, "127.0.0.1");
  context.after(() => server.close());
  await once(server, "listening");
  const send = (path, body, authenticated = true) => fetch(
    "http://127.0.0.1:" + server.address().port + "/api/products" + path,
    {
      method: body ? "POST" : "GET",
      headers: { Authorization: authenticated ? "Bearer test" : "", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }
  );
  for (const path of ["/stats", "/template", "/import", ""]) {
    const response = await send(path, ["/import", ""].includes(path) ? {} : undefined, false);
    assert.equal(response.status, 401);
  }
  const template = await (await send("/template")).json();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(template.base64, "base64"));
  const sheet = workbook.worksheets[0];
  assert.equal(sheet.getCell("C2").numFmt, "@");
  sheet.getRow(2).values = ["丰田", "喷油器", initial.denso, "0011", "再制造750元"];
  sheet.getRow(3).values = ["G4", "油泵", "0001", null, 0, "支"];
  sheet.getRow(4).values = ["G4", "油泵"];
  const bytes = await workbook.xlsx.writeBuffer();
  const compact = compactWorkbook(bytes.length, (offset, size) =>
    bytes.buffer.slice(bytes.byteOffset + offset, bytes.byteOffset + offset + size));
  const base64 = Buffer.from(compact).toString("base64");
  const preview = await (await send("/import", { base64 })).json();
  assert.equal(preview.added, 1);
  assert.equal(preview.updated, 1);
  assert.equal(preview.skipped, 1);
  assert.equal((await (await send("/stats")).json()).total, 1);
  const confirmation = { base64, digest: preview.digest };
  assert.equal((await send("/import", confirmation)).status, 200);
  assert.equal((await send("/import", confirmation)).status, 409);
  const unchanged = await (await send("/import", { base64 })).json();
  assert.equal(unchanged.unchanged, 2);
  assert.equal((await (await send("/1-2")).json()).price, "再制造750元");
  assert.equal((await (await send("?series=G4")).json()).results[0].price, "0");
  assert.equal((await send("", { ...initial, series: "新系列" })).status, 201);
  assert.equal((await (await send("/stats")).json()).total, 3);
  assert.equal((await send("/import", { base64: "bad" })).status, 400);
});
