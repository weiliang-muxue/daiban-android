/* 每日任务 - 本地任务记录应用 */
(function () {
  'use strict';

  const Core = window.TaskCore;
  let startupError = '';
  const TASKS_KEY = 'daily_tasks_v1';
  const SETTINGS_KEY = 'daily_settings_v1';
  const PRIORITY = { high: '高', medium: '中', low: '低' };
  const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  let tasks = load(TASKS_KEY, []);
  let settings = load(SETTINGS_KEY, { theme: 'system', weekStart: 1 });
  let state = {
    tab: 'tasks',
    view: 'day',
    cursor: todayStr(),
    filter: 'all',
    editingId: null,
    formPriority: 'medium',
    formRepeat: 'none',
    draftSubtasks: []
  };

  /* ---------- 基础工具 ---------- */
  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      startupError = '本地数据读取失败，原数据未被覆盖。请从备份恢复。';
      return fallback;
    }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { alert('保存失败：存储空间不足或不可用，本次修改未保存。请先导出备份。'); return false; }
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function todayStr() { return fmtDate(new Date()); }
  function parseDate(s) {
    const p = String(s).split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }
  function fmtDate(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function addDays(s, n) {
    const d = parseDate(s);
    d.setDate(d.getDate() + n);
    return fmtDate(d);
  }
  function weekday(s) { return WEEKDAYS[parseDate(s).getDay()]; }
  function mdLabel(s) {
    const d = parseDate(s);
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }
  function uid() {
    return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function weekStart() { return settings.weekStart == null ? 1 : settings.weekStart; }
  function startOfWeek(s) {
    const diff = (parseDate(s).getDay() - weekStart() + 7) % 7;
    return addDays(s, -diff);
  }

  // Preserve the v1 storage key so an in-place APK upgrade retains all tasks.
  try { tasks = Core.normalizeTasks(tasks); }
  catch (e) { tasks = []; startupError = '本地数据格式异常，原数据未被覆盖。请从备份恢复。'; }
  settings = Core.normalizeSettings(settings);
  function commitTasks(next) {
    if (startupError) { alert(startupError); return false; }
    if (!save(TASKS_KEY, next)) return false;
    tasks = next;
    return true;
  }

  /* ---------- 数据派生 ---------- */
  function tasksOn(date) {
    return tasks.filter(function (t) { return t.date === date; });
  }
  function infoOf(date) {
    const list = tasksOn(date);
    const done = list.filter(function (t) { return t.done; }).length;
    return {
      total: list.length,
      done: done,
      pct: list.length ? Math.round(done / list.length * 100) : 0
    };
  }
  function sortTasks(list) {
    return list.slice().sort(function (a, b) {
      if (!!a.done !== !!b.done) return a.done ? 1 : -1;
      const p = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
      if (p) return p;
      return (a.time || '99:99').localeCompare(b.time || '99:99');
    });
  }
  function calcStreak() {
    let d = todayStr();
    if (infoOf(d).total === 0 || infoOf(d).done < infoOf(d).total) d = addDays(d, -1);
    let n = 0;
    for (let i = 0; i < 365; i++) {
      const info = infoOf(d);
      if (info.total > 0 && info.done === info.total) { n++; d = addDays(d, -1); } else break;
    }
    return n;
  }

  /* ---------- 完成状态图标 ---------- */
  function statusIcon(info, small) {
    const label = info.total ? '已完成 ' + info.done + '/' + info.total : '无任务';
    const a11y = ' role="img" aria-label="' + label + '"';
    const size = small ? 14 : 22;
    const r = small ? 6 : 9;
    const c = 2 * Math.PI * r;
    const center = small ? 7 : 11;
    if (info.total === 0) {
      return '<span class="status-icon si-empty"' + a11y + '><svg viewBox="0 0 ' + size + ' ' + size + '"><circle cx="' + center + '" cy="' + center + '" r="' + (small ? 1.8 : 3) + '" fill="currentColor"/></svg></span>';
    }
    if (info.done === info.total) {
      const check = small
        ? 'M4.7 7 L6.2 8.5 L9.3 5.3'
        : 'M7.6 11 L9.8 13.2 L14.2 8.6';
      return '<span class="status-icon si-done"' + a11y + '><svg viewBox="0 0 ' + size + ' ' + size + '"><circle cx="' + center + '" cy="' + center + '" r="' + r + '" fill="currentColor"/><path d="' + check + '" fill="none" stroke="#fff" stroke-width="' + (small ? 1.6 : 2) + '" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
    }
    const dash = (info.done / info.total) * c;
    return '<span class="status-icon si-partial"' + a11y + '><svg viewBox="0 0 ' + size + ' ' + size + '">' +
      '<circle cx="' + center + '" cy="' + center + '" r="' + r + '" fill="none" stroke="currentColor" stroke-opacity=".22" stroke-width="' + (small ? 2 : 3) + '"/>' +
      '<circle cx="' + center + '" cy="' + center + '" r="' + r + '" fill="none" stroke="currentColor" stroke-width="' + (small ? 2 : 3) + '" stroke-linecap="round" stroke-dasharray="' + dash.toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 ' + center + ' ' + center + ')"/></svg></span>';
  }

  /* ---------- 公共片段 ---------- */
  function dateNav(prev, next, title, sub) {
    return '<div class="date-nav">' +
      '<button class="nav-arrow" data-act="prev" aria-label="上一个">' +
      '<svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="m14.7 5.3-6.7 6.7 6.7 6.7 1.4-1.4L10.5 12l5.6-5.3z"/></svg></button>' +
      '<label class="date-label"><strong>' + title + '</strong><small>' + sub + ' · 选择日期</small>' +
      '<input id="jumpDate" aria-label="跳转到日期" type="date" min="1900-01-01" max="9999-12-31" value="' + state.cursor + '"></label>' +
      '<button class="nav-arrow" data-act="next" aria-label="下一个">' +
      '<svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="m9.3 5.3-1.4 1.4 5.6 5.3-5.6 5.3 1.4 1.4 6.7-6.7z"/></svg></button>' +
      '</div>';
  }

  function emptyBlock(title, sub) {
    return '<div class="empty">' +
      '<svg viewBox="0 0 24 24" width="52" height="52"><path fill="currentColor" d="M19 3h-1V1h-2v2H8V1H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 16H5V9h14v10zm0-12H5V5h14v2z"/></svg>' +
      '<h3>' + escapeHtml(title) + '</h3><p>' + escapeHtml(sub) + '</p></div>';
  }

  /* ---------- 日视图 ---------- */
  function renderDay() {
    const d = state.cursor;
    const info = infoOf(d);
    const list = sortTasks(tasksOn(d));
    const filtered = list.filter(function (t) {
      return state.filter === 'all' || (state.filter === 'pending' ? !t.done : t.done);
    });
    const C = 2 * Math.PI * 34;
    const offset = C * (1 - info.pct / 100);
    const streak = calcStreak();

    let msg;
    if (info.total === 0) msg = '这一天还没有安排任务';
    else if (info.pct === 100) msg = '全部任务已完成！';
    else msg = '还有 ' + (info.total - info.done) + ' 项待完成';

    let html = dateNav(addDays(d, -1), addDays(d, 1), mdLabel(d), parseDate(d).getFullYear() + '年 · ' + weekday(d) + (d === todayStr() ? ' · 今天' : ''));

    html += '<div class="progress-card">' +
      '<div class="ring-wrap">' +
      '<svg viewBox="0 0 82 82" width="82" height="82">' +
      '<circle class="ring-track" cx="41" cy="41" r="34"/>' +
      '<circle class="ring-bar" cx="41" cy="41" r="34" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '"/>' +
      '</svg><div class="ring-center"><b>' + info.pct + '%</b><span>' + info.done + '/' + info.total + '</span></div></div>' +
      '<div class="progress-info"><h3>' + msg + '</h3><p>共 ' + info.total + ' 项任务 · 已完成 ' + info.done + ' 项</p>' +
      (streak > 0 ? '<div class="streak-line">连续达标 ' + streak + ' 天，保持住！</div>' : '') +
      '</div></div>';

    html += '<div class="filter-row">' +
      ['all:全部', 'pending:待办', 'done:已完成'].map(function (x) {
        const p = x.split(':');
        return '<button class="filter-chip' + (state.filter === p[0] ? ' active' : '') + '" data-filter="' + p[0] + '">' + p[1] + '</button>';
      }).join('') + '</div>';

    if (!filtered.length) {
      html += emptyBlock(
        state.filter === 'all' ? '这一天还没有任务' : '没有符合条件的任务',
        '点击右下角 + 添加一条任务'
      );
    } else {
      html += '<div class="task-list">' + filtered.map(function (t) {
        const tag = PRIORITY[t.priority] || '中';
        return '<article class="task-card' + (t.done ? ' done' : '') + '" data-priority="' + (t.priority || 'medium') + '">' +
          '<button class="task-check' + (t.done ? ' done' : '') + '" data-toggle="' + t.id + '" aria-label="切换完成状态" aria-pressed="' + !!t.done + '">' +
          '<svg viewBox="0 0 24 24" width="17" height="17"><path fill="currentColor" d="m9.6 16.2-3.5-3.5-1.4 1.4 4.9 4.9 9.2-9.2-1.4-1.4z"/></svg></button>' +
          '<div class="task-body"><div class="task-title">' + escapeHtml(t.title) + '</div>' +
          '<div class="task-meta"><span class="tag"><i class="dot dot-' + (t.priority || 'medium') + '"></i>' + tag + '优先</span>' +
          (t.time ? '<span class="tag tag-time">' + escapeHtml(t.time) + '</span>' : '') + '</div>' +
          (t.subtasks && t.subtasks.length ? '<span class="tag"><i class="dot dot-low"></i>子任务 ' + t.subtasks.filter(function (s) { return s.done; }).length + '/' + t.subtasks.length + '</span>' : '') +
          (t.repeat && t.repeat !== 'none' ? '<span class="tag">' + ({ daily: '每天', weekly: '每周', monthly: '每月' }[t.repeat] || '') + '重复</span>' : '') +
          (!t.done && Core.progressOf(t) > 0 ? '<div class="task-progress" role="progressbar" aria-label="任务进度" aria-valuenow="' + Core.progressOf(t) + '" aria-valuemin="0" aria-valuemax="100"><span style="width:' + Core.progressOf(t) + '%"></span></div><small class="progress-caption">进度 ' + Core.progressOf(t) + '%</small>' : '') +
          (t.note ? '<div class="task-note">' + escapeHtml(t.note) + '</div>' : '') +
          '</div>' +
          '<button class="task-edit" data-edit="' + t.id + '" aria-label="编辑任务">' +
          '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="m14.1 5.6 4.3 4.3-9.5 9.5H4.6v-4.3zm2.8-2.8a1 1 0 0 1 1.4 0l2.9 2.9a1 1 0 0 1 0 1.4l-2.1 2.1-4.3-4.3z"/></svg></button>' +
          '</article>';
      }).join('') + '</div>';
    }
    return html;
  }

  /* ---------- 周视图 ---------- */
  function renderWeek() {
    const start = startOfWeek(state.cursor);
    const days = [];
    for (let i = 0; i < 7; i++) days.push(addDays(start, i));
    const end = days[6];
    let totalDone = 0, totalTasks = 0;
    days.forEach(function (d) { const i = infoOf(d); totalDone += i.done; totalTasks += i.total; });

    let html = dateNav(addDays(start, -7), addDays(start, 7), mdLabel(start) + ' - ' + mdLabel(end),
      parseDate(start).getFullYear() + '年 · 该周完成 ' + totalDone + '/' + totalTasks + ' 项');

    html += '<div class="week-strip">' + days.map(function (d) {
      const info = infoOf(d);
      const cls = ['day-cell'];
      if (d === state.cursor) cls.push('selected');
      if (d === todayStr()) cls.push('today');
      return '<button class="' + cls.join(' ') + '" data-pick="' + d + '">' +
        '<span class="wd">' + weekday(d).slice(1) + '</span>' +
        '<span class="dn">' + parseDate(d).getDate() + '</span>' +
        statusIcon(info) +
        '<span class="cnt">' + (info.total ? info.done + '/' + info.total : '—') + '</span>' +
        '</button>';
    }).join('') + '</div>';

    html += '<div class="chart-card"><h3>每日完成率</h3><div class="bar-chart">' +
      days.map(function (d) {
        const info = infoOf(d);
        const isToday = d === todayStr();
        return '<div class="bar-col">' +
          '<span class="bar-pct">' + (info.total ? info.pct + '%' : '') + '</span>' +
          '<div class="bar-track"><div class="bar-fill' + (info.pct === 100 && info.total ? ' full' : '') + '" style="height:' + info.pct + '%"></div></div>' +
          '<span>' + (isToday ? '今' : weekday(d).slice(1)) + '</span></div>';
      }).join('') + '</div>' +
      '<div class="legend"><span><i style="background:var(--primary)"></i>进行中</span><span><i style="background:var(--success)"></i>全部完成</span></div>' +
      '</div>';
    return html;
  }

  /* ---------- 月视图 ---------- */
  function renderMonth() {
    const cur = parseDate(state.cursor);
    const y = cur.getFullYear(), m = cur.getMonth();
    const first = new Date(y, m, 1);
    const diff = (first.getDay() - weekStart() + 7) % 7;
    const gridStart = addDays(fmtDate(first), -diff);
    let monthDone = 0, monthTotal = 0;

    let html = dateNav(fmtDate(new Date(y, m - 1, 1)), fmtDate(new Date(y, m + 1, 1)),
      y + '年' + (m + 1) + '月', '<span style="display:none">' + fmtDate(new Date(y, m, 1)) + '</span>' + mdLabel(state.cursor));

    html += '<div class="month-grid">' +
      '<div class="month-weekdays">' + (function () {
        const names = [];
        for (let i = 0; i < 7; i++) names.push(WEEKDAYS[(weekStart() + i) % 7]);
        return names.map(function (n) { return '<span>' + n + '</span>'; }).join('');
      })() + '</div><div class="month-days">';

    for (let i = 0; i < 42; i++) {
      const d = addDays(gridStart, i);
      const info = infoOf(d);
      const inMonth = parseDate(d).getMonth() === m;
      if (inMonth) { monthDone += info.done; monthTotal += info.total; }
      const cls = ['month-day'];
      if (!inMonth) cls.push('other');
      if (d === state.cursor) cls.push('selected');
      if (d === todayStr()) cls.push('today');
      html += '<button class="' + cls.join(' ') + '" data-pick="' + d + '">' +
        '<span class="md-num">' + parseDate(d).getDate() + '</span>' +
        statusIcon(info, true) + '</button>';
    }
    html += '</div></div>';

    const pct = monthTotal ? Math.round(monthDone / monthTotal * 100) : 0;
    html += '<div class="chart-card"><h3>当月概览</h3>' +
      '<div class="stat-grid" style="margin-bottom:0">' +
      '<div class="stat-card a"><div class="num">' + monthTotal + '</div><div class="lbl">当月任务</div></div>' +
      '<div class="stat-card b"><div class="num">' + monthDone + '</div><div class="lbl">已完成</div></div>' +
      '</div><div class="legend"><span>完成率 <strong style="color:var(--text)">' + pct + '%</strong></span>' +
      '<span><i style="background:var(--success)"></i>全部完成</span><span><i style="background:var(--warning)"></i>部分完成</span></div></div>';
    return html;
  }

  /* ---------- 统计页 ---------- */
  function renderStats() {
    const total = tasks.length;
    const done = tasks.filter(function (t) { return t.done; }).length;
    const pending = total - done;
    const pct = total ? Math.round(done / total * 100) : 0;
    const streak = calcStreak();
    const today = infoOf(todayStr());

    let html = '<div class="stat-grid">' +
      '<div class="stat-card a"><div class="num">' + total + '</div><div class="lbl">全部任务</div></div>' +
      '<div class="stat-card b"><div class="num">' + done + '</div><div class="lbl">已完成</div></div>' +
      '<div class="stat-card c"><div class="num">' + pending + '</div><div class="lbl">待完成</div></div>' +
      '<div class="stat-card d"><div class="num">' + streak + '</div><div class="lbl">连续达标天数</div></div>' +
      '</div>';

    html += '<div class="chart-card"><h3>今日进度 · ' + today.done + '/' + today.total + '</h3>' +
      '<div class="bar-chart">' + [0, 1, 2, 3, 4, 5, 6].map(function (i) {
        const d = addDays(todayStr(), i - 6);
        const info = infoOf(d);
        return '<div class="bar-col"><span class="bar-pct">' + (info.total ? info.pct + '%' : '') + '</span>' +
          '<div class="bar-track"><div class="bar-fill' + (info.pct === 100 && info.total ? ' full' : '') + '" style="height:' + info.pct + '%"></div></div>' +
          '<span>' + (i === 6 ? '今' : weekday(d).slice(1)) + '</span></div>';
      }).join('') + '</div></div>';

    html += '<h3 class="section-title">优先级分布</h3><div class="chart-card">';
    ['high', 'medium', 'low'].forEach(function (p) {
      const n = tasks.filter(function (t) { return t.priority === p; }).length;
      const w = total ? Math.round(n / total * 100) : 0;
      const color = p === 'high' ? 'danger' : p === 'medium' ? 'warning' : 'success';
      html += '<div class="progress-row"><div class="head">' +
        '<span><i class="dot dot-' + p + '"></i> ' + PRIORITY[p] + '优先级</span>' +
        '<strong>' + n + ' 项</strong></div>' +
        '<div class="track"><div class="fill" style="width:' + w + '%;background:var(--' + color + ')"></div></div></div>';
    });
    html += '</div>';

    html += '<div style="text-align:center;margin-top:18px;font-size:13px;color:var(--text-2)">总完成率 <strong style="color:var(--primary);font-size:17px">' + pct + '%</strong></div>';
    return html;
  }

  /* ---------- 设置页 ---------- */
  function renderSettings() {
    const theme = settings.theme || 'system';
    const ws = weekStart();
    return '<div class="settings-group">' +
      '<div class="setting-row"><span class="label">外观主题</span><div class="seg" data-seg="theme">' +
      [['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']].map(function (x) {
        return '<button data-val="' + x[0] + '" class="' + (theme === x[0] ? 'active' : '') + '">' + x[1] + '</button>';
      }).join('') + '</div></div>' +
      '<div class="setting-row"><span class="label">每周起始</span><div class="seg" data-seg="weekStart">' +
      [['1', '周一'], ['0', '周日']].map(function (x) {
        return '<button data-val="' + x[0] + '" class="' + (String(ws) === x[0] ? 'active' : '') + '">' + x[1] + '</button>';
      }).join('') + '</div></div>' +
      '</div>' +
      '<div class="settings-group">' +
      '<button class="setting-row link-row" data-act="export"><span class="label">导出数据备份</span><span class="value">JSON ›</span></button>' +
      '<button class="setting-row link-row" data-act="import"><span class="label">导入数据备份</span><span class="value">JSON ›</span></button>' +
      '<button class="setting-row danger-row" data-act="clear"><span class="label">清空全部任务</span><span class="value">›</span></button>' +
      '</div>' +
      '<div class="about-card"><div class="logo">✓</div><strong>每日任务</strong><br>' +
      '离线使用 · 无广告 · 无账号<br>版本 1.1.0 · 适配手机屏幕<br>时间仅用于记录，不发送提醒。<br>卸载会删除本地数据，请定期导出备份。</div>';
  }

  /* ---------- 渲染入口 ---------- */
  function render(resetScroll) {
    const main = document.getElementById('main');
    const prevScroll = main.scrollTop;
    const isTasks = state.tab === 'tasks';
    document.getElementById('viewTabs').hidden = !isTasks;
    document.getElementById('fab').hidden = !isTasks;
    document.querySelectorAll('.nav-item').forEach(function (b) {
      b.classList.toggle('active', b.dataset.nav === state.tab);
    });
    document.querySelectorAll('.tab').forEach(function (b) {
      const on = b.dataset.view === state.view;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    if (state.tab === 'tasks') {
      main.innerHTML = state.view === 'day' ? renderDay() : state.view === 'week' ? renderWeek() : renderMonth();
    } else if (state.tab === 'stats') {
      main.innerHTML = renderStats();
    } else {
      main.innerHTML = renderSettings();
    }
    if (startupError) main.insertAdjacentHTML('afterbegin', '<div class="error-banner" role="alert">' + escapeHtml(startupError) + '</div>');
    main.scrollTop = resetScroll ? 0 : prevScroll;
  }

  /* ---------- 弹层 ---------- */
  function openSheet(task) {
    state.editingId = task ? task.id : null;
    state.formPriority = task ? (task.priority || 'medium') : 'medium';
    state.formRepeat = task ? (task.repeat || 'none') : 'none';
    state.draftSubtasks = task && Array.isArray(task.subtasks) ? task.subtasks.map(function (s) { return { id: s.id || uid(), title: s.title, done: !!s.done }; }) : [];
    document.getElementById('sheetTitle').textContent = task ? '编辑任务' : '新建任务';
    document.getElementById('fTitle').value = task ? task.title : '';
    document.getElementById('fNote').value = task ? (task.note || '') : '';
    document.getElementById('fDate').value = task ? task.date : state.cursor;
    document.getElementById('fTime').value = task ? (task.time || '') : '';
    document.getElementById('fProgress').value = task ? Core.progressOf(task) : 0;
    document.getElementById('fSubtask').value = '';
    document.getElementById('btnDelete').hidden = !task;
    syncPriorityChips();
    syncRepeatChips();
    renderSubtasks();
    document.getElementById('sheetBackdrop').hidden = false;
    document.getElementById('taskSheet').hidden = false;
    document.body.style.overflow = 'hidden';
    setTimeout(function () { document.getElementById('fTitle').focus(); }, 120);
  }
  function closeSheet() {
    document.getElementById('sheetBackdrop').hidden = true;
    document.getElementById('taskSheet').hidden = true;
    document.body.style.overflow = '';
    state.editingId = null;
  }
  function syncPriorityChips() {
    document.querySelectorAll('#priorityChips .chip').forEach(function (b) {
      b.classList.toggle('selected', b.dataset.priority === state.formPriority);
    });
  }
  function syncRepeatChips() {
    document.querySelectorAll('#repeatChips .chip').forEach(function (b) {
      b.classList.toggle('selected', b.dataset.repeat === state.formRepeat);
    });
  }
  function renderSubtasks() {
    var box = document.getElementById('subtaskList');
    updateProgressInput();
    if (!state.draftSubtasks.length) { box.innerHTML = ''; return; }
    box.innerHTML = state.draftSubtasks.map(function (s) {
      return '<div class="subtask-item' + (s.done ? ' done' : '') + '">' +
        '<button type="button" class="st-check' + (s.done ? ' done' : '') + '" data-st-toggle="' + s.id + '" aria-label="切换子任务完成状态" aria-pressed="' + s.done + '">' +
        '<svg viewBox="0 0 24 24"><path fill="currentColor" d="m9.6 16.2-3.5-3.5-1.4 1.4 4.9 4.9 9.2-9.2-1.4-1.4z"/></svg></button>' +
        '<span class="st-title">' + escapeHtml(s.title) + '</span>' +
        '<button type="button" class="st-del" data-st-del="' + s.id + '" aria-label="删除子任务">×</button></div>';
    }).join('');
  }
  function addSubtask() {
    var input = document.getElementById('fSubtask');
    var title = input.value.trim();
    if (!title) return;
    if (state.draftSubtasks.length >= 100) { toast('每条任务最多 100 个子任务'); return; }
    state.draftSubtasks.push({ id: uid(), title: title, done: false });
    input.value = '';
    renderSubtasks();
    input.focus();
  }
  function openSearch() {
    document.getElementById('sheetBackdrop').hidden = false;
    document.getElementById('searchSheet').hidden = false;
    document.getElementById('searchInput').value = '';
    document.getElementById('searchResults').innerHTML = '<div class="search-empty">输入关键词开始搜索</div>';
    document.body.style.overflow = 'hidden';
    setTimeout(function () { document.getElementById('searchInput').focus(); }, 120);
  }
  function closeSearch() {
    document.getElementById('sheetBackdrop').hidden = true;
    document.getElementById('searchSheet').hidden = true;
    document.body.style.overflow = '';
  }
  function runSearch(q) {
    const key = q.trim().toLowerCase();
    const box = document.getElementById('searchResults');
    if (!key) { box.innerHTML = '<div class="search-empty">输入关键词开始搜索</div>'; return; }
    const found = tasks.filter(function (t) {
      return (t.title + ' ' + (t.note || '')).toLowerCase().indexOf(key) >= 0;
    }).sort(function (a, b) { return b.date.localeCompare(a.date); });
    if (!found.length) { box.innerHTML = '<div class="search-empty">没有找到相关任务</div>'; return; }
    box.innerHTML = found.slice(0, 60).map(function (t) {
      return '<button class="search-item" data-search-id="' + t.id + '">' +
        '<div class="si-title">' + escapeHtml(t.title) + '</div>' +
        '<div class="si-meta">' + t.date + ' · ' + (t.done ? '已完成' : '待办') + '</div></button>';
    }).join('');
  }
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () { el.classList.remove('show'); }, 1900);
  }

  /* ---------- 主题 ---------- */
  function applyTheme() {
    const t = settings.theme || 'system';
    const dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#14161D' : '#4A67E8');
    if (window.AndroidBackup) window.AndroidBackup.setDarkMode(dark);
  }

  /* ---------- 事件绑定 ---------- */
  document.getElementById('viewTabs').addEventListener('click', function (e) {
    const tab = e.target.closest('.tab');
    if (!tab) return;
    state.view = tab.dataset.view;
    render(true);
  });

  document.getElementById('bottomNav').addEventListener('click', function (e) {
    const btn = e.target.closest('.nav-item');
    if (!btn) return;
    state.tab = btn.dataset.nav;
    render(true);
  });

  document.getElementById('btnToday').addEventListener('click', function () {
    state.cursor = todayStr();
    state.tab = 'tasks';
    state.view = 'day';
    render(true);
    toast('已回到今天');
  });

  document.getElementById('fab').addEventListener('click', function () { openSheet(null); });
  document.getElementById('sheetClose').addEventListener('click', closeSheet);
  document.getElementById('btnSearch').addEventListener('click', openSearch);
  document.getElementById('searchClose').addEventListener('click', closeSearch);
  document.getElementById('sheetBackdrop').addEventListener('click', function () { closeSheet(); closeSearch(); });
  document.getElementById('searchInput').addEventListener('input', function (e) { runSearch(e.target.value); });
  document.getElementById('searchResults').addEventListener('click', function (e) {
    const item = e.target.closest('[data-search-id]');
    if (!item) return;
    const t = tasks.find(function (x) { return x.id === item.dataset.searchId; });
    if (!t) return;
    closeSearch();
    state.tab = 'tasks';
    state.view = 'day';
    state.cursor = t.date;
    render(true);
  });

  document.getElementById('priorityChips').addEventListener('click', function (e) {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.formPriority = chip.dataset.priority;
    syncPriorityChips();
  });
  document.getElementById('repeatChips').addEventListener('click', function (e) {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.formRepeat = chip.dataset.repeat;
    syncRepeatChips();
  });
  document.getElementById('btnAddSubtask').addEventListener('click', addSubtask);
  document.getElementById('fSubtask').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); addSubtask(); }
  });
  document.getElementById('subtaskList').addEventListener('click', function (e) {
    const toggle = e.target.closest('[data-st-toggle]');
    if (toggle) {
      const s = state.draftSubtasks.find(function (x) { return x.id === toggle.dataset.stToggle; });
      if (s) { s.done = !s.done; renderSubtasks(); }
      return;
    }
    const del = e.target.closest('[data-st-del]');
    if (del) {
      state.draftSubtasks = state.draftSubtasks.filter(function (x) { return x.id !== del.dataset.stDel; });
      renderSubtasks();
    }
  });

  document.getElementById('taskForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (document.getElementById('fSubtask').value.trim()) addSubtask();
    const title = document.getElementById('fTitle').value.trim();
    const date = document.getElementById('fDate').value;
    if (!title || !Core.validDate(date)) return;
    const wasEditing = !!state.editingId;
    const original = tasks.find(t => t.id === state.editingId);
    const item = {
      ...(original || {}),
      id: state.editingId || uid(),
      title: title,
      note: document.getElementById('fNote').value.trim(),
      date: date,
      time: document.getElementById('fTime').value,
      priority: state.formPriority,
      repeat: state.formRepeat,
      subtasks: state.draftSubtasks.slice(),
      done: false,
      progress: Number(document.getElementById('fProgress').value),
      createdAt: original ? original.createdAt : Date.now()
    };
    item.done = item.subtasks.length ? item.subtasks.every(s => s.done) : item.progress === 100;
    item.progress = Core.progressOf(item);
    if (!original || original.date !== date || original.repeat !== item.repeat) item.repeatAnchorDay = parseDate(date).getDate();
    const next = tasks.map(t => t.id === item.id ? item : t);
    if (!wasEditing) next.push(item);
    const generated = Core.ensureNext(next, item);
    if (!commitTasks(next)) return;
    state.cursor = date;
    closeSheet();
    render(true);
    toast(generated ? '已完成，下次任务已生成' : wasEditing ? '任务已更新' : '任务已添加');
  });

  document.getElementById('btnDelete').addEventListener('click', function () {
    if (!state.editingId || !confirm('确定删除这条任务吗？')) return;
    if (!commitTasks(tasks.filter(function (t) { return t.id !== state.editingId; }))) return;
    closeSheet();
    render();
    toast('任务已删除');
  });

  document.getElementById('main').addEventListener('click', function (e) {
    const toggle = e.target.closest('[data-toggle]');
    if (toggle) {
      const t = tasks.find(function (x) { return x.id === toggle.dataset.toggle; });
      if (t) {
        const next = Core.toggleTask(tasks, t.id);
        const changed = next.find(x => x.id === t.id);
        const generated = next.length > tasks.length;
        if (!commitTasks(next)) return;
        render();
        toast(changed.done ? (generated ? '已完成，下次任务已生成' : '任务已完成') :
          changed.repeatNextId ? '已取消完成；已生成的下次任务保留' : '已取消完成');
      }
      return;
    }
    const edit = e.target.closest('[data-edit]');
    if (edit) {
      const t = tasks.find(function (x) { return x.id === edit.dataset.edit; });
      if (t) openSheet(t);
      return;
    }
    const filter = e.target.closest('[data-filter]');
    if (filter) { state.filter = filter.dataset.filter; render(); return; }
    const pick = e.target.closest('[data-pick]');
    if (pick) { state.cursor = pick.dataset.pick; state.view = 'day'; render(true); return; }
    const nav = e.target.closest('.date-nav [data-act]');
    if (nav) {
      const d = nav.dataset.act;
      if (state.view === 'day') state.cursor = addDays(state.cursor, d === 'prev' ? -1 : 1);
      else if (state.view === 'week') state.cursor = addDays(state.cursor, d === 'prev' ? -7 : 7);
      else {
        const cur = parseDate(state.cursor);
        state.cursor = fmtDate(new Date(cur.getFullYear(), cur.getMonth() + (d === 'prev' ? -1 : 1), 1));
      }
      render(true);
      return;
    }
    const seg = e.target.closest('[data-seg]');
    if (seg) {
      const btn = e.target.closest('button[data-val]');
      if (!btn) return;
      const next = { ...settings };
      if (seg.dataset.seg === 'theme') next.theme = btn.dataset.val;
      else next.weekStart = Number(btn.dataset.val);
      if (!save(SETTINGS_KEY, next)) return;
      settings = next;
      applyTheme();
      render();
      return;
    }
    const act = e.target.closest('[data-act]');
    if (act) {
      const a = act.dataset.act;
      if (a === 'export') exportData();
      else if (a === 'import') {
        if (window.AndroidBackup) window.AndroidBackup.importBackup();
        else document.getElementById('importFile').click();
      }
      else if (a === 'clear') {
        if (confirm('确定清空全部任务吗？此操作不可撤销。')) {
          if (!commitTasks([])) return;
          render(true);
          toast('已清空全部任务');
        }
      }
    }
  });

  /* ---------- 导入导出 ---------- */
  function exportData() {
    let raw;
    try { raw = startupError ? localStorage.getItem(TASKS_KEY) : null; }
    catch (e) { alert('无法读取本地存储'); return; }
    const payload = raw || JSON.stringify({ app: '每日任务', version: 2, exportedAt: new Date().toISOString(), tasks, settings }, null, 2);
    const filename = '每日任务备份-' + todayStr() + '.json';
    if (window.AndroidBackup) { window.AndroidBackup.exportBackup(filename, payload); return; }
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('已开始下载备份');
  }
  function importBackup(text) {
    try {
      const data = Core.validateBackup(JSON.parse(text));
      if (!confirm('备份包含 ' + data.tasks.length + ' 条任务。导入将覆盖当前任务，是否继续？')) return;
      const oldTasks = localStorage.getItem(TASKS_KEY), oldSettings = localStorage.getItem(SETTINGS_KEY);
      try {
        localStorage.setItem(TASKS_KEY, JSON.stringify(data.tasks));
        if (data.settings) localStorage.setItem(SETTINGS_KEY, JSON.stringify(data.settings));
      } catch (e) {
        if (oldTasks === null) localStorage.removeItem(TASKS_KEY); else localStorage.setItem(TASKS_KEY, oldTasks);
        if (oldSettings === null) localStorage.removeItem(SETTINGS_KEY); else localStorage.setItem(SETTINGS_KEY, oldSettings);
        throw new Error('存储空间不足，未导入');
      }
      tasks = data.tasks;
      if (data.settings) settings = data.settings;
      startupError = '';
      applyTheme(); state.cursor = todayStr(); render(true);
      toast('已导入 ' + tasks.length + ' 条任务');
    } catch (err) { alert('导入失败：' + err.message); }
  }
  window.receiveBackup = importBackup;
  window.backupResult = msg => toast(msg);
  document.getElementById('importFile').addEventListener('change', function (e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { alert('备份文件不能超过 5 MB'); return; }
    const reader = new FileReader();
    reader.onload = () => importBackup(reader.result);
    reader.onerror = () => alert('文件读取失败，请重试');
    reader.readAsText(file);
  });
  function updateProgressInput() {
    const input = document.getElementById('fProgress');
    input.disabled = state.draftSubtasks.length > 0;
    if (input.disabled) input.value = Core.progressOf({ subtasks: state.draftSubtasks });
    document.getElementById('progressValue').textContent = input.value + '%' + (input.disabled ? '（按子任务计算）' : '');
  }
  document.getElementById('fProgress').addEventListener('input', updateProgressInput);
  document.getElementById('main').addEventListener('change', function (e) {
    if (e.target.id === 'jumpDate' && Core.validDate(e.target.value)) { state.cursor = e.target.value; render(true); }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeSheet(); closeSearch(); }
  });

  /* ---------- 启动 ---------- */
  applyTheme();
  render(true);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
    if ((settings.theme || 'system') === 'system') applyTheme();
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) render();
  });
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () { /* 本地预览可忽略 */ });
    });
  }
})();
