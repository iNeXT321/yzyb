const { request } = require("../../utils/api");

Page({
  data: {
    busy: false, error: "", series: "", category: "喷油器", categories: [], seriesNames: [],
  },

  async onLoad() {
    try {
      const stats = await request("/api/products/stats");
      this.setData({
        categories: stats.categories.map(group => group.name),
        seriesNames: stats.series.map(group => group.name),
      });
    } catch {
      this.setData({ error: "暂时无法载入已有系列，可手动填写" });
    }
  },

  select(event) {
    const key = event.currentTarget.dataset.key;
    const choices = key === "series" ? this.data.seriesNames : this.data.categories;
    this.setData({ [key]: choices[event.detail.value] });
  },

  onInput(event) {
    this.setData({ [event.currentTarget.dataset.key]: event.detail.value });
  },

  async save(event) {
    if (this.data.busy) return;
    const product = event.detail.value;
    if (!product.series.trim() || !product.category.trim()) {
      return this.setData({ error: "请填写产品系列和类别" });
    }
    if (!product.denso.trim() && !product.oem.trim()) {
      return this.setData({ error: "请至少填写电装号或主机号中的一项" });
    }
    this.setData({ busy: true, error: "" });
    try {
      const { id } = await request("/api/products", { method: "POST", data: product });
      wx.redirectTo({ url: "/pages/detail/index?id=" + encodeURIComponent(id) });
    } catch (error) {
      this.setData({ busy: false, error: error.message });
    }
  },
});
