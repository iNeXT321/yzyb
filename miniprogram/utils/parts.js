function firstCode(value) {
  const match = String(value || "").normalize("NFKC").match(/[A-Z0-9#]+(?:[-‐‑‒–—−][A-Z0-9#]+)*/gi);
  return match && match.find((item) => /[0-9]/.test(item)) || "";
}

function productTitle(product) {
  return firstCode(product.denso) || firstCode(product.oem) || product.category;
}

module.exports = { productTitle };
