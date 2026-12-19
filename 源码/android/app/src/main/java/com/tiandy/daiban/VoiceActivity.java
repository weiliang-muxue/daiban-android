package com.tiandy.daiban;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.media.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/** Separate local workspace for recordings; the ordinary task Activity stays unchanged. */
public class VoiceActivity extends Activity {
    private static final java.util.concurrent.atomic.AtomicBoolean ENGINE_RUNNING = new java.util.concurrent.atomic.AtomicBoolean(false);
    private static final int MIC=81, IMPORT_AUDIO=82, EXPORT_TEXT=83, IMPORT_JSON=84;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private VoiceStore store;
    private LinearLayout page, content, controls;
    private TextView status, hint;
    private Spinner speakerCount;
    private volatile String working=""; // 当前后台操作：转写 / 导入音频 / 导入文字 / 导出，用于返回确认的提示
    private Button record, importAudio, cancel;
    private JSONObject selected;
    private volatile boolean busy, cancelled, recording;
    private AudioRecord recorder;
    private MediaPlayer player;
    private boolean picking;
    private long recordStarted;
    private int bg, fg, muted, card;
    private boolean dark, themePending;
    private AlertDialog editDialog; // 正在编辑的名称 / 姓名 / 段落对话框：打开期间推迟深浅色 recreate，避免未保存的输入丢失
    private String operationText="音频和文字只保存在本机。";

