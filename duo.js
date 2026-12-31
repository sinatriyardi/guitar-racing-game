/* Local two-player rhythm mode. One audio clock; independent input and scores. */
(function(root){
'use strict';
const BOOST_COLOR='#53c9ff';
const {BOOST_TARGET,BOOST_SECONDS,baseMultiplier,effectiveMultiplier}=root.GuitarScore;
const colors=['#a9f56e','#ff657f','#ffe16a','#69c1ff','#c6a0ff'], names=['Hijau','Merah','Kuning','Biru','Ungu','Overdrive manual','Whammy'];
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
const number=n=>Math.round(n).toLocaleString('id-ID');
const format=t=>{t=Math.max(0,Math.floor(t));return Math.floor(t/60)+':'+String(t%60).padStart(2,'0')};
const label=k=>!k?'—':k[0]==='b'?'Tombol '+(+k.slice(1)+1):'Sumbu '+(+k.slice(1,-1)+1)+(k.endsWith('+')?' +':' −');
function inputSet(g,previous=new Set()){
  const s=new Set();if(!g)return s;
  Array.from(g.buttons||[]).forEach((b,i)=>{if(b.pressed||b.value>(previous.has('b'+i)?.48:.65))s.add('b'+i)});
  Array.from(g.axes||[]).forEach((a,i)=>{for(const sign of ['+','-']){const code='a'+i+sign;if(a*(sign==='+'?1:-1)>(previous.has(code)?.43:.68))s.add(code)}});
  return s;
}
function groupChart(chart){
  const groups=[];for(const n of chart){let g=groups[groups.length-1];if(!g||Math.abs(g.t-n.t)>.0001){g={t:n.t,notes:[],status:0,presses:new Map(),deadline:Infinity};groups.push(g)}g.notes.push({...n});}return groups;
}
function createPlayer(chart,autoBoost=true){
  return {groups:groupChart(chart),cursor:0,held:new Set(),holds:[],score:0,combo:0,maxCombo:0,hits:0,misses:0,perfect:0,charge:0,autoBoost,boostUntil:-Infinity,flash:Array(5).fill(-Infinity),feedback:'',feedbackUntil:-Infinity,whammy:0,resumeGrace:-Infinity,total:chart.length};
}
const accuracy=p=>p.hits+p.misses?Math.round(p.hits/(p.hits+p.misses)*100):0;
const multiplier=(p,t)=>effectiveMultiplier(p.combo,p.boostUntil>t);
function feedback(p,message,t){p.feedback=message;p.feedbackUntil=t+.52;}
function resetCombo(p,message,t){p.combo=0;p.charge=0;feedback(p,message,t)}
function miss(p,g,t){if(g.status)return;g.status=2;p.misses+=g.notes.length;resetCombo(p,'MISS',t)}
function activateBoost(p,t){if(p.charge<BOOST_TARGET||p.boostUntil>t)return false;p.charge=0;p.boostUntil=t+BOOST_SECONDS;return true;}
function award(p,g,t,w){
  g.status=1;p.combo++;p.maxCombo=Math.max(p.combo,p.maxCombo);if(p.boostUntil<=t)p.charge=Math.min(BOOST_TARGET,p.charge+1);
  const triggered=p.autoBoost&&activateBoost(p,t);
  let allPerfect=true;for(const n of g.notes){const perfect=Math.abs((g.presses.get(n.lane)??t)-n.t)<w*.42;allPerfect&&=perfect;p.hits++;if(perfect)p.perfect++;p.score+=(perfect?100:65)*multiplier(p,t);p.flash[n.lane]=t+.3;if(n.duration>0&&n.end>t+.08)p.holds.push({n,next:n.t+.1,release:null,perfect})}
  feedback(p,triggered?'OVERDRIVE '+multiplier(p,t)+'×!':(allPerfect?'PERFECT':'GOOD')+(g.notes.length>1?' ×2':'')+(g.notes.some(n=>n.duration>0)?' · TAHAN':''),t);
}
function advance(p,t,w){
  for(let i=p.holds.length-1;i>=0;i--){const h=p.holds[i],n=h.n,held=p.held.has(n.lane);
    if(held){h.release=null;while(h.next<=Math.min(t,n.end)+.0001){p.score+=10*multiplier(p,t);h.next+=.1;}}
    else if(t<p.resumeGrace){h.release=null;continue;}else if(h.release===null)h.release=t;
    if(!held&&h.release!==null&&h.release<n.end-.15&&(t-h.release>=.15||t>=n.end)){p.hits=Math.max(0,p.hits-1);p.misses++;if(h.perfect)p.perfect--;resetCombo(p,'TERLEPAS',t);p.holds.splice(i,1);continue;}
    if(t>=n.end){p.flash[n.lane]=t+.2;p.holds.splice(i,1);}
  }
  while(p.cursor<p.groups.length){const g=p.groups[p.cursor];if(g.status){p.cursor++;continue;}if(t>g.t+w||t>g.deadline){miss(p,g,t);p.cursor++;continue;}break;}
  // A partially pressed double note may be beyond the earliest outstanding note.
  for(let i=p.cursor;i<p.groups.length&&p.groups[i].t<=t+w;i++){const g=p.groups[i];if(!g.status&&t>g.deadline)miss(p,g,t)}
}
function press(p,lane,t,w){
  if(t< -w)return false;let g=null,delta=w+.00001;
  for(let i=p.cursor;i<p.groups.length;i++){const c=p.groups[i];if(c.t>t+w)break;if(c.status||!c.notes.some(n=>n.lane===lane)||c.presses.has(lane)||Math.abs(c.t-t)>w)continue;const d=Math.abs(c.t-t);if(d<delta){delta=d;g=c}}
  if(!g){resetCombo(p,'OFF BEAT',t);return false;}
  g.presses.set(lane,t);
  if(g.notes.length===1){award(p,g,t,w);return true;}
  g.deadline=Math.min(g.deadline,t+.18,g.t+w);
  if(g.notes.every(n=>g.presses.has(n.lane)&&p.held.has(n.lane))){award(p,g,t,w);return true;}
  feedback(p,'TEKAN BERSAMA',t);return true;
}
function tickPlayer(p,t,w,held,edges,boost=false,whammy=0){
  p.held=held;p.whammy=whammy;advance(p,t,w);
  if(boost&&activateBoost(p,t))feedback(p,'OVERDRIVE '+multiplier(p,t)+'×!',t);
  for(const lane of edges)press(p,lane,t,w);
}
function resultFor(mode,players){const [a,b]=players;return mode==='tandem'?{title:'Tandem selesai!',score:a.score+b.score,accuracy:Math.round((a.hits+b.hits)/Math.max(1,a.hits+a.misses+b.hits+b.misses)*100)}:{title:a.score===b.score?'Seri!':a.score>b.score?'Pemain 1 menang!':'Pemain 2 menang!'};}
const engine={inputSet,groupChart,createPlayer,advance,press,tickPlayer,resultFor,accuracy,multiplier};
if(typeof module!=='undefined'&&module.exports){module.exports=engine;return;}
let el,options,phase='closed',mode='tandem',mapping=[null,null],assigning=null,padInputs=new Map(),players=[],track,chart,profile,w,origin=0,pausedAt=0,source=null,loadTicket=0,uiAt=0,connectionSignature='',boards=[],returnFocus;
const $=id=>document.getElementById('duo'+id);
const getPads=()=>{try{return Array.from(navigator.getGamepads?.()||[]).filter(p=>p&&p.connected!==false)}catch{return []}};
const connected=(m,pads)=>m&&pads.some(g=>g.index===m.index&&g.id===m.id);
const ready=(m,pads)=>connected(m,pads)&&m.map.slice(0,5).every(Boolean);
function setText(node,value){value=String(value);if(node.textContent!==value)node.textContent=value}
function init(){
  if(el)return;
  el=document.createElement('section');el.id='duoScreen';el.hidden=true;el.setAttribute('role','dialog');el.setAttribute('aria-modal','true');el.setAttribute('aria-labelledby','duoTitle');
  el.innerHTML='<div class="duo-shell"><header class="duo-top"><div class="duo-brand"><img src="guitar-logo.webp" alt=""><span>GUITAR <b>RACING</b><small>by Dian Inter</small></span></div><div class="duo-top-actions"><button class="duo-back" id="duoFull">⛶ Layar penuh</button><button class="duo-back" id="duoChangeSong">Ganti lagu</button><button class="duo-back" id="duoBack">← Menu</button></div></header><section id="duoLobby" class="duo-lobby"><div class="duo-heading"><h1 id="duoTitle">2 Pemain</h1><p id="duoSong"></p></div><div class="duo-modes" role="group" aria-label="Mode dua pemain"><button id="duoTandem" aria-pressed="true"><strong>TANDEM</strong><small>Kerja sama · skor digabung</small></button><button id="duoVersus" aria-pressed="false"><strong>VERSUS</strong><small>Duel · skor tertinggi menang</small></button></div><p class="duo-instructions">Sambungkan dua stik lewat Bluetooth di pengaturan perangkat, lalu tekan tombol pada masing-masing stik. Atur lima warna untuk setiap pemain.</p><div id="duoConnected" class="duo-connected" role="status"></div><div id="duoSetupCards" class="duo-setup-cards"></div><div id="duoMessage" role="status" class="duo-message"></div><button class="primary duo-start" id="duoStart" disabled>▶ Mulai 2 pemain</button></section><section id="duoPlay" class="duo-play" hidden><div class="duo-gamebar"><div><small id="duoModeName"></small><h2 id="duoTrackTitle"></h2></div><div class="duo-shared"><small id="duoSharedLabel"></small><b id="duoSharedScore"></b></div><div class="duo-transport-actions"><button id="duoPause" class="duo-back">Ⅱ Jeda</button><button id="duoStop" class="duo-back" title="Berhenti dan pilih lagu">■ Berhenti</button></div></div><div class="duo-boards" id="duoBoards"></div><div class="duo-progress"><div class="duo-progress-line"><i id="duoProgress"></i></div><span id="duoTime"></span></div><div id="duoModal" class="duo-modal" hidden><div class="duo-modal-inner"><h2 id="duoModalTitle"></h2><p id="duoModalText"></p><div id="duoResults" class="duo-results"></div><button class="primary" id="duoResume">▶ Lanjutkan</button><button class="duo-back" id="duoModalChangeSong">Berhenti &amp; ganti lagu</button><button class="duo-back" id="duoLobbyBack">Kembali ke pengaturan</button></div></div></section></div>';
  document.body.append(el);
  $('Back').onclick=()=>close();$('ChangeSong').onclick=()=>close(true);$('Stop').onclick=()=>close(true);$('ModalChangeSong').onclick=()=>close(true);$('Full').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen?.().catch(()=>{});else el.requestFullscreen?.().catch(()=>{})};$('Tandem').onclick=()=>setMode('tandem');$('Versus').onclick=()=>setMode('versus');$('Start').onclick=start;
  $('Pause').onclick=()=>pause('Permainan dijeda.');$('Resume').onclick=()=>phase==='result'?start():resume();$('LobbyBack').onclick=lobby;
  window.addEventListener('blur',()=>{if(phase==='playing')pause('Jendela tidak aktif.');});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&phase==='playing')pause('Jendela tidak aktif.');});
  window.addEventListener('keydown',e=>{if(phase==='playing'&&e.key==='Escape'&&!e.repeat){e.preventDefault();pause('Permainan dijeda.')}});
}
function setMode(next){mode=next;$('Tandem').setAttribute('aria-pressed',String(mode==='tandem'));$('Versus').setAttribute('aria-pressed',String(mode==='versus'));}
function open(opts){
  init();if(document.fullscreenElement&&document.fullscreenElement!==el)document.exitFullscreen?.().catch(()=>{});options=opts;returnFocus=document.activeElement;el.hidden=false;document.body.classList.add('duo-open');document.getElementById('gameApp').inert=true;
  $('Song').textContent=opts.song.title+' · '+opts.levelName;$('TrackTitle').textContent=opts.song.title;setMode(mode);lobby();$('Back').focus();
}
function stopAudio(){root.GuitarEffects.stop();if(source){try{source.stop()}catch{}try{source.disconnect()}catch{}source=null;}}
async function close(changeSong=false){const opts=options,focus=returnFocus;loadTicket++;stopAudio();phase='closed';assigning=null;if(document.fullscreenElement===el)try{await document.exitFullscreen();}catch{}el.hidden=true;document.body.classList.remove('duo-open');document.getElementById('gameApp').inert=false;opts?.onClose?.();if(changeSong){opts?.onChangeSong?.();return;}if(focus?.isConnected)focus.focus();}
function lobby(){loadTicket++;stopAudio();phase='lobby';assigning=null;$('Play').hidden=true;$('Lobby').hidden=false;$('Modal').hidden=true;$('Message').textContent='';connectionSignature='';renderSetup(getPads());}
function choose(i){assigning={i,slot:-1,release:null,reset:!!mapping[i]};$('Message').textContent='Pemain '+(i+1)+': tekan tombol pada stik yang ingin digunakan.';renderSetup(getPads());}
function mapNext(){const m=mapping[assigning.i];assigning.slot=m.map.findIndex((c,i)=>!c&&!m.skipped.has(i));if(assigning.slot<0){assigning=null;setText($('Message'),'Pemetaan selesai.');}else setText($('Message'),'Pemain '+(assigning.i+1)+': tekan '+names[assigning.slot]+'.');}
function saveMapping(i,m){try{localStorage.setItem('gr-duo-map-'+i,JSON.stringify({id:m.id,map:m.map}));}catch{}}
function restoreMapping(i,m){try{const saved=JSON.parse(localStorage.getItem('gr-duo-map-'+i));if(saved?.id===m.id&&Array.isArray(saved.map)&&saved.map.length===7&&saved.map.slice(0,5).every(Boolean)&&new Set(saved.map.filter(Boolean)).size===saved.map.filter(Boolean).length){m.map=saved.map;m.skipped=new Set([5,6].filter(j=>!m.map[j]));return true}}catch{}return false}
function renderSetup(pads){
  setText($('Connected'),pads.length+' stik terdeteksi · '+mapping.filter(m=>ready(m,pads)).length+'/2 pemain siap');
  const box=$('SetupCards');box.replaceChildren();
  for(let i=0;i<2;i++){const m=mapping[i],online=connected(m,pads),isActive=assigning?.i===i;
    const card=document.createElement('article');card.className='duo-setup-card'+(isActive?' selecting':'');card.dataset.player=i;
    const head=document.createElement('div');head.className='duo-card-head';const title=document.createElement('h3');title.textContent='Pemain '+(i+1);
    const badge=document.createElement('span');badge.className='duo-badge'+(online?' online':'');badge.textContent=ready(m,pads)?'SIAP':online?'TERHUBUNG':'BELUM SIAP';head.append(title,badge);card.append(head);
    const device=document.createElement('p');device.className='duo-device';device.textContent=online?m.id||'Stik '+(m.index+1):'Belum memilih stik';card.append(device);
    const list=document.createElement('div');list.className='duo-map-list';names.forEach((n,j)=>{const row=document.createElement('div');row.className='duo-map-row'+(isActive&&assigning.slot===j?' current':'');const l=document.createElement('span');const dot=document.createElement('i');dot.style.background=colors[j]||'#e9e6fb';l.append(dot,document.createTextNode(n));const val=document.createElement('b');val.textContent=m?.map[j]?label(m.map[j]):m?.skipped.has(j)?'Dilewati':isActive&&assigning.slot===j?'Tekan tombol…':'—';row.append(l,val);list.append(row)});card.append(list);
    const actions=document.createElement('div');actions.className='duo-map-actions';const button=document.createElement('button');button.className='duo-back';button.textContent=online?'Atur ulang stik':'Pilih stik';button.onclick=()=>choose(i);button.disabled=!!assigning&&!isActive;actions.append(button);
    if(isActive){const cancel=document.createElement('button');cancel.className='duo-back';cancel.textContent='Batal';cancel.onclick=()=>{assigning=null;setText($('Message'),'');renderSetup(getPads())};actions.append(cancel);
      if(assigning.slot>=5){const skip=document.createElement('button');skip.className='duo-back';skip.textContent='Lewati';skip.onclick=()=>{m.skipped.add(assigning.slot);mapNext();saveMapping(i,m);renderSetup(getPads())};actions.append(skip);}
    }card.append(actions);box.append(card);
  }
  $('Start').disabled=!!assigning||!mapping.every(m=>ready(m,pads));
}
function processSetup(pads,edges,inputs){
  if(assigning){
    const a=assigning,i=a.i,m=mapping[i];
    if(a.slot===-1){
      for(const g of pads){const keys=edges.get(g.index)||[];if(!keys.length)continue;if(mapping[1-i]?.index===g.index&&connected(mapping[1-i],pads)){setText($('Message'),'Stik ini sudah dipakai pemain lain. Tekan stik yang berbeda.');continue;}
        mapping[i]={index:g.index,id:g.id,map:Array(7).fill(null),skipped:new Set()};
        if(!a.reset&&restoreMapping(i,mapping[i])){assigning=null;setText($('Message'),'Pemain '+(i+1)+': pemetaan tersimpan dipakai.');}
        else{a.release=keys[0];mapNext();}renderSetup(pads);break;
      }
    }else if(!connected(m,pads)){assigning=null;renderSetup(pads);setText($('Message'),'Stik terputus. Pilih ulang stik.');}
    else{const keys=edges.get(m.index)||[],held=inputs.get(m.index)||new Set();if(a.release&&!held.has(a.release))a.release=null;
      if(!a.release&&keys.length){const code=keys[0];a.release=code;if(m.map.includes(code)){setText($('Message'),label(code)+' sudah dipakai. Pilih tombol berbeda.');}else{m.map[a.slot]=code;mapNext();saveMapping(i,m);renderSetup(pads);}}
    }
  }
  const signature=pads.map(g=>g.index+'|'+g.id).join(';');
  if(signature!==connectionSignature){connectionSignature=signature;renderSetup(pads);}
}
async function start(){
  const pads=getPads();if(!mapping.every(m=>ready(m,pads))){lobby();setText($('Message'),'Kedua stik harus terhubung sebelum mulai.');return;}
  const ticket=++loadTicket;phase='loading';$('Start').disabled=true;$('Resume').disabled=true;setText($('Message'),'Menganalisis ketukan dan menyiapkan dua lintasan…');if(!$('Play').hidden){setText($('ModalTitle'),'Memuat lagu…');setText($('ModalText'),'Menyiapkan dua lintasan.');}
  try{await options.audio().resume();const [,loaded]=await Promise.all([root.GuitarEffects.prepare(options.audio()),options.getTrack(options.song)]);if(ticket!==loadTicket)return;
    if(!mapping.every(m=>ready(m,getPads())))throw Error('Salah satu stik terputus. Hubungkan kembali kedua stik.');
    track=loaded;profile=options.tempoProfile(track);chart=options.makeChart(track,profile);w=options.window;if(!chart.length)throw Error('Tidak ada nada yang cukup jelas.');
    players=[createPlayer(chart,options.autoBoost),createPlayer(chart,options.autoBoost)];makeBoards();$('Lobby').hidden=true;$('Play').hidden=false;$('Modal').hidden=true;$('ModeName').textContent=mode==='tandem'?'TANDEM · SKOR BERSAMA':'VERSUS · DUEL';$('SharedLabel').textContent=mode==='tandem'?'SKOR TIM':'SELISIH SKOR';$('Resume').disabled=false;$('Pause').disabled=false;phase='playing';uiAt=0;pausedAt=-Math.max(2.5,profile.travelSeconds+.35+Math.max(0,options.calibration/1000));schedule(pausedAt);renderStats(pausedAt);
  }catch(e){if(ticket!==loadTicket)return;lobby();setText($('Message'),'Tidak bisa mulai: '+(e.message||'audio tidak terbaca'));}
}
function schedule(position){stopAudio();const ac=options.audio(),now=performance.now(),ct=ac.currentTime,offset=Math.max(0,position),startAt=Math.max(ct+.015,ct-position);origin=now/1000+startAt-offset-ct+options.outputDelay(ac,now,ct);source=ac.createBufferSource();source.buffer=track.buffer;source.connect(options.gain());source.start(startAt,offset);}
function clock(now){return now/1000-origin}
function pause(reason){if(phase!=='playing')return;pausedAt=clock(performance.now());stopAudio();phase='paused';for(const b of boards)b.card.classList.remove('boost-shake');$('Pause').disabled=true;$('Modal').hidden=false;setText($('ModalTitle'),'Jeda');setText($('ModalText'),reason);$('Results').replaceChildren();setText($('Resume'),'▶ Lanjutkan');setText($('ModalChangeSong'),'Berhenti & ganti lagu');$('Resume').disabled=!mapping.every(m=>ready(m,getPads()));}
async function resume(){if(phase!=='paused'||!mapping.every(m=>ready(m,getPads())))return;const ticket=loadTicket;try{await options.audio().resume();if(phase!=='paused'||ticket!==loadTicket)return;if(!mapping.every(m=>ready(m,getPads())))return;for(const p of players){p.resumeGrace=pausedAt+options.calibration/1000+.35;for(const h of p.holds)h.release=null;}phase='playing';schedule(pausedAt);$('Modal').hidden=true;$('Pause').disabled=false;}catch(e){setText($('ModalText'),'Audio belum siap. Coba lanjutkan kembali.');}}
function finish(t){for(const p of players)advance(p,Math.max(t,track.duration+w+.2),w);stopAudio();phase='result';for(const p of players)p.boostUntil=-Infinity;pausedAt=track.duration;renderStats(pausedAt);$('Pause').disabled=true;$('Modal').hidden=false;
  const result=resultFor(mode,players);setText($('ModalTitle'),result.title);setText($('ModalText'),mode==='tandem'?'Skor tim '+number(result.score)+' · Akurasi '+result.accuracy+'%':'Hasil akhir berdasarkan skor masing-masing.');
  const grid=$('Results');grid.replaceChildren();players.forEach((p,i)=>{const item=document.createElement('div');const title=document.createElement('h3');title.textContent='Pemain '+(i+1);const score=document.createElement('strong');score.textContent=number(p.score);const info=document.createElement('p');info.textContent=accuracy(p)+'% akurasi · Kombo terbaik '+p.maxCombo;item.append(title,score,info);grid.append(item);});setText($('Resume'),'▶ Main lagi');setText($('ModalChangeSong'),'Ganti lagu');$('Resume').disabled=!mapping.every(m=>ready(m,getPads()));}
