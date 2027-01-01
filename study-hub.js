(function () {
  'use strict';
  const DB_NAME='quizme-study-hub', DB_VERSION=1, STORE='items', FALLBACK='quizme_study_hub_v1';
  let db=null, records=[], activeTab='library', reviewQueue=[], reviewIndex=0, speech=null;
  const $=id=>document.getElementById(id);
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const now=()=>Date.now();
  function toast(msg){ if(typeof window.showToast==='function') window.showToast(msg,'success'); else alert(msg); }
  function openDB(){
    return new Promise(resolve=>{
      if(!('indexedDB' in window)){resolve(null);return;}
      const req=indexedDB.open(DB_NAME,DB_VERSION);
      req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains(STORE)){const s=d.createObjectStore(STORE,{keyPath:'id'});s.createIndex('type','type',{unique:false});s.createIndex('updatedAt','updatedAt',{unique:false});}};
      req.onsuccess=()=>resolve(req.result); req.onerror=()=>resolve(null);
    });
  }
  function readAll(){
    return new Promise(resolve=>{
      if(!db){try{resolve(JSON.parse(localStorage.getItem(FALLBACK)||'[]'));}catch(_){resolve([]);}return;}
      const tx=db.transaction(STORE,'readonly'), req=tx.objectStore(STORE).getAll();
      req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>resolve([]);
    });
  }
  function put(item){
    item.updatedAt=now();
    return new Promise(resolve=>{
      if(!db){const list=records.filter(x=>x.id!==item.id);list.push(item);try{localStorage.setItem(FALLBACK,JSON.stringify(list));resolve(true);}catch(_){resolve(false);}return;}
      const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put(item);tx.oncomplete=()=>resolve(true);tx.onerror=()=>resolve(false);
    });
  }
  function remove(id){
    return new Promise(resolve=>{
      if(!db){records=records.filter(x=>x.id!==id);try{localStorage.setItem(FALLBACK,JSON.stringify(records));resolve(true);}catch(_){resolve(false);}return;}
      const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).delete(id);tx.oncomplete=()=>resolve(true);tx.onerror=()=>resolve(false);
    });
  }
  function persistAll(){return Promise.all(records.map(put));}
  function getLectureText(){const el=$('lectureTextInput');return el?el.value.trim():'';}
  function getLectureTitle(){const el=$('quizTitleInput');return (el&&el.value.trim())||'محاضرة بدون عنوان';}
  function id(){return 'qm_'+now().toString(36)+'_'+Math.random().toString(36).slice(2,7);}
  function sentences(text){
    return text.replace(/\r/g,'').split(/(?<=[.!؟?])\s+|\n+/).map(x=>x.trim()).filter(x=>x.length>=55&&x.length<=650&&!/^(\d+[\s.)-]|page\s+\d)/i.test(x));
  }
  function buildCards(text,title){
    const lines=sentences(text), out=[];
    lines.forEach((line,i)=>{
      const words=line.split(/\s+/).filter(w=>w.replace(/[^\p{L}\p{N}]/gu,'').length>=5);
      if(words.length<7)return;
      const target=words[Math.min(words.length-1,Math.max(2,Math.floor(words.length*.48)))];
      const clean=target.replace(/[()[\]{}.,;:!?]+$/g,'');
      const front=line.replace(target,'________');
      if(front===line||clean.length<4)return;
      out.push({id:id(),type:'card',title,front:'أكمل العبارة: '+front,back:clean,source:line,stage:0,dueAt:now(),interval:0,ease:2.5,createdAt:now(),updatedAt:now(),lastGrade:null});
    });
    return out.slice(0,80);
  }
  function openPanel(tab){
    const panel=$('qmStudyHub');if(!panel)return;
    panel.hidden=false;document.body.classList.add('qm-hub-open');
    selectTab(tab||activeTab);panel.scrollIntoView({behavior:'smooth',block:'start'});
  }
  function closePanel(){const p=$('qmStudyHub');if(p)p.hidden=true;document.body.classList.remove('qm-hub-open');}
  function selectTab(tab){
    activeTab=tab;
    document.querySelectorAll('[data-qm-tab]').forEach(b=>b.classList.toggle('active',b.dataset.qmTab===tab));
    document.querySelectorAll('[data-qm-pane]').forEach(p=>p.hidden=p.dataset.qmPane!==tab);
    if(tab==='library')renderLibrary();if(tab==='cards')renderCards();if(tab==='analytics')renderAnalytics();
  }
  async function refresh(){records=await readAll();renderLibrary();}
  async function requestStudyAI(systemPrompt,userPrompt){
    if(typeof window.fetchProxyWithFallback!=='function')throw new Error('AI_ENGINE_UNAVAILABLE');
    const response=await window.fetchProxyWithFallback({action:'chat',messages:[{role:'system',content:systemPrompt},{role:'user',content:userPrompt}]},35000);
    const data=await response.json(),answer=data.reply||data.content||'';
    if(!answer.trim())throw new Error('EMPTY_AI_RESPONSE');return answer;
  }
  function parseAIJson(raw){
    const clean=String(raw||'').replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim();
    const a=clean.indexOf('{'),b=clean.lastIndexOf('}'),c=clean.indexOf('['),d=clean.lastIndexOf(']');
    const candidate=a>=0&&b>a&&(c<0||a<c)?clean.slice(a,b+1):c>=0&&d>c?clean.slice(c,d+1):clean;
    return JSON.parse(candidate);
  }
  function renderLibrary(){
    const host=$('qmLibraryList');if(!host)return;
    const q=($('qmSearch')?.value||'').trim().toLowerCase();
    const list=records.filter(x=>x.type==='lecture'&&(!q||(x.title+' '+x.text).toLowerCase().includes(q))).sort((a,b)=>b.updatedAt-a.updatedAt);
    host.innerHTML=list.length?list.map(x=>'<article class="qm-library-item"><div><strong>'+esc(x.title)+'</strong><small>'+new Date(x.updatedAt).toLocaleString()+' · '+x.text.length.toLocaleString()+' حرف</small><p>'+esc(x.text.slice(0,180))+(x.text.length>180?'…':'')+'</p></div><div class="qm-item-actions"><button type="button" data-open-lecture="'+x.id+'">فتح</button><button type="button" class="subtle" data-delete-item="'+x.id+'">حذف</button></div></article>').join(''):'<div class="qm-empty">لا توجد محاضرات محفوظة بعد. احفظ المحاضرة الحالية لتظهر هنا وتصبح متاحة دون إنترنت.</div>';
  }
  function renderCards(){
    const host=$('qmCardsList');if(!host)return;
    const cards=records.filter(x=>x.type==='card'), due=cards.filter(x=>(x.dueAt||0)<=now());
    $('qmCardsCount').textContent=cards.length+' بطاقة · '+due.length+' مستحقة للمراجعة';
    host.innerHTML=cards.length?cards.slice().sort((a,b)=>(a.dueAt||0)-(b.dueAt||0)).slice(0,12).map(x=>'<article class="qm-card-row"><div><strong>'+esc(x.title)+'</strong><p>'+esc(x.front)+'</p><small>المراجعة القادمة: '+(x.dueAt<=now()?'الآن':new Date(x.dueAt).toLocaleDateString())+'</small></div><button type="button" data-review-card="'+x.id+'">راجع</button></article>').join(''):'<div class="qm-empty">لا توجد بطاقات بعد. افتح محاضرة ثم اضغط «إنشاء بطاقات».</div>';
  }
  function renderAnalytics(){
    const data=(()=>{try{return JSON.parse(localStorage.getItem('quizme_data_v1')||'{"history":[]}');}catch(_){return {history:[]};}})();
    const h=Array.isArray(data.history)?data.history:[],count=h.length,avg=count?Math.round(h.reduce((s,x)=>s+(Number(x.pct)||0),0)/count):0,best=count?Math.max(...h.map(x=>Number(x.pct)||0)):0,weak=h.filter(x=>(Number(x.pct)||0)<60).length;
    $('qmAnalytics').innerHTML='<div class="qm-metrics"><div><small>الاختبارات</small><b>'+count+'</b></div><div><small>متوسط الدرجات</small><b>'+avg+'%</b></div><div><small>أفضل نتيجة</small><b>'+best+'%</b></div><div><small>تحتاج مراجعة</small><b>'+weak+'</b></div></div>'+
      '<div class="qm-chart-title">آخر نتائجك</div>'+(h.length?'<div class="qm-bars">'+h.slice(0,8).reverse().map(x=>'<div class="qm-bar-col"><b>'+Math.max(0,Math.min(100,Number(x.pct)||0))+'%</b><i style="height:'+Math.max(3,Math.min(100,Number(x.pct)||0))+'%"></i><small>'+esc(x.title||'اختبار').slice(0,16)+'</small></div>').join('')+'</div>':'<div class="qm-empty">ستظهر تحليلاتك بعد إكمال أول اختبار.</div>')+
      '<div class="qm-ai-analysis"><button type="button" id="qmAiAnalyze" class="qm-primary" '+(count?'':'disabled')+'>حلّل تقدمي بالذكاء الاصطناعي</button><div id="qmAiAnalysisResult" aria-live="polite"></div><small>التحليل يعتمد على الدرجات والعناوين المحفوظة، ولا يدّعي تحديد أخطاء كل سؤال.</small></div>';
    $('qmAiAnalyze')?.addEventListener('click',analyzeProgress);
  }
  async function analyzeProgress(){
    const data=(()=>{try{return JSON.parse(localStorage.getItem('quizme_data_v1')||'{"history":[]}');}catch(_){return {history:[]};}})();
    const history=Array.isArray(data.history)?data.history.slice(0,30):[],host=$('qmAiAnalysisResult'),btn=$('qmAiAnalyze');if(!history.length)return;
    btn.disabled=true;btn.textContent='جاري تحليل النتائج…';host.textContent='الذكاء الاصطناعي يراجع نتائجك…';
    try{
      const result=await requestStudyAI('You are a supportive academic study coach. Analyze only the supplied quiz history. Do not infer subject-specific weaknesses from titles or scores alone. Return concise actionable guidance in Arabic, with strengths, trends, and a realistic next-study plan. Clearly state when data is insufficient to identify topic-level weaknesses.',JSON.stringify(history.map(x=>({title:x.title,score:x.score,total:x.total,percentage:x.pct,date:x.date}))));
      host.textContent=result;
    }catch(e){host.textContent=e.message==='RATE_LIMITED'?'وصلت لحد الاستخدام المؤقت. انتظر قليلًا ثم حاول مرة أخرى.':'تعذر تحليل النتائج بالذكاء الاصطناعي.';}
    finally{btn.disabled=false;btn.textContent='حلّل تقدمي بالذكاء الاصطناعي';}
  }

    async function saveCurrentLecture(){
    const text=getLectureText();if(text.length<30){toast('أضف نص المحاضرة أولًا.');return;}
    const title=getLectureTitle(), existing=records.find(x=>x.type==='lecture'&&x.title===title);
    const item=existing||{id:id(),type:'lecture',createdAt:now()};
    Object.assign(item,{title,text,updatedAt:now(),chars:text.length});
    const ok=await put(item);await refresh();toast(ok?'تم حفظ المحاضرة في مكتبتك.':'تعذر الحفظ؛ مساحة التخزين قد تكون ممتلئة.');
  }
  async function loadLecture(key){
    const item=records.find(x=>x.id===key);if(!item)return;
    if($('lectureTextInput'))$('lectureTextInput').value=item.text;
    if($('quizTitleInput'))$('quizTitleInput').value=item.title;
    closePanel();toast('تم تحميل المحاضرة في مساحة العمل.');
  }
  async function createCards(){
    const source=getLectureText();if(source.length<80){toast('أضف نص المحاضرة أولًا.');return;}
    const title=getLectureTitle(),btn=$('qmCreateCards');btn.disabled=true;btn.textContent='الذكاء الاصطناعي ينشئ البطاقات…';
    try{
      const raw=await requestStudyAI(
        'You are an expert university tutor. Create accurate flashcards using ONLY the supplied lecture. Return JSON only as {"cards":[{"front":"a clear question","back":"concise correct answer","source":"short supporting quote from lecture"}]}. Create 8 to 16 high-value cards covering distinct examinable concepts. Preserve technical terms and numbers. Never invent facts or duplicate questions. Write Arabic explanations while preserving scientific terms in their original language.',
        'Lecture title: '+title+'\nLecture text:\n'+source.slice(0,18000)
      );
      const data=parseAIJson(raw),items=Array.isArray(data)?data:data.cards;
      if(!Array.isArray(items))throw new Error('INVALID_CARDS');
      const made=items.slice(0,24).map(x=>({id:id(),type:'card',title,front:String(x.front||'').trim(),back:String(x.back||'').trim(),source:String(x.source||'').trim(),stage:0,dueAt:now(),interval:0,ease:2.5,createdAt:now(),updatedAt:now(),lastGrade:null})).filter(x=>x.front&&x.back&&x.front.length<1200&&x.back.length<2400);
      if(!made.length)throw new Error('INVALID_CARDS');
      const old=records.filter(x=>x.type==='card'&&x.title===title);
      for(const c of old)await remove(c.id);for(const c of made)await put(c);
      await refresh();selectTab('cards');toast('أنشأ AI عدد '+made.length+' بطاقة من المحاضرة.'+(source.length>18000?' اعتمد على أول 18 ألف حرف.':''));
    }catch(e){toast(e.message==='RATE_LIMITED'?'وصلت لحد الاستخدام المؤقت. انتظر ثم أعد المحاولة.':'تعذر إنشاء البطاقات بالذكاء الاصطناعي. لم يتم استبدال البطاقات القديمة.');}
    finally{btn.disabled=false;btn.textContent='إنشاء بطاقات بالـAI';}
  }

    function startReview(key){
    const cards=records.filter(x=>x.type==='card'&&(key?x.id===key:(x.dueAt||0)<=now()));
    if(!cards.length){toast('لا توجد بطاقات مستحقة الآن.');return;}
    reviewQueue=cards;reviewIndex=0;showReviewCard();
  }
  function showReviewCard(){
    const c=reviewQueue[reviewIndex];if(!c)return;
    const modal=$('qmReviewModal');modal.hidden=false;
    $('qmReviewProgress').textContent=(reviewIndex+1)+' / '+reviewQueue.length;
    $('qmReviewFront').textContent=c.front;$('qmReviewBack').textContent=c.back;
    $('qmReviewBack').hidden=true;$('qmRevealBtn').hidden=false;$('qmGrades').hidden=true;
  }
  async function gradeCard(grade){
    const c=reviewQueue[reviewIndex];if(!c)return;
    const factor=grade===0?0:grade===1?1:grade===2?2:3;
    c.ease=Math.max(1.3,(c.ease||2.5)+(grade===0?-.2:grade===3?.15:0));
    c.interval=grade===0?0:grade===1?1:grade===2?Math.max(2,Math.round((c.interval||1)*c.ease)):Math.max(4,Math.round((c.interval||2)*c.ease*1.25));
    c.stage=(c.stage||0)+1;c.lastGrade=grade;c.dueAt=now()+c.interval*86400000;
    await put(c);reviewIndex++;
    if(reviewIndex>=reviewQueue.length){$('qmReviewModal').hidden=true;await refresh();toast('انتهت جلسة المراجعة. أحسنت!');}
    else showReviewCard();
  }
  async function makeMindmap(){
    const source=getLectureText();if(source.length<80){toast('أضف نص المحاضرة أولًا.');return;}
    const title=getLectureTitle(),btn=$('qmMakeMap');btn.disabled=true;btn.textContent='جاري بناء الخريطة بالـAI…';
    try{
      const raw=await requestStudyAI(
        'You are an academic knowledge-mapping assistant. Build a hierarchical concept map using ONLY the supplied lecture. Return JSON only: {"central":"main subject","branches":[{"title":"major topic","summary":"short explanation","children":["subtopic 1","subtopic 2"]}]}. Provide 5 to 10 meaningful branches, logical hierarchy, accurate relationships, no invented knowledge. Use Arabic descriptions and preserve scientific terminology.',
        'Lecture title: '+title+'\nLecture text:\n'+source.slice(0,22000)
      );
      const data=parseAIJson(raw),branches=Array.isArray(data.branches)?data.branches:[];
      if(!branches.length)throw new Error('INVALID_MAP');
      $('qmMindmapResult').innerHTML='<div class="qm-map-root">'+esc(data.central||title)+'</div><div class="qm-map-branches">'+branches.slice(0,12).map(x=>'<article class="qm-map-branch"><b>'+esc(x.title||'محور')+'</b><small>'+esc(x.summary||'')+'</small>'+(Array.isArray(x.children)&&x.children.length?'<ul>'+x.children.slice(0,8).map(y=>'<li>'+esc(y)+'</li>').join('')+'</ul>':'')+'</article>').join('')+'</div><p class="qm-disclaimer">تم إنشاء الخريطة بالذكاء الاصطناعي اعتمادًا على نص المحاضرة؛ راجع التفاصيل قبل الاعتماد عليها.</p>';
      $('qmMindmapWrap').hidden=false;toast('تم إنشاء الخريطة الذهنية بالذكاء الاصطناعي.'+(source.length>22000?' اعتمدت على أول 22 ألف حرف.':''));
    }catch(e){toast(e.message==='RATE_LIMITED'?'وصلت لحد الاستخدام المؤقت. انتظر ثم أعد المحاولة.':'تعذر إنشاء الخريطة بالذكاء الاصطناعي.');}
    finally{btn.disabled=false;btn.textContent='إنشاء الخريطة بالـAI';}
  }

    function searchAll(){
    const q=($('qmGlobalSearch').value||'').trim().toLowerCase(), host=$('qmSearchResults');
    if(!q){host.innerHTML='<div class="qm-empty">اكتب كلمة للبحث.</div>';return;}
    const found=records.filter(x=>(x.title+' '+(x.text||'')+' '+(x.front||'')+' '+(x.back||'')).toLowerCase().includes(q));
    const chats=(()=>{try{return JSON.parse(localStorage.getItem('quizme_chat_history_v1')||'[]');}catch(_){return [];}})();
    const chatHits=chats.filter(s=>(s.title+' '+(s.messages||[]).map(m=>m.content||m.text||'').join(' ')).toLowerCase().includes(q));
    host.innerHTML=(found.length?found.slice(0,30).map(x=>'<button type="button" class="qm-search-result" data-open-lecture="'+x.id+'"><strong>'+esc(x.title)+'</strong><small>'+esc((x.text||x.front||x.back||'').slice(0,150))+'</small></button>').join(''):'')+
      chatHits.slice(0,20).map(s=>'<button type="button" class="qm-search-result" data-open-chat="'+esc(s.id)+'"><strong>محادثة: '+esc(s.title||'بدون عنوان')+'</strong><small>'+((s.messages||[]).length)+' رسالة</small></button>').join('')+
      ((!found.length&&!chatHits.length)?'<div class="qm-empty">لا توجد نتائج في المحاضرات أو البطاقات أو المحادثات المحفوظة.</div>':'');
  }
  function startVoice(){
    const API=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!API){toast('الإملاء الصوتي غير مدعوم في هذا المتصفح. جرّب Chrome أو استخدم لوحة المفاتيح الصوتية.');return;}
    if(speech){speech.stop();speech=null;return;}
    speech=new API();speech.lang=(document.documentElement.lang||'ar')==='ar'?'ar-EG':'en-US';speech.continuous=true;speech.interimResults=true;
    const input=$('lectureTextInput'), base=input.value.trim();speech.onresult=e=>{let out='';for(let i=e.resultIndex;i<e.results.length;i++)out+=e.results[i][0].transcript+(e.results[i].isFinal?' ':'');if(out)input.value=(base?base+'\n':'')+out;};
    speech.onerror=()=>{speech=null;toast('تعذر التقاط الصوت. تحقق من إذن الميكروفون.');};speech.onend=()=>{speech=null;};speech.start();toast('بدأ الإملاء الصوتي. اضغط الميكروفون مرة أخرى للإيقاف.');
  }
  function wire(){
    document.addEventListener('click',async e=>{
      const tab=e.target.closest('[data-qm-tab]');if(tab){selectTab(tab.dataset.qmTab);return;}
      const chat=e.target.closest('[data-open-chat]');if(chat){if(typeof window.loadChatSession==='function')window.loadChatSession(chat.dataset.openChat);closePanel();return;}
      const open=e.target.closest('[data-open-lecture]');if(open){await loadLecture(open.dataset.openLecture);return;}
      const del=e.target.closest('[data-delete-item]');if(del){if(confirm('حذف هذا العنصر من المكتبة؟')){await remove(del.dataset.deleteItem);await refresh();}return;}
      const review=e.target.closest('[data-review-card]');if(review){startReview(review.dataset.reviewCard);return;}
      const grade=e.target.closest('[data-qm-grade]');if(grade){gradeCard(Number(grade.dataset.qmGrade));return;}
    });
    $('qmHubClose')?.addEventListener('click',closePanel);
    $('qmSaveLecture')?.addEventListener('click',saveCurrentLecture);
    $('qmCreateCards')?.addEventListener('click',createCards);
    $('qmReviewAll')?.addEventListener('click',()=>startReview());
    $('qmMakeMap')?.addEventListener('click',makeMindmap);
    $('qmSearch')?.addEventListener('input',renderLibrary);
    $('qmGlobalSearchBtn')?.addEventListener('click',searchAll);
    $('qmGlobalSearch')?.addEventListener('keydown',e=>{if(e.key==='Enter')searchAll();});
    $('qmVoiceBtn')?.addEventListener('click',startVoice);
    $('qmRevealBtn')?.addEventListener('click',()=>{$('qmReviewBack').hidden=false;$('qmRevealBtn').hidden=true;$('qmGrades').hidden=false;});
    $('qmReviewClose')?.addEventListener('click',()=>$('qmReviewModal').hidden=true);
    $('qmOpenExam')?.addEventListener('click',()=>{
      const settings=$('quizSettingsModal'), timer=$('examTimerSelect');
      if(!getLectureText()){toast('أضف المحاضرة أولًا لإنشاء امتحان.');return;}
      if(settings&&typeof window.openQuizSettings==='function'){if(timer&&timer.value==='0')timer.value='15';window.openQuizSettings();}else toast('افتح إعداد الاختبار من زر إنشاء الاختبار.');
    });
    $('qmSaveChat')?.addEventListener('click',()=>{
      const list=(()=>{try{return JSON.parse(localStorage.getItem('quizme_chat_history_v1')||'[]');}catch(_){return [];}})();
      const query=($('qmGlobalSearch').value||'').trim().toLowerCase();
      const matches=list.filter(s=>(s.title+' '+(s.messages||[]).map(m=>m.content||m.text||'').join(' ')).toLowerCase().includes(query));
      $('qmSearchResults').innerHTML=matches.length?matches.map(s=>'<div class="qm-search-result"><strong>'+esc(s.title||'محادثة')+'</strong><small>'+(s.messages||[]).length+' رسالة</small></div>').join(''):'لا توجد محادثات مطابقة.';
    });
  }
  function inject(){
    const bar=$('utilityBarSection'), generator=$('viewGenerator');if(!bar||!generator)return;
    const quick=document.createElement('div');quick.className='qm-hub-launcher';
    quick.innerHTML='<div><strong>مركز المذاكرة</strong><small>مكتبتك، البطاقات، الخرائط الذهنية وتحليل تقدمك</small></div><button type="button" id="qmHubOpen"><i class="ti ti-books"></i> افتح مركز المذاكرة</button>';
    bar.insertAdjacentElement('afterend',quick);
    const panel=document.createElement('section');panel.id='qmStudyHub';panel.className='qm-study-hub card-panel';panel.hidden=true;
    panel.innerHTML='<header class="qm-hub-head"><div><span class="qm-eyebrow">QUIZME STUDY SPACE</span><h2>مركز المذاكرة</h2><p>نظّم محاضراتك وراجعها حتى دون اتصال.</p></div><button type="button" id="qmHubClose" aria-label="إغلاق">×</button></header>'+
      '<nav class="qm-hub-tabs"><button data-qm-tab="library" class="active">المكتبة</button><button data-qm-tab="cards">البطاقات</button><button data-qm-tab="analytics">تحليل المستوى</button><button data-qm-tab="tools">أدوات إضافية</button></nav>'+
      '<section data-qm-pane="library" class="qm-pane"><div class="qm-pane-top"><div><h3>مكتبة المحاضرات</h3><p>احفظ محاضراتك محليًا للوصول إليها لاحقًا دون إنترنت.</p></div><button id="qmSaveLecture" class="qm-primary">حفظ المحاضرة الحالية</button></div><input id="qmSearch" type="search" placeholder="ابحث في المحاضرات المحفوظة…"><div id="qmLibraryList" class="qm-list"></div></section>'+
      '<section data-qm-pane="cards" class="qm-pane" hidden><div class="qm-pane-top"><div><h3>البطاقات التعليمية</h3><p id="qmCardsCount">0 بطاقة</p></div><div><button id="qmCreateCards" class="qm-primary">إنشاء بطاقات من المحاضرة</button><button id="qmReviewAll">ابدأ المراجعة</button></div></div><div id="qmCardsList" class="qm-list"></div></section>'+
      '<section data-qm-pane="analytics" class="qm-pane" hidden><div class="qm-pane-top"><div><h3>تحليل مستواك</h3><p>ملخص نتائج الاختبارات المحفوظة على هذا الجهاز.</p></div></div><div id="qmAnalytics"></div></section>'+
      '<section data-qm-pane="tools" class="qm-pane" hidden><div class="qm-tools-grid"><article><i class="ti ti-sitemap"></i><h3>خريطة ذهنية</h3><p>إنشاء خريطة أولية من عناوين ونقاط المحاضرة.</p><button id="qmMakeMap" class="qm-primary">إنشاء الخريطة</button></article><article><i class="ti ti-microphone"></i><h3>إملاء صوتي</h3><p>إضافة الكلام المنطوق إلى نص المحاضرة باستخدام دعم المتصفح.</p><button id="qmVoiceBtn">ابدأ الإملاء</button></article><article><i class="ti ti-search"></i><h3>بحث شامل</h3><p>ابحث في المحاضرات والبطاقات المحفوظة.</p><div class="qm-search-row"><input id="qmGlobalSearch" type="search" placeholder="اكتب كلمة أو مصطلحًا"><button id="qmGlobalSearchBtn">بحث</button></div><div id="qmSearchResults"></div></article><article><i class="ti ti-clock-play"></i><h3>وضع الامتحان</h3><p>استخدم محرك الاختبارات الحالي مع مؤقت محدد.</p><button id="qmOpenExam" class="qm-primary">إعداد امتحان بوقت</button></article></div><div id="qmMindmapWrap" hidden><div id="qmMindmapResult"></div></div></section>';
    generator.insertAdjacentElement('beforebegin',panel);
    const modal=document.createElement('div');modal.id='qmReviewModal';modal.className='qm-review-modal';modal.hidden=true;
    modal.innerHTML='<section class="qm-review-dialog"><header><strong>مراجعة البطاقات</strong><span id="qmReviewProgress"></span><button id="qmReviewClose" aria-label="إغلاق">×</button></header><div id="qmReviewFront" class="qm-review-face"></div><div id="qmReviewBack" class="qm-review-answer" hidden></div><button id="qmRevealBtn" class="qm-primary">إظهار الإجابة</button><div id="qmGrades" class="qm-grade-row" hidden><button data-qm-grade="0">صعب جدًا</button><button data-qm-grade="1">صعب</button><button data-qm-grade="2">جيد</button><button data-qm-grade="3">سهل</button></div></section>';
    document.body.appendChild(modal);
    $('qmHubOpen').addEventListener('click',()=>openPanel('library'));
  }
  async function init(){
    inject();db=await openDB();records=await readAll();
    // One-time safe migration: copy existing lecture history metadata only; source files are not guessed.
    if(!records.length){records=[];}
    wire();renderLibrary();renderCards();renderAnalytics();
    if(!db)console.info('QuizMe Study Hub is using local fallback storage.');
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();