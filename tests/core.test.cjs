const { test } = require('node:test');
const assert = require('node:assert/strict');
const c = require('../源码/webapp/core.js');
process.env.TZ = 'Asia/Shanghai';
const now = new Date('2026-12-02T10:00').getTime();
const task = (extra={}) => ({id:'a',title:'网络故障',date:'2026-12-02',priority:'high',done:false,proposedAt:'2026-12-01T08:00',expectedAt:'2026-12-01',category:'网络',vendor:'厂商甲',assignee:'张三',...extra});
const list = [task({id:'a',date:'2026-11-25',proposedAt:'2026-11-25T08:00'}),task({id:'b',done:true,assignee:'李四',completedAt:'2026-12-01T15:00'}),task({id:'c',proposedAt:'2026-12-02T09:00',vendor:'厂商乙',expectedAt:'2026-12-03'}),task({id:'d',vendor:'',assignee:'',category:'',expectedAt:''})];
test('compareProposed: proposedAt, then createdAt, then id', () => {
  const t = (id, p, c) => ({id, proposedAt:p, createdAt:c, date:'2026-12-01'});
  const sorted = [t('z','2026-12-01T08:00',2), t('b','2026-12-01T08:00',5), t('a','2026-12-01T08:00',5), t('y','2026-11-30T09:00',9), t('x','2026-12-01T08:00',1)].sort(c.compareProposed).map(x => x.id);
  assert.deepEqual(sorted, ['y','x','z','a','b']);
});
test('all new fields and long description survive backup roundtrip',()=>{
  const value=task({note:'描述'.repeat(500)});
  const data=c.validateBackup({app:'每日任务',version:3,tasks:[value],settings:{categories:['网络','门禁']}});
  for(const key of ['category','vendor','assignee','proposedAt','expectedAt','note'])assert.equal(data.tasks[0][key],value[key]);
  assert.deepEqual(data.settings.categories,['网络','门禁']);
});
test('v1/v2 records migrate proposed time and keep completion unknown',()=>{
  const value={id:'old',title:'旧任务',date:'2026-11-20',createdAt:new Date('2026-11-20T09:30').getTime(),done:true};
  const migrated=c.validateBackup({version:2,tasks:[value]}).tasks[0];
  assert.equal(migrated.proposedAt,'2026-11-20T09:30');assert.equal(migrated.completedAt,'');assert.equal(migrated.vendor,'');
  const missing=c.normalizeTasks([{id:'x',title:'无创建时间',date:'2026-11-20'}])[0];assert.equal(missing.proposedAt,'2026-11-20T00:00');
});
test('manual completion records time without generating repeats or changing legacy children',()=>{
  const source=[task({repeat:'daily',subtasks:[{id:'s',title:'历史子任务',done:false}]})];
  const done=c.toggleTask(source,'a',now);assert.equal(done.length,1);assert.equal(done[0].done,true);assert.equal(done[0].completedAt,'2026-12-02T10:00');assert.equal(done[0].subtasks[0].done,false);assert.equal(source[0].done,false);
  const undo=c.toggleTask(done,'a',now+60000);assert.equal(undo[0].completedAt,'');assert.equal(undo[0].progress,0);
});
test('partial legacy progress no longer marks a task complete',()=>{
  assert.equal(c.normalizeTasks([task({progress:75})])[0].done,false);
  assert.equal(c.normalizeTasks([task({progress:75})])[0].progress,0);
});
test('elapsed duration crosses days and stops at actual completion',()=>{
  assert.equal(c.elapsedMs(task(),now),26*3600000);
  assert.equal(c.durationLabel(c.elapsedMs(task(),now)),'1天2小时');
  assert.equal(c.elapsedMs(task({done:true,completedAt:'2026-12-01T10:00'}),now),2*3600000);
  assert.equal(c.elapsedMs(task({proposedAt:'2026-12-03T10:00'}),now),0);
});
test('overdue excludes completed tasks and keeps the selected day on time',()=>{
  assert.equal(c.isOverdue(task(),now),true);
  assert.equal(c.isOverdue(task({done:true}),now),false);
  assert.equal(c.isOverdue(task({expectedAt:'2026-12-02T10:00'}),now),false);
  assert.equal(c.isOverdue(task({expectedAt:''}),now),false);
});
test('cross-day ranges include both endpoints and ignore the daily page date',()=>{
  assert.deepEqual(c.filterTasks(list,{from:'2026-12-01',to:'2026-12-02'}).map(t=>t.id),['b','c','d']);
  assert.equal(c.filterTasks(list,{from:'2026-12-02',to:'2026-12-01'}).length,0);
  assert.equal(c.filterTasks(list,{}).length,4);
});
test('date basis and missing expected dates are handled explicitly',()=>{
  assert.equal(c.filterTasks(list,{dateBasis:'date',from:'2026-12-02',to:'2026-12-02'}).length,3);
  assert.equal(c.filterTasks(list,{dateBasis:'expectedAt',from:'2026-12-01',to:'2026-12-01'}).length,2);
});
test('vendor and owner filters intersect, including blank values',()=>{
  assert.deepEqual(c.filterTasks(list,{vendor:'厂商甲',assignee:'张三'}).map(t=>t.id),['a']);
  assert.deepEqual(c.filterTasks(list,{vendor:''}).map(t=>t.id),['d']);
  assert.deepEqual(c.filterTasks(list,{status:'overdue'},now).map(t=>t.id),['a']);
});
test('grouped totals match source without double counting',()=>{
  const groups=c.groupTasks(list,'vendor',now);const a=groups.find(g=>g.values[0]==='厂商甲');
  assert.deepEqual([a.total,a.done,a.pending,a.overdue,a.pct],[2,1,1,1,50]);
  assert.equal(groups.reduce((sum,g)=>sum+g.total,0),4);
  assert.equal(c.groupTasks(list,'assignee',now).find(g=>g.values[0]==='张三').total,2);
});
test('combined grouping cannot collide when names contain separators',()=>{
  const groups=c.groupTasks([task({vendor:'A / B',assignee:'C'}),task({id:'b',vendor:'A',assignee:'B / C'})],'vendorAssignee',now);
  assert.equal(groups.length,2);
});
test('empty statistics contain no NaN values',()=>{
  assert.deepEqual(c.summarize([],now),{total:0,done:0,pending:0,overdue:0,pct:0,maxPendingMs:0});
  assert.deepEqual(c.groupTasks([]),[]);
});
test('invalid date/times and overlong business fields are rejected atomically',()=>{
  for(const extra of [{date:'2026-02-30'},{proposedAt:'2026-02-29T10:00'},{expectedAt:'2026-12-02T25:00'},{completedAt:'bad'},{vendor:'x'.repeat(61)},{category:'x'.repeat(31)},{assignee:12}])assert.throws(()=>c.validateBackup({tasks:[task(extra)]}));
  assert.equal(c.validDateTime('2028-02-29T23:59'),true);
});
test('dangerous IDs and unsupported backup versions are rejected',()=>{
  assert.throws(()=>c.validateBackup({tasks:[task({id:'\" onclick=\"bad'})]}));
  assert.throws(()=>c.validateBackup({tasks:[task(),task()]}));
  assert.throws(()=>c.validateBackup({version:99,tasks:[]}));
});
test('category settings are unique, trimmed and bounded',()=>{
  assert.deepEqual(c.normalizeSettings({theme:'invalid',weekStart:9,categories:[' 网络 ','网络','',null,'门禁']}),{theme:'system',weekStart:1,categories:['网络','门禁']});
});
test('cross-week, cross-month and cross-year cohorts include exact endpoints',()=>{
  for(const [from,to] of [['2026-11-29','2026-12-06'],['2026-01-31','2026-02-01'],['2026-12-28','2027-01-05']]){
    const rows=[task({id:'first',proposedAt:from+'T00:00'}),task({id:'last',proposedAt:to+'T23:59',done:true}),task({id:'outside',proposedAt:c.addDays(to,1)+'T00:00'})];
    const chosen=c.filterTasks(rows,{from,to});assert.deepEqual(chosen.map(t=>t.id),['first','last']);
    const groups=c.groupTasks(chosen,'vendorAssignee',now);assert.equal(groups.length,1);assert.equal(groups[0].total,2);assert.equal(groups[0].done,1);
  }
});
test('calendar shortcuts cross years and respect week start and leap February',()=>{
  assert.deepEqual(c.rangeFor('week','2027-01-01',1),{from:'2026-12-28',to:'2027-01-03'});
  assert.deepEqual(c.rangeFor('week','2027-01-01',0),{from:'2026-12-27',to:'2027-01-02'});
  assert.deepEqual(c.rangeFor('month','2028-02-10'),{from:'2028-02-01',to:'2028-02-29'});
  assert.deepEqual(c.rangeFor('year','2027-01-01'),{from:'2027-01-01',to:'2027-12-31'});
  assert.deepEqual(c.rangeFor('7','2027-01-03'),{from:'2026-12-28',to:'2027-01-03'});
});
test('elapsed and overdue calculations cross the year boundary',()=>{
  const boundary=new Date('2027-01-01T01:00').getTime();
  const t=task({proposedAt:'2026-12-31T23:00',expectedAt:'2026-12-31'});
  assert.equal(c.elapsedMs(t,boundary),2*3600000);assert.equal(c.isOverdue(t,boundary),true);
});
test('merge preserves existing task content and preferences while adding unique tasks and categories',()=>{
  const incoming=c.validateBackup({version:3,tasks:[task({title:'旧内容'}),task({id:'new'})],settings:{theme:'dark',categories:['门禁']}});
  const merged=c.mergeBackup([task()],{theme:'light',weekStart:0,categories:['网络']},incoming);
  assert.equal(merged.tasks.length,2);assert.equal(merged.tasks[0].title,'网络故障');assert.equal(merged.added,1);assert.equal(merged.kept,1);
  assert.deepEqual(merged.settings,{theme:'light',weekStart:0,categories:['网络','门禁']});
});
test('merge rejects a combined backup beyond the supported limit without changing current data',()=>{
  const current=Array.from({length:10000},(_,i)=>task({id:'item'+i}));
  const incoming=c.validateBackup({version:3,tasks:[task({id:'new'})]});
  assert.throws(()=>c.mergeBackup(current,{categories:[]},incoming),/10000/);
  assert.equal(current.length,10000);assert.equal(current[9999].id,'item9999');
  const same=c.validateBackup({version:3,tasks:[task({id:'item0'})]});
  assert.equal(c.mergeBackup(current,{categories:[]},same).tasks.length,10000);
});
test('ideas preserve text, association and timestamps without task-only fields',()=>{
  const value={id:'idea1',content:' 思路\n待探索 ',taskId:'a',taskTitle:'原任务',createdAt:'2026-12-01T10:00',updatedAt:'2026-12-02T10:00',done:true};
  const idea=c.normalizeIdeas([value])[0];assert.equal(idea.content,'思路\n待探索');assert.equal(idea.taskTitle,'原任务');assert.equal(idea.createdAt,value.createdAt);assert.equal(idea.updatedAt,value.updatedAt);assert.equal(idea.done,undefined);
  for(const bad of [{content:''},{content:'x'.repeat(10001)},{taskId:'<bad>'},{updatedAt:'2026-02-30T00:00'},{taskTitle:99}])assert.throws(()=>c.normalizeIdeas([{...value,...bad}]));
  assert.throws(()=>c.normalizeIdeas([value,value]));
});
test('backup ideas merge independently and same identifiers keep the current idea',()=>{
  const idea={id:'idea1',content:'当前随想',taskId:'a',taskTitle:'原任务'};
  const current=c.normalizeIdeas([idea]);const backup=c.validateBackup({version:3,tasks:[task()],ideas:[{...idea,content:'旧内容'},{...idea,id:'idea2'}]});
  const merged=c.mergeBackup([task()],c.normalizeSettings({}),backup,current);assert.equal(merged.tasks.length,1);assert.equal(merged.ideas.length,2);assert.equal(merged.ideas[0].content,'当前随想');assert.equal(merged.addedIdeas,1);
  const old=c.validateBackup({version:2,tasks:[]});assert.equal(old.ideas,null);assert.deepEqual(c.mergeBackup([],c.normalizeSettings({}),old,current).ideas,current);
});
test('ideas never contribute to task completion counts or grouped statistics',()=>{
  const data=c.validateBackup({version:3,tasks:[task()],ideas:[{id:'i1',content:'想法一'},{id:'i2',content:'想法二',taskId:'a',taskTitle:'网络故障'}]});
  assert.equal(data.ideas.length,2);assert.deepEqual([c.summarize(data.tasks,now).total,c.summarize(data.tasks,now).done],[1,0]);assert.equal(c.groupTasks(data.tasks,'vendor',now)[0].total,1);
});

 test('date-only deadlines migrate legacy time and begin at local midnight after the selected date',()=>{
  const migrated=c.normalizeTasks([task({expectedAt:'2026-12-02T00:01'})])[0];assert.equal(migrated.expectedAt,'2026-12-02');
  for(const date of ['2026-12-31','2028-02-29','2026-04-30']){
   const t=task({expectedAt:date});const end=new Date(c.addDays(date,1)+'T00:00').getTime();assert.equal(c.isOverdue(t,end-1),false);assert.equal(c.isOverdue(t,end),true);assert.equal(c.expectedDeadline(t),end);
  }
  assert.throws(()=>c.normalizeTasks([task({expectedAt:'2027-02-29'})]));
 });
