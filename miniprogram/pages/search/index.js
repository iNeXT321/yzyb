const { getToken, logout, request } = require("../../utils/api");
const { priceText, highlight, normalize } = require("../../utils/parts");
const { downloadTemplate } = require("../../utils/template");

function resultRow(product, query) {
  const rows = [
    [product.modelLabel || "电装号", product.denso],
    ["主机号", product.oem],
    ["车型", product.vehicle],
    ["发动机", product.engine],
  ].filter(([, value]) => value);
  return {
    id: product.id, exact: product.exact, price: priceText(product.price),
    label: highlight(product.series + " · " + product.category, query),
    rows: rows.map(([label, value]) => ({ label, parts: highlight(value, query) })),
  };
}

Page({
  data: {
    query: "", results: [], total: 0, page: 0, hasMore: false, filter: null,
    state: "idle", loadingMore: false, error: "", moreError: "", statsError: "",
    stats: null, groupBy: "series",
  },

  onShow() {
    if (!getToken()) return logout();
    this.refreshStats();
  },

  async refreshStats() {
    const serial = this.serial = (this.serial || 0) + 1;
    this.setData({ statsError: "" });
    try {
      const stats = await request("/api/products/stats");
      if (serial === this.serial) this.setData({ stats });
    } catch (error) {
      if (serial === this.serial) this.setData({ statsError: error.message });
    }
  },

  async onPullDownRefresh() {
    if (this.data.state !== "idle") this.retry();
    await this.refreshStats();
    wx.stopPullDownRefresh();
  },

  onUnload() {
    clearTimeout(this.timer);
    this.revision = (this.revision || 0) + 1;
    this.serial++;
  },

  chooseGroup(event) {
    this.setData({ groupBy: event.currentTarget.dataset.group });
  },

  browse(event) {
    const { key, value, title } = event.currentTarget.dataset;
    this.setData({ filter: { key, value, title } });
    this.queueSearch("", true);
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },

  home() {
    this.setData({ filter: null });
    this.queueSearch("", true);
  },

  onInput(event) { this.queueSearch(event.detail.value); },
  submit(event) {
    const value = event?.detail?.value;
    const query = typeof value === "string" ? value : this.data.query;
    if (!query.trim() && !this.data.filter) {
      this.setData({ filter: { title: "全部产品" } });
    }
    return this.queueSearch(query, true);
  },
  clearQuery() { this.queueSearch("", true); },
  retry() { this.queueSearch(this.data.query, true); },
  logout() {
    wx.showModal({ title: "退出当前账号？", success: result => { if (result.confirm) logout(); } });
  },
  downloadTemplate,
  entry() { wx.navigateTo({ url: "/pages/entry/index" }); },
  upload() { wx.navigateTo({ url: "/pages/import/index" }); },

  queueSearch(query, immediate = false) {
    clearTimeout(this.timer);
    const revision = this.revision = (this.revision || 0) + 1;
    const valid = normalize(query).length || (!query.trim() && this.data.filter);
    const state = valid ? "loading" : query.trim() ? "short" : "idle";
    this.setData({
      query, state, results: [], total: 0, page: 0, hasMore: false,
      loadingMore: false, error: "", moreError: "",
    });
    if (!valid) return;
    if (immediate) return this.fetchPage(1, revision);
    this.timer = setTimeout(() => this.fetchPage(1, revision), 260);
  },

  loadMore() {
    if (this.data.loadingMore || !this.data.hasMore) return;
    this.setData({ loadingMore: true, moreError: "" });
    this.fetchPage(this.data.page + 1, this.revision);
  },

  onReachBottom() {
    if (!this.data.moreError) this.loadMore();
  },

  async fetchPage(page, revision) {
    const { query, filter } = this.data;
    const scope = filter && filter.key ? "&" + filter.key + "=" + encodeURIComponent(filter.value) : "";
    try {
      const result = await request("/api/products?q=" + encodeURIComponent(query.trim()) + "&page=" + page + scope);
      if (revision !== this.revision) return;
      const results = result.results.map(product => resultRow(product, query));
      this.setData({
        results: page === 1 ? results : this.data.results.concat(results),
        total: result.total, page, hasMore: result.hasMore, loadingMore: false,
        state: result.total ? "results" : "empty",
      });
    } catch (error) {
      if (revision !== this.revision) return;
      if (page === 1) this.setData({ state: "error", error: error.message });
      else this.setData({ loadingMore: false, moreError: error.message });
    }
  },

  openProduct(event) {
    wx.navigateTo({ url: "/pages/detail/index?id=" + encodeURIComponent(event.currentTarget.dataset.id) });
  },
});
