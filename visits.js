/* Aggregate visit count, deliberately separate from rhythm animation and song storage. */
(function(){
  'use strict';
  const endpoint='https://panggung-ritme-ardi.slopedturtle32.chatgpt.site/api/visits';
  const values=[...document.querySelectorAll('[data-visit-count]')];
  if(!values.length||window.__grVisitSent)return;
  window.__grVisitSent=true;
  function show(value){for(const el of values){el.textContent=value;}}
  function request(method){
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
    return fetch(endpoint,{method,mode:'cors',credentials:'omit',cache:'no-store',signal:controller.signal})
      .then(r=>{if(!r.ok)throw Error('Visit count unavailable');return r.json();})
      .then(data=>{if(!Number.isSafeInteger(data.count)||data.count<0)throw Error('Invalid count');return data.count;})
      .finally(()=>clearTimeout(timeout));
  }
  // Do not retry the increment: a timeout could occur after the write. A read
  // fallback shows the persisted total without attempting another write.
  request('POST').catch(()=>request('GET')).then(count=>show(count.toLocaleString('id-ID'))).catch(()=>show('—'));
})();
