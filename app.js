const MODELS=["claude-opus-5.5","claude-fable-5.2","gpt-6.2-astra","gpt-6.2-sol","gemini-4-carbon","kimi-k3.1-pro","glm-5.4","qwen4-max","deepseek-v4.1-flash-1017"];
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
function toast(t){const d=document.createElement("div");d.className="toast";d.textContent=t;document.body.append(d);setTimeout(()=>d.remove(),4200)}

let model=MODELS.includes(localStorage.model)?localStorage.model:"kimi-k3.1-pro",mode="fast",pin=null,hist=[],busy=false;

/* ===== Media latar ===== */
const audio=$("#bgm"),bg=$("#bg");audio.volume=0;let sndOn=true;
bg.querySelector("source:last-child").addEventListener("error",()=>toast("Video latar gagal dimuat. Taruh file di media/bg.mp4"));
audio.querySelector("source:last-child").addEventListener("error",()=>toast("Musik gagal dimuat. Taruh file di media/music.mp3"));
let fadeT;function fade(to){clearInterval(fadeT);fadeT=setInterval(()=>{audio.volume=Math.max(0,Math.min(.55,audio.volume+(to>audio.volume?.02:-.02)));if(Math.abs(audio.volume-to)<.02){audio.volume=to;clearInterval(fadeT);if(!to)audio.pause()}},80)}
function setSnd(on){sndOn=on;$("#snd").classList.toggle("off",!on);$("#snd").setAttribute("aria-label",on?"Matikan suara":"Nyalakan suara")}
$("#snd").onclick=()=>{setSnd(!sndOn);if(sndOn){audio.play().then(()=>fade(.55)).catch(()=>setSnd(false))}else fade(0)};

$("#enter").onclick=()=>{
  $("#gate").classList.add("out");
  $("#shade").style.background="linear-gradient(180deg,rgba(20,17,28,.45),rgba(20,17,28,.78))";
  bg.play().catch(()=>{});audio.play().then(()=>fade(.55)).catch(()=>setSnd(false));
};

/* ===== Navigasi antar tampilan (transisi 3D, tanpa geser samping) ===== */
const views={home:$("#v-home"),chat:$("#v-chat"),dev:$("#v-dev")};
let cur="home";
function show(name,push=true){
  if(!views[name])name="home";
  $$("#nav button").forEach(b=>b.classList.toggle("on",b.dataset.go===name));
  if(name===cur)return;
  const old=views[cur];old.classList.add("leave");old.classList.remove("on");
  setTimeout(()=>old.classList.remove("leave"),700);
  views[name].classList.add("on");views[name].scrollTop=0;cur=name;
  if(push)history.replaceState(null,"",name==="home"?location.pathname:"#"+name);
  if(name==="chat")setTimeout(()=>$("#t").focus({preventScroll:true}),400);
}
$$("[data-go]").forEach(b=>b.addEventListener("click",()=>show(b.dataset.go)));
document.querySelector('a[href="#cara"]').onclick=e=>{e.preventDefault();$("#cara").scrollIntoView({behavior:"smooth"})};
show((location.hash||"").slice(1)||"home",false);

/* ===== Efek 3D ===== */
const rig=$("#rig");
function tiltRig(nx,ny){if(cur!=="home"||reduce)return;rig.style.setProperty("--ry",nx*28+"deg");rig.style.setProperty("--rx",-ny*22+"deg")}
addEventListener("pointermove",e=>tiltRig(e.clientX/innerWidth-.5,e.clientY/innerHeight-.5),{passive:true});
addEventListener("deviceorientation",e=>{if(e.gamma!=null)tiltRig(Math.max(-.5,Math.min(.5,e.gamma/60)),Math.max(-.5,Math.min(.5,(e.beta-45)/60)))});
$$(".tilt").forEach(el=>{
  el.addEventListener("pointermove",e=>{if(reduce||e.pointerType==="touch")return;const r=el.getBoundingClientRect();el.style.setProperty("--ty",((e.clientX-r.left)/r.width-.5)*10+"deg");el.style.setProperty("--tx",-((e.clientY-r.top)/r.height-.5)*10+"deg")});
  el.addEventListener("pointerleave",()=>{el.style.setProperty("--tx","0deg");el.style.setProperty("--ty","0deg")});
});

/* ===== API & kuota ===== */
const api=async id=>{const r=await fetch("/api/result"+(id?"?id="+id:""),{cache:"no-store"});if(!r.ok)throw new Error(r.status);return r.json()};
async function quota(){try{const j=await api();if(j.limit)$("#q").textContent=`Build: ${j.left}/${j.limit}`}catch{}}

