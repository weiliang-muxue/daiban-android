/* Small offline SpreadsheetML writer. Text is always literal, never a formula. */
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./core.js') : root.TaskCore);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TaskSheet = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core) {
  'use strict';
  const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const MAX_BYTES = 20 * 1024 * 1024;
  const enc = new TextEncoder();
  const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const xml = value => String(value == null ? '' : value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/_x[0-9a-f]{4}_/gi, match => '_x005F_'+match.slice(1)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const col = n => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  function excelDate(value) {
    if (!value) return null;
    const parts = value.split(/[-T:]/).map(Number);
    const ms = Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3] || 0, parts[4] || 0);
    // Excel's 1900 date system includes the fictitious 1900-02-29.
    return (ms - Date.UTC(1899, 11, 31)) / 86400000 + (ms >= Date.UTC(1900, 2, 1) ? 1 : 0);
  }
  const dateCell = (value, dateOnly) => ({value:excelDate(value), style:dateOnly ? 4 : 2});
  function cell(ref, input, defaultStyle = 0) {
    const v = input && typeof input === 'object' ? input.value : input;
    const s = input && typeof input === 'object' ? input.style : defaultStyle;
    if (v == null || v === '') return '<c r="' + ref + '" s="' + s + '"/>';
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new Error('表格数值无效');
      return '<c r="' + ref + '" s="' + s + '"><v>' + v + '</v></c>';
    }
    return '<c r="' + ref + '" s="' + s + '" t="inlineStr"><is><t xml:space="preserve">' + xml(v) + '</t></is></c>';
  }
  function worksheet(title, scope, headers, widths, rows) {
    const end = col(headers.length - 1), last = Math.max(5, rows.length + 5);
    const lines = ['<row r="2" ht="25" customHeight="1">' + cell('A2', title, 6) + '</row>',
      '<row r="3" ht="36" customHeight="1">' + cell('A3', scope, 7) + '</row>',
      '<row r="5" ht="30" customHeight="1">' + headers.map((h,i) => cell(col(i)+'5',h,1)).join('') + '</row>'];
    let bytes = 0;
    rows.forEach((row,i) => {
      const line = '<row r="' + (i+6) + '">' + row.map((value,j) => cell(col(j)+(i+6),value)).join('') + '</row>';
      bytes += enc.encode(line).length;
      if (bytes > MAX_BYTES - 100000) throw new Error('表格超过 20 MB，请缩小日期范围后导出');
      lines.push(line);
    });
    return declaration + '<worksheet xmlns="' + ns + '"><dimension ref="A1:' + end + last + '"/>' +
      '<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      '<sheetFormatPr defaultRowHeight="32"/><cols>' + widths.map((w,i) => '<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('') + '</cols>' +
      '<sheetData>' + lines.join('') + '</sheetData><autoFilter ref="A5:' + end + last + '"/>' +
      '<mergeCells count="2"><mergeCell ref="A2:'+end+'2"/><mergeCell ref="A3:'+end+'3"/></mergeCells>' +
      '<pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup orientation="landscape"/></worksheet>';
  }
  function styles() {
    const xf = (font,fill,num,alignment='vertical="top" wrapText="1"') => '<xf numFmtId="'+num+'" fontId="'+font+'" fillId="'+fill+'" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1" applyNumberFormat="1"><alignment '+alignment+'/></xf>';
    return declaration + '<styleSheet xmlns="'+ns+'"><numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/><numFmt numFmtId="166" formatCode="0.00"/></numFmts>' +
      '<fonts count="4"><font><sz val="10"/><color rgb="FF1F2937"/><name val="微软雅黑"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="微软雅黑"/></font><font><b/><sz val="14"/><color rgb="FF1F2937"/><name val="微软雅黑"/></font><font><sz val="9"/><color rgb="FF64748B"/><name val="微软雅黑"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF4A67E8"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="9">'+xf(0,0,0)+xf(1,2,0,'vertical="center" wrapText="1"')+xf(0,0,164)+xf(0,0,166)+xf(0,0,165)+xf(0,0,1)+xf(2,0,0)+xf(3,0,0)+xf(0,0,9)+'</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }
  const crcTable = Array.from({length:256},(_,n) => { let c=n; for(let k=0;k<8;k++) c=c&1 ? 0xedb88320^(c>>>1) : c>>>1; return c>>>0; });
  function crc32(bytes) { let c=0xffffffff; for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8); return (c^0xffffffff)>>>0; }
  function zip(files) {
    const parts=[], central=[]; let offset=0;
    const header = size => { const bytes=new Uint8Array(size); return {bytes,view:new DataView(bytes.buffer)}; };
    for(const [name,content] of Object.entries(files)) {
      const n=enc.encode(name), data=enc.encode(content), crc=crc32(data), h=header(30), c=header(46);
      h.view.setUint32(0,0x04034b50,true); h.view.setUint16(4,20,true); h.view.setUint16(6,0x800,true); h.view.setUint16(12,33,true);
      h.view.setUint32(14,crc,true);h.view.setUint32(18,data.length,true);h.view.setUint32(22,data.length,true);h.view.setUint16(26,n.length,true);
      c.view.setUint32(0,0x02014b50,true);c.view.setUint16(4,20,true);c.view.setUint16(6,20,true);c.view.setUint16(8,0x800,true);c.view.setUint16(14,33,true);
      c.view.setUint32(16,crc,true);c.view.setUint32(20,data.length,true);c.view.setUint32(24,data.length,true);c.view.setUint16(28,n.length,true);c.view.setUint32(42,offset,true);
      parts.push(h.bytes,n,data);central.push(c.bytes,n);offset+=30+n.length+data.length;
      if(offset>MAX_BYTES)throw new Error('表格超过 20 MB，请缩小日期范围后导出');
    }
    const length=central.reduce((n,p)=>n+p.length,0), end=header(22), count=Object.keys(files).length;
    if(offset+length+22>MAX_BYTES)throw new Error('表格超过 20 MB，请缩小日期范围后导出');
    end.view.setUint32(0,0x06054b50,true);end.view.setUint16(8,count,true);end.view.setUint16(10,count,true);end.view.setUint32(12,length,true);end.view.setUint32(16,offset,true);
    const output=new Uint8Array(offset+length+22);let pos=0;for(const p of [...parts,...central,end.bytes]){output.set(p,pos);pos+=p.length;}return output;
  }
  function createWorkbook(tasks, options = {}) {
    const now=options.now == null ? Date.now() : options.now, title=options.title || '任务表格', by=options.groupBy || 'vendor';
    const scope=(options.scope || '全部日期')+'；共 '+tasks.length+' 条；导出时间 '+Core.localDateTime(now).replace('T',' ')+'；状态与时长截至导出时。';
    const headers=['序号','任务名称','任务描述','分类 / 模块','任务厂商','任务负责人','提出时间','期望完成日期','已提出时长 / 完成用时','用时（小时）','任务状态','优先级','完成时间','记录日期'];
    const rows=tasks.slice().sort((a,b)=>Core.proposedAt(a).localeCompare(Core.proposedAt(b))||a.id.localeCompare(b.id)).map((t,i)=>{
      const known=!t.done || !!t.completedAt, elapsed=known ? Core.elapsedMs(t,now) : null;
      return [i+1,t.title,t.note,t.category,t.vendor,t.assignee,dateCell(Core.proposedAt(t)),dateCell((t.expectedAt||'').slice(0,10),true),known ? Core.durationLabel(elapsed) : '完成时间未记录',
        {value:known ? Math.round(elapsed/36000)/100 : null,style:3},t.done ? '已完成' : Core.isOverdue(t,now) ? '已逾期' : '待办',({high:'高',medium:'中',low:'低'})[t.priority] || '中',dateCell(t.completedAt),dateCell(t.date,true)];
    });
    const labels=by==='vendorAssignee' ? ['厂商','负责人'] : [{vendor:'厂商',assignee:'负责人',category:'分类 / 模块'}[by] || '厂商'];
    const groups=Core.groupTasks(tasks,by,now).map(g=>[...g.values.map(v=>v || (by==='category' ? '未填写' : '未填写')),g.total,g.pending,g.done,g.overdue,{value:g.total ? g.done/g.total : 0,style:8},g.pending ? Core.durationLabel(g.maxPendingMs) : '—']);
    const sheets=[worksheet(title,scope,headers,[7,28,48,20,24,20,22,22,24,16,14,10,22,16],rows),
      worksheet('分组统计',scope,[...labels,'总数','待办','完成','逾期','完成率','最长待办时长'],[...labels.map(()=>24),10,10,10,10,12,24],groups)];
    const files={
      '[Content_Types].xml':declaration+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+sheets.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')+'</Types>',
      '_rels/.rels':declaration+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      'xl/workbook.xml':declaration+'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="任务明细" sheetId="1" r:id="rId1"/><sheet name="分组统计" sheetId="2" r:id="rId2"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':declaration+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+sheets.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'<Relationship Id="rId3" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>',
      'xl/styles.xml':styles()
    };
    sheets.forEach((s,i)=>files['xl/worksheets/sheet'+(i+1)+'.xml']=s);return zip(files);
  }
  return {MIME,MAX_BYTES,createWorkbook};
});
