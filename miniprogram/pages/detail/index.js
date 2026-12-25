const { request } = require("../../utils/api");
const { productTitle, priceText } = require("../../utils/parts");

const fileSystem = wx.getFileSystemManager();
const photoPrefix = "chenghe-photo-";

function deleteImage(filePath) {
  fileSystem.unlink({ filePath, fail() {} });
}

function writeImage(filePath, data) {
  return new Promise((resolve, reject) => {
    fileSystem.writeFile({ filePath, data, encoding: "base64", success: resolve, fail: reject });
  });
}

Page({
  data: { product: null, photos: [], title: "", busy: true, photosBusy: false, photoError: false, error: "" },

  onLoad(options) {
    this.id = options.id || "";
    this.loadProduct();
  },

  onUnload() {
    this.closed = true;
    for (const photo of this.data.photos) deleteImage(photo.src);
  },

  async loadProduct() {
    this.setData({ busy: true, error: "" });
    try {
      const product = await request(`/api/products/${encodeURIComponent(this.id)}`);
      if (this.closed) return;
      this.setData({ product, title: productTitle(product), price: priceText(product.price), busy: false });
      if (product.photos.length) this.loadPhotos();
    } catch (error) {
      if (!this.closed) this.setData({ busy: false, error: error.message });
    }
  },

  async loadPhotos() {
    if (this.data.photosBusy) return;
    const id = this.data.product.id;
    const loaded = new Set(this.data.photos.map(({ index }) => index));
    const toLoad = this.data.product.photos.filter(({ index }) => !loaded.has(index));
    this.setData({ photosBusy: true, photoError: false });
    const results = await Promise.allSettled(toLoad.map(async ({ index, shared }) => {
      const { base64 } = await request(`/api/products/${encodeURIComponent(id)}/photos/${index}`);
      if (this.closed) return null;
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const src = `${wx.env.USER_DATA_PATH}/${photoPrefix}${key}-${index}.jpg`;
      await writeImage(src, base64);
      if (this.closed) {
        deleteImage(src);
        return null;
      }
      return { index, src, shared };
    }));
    const photos = results.filter((result) => result.status === "fulfilled" && result.value)
      .map((result) => result.value);
    if (this.closed) {
      for (const photo of photos) deleteImage(photo.src);
      return;
    }

    this.setData({
      photos: [...this.data.photos, ...photos].sort((left, right) => left.index - right.index),
      photosBusy: false,
      photoError: this.data.photoError || results.some((result) => result.status === "rejected"),
    });
  },

  onPhotoError(event) {
    const { src } = event.currentTarget.dataset;
    if (this.closed || !this.data.photos.some((photo) => photo.src === src)) return;
    this.setData({
      photos: this.data.photos.filter((photo) => photo.src !== src),
      photoError: true,
    });
    deleteImage(src);
  },

  previewPhoto(event) {
    wx.previewImage({
      current: event.currentTarget.dataset.src,
      urls: this.data.photos.map(({ src }) => src),
    });
  },

  copyModel(event) {
    wx.setClipboardData({ data: event.currentTarget.dataset.model });
  },
});
