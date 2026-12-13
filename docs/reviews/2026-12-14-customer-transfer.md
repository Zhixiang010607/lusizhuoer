# 客户转店、封存和工单详情验收

基于 ead6e18，在本地微信开发者工具、隔离 PostgreSQL 与 PGlite 上验证。未读写生产客户，未执行生产迁移，未上传。照片外部服务用模拟实现，未连接真实摄像头、蓝牙仪器或线上人脸服务。

## 验证范围

- `node --test tests/*.test.js` 共 1149 项通过。包含转店交互、角色、旧工单、版本、样式与分包检查。为保持主包 200 KiB 余量，将门店创建页按原路径单独分包。
- `tests/verify-distributor-scope-db.cjs` 使用本机临时 PostgreSQL，分别在存在和不存在旧角色表时运行。原有品牌商隔离回归分别通过 286 和 285 项，含 8 路并发读取 10000 行。开启 `BRAND_BUSINESS_FIXTURE=1` 后，每种结构通过下列同一组 348 项。按断言名称去重，包含不同角色、方法和门店的组合，不把两轮相加。
- `tests/verify-store-subaccounts-database.cjs` 在独立 PGlite 使用原有子账号、门店与品牌商封存逻辑，212 项检查通过。包含中途异常回滚、单员工封存不影响客户、逐级激活不恢复客户。转店专项在 PostgreSQL 单独装载 SQL 111 联动触发器及事件表，完整账号约束由该 PGlite 场景覆盖。
- 微信开发者工具使用本地示例数据。核对有权限者展开选店、无权限者只看历史，以及充值、退费、核销与购买工单的名称和门店编号。截图均为模拟器结果。
- 读取投影核对后更新四个基准摘要。faceRecognition 在客户历史增补原门店编号、名称和 ID。品牌商读服务仍只展示实时范围内的工单，工单详情已有门店编号。两个服务的统计、分页与导出范围不变。
- 先提交再转店的充值、退费、补录与产品购买按原门店审批和统计，余额留在客户。新店核销使用剩余次数。原店上传照片过程中完成转店，迟到的保存被拒绝。重复同请求只写一次，八个不同转店请求竞争只成功一次。同项目剩余 4 次时 12 个并发请求仅成功 4 次。
- 外部归属以数据库记录的提交门店为准。新店可按客户查旧单摘要，不能据此浏览原门店全部工单。照片临时链接在到期前可能仍有效。SQL 116 对未来封存动作生效，历史遗留只读核对。

## 转店专项断言

