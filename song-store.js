/* Private, browser-local storage. No upload or network dependency. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.SongStore=api;})(typeof self!=='undefined'?self:this,function(){
'use strict';
function createStore(indexedDB){
  let opening;
  function database(){
    if(opening)return opening;
    opening=new Promise((resolve,reject)=>{
      if(!indexedDB){reject(Error('Penyimpanan lokal tidak tersedia.'));return;}
      const req=indexedDB.open('panggung-ritme-songs',1);
      req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('tracks'))req.result.createObjectStore('tracks',{keyPath:'id'});};
      req.onerror=()=>reject(req.error||Error('Penyimpanan lagu tidak dapat dibuka.'));
      req.onblocked=()=>reject(Error('Tutup tab game lain untuk membuka penyimpanan lagu.'));
      req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>{db.close();opening=null;};resolve(db);};
    }).catch(e=>{opening=null;throw e;});
    return opening;
  }
  async function transaction(mode,action){
    const db=await database();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('tracks',mode),request=action(tx.objectStore('tracks'));let result;
      request.onsuccess=()=>{result=request.result;};
      tx.oncomplete=()=>resolve(result);
      tx.onerror=tx.onabort=()=>reject(tx.error||request.error||Error('Lagu tidak dapat disimpan.'));
    });
  }
  return {list:()=>transaction('readonly',store=>store.getAll()),save:record=>transaction('readwrite',store=>store.put(record)),remove:id=>transaction('readwrite',store=>store.delete(id))};
}
return {createStore};
});
