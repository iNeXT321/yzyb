const { getToken, logout, request } = require("../../utils/api");
const { productTitle } = require("../../utils/parts");

Page({
  data: {
    query: "", results: [], total: 0, page: 0, hasMore: false,
    state: "idle", loadingMore: false, error: "", moreError: "",
  },

  onShow() {
    if (!getToken()) logout();
  },

  onUnload() {
    clearTimeout(this.timer);
    this.revision = (this.revision || 0) + 1;
  },

  onInput(event) {
    this.queueSearch(event.detail.value);
  },

  submit(event) {
    const value = typeof event.detail?.value === "string" ? event.detail.value : this.data.query;
    this.queueSearch(value, true);
  },

  useExample(event) {
    this.queueSearch(event.currentTarget.dataset.code, true);
  },

  clearQuery() {
    this.queueSearch("", true);
  },

  retry() {
    this.queueSearch(this.data.query, true);
  },

  logout() {
    logout();
  },

  queueSearch(query, immediate = false) {
    clearTimeout(this.timer);
    const revision = this.revision = (this.revision || 0) + 1;
    const valid = query.normalize("NFKC").replace(/[^a-z0-9]/gi, "").length >= 2;
    const state = valid ? "loading" : query.trim() ? "short" : "idle";
    this.setData({
      query, state, results: [], total: 0, page: 0, hasMore: false,
      loadingMore: false, error: "", moreError: "",
    });
    if (!valid) return;
    if (immediate) this.fetchPage(1, revision);
    else this.timer = setTimeout(() => this.fetchPage(1, revision), 260);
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
    const query = encodeURIComponent(this.data.query.trim());
    try {
      const result = await request(`/api/products?q=${query}&page=${page}`);
      if (revision !== this.revision) return;

      const results = result.results.map((product) => ({
        ...product,
        title: productTitle(product),
        context: [product.vehicle, product.engine].filter(Boolean).join(" · "),
      }));
      this.setData({
        results: page === 1 ? results : this.data.results.concat(results),
        total: result.total,
        page,
        hasMore: result.hasMore,
        loadingMore: false,
        state: result.total ? "results" : "empty",
      });
    } catch (error) {
      if (revision !== this.revision) return;
      if (page === 1) this.setData({ state: "error", error: error.message });
      else this.setData({ loadingMore: false, moreError: error.message });
    }
  },

  openProduct(event) {
    const id = encodeURIComponent(event.currentTarget.dataset.id);
    wx.navigateTo({ url: `/pages/detail/index?id=${id}` });
  },
});
