const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Sheet=require('../源码/webapp/xlsx.js');
const Core=require('../源码/webapp/core.js');
const read=require('./xlsx-utils.cjs');
process.env.TZ='Asia/Shanghai';
const now=new Date('2026-12-02T10:00:00+08:00').getTime();
const sample=(extra={})=>({id:'a',title:'网络故障',note:'第一行\n第二行，含逗号',date:'2026-12-02',priority:'high',done:false,category:'网络',vendor:'厂商甲',assignee:'001负责人',proposedAt:'2026-12-01T08:00',expectedAt:'2026-12-01',...extra});
const output=(list,options={})=>Sheet.createWorkbook(list,{now,...options});
test('XLSX package contains typed dates, complete business fields and literal text',()=>{
 const file=output([sample({title:'=SUM(1,2)',vendor:'A&B<厂商>',note:'第一行\n第二行 _x000A_'})]);const parts=read(file),s=parts['xl/worksheets/sheet1.xml'];
 assert.equal(Object.keys(parts).length,7);assert.match(parts['xl/workbook.xml'],/name="任务明细"/);assert.match(parts['xl/workbook.xml'],/name="分组统计"/);
 assert.match(s,/t="inlineStr"><is><t xml:space="preserve">=SUM\(1,2\)/);assert.doesNotMatch(s,/<f[ >]/);assert.match(s,/A&amp;B&lt;厂商&gt;/);assert.match(s,/001负责人/);assert.match(s,/第一行\n第二行 _x005F_x000A_/);
 assert.match(s,/<c r="G6" s="2"><v>46357\.333/);assert.match(s,/<c r="H6" s="4"><v>46357<\/v>/);assert.match(s,/<c r="N6" s="4"><v>46358<\/v>/);assert.match(s,/ySplit="5"/);assert.match(s,/autoFilter ref="A5:N6"/);
 const dir=path.join(__dirname,'../.local');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'export-sample.xlsx'),file);
});
test('XLSX dates handle 1900 leap bug, modern leap days and year boundaries',()=>{
 for(const [date,serial] of [['1900-01-01',1],['1900-02-28',59],['1900-03-01',61],['2028-02-29',46812],['2027-01-01',46388]]){
  const xml=read(output([sample({date,proposedAt:date+'T00:00'})]))['xl/worksheets/sheet1.xml'];assert.ok(xml.includes('<c r="G6" s="2"><v>'+serial+'</v></c>'),date);
 }
});
test('completed tasks freeze elapsed time and legacy unknown completion stays blank',()=>{
 const list=[sample({done:true,completedAt:'2026-12-01T10:00'}),sample({id:'b',done:true,completedAt:''})];const s=read(output(list))['xl/worksheets/sheet1.xml'];
 assert.match(s,/<c r="J6" s="3"><v>2<\/v>/);assert.match(s,/<c r="J7" s="3"\/>/);assert.match(s,/完成时间未记录/);
});
test('exported grouping reconciles filtered tasks and keeps combined names distinct',()=>{
 const all=[sample(),sample({id:'b',done:true,completedAt:'2026-12-01T09:00'}),sample({id:'c',vendor:'厂商乙'})];const rows=Core.filterTasks(all,{vendor:'厂商甲'},now);const p=read(output(rows,{groupBy:'vendorAssignee'}));
 assert.match(p['xl/worksheets/sheet1.xml'],/autoFilter ref="A5:N7"/);const s=p['xl/worksheets/sheet2.xml'];assert.match(s,/<c r="C6" s="0"><v>2<\/v>/);assert.match(s,/<c r="D6" s="0"><v>1<\/v>/);assert.match(s,/<c r="E6" s="0"><v>1<\/v>/);assert.match(s,/<c r="F6" s="0"><v>1<\/v>/);assert.match(s,/<c r="G6" s="8"><v>0.5<\/v>/);
});
test('empty exports remain usable workbooks with headings and no invented tasks',()=>{
 const p=read(output([]));assert.match(p['xl/worksheets/sheet1.xml'],/autoFilter ref="A5:N5"/);assert.doesNotMatch(p['xl/worksheets/sheet1.xml'],/<row r="6"/);assert.match(p['xl/worksheets/sheet1.xml'],/共 0 条/);
});
test('export includes all 1000 rows rather than the on-screen 100-row page',()=>{
 const rows=Array.from({length:1000},(_,i)=>sample({id:'item'+i,title:'任务'+i}));const s=read(output(rows))['xl/worksheets/sheet1.xml'];assert.match(s,/autoFilter ref="A5:N1005"/);assert.match(s,/任务999/);assert.equal((s.match(/<row /g)||[]).length,1003);
});
test('oversized spreadsheets fail clearly without modifying task data',()=>{
 const rows=Array.from({length:4000},(_,i)=>sample({id:'item'+i,note:'长'.repeat(2000)}));assert.throws(()=>output(rows),/20 MB/);assert.equal(rows.length,4000);assert.equal(rows[0].note.length,2000);
});
