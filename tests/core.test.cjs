const { test } = require('node:test');
const assert = require('node:assert/strict');
const c = require('../源码/webapp/core.js');
const task = (extra = {}) => ({ id: 'a', title: '月末整理', date: '2026-01-31', priority: 'high', done: false, repeat: 'monthly', subtasks: [], ...extra });
test('month-end clamp retains original anchor through February', () => {
  let list = c.toggleTask([task()], 'a');
  assert.equal(list[1].date, '2026-02-28');
  list = c.toggleTask(list, list[1].id);
  assert.equal(list[2].date, '2026-03-31');
});
test('leap-year, annual and weekly boundaries', () => {
  assert.equal(c.nextRepeatDate('2028-01-31', 'monthly'), '2028-02-29');
  assert.equal(c.nextRepeatDate('2026-12-31', 'daily'), '2027-01-01');
  assert.equal(c.nextRepeatDate('2026-12-28', 'weekly'), '2027-01-04');
});
test('invalid dates are rejected without JS date rollover', () => {
  for (const d of ['2026-02-29', '2026-04-31', '2026-13-01', 'x', '0000-01-01']) assert.equal(c.validDate(d), false);
  assert.equal(c.validDate('2028-02-29'), true);
});
test('completion is idempotent after undo, successor completion and deletion', () => {
  let list = c.toggleTask([task()], 'a');
  list = c.toggleTask(list, list[1].id);
  list = c.toggleTask(c.toggleTask(list, 'a'), 'a');
  assert.equal(list.length, 3);
  list = list.filter(t => t.id === 'a');
  assert.equal(c.toggleTask(c.toggleTask(list, 'a'), 'a').length, 1);
});
test('independent same-title repeats each generate a successor', () => {
  let list = c.toggleTask([task(), task({id:'b'})], 'a');
  list = c.toggleTask(list, 'b');
  assert.equal(list.length, 4);
});
test('parent completion syncs children and recurring children reset', () => {
  const original = [task({subtasks:[{id:'s', title:'整理', done:false}]})];
  const list = c.toggleTask(original, 'a');
  assert.equal(list[0].subtasks[0].done, true);
  assert.equal(list[1].subtasks[0].done, false);
  assert.equal(original[0].done, false);
  assert.equal(c.toggleTask(list, 'a')[0].subtasks[0].done, false);
});
test('manual and child progress are calculated consistently', () => {
  assert.equal(c.progressOf(task({progress:40})), 40);
  assert.equal(c.progressOf(task({subtasks:[{done:true},{done:false},{done:false}]})), 33);
  assert.equal(c.progressOf(task({done:true})), 100);
});
test('v1 backup remains readable and completion normalizes', () => {
  const backup=c.validateBackup({version:1,tasks:[task({done:true})]});
  assert.equal(backup.tasks[0].progress,100);
  assert.equal(backup.tasks[0].id,'a');
});
test('hostile, duplicate and malformed backup rows are rejected atomically', () => {
  for (const list of [[task({id:'\" onclick=\"alert(1)'})], [task(),task()], [task({date:'2026-02-31'})], [task({subtasks:[null]})], [task({time:'25:00'})], [task({done:'false'})], [task({progress:101})]]) assert.throws(()=>c.validateBackup({tasks:list}));
});
test('unsupported backup type/version fails and empty restore is valid', () => {
  assert.throws(()=>c.validateBackup({app:'unrelated',tasks:[]}));
  assert.throws(()=>c.validateBackup({version:99,tasks:[]}));
  assert.deepEqual(c.validateBackup([]).tasks,[]);
});
test('settings never propagate arbitrary data', () => {
  assert.deepEqual(c.normalizeSettings({theme:'broken',weekStart:9,extra:'x'}),{theme:'system',weekStart:1});
});
test('series metadata survives backup roundtrip', () => {
  let list=c.toggleTask([task()], 'a');
  list=c.validateBackup({version:2,tasks:JSON.parse(JSON.stringify(list))}).tasks;
  assert.equal(c.toggleTask(c.toggleTask(list,'a'),'a').length,2);
});
