// Revert only the user-approved identity envelope and runtime stamp. Freeze all
// other bytes against f967d29; never normalize authorization or scan lifecycle.
module.exports = function restorePrefixBaseline(source) {
  // Undo only the independent customer document handler and its two read fields.
  return source
    .replace(/\/\/ Separate action so an older service[^]*?async function updateCustomerDocument\(event\) \{[^]*?\n\}\n\n/, "")
    .replace('    if (action === "updateCustomerDocument") return await updateCustomerDocument(event);\n', "")
    .replace("c.notes, c.care_plan, c.operation_steps,", "c.notes,")
    .replace('      carePlan: customer.care_plan || "", operationSteps: customer.operation_steps || "",\n', "")
    .replaceAll('[A-Z]{2}[0-9A-F]{12}', 'LA[0-9A-F]{12}')
    .replaceAll('${normalized.slice(0, 2)}-', 'LA-')
    .replaceAll('(?:[A-Z]{2}|NCM)', '(?:LA|NCM)')
    .replaceAll('当前 HC-08 项目须使用两位字母开头的14位设备编号。', '魔法柔肤必须使用 LA 设备，其他项目不能使用 LA 设备。')
    .replace('PHOTO_ONLY_FUNCTION ? "v14" : "v154"', 'PHOTO_ONLY_FUNCTION ? "v14" : "v152"');
};
