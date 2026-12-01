const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const root = path.join(__dirname, '../源码/webapp');
const results = [];
const sample = (extra={}) => ({id:'task1',title:'测试任务',date:'2026-12-01',priority:'medium',done:false,...extra});
const mime = {'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'};
const server = http.createServer(async(req,res)=>{
  const file = path.resolve(root, '.' + decodeURIComponent(req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]));
  if (!file.startsWith(root + path.sep)) {res.writeHead(403).end();return;}
  try {res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'text/plain'}).end(await fs.readFile(file));} catch {res.writeHead(404).end();}
});
async function main() {
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await chromium.launch(process.env.PW_CHROMIUM_PATH ? {executablePath:process.env.PW_CHROMIUM_PATH} : {channel:process.env.PW_CHANNEL || 'chrome'});
  const base=`http://127.0.0.1:${server.address().port}`;
  async function check(name,fn,seed=[],width=393) {
    const context=await browser.newContext({viewport:{width,height:852},timezoneId:'Asia/Shanghai',locale:'zh-CN',isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const page=await context.newPage(); const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.clock.install({time:new Date('2026-12-01T10:00:00+08:00')});
    await page.addInitScript(seed=>{ if(!localStorage.getItem('daily_tasks_v1'))localStorage.setItem('daily_tasks_v1',JSON.stringify(seed)); },seed);
    try {await page.goto(base);await fn(page);assert.deepEqual(errors,[]);results.push({name,status:'PASS'});console.log('PASS',name);}
    catch(e){results.push({name,status:'FAIL',error:e.message});console.error('FAIL',name,e.stack);}
    finally{await context.close();}
  }
  const getTasks=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('daily_tasks_v1')));
  const add=async(p,title,date='2026-12-01')=>{await p.locator('#fab').click();await p.locator('#fTitle').fill(title);await p.locator('#fDate').fill(date);};
  const save=async p=>{await p.locator('#btnSave').click();await p.locator('#taskSheet').waitFor({state:'hidden'});};
  await check('空白首次启动，无演示任务',async p=>{assert.equal(await p.locator('.task-card').count(),0);assert.match(await p.locator('#main').innerText(),/还没有任务/);});
  await check('新增、编辑、优先级、手动进度、重启持久化、删除',async p=>{
    await add(p,'方案初稿');await p.locator('[data-priority=high]').click();await p.locator('#fProgress').fill('40');await save(p);
    assert.match(await p.locator('.task-card').innerText(),/进度 40%/);
    const before=(await getTasks(p))[0];await p.reload();assert.equal(await p.locator('.task-card').count(),1);
    await p.locator('[data-edit]').click();await p.locator('#fTitle').fill('方案定稿');await save(p);
    const after=(await getTasks(p))[0];assert.equal(after.createdAt,before.createdAt);assert.equal(after.title,'方案定稿');
    assert.equal(await p.locator('#toast').innerText(),'任务已更新');
    await p.locator('[data-edit]').click();p.once('dialog',d=>d.accept());await p.locator('#btnDelete').click();assert.equal((await getTasks(p)).length,0);
  });
  await check('优先级排序、完成勾选、筛选和日完成率',async p=>{
    assert.equal(await p.locator('.task-title').first().innerText(),'高优先');
    await p.locator('[data-toggle=high]').click();assert.match(await p.locator('.ring-center').innerText(),/50%/);
    await p.locator('[data-filter=done]').click();assert.equal(await p.locator('.task-card').count(),1);
    await p.locator('[data-filter=pending]').click();assert.equal(await p.locator('.task-title').innerText(),'低优先');
  },[sample({id:'low',title:'低优先',priority:'low'}),sample({id:'high',title:'高优先',priority:'high'})]);
  await check('子任务同步进度，全部完成自动生成重复任务',async p=>{
    await add(p,'每日整理');await p.locator('[data-repeat=daily]').click();
    for(const s of ['收集','归档']){await p.locator('#fSubtask').fill(s);await p.locator('#btnAddSubtask').click();}
    await p.locator('[data-st-toggle]').first().click();await save(p);
    assert.match(await p.locator('.task-card').innerText(),/进度 50%/);
    await p.locator('[data-edit]').click();await p.locator('[data-st-toggle]').nth(1).click();await save(p);
    const tasks=await getTasks(p);assert.equal(tasks.length,2);assert.equal(tasks[0].done,true);assert.equal(tasks[1].date,'2026-12-02');assert.equal(tasks[1].subtasks[0].done,false);
  });
  await check('月末重复、反复勾选不重复生成',async p=>{
    await p.locator('#jumpDate').fill('2026-01-31');await p.locator('[data-toggle=task1]').click();
    await p.locator('[data-toggle=task1]').click();await p.locator('[data-toggle=task1]').click();
    const tasks=await getTasks(p);assert.equal(tasks.length,2);assert.equal(tasks[1].date,'2026-02-28');
  },[sample({date:'2026-01-31',repeat:'monthly'})]);
  await check('日周月切换、跨年跳转、每日图标及搜索',async p=>{
    await p.locator('[data-view=week]').click();assert.equal(await p.locator('.day-cell').count(),7);assert.equal(await p.locator('.status-icon.si-done').count(),1);
    const color=await p.locator('.si-done').evaluate(el=>getComputedStyle(el).color);assert.equal(color,'rgb(34, 160, 107)');
    await p.locator('[data-view=month]').click();assert.equal(await p.locator('.month-day').count(),42);
    await p.locator('#jumpDate').fill('2027-01-01');assert.match(await p.locator('.date-label').innerText(),/2027年1月/);
    await p.locator('#btnSearch').click();await p.locator('#searchInput').fill('测试');await p.locator('[data-search-id]').click();assert.equal(await p.locator('.task-card').count(),1);
  },[sample({done:true})]);
  await check('JSON导出、清空、导入往返和取消导入',async p=>{
    await p.locator('[data-nav=settings]').click();
    const download=p.waitForEvent('download');await p.locator('[data-act=export]').click();
    const json=await fs.readFile(await (await download).path(),'utf8');assert.equal(JSON.parse(json).tasks.length,1);
    p.once('dialog',d=>d.accept());await p.locator('[data-act=clear]').click();assert.equal((await getTasks(p)).length,0);
    p.once('dialog',d=>d.dismiss());await p.locator('#importFile').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(json)});assert.equal((await getTasks(p)).length,0);
    p.once('dialog',d=>d.accept());await p.locator('#importFile').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(json)});
    assert.equal((await getTasks(p))[0].title,'测试任务');
  },[sample()]);
  await check('恶意ID和无效日期导入不会覆盖已有任务',async p=>{
    for(const invalid of [sample({id:'\" onclick=\"alert(1)'}),sample({date:'2026-02-31'})]){
      let message='';p.once('dialog',async d=>{message=d.message();await d.accept();});
      await p.evaluate(json=>window.receiveBackup(json),JSON.stringify({tasks:[invalid]}));assert.match(message,/导入失败/);assert.equal((await getTasks(p))[0].id,'task1');
    }
  },[sample()]);
  await check('存储失败明确提示，原任务和界面保持一致',async p=>{
    await p.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError');};});
    let message='';p.once('dialog',async d=>{message=d.message();await d.accept();});await p.locator('[data-toggle=task1]').click();
    assert.match(message,/保存失败/);assert.equal((await getTasks(p))[0].done,false);assert.equal(await p.locator('.task-check').getAttribute('aria-pressed'),'false');
  },[sample()]);
  await check('深色主题、周日起始、统计与小屏无横向溢出',async p=>{
    await p.locator('[data-nav=settings]').click();await p.locator('[data-val=dark]').click();assert.equal(await p.locator('html').getAttribute('data-theme'),'dark');
    await p.locator('[data-val="0"]').click();await p.locator('[data-nav=tasks]').click();await p.locator('[data-view=week]').click();assert.equal(await p.locator('.wd').first().innerText(),'日');
    await p.locator('[data-nav=stats]').click();assert.match(await p.locator('#main').innerText(),/全部任务/);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.locator('[data-nav=tasks]').click();await add(p,'小屏编辑');assert.ok(await p.evaluate(()=>document.getElementById('taskSheet').scrollWidth<=innerWidth));
  },[sample()],320);
  await check('安卓桥调用导入导出，不提前显示保存成功',async p=>{
    await p.evaluate(()=>{window.calls=[];window.AndroidBackup={exportBackup:(name,json)=>calls.push({name,json}),importBackup:()=>calls.push('import')};});
    await p.locator('[data-nav=settings]').click();await p.locator('[data-act=export]').click();await p.locator('[data-act=import]').click();
    const calls=await p.evaluate(()=>calls);assert.equal(JSON.parse(calls[0].json).version,2);assert.equal(calls[1],'import');assert.equal(await p.locator('#toast').innerText(),'');
  });
  await check('手机尺寸页面预览',async p=>{
    const dest=path.join(__dirname,'../预览/v1.1.0');await fs.mkdir(dest,{recursive:true});
    await p.screenshot({animations:'disabled',path:path.join(dest,'日视图.png')});
    for(const [v,name] of [['week','周视图'],['month','月视图']]){await p.locator(`[data-view=${v}]`).click();await p.screenshot({animations:'disabled',path:path.join(dest,name+'.png')});}
    await p.locator('[data-view=day]').click();await p.locator('[data-edit=work]').click();await p.screenshot({animations:'disabled',path:path.join(dest,'编辑任务.png')});await p.locator('#sheetClose').click();
    for(const [v,name] of [['stats','统计页'],['settings','设置页']]){await p.locator(`[data-nav=${v}]`).click();await p.screenshot({animations:'disabled',path:path.join(dest,name+'.png')});}
    await p.locator('[data-val=dark]').click();await p.locator('[data-nav=tasks]').click();await p.screenshot({animations:'disabled',path:path.join(dest,'深色模式.png')});
  },[sample({id:'work',title:'完成项目方案初稿',priority:'high',progress:50,time:'14:00',note:'整理思路，完成核心内容',subtasks:[{id:'s1',title:'整理需求',done:true},{id:'s2',title:'撰写初稿',done:false}]}),sample({id:'reading',title:'阅读 20 分钟',priority:'low',repeat:'daily',time:'21:00'}),sample({id:'plan',title:'查看今日工作安排',done:true,priority:'high'})]);
  await browser.close();server.close();
  await fs.mkdir(path.join(__dirname,'../测试报告'),{recursive:true});
  await fs.writeFile(path.join(__dirname,'../测试报告/ui-results.json'),JSON.stringify(results,null,2));
  if(results.some(r=>r.status==='FAIL'))process.exitCode=1;
}
main().catch(e=>{console.error(e);server.close();process.exitCode=1;});
