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
    if (!ticket || !/^[\w-]{16,64}$/.test(ticket.clientRequestId) ||
        !/^pg:\/\/training-materials\/training-materials\/\d{4}\/local-/.test(ticket.reference) ||
        !ticket.reference.endsWith("/local-" + owner.staffId + "-" + ticket.clientRequestId + ".pdf")) {
      return this.onPickerError();
    }
    const base = `https://${envId}.api.tcloudbasegateway.com/v1/storages/object/upload/sign/${ticket.reference.slice(5)}?token=`;
    if (!ticket.url?.startsWith(base) || ticket.url.length <= base.length) return this.onPickerError();
    this._owner = { ...owner };
    this._parent = parent;
    this._request = ticket.clientRequestId;
    const form = { url: ticket.url, clientRequestId: ticket.clientRequestId, title: ticket.title, settings: ticket.settings };
    this.setData({ src: "https://lusizhuoer.com/training-picker/select.html#" + encodeURIComponent(JSON.stringify(form)) });
  },
  onShow() {
    const session = getApp().globalData.session;
    if (!this._owner || !session || session.role !== "hq" || session.uid !== this._owner.uid ||
        session.staffId !== this._owner.staffId || session.loginAt !== this._owner.loginAt) this.onPickerError();
  },
  onPickerMessage(event) {
    const messages = event.detail?.data;
    if (!this._parent || !Array.isArray(messages)) return;
    for (const receipt of messages) {
      if (receipt?.type === "trainingPdfSubmitted" && receipt.clientRequestId === this._request) {
        this._parent.acceptLocalSubmission(this._owner, receipt);
      }
    }
  },
  onPickerError() {
    this._parent = null;
    this.setData({ src: "", failed: true });
  }
});
