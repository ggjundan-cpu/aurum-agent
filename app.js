const MODELS=["claude-opus-5.5","claude-fable-5.2","gpt-6.2-astra","gpt-6.2-sol","gemini-4-carbon","kimi-k3.1-pro","glm-5.4","qwen4-max","deepseek-v4.1-flash-1017"];
const $=s=>document.querySelector(s);
function toast(t){const d=document.createElement("div");d.className="toast";d.textContent=t;document.body.append(d);setTimeout(()=>d.remove(),4200)}
let model=localStorage.model||"kimi-k3.1-pro",mode="fast",pin=null,hist=[],busy=false;
const audio=$("#bgm");audio.volume=0;let sndOn=true;
const bg=$("#bg");
bg.querySelector("source:last-child").addEventListener("error",()=>toast("Video latar gagal dimuat. Taruh file di media/bg.mp4"));
audio.querySelector("source:last-child").addEventListener("error",()=>toast("Musik gagal dimuat. Taruh file di media/music.mp3"));
function fade(to){const s=setInterval(()=>{audio.volume=Math.max(0,Math.min(.55,audio.volume+(to>audio.volume?.02:-.02)));if(Math.abs(audio.volume-to)<.02){audio.volume=to;clearInterval(s)}},80)}
const api=async id=>(await fetch("/api/result"+(id?"?id="+id:""))).json();
async function quota(){try{const j=await api();if(j.limit)$("#q").textContent=`Build hari ini: ${j.left}/${j.limit}`}catch{}}

const rail=$("#rail"),tabs=[...$("#tabs").children];
const goto=i=>rail.scrollTo({left:i*rail.clientWidth,behavior:"smooth"});
tabs.forEach((b,i)=>b.onclick=()=>goto(i));$("#go").onclick=()=>goto(1);
rail.addEventListener("scroll",()=>{const i=Math.round(rail.scrollLeft/rail.clientWidth);tabs.forEach((b,k)=>b.classList.toggle("on",k===i))},{passive:true});

$("#enter").onclick=()=>{
  $("#gate").classList.add("out");$("#shade").style.background="linear-gradient(180deg,rgba(24,20,34,.3),rgba(24,20,34,.7))";
  bg.play().catch(()=>{});audio.play().then(()=>fade(.55)).catch(()=>{$("#snd").textContent="Suara: mati"});
  if(!hist.length)say("a","Halo, saya Aurum. Game atau aplikasi apa yang ingin kamu buat? Ceritakan idenya sebebas mungkin, nanti saya bantu rapikan lewat beberapa pertanyaan.");
};
$("#snd").onclick=()=>{sndOn=!sndOn;$("#snd").textContent="Suara: "+(sndOn?"nyala":"mati");if(sndOn){audio.play().catch(()=>{});fade(.55)}else fade(0)};
document.querySelectorAll("[data-mode]").forEach(b=>b.onclick=()=>{mode=b.dataset.mode;document.querySelectorAll("[data-mode]").forEach(x=>x.classList.toggle("on",x===b))});

function paint(){$("#mbtn").textContent="Model: "+model;$("#ml").innerHTML=MODELS.map(m=>`<button class="opt ${m===model?"on":""}" data-m="${m}"><span>${m}</span><span>${m===model?"dipakai":""}</span></button>`).join("");$("#ml").querySelectorAll(".opt").forEach(b=>b.onclick=()=>{model=b.dataset.m;localStorage.model=model;paint();$("#mm").classList.remove("show")})}
$("#mbtn").onclick=()=>$("#mm").classList.add("show");$("#mm").onclick=e=>e.target.id==="mm"&&$("#mm").classList.remove("show");paint();quota();

const esc=s=>s.replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]));
const fmt=s=>esc(s).replace(/```(?:\w+)?\n([\s\S]*?)```/g,"<pre>$1</pre>").replace(/`([^`]+)`/g,"<code>$1</code>").replace(/\*\*([^*]+)\*\*/g,"<b>$1</b>");
function say(k,t){const d=document.createElement("div");d.className="m "+k;d.innerHTML=fmt(t);$("#log").append(d);$("#log").scrollTop=1e9}

async function send(text){
  busy=true;hist.push({role:"user",content:text});say("u",text);
  const id=crypto.randomUUID(),st=$("#st");st.hidden=false;st.innerHTML='<span class="dots"><i></i><i></i><i></i></span><span id="sx">Menghubungi AI</span>';
  try{
    await fetch("/.netlify/functions/chat-background",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,model,mode,pin,messages:hist})});
    for(let i=0;i<450;i++){
      await new Promise(r=>setTimeout(r,2000));
      const j=await api(id);
      if(j.stage&&$("#sx"))$("#sx").textContent=j.stage;
      if(j.status==="done"){pin=j.pin;hist.push({role:"assistant",content:j.text});say("a",j.text);if(j.apkUrl){$("#dla").href=j.apkUrl;$("#dl").style.display="flex";quota()}break}
      if(j.status==="error"){if(j.pin!=null)pin=j.pin;hist.pop();say("e",j.error);break}
    }
  }catch{hist.pop();say("e","Tidak bisa terhubung ke server. Pastikan halaman dibuka dari alamat Netlify, bukan dari file lokal.")}
  st.hidden=true;busy=false;
}
$("#f").onsubmit=e=>{e.preventDefault();const t=$("#t").value.trim();if(!t||busy)return;$("#t").value="";send(t)};
$("#t").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();$("#f").requestSubmit()}});

addEventListener("pointermove",e=>{const r=document.querySelector(".rig");r.style.setProperty("--ry",(e.clientX/innerWidth-.5)*40+"deg");r.style.setProperty("--rx",-(e.clientY/innerHeight-.5)*40+"deg")});

const c=$("#dust"),x=c.getContext("2d");let P=[];
const size=()=>{c.width=innerWidth;c.height=innerHeight};size();addEventListener("resize",size);
for(let i=0;i<46;i++)P.push({x:Math.random()*innerWidth,y:Math.random()*innerHeight,r:Math.random()*1.8+.4,v:Math.random()*.25+.05,a:Math.random()*.5+.2});
(function tick(){x.clearRect(0,0,c.width,c.height);for(const p of P){p.y-=p.v;if(p.y<-5){p.y=c.height+5;p.x=Math.random()*c.width}x.fillStyle=`rgba(232,194,122,${p.a})`;x.beginPath();x.arc(p.x,p.y,p.r,0,7);x.fill()}requestAnimationFrame(tick)})();
