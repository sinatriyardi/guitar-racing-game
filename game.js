'use strict';
const $=id=>document.getElementById(id);
const BOOST_COLOR='#53c9ff';
const colors=['#a9f56e','#ff657f','#ffe16a','#69c1ff','#c6a0ff'], names=['Hijau','Merah','Kuning','Biru','Ungu'];
const difficulties={easy:{name:'Mudah',gap:.49,postHoldGap:.085,window:.32,speed:2.32,lanes:3},normal:{name:'Normal',gap:.24,postHoldGap:.080,window:.28,speed:1.95,lanes:5,chords:true,sustainChords:true,chordThreshold:.66,chordSpacing:1.35,accentThreshold:.84,beatFitThreshold:.48,holdChordSpacing:3.3,holdChordMinDuration:.40,holdAccentThreshold:.80,holdBeatFitThreshold:.45},hard:{name:'Sulit',gap:.145,postHoldGap:.065,window:.23,speed:1.60,lanes:5,chords:true,sustainChords:true,chordThreshold:.57,chordSpacing:.65,accentThreshold:.67,beatFitThreshold:.24,holdChordSpacing:2.0,holdChordMinDuration:.38,holdAccentThreshold:.65,holdBeatFitThreshold:.28}};
// 'speed' above is the travel time at 120 BPM, not a pixel velocity.
// Freeze one tempo profile per play-through. Notes, sustains, chords, and
// both render paths use the very same travel time, including after pause.
const REFERENCE_BPM=120, MIN_TRAVEL=1.02, MAX_TRAVEL=4.75;
function tempoProfile(track,level){
  const estimate=track?.scrollBpm??track?.bpm,confidence=track?.scrollConfidence??track?.confidence;
  const detected=Number.isFinite(estimate)&&estimate>0&&(!Number.isFinite(confidence)||confidence>=.12);
  const bpm=detected?estimate:REFERENCE_BPM;
  const travelSeconds=Math.min(MAX_TRAVEL,Math.max(MIN_TRAVEL,difficulties[level].speed*REFERENCE_BPM/bpm));
  return Object.freeze({bpm,detected,travelSeconds});
}
let playMotion=null,menuMotion=tempoProfile(null,'normal');
function motionTravel(){return (playMotion||menuMotion).travelSeconds;}
function tempoLabel(track,profile){
  if(profile.detected)return ' · ~'+Math.round(profile.bpm)+' BPM · Tempo otomatis';
  if(Array.isArray(track?.peaks))return ' · Tempo standar 120 BPM';
  return ' · Tempo otomatis';
}
function countInSeconds(profile,offsetMs=0){return Math.max(2.5,profile.travelSeconds+.35+Math.max(0,offsetMs/1000));}
let difficulty='normal', mode='tap', volume=.8, calibration=0, splashOpen=true, songConfirmed=false;
let audioCtx, gain, source, anchor=0, pausedAt=0, selected=0, state='menu', busy=false, chart=[], score=0, combo=0, maxCombo=0, hits=0, misses=0, perfect=0, lastJudge=0, activePad=-1, lastInput=0, elapsed=0, session=0, activeTrack=null;
const songs=[{title:'Pemanasan panggung',artist:'Lagu latihan orisinal',duration:32,url:'demo.mp3',buffer:null,peaks:null}];
const localSongs=SongStore.createStore(window.indexedDB);
let pendingDelete=null;
let savedSongId=null;try{savedSongId=localStorage.getItem('pr-selected-song-v1');}catch{}
function rememberSong(track){savedSongId=track.id||null;try{if(savedSongId)localStorage.setItem('pr-selected-song-v1',savedSongId);else localStorage.removeItem('pr-selected-song-v1');}catch{}}
function songId(file){return file.name+'|'+file.size;}
function localTrackTitle(name){
  if(/funtwo.*canon[ _-]*rock/i.test(name))return 'Canon Rock Guitar';
  return name.replace(/\.(mp3|wav|m4a|ogg|flac|aac|mp4)$/i,'');
}
function upsertSong(track){const i=songs.findIndex(s=>s.id&&s.id===track.id);if(i>=0){songs[i]=track;return i;}songs.push(track);return songs.length-1;}
async function restoreSongs(){
  try{
    const records=await localSongs.list();
    let restored=0;
    for(const r of records.sort((a,b)=>(a.added||0)-(b.added||0))){
      if(!r.id||!r.title||!(r.blob instanceof Blob)||!Number.isFinite(r.duration)||r.duration<=0||songs.some(s=>s.id===r.id))continue;
      songs.push({id:r.id,title:localTrackTitle(r.title),artist:'Tersimpan di perangkat',duration:r.duration,blob:r.blob,buffer:null,peaks:null});restored++;
    }
    if(restored&&state==='menu'&&!busy){const preferred=songs.findIndex(s=>s.id===savedSongId);if(preferred>=0&&!songConfirmed){selected=preferred;setTitle(songs[selected]);$('time').textContent=songConfirmed?'0:00 / '+fmt(songs[selected].duration):'0:00 / —';}renderSongs();$('importStatus').textContent=restored+' lagu tersimpan siap dimainkan tanpa impor ulang. File tetap di browser ini.';}
    else if(restored)renderSongs();
  }catch(e){if(state==='menu'&&!busy)$('importStatus').textContent='Penyimpanan browser tidak dapat dibuka. Lagu baru masih bisa dimainkan, tetapi mungkin perlu diimpor lagi.';}
}
const canvas=$('highway'), ctx=canvas.getContext('2d'), baseCanvas=$('highwayBase'), baseCtx=baseCanvas.getContext('2d');const motionAvailable=typeof Element.prototype.animate==='function'; let cw=1,ch=1,dpr=1, hitFlashes=[0,0,0,0,0],pressFlashes=[0,0,0,0,0];
let lightMode=false,chosenLightMode=false,renderScale=1,staticDirty=true,baseBoost=null,missCursor=0,lastBoostVisual='',lastPoll=-Infinity,pollUnavailableUntil=0,lastProgress=-1,judgeVisible=false,frameCount=0,fpsEpoch=0,slowWindows=0;
let clockOrigin=0, trackTheme="steel", rightStickAmount=0, keyboardWhammy=false, screenWhammy=false, whammyVisual="";
const padVisual=[null,null,null,null,null], pressVisual=[false,false,false,false,false], holdingLanes=[false,false,false,false,false];
const trackThemes={
  steel:{file:'track-steel.webp',shade:['#1212198c','#12121c44','#09090f66']},
  ember:{file:'track-ember.webp',shade:['#1a0e1380','#160c1042','#100a0d65']},
  neon:{file:'track-neon.webp',shade:['#0d142180','#0c152342','#090d1765']}
};
try{chosenLightMode=localStorage.getItem('pr-quality-v20')==='light';const saved=localStorage.getItem('pr-track-theme-v18');if(Object.hasOwn(trackThemes,saved))trackTheme=saved;}catch{}
for(const theme of Object.values(trackThemes)){const img=new Image();theme.image=img;img.onload=()=>{staticDirty=true;};img.src=theme.file;}