    @Override public void onCreate(Bundle state) {
        dark = getIntent().getBooleanExtra("dark", (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES);
        // 页面重建（系统深浅色切换后 recreate）时以保存的深浅色为准
        if(state!=null&&state.containsKey("dark"))dark=state.getBoolean("dark");
        // 主题跟随主页面传入的深浅色（而不是系统），对话框、输入框与页面一致
        setTheme(dark ? R.style.AppThemeDark : R.style.AppThemeLight);
        super.onCreate(state); store=new VoiceStore(this);
        if(state!=null){picking=state.getBoolean("picking");String id=state.getString("selected");for(JSONObject r:store.list())if(r.optString("id").equals(id)){selected=r;break;}}
        bg=Color.parseColor(dark?"#14161D":"#F6F7FA");fg=Color.parseColor(dark?"#F3F4F7":"#202638");muted=Color.parseColor(dark?"#AAB1C2":"#626C80");card=Color.parseColor(dark?"#242837":"#FFFFFF");
        // 全面屏：系统栏与页面同色，规则与 MainActivity 一致（浅色用深色图标 / 按键，API 24–25 浅色时导航栏用黑色）；窗口背景同页面色，打开时不闪白
        MainActivity.applySystemBars(getWindow(),dark,bg);getWindow().setBackgroundDrawable(new ColorDrawable(bg));
        page=new LinearLayout(this);page.setOrientation(LinearLayout.VERTICAL);page.setPadding(dp(16),dp(10),dp(16),0);page.setBackgroundColor(bg);setContentView(page);
        LinearLayout bar=row();bar.addView(button("‹ 返回",v->onBackPressed()));TextView title=label("离线语音",21);bar.addView(title,new LinearLayout.LayoutParams(0,-2,1));bar.addView(button("说明",v->help()));page.addView(bar);
        hint=label("录音 / 导入 → 区分发言人 → 转写",14);page.addView(hint);
        // 说明文字占剩余宽度并可换行，大字体 / 窄屏时人数选择框仍完整显示
        LinearLayout count=row();count.addView(label("发言人数（知道人数就选，区分更准）",14),new LinearLayout.LayoutParams(0,-2,1));speakerCount=new Spinner(this);speakerCount.setPopupBackgroundDrawable(new ColorDrawable(card));speakerCount.setBackgroundTintList(ColorStateList.valueOf(muted));
        speakerCount.setAdapter(spinnerAdapter(Arrays.asList(new String[]{"自动判断","1 人","2 人","3 人","4 人","5 人","6 人","7 人","8 人"})));count.addView(speakerCount);page.addView(count);
        // 记住上次选择的发言人数：固定人数的例会不用每次重选（仍可随时改）
        SharedPreferences prefs=getSharedPreferences("voice_ui",MODE_PRIVATE);speakerCount.setSelection(Math.max(0,Math.min(8,prefs.getInt("speakers",0))));
        speakerCount.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener(){
            @Override public void onItemSelected(AdapterView<?> parent,View view,int position,long id){if(prefs.getInt("speakers",0)!=position)prefs.edit().putInt("speakers",position).apply();}
            @Override public void onNothingSelected(AdapterView<?> parent){}});
        controls=row();record=button("开始录音",v->{if(recording)stopRecording();else requestRecord();});importAudio=button("导入音频",v->pick(IMPORT_AUDIO,"audio/*"));cancel=button("取消处理",v->{cancelled=true;setStatus("正在取消，当前分析结束后停止；音频保留。");});
        controls.addView(record,new LinearLayout.LayoutParams(0,-2,1));controls.addView(importAudio,new LinearLayout.LayoutParams(0,-2,1));controls.addView(cancel);cancel.setVisibility(View.GONE);page.addView(controls);
        status=label(operationText,13);status.setPadding(0,dp(6),0,dp(10));status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);page.addView(status);
        // 列表底部留白 24dp：滚到底时最后一个按钮不贴着手势条
        ScrollView scroll=new ScrollView(this);content=new LinearLayout(this);content.setOrientation(LinearLayout.VERTICAL);content.setPadding(0,0,0,dp(24));scroll.addView(content);page.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        applyCompactLayout(getResources().getConfiguration());render();
    }
    /** 横屏或分屏时可用高度只有约 350dp：隐藏固定说明行，把空间留给记录列表；旋转不重建页面（清单声明了 orientation|screenSize），录音不中断。 */
    private void applyCompactLayout(Configuration c){hint.setVisibility(c.screenHeightDp>0&&c.screenHeightDp<480?View.GONE:View.VISIBLE);}
    /** 系统深浅色在本页前台切换（清单声明了 uiMode，页面不重建）：主页面是“跟随系统”时按新深浅色重建本页（C-003 发现 21/22 截图不变）。
     *  录音、转写、导入导出或选择文件期间不重建，结束后再切换，避免中断录音或任务。手动选择深 / 浅色时保持不变。 */
    @Override public void onConfigurationChanged(Configuration c){super.onConfigurationChanged(c);applyCompactLayout(c);
        boolean night=(c.uiMode&Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES;
        if(!getSharedPreferences("daiban_ui",MODE_PRIVATE).getBoolean("followSystem",true))return;
        themePending=night!=dark;getIntent().putExtra("dark",night);if(themePending)handler.post(this::applyPendingTheme);}
    private void applyPendingTheme(){if(!themePending||busy||recording||picking||editDialog!=null||isFinishing()||isDestroyed())return;themePending=false;dark=!dark;recreate();}
    /** 页面上的下拉框文字跟随页面深浅色：系统 Light 主题默认黑字，深色页上看不清（C-002 问题 3）。对话框是系统浅色底，不用此适配器。 */
    private ArrayAdapter<String> spinnerAdapter(List<String> items){return new ArrayAdapter<String>(this,android.R.layout.simple_spinner_dropdown_item,items){
        private View tint(View v){if(v instanceof TextView)((TextView)v).setTextColor(fg);return v;}
        @Override public View getView(int i,View c,ViewGroup g){return tint(super.getView(i,c,g));}
        @Override public View getDropDownView(int i,View c,ViewGroup g){View v=tint(super.getDropDownView(i,c,g));v.setBackgroundColor(card);return v;}};}
    private int dp(int v){return Math.round(v*getResources().getDisplayMetrics().density);}
    private LinearLayout row(){LinearLayout r=new LinearLayout(this);r.setGravity(Gravity.CENTER_VERTICAL);return r;}
    private TextView label(String s,int size){TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(size<14?muted:fg);t.setPadding(0,dp(6),0,dp(6));return t;}
    private Button button(String s,View.OnClickListener l){Button b=new Button(this);b.setText(s);b.setAllCaps(false);b.setTextSize(14);b.setMinHeight(dp(48));b.setOnClickListener(l);return b;}
    private void setStatus(String s){operationText=s;runOnUiThread(()->{if(!isDestroyed())status.setText(s);});}
    private void toast(String s){runOnUiThread(()->{if(!isDestroyed())Toast.makeText(this,s,Toast.LENGTH_LONG).show();});}
    private void setBusy(boolean b){busy=b;if(!b)working="";runOnUiThread(()->{if(isDestroyed())return;record.setEnabled(!b);importAudio.setEnabled(!b);speakerCount.setEnabled(!b);cancel.setVisibility(b?View.VISIBLE:View.GONE);if(b)getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);render();});}
    private void fail(Throwable e){android.util.Log.e("DaibanVoice","Local audio operation failed",e);setStatus(e instanceof CancellationException?"已取消，可打开记录重新转写。":"处理未完成："+(e.getMessage()==null?"请重试或换一段音频":e.getMessage()));}
    private void render(){if(themePending)handler.post(this::applyPendingTheme);
        content.removeAllViews();
        if(selected==null){
            List<JSONObject> list=store.list();content.addView(label("语音记录 · "+list.size(),18));
            if(list.isEmpty())content.addView(label("还没有语音记录。支持普通话等语音，单段最长 10 分钟。",14));
            for(JSONObject s:list){Button b=button(s.optString("title")+"\n"+s.optString("created")+" · "+VoiceStore.time(s.optDouble("duration"))+"\n"+s.optString("status"),v->{if(!busy&&!recording){selected=s;render();}});b.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);content.addView(b);}
            Button restore=button("导入语音文字备份",v->pick(IMPORT_JSON,"application/json"));restore.setEnabled(!busy&&!recording);content.addView(restore);return;
        }
        Button back=button("‹ 全部语音记录",v->{if(!busy&&!recording){stopPlayer();selected=null;render();}});back.setEnabled(!busy&&!recording);content.addView(back);
        TextView heading=label(selected.optString("title"),20);heading.setOnClickListener(v->{if(!busy)editTitle();});content.addView(heading);
        content.addView(label(selected.optString("created")+" · "+VoiceStore.time(selected.optDouble("duration"))+" · "+selected.optString("status"),13));
        if(busy||recording)return;
        LinearLayout actions=row();actions.addView(button("存为随想",v->toIdea()),new LinearLayout.LayoutParams(0,-2,1));actions.addView(button("导出",v->exportMenu()),new LinearLayout.LayoutParams(0,-2,1));content.addView(actions);
        LinearLayout audioActions=row();audioActions.addView(button("播放原音频",v->play()),new LinearLayout.LayoutParams(0,-2,1));audioActions.addView(button("重新转写",v->{try{if(selected.getJSONArray("segments").length()==0)process(selected);else new AlertDialog.Builder(this).setTitle("重新转写").setMessage("将替换此记录的文字和发言人名称，原音频保留。").setNegativeButton("取消",null).setPositiveButton("重新转写",(d,w)->process(selected)).show();}catch(Exception e){fail(e);}}),new LinearLayout.LayoutParams(0,-2,1));content.addView(audioActions);
        try{
            JSONArray segs=selected.getJSONArray("segments");Set<Integer> speakers=new LinkedHashSet<>();for(int i=0;i<segs.length();i++)speakers.add(segs.getJSONObject(i).getInt("speaker"));
            if(!speakers.isEmpty())content.addView(label("点姓名可重命名，点段落可修改文字 / 发言人",13));
            for(int id:speakers)content.addView(button(VoiceStore.speaker(selected,id)+" · 重命名",v->rename(id)));
            for(int i=0;i<segs.length();i++){
                final int index=i;JSONObject s=segs.getJSONObject(i);LinearLayout item=new LinearLayout(this);item.setOrientation(LinearLayout.VERTICAL);item.setPadding(dp(12),dp(8),dp(12),dp(8));item.setBackgroundColor(card);
                item.addView(label(VoiceStore.time(s.optDouble("start"))+"–"+VoiceStore.time(s.optDouble("end"))+"  "+VoiceStore.speaker(selected,s.optInt("speaker",1))+(s.optBoolean("overlap")?" · 重叠待核对":""),13));
                String body = s.optString("text");
                if (body.isEmpty()) {
                    body = s.has("overlapText") ? "疑似重复，点此核对或恢复" : "（未识别出文字，点此补充）";
                }
                item.addView(label(body, 16));
                item.setOnClickListener(v->editSegment(index));item.setContentDescription("编辑第 "+(i+1)+" 段");item.setFocusable(true);
                LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.bottomMargin=dp(8);content.addView(item,lp);
            }
            content.addView(button("删除这条语音记录",v->new AlertDialog.Builder(this).setTitle("删除语音记录").setMessage("将删除此记录及原音频，已存入随想的内容保留。").setNegativeButton("取消",null).setPositiveButton("删除",(d,w)->{try{stopPlayer();store.delete(selected);selected=null;render();}catch(Exception e){fail(e);}}).show()));
        }catch(Exception e){fail(e);}
    }
    private void editTitle(){EditText e=input(selected.optString("title"),1,100);showEditor(new AlertDialog.Builder(this).setTitle("记录名称").setView(padded(e)).setNegativeButton("取消",null).setPositiveButton("保存",(d,w)->{try{String v=e.getText().toString().trim();if(!v.isEmpty()){selected.put("title",v);store.save(selected);render();}}catch(Exception ex){fail(ex);}}));}
    private void showEditor(AlertDialog.Builder b){editDialog=b.setOnDismissListener(d->{editDialog=null;if(themePending)handler.post(this::applyPendingTheme);}).show();}
    // 单行框（名称 / 姓名）用 setSingleLine：长文本在一行内横向滚动，不会换行后被裁掉第二行
    private EditText input(String text,int lines,int limit){EditText e=new EditText(this);if(lines==1)e.setSingleLine(true);else{e.setMinLines(lines);e.setMaxLines(12);}e.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(limit)});e.setText(text);if(lines==1)e.setSelection(e.length());return e;}
    // 对话框里的输入框左右留出 16dp，与“编辑段落”一致，不贴边
    private View padded(View v){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);l.setPadding(dp(16),dp(4),dp(16),0);l.addView(v,new LinearLayout.LayoutParams(-1,-2));return l;}
    private void rename(int id){EditText e=input(VoiceStore.speaker(selected,id),1,40);showEditor(new AlertDialog.Builder(this).setTitle("修改发言人姓名").setView(padded(e)).setNegativeButton("取消",null).setPositiveButton("保存",(d,w)->{try{String n=e.getText().toString().trim();if(!n.isEmpty()){selected.getJSONObject("speakers").put(String.valueOf(id),n);store.save(selected);render();}}catch(Exception ex){fail(ex);}}));}
    private void editSegment(int index) {
        try {
            JSONArray segments = selected.getJSONArray("segments");
            JSONObject segment = segments.getJSONObject(index);
            LinearLayout layout = new LinearLayout(this);
            layout.setPadding(dp(16), 0, dp(16), 0);
            layout.setOrientation(LinearLayout.VERTICAL);
            String original = segment.optString("text");
            if (original.isEmpty() && segment.has("overlapText")) {
                layout.addView(label("这段话可能已记在另一位发言人名下。保存可恢复下方文字。", 14));
                original = segment.optString("overlapText");
            }
            EditText text = input(original, 4, 10000);
            layout.addView(text);

            int maximum = 1;
            for (int i = 0; i < segments.length(); i++) {
                maximum = Math.max(maximum, segments.getJSONObject(i).optInt("speaker", 1));
            }
            List<String> names = new ArrayList<>();
            for (int id = 1; id <= Math.min(100, maximum + 1); id++) {
                names.add(id > maximum ? "新增发言人 " + id : VoiceStore.speaker(selected, id));
            }
            Spinner speakers = new Spinner(this);
            speakers.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, names));
            speakers.setSelection(Math.max(0, segment.optInt("speaker", 1) - 1));
            layout.addView(speakers);

            showEditor(new AlertDialog.Builder(this).setTitle("编辑段落").setView(layout)
                    .setNegativeButton("取消", null)
                    .setPositiveButton("保存", (dialog, which) -> {
                        try {
                            JSONObject updated = new JSONObject(segment.toString());
                            updated.put("text", text.getText().toString().trim());
                            updated.put("speaker", speakers.getSelectedItemPosition() + 1);
                            updated.remove("overlapText");
                            segments.put(index, updated);
                            try {
                                store.save(selected);
                            } catch (Exception error) {
                                segments.put(index, segment);
                                throw error;
                            }
                            render();
                        } catch (Exception error) {
                            fail(error);
                        }
                    }));
        } catch (Exception error) {
            fail(error);
        }
    }
    private void toIdea(){try{String text=VoiceStore.text(selected);if(text.length()>10000){toast("超过随想 10000 字上限，请导出文字后分段保存");return;}if(selected.getJSONArray("segments").length()==0){toast("请先完成转写");return;}setResult(RESULT_OK,new Intent().putExtra("transcript",text));finish();}catch(Exception e){fail(e);}}
    private void pick(int code,String mime){if(busy||recording||picking)return;stopPlayer();Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_LOCAL_ONLY,true);try{picking=true;startActivityForResult(i,code);}catch(Exception e){picking=false;fail(e);}}
    private File pendingExport(){return new File(getCacheDir(),"voice-pending-export.bin");}
    private void exportMenu(){if(picking||busy)return;new AlertDialog.Builder(this).setTitle("导出这条语音记录").setItems(new String[]{"文字 TXT","文字备份 JSON（不含音频）","原音频 WAV"},(d,which)->{try{
        String ext,mime;byte[] bytes=null;
        if(which==0){bytes=VoiceStore.text(selected).getBytes(StandardCharsets.UTF_8);ext=".txt";mime="text/plain";}
        else if(which==1){bytes=new JSONObject().put("voiceVersion",1).put("record",selected).toString(2).getBytes(StandardCharsets.UTF_8);ext=".json";mime="application/json";}
        else{File pcm=store.file(selected,".pcm");if(!pcm.exists()){toast("此记录没有原音频");return;}VoiceAudio.wav(pcm,pendingExport());ext=".wav";mime="audio/wav";}
        if(bytes!=null)try(FileOutputStream out=new FileOutputStream(pendingExport())){out.write(bytes);out.getFD().sync();}
        Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_LOCAL_ONLY,true).putExtra(Intent.EXTRA_TITLE,"语音-"+selected.optString("created").replaceAll("[^0-9]","")+ext);picking=true;startActivityForResult(i,EXPORT_TEXT);
    }catch(Exception e){picking=false;fail(e);}}).show();}
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);picking=false;if(themePending)handler.post(this::applyPendingTheme);if(result!=RESULT_OK||data==null||data.getData()==null){if(request==EXPORT_TEXT)pendingExport().delete();return;}Uri uri=data.getData();
        if(request==IMPORT_AUDIO){cancelled=false;working="导入音频";setBusy(true);setStatus("正在读取本机音频…");worker.execute(()->{JSONObject recordData=null;try{recordData=store.create("导入音频 "+store.now());VoiceAudio.decode(this,uri,store.file(recordData,".pcm"),progress(recordData));recordData.put("duration",store.file(recordData,".pcm").length()/32000.0);store.save(recordData);JSONObject r=recordData;runOnUiThread(()->{if(isFinishing()||isDestroyed()){setBusy(false);return;}selected=r;setBusy(false);process(r);});}catch(Throwable e){if(recordData!=null)try{store.delete(recordData);}catch(Exception ignored){}fail(e);setBusy(false);}});}
        else if(request==IMPORT_JSON){working="导入文字";setBusy(true);worker.execute(()->{try{byte[] b=readLimited(uri,2*1024*1024);JSONObject r=store.validateImport(new JSONObject(new String(b,StandardCharsets.UTF_8)));store.save(r);runOnUiThread(()->{selected=r;render();});toast("语音文字已导入");}catch(Exception e){fail(e);}finally{setBusy(false);}});}
        else if(request==EXPORT_TEXT){working="导出";setBusy(true);worker.execute(()->{try(InputStream in=new FileInputStream(pendingExport());OutputStream out=getContentResolver().openOutputStream(uri,"wt")){if(out==null)throw new IOException("无法写入文件");byte[] b=new byte[8192];int n;while((n=in.read(b))>0)out.write(b,0,n);out.flush();pendingExport().delete();toast("文件已保存");}catch(Exception e){fail(e);}finally{setBusy(false);}});}
    }
    private byte[] readLimited(Uri uri,int max)throws Exception{try(InputStream in=getContentResolver().openInputStream(uri);ByteArrayOutputStream out=new ByteArrayOutputStream()){if(in==null)throw new IOException("无法读取文件");byte[] b=new byte[8192];int n;while((n=in.read(b))>0){if(out.size()+n>max)throw new IOException("文件过大");out.write(b,0,n);}return out.toByteArray();}}
    private VoiceEngine.Progress progress(JSONObject r){return new VoiceEngine.Progress(){public void update(String s){if(!cancelled)setStatus(s);}public boolean cancelled(){return cancelled;}public void segment(JSONObject s)throws Exception{r.getJSONArray("segments").put(s);store.save(r);}};}
    private void process(JSONObject r){if(busy||recording||isFinishing()||isDestroyed())return;try{if(!store.file(r,".pcm").exists()){toast("此记录没有原音频");return;}}catch(Exception e){fail(e);return;}if(!ENGINE_RUNNING.compareAndSet(false,true)){toast("上一段分析正在结束，请稍后再试");return;}stopPlayer();final int people=speakerCount.getSelectedItemPosition();cancelled=false;working="转写";setBusy(true);worker.execute(()->{try{
        r.put("segments",new JSONArray()).put("speakers",new JSONObject()).put("status","转写中（中断后可重试）");store.save(r);
        float[] samples=VoiceAudio.read(store.file(r,".pcm"));JSONArray result=VoiceEngine.transcribe(getAssets(),samples,people,progress(r));
        r.put("segments",result).put("status",result.length()==0?"未检测到可转写的说话声":"已转写");store.save(r);Set<Integer> found=new HashSet<>();for(int i=0;i<result.length();i++)found.add(result.getJSONObject(i).optInt("speaker",1));setStatus(result.length()==0?"未检测到说话声，请检查音量或换一段录音。":people==0&&found.size()>=5?"自动区分出 "+found.size()+" 位发言人，可能偏多：在“发言人数”选实际人数后点“重新转写”会更准。":"转写已保存，可核对发言人和文字。");
    }catch(Throwable e){try{r.put("status",e instanceof CancellationException?"已取消，可重新转写":"转写未完成，可重试");store.save(r);}catch(Exception ignored){}fail(e);}finally{ENGINE_RUNNING.set(false);setBusy(false);}});}
    private void requestRecord(){if(busy||picking)return;stopPlayer();if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},MIC);return;}startRecording();}
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] grants){super.onRequestPermissionsResult(request,permissions,grants);if(request==MIC){if(grants.length>0&&grants[0]==PackageManager.PERMISSION_GRANTED)startRecording();else setStatus("未获得麦克风权限，仍可导入本机音频转写。");}}
    @SuppressLint("MissingPermission") private void startRecording(){try{
        JSONObject r=store.create("录音 "+store.now());selected=r;store.save(r);int min=AudioRecord.getMinBufferSize(16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT);if(min<=0)throw new IOException("设备不支持 16 kHz 录音");
        // 优先使用“语音识别”录音源（系统为识别调校，不做通话式压缩 / 回声处理）；创建失败或未初始化时回退普通麦克风
        try{recorder=new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,Math.max(min*2,8192));}catch(RuntimeException e){recorder=null;}
        if(recorder==null||recorder.getState()!=AudioRecord.STATE_INITIALIZED){if(recorder!=null)recorder.release();recorder=new AudioRecord(MediaRecorder.AudioSource.MIC,16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,Math.max(min*2,8192));}
        if(recorder.getState()!=AudioRecord.STATE_INITIALIZED)throw new IOException("麦克风初始化失败");recorder.startRecording();recording=true;cancelled=false;recordStarted=SystemClock.elapsedRealtime();record.setText("停止并转写");importAudio.setEnabled(false);speakerCount.setEnabled(false);getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);render();handler.post(tick);
        worker.execute(()->{try(OutputStream out=new BufferedOutputStream(new FileOutputStream(store.file(r,".pcm")))){byte[] buffer=new byte[4096];int total=0;while(recording&&total<VoiceAudio.MAX_BYTES){int n=recorder.read(buffer,0,Math.min(buffer.length,VoiceAudio.MAX_BYTES-total));if(n<0){if(!recording)break;throw new IOException("录音被中断");}if(n>0){out.write(buffer,0,n);total+=n;}}r.put("duration",total/32000.0).put("status","待转写");}catch(Exception e){fail(e);}finally{recording=false;handler.removeCallbacks(tick);if(recorder!=null){try{recorder.stop();}catch(Exception ignored){}recorder.release();recorder=null;}try{store.save(r);}catch(Exception e){fail(e);}runOnUiThread(()->{if(isDestroyed())return;record.setText("开始录音");importAudio.setEnabled(true);speakerCount.setEnabled(true);getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);render();if(!cancelled)process(r);else setStatus("录音已保存，可打开记录继续转写。");});}});
    }catch(Exception e){recording=false;if(recorder!=null){recorder.release();recorder=null;}fail(e);}}
    private final Runnable tick=new Runnable(){public void run(){if(recording){setStatus("正在录音 "+VoiceStore.time((SystemClock.elapsedRealtime()-recordStarted)/1000.0)+" · 最长 10 分钟");handler.postDelayed(this,1000);}}};
    private void stopRecording(){recording=false;if(recorder!=null)try{recorder.stop();}catch(Exception ignored){}record.setEnabled(false);handler.postDelayed(()->{if(!busy&&!recording&&!isDestroyed())record.setEnabled(true);},300);setStatus("录音已停止，正在保存…");}
    private void play(){try{if(player!=null){stopPlayer();return;}File pcm=store.file(selected,".pcm");if(!pcm.exists()){toast("此记录没有原音频");return;}File wav=VoiceAudio.wav(pcm,new File(getCacheDir(),"voice-play.wav"));player=new MediaPlayer();player.setDataSource(wav.getAbsolutePath());player.setOnCompletionListener(p->stopPlayer());player.prepare();player.start();toast("正在播放，再点一次停止");}catch(Exception e){stopPlayer();fail(e);}}
    private void stopPlayer(){if(player!=null){try{player.stop();}catch(Exception ignored){}player.release();player=null;}}
    private void help(){StringBuilder text=new StringBuilder("录音和模型均在本机处理，无联网权限。单段最长 10 分钟；支持系统可解码的 WAV / MP3 / M4A 等音频。\n\n自动区分的是本段录音中的声音，不会识别真实身份。可选已知人数，并修改姓名、段落与发言人。多人同时说话、噪声和短句可能错分或漏字；重叠段落需人工核对。\n\n切到后台会停止录音并保留音频。任务备份与语音文字备份独立；语音导出菜单提供 TXT、JSON 和 WAV。\n\n模型与作者：FireRedASR2 AED（FireRedTeam）；CAM++（3D-Speaker / 阿里巴巴）；pyannote segmentation-3.0；sherpa-onnx（k2-fsa）；ONNX Runtime（Microsoft）。\n\n");
        try{for(String name:getAssets().list("voice-licenses")){text.append('\n').append(name).append('\n');try(InputStream in=getAssets().open("voice-licenses/"+name);ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[4096];int n;while((n=in.read(b))>0)out.write(b,0,n);text.append(out.toString("UTF-8")).append('\n');}}}catch(Exception ignored){}
        ScrollView scroll=new ScrollView(this);TextView t=label(text.toString(),14);t.setPadding(dp(20),0,dp(20),0);scroll.addView(t);new AlertDialog.Builder(this).setTitle("离线语音使用说明").setView(scroll).setPositiveButton("知道了",null).show();}
    @Override public void onBackPressed(){if(selected!=null&&!busy&&!recording){stopPlayer();selected=null;render();return;}
        // 全面屏侧滑返回容易误触：录音 / 转写 / 导入 / 导出进行中先确认，避免整段操作被意外取消
        if(busy||recording){confirmLeave();return;}
        cancelled=true;super.onBackPressed();}
    /** 按当前操作说明返回的后果；对话框打开期间操作若已结束，确认后按普通返回处理（详情页先回列表）。 */
    private void confirmLeave(){
        String title,message,action;
        if(recording){title="正在录音";message="返回将停止录音，已录下的音频会保留，可稍后转写。";action="停止并返回";}
        else if("转写".equals(working)){title="正在转写";message="返回将取消转写，原音频和已完成的段落会保留，可稍后重新转写。";action="取消并返回";}
        else if("导入音频".equals(working)){title="正在导入音频";message="返回将取消导入，原文件不受影响，可稍后重新导入。";action="取消并返回";}
        else{title="正在处理文件";message="导入或导出会在后台继续完成，返回不影响已保存的记录。";action="返回";}
        new AlertDialog.Builder(this).setTitle(title).setMessage(message).setNegativeButton("继续",null)
            .setPositiveButton(action,(d,w)->{if(busy||recording){cancelled=true;if(recording)stopRecording();finish();}else onBackPressed();}).show();}
    @Override protected void onStop(){if(recording){cancelled=true;stopRecording();}stopPlayer();super.onStop();}
    @Override protected void onSaveInstanceState(Bundle out){out.putBoolean("picking",picking);out.putBoolean("dark",themePending?!dark:dark);if(selected!=null)out.putString("selected",selected.optString("id"));super.onSaveInstanceState(out);}
    @Override protected void onDestroy(){if(editDialog!=null){AlertDialog d=editDialog;editDialog=null;d.setOnDismissListener(null);d.dismiss();}cancelled=true;recording=false;handler.removeCallbacks(tick);worker.shutdown();stopPlayer();super.onDestroy();}
}
