const { getToken, request, signIn } = require("../../utils/api");

Page({
  data: { busy: false, error: "" },

  async onLoad() {
    if (!getToken()) return;
    this.setData({ busy: true });
    try {
      await request("/api/session");
      wx.reLaunch({ url: "/pages/search/index" });
    } catch (error) {
      if (getToken()) this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },

  async login() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: "" });
    try {
      await signIn();
      wx.reLaunch({ url: "/pages/search/index" });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },
});
