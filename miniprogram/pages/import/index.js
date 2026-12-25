const { request } = require("../../utils/api");
const { compactWorkbook } = require("../../utils/xlsx");
const { downloadTemplate } = require("../../utils/template");

Page({
  data: { filename: "", preview: null, busy: false, done: false, error: "" },
  downloadTemplate,

  onUnload() {
    this.closed = true;
    this.file = null;
  },

  choose() {
    if (this.data.busy) return;
    wx.chooseMessageFile({
      count: 1, type: "file", extension: ["xlsx"],
      success: result => this.inspect(result.tempFiles[0]),
      fail: error => {
        if (!/cancel/.test(error.errMsg)) this.setData({ error: "选取失败，请在微信聊天中选择 .xlsx 文件" });
      },
    });
  },

  async inspect(file) {
    this.setData({ busy: true, filename: file.name, preview: null, error: "", done: false });
    try {
      const fs = wx.getFileSystemManager();
      const buffer = compactWorkbook(file.size, (offset, length) =>
        fs.readFileSync(file.path, undefined, offset, length));
      this.file = wx.arrayBufferToBase64(buffer);
      const preview = await this.send({ base64: this.file });
      if (!this.closed) this.setData({ preview });
    } catch (error) {
      if (!this.closed) this.setData({ error: error.message || "文件读取失败，请重新选择" });
    } finally {
      if (!this.closed) this.setData({ busy: false });
    }
  },

  send(data) {
    return request("/api/products/import", { method: "POST", data });
  },

  async confirm() {
    const { preview, busy, done } = this.data;
    if (!preview || busy || done || !this.file) return;
    this.setData({ busy: true, error: "" });
    try {
      await this.send({ base64: this.file, digest: preview.digest });
      this.file = null;
      if (!this.closed) this.setData({ done: true });
    } catch (error) {
      if (!this.closed) this.setData({ error: error.message });
    } finally {
      if (!this.closed) this.setData({ busy: false });
    }
  },

  back() { wx.navigateBack(); },
});
