/* Shared, dependency-free task rules. Also exercised by Node regression tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TaskCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const fmtDate = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseDate = s => { const p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); };
  const validDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && s >= '1900-01-01' && s <= '9999-12-31' && fmtDate(parseDate(s)) === s;
  const uid = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  const safeId = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(s);
  function addDays(s, n) { const d = parseDate(s); d.setDate(d.getDate() + n); return fmtDate(d); }
  function localDateTime(value = Date.now()) {
    const d = new Date(value);
    return fmtDate(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function validDateTime(s) {
    return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(s) && validDate(s.slice(0, 10)) && localDateTime(s) === s;
  }
  function proposedAt(t) {
    if (t.proposedAt) return t.proposedAt;
    return Number.isFinite(t.createdAt) && validDateTime(localDateTime(t.createdAt)) ? localDateTime(t.createdAt) : t.date + 'T00:00';
  }
  // 列表、统计明细、Excel 共用：提出时间 → 创建时间 → id，保证同一分钟内顺序一致。
  function compareProposed(a, b) {
    const ca = Number(a.createdAt) || 0, cb = Number(b.createdAt) || 0, ia = String(a.id || ''), ib = String(b.id || '');
    return proposedAt(a).localeCompare(proposedAt(b)) || ca - cb || (ia < ib ? -1 : ia > ib ? 1 : 0);
  }
  function elapsedMs(t, now = Date.now()) {
    const end = t.done && t.completedAt ? new Date(t.completedAt).getTime() : now;
    return Math.max(0, end - new Date(proposedAt(t)).getTime());
  }
  function durationLabel(ms) {
    const minutes = Math.floor(Math.max(0, ms) / 60000);
    if (minutes < 1) return '不足1分钟';
    const days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60);
    if (days) return days + '天' + (hours ? hours + '小时' : '');
    if (hours) return hours + '小时' + (minutes % 60 ? minutes % 60 + '分钟' : '');
    return minutes + '分钟';
  }
  function expectedDeadline(t) {
    if (!t.expectedAt) return NaN;
    const date = t.expectedAt.slice(0, 10);
    if (!validDate(date)) return NaN;
    const parts = date.split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2] + 1).getTime();
  }
  function isOverdue(t, now = Date.now()) { return !t.done && now >= expectedDeadline(t); }
  function rangeFor(preset, today, weekStart = 1) {
    const d = parseDate(today), year = d.getFullYear(), month = d.getMonth();
    if (preset === 'week') { const from = addDays(today, -((d.getDay() - weekStart + 7) % 7)); return {from, to:addDays(from,6)}; }
    if (preset === 'month') return {from:fmtDate(new Date(year,month,1)),to:fmtDate(new Date(year,month+1,0))};
    if (preset === 'year') return {from:year+'-01-01',to:year+'-12-31'};
    if (preset === '7' || preset === '30') return {from:addDays(today,1-Number(preset)),to:today};
    return {from:'',to:''};
  }
  function filterTasks(list, filters = {}, now = Date.now()) {
    return list.filter(t => {
      const date = filters.dateBasis === 'date' ? t.date : filters.dateBasis === 'expectedAt' ? (t.expectedAt || '').slice(0, 10) : proposedAt(t).slice(0, 10);
      if ((filters.from || filters.to) && !date) return false;
      if (filters.from && date < filters.from || filters.to && date > filters.to) return false;
      if (filters.status === 'pending' && t.done || filters.status === 'done' && !t.done || filters.status === 'overdue' && !isOverdue(t, now)) return false;
      return ['category', 'vendor', 'assignee'].every(k => filters[k] == null || (t[k] || '') === filters[k]);
    });
  }
  function summarize(list, now = Date.now()) {
    const done = list.filter(t => t.done).length;
    return { total: list.length, done, pending: list.length - done, overdue: list.filter(t => isOverdue(t, now)).length,
      pct: list.length ? Math.round(done / list.length * 100) : 0,
      maxPendingMs: list.reduce((max, t) => t.done ? max : Math.max(max, elapsedMs(t, now)), 0) };
  }
  function groupTasks(list, by = 'vendor', now = Date.now()) {
    const groups = new Map();
    const keys = by === 'vendorAssignee' ? ['vendor', 'assignee'] : [by];
    for (const t of list) {
      const values = keys.map(k => t[k] || '');
      const key = JSON.stringify(values);
      if (!groups.has(key)) groups.set(key, { values, filters: Object.fromEntries(keys.map((k, i) => [k, values[i]])), tasks: [] });
      groups.get(key).tasks.push(t);
    }
    return Array.from(groups.values()).map(g => ({ ...g, ...summarize(g.tasks, now) }))
      .sort((a, b) => b.pending - a.pending || b.total - a.total || a.values.join('').localeCompare(b.values.join(''), 'zh-CN'));
  }
  function normalizeSettings(s) {
    s = s && typeof s === 'object' ? s : {};
    const categories = Array.isArray(s.categories) ? [...new Set(s.categories.filter(x => typeof x === 'string' && x.trim() && x.trim().length <= 30).map(x => x.trim()))].slice(0, 100) : [];
    return { theme: ['system', 'light', 'dark'].includes(s.theme) ? s.theme : 'system', weekStart: s.weekStart === 0 ? 0 : 1, categories };
  }
  function normalizeTasks(list) {
    if (!Array.isArray(list) || list.length > 10000) throw new Error('任务列表无效或超过 10000 条');
    const ids = new Set();
    return list.map(t => {
      if (!t || typeof t.title !== 'string' || !t.title.trim() || t.title.length > 80 || !validDate(t.date)) throw new Error('任务名称或日期无效');
      if (t.note != null && (typeof t.note !== 'string' || t.note.length > 2000)) throw new Error('任务描述无效或超过 2000 字');
      for (const key of ['category', 'vendor', 'assignee']) {
        if (t[key] != null && (typeof t[key] !== 'string' || t[key].length > (key === 'category' ? 30 : 60))) throw new Error('分类、厂商或负责人无效或过长');
      }
      for (const key of ['proposedAt', 'completedAt']) {
        if (t[key] != null && t[key] !== '' && !validDateTime(t[key])) throw new Error('提出或完成时间无效');
      }
      if (t.expectedAt && !validDate(t.expectedAt) && !validDateTime(t.expectedAt)) throw new Error('期望完成日期无效');
      if (t.time && (typeof t.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.time))) throw new Error('任务时间无效');
      const id = t.id == null ? uid() : t.id;
      if (!safeId(id) || ids.has(id)) throw new Error('任务标识无效或重复');
      ids.add(id);
      if (t.done != null && typeof t.done !== 'boolean') throw new Error('完成状态无效');
      if (t.subtasks != null && (!Array.isArray(t.subtasks) || t.subtasks.length > 100)) throw new Error('子任务列表无效');
      const subIds = new Set();
      const subtasks = (t.subtasks || []).map(s => {
        if (!s || typeof s.title !== 'string' || !s.title.trim() || s.title.length > 60 || (s.done != null && typeof s.done !== 'boolean')) throw new Error('子任务无效');
        const sid = s.id == null ? uid() : s.id;
        if (!safeId(sid) || subIds.has(sid)) throw new Error('子任务标识无效或重复');
        subIds.add(sid);
        return { id: sid, title: s.title.trim(), done: !!s.done };
      });
      const progress = t.progress == null ? 0 : t.progress;
      if (!Number.isInteger(progress) || progress < 0 || progress > 100) throw new Error('进度必须为 0 至 100');
      const item = { id, title: t.title.trim(), note: t.note || '', date: t.date, time: t.time || '',
        priority: ['high', 'medium', 'low'].includes(t.priority) ? t.priority : 'medium',
        repeat: ['daily', 'weekly', 'monthly'].includes(t.repeat) ? t.repeat : 'none',
        subtasks, done: !!t.done, progress, createdAt: Number.isFinite(t.createdAt) ? t.createdAt : Date.now(),
        category: (t.category || '').trim(), vendor: (t.vendor || '').trim(), assignee: (t.assignee || '').trim(),
        proposedAt: proposedAt(t), expectedAt: (t.expectedAt || '').slice(0, 10), completedAt: t.done ? t.completedAt || '' : '' };
      for (const key of ['repeatSeriesId', 'repeatFromId', 'repeatNextId']) {
        if (t[key] != null) { if (!safeId(t[key])) throw new Error('重复任务标识无效'); item[key] = t[key]; }
      }
      if (Number.isInteger(t.repeatAnchorDay) && t.repeatAnchorDay >= 1 && t.repeatAnchorDay <= 31) item.repeatAnchorDay = t.repeatAnchorDay;
      item.progress = item.done ? 100 : 0;
      return item;
    });
  }
  function toggleTask(list, id, now = Date.now()) {
    const next = JSON.parse(JSON.stringify(list));
    const t = next.find(t => t.id === id);
    if (!t) return next;
    t.done = !t.done;
    t.completedAt = t.done ? localDateTime(now) : '';
    t.progress = t.done ? 100 : 0;
    return next;
  }
  function normalizeIdeas(list) {
    if (!Array.isArray(list) || list.length > 10000) throw new Error('随想列表无效或超过 10000 条');
    const ids = new Set();
    return list.map(item => {
      if (!item || typeof item.content !== 'string' || !item.content.trim() || item.content.length > 10000) throw new Error('随想内容不能为空或超过 10000 字');
      const id = item.id == null ? uid() : item.id;
      if (!safeId(id) || ids.has(id)) throw new Error('随想标识无效或重复');
      ids.add(id);
      if (item.taskId && !safeId(item.taskId)) throw new Error('随想关联任务无效');
      if (item.taskTitle != null && (typeof item.taskTitle !== 'string' || item.taskTitle.length > 80)) throw new Error('随想关联任务名称无效');
      for (const key of ['createdAt','updatedAt']) if (item[key] && !validDateTime(item[key])) throw new Error('随想记录时间无效');
      const createdAt = item.createdAt || localDateTime();
      return {id,content:item.content.trim(),taskId:item.taskId || '',taskTitle:item.taskTitle || '',createdAt,updatedAt:item.updatedAt || createdAt};
    });
  }
  function validateBackup(data) {
    if (!Array.isArray(data) && (!data || typeof data !== 'object' || (data.app != null && data.app !== '每日任务') || (data.version != null && ![1, 2, 3].includes(data.version)))) throw new Error('备份类型或版本不支持');
    return { tasks: normalizeTasks(Array.isArray(data) ? data : data.tasks), settings: !Array.isArray(data) && data.settings ? normalizeSettings(data.settings) : null,
      ideas: !Array.isArray(data) && data.ideas != null ? normalizeIdeas(data.ideas) : null };
  }
  function mergeBackup(currentTasks, currentSettings, backup, currentIdeas = []) {
    const ids = new Set(currentTasks.map(t => t.id));
    const added = backup.tasks.filter(t => !ids.has(t.id));
    if (currentTasks.length + added.length > 10000) throw new Error('合并后超过 10000 条任务，未导入');
    const settings = normalizeSettings({...currentSettings, categories:[...(currentSettings.categories || []), ...(backup.settings ? backup.settings.categories : [])]});
    const ideaIds = new Set(currentIdeas.map(i=>i.id));
    const addedIdeas = (backup.ideas || []).filter(i=>!ideaIds.has(i.id));
    if (currentIdeas.length + addedIdeas.length > 10000) throw new Error('合并后超过 10000 条随想，未导入');
    return {tasks:currentTasks.concat(added), settings, added:added.length, kept:backup.tasks.length-added.length,
      ideas:currentIdeas.concat(addedIdeas),addedIdeas:addedIdeas.length};
  }
  return { uid, validDate, addDays, normalizeTasks, normalizeSettings, normalizeIdeas, toggleTask, validateBackup, mergeBackup,
    localDateTime, validDateTime, proposedAt, compareProposed, elapsedMs, durationLabel, expectedDeadline, isOverdue, rangeFor, filterTasks, summarize, groupTasks };
});
