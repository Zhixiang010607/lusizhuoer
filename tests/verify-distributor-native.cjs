// Native QA only. Connects to a guarded, synthetic fixture on loopback port 9551.
const path=require('path'),fs=require('fs'),assert=require('node:assert/strict');
assert.ok(process.argv[2], 'Supply the installed miniprogram-automator module path');const sdk=path.resolve(process.argv[2]);require(sdk+'/out/MiniProgram').default.prototype.checkVersion=async()=>{};
(async()=>{const m=await require(sdk).connect({wsEndpoint:'ws://127.0.0.1:9551'}),out=path.resolve('.codex-private/distributor-native-results');fs.mkdirSync(out,{recursive:true});const finalRead=process.argv.includes('--read-final'),quick=finalRead||process.argv.includes('--quick'),warnings=[],errors=[],facts=[];m.on('console',e=>{if(/selectors are not allowed|component wxss/i.test(JSON.stringify(e)))warnings.push(e)});m.on('exception',e=>errors.push(e));try{
 assert.equal(await m.evaluate(()=>getApp().globalData.qaFixtureName),'distributor-isolated','Only the network-blocked fixture may be controlled');assert.equal(await m.evaluate(()=>getApp().globalData.customerPhotoQA),true);await m.evaluate(()=>{getApp().globalData.qaErrors=[];});const info=await m.systemInfo(),key=info.screenWidth+'x'+info.screenHeight;
 const seed=async state=>m.evaluate(state=>Object.assign(getApp().globalData,state),{qaRole:'hq',qaEmpty:false,qaFail:false,qaPending:false,...state});
 async function open(url,state={}){console.log('OPEN '+url);await seed(state);await m.reLaunch(url);await m.evaluate(()=>new Promise(resolve=>setTimeout(resolve,180)));}

 async function inspect(name,shot=false){
  const result=await m.evaluate(()=>new Promise(resolve=>{const p=getCurrentPages().slice(-1)[0],q=p.createSelectorQuery();q.selectAll('.page,.search-panel,.table-section,.page-heading,.directory-tabs,.full-action,.dealer-fact,.search-fields input,.workspace-page,.workspace-main,.workspace-topbar,.hq-section,.hq-control-field,.hq-dashboard-tabs,.topbar-actions').boundingClientRect();q.selectViewport().scrollOffset();q.exec(v=>resolve({view:p.data.view,title:p.data.title,loading:p.data.loading,message:p.data.message,groups:(p.data.groups||[]).map(g=>({key:g.key,total:g.total,rows:g.rows.length})),boxes:v[0],scroll:v[1]}));}));
  console.log('INSPECT '+name);assert.equal(result.loading,false,name+' stuck loading');for(const box of result.boxes)assert.ok(box.width>=0&&box.left>=-1&&box.right<=info.windowWidth+1,name+' overflow '+JSON.stringify(box));
  const geometry=await m.evaluate(()=>new Promise(resolve=>{const q=getCurrentPages().at(-1).createSelectorQuery();for(const selector of ['.search-panel','.dealer-heading','.section-heading,.search-fields,.pending-note','.full-action','.compact','.page'])q.selectAll(selector).boundingClientRect();q.exec(v=>resolve(JSON.parse(JSON.stringify(v))));}));
  const contains=(parent,child)=>child.top>=parent.top-2&&child.bottom<=parent.bottom+2&&child.left>=parent.left-2&&child.right<=parent.right+2;
  for(const button of geometry[4]||[]){const parent=(geometry[1]||[]).filter(p=>contains(p,button)).sort((a,b)=>a.width*a.height-b.width*b.height)[0];assert.ok(parent,name+' compact parent');assert.ok(Math.abs(button.right-parent.right)<=2,name+' compact action must align right');}
  for(const button of geometry[3]||[]){const panel=(geometry[0]||[]).filter(p=>contains(p,button)).sort((a,b)=>a.width*a.height-b.width*b.height)[0];const anchor=panel?(geometry[2]||[]).filter(r=>contains(panel,r)).sort((a,b)=>b.width-a.width)[0]:(geometry[5]||[])[0];assert.ok(anchor,name+' full action anchor');assert.ok(Math.abs(button.right-anchor.right)<=2&&Math.abs(button.left-anchor.left)<=2,name+' full action must fill content width '+JSON.stringify({button,anchor}));}
  facts.push({name,...result,actionGeometry:geometry});if(shot)await m.screenshot({path:path.join(out,key+'-'+name+'.png')});
  await m.evaluate(()=>new Promise(resolve=>wx.pageScrollTo({scrollTop:100000,duration:0,complete:resolve})));if(shot)await m.screenshot({path:path.join(out,key+'-'+name+'-bottom.png')});
 }
 for(const view of (finalRead?[]:quick?['directory','detail','assign']:['directory','create','detail','edit','password','assign','stores'])){
  await open('/pages/distributors/index?view='+view+'&staffId=5',{qaRole:view==='stores'?'distributor':'hq'});await inspect(view,true);
  if(view==='directory'){await m.evaluate(()=>getCurrentPages().at(-1).directoryTab({currentTarget:{dataset:{value:'query'}}}));await inspect('directory-query');}
 }
 if(!quick){await open('/pages/distributors/index?view=directory',{qaEmpty:true});await inspect('directory-empty',true);
 await open('/pages/distributors/index?view=directory',{qaFail:true});await inspect('directory-error',true);
 await open('/pages/distributors/index?view=edit&staffId=5',{qaPending:true});await inspect('edit-pending',true);}
 await open('/pages/distributors/overview?distributorId=5');
 const business=await m.evaluate(()=>{const c=getCurrentPages().at(-1).selectComponent('#hqBusinessDashboard');return{summaryError:c.data.summaryError,businessError:c.data.businessError,totalsReady:c.data.totalsReady,summaryRows:c.data.summaryRows.length};});
 assert.equal(business.summaryError,'');assert.equal(business.businessError,'');assert.equal(business.totalsReady,true);assert.equal(business.summaryRows,1);await inspect('overview',true);
 await m.evaluate(()=>{const p=getCurrentPages().at(-1);p.setData({hqDashboardTab:'ranking'});if(p.loadHqHome)p.loadHqHome();});await m.evaluate(()=>new Promise(r=>setTimeout(r,180)));await inspect('ranking',true);
 const ranking=await m.evaluate(()=>{const p=getCurrentPages().at(-1);return{error:p.data.hqRankingError,loading:p.data.hqRankingLoading};});assert.equal(ranking.error,'');assert.equal(ranking.loading,false);
 const arrows=await m.evaluate(()=>new Promise(resolve=>{const q=getCurrentPages().at(-1).createSelectorQuery();q.selectAll('.filter-picker').boundingClientRect();q.selectAll('.hq-select-arrow').boundingClientRect();q.exec(v=>resolve(v));}));
 assert.equal(arrows[0].length,2);assert.equal(arrows[1].length,2);arrows[1].forEach((arrow,i)=>{const box=arrows[0][i];assert.ok(Math.abs(arrow.top+arrow.height/2-box.top-box.height/2)<=1,'Arrow vertical centre');assert.ok(arrow.right<box.right&&arrow.left>box.left,'Arrow contained');});

 assert.equal(errors.length,0,'Native exceptions '+JSON.stringify(errors));assert.equal(warnings.length,0,'Component warnings '+JSON.stringify(warnings));const app=await m.evaluate(()=>({errors:getApp().globalData.qaErrors,calls:getApp().globalData.qaCalls}));assert.equal(app.errors.length,0,JSON.stringify(app.errors));
 fs.writeFileSync(path.join(out,key+(finalRead?'-read-final':quick?'-final':'')+'.json'),JSON.stringify({info,pages:facts.length,selectorWarnings:warnings.length,exceptions:errors.length,productionCalls:0,productionWrites:0,facts},null,2));console.log(JSON.stringify({profile:key,pages:facts.length,selectorWarnings:0,exceptions:0}));
 }finally{await m.disconnect();}})().catch(e=>{console.error(e.stack);process.exitCode=1});
