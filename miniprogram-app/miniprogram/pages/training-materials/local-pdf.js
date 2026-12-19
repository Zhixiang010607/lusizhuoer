"use strict";
const { requireSession } = require("../../services/session");
const { envId } = require("../../config/env");

Page({
  data: { src: "", failed: false },
  onLoad() {
    const owner = requireSession(["hq"]);
    if (!owner) return;
    const pages = getCurrentPages();
    const parent = pages[pages.length - 2];
    const ticket = parent?.takeLocalUpload?.(owner);
    const base = `https://${envId}.api.tcloudbasegateway.com/v1/storages/object/upload/sign/${ticket?.reference?.slice(5)}?token=`;
    if (!ticket?.url?.startsWith(base)) return this.setData({ failed: true });
    this._owner = { ...owner };
    this.setData({ src: "https://lusizhuoer.com/training-picker/index.html#" + encodeURIComponent(ticket.url) });
  },
  onShow() {
    const session = getApp().globalData.session;
    if (!session || session.role !== "hq" || session.uid !== this._owner?.uid || session.loginAt !== this._owner?.loginAt) {
      this.setData({ src: "", failed: true });
    }
  },
  onPickerError() { this.setData({ src: "", failed: true }); }
});
