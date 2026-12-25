function firstCode(value) {
  const match = String(value || "").normalize("NFKC").match(/[A-Z0-9#]+(?:[-‐‑‒–—−][A-Z0-9#]+)*/gi);
  return match && match.find((item) => /[0-9]/.test(item)) || "";
}

function productTitle(product) {
  return firstCode(product.denso) || firstCode(product.oem) || product.category;
}

function priceText(value) {
  if (value == null || value === "") return "暂无报价";
  return /^\d+(\.\d+)?(\s*[-~至]\s*\d+(\.\d+)?)?$/.test(value) ? "¥" + value : String(value);
}

function normalize(text) {
  return text.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9\u3400-\u9fff]/g, "");
}

function highlight(value, query) {
  const needle = normalize(query);
  if (!needle) return [{ text: value }];
  const marks = new Set();
  const positions = [];
  let compact = "";
  for (let index = 0; index < value.length; index++) {
    const part = normalize(value[index]);
    compact += part;
    for (let count = 0; count < part.length; count++) positions.push(index);
  }
  for (let start = compact.indexOf(needle); start >= 0; start = compact.indexOf(needle, start + 1)) {
    for (let index = positions[start]; index <= positions[start + needle.length - 1]; index++) marks.add(index);
  }
  const pattern = /([a-z0-9]+[-‐‑‒–—−][a-z0-9]+)((?:[/、,]\s*[a-z0-9]+)+)/gi;
  let group;
  while ((group = pattern.exec(value))) {
    const base = normalize(group[1]);
    const suffix = /[/、,]\s*([a-z0-9]+)/gi;
    let match;
    while ((match = suffix.exec(group[2]))) {
      const tail = match[1].toUpperCase();
      const prefix = base.slice(0, -tail.length);
      const start = (prefix + tail).indexOf(needle);
      if (start < 0 || start >= prefix.length || start + needle.length <= prefix.length) continue;
      const offset = normalize(value.slice(0, group.index)).length;
      for (let index = start; index < prefix.length; index++) marks.add(positions[offset + index]);
      const last = group.index + group[1].length + suffix.lastIndex;
      for (let index = 0; index < start + needle.length - prefix.length; index++) marks.add(last - tail.length + index);
    }
  }
  const parts = [];
  for (let index = 0; index < value.length; index++) {
    const hit = marks.has(index);
    if (!parts.length || parts[parts.length - 1].hit !== hit) parts.push({ text: "", hit });
    parts[parts.length - 1].text += value[index];
  }
  return parts;
}

module.exports = { productTitle, priceText, normalize, highlight };