function makeBoards(){
  const parent=$('Boards');parent.replaceChildren();boards=players.map((p,i)=>{const card=document.createElement('article');card.className='duo-board';card.dataset.player=i;
    card.innerHTML='<div class="duo-playerbar"><div><h3>Pemain '+(i+1)+'</h3><strong class="duo-score">0</strong></div><div class="duo-mini"><span>Kombo <b class="duo-combo">0</b></span><span>Akurasi <b class="duo-accuracy">—</b></span></div></div><div class="duo-highway"><canvas aria-label="Lintasan Pemain '+(i+1)+'"></canvas><div class="duo-overdrive" aria-hidden="true">ϟ OVERDRIVE 2×</div><div class="duo-judge"></div></div><div class="duo-foot"><span class="duo-mult">1×</span><div class="duo-energy"><small>OVERDRIVE <b>0/20</b></small><div><i></i></div></div><button class="duo-boost" disabled>ϟ 2×</button></div>';
    parent.append(card);const canvas=card.querySelector('canvas'),q=s=>card.querySelector(s),board={card,canvas,ctx:canvas.getContext('2d'),score:q('.duo-score'),combo:q('.duo-combo'),accuracy:q('.duo-accuracy'),judge:q('.duo-judge'),mult:q('.duo-mult'),energy:q('.duo-energy b'),fill:q('.duo-energy i'),boost:q('.duo-boost'),banner:q('.duo-overdrive'),base:null,width:0,height:0};
    board.boost.onclick=()=>{const t=clock(performance.now())+options.calibration/1000;if(phase==='playing'&&activateBoost(p,t)){root.GuitarEffects.cheer(options.audio(),options.gain());feedback(p,'OVERDRIVE '+multiplier(p,t)+'×!',t);}};return board;
  });
}
function renderStats(t){
  players.forEach((p,i)=>{const b=boards[i];if(!b)return;const aligned=t+options.calibration/1000,boost=p.boostUntil>aligned;b.card.classList.toggle('boost-active',boost);b.card.classList.toggle('boost-shake',boost&&phase==='playing'&&options.shakeEnabled);setText(b.score,number(p.score));setText(b.combo,p.combo);setText(b.accuracy,p.hits+p.misses?accuracy(p)+'%':'—');const effective=multiplier(p,aligned);setText(b.mult,effective+'×');setText(b.banner,'ϟ OVERDRIVE '+effective+'×');setText(b.energy,boost?baseMultiplier(p.combo)+'× × 2':p.charge+'/'+BOOST_TARGET);b.fill.style.width=(boost?clamp((p.boostUntil-aligned)/BOOST_SECONDS,0,1):p.charge/BOOST_TARGET)*100+'%';b.boost.disabled=phase!=='playing'||p.charge<BOOST_TARGET||boost;setText(b.boost,boost?effective+'×':p.autoBoost?'AUTO':'ϟ ×2');setText(b.judge,aligned<p.feedbackUntil?p.feedback:'');b.judge.classList.toggle('bad',/MISS|OFF BEAT|TERLEPAS/.test(p.feedback));});
  setText($('SharedScore'),number(mode==='tandem'?players[0].score+players[1].score:Math.abs(players[0].score-players[1].score)));setText($('Time'),format(t)+' / '+format(track.duration));$('Progress').style.width=(100*clamp(t/track.duration,0,1))+'%';
}
const textureImages={};
function geometry(width,height,lane,p){const y=height*(.055+.83*p),road=width*(.57+.34*p),pitch=road/5;return {x:width/2+(lane-2)*pitch,y,r:pitch*.36,h:clamp(pitch*.14,5,17),road};}
function renderBase(b){
  const {width:ww,height:hh}=b,base=document.createElement('canvas');base.width=b.canvas.width;base.height=b.canvas.height;const c=base.getContext('2d');c.scale(base.width/ww,base.height/hh);const top=geometry(ww,hh,2,0),bottom=geometry(ww,hh,2,1.1);
  c.beginPath();c.moveTo(ww/2-top.road/2,top.y);c.lineTo(ww/2+top.road/2,top.y);c.lineTo(ww/2+bottom.road/2,bottom.y);c.lineTo(ww/2-bottom.road/2,bottom.y);c.closePath();c.fillStyle='#171722';c.fill();c.save();c.clip();
  const theme=options.theme||'steel';let img=textureImages[theme];if(!img){img=new Image();textureImages[theme]=img;img.src='track-'+theme+'.webp';img.onload=()=>{boards.forEach(v=>v.base=null);};}
  if(img.complete&&img.naturalWidth){c.globalAlpha=.62;c.drawImage(img,0,0,ww,hh);c.globalAlpha=1;}
  for(let i=1;i<=8;i++){const v=geometry(ww,hh,2,i/8);c.strokeStyle='#dfddf128';c.lineWidth=1;c.beginPath();c.moveTo(ww/2-v.road/2,v.y);c.lineTo(ww/2+v.road/2,v.y);c.stroke();}
  c.restore();c.beginPath();c.moveTo(ww/2-top.road/2,top.y);c.lineTo(ww/2+top.road/2,top.y);c.lineTo(ww/2+bottom.road/2,bottom.y);c.lineTo(ww/2-bottom.road/2,bottom.y);c.closePath();c.strokeStyle='#b2b6d8b3';c.lineWidth=1.5;c.stroke();b.base=base;
}
function drawBoard(b,p,t){
  const rect=b.canvas.getBoundingClientRect(),ww=Math.round(rect.width),hh=Math.round(rect.height);if(ww<1||hh<1)return;
  if(ww!==b.width||hh!==b.height){b.width=ww;b.height=hh;const dpr=Math.min(devicePixelRatio||1,options.light?1:1.5,Math.sqrt(700000/(ww*hh)));b.canvas.width=Math.round(ww*dpr);b.canvas.height=Math.round(hh*dpr);b.base=null;}
  if(!b.base)renderBase(b);const c=b.ctx;c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,b.canvas.width,b.canvas.height);c.drawImage(b.base,0,0);c.setTransform(b.canvas.width/ww,0,0,b.canvas.height/hh,0,0);
  const over=p.boostUntil>t&&phase!=='result',hue=lane=>over?BOOST_COLOR:colors[lane];
  const travel=profile.travelSeconds,pos=time=>1-(time-t)/travel,point=(lane,pr)=>geometry(ww,hh,lane,pr);
  function tail(n,from,to,active){const lo=clamp(pos(to),0,1.06),hi=clamp(pos(from),0,1.06);if(hi<0||lo>1.06||hi-lo<.001)return;const a=point(n.lane,hi),z=point(n.lane,lo);c.lineCap='round';c.strokeStyle=hue(n.lane);c.lineWidth=Math.max(4,a.r*.27);c.beginPath();c.moveTo(a.x,a.y);
    if(active&&p.whammy>.05&&phase==='playing'){
      c.lineWidth*=1+.65*p.whammy;const distance=a.y-z.y,segments=clamp(Math.ceil(distance/9),10,32);
      for(let i=1;i<=segments;i++){const f=i/segments,v=point(n.lane,hi+(lo-hi)*f);c.lineTo(v.x+root.GuitarEffects.waveOffset(a.road/5,p.whammy,f,distance,t,n.lane),v.y);}
      c.stroke();c.strokeStyle='#ffffffe5';c.lineWidth=Math.max(1.5,c.lineWidth*.38);c.stroke();
    }else{c.lineTo(z.x,z.y);c.stroke();}}
  function head(n,pr){const v=point(n.lane,pr);c.fillStyle=hue(n.lane);c.beginPath();c.ellipse(v.x,v.y,v.r,v.h,0,0,2*Math.PI);c.fill();c.fillStyle='#ffffffb9';c.beginPath();c.ellipse(v.x,v.y-v.h*.23,v.r*.51,v.h*.42,0,0,2*Math.PI);c.fill();c.lineWidth=1.5;c.strokeStyle='#080917af';c.beginPath();c.ellipse(v.x,v.y,v.r,v.h,0,0,2*Math.PI);c.stroke();}
  // Fixed vertical position rate: no easing, no moving grid, no perspective slowdown.
  for(let i=p.cursor;i<p.groups.length;i++){const g=p.groups[i];if(g.t>t+travel)break;if(g.status)continue;const pr=pos(g.t);if(pr>1.1)continue;if(g.notes.length>1&&pr>=0){const a=point(g.notes[0].lane,pr),z=point(g.notes[g.notes.length-1].lane,pr);c.beginPath();c.moveTo(a.x,a.y);c.lineTo(z.x,z.y);c.strokeStyle=over?'#a9eeffdc':'#f2f0daab';c.lineWidth=2;c.stroke();}for(const n of g.notes){if(n.duration>0)tail(n,n.t,n.end,false);if(pr>=0)head(n,pr);}}
  for(const h of p.holds)tail(h.n,t,h.n.end,true);
  for(let lane=0;lane<5;lane++){const v=point(lane,1),lit=p.held.has(lane),flash=p.flash[lane]>t;if(flash){const grad=c.createRadialGradient(v.x,v.y,0,v.x,v.y,v.r*1.7);grad.addColorStop(0,over?'#d2faffcc':'#fff4b0b0');grad.addColorStop(.35,hue(lane)+'aa');grad.addColorStop(1,hue(lane)+'00');c.fillStyle=grad;c.fillRect(v.x-v.r*2,v.y-v.r*2,v.r*4,v.r*4);for(let j=-1;j<=1;j++){c.fillStyle=j===0?(over?'#b8f4ff':'#fff0b0'):hue(lane);c.beginPath();c.moveTo(v.x+j*v.r*.5-v.r*.27,v.y);c.quadraticCurveTo(v.x+j*v.r*.45,v.y-v.r*.7,v.x+j*v.r*.6,v.y-v.r*(.95+j*.15));c.quadraticCurveTo(v.x+j*v.r*.6+v.r*.3,v.y-v.r*.3,v.x+j*v.r*.5+v.r*.2,v.y);c.fill();}}
    c.beginPath();c.ellipse(v.x,v.y,v.r*1.17,v.h*1.14,0,0,2*Math.PI);c.fillStyle=lit?hue(lane):over?'#13487d':'#090b17';c.fill();c.strokeStyle=hue(lane);c.lineWidth=over?3.5:2.4;c.stroke();c.beginPath();c.ellipse(v.x,v.y,v.r*.88,v.h*.75,0,0,2*Math.PI);c.strokeStyle=lit?'#fff9':over?'#a8eaff9c':'#b8b6d54f';c.lineWidth=1;c.stroke();if(over&&flash&&!options.light){c.strokeStyle='#9beeffc0';c.lineWidth=1.5;c.beginPath();c.ellipse(v.x,v.y,v.r*1.45,v.h*1.5,0,0,2*Math.PI);c.stroke();}}
  if(t<0){c.fillStyle='#f5f2ff';c.font='bold '+Math.min(72,ww*.15)+'px system-ui';c.textAlign='center';c.fillText(String(Math.max(1,Math.ceil(-t))),ww/2,hh*.48);}
}
function frame(now){
  if(phase==='closed')return;const pads=getPads(),next=new Map(),edges=new Map();
  for(const g of pads){const prev=padInputs.get(g.index)||new Set(),s=inputSet(g,prev);next.set(g.index,s);edges.set(g.index,[...s].filter(k=>!prev.has(k)));}
  padInputs=next;
  if(phase==='lobby'){processSetup(pads,edges,next);return;}if(phase==='loading')return;
  if(phase==='paused'||phase==='result'){$('Resume').disabled=!mapping.every(m=>ready(m,pads));if(phase==='paused'&&$('Resume').disabled)setText($('ModalText'),'Satu stik terputus. Sambungkan kembali, atau kembali ke pengaturan.');}
  if(phase==='playing'){
    const t=clock(now),aligned=t+options.calibration/1000;
    if(!mapping.every(m=>ready(m,pads))){pause('Satu stik Bluetooth terputus.');return;}
    players.forEach((p,i)=>{const m=mapping[i],g=pads.find(g=>g.index===m.index),set=next.get(m.index)||new Set(),pressed=edges.get(m.index)||[],held=new Set(),lanes=[];
      m.map.slice(0,5).forEach((code,lane)=>{if(set.has(code))held.add(lane);if(pressed.includes(code))lanes.push(lane);});
      const analog=Math.max(0,Math.max(0,...[2,3].filter(j=>!m.map.includes('a'+j+'+')&&!m.map.includes('a'+j+'-')).map(j=>Math.abs(g.axes?.[j]||0)))-.22)/.78;
      const wave=Math.max(m.map[6]?Number(set.has(m.map[6])):0,clamp(analog,0,1)),before=p.boostUntil;
      tickPlayer(p,aligned,w,held,lanes,pressed.includes(m.map[5]),wave);
      if(p.boostUntil>before)root.GuitarEffects.cheer(options.audio(),options.gain());
    });
    if(now-uiAt>=60){uiAt=now;renderStats(t);}if(t>track.duration+Math.max(.3,w-options.calibration/1000+.12)){finish(aligned);return;}
  }
  if(phase==='playing'||phase==='paused'||phase==='result'){const t=(phase==='playing'?clock(now):pausedAt)+options.calibration/1000;boards.forEach((b,i)=>drawBoard(b,players[i],t));}
}
root.GuitarDuo={open,frame,active:()=>phase!=='closed',engine};
})(typeof window!=='undefined'?window:globalThis);
