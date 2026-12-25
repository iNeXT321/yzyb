const { request } = require("./api");

async function downloadTemplate() {
  if (this.downloading) return;
  this.downloading = true;
  wx.showLoading({ title: "正在下载", mask: true });
  const filePath = wx.env.USER_DATA_PATH + "/产品信息模板.xlsx";
  try {
    const { base64 } = await request("/api/products/template");
    wx.getFileSystemManager().writeFileSync(filePath, base64, "base64");
    wx.openDocument({
      filePath, fileType: "xlsx", showMenu: true,
      fail() { wx.showToast({ title: "打开模板失败，请重试", icon: "none" }); },
    });
  } catch (error) {
    wx.showModal({ title: "下载失败", content: error.message || "请检查微信存储空间", showCancel: false });
  } finally {
    wx.hideLoading();
    this.downloading = false;
  }
}

module.exports = { downloadTemplate };