function lowerBound(notes,time){let lo=0,hi=notes.length;while(lo<hi){const mid=(lo+hi)>>>1;if(notes[mid].t<time)lo=mid+1;else hi=mid;}return lo;}
// The title and preparation screen always use full artwork. Light mode is
// an explicit gameplay preference, applied only when starting a song.
function applyGameQuality(){
  syncTouchLayout();
  const effective=!splashOpen&&(state==='playing'||state==='paused')&&chosenLightMode;
  if(effective!==lightMode||renderScale!==1){lightMode=effective;renderScale=1;slowWindows=0;staticDirty=true;lastNativePaint='';}
  $('game').classList.toggle('light-mode',lightMode);
  if(!splashOpen)resize();
}
function updateQualityChoice(){
  $('qualityLabel').textContent=chosenLightMode?'Mode Ringan':'Grafis Penuh';
  $('qualityMode').setAttribute('aria-pressed',String(chosenLightMode));
  for(const [id,light] of [['qualityFull',false],['qualityLight',true]]){
    const button=$(id);if(button){button.classList.toggle('active',chosenLightMode===light);button.setAttribute('aria-pressed',String(chosenLightMode===light));}
  }
}
function setQuality(light,persist=true){
  chosenLightMode=light;updateQualityChoice();
  if(persist)try{localStorage.setItem('pr-quality-v20',light?'light':'full');}catch{}
  applyGameQuality();
}
$('qualityMode').onclick=()=>{if(state!=='playing'&&state!=='paused'&&!busy)setQuality(!chosenLightMode);};
function setTrackTheme(theme,persist=true){if(!Object.hasOwn(trackThemes,theme))return;trackTheme=theme;staticDirty=true;$('trackTheme').value=theme;if(persist)try{localStorage.setItem('pr-track-theme-v18',theme);}catch{}}
$('trackTheme').onchange=e=>{setTrackTheme(e.target.value);if(state==='playing')e.target.blur();};
const keyboard=new Set(), keyboardPresses=new Map(), touch=new Set(), padHeld=new Set(), activeHolds=new Set();
let keyboardMap=GuitarKeys.PRESETS.wide.slice(),keyboardDraft=keyboardMap.slice();try{keyboardMap=GuitarKeys.load(localStorage);}catch{}
let shakeEnabled=true;try{shakeEnabled=localStorage.getItem('gr-overdrive-shake')!=='off';}catch{}
const touchPointers=new Map(),whammyPointers=new Set();
const HOLD_GRACE=.15,HOLD_TICK=.10,CHORD_GRACE=.18;let pendingChord=null,resumeHoldAllowance=-Infinity;
let inputMethod=null, gamepadConnected=false, gamepadName='', setupMethod='choose', setupDraft=Array(9).fill(null), setupMode='tap', setupSlot=0, setupSkipped=new Set(), setupReleaseCode=null, savedStick=null;
const {BOOST_TARGET,BOOST_SECONDS,baseMultiplier:comboMultiplier}=GuitarScore; let boostCharge=0,boostUntil=0,boostUses=0,lastBoostLabel='';
let autoBoost=true;try{autoBoost=localStorage.getItem('gr-boost-mode')!=='manual';}catch{}
const initialMap=['b0','b1','b2','b3','b4','b12','b13','b5',null]; let map=initialMap.slice(), capture=-1, prevInput=new Set(), lastGamepad=null;
function withWhammy(candidate){if(!Array.isArray(candidate))return candidate;return candidate.length===7?[...candidate,'b5',null]:candidate.length===8?[...candidate,null]:candidate.slice();}
try{const s=withWhammy(JSON.parse(localStorage.getItem('pr-map-v1')));if(Array.isArray(s)&&s.length===9)map=s;const saved=JSON.parse(localStorage.getItem('pr-stik-v3'));if(saved){saved.map=withWhammy(saved.map);if(validStickMap(saved.map,saved.mode))savedStick=saved;}}catch{}
const fmt=n=>{n=Math.max(0,Math.floor((n||0)+.001));return Math.floor(n/60)+':'+String(n%60).padStart(2,'0')};
function audio(){if(!audioCtx){audioCtx=new (window.AudioContext||window.webkitAudioContext)();gain=audioCtx.createGain();gain.gain.value=volume;gain.connect(audioCtx.destination);GuitarEffects.prepare(audioCtx);}return audioCtx;}
function resize(){const r=canvas.getBoundingClientRect(),w=Math.max(1,Math.round(r.width)),h=Math.max(1,Math.round(r.height)),limit=lightMode?720000:1800000;
  const ratio=Math.min(devicePixelRatio||1,lightMode?1:1.65,Math.sqrt(limit/(w*h)))*renderScale;
  const px=Math.max(1,Math.round(w*ratio)),py=Math.max(1,Math.round(h*ratio));
  if(canvas.width===px&&canvas.height===py&&cw===w&&ch===h&&!staticDirty)return;
  const geometryChanged=cw!==w||ch!==h;cw=w;ch=h;dpr=ratio;for(const c of [canvas,baseCanvas]){c.width=px;c.height=py;}
  for(const context of [ctx,baseCtx])context.setTransform(px/cw,0,0,py/ch,0,0);
  staticDirty=true;lastNativePaint='';if(geometryChanged)resetMotion();
}
new ResizeObserver(resize).observe(canvas);
function renderSongs(){
  const list=$('songList'),locked=state==='playing'||state==='paused'||busy;
  list.replaceChildren();
  songs.forEach((s,i)=>{
    const chosen=songConfirmed&&i===selected,row=document.createElement('div'),el=document.createElement('button');row.className='song-row';
    el.type='button';el.className='song'+(chosen?' selected':'');el.disabled=locked;el.setAttribute('aria-pressed',String(chosen));
    const art=document.createElement('span');art.className='art';art.textContent=s.id?'♫':'ϟ';
    const text=document.createElement('div');text.className='songtext';const b=document.createElement('b');b.textContent=s.title;
    const small=document.createElement('small');small.textContent=s.artist+' · '+fmt(s.duration);text.append(b,small);el.append(art,text);
    const check=document.createElement('span');check.className=chosen?'ready':'song-pick';check.textContent=chosen?'✓':'Pilih';el.append(check);
    el.onclick=()=>{if(busy||state==='playing'||state==='paused')return;const index=songs.indexOf(s);if(index<0)return;selected=index;songConfirmed=true;rememberSong(s);menu();returnToPlay();};
    row.append(el);
    if(s.id){const del=document.createElement('button');del.type='button';del.className='song-delete';del.disabled=locked;del.setAttribute('aria-label','Hapus '+s.title);del.title='Hapus lagu dari game';del.innerHTML='<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V3h8v3m3 0-1 14H6L5 6m5 4v6m4-6v6"/></svg><span>Hapus</span>';del.onclick=()=>askDeleteSong(s);row.append(del);}
    list.append(row);
  });
  $('songCount').textContent=songs.length+' lagu';
  $('songGuide').textContent=locked?(state==='paused'?'Gunakan Berhenti & ganti lagu untuk memilih lagu lain.':'Lagu dikunci selama permainan.'):songConfirmed?'Lagu dipilih. Tekan Mulai bermain.':'Pilih salah satu lagu sebelum mulai bermain.';
  $('songLibrary').classList.toggle('needs-song',!songConfirmed&&!locked);
}
function askDeleteSong(track){
  if(busy||state==='playing'||state==='paused'||!track?.id||!songs.includes(track))return;
  pendingDelete=track;const dialog=$('deleteSongDialog');$('deleteSongName').textContent=track.title;dialog.returnValue='';dialog.showModal();
}
$('deleteSongDialog').addEventListener('close',()=>{const track=pendingDelete;pendingDelete=null;if($('deleteSongDialog').returnValue==='delete'&&track)deleteSong(track);});
async function deleteSong(track){
  if(busy||state==='playing'||state==='paused'||!track.id||!songs.includes(track))return;
  busy=true;lockSettings(true);
  let localOnly=false;
  try{await localSongs.remove(track.id);}
  catch(e){
    if(track.artist==='Tersimpan di perangkat'){busy=false;lockSettings(false);$('importStatus').textContent='Lagu belum dapat dihapus dari penyimpanan browser. Coba lagi.';return;}
    localOnly=true; // An import that never saved can still be removed from this session.
  }
  const current=songs[selected],index=songs.indexOf(track);if(index>=0)songs.splice(index,1);
  if(current===track){selected=0;songConfirmed=false;}else{selected=Math.max(0,songs.indexOf(current));}
  if(savedSongId===track.id)rememberSong(songConfirmed?songs[selected]:{});
  busy=false;menu();$('importStatus').textContent=localOnly?'Lagu dihapus dari sesi ini. Penyimpanan browser tidak dapat diverifikasi.':('“'+track.title+'” berhasil dihapus dari game.');
  await goToSongs();
}
async function goToSongs(){
  if(splashOpen||busy||state==='playing'||state==='paused')return;
  if(document.fullscreenElement)try{await document.exitFullscreen();}catch{}
  $('songLibrary').scrollIntoView({block:'start',behavior:'instant'});
  const item=$('songList').children[selected]?.querySelector('.song')||$('songList').querySelector('.song');if(item&&!item.disabled)item.focus({preventScroll:true});
}
// Explicitly stop the source and release the old chart before changing songs.
function chooseAnotherSong(){
  if(splashOpen||busy)return;
  songConfirmed=false;menu();goToSongs();
}
function returnToPlay(){
  const start=$('start');if(!start)return;
  $('game').scrollIntoView({block:'start',behavior:'instant'});start.focus({preventScroll:true});
}
function clearTouchInputs(){touchPointers.clear();touch.clear();whammyPointers.clear();screenWhammy=false;}
function releaseTouchPointer(id){
  const lane=touchPointers.get(id);if(lane===undefined)return;
  touchPointers.delete(id);
  if(![...touchPointers.values()].includes(lane))touch.delete(lane);
}
function pressTouchPointer(e,lane,element){
  if(e.pointerType==='mouse'&&e.button!==0||touchPointers.has(e.pointerId))return;
  e.preventDefault();
  try{element.setPointerCapture(e.pointerId);}catch{}
  const alreadyHeld=touch.has(lane);
  touchPointers.set(e.pointerId,lane);touch.add(lane);
  if(!alreadyHeld){pressPad(lane);if(state==='playing'){if(mode==='tap')hit(lane);else fretStrum();}}
}
function bindTouchRelease(el){
  for(const event of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(event,e=>releaseTouchPointer(e.pointerId));
  el.addEventListener('contextmenu',e=>e.preventDefault());
}
function buildPads(){
  clearTouchInputs();const el=$('pads');el.replaceChildren();
  names.forEach((name,i)=>{
    const pad=document.createElement('button');pad.type='button';pad.className='pad';
    pad.style.setProperty('--c',colors[i]);pad.setAttribute('aria-label','Nada '+names[i]);
    pad.innerHTML='<b>'+laneLabel(i)+'</b>';
    pad.addEventListener('pointerdown',e=>{if(!splashOpen&&!$('controlSetup').open)pressTouchPointer(e,i,pad);});
    bindTouchRelease(pad);el.append(pad);
  });
}
// The colored receptor rings also work as touch targets, not just the deck.
const touchHighway=$('canvasWrap');
touchHighway.addEventListener('pointerdown',e=>{
  if(inputMethod!=='touch'||state!=='playing'||e.target.closest('button'))return;
  const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
  const g=roadGeom(1,2),pitch=g.w,first=roadGeom(1,0).x,left=first-pitch/2;
  if(y<g.y-Math.max(28,ch*.13)||y>r.height||x<left||x>=left+pitch*5)return;
  pressTouchPointer(e,Math.min(4,Math.floor((x-left)/pitch)),touchHighway);
});
bindTouchRelease(touchHighway);
function syncTouchLayout(){
  const active=inputMethod==='touch',focus=active&&!splashOpen&&(state==='playing'||state==='paused');
  const body=document.body,wasFocused=body.classList.contains('touch-playing');
  body.classList.toggle('touch-controls',active);body.classList.toggle('touch-playing',focus);
  const hud=$('stageHud'),wrap=$('canvasWrap'),game=$('game');
  if(active&&hud.parentElement!==game)game.insertBefore(hud,wrap);
  if(!active&&hud.parentElement!==wrap)wrap.insertBefore(hud,$('judge'));
  $('touchBoost').hidden=!active;
  if(focus&&!wasFocused)window.scrollTo(0,0);
}

function setTitle(s){
  menuMotion=tempoProfile(songConfirmed?s:null,difficulty);
  const motion=playMotion||menuMotion;
  $('songTitle').textContent=songConfirmed?s.title:'Pilih lagu';
  $('songArtist').textContent=songConfirmed?s.artist+' · '+difficulties[difficulty].name+tempoLabel(s,motion):'Pilih lagu dari daftar untuk memulai';
}
function lockSettings(lock){$('keyboardEdit').disabled=lock;$('shakeMode').disabled=lock;$('boostMode').disabled=lock;$('qualityMode').disabled=lock;$('offset').disabled=lock;$('returnTitle').disabled=lock;$('changeControlMenu').disabled=lock;$('file').disabled=lock;document.querySelectorAll('#difficulty button[data-diff]').forEach(b=>b.disabled=lock);$('mode').disabled=lock||inputMethod==='touch'||inputMethod==='duo';$('controlSelect').disabled=lock;renderSongs();renderMap();}
function baseMultiplier(){return comboMultiplier(combo)}
function boostActive(t=state==='playing'||state==='paused'?clock():0){return boostUntil>0&&t<boostUntil&&(state==='playing'||state==='paused')}
function multiplier(t){return GuitarScore.effectiveMultiplier(combo,boostActive(t))}
function updateBoost(t=state==='playing'||state==='paused'?clock():0){
  const active=boostActive(t), ready=!active&&boostCharge>=BOOST_TARGET;
  const remaining=active?Math.max(0,boostUntil-t):0;
  if(boostUntil>0&&!active&&state==='playing')boostUntil=0;
  const v=active?remaining/BOOST_SECONDS:boostCharge/BOOST_TARGET;
  const percent=Math.round(Math.max(0,Math.min(1,v))*100);
  const key=[percent,active,ready,boostCharge,Math.ceil(remaining),state,baseMultiplier(),autoBoost,shakeEnabled].join('|');
  if(key===lastBoostVisual)return;lastBoostVisual=key;
  $('boostFill').style.width=percent+'%';
  $('boostFill').style.background=active?'linear-gradient(90deg,#176de5,#53c9ff,#e1fbff)':ready?'linear-gradient(90deg,#54bc42,#b8ff71,#edffc1)':boostCharge>=14?'linear-gradient(90deg,#ff9d39,#ffe263)':boostCharge>=7?'linear-gradient(90deg,#ff684c,#ffb347)':'linear-gradient(90deg,#e83f48,#ff7962)';
  $('boostMeter').setAttribute('aria-valuenow',String(Math.round(v*BOOST_TARGET)));
  $('boostConsole').classList.toggle('ready',ready);
  $('boostConsole').classList.toggle('active',active);
  $('game').classList.toggle('boost-active',active);
  $('game').classList.toggle('boost-shake',active&&state==='playing'&&shakeEnabled);
  $('boostButton').disabled=!ready||state!=='playing';
  const touchBoost=$('touchBoost');touchBoost.disabled=!ready||state!=='playing';touchBoost.classList.toggle('ready',ready);touchBoost.classList.toggle('active',active);
  const label=active?Math.ceil(remaining)+' dtk':boostCharge+'/'+BOOST_TARGET;
  if(label!==lastBoostLabel){$('boostCount').textContent=label;lastBoostLabel=label;}
  const effective=multiplier(t);
  writeText('touchBoostText',active?'Overdrive '+effective+'×':'Overdrive 2×');
  writeText('touchBoostStatus',active?baseMultiplier()+'× × 2 · '+label:ready?'Siap!':label);
  const hint=active?GuitarScore.multiplierBreakdown(combo):ready?'Siap! Aktifkan sekarang':autoBoost?'Otomatis setelah 20 nada':'20 nada beruntun';
  if($('boostHint').textContent!==hint)$('boostHint').textContent=hint;
  const text=active?effective+'× AKTIF':ready?'AKTIFKAN '+GuitarScore.effectiveMultiplier(combo,true)+'×':autoBoost?'Otomatis ×2':'Aktifkan ×2';
  if($('boostButtonText').textContent!==text)$('boostButtonText').textContent=text;
  const multi=effective+'×';if($('multi').textContent!==multi)$('multi').textContent=multi;
  writeText('overdriveBanner','ϟ OVERDRIVE '+multi);
}
function writeText(id,value){const el=$(id),text=String(value);if(el.textContent!==text)el.textContent=text;}
function stats(){const resolved=hits+misses;writeText('score',String(score).padStart(6,'0'));writeText('combo',combo);writeText('multi',multiplier()+'×');writeText('accuracy',resolved?Math.round(100*hits/resolved)+'%':'—');updateBoost();}
function resetBoost(){boostCharge=0;boostUntil=0;boostUses=0;lastBoostLabel='';lastBoostVisual='';}
function beginBoost(t){if(state!=='playing'||boostActive(t)||boostCharge<BOOST_TARGET)return false;boostCharge=0;boostUntil=t+BOOST_SECONDS;boostUses++;GuitarEffects.cheer(audioCtx,gain);return true;}
function activateBoost(){if(beginBoost(clock())){judge('OVERDRIVE '+multiplier()+'×!','#a6eaff');stats();}}
function clearCombo(){combo=0;boostCharge=0;stats();}
function failPendingChord(){if(!pendingChord)return false;const group=pendingChord.notes;pendingChord=null;let failed=false;for(const n of group)if(!n.done){n.done=true;misses++;failed=true;}if(failed){clearCombo();judge('CHORD MISS','#ff869a');}return failed;}
function expireMissedNotes(t){if(pendingChord&&t>pendingChord.deadline)failPendingChord();const deadline=t-difficulties[difficulty].window;let changed=false;while(missCursor<chart.length&&chart[missCursor].t<deadline){const n=chart[missCursor++];if(!n.done){n.done=true;misses++;changed=true;}}if(changed){clearCombo();judge('MISS','#ff869a');}return changed;}
function showOverlay(html){$('overlay').classList.remove('hide');$('intro').innerHTML=html}
function difficultyMenu(){
  return '<div class="intro-difficulty" role="group" aria-label="Tingkat kesulitan"><span class="difficulty-caption">Tingkat kesulitan</span><div id="difficulty" class="difficulty-options">'+Object.entries(difficulties).map(([key,d])=>'<button type="button" data-diff="'+key+'" aria-pressed="'+(key===difficulty)+'" class="'+(key===difficulty?'active':'')+'">'+d.name+'</button>').join('')+'</div></div>';
}
function gameplayHint(){
  if(inputMethod==='duo')return 'Siapkan dua stik Bluetooth, lalu pilih Tandem atau Versus. Kedua pemain mengikuti lagu yang sama.';
  return inputMethod==='touch'?'Satu nada setiap ketukan. Sentuh warna yang sesuai dan tahan note panjang.':difficulty==='easy'?'Tempo otomatis. Tekan satu note dan tahan ekor note panjang.':'Tekan note sejajar bersamaan. Jika keduanya panjang, tahan kedua tombol sampai ekornya habis.';
}
function intro(){
  const ready=songConfirmed;
  showOverlay('<h2>'+(ready?'Siap bermain?':'Pilih lagu dulu')+'</h2><p id="introPlayHint">'+(ready?gameplayHint():'Pilih lagu dari daftar atau impor lagu MP3 milikmu.')+'</p>'+(ready?'<div id="introSong" class="intro-song">♫ <b></b></div>':'')+difficultyMenu()+(ready?'<div class="intro-quality" role="group" aria-label="Kualitas grafis saat bermain"><span>Grafis permainan</span><div class="intro-quality-options"><button type="button" id="qualityFull" aria-pressed="false">Grafis Penuh</button><button type="button" id="qualityLight" aria-pressed="false">Mode Ringan</button></div></div>':'')+'<button class="primary large" id="start">'+(ready?'▶ Mulai bermain':'♫ Pilih lagu')+'</button><div class="intro-actions">'+(ready?'<button type="button" class="intro-secondary" id="introChangeSong">Ganti lagu</button>':'')+'<button type="button" class="intro-secondary" id="introChangeControl">Ganti kontrol</button></div><div class="keyboardhint" id="introControl"></div>');
  if(ready){$('introSong').querySelector('b').textContent=songs[selected].title;$('qualityFull').onclick=()=>setQuality(false);$('qualityLight').onclick=()=>setQuality(true);updateQualityChoice();}
  $('start').onclick=ready?startGame:goToSongs;
  if($('introChangeSong'))$('introChangeSong').onclick=goToSongs;
  $('introChangeControl').onclick=()=>openControlSetup();
  $('introControl').textContent=inputHint();
}
function stopSource(){GuitarEffects.stop();if(source){try{source.stop()}catch{}source.disconnect();source=null;}}
function menu(){clearKeyboard();padHeld.clear();clearTouchInputs();resetMotion();session++;stopSource();state='menu';busy=false;applyGameQuality();activeTrack=null;playMotion=null;chart=[];missCursor=0;lastProgress=-1;clearHolds();score=combo=maxCombo=hits=misses=perfect=0;resetBoost();stats();setTitle(songs[selected]);elapsed=0;pausedAt=0;$('judge').textContent='';$('playingState').textContent=songConfirmed?'SIAP BERMAIN':'PILIH LAGU';$('progress').style.width='0%';$('time').textContent=songConfirmed?'0:00 / '+fmt(songs[selected].duration):'0:00 / —';$('pause').disabled=true;$('pause').textContent='Ⅱ';$('stop').disabled=true;lockSettings(false);intro();}
async function analyze(buffer){
  const {samples,side}=RhythmAnalysis.toAnalysisAudio(buffer);
  // Worker keeps the menus and game animation responsive while local audio is analyzed.
  if(typeof Worker==='function'){
    try{const result=await new Promise((resolve,reject)=>{
      const w=new Worker('rhythm-worker.js?v=34');
      w.onmessage=e=>{w.terminate();if(e.data.error)reject(new Error(e.data.error));else resolve(e.data.result);};
      w.onerror=e=>{w.terminate();reject(new Error(e.message||'Analisis audio gagal'));};
      w.postMessage({samples,side,duration:buffer.duration},side?[samples.buffer,side.buffer]:[samples.buffer]);
    });return result;}catch(e){console.warn('Analisis latar belakang tidak tersedia:',e.message);}
  }
  const fallback=samples.buffer.byteLength?{samples,side}:RhythmAnalysis.toAnalysisAudio(buffer);
  return RhythmAnalysis.analyzeSamples(fallback.samples,buffer.duration,fallback.side);
}
function chartSettings(track,level,profile=tempoProfile(track,level),device=inputMethod){
  const base=difficulties[level];
  // Each acoustic attack carries the local rhythmic pulse. Chart density
  // follows that pulse, while all moving notes share a constant travel speed.
  const spacingScale=Math.min(1.2,Math.max(.85,REFERENCE_BPM/profile.bpm));
  const singleNotes=device==='touch',allowChords=!singleNotes&&!!base.chords;
  return {...base,chords:allowChords,sustainChords:allowChords&&!!base.sustainChords,singleNotes,adaptiveTempo:true,bpm:profile.bpm,gap:base.gap,minGap:singleNotes?({easy:.36,normal:.205,hard:.16}[level]):({easy:.34,normal:.17,hard:.108}[level]),postHoldGap:(singleNotes?Math.max(.095,base.postHoldGap):base.postHoldGap)*spacingScale};
}
function createChart(track){return RhythmAnalysis.chartFromPeaks(track.peaks||[],chartSettings(track,difficulty,playMotion||tempoProfile(track,difficulty),inputMethod),track.duration);}
async function getTrack(s){if(!s.buffer){const ac=audio();let bytes;
  if(s.blob)bytes=await s.blob.arrayBuffer();else{const res=await fetch(s.url);if(!res.ok)throw Error('Audio latihan tidak dapat dimuat.');bytes=await res.arrayBuffer();}
  s.buffer=await ac.decodeAudioData(bytes);s.duration=s.buffer.duration;}
  if(!s.peaks){const result=await analyze(s.buffer);Object.assign(s,result);}return s;}
async function startGame(){if(splashOpen||busy||state==='playing'||state==='paused'||($('controlSetup').open||$('deleteSongDialog').open))return;if(!inputMethod){openControlSetup();return;}if(!songConfirmed){goToSongs();return;}if(inputMethod==='duo'){GuitarDuo.open({autoBoost,shakeEnabled,song:songs[selected],levelName:difficulties[difficulty].name,window:difficulties[difficulty].window,light:chosenLightMode,theme:trackTheme,calibration,audio,getTrack,tempoProfile:track=>tempoProfile(track,difficulty),makeChart:(track,profile)=>RhythmAnalysis.chartFromPeaks(track.peaks||[],chartSettings(track,difficulty,profile,'stick'),track.duration),gain:()=>gain,outputDelay:estimateOutputDelay,onClose:()=>{if(state==='result')state='menu';},onChangeSong:chooseAnotherSong});return;}if(inputMethod==='stick'&&!gamepadConnected){openControlSetup('stick');return;}busy=true;const ticket=++session;showOverlay('<div class="eyebrow">MEMUAT LAGU</div><h2>Siapkan kontrolmu…</h2><p>Menganalisis serangan nada, vokal, melodi gitar, tempo, dan sustain pada lagu.</p>');lockSettings(true);
try{await audio().resume();const [,track]=await Promise.all([GuitarEffects.prepare(audioCtx),getTrack(songs[selected])]);if(ticket!==session)return;activeTrack=track;playMotion=tempoProfile(track,difficulty);chart=createChart(track);missCursor=0;lastProgress=-1;clearHolds();if(!chart.length)throw Error('Tidak ada ketukan yang cukup jelas pada audio ini. Coba lagu lain.');score=combo=maxCombo=hits=misses=perfect=0;resetBoost();stats();$('overlay').classList.add('hide');$('judge').textContent='';pausedAt=-countInSeconds(playMotion,calibration);state='playing';clearTouchInputs();applyGameQuality();$('playingState').textContent='SEDANG BERMAIN';$('pause').disabled=false;$('pause').textContent='Ⅱ';$('stop').disabled=false;setTitle(track);lockSettings(true);schedule(pausedAt);updateBoost();}
catch(e){if(ticket!==session)return;menu();$('importStatus').textContent='Tidak bisa memulai: '+(e.message||'audio tidak terbaca');}finally{if(ticket===session)busy=false;}}
// Establish the mapping from the scheduled audio event to monotonic performance time ONCE.
 // A fixed rate avoids repeated latency corrections causing the runway to hesitate.
function estimateOutputDelay(ac,now,ct){
  let delay=(Number.isFinite(ac.baseLatency)?ac.baseLatency:0)+(Number.isFinite(ac.outputLatency)?ac.outputLatency:0);
  try{const ts=ac.getOutputTimestamp?.();if(ts&&ts.contextTime>0&&ts.performanceTime>0){const out=ts.contextTime+(now-ts.performanceTime)/1000;if(Number.isFinite(out)&&out>=ct-.65&&out<=ct+.03)delay=Math.max(0,ct-out);}}catch{}
  return Math.min(.65,Math.max(0,delay));
}
function schedule(position){
  stopSource();const ac=audio(),now=performance.now(),ct=ac.currentTime,delay=estimateOutputDelay(ac,now,ct);
  const offset=Math.max(0,position),startAt=Math.max(ct+.015,ct-position);
  anchor=startAt-offset;clockOrigin=now/1000+(anchor-ct)+delay;
  source=ac.createBufferSource();source.buffer=activeTrack.buffer;source.connect(gain);source.start(startAt,offset);resetMotion();
}
function clock(now=performance.now()){return state==='playing'?now/1000-clockOrigin:pausedAt;}
function alignedTime(t=clock()){return t+calibration/1000;}
function isHeld(lane){return keyboard.has(lane)||touch.has(lane)||padHeld.has(lane)}
function holdStatus(){const el=$('holdStatus');el.classList.toggle('hide',activeHolds.size===0);el.textContent=activeHolds.size>1?'TAHAN '+activeHolds.size+' NADA':'TAHAN NADA';}
function clearHolds(){activeHolds.clear();rightStickAmount=0;keyboardWhammy=false;screenWhammy=false;pendingChord=null;hitFlashes.fill(0);pressFlashes.fill(0);resumeHoldAllowance=-Infinity;holdStatus();}
function beginHold(note,t){note.holding=true;note.releaseAt=null;note.nextTick=note.t+HOLD_TICK;activeHolds.add(note);holdStatus();}
function finishHold(note){note.holding=false;note.completed=true;activeHolds.delete(note);hitFlashes[note.lane]=performance.now()+240;judge('SUSTAIN ✓','#caff88');holdStatus();}
function breakHold(note){note.holding=false;note.broken=true;activeHolds.delete(note);hits=Math.max(0,hits-1);misses++;if(note.wasPerfect)perfect=Math.max(0,perfect-1);clearCombo();judge('TERLEPAS!','#ff869a');holdStatus();}
function advanceHolds(t){
  if(state!=='playing'||!activeHolds.size)return;
  for(const note of [...activeHolds]){
    const held=isHeld(note.lane);
    if(held){note.releaseAt=null;let ticks=0;while(note.nextTick<=Math.min(t,note.end)+.0001){ticks++;note.nextTick+=HOLD_TICK;}if(ticks){score+=ticks*10*multiplier();stats();}}
    else if(t<resumeHoldAllowance){note.releaseAt=null;continue;}
    else if(note.releaseAt===null)note.releaseAt=t;
    if(!held&&note.releaseAt!==null&&note.releaseAt<note.end-HOLD_GRACE&&t-note.releaseAt>=HOLD_GRACE){breakHold(note);continue;}
    if(t>=note.end){if(held||note.releaseAt!==null&&note.releaseAt>=note.end-HOLD_GRACE){finishHold(note);}else{breakHold(note);}}
  }
}

function togglePause(){if(state==='playing'){pausedAt=clock();clearTouchInputs();pendingChord=null;screenWhammy=false;keyboardWhammy=false;rightStickAmount=0;stopSource();state='paused';resetMotion();$('playingState').textContent='DIJEDA';$('pause').textContent='▶';showOverlay('<div class="eyebrow">ISTIRAHAT</div><h2>Game dijeda</h2><p>Siap melanjutkan?</p><button class="primary large" id="resume">▶ Lanjutkan</button><div class="intro-actions session-actions"><button type="button" class="intro-secondary" id="pauseChangeSong">Berhenti &amp; ganti lagu</button><button id="leave" class="intro-secondary">Kembali ke menu</button></div>');$('resume').onclick=togglePause;$('leave').onclick=menu;$('pauseChangeSong').onclick=chooseAnotherSong;renderSongs();updateBoost();}else if(state==='paused'){if(inputMethod==='stick'&&!gamepadConnected){$('resume').textContent='Hubungkan stik untuk lanjut';return;}audio().resume();state='playing';schedule(pausedAt);resumeHoldAllowance=alignedTime(pausedAt)+.26;for(const n of activeHolds)n.releaseAt=null;$('playingState').textContent='SEDANG BERMAIN';$('pause').textContent='Ⅱ';$('overlay').classList.add('hide');updateBoost();}}
function pressPad(lane){pressFlashes[lane]=performance.now()+130;const p=$('pads').children[lane];if(p){p.classList.add('pressed','lit');pressVisual[lane]=true;padVisual[lane]=true;}}
function judge(text,color){const el=$('judge');if(el.textContent!==text)el.textContent=text;if(el.dataset.judgeColor!==color){el.dataset.judgeColor=color;el.style.color=color;}if(!judgeVisible)el.style.opacity=1;judgeVisible=true;lastJudge=performance.now();}
function chordGroup(note){
  const group=[];for(let i=lowerBound(chart,note.t-.0001);i<chart.length&&chart[i].t<=note.t+.0001;i++){const n=chart[i];if(n.chord&&!n.done)group.push(n);}return group;
}
function awardGroup(group,t,rawTime,pressTimes=null){
  const w=difficulties[difficulty].window;let allPerfect=true,holding=false,points=0;
  combo++;maxCombo=Math.max(maxCombo,combo);if(!boostActive(rawTime))boostCharge=Math.min(BOOST_TARGET,boostCharge+1);
  const triggered=autoBoost&&beginBoost(rawTime);
  for(const n of group){
    n.done=true;hits++;const delta=Math.abs(n.t-(pressTimes?.get(n.lane)??t)),isPerfect=delta<w*.42;allPerfect=allPerfect&&isPerfect;
    if(isPerfect)perfect++;n.wasPerfect=isPerfect;points+=isPerfect?100:65;hitFlashes[n.lane]=performance.now()+340;
    if(n.duration>=RhythmAnalysis.MIN_SUSTAIN&&n.end>t+.08){beginHold(n,t);holding=true;}
  }
  score+=points*multiplier(rawTime);refreshMotionNotes();
  judge(triggered?'OVERDRIVE '+multiplier(rawTime)+'×!':group.length>1?(holding?(allPerfect?'PERFECT · TAHAN 2':'GOOD · TAHAN 2'):(allPerfect?'CHORD PERFECT!':'CHORD ✓')):holding?(allPerfect?'PERFECT · TAHAN':'GOOD · TAHAN'):allPerfect?'PERFECT!':'GOOD!',triggered?'#a6eaff':allPerfect?'#b9ff8a':'#82cfff');stats();return true;
}
function hit(lane,penalty=true){
  if(state!=='playing')return false;
  const rawTime=clock(),t=alignedTime(rawTime);if(t< -difficulties[difficulty].window)return false;
  advanceHolds(t);expireMissedNotes(t);
  const w=difficulties[difficulty].window;let best=null,delta=w+.001;
  for(let i=lowerBound(chart,t-w);i<chart.length;i++){const note=chart[i];if(note.t>t+w)break;if(note.done||note.lane!==lane||(note.chord&&activeHolds.size))continue;const d=Math.abs(note.t-t);if(d<=w&&d<delta){best=note;delta=d;}}
  if(best?.chord){
    if(pendingChord&&Math.abs(pendingChord.t-best.t)>.0001)failPendingChord();
    if(!pendingChord){const notes=chordGroup(best);if(notes.length!==2)return false;pendingChord={t:best.t,notes,deadline:Math.min(t+CHORD_GRACE,best.t+w),presses:new Map()};}
    if(!pendingChord.presses.has(lane))pendingChord.presses.set(lane,t);
    const group=pendingChord.notes;
    if(group.every(n=>pendingChord.presses.has(n.lane)&&isHeld(n.lane))){
      const presses=pendingChord.presses;pendingChord=null;return awardGroup(group,t,rawTime,presses);
    }
    judge('TEKAN BERSAMA','#ffe19a');return true;
  }
  if(best){if(pendingChord)failPendingChord();return awardGroup([best],t,rawTime);}
  if(penalty){if(pendingChord)failPendingChord();clearCombo();judge('OFF BEAT','#ff869a');}return false;
}
function fretStrum(){if(state!=='playing')return;const rawTime=clock(),t=alignedTime(rawTime),w=difficulties[difficulty].window;if(t< -w)return;advanceHolds(t);expireMissedNotes(t);const held=[...new Set([...keyboard,...touch,...padHeld])],sustained=new Set([...activeHolds].map(n=>n.lane));
  let nearest=null,matched=null,bestDelta=w+.001;
  for(let i=lowerBound(chart,t-w);i<chart.length;i++){
    const n=chart[i];if(n.t>t+w)break;if(n.done||(n.chord&&activeHolds.size))continue;
    const delta=Math.abs(n.t-t);if(delta>w)continue;
    if(!nearest||delta<Math.abs(nearest.t-t))nearest=n;
    const group=n.chord?chordGroup(n):[n],target=group.map(x=>x.lane);
    if(target.every(l=>held.includes(l))&&held.every(l=>target.includes(l)||sustained.has(l))&&delta<bestDelta){matched=group;bestDelta=delta;}
  }
  if(!held.length||!nearest){clearCombo();judge('OFF BEAT','#ff869a');return;}
  if(!matched){clearCombo();judge('FRET SALAH','#ff869a');return;}
  for(const n of matched)pressPad(n.lane);awardGroup(matched,t,rawTime);
}
function finish(){resetMotion();for(const n of [...activeHolds]){if(isHeld(n.lane))finishHold(n);else breakHold(n);}clearHolds();clearTouchInputs();stopSource();state='result';applyGameQuality();pausedAt=activeTrack.duration;boostUntil=0;boostCharge=0;updateBoost();$('playingState').textContent='LAGU SELESAI';$('pause').disabled=true;$('stop').disabled=false;$('progress').style.width='100%';const acc=hits+misses?Math.round(hits/(hits+misses)*100):0;const grade=acc>=95?'S':acc>=85?'A':acc>=70?'B':acc>=50?'C':'D';showOverlay('<div class="eyebrow">HASIL PERMAINAN</div><h2>Grade '+grade+'</h2><div class="summary-grid"><div><b>'+score.toLocaleString('id-ID')+'</b><small>Skor</small></div><div><b>'+acc+'%</b><small>Akurasi</small></div><div><b>'+maxCombo+'</b><small>Combo terbaik</small></div><div><b>'+perfect+'</b><small>Perfect</small></div></div><button class="primary large" id="retry">▶ Main lagi</button><div class="intro-actions session-actions"><button id="resultChangeSong" class="intro-secondary">Ganti lagu</button><button id="leave" class="intro-secondary">Menu</button></div>');$('retry').onclick=()=>{state='menu';playMotion=null;startGame()};$('leave').onclick=menu;$('resultChangeSong').onclick=chooseAnotherSong;lockSettings(false);}
$('shakeMode').value=shakeEnabled?'on':'off';$('shakeMode').onchange=()=>{shakeEnabled=$('shakeMode').value==='on';try{localStorage.setItem('gr-overdrive-shake',shakeEnabled?'on':'off');}catch{}lastBoostVisual='';updateBoost();};
$('boostMode').value=autoBoost?'auto':'manual';$('boostMode').onchange=()=>{autoBoost=$('boostMode').value!=='manual';try{localStorage.setItem('gr-boost-mode',autoBoost?'auto':'manual');}catch{}lastBoostVisual='';updateBoost();updateInputUI();};
$('pause').onclick=togglePause;$('stop').onclick=chooseAnotherSong;$('boostButton').onclick=activateBoost;$('touchBoost').onclick=activateBoost;$('touchBoost').addEventListener('pointerdown',e=>{if(!$('touchBoost').disabled){e.preventDefault();activateBoost();}});$('fullscreen').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen?.();else if($('game').requestFullscreen)$('game').requestFullscreen().catch(()=>{});};
// The preparation overlay is rebuilt when a song or controller changes;
 // delegate to the stable wrapper so the difficulty control always works.
