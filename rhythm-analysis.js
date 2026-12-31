/* Local, deterministic audio onset and sustain analysis. No network requests. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.RhythmAnalysis=api;})(typeof self!=='undefined'?self:this,function(){
'use strict';
const RATE=12000,N=1024,H=120,HOP=H/RATE,MAX_SUSTAIN=12, MIN_SUSTAIN=.30;
function toMono(buffer){
  const sourceRate=buffer.sampleRate,length=Math.floor(buffer.length*RATE/sourceRate),out=new Float32Array(length),channels=[];
  for(let c=0;c<Math.min(buffer.numberOfChannels||1,2);c++)channels.push(buffer.getChannelData(c));
  const scale=sourceRate/RATE;
  for(let i=0;i<length;i++){
    const start=Math.floor(i*scale),end=Math.min(buffer.length,Math.max(start+1,Math.floor((i+1)*scale)));let sum=0;
    for(let k=start;k<end;k++)for(let c=0;c<channels.length;c++)sum+=channels[c][k];
    out[i]=sum/((end-start)*channels.length);
  }
  return out;
}
function fftSetup(){
  const rev=new Uint16Array(N),win=new Float32Array(N),wr=new Float64Array(N/2),wi=new Float64Array(N/2);
  for(let i=0;i<N;i++){let x=i,r=0;for(let k=0;k<10;k++){r=(r<<1)|(x&1);x>>=1}rev[i]=r;win[i]=.5-.5*Math.cos(2*Math.PI*i/(N-1));}
  for(let i=0;i<N/2;i++){wr[i]=Math.cos(2*Math.PI*i/N);wi[i]=-Math.sin(2*Math.PI*i/N);}
  return {rev,win,wr,wi};
}
function spectrum(samples,center,r,i,pre){
  for(let j=0;j<N;j++){const k=center+j-N/2;r[pre.rev[j]]=(samples[k]||0)*pre.win[j];i[pre.rev[j]]=0;}
  for(let size=2;size<=N;size*=2){const half=size/2,step=N/size;for(let k=0;k<N;k+=size)for(let j=0;j<half;j++){const p=k+j,q=p+half,w=j*step,tr=r[q]*pre.wr[w]-i[q]*pre.wi[w],ti=r[q]*pre.wi[w]+i[q]*pre.wr[w];r[q]=r[p]-tr;i[q]=i[p]-ti;r[p]+=tr;i[p]+=ti;}}
}
function median(values){if(!values.length)return 0;const v=Array.from(values).sort((a,b)=>a-b);return v[(v.length-1)>>1];}
function pitchDistance(a,b){return Math.abs(a-b);}
function estimateTempo(flux,peaks,onsets=[],minBpm=50,maxBpm=200){
  if(Math.max(peaks.length,onsets.length)<7||flux.length<100)return {bpm:null,beat:null,phase:0,confidence:0};
  const minLag=Math.round(60/maxBpm/HOP),maxLag=Math.round(60/minBpm/HOP),scores=new Float32Array(maxLag+2);
  const mean=flux.reduce((a,b)=>a+b,0)/flux.length,x=new Float32Array(flux.length);
  let base=0;for(let i=0;i<x.length;i++){x[i]=Math.max(0,flux[i]-mean*.70);base+=x[i]*x[i];}
  if(base<1e-12)return {bpm:null,beat:null,phase:0,confidence:0};
  for(let lag=minLag-1;lag<=maxLag+1;lag++){let sum=0;for(let i=lag;i<x.length;i++)sum+=x[i]*x[i-lag];scores[lag]=sum/base;}
  let bestLag=0,best=-1;
  for(let lag=minLag;lag<=maxLag;lag++){
    if(scores[lag]<scores[lag-1]||scores[lag]<scores[lag+1])continue;
    const prior=.96+.08*Math.exp(-.5*((lag*HOP-.52)/.20)**2);
    const score=scores[lag]*prior;if(score>best){best=score;bestLag=lag;}
  }
  if(!bestLag||best<.12)return {bpm:null,beat:null,phase:0,confidence:Math.max(0,best)};
  const left=scores[bestLag-1],mid=scores[bestLag],right=scores[bestLag+1],den=left-2*mid+right;
  const sub=den?Math.max(-.5,Math.min(.5,.5*(left-right)/den)):0;
  const beat=(bestLag+sub)*HOP,step=beat/2,phaseCount=Math.max(16,Math.ceil(step/.004));
  const pulse=onsets.length>=6?onsets.map(o=>({t:o.t,strength:Math.max(.2,o.strength)})):peaks;
  let bestPhase=0,bestFit=-1,total=0;
  // Limit phase fitting to a representative set (long songs remain inexpensive).
  const stride=Math.max(1,Math.floor(pulse.length/3000));
  for(let i=0;i<pulse.length;i+=stride)total+=Math.sqrt(pulse[i].strength);
  for(let j=0;j<phaseCount;j++){const phase=j*step/phaseCount;let fit=0;
    for(let i=0;i<pulse.length;i+=stride){const p=pulse[i],diff=Math.abs(p.t-phase-Math.round((p.t-phase)/step)*step);fit+=Math.sqrt(p.strength)*Math.exp(-.5*(diff/.033)**2);}
    if(fit>bestFit){bestFit=fit;bestPhase=phase;}
  }
  return {bpm:Math.round(60/beat),beat,phase:bestPhase,confidence:Math.min(1,best*1.3)*(bestFit/(total||1))};
}
// For visual scroll only: autocorrelation may pick a multiple of a beat
// when the faster pulse falls between analysis frames. Compare recurring
// onset pairs at the candidate interval and at integer subdivisions, rather
// than doubling a BPM simply because it is low.
function scrollTempo(tempo,flux,peaks,onsets){
  let base=tempo;
  if(!base.bpm||base.confidence<.12){
    const slow=estimateTempo(flux,peaks,onsets,50,65);
    if(slow.bpm&&slow.confidence>=.12&&slow.confidence>base.confidence)base=slow;
  }
  if(!base.bpm||!base.beat||base.confidence<.12)return {scrollBpm:null,scrollConfidence:0};
  const pulses=onsets.length>=8?onsets:peaks;
  if(pulses.length<8)return {scrollBpm:base.bpm,scrollConfidence:base.confidence};
  const stride=Math.max(1,Math.ceil(pulses.length/3500)),end=pulses[pulses.length-1].t;
  const weight=o=>Math.min(7,Math.max(.05,o.strength||0));
  function recurrence(period){
    const tolerance=Math.min(.045,Math.max(.022,period*.085));let possible=0,matched=0,cursor=0;
    for(let i=0;i<pulses.length;i+=stride){
      const pulse=pulses[i],target=pulse.t+period;
      if(target+tolerance>end)break;
      while(cursor<pulses.length&&pulses[cursor].t<target-tolerance)cursor++;
      const w=weight(pulse);possible+=w;let best=0;
      for(let j=cursor;j<pulses.length&&pulses[j].t<=target+tolerance;j++){
        const match=pulses[j],error=Math.abs(match.t-target);
        best=Math.max(best,Math.min(w,weight(match))*(1-.35*error/tolerance));
      }
      matched+=best;
    }
    return possible?matched/possible:0;
  }
  const original=recurrence(base.beat);let bpm=base.bpm;
  for(const multiplier of [3,2]){
    if(base.bpm*multiplier>200)continue;
    const fast=recurrence(base.beat/multiplier);
    if(fast>=.72&&fast>=original*.86){bpm=Math.round(60/(base.beat/multiplier));break;}
  }
  return {scrollBpm:bpm,scrollConfidence:base.confidence};
}
// Analyze the sung lead first and the pitched accompaniment in its gaps.
// Source attribution is acoustic inference, not transcription or isolated stems.
const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
function toAnalysisAudio(buffer){
  const sourceRate=buffer.sampleRate,length=Math.floor(buffer.length*RATE/sourceRate);
  const left=buffer.getChannelData(0),right=buffer.numberOfChannels>1?buffer.getChannelData(1):null;
  const samples=new Float32Array(length),side=right?new Float32Array(length):null,scale=sourceRate/RATE;
  for(let i=0;i<length;i++){
    const start=Math.floor(i*scale),end=Math.min(buffer.length,Math.max(start+1,Math.floor((i+1)*scale)));let l=0,r=0;
    for(let k=start;k<end;k++){l+=left[k];if(right)r+=right[k];}
    const count=Math.max(1,end-start);l/=count;r=right?r/count:l;
    samples[i]=(l+r)*.5;if(side)side[i]=(l-r)*.5;
  }
  return {samples,side};
}
function rhythmicOnsets(flux){
  const n=flux.length,prefix=new Float64Array(n+1),novelty=new Float32Array(n);
  for(let f=0;f<n;f++)prefix[f+1]=prefix[f]+flux[f];
  for(let f=0;f<n;f++){
    const a=Math.max(0,f-25),b=Math.min(n,f+26),base=(prefix[b]-prefix[a])/Math.max(1,b-a);
    novelty[f]=Math.min(7,Math.max(0,flux[f]-base*.88)/Math.max(.0007,base));
  }
  const onsets=[];
  for(let f=2;f<n-2;f++){
    const x=novelty[f];
    if(x<.70||flux[f]<.0015||x<novelty[f-1]||x<=novelty[f+1]||x<novelty[f-2]||x<novelty[f+2])continue;
    const den=novelty[f-1]-2*x+novelty[f+1],sub=den?clamp(.5*(novelty[f-1]-novelty[f+1])/den,-.5,.5):0;
    const onset={f,t:Math.max(.025,(f+sub)*HOP),strength:x};
    const last=onsets[onsets.length-1];
    if(last&&onset.t-last.t<.065){if(onset.strength>last.strength)onsets[onsets.length-1]=onset;}
    else onsets.push(onset);
  }
  return {novelty,onsets};
}
// A 5 ms, full-signal envelope localizes attacks that the centered
// 85 ms spectral window can see prematurely. Keep a second, fast high-band
// envelope so separate strums and consonants are visible even over bass.
function shortAttacks(samples,side){
  const step=RATE/200,dt=step/RATE,n=Math.ceil(samples.length/step);
  const energy=new Float32Array(n),bright=new Float32Array(n);
  let prev=0,prevSide=0;
  for(let f=0;f<n;f++){
    let e=0,b=0;
    const end=Math.min(samples.length,(f+1)*step);
    for(let i=f*step;i<end;i++){
      const x=samples[i],y=side?side[i]:0,dx=x-prev,dy=y-prevSide;
      e+=x*x+y*y;b+=dx*dx+dy*dy;prev=x;prevSide=y;
    }
    energy[f]=Math.sqrt(e/step);bright[f]=Math.sqrt(b/step);
  }
  const out=[];
  for(let f=3;f<n-4;f++){
    const pre=avg(energy,f-4,f),post=avg(energy,f,f+4);
    const bpre=avg(bright,f-4,f),bpost=avg(bright,f,f+4);
    const r=(post-pre)/Math.max(post,pre,.0009);
    const high=(bpost-bpre)/Math.max(bpost,bpre,.00055);
    if(post<.0012||r<.21&&high<.35)continue;
    // Compare consecutive frames rather than the strongest point of a
    // broad rise. Prefer the actual rise on the left of a strong peak.
    const score=Math.max(0,r)*.72+Math.max(0,high)*.28;
    if(score<.225)continue;
    const t=(f+2)*dt;
    const old=out[out.length-1];
    if(old&&t-old.t<.036){if(score>old.strength+.08)out[out.length-1]={t,strength:score,f};}
    else out.push({t,strength:score,f});
  }
  return out;
}
function nearbyOnset(onsets,t,radius){
  let lo=0,hi=onsets.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(onsets[mid].t<t-radius)lo=mid+1;else hi=mid;}
  let best=null,score=-Infinity;
  for(let i=lo;i<onsets.length&&onsets[i].t<=t+radius;i++){
    const o=onsets[i],v=Math.min(4,o.strength)-Math.abs(t-o.t)*28;
    if(v>score){score=v;best=o;}
  }
  return best;
}
// Re-align detected articulations to the nearest supported attack rather than
// quantizing all sung phrases to an artificial fixed grid.
function refineRhythm(events,onsets,voice,guitar){
  for(const e of events){
    const vocal=e.source==='vocal',track=vocal?voice:guitar,radius=vocal?.047:.075;
    const transient=nearbyOnset(onsets,e.t,radius);
    if(!transient)continue;
    e.accent=clamp(transient.strength/3.25,0,1);
    if(e.reason==='pitch'&&!e.energyAttack)continue;
    const f=transient.f,pre=avg(track.energy,f-5,f-1),post=avg(track.energy,f+1,f+5);
    // A nearby drum must not drag a vocal syllable away from its own attack.
    if(post<pre*1.12&&transient.strength<2.4)continue;
    const correction=clamp(transient.t-e.t,-radius,radius);
    e.t=Math.max(.025,e.t+correction*(vocal?.65:.85));e.frame=Math.max(0,Math.round(e.t/HOP));
  }
}
// Seek a real acoustic attack close to the pitch candidate, with evidence
// of the lead arriving. Do not snap a lyric to an unrelated drum hit.
function refineAttackTiming(events,fast,voice,guitar){
  for(const e of events){
    const vocal=e.source==='vocal',track=vocal?voice:guitar;
    const r=vocal?.046:.058,origin=e.t;
    let best=null,bestScore=-Infinity,lo=0,hi=fast.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(fast[mid].t<origin-r)lo=mid+1;else hi=mid;}
    for(let i=lo;i<fast.length&&fast[i].t<=origin+r;i++){
      const o=fast[i];
      const f=Math.round(o.t/HOP);
      const before=avg(track.energy,f-5,f-2),after=avg(track.energy,f+1,f+5);
      const leadRise=(after-before)/Math.max(after,before,.000065);
      const pitchBefore=stablePitch(track.pitch,Math.max(0,f-6),4,3);
      const pitchAfter=stablePitch(track.pitch,Math.max(0,f+2),6,4);
      const pitchConfirm=pitchAfter>=0&&Math.abs(pitchAfter-e.pitch)<1.8;
      const pitchStep=pitchBefore<0||Math.abs(pitchBefore-e.pitch)>1.35;
      if(!pitchConfirm||leadRise<.12&&!pitchStep&&!e.energyAttack)continue;
      const score=o.strength*.60+Math.max(0,leadRise)*.30+(pitchStep?.15:0)-Math.abs(o.t-origin)*3.2;
      if(score>bestScore){bestScore=score;best=o;}
    }
    if(best&&bestScore>.25){
      // For gentle vocal attacks, don't erase expressive timing. For sharp
      // picked notes the short-window edge is the better timestamp.
      e.t=Math.max(.025,origin+(best.t-origin)*(vocal?.72:.92));e.frame=Math.round(e.t/HOP);
    }
  }
}
// Restore fast guitar articulations missed by the note-stability pass only
// if the rhythmic transient has evidence of a fresh pitched attack.
function extraGuitarAttacks(events,onsets,track,pitch,mask,floors){
  const result=[],known=events.slice().sort((a,b)=>a.t-b.t);let cursor=0;
  for(const o of onsets){
    while(cursor<known.length&&known[cursor].t<o.t-.095)cursor++;
    if(o.strength<1.30||known[cursor]&&Math.abs(known[cursor].t-o.t)<.095||avg(mask,o.f-3,o.f+7)>.45)continue;
    const f=o.f,floor=floors[f],p=stablePitch(pitch,Math.max(0,f+1),6,4);
    if(p<0)continue;
    const pre=avg(track.energy,f-6,f-1),post=avg(track.energy,f+1,f+6),last=stablePitch(pitch,Math.max(0,f-8),5,3);
    const newPitch=last>=0&&Math.abs(p-last)>2;
    if(post<floor*1.2||post<Math.max(floor*1.2,pre*(newPitch?1.13:1.50))||track.quality[Math.min(track.quality.length-1,f+3)]<.27)continue;
    result.push({t:o.t,frame:f,pitch:p,source:'instrument',strength:1.05+.38*Math.min(4,o.strength),duration:0,brightness:440*2**((p-69)/12),quality:track.quality[f],reason:'reattack',energyAttack:true,prominence:clamp((post-pre)/Math.max(post,floor),0,1),vowelChange:false,speechShape:0,silenceFrames:0,accent:clamp(o.strength/3.25,0,1)});
  }
  return result;
}
function recoverLeadAttacks(events,fast,voice,guitar,vp,gp,mask,floors){
  const result=[],known=events.slice().sort((a,b)=>a.t-b.t);
  for(const o of fast){
    if(o.strength<.48||nearbyOnset(known,o.t,.095)||nearbyOnset(result,o.t,.095))continue;
    const f=Math.round(o.t/HOP),vocal=avg(mask,f+1,f+8)>.56;
    const track=vocal?voice:guitar,pitches=vocal?vp:gp,floor=floors[f]||.000065;
    const p=stablePitch(pitches,f+1,7,5),previous=stablePitch(pitches,Math.max(0,f-9),6,4);
    if(p<0||avg(track.quality,f+1,f+7)<.38)continue;
    const before=avg(track.energy,f-7,f-2),after=avg(track.energy,f+2,f+8),early=avg(track.energy,f,f+3);
    const rise=(after-before)/Math.max(after,floor),shape=Math.abs(avg(track.shape,f+2,f+7)-avg(track.shape,f-7,f-2));
    const changed=previous<0||Math.abs(p-previous)>1.55;
    // Real attacks only: no extra note from a drum hit underneath a held lead.
    if(after<floor*1.7||after<early*.70||rise<(changed?.26:.44))continue;
    if(vocal&&!changed&&shape<.54)continue;
    result.push({t:o.t,frame:f,pitch:p,source:vocal?'vocal':'instrument',strength:1.1+rise,duration:0,brightness:440*2**((p-69)/12),quality:track.quality[f],reason:'reattack',energyAttack:true,prominence:clamp(rise,0,1),vowelChange:vocal&&shape>.54,speechShape:shape,silenceFrames:0,accent:clamp(o.strength,0,1)});
  }
  return result;
}
function makeTrack(n){
  const pitch=new Float32Array(n);pitch.fill(-1);
  return {pitch,energy:new Float32Array(n),quality:new Float32Array(n),body:new Float32Array(n),
    shape:new Float32Array(n),center:new Float32Array(n),harmonics:new Float32Array(n),second:new Float32Array(n).fill(-1),secondEnergy:new Float32Array(n)};
}
function samplePeak(mag,bin){
  const k=Math.round(bin);if(k<2||k>=mag.length-1)return 0;
  // Permit a little FFT-bin quantization without searching a wide unrelated band.
  return Math.max(mag[k],mag[k-1]*.89,mag[k+1]*.89);
}
function quadraticBin(mag,k){
  const a=Math.log(mag[k-1]+1e-10),b=Math.log(mag[k]+1e-10),c=Math.log(mag[k+1]+1e-10),d=a-2*b+c;
  return k+(d?clamp(.5*(a-c)/d,-.5,.5):0);
}
function harmonicCandidate(k,mag,centerMag,total,background){
  const bin=quadraticBin(mag,k),hz=bin*RATE/N,midi=69+12*Math.log2(hz/440);
  let sum=0,central=0,higher=0,upperCentral=0,partials=0,hsq=0,lower=0,upper=0;
  const weights=[1,.72,.51,.39,.30,.23];
  const base=mag[k],cbase=centerMag[k];
  let cLower=cbase,cUpper=0;
  for(let h=1;h<=6;h++){
    const a=h===1?base:samplePeak(mag,bin*h),c=h===1?cbase:samplePeak(centerMag,bin*h),w=weights[h-1];
    sum+=a*w;central+=c*w;hsq+=a*a;
    if(h>1&&a>=base*.09&&a>=total*.044)partials++;
    if(h>1){higher+=a*w;upperCentral+=c*w;}
    if(h<=2)lower+=a;else upper+=a;
    if(h===2)cLower+=c;else if(h>=3)cUpper+=c;
  }
  const ratio=clamp(central/Math.max(sum,1e-10),0,1);
  const harmonicity=clamp(Math.sqrt(hsq)/Math.max(total,1e-10),0,1);
  const formant=upperCentral/Math.max(central,1e-9);
  // High harmonics, center information and voice register bias the vocal track.
  // A low bass fundamental cannot dominate simply because it is loud.
  const register=hz<112?.45+.55*clamp((hz-80)/32,0,1):hz>700?clamp(1-(hz-700)/450,.18,1):1;
  const guitarRegister=hz<175?.48+.52*clamp((hz-80)/95,0,1):hz>1350?.80:1;
  const harmonicSupport=.55+.45*Math.min(1,partials/3);
  const voiceScore=central*register*harmonicSupport*(.65+.60*formant)*(.60+.40*ratio);
  const guitarScore=sum*guitarRegister*(.84+.16*Math.min(1,partials/3));
  const attack=clamp((base-(background[k]||0))/Math.max(base,.000045),0,1);
  return {midi,hz,base,sum,central,ratio,harmonicity,formant,partials,attack,
    voiceScore,guitarScore,voiceShape:Math.log((cUpper+1e-7)/(cLower+1e-7)),guitarShape:Math.log((upper+1e-7)/(lower+1e-7))};
}
function chooseLead(candidates,kind,previous){
  let best=null,score=0;
  const voice=kind==='voice',key=voice?'voiceScore':'guitarScore';
  for(const c of candidates){
    if(voice&&(c.hz<82||c.hz>1000||c.partials<1))continue;
    let value=c[key]*(1+(voice?0:.24)*c.attack);
    // Continuity is a small tie-breaker, not a rule that blocks an actual new pitch.
    if(previous>=0){const difference=Math.abs(c.midi-previous);value*=1+.18*Math.exp(-difference*difference/3.5);}
    // Avoid selecting a loud overtone when its fundamental has strong harmonic support.
    for(const low of candidates){
      if(low===c||low.hz>=c.hz||low[key]<c[key]*.58||low.partials<2)continue;
      const ratio=c.hz/low.hz,rounded=Math.round(ratio);
      if(rounded>=2&&rounded<=4&&Math.abs(ratio-rounded)<.038*rounded){
        // A fresh fundamental above a weak, already-sounding bass is
        // not automatically that bass's overtone.
        if(!voice&&(c.base>low.base*2.0||c.base>low.base*1.45&&c.attack>low.attack+.22))continue;
        value*=.71;break;
      }
    }
    if(value>score){score=value;best=c;}
  }
  return best;
}
function writeTrack(track,f,c,voice){
  if(!c)return;
  track.pitch[f]=c.midi;track.energy[f]=voice?c.central:c.sum;
  track.quality[f]=c.harmonicity;track.center[f]=c.ratio;
  track.body[f]=c.formant;track.harmonics[f]=c.partials;track.shape[f]=voice?c.voiceShape:c.guitarShape;
}
function frameFloors(rms,globalPeak){
  const size=200,count=Math.ceil(rms.length/size),levels=new Float32Array(count);
  for(let i=0;i<count;i++){
    let e=0;for(let j=i*size;j<Math.min(rms.length,(i+1)*size);j++)e=Math.max(e,rms[j]);
    levels[i]=e;
  }
  const out=new Float32Array(rms.length);let maxLevel=1e-8;for(const level of levels)maxLevel=Math.max(maxLevel,level);
  for(let f=0;f<rms.length;f++){
    const i=Math.floor(f/size),u=f/size-i;
    const a=levels[i],b=levels[Math.min(count-1,i+1)]||a;
    const relative=(a*(1-u)+b*u)/maxLevel;
    out[f]=Math.max(.000065,globalPeak*.018*clamp(Math.sqrt(relative),.16,1));
  }
  return out;
}
function smoothPitch(track,quiet){
  const result=new Float32Array(track.pitch.length).fill(-1);
  for(let i=0;i<result.length;i++){
    let n=0;const values=[];
    for(let j=Math.max(0,i-2);j<=Math.min(result.length-1,i+2);j++){
      if(track.pitch[j]>=0&&track.energy[j]>=quiet[j]&&track.quality[j]>.22){values.push(track.pitch[j]);n++;}
    }
    if(n>=3)result[i]=median(values);
  }
  return result;
}
function avg(array,a,b){
  a=Math.max(0,a);b=Math.min(array.length,b);
  let total=0;for(let i=a;i<b;i++)total+=array[i];return total/Math.max(1,b-a);
}
function vocalRegions(voice,guitar,vpitch,quiet,stereo){
  const n=vpitch.length,evidence=new Float32Array(n),mask=new Uint8Array(n);
  for(let f=0;f<n;f++){
    const floor=quiet[f];if(vpitch[f]<0||voice.energy[f]<floor)continue;
    const dominance=voice.energy[f]/Math.max(guitar.energy[f],floor);
    const centered=stereo?clamp((voice.center[f]-.58)/.37,0,1):.68;
    const support=clamp((voice.harmonics[f]-.5)/3,0,1);
    const body=clamp((voice.body[f]-.16)/.38,0,1);
    const range=vpitch[f]>=46&&vpitch[f]<=81?1:.58;
    const richness=clamp((voice.quality[f]-.26)/.50,0,1);
    let consecutive=0,low=vpitch[f],high=vpitch[f];
    for(let j=Math.max(0,f-7);j<Math.min(n,f+8);j++){
      const p=vpitch[j];if(p>=0&&Math.abs(p-vpitch[f])<.95){consecutive++;low=Math.min(low,p);high=Math.max(high,p);}
    }
    const stable=clamp((consecutive-5)/8,0,1);
    const motion=clamp((high-low-.09)/.36,0,1)*stable;
    const articulation=clamp(Math.abs(avg(voice.shape,f-6,f)-avg(voice.shape,f+1,f+7))/.60,0,1)*stable;
    let likelihood=range*(.32*centered+.15*support+.13*body+.12*clamp(dominance/.72,0,1)+.09*richness+.11*stable+.05*motion+.03*articulation);
    if(stereo&&voice.center[f]<.56)likelihood*=.62;
    evidence[f]=likelihood;
  }
  // A sung phrase normally lasts longer than a drum transient. Hysteresis and
  // a short bridge across consonants prevent guitar picks from taking over mid-word.
  let active=false;
  for(let f=0;f<n;f++){
    const short=avg(evidence,f-7,f+9),before=avg(evidence,f-15,f+1);
    const after=avg(evidence,f,f+16);
    if(!active&&short>=.66&&after>=.59)active=true;
    if(active&&short<.49&&before<.53&&after<.53)active=false;
    if(active)mask[f]=1;
  }
  let previous=-1000;
  for(let f=0;f<n;f++)if(mask[f]){
    if(f-previous<=13)for(let j=previous+1;j<f;j++)mask[j]=1;
    previous=f;
  }
  // Eliminate very short isolated classification blips.
  for(let f=0;f<n;){if(!mask[f]){f++;continue;}let end=f+1;while(end<n&&mask[end])end++;if(end-f<13)mask.fill(0,f,end);f=end;}
  return mask;
}
// Use a centered median for articulation, not for the acoustic end
// measurement. This suppresses vibrato oscillations but preserves pitch steps.
function articulationPitch(pitch,radius){
  const out=new Float32Array(pitch.length).fill(-1);
  for(let f=0;f<pitch.length;f++){
    if(pitch[f]<0)continue;
    const values=[];
    for(let j=Math.max(0,f-radius);j<=Math.min(pitch.length-1,f+radius);j++){
      if(pitch[j]>=0&&Math.abs(pitch[j]-pitch[f])<2.8)values.push(pitch[j]);
    }
    out[f]=values.length>=5?median(values):pitch[f];
  }
  return out;
}
function stablePitch(pitch,f,span=8,minimum=5){
  const notes=[];for(let j=f;j<Math.min(pitch.length,f+span);j++)if(pitch[j]>=0)notes.push(pitch[j]);
  if(notes.length<Math.min(minimum,span))return -1;
  const q=median(notes);let equal=0;for(const p of notes)if(Math.abs(p-q)<.85)equal++;
  return equal>=Math.min(minimum,span)?q:-1;
}
function findAttackFrame(track,f,kind){
  const start=Math.max(1,f-2),end=Math.min(track.energy.length-1,f+4);
  let best=f,score=-Infinity;
  for(let j=start;j<=end;j++){
    const current=avg(track.energy,j,j+3),previous=avg(track.energy,j-4,j-1);
    const rise=(current-previous)/Math.max(current,.00001);
    // Avoid replacing a detected syllable with a much later unrelated transient.
    const value=rise-.028*Math.abs(j-f);
    if(value>score){score=value;best=j;}
  }
  return score>.18?best:f;
}
function melodyEvents(track,pitch,quiet,kind){
  const n=pitch.length,events=[],voice=kind==='vocal';
  let lastPitch=-1,lastEvent=-1000,empty=20;
  for(let f=0;f<n-4;f++){
    const p=stablePitch(pitch,f,voice?8:6,voice?5:4),floor=quiet[f];
    if(p<0||track.energy[f]<floor*.68){empty++;if(empty>=9)lastPitch=-1;continue;}
    const current=avg(track.energy,f,f+4),pre=avg(track.energy,f-9,f-3),recent=avg(track.energy,f-4,f),later=avg(track.energy,f+4,f+9);
    const gap=f-lastEvent;
    const start=lastPitch<0||empty>=7;
    // Ignore vibrato and slides shorter than the stability window; a held note is
    // re-articulated only with a real amplitude onset or pronounced syllable change.
    const change=lastPitch>=0&&Math.abs(p-lastPitch)>1.04&&gap>=10;
    const energyAttack=current>Math.max(pre*1.34,recent*1.14,floor*1.5)&&later>=current*.72;
    const speechShape=Math.abs(avg(track.shape,f,f+4)-avg(track.shape,f-7,f-2));
    const vowelChange=voice&&speechShape>.48&&current>=pre*.94&&recent<current*1.07&&gap>=15;
    const reattack=gap>=(voice?12:10)&&(energyAttack||vowelChange);
    if((start||change||reattack)&&gap>=8){
      const frame=start||energyAttack?findAttackFrame(track,f,kind):f;
      const attackStrength=Math.max(.12,current/Math.max(floor,.00001));
      const prominence=clamp((current-pre)/Math.max(current,floor),0,1);
      const strength=.50+.32*Math.log1p(Math.min(24,attackStrength))+.45*prominence+(change ? .18 : 0)+(voice ? .24 : 0);
      const event={t:Math.max(.035,frame*HOP+(start||energyAttack ? .014 : 0)),frame,pitch:p,
        strength,source:kind,duration:0,brightness:440*2**((p-69)/12),quality:track.quality[f],reason:start?'start':change?'pitch':'reattack',energyAttack,prominence,vowelChange,speechShape,silenceFrames:empty};
      // Retain the first articulation rather than drifting a note toward a stronger later sample.
      const prior=events[events.length-1];
      if(!prior||event.t-prior.t>=.075){events.push(event);lastEvent=f;lastPitch=p;}
    }
    empty=0;
    if(lastPitch<0)lastPitch=p;
  }
  return events;
}
// A shortlist per 10 ms frame retains the sustained lead even if a cymbal,
// bass or another pitch briefly steals the strongest spectral peak.
const BANK_SIZE=6;
function makePitchBank(frames){
  const length=frames*BANK_SIZE;
  return {pitch:new Float32Array(length).fill(-1),energy:new Float32Array(length),
    central:new Float32Array(length),quality:new Float32Array(length),fundamental:new Float32Array(length)};
}
function storePitchBank(bank,frame,vocal,instrument,candidates){
  let slot=0;const base=frame*BANK_SIZE;
  function add(c){
    if(!c||slot>=BANK_SIZE||c.harmonicity<.15)return;
    for(let j=0;j<slot;j++)if(Math.abs(bank.pitch[base+j]-c.midi)<.28)return;
    const k=base+slot++;
    bank.pitch[k]=c.midi;bank.energy[k]=c.sum;bank.central[k]=c.central;bank.quality[k]=c.harmonicity;bank.fundamental[k]=c.base;
  }
  add(vocal);add(instrument);
  for(const c of candidates){add(c);if(slot===BANK_SIZE)break;}
}
function findSustainPartial(bank,frame,target,voice,stereo,radius,out){
  const first=frame*BANK_SIZE,last=first+BANK_SIZE;
  let best=-1,bestScore=0;
  for(let k=first;k<last;k++){
    const pitch=bank.pitch[k];if(pitch<0)continue;
    const difference=Math.abs(pitch-target),energy=voice?bank.central[k]:bank.energy[k];
    if(difference>radius||bank.quality[k]<.17||energy<=0)continue;
    if(voice&&stereo&&bank.central[k]<bank.energy[k]*.40)continue;
    const score=energy*(.70+.30*bank.quality[k])*(1-.45*difference/radius);
    if(score>bestScore){bestScore=score;best=k;}
  }
  out.energy=best<0?0:(voice?bank.central[best]:bank.energy[best]);
  out.pitch=best<0?-1:bank.pitch[best];out.quality=best<0?0:bank.quality[best];
  return best>=0;
}
function pitchEvidence(bank,frame,pitch){
  const start=frame*BANK_SIZE;let energy=0;
  for(let i=start;i<start+BANK_SIZE;i++){
    if(Math.abs(bank.pitch[i]-pitch)<.90)energy=Math.max(energy,bank.fundamental[i]);
  }
  return energy;
}
function freshUpperLead(event,bank,frames){
  if(event.source!=='instrument'||event.pitch>70)return;
  const f=event.frame,old=[],now=[];
  for(let j=Math.max(0,f-15);j<Math.max(0,f-5);j++)old.push(pitchEvidence(bank,j,event.pitch));
  for(let j=f+2;j<Math.min(frames,f+10);j++)now.push(pitchEvidence(bank,j,event.pitch));
  const base=median(now),prior=median(old);
  // Don't alter a genuinely picked fundamental. Only re-evaluate a
  // low pitch whose fundamental was already present before this attack.
  if(base<=0||old.length<5||prior<base*.72)return;
  const center=Math.min(frames-1,f+5),start=center*BANK_SIZE,targets=[];
  for(let k=start;k<start+BANK_SIZE;k++){
    const pitch=bank.pitch[k],d=pitch-event.pitch;
    if(d>=7&&d<=19&&bank.fundamental[k]>base*1.4)targets.push(pitch);
  }
  let best=null,strength=0;
  for(const pitch of targets){
    const before=[],after=[];
    for(let j=Math.max(0,f-15);j<Math.max(0,f-5);j++)before.push(pitchEvidence(bank,j,pitch));
    for(let j=f+2;j<Math.min(frames,f+10);j++)after.push(pitchEvidence(bank,j,pitch));
    const a=median(after),b=median(before);
    if(a>=base*1.6&&b<a*.35&&a-b>strength){strength=a-b;best=pitch;}
  }
  if(best!==null){event.pitch=best;event.brightness=440*2**((best-69)/12);event.energyAttack=true;event.prominence=Math.max(.35,event.prominence);}
}
function measureSustain(event,bank,mask,frames,floor,duration,stereo){
  const voice=event.source==='vocal',radius=voice?1.95:1.8;
  const start=Math.max(0,Math.min(frames-1,Math.round(event.t/HOP)));
  const limit=Math.min(frames-1,Math.floor((event.t+MAX_SUSTAIN)/HOP));
  const probe={energy:0,pitch:-1,quality:0};
  let peak=0,seedFrames=0;
  const seeds=[];
  // The level is relative to THIS note, not to an unrelated loud part of the song.
  for(let j=start;j<=Math.min(limit,start+15);j++){
    if(findSustainPartial(bank,j,event.pitch,voice,stereo,radius,probe)&&probe.energy>=floor*.58){seeds.push(probe.energy);peak=Math.max(peak,probe.energy);seedFrames++;}
  }
  if(seedFrames<4)return {end:event.t,coverage:0};
  const level=Math.max(median(seeds),peak*.53),threshold=Math.max(.000065,floor*.58,level*(voice ? .115 : .085));
  let good=0,last=-1,bad=0,target=event.pitch;
  const grace=voice?11:9;
  for(let j=start;j<=limit;j++){
    // Follow a small vibrato/bend gradually while retaining the original pitch
    // neighborhood. Long true changes are still cut by the next articulation.
    const candidate=findSustainPartial(bank,j,target,voice,stereo,radius,probe);
    const pitchOK=candidate&&Math.abs(probe.pitch-event.pitch)<(voice?2.4:2.15);
    const inPhrase=!voice||mask[j]||avg(mask,j-3,j+5)>=.25;
    const ok=pitchOK&&inPhrase&&probe.energy>=threshold;
    if(ok){last=j;good++;bad=0;target=clamp(target*.83+probe.pitch*.17,event.pitch-(voice ? .95 : .65),event.pitch+(voice ? .95 : .65));}
    else if(++bad>grace)break;
  }
  if(last<start)return {end:event.t,coverage:0};
  const coverage=good/Math.max(1,last-start+1);
  // A weak intermittent trace is not evidence of an audible held pitch.
  if(good<22||coverage<.64)return {end:event.t,coverage};
  const end=Math.max(event.t,Math.min(duration,(last+1)*HOP-.014,event.t+MAX_SUSTAIN));
  return {end,coverage};
}
function isIndependentArticulation(previous,event,bank,mask,stereo,floor){
  const gap=event.t-previous.t;
  if(previous.acousticEnd-previous.t<MIN_SUSTAIN||event.t>=previous.acousticEnd-.035)return true;
  const sameSource=previous.source===event.source;
  const distance=Math.abs(event.pitch-previous.pitch);
  // A centered vocal continuation takes priority over a background pick.
  if(previous.source==='vocal'&&event.source==='instrument'&&avg(mask,event.frame-2,event.frame+8)>.40)return false;
  // Keep real re-attacks, separated syllables and a sustained new pitch.
  const clearAttack=event.energyAttack&&event.prominence>=.28;
  const clearVowel=event.source==='vocal'&&event.vowelChange&&event.speechShape>=.66&&gap>=.17;
  const clearStart=event.reason==='start'&&event.silenceFrames>=7;
  if(clearAttack||clearVowel||clearStart)return true;
  if(distance<1.45)return false;
  // A neighboring pitch that returns to the sustained lead within one
  // vibrato cycle is not a new syllable or pick.
  if(distance<2.65&&event.reason==='pitch'){
    const probe={energy:0};let returns=0;
    for(let j=event.frame+7;j<Math.min(mask.length,event.frame+25);j++){
      if(findSustainPartial(bank,j,previous.pitch,previous.source==='vocal',stereo,.75,probe)&&probe.energy>=floor*.58)returns++;
    }
    if(returns>=5)return false;
  }
  if(!sameSource&&previous.source==='instrument'&&event.source==='vocal')return true;
  if(distance>=1.45){
    if(event.reason!=='pitch')return true;
    // When the lead detector hops to a different peak, check whether the new
    // pitch actually persists and overtakes the old one.
    const old={energy:0},next={energy:0};let oldEnergy=0,newEnergy=0,newFrames=0;
    const voice=event.source==='vocal';
    for(let j=event.frame+2;j<Math.min(mask.length,event.frame+13);j++){
      findSustainPartial(bank,j,previous.pitch,previous.source==='vocal',stereo,1.25,old);
      if(findSustainPartial(bank,j,event.pitch,voice,stereo,1.2,next)&&next.energy>=floor*.58)newFrames++;
      oldEnergy+=old.energy;newEnergy+=next.energy;
    }
    return newFrames>=6&&newEnergy>=oldEnergy*.78;
  }
  return !sameSource&&event.source==='vocal';
}
function analyzeSamples(samples,duration=samples.length/RATE,side=null){
  const frames=Math.ceil(samples.length/H),r=new Float64Array(N),im=new Float64Array(N),sr=new Float64Array(N),si=new Float64Array(N),pre=fftSetup();
  const mag=new Float32Array(N/2),centerMag=new Float32Array(N/2),background=new Float32Array(N/2),prior=new Float32Array(N/2),flux=new Float32Array(frames),rms=new Float32Array(frames);
  const stereo=side instanceof Float32Array&&side.length===samples.length;
  const voice=makeTrack(frames),guitar=makeTrack(frames),bank=makePitchBank(frames);
  let previousRms=0,previousVoice=-1,previousGuitar=-1,maximum=0,sideEnergy=0,midEnergy=0;
  for(let f=0;f<frames;f++){
    const center=f*H;spectrum(samples,center,r,im,pre);
    if(stereo)spectrum(side,center,sr,si,pre);
    let energy=0,total=0,lowFlux=0,midFlux=0,highFlux=0,frameSide=0,frameMid=0;
    for(let k=2;k<N/2;k++){
      const mid=Math.hypot(r[k],im[k])/N,s=stereo?Math.hypot(sr[k],si[k])/N:0;
      const m=Math.hypot(mid,s);
      mag[k]=m;centerMag[k]=stereo?Math.max(mid*.10,mid-.82*s):mid;
      if(k>=7&&k<210){total+=m*m;frameSide+=s*s;frameMid+=mid*mid;}
      const log=Math.log1p(m*250);
      const rise=Math.max(0,log-prior[k]);if(k<12)lowFlux+=rise;else if(k<110)midFlux+=rise;else highFlux+=rise;prior[k]=log;
    }
    sideEnergy+=frameSide;midEnergy+=frameMid;
    for(let j=0;j<H;j++){const a=samples[center+j]||0,b=stereo?(side[center+j]||0):0;energy+=a*a+b*b;}
    rms[f]=Math.sqrt(energy/H);flux[f]=.24*lowFlux/10+.51*midFlux/98+.25*highFlux/(N/2-110)+Math.max(0,rms[f]-previousRms)*.72;previousRms=rms[f];
    const totalMag=Math.sqrt(total);
    if(rms[f]<.0007||totalMag<.00010){previousVoice=previousGuitar=-1;for(let k=2;k<mag.length;k++)background[k]*=.87;continue;}
    maximum=Math.max(maximum,totalMag);
    const candidates=[];
    // A candidate comes from a real pitched peak and its own harmonics, not a drum transient.
    const minK=Math.ceil(80*N/RATE),maxK=Math.floor(1450*N/RATE);
    for(let k=minK;k<=maxK;k++){
      if(mag[k]<mag[k-1]||mag[k]<mag[k+1]||mag[k]<totalMag*.075||mag[k]<.000045)continue;
      candidates.push(harmonicCandidate(k,mag,centerMag,totalMag,background));
    }
    // Limit the harmonic comparison work on very noisy passages.
    candidates.sort((a,b)=>b.guitarScore-a.guitarScore);if(candidates.length>20)candidates.length=20;
    const v=chooseLead(candidates,'voice',previousVoice),g=chooseLead(candidates,'guitar',previousGuitar);
    for(let k=2;k<mag.length;k++)background[k]=background[k]*.87+mag[k]*.13;
    writeTrack(voice,f,v,true);writeTrack(guitar,f,g,false);storePitchBank(bank,f,v,g,candidates);
    previousVoice=v&&v.harmonicity>.28?v.midi:-1;previousGuitar=g&&g.harmonicity>.25?g.midi:-1;
    if(g){
      // Keep only an independent, non-harmonic secondary pitch for instrumental chords.
      let second=null;
      for(const c of candidates){
        if(c===g||Math.abs(c.midi-g.midi)<2.0||c.sum<g.sum*.37||c.harmonicity<.25)continue;
        const ratio=Math.max(c.hz,g.hz)/Math.min(c.hz,g.hz),h=Math.round(ratio);
        if(h>=2&&Math.abs(ratio-h)<.055*h)continue;
        if(!second||c.guitarScore>second.guitarScore)second=c;
      }
      if(second){guitar.second[f]=second.midi;guitar.secondEnergy[f]=second.sum;}
    }
  }
  const floor=Math.max(.000065,maximum*.018),floors=frameFloors(rms,maximum),vp=smoothPitch(voice,floors),gp=smoothPitch(guitar,floors);
  // Dual-mono should not receive a false stereo advantage.
  const hasStereoSeparation=stereo&&sideEnergy>midEnergy*.002;
  const mask=vocalRegions(voice,guitar,vp,floors,hasStereoSeparation);
  const vocal=melodyEvents(voice,articulationPitch(vp,10),floors,'vocal'),instrument=melodyEvents(guitar,articulationPitch(gp,7),floors,'instrument');
  const merged=[];
  function voiceNear(f){
    if(avg(mask,f-4,f+8)<.42)return false;
    if(!hasStereoSeparation)return true;
    // Demand actual centered harmonic energy around this articulation. A
    // panned guitar pick just after a lyric must not inherit the previous mask.
    const central=avg(voice.center,f+1,f+9),v=avg(voice.energy,f+1,f+9),g=avg(guitar.energy,f+1,f+9);
    return central>=.58&&v>=Math.max(floors[Math.min(frames-1,Math.max(0,f))],g*.30);
  }
  for(const e of vocal){
    // Detect the beginning of a phrase even when the vocal mask becomes
    // confident a few frames after its first syllable.
    if(voiceNear(e.frame)||voiceNear(e.frame+5)&&e.pitch>=46&&e.pitch<=84)merged.push(e);
  }
  const acceptedVocal=merged.slice();let vocalCursor=0;
  for(const e of instrument){
    while(vocalCursor<acceptedVocal.length&&acceptedVocal[vocalCursor].t<e.t-.11)vocalCursor++;
    const matchingVocal=acceptedVocal[vocalCursor]&&Math.abs(acceptedVocal[vocalCursor].t-e.t)<=.11;
    if(!matchingVocal){
      const vocalPitch=stablePitch(vp,Math.max(0,e.frame+2),8,5);
      if(!voiceNear(e.frame)||e.reason!=='reattack'&&vocalPitch>=46&&Math.abs(vocalPitch-e.pitch)<1.35)merged.push(e);
    }
  }
  // If source classification is uncertain we still follow discernible pitch.
  if(!merged.length)for(const e of instrument)merged.push(e);
  const rhythm=rhythmicOnsets(flux);
  refineRhythm(merged,rhythm.onsets,voice,guitar);
  for(const event of extraGuitarAttacks(merged,rhythm.onsets,guitar,gp,mask,floors))merged.push(event);
  const fastAttacks=shortAttacks(samples,stereo?side:null);
  // The fast edge pass can detect softer repeated picks missed by the FFT.
  for(const e of recoverLeadAttacks(merged,fastAttacks,voice,guitar,vp,gp,mask,floors))merged.push(e);
  refineAttackTiming(merged,fastAttacks,voice,guitar);
  for(const e of merged)freshUpperLead(e,bank,frames);
  merged.sort((a,b)=>a.t-b.t||(a.source==='vocal'?-1:1));
  const edges=[];
  for(const e of merged){
    if(e.t>=duration-.05)continue;
    const prior=edges[edges.length-1];
    if(prior&&e.t-prior.t<.12&&e.source===prior.source&&Math.abs(e.pitch-prior.pitch)<.85&&!e.energyAttack&&!e.vowelChange)continue;
    if(prior&&e.t-prior.t<.085){
      if(e.source==='vocal'&&prior.source!=='vocal')edges[edges.length-1]=e;
      continue;
    }
    edges.push(e);
  }
  // Measure the acoustic tail FIRST, then remove spurious edges inside a
  // continuing pitch. Preserve real lyric/pluck changes and avoid overlapping notes.
  for(const e of edges){
    const measured=measureSustain(e,bank,mask,frames,floors[Math.min(frames-1,e.frame)]||floor,duration,hasStereoSeparation);
    e.acousticEnd=measured.end;e.continuity=measured.coverage;
  }
  const filtered=[];
  for(const e of edges){
    const previous=filtered[filtered.length-1];
    if(previous&&e.reason==='pitch'&&!e.energyAttack&&e.prominence<.16){
      const probe={energy:0},voiceLead=e.source==='vocal',old=[],recent=[];
      for(let j=Math.max(0,e.frame-19);j<Math.max(0,e.frame-5);j++){
        findSustainPartial(bank,j,e.pitch,voiceLead,hasStereoSeparation,.85,probe);old.push(probe.energy);
      }
      for(let j=e.frame+3;j<Math.min(frames,e.frame+14);j++){
        findSustainPartial(bank,j,e.pitch,voiceLead,hasStereoSeparation,.85,probe);recent.push(probe.energy);
      }
      // A returning accompaniment pitch was already present before the
      // foreground note ended; do not create a new note at the release.
      const prior=median(old),now=median(recent);
      if(old.length>=8&&now>0&&prior>=now*.72&&prior>=floors[Math.min(frames-1,e.frame)]&&(!voiceLead||e.pitch<49))continue;
    }
    if(previous&&!isIndependentArticulation(previous,e,bank,mask,hasStereoSeparation,floors[Math.min(frames-1,e.frame)]||floor))continue;
    filtered.push(e);
  }
  for(let i=0;i<filtered.length;i++){
    const e=filtered[i],f=e.frame,next=filtered[i+1]?.t??duration;
    // A measured hold ends at the acoustic release or just before the next
    // true attack. No extra fret / chord can appear part-way through it.
    const length=Math.max(0,Math.min(e.acousticEnd,next-.045,duration,e.t+MAX_SUSTAIN)-e.t);
    if(length>=MIN_SUSTAIN-1e-6)e.duration=+length.toFixed(3);
    if(e.source==='instrument'){
      const qFrame=Math.min(frames-1,f+5),q=guitar.second[qFrame],qPower=guitar.secondEnergy[qFrame];
      if(q>=0&&qPower>=floor){
        let stable=0,previous=0;
        for(let j=qFrame;j<Math.min(frames,qFrame+10);j++)if(guitar.second[j]>=0&&Math.abs(guitar.second[j]-q)<1.10&&guitar.secondEnergy[j]>=qPower*.50)stable++;
        for(let j=Math.max(0,f-13);j<Math.max(0,f-5);j++){
          if(guitar.second[j]>=0&&Math.abs(guitar.second[j]-q)<1.3)previous=Math.max(previous,guitar.secondEnergy[j]);
          if(gp[j]>=0&&Math.abs(gp[j]-q)<1.3)previous=Math.max(previous,guitar.energy[j]);
        }
        const mainPrev=avg(guitar.energy,f-12,f-5),mainNow=avg(guitar.energy,f+2,f+8);
        if(stable>=6&&previous<qPower*.63&&mainPrev<mainNow*.92){
          e.secondaryPitch=q;e.chordConfidence=clamp(.50+.31*(1-previous/qPower)+.17*Math.min(1,qPower/Math.max(mainNow,floor)),0,1);e.secondaryDuration=0;
          if(e.duration>=MIN_SUSTAIN){
            const endFrame=Math.min(frames,Math.floor((e.t+e.duration)/HOP));
            let support=0,total=0,lastStable=qFrame;
            const sampleStep=Math.max(1,Math.floor((endFrame-qFrame)/160));
            for(let j=qFrame;j<endFrame;j+=sampleStep){
              total++;
              // A real second pitch remains discernible independently of the main lead.
              if(guitar.second[j]>=0&&Math.abs(guitar.second[j]-q)<1.2&&guitar.secondEnergy[j]>=Math.max(floor,qPower*.28)){support++;lastStable=j;}
            }
            const secLength=Math.min(e.duration,Math.max(0,(lastStable+sampleStep)*HOP-e.t));
            if(total&&support/total>=.72&&secLength>=MIN_SUSTAIN&&secLength>=e.duration*.78)e.secondaryDuration=+secLength.toFixed(3);
          }
        }
      }
    }
  }
  // The beat grid still follows the overall rhythmic clock; the actual notes
  // retain measured vocal/guitar timings instead of being snapped to a grid.
  const tempo=estimateTempo(rhythm.novelty,filtered,rhythm.onsets),scroll=scrollTempo(tempo,rhythm.novelty,filtered,rhythm.onsets),counts={vocal:0,instrument:0};
  // Overlapping rhythmic windows detect accelerando and slow sections. The
  // visual scroll stays at the track-wide pulse; density adapts per phrase.
  const localTempos=[];
  if(duration>=10){
    let p0=0,p1=0,o0=0,o1=0;
    for(let center=4;center<duration;center+=3){
      const a=Math.max(0,center-4),b=Math.min(duration,center+4);
      while(p0<filtered.length&&filtered[p0].t<a)p0++;p1=Math.max(p1,p0);while(p1<filtered.length&&filtered[p1].t<b)p1++;
      while(o0<rhythm.onsets.length&&rhythm.onsets[o0].t<a)o0++;o1=Math.max(o1,o0);while(o1<rhythm.onsets.length&&rhythm.onsets[o1].t<b)o1++;
      const novelty=rhythm.novelty.subarray(Math.floor(a/HOP),Math.ceil(b/HOP)),localPeaks=filtered.slice(p0,p1),localOnsets=rhythm.onsets.slice(o0,o1);
      const local=estimateTempo(novelty,localPeaks,localOnsets,50,200);
      if(local.beat&&local.confidence>=.24){
        const pulse=scrollTempo(local,novelty,localPeaks,localOnsets);
        localTempos.push({center,...local,bpm:pulse.scrollBpm||local.bpm});
      }
    }
  }
  // Blend adjacent estimates in time to avoid a sudden change in how
  // densely notes are selected when a phrase straddles a window edge.
  // Reliable sections correct half/double-tempo errors in a whole-song
  // estimate. For genuinely changing songs, choose a representative speed
  // between the sections rather than letting the runway jump mid-note.
  let representativeBpm=scroll.scrollBpm||tempo.bpm||null,representativeConfidence=scroll.scrollConfidence||tempo.confidence||0;
  if(localTempos.length>=2){
    let total=0,weight=0,confidence=0;
    for(const l of localTempos){const w=l.confidence;total+=Math.log(l.bpm)*w;weight+=w;confidence+=w*w;}
    representativeBpm=Math.round(Math.exp(total/Math.max(.0001,weight)));
    representativeConfidence=confidence/Math.max(.0001,weight);
  }
  const globalBpm=representativeBpm||120;
  function bpmAt(t){
    if(!localTempos.length)return globalBpm;
    let nearest=0;while(nearest+1<localTempos.length&&localTempos[nearest+1].center<=t)nearest++;
    const a=localTempos[nearest],b=localTempos[nearest+1];
    if(t<a.center-5||t>a.center+5&&(!b||t<b.center-5))return globalBpm;
    if(!b||t<=a.center||b.center-a.center>6)return Math.abs(t-a.center)>5?globalBpm:a.bpm;
    const u=clamp((t-a.center)/(b.center-a.center),0,1);
    return a.bpm+(b.bpm-a.bpm)*u;
  }
  let section=0;
  for(const e of filtered){
    counts[e.source]++;e.localBpm=Math.round(bpmAt(e.t));
    const o=nearbyOnset(rhythm.onsets,e.t,.065);
    e.accent=Math.max(e.accent||0,o?clamp(o.strength/3.25,0,1):0);
    while(section+1<localTempos.length&&Math.abs(localTempos[section+1].center-e.t)<Math.abs(localTempos[section].center-e.t))section++;
    const local=localTempos[section],grid=local&&Math.abs(local.center-e.t)<=6?local:tempo;
    if(grid.beat&&grid.confidence>.18){
      const step=(grid===local?60/grid.bpm:grid.beat)/2,offset=e.t-grid.phase;
      const distance=Math.abs(offset-Math.round(offset/step)*step);
      // Accent selection uses beat phase as support; do not move swung or
      // syncopated notes, and never invent weak attacks.
      e.beatFit=clamp(1-distance/.10,0,1);
    }
  }
  return {peaks:filtered.map(({frame,quality,reason,energyAttack,prominence,vowelChange,speechShape,silenceFrames,acousticEnd,continuity,...e})=>e),bpm:tempo.bpm,beat:tempo.beat,phase:tempo.phase,confidence:tempo.confidence,scrollBpm:representativeBpm,scrollConfidence:representativeConfidence,tempoSections:localTempos.map(({center,bpm,confidence})=>({center,bpm,confidence})),leadCounts:counts};
}
// Choose the most musical playable subset across the whole phrase instead of
// greedily replacing one note at a time. The weight is positive even for
// softer notes, so a clean note is kept whenever the spacing allows it.
function selectPlayablePeaks(peaks,settings,duration){
  const items=(peaks||[]).filter(p=>Number.isFinite(p.t)&&p.t>=0&&p.t<duration).slice().sort((a,b)=>a.t-b.t);
  const n=items.length,dp=new Float64Array(n+1),previous=new Int32Array(n),take=new Uint8Array(n);
  const baseGap=Math.max(.06,settings.gap||.24);
  function gapFor(p){
    if(!settings.adaptiveTempo)return baseGap;
    const bpm=clamp(Number(p.localBpm)||Number(settings.bpm)||120,50,200);
    const scale=clamp(120/bpm,.73,1.40);
    return Math.max(settings.minGap||.10,baseGap*scale);
  }
  for(let i=0;i<n;i++){
    const p=items[i],gap=gapFor(p);let lo=0,hi=i;
    while(lo<hi){const mid=(lo+hi)>>>1;if(items[mid].t<=p.t-gap+1e-7)lo=mid+1;else hi=mid;}
    const cursor=lo;previous[i]=cursor;
    const weight=.82+.45*clamp(Number(p.strength)||1,0,2.6)+(p.source==='vocal'?.52:0)
      +.31*clamp(p.accent||0,0,1)+.23*clamp(p.beatFit||0,0,1)
      +((p.duration||0)>=MIN_SUSTAIN?.48+Math.min(.24,(p.duration||0)*.12):0);
    const chosen=dp[cursor]+weight;
    if(chosen>dp[i]+1e-7){dp[i+1]=chosen;take[i]=1;}else dp[i+1]=dp[i];
  }
  const picked=[];for(let i=n;i>0;){if(take[i-1]){picked.push(items[i-1]);i=previous[i-1];}else i--;}
  return picked.reverse();
}
function chartFromPeaks(peaks,settings,duration){
  const picked=selectPlayablePeaks(peaks,settings,duration);
  const pitches=picked.map(p=>p.pitch).filter(Number.isFinite).sort((a,b)=>a-b),lo=pitches.length?pitches[Math.floor((pitches.length-1)*.10)]:42,hi=pitches.length?pitches[Math.floor((pitches.length-1)*.90)]:82,span=Math.max(7,hi-lo);
  function laneOf(pitch){return Math.min(settings.lanes-1,Math.floor(Math.max(0,Math.min(.999,(pitch-lo+.5)/(span+1)))*settings.lanes));}
  function note(p,lane,length,chord=false){let len=Math.max(0,Math.min(length||0,duration-p.t));if(len<MIN_SUSTAIN)len=0;return {t:p.t,lane,duration:len,end:p.t+len,chord,done:false,holding:false,broken:false};}
  const chart=[];let blockedUntil=-Infinity,lastChord=-Infinity,lastHoldChord=-Infinity,lastHoldEnd=-Infinity;
  for(let i=0;i<picked.length;i++){
    const p=picked[i];
    // A sustain owns the entire highway until its end. Never ask for another new attack midway.
    if(p.t<blockedUntil)continue;
    const pitch=Number.isFinite(p.pitch)?p.pitch:69+12*Math.log2(Math.max(80,p.brightness||220)/440),lane=laneOf(pitch);
    let second=Number.isFinite(p.secondaryPitch)?laneOf(p.secondaryPitch):-1;
    const clearChord=Number.isFinite(p.secondaryPitch)&&p.chordConfidence>=(settings.chordThreshold??.55);
    const rhythmicAccent=(p.accent||0)>=(settings.accentThreshold??.90)&&(p.beatFit??1)>=(settings.beatFitThreshold??.40);
    // Double taps are arcade rhythm accents as well as detected harmonic pairs.
    // If both pitches map to one fret, use a nearby distinct fret.
    if(clearChord&&second===lane)second=lane<settings.lanes-1?lane+1:lane-1;
    if(!clearChord&&rhythmicAccent)second=lane<settings.lanes-1?lane+1:lane-1;
    const chord=!!(!settings.singleNotes&&settings.chords&&(clearChord||rhythmicAccent)&&second>=0&&second!==lane&&p.t-lastChord>=(settings.chordSpacing??.65)&&p.t>=lastHoldEnd+(settings.window??.2));
    if(chord&&(p.duration||0)<MIN_SUSTAIN&&(p.secondaryDuration||0)<MIN_SUSTAIN){
      chart.push(note(p,Math.min(lane,second),0,true),note(p,Math.max(lane,second),0,true));lastChord=p.t;
    }else{
      let length=Math.max(0,Math.min(p.duration||0,duration-p.t));
      // Keep real attacks after a sustain. A tiny release lead (at most
      // 60 ms) separates the head from the preceding tail without deleting
      // an otherwise playable beat or turning a short sustain into a tap.
      const releaseGap=settings.postHoldGap??.040,next=picked[i+1];
      if(length>=MIN_SUSTAIN&&next&&next.t>=p.t+length+.040-1e-6){
        const trim=Math.max(0,p.t+length+releaseGap-next.t);
        length-=Math.min(trim,.060,Math.max(0,length-MIN_SUSTAIN));
      }
      const primary=note(p,lane,length);
      // Sustained pairs are a separate arcade variation. Prefer a detected
      // second sustained pitch; otherwise use a strong rhythmic accent.
      // Both lanes share the real attack and release of the measured hold,
      // and no other note is scheduled inside their interval.
      const detectedPair=clearChord&&(p.secondaryDuration||0)>=MIN_SUSTAIN&&(p.secondaryDuration||0)>=length*.78;
      const holdAccent=(p.accent||0)>=(settings.holdAccentThreshold??.80)&&(p.beatFit??1)>=(settings.holdBeatFitThreshold??.45);
      const holdPair=!!(!settings.singleNotes&&settings.chords&&settings.sustainChords&&settings.lanes>1&&primary.duration>=Math.max(MIN_SUSTAIN,detectedPair?.34:(settings.holdChordMinDuration??.40))&&(detectedPair||holdAccent)&&p.t-lastHoldChord>=(settings.holdChordSpacing??3.3)&&p.t-lastChord>=(settings.chordSpacing??.65)&&p.t>=lastHoldEnd+(settings.window??.2));
      if(holdPair){
        const other=detectedPair&&second>=0&&second!==lane?second:lane<settings.lanes-1?lane+1:lane-1;
        chart.push(note(p,Math.min(lane,other),primary.duration,true),note(p,Math.max(lane,other),primary.duration,true));
        lastHoldChord=lastChord=p.t;
      }else chart.push(primary);
      if(primary.duration){blockedUntil=primary.end+.040-1e-6;lastHoldEnd=primary.end;}
    }
  }
  return chart;
}
return {RATE,HOP,MIN_SUSTAIN,VERSION:34,toMono,toAnalysisAudio,analyzeSamples,chartFromPeaks};
});
