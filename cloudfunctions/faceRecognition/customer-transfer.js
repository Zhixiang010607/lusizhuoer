"use strict";

const messages = {
  INVALID: "请选择其他活跃门店。",
  DENIED: "门店归属或权限已变化，请重新打开客户主页。",
  CHANGED: "客户状态或所属门店已变化，请刷新后再操作。",
  BUSY: "客户有核销正在进行，请处理完成后再变更门店。"
};

async function customerTransfer(action,event,ctx) {
  const {uid,executeSql,sqlText,fail,customerStatusCode,positiveDatabaseId,activeCustomerProfileCaller,customerLookupReadScope}=ctx;
  if (!uid) fail("请重新登录。","UNAUTHENTICATED");
  const code = customerStatusCode(event);
  const q = sqlText;
  if (action === "transferCustomerStore") {
    const ids = ["fromStoreId","toStoreId","brandId"].map(k=>positiveDatabaseId(event[k],"门店或品牌商"));
    if (!/^(0|[1-9]\d{0,18})$/.test(String(event.revision)) || !/^[a-zA-Z0-9_-]{12,80}$/.test(event.requestId || "")) {
      fail("请刷新后再操作。","BAD_REQUEST");
    }
    const rows = await executeSql(`SELECT public.transfer_customer_store_v115(${q(uid)},${q(code)},
      ${ids.join(",")},${event.revision}::bigint,${q(event.requestId)}) AS outcome`);
    const status = rows[0]?.outcome;
    if (status !== "COMPLETED") fail(messages[status] || "请刷新客户主页核对变更结果。","TRANSFER_"+(status || "UNKNOWN"));
    return {ok:true,completed:true};
  }

  // Both read branches require the same live customer access as the profile page.
  const scope = event.brandView === true
    ? `AND public.distributor_can_read_store_v109(${q(uid)},c.created_store_id)`
    : customerLookupReadScope(await activeCustomerProfileCaller(),event,"c");
  const logScope = event.brandView === true
    ? `AND h.brand_id=subject.distributor_id
       AND public.distributor_can_read_store_v109(${q(uid)},h.from_store_id)
       AND public.distributor_can_read_store_v109(${q(uid)},h.to_store_id)`
    : "";
  const rows=await executeSql(`WITH subject AS (
     SELECT c.id,s.id AS source_id,x.distributor_id,
       COALESCE(c.customer_status='ACTIVE' AND s.store_status='ACTIVE' AND brand.account_status='ACTIVE'
         AND brand.role_code='distributor' AND
         ((a.role_code='store' AND s.store_account_id=a.id) OR (a.role_code='distributor' AND a.id=x.distributor_id))
         AND NOT EXISTS(SELECT 1 FROM public.distributor_operations op WHERE op.target_staff_id=x.distributor_id
           AND op.kind IN ('STATUS','ASSIGN') AND op.state IN ('PREPARED','APPLYING')),false) AS allowed
       FROM public.customers c JOIN public.stores s ON s.id=c.created_store_id
       JOIN public.staff_accounts a ON a.auth_uid=${q(uid)} AND a.account_status='ACTIVE'
       LEFT JOIN public.distributor_store_assignments x ON x.store_id=s.id
       LEFT JOIN public.staff_accounts brand ON brand.id=x.distributor_id
      WHERE c.customer_code=${q(code)} ${scope}
   )
   SELECT source_id,CASE WHEN allowed THEN distributor_id END AS brand_id,
    (SELECT COALESCE(max(h.id),0) FROM public.customer_store_transfers h WHERE h.customer_id=subject.id) AS revision,
    (SELECT json_agg(json_build_object('from',h.from_name,'to',h.to_name,'actor',h.actor_name,
      'at',to_char(h.transferred_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI')) ORDER BY h.id DESC)::text
      FROM public.customer_store_transfers h WHERE h.customer_id=subject.id ${logScope}) AS history,
    (SELECT json_agg(json_build_object('id',s.id::text,'name',s.store_name) ORDER BY s.store_name,s.id)::text
      FROM public.distributor_store_assignments x JOIN public.stores s ON s.id=x.store_id
      WHERE allowed AND x.distributor_id=subject.distributor_id AND s.id<>source_id AND s.store_status='ACTIVE') AS targets
   FROM subject`);
  const result=rows[0];
  if (!result) fail("暂无权限查看该客户。","FORBIDDEN");
  const list = value => Array.isArray(value) ? value : JSON.parse(value || "[]");
  return {ok:true,fromStoreId:String(result.source_id),brandId:String(result.brand_id || ""),
    revision:String(result.revision),history:list(result.history),stores:list(result.targets)};
}
module.exports = customerTransfer;
