
// Separate encrypted channel for economics. Full backups remain manual.
export function startEconomicSync({db,doc,onSnapshot,runTransaction}) {
 const $=id=>document.getElementById(id), storage='asd.ecSync.v1', json=JSON.stringify
 const encode=a=>btoa(Array.from(a,b=>String.fromCharCode(b)).join(''))
 const decode=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0))
 const text=s=>new TextEncoder().encode(s)
 const makeCode=()=>encode(crypto.getRandomValues(new Uint8Array(18))).replaceAll('/','_').replaceAll('+','-')
 const status=s=>{ $('ecoState').textContent=s; $('ecoState2').textContent=s }
 const local=()=>JSON.parse(localStorage.getItem('asd_clients')||'[]')
 const data=c=>({economia:c.economia,abbTrial:c.abbTrial,ecPacks:c.ecPacks,ecTimes:c.ecTimes,
   history:(c.abbRinnovi||[]).map(h=>({economia:h.economia,ecCorrection:h.ecCorrection,trial:h.trial}))})
 const has=c=>!!(c.economia||c.ecPacks?.length||Object.keys(c.ecTimes||{}).length||c.abbRinnovi?.some(h=>h.economia||h.ecCorrection))
 const signature=c=>json([c.economia?.settlement?.original?.type||c.abbTipo||'none',c.economia?.settlement?.original?.start||c.abbStart||'',(c.abbRinnovi||[]).map(h=>[h.tipo,h.start])])
 const entries=list=>new Map(list.filter(c=>c.id!=null&&!c.sonoIo).map(c=>[String(c.id),{contract:signature(c),value:data(c)}]))
 const same=(a,b)=>json(a)===json(b)
 function merge(c,r){
   const {history,...fields}=r.value
   const next={...c}
   for(const k of ['economia','abbTrial','ecPacks','ecTimes']){
     if(k in fields)next[k]=fields[k];else delete next[k]
   }
   if(next.economia?.settlement){next.exCliente=true;next.abbTipo='none';next.abbTrial=false}
   if(c.abbRinnovi)next.abbRinnovi=c.abbRinnovi.map((h,i)=>{
     const copy={...h}
     for(const k of ['economia','ecCorrection','trial']){if(k in history[i])copy[k]=history[i][k];else delete copy[k]}
     return copy
   })
   return next
 }
 async function channel(code){
   if(!/^[A-Za-z0-9_-]{24}$/.test(code))throw Error('Codice non valido')
   const digest=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',text(s+code)))
   const name=Array.from(await digest('channel:'),b=>b.toString(16).padStart(2,'0')).join('')
   const key=await crypto.subtle.importKey('raw',await digest('key:'),'AES-GCM',false,['encrypt','decrypt'])
   return {ref:doc(db,'gestionale','eco_'+name),async seal(map){
     const iv=crypto.getRandomValues(new Uint8Array(12))
     const payload=encode(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,text(json([...map])))))
     if(payload.length>990000)throw Error('Configurazione troppo grande')
     return {iv:encode(iv),payload}
   },async read(snap){
     if(!snap.exists())throw Error('Codice non trovato')
     const {iv,payload}=snap.data()
     return new Map(JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv)},key,decode(payload)))))
   }}
 }
 let busy=false,pending=false,stop=null,problems=[],ready=null
 function state(){return JSON.parse(localStorage.getItem(storage)||'null')}
 function editing(){return $('ecDialog')?.open||$('modal-new-client')?.classList.contains('open')}
 function failure(e){status('⚠ Solo locale · '+(e.message||'Riprova online').slice(0,100))}
 async function refresh(){
   const saved=state()
   if(!saved)return
   if(busy){pending=true;return}
   if(editing()){status('Aggiornamento alla chiusura della scheda');return}
   busy=true
   try{
     const ch=await ready,base=new Map(saved.base),before=localStorage.getItem('asd_clients'),list=local(),here=entries(list)
     if(!same([...entries(clients)],[...here])){status('Altra scheda aggiornata · ricarica');return}
     const result=await runTransaction(db,async tx=>{
       const remote=await ch.read(await tx.get(ch.ref)),conflicts=[],updates=new Map(),next=new Map(base)
       let write=false
       for(const c of list){
         const id=String(c.id),l=here.get(id),r=remote.get(id),b=base.get(id)
         if(!l||c.sonoIo)continue
         if(r&&!!l.value.economia?.cents!==!!r.value.economia?.cents&&
           (l.value.economia?.cents||b?.value.economia?.cents)){
           if(l.value.economia?.cents&&!r.value.economia?.cents&&same(r,b)&&!b.value.economia?.cents&&l.contract===r.contract){
             remote.set(id,l);next.set(id,l);write=true;continue
           }
           conflicts.push({id,l,r,mismatch:true});continue
         }
         if(same(l,r)){next.set(id,l);continue}
         if(r&&l.contract!==r.contract){conflicts.push({id,l,r,mismatch:true});continue}
         if(!r&&!has(c)&&!b)continue
         if(r&&(same(l,b)||(!b&&!has(c)))){
           updates.set(id,r);next.set(id,r)
         }else if((!r&&!b)||(r&&same(r,b))){
           remote.set(id,l);next.set(id,l);write=true
         }else conflicts.push({id,l,r})
       }
       if(write)tx.set(ch.ref,await ch.seal(remote))
       return {updates,next,conflicts,missing:[...remote.keys()].filter(id=>!here.has(id)).length}
     })
     if(localStorage.getItem(storage)!==json(saved))return
     if(before!==localStorage.getItem('asd_clients')||editing()){
       for(const [id,value] of result.next)if(!result.updates.has(id))base.set(id,value)
       localStorage.setItem(storage,json({...saved,base:[...base]}))
       pending=true;return
     }
     if(result.updates.size){
       const updated=clients.map(c=>result.updates.has(String(c.id))?merge(c,result.updates.get(String(c.id))):c)
       localStorage.setItem('asd_clients',json(updated));clients=updated
     }
     localStorage.setItem(storage,json({...saved,base:[...result.next]}))
     problems=result.conflicts
     const count=problems.length+result.missing
     status(count?'⚠ '+count+' schede da verificare · apri sincronizzazione':'✓ Economia sincronizzata · '+new Date().toLocaleTimeString('it-IT'))
     if($('ecoLink').open&&!$('ecoVideo'))draw()
   }catch(e){failure(e)}
   finally{busy=false;if(pending){pending=false;setTimeout(refresh,100)}}
 }

 function listen(){
   stop?.()
   const s=state()
   if(!s){status('Sincronizzazione economica non attiva');return}
   ready=channel(s.code)
   ready.then(ch=>{
     if(s.code!==state()?.code)return
     stop=onSnapshot(ch.ref,snap=>{if(!snap.metadata.hasPendingWrites)refresh()},failure)
     refresh()
   }).catch(failure)
 }
 async function connect(create){
   if(busy||state())return
   busy=true
   try{
     const code=create?makeCode():$('ecoCode').value.trim(),ch=await channel(code)
     const first=entries(local().filter(has))
     if(create&&!first.size)throw Error('Usa il dispositivo con i dati già configurati')
     await runTransaction(db,async tx=>{
       const snap=await tx.get(ch.ref)
       if(create){
         if(snap.exists())throw Error('Riprova')
         tx.set(ch.ref,await ch.seal(first))
       }else await ch.read(snap)
     })
     localStorage.setItem(storage,json({code,base:create?[...first]:[]}))
     status('Collegamento in corso…');listen();draw()
   }catch(e){failure(e)}finally{busy=false}
 }
 let scanId=0,stream,showQR=false
 function stopCamera(){
   scanId++
   stream?.getTracks().forEach(t=>t.stop())
   stream=null
   $('ecoVideo')?.remove()
 }
 async function scan(){
   stopCamera()
   showQR=false
   $('ecoActions').querySelector('canvas')?.remove()
   const id=scanId
   try{
     if(!window.BarcodeDetector||!navigator.mediaDevices?.getUserMedia)throw Error()
     const reader=new BarcodeDetector({formats:['qr_code']})
     const camera=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false})
     if(id!==scanId){camera.getTracks().forEach(t=>t.stop());return}
     stream=camera
     const video=document.createElement('video')
     video.id='ecoVideo';video.muted=true;video.playsInline=true;video.srcObject=camera
     video.style.cssText='display:block;width:100%;max-height:34vh;border-radius:12px'
     $('ecoActions').prepend(video)
     await video.play()
     const end=Date.now()+60000
     while(id===scanId&&Date.now()<end){
       const hits=await reader.detect(video)
       if(id!==scanId)return
       const hit=hits.find(x=>/^asd-eco-v1:[a-zA-Z0-9_-]{24}$/.test(x.rawValue))
       if(hit){
         stopCamera()
         const paired=state()
         if(paired){
           if(paired.code===hit.rawValue.slice(11)){
             alert('Abbinamento corretto. Questo dispositivo è già collegato allo stesso archivio economico.')
             await refresh()
           }else alert('Il QR appartiene a un altro archivio. Nessuna modifica. Controlla il PC prima di cambiare collegamento.')
           return
         }
         if(confirm('Collegare la configurazione economica al dispositivo inquadrato?')){
           $('ecoCode').value=hit.rawValue.slice(11)
           await connect(false)
         }
         return
       }
       await new Promise(resolve=>setTimeout(resolve,200))
     }
     if(id===scanId){stopCamera();status('Tempo scaduto. Inquadra di nuovo il QR.')}
   }catch(e){
     if(id!==scanId)return
     stopCamera()
     status('Fotocamera non disponibile. Prova Chrome su Android con il permesso per la fotocamera oppure incolla il codice.')
     $('ecoCode').hidden=false
   }
 }
 async function displayQR(code,area){
   try{
     const {QRCode}=await import('./eco-qr.js')
     if(!showQR||state()?.code!==code)return
     const qr=new QRCode(4,0)
     qr.addData('asd-eco-v1:'+code);qr.make()
     const canvas=document.createElement('canvas'),n=qr.getModuleCount()
     canvas.width=canvas.height=(n+8)*8
     canvas.style.cssText='display:block;width:min(100%,328px);margin:auto;height:auto;image-rendering:pixelated'
     const ctx=canvas.getContext('2d')
     ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='black'
     for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(qr.isDark(i,j))ctx.fillRect((j+4)*8,(i+4)*8,8,8)
     area.querySelector('canvas')?.remove();area.prepend(canvas)
   }catch{status('QR non disponibile. Usa Copia codice.')}
 }
 $('ecoLink').addEventListener('close',()=>{stopCamera();showQR=false;$('ecoCode').value='';$('ecoActions').replaceChildren()})
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stopCamera()})
 function draw(){
   const s=state(),area=$('ecoActions')
   area.replaceChildren()
   function button(label,fn){
     const b=document.createElement('button');b.type='button';b.className='sp-btn';b.textContent=label;b.onclick=fn;area.append(b)
   }
   $('ecoCode').hidden=true;$('ecoCode').value=s?.code||'';$('ecoCode').readOnly=!!s
   $('ecoHint').textContent=s?'Codice privato per collegare un altro dispositivo. Chi lo possiede può leggere e modificare le condizioni economiche.':'Sul PC aggiornato crea il QR. Sul telefono scegli Inquadra QR e consenti la fotocamera. Servono gli stessi clienti e contratti.'
   if(!s){
     button('Inquadra QR',scan)
     button('Crea QR su questo dispositivo',()=>{stopCamera();showQR=true;connect(true)})
     button('Collega con codice',()=>{stopCamera();if($('ecoCode').hidden){$('ecoCode').hidden=false;$('ecoCode').focus()}else connect(false)});return
   }
   button('Inquadra QR',scan)
   if(showQR)displayQR(s.code,area)
   button(showQR?'Nascondi QR':'Mostra QR',()=>{showQR=!showQR;draw()})
   button('Copia codice',async()=>{try{await navigator.clipboard.writeText(s.code);status('Codice copiato')}catch{$('ecoCode').hidden=false;$('ecoCode').select()}})
   button('Sincronizza ora',refresh)
   button('Scollega questo dispositivo',()=>{
     if(busy||!confirm('Disattivare la sincronizzazione qui? I dati locali restano disponibili.'))return
     stop?.();showQR=false;localStorage.removeItem(storage);problems=[];listen();draw()
   })
   const info=document.createElement('p');info.textContent='Clienti assenti o contratti diversi richiedono un allineamento separato. Nessun archivio completo viene sostituito.';area.append(info)
   for(const {id,l,r,mismatch} of problems){
     const c=clients.find(c=>String(c.id)===id)
     if(!c)continue
     const label=document.createElement('p');label.textContent=[c.nome,c.cognome,mismatch?'· Contratti diversi':'· Modifiche diverse'].join(' ');area.append(label)
     if(mismatch||!r)continue
     for(const remote of [false,true]){
       const cents=(remote?r:l).value.economia?.cents
       button((remote?'Usa cloud':'Usa locale')+(cents==null?'':' · '+(cents/100).toFixed(2)+' €'),()=>{
         if(busy||state()?.code!==s.code||!confirm('Sostituire le condizioni economiche e lo storico economico di questa scheda con la versione scelta?'))return
         if(!same(entries(local()).get(id),l))return refresh()
         const base=new Map(state().base);base.set(id,remote?l:r)
         localStorage.setItem(storage,json({code:s.code,base:[...base]}));refresh()
       })
     }
   }
 }
 window.openEcoLink=()=>{closeSyncPopup();draw();$('ecoLink').showModal();$('ecoLink').scrollTop=0}
 window.syncEconomics=refresh
 $('ecDialog').addEventListener('close',refresh)
 new MutationObserver(()=>{if(!editing())refresh()}).observe($('modal-new-client'),{attributes:true,attributeFilter:['class']})
 window.addEventListener('online',listen)
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})
 window.addEventListener('storage',e=>{if(e.key===storage&&JSON.parse(e.oldValue||'null')?.code!==state()?.code)listen()})
 listen()
}
