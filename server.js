const http=require('http'),fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto');
const {spawn,execFile}=require('child_process');
const PORT=process.env.PORT||3000, MAX=500*1024*1024, TTL=30*60e3, SLOTS=+process.env.MAX_JOBS||2;
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'it-')), jobs=new Map();
const SAFE=['-protocol_whitelist','file,pipe','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,mpeg,flv,asf'];
const json=(r,c,d)=>{r.writeHead(c,{'Content-Type':'application/json'});r.end(JSON.stringify(d))};
const drop=id=>{const j=jobs.get(id);if(!j)return;j.proc?.kill('SIGKILL');fs.rm(j.in,{force:true},()=>{});fs.rm(j.out,{force:true},()=>{});jobs.delete(id)};
setInterval(()=>jobs.forEach((j,id)=>!j.proc&&Date.now()-j.at>TTL&&drop(id)),60e3);

const probe=f=>new Promise((ok,no)=>execFile('ffprobe',['-v','error',...SAFE,'-show_format','-show_streams','-of','json',f],(e,o)=>{
  if(e)return no(Error('This file format is not supported or the file is damaged.'));
  const d=JSON.parse(o),v=d.streams.find(s=>s.codec_type==='video'),a=d.streams.find(s=>s.codec_type==='audio');
  if(!v)return no(Error('No video track found.'));
  const rot=Math.abs(+(v.side_data_list?.find(x=>'rotation'in x)?.rotation||0))%180===90;
  const [n,m]=v.avg_frame_rate.split('/');
  ok({width:rot?v.height:v.width,height:rot?v.width:v.height,fps:+(n/m||30).toFixed(2),codec:v.codec_name,pix:v.pix_fmt,
      duration:+d.format.duration||0,size:+d.format.size,audio:a?a.codec_name:null,
      rate:a?+a.sample_rate:0,channels:a?a.channels:0})}));

function args(j,s){
  const i=j.info, pick=(v,list,d)=>list.includes(v)?v:d;
  const a=['-y','-hide_banner','-nostats','-progress','pipe:1',...SAFE,'-i',j.in,'-map','0:v:0','-map','0:a:0?'];
  if(s.preset==='copy'&&i.codec==='h264'&&i.pix==='yuv420p'&&(!i.audio||i.audio==='aac'))
    return [...a,'-c','copy','-movflags','+faststart',j.out];
  const short=pick(+s.res,[720,1080,2160],1080), long={720:1280,1080:1920,2160:3840}[short];
  const crop=s.aspect==='crop', tall=crop||s.aspect==='pad'||i.height>=i.width;
  const W=tall?short:long,H=tall?long:short, vf=['scale=trunc(iw*sar/2)*2:ih','setsar=1'];
  if(crop)vf.push("crop='trunc(min(iw,ih*9/16)/2)*2':'trunc(min(ih,iw*16/9)/2)*2'");
  if(s.preset!=='copy')vf.push(`scale='min(${W},iw)':'min(${H},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`);
  else vf.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
  if(s.aspect==='pad')vf.push(`pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2`);
  const cap=pick(+s.fps,[30,60],0), fps=cap&&i.fps>cap+.5?cap:i.fps;
  if(fps!==i.fps)vf.push('fps='+cap);
  const hevc=s.codec==='h265';
  a.push('-vf',vf.join(','),'-c:v',hevc?'libx265':'libx264','-pix_fmt','yuv420p','-preset',pick(s.speed,['veryfast','fast','medium','slow'],'medium'));
  const br=Math.min(Math.max(+s.vbr||0,0),80);
  if(br)a.push('-b:v',br+'M','-maxrate',br*1.5+'M','-bufsize',br*2+'M');
  else a.push('-crf',String(Math.min(Math.max(+s.crf||18,14),30)));
  if(hevc)a.push('-tag:v','hvc1');
  else{a.push('-profile:v','high');if(short<=1080&&fps<=60.5)a.push('-level','4.2')}
  return [...a,'-c:a','aac','-b:a',pick(+s.abr,[128,192,256,320],320)+'k','-ar','48000','-ac','2','-movflags','+faststart',j.out];
}

