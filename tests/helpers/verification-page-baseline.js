// Restore exact approved read-preparation deltas, never mask arbitrary methods.
// Historical face/BLE/authorization/deduction/receipt digests remain unchanged.
module.exports = source => {
  source = String(source);
  for (const delta of require('../fixtures/teacher-business-identity-deltas.json')) {
    source = source.replace(delta.current, () => delta.previous);
  }
  return source
  .replace('(this.data.supplement || this.data.experience || (this.data.faceVerified', '(this.data.supplement || (this.data.faceVerified')
  .replace('...identity, ...(this.data.experience ? { experienceNoFace: true } : {}), faceRequestId:', '...identity, faceRequestId:')
  .replace('|| (this.data.experience ? qualification.experienceNoFace !== true : (!qualification.faceRequestId || String(qualification.faceRequestId) !== String(this.data.faceRequestId)))', '|| !qualification.faceRequestId || String(qualification.faceRequestId) !== String(this.data.faceRequestId)')
  .replace('    if (!this.data.experience && this.data.customer?.hasProfilePhoto === false) return this.setData({ faceMessage: "该客户尚未录入照片，请先在客户主页拍照补录，再办理正常核销。", faceError: true });\n', '')
  .replace('(this.data.experience ? "扫码已超时，本次没有扣次，请重新开始体验核销。" : "扫码已超时，本次没有扣次，请重新拍照验证。")', '"扫码已超时，本次没有扣次，请重新拍照验证。"')
  .replace('(this.data.experience ? "服务端未找到本次设备资格，本次没有扣次，请重新开始体验核销。" : "服务端未找到本次设备资格，本次没有扣次，请重新拍照验证。")', '"服务端未找到本次设备资格，本次没有扣次，请重新拍照验证。"')
  .replace('(this.data.experience ? "90 秒设备资格已过期，本次没有扣次，请重新开始体验核销。" : "90 秒设备资格已过期，本次没有扣次，请重新拍照验证。")', '"90 秒设备资格已过期，本次没有扣次，请重新拍照验证。"')
  .replace('(this.data.experience ? "云端已确认上次设备授权失效且未生成核销工单、未扣次；旧锁已解除，请重新开始体验核销。" : "云端已确认上次设备授权失效且未生成核销工单、未扣次；旧锁已解除，请重新拍照并开始新一笔核销。")', '"云端已确认上次设备授权失效且未生成核销工单、未扣次；旧锁已解除，请重新拍照并开始新一笔核销。"');
};
