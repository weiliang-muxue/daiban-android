/* 每日任务 - 本地任务记录应用 */
(function () {
  'use strict';

  const Core = window.TaskCore;
  let startupError = '';
  const TASKS_KEY = 'daily_tasks_v1';
  const SETTINGS_KEY = 'daily_settings_v1';
  const IDEAS_KEY = 'daily_ideas_v1';
  const PRIORITY = { high: '高', medium: '中', low: '低' };
  const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  let tasks = load(TASKS_KEY, []);
  let settings = load(SETTINGS_KEY, { theme: 'system', weekStart: 1 });
  let ideas = load(IDEAS_KEY, []);
  let state = {
    tab: 'tasks',
    view: 'all', // 每次打开都从“全部”开始，不记忆上次视图
    cursor: todayStr(),
    filter: 'all',
    allLimit: 100,
    statsExpanded: false,
    category: null,
    importMode: 'merge',
    stats: { from: '', to: '', dateBasis: 'proposedAt', groupBy: 'vendor', category: null, vendor: null, assignee: null, status: 'all' },
    statsLimit: 100,
    editingId: null,
    editingIdeaId: null,
    ideaQuery: '',
    formPriority: 'medium',
    formProposedAt: ''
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
  try { ideas = Core.normalizeIdeas(ideas); }
  catch (e) { ideas = []; startupError = '本地随想格式异常，原数据未被覆盖。请从备份恢复。'; }
  function commitTasks(next) {
    if (startupError) { alert(startupError); return false; }
    if (!save(TASKS_KEY, next)) return false;
    tasks = next;
    return true;
  }
  function commitIdeas(next) {
    if (startupError) { alert(startupError); return false; }
    try { next = Core.normalizeIdeas(next); } catch(e) { alert(e.message); return false; }
    if (!save(IDEAS_KEY,next)) return false;
    ideas = next; return true;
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
      '<label class="date-label"><strong>' + title + '</strong><small>' + sub + '</small><span class="date-picker-cue">▦ 选择日期</span>' +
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

  /* ---------- 分类、业务字段与共享任务卡片 ---------- */
  function categoryNames() {
    return [...new Set([...(settings.categories || []), ...tasks.map(t => t.category || '').filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }
  function fieldNames(key) { return [...new Set(tasks.map(t => t[key] || '').filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN')); }
  function ageText(t) {
    if (new Date(Core.proposedAt(t)).getTime() > Date.now()) return '尚未到提出时间';
    return (t.done && t.completedAt ? '完成用时 ' : '已提出 ') + Core.durationLabel(Core.elapsedMs(t));
  }
  function timingHtml(t) {
    const overdue = Core.isOverdue(t);
    return '<div class="task-timing"><div>提出 ' + escapeHtml(Core.proposedAt(t).replace('T', ' ')) + '</div>' +
      (t.expectedAt ? '<div class="' + (overdue ? 'overdue-text' : '') + '">期望 ' + escapeHtml(t.expectedAt.replace('T', ' ')) +
        (overdue ? ' · 逾期 ' + Core.durationLabel(Date.now() - Core.expectedDeadline(t)) : '') + '</div>' : '') +
      '<div class="task-age" data-age-id="' + t.id + '">' + ageText(t) + '</div></div>';
  }
  function renderTaskCard(t, showDate) {
    return '<div class="swipe-row"><button class="swipe-delete" data-delete-task="'+t.id+'" tabindex="-1" aria-hidden="true">确认删除</button><article tabindex="0" data-open="' + t.id + '" aria-label="查看或编辑：' + escapeHtml(t.title) + '" class="task-card' + (t.done ? ' done' : '') + '" data-priority="' + (t.priority || 'medium') + '">' +
      '<button class="task-check' + (t.done ? ' done' : '') + '" data-toggle="' + t.id + '" aria-label="切换完成状态" aria-pressed="' + !!t.done + '">' +
      '<svg viewBox="0 0 24 24"><path fill="currentColor" d="m9.6 16.2-3.5-3.5-1.4 1.4 4.9 4.9 9.2-9.2-1.4-1.4z"/></svg></button>' +
      '<div class="task-body"><div class="task-title">' + escapeHtml(t.title) + '</div>' +
      '<div class="task-meta"><span class="tag"><i class="dot dot-' + t.priority + '"></i>' + (PRIORITY[t.priority] || '中') + '优先</span>' +
      (showDate ? '<span class="tag">记录 ' + t.date + '</span>' : '') +
      (showDate && t.category ? '<span class="tag">' + escapeHtml(t.category) + '</span>' : '') + '</div>' +
      '<div class="business-meta"><span>厂商 <b>' + escapeHtml(t.vendor || '未填写') + '</b></span><span>负责人 <b>' + escapeHtml(t.assignee || '未填写') + '</b></span></div>' +
      '<div class="task-compact-time"><span data-age-id="'+t.id+'">'+ageText(t)+'</span>'+(Core.isOverdue(t) ? '<span class="overdue-text">逾期 '+Core.durationLabel(Date.now()-Core.expectedDeadline(t))+'</span>' : '')+'</div></div></article></div>';
  }
  function renderCategories() {
    return '<div class="category-toolbar"><span class="filter-label">分类</span>' +
      '<button id="categoryFilter" class="category-select" data-act="choose-category" aria-label="选择分类"><span>'+escapeHtml(state.category === null ? '全部' : state.category)+'</span><span aria-hidden="true">▾</span></button>' +
      '<button class="text-btn" data-act="manage-categories">管理</button><button class="text-btn" data-act="new-category">＋ 新建</button></div>';
  }
  let choiceMode = '', choiceLimit = 50, choiceReturn = null;
  const fieldLabels = {category:'分类',vendor:'厂商',assignee:'负责人'};
  function refreshFieldChoices() {
    for (const key of Object.keys(fieldLabels)) {
      const count=(key==='category'?categoryNames():fieldNames(key)).length;
      document.getElementById(key+'Options').innerHTML=count ? '<button type="button" data-choose="'+key+'">选择已有'+fieldLabels[key]+'（'+count+'） ▾</button>' : '';
    }
  }
  function openChoices(mode) {
    choiceReturn=document.activeElement; if(choiceReturn instanceof HTMLElement)choiceReturn.blur();
    choiceMode=mode;choiceLimit=50;
    const sheet=document.getElementById('choiceSheet');sheet.dataset.mode=mode;
    document.getElementById('choiceTitle').textContent=mode==='manage'?'管理分类':mode==='filter'?'选择分类':'选择'+fieldLabels[mode];
    document.getElementById('choiceSearch').value='';
    document.getElementById('choiceSearch').placeholder='搜索'+(fieldLabels[mode]||'分类');
    document.getElementById('choiceHint').textContent=mode==='manage'?'删除分类会保留任务，任务可重新选择分类。':'选择一项即可；没有合适的，输入新名称后点“使用新'+(fieldLabels[mode]||'名称')+'”。';
    if(mode==='filter')document.getElementById('choiceHint').textContent='按分类查看任务，完成状态可在首页单独筛选。';
    document.getElementById('choiceBackdrop').hidden=false;sheet.hidden=false;document.body.style.overflow='hidden';
    ['appShell','taskSheet','ideaSheet','searchSheet'].forEach(id=>document.getElementById(id).setAttribute('inert',''));
    renderChoices();updateUndo();document.getElementById('choiceClose').focus({preventScroll:true});
  }
  function closeChoices() {
    document.getElementById('choiceSheet').hidden=true;document.getElementById('choiceBackdrop').hidden=true;
    ['appShell','taskSheet','ideaSheet','searchSheet'].forEach(id=>document.getElementById(id).removeAttribute('inert'));
    document.body.style.overflow=['taskSheet','ideaSheet','searchSheet'].some(id=>!document.getElementById(id).hidden)?'hidden':'';
    if(choiceReturn && choiceReturn.isConnected)choiceReturn.focus({preventScroll:true});
    choiceMode='';updateUndo();
  }
  function renderChoices() {
    const raw=document.getElementById('choiceSearch').value.trim(),query=raw.toLocaleLowerCase();
    const values=(['filter','manage','category'].includes(choiceMode)?categoryNames():fieldNames(choiceMode)).filter(v=>v.toLocaleLowerCase().includes(query));
    const field=fieldLabels[choiceMode]?document.getElementById('f'+choiceMode[0].toUpperCase()+choiceMode.slice(1)):null;
    const current=choiceMode==='filter'?state.category:field?field.value:null;
    let html=choiceMode==='filter'?'<button class="choice-option" data-choice-all aria-pressed="'+(current===null)+'">全部</button>':choiceMode!=='manage'?'<button class="choice-option" data-choice-value="" aria-pressed="'+(current==='')+'">不填写</button>':'';
    // 表单字段：搜索不到同名项时一步使用新名称（与在输入框直接填写等价），不必关闭选择器再重新输入
    if(field && raw && !values.includes(raw)){const name=raw.slice(0,field.maxLength>0?field.maxLength:60);html+='<button class="choice-option choice-new" data-choice-value="'+escapeHtml(name)+'" data-choice-new><span>使用新'+fieldLabels[choiceMode]+'：'+escapeHtml(name)+'</span></button>';}
    html+=values.slice(0,choiceLimit).map(v=>choiceMode==='manage'?'<div class="category-manage-row"><div><strong>'+escapeHtml(v)+'</strong><small>'+tasks.filter(t=>t.category===v).length+' 项任务</small></div><button class="category-remove" data-delete-category="'+escapeHtml(v)+'" aria-label="删除分类：'+escapeHtml(v)+'">删除</button></div>':'<button class="choice-option" data-choice-value="'+escapeHtml(v)+'" aria-pressed="'+(v===current)+'"><span>'+escapeHtml(v)+'</span>'+(v===current?'<span aria-hidden="true">✓</span>':'')+'</button>').join('');
    if(!values.length)html+='<p class="search-empty">'+(query?'没有匹配的选项':'暂无已有分类或名称')+'</p>';
    document.getElementById('choiceList').innerHTML=html;
    document.getElementById('choiceCount').textContent='共 '+values.length+' 项';
    document.getElementById('choiceMore').hidden=values.length<=choiceLimit;
  }
  function removeCategory(name) {
    if(startupError){alert(startupError);return;}
    const count=tasks.filter(t=>t.category===name).length;
    if(!confirm('删除分类“'+name+'”？'+(count?'其中 '+count+' 项任务会保留，并清空分类。':'此分类没有任务。')))return;
    const nextTasks=tasks.map(t=>t.category===name?{...t,category:''}:t),nextSettings={...settings,categories:(settings.categories||[]).filter(v=>v!==name)};
    const originals=[],written=[];
    try {
      for(const [key,value] of [[TASKS_KEY,nextTasks],[SETTINGS_KEY,nextSettings]])originals.push([key,localStorage.getItem(key),JSON.stringify(value)]);
      for(const [key,old,value] of originals){localStorage.setItem(key,value);written.push([key,old]);}
    } catch(e) {
      try {for(const [key,old] of written.reverse()){if(old===null)localStorage.removeItem(key);else localStorage.setItem(key,old);}}
      catch(restoreError){startupError='存储异常，请先导出备份并重新打开应用。';}
      alert('分类删除未完成，存储空间不足或不可用。');return;
    }
    tasks=nextTasks;settings=nextSettings;clearUndo();
    if(state.category===name)state.category=null;
    if(state.stats.category===name)state.stats.category=null;
    render();renderChoices();toast('分类已删除，任务已保留');
  }
  document.getElementById('choiceClose').addEventListener('click',closeChoices);
  document.getElementById('choiceBackdrop').addEventListener('click',closeChoices);
  document.getElementById('choiceSearch').addEventListener('input',()=>{choiceLimit=50;renderChoices();});
  document.getElementById('choiceMore').addEventListener('click',()=>{choiceLimit+=50;renderChoices();});
  document.getElementById('choiceList').addEventListener('click',e=>{
    const remove=e.target.closest('[data-delete-category]');if(remove){removeCategory(remove.dataset.deleteCategory);return;}
    const pick=e.target.closest('[data-choice-value],[data-choice-all]');if(!pick)return;
    if(choiceMode==='filter'){state.category=pick.hasAttribute('data-choice-all')?null:pick.dataset.choiceValue;render(true);}
    else document.getElementById('f'+choiceMode[0].toUpperCase()+choiceMode.slice(1)).value=pick.dataset.choiceValue;
    closeChoices();
  });
  function createCategory() {
    const answer = prompt('新建分类（最多 30 字）');
    if (answer === null) return;
    const name = answer.trim();
    if (!name || name.length > 30) { toast('请输入 1 至 30 字的分类名称'); return; }
    if (categoryNames().includes(name)) { state.category = name; render(); toast('已切换到该分类'); return; }
    if ((settings.categories || []).length >= 100) { toast('最多保留 100 个独立分类'); return; }
    const next = { ...settings, categories: [...(settings.categories || []), name] };
    if (!save(SETTINGS_KEY, next)) return;
    settings = next; state.category = name; render(); toast('分类已创建，点击 + 添加任务');
  }

  /* ---------- 日视图 ---------- */
  function renderDay() {
    const d = state.cursor;
    const list = sortTasks(tasksOn(d).filter(t => state.category === null || (t.category || '') === state.category));
    const info = Core.summarize(list);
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

    html += renderCategories();
    html += '<div class="filter-row" aria-label="完成状态"><span class="filter-label">状态</span>' +
      ['all:不限', 'pending:待办', 'done:已完成'].map(function (x) {
        const p = x.split(':');
        return '<button class="filter-chip' + (state.filter === p[0] ? ' active' : '') + '" data-filter="' + p[0] + '">' + p[1] + '</button>';
      }).join('') + '</div>';
    html += '<p class="gesture-hint">轻点查看详情 · 左滑后点“确认删除”</p>';

    if (!filtered.length) {
      html += emptyBlock(
        state.filter === 'all' && state.category === null ? '这一天还没有任务' : '该分类或筛选下还没有任务',
        '点击右下角 + 添加一条任务'
      );
    } else {
      const groups = new Map();
      filtered.forEach(t => { const key = t.category || ''; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(t); });
      for (const [name, items] of groups) {
        html += (name ? '<h3 class="task-group-title">' + escapeHtml(name) + '<small>' + items.filter(t => t.done).length + '/' + items.length + ' 完成</small></h3>' : '') +
          '<div class="task-list">' + items.map(t => renderTaskCard(t, false)).join('') + '</div>';
      }
    }
    return html+'<button class="list-export" data-act="export-current">导出当前列表 · Excel</button>';
  }
  /* ---------- 全部视图：跨所有日期，按提出时间升序（最早在上），不按日期分组 ---------- */
  function renderAll() {
    const scoped=Core.filterTasks(tasks,{category:state.category}),info=Core.summarize(scoped);
    const list=Core.filterTasks(scoped,{status:state.filter}).sort(Core.compareProposed);
    let html='<div class="all-heading"><h2 class="page-title">全部任务</h2><p class="ideas-intro">全部日期 · 共 '+info.total+' 项 · 未完成 '+info.pending+' · 已完成 '+info.done+'</p></div>';
    html+=renderCategories();
    html+='<div class="filter-row" aria-label="完成状态"><span class="filter-label">状态</span>'+[['all','不限'],['pending','未完成'],['done','已完成']].map(p=>'<button class="filter-chip'+(state.filter===p[0]?' active':'')+'" data-filter="'+p[0]+'">'+p[1]+'</button>').join('')+'</div>';
    html+='<p class="gesture-hint">轻点查看详情 · 左滑后点“确认删除”</p>';
    if(!list.length)html+=emptyBlock(!tasks.length?'还没有任务':state.filter==='pending'&&state.category===null?'没有未完成任务':'该分类或筛选下还没有任务','点击右下角 + 添加一条任务');
    else html+='<div class="task-list all-list">'+list.slice(0,state.allLimit).map(t=>renderTaskCard(t,true)).join('')+'</div>';
    if(list.length>state.allLimit)html+='<button class="load-more" data-act="more-all">再显示 100 条（已显示 '+state.allLimit+'/'+list.length+'）</button>';
    return html+'<button class="list-export" data-act="export-current">导出当前列表 · Excel</button>';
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
        statusIcon(info, true) + (info.total ? '<span class="month-count">' + info.done + '/' + info.total + '</span>' : '<span class="month-count">—</span>') + '</button>';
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

  /* ---------- 跨天统计 ---------- */
  function statsSelect(key, label) {
    const values = key === 'category' ? categoryNames() : fieldNames(key);
    return '<label class="field"><span class="field-label">' + label + '</span><select data-stats-field="' + key + '" id="stats-' + key + '">' +
      '<option value=""' + (state.stats[key] === null ? ' selected' : '') + '>全部' + label + '</option>' +
      ['', ...values].map(v => '<option value="v:' + escapeHtml(v) + '"' + (state.stats[key] === v ? ' selected' : '') + '>' + escapeHtml(v || (key === 'category' ? '未填写' : '未填写')) + '</option>').join('') + '</select></label>';
  }
  function renderStats() {
    const f = state.stats;
    const invalid = f.from && f.to && f.from > f.to;
    const list = invalid ? [] : Core.filterTasks(tasks, f);
    const summary = Core.summarize(list);
    const groups = Core.groupTasks(list, f.groupBy);
    let html = '<h2 class="page-title">跨天统计</h2>' +
      '<div class="stats-presets">' + [['all','全部日期'],['week','本周'],['month','本月'],['year','本年'],['7','近7天'],['30','近30天']].map(([v,label]) => '<button class="filter-chip" data-range="' + v + '">' + label + '</button>').join('') + '</div>' +
      '<p class="stats-summary">'+(f.from||f.to ? (f.from||'不限')+' 至 '+(f.to||'不限') : '全部日期')+' · '+({proposedAt:'按提出日期',date:'按记录日期',expectedAt:'按期望日期'})[f.dateBasis]+'</p>';
    const activeFilters=['category','vendor','assignee'].filter(k=>f[k]!==null).length+(f.status==='all'?0:1);
    const controls='<details id="statsAdvanced" class="stats-advanced"'+(state.statsExpanded?' open':'')+'><summary>筛选日期、厂商、负责人'+(activeFilters?' · 已选 '+activeFilters+' 项':'')+'</summary><div class="stats-controls">'+
      '<div class="field-row"><label class="field"><span class="field-label">开始日期</span><input type="date" id="statsFrom" data-stats-date="from" min="1900-01-01" max="9999-12-31" value="' + f.from + '"></label>' +
      '<label class="field"><span class="field-label">结束日期</span><input type="date" id="statsTo" data-stats-date="to" min="1900-01-01" max="9999-12-31" value="' + f.to + '"></label></div>' +
      '<div class="field-row"><label class="field"><span class="field-label">按哪项日期筛选</span><select id="statsBasis">' +
      [['proposedAt','提出日期'],['date','记录日期'],['expectedAt','期望完成日期']].map(([v,label]) => '<option value="' + v + '"' + (f.dateBasis === v ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label>' +
      '<label class="field"><span class="field-label">任务状态</span><select id="statsStatus">' + [['all','全部状态'],['pending','待办'],['done','已完成'],['overdue','已逾期']].map(([v,label]) => '<option value="' + v + '"' + (f.status === v ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label></div>' +
      '<div class="field-row">' + statsSelect('vendor','厂商') + statsSelect('assignee','负责人') + '</div>' + statsSelect('category','分类') +
      '<button class="text-btn" data-act="reset-stats">重置筛选</button><p class="field-hint">起止日均计入；完成与逾期按当前状态统计。留空日期可查看全部历史任务。</p></div></details>';
    if (invalid) html += '<div class="error-banner" role="alert">开始日期不能晚于结束日期，请调整日期范围。</div>';
    html += '<div class="stat-grid summary-grid">' + [['total','全部任务','a'],['done','已完成','b'],['pending','待完成','c'],['overdue','已逾期','e']].map(([k,label,color]) =>
      '<div class="stat-card ' + color + '" data-summary="' + k + '"><div class="num">' + summary[k] + '</div><div class="lbl">' + label + '</div></div>').join('') + '</div>' +
      '<p class="stats-summary">完成率 <strong>' + summary.pct + '%</strong> · 最长待办 ' + (summary.pending ? Core.durationLabel(summary.maxPendingMs) : '—') + '</p>';
    html+=controls+'<button class="btn-primary export-sheet-btn stats-export" data-act="export-filtered"'+(invalid?' disabled':'')+'>导出筛选结果 · Excel</button>';
    html += '<div class="chart-card group-card"><label class="field"><span class="field-label">分组统计</span><select id="statsGroup">' +
      [['vendor','按厂商'],['assignee','按负责人'],['vendorAssignee','厂商＋负责人'],['category','按分类']].map(([v,label]) => '<option value="' + v + '"' + (f.groupBy === v ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label>';
    if (!groups.length) html += '<p class="search-empty">没有符合筛选条件的任务</p>';
    else html += '<p class="field-hint">点击组名查看对应任务明细。</p><div class="table-scroll" tabindex="0" aria-label="分组统计表"><table><thead><tr><th>分组</th><th>总数</th><th>待办</th><th>完成</th><th>逾期</th></tr></thead><tbody>' +
      groups.map((g,i) => '<tr><th><button class="group-link" data-group-index="' + i + '">' + g.values.map(v => escapeHtml(v || (f.groupBy === 'category' ? '未填写' : '未填写'))).join(' / ') + '</button><small class="group-caption">完成率 ' + g.pct + '%' + (g.pending ? '<br>最长待办 ' + Core.durationLabel(g.maxPendingMs) : '') + '</small></th><td>' + g.total + '</td><td>' + g.pending + '</td><td>' + g.done + '</td><td class="' + (g.overdue ? 'overdue-text' : '') + '">' + g.overdue + '</td></tr>').join('') + '</tbody></table></div>';
    html += '</div><h3 class="section-title">跨天任务明细 · ' + list.length + ' 项</h3>';
    html += '<div class="task-list stats-details">' + list.slice().sort(Core.compareProposed).slice(0,state.statsLimit).map(t => renderTaskCard(t,true)).join('') + '</div>';
    if (list.length > state.statsLimit) html += '<button class="load-more" data-act="more-stats">再显示 100 条（已显示 ' + state.statsLimit + '/' + list.length + '）</button>';
    return html;
  }

  /* ---------- 随想：独立记录，不参与任务进度与统计 ---------- */
  function ideaTaskTitle(idea) { const task=tasks.find(t=>t.id===idea.taskId); return task ? task.title : idea.taskTitle || '原任务'; }
  function ideaRows() {
    const q=state.ideaQuery.trim().toLowerCase();
    const list=ideas.filter(i=>!q || (i.content+' '+(i.taskId ? ideaTaskTitle(i) : '')).toLowerCase().includes(q))
      .slice().sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||b.createdAt.localeCompare(a.createdAt));
    if (!list.length) return '<div class="search-empty">'+(q ? '没有找到相关随想' : '还没有随想<br>点右下角 +，记下一个想法')+'</div>';
    return list.map(i=>'<div class="swipe-row"><button class="swipe-delete" data-delete-idea="'+i.id+'" tabindex="-1" aria-hidden="true">确认删除</button><article class="idea-card" data-idea-open="'+i.id+'" tabindex="0" aria-label="查看编辑随想">'+
      '<div class="idea-content">'+escapeHtml(i.content)+'</div>'+(i.taskId ? (tasks.some(t=>t.id===i.taskId) ? '<button class="idea-related idea-related-button" data-idea-task="'+i.taskId+'">来自任务：'+escapeHtml(ideaTaskTitle(i))+' ↗</button>' : '<div class="idea-related">来自任务：'+escapeHtml(ideaTaskTitle(i))+'（已删除）</div>') : '')+
      '<div class="idea-meta">'+i.updatedAt.replace('T',' ')+'</div></article></div>').join('');
  }
  function renderIdeas() {
    return '<h2 class="page-title">随想 <small class="field-hint">'+ideas.length+' 条</small></h2><p class="ideas-intro">记下灵感、问题和待探索的点。</p>'+
      '<input type="search" id="ideaSearch" placeholder="搜索随想或关联任务" aria-label="搜索随想" value="'+escapeHtml(state.ideaQuery)+'"><div id="ideaList" class="idea-list">'+ideaRows()+'</div>';
  }
  function renderLinkedIdeas() {
    const list=ideas.filter(i=>i.taskId===state.editingId).slice().sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    const el=document.getElementById('linkedIdeas');el.hidden=!list.length;
    if(!list.length){el.replaceChildren();return;}
    el.innerHTML='<span class="field-label">相关随想 · '+list.length+'</span>'+list.map(i=>'<button type="button" data-linked-idea="'+i.id+'">'+escapeHtml(i.content.split('\n')[0])+'</button>').join('');
  }
  function openIdea(idea, taskId) {
    state.editingIdeaId=idea ? idea.id : null;
    const selected=idea ? idea.taskId : taskId || '';
    document.getElementById('ideaTitle').textContent=idea ? '查看 / 编辑随想' : '记随想';
    document.getElementById('iContent').value=idea ? idea.content : '';
    const options=tasks.slice().sort((a,b)=>b.date.localeCompare(a.date));
    document.getElementById('iTask').innerHTML='<option value="">独立随想</option>'+options.map(t=>'<option value="'+t.id+'">'+escapeHtml(t.title)+' · '+t.date+'</option>').join('')+
      (selected && !tasks.some(t=>t.id===selected) ? '<option value="'+selected+'">'+escapeHtml(idea.taskTitle||'原任务')+'（已删除）</option>' : '');
    document.getElementById('iTask').value=selected;
    document.getElementById('viewIdeaTask').hidden=!tasks.some(t=>t.id===selected);
    document.getElementById('ideaTime').textContent=idea ? '记录于 '+idea.createdAt.replace('T',' ')+' · 更新于 '+idea.updatedAt.replace('T',' ') : '';
    document.getElementById('deleteIdea').hidden=!idea;
    document.getElementById('ideaBackdrop').hidden=false;document.getElementById('ideaSheet').hidden=false;
    document.getElementById('taskSheet').inert=true;
    document.body.style.overflow='hidden';document.getElementById('ideaForm').scrollTop=0;
    if (!idea) setTimeout(()=>document.getElementById('iContent').focus(),120);
    markClean('ideaSheet');
  }
  /* 全面屏手势返回 / 点遮罩时，未保存内容先确认，避免误触丢失 */
  const cleanForms={};
  function formSnapshot(id){return Array.from(document.querySelectorAll('#'+id+' input, #'+id+' textarea, #'+id+' select')).map(e=>e.type==='checkbox'?String(e.checked):e.value).join('\u0001')+(id==='taskSheet'?'\u0001'+state.formPriority:'');}
  function markClean(id){cleanForms[id]=formSnapshot(id);}
  function isDirty(id){return !document.getElementById(id).hidden && cleanForms[id]!==undefined && formSnapshot(id)!==cleanForms[id];}
  function confirmDiscard(id){return !isDirty(id) || confirm(id==='ideaSheet'?'随想还未保存，确定放弃？':'任务还未保存，确定放弃？');}
  function closeIdea() {
    document.getElementById('ideaBackdrop').hidden=true;document.getElementById('ideaSheet').hidden=true;
    document.getElementById('taskSheet').inert=false;
    state.editingIdeaId=null;
    if(document.getElementById('taskSheet').hidden && document.getElementById('searchSheet').hidden)document.body.style.overflow='';
  }

  /* ---------- 设置页 ---------- */
  function renderSettings() {
    let version = "";
    try {
      if (window.AndroidBackup && typeof window.AndroidBackup.getVersionName === "function")
        version = window.AndroidBackup.getVersionName() || "";
    } catch (e) { /* A browser preview or older Android shell may not provide a version. */ }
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
      '<button class="setting-row link-row" data-act="export-pending"><span class="label">导出待办表格</span><span class="value">Excel ›</span></button>' +
      '<button class="setting-row link-row" data-act="export"><span class="label">导出数据备份</span><span class="value">JSON ›</span></button>' +
      '<label class="setting-row"><span class="label">导入方式</span><select id="importMode"><option value="merge"' + (state.importMode === 'merge' ? ' selected' : '') + '>合并（保留当前内容）</option><option value="replace"' + (state.importMode === 'replace' ? ' selected' : '') + '>覆盖（恢复整份备份）</option></select></label>' +
      '<button class="setting-row link-row" data-act="import"><span class="label">导入数据备份</span><span class="value">JSON ›</span></button>' +
      '<button class="setting-row danger-row" data-act="clear"><span class="label">清空全部任务</span><span class="value">›</span></button>' +
      '</div>' +
      '<div class="about-card"><div class="logo">✓</div><strong>每日任务</strong>' +
      (version ? '<div class="app-version">版本 v' + escapeHtml(version) + '</div>' : '<br>') +
      '卸载会删除本地数据，请定期导出备份。</div>';
  }

  /* ---------- 渲染入口 ---------- */
  function render(resetScroll) {
    const main = document.getElementById('main');
    const prevScroll = main.scrollTop;
    const isTasks = state.tab === 'tasks';
    document.getElementById('viewTabs').hidden = !isTasks;
    document.getElementById('fab').hidden = !isTasks && state.tab !== 'ideas';
    document.getElementById('fab').setAttribute('aria-label',state.tab==='ideas' ? '记随想' : '新建任务');
    document.getElementById('btnSearch').setAttribute('aria-label',state.tab==='ideas' ? '搜索随想' : '搜索任务');
    document.querySelectorAll('.nav-item').forEach(function (b) {
      b.classList.toggle('active', b.dataset.nav === state.tab);
    });
    document.querySelectorAll('.tab').forEach(function (b) {
      const on = b.dataset.view === state.view;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    if (state.tab === 'tasks') {
      main.innerHTML = state.view === 'all' ? renderAll() : state.view === 'day' ? renderDay() : state.view === 'week' ? renderWeek() : renderMonth();
    } else if (state.tab === 'ideas') {
      main.innerHTML = renderIdeas();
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
    document.getElementById('sheetTitle').textContent = task ? '查看 / 编辑任务' : '新建任务';
    document.getElementById('fTitle').value = task ? task.title : '';
    // “全部”视图没有选中日期，新建任务的记录日期默认今天
    document.getElementById('fRecordDate').value=task ? task.date : state.tab==='tasks' && state.view==='all' ? todayStr() : state.cursor;
    document.getElementById('recordDateLabel').textContent=document.getElementById('fRecordDate').value;
    document.getElementById('fNote').value = task ? (task.note || '') : '';
    document.getElementById('fCategory').value = task ? task.category || '' : state.category || '';
    document.getElementById('fVendor').value = task ? task.vendor || '' : '';
    document.getElementById('fAssignee').value = task ? task.assignee || '' : '';
    state.formProposedAt = task ? Core.proposedAt(task) : Core.localDateTime();
    document.getElementById('formProposedAt').textContent = '提出时间：' + state.formProposedAt.replace('T', ' ');
    document.getElementById('fExpectedAt').value = task ? task.expectedAt || '' : '';
    refreshFieldChoices();
    updateFormAge();
    document.getElementById('fDone').checked = task ? !!task.done : false;
    document.getElementById('btnDelete').hidden = !task;
    document.getElementById('btnTaskIdea').hidden = !task;
    renderLinkedIdeas();
    syncPriorityChips();
    document.getElementById('sheetBackdrop').hidden = false;
    document.getElementById('taskSheet').hidden = false;
    document.body.style.overflow = 'hidden';
    document.getElementById('taskForm').scrollTop = 0;
    if (!task) setTimeout(function () { if(document.getElementById('choiceSheet').hidden && !document.getElementById('taskSheet').hidden)document.getElementById('fTitle').focus(); }, 120);
    markClean('taskSheet');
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
      return [t.title,t.note,t.category,t.vendor,t.assignee].join(' ').toLowerCase().indexOf(key) >= 0;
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
  // Android 13+ 的 WebView 按应用主题（浅色）回答 prefers-color-scheme，不随系统变化；
  // “跟随系统”优先询问安卓壳的系统深色状态，浏览器预览仍用媒体查询。
  function systemPrefersDark() {
    const bridge = window.AndroidBackup;
    if (bridge && typeof bridge.isSystemDark === 'function') { try { return !!bridge.isSystemDark(); } catch (e) { /* 回退到媒体查询 */ } }
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function applyTheme() {
    const t = settings.theme || 'system';
    const dark = t === 'dark' || (t === 'system' && systemPrefersDark());
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#14161D' : '#4A67E8');
    // 安卓壳据此设置系统栏，并记住深浅色与是否跟随系统，下次冷启动在页面加载前就用对背景
    if (window.AndroidBackup && typeof window.AndroidBackup.setDarkMode === 'function') window.AndroidBackup.setDarkMode(dark, t === 'system');
  }
  // 安卓壳在系统深浅色切换时调用（清单声明了 uiMode，页面不重建）
  window.systemThemeChanged = function () { if ((settings.theme || 'system') === 'system') applyTheme(); };

  /* ---------- 事件绑定 ---------- */
  document.getElementById('viewTabs').addEventListener('click', function (e) {
    const tab = e.target.closest('.tab');
    if (!tab) return;
    state.view = tab.dataset.view;
    state.filter = 'all'; state.category = null; state.allLimit = 100;
    render(true);
  });

  document.getElementById('bottomNav').addEventListener('click', function (e) {
    const btn = e.target.closest('.nav-item');
    if (!btn) return;
    state.tab = btn.dataset.nav;
    if(state.tab==='stats')state.statsExpanded=false;
    render(true);
  });

  document.getElementById('btnToday').addEventListener('click', function () {
    state.cursor = todayStr();
    state.tab = 'tasks';
    state.view = 'day';
    state.filter = 'all'; state.category = null;
    render(true);
    toast('已回到今天');
  });

  document.getElementById('fab').addEventListener('click', function () { if(state.tab==='ideas')openIdea(null);else openSheet(null); });
  document.getElementById('sheetClose').addEventListener('click', function () { if (confirmDiscard('taskSheet')) closeSheet(); });
  document.getElementById('btnSearch').addEventListener('click', ()=>{if(state.tab==='ideas')document.getElementById('ideaSearch').focus();else openSearch();});
  document.getElementById('searchClose').addEventListener('click', closeSearch);
  document.getElementById('sheetBackdrop').addEventListener('click', function () { if(!confirmDiscard('taskSheet'))return; closeSheet(); closeSearch(); });
  document.getElementById('searchInput').addEventListener('input', function (e) { runSearch(e.target.value); });
  document.getElementById('main').addEventListener('input',e=>{if(e.target.id==='ideaSearch'){state.ideaQuery=e.target.value;document.getElementById('ideaList').innerHTML=ideaRows();}});
  document.getElementById('fRecordDate').addEventListener('change',e=>{document.getElementById('recordDateLabel').textContent=e.target.value;});
  document.getElementById('btnTaskIdea').addEventListener('click',()=>openIdea(null,state.editingId));
  document.getElementById('linkedIdeas').addEventListener('click',e=>{const el=e.target.closest('[data-linked-idea]');if(el)openIdea(ideas.find(i=>i.id===el.dataset.linkedIdea));});
  document.getElementById('ideaClose').addEventListener('click',()=>{if(confirmDiscard('ideaSheet'))closeIdea();});
  document.getElementById('ideaBackdrop').addEventListener('click',()=>{if(confirmDiscard('ideaSheet'))closeIdea();});
  document.getElementById('iTask').addEventListener('change',e=>{document.getElementById('viewIdeaTask').hidden=!tasks.some(t=>t.id===e.target.value);});
  document.getElementById('viewIdeaTask').addEventListener('click',()=>{
    const task=tasks.find(t=>t.id===document.getElementById('iTask').value);
    const replacing=!!task && !document.getElementById('taskSheet').hidden && state.editingId!==task.id;
    // 跳转会关闭随想、并可能替换正在编辑的另一项任务：两处有未保存内容都先确认
    if(!confirmDiscard('ideaSheet') || replacing && !confirmDiscard('taskSheet'))return;
    closeIdea();if(task && (document.getElementById('taskSheet').hidden || state.editingId!==task.id))openSheet(task);
  });
  document.getElementById('ideaForm').addEventListener('submit',e=>{
    e.preventDefault();const content=document.getElementById('iContent').value.trim();if(!content)return;
    const old=ideas.find(i=>i.id===state.editingIdeaId),taskId=document.getElementById('iTask').value,task=tasks.find(t=>t.id===taskId),now=Core.localDateTime();
    const item={id:old ? old.id : uid(),content,taskId,taskTitle:task ? task.title : old && old.taskId===taskId ? old.taskTitle : '',createdAt:old ? old.createdAt : now,updatedAt:now};
    const next=old ? ideas.map(i=>i.id===old.id ? item : i) : ideas.concat(item);
    if(!commitIdeas(next))return;closeIdea();renderLinkedIdeas();render();toast('随想已保存');
  });
  document.getElementById('searchResults').addEventListener('click', function (e) {
    const item = e.target.closest('[data-search-id]');
    if (!item) return;
    const t = tasks.find(function (x) { return x.id === item.dataset.searchId; });
    if (!t) return;
    closeSearch();
    state.tab = 'tasks';
    state.view = 'day';
    state.cursor = t.date;
    state.category = null; state.filter = 'all';
    render(true);
    openSheet(t);
  });

  document.getElementById('priorityChips').addEventListener('click', function (e) {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.formPriority = chip.dataset.priority;
    syncPriorityChips();
  });
  document.getElementById('taskForm').addEventListener('submit', function (e) {
    e.preventDefault();
    const title = document.getElementById('fTitle').value.trim();
    const existing = tasks.find(t => t.id === state.editingId);
    const date = document.getElementById('fRecordDate').value;
    if (!title || !Core.validDate(date)) return;
    const wasEditing = !!state.editingId;
    const original = tasks.find(t => t.id === state.editingId);
    let item = {
      ...(original || {}),
      id: state.editingId || uid(),
      title: title,
      note: document.getElementById('fNote').value.trim(),
      category: document.getElementById('fCategory').value.trim(),
      vendor: document.getElementById('fVendor').value.trim(),
      assignee: document.getElementById('fAssignee').value.trim(),
      proposedAt: state.formProposedAt,
      expectedAt: document.getElementById('fExpectedAt').value,
      date: date,
      priority: state.formPriority,
      done: document.getElementById('fDone').checked,
      createdAt: original ? original.createdAt : Date.now()
    };
    item.progress = item.done ? 100 : 0;
    item.completedAt = item.done ? original && original.done ? original.completedAt || '' : Core.localDateTime() : '';
    try { item = Core.normalizeTasks([item])[0]; } catch (err) { alert(err.message); return; }
    const next = tasks.map(t => t.id === item.id ? item : t);
    if (!wasEditing) next.push(item);
    if (!commitTasks(next)) return;
    state.cursor = date;
    if (state.category !== null) state.category = item.category;
    closeSheet();
    render(true);
    toast(wasEditing ? '任务已更新' : '任务已添加');
  });

  let deletedTasks = [];
  let deletedIdeas = [];
  let undoTimer, undoDeadline = 0;
  function clearUndo() {
    deletedTasks=[];deletedIdeas=[];undoDeadline=0;clearInterval(undoTimer);
    document.getElementById('undoBar').hidden=true;
  }
  function updateUndo() {
    if (!undoDeadline) return;
    const left=Math.ceil((undoDeadline-Date.now())/1000);
    if(left<=0){clearUndo();return;}
    document.getElementById('undoCountdown').textContent=left+'秒';
    document.getElementById('undoBar').hidden=['taskSheet','ideaSheet','searchSheet','choiceSheet'].some(id=>!document.getElementById(id).hidden);
  }
  document.getElementById('undoDismiss').addEventListener('click',clearUndo);
  function showUndo(kind) {
    if(kind==='ideas')deletedTasks=[];else deletedIdeas=[];
    const bar=document.getElementById('undoBar');
    document.getElementById('undoLabel').textContent=kind==='ideas' ? '已删除 '+deletedIdeas.length+' 条随想' : '已删除 '+deletedTasks.length+' 项任务';
    bar.hidden=false;clearInterval(undoTimer);undoDeadline=Date.now()+3000;updateUndo();undoTimer=setInterval(updateUndo,250);
  }
  function deleteIdea(id) {
    const index=ideas.findIndex(i=>i.id===id);if(index<0)return;const idea=ideas[index];
    if(!commitIdeas(ideas.filter(i=>i.id!==id)))return;deletedIdeas.push({idea,index});
    if(state.editingIdeaId===id)closeIdea();renderLinkedIdeas();render();showUndo('ideas');
  }
  document.getElementById('deleteIdea').addEventListener('click',()=>{if(state.editingIdeaId)deleteIdea(state.editingIdeaId);});
  function deleteTask(id) {
    const index = tasks.findIndex(t => t.id === id);
    if (index < 0) return;
    const task = tasks[index];
    if (!commitTasks(tasks.filter(t => t.id !== id))) return;
    deletedTasks.push({task, index});
    if (state.editingId === id) closeSheet();
    render();
    showUndo('tasks');
  }
  document.getElementById('undoDelete').addEventListener('click', function () {
    if(deletedIdeas.length){
      const next=ideas.slice();for(const entry of deletedIdeas.slice().reverse())if(!next.some(i=>i.id===entry.idea.id))next.splice(Math.min(entry.index,next.length),0,entry.idea);
      if(!commitIdeas(next))return;deletedIdeas=[];clearInterval(undoTimer);undoDeadline=0;document.getElementById('undoBar').hidden=true;renderLinkedIdeas();render();toast('已恢复随想');return;
    }
    const next = tasks.slice();
    for (const entry of deletedTasks.slice().reverse()) {
      if (!next.some(t => t.id === entry.task.id)) next.splice(Math.min(entry.index,next.length),0,entry.task);
    }
    if (!commitTasks(next)) return;
    deletedTasks = []; clearInterval(undoTimer);undoDeadline=0;
    document.getElementById('undoBar').hidden = true; render(); toast('已恢复任务');
  });
  document.getElementById('btnDelete').addEventListener('click', function () { if (state.editingId) deleteTask(state.editingId); });

  // A swipe only reveals an explicit delete action. System edge gestures and
  // vertical scrolling never delete data, and pointer cancellation closes the row.
  let swipe = null, suppressClickUntil = 0;
  const taskMain = document.getElementById('main');
  function closeSwipeRows(except) {
    document.querySelectorAll('.swipe-revealed').forEach(row=>{
      if(row===except)return;row.classList.remove('swipe-revealed');const b=row.querySelector('.swipe-delete');b.tabIndex=-1;b.setAttribute('aria-hidden','true');
    });
  }
  // 系统侧边返回手势区：安卓壳（API 29+）在页面加载完成和数值变化时传入左右实际宽度（CSS px），
  // 左滑起手避开 max(32, 宽度 + 8)；未提供或无效时两侧都按 32。
  const edgeGuard = { left: 32, right: 32 };
  window.setGestureInsets = function (left, right) {
    const guard = v => { v = Number(v); return Math.max(32, (Number.isFinite(v) && v > 0 ? Math.min(v, 200) : 0) + 8); };
    edgeGuard.left = guard(left); edgeGuard.right = guard(right);
    return [edgeGuard.left, edgeGuard.right];
  };
  taskMain.addEventListener('pointerdown', function (e) {
    const card = e.target.closest('[data-open], [data-idea-open]');
    if (!card || e.target.closest('button') || e.button !== 0 || e.clientX < edgeGuard.left || e.clientX > innerWidth - edgeGuard.right) return; // 避开系统侧边返回手势区
    closeSwipeRows(card.parentElement);
    swipe = {card, pointer:e.pointerId, x:e.clientX, y:e.clientY, base:card.parentElement.classList.contains('swipe-revealed')?-96:0, dx:0, locked:false};
  });
  taskMain.addEventListener('pointermove', function (e) {
    if (!swipe || e.pointerId !== swipe.pointer) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    if (!swipe.locked && Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { swipe = null; return; }
    if (!swipe.locked && (dx < -12 || swipe.base && dx>12) && Math.abs(dx) > Math.abs(dy) * 1.4) {
      swipe.locked = true; swipe.card.setPointerCapture(e.pointerId); swipe.card.classList.add('swiping');
      swipe.card.parentElement.classList.add('swipe-active');
    }
    if (swipe.locked) { swipe.dx = Math.min(0,swipe.base+dx); swipe.card.style.transform = 'translateX(' + Math.max(-110,swipe.dx) + 'px)'; }
  });
  function endSwipe(cancelled) {
    if (!swipe) return;
    const last = swipe; swipe = null;
    last.card.style.transform = ''; last.card.classList.remove('swiping'); last.card.parentElement.classList.remove('swipe-active');
    if (last.locked) {
      suppressClickUntil = Date.now() + 350;
      const revealed=!cancelled && last.dx < -60, row=last.card.parentElement,button=row.querySelector('.swipe-delete');
      row.classList.toggle('swipe-revealed',revealed);button.tabIndex=revealed?0:-1;button.setAttribute('aria-hidden',String(!revealed));
    }
  }
  taskMain.addEventListener('pointerup', () => endSwipe(false));
  taskMain.addEventListener('pointercancel', () => endSwipe(true));
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('.swipe-row'))closeSwipeRows();});
  taskMain.addEventListener('keydown', function (e) {
    if (e.target.matches('[data-idea-open]') && ['Enter',' '].includes(e.key)) {e.preventDefault();const i=ideas.find(i=>i.id===e.target.dataset.ideaOpen);if(i)openIdea(i);return;}
    if (e.target.matches('[data-open]') && ['Enter',' '].includes(e.key)) { e.preventDefault(); const t = tasks.find(t => t.id === e.target.dataset.open); if (t) openSheet(t); }
  });

  document.getElementById('main').addEventListener('click', function (e) {
    if (Date.now() < suppressClickUntil && !e.target.closest('.swipe-delete')) { e.preventDefault(); return; }
    const deletion=e.target.closest('.swipe-delete');
    if(deletion){if(deletion.closest('.swipe-revealed')){if(deletion.dataset.deleteTask)deleteTask(deletion.dataset.deleteTask);else deleteIdea(deletion.dataset.deleteIdea);}return;}
    const revealed=e.target.closest('.swipe-revealed');if(revealed){closeSwipeRows();return;}
    const advancedSummary=e.target.closest('#statsAdvanced > summary');if(advancedSummary){state.statsExpanded=!advancedSummary.parentElement.open;return;}
    const ideaTask=e.target.closest('[data-idea-task]');if(ideaTask){const t=tasks.find(t=>t.id===ideaTask.dataset.ideaTask);if(t)openSheet(t);return;}
    const idea=e.target.closest('[data-idea-open]');if(idea){const item=ideas.find(i=>i.id===idea.dataset.ideaOpen);if(item)openIdea(item);return;}
    const toggle = e.target.closest('[data-toggle]');
    if (toggle) {
      const t = tasks.find(function (x) { return x.id === toggle.dataset.toggle; });
      if (t) {
        const next = Core.toggleTask(tasks, t.id);
        const changed = next.find(x => x.id === t.id);
        if (!commitTasks(next)) return;
        render();
        toast(changed.done ? '任务已完成' : '已取消完成');
      }
      return;
    }
    const category = e.target.closest('[data-category], [data-category-all]');
    if (category) { state.category = category.hasAttribute('data-category-all') ? null : category.dataset.category; render(true); return; }
    const range = e.target.closest('[data-range]');
    if (range) {
      const v = range.dataset.range;
      Object.assign(state.stats, Core.rangeFor(v, todayStr(), weekStart()));
      state.statsLimit = 100; render(true); return;
    }
    const group = e.target.closest('[data-group-index]');
    if (group) {
      const groups = Core.groupTasks(Core.filterTasks(tasks, state.stats),state.stats.groupBy);
      const selected = groups[Number(group.dataset.groupIndex)];
      if (selected) { Object.assign(state.stats,selected.filters); state.statsLimit = 100; render(true); }
      return;
    }
    const edit = e.target.closest('[data-open]');
    if (edit) {
      const t = tasks.find(function (x) { return x.id === edit.dataset.open; });
      if (t) openSheet(t);
      return;
    }
    const filter = e.target.closest('[data-filter]');
    if (filter) { state.filter = filter.dataset.filter; state.allLimit = 100; render(); return; }
    const pick = e.target.closest('[data-pick]');
    if (pick) { state.cursor = pick.dataset.pick; state.view = 'day'; state.filter = 'all'; state.category = null; render(true); return; }
    const nav = e.target.closest('.date-nav [data-act]');
    if (nav) {
      state.filter = 'all'; state.category = null;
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
      if (a === 'new-category') createCategory();
      else if (a === 'choose-category') openChoices('filter');
      else if (a === 'manage-categories') openChoices('manage');
      else if (a === 'more-all') {state.allLimit+=100;render();}
      else if (a === 'reset-stats') { Object.assign(state.stats, {from:'',to:'',category:null,vendor:null,assignee:null,status:'all',dateBasis:'proposedAt'}); state.statsLimit = 100; render(true); }
      else if (a === 'more-stats') { state.statsLimit += 100; render(); }
      else if (a === 'export') exportData();
      else if (a === 'export-pending') exportSheet(false);
      else if (a === 'export-filtered') exportSheet(true);
      else if (a === 'export-current') exportSheet('current');
      else if (a === 'import') {
        if (window.AndroidBackup) window.AndroidBackup.importBackup();
        else document.getElementById('importFile').click();
      }
      else if (a === 'clear') {
        if (confirm('确定清空全部任务吗？随想将保留。此操作不可撤销。')) {
          if (!commitTasks([])) return;
          deletedTasks = []; deletedIdeas = []; clearInterval(undoTimer);undoDeadline=0; document.getElementById('undoBar').hidden = true;
          render(true);
          toast('已清空全部任务');
        }
      }
    }
  });

  /* ---------- 导入导出 ---------- */
  function exportSheet(filtered) {
    if (startupError) { alert('当前数据读取异常，请先导出 JSON 备份或恢复数据'); return; }
    const current=filtered==='current';
    const all=state.view==='all';
    const f = current ? {dateBasis:'date',from:all?'':state.cursor,to:all?'':state.cursor,status:state.filter,category:state.category} : filtered ? state.stats : {status:'pending'};
    if (f.from && f.to && f.from > f.to) { toast('请先调整日期范围'); return; }
    const now = Date.now(), list = Core.filterTasks(tasks,f,now);
    const title = current ? '当前列表任务表格' : filtered ? '筛选任务表格' : '待办任务表格';
    const scope = filtered ? [({proposedAt:'提出日期',date:'记录日期',expectedAt:'期望完成日期'})[f.dateBasis]+': '+(f.from||'不限')+' 至 '+(f.to||'不限'),
      '状态: '+({all:'全部',pending:'待办',done:'已完成',overdue:'已逾期'})[f.status],
      ...['category','vendor','assignee'].filter(k=>f[k]!=null).map(k=>({category:'分类',vendor:'厂商',assignee:'负责人'})[k]+': '+(f[k]||'未填写'))].join('；') : '全部日期的未完成任务（含逾期）';
    try {
      const bytes = TaskSheet.createWorkbook(list,{now,title,scope,groupBy:filtered && !current ? f.groupBy : 'vendor'});
      const filename = title+'-'+Core.localDateTime(now).replace(/[-:T]/g,'')+'.xlsx';
      if (window.AndroidBackup && window.AndroidBackup.exportSpreadsheet) {
        let binary=''; for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode.apply(null,bytes.subarray(i,i+8192));
        window.AndroidBackup.exportSpreadsheet(filename,btoa(binary));return;
      }
      const url=URL.createObjectURL(new Blob([bytes],{type:TaskSheet.MIME}));
      const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      toast('已导出 '+list.length+' 条任务的 Excel 表格');
    } catch(e) { alert('表格导出失败：'+e.message); }
  }
  function exportData() {
    let raw;
    try { raw = startupError ? JSON.stringify({app:'每日任务原始数据恢复',exportedAt:new Date().toISOString(),rawTasks:localStorage.getItem(TASKS_KEY),rawIdeas:localStorage.getItem(IDEAS_KEY),rawSettings:localStorage.getItem(SETTINGS_KEY)},null,2) : null; }
    catch (e) { alert('无法读取本地存储'); return; }
    const payload = raw || JSON.stringify({ app: '每日任务', version: 3, exportedAt: new Date().toISOString(), tasks, ideas, settings }, null, 2);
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
      let data = Core.validateBackup(JSON.parse(text));
      const merging = state.importMode === 'merge' && !startupError;
      if (merging) data = Core.mergeBackup(tasks,settings,data,ideas);
      else if (!confirm('备份包含 ' + data.tasks.length + ' 条任务'+(data.ideas!==null ? '、'+data.ideas.length+' 条随想' : '')+'。导入将覆盖当前任务'+(data.ideas!==null ? '和随想' : '（保留现有随想）')+'，是否继续？')) return;
      const oldTasks = localStorage.getItem(TASKS_KEY), oldSettings = localStorage.getItem(SETTINGS_KEY), oldIdeas = localStorage.getItem(IDEAS_KEY);
      try {
        localStorage.setItem(TASKS_KEY, JSON.stringify(data.tasks));
        if (data.settings) localStorage.setItem(SETTINGS_KEY, JSON.stringify(data.settings));
        if (data.ideas!==null) localStorage.setItem(IDEAS_KEY,JSON.stringify(data.ideas));
      } catch (e) {
        if (oldTasks === null) localStorage.removeItem(TASKS_KEY); else localStorage.setItem(TASKS_KEY, oldTasks);
        if (oldSettings === null) localStorage.removeItem(SETTINGS_KEY); else localStorage.setItem(SETTINGS_KEY, oldSettings);
        if (oldIdeas === null) localStorage.removeItem(IDEAS_KEY); else localStorage.setItem(IDEAS_KEY,oldIdeas);
        throw new Error('存储空间不足，未导入');
      }
      deletedTasks = []; deletedIdeas = []; clearInterval(undoTimer);undoDeadline=0; document.getElementById('undoBar').hidden = true;
      tasks = data.tasks;
      if (data.settings) settings = data.settings;
      if (data.ideas!==null) ideas = data.ideas;
      startupError = '';
      applyTheme(); state.cursor = todayStr(); state.category = null; Object.assign(state.stats,{from:'',to:'',category:null,vendor:null,assignee:null,status:'all'}); render(true);
      toast(merging ? '新增 '+data.added+' 条任务、'+data.addedIdeas+' 条随想；同标识保留当前内容' : '已导入 '+tasks.length+' 条任务，随想 '+ideas.length+' 条');
    } catch (err) { alert('导入失败：' + err.message); }
  }
  window.receiveBackup = importBackup;
  /* 只关闭最上层弹层（层级：选择器 > 随想 > 任务 > 搜索），有未保存内容先确认；没有弹层时返回 false */
  function closeTopLayer() {
    const shown=id=>!document.getElementById(id).hidden;
    if (shown('choiceSheet')) { closeChoices(); return true; }
    if (shown('ideaSheet')) { if (confirmDiscard('ideaSheet')) closeIdea(); return true; }
    if (shown('taskSheet')) { if (confirmDiscard('taskSheet')) closeSheet(); return true; }
    if (shown('searchSheet')) { closeSearch(); return true; }
    return false;
  }
  /* 安卓返回键 / 全面屏侧滑返回：逐层关闭 → 收起左滑 → 回到任务首页；首页 2 秒内再返回一次才退出。
     其间处理过任何一层都会重新计时，避免关闭弹层后紧接着的返回被误当成“第二次”而退出。 */
  let lastBackAt=0;
  window.handleBack = function () {
    let handled=closeTopLayer();
    if (!handled && document.querySelector('.swipe-revealed')) { closeSwipeRows(); handled=true; }
    // 其他页 → 任务页；任务页的日 / 周 / 月 → “全部”（首页）
    if (!handled && state.tab !== 'tasks') { state.tab='tasks'; render(true); handled=true; }
    if (!handled && state.view !== 'all') { state.view='all'; state.filter='all'; state.category=null; state.allLimit=100; render(true); handled=true; }
    if (handled) { lastBackAt=0; return 'handled'; }
    if (Date.now()-lastBackAt < 2000) { lastBackAt=0; return 'exit'; }
    lastBackAt=Date.now(); toast('再返回一次退出'); return 'handled';
  };
  /* 第一次返回后，只要用户又点了界面（例如打开再用 × 关闭弹层），就不再算作连续返回。
     用 click 而不是 pointerdown：全面屏边缘返回手势会先把按下事件交给页面、识别为返回后再 pointercancel，
     这种按下不产生 click，连续两次侧滑仍能退出。 */
  document.addEventListener('click', () => { lastBackAt=0; }, true);
  document.getElementById('btnVoice').addEventListener('click', () => {
    if (window.AndroidVoice) window.AndroidVoice.open(document.documentElement.getAttribute('data-theme') === 'dark');
    else toast('离线语音请在语音版安卓安装包中使用');
  });
  window.receiveVoice = text => {
    if (typeof text !== 'string' || text.length > 10000) return;
    openIdea(null, state.editingId || '');
    document.getElementById('iContent').value = text;
  };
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
  document.getElementById('main').addEventListener('change', function (e) {
    const el = e.target;
    if (el.id === 'importMode') { state.importMode = el.value; return; }
    let changed = false;
    if (el.dataset.statsField) { state.stats[el.dataset.statsField] = el.value === '' ? null : el.value.slice(2); changed = true; }
    if (el.dataset.statsDate && (!el.value || Core.validDate(el.value))) { state.stats[el.dataset.statsDate] = el.value; changed = true; }
    const key = {statsBasis:'dateBasis',statsStatus:'status',statsGroup:'groupBy'}[el.id];
    if (key) { state.stats[key] = el.value; changed = true; }
    if (changed) { state.statsLimit = 100; render(); return; }
    if (e.target.id === 'jumpDate' && Core.validDate(e.target.value)) { state.cursor = e.target.value; state.filter = 'all'; state.category = null; render(true); }
  });
  document.addEventListener('keydown', function (e) {
    const choice=document.getElementById('choiceSheet');
    if(e.key==='Tab' && !choice.hidden){
      const controls=[...choice.querySelectorAll('button,input,[tabindex]')].filter(el=>!el.disabled&&el.tabIndex>=0&&el.getClientRects().length);
      const first=controls[0],last=controls[controls.length-1];
      if(!choice.contains(document.activeElement)||e.shiftKey&&document.activeElement===first||!e.shiftKey&&document.activeElement===last){e.preventDefault();(e.shiftKey?last:first).focus();}
    }
    if (e.key === 'Escape') closeTopLayer(); // 与安卓返回一致：只关最上层，未保存内容先确认
  });

  function updateFormAge() {
    const value = state.formProposedAt;
    document.getElementById('formAge').textContent = Core.validDateTime(value) ? ageText({proposedAt:value}) : '';
  }
  // Searchable in-page choices avoid the native datalist/IME floating popup.
  document.getElementById('taskForm').addEventListener('click',e=>{
    const button=e.target.closest('[data-choose]');if(button)openChoices(button.dataset.choose);
  });
  function keepInputVisible() {
    const active=document.activeElement,body=active&&active.closest('.sheet-body');
    if(!body || !active.matches('input,textarea,select'))return;
    const box=body.getBoundingClientRect(),rect=active.getBoundingClientRect();
    if(rect.bottom>box.bottom-12)body.scrollTop+=rect.bottom-box.bottom+12;
    else if(rect.top<box.top+12)body.scrollTop-=box.top+12-rect.top;
  }
  function syncVisibleViewport() {
    const v=window.visualViewport,height=v?v.height:innerHeight,offset=v?v.offsetTop:0;
    document.documentElement.style.setProperty('--keyboard-inset',Math.max(0,innerHeight-height-offset)+'px');
    document.documentElement.style.setProperty('--sheet-visible-height',Math.max(120,height-12)+'px');
    document.documentElement.classList.toggle('compact-sheet',height<260&&innerWidth>=420);
    requestAnimationFrame(keepInputVisible);
  }
  if(window.visualViewport){visualViewport.addEventListener('resize',syncVisibleViewport);visualViewport.addEventListener('scroll',syncVisibleViewport);}
  window.addEventListener('resize',syncVisibleViewport);
  document.addEventListener('focusin',()=>{syncVisibleViewport();setTimeout(keepInputVisible,180);});
  syncVisibleViewport();
  setInterval(function () {
    if (document.hidden) return;
    document.querySelectorAll('[data-age-id]').forEach(el => {
      const t = tasks.find(t => t.id === el.dataset.ageId); if (t) el.textContent = ageText(t);
    });
    if (!document.getElementById('taskSheet').hidden) updateFormAge();
    else if (state.tab === 'stats' && !['INPUT','SELECT'].includes(document.activeElement.tagName)) render();
  }, 60000);

  /* ---------- 启动 ---------- */
  applyTheme();
  render(true);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
    if ((settings.theme || 'system') === 'system') applyTheme();
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { updateUndo(); render(); }
  });
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () { /* 本地预览可忽略 */ });
    });
  }
})();
