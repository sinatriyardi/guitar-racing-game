// One lightweight effect layer shared by the single and two-player stages.
(function(root){
  'use strict';
  const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
  let clip=null,loading=null,playing=null,lastStart=-Infinity;
  function prepare(ac){
    if(clip)return Promise.resolve(clip);
    if(!loading)loading=fetch('overdrive-applause.mp3?v=34').then(r=>{if(!r.ok)throw Error('Sound unavailable');return r.arrayBuffer()}).then(b=>ac.decodeAudioData(b)).then(b=>clip=b).catch(()=>{loading=null;return null;});
    return loading;
  }
  function stop(reset=true){
    if(playing){const {source,level}=playing;playing=null;try{source.stop()}catch{}try{source.disconnect();level.disconnect()}catch{}}
    if(reset)lastStart=-Infinity;
  }
  // Real crowd noise, mixed into the existing master gain. Coalesce
  // simultaneous activations in two-player mode, never pile up clips.
  function cheer(ac,master){
    if(!clip||!ac||!master||ac.state!=='running'||ac.currentTime-lastStart<.65)return false;
    stop(false);
    try{
      const source=ac.createBufferSource(),level=ac.createGain();source.buffer=clip;
      level.gain.value=.52;source.connect(level);level.connect(master);
      playing={source,level};lastStart=ac.currentTime;
      source.onended=()=>{if(playing?.source===source)playing=null;try{source.disconnect();level.disconnect()}catch{}};
      source.start();return true;
    }catch{stop();return false;}
  }
  function waveOffset(laneWidth,level,u,distance,seconds,lane){
    const strength=clamp(level,0,1);
    // The fret head stays anchored; the ribbon bends farther and remains
    // within a single lane even on narrow displays.
    const amplitude=Math.min(laneWidth*.36,38)*Math.pow(strength,.72);
    const envelope=Math.min(1,u*7,(1-u)*7);
    return Math.sin(u*Math.PI*2*Math.max(1,distance/92)-seconds*19+lane*.6)*amplitude*envelope;
  }
  root.GuitarEffects=Object.freeze({prepare,cheer,stop,waveOffset});
})(typeof window!=='undefined'?window:globalThis);
