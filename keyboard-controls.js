/* Physical keyboard mapping; the gameplay and setup use the same rules. */
(function(root){
  'use strict';
  const PRESETS=Object.freeze({
    wide:Object.freeze(['A','D','G','J','L']),
    classic:Object.freeze(['A','S','D','F','G']),
    numbers:Object.freeze(['1','3','5','7','9'])
  });
  const CHOICES=Object.freeze([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].filter(key=>key!=='B'&&key!=='W'));
  const valid=map=>Array.isArray(map)&&map.length===5&&map.every(key=>CHOICES.includes(key))&&new Set(map).size===5;
  function keyForEvent(event){
    const code=String(event.code||'');
    if(/^Key[A-Z]$/.test(code))return code.slice(3);
    if(/^Digit[0-9]$/.test(code))return code.slice(5);
    if(/^Numpad[0-9]$/.test(code))return code.slice(6);
    const key=String(event.key||'').toUpperCase();
    return /^[A-Z0-9]$/.test(key)?key:'';
  }
  function laneForEvent(map,event){return map.indexOf(keyForEvent(event));}
  function load(storage){
    try{const stored=JSON.parse(storage.getItem('gr-keyboard-map-v1'));if(valid(stored))return stored.slice();}catch{}
    return PRESETS.wide.slice();
  }
  function save(storage,map){if(!valid(map))return false;try{storage.setItem('gr-keyboard-map-v1',JSON.stringify(map));return true;}catch{return false;}}
  root.GuitarKeys=Object.freeze({PRESETS,CHOICES,valid,keyForEvent,laneForEvent,load,save});
})(typeof window!=='undefined'?window:globalThis);
