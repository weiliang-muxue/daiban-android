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
  function nextRepeatDate(date, repeat, anchorDay) {
    if (repeat === 'daily') return addDays(date, 1);
    if (repeat === 'weekly') return addDays(date, 7);
    if (repeat !== 'monthly') return null;
    const d = parseDate(date);
    const last = new Date(d.getFullYear(), d.getMonth() + 2, 0).getDate();
    return fmtDate(new Date(d.getFullYear(), d.getMonth() + 1, Math.min(anchorDay || d.getDate(), last), 12));
  }
  function normalizeSettings(s) {
    s = s && typeof s === 'object' ? s : {};
    return { theme: ['system', 'light', 'dark'].includes(s.theme) ? s.theme : 'system', weekStart: s.weekStart === 0 ? 0 : 1 };
  }
  function normalizeTasks(list) {
    if (!Array.isArray(list) || list.length > 10000) throw new Error('任务列表无效或超过 10000 条');
    const ids = new Set();
    return list.map(t => {
      if (!t || typeof t.title !== 'string' || !t.title.trim() || t.title.length > 80 || !validDate(t.date)) throw new Error('任务名称或日期无效');
      if (t.note != null && (typeof t.note !== 'string' || t.note.length > 300)) throw new Error('任务备注无效');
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
        subtasks, done: !!t.done, progress, createdAt: Number.isFinite(t.createdAt) ? t.createdAt : Date.now() };
      for (const key of ['repeatSeriesId', 'repeatFromId', 'repeatNextId']) {
        if (t[key] != null) { if (!safeId(t[key])) throw new Error('重复任务标识无效'); item[key] = t[key]; }
      }
      if (Number.isInteger(t.repeatAnchorDay) && t.repeatAnchorDay >= 1 && t.repeatAnchorDay <= 31) item.repeatAnchorDay = t.repeatAnchorDay;
      if (item.done) { item.progress = 100; item.subtasks.forEach(s => { s.done = true; }); }
      return item;
    });
  }
  function progressOf(t) {
    if (t.done) return 100;
    if (t.subtasks && t.subtasks.length) return Math.round(100 * t.subtasks.filter(s => s.done).length / t.subtasks.length);
    return t.progress || 0;
  }
  // Remember the generated successor even if it is completed, edited or deleted.
  // Undoing a completion leaves that successor intact, and completing again is idempotent.
  function ensureNext(list, t) {
    if (!t.done || !t.repeat || t.repeat === 'none' || t.repeatNextId) return false;
    const existing = list.find(x => x.repeatFromId === t.id);
    if (existing) { t.repeatNextId = existing.id; return false; }
    t.repeatSeriesId = t.repeatSeriesId || t.id;
    t.repeatAnchorDay = t.repeatAnchorDay || parseDate(t.date).getDate();
    const date = nextRepeatDate(t.date, t.repeat, t.repeatAnchorDay);
    if (!validDate(date)) return false;
    const next = { ...t, id: uid(), date, done: false, progress: 0, createdAt: Date.now(), repeatFromId: t.id,
      subtasks: (t.subtasks || []).map(s => ({ id: uid(), title: s.title, done: false })) };
    delete next.repeatNextId;
    t.repeatNextId = next.id;
    list.push(next);
    return true;
  }
  function toggleTask(list, id) {
    const next = JSON.parse(JSON.stringify(list));
    const t = next.find(t => t.id === id);
    if (!t) return next;
    t.done = !t.done;
    t.progress = t.done ? 100 : 0;
    (t.subtasks || []).forEach(s => { s.done = t.done; });
    ensureNext(next, t);
    return next;
  }
  function validateBackup(data) {
    if (!Array.isArray(data) && (!data || typeof data !== 'object' || (data.app != null && data.app !== '每日任务') || (data.version != null && ![1, 2].includes(data.version)))) throw new Error('备份类型或版本不支持');
    return { tasks: normalizeTasks(Array.isArray(data) ? data : data.tasks), settings: !Array.isArray(data) && data.settings ? normalizeSettings(data.settings) : null };
  }
  return { uid, validDate, addDays, nextRepeatDate, normalizeTasks, normalizeSettings, progressOf, ensureNext, toggleTask, validateBackup };
});
