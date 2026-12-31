'use strict';
importScripts('rhythm-analysis.js?v=34');
self.onmessage=e=>{
  try{const {samples,side,duration}=e.data;self.postMessage({result:RhythmAnalysis.analyzeSamples(samples,duration,side)});}
  catch(error){self.postMessage({error:String(error.message||error)});}
};
