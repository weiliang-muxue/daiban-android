const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const http=require('node:http');
const readWorkbook=require('./xlsx-utils.cjs');
const root=path.join(__dirname,'../源码/webapp'), results=[];
const sample=(extra={})=>({id:'a',title:'处理网络故障',date:'2026-12-02',priority:'medium',done:false,category:'网络',vendor:'厂商甲',assignee:'张三',proposedAt:'2026-12-01T08:00',expectedAt:'2026-12-01',...extra});
const cohort=[sample({date:'2026-11-25',proposedAt:'2026-11-25T08:00'}),sample({id:'b',title:'门禁联调',done:true,category:'门禁',assignee:'李四',completedAt:'2026-12-01T15:00'}),sample({id:'c',title:'监控画面检查',vendor:'厂商乙',proposedAt:'2026-12-02T09:00',expectedAt:'2026-12-03'}),sample({id:'d',title:'其他事项',category:'',vendor:'',assignee:'',expectedAt:'',proposedAt:'2026-12-02T08:00'})];
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'};
const server=http.createServer(async(req,res)=>{
 const file=path.resolve(root,'.'+decodeURIComponent(req.url.split('?')[0]==='/'?'/index.html':req.url.split('?')[0]));
 if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
 try{res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'text/plain'}).end(await fs.readFile(file));}catch{res.writeHead(404).end();}
});
async function main(){
 await new Promise(r=>server.listen(Number(process.env.UI_PORT)||0,'127.0.0.1',r));
 const browser=await chromium.launch(process.env.PW_CHROMIUM_PATH?{executablePath:process.env.PW_CHROMIUM_PATH}:{channel:process.env.PW_CHANNEL||'chrome'});
 const base=`http://127.0.0.1:${server.address().port}`;
 async function check(name,fn,seed=[],width=393,ideaSeed=[]){
  if(process.env.UI_ONLY && !name.includes(process.env.UI_ONLY))return;
  const ctx=await browser.newContext({viewport:{width,height:852},timezoneId:'Asia/Shanghai',locale:'zh-CN',isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.clock.install({time:new Date('2026-12-02T10:00:00+08:00')});
  await p.addInitScript(({seed,ideaSeed})=>{if(localStorage.getItem('daily_tasks_v1')===null)localStorage.setItem('daily_tasks_v1',JSON.stringify(seed));if(localStorage.getItem('daily_ideas_v1')===null)localStorage.setItem('daily_ideas_v1',JSON.stringify(ideaSeed));},{seed,ideaSeed});
  try{await p.goto(base);await fn(p);assert.deepEqual(errors,[]);results.push({name,status:'PASS'});console.log('PASS',name);}
  catch(e){results.push({name,status:'FAIL',error:e.message});console.error('FAIL',name,e.stack);}
  finally{await ctx.close();}
 }
 const tasks=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('daily_tasks_v1')));
 const settings=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('daily_settings_v1')||'{}'));
 const choice=async(p,name)=>p.locator('[data-choice-value="'+await p.evaluate(n=>CSS.escape(n),name)+'"]');
 async function chooseCategory(p,name){await p.locator('#categoryFilter').click();if(name===null)await p.locator('[data-choice-all]').click();else await(await choice(p,name)).click();}
 const save=async p=>{await p.locator('#btnSave').click();await p.locator('#taskSheet').waitFor({state:'hidden'});};
 const openStats=async p=>{await p.locator('[data-nav=stats]').click();await p.locator('#statsAdvanced > summary').click();};
 const summary=(p,k)=>p.locator(`[data-summary=${k}] .num`).innerText();
 async function swipe(p,dx=-140,dy=0,touch=false){
  const card=p.locator('.task-card,.idea-card').first();await card.scrollIntoViewIfNeeded();const box=await card.boundingBox();
  const x=box.x+box.width-30,y=box.y+35;
  if(touch){
   const session=await p.context().newCDPSession(p);
   await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
   for(let i=1;i<=8;i++)await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*i/8,y:y+dy*i/8}]});
   await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await session.detach();
  }else{await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+dx,y+dy,{steps:8});await p.mouse.up();}
 }
 async function deleteBySwipe(p,touch=false){await swipe(p,-140,0,touch);await p.locator('.swipe-revealed .swipe-delete').click();}
 await check('首次启动空白，表单仅一个可填时间且去掉重复/子任务/进度条',async p=>{
  assert.match(await p.locator('#main').innerText(),/还没有任务/);await p.locator('#fab').click();
  assert.equal(await p.locator('#taskForm input[type=datetime-local]').count(),0);assert.equal(await p.locator('#fExpectedAt').getAttribute('type'),'date');assert.equal(await p.locator('#taskForm input[type=time],#taskForm input[type=range]').count(),0);
  assert.equal(await p.locator('#repeatChips,#subtaskList').count(),0);assert.equal(await p.locator('#fDone').getAttribute('type'),'checkbox');
 });
 await check('分类创建、任务业务字段、自动提出时间与重启持久化',async p=>{
  p.once('dialog',d=>d.accept('监控系统'));await p.locator('[data-act=new-category]').click();await p.locator('#fab').click();assert.equal(await p.locator('#fCategory').inputValue(),'监控系统');
  await p.locator('#fTitle').fill('摄像头离线');await p.locator('#fNote').fill('检查供电、网络连接和设备状态');await p.locator('#fVendor').fill('厂商甲');await p.locator('#fAssignee').fill('张三');await p.locator('#fExpectedAt').fill('2026-12-03');await save(p);
  const t=(await tasks(p))[0];assert.equal(t.proposedAt,'2026-12-02T10:00');assert.equal(t.vendor,'厂商甲');assert.equal(t.assignee,'张三');assert.equal(t.expectedAt,'2026-12-03');
  await p.reload();assert.match(await p.locator('.task-card').innerText(),/厂商甲/);await p.locator('#categoryFilter').click();assert.equal(await(await choice(p,'监控系统')).count(),1);await p.locator('#choiceClose').click();
  await p.locator('.task-title').click();assert.equal(await p.locator('#fNote').inputValue(),t.note);await p.locator('#fTitle').fill('摄像头离线排查');await save(p);assert.equal((await tasks(p))[0].proposedAt,t.proposedAt);
 });
 await check('点击整卡直接查看编辑，手动勾选一步完成且不打开编辑',async p=>{
  assert.equal(await p.locator('.task-edit').count(),0);await p.locator('.task-title').click();assert.equal(await p.locator('#fVendor').inputValue(),'厂商甲');await p.locator('#sheetClose').click();
  await p.locator('[data-toggle=a]').click();assert.equal(await p.locator('#taskSheet').isHidden(),true);assert.equal((await tasks(p))[0].done,true);assert.equal((await tasks(p))[0].completedAt,'2026-12-02T10:00');
  await p.locator('[data-toggle=a]').click();assert.equal((await tasks(p))[0].completedAt,'');
 },[sample()]);
 await check('表单手动勾选完成，旧重复任务不会再生成后继',async p=>{
  await p.locator('[data-view=day]').click();await p.locator('.task-title').click();await p.locator('#fDone').check();await save(p);assert.equal((await tasks(p)).length,1);assert.equal((await tasks(p))[0].done,true);assert.match(await p.locator('.ring-center').innerText(),/100%/);
 },[sample({repeat:'daily',subtasks:[{id:'s',title:'历史步骤',done:false}],progress:50})]);
 await check('左滑只显示确认删除按钮，点按钮删除并可撤销',async p=>{
  let dialogs=0;p.on('dialog',async d=>{dialogs++;await d.dismiss();});await swipe(p);assert.equal((await tasks(p)).length,1);assert.equal(await p.locator('#undoBar').isHidden(),true);await p.locator('.swipe-revealed .swipe-delete').click();assert.equal((await tasks(p)).length,0);assert.equal(dialogs,0);assert.equal(await p.locator('#undoBar').isVisible(),true);
  await p.locator('#undoDelete').click();const restored=(await tasks(p))[0];assert.equal(restored.expectedAt,'2026-12-01');assert.equal(restored.vendor,'厂商甲');assert.equal(await p.locator('.task-card').count(),1);
 },[sample()]);
 await check('真实触摸左滑需点确认，轻微横移或纵向滑动不会删除',async p=>{
  await swipe(p,-25);assert.equal((await tasks(p)).length,1);await p.clock.fastForward(600);
  await swipe(p,-5,-90,true);assert.equal((await tasks(p)).length,1);
  await swipe(p,-145,0,true);assert.equal((await tasks(p)).length,1);await p.locator('.swipe-revealed .swipe-delete').click();assert.equal((await tasks(p)).length,0);
 },[sample()]);
 await check('编辑页删除一步完成并可撤销，不显示 file:// 提示',async p=>{
  let count=0;p.on('dialog',async d=>{count++;await d.dismiss();});await p.locator('.task-title').click();await p.locator('#btnDelete').click();assert.equal((await tasks(p)).length,0);assert.equal(count,0);await p.locator('#undoDelete').click();assert.equal((await tasks(p)).length,1);
 },[sample()]);
 await check('分类筛选、优先级排序和已完成筛选',async p=>{
  await chooseCategory(p,'网络');assert.equal(await p.locator('.task-card').count(),2);assert.equal(await p.locator('.task-title').first().innerText(),'高优先');
  await p.locator('[data-filter=done]').click();assert.equal(await p.locator('.task-card').count(),1);
 },[sample({title:'高优先',priority:'high'}),sample({id:'b',title:'已完成',done:true}),sample({id:'c',category:'门禁'})]);
 await check('跨天默认汇总全部日期，日期范围含起止日且支持无截止时间',async p=>{
  await openStats(p);assert.equal(await summary(p,'total'),'4');assert.equal(await summary(p,'overdue'),'1');
  await p.locator('#statsFrom').fill('2026-12-01');await p.locator('#statsTo').fill('2026-12-02');assert.equal(await summary(p,'total'),'3');
  await p.locator('#statsBasis').selectOption('expectedAt');assert.equal(await summary(p,'total'),'2');
  await p.locator('#statsFrom').fill('2026-12-03');assert.match(await p.locator('[role=alert]').innerText(),/开始日期不能/);assert.equal((await tasks(p)).length,4);
 },cohort);
 await check('厂商/负责人交叉过滤与联合分组，点击分组查看明细',async p=>{
  await openStats(p);await p.locator('#statsGroup').selectOption('vendorAssignee');assert.equal(await p.locator('tbody tr').count(),4);
  await p.locator('#stats-vendor').selectOption('v:厂商甲');assert.equal(await summary(p,'total'),'2');
  await p.locator('#stats-assignee').selectOption('v:张三');assert.equal(await summary(p,'total'),'1');assert.equal(await p.locator('.stats-details .task-card').count(),1);
  await p.locator('[data-act=reset-stats]').click();await p.locator('#statsGroup').selectOption('vendor');await p.getByRole('button',{name:'厂商甲',exact:true}).click();assert.equal(await summary(p,'total'),'2');
 },cohort);
 await check('打开默认显示“全部”：跨日期按提出时间升序，状态默认不限，可与分类组合，重开仍是全部',async p=>{
  assert.deepEqual(await p.locator('#viewTabs .tab').allInnerTexts(),['全部','日','周','月']);
  assert.equal(await p.locator('[data-view=all]').getAttribute('aria-selected'),'true');assert.equal(await p.locator('[data-filter=all]').getAttribute('class'),'filter-chip active');
  assert.deepEqual(await p.locator('[data-filter]').allInnerTexts(),['不限','未完成','已完成']);assert.equal(await p.locator('[data-act=cross-day]').count(),0);
  const order=()=>p.locator('.all-list .task-card').evaluateAll(els=>els.map(e=>e.dataset.open));
  assert.deepEqual(await order(),['a','b','d','c'],'最早提出的在上，不按日期分组');assert.equal(await p.locator('.task-group-title').count(),0);
  assert.match(await p.locator('[data-open=a]').innerText(),/记录 2026-11-25/);
  await p.locator('[data-filter=done]').click();assert.deepEqual(await order(),['b']);
  await p.locator('[data-filter=pending]').click();assert.deepEqual(await order(),['a','d','c']);
  await chooseCategory(p,'网络');assert.deepEqual(await order(),['a','c']);assert.match(await p.locator('.all-heading').innerText(),/共 2 项 · 未完成 2 · 已完成 0/);
  await p.locator('[data-filter=done]').click();await chooseCategory(p,'门禁');assert.deepEqual(await order(),['b']);
  await p.locator('[data-view=week]').click();await p.reload();assert.equal(await p.locator('[data-view=all]').getAttribute('aria-selected'),'true','不记忆上次视图');assert.equal(await p.locator('.all-list .task-card').count(),4);
 },cohort);
 await check('全部视图新建任务记录日期默认今天，保存后仍留在全部并按提出时间排在最后',async p=>{
  await p.locator('[data-view=day]').click();await p.locator('.date-nav [data-act=next]').click();await p.locator('.date-nav [data-act=next]').click();
  await p.locator('[data-view=day]').click();await p.locator('#fab').click();assert.equal(await p.locator('#fRecordDate').inputValue(),'2026-12-04','日视图沿用所选日期');await p.locator('#sheetClose').click();
  await p.locator('[data-view=all]').click();await p.locator('#fab').click();assert.equal(await p.locator('#fRecordDate').inputValue(),'2026-12-02');
  await p.locator('#fTitle').fill('全部视图新建');await save(p);
  assert.equal(await p.locator('[data-view=all]').getAttribute('aria-selected'),'true');assert.equal(await p.locator('.all-list .task-card').last().locator('.task-title').innerText(),'全部视图新建');
  assert.equal((await tasks(p)).find(t=>t.title==='全部视图新建').date,'2026-12-02');
 },[sample()]);
 await check('同一分钟提出的任务：全部列表、统计明细与 Excel 顺序一致（创建时间 → id）',async p=>{
  const want=['甲 先建','乙 后建','丙 无创建时间 id=k1','丁 无创建时间 id=k2'];
  assert.deepEqual(await p.locator('.all-list .task-title').allInnerTexts(),want);
  const pending=p.waitForEvent('download');await p.locator('[data-act=export-current]').click();const xml=readWorkbook(await fs.readFile(await(await pending).path()))['xl/worksheets/sheet1.xml'];
  const pos=want.map(t=>xml.indexOf(t));assert.ok(pos.every(x=>x>0),'Excel 含全部 4 条');assert.deepEqual(pos.slice().sort((a,b)=>a-b),pos,'Excel 顺序与列表一致');
  await openStats(p);await p.locator('#statsPreset').selectOption('').catch(()=>{});
  const stats=await p.locator('.stats-details .task-title').allInnerTexts();if(stats.length)assert.deepEqual(stats.filter(t=>want.includes(t)),want.filter(t=>stats.includes(t)));
 },[sample({id:'z9',title:'乙 后建',proposedAt:'2026-12-01T08:00',createdAt:2000}),sample({id:'k2',title:'丁 无创建时间 id=k2',proposedAt:'2026-12-01T08:00',createdAt:9000}),sample({id:'a1',title:'甲 先建',proposedAt:'2026-12-01T08:00',createdAt:1000}),sample({id:'k1',title:'丙 无创建时间 id=k1',proposedAt:'2026-12-01T08:00',createdAt:9000})]);
 await check('横屏宽屏：FAB 移出内容列，不遮挡分类“＋ 新建”，点击分类按钮打开分类输入',async p=>{
  await p.setViewportSize({width:900,height:400});
  const fab=await p.locator('#fab').boundingBox(),cat=await p.locator('[data-act=new-category]').boundingBox(),shell=await p.locator('#appShell').boundingBox();
  const hit=!(fab.x+fab.width<=cat.x||cat.x+cat.width<=fab.x||fab.y+fab.height<=cat.y||cat.y+cat.height<=fab.y);assert.equal(hit,false,'FAB 与分类新建不相交');
  assert.ok(fab.x>=shell.x+shell.width,'FAB 在内容列右侧');assert.ok(fab.x+fab.width<=900,'FAB 在屏内');
  const gutter=await p.evaluate(()=>{const h=document.documentElement,o=h.getAttribute('data-theme'),r=[];for(const t of ['light','dark']){h.setAttribute('data-theme',t);r.push(getComputedStyle(document.body).backgroundColor);}h.setAttribute('data-theme',o);return r;});
  assert.deepEqual(gutter,['rgb(238, 240, 244)','rgb(15, 17, 22)'],'宽屏两侧留白随深浅色变化');
  let msg='';p.once('dialog',async d=>{msg=d.message();await d.dismiss();});await p.mouse.click(cat.x+cat.width/2,cat.y+cat.height/2);
  assert.match(msg,/新建分类/);assert.equal(await p.locator('#taskSheet').isVisible(),false);
  await p.locator('#fab').click();assert.equal(await p.locator('#taskSheet').isVisible(),true);await p.locator('#sheetClose').click();
  await p.setViewportSize({width:393,height:852});const f2=await p.locator('#fab').boundingBox(),s2=await p.locator('#appShell').boundingBox();
  assert.ok(f2.x+f2.width<=s2.x+s2.width&&f2.x>=s2.x,'竖屏 FAB 仍在列内');
 },[sample()]);
 await check('横屏弹出键盘（可见高 130）：表单进入紧凑模式，保存按钮完整可点，输入框不被遮挡',async p=>{
  await p.locator('.task-card').first().click();await p.setViewportSize({width:915,height:130});await p.locator('#fTitle').focus();await p.waitForTimeout(250);
  assert.equal(await p.evaluate(()=>document.documentElement.classList.contains('compact-sheet')),true);
  const r=await p.evaluate(()=>{const b=s=>document.querySelector(s).getBoundingClientRect(),sv=b('#btnSave'),del=b('#btnDelete'),idea=b('#btnTaskIdea'),cl=b('#sheetClose'),body=b('#taskSheet .sheet-body'),f=b('#fTitle');
   return {top:sv.top,bottom:sv.bottom,hit:document.elementFromPoint(sv.left+sv.width/2,sv.top+sv.height/2)===document.querySelector('#btnSave'),ideaRight:idea.right,delLeft:del.left,svRight:sv.right,clLeft:cl.left,body:[body.top,body.bottom],f:[f.top,f.bottom]};});
  assert.ok(r.top>=0&&r.bottom<=130,'保存按钮在可见区内 '+r.top+'-'+r.bottom);assert.equal(r.hit,true,'保存按钮未被遮挡');
  assert.ok(r.ideaRight<=r.delLeft&&r.svRight<=r.clLeft,'标题行按钮不重叠');
  assert.ok(r.f[0]>=r.body[0]&&r.f[1]<=r.body[1],'输入框在表单可见区内');
  await p.locator('#fTitle').fill('横屏改名');await p.locator('#btnSave').click();await p.locator('#taskSheet').waitFor({state:'hidden'});
  assert.equal((await tasks(p))[0].title,'横屏改名');
  await p.setViewportSize({width:393,height:852});await p.waitForTimeout(100);assert.equal(await p.evaluate(()=>document.documentElement.classList.contains('compact-sheet')),false);
 },[sample()]);
 await check('全部视图分批显示 100 条，导出为当前状态与分类下的全部日期任务',async p=>{
  assert.equal(await p.locator('.all-list .task-card').count(),100);await p.locator('[data-act=more-all]').click();assert.equal(await p.locator('.all-list .task-card').count(),150);assert.equal(await p.locator('[data-act=more-all]').count(),0);
  await p.locator('[data-filter=pending]').click();assert.equal(await p.locator('.all-list .task-card').count(),75);
  const pending=p.waitForEvent('download');await p.locator('[data-act=export-current]').click();const d=await pending;assert.match(d.suggestedFilename(),/^当前列表任务表格/);
  const xml=readWorkbook(await fs.readFile(await d.path()))['xl/worksheets/sheet1.xml'];assert.match(xml,/共 75 条/);assert.match(xml,/批量 0/);assert.match(xml,/批量 148/);assert.doesNotMatch(xml,/批量 1</);
 },Array.from({length:150},(_,i)=>sample({id:'n'+i,title:'批量 '+i,done:i%2===1,date:i<50?'2026-10-01':'2026-12-02',proposedAt:'2026-11-'+String(1+Math.floor(i/10)).padStart(2,'0')+'T'+String(i%10+8).padStart(2,'0')+':00'})));
 await check('全部视图“未完成”包含往日任务（替代原跨天待办），逾期与提出时长显示准确',async p=>{
  await p.locator('[data-filter=pending]').click();assert.equal(await p.locator('.all-list .task-card').count(),3);assert.equal(await p.locator('#statsAdvanced').count(),0);
  const card=p.locator('[data-open=a]');assert.match(await card.innerText(),/已提出 7天2小时/);assert.match(await card.innerText(),/逾期 10小时/);
  await openStats(p);await p.locator('#statsStatus').selectOption('overdue');assert.equal(await summary(p,'total'),'1');
 },cohort);
 await check('搜索厂商或负责人直接打开查看编辑',async p=>{
  await p.locator('#btnSearch').click();await p.locator('#searchInput').fill('张三');await p.locator('[data-search-id]').click();assert.equal(await p.locator('#fAssignee').inputValue(),'张三');assert.equal(await p.locator('#taskSheet').isVisible(),true);
 },[sample()]);
 await check('v3备份往返保留业务字段与分类，异常时间拒绝导入',async p=>{
  await p.locator('[data-nav=settings]').click();await p.locator('#importMode').selectOption('replace');const pending=p.waitForEvent('download');await p.locator('[data-act=export]').click();const json=await fs.readFile(await(await pending).path(),'utf8');assert.equal(JSON.parse(json).version,3);
  p.once('dialog',d=>d.accept());await p.locator('[data-act=clear]').click();assert.equal((await tasks(p)).length,0);
  p.once('dialog',d=>d.accept());await p.locator('#importFile').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(json)});await p.waitForFunction(()=>JSON.parse(localStorage.getItem('daily_tasks_v1')).length===1);assert.equal((await tasks(p))[0].vendor,'厂商甲');
  let message='';p.once('dialog',async d=>{message=d.message();await d.accept();});await p.evaluate(json=>window.receiveBackup(json),JSON.stringify({version:3,tasks:[sample({expectedAt:'2026-02-30T10:00'})]}));assert.match(message,/导入失败/);assert.equal((await tasks(p)).length,1);
 },[sample()]);
 await check('存储失败不假装完成或删除任务',async p=>{
  await p.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError');};});let dialogs=0;p.on('dialog',async d=>{assert.match(d.message(),/保存失败/);dialogs++;await d.accept();});
  await p.locator('[data-toggle=a]').click();assert.equal((await tasks(p))[0].done,false);await deleteBySwipe(p);assert.equal((await tasks(p)).length,1);assert.equal(await p.locator('#undoBar').isHidden(),true);assert.equal(dialogs,2);
 },[sample()]);
 await check('设置显示安装包版本并保留备份提醒，日周月与深色及小屏布局正常',async p=>{
  await p.locator('[data-view=week]').click();assert.equal(await p.locator('.day-cell').count(),7);await p.locator('[data-view=month]').click();assert.equal(await p.locator('.month-day').count(),42);
  await p.evaluate(()=>{window.AndroidBackup={getVersionName:()=> '9.8.7'};});await p.locator('[data-nav=settings]').click();const about=await p.locator('.about-card').innerText();assert.match(about,/卸载会删除本地数据，请定期导出备份。/);assert.equal(await p.locator('.app-version').innerText(),'版本 v9.8.7');assert.doesNotMatch(about,/离线使用|时间仅用于/);
  await p.locator('[data-val=dark]').click();await openStats(p);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.locator('[data-nav=tasks]').click();await p.locator('[data-view=day]').click();await p.locator('#fab').click();assert.ok(await p.evaluate(()=>document.getElementById('taskSheet').scrollWidth<=innerWidth));
 },cohort,320);
 await check('跨年日期筛选与厂商负责人合并统计准确',async p=>{
  await openStats(p);await p.locator('#statsFrom').fill('2026-12-28');await p.locator('#statsTo').fill('2027-01-05');
  await p.locator('#statsGroup').selectOption('vendorAssignee');assert.equal(await summary(p,'total'),'2');assert.equal(await summary(p,'done'),'1');assert.equal(await p.locator('tbody tr').count(),1);
  await p.locator('#stats-vendor').selectOption('v:厂商甲');await p.locator('#stats-assignee').selectOption('v:张三');assert.equal(await summary(p,'total'),'2');
  await p.locator('[data-range=year]').click();assert.equal(await p.locator('#statsFrom').inputValue(),'2026-01-01');assert.equal(await p.locator('#statsTo').inputValue(),'2026-12-31');assert.equal(await summary(p,'total'),'1');
 },[sample({id:'lastYear',proposedAt:'2026-12-28T00:00'}),sample({id:'nextYear',proposedAt:'2027-01-05T23:59',done:true}),sample({id:'outside',proposedAt:'2027-01-06T00:00'})]);
 await check('跨周跨月快捷范围支持完整周期',async p=>{
  await openStats(p);await p.locator('[data-range=week]').click();assert.equal(await p.locator('#statsFrom').inputValue(),'2026-11-30');assert.equal(await p.locator('#statsTo').inputValue(),'2026-12-06');assert.equal(await summary(p,'total'),'3');
  await p.locator('[data-range=month]').click();assert.equal(await p.locator('#statsFrom').inputValue(),'2026-12-01');assert.equal(await p.locator('#statsTo').inputValue(),'2026-12-31');assert.equal(await summary(p,'total'),'3');
 },cohort);
 await check('保存按钮始终可见，弹层没有虚假拖动手柄',async p=>{
  await p.emulateMedia({reducedMotion:'reduce'});await p.locator('#fab').click();await p.locator('#fNote').fill('长描述'.repeat(500));
  assert.equal(await p.locator('.sheet-handle').count(),0);const saveBox=await p.locator('#btnSave').boundingBox();assert.ok(saveBox.y>=0&&saveBox.y+saveBox.height<=852);
  assert.ok(await p.locator('#btnSave').evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}));
  await p.locator('#taskForm').evaluate(el=>{el.scrollTop=el.scrollHeight;});const lower=await p.locator('#btnSave').boundingBox();assert.ok(lower.y+lower.height<=852);
 });
 await check('切换日期、视图及回到今天清除筛选残留，月历显示完成数量',async p=>{
  await p.locator('[data-view=day]').click();await p.locator('[data-filter=done]').click();await p.locator('.date-nav [data-act=next]').click();assert.equal(await p.locator('[data-filter=all]').getAttribute('class'),'filter-chip active');
  await p.locator('[data-filter=done]').click();await p.locator('#btnToday').click();assert.equal(await p.locator('.task-card').count(),1);
  await p.locator('[data-filter=done]').click();await p.locator('[data-view=month]').click();assert.equal(await p.locator('.month-count').filter({hasText:'0/1'}).count(),1);
  await p.locator('[data-pick="2026-12-02"]').click();assert.equal(await p.locator('.task-card').count(),1);assert.equal(await p.locator('.date-picker-cue').innerText(),'▦ 选择日期');
 },[sample()]);
 await check('默认合并备份保留现有同标识任务并追加不同任务',async p=>{
  await p.locator('[data-nav=settings]').click();assert.equal(await p.locator('#importMode').inputValue(),'merge');let dialogs=0;p.on('dialog',async d=>{dialogs++;await d.dismiss();});
  await p.evaluate(json=>window.receiveBackup(json),JSON.stringify({version:3,tasks:[sample({title:'不应覆盖'}),sample({id:'new',title:'补充任务'})],settings:{theme:'dark',categories:['新模块']}}));
  const list=await tasks(p);assert.equal(list.length,2);assert.equal(list[0].title,'处理网络故障');assert.equal(dialogs,0);assert.equal(await p.locator('html').getAttribute('data-theme'),'light');
  assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('daily_settings_v1')).categories.includes('新模块')),true);
 },[sample()]);
 await check('一键导出全部待办 Excel，保留跨日期任务且不包含已完成项',async p=>{
  await p.locator('[data-nav=settings]').click();const pending=p.waitForEvent('download');await p.locator('[data-act=export-pending]').click();const download=await pending;assert.match(download.suggestedFilename(),/^待办任务表格-\d+\.xlsx$/);
  const file=await fs.readFile(await download.path());const s=readWorkbook(file)['xl/worksheets/sheet1.xml'];assert.match(s,/共 3 条/);assert.match(s,/处理网络故障/);assert.match(s,/监控画面检查/);assert.doesNotMatch(s,/门禁联调/);assert.match(s,/autoFilter ref="A5:N8"/);
  await fs.mkdir(path.join(__dirname,'../.local'),{recursive:true});await fs.writeFile(path.join(__dirname,'../.local/ui-pending.xlsx'),file);
 },cohort);
 await check('按日期厂商负责人筛选导出，与统计数量和当前分组一致',async p=>{
  await openStats(p);await p.locator('#statsFrom').fill('2026-12-01');await p.locator('#statsTo').fill('2026-12-02');await p.locator('#stats-vendor').selectOption('v:厂商甲');await p.locator('#stats-assignee').selectOption('v:李四');await p.locator('#statsGroup').selectOption('assignee');assert.equal(await summary(p,'total'),'1');
  const pending=p.waitForEvent('download');await p.locator('[data-act=export-filtered]').click();const file=readWorkbook(await fs.readFile(await(await pending).path()));assert.match(file['xl/worksheets/sheet1.xml'],/共 1 条/);assert.match(file['xl/worksheets/sheet1.xml'],/门禁联调/);assert.doesNotMatch(file['xl/worksheets/sheet1.xml'],/处理网络故障/);assert.match(file['xl/worksheets/sheet2.xml'],/负责人/);assert.match(file['xl/worksheets/sheet2.xml'],/李四/);
  await p.locator('#statsFrom').fill('2027-01-01');assert.equal(await p.locator('[data-act=export-filtered]').isDisabled(),true);
 },cohort);
 await check('安卓表格桥接传递合法 XLSX，不改动原任务',async p=>{
  const before=await tasks(p);await p.evaluate(()=>{window.AndroidBackup={exportSpreadsheet:(filename,encoded)=>window.capturedSheet={filename,encoded}};});await p.locator('[data-nav=settings]').click();await p.locator('[data-act=export-pending]').click();const captured=await p.evaluate(()=>window.capturedSheet);assert.match(captured.filename,/\.xlsx$/);assert.match(readWorkbook(Buffer.from(captured.encoded,'base64'))['xl/worksheets/sheet1.xml'],/共 3 条/);assert.deepEqual(await tasks(p),before);
 },cohort);
 const ideaSample={id:'i1',content:'可以先分析网络日志\n再考虑自动巡检',taskId:'a',taskTitle:'处理网络故障',createdAt:'2026-12-01T09:00',updatedAt:'2026-12-01T09:00'};
 const ideas=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('daily_ideas_v1')));
 await check('独立随想新增编辑重启保留，没有完成或截止字段且不增加任务数',async p=>{
  await p.locator('[data-nav=ideas]').click();await p.locator('#fab').click();assert.equal(await p.locator('#ideaForm input[type=checkbox],#ideaForm input[type=datetime-local]').count(),0);
  await p.locator('#iContent').fill('想到一个新方案\n先记录，后面再研究');await p.locator('#saveIdea').click();assert.equal((await tasks(p)).length,0);assert.equal((await ideas(p)).length,1);assert.equal((await ideas(p))[0].taskId,'');
  await p.locator('.idea-content').click();await p.locator('#iContent').fill('补充后的思路');await p.locator('#saveIdea').click();await p.reload();await p.locator('[data-nav=ideas]').click();assert.match(await p.locator('.idea-card').innerText(),/补充后的思路/);await openStats(p);assert.equal(await summary(p,'total'),'0');
 });
 await check('任务内记随想自动关联，保存返回原任务且不丢失未保存的任务编辑',async p=>{
  await p.locator('.task-title').click();await p.locator('#fTitle').fill('还未保存的任务标题');await p.locator('#btnTaskIdea').click();assert.equal(await p.locator('#iTask').inputValue(),'a');await p.locator('#iContent').fill('任务衍生的思路');await p.locator('#saveIdea').click();assert.equal(await p.locator('#taskSheet').isVisible(),true);assert.equal(await p.locator('#fTitle').inputValue(),'还未保存的任务标题');assert.match(await p.locator('#linkedIdeas').innerText(),/任务衍生的思路/);
  assert.equal((await ideas(p))[0].taskTitle,'处理网络故障');assert.equal((await tasks(p))[0].title,'处理网络故障');await p.locator('[data-linked-idea]').click();await p.locator('#viewIdeaTask').click();assert.equal(await p.locator('#fTitle').inputValue(),'还未保存的任务标题');p.once('dialog',d=>d.accept());await p.locator('#sheetClose').click();assert.equal(await p.locator('#taskSheet').isHidden(),true);
  await openStats(p);assert.equal(await summary(p,'total'),'1');assert.equal(await summary(p,'done'),'0');
 },[sample()]);
 await check('删除任务保留随想和原任务名称，任务撤销后重新关联',async p=>{
  await deleteBySwipe(p);assert.equal((await tasks(p)).length,0);assert.equal((await ideas(p)).length,1);await p.locator('[data-nav=ideas]').click();assert.match(await p.locator('.idea-related').innerText(),/处理网络故障（已删除）/);
  await p.locator('#undoDelete').click();assert.equal((await tasks(p)).length,1);assert.doesNotMatch(await p.locator('.idea-related').innerText(),/已删除/);
 },[sample()],393,[ideaSample]);
 await check('随想左滑删除可撤销，内容安全显示且支持搜索关联任务',async p=>{
  await p.locator('[data-nav=ideas]').click();assert.equal(await p.locator('.idea-card img').count(),0);assert.ok(await p.locator('#ideaSearch').evaluate(el=>el.getBoundingClientRect().width>=innerWidth-60));await p.locator('#ideaSearch').fill('网络故障');assert.equal(await p.locator('.idea-card').count(),1);await p.locator('#ideaSearch').fill('无匹配关键词');assert.equal(await p.locator('.idea-card').count(),0);await p.locator('#ideaSearch').fill('');
  await deleteBySwipe(p,true);assert.equal((await ideas(p)).length,0);await p.locator('#undoDelete').click();assert.equal((await ideas(p)).length,1);assert.equal((await tasks(p)).length,1);
 },[sample()],320,[{...ideaSample,content:'<img src=x onerror=alert(1)>\n一个想法'}]);
 await check('随想随 JSON 备份往返，旧任务备份覆盖不会清除随想',async p=>{
  await p.locator('[data-nav=settings]').click();const pending=p.waitForEvent('download');await p.locator('[data-act=export]').click();const data=JSON.parse(await fs.readFile(await(await pending).path(),'utf8'));assert.equal(data.ideas[0].content,ideaSample.content);
  await p.locator('#importMode').selectOption('replace');p.on('dialog',d=>d.accept());await p.evaluate(json=>window.receiveBackup(json),JSON.stringify({version:2,tasks:[sample({id:'old'})]}));assert.equal((await ideas(p)).length,1);
  await p.evaluate(json=>window.receiveBackup(json),JSON.stringify({...data,ideas:[{...ideaSample,content:'从备份恢复的想法'}]}));assert.equal((await ideas(p))[0].content,'从备份恢复的想法');assert.equal((await tasks(p))[0].id,'a');
 },[sample()],393,[ideaSample]);
 await check('随想保存失败不假装成功，导入随想失败时回滚任务和设置',async p=>{
  await p.locator('[data-nav=ideas]').click();await p.locator('.idea-content').click();await p.locator('#iContent').fill('不能写入的修改');await p.evaluate(()=>{window.originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='daily_ideas_v1')throw new DOMException('full','QuotaExceededError');return window.originalSetItem.call(this,k,v);};});p.on('dialog',d=>d.accept());await p.locator('#saveIdea').click();assert.equal(await p.locator('#ideaSheet').isVisible(),true);assert.equal((await ideas(p))[0].content,ideaSample.content);await p.locator('#ideaClose').click();
  await p.locator('[data-nav=settings]').click();await p.evaluate(json=>window.receiveBackup(json),JSON.stringify({version:3,tasks:[sample({id:'other'})],ideas:[{...ideaSample,id:'newIdea'}],settings:{theme:'dark'}}));assert.equal((await tasks(p)).length,1);assert.equal((await tasks(p))[0].id,'a');assert.equal((await ideas(p)).length,1);
 },[sample()],393,[ideaSample]);
 await check('记录日期可在表单直接选择未来或补录过去，提出时间保持原值',async p=>{
  await p.locator('#fab').click();assert.equal(await p.locator('#fRecordDate').inputValue(),'2026-12-02');await p.locator('#fTitle').fill('未来安排');await p.locator('#fRecordDate').fill('2026-12-10');await save(p);assert.equal((await tasks(p))[0].date,'2026-12-10');const proposed=(await tasks(p))[0].proposedAt;
  await p.locator('.task-title').click();await p.locator('#fRecordDate').fill('2026-11-30');await save(p);assert.equal((await tasks(p))[0].date,'2026-11-30');assert.equal((await tasks(p))[0].proposedAt,proposed);
 });
 await check('统计首屏显示指标，高级筛选默认折叠且调整条件不意外收起',async p=>{
  await p.locator('[data-nav=stats]').click();assert.equal(await p.locator('#statsAdvanced').getAttribute('open'),null);assert.ok(await p.locator('[data-summary=total]').evaluate(el=>el.getBoundingClientRect().bottom<innerHeight-60));
  await p.locator('[data-range=month]').click();assert.equal(await summary(p,'total'),'3');await p.locator('#statsAdvanced > summary').click();await p.locator('#stats-vendor').selectOption('v:厂商甲');assert.equal(await p.locator('#statsAdvanced').getAttribute('open'),'');assert.equal(await summary(p,'total'),'1');
 },cohort);
 await check('当前列表导出精确应用记录日期、分类和完成筛选',async p=>{
  await p.locator('[data-view=day]').click();await chooseCategory(p,'网络');await p.locator('[data-filter=pending]').click();assert.equal(await p.locator('.task-card').count(),1);
  const pending=p.waitForEvent('download');await p.locator('[data-act=export-current]').click();const d=await pending;assert.match(d.suggestedFilename(),/^当前列表任务表格/);const xml=readWorkbook(await fs.readFile(await d.path()))['xl/worksheets/sheet1.xml'];assert.match(xml,/共 1 条/);assert.match(xml,/当前待办/);assert.doesNotMatch(xml,/昨天任务|已经完成|其他模块/);
 },[sample({title:'当前待办'}),sample({id:'b',title:'已经完成',done:true}),sample({id:'c',title:'昨天任务',date:'2026-12-01'}),sample({id:'d',title:'其他模块',category:'门禁'})]);
 await check('卡片精简描述并提供44像素勾选区，随想关联标签直接打开任务',async p=>{
  assert.equal(await p.locator('.task-note,.task-timing').count(),0);const box=await p.locator('.task-check').boundingBox();assert.ok(box.width>=44&&box.height>=44);await p.locator('.task-title').click();assert.equal(await p.locator('#fNote').inputValue(),'详细内容在详情中');await p.locator('#sheetClose').click();
  await p.locator('[data-nav=ideas]').click();await p.locator('[data-idea-task=a]').click();assert.equal(await p.locator('#taskSheet').isVisible(),true);assert.equal(await p.locator('#ideaSheet').isHidden(),true);
 },[sample({note:'详细内容在详情中'})],393,[ideaSample]);
 await check('撤销提示3秒内可恢复，满3秒自动消失',async p=>{
  await deleteBySwipe(p);assert.equal(await p.locator('#undoCountdown').innerText(),'3秒');await p.clock.fastForward(2000);assert.equal(await p.locator('#undoBar').isVisible(),true);assert.equal(await p.locator('#undoCountdown').innerText(),'1秒');await p.locator('#undoDelete').click();assert.equal((await tasks(p)).length,1);await deleteBySwipe(p);await p.clock.fastForward(3000);assert.equal(await p.locator('#undoBar').isHidden(),true);assert.equal((await tasks(p)).length,0);
 },[sample()]);
 await check('分类与状态明确区分，空分类任务仍在全部中',async p=>{
  assert.equal(await p.locator('#categoryFilter > span').first().innerText(),'全部');assert.equal(await p.locator('[data-filter=all]').innerText(),'不限');assert.doesNotMatch(await p.locator('#main').innerText(),/未分类|全部分类|分类\s*\/\s*模块/);
  assert.equal(await p.locator('.task-card').count(),2);await chooseCategory(p,'网络');assert.equal(await p.locator('.task-card').count(),1);await chooseCategory(p,null);assert.equal(await p.locator('.task-card').count(),2);
  await p.locator('#categoryFilter').click();assert.equal(await p.locator('[data-choice-value=""]').count(),0);await p.locator('#choiceClose').click();
 },[sample(),sample({id:'blank',category:''})]);
 await check('已有分类厂商负责人通过搜索选择，不出现平铺标签或原生悬浮框',async p=>{
  await p.locator('.task-title').click();assert.equal(await p.locator('datalist,input[list]').count(),0);
  for(const [field,key,name] of [['fCategory','category','网络'],['fVendor','vendor','厂商甲'],['fAssignee','assignee','张三']]){
   await p.locator('#'+field).fill('');assert.equal(await p.locator('#'+key+'Options button').count(),1);await p.locator('[data-choose='+key+']').click();assert.equal(await p.locator('#choiceSheet').getAttribute('data-mode'),key);
   await p.locator('#choiceSearch').fill(name);await(await choice(p,name)).click();assert.equal(await p.locator('#'+field).inputValue(),name);assert.equal(await p.locator('#taskSheet').isVisible(),true);
  }
  await save(p);assert.equal((await tasks(p))[0].vendor,'厂商甲');
 },[sample()]);
 await check('键盘缩小视口后当前输入框和保存栏可见，长内容不撑破表单',async p=>{
  await p.locator('.task-title').click();
  await p.locator('#taskSheet').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  for(const height of [410,340,852]){
   await p.setViewportSize({width:393,height});
   for(const id of ['fTitle','fNote','fCategory','fVendor','fAssignee']){
    const input=p.locator('#'+id);await input.focus();await p.clock.runFor(250);
    const b=await input.boundingBox(),form=await p.locator('#taskForm').boundingBox(),saveBox=await p.locator('#btnSave').boundingBox();
    assert.ok(b.y>=form.y-2&&b.y+b.height<=form.y+form.height+2,id+' must stay inside scroll area');assert.ok(saveBox.y+saveBox.height<=height,'save visible above keyboard '+JSON.stringify({id,height,saveBox,viewport:await p.evaluate(()=>({innerHeight,h:visualViewport.height,y:visualViewport.offsetTop,scrollY}))}));
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   }
  }
  await p.locator('#fVendor').fill('超长厂商名称'.repeat(8));await p.locator('#fAssignee').fill('负责人'.repeat(12));await save(p);assert.equal((await tasks(p))[0].vendor.length,48);
 },[sample()]);
 await check('撤销条可立即关闭，关闭后和返回前台都不会残留',async p=>{
  await deleteBySwipe(p);assert.match(await p.locator('#undoCountdown').innerText(),/秒/);await p.locator('#undoDismiss').click();assert.equal(await p.locator('#undoBar').isHidden(),true);
  await p.clock.fastForward(12000);await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));assert.equal(await p.locator('#undoBar').isHidden(),true);assert.equal((await tasks(p)).length,0);
 },[sample()]);
 await check('左滑露出按钮后轻点卡片收回，取消手势和边缘手势不删除',async p=>{
  await swipe(p);await p.clock.fastForward(400);await p.locator('.task-title').click();assert.equal(await p.locator('.swipe-revealed').count(),0);assert.equal(await p.locator('#taskSheet').isHidden(),true);
  const c=p.locator('.task-card');await c.dispatchEvent('pointerdown',{pointerId:9,button:0,clientX:385,clientY:450});await c.dispatchEvent('pointermove',{pointerId:9,clientX:200,clientY:450});await c.dispatchEvent('pointerup',{pointerId:9});assert.equal(await p.locator('.swipe-revealed').count(),0);assert.equal((await tasks(p)).length,1);
  await c.dispatchEvent('pointerdown',{pointerId:10,button:0,clientX:250,clientY:450});await c.dispatchEvent('pointercancel',{pointerId:10});assert.equal((await tasks(p)).length,1);
 },[sample()]);
 await check('旧版期望时分迁移为日期，日期选择与重启保留',async p=>{
  await p.locator('.task-title').click();assert.equal(await p.locator('#fExpectedAt').inputValue(),'2026-12-02');assert.equal(await p.locator('#fExpectedAt').getAttribute('type'),'date');
  await p.locator('#fExpectedAt').fill('2027-01-01');await save(p);await p.reload();assert.equal((await tasks(p))[0].expectedAt,'2027-01-01');await p.locator('.task-title').click();assert.equal(await p.locator('#fExpectedAt').inputValue(),'2027-01-01');
 },[sample({expectedAt:'2026-12-02T01:36'})]);
 await check('窄屏长字段上下排列，相关随想与全部可见标签没有交叠',async p=>{
  await p.locator('.task-title').click();await p.locator('#taskSheet').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  await p.locator('#fTitle').fill('长标题'.repeat(20));await p.locator('#fNote').fill('详细任务描述'.repeat(20));await p.locator('#fCategory').fill('长分类'.repeat(10));await p.locator('#fVendor').fill('长厂商'.repeat(20));await p.locator('#fAssignee').fill('负责人'.repeat(20));
  for(const width of [393,320]){
   await p.setViewportSize({width,height:852});await p.clock.runFor(200);
   const result=await p.evaluate(()=>{
    const vendor=document.getElementById('fVendor').getBoundingClientRect(),owner=document.getElementById('fAssignee').getBoundingClientRect();
    const labels=[...document.querySelectorAll('#taskForm .field-label')].filter(e=>e.getClientRects().length).map(e=>({text:e.textContent,rect:e.getBoundingClientRect()}));const overlaps=[];
    for(let a=0;a<labels.length;a++)for(let b=a+1;b<labels.length;b++){const x=labels[a].rect,y=labels[b].rect;if(Math.min(x.right,y.right)-Math.max(x.left,y.left)>.5&&Math.min(x.bottom,y.bottom)-Math.max(x.top,y.top)>.5)overlaps.push([labels[a].text,labels[b].text]);}
    return {overlaps,stacked:owner.top>vendor.bottom,overflow:document.documentElement.scrollWidth>innerWidth};
   });assert.deepEqual(result,{overlaps:[],stacked:true,overflow:false});
  }
 },[sample()],393,[ideaSample]);
 await check('大量分类仅显示单个入口，列表分页且搜索覆盖未加载分类',async p=>{
  assert.equal(await p.locator('#categoryFilter').count(),1);assert.equal(await p.locator('[data-category]').count(),0);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.locator('#categoryFilter').click();assert.equal(await p.locator('[data-choice-value]').count(),50);assert.equal(await p.locator('#choiceMore').isVisible(),true);
  await p.locator('#choiceMore').click();assert.equal(await p.locator('[data-choice-value]').count(),100);await p.locator('#choiceSearch').fill('分类120');assert.equal(await p.locator('[data-choice-value]').count(),1);
  await(await choice(p,'分类120')).click();assert.equal(await p.locator('.task-card').count(),1);assert.equal(await p.locator('#categoryFilter > span').first().innerText(),'分类120');
  await p.locator('#categoryFilter').click();await p.locator('#choiceSearch').fill('找不到的分类');assert.equal(await p.locator('[data-choice-value]').count(),0);await p.locator('#choiceClose').click();assert.equal(await p.locator('#categoryFilter > span').first().innerText(),'分类120');
 },Array.from({length:120},(_,i)=>sample({id:'many'+i,category:'分类'+String(i+1).padStart(3,'0')})),320);
 await check('大量厂商与负责人搜索选择，分类始终单值且关闭选择不丢任务草稿',async p=>{
  await p.locator('.task-title').first().click();await p.locator('#fTitle').fill('未保存草稿');
  for(const [field,key,query] of [['fCategory','category','分类120'],['fVendor','vendor','厂商120'],['fAssignee','assignee','负责人120']]){
   assert.equal(await p.locator('#'+key+'Options button').count(),1);await p.locator('[data-choose='+key+']').click();assert.ok(await p.locator('[data-choice-value]').count()<=51);await p.locator('#choiceSearch').fill(query);
   await(await choice(p,query)).click();assert.equal(await p.locator('#'+field).inputValue(),query);assert.equal(await p.locator('#fTitle').inputValue(),'未保存草稿');
  }
  await p.locator('[data-choose=category]').click();await p.locator('#choiceSearch').fill('分类001');await(await choice(p,'分类001')).click();assert.equal(await p.locator('#fCategory').inputValue(),'分类001');
  await p.locator('[data-choose=vendor]').click();await p.locator('#choiceClose').click();assert.equal(await p.locator('#fVendor').inputValue(),'厂商120');
  await save(p);const t=(await tasks(p)).find(t=>t.title==='未保存草稿');assert.equal(t.category,'分类001');assert.equal(typeof t.category,'string');assert.equal(t.vendor,'厂商120');assert.equal(t.assignee,'负责人120');
 },Array.from({length:120},(_,i)=>sample({id:'fields'+i,category:'分类'+String(i+1).padStart(3,'0'),vendor:'厂商'+String(i+1).padStart(3,'0'),assignee:'负责人'+String(i+1).padStart(3,'0')})),320);
 await check('分类可删除且取消不变，跨日期任务保留并清空分类及筛选',async p=>{
  await chooseCategory(p,'网络');await openStats(p);await p.locator('#stats-category').selectOption('v:网络');assert.equal(await summary(p,'total'),'2');await p.locator('[data-nav=tasks]').click();
  await p.locator('[data-act=manage-categories]').click();let confirmation='';p.once('dialog',async d=>{confirmation=d.message();await d.dismiss();});await p.locator('[data-delete-category="网络"]').click();assert.match(confirmation,/保留/);assert.equal((await tasks(p)).filter(t=>t.category==='网络').length,2);
  p.once('dialog',d=>d.accept());await p.locator('[data-delete-category="网络"]').click();assert.equal(await p.locator('[data-delete-category="网络"]').count(),0);await p.locator('#choiceClose').click();
  const t=await tasks(p);assert.equal(t.length,3);assert.equal(t.find(x=>x.id==='a').category,'');assert.equal(t.find(x=>x.id==='old').category,'');assert.equal(t.find(x=>x.id==='other').category,'门禁');assert.equal(t.find(x=>x.id==='old').done,true);assert.equal(await p.locator('#categoryFilter > span').first().innerText(),'全部');
  await openStats(p);assert.equal(await p.locator('#stats-category').inputValue(),'');assert.equal(await summary(p,'total'),'3');await p.reload();await p.locator('#categoryFilter').click();assert.equal(await(await choice(p,'网络')).count(),0);await p.locator('#choiceClose').click();assert.equal((await tasks(p)).length,3);
 },[sample(),sample({id:'old',date:'2026-11-20',done:true}),sample({id:'other',category:'门禁'})]);
 await check('删除无任务分类持久保存，特殊字符名称安全显示并可重新新增',async p=>{
  const name='研发 "A" <测试>&';p.once('dialog',d=>d.accept(name));await p.locator('[data-act=new-category]').click();assert.equal((await settings(p)).categories.includes(name),true);
  await p.locator('[data-act=manage-categories]').click();await p.locator('#choiceSearch').fill(name);assert.equal(await p.locator('#choiceList img,#choiceList script').count(),0);const button=p.locator('[data-delete-category="'+await p.evaluate(n=>CSS.escape(n),name)+'"]');
  p.once('dialog',d=>d.accept());await button.click();await p.locator('#choiceClose').click();await p.reload();assert.equal((await settings(p)).categories.includes(name),false);assert.equal((await tasks(p)).length,0);
  p.once('dialog',d=>d.accept(name));await p.locator('[data-act=new-category]').click();assert.equal((await settings(p)).categories.filter(x=>x===name).length,1);await p.locator('#fab').click();assert.equal(await p.locator('#fCategory').inputValue(),name);
 });
 await check('分类删除中设置保存失败回滚任务，分类和原数据保持可用',async p=>{
  p.once('dialog',d=>d.accept('其他'));await p.locator('[data-act=new-category]').click();const beforeTasks=await tasks(p),beforeSettings=await settings(p);
  await p.locator('[data-act=manage-categories]').click();await p.evaluate(()=>{const original=Storage.prototype.setItem;let failed=false;Storage.prototype.setItem=function(k,v){if(k==='daily_settings_v1'&&!failed){failed=true;throw new DOMException('full','QuotaExceededError');}return original.call(this,k,v);};});
  let confirmed=false,failure='';p.on('dialog',async d=>{if(d.type()==='confirm')confirmed=true;else failure=d.message();await d.accept();});await p.locator('[data-delete-category="网络"]').click();
  assert.equal(confirmed,true);assert.match(failure,/失败|未完成|存储/);assert.deepEqual(await tasks(p),beforeTasks);assert.deepEqual(await settings(p),beforeSettings);assert.equal(await p.locator('[data-delete-category="网络"]').count(),1);
  await p.reload();assert.equal((await tasks(p))[0].category,'网络');
 },[sample()]);
 await check('分类删除不会通过旧撤销记录复活，单值分类可主动清空',async p=>{
  await deleteBySwipe(p);assert.equal((await tasks(p)).length,1);await p.clock.fastForward(400);await p.locator('[data-act=manage-categories]').click();p.once('dialog',d=>d.accept());await p.locator('[data-delete-category="网络"]').click();await p.locator('#choiceClose').click();assert.equal(await p.locator('#undoBar').isHidden(),true);assert.equal((await tasks(p))[0].category,'');
  await p.locator('.task-title').click();await p.locator('#fCategory').fill('新分类');await save(p);await p.locator('.task-title').click();await p.locator('[data-choose=category]').click();await(await choice(p,'')).click();assert.equal(await p.locator('#fCategory').inputValue(),'');await save(p);assert.equal((await tasks(p))[0].category,'');
 },[sample(),sample({id:'b',title:'保留任务'})]);
 await check('选择器限制Tab焦点且支持Escape和遮罩关闭，小键盘视口保留草稿',async p=>{
  await p.locator('.task-title').click();await p.locator('#fTitle').fill('保留草稿');await p.locator('[data-choose=category]').click();
  assert.equal(await p.evaluate(()=>document.activeElement.id),'choiceClose');assert.equal(await p.locator('#appShell').getAttribute('inert'),'');assert.equal(await p.locator('#taskSheet').getAttribute('inert'),'');
  await p.keyboard.press('Shift+Tab');assert.equal(await p.evaluate(()=>document.activeElement.dataset.choiceValue),'网络');await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement.id),'choiceClose');await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement.id),'choiceSearch');
  await p.locator('#choiceSearch').fill('网络');await p.keyboard.press('Escape');assert.equal(await p.locator('#choiceSheet').isHidden(),true);assert.equal(await p.locator('#taskSheet').isVisible(),true);assert.equal(await p.locator('#fTitle').inputValue(),'保留草稿');assert.equal(await p.locator('#appShell').getAttribute('inert'),null);assert.equal(await p.locator('#taskSheet').getAttribute('inert'),null);
  await p.locator('[data-choose=vendor]').click();await p.setViewportSize({width:320,height:340});await p.clock.runFor(250);const close=await p.locator('#choiceClose').boundingBox(),search=await p.locator('#choiceSearch').boundingBox();assert.ok(close.y>=0&&close.y+close.height<=340);assert.ok(search.y>=0&&search.y+search.height<=340);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.locator('#choiceClose').click();assert.equal(await p.locator('#fTitle').inputValue(),'保留草稿');await p.setViewportSize({width:320,height:852});await p.clock.runFor(250);await p.locator('[data-choose=vendor]').click();const sheet=await p.locator('#choiceSheet').boundingBox();assert.ok(sheet.y>1);await p.mouse.click(10,Math.max(1,sheet.y/2));assert.equal(await p.locator('#choiceSheet').isHidden(),true);assert.equal(await p.locator('#taskSheet').isVisible(),true);
 },[sample()],320);
 await check('随想撤销提示也在3秒到期，切回前台不会残留',async p=>{
  await p.locator('[data-nav=ideas]').click();await deleteBySwipe(p);assert.equal(await p.locator('#undoCountdown').innerText(),'3秒');await p.clock.fastForward(3000);assert.equal(await p.locator('#undoBar').isHidden(),true);await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));assert.equal(await p.locator('#undoBar').isHidden(),true);assert.equal((await ideas(p)).length,0);
 },[],393,[ideaSample]);
 /* ---------- v1.7.0：全面屏返回、未保存确认、手势区、主题桥接与流程简化 ---------- */
 const back=p=>p.evaluate(()=>window.handleBack());
 // 与 MainActivity.BACK_SCRIPT 一致：网页未提供 handleBack 或执行出错时返回 'exit'
 const BACK_SCRIPT="(function(){try{return window.handleBack?window.handleBack():'exit';}catch(e){return 'exit';}})()";
 async function edgeSwipe(p,x,dx=-150){
  const card=p.locator('.task-card').first();await card.scrollIntoViewIfNeeded();const box=await card.boundingBox();const y=box.y+35;
  const session=await p.context().newCDPSession(p);
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  for(let i=1;i<=8;i++)await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*i/8,y}]});
  await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await session.detach();
 }
 await check('返回键只关闭最上层：选择器、随想、任务、搜索和左滑依次收起，未改动不询问',async p=>{
  let dialogs=0;p.on('dialog',async d=>{dialogs++;await d.dismiss();});
  await p.locator('.task-title').click();await p.locator('[data-choose=vendor]').click();
  assert.equal(await back(p),'handled');assert.equal(await p.locator('#choiceSheet').isHidden(),true);assert.equal(await p.locator('#taskSheet').isVisible(),true);assert.equal(await p.locator('#taskSheet').getAttribute('inert'),null);
  await p.locator('#btnTaskIdea').click();assert.equal(await p.locator('#ideaSheet').isVisible(),true);
  assert.equal(await back(p),'handled');assert.equal(await p.locator('#ideaSheet').isHidden(),true);assert.equal(await p.locator('#taskSheet').isVisible(),true);
  assert.equal(await back(p),'handled');assert.equal(await p.locator('#taskSheet').isHidden(),true);assert.equal(await p.locator('#sheetBackdrop').isHidden(),true);
  await p.locator('#btnSearch').click();assert.equal(await p.locator('#searchSheet').isVisible(),true);assert.equal(await back(p),'handled');assert.equal(await p.locator('#searchSheet').isHidden(),true);assert.equal(await p.locator('#sheetBackdrop').isHidden(),true);
  await swipe(p);await p.clock.fastForward(400);assert.equal(await p.locator('.swipe-revealed').count(),1);
  assert.equal(await back(p),'handled');assert.equal(await p.locator('.swipe-revealed').count(),0);assert.equal((await tasks(p)).length,1);assert.equal(dialogs,0);
 },[sample()]);
 await check('其它页返回先回任务首页，首页2秒内连按两次才退出，期间关过弹层重新计时',async p=>{
  for(const nav of ['ideas','stats','settings']){await p.locator('[data-nav='+nav+']').click();assert.equal(await back(p),'handled');assert.equal(await p.locator('[data-nav=tasks]').getAttribute('class'),'nav-item active');assert.equal(await p.locator('.task-card').count(),1);}
  for(const view of ['day','week','month']){await p.locator('[data-view='+view+']').click();await p.locator('[data-view='+view+']').click();assert.equal(await back(p),'handled');assert.equal(await p.locator('[data-view=all]').getAttribute('aria-selected'),'true');assert.equal(await p.locator('.all-list').count(),1);assert.equal(await p.locator('#viewTabs').isVisible(),true);}
  await p.locator('[data-view=day]').click();await p.locator('[data-filter=done]').click();await p.locator('[data-nav=settings]').click();assert.equal(await back(p),'handled');assert.equal(await p.locator('[data-view=day]').getAttribute('aria-selected'),'true','其他页先回任务页原视图');
  assert.equal(await back(p),'handled');assert.equal(await p.locator('[data-view=all]').getAttribute('aria-selected'),'true');assert.equal(await p.locator('[data-filter=all]').getAttribute('class'),'filter-chip active','回到全部时状态筛选复位为不限');
  assert.equal(await back(p),'handled');assert.match(await p.locator('#toast').innerText(),/再返回一次退出/);
  await p.clock.fastForward(2100);assert.equal(await back(p),'handled','超过 2 秒重新计时');assert.equal(await back(p),'exit');
  assert.equal(await back(p),'handled','退出判定后计时清零');
  await p.locator('.task-title').click();assert.equal(await back(p),'handled');assert.equal(await p.locator('#taskSheet').isHidden(),true);
  assert.equal(await back(p),'handled','刚关闭弹层后的返回不能直接退出');assert.equal(await back(p),'exit');
  assert.equal(await back(p),'handled');await p.locator('#fab').click();await p.clock.runFor(300);await p.locator('#sheetClose').click();assert.equal(await p.locator('#taskSheet').isHidden(),true);
  assert.equal(await back(p),'handled','第一次返回后点 × 关过弹层，再返回不能直接退出');assert.equal(await back(p),'exit');
  // 边缘返回手势：系统先把按下交给页面，识别为返回后 pointercancel，不产生 click，不能打断连续两次返回
  assert.equal(await back(p),'handled');await p.locator('main').dispatchEvent('pointerdown',{pointerId:21,button:0,clientX:2,clientY:400});await p.locator('main').dispatchEvent('pointercancel',{pointerId:21});
  assert.equal(await back(p),'exit','连续两次边缘侧滑仍能退出');
 },[sample()]);
 await check('原生返回脚本：网页正常时交给handleBack，未加载或出错时返回exit',async p=>{
  const java=await fs.readFile(path.join(__dirname,'../源码/android/app/src/main/java/com/tiandy/daiban/MainActivity.java'),'utf8').catch(()=>null);
  if(java)assert.ok(java.includes('BACK_SCRIPT = "'+BACK_SCRIPT+'"'),'测试中的脚本需与 MainActivity.BACK_SCRIPT 一致');
  assert.equal(await p.evaluate(BACK_SCRIPT),'handled');
  await p.evaluate(()=>{window.handleBack=()=>{throw new Error('网页脚本异常');};});assert.equal(await p.evaluate(BACK_SCRIPT),'exit');
  await p.evaluate(()=>{delete window.handleBack;});assert.equal(await p.evaluate(BACK_SCRIPT),'exit');
 },[sample()]);
 await check('未保存确认覆盖分类厂商负责人选择、优先级、记录日期和完成勾选，刚打开或带入默认值不误判',async p=>{
  let messages=[],accept=false;p.on('dialog',async d=>{messages.push(d.message());if(accept)await d.accept();else await d.dismiss();});
  const before=await tasks(p),openA=()=>p.locator('[data-open=a] .task-title').click();
  await chooseCategory(p,'网络');await p.locator('#fab').click();assert.equal(await p.locator('#fCategory').inputValue(),'网络','新建任务带入首页筛选分类');await p.clock.runFor(300);
  assert.equal(await back(p),'handled');assert.equal(await p.locator('#taskSheet').isHidden(),true);
  await p.locator('#fab').click();await p.clock.runFor(300);await p.mouse.click(200,30);assert.equal(await p.locator('#taskSheet').isHidden(),true);
  await chooseCategory(p,null);await openA();await p.clock.runFor(300);assert.equal(await back(p),'handled');assert.equal(await p.locator('#taskSheet').isHidden(),true);
  await openA();await p.locator('#fTitle').fill('临时改动');await p.locator('#fTitle').fill('处理网络故障');assert.equal(await back(p),'handled');assert.equal(await p.locator('#taskSheet').isHidden(),true);
  assert.deepEqual(messages,[],'未改动或改回原值时不询问');
  const edits=[
   ['分类',async()=>{await p.locator('[data-choose=category]').click();await(await choice(p,'门禁')).click();}],
   ['厂商',async()=>{await p.locator('[data-choose=vendor]').click();await(await choice(p,'厂商乙')).click();}],
   ['负责人',async()=>{await p.locator('[data-choose=assignee]').click();await(await choice(p,'李四')).click();}],
   ['优先级',()=>p.locator('[data-priority=high]').click()],
   ['记录日期',()=>p.locator('#fRecordDate').fill('2026-12-05')],
   ['完成勾选',()=>p.locator('#fDone').check()],
   ['期望完成日期',()=>p.locator('#fExpectedAt').fill('2026-12-20')],
   ['描述',()=>p.locator('#fNote').fill('补充描述')]];
  for(const [name,edit] of edits){
   await openA();await edit();messages=[];
   assert.equal(await back(p),'handled');assert.equal(messages.length,1,name+'改动后返回应先确认');assert.match(messages[0],/任务还未保存/);assert.equal(await p.locator('#taskSheet').isVisible(),true,name+'取消后保留草稿');
   await p.mouse.click(200,30);assert.equal(messages.length,2,name+'点遮罩也先确认');assert.equal(await p.locator('#taskSheet').isVisible(),true);
   await p.locator('#sheetClose').click();assert.equal(messages.length,3,name+'点右上角×也先确认');assert.equal(await p.locator('#taskSheet').isVisible(),true,name+'×取消后保留草稿');
   accept=true;await p.locator('#sheetClose').click();accept=false;assert.equal(messages.length,4);assert.equal(await p.locator('#taskSheet').isHidden(),true,name+'×确定后关闭');
  }
  await openA();await p.locator('[data-priority=low]').click();accept=true;messages=[];assert.equal(await back(p),'handled');assert.equal(messages.length,1);assert.equal(await p.locator('#taskSheet').isHidden(),true);
  assert.deepEqual(await tasks(p),before,'放弃后原任务不变');
  accept=false;messages=[];await p.locator('[data-nav=ideas]').click();await p.locator('#fab').click();await p.clock.runFor(300);assert.equal(await back(p),'handled');assert.equal(await p.locator('#ideaSheet').isHidden(),true);assert.deepEqual(messages,[]);
  await p.locator('#fab').click();await p.locator('#iContent').fill('新想法');assert.equal(await back(p),'handled');assert.match(messages[0],/随想还未保存/);assert.equal(await p.locator('#ideaSheet').isVisible(),true);
  await p.mouse.click(200,30);assert.equal(messages.length,2);await p.locator('#ideaClose').click();assert.equal(messages.length,3,'随想点 × 也先确认');assert.equal(await p.locator('#ideaSheet').isVisible(),true);accept=true;await p.locator('#ideaClose').click();assert.equal(await p.locator('#ideaSheet').isHidden(),true);
  accept=false;messages=[];await p.locator('#fab').click();await p.locator('#iTask').selectOption('b');assert.equal(await back(p),'handled');assert.equal(messages.length,1,'只改关联任务也算未保存');assert.equal((await ideas(p)).length,0);
 },[sample(),sample({id:'b',title:'门禁联调',category:'门禁',vendor:'厂商乙',assignee:'李四'})]);
 await check('从随想跳到另一项任务前，先确认未保存的随想与被替换的任务草稿',async p=>{
  const answers=[],messages=[];p.on('dialog',async d=>{messages.push(d.message());if(answers.shift())await d.accept();else await d.dismiss();});
  await p.locator('[data-open=a] .task-title').click();await p.locator('#fTitle').fill('未保存的标题');await p.locator('#btnTaskIdea').click();await p.locator('#iContent').fill('未保存的随想');await p.locator('#iTask').selectOption('b');
  answers.push(false);await p.locator('#viewIdeaTask').click();assert.equal(messages.length,1);assert.match(messages[0],/随想还未保存/);assert.equal(await p.locator('#ideaSheet').isVisible(),true);
  answers.push(true,false);await p.locator('#viewIdeaTask').click();assert.equal(messages.length,3);assert.match(messages[2],/任务还未保存/);assert.equal(await p.locator('#ideaSheet').isVisible(),true);assert.equal(await p.locator('#iContent').inputValue(),'未保存的随想');
  answers.push(true,true);await p.locator('#viewIdeaTask').click();assert.equal(await p.locator('#ideaSheet').isHidden(),true);assert.equal(await p.locator('#fTitle').inputValue(),'门禁联调');
  assert.equal((await tasks(p)).find(t=>t.id==='a').title,'处理网络故障');assert.equal((await ideas(p)).length,0);
 },[sample(),sample({id:'b',title:'门禁联调',category:'门禁'})]);
 await check('Escape与返回一致：只关最上层，未保存先确认',async p=>{
  const messages=[];p.on('dialog',async d=>{messages.push(d.message());await d.dismiss();});
  await p.locator('.task-title').click();await p.locator('#fTitle').fill('改过的标题');await p.locator('#btnTaskIdea').click();await p.clock.runFor(300);await p.keyboard.press('Escape');
  assert.equal(await p.locator('#ideaSheet').isHidden(),true);assert.equal(await p.locator('#taskSheet').isVisible(),true);assert.deepEqual(messages,[]);
  await p.keyboard.press('Escape');assert.equal(messages.length,1);assert.equal(await p.locator('#taskSheet').isVisible(),true);assert.equal(await p.locator('#fTitle').inputValue(),'改过的标题');
 },[sample()]);
 await check('左滑起手按系统手势区避让：默认32，安卓传入宽度后取max(32,宽度+8)',async p=>{
  const w=await p.evaluate(()=>innerWidth);
  const revealed=async(x,dx=-150)=>{await edgeSwipe(p,x,dx);await p.clock.fastForward(400);if(await p.locator('#taskSheet').isVisible())await p.locator('#sheetClose').click();return p.locator('.swipe-revealed').count();};
  const reset=async()=>{if(await p.locator('.swipe-revealed').count())assert.equal(await back(p),'handled');};
  assert.equal(await revealed(w-36),1,'默认右侧 32 以外可起手');await reset();assert.equal(await revealed(w-28),0,'默认右侧 32 以内不起手');
  assert.deepEqual(await p.evaluate(()=>window.setGestureInsets(24,40)),[32,48]);
  assert.equal(await revealed(w-44),0,'右侧手势区 40+8 以内不起手');assert.equal(await revealed(w-52),1,'手势区以外正常左滑');
  assert.deepEqual(await p.evaluate(()=>window.setGestureInsets(40,40)),[48,48]);
  assert.equal(await revealed(45,100),1,'左侧手势区 40+8 以内起手不会收回');assert.equal(await revealed(60,100),0,'左侧手势区以外可右滑收回');
  assert.deepEqual(await p.evaluate(()=>window.setGestureInsets('无效',-5)),[32,32]);assert.equal(await revealed(w-36),1,'无效数值回到默认 32');await reset();
  assert.deepEqual(await p.evaluate(()=>window.setGestureInsets(0,0)),[32,32]);assert.equal((await tasks(p)).length,1);
 },[sample()]);
 await check('跟随系统改用安卓壳的系统深色状态并告知原生，主题确定前页面不绘制',async p=>{
  await p.addInitScript(()=>{window.__calls=[];window.__sysDark=true;window.AndroidBackup={isSystemDark:()=>window.__sysDark,setDarkMode:(dark,follow)=>window.__calls.push([dark,follow])};});
  await p.reload();assert.equal(await p.locator('html').getAttribute('data-theme'),'dark');assert.deepEqual(await p.evaluate(()=>window.__calls),[[true,true]]);
  await p.evaluate(()=>{window.__sysDark=false;window.systemThemeChanged();});assert.equal(await p.locator('html').getAttribute('data-theme'),'light');assert.deepEqual((await p.evaluate(()=>window.__calls)).at(-1),[false,true]);
  await p.locator('[data-nav=settings]').click();await p.locator('[data-val=dark]').click();assert.deepEqual((await p.evaluate(()=>window.__calls)).at(-1),[true,false]);
  await p.evaluate(()=>{window.__sysDark=false;window.systemThemeChanged();});assert.equal(await p.locator('html').getAttribute('data-theme'),'dark','固定深色不随系统变化');
  assert.equal(await p.evaluate(()=>getComputedStyle(document.body).visibility),'visible');
  assert.equal(await p.evaluate(()=>{const html=document.documentElement;html.removeAttribute('data-theme');const r=getComputedStyle(document.body).visibility+'|'+getComputedStyle(html).backgroundColor;html.setAttribute('data-theme','dark');return r;}),'hidden|rgba(0, 0, 0, 0)');
 });
 await check('选择器搜索不到时一步使用新名称，已有同名或首页筛选、管理时不出现',async p=>{
  await p.locator('.task-title').click();
  for(const [field,key,name,expected,label] of [['fVendor','vendor','新厂商丙','新厂商丙','厂商'],['fAssignee','assignee','王五','王五','负责人'],['fCategory','category','长'.repeat(35),'长'.repeat(30),'分类']]){
   await p.locator('[data-choose='+key+']').click();assert.match(await p.locator('#choiceHint').innerText(),/使用新/);await p.locator('#choiceSearch').fill(name);
   const add=p.locator('[data-choice-new]');assert.equal(await add.count(),1);assert.match(await add.innerText(),new RegExp('使用新'+label));
   await add.click();assert.equal(await p.locator('#choiceSheet').isHidden(),true);assert.equal(await p.locator('#'+field).inputValue(),expected);assert.equal(await p.locator('#taskSheet').isVisible(),true);
  }
  await p.locator('[data-choose=vendor]').click();await p.locator('#choiceSearch').fill('厂商甲');assert.equal(await p.locator('[data-choice-new]').count(),0,'已有同名不重复提供');
  await p.locator('#choiceSearch').fill('厂商');assert.equal(await p.locator('[data-choice-new]').count(),1);assert.equal(await p.locator('[data-choice-value="厂商甲"]').count(),1);await p.locator('#choiceClose').click();
  await save(p);const t=(await tasks(p))[0];assert.equal(t.vendor,'新厂商丙');assert.equal(t.assignee,'王五');assert.equal(t.category,'长'.repeat(30));
  await p.locator('#categoryFilter').click();await p.locator('#choiceSearch').fill('不存在的分类');assert.equal(await p.locator('[data-choice-new]').count(),0);await p.locator('#choiceClose').click();
  await p.locator('[data-act=manage-categories]').click();await p.locator('#choiceSearch').fill('不存在的分类');assert.equal(await p.locator('[data-choice-new]').count(),0);
 },[sample()]);
 await check('新版手机截图',async p=>{
  const dir=path.join(__dirname,'../预览/v1.7.1');await fs.mkdir(dir,{recursive:true});const shot=async name=>p.screenshot({animations:'disabled',path:path.join(dir,name+'.png')});
  await shot('今日分类');await p.locator('#categoryFilter').click();await shot('分类选择');await p.locator('#choiceClose').click();await p.locator('[data-act=manage-categories]').click();await shot('分类管理');await p.locator('#choiceClose').click();await p.locator('.task-title').first().click();await shot('查看编辑');await p.locator('[data-choose=vendor]').click();await shot('厂商选择');await p.locator('#choiceClose').click();await p.locator('#sheetClose').click();
  await p.locator('[data-nav=stats]').click();await shot('统计总览');await p.locator('#statsAdvanced > summary').click();await shot('跨天筛选');await p.locator('#statsGroup').selectOption('vendorAssignee');await p.locator('.group-card').scrollIntoViewIfNeeded();await shot('厂商负责人统计');
  await p.locator('[data-nav=settings]').click();await shot('设置页');await p.locator('[data-val=dark]').click();await p.locator('[data-nav=tasks]').click();await shot('深色模式');
  await p.locator('[data-nav=settings]').click();await p.locator('[data-val=light]').click();await p.locator('[data-nav=ideas]').click();await shot('随想');await p.locator('.idea-content').first().click();await shot('随想编辑');
 },cohort.map(t=>({...t,date:'2026-12-02'})),393,[ideaSample,{...ideaSample,id:'i2',content:'不同厂商的问题能否整理成一份排查清单？',taskId:'',taskTitle:''}]);
 await check('语音入口传递当前主题，浏览器预览给出本机安装提示',async p=>{
  await p.locator('#btnVoice').click();assert.match(await p.locator('#toast').innerText(),/语音版安卓安装包/);
  await p.evaluate(()=>{window.voiceCalls=[];window.AndroidVoice={open:dark=>window.voiceCalls.push(dark)};});
  await p.locator('#btnVoice').click();await p.locator('[data-nav=settings]').click();await p.locator('[data-val=dark]').click();await p.locator('#btnVoice').click();
  assert.deepEqual(await p.evaluate(()=>window.voiceCalls),[false,true]);
 });
 await check('转写返回随想草稿，保存前不生成任务，长文本不会截断覆盖',async p=>{
  const text='[00:00–00:03] 发言人 1\n测试转写与 <script> 普通文字。';
  await p.evaluate(text=>window.receiveVoice(text),text);assert.equal(await p.locator('#iContent').inputValue(),text);
  assert.equal((await tasks(p)).length,1);assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('daily_ideas_v1')).length),0);
  await p.evaluate(()=>window.receiveVoice('x'.repeat(10001)));assert.equal(await p.locator('#iContent').inputValue(),text);
  await p.locator('#saveIdea').click();await p.reload();assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('daily_ideas_v1'))[0].content),text);assert.equal((await tasks(p)).length,1);
 },[sample()]);
 await check('转写草稿属于未保存内容：返回或点遮罩先确认，取消后草稿保留，保存后不再询问',async p=>{
  let messages=[];p.on('dialog',async d=>{messages.push(d.message());await d.dismiss();});
  const text='[00:00–00:05] 发言人 1\n本周先排查门禁离线。';
  await p.evaluate(text=>window.receiveVoice(text),text);assert.equal(await back(p),'handled');assert.equal(messages.length,1);assert.match(messages[0],/随想还未保存/);
  assert.equal(await p.locator('#ideaSheet').isVisible(),true);assert.equal(await p.locator('#iContent').inputValue(),text);
  await p.mouse.click(200,30);assert.equal(messages.length,2);assert.equal(await p.locator('#ideaSheet').isVisible(),true);
  await p.locator('#saveIdea').click();assert.equal(await p.locator('#ideaSheet').isHidden(),true);assert.equal((await ideas(p)).length,1);assert.equal((await tasks(p)).length,1);
  await p.locator('[data-nav=ideas]').click();await p.locator('.idea-content').click();messages=[];assert.equal(await back(p),'handled');assert.deepEqual(messages,[]);assert.equal(await p.locator('#ideaSheet').isHidden(),true);
 },[sample()]);
 await browser.close();server.close();await fs.mkdir(path.join(__dirname,'../测试报告'),{recursive:true});await fs.writeFile(path.join(__dirname,'../测试报告/ui-results.json'),JSON.stringify(results,null,2));
 if(results.some(x=>x.status==='FAIL'))process.exitCode=1;
}
main().catch(e=>{console.error(e);server.close();process.exitCode=1;});