1. `console SQL`
2. `only transfer guards`
3. `SQL116 identical`
4. `archive triggers enabled`
5. `A主 default binding`
6. `A主 actor and shop`
7. `A主 activeBusinessCaller outside 2`
8. `A主 activeCustomerCreationCaller outside 2`
9. `A主 listActiveStoreCustomers outside 2`
10. `A主 queryStoreCustomers outside 2`
11. `A主 queryStoreBusinessRecords outside 2`
12. `A主 queryInactiveVerificationCustomers outside 2`
13. `A主 queryLowBalanceCustomers outside 2`
14. `A主 getStoreDashboard outside 2`
15. `A主 getStoreBusinessAnalytics outside 2`
16. `A主 activeBusinessCaller outside 3`
17. `A主 activeCustomerCreationCaller outside 3`
18. `A主 listActiveStoreCustomers outside 3`
19. `A主 queryStoreCustomers outside 3`
20. `A主 queryStoreBusinessRecords outside 3`
21. `A主 queryInactiveVerificationCustomers outside 3`
22. `A主 queryLowBalanceCustomers outside 3`
23. `A主 getStoreDashboard outside 3`
24. `A主 getStoreBusinessAnalytics outside 3`
25. `A主 activeBusinessCaller outside 4`
26. `A主 activeCustomerCreationCaller outside 4`
27. `A主 listActiveStoreCustomers outside 4`
28. `A主 queryStoreCustomers outside 4`
29. `A主 queryStoreBusinessRecords outside 4`
30. `A主 queryInactiveVerificationCustomers outside 4`
31. `A主 queryLowBalanceCustomers outside 4`
32. `A主 getStoreDashboard outside 4`
33. `A主 getStoreBusinessAnalytics outside 4`
34. `A主 activeBusinessCaller outside 5`
35. `A主 activeCustomerCreationCaller outside 5`
36. `A主 listActiveStoreCustomers outside 5`
37. `A主 queryStoreCustomers outside 5`
38. `A主 queryStoreBusinessRecords outside 5`
39. `A主 queryInactiveVerificationCustomers outside 5`
40. `A主 queryLowBalanceCustomers outside 5`
41. `A主 getStoreDashboard outside 5`
42. `A主 getStoreBusinessAnalytics outside 5`
43. `A主 activeBusinessCaller outside 999`
44. `A主 activeCustomerCreationCaller outside 999`
45. `A主 listActiveStoreCustomers outside 999`
46. `A主 queryStoreCustomers outside 999`
47. `A主 queryStoreBusinessRecords outside 999`
48. `A主 queryInactiveVerificationCustomers outside 999`
49. `A主 queryLowBalanceCustomers outside 999`
50. `A主 getStoreDashboard outside 999`
51. `A主 getStoreBusinessAnalytics outside 999`
52. `A主 ordinary query binding`
53. `A子 default binding`
54. `A子 actor and shop`
55. `A子 activeBusinessCaller outside 2`
56. `A子 activeCustomerCreationCaller outside 2`
57. `A子 listActiveStoreCustomers outside 2`
58. `A子 queryStoreCustomers outside 2`
59. `A子 queryStoreBusinessRecords outside 2`
60. `A子 queryInactiveVerificationCustomers outside 2`
61. `A子 queryLowBalanceCustomers outside 2`
62. `A子 getStoreDashboard outside 2`
63. `A子 getStoreBusinessAnalytics outside 2`
64. `A子 activeBusinessCaller outside 3`
65. `A子 activeCustomerCreationCaller outside 3`
66. `A子 listActiveStoreCustomers outside 3`
67. `A子 queryStoreCustomers outside 3`
68. `A子 queryStoreBusinessRecords outside 3`
69. `A子 queryInactiveVerificationCustomers outside 3`
70. `A子 queryLowBalanceCustomers outside 3`
71. `A子 getStoreDashboard outside 3`
72. `A子 getStoreBusinessAnalytics outside 3`
73. `A子 activeBusinessCaller outside 4`
74. `A子 activeCustomerCreationCaller outside 4`
75. `A子 listActiveStoreCustomers outside 4`
76. `A子 queryStoreCustomers outside 4`
77. `A子 queryStoreBusinessRecords outside 4`
78. `A子 queryInactiveVerificationCustomers outside 4`
79. `A子 queryLowBalanceCustomers outside 4`
80. `A子 getStoreDashboard outside 4`
81. `A子 getStoreBusinessAnalytics outside 4`
82. `A子 activeBusinessCaller outside 5`
83. `A子 activeCustomerCreationCaller outside 5`
84. `A子 listActiveStoreCustomers outside 5`
85. `A子 queryStoreCustomers outside 5`
86. `A子 queryStoreBusinessRecords outside 5`
87. `A子 queryInactiveVerificationCustomers outside 5`
88. `A子 queryLowBalanceCustomers outside 5`
89. `A子 getStoreDashboard outside 5`
90. `A子 getStoreBusinessAnalytics outside 5`
91. `A子 activeBusinessCaller outside 999`
92. `A子 activeCustomerCreationCaller outside 999`
93. `A子 listActiveStoreCustomers outside 999`
94. `A子 queryStoreCustomers outside 999`
95. `A子 queryStoreBusinessRecords outside 999`
96. `A子 queryInactiveVerificationCustomers outside 999`
97. `A子 queryLowBalanceCustomers outside 999`
98. `A子 getStoreDashboard outside 999`
99. `A子 getStoreBusinessAnalytics outside 999`
100. `A子 ordinary query binding`
101. `B主 default binding`
102. `B主 activeBusinessCaller outside 1`
103. `B主 activeCustomerCreationCaller outside 1`
104. `B主 listActiveStoreCustomers outside 1`
105. `B主 queryStoreCustomers outside 1`
106. `B主 queryStoreBusinessRecords outside 1`
107. `B主 queryInactiveVerificationCustomers outside 1`
108. `B主 queryLowBalanceCustomers outside 1`
109. `B主 getStoreDashboard outside 1`
110. `B主 getStoreBusinessAnalytics outside 1`
111. `B主 actor and shop`
112. `B主 activeBusinessCaller outside 3`
113. `B主 activeCustomerCreationCaller outside 3`
114. `B主 listActiveStoreCustomers outside 3`
115. `B主 queryStoreCustomers outside 3`
116. `B主 queryStoreBusinessRecords outside 3`
117. `B主 queryInactiveVerificationCustomers outside 3`
118. `B主 queryLowBalanceCustomers outside 3`
119. `B主 getStoreDashboard outside 3`
120. `B主 getStoreBusinessAnalytics outside 3`
121. `B主 activeBusinessCaller outside 4`
122. `B主 activeCustomerCreationCaller outside 4`
123. `B主 listActiveStoreCustomers outside 4`
124. `B主 queryStoreCustomers outside 4`
125. `B主 queryStoreBusinessRecords outside 4`
126. `B主 queryInactiveVerificationCustomers outside 4`
127. `B主 queryLowBalanceCustomers outside 4`
128. `B主 getStoreDashboard outside 4`
129. `B主 getStoreBusinessAnalytics outside 4`
130. `B主 activeBusinessCaller outside 5`
131. `B主 activeCustomerCreationCaller outside 5`
132. `B主 listActiveStoreCustomers outside 5`
133. `B主 queryStoreCustomers outside 5`
134. `B主 queryStoreBusinessRecords outside 5`
135. `B主 queryInactiveVerificationCustomers outside 5`
136. `B主 queryLowBalanceCustomers outside 5`
137. `B主 getStoreDashboard outside 5`
138. `B主 getStoreBusinessAnalytics outside 5`
139. `B主 activeBusinessCaller outside 999`
140. `B主 activeCustomerCreationCaller outside 999`
141. `B主 listActiveStoreCustomers outside 999`
142. `B主 queryStoreCustomers outside 999`
143. `B主 queryStoreBusinessRecords outside 999`
144. `B主 queryInactiveVerificationCustomers outside 999`
145. `B主 queryLowBalanceCustomers outside 999`
146. `B主 getStoreDashboard outside 999`
147. `B主 getStoreBusinessAnalytics outside 999`
148. `B主 ordinary query binding`
149. `B子 default binding`
150. `B子 activeBusinessCaller outside 1`
151. `B子 activeCustomerCreationCaller outside 1`
152. `B子 listActiveStoreCustomers outside 1`
153. `B子 queryStoreCustomers outside 1`
154. `B子 queryStoreBusinessRecords outside 1`
155. `B子 queryInactiveVerificationCustomers outside 1`
156. `B子 queryLowBalanceCustomers outside 1`
157. `B子 getStoreDashboard outside 1`
158. `B子 getStoreBusinessAnalytics outside 1`
159. `B子 actor and shop`
160. `B子 activeBusinessCaller outside 3`
161. `B子 activeCustomerCreationCaller outside 3`
162. `B子 listActiveStoreCustomers outside 3`
163. `B子 queryStoreCustomers outside 3`
164. `B子 queryStoreBusinessRecords outside 3`
165. `B子 queryInactiveVerificationCustomers outside 3`
166. `B子 queryLowBalanceCustomers outside 3`
167. `B子 getStoreDashboard outside 3`
168. `B子 getStoreBusinessAnalytics outside 3`
169. `B子 activeBusinessCaller outside 4`
170. `B子 activeCustomerCreationCaller outside 4`
171. `B子 listActiveStoreCustomers outside 4`
172. `B子 queryStoreCustomers outside 4`
173. `B子 queryStoreBusinessRecords outside 4`
174. `B子 queryInactiveVerificationCustomers outside 4`
175. `B子 queryLowBalanceCustomers outside 4`
176. `B子 getStoreDashboard outside 4`
177. `B子 getStoreBusinessAnalytics outside 4`
178. `B子 activeBusinessCaller outside 5`
179. `B子 activeCustomerCreationCaller outside 5`
180. `B子 listActiveStoreCustomers outside 5`
181. `B子 queryStoreCustomers outside 5`
182. `B子 queryStoreBusinessRecords outside 5`
183. `B子 queryInactiveVerificationCustomers outside 5`
184. `B子 queryLowBalanceCustomers outside 5`
185. `B子 getStoreDashboard outside 5`
186. `B子 getStoreBusinessAnalytics outside 5`
187. `B子 activeBusinessCaller outside 999`
188. `B子 activeCustomerCreationCaller outside 999`
189. `B子 listActiveStoreCustomers outside 999`
190. `B子 queryStoreCustomers outside 999`
191. `B子 queryStoreBusinessRecords outside 999`
192. `B子 queryInactiveVerificationCustomers outside 999`
193. `B子 queryLowBalanceCustomers outside 999`
194. `B子 getStoreDashboard outside 999`
195. `B子 getStoreBusinessAnalytics outside 999`
196. `B子 ordinary query binding`
197. `standalone default`
198. `standalone cannot switch`
199. `teacher chooses 1`
200. `teacher chooses 2`
201. `teacher chooses 3`
202. `teacher chooses 4`
203. `teacher archived`
204. `transfer vs order serializes stale source`
205. `rejected concurrent submission leaves no row`
206. `transfer after concurrent archive rollback`
207. `creation belongs to B with B child actor`
208. `pending recharge not counted`
209. `pending supplement not debited`
210. `store cannot grant experience`
211. `product belongs to B pending`
212. `same project concurrent debits`
213. `mixed projects debit balances`
214. `only available units consumed`
215. `no deadlocks under contention`
216. `balance never below zero`
217. `duplicate idempotency`
218. `duplicate deducted once`
219. `net ledger delta storeA`
220. `net ledger delta storeB`
221. `net ledger delta brand`
222. `net ledger delta hq`
223. `A主 RECHARGE visibility`
224. `A主 VERIFICATION visibility`
225. `A主 customer lookup`
226. `A子 RECHARGE visibility`
227. `A子 VERIFICATION visibility`
228. `A子 customer lookup`
229. `B主 RECHARGE visibility`
230. `B主 RECHARGE destinations`
231. `B主 VERIFICATION visibility`
232. `B主 VERIFICATION destinations`
233. `B主 customer lookup`
234. `B子 RECHARGE visibility`
235. `B子 RECHARGE destinations`
236. `B子 VERIFICATION visibility`
237. `B子 VERIFICATION destinations`
238. `B子 customer lookup`
239. `HQ RECHARGE visibility`
240. `HQ RECHARGE destinations`
241. `HQ VERIFICATION visibility`
242. `HQ VERIFICATION destinations`
243. `HQ customer lookup`
244. `recharge original operator`
245. `recharge original store`
246. `verification original operator`
247. `verification original store`
248. `parallel login identities`
249. `origin archived on submit`
250. `destination archived on submit`
251. `owner archived on submit`
252. `owner targets`
253. `brand targets`
254. `child sees no targets`
255. `HQ sees no targets`
256. `qa-hq cannot move`
257. `qa-teacher1 cannot move`
258. `free cannot move`
259. `qa-store cannot move`
260. `child-a cannot move`
261. `child-b cannot move`
262. `third cannot move`
263. `target 2`
264. `target 3`
265. `target 4`
266. `target 5`
267. `target 999`
268. `foreign brand`
269. `photo before transfer`
270. `open checkout blocks transfer`
271. `working device blocks transfer`
272. `issued authorization blocks transfer`
273. `same request replay`
274. `one transfer one row`
275. `previous totals unchanged`
276. `transfer keeps employee and store and time`
277. `transfer keeps balance`
278. `transfer keeps original customer and notes`
279. `previous owner stale photo`
280. `previous child photo`
281. `previous owner no profile`
282. `brand no photo edit`
283. `new store photo retained`
284. `new child photo retained`
285. `new child audit`
286. `hq audit`
287. `brand audit`
288. `old store no log`
289. `stale recharge`
290. `stale refund`
291. `stale normal`
292. `stale supplement`
293. `stale qualification`
294. `stale product`
295. `old recharge credited after transfer`
296. `old refund debited after transfer`
297. `old supplement debited after transfer`
298. `old product purchase reviewed`
299. `late approval retains order scope`
300. `post-transfer approvals storeA`
301. `post-transfer approvals storeB`
302. `post-transfer approvals brand`
303. `post-transfer approvals hq`
304. `A主 current roster`
305. `A主 after transfer RECHARGE`
306. `A主 after transfer VERIFICATION`
307. `A子 current roster`
308. `A子 after transfer RECHARGE`
309. `A子 after transfer VERIFICATION`
310. `B主 current roster`
311. `B主 after transfer RECHARGE`
312. `B主 after transfer VERIFICATION`
313. `B子 current roster`
314. `B子 after transfer RECHARGE`
315. `B子 after transfer VERIFICATION`
316. `profile all old business`
317. `current store may edit photo`
318. `future verification uses carried balance`
319. `future verification storeA`
320. `future verification storeB`
321. `future verification brand`
322. `future verification hq`
323. `recharges old store id code and name`
324. `verifications old store id code and name`
325. `refunds old store id code and name`
326. `productPurchases old store id code and name`
327. `product page old store`
328. `correct new store number`
329. `future employee and store`
330. `replacement by new owner`
331. `replacement receipt old photo preserved`
332. `photo saved to current store`
333. `brand cannot replace`
334. `transferred customer survives original store archive`
335. `in-flight old store photo blocked`
336. `late photo did not overwrite`
337. `competing submissions exactly one winner`
338. `other submissions stale`
339. `ABA stale request rejected`
340. `back transfer leaves balance`
341. `audit kept both actors`
342. `archived customer no target`
343. `archived customer stale confirmation`
344. `employee archive leaves customer`
345. `archived employee no customer`
346. `removed store hidden in brand history`
347. `old menu after removal`
348. `sole store no destinations`
