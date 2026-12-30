const $=id=>document.getElementById(id);
const P={hq:[1080,60,18,'medium'],p60:[1080,60,18,'fast'],p30:[1080,30,18,'medium'],max:[1080,60,16,'slow'],small:[1080,30,23,'medium'],copy:[1080,0,17,'medium']};
let id=null,xhr=null,timer=null,source=null;
const mb=b=>(b/1048576).toFixed(1)+' MB';
const rows=(el,o)=>el.replaceChildren(...Object.entries(o).flatMap(([k,v])=>['dt','dd'].map((t,n)=>Object.assign(document.createElement(t),{textContent:n?v:k}))));
const facts=i=>({Size:mb(i.size),Duration:i.duration.toFixed(1)+' s',Resolution:`${i.width} × ${i.height}`,'Frame rate':i.fps+' FPS',Codec:i.codec.toUpperCase(),Audio:i.audio?`${i.audio.toUpperCase()}, ${i.rate/1000} kHz, ${i.channels} ch`:'None'});
async function api(url,opt){const r=await fetch(url,opt),d=await r.json();if(!r.ok)throw Error(d.error);return d}
const fail=m=>{$('error').textContent=m;$('working').hidden=true;$('go').disabled=!id};
function show(src){$('player').src=src;$('player').hidden=false;$('empty').hidden=true}
function reset(){clearTimeout(timer);xhr?.abort();if(id)fetch('/api/jobs/'+id,{method:'DELETE'});id=source=null;sessionStorage.removeItem('job');
  $('player').removeAttribute('src');$('player').hidden=true;$('empty').hidden=false;$('done').hidden=$('working').hidden=true;
  $('info').replaceChildren();$('error').textContent='';$('file').value='';$('go').disabled=true;$('go').hidden=false}
function take(file){
  if(!file)return;reset();
  if(file.size>500*1048576)return fail('That file is over 500 MB. Choose a smaller one.');
  if(!/^video\//.test(file.type)&&!/\.(mkv|mov|mp4|webm|avi|ts|m4v)$/i.test(file.name))return fail('Choose a video file.');
  source=URL.createObjectURL(file);show(source);rows($('info'),{File:file.name,Size:mb(file.size)});
  $('working').hidden=false;xhr=new XMLHttpRequest();xhr.open('POST','/api/upload');
  xhr.upload.onprogress=e=>{const p=e.loaded/e.total*100;$('bar').value=p;$('status').textContent=p<100?`Uploading ${p.toFixed(0)}%`:'Analyzing source'};
  xhr.onerror=()=>fail('Upload was interrupted. Choose the file again.');
  xhr.onload=()=>{let d;try{d=JSON.parse(xhr.response)}catch{return fail('Upload failed. Try again.')}
    if(xhr.status>200)return fail(d.error);id=d.id;sessionStorage.setItem('job',id);
    rows($('info'),{File:file.name,...facts(d.info)});$('working').hidden=true;$('go').disabled=false};
  xhr.send(file);
}
async function poll(){
  try{const j=await api('/api/jobs/'+id);
    if(j.state==='running'){$('working').hidden=false;$('go').hidden=true;$('bar').value=j.pct;
      const left=j.speed?Math.ceil(j.info.duration*(1-j.pct/100)/j.speed):0;
      $('status').textContent=`${j.pct<1?'Preparing encoding':j.pct>=99?'Finalizing MP4':'Transcoding video and audio'} ${j.pct.toFixed(0)}%${j.speed?`, ${j.speed}× speed, about ${left} s left`:''}. Source: ${j.info.width} × ${j.info.height}, ${j.info.fps} FPS, ${mb(j.info.size)}`;
      timer=setTimeout(poll,800)}
    else if(j.state==='done'){$('working').hidden=true;$('go').hidden=true;$('done').hidden=false;$('player').classList.remove('crop');
      show('/api/download/'+id);$('download').href=`/api/download/${id}?dl=1`;
      rows($('out'),{...facts(j.result),'Original size':mb(j.info.size),'Size change':((j.result.size/j.info.size-1)*100).toFixed(0)+'%','Took':j.took.toFixed(1)+' s'})}
    else if(j.state==='error'){$('go').hidden=false;fail(j.error)}
    else{$('go').disabled=false;rows($('info'),facts(j.info))}
  }catch(e){fail(e.message)}
}
$('go').onclick=async()=>{$('go').disabled=true;$('error').textContent='';
  const s=Object.fromEntries(['preset','res','fps','aspect','codec','crf','vbr','abr','speed'].map(k=>[k,$(k).value]));
  try{await api('/api/jobs/'+id,{method:'POST',body:JSON.stringify(s)});poll()}catch(e){fail(e.message)}};
$('cancel').onclick=async()=>{if(!id)return reset();clearTimeout(timer);await fetch(`/api/jobs/${id}?cancel`,{method:'DELETE'});$('working').hidden=true;$('go').hidden=false;$('go').disabled=false};
$('preset').onchange=e=>{const [r,f,c,s]=P[e.target.value];Object.assign($('res'),{value:r});$('fps').value=f;$('crf').value=c;$('speed').value=s;$('vbr').value=0};
$('aspect').onchange=e=>$('player').classList.toggle('crop',e.target.value==='crop');
$('file').onchange=e=>take(e.target.files[0]);$('again').onclick=reset;
const st=$('stage');st.ondragover=e=>{e.preventDefault();st.classList.add('over')};st.ondragleave=()=>st.classList.remove('over');
st.ondrop=e=>{e.preventDefault();st.classList.remove('over');take(e.dataTransfer.files[0])};
if(id=sessionStorage.getItem('job'))poll();