function run(j,s){
  j.state='running';j.pct=0;j.error=null;j.start=Date.now();
  const p=j.proc=spawn('ffmpeg',args(j,s));let buf='',err='';
  p.stdout.on('data',d=>{buf+=d;const l=buf.split('\n');buf=l.pop();for(const x of l){const [k,v]=x.split('=');
    if(k==='out_time_us'&&j.info.duration)j.pct=Math.min(99,Math.max(0,v/1e4/j.info.duration))||j.pct;
    if(k==='speed')j.speed=parseFloat(v)||0}});
  p.stderr.on('data',d=>err=(err+d).slice(-600));
  p.on('error',()=>{j.state='error';j.error='FFmpeg is not installed on the server.';j.proc=null});
  p.on('close',async c=>{if(!j.proc||j.proc!==p)return;
    try{if(c)throw Error('Encoding failed. '+err.trim().split('\n').pop());
      j.result=await probe(j.out);j.took=(Date.now()-j.start)/1000;j.pct=100;j.state='done';fs.rm(j.in,{force:true},()=>{})}
    catch(e){j.state='error';j.error=e.message}
    j.proc=null;j.at=Date.now()});
}

function upload(req,res){
  if(+req.headers['content-length']>MAX)return json(res,413,{error:'The limit is 500 MB.'});
  if(jobs.size>=20)return json(res,503,{error:'Server is full. Try again shortly.'});
  const id=crypto.randomUUID(),j={in:path.join(TMP,id+'.src'),out:path.join(TMP,id+'.mp4'),at:Date.now(),state:'ready'};
  const f=fs.createWriteStream(j.in);let n=0;
  const fail=()=>{f.destroy();fs.rm(j.in,{force:true},()=>{})};
  req.on('data',d=>{if((n+=d.length)>MAX){fail();req.destroy()}});
  req.on('aborted',fail);f.on('error',()=>{fail();json(res,500,{error:'Server could not save the file.'})});
  req.pipe(f);
  f.on('finish',async()=>{if(!req.complete)return fail();
    try{j.info=await probe(j.in);jobs.set(id,j);json(res,200,{id,info:j.info})}catch(e){fail();json(res,415,{error:e.message})}});
}

http.createServer((req,res)=>{
  const u=new URL(req.url,'http://x'),[,a,b,id]=u.pathname.split('/');
  if(a==='api'){
    if(b==='upload'&&req.method==='POST')return upload(req,res);
    const j=jobs.get(id);if(!j)return json(res,404,{error:'This file has expired. Upload it again.'});
    if(b==='download'&&j.state==='done'){
      const size=fs.statSync(j.out).size,m=/bytes=(\d*)-(\d*)/.exec(req.headers.range||'');
      let s=0,e=size-1;if(m){if(m[1]){s=+m[1];if(m[2])e=Math.min(+m[2],e)}else s=Math.max(0,size-m[2])}
      if(s>e){res.writeHead(416);return res.end()}
      const h={'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':e-s+1};
      if(m)h['Content-Range']=`bytes ${s}-${e}/${size}`;
      if(u.searchParams.has('dl'))h['Content-Disposition']='attachment; filename="infinity-transcode.mp4"';
      res.writeHead(m?206:200,h);return fs.createReadStream(j.out,{start:s,end:e}).pipe(res)}
    if(req.method==='DELETE'){if(u.searchParams.has('cancel')&&j.proc){j.proc.kill('SIGKILL');j.proc=null;j.state='ready';fs.rm(j.out,{force:true},()=>{})}else drop(id);return json(res,200,{})}
    if(req.method==='POST'){
      if(j.proc||!fs.existsSync(j.in))return json(res,409,{error:'Already processed. Upload the file again.'});
      if([...jobs.values()].filter(x=>x.proc).length>=SLOTS)return json(res,429,{error:'Encoder is busy. Try again in a minute.'});
      let body='';req.on('data',d=>{body+=d;if(body.length>4000)req.destroy()});
      return req.on('end',()=>{try{run(j,JSON.parse(body));json(res,202,{})}catch{json(res,400,{error:'Invalid settings.'})}})}
    const {state,pct,speed,error,result,took,info}=j;return json(res,200,{state,pct,speed,error,result,took,info});
  }
  const name=u.pathname==='/'?'index.html':path.basename(u.pathname),f=path.join(__dirname,'public',name);
  fs.readFile(f,(e,d)=>{if(e){res.writeHead(404);return res.end()}
    res.writeHead(200,{'Content-Type':{'.html':'text/html; charset=utf-8','.js':'text/javascript','.jpg':'image/jpeg','.json':'application/manifest+json'}[path.extname(f)]});res.end(d)});
}).listen(PORT,()=>console.log('http://localhost:'+PORT)).requestTimeout=0;
