const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function fixture(){let definition;vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../miniprogram-app/miniprogram/pages/hq-directory/index.js'),'utf8'),{Page:p=>definition=p,require:()=>({}),wx:{}});return{...definition,data:structuredClone(definition.data),setData(p,c){Object.assign(this.data,p);if(c)c();}};}
const rows=[{name:'甲店',province:'广东省',city:'广州市',district:'天河区',phone:'13900000001',archived:false},{name:'乙店',province:'广东省',city:'广州市',district:'越秀区',phone:'13900000002',archived:true},{name:'丙店',province:'广东省',city:'深圳市',district:'南山区',phone:'13900000003',archived:false},{name:'丁店',province:'江西省',city:'南昌市',district:'青山湖区',phone:'13900000004',archived:true}];
const choose=(p,method,label,key)=>p[method]({detail:{value:p.data[key].indexOf(label)}});
const region=p=>p.switchStorePage({currentTarget:{dataset:{page:'region'}}});
test('region results require a query; parent selections clear children and invalidate old results',()=>{
 const p=fixture();Object.assign(p.data,{loading:false,rows});p.refreshRegion();region(p);
 assert.equal(p.data.regionQueried,false);p.chooseRegionCity({detail:{value:1}});assert.equal(p.data.regionCity,'');
 choose(p,'chooseRegionProvince','广东省','provinceOptions');assert.equal(p.data.regionQueried,false);p.runRegionSearch();
 assert.equal(p.data.regionTotal,3);assert.equal(p.data.activeRows.length,2);assert.equal(p.data.archivedRows.length,1);
 choose(p,'chooseRegionCity','广州市','cityOptions');assert.equal(p.data.regionQueried,false);p.runRegionSearch();assert.equal(p.data.regionTotal,2);
 choose(p,'chooseRegionDistrict','天河区','districtOptions');p.runRegionSearch();assert.equal(p.data.regionTotal,1);
 choose(p,'chooseRegionProvince','江西省','provinceOptions');assert.equal(p.data.regionCity,'');assert.equal(p.data.regionDistrict,'');assert.equal(p.data.regionQueried,false);
 p.runRegionSearch();assert.equal(p.data.regionTotal,1);p.allStores();assert.equal(p.data.regionTotal,4);assert.equal(p.data.regionQueried,true);
});
test('query and region pages keep independent scopes; totals include more than 1000 stores',()=>{
 const p=fixture();Object.assign(p.data,{loading:false,rows:[...rows,...Array.from({length:1001},(_,i)=>({...rows[0],name:'大量门店'+i}))]});p.refreshRegion();
 assert.equal(p.data.storePage,'all');assert.equal(p.data.activePageRows.length,10);p.switchStorePage({currentTarget:{dataset:{page:'query'}}});p.data.searchName='甲';p.runSearch();assert.equal(p.data.searchRows.length,1);
 region(p);choose(p,'chooseRegionProvince','江西省','provinceOptions');p.runRegionSearch();assert.equal(p.data.regionTotal,1);
 p.switchStorePage({currentTarget:{dataset:{page:'query'}}});assert.equal(p.data.searchName,'甲');assert.equal(p.data.searchRows.length,1);assert.equal(p.data.regionProvince,'江西省');
 region(p);assert.equal(p.data.regionTotal,1);p.switchStorePage({currentTarget:{dataset:{page:'all'}}});assert.equal(p.data.regionTotal,1005);assert.equal(p.data.activePageRows.length,10);assert.equal(p.data.searchName,'甲');assert.equal(p.data.regionProvince,'江西省');region(p);assert.equal(p.data.regionTotal,1);
});

test('three pages keep create and complete lists on all stores, with explicit zero-result sections',()=>{
 const p=fixture();Object.assign(p.data,{loading:false,rows});p.refreshRegion();assert.equal(p.data.storePage,'all');region(p);p.data.regionProvince='无匹配省份';p.runRegionSearch();assert.equal(p.data.regionTotal,0);assert.equal(p.data.activeRows.length,0);assert.equal(p.data.archivedRows.length,0);
 const view=fs.readFileSync(require('node:path').join(__dirname,'../miniprogram-app/miniprogram/pages/hq-directory/index.wxml'),'utf8');
 assert.match(view,/storePage === 'all'[\s\S]*all-stores-panel[\s\S]*bindtap="openCreate">新增门店/);
 assert.equal((view.match(/bindtap="openCreate"/g)||[]).length,3);assert.match(view,/wx:if="\{\{type === 'hq'\}\}"[^>]*bindtap="openCreate">新增总部账号/);assert.match(view,/wx:if="\{\{type === 'teacher'\}\}"[^>]*bindtap="openCreate"/);assert.match(view,/>名称查询<\/button>/);assert.match(view,/>地区查询<\/button>/);assert.match(view,/>全部门店<\/button>/);
 assert.match(view,/活跃\{\{noun\}\}/);assert.match(view,/封存\{\{noun\}\}/);
});
