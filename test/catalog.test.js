const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createCatalog } = require("../lib/catalog");

test("matches OEM numbers and expanded alternates, ignoring case and punctuation", () => {
  const catalog = createCatalog([
    { id: "other", denso: "10950008972", oem: "1465A041" },
    { id: "target", denso: "095000-8970/8972", oem: "8-98151856-3" },
    { id: "third", denso: "23670-0E010", oem: "16600-AW40C/40A/401" },
  ]);

  assert.deepEqual(catalog.search("０９５０００ ８９７２", 1).results.map(({ id, exact }) => [id, exact]), [
    ["target", true],
    ["other", false],
  ]);
  assert.equal(catalog.search("8-98151856-3", 1).results[0].id, "target");
  assert.equal(catalog.search("16600-aw401", 1).results[0].id, "third");
  assert.equal(catalog.search("unlisted", 1).total, 0);
});

test("keeps matching rows separate and paginates without dropping results", () => {
  const catalog = createCatalog(Array.from({ length: 25 }, (_, index) => ({
    id: String(index),
    denso: "095000-5600",
  })));
  const first = catalog.search("095000", 1);
  assert.equal(first.total, 25);
  assert.equal(first.results.length, 24);
  assert.equal(first.hasMore, true);
  const second = catalog.search("095000", 2);
  assert.deepEqual(second.results.map(({ id }) => id), ["24"]);
  assert.equal(second.hasMore, false);
});