$('intro').addEventListener('click',e=>{
  const b=e.target.closest('#difficulty button[data-diff]');
  if(!b||busy||state!=='menu'||!Object.hasOwn(difficulties,b.dataset.diff))return;
  difficulty=b.dataset.diff;
  for(const el of $('difficulty').children){const selected=el===b;el.classList.toggle('active',selected);el.setAttribute('aria-pressed',String(selected));}
  setTitle(songs[selected]);if(songConfirmed&&$('introPlayHint'))$('introPlayHint').textContent=gameplayHint();
});
$('file').onchange=async e=>{
  if(state==='playing'||state==='paused'||busy)return;
  const files=[...e.target.files];e.target.value='';if(!files.length)return;
  busy=true;lockSettings(true);let loaded=0,saved=0,failed=[];
  for(const f of files){
    $('importStatus').textContent='Menganalisis ketukan '+f.name+'…';
    try{
      const b=await audio().decodeAudioData(await f.arrayBuffer());if(b.duration>1800)throw Error('terlalu panjang');
      const analysis=await analyze(b);if(!analysis.peaks.length)throw Error('ketukan tidak ditemukan');
      const id=songId(f),title=localTrackTitle(f.name),blob=f.slice(0,f.size,f.type),track={id,title,artist:'Lagu impor lokal',duration:b.duration,blob,buffer:b,...analysis};
      try{await localSongs.save({id,title,duration:b.duration,blob,added:Date.now()});track.artist='Tersimpan di perangkat';saved++;}catch(err){console.warn('Penyimpanan lagu:',err.message);}
      selected=upsertSong(track);songConfirmed=true;rememberSong(track);loaded++;
    }catch(err){failed.push(f.name);}
  }
  busy=false;menu();if(loaded)returnToPlay();
  $('importStatus').textContent=(loaded?loaded+' lagu berhasil diimpor. '+(saved===loaded?'Tersimpan di browser ini; tidak perlu impor ulang. ':saved+' lagu tersimpan; '+(loaded-saved)+' hanya tersedia selama halaman terbuka. '):'')+(failed.length?'Tidak dapat membaca: '+failed.join(', ')+'. ':'')+'File tidak diunggah ke server.';
};
$('settingsButton').onclick=()=>{$('settings').classList.toggle('hide');if(!$('settings').classList.contains('hide'))$('settings').scrollIntoView({block:'nearest',behavior:'smooth'});};
$('settingsClose').onclick=()=>{$('settings').classList.add('hide');capture=-1;renderMap();};
$('mode').onchange=e=>{if(inputMethod==='touch'){$('mode').value='tap';return;}const next=e.target.value;if(inputMethod==='stick'&&next==='strum'&&!map[5]){openControlSetup('stick','strum');$('mode').value=mode;return;}mode=next;updateInputUI();saveMap();};
$('volume').oninput=e=>{volume=+e.target.value/100;$('volValue').textContent=e.target.value+'%';if(gain)gain.gain.value=volume;};
$('offset').oninput=e=>{if(state==='playing'||state==='paused'||busy){e.target.value=calibration;return;}calibration=+e.target.value;$('offsetValue').textContent=calibration+' ms';resetMotion();};
const mappingLabels=[...names,'Strum atas','Strum bawah','Overdrive manual','Whammy (gelombang)'];
function validStickMap(candidate,kind){if(!Array.isArray(candidate)||candidate.length!==9||!['tap','strum'].includes(kind))return false;const values=candidate.filter(Boolean);return candidate.slice(0,5).every(Boolean)&&(kind!=='strum'||!!candidate[5])&&values.every(v=>typeof v==='string'&&/^(b\d+|a\d+[+-])$/.test(v))&&new Set(values).size===values.length;}
function saveMap(){try{localStorage.setItem('pr-map-v1',JSON.stringify(map));if(inputMethod==='stick'&&validStickMap(map,mode)){savedStick={map:map.slice(),mode};localStorage.setItem('pr-stik-v3',JSON.stringify(savedStick));}}catch{}}
function mapLabel(code){if(!code)return 'Belum diatur';if(code[0]==='b')return 'Tombol '+(+code.slice(1)+1);return 'Sumbu '+(+code.slice(1,-1)+1)+(code.endsWith('+')?' +':' −')}
function mapShort(code){if(!code)return '—';return code[0]==='b'?'T'+(+code.slice(1)+1):'S'+(+code.slice(1,-1)+1)+(code.endsWith('+')?'+':'−');}
function laneLabel(i){return inputMethod==='duo'?'':inputMethod==='stick'?mapShort(map[i]):inputMethod==='touch'?'':keyboardMap[i];}
function inputHint(){return inputMethod==='duo'?'2 Pemain · dua stik Bluetooth · Tandem / Versus':inputMethod==='touch'?'Sentuh satu warna · tahan note panjang':inputMethod==='stick'?'Stik Bluetooth · '+names.map((_,i)=>laneLabel(i)).join(' · '):inputMethod==='keyboard'?'Keyboard · '+keyboardMap.join(' · '):'Pilih kontrol sebelum bermain';}
function updateInputUI(){
  $('keyboardSummary').textContent=keyboardMap.join(' · ')+' · B: bonus · W: Whammy';
  $('keyboardChoiceSummary').textContent=keyboardMap.join(' · ')+' · atur sendiri';
  $('activeDevice').textContent=inputMethod==='duo'?'Aktif: 2 Pemain · Stik Bluetooth':inputMethod==='touch'?'Aktif: Layar Sentuh':inputMethod==='stick'?'Aktif: Stik Bluetooth':inputMethod==='keyboard'?'Aktif: Keyboard':'Belum memilih kontrol';
  $('controlSelect').textContent='Ganti kontrol';$('controlSelect').title=inputMethod==='touch'?'Ganti kontrol (aktif: Layar Sentuh)':inputMethod==='stick'?'Ganti kontrol (aktif: Stik Bluetooth)':inputMethod==='keyboard'?'Ganti kontrol (aktif: Keyboard)':'Pilih keyboard, stik Bluetooth, atau layar sentuh';
  $('mode').value=mode;$('mode').disabled=inputMethod==='duo'||inputMethod==='touch'||busy||state==='playing'||state==='paused';$('modeLabel').textContent=inputMethod==='duo'?'Tandem / Versus · tekan nada langsung':inputMethod==='touch'?'Nada tunggal · tanpa chord':mode==='tap'?'Tekan nada langsung':'Fret + strum (spasi/tombol strum)';
  $('boostKey').textContent=autoBoost?'AUTO':inputMethod==='touch'?'Sentuh':inputMethod==='stick'?(map[7]?mapShort(map[7]):'Klik'):'B';
  const stickWhammy=map[8]?mapLabel(map[8])+' / analog kanan':'Analog kanan / R3';
  $('whammyKey').textContent=inputMethod==='touch'?'Tahan':inputMethod==='stick'?(map[8]?mapShort(map[8]):'R3 / analog'):'W';
  $('stickWhammyHint').textContent='Whammy: tahan note panjang, tekan '+stickWhammy+' atau tombol Whammy di layar.';
  $('footerKeys').textContent=inputMethod==='duo'?'2 stik Bluetooth · kontrol terpisah':inputMethod==='touch'?'Sentuh warna · tahan Whammy · Overdrive':inputMethod==='stick'?'Esc untuk jeda · '+(map[7]?mapLabel(map[7])+' untuk Overdrive':'Klik Overdrive untuk bonus')+' · '+stickWhammy+' untuk Whammy':'Esc untuk jeda · B untuk Overdrive · W untuk Whammy';
  [...$('pads').children].forEach((p,i)=>{p.querySelector('b').textContent=laneLabel(i);});
  if($('introControl'))$('introControl').textContent=inputHint();
  syncTouchLayout();if(!splashOpen)resize();
}
function renderMap(){const root=$('mapping');root.replaceChildren();mappingLabels.forEach((label,i)=>{const r=document.createElement('div');r.className='mapping-row';const l=document.createElement('span');l.textContent=label;if(i<5)l.style.color=colors[i];const b=document.createElement('button');b.textContent=capture===i?'Tekan stik…':mapLabel(map[i]);b.disabled=state==='playing'||state==='paused'||busy;b.onclick=()=>{if(state==='playing'||state==='paused'||busy)return;capture=capture===i?-1:i;renderMap()};r.append(l,b);root.append(r)});$('mappingHelp').textContent=capture<0?'Pilih tombol untuk memetakan ulang, lalu tekan tombol pada stik.':'Tekan tombol atau arah pada stik untuk '+mappingLabels[capture]+'.';}
$('resetMap').onclick=()=>{if(state==='playing'||state==='paused'||busy)return;openControlSetup('stick');};
function setupOrder(){return setupMode==='strum'?[0,1,2,3,4,5,6,7,8]:[0,1,2,3,4,7,8]}
function requiredSlots(){return setupMode==='strum'?[0,1,2,3,4,5]:[0,1,2,3,4]}
function setupReady(){return validStickMap(setupDraft,setupMode);}
function setupNext(){setupSlot=setupOrder().find(i=>!setupDraft[i]&&!setupSkipped.has(i))??-1;}
function renderSetup(){
  const current=setupSlot, required=requiredSlots(), count=required.filter(i=>setupDraft[i]).length;
  $('setupProgress').textContent=count+'/'+required.length+' wajib';
  $('setupPrompt').replaceChildren();
  if(current>=0){const dot=document.createElement('span');dot.className='prompt-dot';dot.style.setProperty('--prompt-color',colors[current]||'#c6a0ff');$('setupPrompt').append(dot,document.createTextNode('Tekan tombol stik untuk '+mappingLabels[current]));}else{$('setupPrompt').textContent='Pemetaan selesai. Simpan untuk bermain.';}
  $('setupRows').replaceChildren();
  for(const i of setupOrder()){const row=document.createElement('button');row.type='button';row.className='setup-row'+(i===current?' current':'')+(setupDraft[i]?' mapped':'');row.style.setProperty('--lane-color',colors[i]||'#c6a0ff');row.setAttribute('aria-current',i===current?'step':'false');const lab=document.createElement('span');lab.className='row-label';const dot=document.createElement('span');dot.className='lane-dot';lab.append(dot,document.createTextNode(mappingLabels[i]+(i===6||i===7||i===8?' (opsional)':'')));const val=document.createElement('span');val.className='mapping-value';val.textContent=setupDraft[i]?mapLabel(setupDraft[i])+' ✓':i===current?'Menunggu input':setupSkipped.has(i)?'Dilewati':'Belum diatur';row.append(lab,val);row.onclick=()=>{setupSlot=i;setupSkipped.delete(i);$('setupError').textContent='';renderSetup()};$('setupRows').append(row);}
  $('setupDone').disabled=!setupReady();$('setupSkip').classList.toggle('hide',current!==6&&current!==7&&current!==8);$('setupSkip').textContent=current===6?'Lewati strum bawah':current===8?'Lewati Whammy':'Lewati bonus';
  $('setupSaved').classList.toggle('hide',!savedStick);
}
function renderConnection(){
  $('setupConnection').classList.toggle('connected',gamepadConnected);
  const title=gamepadConnected?gamepadName:'Stik belum terdeteksi',hint=gamepadConnected?'Stik terhubung. Tekan satu tombol sesuai warna yang diminta.':'Hubungkan via Bluetooth di pengaturan perangkat, lalu tekan tombol pada stik.';
  if($('setupConnectionName').textContent!==title)$('setupConnectionName').textContent=title;
  if($('setupConnectionHint').textContent!==hint)$('setupConnectionHint').textContent=hint;
}
function showChooser(){setupMethod='choose';$('setupKeyboard').classList.add('hide');$('duoChoiceAction').textContent=inputMethod==='duo'?'Aktif':'Pilih';$('chooseDuo').classList.toggle('current-choice',inputMethod==='duo');$('setupTitle').textContent=inputMethod?'Ganti kontrol':'Pilih kontrol';$('setupDescription').textContent=inputMethod?'Pilih perangkat kontrol untuk permainan berikutnya.':'Mau bermain menggunakan apa?';$('keyboardChoiceAction').textContent=inputMethod==='keyboard'?'Aktif':'Pilih';$('stickChoiceAction').textContent=inputMethod==='stick'?'Aktif':'Pilih';$('touchChoiceAction').textContent=inputMethod==='touch'?'Aktif':'Pilih';$('chooseTouch').classList.toggle('current-choice',inputMethod==='touch');$('chooseKeyboard').classList.toggle('current-choice',inputMethod==='keyboard');$('chooseStick').classList.toggle('current-choice',inputMethod==='stick');$('controlSetup').setAttribute('aria-labelledby','setupTitle');$('setupChooser').classList.remove('hide');$('setupMapping').classList.add('hide');$('setupCancel').classList.toggle('hide',!inputMethod);}
function openControlSetup(page='choose',kind='tap'){if(splashOpen||state==='playing'||state==='paused'||busy)return;capture=-1;clearKeyboard();clearTouchInputs();padHeld.clear();showChooser();if(!$('controlSetup').open)$('controlSetup').showModal();if(page==='stick')beginSetup(kind);else if(page==='keyboard')beginKeyboardSetup();}
function syncKeyboardSetup(){
  const selects=[...$('keyboardRows').querySelectorAll('select')];
  selects.forEach((select,i)=>{
    select.value=keyboardDraft[i];
    for(const option of select.options)option.disabled=keyboardDraft.some((key,j)=>j!==i&&key===option.value);
  });
  $('keyboardDone').disabled=!GuitarKeys.valid(keyboardDraft);
  for(const button of $('keyboardPresets').querySelectorAll('button[data-key-preset]')){
    const active=GuitarKeys.PRESETS[button.dataset.keyPreset].every((key,i)=>keyboardDraft[i]===key);
    button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));
  }
}
function beginKeyboardSetup(){
  setupMethod='keyboard';keyboardDraft=keyboardMap.slice();$('setupChooser').classList.add('hide');$('setupMapping').classList.add('hide');$('setupKeyboard').classList.remove('hide');$('controlSetup').setAttribute('aria-labelledby','keyboardSetupTitle');
  const rows=$('keyboardRows');rows.replaceChildren();
  names.forEach((name,i)=>{
    const label=document.createElement('label');label.className='keyboard-row';label.style.setProperty('--lane-color',colors[i]);
    const text=document.createElement('span');text.className='row-label';const dot=document.createElement('span');dot.className='lane-dot';text.append(dot,document.createTextNode(name));
    const select=document.createElement('select');select.setAttribute('aria-label','Tombol '+name);
    for(const key of GuitarKeys.CHOICES){const option=document.createElement('option');option.value=key;option.textContent=key;select.append(option);}
    select.onchange=()=>{const key=select.value;if(keyboardDraft.some((value,j)=>j!==i&&value===key)){syncKeyboardSetup();return;}keyboardDraft[i]=key;syncKeyboardSetup();};
    label.append(text,select);rows.append(label);
  });
  $('keyboardSaveStatus').textContent='';syncKeyboardSetup();$('keyboardPresets').querySelector('button').focus();
}
$('keyboardBack').onclick=showChooser;
$('keyboardEdit').onclick=()=>openControlSetup('keyboard');
$('keyboardPresets').addEventListener('click',e=>{
  const button=e.target.closest('button[data-key-preset]');if(!button)return;
  const preset=GuitarKeys.PRESETS[button.dataset.keyPreset];if(preset){keyboardDraft=preset.slice();syncKeyboardSetup();}
});
$('keyboardDone').onclick=()=>{
  if(!GuitarKeys.valid(keyboardDraft))return;
  keyboardMap=keyboardDraft.slice();try{GuitarKeys.save(localStorage,keyboardMap);}catch{}
  finishSetup('keyboard');
};
function beginSetup(kind='tap'){$('setupKeyboard').classList.add('hide');setupMethod='mapping';setupMode=kind;setupDraft=Array(9).fill(null);setupSkipped.clear();setupReleaseCode=null;setupSlot=0;$('setupError').textContent='';$('setupMode').value=setupMode;$('controlSetup').setAttribute('aria-labelledby','mappingTitle');$('setupChooser').classList.add('hide');$('setupMapping').classList.remove('hide');renderSetup();renderConnection();}
function acceptSetupInput(code){if(setupMethod!=='mapping'||setupSlot<0||!code)return false;const i=setupSlot;const used=setupDraft.findIndex((x,j)=>j!==i&&x===code);if(used>=0){$('setupError').textContent=mapLabel(code)+' sudah dipakai untuk '+mappingLabels[used]+'. Coba tombol lain.';setupReleaseCode=code;return false;}setupDraft[i]=code;setupSkipped.delete(i);setupReleaseCode=code;$('setupError').textContent='';setupNext();renderSetup();return true;}
function finishSetup(method){if(method==='stick'){if(!setupReady())return;map=setupDraft.slice();mode=setupMode;}else if(method!=='keyboard'||inputMethod!=='keyboard')mode='tap';inputMethod=method;clearKeyboard();clearTouchInputs();padHeld.clear();capture=-1;setupMethod='choose';$('controlSetup').close();saveMap();renderMap();updateInputUI();if(state==='menu')intro();}
$('controlSelect').onclick=()=>openControlSetup();$('changeControlMenu').onclick=()=>openControlSetup();
$('chooseKeyboard').onclick=beginKeyboardSetup;$('chooseTouch').onclick=()=>finishSetup('touch');$('chooseDuo').onclick=()=>finishSetup('duo');$('chooseStick').onclick=()=>beginSetup();$('setupBack').onclick=showChooser;$('setupCancel').onclick=()=>{$('controlSetup').close();setupMethod='choose';};
$('controlSetup').addEventListener('cancel',e=>{e.preventDefault();if(inputMethod){$('controlSetup').close();setupMethod='choose';}else if(setupMethod==='mapping'||setupMethod==='keyboard')showChooser();});
$('setupMode').onchange=e=>{const next=e.target.value;setupMode=next;if(next==='tap'){setupDraft[5]=setupDraft[6]=null;setupSkipped.delete(5);setupSkipped.delete(6);}setupNext();$('setupError').textContent='';renderSetup();};
$('setupReset').onclick=()=>beginSetup(setupMode);
$('setupSkip').onclick=()=>{if(setupSlot===6||setupSlot===7||setupSlot===8){setupDraft[setupSlot]=null;setupSkipped.add(setupSlot);setupReleaseCode=null;setupNext();$('setupError').textContent='';renderSetup();}};
$('setupSaved').onclick=()=>{if(!savedStick||!validStickMap(savedStick.map,savedStick.mode))return;setupDraft=savedStick.map.slice();setupMode=savedStick.mode;$('setupMode').value=setupMode;setupSkipped=new Set(setupOrder().filter(i=>i!==8&&!setupDraft[i]&&!requiredSlots().includes(i)));setupNext();$('setupError').textContent='';renderSetup();};
$('setupDone').onclick=()=>finishSetup('stick');
// Whammy is independent of note timing, score, and any user-mapped fret.
function readRightStick(g,mapping){
  if(!g)return 0;
  const axes=g.axes||[],buttons=g.buttons||[];
  const unusedAxis=i=>!mapping.includes('a'+i+'+')&&!mapping.includes('a'+i+'-');
  const x=unusedAxis(2)&&Number.isFinite(axes[2])?axes[2]:0;
  const y=unusedAxis(3)&&Number.isFinite(axes[3])?axes[3]:0;
  const magnitude=Math.min(1,Math.hypot(x,y)),analog=Math.max(0,(magnitude-.23)/.77);
  const click=!mapping.includes('b11')&&(buttons[11]?.pressed||buttons[11]?.value>.65);
  return Math.max(analog,click ? .85 : 0);
}
function dedicatedWhammy(g,code){
  if(!g||!code)return 0;
  const i=Number(code.slice(1,code[0]==='b'?undefined:-1));
  if(code[0]==='b'){const b=g.buttons?.[i];return b&&(b.pressed||b.value>.65)?1:0;}
  const value=g.axes?.[i]??0;return (code.endsWith('+')?value:-value)>.65?1:0;
}
function whammyLevel(){return Math.max(screenWhammy?1:0,inputMethod==='stick'?rightStickAmount:keyboardWhammy?1:0);}
function updateWhammy(){
  const enabled=state==='playing';let ready=false;if(enabled)for(const n of activeHolds){if(isHeld(n.lane)){ready=true;break;}}const active=ready&&whammyLevel()>.015;
  const signature=[enabled,ready,active].join('|');if(signature===whammyVisual)return;whammyVisual=signature;
  const button=$('whammyButton');button.disabled=!enabled;button.classList.toggle('ready',ready);button.classList.toggle('whammy-active',active);button.setAttribute('aria-pressed',String(active));
}
const whammyButton=$('whammyButton');
whammyButton.addEventListener('pointerdown',e=>{if(whammyButton.disabled)return;e.preventDefault();try{whammyButton.setPointerCapture(e.pointerId);}catch{}whammyPointers.add(e.pointerId);screenWhammy=true;updateWhammy();});
for(const event of ['pointerup','pointercancel','lostpointercapture'])whammyButton.addEventListener(event,e=>{whammyPointers.delete(e.pointerId);screenWhammy=whammyPointers.size>0;updateWhammy();});
whammyButton.addEventListener('keydown',e=>{if(e.code==='Space'||e.code==='Enter'){e.preventDefault();e.stopPropagation();if(!whammyButton.disabled)screenWhammy=true;updateWhammy();}});
whammyButton.addEventListener('keyup',e=>{if(e.code==='Space'||e.code==='Enter'){e.preventDefault();e.stopPropagation();screenWhammy=false;updateWhammy();}});
whammyButton.addEventListener('blur',()=>{screenWhammy=whammyPointers.size>0;updateWhammy();});
whammyButton.addEventListener('contextmenu',e=>e.preventDefault());
function inputSet(g){const set=new Set();if(!g)return set;g.buttons.forEach((b,i)=>{if(b.pressed||b.value>.65)set.add('b'+i)});g.axes.forEach((a,i)=>{if(a>.65)set.add('a'+i+'+');if(a<-.65)set.add('a'+i+'-')});return set;}
function pollGamepad(now){const frequent=inputMethod==='stick'||capture>=0||($('controlSetup').open&&setupMethod==='mapping');if(now<pollUnavailableUntil||(!frequent&&now-lastPoll<250))return;lastPoll=now;
  let pads=[];try{pads=navigator.getGamepads?.()||[]}catch{pollUnavailableUntil=now+1000;}let g=null;for(const p of pads){if(!p)continue;if(!g||p.index===lastGamepad)g=p;}
  const connected=!!g,wasConnected=gamepadConnected;gamepadConnected=connected;gamepadName=connected?String(g.id||'Stik Bluetooth'):'';
  const status=$('padStatus');if(connected!==wasConnected)status.classList.toggle('connected',connected);const statusText=connected?'Stik terhubung':'Stik belum terdeteksi',controllerText=connected?gamepadName.slice(0,65):'Pairing di pengaturan Bluetooth, lalu tekan tombol stik';
  if(status.querySelector('span').textContent!==statusText)status.querySelector('span').textContent=statusText;if($('controllerLabel').textContent!==controllerText)$('controllerLabel').textContent=controllerText;
  if($('controlSetup').open&&setupMethod==='mapping')renderConnection();
  rightStickAmount=inputMethod==='stick'&&state==='playing'&&!$('controlSetup').open?Math.max(readRightStick(g,map),dedicatedWhammy(g,map[8])):0;
  if(!g){padHeld.clear();prevInput.clear();lastGamepad=null;setupReleaseCode=null;if(wasConnected&&inputMethod==='stick'&&state==='playing')togglePause();return;}
  if(!frequent)return;
  const next=inputSet(g);
  if(lastGamepad!==g.index){prevInput=next;lastGamepad=g.index;padHeld.clear();setupReleaseCode=null;return;}
  const edges=[...next].filter(k=>!prevInput.has(k));
  if($('controlSetup').open){padHeld.clear();if(setupMethod==='mapping'){if(setupReleaseCode&&!next.has(setupReleaseCode))setupReleaseCode=null;if(!setupReleaseCode&&edges.length)acceptSetupInput(edges[0]);}prevInput=next;return;}
  if($('deleteSongDialog').open){padHeld.clear();prevInput=next;return;}
  if(capture>=0&&edges.length){const code=edges[0],used=map.findIndex((x,i)=>i!==capture&&x===code);if(used>=0){$('mappingHelp').textContent=mapLabel(code)+' sudah dipakai untuk '+mappingLabels[used]+'. Pilih tombol lain.';}else{map[capture]=code;capture=-1;saveMap();renderMap();updateInputUI();}prevInput=next;return;}
  padHeld.clear();
  if(inputMethod==='stick'){
    map.slice(0,5).forEach((code,i)=>{if(code&&next.has(code))padHeld.add(i)});
    for(let i=0;i<5;i++)if(map[i]&&edges.includes(map[i])){pressPad(i);if(mode==='tap')hit(i);}
    if(mode==='strum'&&(edges.includes(map[5])||edges.includes(map[6])))fretStrum();
    if(map[7]&&edges.includes(map[7]))activateBoost();
    if(edges.includes('b9')&&!map.includes('b9')){if(state==='menu'||state==='result'){if(state==='result'){state='menu';playMotion=null;}startGame()}else togglePause()}
  }
  prevInput=next;
}
function keyLane(e){return GuitarKeys.laneForEvent(keyboardMap,e);}
function clearKeyboard(){keyboard.clear();keyboardPresses.clear();}
window.addEventListener('keydown',e=>{if(splashOpen||$('controlSetup').open||$('deleteSongDialog').open||['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName))return;if(e.key==='Escape'){e.preventDefault();if(!e.repeat)togglePause();return;}if(inputMethod!=='keyboard'||e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return;const key=GuitarKeys.keyForEvent(e);if(key==='W'&&state==='playing'){e.preventDefault();keyboardWhammy=true;return;}const lane=keyLane(e);if(lane>=0){e.preventDefault();if(!e.repeat){const physical=e.code||key;keyboardPresses.set(physical,lane);if(!keyboard.has(lane)){keyboard.add(lane);pressPad(lane);if(mode==='tap')hit(lane)}}}else if(key==='B'&&state==='playing'){e.preventDefault();if(!e.repeat)activateBoost()}else if(e.code==='Space'&&mode==='strum'&&state==='playing'){e.preventDefault();if(!e.repeat)fretStrum()}});
window.addEventListener('keyup',e=>{const key=GuitarKeys.keyForEvent(e);if(key==='W')keyboardWhammy=false;const physical=e.code||key,lane=keyboardPresses.get(physical);if(lane!==undefined){keyboardPresses.delete(physical);if(!Array.from(keyboardPresses.values()).includes(lane))keyboard.delete(lane);}});window.addEventListener('blur',()=>{clearKeyboard();clearTouchInputs();keyboardWhammy=false;screenWhammy=false;rightStickAmount=0;if(state==='playing')togglePause()});document.addEventListener('visibilitychange',()=>{if(document.hidden&&state==='playing')togglePause();});
// A compact highway with a continuous responsive width, rather than a
// broad fan. The top stays comfortably open and the receptor pitch is tighter.
function roadSize(){return Math.min(cw*(inputMethod==='touch'?.92:.80),cw*.24+250,720)/Math.max(1,cw);}
function roadTopSize(){return roadSize()*.73;}
const RECEPTOR_FILL=.96;
function roadGeom(p,lane){const horizon=ch*.18,bottom=ch*.91,width=(roadTopSize()+(roadSize()-roadTopSize())*p)*cw;return {x:cw/2+((lane-2)/5)*width,y:horizon+(bottom-horizon)*p,w:width/5};}
// Keep the trapezoidal/perspective runway, but not perspective scaling on
// note heads: a constant footprint removes the optical slowdown near the hit line.
function noteHeight(){const h=Math.min(23,Math.max(12,roadGeom(1,2).w*.24));return inputMethod==='touch'?Math.min(h,Math.max(9,ch*.065)):h;}
function noteWidth(){return roadGeom(1,2).w*.56;}
function noteVisualGeom(p,lane){const g=roadGeom(p,lane);return {x:g.x,y:g.y,w:noteWidth(),h:noteHeight()};}
function poly(points,fill,stroke,width=1,c=ctx){c.beginPath();for(let i=0;i<points.length;i++){const p=points[i];if(i)c.lineTo(p[0],p[1]);else c.moveTo(p[0],p[1]);}c.closePath();if(fill){c.fillStyle=fill;c.fill()}if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke()}}
// Identical linear coordinate for notes and runway marks, with no easing or slowdown zone.
function notePosition(delta,speed){return 1-delta/speed;}
function drawGridLines(c,positions){
  const center=cw/2,top=ch*.18,bottom=ch*.91,roadWidth=roadSize()*cw,topWidth=roadTopSize()*cw;
  // Static horizontal guides; never move or change thickness as a note approaches.
  c.strokeStyle='#e6dcf23b';c.lineWidth=1.25;c.beginPath();
  for(const p of positions){const y=top+(bottom-top)*p,w=topWidth+(roadWidth-topWidth)*p;c.moveTo(center-w/2,y);c.lineTo(center+w/2,y);}
  c.stroke();
}
function drawBase(over){
  if(!staticDirty&&baseBoost===over)return;staticDirty=false;baseBoost=over;
  const c=baseCtx,center=cw/2,top=ch*.18,bottom=ch*.91,roadWidth=roadSize()*cw,topWidth=roadTopSize()*cw;
  c.clearRect(0,0,cw,ch);
  if(over){const halo=c.createRadialGradient(center,bottom,10,center,bottom,roadWidth*.8);halo.addColorStop(0,'#45b8ff65');halo.addColorStop(1,'#45b8ff00');c.fillStyle=halo;c.fillRect(0,0,cw,ch);}
  const shape=[[center-topWidth/2,top],[center+topWidth/2,top],[center+roadWidth/2,bottom],[center-roadWidth/2,bottom]];
  poly(shape,'#191821',null,1,c);
  const theme=trackThemes[trackTheme],img=theme.image;
  // Project the texture into the runway using narrow horizontal slices. This
  // code runs only when the cached scenery is invalidated, not for each note.
  if(img?.complete&&img.naturalWidth>0&&bottom>top){
    c.save();poly(shape,null,null,1,c);c.clip();
    const strips=48,height=bottom-top;
    for(let i=0;i<strips;i++){
      const p=i/strips,q=(i+1)/strips,mid=(p+q)*.5,w=topWidth+(roadWidth-topWidth)*mid;
      // Widen each slice by one pixel to prevent tiny seams along the edges.
      c.drawImage(img,0,p*img.naturalHeight,img.naturalWidth,Math.min(img.naturalHeight-p*img.naturalHeight,img.naturalHeight/strips+.5),center-w/2-1,top+p*height,w+2,height/strips+.7);
    }
    c.restore();
  }
  const grad=c.createLinearGradient(0,top,0,bottom);grad.addColorStop(0,theme.shade[0]);grad.addColorStop(.52,theme.shade[1]);grad.addColorStop(1,theme.shade[2]);
  poly(shape,grad,over?'#52c6ff':'#8c829e',2,c);
  // Only stationary horizontal guides on the textured 3D runway.
  drawGridLines(c,[.125,.25,.375,.5,.625,.75,.875]);
  c.strokeStyle=over?'#a9eeff':'#eee3ff';c.lineWidth=3;c.beginPath();
  c.moveTo(center-topWidth/2,top);c.lineTo(center-roadWidth/2,bottom);
  c.moveTo(center+topWidth/2,top);c.lineTo(center+roadWidth/2,bottom);c.stroke();
}
// Every moving object has its own scheduled, linear browser transform on the same music timeline.
 // No per-frame easing or position correction near the target; canvas draws only scenery and receptors.
const nativeNotes=new Map(),MOTION_LEAD=2.0;
let lastMotionSync=-Infinity,lastMotionTick=-Infinity,lastNativePaint='',lastEffectsPaint=-Infinity;
function useNativeMotion(){return motionAvailable&&state==='playing';}
function resetMotion(){
  for(const group of [nativeNotes]){for(const entry of group.values())for(const part of entry.parts){part.animation?.cancel();part.el.remove();}group.clear();}
  lastMotionSync=-Infinity;lastMotionTick=-Infinity;lastNativePaint='';lastEffectsPaint=-Infinity;
}
function removeMotion(map,key,entry){for(const part of entry.parts){part.animation?.cancel();part.el.remove();}map.delete(key);}
function geometryAt(p,lane){return roadGeom(p,lane);}
function projectedKinematics(hitTime,travel,p0,p1){return {start:hitTime+(p0-1)*travel,duration:(p1-p0)*travel};}
function makeAnimated(el,layer,keyframes,hitTime,travel,p0,p1){
  $(layer).append(el);
  const k=projectedKinematics(hitTime,travel,p0,p1);
  const animation=el.animate(keyframes,{duration:k.duration*1000,easing:'linear',fill:'both'});
  animation.startTime=(clockOrigin+k.start-calibration/1000)*1000;
  return {el,animation};
}
function makeNoteHead(note,travel){
  // A single, strictly linear translation, no scaling of either dimension.
  // Continue below the hit line until the hit window expires (no stop at p=1).
  const p0=-.10,p1=1+Math.max(.20,difficulties[difficulty].window+.09)/travel;
  const base=noteVisualGeom(1,note.lane),w=base.w,h=base.h,el=document.createElement('div'),face=document.createElement('div');
  el.className='motion-note-carrier';el.style.width=w+'px';el.style.height=h+'px';el.style.left=-w/2+'px';el.style.top=-h/2+'px';
  face.className='motion-note';face.style.setProperty('--note-color',colors[note.lane]);el.append(face);
  function translate(p){const g=roadGeom(p,note.lane);return 'translate3d('+g.x+'px,'+g.y+'px,0)';}
  const part=makeAnimated(el,'motionHeads',[{transform:translate(p0)},{transform:translate(p1)}],note.t,travel,p0,p1);
  part.note=note;part.kind='head';el.hidden=note.done;return part;
}
function makeNoteTail(note,travel){
  const p0=-.10,p1=1+note.duration/travel+.12,base=geometryAt(1,note.lane),end=geometryAt(1-note.duration/travel,note.lane);
  const dx=end.x-base.x,dy=end.y-base.y,length=Math.hypot(dx,dy),angle=Math.atan2(dx,-dy)*180/Math.PI;
  const el=document.createElement('div'),width=Math.max(3,base.w*.15);el.className='motion-tail';el.style.setProperty('--note-color',colors[note.lane]);el.style.width=width+'px';el.style.height=length+'px';el.style.left=-width/2+'px';el.style.top=-length+'px';
  function transform(p){const g=geometryAt(p,note.lane);return 'translate3d('+g.x+'px,'+g.y+'px,0) rotate('+angle+'deg)';}
  const part=makeAnimated(el,'motionTails',[{transform:transform(p0)},{transform:transform(p1)}],note.t,travel,p0,p1);part.note=note;part.kind='tail';el.hidden=note.holding||note.broken||note.completed;return part;
}
function makeChordLink(notes,travel){
  const p0=-.10,p1=1+Math.max(.20,difficulties[difficulty].window+.09)/travel,lane=(notes[0].lane+notes[1].lane)/2,base=geometryAt(1,lane),width=Math.abs(notes[0].lane-notes[1].lane)*base.w,el=document.createElement('div');
  el.className='motion-link';el.style.width=width+'px';el.style.left=-width/2+'px';el.style.top='-1.5px';
  function transform(p){const g=geometryAt(p,lane);return 'translate3d('+g.x+'px,'+g.y+'px,0) scaleX('+Math.max(.05,g.w/base.w)+')';}
  const part=makeAnimated(el,'motionHeads',[{transform:transform(p0)},{transform:transform(p1)}],notes[0].t,travel,p0,p1);part.kind='link';return part;
}
function makeNativeGroup(notes,travel){
  const parts=[];if(notes.length===2&&notes.every(n=>!n.done))parts.push(makeChordLink(notes,travel));
  for(const n of notes){if(n.duration>=RhythmAnalysis.MIN_SUSTAIN)parts.push(makeNoteTail(n,travel));if(!n.done)parts.push(makeNoteHead(n,travel));}
  nativeNotes.set(notes[0].t,{notes,parts});
}
function refreshMotionNotes(){
  for(const [key,entry] of nativeNotes){if(entry.notes.every(n=>n.done&&!n.holding)){removeMotion(nativeNotes,key,entry);continue;}
    for(const part of entry.parts){if(part.kind==='link'){part.el.hidden=entry.notes.some(n=>n.done);continue;}const hidden=part.kind==='head'?!!part.note.done:!!(part.note.holding||part.note.broken||part.note.completed);if(part.el.hidden!==hidden)part.el.hidden=hidden;}
  }
}
function syncMotion(now,rawTime){
  if(!useNativeMotion())return;
  const t=alignedTime(rawTime),travel=motionTravel();refreshMotionNotes();
  if(now-lastMotionSync<120)return;lastMotionSync=now;
  const from=lowerBound(chart,t-difficulties[difficulty].window-.06),to=lowerBound(chart,t+travel+MOTION_LEAD);
  for(let i=from;i<to;){const n=chart[i],key=n.t,group=[n];i++;while(i<chart.length&&chart[i].t===key){group.push(chart[i]);i++;}if(!nativeNotes.has(key)&&group.some(x=>!x.done||x.holding))makeNativeGroup(group,travel);}
  for(const n of activeHolds)if(!nativeNotes.has(n.t))makeNativeGroup([n],travel);

}
// Cached, original flame silhouettes keep the hit animation cheap even in Mode Ringan.
const flameSprites=[];
function flameSprite(lane,over=false){
  const index=lane+(over?5:0);if(flameSprites[index])return flameSprites[index];
  const sprite=document.createElement('canvas');sprite.width=144;sprite.height=136;
  const c=sprite.getContext('2d'),hue=over?BOOST_COLOR:colors[lane];
  const aura=c.createRadialGradient(72,109,8,72,91,60);
  aura.addColorStop(0,hue+'a0');aura.addColorStop(.5,hue+'40');aura.addColorStop(1,hue+'00');
  c.fillStyle=aura;c.fillRect(0,0,144,136);
  const fill=c.createLinearGradient(0,13,0,127);
  fill.addColorStop(0,over?'#216eff18':'#ff6a1b18');fill.addColorStop(.24,over?'#236dff':'#ff842c');fill.addColorStop(.57,over?'#40c9ff':'#ffce45');fill.addColorStop(.81,over?'#c2f5ff':'#fff5ab');fill.addColorStop(1,hue);
  c.fillStyle=fill;c.beginPath();c.moveTo(72,126);
  c.bezierCurveTo(17,127,11,101,29,79);c.bezierCurveTo(40,65,30,47,34,35);
  c.bezierCurveTo(44,59,44,73,55,77);c.bezierCurveTo(47,52,71,49,67,9);
  c.bezierCurveTo(93,28,100,52,85,76);c.bezierCurveTo(101,71,106,56,111,44);
  c.bezierCurveTo(115,70,106,80,122,91);c.bezierCurveTo(139,116,104,130,72,126);c.fill();
  const inner=c.createLinearGradient(0,52,0,127);
  inner.addColorStop(0,over?'#8fe8ff30':'#fff7b530');inner.addColorStop(.53,over?'#b9f4ff':'#fff6a6');inner.addColorStop(1,'#ffffff');
  c.fillStyle=inner;c.beginPath();c.moveTo(72,124);c.bezierCurveTo(39,125,39,107,52,91);
  c.bezierCurveTo(64,82,72,74,71,53);c.bezierCurveTo(93,69,82,88,101,102);
  c.bezierCurveTo(112,116,93,126,72,124);c.fill();
  flameSprites[index]=sprite;return sprite;
}
function paintFlame(g,lane,now,held,over=false){
  const remaining=hitFlashes[lane]-now;
  if(remaining<=0&&!held)return;
  const age=Math.min(1,Math.max(0,1-remaining/340)),impact=remaining>0?1-age:0;
  const sustain=held ? .44 : 0,energy=Math.max(impact,sustain);
  const flicker=held?1+.07*Math.sin(now*.022+lane*1.7):1;
  const w=Math.min(113,Math.max(35,g.w*.98))*(.80+.20*energy)*(over?1.17:1),h=w*(.92+.38*impact)*flicker;
  ctx.globalAlpha=Math.min(.98,Math.max(impact*.98,held ? .64 : 0));
  // Fire rises from the target, not from the moving note.
  ctx.drawImage(flameSprite(lane,over),g.x-w/2,g.y-h*.91,w,h);
  if(remaining>0){
    ctx.globalAlpha=impact;ctx.fillStyle=over?'#baf5ff':'#fff4ac';
    const count=lightMode?5:over?13:9;
    for(let j=0;j<count;j++){
      const a=(j/(count-1)-.5)*1.95,rad=8+age*(37+(j%3)*7);
      const x=g.x+Math.sin(a)*rad,y=g.y-Math.cos(a)*rad;
      const size=1.5+impact*2;
      ctx.fillRect(x-size/2,y-size/2,size,size*1.7);
    }
  }
  if(over&&remaining>0&&!lightMode){ctx.globalAlpha=impact*.7;ctx.strokeStyle='#a1eeff';ctx.lineWidth=2;ctx.beginPath();ctx.ellipse(g.x,g.y,g.w*.48+age*24,g.w*.13+age*8,0,0,2*Math.PI);ctx.stroke();}
  ctx.globalAlpha=1;
}
// Draw the held ribbon directly from the receptor to its true, time-aligned endpoint.
function drawWhammyRibbon(a,b,aw,bw,hue,level,now,lane){
  const distance=a.y-b.y,segments=Math.max(8,Math.min(32,Math.ceil(distance/10)));
  const left=[],right=[],mid=[];
  const widthBoost=1+.65*level;
  for(let j=0;j<=segments;j++){
    const u=j/segments,baseX=a.x+(b.x-a.x)*u,y=a.y+(b.y-a.y)*u;
    const x=baseX+GuitarEffects.waveOffset(a.w,level,u,distance,now/1000,lane);
    const width=(aw+(bw-aw)*u)*widthBoost;
    left.push([x-width,y]);right.push([x+width,y]);mid.push([x,y]);
  }
  ctx.shadowColor=hue;ctx.shadowBlur=lightMode?0:12+6*level;
  poly(left.concat(right.reverse()),hue+'ee');ctx.shadowBlur=0;
  ctx.strokeStyle='#fffffff0';ctx.lineWidth=Math.max(2,aw*.82);
  ctx.lineJoin='round';ctx.beginPath();
  mid.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.stroke();
}
// Layered, original arcade receptors: each cached sprite has a dark glass
// center, gunmetal bevel and a clearly colored rim. No button text on the track.
const receptorSprites=Array.from({length:5},()=>[]);
function receptorSprite(lane,stateIndex,over=false){
  const index=stateIndex+(over?3:0);if(receptorSprites[lane][index])return receptorSprites[lane][index];
  const sprite=document.createElement('canvas');sprite.width=192;sprite.height=88;
  const c=sprite.getContext('2d'),hue=over?BOOST_COLOR:colors[lane],lit=stateIndex!==0,pressed=stateIndex===2;
  function oval(x,y,rx,ry,fill,stroke,line=1){c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);if(fill){c.fillStyle=fill;c.fill();}if(stroke){c.strokeStyle=stroke;c.lineWidth=line;c.stroke();}}
  function gradient(stops,y1=8,y2=78){const g=c.createLinearGradient(0,y1,0,y2);for(const [at,color] of stops)g.addColorStop(at,color);return g;}
  const metal=gradient([[0,'#e2e5f0'],[.19,'#747e8b'],[.49,'#242834'],[.74,'#090d16'],[1,'#8293a7']]);
  const ring=gradient([[0,'#fffef2'],[.16,hue],[.55,hue],[.75,hue+'c4'],[1,'#151c29']]);
  const well=lit?gradient([[0,'#fafcf9'],[.18,hue],[.64,hue+'cd'],[1,'#120e1c']]):over?gradient([[0,'#174b88'],[.48,'#0c3c70'],[1,'#091a33']]):gradient([[0,'#0b1020'],[.48,'#23283f'],[1,'#0b0d17']]);
  // The outside stays centered on the hit line even while the inset is pressed.
  oval(96,47,92,35,'#080a12c7');
  oval(96,42,89,34,metal,'#111520',2.2);
  oval(96,41,84,29,'#101625');
  oval(96,40,81,26,ring);
  oval(96,40,73,20,'#090c16');
  const cy=pressed?44:39,ry=pressed?13:16;
  oval(96,cy,69,ry,well,lit?'#ffffffb0':hue+'80',1.5);
  // Tinted inner reflections and subtle glass highlights, with no glyphs.
  oval(96,cy-ry*.45,47,4.7,lit?'#ffffffc0':'#ffffff25');
  c.strokeStyle=lit?'#ffffffec':hue+'d0';c.lineWidth=2.8;c.lineCap='round';c.beginPath();c.ellipse(96,40,79,25,0,Math.PI*1.13,Math.PI*1.86);c.stroke();
  c.strokeStyle=lit?hue:'#b0b8cf80';c.lineWidth=1.7;c.beginPath();c.ellipse(96,44,86,29,0,Math.PI*.18,Math.PI*.82);c.stroke();
  receptorSprites[lane][index]=sprite;return sprite;
}
function paintReceptor(g,lane,pressed,lit,over=false){
  const w=g.w*RECEPTOR_FILL,h=Math.min(37,Math.max(25,w*.37));
  ctx.drawImage(receptorSprite(lane,pressed?2:lit?1:0,over),g.x-w/2,g.y-h*.49,w,h);
}
const menuNotes=Array.from({length:8},(_,i)=>({t:0,lane:(i*7)%5,duration:i%5===0?.70:0,end:0,done:false}));
function draw(now,t){
  ctx.clearRect(0,0,cw,ch);const center=cw/2,top=ch*.18,bottom=ch*.91,roadWidth=roadSize()*cw,topWidth=roadTopSize()*cw,over=boostActive(t);
  drawBase(over);
  const speed=motionTravel(),gameTime=alignedTime(t);
  const playing=state==='playing'||state==='paused',native=useNativeMotion();
  const demo=state==='menu'||busy;
  if(demo){const cycle=speed+.25;for(let i=0;i<menuNotes.length;i++){const n=menuNotes[i];n.t=((i*cycle/menuNotes.length-(now/1000)%cycle)+cycle)%cycle;}}
  const notes=demo?menuNotes:chart,noteTime=playing?gameTime:state==='result'?pausedAt:0;
  const from=demo?0:lowerBound(chart,noteTime-difficulties[difficulty].window-.06),to=demo?notes.length:lowerBound(chart,noteTime+speed+.001);
  function drawTail(n){
    if(demo&&inputMethod==='touch')return;
    if(!n.duration||n.broken||n.completed||(n.done&&!n.holding))return;
    const endAt=n.end>n.t?n.end:n.t+n.duration,head=n.holding?0:n.t-noteTime,tail=endAt-noteTime;
    if(head>speed||tail<0||tail<=head)return;
    const a=roadGeom(notePosition(n.holding?0:head,speed),n.lane),b=roadGeom(notePosition(Math.min(speed,tail),speed),n.lane);
    if(a.y-b.y<2)return;const aw=Math.max(1.5,roadGeom(1,2).w*.075),bw=aw*.70;
    const hue=over?BOOST_COLOR:colors[n.lane],whammy=n.holding&&state==='playing'&&isHeld(n.lane)?whammyLevel():0;
    if(whammy>.015){drawWhammyRibbon(a,b,aw,bw,hue,whammy,now,n.lane);return;}
    ctx.shadowColor=hue;ctx.shadowBlur=lightMode?0:n.holding?12:6;
    poly([[a.x-aw,a.y],[b.x-bw,b.y],[b.x+bw,b.y],[a.x+aw,a.y]],hue+(n.holding?'ee':'b8'));
    ctx.shadowBlur=0;poly([[a.x-aw*.30,a.y],[b.x-bw*.30,b.y],[b.x+bw*.30,b.y],[a.x+aw*.30,a.y]],'#ffffffe0');ctx.fillStyle=hue;ctx.beginPath();ctx.ellipse(b.x,b.y,bw,Math.max(1,bw*.32),0,0,Math.PI*2);ctx.fill();
  }
  ctx.save();ctx.beginPath();ctx.rect(0,top,cw,bottom-top);ctx.clip();
  if(!native)for(let i=to-1;i>=from;i--){const n=notes[i];if(!n.holding)drawTail(n);}
  holdingLanes.fill(false);for(const n of activeHolds){drawTail(n);holdingLanes[n.lane]=true;}
  ctx.restore();
  for(let i=0;i<5;i++){const g=roadGeom(1,i),flash=hitFlashes[i]>now,pressed=isHeld(i)||pressFlashes[i]>now,lit=pressed||flash||holdingLanes[i],w=g.w*RECEPTOR_FILL;
    if((lit||over)&&!lightMode){const hue=over?BOOST_COLOR:colors[i],glow=ctx.createRadialGradient(g.x,g.y,2,g.x,g.y,Math.max(20,w*.83));glow.addColorStop(0,hue+(lit?'a0':'35'));glow.addColorStop(1,hue+'00');ctx.fillStyle=glow;ctx.fillRect(g.x-w,g.y-w,w*2,w*2);}
    paintReceptor(g,i,pressed,lit,over);
    if(state==='playing')paintFlame(g,i,now,holdingLanes[i]&&isHeld(i),over);
  }
  if(!native){ctx.save();ctx.beginPath();ctx.rect(0,top,cw,ch*.98-top);ctx.clip();}
  if(!native&&!demo){for(let i=from;i+1<to;i++){const a=notes[i],b=notes[i+1];if(!a.chord||!b.chord||a.done||b.done||a.t!==b.t)continue;const p=notePosition(a.t-noteTime,speed),g1=roadGeom(p,a.lane),g2=roadGeom(p,b.lane);ctx.strokeStyle=over?'#a9eeffdc':'#fffbd0bc';ctx.lineWidth=2+3*p;ctx.beginPath();ctx.moveTo(g1.x,g1.y);ctx.lineTo(g2.x,g2.y);ctx.stroke();i++;}}
  if(!native)for(let i=to-1;i>=from;i--){const n=notes[i];if(n.done)continue;const delta=n.t-noteTime;if(delta>speed||delta< -difficulties[difficulty].window-.03)continue;const p=notePosition(delta,speed);const g=noteVisualGeom(p,n.lane),w=g.w,h=g.h;
    ctx.shadowColor=over?BOOST_COLOR:colors[n.lane];ctx.shadowBlur=0;ctx.fillStyle=over?BOOST_COLOR:colors[n.lane];ctx.beginPath();ctx.ellipse(g.x,g.y,w/2,h/2,0,0,Math.PI*2);ctx.fill();ctx.shadowBlur=0;ctx.strokeStyle='#0e0c18';ctx.lineWidth=2;ctx.stroke();ctx.fillStyle='#fff9';ctx.beginPath();ctx.ellipse(g.x,g.y-h*.10,w*.27,h*.15,0,0,Math.PI*2);ctx.fill();
  }
  if(!native)ctx.restore();
  if(state==='playing'&&t<0){ctx.font='900 '+Math.min(58,cw*.12)+'px sans-serif';ctx.textAlign='center';ctx.fillStyle='#fff';ctx.shadowColor='#000';ctx.shadowBlur=lightMode?0:8;ctx.fillText(String(Math.max(1,Math.ceil(-t))),center,ch*.48);ctx.shadowBlur=0;}
}
function paintNative(now,t){
  const signature=[cw,ch,dpr,staticDirty,boostActive(t),t<0?Math.ceil(-t):0,activeHolds.size,lightMode,...hitFlashes.map(x=>x>now),...pressFlashes.map(x=>x>now),...colors.map((_,i)=>isHeld(i))].join('|');
  const effectsActive=activeHolds.size>0||hitFlashes.some(x=>x>now);
  // Notes keep moving on the compositor; redraw only localized hit/hold visuals at frame rate.
  if(signature!==lastNativePaint||(effectsActive&&now-lastEffectsPaint>=14)){
    lastNativePaint=signature;lastEffectsPaint=now;draw(now,t);
  }
}
function motionTick(now){
  if(!useNativeMotion()||now-lastMotionTick<10)return;
  lastMotionTick=now;pollGamepad(now);if(!useNativeMotion())return;
  const t=clock(now),aligned=alignedTime(t);advanceHolds(aligned);expireMissedNotes(aligned);
  if(t>=activeTrack.duration+.25&&aligned>=activeTrack.duration+.12){finish();return;}
  // Keep scheduling/input independent. Paint effects only in requestAnimationFrame,
  // never a second time from the timer just before a display refresh.
  syncMotion(now,t);
}
setInterval(()=>motionTick(performance.now()),16);
function frame(now){
  if(GuitarDuo.active()){GuitarDuo.frame(now);requestAnimationFrame(frame);return;}
  if(splashOpen){requestAnimationFrame(frame);return;}
  if(useNativeMotion())motionTick(now);else pollGamepad(now);let t=state==='result'?pausedAt:0;
  if(state==='playing'||state==='paused'){
    t=clock(now);elapsed=Math.max(0,t);
    if(state==='playing'&&!useNativeMotion()){const aligned=alignedTime(t);advanceHolds(aligned);expireMissedNotes(aligned);if(t>=activeTrack.duration+.25&&aligned>=activeTrack.duration+.12)finish();}
    updateBoost(t);
    const progress=Math.round(Math.min(100,Math.max(0,t/activeTrack.duration*100))*4)/4;
    if(progress!==lastProgress){$('progress').style.width=progress+'%';lastProgress=progress;}
    const timeText=fmt(t)+' / '+fmt(activeTrack.duration);if($('time').textContent!==timeText)$('time').textContent=timeText;
  }
  updateWhammy();
  if(judgeVisible&&now-lastJudge>480){$('judge').style.opacity=0;judgeVisible=false;}
  const pads=$('pads').children;for(let i=0;i<5;i++){const pressed=isHeld(i)||pressFlashes[i]>now,lit=pressed||hitFlashes[i]>now;if(lit!==padVisual[i]){pads[i].classList.toggle('lit',lit);padVisual[i]=lit;}if(pressed!==pressVisual[i]){pads[i].classList.toggle('pressed',pressed);pressVisual[i]=pressed;}}
  if(!fpsEpoch)fpsEpoch=now;frameCount++;
  if(now-fpsEpoch>=1000){const fps=Math.round(frameCount*1000/(now-fpsEpoch));$('fpsReadout').textContent=fps+' FPS';frameCount=0;fpsEpoch=now;
    if(lightMode&&state==='playing'&&fps<46){if(++slowWindows>=2&&renderScale>.57){renderScale=Math.max(.55,renderScale*.82);slowWindows=0;resize();}}else slowWindows=0;
  }
  if(useNativeMotion())paintNative(now,t);else draw(now,t);
  requestAnimationFrame(frame);
}
function showTitleScreen(){
  if(state==='playing'||state==='paused'||busy)return;
  songConfirmed=false;menu();splashOpen=true;clearKeyboard();clearTouchInputs();padHeld.clear();
  if($('controlSetup').open)$('controlSetup').close();
  $('gameApp').hidden=true;$('titleScreen').hidden=false;document.body.classList.add('title-open');
  window.scrollTo(0,0);$('titleStart').focus({preventScroll:true});
}
function enterGame(){
  if(!splashOpen)return;
  splashOpen=false;$('titleScreen').hidden=true;$('gameApp').hidden=false;document.body.classList.remove('title-open');
  window.scrollTo(0,0);resize();resetMotion();fpsEpoch=0;frameCount=0;openControlSetup();
}
$('titleStart').onclick=enterGame;$('returnTitle').onclick=showTitleScreen;
buildPads();renderMap();setQuality(chosenLightMode,false);setTrackTheme(trackTheme,false);menu();updateInputUI();restoreSongs();requestAnimationFrame(frame);