/* ===== Model & mode ===== */
function paint(){
  $("#mname").textContent=model;
  $("#ml").innerHTML=MODELS.map(m=>`<button class="opt ${m===model?"on":""}" data-m="${m}"><span>${m}</span>${m===model?"<em>Dipakai</em>":""}</button>`).join("");
  $$("#ml .opt").forEach(b=>b.onclick=()=>{model=b.dataset.m;localStorage.model=model;paint();$("#mm").classList.remove("show")});
}
$("#mbtn").onclick=()=>$("#mm").classList.add("show");
$("#mmx").onclick=()=>$("#mm").classList.remove("show");
$("#mm").onclick=e=>e.target.id==="mm"&&$("#mm").classList.remove("show");
addEventListener("keydown",e=>e.key==="Escape"&&$("#mm").classList.remove("show"));
$$("[data-mode]").forEach(b=>b.onclick=()=>{mode=b.dataset.mode;$$("[data-mode]").forEach(x=>x.classList.toggle("on",x===b))});
paint();quota();

/* ===== Render pesan ===== */
const esc=s=>s.replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]));
const inline=s=>s.replace(/`([^`]+)`/g,"<code>$1</code>").replace(/\*\*([^*]+)\*\*/g,"<b>$1</b>").replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g,"$1<i>$2</i>");
function md(src){
  let out="";
  src.split(/```[\w+-]*\n?([\s\S]*?)```/g).forEach((part,i)=>{
    if(i%2){out+=`<pre><code>${esc(part.replace(/\n$/,""))}</code></pre>`;return}
    let list=null,para=[];
    const fp=()=>{if(para.length){out+=`<p>${inline(para.join("<br>"))}</p>`;para=[]}};
    const fl=()=>{if(list){out+=`<${list.t}${list.s&&list.s!=="1"?` start="${list.s}"`:""}>${list.items.map(x=>`<li>${inline(x)}</li>`).join("")}</${list.t}>`;list=null}};
    for(const raw of esc(part).split("\n")){
      const l=raw.trim();let m;
      if(!l){fp();fl();continue}
      if(list&&/^\s{2,}/.test(raw)){list.items[list.items.length-1]+="<br>"+l;continue}
      if((m=l.match(/^#{1,6}\s+(.*)/))){fp();fl();out+=`<h5>${inline(m[1])}</h5>`;continue}
      if((m=l.match(/^[-*•]\s+(.*)/))){fp();if(list&&list.t!=="ul")fl();list=list||{t:"ul",items:[]};list.items.push(m[1]);continue}
      if((m=l.match(/^(\d+)[.)]\s+(.*)/))){fp();if(list&&list.t!=="ol")fl();list=list||{t:"ol",items:[],s:m[1]};list.items.push(m[2]);continue}
      fl();para.push(l);
    }
    fp();fl();
  });
  return out;
}

const log=$("#log");
const down=()=>log.scrollTo({top:log.scrollHeight,behavior:reduce?"auto":"smooth"});
const avatar=()=>'<span class="avatar"><i></i><i></i></span>';
function row(k){$("#empty")?.remove();const r=document.createElement("div");r.className="row "+k;r.innerHTML=(k==="u"?"":avatar())+'<div class="m"></div>';log.append(r);return r}
function say(k,t){const r=row(k),m=r.querySelector(".m");if(k==="u")m.textContent=t;else m.innerHTML=k==="a"?md(t):esc(t);down();return r}

function addMeta(m,text,secs,mdl){
  const d=document.createElement("div");d.className="meta";
  d.innerHTML=`<span>${esc(mdl)} · ${secs}s</span><button type="button">Salin</button>`;
  d.querySelector("button").onclick=e=>{navigator.clipboard?.writeText(text).then(()=>{e.target.textContent="Tersalin ✓";setTimeout(()=>e.target.textContent="Salin",1600)}).catch(()=>toast("Gagal menyalin"))};
  m.append(d);
}
function reveal(m,text,done){
  const html=md(text);
  if(reduce||text.length<40){m.innerHTML=html;return done()}
  const dur=Math.min(2200,text.length*6),t0=performance.now();m.classList.add("caret");
  (function step(now){const p=Math.min(1,(now-t0)/dur);m.textContent=text.slice(0,Math.ceil(text.length*p));m.style.whiteSpace="pre-wrap";log.scrollTop=log.scrollHeight;
    if(p<1)return requestAnimationFrame(step);m.classList.remove("caret");m.style.whiteSpace="";m.innerHTML=html;done()})(t0);
}

/* ===== Kartu status "AI sedang bekerja" ===== */
const STEPS=[["send","Mengirim pesan"],["prep","Menyiapkan agen AI"],["write","Berpikir & menyusun jawaban"],["audit","Mengaudit & menyempurnakan"]];
const THINK=["Aurum sedang berpikir…","Memahami kebutuhanmu…","Menimbang beberapa pendekatan…","Menyusun jawaban…","Merapikan penjelasan…"];
const TITLE={send:"Mengirim pesan…",prep:"Menyiapkan agen AI…",audit:"Mengaudit & menyempurnakan jawaban…"};
function workCard(deep){
  const r=row("a work-row");r.querySelector(".avatar").classList.add("busy");
  const m=r.querySelector(".m");m.classList.add("work");
  m.innerHTML=`<div class="wk-h"><b>Mengirim pesan…</b><span class="wk-t">0:00</span></div>
  <ol class="wk-steps">${STEPS.filter(s=>deep||s[0]!=="audit").map(s=>`<li data-s="${s[0]}">${s[1]}</li>`).join("")}</ol>
  <div class="wk-d"></div><div class="skel"><i></i><i></i><i></i></div>`;
  const t0=Date.now(),title=m.querySelector(".wk-h b");let step="send",stepAt=Date.now();
  const tick=setInterval(()=>{
    const s=Math.floor((Date.now()-t0)/1000);m.querySelector(".wk-t").textContent=`${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`;
    if(step==="write")title.textContent=THINK[Math.floor((Date.now()-stepAt)/4500)%THINK.length];
  },500);
  down();
  return{
    el:r,
    set(k,detail){
      if(k!==step){step=k;stepAt=Date.now()}
      const lis=[...m.querySelectorAll(".wk-steps li")],idx=lis.findIndex(l=>l.dataset.s===k);
      lis.forEach((l,i)=>{l.classList.toggle("done",i<idx);l.classList.toggle("on",i===idx)});
      if(k!=="write")title.textContent=TITLE[k]||title.textContent;else if(Date.now()-stepAt<600)title.textContent=THINK[0];
      const d=m.querySelector(".wk-d"),retry=detail&&/percobaan ([2-9])/.test(detail);
      d.textContent=retry?`Server AI sedang sibuk — mencoba ulang (${detail})`:(detail||"");d.classList.toggle("warn",!!retry);
    },
    secs:()=>Math.round((Date.now()-t0)/1000),
    stop(){clearInterval(tick);r.remove()}
  };
}
function setBusy(on){
  busy=on;$("#sendb").disabled=on;$("#avatar").classList.toggle("busy",on);
  $("#presence").classList.toggle("busy",on);$("#presence em").textContent=on?"Sedang bekerja…":"Siap membantu";
}
function stepOf(j){
  if(j.step)return j.step;
  if(j.status==="working")return /audit/i.test(j.stage||"")?"audit":"write";
  return "prep";
}
function detailOf(j){if(j.detail)return j.detail;const m=(j.stage||"").match(/\(([^)]+)\)/);return m?m[1]:""}

/* ===== Kirim pesan ===== */
async function send(text){
  setBusy(true);hist.push({role:"user",content:text});say("u",text);
  const id=crypto.randomUUID(),usedModel=model,card=workCard(mode==="deep");card.set("send");
  let finished=false;
  try{
    const r=await fetch("/.netlify/functions/chat-background",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,model,mode,pin,messages:hist})});
    if(!r.ok&&r.status!==202)throw new Error("send "+r.status);
    card.set("prep","Agen sedang dibangunkan");
    for(let i=0;i<600&&!finished;i++){
      await new Promise(r=>setTimeout(r,1500));
      let j;try{j=await api(id)}catch{continue}
      if(j.status==="working"||j.status==="waiting")card.set(stepOf(j),j.status==="waiting"?"Menunggu giliran server":detailOf(j));
      if(j.status==="done"){
        finished=true;pin=j.pin;hist.push({role:"assistant",content:j.text});
        const secs=card.secs();card.stop();
        const rr=row("a"),m=rr.querySelector(".m");
        reveal(m,j.text,()=>{addMeta(m,j.text,secs,j.model||usedModel);down()});
        if(j.apkUrl){$("#dla").href=j.apkUrl;$("#dl").style.display="flex";quota()}
      }else if(j.status==="error"){
        finished=true;if(j.pin!=null)pin=j.pin;hist.pop();card.stop();say("e",j.error);
      }
    }
    if(!finished){card.stop();hist.pop();say("e","Waktu tunggu habis. Server AI terlalu lama merespons, coba kirim lagi.")}
  }catch{
    if(!finished){card.stop();hist.pop();say("e","Tidak bisa terhubung ke server. Pastikan halaman dibuka dari alamat Netlify, bukan dari file lokal.")}
  }
  setBusy(false);
}

const ta=$("#t");
const grow=()=>{ta.style.height="auto";ta.style.height=Math.min(ta.scrollHeight,160)+"px"};
ta.addEventListener("input",grow);
$("#f").onsubmit=e=>{e.preventDefault();const t=ta.value.trim();if(!t||busy)return;ta.value="";grow();send(t)};
ta.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();$("#f").requestSubmit()}});
$$(".sugg button").forEach(b=>b.onclick=()=>{if(!busy)send(b.textContent)});

/* ===== Partikel debu emas ===== */
const c=$("#dust"),x=c.getContext("2d");let P=[];
const size=()=>{c.width=innerWidth;c.height=innerHeight};size();addEventListener("resize",size);
for(let i=0;i<46;i++)P.push({x:Math.random()*innerWidth,y:Math.random()*innerHeight,r:Math.random()*1.8+.4,v:Math.random()*.25+.05,a:Math.random()*.5+.2});
(function tick(){x.clearRect(0,0,c.width,c.height);for(const p of P){p.y-=p.v;if(p.y<-5){p.y=c.height+5;p.x=Math.random()*c.width}x.fillStyle=`rgba(232,194,122,${p.a})`;x.beginPath();x.arc(p.x,p.y,p.r,0,7);x.fill()}if(!reduce)requestAnimationFrame(tick)})();
