const { getToken, request, signIn } = require("../../utils/api");

Page({
  data: { busy: false, error: "", visible: false },

  togglePassword() {
    this.setData({ visible: !this.data.visible });
  },

  onHide() {
    this.setData({ visible: false });
  },

  async onLoad() {
    if (!getToken()) {
      this.warmup = request("/healthz", { publicRoute: true }).catch(() => null);
      return;
    }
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

  async login(event) {
    if (this.data.busy) return;
    const { username = "", password = "" } = event.detail.value;
    const account = username.trim();
    if (!account || !password) {
      this.setData({ error: "请输入账号和密码" });
      return;
    }
    this.setData({ busy: true, error: "", visible: false });
    try {
      await this.warmup;
      await signIn(account, password);
      wx.reLaunch({ url: "/pages/search/index" });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },
});
