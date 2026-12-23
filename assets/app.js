"use strict";
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const W=960,H=600,COLS=4,ROWS=3,ZW=W/COLS,ZH=H/ROWS;
const DIS=[["flood","Flood"],["earthquake","Earthquake"],["hurricane","Hurricane"],["wildfire","Wildfire"],["tsunami","Tsunami"]];
const DNAME=Object.fromEntries(DIS);
const SEV=["#34c98a","#f2c230","#f28a3a","#e5484d"];
const DMG=["No damage","Minor","Major","Destroyed"];
const LOSS_PCT=[0,.08,.4,.95];
const LVL=["","Minor","Moderate","Severe","Catastrophic"];
const PROTO={
 flood:["Watch river gauges, stage pumps and sandbags, and send local advisories.","Evacuate low-lying blocks, open shelters and switch off power in flooded streets.","Deploy boats and high-clearance vehicles, keep medical routes open and cut gas and power.","Full evacuation. Send swift-water rescue teams, boats and helicopters, set up a field hospital and supply clean water."],
 earthquake:["Inspect buildings for cracks, check gas lines and reassure residents.","Cordon off damaged buildings, run structural checks and open shelters for displaced households.","Start search and rescue in collapsed buildings, bring in heavy lifting gear and clear routes for ambulances.","Mobilize urban search and rescue teams and sniffer dogs, set up field hospitals and expect aftershocks."],
 hurricane:["Clear debris from roads, restore power and check roofs and windows.","Open shelters, remove fallen trees and distribute tarps and water.","Send chainsaw and clearing crews ahead of medical teams, restore comms and evacuate damaged homes.","Airlift the injured, deploy rescue teams by air and boat, stand up emergency comms and mass shelter."],
 wildfire:["Patrol for hotspots, keep fire breaks clear and warn residents of smoke.","Evacuate downwind streets, position engines at the fire edge and close roads.","Full evacuation of the zone, aerial water drops, medical stations for burns and smoke inhalation.","Evacuate and stay out. Attack from the air, protect exit routes, and deploy burn units and mass shelters."],
 tsunami:["Check the shoreline for debris and keep people away from the water.","Move residents inland, close coastal roads and open high-ground shelters.","Search flooded structures, deploy boats and clear debris from evacuation routes.","Full coastal evacuation. Run boat and air search and rescue, set up field hospitals inland and secure clean water."]
};
const MATRIX=[[.81,.52,.66,.44,.71],[.49,.79,.55,.51,.47],[.64,.53,.83,.46,.68],[.41,.50,.45,.84,.40],[.69,.46,.65,.43,.80]];
const MV_FACTOR=[1,1.06,.9];

const STORE_KEY="dac";
const store=Object.assign({seed:7,disaster:"flood",w:{res:1,com:.6,cut:.7},plv:4,mv:1,logged:false,user:"Guest",closureFeed:""},
  (()=>{try{return JSON.parse(sessionStorage.getItem(STORE_KEY)||"{}")}catch(e){return{}}})());
const save=()=>{try{sessionStorage.setItem(STORE_KEY,JSON.stringify(store))}catch(e){}};
const AUTH={user:null,checked:false};
let PAGE=document.body.dataset.page||"app";   /* reassigned by the client-side router */

/* ---------- server-backed account helpers ---------- */
async function authFetch(path,body,method){
  const opt={method:method||(body===undefined?"GET":"POST"),credentials:"same-origin",headers:{}};
  if(body!==undefined){opt.headers["Content-Type"]="application/json";opt.body=JSON.stringify(body)}
  const res=await fetch(path,opt);
  let data={};try{data=await res.json()}catch(e){}
  return{ok:res.ok,status:res.status,data:data};
}
async function refreshAuth(){
  try{
    const r=await authFetch("/api/auth/session");
    AUTH.checked=true;AUTH.user=r.ok&&r.data.ok?r.data.user:null;
  }catch(e){AUTH.checked=true;AUTH.user=null}
  store.logged=!!AUTH.user;
  store.user=AUTH.user?(AUTH.user.name||AUTH.user.username||AUTH.user.email):"Guest";
  save();
  return AUTH.user;
}
function authError(sel,msg,fields){
  const el=$(sel);if(el){el.textContent=msg;el.classList.add("on");clearTimeout(authError.t);authError.t=setTimeout(()=>el.classList.remove("on"),2600)}
  (fields||[]).forEach(f=>{const i=$(f);if(i)i.closest(".linp").classList.add("er");setTimeout(()=>{if(i)i.closest(".linp").classList.remove("er")},1600)});
}

const UI={view:"slider",sensor:"optical",sx:.5,zones:true,sel:null,roads:false,day:1,zoom:1,ox:0,oy:0,hz:-1,hb:-1,drag:null};
const RESCUE={zone:null,location:null,accuracy:null,updatedAt:0,source:"",gpsState:"off",gpsError:"",watch:null,picking:false,locationHistory:[],zoneHistory:[]};
let S=null,Z=[],G={pop:0,loss:0},CORR=0;
let BASE=null,BASE_LOAD=null,REAL_ROADS=null,ROADS_LOAD=null;
const img={pre:null,post:null};
const files={pre:null,post:null};
const ML={running:false};
const DAY_LBL=["Day 0","Day 1","Day 3","Day 7"];

/* ---------- helpers ---------- */
function rng(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const mk=()=>{const c=document.createElement("canvas");c.width=W;c.height=H;return c};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function toast(t){const e=$("#toast");if(!e)return;e.textContent=t;e.classList.add("on");clearTimeout(toast.t);toast.t=setTimeout(()=>e.classList.remove("on"),1800)}
function cover(g,im){const s=Math.max(W/im.width,H/im.height),w=im.width*s,h=im.height*s;g.drawImage(im,(W-w)/2,(H-h)/2,w,h)}
function countTo(el,to,suf){const red=matchMedia("(prefers-reduced-motion:reduce)").matches;const t0=performance.now(),dur=red?1:650;
  const step=t=>{const p=Math.min(1,(t-t0)/dur),e=1-Math.pow(1-p,3);el.textContent=Math.round(to*e)+suf;if(p<1)requestAnimationFrame(step)};
  requestAnimationFrame(step)}
const reduc=matchMedia("(prefers-reduced-motion:reduce)").matches;
const money=v=>v>=1e6?(v/1e6).toFixed(1)+"M":v>=1e3?(v/1e3).toFixed(0)+"k":String(Math.round(v));
const num=v=>Math.round(v).toLocaleString("en-US");

/* ---------- log-in guard ---------- */
function guard(){if(PAGE!=="index"&&PAGE!=="signup"&&!store.logged){location.replace("index.html")}}
function bootCommon(){
  const tb=$("#themeBtn");
  if(tb){const themes=["dark","light","hc"];
    const setTheme=t=>{const d=document.documentElement;d.dataset.theme=t;store.theme=t;save();tb.textContent=themes[(themes.indexOf(t)+1)%3]==="dark"?"Light mode":themes[(themes.indexOf(t)+1)%3]==="light"?"Dark mode":"High contrast"};
    tb.onclick=()=>setTheme(themes[(themes.indexOf(document.documentElement.dataset.theme)+1)%themes.length]||"light");
    setTheme(store.theme==="light"||store.theme==="hc"?store.theme:"dark");}
  $$("nav a[href]").forEach(a=>{const f=(a.getAttribute("href")||"").split("/").pop().split("#")[0];if(f===location.pathname.split("/").pop())a.classList.add("active")});
  const av=$("#avatar");if(av){
    av.textContent=(store.user||"G").trim()[0];
    const un=$("#userName");if(un)un.textContent=store.user;}
  const lo=$("#logoutBtn");if(lo)lo.onclick=async()=>{try{await authFetch("/api/auth/logout",{})}catch(e){};store.logged=false;store.user="Guest";AUTH.user=null;save();location.href="index.html"};
  const io=new IntersectionObserver(es=>es.forEach(x=>{if(x.isIntersecting)x.target.classList.add("vis")}),{threshold:.12});
  $$(".reveal").forEach(el=>io.observe(el));
  if(PAGE!=="index"&&!window.__escKeyBound){window.__escKeyBound=1;window.addEventListener("keydown",e=>{if(e.key==="Escape"){UI.sel=null;UI.zoom=1;UI.ox=UI.oy=0;syncView();updSel();}});}
  bootEarth();
}

/* Rotating earth backdrop (every page, sign-in included).
   Each page carries its own <video>, so a link click tears that element down and
   restarts the clip from 0:00, which visibly breaks the rotation. Deriving the
   playhead from the wall clock instead of from stored state makes the phase a pure
   function of time: whatever page you land on shows the rotation that should be
   showing at that instant, so navigation is seamless, two tabs stay in sync, and it
   needs no storage at all (so it also works when the pages are opened from disk). */
function bootEarth(){
  const v=document.querySelector(".earth video");
  if(!v||reduc)return;                  /* reduced motion: the still stands in */
  if(v.dataset.earthReady)return;       /* the router reboots pages; wire it only once */
  v.dataset.earthReady="1";
  const phase=()=>{
    if(!isFinite(v.duration)||v.duration<=0)return -1;
    return((Date.now()/1000)%v.duration+v.duration)%v.duration;
  };
  const align=()=>{const t=phase();if(t>=0){try{v.currentTime=t}catch(e){}}};
  align();
  const p=v.play();
  if(p&&p.catch)p.catch(()=>{});        /* autoplay refused: the still stays */
  if(v.readyState<1)v.addEventListener("loadedmetadata",align,{once:true});
  /* the first seek happens at loadedmetadata, but playback only truly begins once the
     media is buffered - re-align at that moment so the clock starts from zero drift */
  v.addEventListener("playing",align,{once:true});
  /* keep it on the clock, and self-heal if anything stalls or the browser evicts the
     media resource (which silently resets currentTime to 0) */
  setInterval(()=>{
    if(!isFinite(v.duration)||v.duration<=0)return;
    if(v.paused){const p=v.play();if(p&&p.catch)p.catch(()=>{});return}
    if(Math.abs(v.currentTime-phase())>0.2)align();
  },1000);
}

/* ---------- synthetic scene ---------- */
function setThumb(k,src){if(UI.silent)return;const el=$(k==="pre"?"#dropPre":"#dropPost");if(!el)return;try{el.querySelector("img").src=src;el.classList.add("has")}catch(e){}}
/* real satellite basemap + OSM roads */
const CITIES=[
[40.7128,-74.0060,19.0,1200],[34.0522,-118.2437,13.0,1400],[41.8781,-87.6298,9.5,950],[29.7604,-95.3698,7.0,1700],[25.7617,-80.1918,6.1,500],[47.6062,-122.3321,4.0,360],[37.7749,-122.4194,4.7,350],[42.3601,-71.0589,4.8,450],
[43.6532,-79.3832,6.2,900],[49.2827,-123.1207,2.6,250],[19.4326,-99.1332,21.8,1500],[20.6597,-103.3496,5.2,350],[4.7110,-74.0721,11.0,400],[-12.0464,-77.0428,10.9,700],[-33.4489,-70.6693,6.8,700],[-34.6037,-58.3816,15.2,2000],
[-23.5505,-46.6333,22.0,2000],[-22.9068,-43.1729,13.4,900],[-25.4284,-49.2733,3.4,350],[-15.7939,-47.8828,4.8,500],[-12.9777,-38.5016,3.9,300],[10.4806,-66.9036,2.9,350],[6.2442,-75.5812,4.0,300],[-0.1807,-78.4678,2.0,200],
[3.4516,-76.5320,2.5,200],[-34.9011,-56.1645,1.7,200],[-30.0346,-51.2177,4.3,400],
[51.5074,-0.1278,9.0,1500],[48.8566,2.3522,11.0,1000],[52.5200,13.4050,3.6,800],[40.4168,-3.7038,6.7,800],[41.3874,2.1686,5.6,550],[41.9028,12.4964,4.3,800],[45.4642,9.1900,3.1,350],
[52.3676,4.9041,2.4,300],[50.8503,4.3517,2.0,400],[38.7223,-9.1393,2.9,350],[53.3498,-6.2603,1.4,220],[48.2082,16.3738,1.9,400],[52.2297,21.0122,1.8,480],
[50.0755,14.4378,1.3,300],[47.4979,19.0402,1.7,500],[37.9838,23.7275,3.8,400],[41.0082,28.9784,15.5,1300],[55.7558,37.6173,12.6,1400],[50.4501,30.5234,2.9,800],[53.9045,27.5615,2.0,400],
[59.3293,18.0686,2.4,400],[59.9139,10.7522,1.0,260],[55.6761,12.5683,1.3,290],[60.1699,24.9384,1.3,300],[47.3769,8.5417,1.4,90],[48.1351,11.5820,2.9,400],[50.1109,8.6821,2.7,350],
[50.9375,6.9603,1.1,300],[53.5511,9.9937,1.8,700],[40.8518,14.2681,3.0,300],[45.0703,7.6869,1.7,250],[46.2044,6.1432,0.6,60],[44.4268,26.1025,2.1,300],[42.6977,23.3219,1.3,240],
[44.7866,20.4489,1.7,300],[45.8150,15.9819,1.1,200],[55.9533,-3.1883,0.5,120],[53.4808,-2.2426,2.8,450],[52.4862,-1.8904,2.9,400],[55.8642,-4.2518,1.8,250],
[30.0444,31.2357,21.3,600],[31.2001,29.9187,5.4,300],[6.5244,3.3792,15.3,1000],[-1.2921,36.8219,4.7,500],[8.9806,38.7578,4.8,300],[0.3476,32.5825,3.6,250],[-6.7924,39.2083,6.5,500],
[-1.9441,30.0619,1.2,140],[5.6037,-0.1870,4.5,500],[5.3097,-4.0083,5.5,400],[14.7167,-17.4677,3.2,250],[33.5731,-7.5898,3.7,300],[36.7538,3.0588,2.9,300],[36.8065,10.1815,2.4,200],
[32.8872,13.1913,2.1,250],[-26.2041,28.0473,9.6,2000],[-33.9249,18.4241,4.7,1000],[-29.8587,31.0218,3.9,500],[15.5007,32.5599,5.3,400],[-8.8390,13.2894,7.6,400],[-4.4419,15.2663,11.6,500],
[-15.3875,28.3228,2.4,300],[-17.8252,31.0335,2.1,250],[4.0511,9.7679,2.8,200],[12.6392,-7.9950,2.7,200],[12.0022,8.5922,3.6,250],[31.9566,35.9457,4.6,500],[33.8938,35.5018,2.4,200],
[32.0853,34.7818,4.2,250],[24.7136,46.6753,7.7,1200],[21.4858,39.1925,4.7,700],[25.2048,55.2708,3.3,600],[24.4539,54.3773,1.5,400],[25.2854,51.5310,2.4,400],[29.3759,47.9774,2.9,500],
[33.3152,44.3661,7.5,700],[35.6892,51.3890,8.8,700],[41.7151,44.8271,1.2,250],[40.1792,44.4991,1.1,200],[40.4093,49.8671,2.4,250],[43.2220,76.8512,2.0,300],[51.1605,71.4704,1.0,400],
[19.0760,72.8777,20.4,600],[28.6139,77.2090,32.0,1000],[12.9716,77.5946,13.6,900],[17.3850,78.4867,10.4,900],[13.0827,80.2707,10.5,700],[22.5726,88.3639,14.8,700],[23.0225,72.5714,7.7,500],
[18.5204,73.8567,7.0,500],[24.8607,67.0011,16.0,900],[31.5204,74.3587,13.0,800],[23.8103,90.4125,21.7,400],[22.3384,91.8322,4.5,300],[27.7172,85.3240,1.5,100],[6.9271,79.8612,2.3,200],
[33.6844,73.0479,2.2,500],[13.7563,100.5018,10.9,1300],[18.7883,98.9853,1.2,120],[-6.2088,106.8456,30.0,1300],[14.5995,120.9842,13.5,600],[10.3157,123.8854,2.5,200],[10.8231,106.6297,9.2,900],
[21.0278,105.8342,8.0,600],[11.5564,104.9282,2.0,200],[17.9757,102.6331,1.0,100],[16.8409,96.1735,5.4,500],[1.3521,103.8198,5.6,700],[3.1390,101.6869,8.0,1000],[22.3193,114.1694,7.6,250],
[22.1987,113.5439,0.7,30],[25.0330,121.5654,7.0,500],[39.9042,116.4074,21.5,1700],[31.2304,121.4737,27.8,1600],[23.1291,113.2644,13.3,1000],[22.5431,114.0579,12.4,900],[30.5728,104.0668,16.3,900],
[29.5630,106.5516,16.4,1500],[30.5928,114.3055,11.2,900],[32.0603,118.7969,9.4,600],[30.2741,120.1551,10.6,700],[34.3416,108.9398,12.5,900],[39.3434,117.3616,13.4,800],[35.6762,139.6503,37.4,2500],
[34.6937,135.5023,19.0,1200],[35.1815,136.9066,9.4,700],[33.5904,130.4017,5.5,500],[43.0618,141.3545,2.6,400],[37.5665,126.9780,9.9,900],[35.1796,129.0756,3.4,550],[35.8714,128.6014,2.5,400],
[37.4563,126.7052,3.0,300],[47.8864,106.9057,1.5,200],[-33.8688,151.2093,5.3,1400],[-37.8136,144.9631,5.0,1800],[-27.4698,153.0251,2.6,800],[-31.9505,115.8605,2.1,1000],[-34.9285,138.6007,1.4,700],
[-36.8485,174.7633,1.7,600],[-41.2866,174.7756,0.4,150],[-43.5321,172.6362,0.4,200],[51.3890,30.0987,1.1,150],[41.6086,21.7453,0.7,80],[44.7866,17.6722,0.6,120]
];
function geoForSeed(){if(store.center)return{lat:store.center.lat,lon:store.center.lon,pop:store.center.pop,area:store.center.area,name:store.center.name};const c=CITIES[(store.seed-1)%CITIES.length];return{lat:c[0],lon:c[1],pop:c[2],area:c[3]}}
function locKey(){return store.center?(Math.round(store.center.lat*1e4)+"|"+Math.round(store.center.lon*1e4)):("s"+store.seed)}
function locNum(){if(store.center)return Math.floor(Math.abs(Math.sin(store.center.lat*127.1+store.center.lon*311.7)*43758.5453));return store.seed}
function nearestCity(lat,lon){let b=0,bd=1e15;for(let i=0;i<CITIES.length;i++){const c=CITIES[i],d=(c[0]-lat)*(c[0]-lat)+(c[1]-lon)*(c[1]-lon)*Math.cos(lat*Math.PI/180)*Math.cos(lat*Math.PI/180);if(d<bd){bd=d;b=i}}return CITIES[b]}
function tileXY(lat,lon,z){const n=2**z;return{x:(lon+180)/360*n,y:(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n}}
function worldPx(lat,lon,z){const n=2**z;return{px:(lon+180)/360*n*256,py:(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n*256}}
function geoToScene(lat,lon){
  const loc=geoForSeed(),center=worldPx(loc.lat,loc.lon,16),p=worldPx(lat,lon,16);
  return{x:p.px-center.px+W/2,y:p.py-center.py+H/2};
}
function sceneToGeo(x,y){
  const loc=geoForSeed(),center=worldPx(loc.lat,loc.lon,16),scale=256*2**16;
  const px=center.px+x-W/2,py=center.py+y-H/2;
  return{lat:Math.atan(Math.sinh(Math.PI*(1-2*py/scale)))*180/Math.PI,lon:px/scale*360-180};
}
function haversineMeters(a,b){
  const r=6371000,rad=x=>x*Math.PI/180,dLat=rad(b.lat-a.lat),dLon=rad(b.lon-a.lon);
  const q=Math.sin(dLat/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dLon/2)**2;
  return 2*r*Math.asin(Math.sqrt(clamp(q,0,1)));
}
function ensureBase(){
  const k=locKey();
  if(BASE&&BASE._k===k)return;
  if(BASE_LOAD===k)return;
  BASE_LOAD=k;
  const {lat,lon}=geoForSeed(),n=2**16;
  const c=tileXY(lat,lon,16),cx=Math.floor(c.x),cy=Math.floor(c.y);
  const topX=cx*256-480,topY=cy*256-300,x0=Math.floor(topX/256),y0=Math.floor(topY/256);
  const offX=topX-x0*256,offY=topY-y0*256,tilesX=Math.ceil((960+offX)/256),tilesY=Math.ceil((600+offY)/256);
  const jobs=[];for(let tx=x0;tx<x0+tilesX;tx++)for(let ty=y0;ty<y0+tilesY;ty++)jobs.push([tx,ty]);
  const cv=mk(),g2=cv.getContext("2d");let done=0,bad=0;
  const fin=()=>{if(done+bad<jobs.length)return;if(BASE_LOAD!==k)return;BASE_LOAD=null;
    if(bad===0){cv._k=k;BASE=cv;S=null;Z=[];refreshAll()}};
  jobs.forEach(([tx,ty])=>{
    const im=new Image();im.crossOrigin="anonymous";
    im.onload=()=>{if(im.width){g2.drawImage(im,((tx%n)+n)%n*256-topX,ty*256-topY);done++}else bad++;fin()};
    im.onerror=()=>{bad++;fin()};
    im.src="https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/16/"+ty+"/"+((tx%n)+n)%n;
  });
}
function ensureOSM(){
  const k=locKey();
  if(REAL_ROADS&&REAL_ROADS._k===k)return;
  if(ROADS_LOAD===k)return;
  ROADS_LOAD=k;
  const loc=geoForSeed(),n=2**16,ppx=n*256;
  const ctr=worldPx(loc.lat,loc.lon,16);
  const west=ctr.px-480,east=ctr.px+480,north=ctr.py-300,south=ctr.py+300;
  const invLat=y=>Math.atan(Math.sinh(Math.PI*(1-2*y/ppx)))*180/Math.PI;
  const latS=invLat(south),latN=invLat(north),lonW=west/ppx*360-180,lonE=east/ppx*360-180;
  const q=`[out:json][timeout:30];(
way["highway"]["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|service|track)$"](${latS},${lonW},${latN},${lonE});
way["building"](${latS},${lonW},${latN},${lonE});
way["amenity"="shelter"](${latS},${lonW},${latN},${lonE});
node["amenity"="shelter"](${latS},${lonW},${latN},${lonE});
);out geom;`;
  const ENDPOINTS=["https://overpass-api.de/api/interpreter","https://maps.mail.ru/osm/tools/overpass/api/interpreter","https://overpass.kumi.systems/api/interpreter"];
  const tryEp=i=>{
    if(i>=ENDPOINTS.length){ROADS_LOAD=null;REAL_ROADS=null;console.log("[osm] synthetic (unreachable)");return}
    const ctrl=new AbortController();const t=setTimeout(()=>ctrl.abort(),25000);
    fetch(ENDPOINTS[i],{method:"POST",body:"data="+encodeURIComponent(q),signal:ctrl.signal})
      .then(r=>{if(!r.ok)return null;return r.json()}).catch(()=>null)
      .then(js=>{
        clearTimeout(t);
        if(!js||!js.elements){console.log("[osm] ep",i,"failed");ROADS_LOAD=null;tryEp(i+1);return}
        const data=parseOSM(js,loc);
        if(data.segs.length>16||data.footprints.length>0){REAL_ROADS={_k:k,segs:data.segs,footprints:data.footprints,shelters:data.shelters};ROADS_LOAD=null;S=null;Z=[];refreshAll();
          console.log("[osm] real roads="+data.segs.length+" bld="+data.footprints.length+" sh="+data.shelters.length)}
        else{REAL_ROADS=null;ROADS_LOAD=null;console.log("[osm] synthetic (osm roads="+data.segs.length+")")}
      });
  };
  tryEp(0);
}
function parseOSM(js,loc){
  const n=2**16,ctr=worldPx(loc.lat,loc.lon,16);
  const segs=[],footprints=[],shelters=[];
  js.elements.forEach(el=>{
    const tags=el.tags||{},geo=el.geometry||[];
    if(!geo.length)return;
    if(tags.highway&&!tags.building){
      const br=tags.bridge==="yes"||tags.bridge==="viaduct";
      for(let i=1;i<geo.length;i++){
        const a=worldPx(geo[i-1].lat,geo[i-1].lon,16),b=worldPx(geo[i].lat,geo[i].lon,16);
        const x1=a.px-ctr.px+480,y1=a.py-ctr.py+300,x2=b.px-ctr.px+480,y2=b.py-ctr.py+300;
        if(x1>-300&&x1<W+300&&y1>-300&&y1<H+300&&x2>-300&&x2<W+300&&y2>-300&&y2<H+300&&(x1!==x2||y1!==y2))
          segs.push({x1,y1,x2,y2,br,cut:false});
      }
      return;
    }
    if(tags.building){
      const poly=geo.map(p=>{const q=worldPx(p.lat,p.lon,16);return[q.px-ctr.px+480,q.py-ctr.py+300]});
      const xs=poly.map(p=>p[0]),ys=poly.map(p=>p[1]);
      const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
      if(maxX<0||minX>W||maxY<0||minY>H)return;
      let area=0;for(let i=0;i<poly.length;i++){const a=poly[i],bb=poly[(i+1)%poly.length];area+=a[0]*bb[1]-bb[0]*a[1]}area=Math.abs(area)/2;
      const levels=parseInt(tags["building:levels"]||tags["building:floors"]||"1",10)||1;
      let type="res";
      const t=tags.building+" "+(tags.amenity||"")+" "+(tags.shop||"")+" "+(tags.office||"")+" "+tags.industrial;
      if(/office|commercial|retail|shop|supermarket|mall|market|hotel|hospital|school|college|university|bank|post|public|government|fire_station|police|stadium|cinema|library|museum|theatre|transportation/i.test(t))type="com";
      else if(/industrial|warehouse|manufactur|factory|hangar|storage/i.test(t))type="ind";
      footprints.push({x:minX,y:minY,w:maxX-minX,h:maxY-minY,cx:minX+(maxX-minX)/2,cy:minY+(maxY-minY)/2,area,levels,type,tags:tags});
      return;
    }
    if(tags.amenity==="shelter"){
      const sxP=geo.map(p=>{const q=worldPx(p.lat,p.lon,16);return[q.px-ctr.px+480,q.py-ctr.py+300]});
      const sx=sxP.reduce((s,p)=>s+p[0],0)/sxP.length,sy=sxP.reduce((s,p)=>s+p[1],0)/sxP.length;
      if(sx>=0&&sx<W&&sy>=0&&sy<H)shelters.push({x:sx,y:sy,name:tags.name||"Emergency shelter"});
    }
  });
  footprints.sort((a,b)=>b.area-a.area);
  if(footprints.length>1400)footprints.length=1400;
  return{segs,footprints,shelters};
}
function buildScene(){
  const d=store.disaster, r=rng(locNum()*9973+DIS.findIndex(x=>x[0]===d)*131);
  const ex=W*(.25+.5*r()), ey=H*(.25+.5*r());
  const riverY=x=>330+70*Math.sin(x/150+locNum());
  const inWater=(x,y)=>d==="flood"?Math.abs(y-riverY(x))<34:d==="tsunami"?y>H-84:false;
  const inten=(x,y)=>{let v;
    if(d==="earthquake")v=1.15-Math.hypot(x-ex,y-ey)/480;
    else if(d==="hurricane"){const a=.5;v=1.1-Math.abs(-Math.sin(a)*(x-ex)+Math.cos(a)*(y-ey))/260}
    else if(d==="flood")v=1.15-Math.abs(y-riverY(x))/230;
    else if(d==="wildfire")v=1.2-Math.hypot((x-ex)/1.5,(y-ey)*1.1)/330;
    else v=(y/H)*1.5-.25-Math.abs(Math.sin(x/140))*.1;
    return clamp(v+(r()-.5)*.4,0,1)};
  const pre=mk(),g=pre.getContext("2d");
  if(BASE&&BASE._k===locKey()){
    g.drawImage(BASE,0,0);
    if(d==="tsunami"){g.fillStyle="rgba(45,91,130,.55)";g.beginPath();g.moveTo(0,H);for(let x=0;x<=W;x+=10)g.lineTo(x,H-70+8*Math.sin(x/40));g.lineTo(W,H);g.fill()}
  }else{
  const pr=rng(locNum()*31337+DIS.findIndex(x=>x[0]===d)*7);
  g.fillStyle="#43603c";g.fillRect(0,0,W,H);
  const pal=["#4b6b3f","#3a5535","#5a7247","#6b6a48","#35502f","#54704a"];
  for(let i=0;i<520;i++){g.globalAlpha=.3;g.fillStyle=pal[i%pal.length];g.beginPath();g.arc(pr()*W,pr()*H,20+pr()*50,0,7);g.fill()}
  g.globalAlpha=1;
  if(d==="flood"){g.strokeStyle="#2d5b82";g.lineWidth=52;g.lineCap="round";g.beginPath();for(let x=-10;x<=W+10;x+=10){const y=riverY(x);x===-10?g.moveTo(x,y):g.lineTo(x,y)}g.stroke()}
  if(d==="tsunami"){g.fillStyle="#2d5b82";g.beginPath();g.moveTo(0,H);for(let x=0;x<=W;x+=10)g.lineTo(x,H-70+8*Math.sin(x/40));g.lineTo(W,H);g.fill()}
  g.fillStyle="#8b9097";
  for(let c=0;c<=COLS;c++)g.fillRect(c*ZW-7,0,14,H);
  for(let q=0;q<=ROWS;q++)g.fillRect(0,q*ZH-7,W,14);
  g.strokeStyle="rgba(255,255,255,.35)";g.setLineDash([12,10]);g.lineWidth=1.5;
  for(let c=1;c<COLS;c++){g.beginPath();g.moveTo(c*ZW,0);g.lineTo(c*ZW,H);g.stroke()}
  for(let q=1;q<ROWS;q++){g.beginPath();g.moveTo(0,q*ZH);g.lineTo(W,q*ZH);g.stroke()}
  g.setLineDash([]);
  }
  const roofs=["#c9c2b6","#b5573e","#d8d3c9","#9aa3ab","#a88a6a","#e0d6c2"];
  const B=[],city=geoForSeed();
  const realFP=(REAL_ROADS&&REAL_ROADS._k===locKey())?REAL_ROADS.footprints:null;
  const degPx=360/(65536*256),dxm=degPx*111320*Math.cos(city.lat*Math.PI/180),dym=degPx*111320,m2pf=dxm*dym;
  if(realFP&&realFP.length){
    const cf=0.7+Math.log10(city.pop)/1.4;
    const psf=type=>type==="com"?2400:type==="ind"?1500:1000;
    realFP.forEach(f=>{
      if(f.w<4||f.h<4)return;
      if(inWater(f.cx,f.cy))return;
      const cx=clamp(f.cx,2,W-2),cy=clamp(f.cy,2,H-2);
      const z=Math.floor(cy/ZH)*COLS+Math.floor(cx/ZW);
      const type=f.type;
      B.push({x:f.x,y:f.y,w:f.w,h:f.h,z,type,levels:f.levels,area:f.area,
        roof:type==="com"?"#9aa3ab":type==="ind"?"#8a8077":roofs[Math.floor(Math.abs(Math.sin(f.cx)+Math.cos(f.cy))*roofs.length)],
        v:inten(cx,cy),ppl:0,j:[r(),r(),r(),r(),r(),r()],
        val:Math.round(Math.max(20000,f.area*f.levels*m2pf*psf(type)*cf)),
        conf:clamp(.6+r()*.35,.6,.99)});
    });
    const windKm2=dxm*W*dym*H/1e6,wpop=Math.max(200,Math.round(city.pop*1e6/city.area*windKm2));
    const cap=b=>Math.max(1,Math.round(b.area*b.levels*m2pf*0.05));
    B.forEach(b=>b.ppl=0);
    let used=0;
    for(let pass=0;pass<24&&used<wpop;pass++){
      const row=B.filter(b=>b.ppl<cap(b));
      if(!row.length)break;
      const frs=row.reduce((s,b)=>s+b.area*b.levels,0);
      if(frs<=0)break;
      const rem=wpop-used;
      row.forEach(b=>{const t=Math.floor(rem*b.area*b.levels/frs);
        if(t>0){const add=Math.min(t,cap(b)-b.ppl);b.ppl+=add;used+=add}});
    }
  }else{
  for(let q=0;q<ROWS;q++)for(let c=0;c<COLS;c++){
    const z=q*COLS+c,x0=c*ZW+18,y0=q*ZH+18,cw=(ZW-36)/5,ch=(ZH-36)/4;
    const resBias=.35+.5*r();
    for(let i=0;i<5;i++)for(let j=0;j<4;j++){
      if(r()>.72)continue;
      const w=cw*(.48+.34*r()),h=ch*(.48+.34*r()),x=x0+i*cw+(cw-w)/2,y=y0+j*ch+(ch-h)/2;
      if(inWater(x+w/2,y+h/2))continue;
      const type=r()<resBias?"res":"com";
      B.push({x,y,w,h,z,type,roof:type==="com"?"#9aa3ab":roofs[Math.floor(r()*roofs.length)],v:inten(x+w/2,y+h/2),j:[r(),r(),r(),r(),r(),r()],
        ppl:type==="res"?Math.round(2+r()*5):Math.round(1+r()*7),
        val:type==="res"?Math.round(150000+r()*240000):Math.round(340000+r()*660000),
        conf:clamp(.55+r()*.43,.55,.99)});
    }
  }
  }
  B.forEach(b=>{b.base=b.v<.3?0:b.v<.52?1:b.v<.74?2:3;
    const up=v=>Math.min(3,v+1),b0=b.base;
    if(d==="flood"||d==="tsunami")b.days=[0,b0,b0>=1?up(b0):0,Math.max(0,b0-(d==="tsunami"?2:1))];
    else if(d==="wildfire")b.days=[0,b0,up(b0),up(up(b0))];
    else if(d==="earthquake")b.days=[0,b0,b0,Math.max(0,b0-1)];
    else b.days=[0,b0,up(b0),Math.max(0,b0-1)];
    b.dmg=b.days[1];b.corr=0;});
  const dr=(g,b,dmg)=>{const dm=dmg,cx=b.x+b.w/2,cy=b.y+b.h/2;
    if(dm<=1){g.fillStyle=b.roof;g.fillRect(b.x,b.y,b.w,b.h);g.fillStyle="rgba(0,0,0,.28)";g.fillRect(b.x+b.w,b.y+2,3,b.h);g.fillStyle="rgba(255,255,255,.18)";g.fillRect(b.x,b.y,b.w,2);
      if(dm===1){g.fillStyle="rgba(45,32,22,.6)";g.fillRect(b.x+b.w*.15,b.y+b.h*.2,b.w*.3,b.h*.3)}}
    else if(dm===2){g.fillStyle=b.roof;g.fillRect(b.x,b.y,b.w*.55,b.h);g.fillStyle="#6d6154";g.fillRect(b.x+b.w*.55,b.y+b.h*.2,b.w*.45,b.h*.8);g.fillStyle="#3b342c";g.fillRect(b.x+b.w*.5,b.y,b.w*.1,b.h*.5)}
    else{g.fillStyle="#5e544a";g.beginPath();for(let k=0;k<6;k++){const a=k/6*6.283,rr=.5+.45*b.j[k];g.lineTo(cx+Math.cos(a)*b.w*rr*.75,cy+Math.sin(a)*b.h*rr*.75)}g.closePath();g.fill();g.fillStyle="#8d7f6e";g.fillRect(cx-b.w*.2,cy-b.h*.1,b.w*.2,b.h*.15);g.fillStyle="#3b342c";g.fillRect(cx+b.w*.05,cy+b.h*.05,b.w*.15,b.h*.15)}};
  B.forEach(b=>dr(g,b,0));
  if(img.pre)cover(g,img.pre);
  const patches=p=>{const patch=(n,thr,col,al,rad)=>{for(let i=0;i<n;i++){const x=r()*W,y=r()*H;if(inten(x,y)>thr){p.globalAlpha=al;p.fillStyle=col;p.beginPath();p.arc(x,y,rad*(.6+r()*.8),0,7);p.fill()}}p.globalAlpha=1};
    if(d==="flood"||d==="tsunami")patch(420,.42,"#3f7fae",.34,34);
    else if(d==="wildfire"){patch(320,.4,"#c2410c",.22,30);patch(360,.55,"#171210",.5,32)}
    else patch(300,.5,"#8b8378",.26,26);};
  const posts=DAY_LBL.map((_,i)=>{const p=mk(),g2=p.getContext("2d");g2.drawImage(pre,0,0);patches(g2);B.forEach(b=>dr(g2,b,b.days[i]));return p});
  if(img.post)cover(posts[1].getContext("2d"),img.post);
  const roads=(REAL_ROADS&&REAL_ROADS._k===locKey())?REAL_ROADS.segs.map(s=>({x1:s.x1,y1:s.y1,x2:s.x2,y2:s.y2,br:s.br,cut:false})):makeRoads(d,r,riverY,inWater,inten);
  markRoadCuts(roads,d,r,riverY,inWater,inten);
  applyClosures(roads);
  S={pre,B,posts,sarPosts:posts.map(toSAR),roads,key:d+"|"+locKey(),water:inWater,inten,
     shelters:(REAL_ROADS&&REAL_ROADS._k===locKey())?REAL_ROADS.shelters:[]};
  setThumb("pre",img.pre?img.pre.src:pre.toDataURL("image/jpeg",.7));
  setThumb("post",img.post?img.post.src:posts[1].toDataURL("image/jpeg",.7));
}
function makeRoads(d,r,riverY,inWater,inten){
  const roads=[],add=(x1,y1,x2,y2,br)=>roads.push({x1,y1,x2,y2,br,cut:false});
  const mid=6;
  for(let c=0;c<=COLS;c++)add(c*ZW,0,c*ZW,H,false);
  for(let q=0;q<=ROWS;q++)add(0,q*ZH,W,q*ZH,false);
  for(let c=0;c<COLS;c++)add(c*ZW+ZW/2-mid/2,0,c*ZW+ZW/2-mid/2,H,false);
  for(let q=0;q<ROWS;q++)add(0,q*ZH+ZH/2-mid/2,W,q*ZH+ZH/2-mid/2,false);
  if(d==="flood"||d==="tsunami"){const rowsY=[];for(let v=0;v<=ROWS*2;v++)rowsY.push(v*ZH/2);
  for(const x of [W*.32,W*.66]){const y=riverY(x);
    const ya=Math.max(0,...rowsY.filter(v=>v<y-50)),yb=Math.min(H,...rowsY.filter(v=>v>y+50));
    if(ya<yb)add(x,ya,x,yb,true);}
  [W*.32,W*.66].forEach(x=>{const y=riverY(x);if(y>40&&y<H-40)add(x,y-24,x,y+24,false)});}
  return roads;
}
function markRoadCuts(roads,d,r,riverY,inWater,inten){
  roads.forEach(rd=>{
    const mx=(rd.x1+rd.x2)/2,my=(rd.y1+rd.y2)/2;
    if(rd.br){rd.cut=(d==="earthquake"&&inten(mx,my)>.8)||(d==="wildfire"&&inten(mx,my)>.75);return}
    const deep=inWater(mx,my);
    if(deep){rd.cut=true;return}
    if(d==="earthquake")rd.cut=inten(mx,my)>.8||(r()<.13&&inten(mx,my)>.5);
    else if(d==="wildfire")rd.cut=inten(mx,my)>.72||(r()<.22&&inten(mx,my)>.45);
    else if(d==="hurricane")rd.cut=inten(mx,my)>.78||(r()<.18&&inten(mx,my)>.5);
    else if(d==="tsunami")rd.cut=my>H-110;
    else rd.cut=r()<.07;
  });
  return roads;
}
/* live road-closure / flood-extent feed (GeoJSON polygons: closed inside the polygon) */
let CLOSE_KEY=null;
function pointInPoly(x,y,poly){let inP=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){
  const xi=poly[i][0],yi=poly[i][1],xj=poly[j][0],yj=poly[j][1];
  if(((yi>y)!==(yj>y))&&(x<(xj-xi)*(y-yi)/(yj-yi)+xi))inP=!inP;i++}return inP}
function closureGeom(geojson,loc){
  const ctr=worldPx(loc.lat,loc.lon,16);
  const polys=[];
  const add=coords=>{const poly=(Array.isArray(coords[0][0])?coords[0]:coords).map(p=>{const q=worldPx(p[1],p[0],16);return[q.px-ctr.px+480,q.py-ctr.py+300]});
    if(poly.length>2)polys.push(poly)};
  (geojson.features||[]).forEach(f=>{
    const g=f.geometry||{},t=g.type,cs=g.coordinates;if(!cs)return;
    if(t==="Polygon")add(cs);
    else if(t==="MultiPolygon")cs.forEach(add);
    else if(t==="GeometryCollection")(g.geometries||[]).forEach(gg=>{if(gg.type==="Polygon")add(gg.coordinates)});});
  return polys;
}
function cutRoadsByPolys(roads,polys){roads.forEach(rd=>{const mx=(rd.x1+rd.x2)/2,my=(rd.y1+rd.y2)/2;polys.forEach(p=>{if(pointInPoly(mx,my,p))rd.cut=true})})}
function applyClosures(roads){
  if(!roads.length)return;
  if(S&&S.closures&&S.closuresKey===locKey()){cutRoadsByPolys(roads,S.closures);return}
  const base=store.closureFeed||(/^https?:$/.test(location.protocol)?"/api/closures":"");
  if(!base)return;
  const loc=geoForSeed();
  fetch(base+"?lat="+loc.lat+"&lon="+loc.lon)
    .then(r=>{if(!r.ok)throw 0;return r.json()}).catch(()=>null)
    .then(gj=>{
      if(!gj||!gj.features||!gj.features.length)return;
      const polys=closureGeom(gj,loc);
      if(!polys.length)return;
      cutRoadsByPolys(roads,polys);
      if(S){S.closures=polys;S.closuresKey=locKey();S.key=store.disaster+"|"+locKey();Z=[];analyze();refreshAll()}
    });
}
function toSAR(c){const o=mk(),g=o.getContext("2d");g.drawImage(c,0,0);const d=g.getImageData(0,0,W,H),p=d.data;
  for(let i=0;i<p.length;i+=4){let l=.3*p[i]+.59*p[i+1]+.11*p[i+2];l=(l-110)*1.6+95+(Math.random()-.5)*70;p[i]=p[i+1]=p[i+2]=clamp(l,0,255)}
  g.putImageData(d,0,0);return o}
function ensureScene(){
  if(!S||(!S.real&&S.key!==store.disaster+"|"+locKey()))buildScene();
  if(!Z.length)analyze();
  if(store.route&&S.roads&&Z[store.route.from]&&Z[store.route.to]){
    const k=store.route.from+":"+store.route.to;
    if(UI.route&&UI.route.k===k&&UI.route.s===S.key)return;
    UI.route=findRoute(store.route.from,store.route.to);UI.route.k=k;UI.route.s=S.key;
  }
}
function setDay(i){UI.day=clamp(i,0,3);S.B.forEach(b=>b.dmg=b.days[UI.day]);Z=[];analyze();refreshAll();refreshDayUI()}
function refreshDayUI(){const d=$("#dayWrap");if(!d)return;$$("#dayWrap button").forEach((b,i)=>b.setAttribute("aria-pressed",i===UI.day))}

/* ---------- analysis ---------- */
function roadInZone(s,z){
  const x=z.id%COLS*ZW+2,y=Math.floor(z.id/COLS)*ZH+2,wd=ZW-4,ht=ZH-4;
  const mx=(s.x1+s.x2)/2,my=(s.y1+s.y2)/2;
  return mx>x-22&&mx<x+wd+22&&my>y-22&&my<y+ht+22;
}
function zoneAccess(z){
  let total=0,cut=0;
  S.roads.forEach(rd=>{if(roadInZone(rd,z)){total++;if(rd.cut)cut++}});
  const ratio=total?cut/total:0;
  return ratio>=.5?"Cut-off":ratio>=.18?"Limited":"Open";
}
function analyze(){
  Z=[];G={pop:0,loss:0};
  for(let i=0;i<COLS*ROWS;i++)Z.push({id:i,name:"Z"+(i+1),c:[0,0,0,0],n:0,res:0,com:0,pop:0,lossVal:0,confS:0,corr:0});
  S.B.forEach(b=>{const z=Z[b.z];z.c[b.dmg]++;z.n++;z[b.type==="res"?"res":"com"]++;z.pop+=b.ppl;z.lossVal+=b.val*LOSS_PCT[b.dmg];z.confS+=b.conf;z.corr+=b.corr});
  Z.forEach(z=>{
    z.score=z.n?(z.c[1]*.33+z.c[2]*.66+z.c[3])/z.n:0;
    z.level=z.score<.12?1:z.score<.3?2:z.score<.55?3:4;
    z.dmgPct=z.n?Math.round((z.n-z.c[0])/z.n*100):0;
    const rf=z.n?z.res/z.n:0;z.resPct=Math.round(rf*100);
    z.type=rf>=.6?"Residential":rf<=.4?"Commercial":"Mixed";
    z.access=zoneAccess(z);
    z.conf=z.n?z.confS/z.n:0;
    z['loss']=z.lossVal;
    G.pop+=z.pop;G.loss+=z.lossVal;
  });
  CORR=Z.reduce((a,z)=>a+z.corr,0);
  score();
}
function score(){
  const w=store.w;
  Z.forEach(z=>{
    const sw=[1,2,4,8][z.level-1],rf=z.n?z.res/z.n:0,mix=rf*w.res+(1-rf)*w.com;
    const am=z.access==="Open"?1:z.access==="Limited"?(1+w.cut)/2:w.cut;
    z.raw=sw*mix*am;z.mix=mix;z.am=am;
  });
  const mx=8*Math.max(w.res,w.com,.001);
  Z.forEach(z=>z.pri=Math.round(clamp(z.raw/mx*100,0,100)));
  const order=[...Z].sort((a,b)=>b.pri-a.pri||b.level-a.level);order.forEach((z,i)=>z.rank=i+1);
}

/* ---------- viewer ---------- */
function cvRect(){return $("#cv").getBoundingClientRect()}
function toScene(e){const r=cvRect();return{x:UI.ox+(e.clientX-r.left)/r.width*W/UI.zoom,y:UI.oy+(e.clientY-r.top)/r.height*H/UI.zoom}}
function clampView(){const zw=W/UI.zoom,zh=H/UI.zoom;UI.ox=clamp(UI.ox,0,W-zw);UI.oy=clamp(UI.oy,0,H-zh)}
function renderRoads(g){
  S.roads.forEach(rd=>{
    if(rd.br){g.strokeStyle="#c9a06a";g.lineWidth=11;g.beginPath();g.moveTo(rd.x1,rd.y1);g.lineTo(rd.x2,rd.y2);g.stroke();
      g.strokeStyle=rd.cut?"#e5484d":"#5bd6c8";g.lineWidth=3;g.setLineDash(rd.cut?[6,5]:[]);g.beginPath();g.moveTo(rd.x1,rd.y1);g.lineTo(rd.x2,rd.y2);g.stroke();g.setLineDash([]);return}
    g.strokeStyle=rd.cut?"#e5484d":"#2e2e33";
    g.lineWidth=rd.cut?3:11;g.globalAlpha=rd.cut?1:.55;
    g.beginPath();g.moveTo(rd.x1,rd.y1);g.lineTo(rd.x2,rd.y2);g.stroke();g.globalAlpha=1;
    if(rd.cut){g.strokeStyle="#fff";g.setLineDash([7,6]);g.lineWidth=1.6;g.beginPath();g.moveTo(rd.x1,rd.y1);g.lineTo(rd.x2,rd.y2);g.stroke();g.setLineDash([])}
  });
}
function render(){
  if(!S||!$("#cv"))return;
  const cv=$("#cv"),g=cv.getContext("2d"),sar=UI.sensor==="sar";
  const pre=sar?S.sarPosts[0]:S.pre,post=sar?S.sarPosts[UI.day]:S.posts[UI.day],v=UI.view;
  g.clearRect(0,0,W,H);
  g.save();g.scale(UI.zoom,UI.zoom);g.translate(-UI.ox,-UI.oy);
  if(v==="slider"){
    const sx=UI.sx*W;g.drawImage(pre,0,0);g.save();g.beginPath();g.rect(sx,0,W-sx,H);g.clip();g.drawImage(post,0,0);g.restore();
    g.fillStyle="#fff";g.fillRect(sx-1.5,0,3,H);g.beginPath();g.arc(sx,H/2,20,0,7);g.fill();
    g.fillStyle="#12222d";g.beginPath();g.moveTo(sx-6,H/2);g.lineTo(sx-1,H/2-6);g.lineTo(sx-1,H/2+6);g.fill();g.beginPath();g.moveTo(sx+6,H/2);g.lineTo(sx+1,H/2-6);g.lineTo(sx+1,H/2+6);g.fill();
    tag(g,"Before",14,H-16);tag(g,"After",W-70,H-16);
  }else if(v==="buildings"){
    g.drawImage(sar?S.sarPosts[0]:S.pre,0,0);
    if(UI.roads)renderRoads(g);
    g.fillStyle="rgba(6,12,24,.4)";g.fillRect(0,0,W,H);
    if(!UI.roads){S.B.forEach(b=>{g.fillStyle="rgba(91,214,200,.32)";g.fillRect(b.x,b.y,b.w,b.h);g.strokeStyle="#5bd6c8";g.lineWidth=1.6;g.strokeRect(b.x,b.y,b.w,b.h)})}
  }else if(v==="mask"){
    g.drawImage(S.posts[UI.day],0,0);
    if(UI.roads)renderRoads(g);
    g.fillStyle="rgba(6,12,24,.45)";g.fillRect(0,0,W,H);
    S.B.forEach(b=>{g.globalAlpha=.82;g.fillStyle=SEV[b.dmg];g.fillRect(b.x,b.y,b.w,b.h);g.globalAlpha=1;g.strokeStyle="rgba(0,0,0,.55)";g.lineWidth=1;g.strokeRect(b.x,b.y,b.w,b.h);
      if(b.corr>0){g.strokeStyle="#d9b0ff";g.lineWidth=3;g.strokeRect(b.x-1.5,b.y-1.5,b.w+3,b.h+3)}});
  }else{
    g.drawImage(S.posts[UI.day],0,0);g.fillStyle="rgba(6,12,24,.3)";g.fillRect(0,0,W,H);
    S.B.forEach(b=>{if(b.dmg<1)return;const cx=b.x+b.w/2,cy=b.y+b.h/2,rad=30+b.dmg*13,a=.35+b.dmg*.2,gr=g.createRadialGradient(cx,cy,0,cx,cy,rad);
      gr.addColorStop(0,`rgba(255,40,40,${a})`);gr.addColorStop(.45,`rgba(255,200,40,${a*.7})`);gr.addColorStop(1,"rgba(60,180,255,0)");g.fillStyle=gr;g.fillRect(cx-rad,cy-rad,rad*2,rad*2)});
  }
  if(UI.zones)Z.forEach(z=>{
    const c=z.id%COLS,q=Math.floor(z.id/COLS),x=c*ZW+2,y=q*ZH+2,sel=UI.sel===z.id,hov=UI.hz===z.id;
    g.globalAlpha=sel?.2:hov?.12:.07;g.fillStyle=SEV[z.level-1];g.fillRect(x,y,ZW-4,ZH-4);g.globalAlpha=1;
    g.strokeStyle=sel?"#fff":hov?SEV[z.level-1]:"#fff";g.lineWidth=sel?4:hov?3:1.4;g.strokeRect(x+1,y+1,ZW-6,ZH-6);
    g.font="700 15px 'IBM Plex Sans',sans-serif";const t=z.name+"  L"+z.level,tw=g.measureText(t).width+14;
    g.fillStyle=SEV[z.level-1];g.fillRect(x+8,y+8,tw,24);g.fillStyle="#1a1206";g.textBaseline="middle";g.fillText(t,x+15,y+20);
  });
  if(UI.route&&S.roads)drawRoute(g,UI.route);
  drawRescueOverlay(g);
  if(UI.hb>=0&&(v==="mask"||v==="buildings")){const b=S.B[UI.hb];
    g.strokeStyle="#fff";g.lineWidth=2.5;g.strokeRect(b.x-2,b.y-2,b.w+4,b.h+4);g.strokeStyle=SEV[b.dmg];g.lineWidth=1;g.strokeRect(b.x-1,b.y-1,b.w+2,b.h+2)}
  g.restore();
}
function tag(g,t,x,y){g.font="600 14px 'IBM Plex Sans',sans-serif";const w=g.measureText(t).width+16;g.fillStyle="rgba(6,14,22,.78)";g.fillRect(x,y-20,w,26);g.fillStyle="#fff";g.textBaseline="middle";g.fillText(t,x+8,y-7)}
function tipText(b){return b?`<b>Building ${Math.floor(b.z/COLS)+1}.${(b.z%COLS)+1}</b><br>${DMG[b.dmg]} &middot; ${b.type==="res"?"Residential":"Commercial"} &middot; Zone ${b.z+1}<br>Population ~${num(b.ppl)} &middot; ${money(b.val)} &middot; conf ${Math.round(b.conf*100)}% ${b.corr>0?"&middot; corrected":""}`
  :(z=>`<b>${z.name}</b><br>Level ${z.level} &middot; ${LVL[z.level]} &middot; ${z.dmgPct}% damaged &middot; ${z.n} buildings<br>Population ~${num(z.pop)} &middot; ${z.access}`)(Z[UI.hz])}
function showTip(e,html){const tip=$("#tip"),s=$(".stage");if(!tip||!s)return;const r=s.getBoundingClientRect();tip.innerHTML=html;tip.style.display="block";
  let L=e.clientX-r.left,T=e.clientY-r.top;const tw=tip.offsetWidth,th=tip.offsetHeight*3|1;
  tip.style.left=Math.min(L+16,r.width-160)+"px";tip.style.top=Math.min(T+10,r.height-46)+"px"}
function hideTip(){const tip=$("#tip");if(tip)tip.style.display="none"}
function pickBuilding(p){for(let i=0;i<S.B.length;i++){const b=S.B[i];if(p.x>=b.x-2&&p.x<=b.x+b.w+2&&p.y>=b.y-2&&p.y<=b.y+b.h+2)return i}return -1}
function fadeStage(){const s=$(".stage");if(!s||reduc)return;s.classList.add("fade");requestAnimationFrame(()=>requestAnimationFrame(()=>s.classList.remove("fade")))}
function setView(v){UI.view=v;$$(".tab").forEach(t=>t.setAttribute("aria-selected",t.dataset.v===v));const cv=$("#cv");if(cv)syncView();legend();render()}
function initReelSection(){
  const cv=$("#reelSec");if(!cv)return;
  const seg=startDisasterScene(cv,$("#reelSecCap span"),$("#reelSecStat"),false,true);
  if(!seg)return;
  if("IntersectionObserver" in window){const io=new IntersectionObserver(en=>{en.forEach(x=>x.isIntersecting?seg.start():seg.stop())},{rootMargin:"160px"});io.observe(cv)}
  else seg.start();
}
function legend(){
  const notes={slider:"Scroll to zoom, then drag to pan. Drag the divider with the mouse, or hover any zone to inspect it.",buildings:"Stage 1: every building the model found in the before image. Hover a building for its details.",mask:"Stage 2: each building coloured by damage class, with the model's confidence per building and any labels corrected by an analyst. Hover or click to inspect.",gradcam:"Warmer areas show the strongest model influence when it called damage. Use this to check it is looking at buildings, not shadows."};
  const n=$("#viewNote");if(n)n.textContent=notes[UI.view]||"";
  let extra=UI.roads&&(UI.view==="mask"||UI.view==="buildings")?'<span style="margin-left:auto"><span class="roadsopen">Open road</span><span class="roadscut" style="margin-left:12px">Cut off</span></span>':"";
  let html=UI.view==="mask"?DMG.map((d,i)=>`<span><b style="background:${SEV[i]}"></b>${d}</span>`).join("")+`<span><b style="background:#d9b0ff"></b>Corrected label</span>`+extra:UI.view==="gradcam"?`<span><b style="background:#ff2828"></b>High influence</span><span><b style="background:#ffc828"></b>Some influence</span><span><b style="background:#3cb4ff"></b>Little influence</span>`:UI.view==="buildings"?`<span><b style="background:#5bd6c8"></b>Detected building</span>${extra}`:`<span>Sensor: ${UI.sensor==="sar"?"SAR radar, sees through cloud":"Optical"}</span>`;
  if(RESCUE.location)html+=`<span><b style="border-radius:50%;background:#3f9bd6"></b>Rescue team GPS</span>`;
  if(RESCUE.zone!==null)html+=`<span><b style="border-radius:50%;background:#f2c230"></b>Destination zone</span>`;
  $("#legend").innerHTML=html;
}
function bindTabs(){$$(".tab").forEach(t=>t.onclick=()=>{setView(t.dataset.v);fadeStage()})}
function bindSensor(){$$("#sensor button").forEach(b=>b.onclick=()=>{UI.sensor=b.dataset.s;$$("#sensor button").forEach(x=>x.setAttribute("aria-pressed",x===b));legend();render()})}
function syncView(){const cv=$("#cv");if(!cv)return;cv.className=(UI.zoom>1?"zoomed ":"")+(UI.drag?"grabbing ":"")+(RESCUE.picking?"gps-pick":"")}

/* ---------- rescue GPS tracker ---------- */
function formatRescueDistance(m){
  if(!isFinite(m))return"—";
  if(m<1)return "<1 m";
  if(m<1000)return Math.max(1,Math.round(m/5)*5)+" m";
  if(m<10)return (m/1000).toFixed(2)+" km";
  if(m<100)return (m/1000).toFixed(1)+" km";
  return Math.round(m/1000).toLocaleString("en-US")+" km";
}
function drawRescueOverlay(g){
  if(PAGE!=="app"||(!RESCUE.location&&RESCUE.zone===null))return;
  const z=RESCUE.zone!==null?Z[RESCUE.zone]:null;
  const tx=z?z.id%COLS*ZW+ZW/2:0,ty=z?Math.floor(z.id/COLS)*ZH+ZH/2:0;
  if(z){
    const x=z.id%COLS*ZW+2,y=Math.floor(z.id/COLS)*ZH+2;
    g.save();g.fillStyle="rgba(242,194,48,.1)";g.fillRect(x,y,ZW-4,ZH-4);
    g.strokeStyle="#f2c230";g.lineWidth=5;g.strokeRect(x+2,y+2,ZW-8,ZH-8);g.restore();
  }
  let team=null;
  if(RESCUE.location){
    const p=geoToScene(RESCUE.location.lat,RESCUE.location.lon);team={x:p.x,y:p.y};
  }
  let shown=team;
  if(team&&z&&(team.x<0||team.x>W||team.y<0||team.y>H)){
    const dx=team.x-tx,dy=team.y-ty,ix=dx?Math.abs((W/2-22)/dx):Infinity,iy=dy?Math.abs((H/2-22)/dy):Infinity,t=Math.min(1,ix,iy);
    shown={x:tx+dx*Math.max(0,t),y:ty+dy*Math.max(0,t)};
  }
  if(team&&z){
    const dist=haversineMeters(RESCUE.location,sceneToGeo(tx,ty));
    g.save();g.strokeStyle="rgba(242,194,48,.9)";g.lineWidth=3.5;g.setLineDash([10,7]);
    g.beginPath();g.moveTo(shown.x,shown.y);g.lineTo(tx,ty);g.stroke();g.setLineDash([]);
    const mx=(shown.x+tx)/2,my=(shown.y+ty)/2,label=formatRescueDistance(dist);
    g.font="700 12px 'IBM Plex Sans',sans-serif";const tw=g.measureText(label).width+16,lx=clamp(mx,tw/2+4,W-tw/2-4),ly=clamp(my,12,H-12);
    g.fillStyle="rgba(6,14,22,.88)";g.fillRect(lx-tw/2,ly-13,tw,24);g.fillStyle="#fff";g.textAlign="center";g.textBaseline="middle";g.fillText(label,lx,ly-.5);g.restore();
  }
  if(z)pin(g,tx,ty,"G","#f2c230");
  if(team)pin(g,shown.x,shown.y,"T","#3f9bd6");
}
function rescueLocationSnapshot(){
  return RESCUE.location?{location:{lat:RESCUE.location.lat,lon:RESCUE.location.lon},accuracy:RESCUE.accuracy,source:RESCUE.source}:null;
}
function rememberRescueLocation(snapshot){
  if(!snapshot)return;
  const last=RESCUE.locationHistory[RESCUE.locationHistory.length-1];
  if(last&&last.location&&snapshot.location&&Math.abs(last.location.lat-snapshot.location.lat)<1e-8&&Math.abs(last.location.lon-snapshot.location.lon)<1e-8)return;
  RESCUE.locationHistory.push(snapshot);if(RESCUE.locationHistory.length>20)RESCUE.locationHistory.shift();
}
function setRescueLocation(lat,lon,accuracy,source,track){
  if(!isFinite(lat)||!isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return;
  const samePoint=RESCUE.location&&Math.abs(RESCUE.location.lat-lat)<1e-8&&Math.abs(RESCUE.location.lon-lon)<1e-8;
  if(track&&RESCUE.location&&!samePoint)rememberRescueLocation(rescueLocationSnapshot());
  if(source==="map"){if(RESCUE.watch!==null)stopRescueGps(true);RESCUE.gpsState="off"}
  RESCUE.location={lat,lon};RESCUE.accuracy=isFinite(accuracy)?accuracy:null;RESCUE.updatedAt=Date.now();RESCUE.source=source;RESCUE.gpsError="";
  if(source==="gps")RESCUE.gpsState="active";
  renderRescueTracker();legend();render();
}
function clearRescueLocation(){
  if(!RESCUE.location)return;
  if(RESCUE.watch!==null)stopRescueGps(true);
  rememberRescueLocation(rescueLocationSnapshot());RESCUE.location=null;RESCUE.accuracy=null;RESCUE.updatedAt=0;RESCUE.source="";RESCUE.gpsState="off";RESCUE.gpsError="";
  renderRescueTracker();legend();render();toast("Rescue point cleared");
}
function revertRescueLocation(){
  const previous=RESCUE.locationHistory.pop();if(!previous)return;
  if(RESCUE.watch!==null)stopRescueGps(true);
  RESCUE.location=previous.location?{lat:previous.location.lat,lon:previous.location.lon}:null;RESCUE.accuracy=previous.accuracy;RESCUE.source=previous.source||"";RESCUE.updatedAt=Date.now();RESCUE.gpsState="off";RESCUE.gpsError="";
  renderRescueTracker();legend();render();toast(previous.location?"Previous rescue point restored":"Rescue point cleared");
}
function startRescueGps(){
  if(RESCUE.watch!==null)return;
  if(!navigator.geolocation){RESCUE.gpsState="error";RESCUE.gpsError="GPS is not supported by this browser.";renderRescueTracker();return}
  RESCUE.gpsState="locating";RESCUE.gpsError="";renderRescueTracker();
  RESCUE.watch=navigator.geolocation.watchPosition(pos=>{
    setRescueLocation(pos.coords.latitude,pos.coords.longitude,pos.coords.accuracy,"gps",RESCUE.source!=="gps");
  },err=>{
    if(RESCUE.watch!==null)navigator.geolocation.clearWatch(RESCUE.watch);
    RESCUE.watch=null;RESCUE.gpsState="error";
    RESCUE.gpsError=err.code===1?"Location permission was denied. Use Pick on map instead.":err.code===2?"GPS location is unavailable. Use Pick on map instead.":err.code===3?"GPS timed out. Try again or use Pick on map.":"Unable to read GPS. Use Pick on map instead.";
    renderRescueTracker();
  },{enableHighAccuracy:true,maximumAge:3000,timeout:15000});
}
function stopRescueGps(silent){
  if(RESCUE.watch!==null)navigator.geolocation.clearWatch(RESCUE.watch);
  RESCUE.watch=null;if(!silent){RESCUE.gpsState="off";RESCUE.gpsError="";renderRescueTracker()}
}
function setRescuePick(on){
  RESCUE.picking=on;syncView();renderRescueTracker();
  if(on)toast("Click the map to set the rescue team's location");
}
function setRescueZone(id,track,message){
  id=Number.isInteger(id)&&Z[id]?id:null;
  if(id===RESCUE.zone){UI.sel=id;refreshAll();return}
  if(track){RESCUE.zoneHistory.push(RESCUE.zone);if(RESCUE.zoneHistory.length>20)RESCUE.zoneHistory.shift()}
  RESCUE.zone=id;UI.sel=id;refreshAll();if(message)toast(message);
}
function clearRescueZone(){
  if(RESCUE.zone===null)return;
  RESCUE.zoneHistory.push(RESCUE.zone);if(RESCUE.zoneHistory.length>20)RESCUE.zoneHistory.shift();
  RESCUE.zone=null;UI.sel=null;refreshAll();toast("Destination point cleared");
}
function revertRescueZone(){
  if(!RESCUE.zoneHistory.length)return;
  const previous=RESCUE.zoneHistory.pop();RESCUE.zone=Number.isInteger(previous)?previous:null;UI.sel=RESCUE.zone;refreshAll();
  toast(RESCUE.zone===null?"Destination cleared":"Previous destination restored");
}
function renderRescueTracker(){
  const panel=$("#rescueTracker");if(!panel||PAGE!=="app")return;
  const select=$("#rescueZone");
  if(select){
    const selected=RESCUE.zone;
    select.innerHTML=`<option value="">Choose an affected zone…</option>`+Z.map(z=>`<option value="${z.id}">${z.name} · Level ${z.level} ${LVL[z.level]} · Priority ${z.rank}</option>`).join("");
    select.value=Z[selected]?String(selected):"";
  }
  const gpsBtn=$("#gpsBtn"),pickBtn=$("#mapPickBtn"),revertPoint=$("#revertLocationBtn"),clearPoint=$("#clearLocationBtn");
  if(gpsBtn){gpsBtn.textContent=RESCUE.watch!==null?"Stop GPS tracker":RESCUE.source==="gps"?"Restart GPS tracker":"Start GPS tracker";gpsBtn.setAttribute("aria-pressed",RESCUE.watch!==null?"true":"false")}
  if(pickBtn){pickBtn.setAttribute("aria-pressed",RESCUE.picking?"true":"false");pickBtn.textContent=RESCUE.picking?"Cancel map pick":"Pick on map"}
  if(revertPoint)revertPoint.disabled=!RESCUE.locationHistory.length;
  if(clearPoint)clearPoint.disabled=!RESCUE.location;
  const status=$("#gpsStatus"),coords=$("#gpsCoords"),accuracy=$("#gpsAccuracy");
  if(status){
    status.className="";
    if(RESCUE.gpsState==="locating")status.textContent="Finding GPS position…";
    else if(RESCUE.gpsState==="active"){status.textContent="GPS tracker active";status.classList.add("live")}
    else if(RESCUE.gpsState==="error"){status.textContent=RESCUE.gpsError||"GPS unavailable";status.classList.add("error")}
    else if(RESCUE.picking)status.textContent="Choose a point on the map";
    else status.textContent=RESCUE.source==="map"?"Map point set":"GPS is off";
    if(RESCUE.source==="map"&&RESCUE.gpsState==="off"){status.textContent="Map point selected";status.classList.add("live")}
  }
  if(coords)coords.textContent=RESCUE.location?RESCUE.location.lat.toFixed(5)+", "+RESCUE.location.lon.toFixed(5):"Not set";
  if(accuracy){
    accuracy.textContent=RESCUE.location?(RESCUE.accuracy!==null?"±"+Math.round(RESCUE.accuracy)+" m":"Map-selected point"):"Not available";
    accuracy.className=RESCUE.gpsState==="error"?"error":"";
  }
  const z=RESCUE.zone!==null?Z[RESCUE.zone]:null,meta=$("#rescueZoneMeta"),destination=$("#destinationPoint");
  if(meta)meta.innerHTML=z?`<b>${z.n}</b> buildings · estimated population <b>~${num(z.pop)}</b> · ${z.access} road access`:"No destination zone selected.";
  if(destination){
    if(z){const point=sceneToGeo(z.id%COLS*ZW+ZW/2,Math.floor(z.id/COLS)*ZH+ZH/2);destination.textContent=`Destination point (${z.name}): ${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}`}
    else destination.textContent="Destination point: Not set";
  }
  const revertZone=$("#revertZoneBtn"),clearZone=$("#clearZoneBtn");
  if(revertZone)revertZone.disabled=!RESCUE.zoneHistory.length;
  if(clearZone)clearZone.disabled=RESCUE.zone===null;
  const distEl=$("#rescueDistance"),eta=$("#rescueEta");
  if(distEl&&eta){
    if(!RESCUE.location){distEl.textContent="—";eta.textContent="Set a team location first."}
    else if(!z){distEl.textContent="—";eta.textContent="Choose an affected destination zone."}
    else{
      const meters=haversineMeters(RESCUE.location,sceneToGeo(z.id%COLS*ZW+ZW/2,Math.floor(z.id/COLS)*ZH+ZH/2));
      const minutes=Math.max(1,Math.round(meters/(500*60)));
      distEl.textContent=formatRescueDistance(meters);eta.textContent=`About ${minutes} min at 30 km/h (straight-line estimate).`;
    }
  }
}
function initRescueTracker(){
  if(PAGE!=="app"||!$("#rescueTracker"))return;
  const gpsBtn=$("#gpsBtn"),pickBtn=$("#mapPickBtn"),zone=$("#rescueZone"),revertPoint=$("#revertLocationBtn"),clearPoint=$("#clearLocationBtn"),revertZone=$("#revertZoneBtn"),clearZone=$("#clearZoneBtn");
  if(gpsBtn)gpsBtn.onclick=()=>{if(RESCUE.watch!==null)stopRescueGps();else startRescueGps()};
  if(pickBtn)pickBtn.onclick=()=>setRescuePick(!RESCUE.picking);
  if(revertPoint)revertPoint.onclick=revertRescueLocation;
  if(clearPoint)clearPoint.onclick=clearRescueLocation;
  if(revertZone)revertZone.onclick=revertRescueZone;
  if(clearZone)clearZone.onclick=clearRescueZone;
  if(zone)zone.onchange=()=>setRescueZone(zone.value===""?null:+zone.value,true);
  window.addEventListener("pagehide",()=>stopRescueGps(true));
  renderRescueTracker();
}

/* viewer canvas interactions */
function initViewer(){
  const cv=$("#cv");if(!cv)return;
  let lastHover=null;
  cv.addEventListener("pointerdown",e=>{
    cv.setPointerCapture(e.pointerId);
    const p=toScene(e);
    if(RESCUE.picking){
      const geo=sceneToGeo(clamp(p.x,0,W),clamp(p.y,0,H));setRescuePick(false);setRescueLocation(geo.lat,geo.lon,null,"map",true);
      toast("Rescue team location set from map");syncView();return;
    }
    if(UI.zoom<=1&&UI.view==="slider"){UI.drag="slider";UI.sx=clamp(p.x/W,.02,.98);render()}
    else if(UI.zoom>1){UI.drag="pan";UI.pan0={x:e.clientX,y:e.clientY,ox:UI.ox,oy:UI.oy}}
    else{const b=pickBuilding(p);
      if(b>=0&&(UI.view==="mask"||UI.view==="buildings")){UI.hb=b;setRescueZone(S.B[b].z,true,"Destination updated")}
      else{UI.hb=-1;const z=Math.floor(p.y/ZH)*COLS+Math.floor(p.x/ZW);
        if(z>=0&&z<Z.length)setRescueZone(z,true,"Destination updated");
        else setRescueZone(null,true,"Destination cleared")}
    selCard();render()}
    syncView();
  });
  cv.addEventListener("pointermove",e=>{
    if(UI.drag==="slider"){const p=toScene(e);UI.sx=clamp(p.x/W,.02,.98);render();return}
    if(UI.drag==="pan"&&UI.pan0){const r=cvRect(),dx=(e.clientX-UI.pan0.x)/r.width*W/UI.zoom,dy=(e.clientY-UI.pan0.y)/r.height*H/UI.zoom;
      UI.ox=clamp(UI.pan0.ox-dx,0,W-W/UI.zoom);UI.oy=clamp(UI.pan0.oy-dy,0,H-H/UI.zoom);clampView();render();return}
    if(UI.drag)return;
    const p=toScene(e);let z=Math.floor(p.y/ZH)*COLS+Math.floor(p.x/ZW);if(z<0||z>=Z.length)z=-1;
    const b=UI.view==="mask"||UI.view==="buildings"?pickBuilding(p):-1;
    if(UI.hz!==z||UI.hb!==b){UI.hz=z;UI.hb=b;render()}
    if(b>=0)showTip(e,tipText(b));else if(UI.zones&&z>=0)showTip(e,tipText());else hideTip();
    if(!lastHover||lastHover!==z){lastHover=z;cv.classList.toggle("hover",true)}
  });
  const end=()=>{UI.drag=null;UI.pan0=null;syncView();hideTip()};
  cv.addEventListener("pointerup",end);cv.addEventListener("pointercancel",end);
  cv.addEventListener("wheel",e=>{e.preventDefault();const p=toScene(e),r=cvRect();
    const dz=Math.exp(-e.deltaY*(e.shiftKey?0.01:0.0012)),z=clamp(UI.zoom*dz,1,7);
    const Lx=(e.clientX-r.left)/r.width*W,Ly=(e.clientY-r.top)/r.height*H;
    UI.ox=p.x-Lx/z;UI.oy=p.y-Ly/z;UI.zoom=z;clampView();syncView();render()},{passive:false});
  cv.addEventListener("dblclick",e=>{const p=toScene(e),r=cvRect(),Lx=(e.clientX-r.left)/r.width*W,Ly=(e.clientY-r.top)/r.height*H;
    const z=UI.zoom>1?1:2.2;UI.ox=p.x-Lx/z;UI.oy=p.y-Ly/z;UI.zoom=z;clampView();syncView();render()});
  $("#zoomIn").onclick=()=>{UI.zoom=clamp(UI.zoom*1.4,1,7);clampView();syncView();render()};
  $("#zoomOut").onclick=()=>{UI.zoom=clamp(UI.zoom/1.4,1,7);UI.zoom===1&&(UI.ox=UI.oy=0);clampView();syncView();render()};
  $("#zoomReset").onclick=()=>{UI.zoom=1;UI.ox=UI.oy=0;syncView();render()};
  $("#zoneToggle").checked=UI.zones;
  $("#zoneToggle").onchange=e=>{UI.zones=e.target.checked;render()};
}

/* ---------- inputs (dashboard) ---------- */
function chips(){const el=$("#disChips");if(!el)return;
  el.innerHTML=DIS.map(([k,n])=>`<button class="chip" aria-pressed="${k===store.disaster}" data-d="${k}">${n}</button>`).join("");
  $$("#disChips .chip").forEach(b=>b.onclick=()=>{store.disaster=b.dataset.d;save();ensureScene();UI.sel=null;refreshAll();
    $$("#disChips .chip").forEach(x=>x.setAttribute("aria-pressed",x===b));pChips()});}
function handleFile(k,f){
  if(!f||!f.type.startsWith("image/"))return toast("Please choose an image file");
  const rd=new FileReader();rd.onload=()=>{const im=new Image();im.onload=()=>{img[k]=im;files[k]=f;S=null;setThumb(k,im.src);toast("Image added");
    if(files.pre&&files.post&&img.pre&&img.post)runReal();else{ensureScene();refreshAll()}};im.src=rd.result};rd.readAsDataURL(f);
}
function coverGeo(im){const s=Math.max(W/im.width,H/im.height),dw=im.width*s,dh=im.height*s;return{s,dx:(W-dw)/2,dy:(H-dh)/2}}
function runReal(){
  if(ML.running||!files.pre||!files.post)return;ML.running=true;
  const fd=new FormData();fd.append("pre",files.pre);fd.append("post",files.post);
  fetch("/api/analyze",{method:"POST",body:fd})
    .then(async r=>{const j=await r.json();ML.running=false;
      if(j.ok&&j.buildings&&j.buildings.length){applyModel(j);toast(`${j.count} buildings graded by ${j.model||"DamageNet"} (real model)`)}
      else{toast("Model offline — simulation used");ensureScene();refreshAll()}})
    .catch(()=>{ML.running=false;toast("Model offline — simulation used");ensureScene();refreshAll()});
}
function applyModel(j){
  buildScene();
  const geo=coverGeo(img.pre),B=[];
  j.buildings.forEach((bd,i)=>{
    const ra=(((i+1)*2654435761)>>>0)/4294967296,type=ra<.7?"res":"com";
    const x=Math.round(bd.x*geo.s+geo.dx),y=Math.round(bd.y*geo.s+geo.dy),w=Math.max(2,Math.round(bd.w*geo.s)),h=Math.max(2,Math.round(bd.h*geo.s));
    if(x>=W||y>=H)return;
    const z=clamp(Math.floor(y/ZH)*COLS+Math.floor(x/ZW),0,COLS*ROWS-1);
    const dmg=clamp(bd.dmg,0,3);
    B.push({x,y,w,h,z,type,roof:"#9aa3ab",dmg,conf:clamp(bd.conf,0,.99),corr:0,days:[dmg,dmg,dmg,dmg],
      ppl:type==="res"?Math.round(2+ra*5):Math.round(1+ra*7),
      val:type==="res"?Math.round(150000+ra*240000):Math.round(340000+ra*660000)});
  });
  S.B=B.length?B:S.B;S.real=true;S.key="real|"+Date.now();
  Z=[];G={pop:0,loss:0};analyze();refreshAll();
}
function bindDrops(){$$(".drop").forEach(d=>{const k=d.dataset.k;
  d.querySelector("input").onchange=e=>handleFile(k,e.target.files[0]);
  ["dragenter","dragover"].forEach(ev=>d.addEventListener(ev,e=>{e.preventDefault();d.classList.add("over")}));
  ["dragleave","drop"].forEach(ev=>d.addEventListener(ev,e=>{e.preventDefault();d.classList.remove("over")}));
  d.addEventListener("drop",e=>handleFile(k,e.dataTransfer.files[0]));});}
const STEPS=["Finding buildings in the before image","Aligning before and after crops","Grading damage for each building","Rolling grades up into zone levels","Scoring rescue priority"];
function bindRun(){const rb=$("#runBtn");if(!rb)return;
  rb.onclick=async()=>{if(UI.running)return;UI.running=true;const b=$("#runBtn"),ol=$("#steps");b.disabled=true;b.textContent="Running";
    ol.innerHTML=STEPS.map(s=>`<li>${s}</li>`).join("");ol.classList.add("on");
    const li=[...ol.children];
    for(let i=0;i<li.length;i++){li[i].className="run";await sleep(420);li[i].className="done"}
    ensureScene();UI.sel=null;UI.zoom=1;UI.ox=UI.oy=0;refreshAll();setView("mask");fadeStage();
    b.disabled=false;b.textContent="Run assessment";UI.running=false;
    await sleep(900);ol.classList.remove("on");toast("Assessment complete")};
  const nb=$("#newBtn");if(nb)nb.onclick=()=>{store.seed=Math.floor(Math.random()*900)+1;delete store.center;save();resetScene();ensureBase();ensureOSM();updEvBadge()};
  const rb2=$("#resetBtn");if(rb2)rb2.onclick=()=>{files.pre=files.post=null;resetScene();toast("Back to the sample scene")};
}

function resetScene(){img.pre=img.post=null;files.pre=files.post=null;S=null;UI.sel=null;RESCUE.zone=null;RESCUE.zoneHistory=[];UI.zoom=1;UI.ox=UI.oy=0;$$(".drop").forEach(d=>d.classList.remove("has"));ensureScene();refreshAll()}
/* ---------- shared result renderers ---------- */
function refreshAll(){ensureScene();if(PAGE==="app"){kpis();legend();render();selCard();envLine();renderRescueTracker()}else if(PAGE==="zones"){zoneCards();detail();donut()}else if(PAGE==="priority"){ptable()}else if(PAGE==="protocol"){protocol()}else if(PAGE==="report"){report()}else if(PAGE==="ops"){renderOps()}else if(PAGE==="research"){matrix()}}
function updSel(){if(PAGE==="zones"){zoneCards();detail();donut()}if(PAGE==="priority")ptable();if($("#cv"))render()}
function updSel2(zid){UI.sel=zid;refreshAll();render()}
function tot(){const c=[0,0,0,0];S.B.forEach(b=>c[b.dmg]++);return c}
function envLine(){
  const el=$("#envLine");if(!el)return;
  const top=[...Z].sort((a,b)=>a.rank-b.rank)[0];
  el.innerHTML=`<b>${S.B.length}</b> buildings analysed &middot; <b>Estimated population ~${num(G.pop)}</b> &middot; <b>Est. economic loss ${money(G.loss)}</b> &middot; Rescue first: <b>${top.name}</b> (prior. ${top.pri}) &middot; <b>${CORR}</b> label${CORR===1?"":"s"} corrected by analysts &middot; Roads/access derived from the network overlay.`;
}
function kpis(){
  const c=tot(),n=S.B.length,dm=n-c[0];
  const meanConf=Math.round((Z.reduce((a,z)=>a+z.conf,0)/Z.length)*100);
  const k=[[n,1,"","buildings found"],
    [Math.round((dm/n)*100),1,"%","of buildings damaged"],
    [G.pop,1,"","estimated population"],
    [meanConf,1,"%","mean model confidence"]];
  $("#kpis").innerHTML=k.map(([a,isNum,s,l])=>`<div class="kpi"><b data-c="${a}" data-s="${s}" data-n="${isNum}">${isNum?0:a}</b><span>${l}</span></div>`).join("");
  $$("#kpis .kpi b").forEach(el=>{if(el.dataset.n==="1")countTo(el,+el.dataset.c,el.dataset.s)});
}
function zoneCards(){
  $("#zgrid").innerHTML=Z.map(z=>`<button class="zc" data-z="${z.id}" aria-pressed="${UI.sel===z.id}"><div class="t"><span>${z.name}</span><span class="badge" style="background:${SEV[z.level-1]}">Level ${z.level}</span></div>
   <div class="bar">${z.c.map((v,i)=>`<i style="width:${z.n?v/z.n*100:0}%;background:${SEV[i]}"></i>`).join("")}</div><small>${z.dmgPct}% damaged &middot; ${z.n} buildings</small><br><small class="hang">Population <b>~${num(z.pop)}</b> &middot; <b>${money(z['loss'])}</b> loss &middot; conf <b>${Math.round(z.conf*100)}%</b></small></button>`).join("");
  $$(".zc").forEach(b=>b.onclick=()=>selectZone(+b.dataset.z,false));
}
function selectZone(i,scroll){
  if(i<0||i>=Z.length||isNaN(i))return;
  UI.sel=UI.sel===i?null:i;updSel();
  if(scroll&&UI.sel!==null&&$(".zc")){$("#zgrid")&&$("#zgrid").closest("section").scrollIntoView({behavior:"smooth",block:"start"})}
}
function detail(){
  const z=Z[UI.sel];const el=$("#detail");
  if(!z){if(el)el.innerHTML=`<div style="grid-column:1/-1"><h3>No zone selected</h3><p class="hint">Select a zone card to see its building count, population and recommended response.</p></div>`;return}
  if(el)el.innerHTML=`<div><h3>${z.name}: Level ${z.level}, ${LVL[z.level]}</h3><dl class="kv"><dt>Buildings</dt><dd>${z.n}</dd><dt>Estimated population</dt><dd>~${num(z.pop)}</dd><dt>Economic loss</dt><dd>${money(z['loss'])}</dd>${DMG.map((d,i)=>`<dt>${d}</dt><dd>${z.c[i]}</dd>`).join("")}<dt>Building type</dt><dd>${z.type} (${z.resPct}% residential)</dd><dt>Network access</dt><dd>${z.access} (from road cut-offs)</dd><dt>Mean confidence</dt><dd>${Math.round(z.conf*100)}%${z.corr?` (${z.corr} corrected label${z.corr===1?"":"s"})`:""}</dd><dt>Priority</dt><dd>${z.pri} of 100, rank ${z.rank} of ${Z.length}</dd></dl></div>
  <div><h3>Recommended response</h3><p>${PROTO[store.disaster][z.level-1]}</p><p class="hint" style="margin-top:8px">${DNAME[store.disaster]}, level ${z.level}. Quick view: <a href="ops.html" style="color:var(--acc)">shelters &amp; resource dispatch</a>.</p></div>`;
}
function selCard(){const c=$("#selCard");if(!c)return;
  const b=UI.hb>=0?S.B[UI.hb]:null;const z=b?Z[b.z]:UI.sel>=0?Z[UI.sel]:null;
  if(!z){c.style.display="none";return}
  c.style.display="block";
  if(b){
    c.innerHTML=`<b>${z.name} &middot; Building ${b.z+1}</b> &middot; ${b.type==="res"?"Residential":"Commercial"}<br>
    <span>${DMG[b.dmg]} &middot; population ~${num(b.ppl)} &middot; ${money(b.val)} &middot; conf ${Math.round(b.conf*100)}%${b.corr>0?" &middot; <i style='color:#d9b0ff'>analyst-corrected</i>":""}</span><br>
    <label style="font-size:11px;color:#aabac8;display:block;margin:6px 0 3px">Estimate / correct this label (again re-scores the zone)</label>
    <select class="selexp" id="lbGrade">${DMG.map((d,i)=>`<option value="${i}" ${i===b.dmg?"selected":""}>${i} &middot; ${d}</option>`).join("")}</select>`;
    const sel=$("#lbGrade");if(sel)sel.onchange=()=>{
      const v=+sel.value;b.dmg=v;b.days=[v,v,v,v];b.conf=.99;b.corr++;Z=[];analyze();CORR=Z.reduce((a,z)=>a+z.corr,0);refreshAll();envLine();toast("Label corrected, zones re-scored")};
  }else{
    c.innerHTML=`<b>${z.name} &middot; Level ${z.level}</b><br><span>${z.n} buildings &middot; population ~${num(z.pop)} &middot; ${z.access}</span><br><span>${PROTO[store.disaster][z.level-1].split(".")[0]}.</span>`;
  }
}
function donut(){
  const c=tot(),n=S.B.length,R=44,C=2*Math.PI*R;let off=0;
  const segs=c.map((v,i)=>{const l=v/n*C,s=`<circle r="${R}" cx="60" cy="60" fill="none" stroke="${SEV[i]}" stroke-width="18" stroke-dasharray="${l} ${C-l}" stroke-dashoffset="${-off}" transform="rotate(-90 60 60)"/>`;off+=l;return s}).join("");
  $("#donut").innerHTML=`<svg viewBox="0 0 120 120" width="120" height="120" role="img" aria-label="Damage class share">${segs}<text x="60" y="58" text-anchor="middle" font-size="20" font-weight="800" fill="currentColor" font-family="Bricolage Grotesque,sans-serif">${n}</text><text x="60" y="74" text-anchor="middle" font-size="9.5" fill="currentColor" opacity=".65">buildings</text></svg>
  <ul class="dl">${c.map((v,i)=>`<li><b style="background:${SEV[i]}"></b>${DMG[i]}<em>${v}</em></li>`).join("")}</ul>`;
  const lv=[1,2,3,4].map(l=>Z.filter(z=>z.level===l).length);
  $("#lvlbars").innerHTML=lv.map((v,i)=>`<div style="display:flex;align-items:center;gap:10px;margin:7px 0;font-size:13.5px"><span style="width:74px">Level ${i+1}</span><span style="flex:1;height:10px;background:var(--line);border-radius:5px;overflow:hidden"><i style="display:block;height:100%;width:${v/Z.length*100}%;background:${SEV[i]}"></i></span><span style="width:18px;text-align:right">${v}</span></div>`).join("");
}
function ptable(){
  if(!$("#ptable"))return;
  const q=($("#q")?.value||"").trim().toLowerCase();
  const rows=[...Z].sort((a,b)=>a.rank-b.rank).filter(z=>{
    if($("#fLvl")&&+$("#fLvl").value&&z.level!==+$("#fLvl").value)return false;
    if($("#fType")&&$("#fType").value&&z.type!==$("#fType").value)return false;
    if(!q)return true;return [z.name,"level "+z.level,"l"+z.level,LVL[z.level],z.type,z.access].join(" ").toLowerCase().includes(q)});
  $("#ptable tbody").innerHTML=rows.length?rows.map(z=>`<tr data-z="${z.id}" class="${UI.sel===z.id?"sel":""}"><td>${z.rank}</td><td><b>${z.name}</b></td><td><span class="badge" style="background:${SEV[z.level-1]}">L${z.level}</span></td><td>${z.dmgPct}%</td><td>${num(z.pop)}</td><td>${money(z['loss'])}</td><td>${Math.round(z.conf*100)}%</td><td>${z.access}</td><td><span class="pbar" style="width:${z.pri*.8}px"></span>${z.pri}</td></tr>`).join(""):`<tr><td colspan="9" style="text-align:center;color:var(--mut);padding:22px">No zones match. Clear the search or choose All levels.</td></tr>`;
  $$("#ptable tbody tr[data-z]").forEach(t=>t.onclick=()=>{UI.sel=+t.dataset.z;updSel()});
}
function pChips(){const el=$("#pChips");if(!el)return;
  el.innerHTML=[1,2,3,4].map(l=>`<button class="chip" data-l="${l}" aria-pressed="${store.plv===l}">Level ${l}: ${LVL[l]}</button>`).join("");
  $$("#pChips .chip").forEach(b=>b.onclick=()=>{store.plv=+b.dataset.l;save();protocol()});
}
function protocol(){
  if(!$("#bigproto"))return;const l=store.plv;
  pChips();
  $("#bigproto").style.borderColor=SEV[l-1];
  $("#bigproto").innerHTML=`<h3>${DNAME[store.disaster]}, level ${l}</h3><p>${PROTO[store.disaster][l-1]}</p>`;
  $("#plist").innerHTML=PROTO[store.disaster].map((t,i)=>`<li class="${i+1===l?"on":""}"><span><span class="badge" style="background:${SEV[i]}">Level ${i+1}</span></span><span>${t}</span></li>`).join("");
}
function reportText(){
  const c=tot(),n=S.B.length,rows=[...Z].sort((a,b)=>a.rank-b.rank);
  let t=`DISASTER ASSESSMENT REPORT\nEvent type: ${DNAME[store.disaster]}\nBuildings analysed: ${n}. Damaged: ${n-c[0]} (${Math.round((n-c[0])/n*100)}%). Destroyed: ${c[3]}.\nEstimated population: ~${num(G.pop)}. Economic loss est.: ${money(G.loss)}.\n\nZones in rescue order:\n`;
  rows.forEach(z=>{t+=`\n${z.rank}. ${z.name}: Level ${z.level} (${LVL[z.level]}), priority ${z.pri}/100\n   ${z.n} buildings; ${z.dmgPct}% damaged; ${z.type.toLowerCase()} area; estimated population ~${num(z.pop)}; est. loss ${money(z['loss'])}; access ${z.access.toLowerCase()}; confidence ${Math.round(z.conf*100)}%.\n   Response: ${PROTO[store.disaster][z.level-1]}\n`});
  return t;
}
function csvText(){
  const q=s=>'"'+String(s).replace(/"/g,'""')+'"';
  return ["rank,zone,level,severity,buildings,no_damage,minor,major,destroyed,residential_pct,building_type,population,loss_value,confidence_pct,access,priority,protocol",
  ...[...Z].sort((a,b)=>a.rank-b.rank).map(z=>[z.rank,z.name,z.level,LVL[z.level],z.n,...z.c,z.resPct,z.type,z.pop,Math.round(z['loss']),Math.round(z.conf*100),z.access,z.pri,q(PROTO[store.disaster][z.level-1])].join(","))].join("\n");
}
function buildingCsv(){
  const q=s=>'"'+String(s).replace(/"/g,'""')+'"';
  const row=b=>[b.z+1,q(DNAME[store.disaster]),q(b.type==="res"?"Residential":"Commercial"),b.dmg,q(DMG[b.dmg]),Math.round(b.x),Math.round(b.y),Math.round(b.x+b.w),Math.round(b.y+b.h),b.ppl,Math.round(b.val),Math.round(b.val*LOSS_PCT[b.dmg]),b.conf.toFixed(3),b.corr>0?"yes":"no"].join(",");
  return ["zone,disaster,building_type,damage_code,damage_class,x_min,y_min,x_max,y_max,population,value,loss,confidence,corrected",
    ...S.B.map(row)].join("\n");
}
function report(){const el=$("#rep");if(!el)return;el.textContent=reportText()}
async function copy(t,msg){try{await navigator.clipboard.writeText(t)}catch(e){const a=document.createElement("textarea");a.value=t;document.body.appendChild(a);a.select();try{document.execCommand("copy")}catch(_){}a.remove()}toast(msg)}
function matrix(){
  const el=$("#matrix");if(!el)return;
  const h=DIS.map(d=>d[1]),f=MV_FACTOR[(store.mv||1)-1]||1;
  el.innerHTML=`<thead><tr><th>Train on / test on</th>${h.map(x=>`<th style="padding:10px 6px">${x}</th>`).join("")}</tr></thead><tbody>${MATRIX.map((row,i)=>`<tr><td>${h[i]}</td>${row.map((v,j)=>`<td style="background:hsla(${Math.min(1,f*v)*125},65%,45%,.5)"><button data-i="${i}" data-j="${j}" aria-pressed="false" aria-label="Train ${h[i]}, test ${h[j]}: ${(f*v).toFixed(2)}">${(f*v).toFixed(2)}</button></td>`).join("")}</tr>`).join("")}</tbody>`;
  const mn=$("#mnote");if(mn)mn.innerHTML=`Click any cell. Rows are the training disaster, columns are the test disaster, values are placeholder F1 scores. Model variant ${store.mv||1} (${["in-domain baseline","retrained with 5% more data","quantised for edge deployment"][(store.mv||1)-1]}) scales every cell.`;
  const mvSel=$("#mvSel");if(mvSel)$$("#mvSel button").forEach(bb=>bb.onclick=()=>{store.mv=+bb.dataset.m;save();matrix()});
  $$("#matrix button").forEach(b=>b.onclick=()=>{$$("#matrix button").forEach(x=>x.setAttribute("aria-pressed",x===b));
    const i=+b.dataset.i,j=+b.dataset.j,v=f*MATRIX[i][j],base=f*MATRIX[i][i];
    mn.innerHTML=i===j?`<b>Trained and tested on ${h[i]}:</b> F1 ${v.toFixed(2)}. This is the in-domain baseline.`:`<b>Trained on ${h[i]}, tested on ${h[j]}:</b> F1 ${v.toFixed(2)}, a drop of ${(base-v).toFixed(2)} from the ${h[i]} baseline of ${base.toFixed(2)}.`;});
}

/* ---------- operations: shelters + resource dispatch ---------- */
function segBlocked(seg){
  if(seg.br)return false;
  if(seg.cut)return "cut";
  if(S.water){const n=6;for(let k=1;k<n;k++){const px=seg.x1+(seg.x2-seg.x1)*k/n,py=seg.y1+(seg.y2-seg.y1)*k/n;
    if(S.water(px,py))return "flood"}}
  return false;
}
function segIntersect(a,b){
  const sx1=a.x1,sy1=a.y1,sx2=a.x2,sy2=a.y2,tx1=b.x1,ty1=b.y1,tx2=b.x2,ty2=b.y2;
  const dx=sx2-sx1,dy=sy2-sy1,ex=tx2-tx1,ey=ty2-ty1;
  const den=dx*ey-dy*ex;if(Math.abs(den)<1e-6)return null;
  const qx=tx1-sx1,qy=ty1-sy1;
  const t=(qx*ey-qy*ex)/den,u=(qx*dy-qy*dx)/den;
  if(t<=.004||t>=.996||u<=.004||u>=.996)return null;
  return{t,u,x:sx1+t*dx,y:sy1+t*dy};
}
function buildRoadGraph(segs){
  const splits=segs.map(s=>[{x:s.x1,y:s.y1,t:0},{x:s.x2,y:s.y2,t:1}]);
  for(let i=0;i<segs.length;i++)for(let j=i+1;j<segs.length;j++){
    const X=segIntersect(segs[i],segs[j]);if(!X)continue;
    splits[i].push({x:X.x,y:X.y,t:X.t});splits[j].push({x:X.x,y:X.y,t:X.u});
  }
  const pkey=(x,y)=>(Math.round(x*2))+":"+(Math.round(y*2));
  const nodes=[],nidx=new Map(),edges=[],egIdx=new Map();
  const addNode=(x,y)=>{const k=pkey(x,y);let i=nidx.get(k);if(i===undefined){i=nodes.length;nidx.set(k,i);nodes.push([x,y])}return i};
  segs.forEach((seg,i)=>{
    const sp=splits[i].sort((a,b)=>a.t-b.t);
    const uni=[];
    for(const p of sp){const k=pkey(p.x,p.y);if(!uni.length||uni[uni.length-1].k!==k)uni.push({x:p.x,y:p.y,k});}
    for(let u=0;u<uni.length-1;u++){
      const a=addNode(uni[u].x,uni[u].y),b=addNode(uni[u+1].x,uni[u+1].y);if(a===b)continue;
      const len=Math.hypot(uni[u+1].x-uni[u].x,uni[u+1].y-uni[u].y);
      const key=a<b?a+":"+b:b+":"+a;
      if(egIdx.has(key))continue;egIdx.set(key,edges.length);
      edges.push({a,b,len,blk:segBlocked(seg)});
    }
  });
  return{nodes,edges,emd:egIdx};
}
let ROADGRAPH=null;
function currentGraph(){const k=S.key+"|"+S.roads.length;if(ROADGRAPH&&ROADGRAPH.k===k)return ROADGRAPH;ROADGRAPH=buildRoadGraph(S.roads);ROADGRAPH.k=k;return ROADGRAPH}
function findRoute(fromZ,toZ){
  const gr=currentGraph();if(gr.nodes.length<2)return{pts:[],bad:[]};
  const cx=fromZ%COLS*ZW+ZW/2,cy=Math.floor(fromZ/COLS)*ZH+ZH/2;
  const tx=toZ%COLS*ZW+ZW/2,ty=Math.floor(toZ/COLS)*ZH+ZH/2;
  const near=(x,y)=>{let b=0,bd=1e15;gr.nodes.forEach((p,i)=>{const d=(p[0]-x)**2+(p[1]-y)**2;if(d<bd){bd=d;b=i}});return b};
  const start=near(cx,cy),end=near(tx,ty);
  if(start===end)return{pts:[[cx,cy],[tx,ty]],bad:[false]};
  const N=gr.nodes.length,adj=Array.from({length:N},()=>[]);
  gr.edges.forEach(e=>{adj[e.a].push([e.b,e.len,e.blk]);adj[e.b].push([e.a,e.len,e.blk])});
  const PEN=300,g=new Float64Array(N).fill(1e15),prev=new Int32Array(N).fill(-1);g[start]=0;
  const h=i=>Math.hypot(gr.nodes[i][0]-tx,gr.nodes[i][1]-ty);
  const f=new Float64Array(N).fill(1e15);f[start]=h(start);const open=[start];let guard=0;
  while(open.length&&guard++<N*6){
    let bi=0;for(let q=1;q<open.length;q++)if(f[open[q]]<f[open[bi]])bi=q;
    const cur=open.splice(bi,1)[0];if(cur===end)break;
    for(const[to,len,blk]of adj[cur]){const t=g[cur]+len+(blk?PEN:0);if(t<g[to]){g[to]=t;prev[to]=cur;f[to]=t+h(to);open.push(to)}}
  }
  const path=[];let u=end;while(u!==-1){path.push(u);u=prev[u]}path.reverse();
  const pts=[[cx,cy]];for(const i of path)pts.push(gr.nodes[i]);pts.push([tx,ty]);
  const bad=[false];
  for(let k=0;k<path.length-1;k++){const a=path[k],b=path[k+1],key=a<b?a+":"+b:b+":"+a;
    const e=gr.edges[gr.emd.get(key)];bad.push(e?e.blk:false)}
  bad.push(false);
  return{pts,bad};
}
function drawRoute(g,route){
  if(!route||!route.pts||route.pts.length<2)return;
  g.save();g.lineJoin="round";g.lineCap="round";
  g.strokeStyle="rgba(11,127,120,.25)";g.lineWidth=11;polyline(g,route.pts,route.bad);
  g.strokeStyle="#5bd6c8";g.lineWidth=5;g.setLineDash([]);pathSegs(g,route.pts,route.bad,false);
  g.strokeStyle="#f2c230";g.lineWidth=5;g.setLineDash([9,7]);pathSegs(g,route.pts,route.bad,true);
  g.setLineDash([]);g.strokeStyle="rgba(255,255,255,.9)";g.lineWidth=1.2;
  route.pts.forEach((p,i)=>{if(i&&i<route.pts.length-1){g.beginPath();g.arc(p[0],p[1],2.4,0,7);g.stroke()}});
  g.restore();
  pin(g,route.pts[0][0],route.pts[0][1],"A","#e5484d");
  pin(g,route.pts[route.pts.length-1][0],route.pts[route.pts.length-1][1],"B","#34c98a");
}
function pathSegs(g,pts,bad,onlyBad){g.beginPath();let inRun=false;
  for(let i=0;i<pts.length-1;i++){if(!!bad[i]===onlyBad){if(!inRun){g.moveTo(pts[i][0],pts[i][1]);inRun=true}}else inRun=false;
    if(inRun)g.lineTo(pts[i+1][0],pts[i+1][1])}
  g.stroke()}
function polyline(g,pts,bad){g.beginPath();g.moveTo(pts[0][0],pts[0][1]);for(let i=1;i<pts.length;i++)g.lineTo(pts[i][0],pts[i][1]);g.stroke()}
function pin(g,x,y,t,color){
  g.fillStyle="rgba(6,14,22,.85)";g.beginPath();g.arc(x,y,11,0,7);g.fill();
  g.fillStyle=color;g.beginPath();g.arc(x,y,8,0,7);g.fill();
  g.fillStyle="#fff";g.font="700 10px 'IBM Plex Sans',sans-serif";g.textAlign="center";g.textBaseline="middle";g.fillText(t,x,y+.5);
  g.textAlign="left";g.textBaseline="alphabetic";
}
function opsMap(){
  const cv=$("#opsMap");if(!cv||!S.roads)return;const g=cv.getContext("2d"),S2=Math.min(cv.width/W,cv.height/H);
  const dx=(cv.width-W*S2)/2,dy=(cv.height-H*S2)/2;
  g.fillStyle="#0a1218";g.fillRect(0,0,cv.width,cv.height);
  g.setTransform(S2,0,0,S2,dx,dy);
  if(S.pre)g.drawImage(S.pre,0,0);
  Z.forEach(z=>{const c=z.id%COLS,q=Math.floor(z.id/COLS);
    g.globalAlpha=z.level>=3?.18:z.level===2?.09:.05;g.fillStyle=SEV[z.level-1];g.fillRect(c*ZW,q*ZH,ZW-2,ZH-2);g.globalAlpha=1});
  renderRoads(g);
  if(S.closures){g.strokeStyle="rgba(226,68,77,.8)";g.lineWidth=2;S.closures.forEach(poly=>{g.beginPath();poly.forEach((p,i)=>{i?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1])});g.closePath();g.stroke()})}
  shelterPlan().forEach(p=>{if(p.safe){const sx=p.sh?p.sh.x:p.safe.id%COLS*ZW+ZW/2,sy=p.sh?p.sh.y:Math.floor(p.safe.id/COLS)*ZH+ZH/2;
    pin(g,sx,sy,(p.sh?p.sh.name:p.safe.name).replace(/\D/g,""),"#34c98a")}});
  if(UI.route)drawRoute(g,UI.route);
  g.setTransform(1,0,0,1,0,0);
}
function shelterPlan(){
  const safe=Z.filter(z=>z.level<=2&&z.access!=="Cut-off").sort((a,b)=>b.pop-a.pop);
  const hot=Z.filter(z=>z.level>=3);
  const shs=(S.shelters&&S.shelters.length)?S.shelters:[];
  const used=new Set();
  return hot.map(z=>{
    const zx=z.id%COLS*ZW+ZW/2,zy=Math.floor(z.id/COLS)*ZH+ZH/2;
    let sh=null,sd=1e9;
    shs.forEach(s=>{const d=Math.hypot(s.x-zx,s.y-zy);if(d<sd){sd=d;sh=s}});
    if(sh&&sd<700&&!used.has("s"+Math.round(sh.x)+","+Math.round(sh.y))){
      const zid=Math.floor(sh.y/ZH)*COLS+Math.floor(sh.x/ZW);
      if(safe.some(s=>s.id===zid))sh=null;
      else{used.add("s"+Math.round(sh.x)+","+Math.round(sh.y));return{zone:z,safe:{id:zid,name:sh.name,x:sh.x,y:sh.y},sh,cap:Math.ceil(z.pop*.6*.8)}}
    }
    let best=null,bd=1e9;
    safe.forEach(s=>{if(used.has(s.id))return;
      const cx=z.id%COLS- s.id%COLS, cy=Math.floor(z.id/COLS)-Math.floor(s.id/COLS),dd=cx*cx+cy*cy;
      if(dd<bd){bd=dd;best=s}});
    if(best){used.add(best.id);return {zone:z,safe:best}}return {zone:z,safe:null};
  });
}
function renderOps(){
  ensureScene();
  if(store.route&&S.roads&&Z[store.route.from]&&Z[store.route.to]&&(!UI.route||UI.route.k!==store.route.from+":"+store.route.to)){
    UI.route=findRoute(store.route.from,store.route.to);UI.route.k=store.route.from+":"+store.route.to;
  }
  const sh=$("#shelters");if(sh){
    const plan=shelterPlan();
    sh.innerHTML=plan.length?plan.map((p,i)=>{const st=p.safe;
      return `<div class="shelter"><div class="t">${st?`Shelter at ${st.name}`:"Mobile shelter needed"}<small>${st?st.access:""}</small></div>
      <ul><li><span>Serves</span><b>${p.zone.name} (L${p.zone.level})</b></li>
      <li><span>Population to shelter</span><b>~${num(Math.ceil(p.zone.pop*.6))}</b></li>
      <li><span>Surge capacity</span><b>~${num(Math.ceil(p.zone.pop*.6*1.3))} (incl. slack)</b></li>
      ${st?`<li><span>north-east corridor</span><b>${corridorStatus(p.zone,st)}</b></li>`:""}</ul>
      ${st?`<button class="btn small rb" data-i="${i}">Show route</button>`:""}</div>`}).join("")
      :`<div class="shelter"><div class="t">No severe zones</div><p class="hang">No level 3-4 zones to shelter right now.</p></div>`;
    $$("#shelters .rb").forEach(b=>b.addEventListener("click",()=>{
      const p=shelterPlan()[+b.dataset.i];if(!p.safe)return;
      store.route={from:p.zone.id,to:p.safe.id};save();
      UI.route=findRoute(p.zone.id,p.safe.id);UI.route.k=store.route.from+":"+store.route.to;
      opsMap();
      const chip=$("#routeInfo");if(chip)chip.textContent=`Route A→B: ${p.zone.name} → ${p.safe.name} · teal = clear, dashed amber = flooded/cut`;
      const m=$("#opsMap");if(m){m.scrollIntoView({behavior:"smooth",block:"center"});const pan=m.parentElement;if(pan){pan.classList.remove("flash");void pan.offsetWidth;pan.classList.add("flash")}}
      if(b.parentElement)b.parentElement.classList.add("sel");
    }));
    const rc=$("#routeClear");if(rc)rc.onclick=()=>{
      delete store.route;save();delete UI.route;opsMap();
      const chip=$("#routeInfo");if(chip)chip.textContent="Pick Show route on a shelter card to draw the A\u2192B path over the OSM road network. Teal = clear, dashed amber = flooded or cut-off segments.";
      $$("#shelters .rb").forEach(x=>x.parentElement.classList.remove("sel"));
    };
    if(store.route&&$("#shelters .rb")){
      const plan=shelterPlan(),i=plan.findIndex(p=>p.zone.id===store.route.from&&p.safe&&p.safe.id===store.route.to);
      if(i>=0){const b=$$("#shelters .rb")[i];if(b)b.parentElement.classList.add("sel")}
    }
  }
  const as=$("#allocBody");if(as)drawDispatch(as);
  opsMap();
}
function corridorStatus(from,to){
  if(!S.roads||!S.roads.length)return "Open corridor";
  const a=from.id%COLS,b=Math.floor(from.id/COLS);
  let midX=((a*ZW)+( (to.id%COLS)*ZW))/2, midY=(b*ZH+Math.floor(to.id/COLS)*ZH)/2;
  let blocked=0,tot=0;
  S.roads.forEach(rd=>{tot++;if(Math.abs((rd.x1+rd.x2)/2-midX)<40&&Math.abs((rd.y1+rd.y2)/2-midY)<40&&rd.cut)blocked++});
  return blocked?"Blocked, use alternate route":"Open corridor";
}
function dispatchResources(){
  const teams=+($("#rTeams")?.value||14),boats=+($("#rBoats")?.value||4),helis=+($("#rHelis")?.value||2),d=store.disaster;
  const avail={teams,boats,helis};
  const water=d==="flood"||d==="tsunami"||d==="hurricane";
  const rows=[...Z].sort((x,y)=>x.rank-y.rank).map(z=>{
    const need=z.pop?Math.ceil(z.pop/30):0;
    const nb=water&&z.level>=3?Math.ceil(z.pop/90):0;
    const nh=(z.level===4&&z.pop>0)?Math.ceil(z.pop/25):0;
    return {z,need,nb,nh};
  });
  const used={teams:0,boats:0,helis:0};
  rows.forEach(r=>{
    const t=Math.min(r.need,Math.max(0,avail.teams-used.teams));
    const b=Math.min(r.nb,Math.max(0,avail.boats-used.boats));
    const h=Math.min(r.nh,Math.max(0,avail.helis-used.helis));
    used.teams+=t;used.boats+=b;used.helis+=h;
    r.got={teams:t,boats:b,helis:h};r.covered=r.need?t/r.need:1;
  });
  return {rows,used,avail};
}
function drawDispatch(as){
  const {rows,used,avail}=dispatchResources();
  as.innerHTML=rows.map(r=>`<tr><td><b>${r.z.name}</b></td><td><span class="badge" style="background:${SEV[r.z.level-1]}">L${r.z.level}</span></td><td>${num(r.z.pop)}</td><td>${r.need}</td><td>${r.got.teams}</td><td>${r.nb}/${r.got.boats}</td><td>${r.nh}/${r.got.helis}</td><td>${r.need?Math.round(r.covered*100):"&ndash;"}%</td></tr>`).join("");
  const sun=$("#sumUnmet");if(sun){
    const unmet=rows.filter(r=>r.need>r.got.teams).reduce((a,r)=>a+(r.need-r.got.teams),0);
    sun.innerHTML=`<b>${avail.teams-used.teams}</b> teams, <b>${avail.boats-used.boats}</b> boats and <b>${avail.helis-used.helis}</b> helicopters still available. Uncovered rescue jobs: <b>${unmet}</b>.`;
  }
}

/* ---------- evacuation / exports / briefing ---------- */
function geojson(){
  const feats=[];
  Z.forEach(z=>{const c=z.id%COLS,q=Math.floor(z.id/COLS),x1=c*ZW,y1=q*ZH,x2=x1+ZW,y2=y1+ZH;
    feats.push({type:"Feature",properties:{Zone:z.name,LEVEL:z.level,SEVERITY:LVL[z.level],DAMAGED_PCT:z.dmgPct,BUILDINGS:z.n,POPULATION_ESTIMATE:z.pop,LOSS_VALUE:Math.round(z['loss']),ACCESS:z.access,PRIORITY:z.pri},
      geometry:{type:"Polygon",coordinates:[[[x1,y1],[x2,y1],[x2,y2],[x1,y2],[x1,y1]]]}})});
  return {type:"FeatureCollection",name:"damage-assessment",features:feats};
}
function kmlText(){
  const fs=geojson().features.map(f=>{
    const coords=f.geometry.coordinates[0].map(p=>p.join(",")).join(" ");
    return `<Placemark><name>${f.properties.Zone}</name><ExtendedData><Data name="level"><value>${f.properties.LEVEL}</value></Data><Data name="buildings"><value>${f.properties.BUILDINGS}</value></Data><Data name="population"><value>${f.properties.POPULATION_ESTIMATE}</value></Data><Data name="loss"><value>${f.properties.LOSS_VALUE}</value></Data><Data name="access"><value>${f.properties.ACCESS}</value></Data></ExtendedData><Polygon><outerBoundaryIs><LinearRing><coordinates>${coords}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Damage assessment</name>${fs}</Document></kml>`;
}
function download(name,txt,mime){const blob=new Blob([txt],{type:mime||"text/plain"});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000)}

/* ---------- shareable assessment links ---------- */
function sceneState(){const c=store.center;
  return `s=${store.seed}&d=${store.disaster}&w=${store.w.res},${store.w.com},${store.w.cut}&plv=${store.plv}&mv=${store.mv||1}${c?`&se=${c.lat.toFixed(5)},${c.lon.toFixed(5)}&nm=${encodeURIComponent(c.name||"")}`:""}`}
function applyState(){
  const m=location.hash.replace(/^#/,"").match(/^s=([^&]+)&d=([^&]+)&w=([\d.,]+)(?:&plv=(\d+))?(?:&mv=(\d+))?(?:&se=([^&]+)&nm=([^&]*))?/);
  if(!m)return false;
  store.seed=+m[1];
  if(DIS.some(x=>x[0]===m[2]))store.disaster=m[2];
  const w=m[3].split(",").map(Number);if(w.length===3&&w.every(n=>!isNaN(n)))store.w={res:w[0],com:w[1],cut:w[2]};
  if(m[4])store.plv=+m[4];
  if(m[5])store.mv=+m[5];
  if(m[6]){const c=m[6].split(",").map(Number);if(c.length===2&&!isNaN(c[0])&&!isNaN(c[1])){const nc=nearestCity(c[0],c[1]);
    store.center={lat:c[0],lon:c[1],name:decodeURIComponent((m[7]||""))||"Real event",pop:nc[2],area:nc[3]}}}
  save();return true;
}
function shareLink(){
  const url=location.href.split("#")[0]+"#"+sceneState();
  copy(url,"Assessment link copied");
}

/* ---------- scenario sweep (what-if / Monte-Carlo) ---------- */
function scenarioSweep(){
  const el=$("#scen");if(!el)return;
  if(UI.sweeping)return;UI.sweeping=true;
  el.style.display="block";
  el.innerHTML=`<h4>What-if sweep running</h4><p style="color:#aabac8">Re-running the assessment across ${store.center?"the five disaster types at this real-event location...":"12 alternate random damage scenarios at the same disaster type..."}</p>`;
  const baseSeed=store.seed,baseDis=store.disaster;
  const samples=[];
  UI.silent=true;
  const runSeed=i=>{store.seed=(baseSeed+i*37)%900+7;store.disaster=baseDis;buildScene();analyze();
    const c=tot(),dm=c[1]+c[2]+c[3];
    samples.push({lab:"S"+(i+1),pop:G.pop,loss:G.loss,dmg:Math.round(dm/S.B.length*100),cur:false})};
  const runDis=i=>{store.disaster=DIS[i][0];buildScene();analyze();
    const c=tot(),dm=c[1]+c[2]+c[3];
    samples.push({lab:DIS[i][0],pop:G.pop,loss:G.loss,dmg:Math.round(dm/S.B.length*100),cur:DIS[i][0]===baseDis})};
  const run=store.center?runDis:runSeed,N=store.center?DIS.length:12;
  let i=0;
  const tick=()=>{if(i>=N){finish();return}run(i++);setTimeout(tick,1)};
  const finish=()=>{store.seed=baseSeed;store.disaster=baseDis;UI.silent=false;buildScene();Z=[];analyze();refreshAll();
    const mx=Math.max(1,...samples.map(s=>s.pop)),
      mn=Math.min(...samples.map(s=>s.pop)),
      avg=samples.reduce((a,s)=>a+s.pop,0)/samples.length;
    el.innerHTML=`<h4>What-if sweep &middot; ${N} scenarios
      <button id="scenClose" style="float:right;border:0;background:transparent;color:#fff;cursor:pointer;font-size:14px" aria-label="Close scenario panel">&#10005;</button></h4>
    <div class="bars">${samples.map((s,k)=>`<i class="${s.cur?"cur":""}" style="height:${Math.max(4,s.pop/mx*100)}%" title="${s.lab}: ${num(s.pop)} population"></i>`).join("")}</div>
    <small>Bars = estimated population per scenario (current one highlighted). Spread ${num(mx-mn)} &middot; mean ${num(Math.round(avg))} &middot; loss ${money(samples.reduce((a,s)=>a+s.loss,0)/samples.length)} avg.</small>`;
    const c=$("#scenClose");if(c)c.onclick=()=>{el.style.display="none"};
    UI.sweeping=false;
  };
  tick();
}

/* ---------- real-event engine (live USGS + GDACS) ---------- */
let EVENTS=null,EVFILTER="all";
const esc=s=>String(s).replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]));
const EVTYPE={earthquake:{l:"Earthquake",d:"earthquake",c:"#f2c230"},hurricane:{l:"Cyclone",d:"hurricane",c:"#a78bfa"},flood:{l:"Flood",d:"flood",c:"#3f9bd6"},wildfire:{l:"Wildfire",d:"wildfire",c:"#f28a3a"}};
function ensureEvents(force){
  if(EVENTS&&!force&&Date.now()-EVENTS.ts<5*60e3)return Promise.resolve(EVENTS);
  const base=store.eventFeed||(/^https?:$/.test(location.protocol)?"":null);
  const p1=base!==null?fetch(base+"/api/events").then(r=>r.ok?r.json():null).catch(()=>null):Promise.resolve(null);
  const p2=fetch("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson").then(r=>r.ok?r.json():null).catch(()=>null);
  return Promise.all([p1,p2]).then(([proxied,usgs])=>{
    const list=[],seen=new Set();
    if(proxied&&proxied.ok&&proxied.events)proxied.events.forEach(e=>{if(!seen.has(e.id)){seen.add(e.id);list.push(e)}});
    if(usgs&&usgs.features)usgs.features.forEach(f=>{
      const p=f.properties||{},id="usgs-"+f.id,c=f.geometry&&f.geometry.coordinates;
      if(seen.has(id)||!c)return;seen.add(id);
      list.push({id,type:"earthquake",name:"M"+(p.mag!=null&&isFinite(p.mag)?p.mag.toFixed(1):"?")+" "+p.place,lat:c[1],lon:c[0],date:p.time||Date.now(),place:p.place||""});
    });
    if(!proxied)list.sort((a,b)=>(b.date||0)-(a.date||0));
    const out={ts:Date.now(),list:list.slice(0,200),via:proxied?"gdacs+usgs":"usgs"};
    EVENTS=out;return out;
  }).catch(()=>{const out={ts:Date.now(),list:[],via:"none"};EVENTS=out;return out});
}
function useEvent(ev){
  const nc=nearestCity(ev.lat,ev.lon);
  store.center={lat:ev.lat,lon:ev.lon,name:(ev.name||ev.place||"Real event").slice(0,120),pop:nc[2],area:nc[3]};
  store.disaster=(EVTYPE[ev.type]||EVTYPE.earthquake).d;
  save();resetScene();ensureBase();ensureOSM();refreshAll();updEvBadge();closeEvents();
  toast("Planning at live event"+((ev.name||"")?": "+ev.name:""));
}
function clearEvent(){delete store.center;save();resetScene();ensureBase();ensureOSM();refreshAll();updEvBadge();toast("Cleared live-event mode")}
function updEvBadge(){
  const b=$("#evBadge");if(!b)return;
  const cl=$("#evClear");
  if(!store.center){b.style.display="none";if(cl)cl.style.display="none";return}
  b.style.display="inline-flex";
  const nm=store.center.name||"Real event";
  b.textContent=(nm.length>40?nm.slice(0,40)+"…":nm)+" · "+store.disaster;
  if(cl)cl.style.display="";
}
function openEvents(){const p=$("#evPanel");if(p){p.hidden=false;$("#evSrc")&&($("#evSrc").textContent="via "+(EVENTS?EVENTS.via:"loading…"))}}
function closeEvents(){const p=$("#evPanel");if(p)p.hidden=true}
function renderEventsPanel(){
  const listEl=$("#evList");if(!listEl)return;
  const evs=(EVENTS&&EVENTS.list)||[];
  const rows=evs.filter(e=>EVFILTER==="all"||e.type===EVFILTER);
  listEl.innerHTML=rows.length?rows.map(e=>{
    const t=EVTYPE[e.type]||EVTYPE.earthquake,d=new Date(e.date||Date.now());
    return `<div class="evrow"><span class="evt" style="--ec:${t.c}">${t.l}</span>
      <div class="evbody"><b>${esc(e.name)}</b><small>${d.toLocaleString()}</small></div>
      <button class="btn small rb" data-i="${rows.indexOf(e)}">Plan here</button></div>`}).join("")
    :`<p class="hang">No ${EVFILTER==="all"?"":EVFILTER+" "}events right now. Refresh or try again later.</p>`;
  listEl.querySelectorAll(".rb").forEach(b=>b.onclick=()=>{const ev=rows[+b.dataset.i];if(ev)useEvent(ev)});
}
function buildEvChips(){
  const c=$("#evChips");if(!c)return;
  const defs=[["all","All"],["earthquake","Earthquake"],["hurricane","Cyclone"],["flood","Flood"],["wildfire","Wildfire"]];
  c.innerHTML=defs.map(([k,l],i)=>`<button class="chip" data-k="${k}" aria-pressed="${k===EVFILTER}">${l}</button>`).join("");
  c.querySelectorAll(".chip").forEach(b=>b.onclick=()=>{EVFILTER=b.dataset.k;c.querySelectorAll(".chip").forEach(x=>x.setAttribute("aria-pressed",x===b));renderEventsPanel()});
}

/* ---------- page initializers ---------- */
function initApp(){
  chips();bindDrops();bindRun();bindTabs();bindSensor();
  initReelSection();
  ensureScene();refreshAll();setView(UI.view);
  if(store.route&&S.roads&&Z[store.route.from]&&Z[store.route.to]){UI.route=findRoute(store.route.from,store.route.to);UI.route.k=store.route.from+":"+store.route.to}
  initViewer();initRescueTracker();
  const dw=$("#dayWrap");if(dw)$$("#dayWrap button").forEach((b,i)=>b.onclick=()=>{setDay(i);fadeStage()});
  const roadBtn=$("#roadBtn");if(roadBtn)roadBtn.onclick=()=>{UI.roads=!UI.roads;roadBtn.setAttribute("aria-pressed",UI.roads);roadBtn.textContent=UI.roads?"Hide roads":"Show roads/access";legend();render()};
  const shareBtn=$("#shareBtn");if(shareBtn)shareBtn.onclick=shareLink;
  const scenBtn=$("#scenBtn");if(scenBtn)scenBtn.onclick=scenarioSweep;
  const eo=$("#evOpen");if(eo)eo.onclick=()=>{ensureEvents(true).then(()=>{openEvents();renderEventsPanel()})};
  const ec=$("#evClose");if(ec)ec.onclick=closeEvents;
  const ecl=$("#evClear");if(ecl)ecl.onclick=clearEvent;
  const er=$("#evRefresh");if(er)er.onclick=()=>{er.textContent="Refreshing…";ensureEvents(true).then(()=>{renderEventsPanel();er.textContent="Refresh"})};
  buildEvChips();updEvBadge();
  envLine();
  (function intro(){if(reduc)return;let t0=null;UI.sx=.96;
    const f=ts=>{if(t0===null)t0=ts;const p=clamp((ts-t0)/1400,0,1),e=1-Math.pow(1-p,3);if(!UI.drag)UI.sx=.96-.46*e;render();if(p<1&&!UI.drag)requestAnimationFrame(f)};
    requestAnimationFrame(f)})();
}
function initZones(){ensureScene();zoneCards();detail();donut();}
function initPriority(){ensureScene();ptable();
  [["wRes","res"],["wCom","com"],["wCut","cut"]].forEach(([id,k])=>{const el=$("#"+id);if(!el)return;
    $("#o"+k[0].toUpperCase()+k.slice(1)).textContent=store.w[k].toFixed(2);
    el.oninput=e=>{store.w[k]=+e.target.value;save();score();ptable();$("#o"+k[0].toUpperCase()+k.slice(1)).textContent=store.w[k].toFixed(2)}});
  $("#q").oninput=e=>ptable();
  $("#fLvl").onchange=()=>ptable();$("#fType").onchange=()=>ptable();
}
function initProtocol(){ensureScene();protocol();
  $$("#pChips .chip").forEach(b=>b.onclick=()=>{store.plv=+b.dataset.l;save();protocol()});
}
function initReport(){ensureScene();report();
  $("#copyTxt").onclick=()=>copy(reportText(),"Report copied");
  $("#copyCsv").onclick=()=>copy(csvText(),"Zones CSV copied");
  const cb=$("#copyBldg");if(cb)cb.onclick=()=>copy(buildingCsv(),"Buildings CSV copied");
  const readBtn=$("#readBtn");if(readBtn)readBtn.onclick=()=>{
    if(!("speechSynthesis" in window))return toast("Text-to-speech not supported here");
    if(speechSynthesis.speaking&&!speechSynthesis.paused){speechSynthesis.cancel();readBtn.setAttribute("aria-pressed","false");readBtn.textContent="Read briefing aloud";toast("Stopped");return}
    if(speechSynthesis.paused){speechSynthesis.resume();return}
    const u=new SpeechSynthesisUtterance(reportText());u.lang="en";u.rate=.98;
    u.onend=()=>{readBtn.setAttribute("aria-pressed","false");readBtn.textContent="Read briefing aloud"};
    speechSynthesis.speak(u);readBtn.setAttribute("aria-pressed","true");readBtn.textContent="Stop briefing";};
  const g=$("#expGeo");if(g)g.onclick=()=>download("assessment.geojson",JSON.stringify(geojson(),null,1),"application/geo+json");
  const km=$("#expKml");if(km)km.onclick=()=>download("assessment.kml",kmlText(),"application/vnd.google-earth.kml+xml");
  const pr=$("#printBtn");if(pr)pr.onclick=()=>window.print();
}
function initResearch(){matrix()}
function initOps(){
  ensureScene();
  [["rTeams","oTeams"],["rBoats","oBoats"],["rHelis","oHelis"]].forEach(([id,o])=>{const el=$("#"+id);if(!el)return;
    $("#"+o).textContent=el.value;
    el.oninput=()=>{$("#"+o).textContent=el.value;const as=$("#allocBody");if(as)drawDispatch(as)}});
  renderOps();
}

/* ---------- boot ---------- */
async function bootPage(){
  if(PAGE==="index"){bootLoginPage();return}
  if(PAGE==="signup"){bootSignupPage();return}
  const user=await refreshAuth();
  if(!user){location.replace("index.html");return}
  bootCommon();
  if(location.hash&&applyState()){}
  const p=PAGE;
  if(p==="app")initApp();else if(p==="zones")initZones();else if(p==="priority")initPriority();else if(p==="protocol")initProtocol();else if(p==="report")initReport();else if(p==="research")initResearch();else if(p==="ops")initOps();
  ensureBase();ensureOSM();
}
document.addEventListener("DOMContentLoaded",()=>{
  Promise.resolve(bootPage()).catch(e=>console.error("bootPage failed",e&&(e.stack||e.message)));
  initRouter();          /* never skipped, even if a page's own init throws */
});

/* ---------- client-side navigation ----------
   A normal link click tears the document down, which destroys the earth <video> and
   forces it to re-buffer: the rotation restarts and visibly breaks. The earth layer is
   a direct child of <body>, outside the page content, so swapping only the content and
   leaving that element untouched keeps the clip playing straight through - no restart,
   no re-buffer, no flash. Anything unexpected falls back to a normal page load. */
function initRouter(){
  if(PAGE==="index"||PAGE==="signup")return;      /* auth pages keep normal navigation */
  if(!document.querySelector(".earth"))return;     /* nothing to keep alive */
  addEventListener("popstate",()=>route((location.pathname.split("/").pop()||"app.html"),true));
  document.addEventListener("click",e=>{
    const a=e.target&&e.target.closest?e.target.closest("a[href]"):null;
    if(!a||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;
    const href=a.getAttribute("href")||"";
    if(!href||href.charAt(0)==="#"||a.target==="_blank")return;
    const file=href.split("#")[0];
    if(!/\.html$/i.test(file)||file==="index.html"||file==="signup.html")return; /* auth pages are real loads */
    e.preventDefault();
    route(file,false);
  });
}
async function route(file,isPop){
  if(route.busy)return; route.busy=1;
  try{
    const res=await fetch(file,{credentials:"same-origin"});
    if(!res.ok)throw new Error("HTTP "+res.status);
    if(/\/index\.html$/i.test(res.url)){location.replace("index.html");return}
    const doc=new DOMParser().parseFromString(await res.text(),"text/html");
    const earth=document.querySelector(".earth");            /* keep this one alive */
    Array.prototype.slice.call(document.body.children).forEach(el=>{if(el!==earth)el.remove()});
    Array.prototype.slice.call(doc.body.children).forEach(el=>{
      if(el.classList&&el.classList.contains("earth"))return; /* never swap the layer in */
      document.body.appendChild(document.importNode(el,true));
    });
    document.body.dataset.page=doc.body.dataset.page||"app";
    PAGE=document.body.dataset.page;
    if(isPop)history.replaceState({},"",file);else history.pushState({},"",file);
    await bootPage();                 /* after the URL changes, so the nav marks itself */
    resumeEarth();                    /* a page's own init must never stall the globe */
    scrollTo(0,0);
  }catch(err){
    location.href=file;               /* fall back to a full page load */
  }finally{ route.busy=0; }
}
/* belt and braces: whatever a freshly booted page did to the media, put it back on the
   clock and playing so the rotation is never interrupted */
function resumeEarth(){
  const v=document.querySelector(".earth video");
  if(!v||reduc)return;
  if(v.paused){const p=v.play();if(p&&p.catch)p.catch(()=>{})}
  if(isFinite(v.duration)&&v.duration>0){
    const t=((Date.now()/1000)%v.duration+v.duration)%v.duration;
    if(Math.abs(v.currentTime-t)>0.2){try{v.currentTime=t}catch(e){}}
  }
}
function typeAuthHero(words){
  const typed=$("#typed");
  if(!typed||reduc){if(typed)typed.textContent=words[0];return}
  let i=0,len=0,grow=true;
  (function ty(){
    const w=words[i%words.length];
    if(grow)len++;else len--;
    if(len>=w.length)grow=false;
    if(len<=0){grow=true;i++}
    typed.textContent=w.slice(0,Math.max(0,len));
    setTimeout(ty,grow?55:24);
  })();
}
function wirePwEye(btnSel,pwSel){
  const btn=$(btnSel),pw=$(pwSel);if(!btn||!pw)return;
  btn.onclick=()=>{pw.type=pw.type==="password"?"text":"password";btn.textContent=pw.type==="password"?"Show":"Hide"};
}
function strengthMeter(pwSel,boxSel){
  const pw=$(pwSel),el=$(boxSel),spans=$$(`${boxSel} i`),lab=$(`${boxSel} em`);
  if(!pw||!el||!spans.length)return;
  pw.addEventListener("input",()=>{
    const v=pw.value;let t=0;
    if(v.length>=8)t++;
    if(/[A-Z]/.test(v)&&/[a-z]/.test(v))t++;
    if(/[0-9]/.test(v))t++;
    if(/[^A-Za-z0-9]/.test(v))t++;
    el.className=el.className.replace(/ t\d/,"")+(t?" t"+t:"");
    spans.forEach(s=>{s.style.background=""});
    if(t>0)for(let i=0;i<4;i++)spans[i].style.background=t===1?"#e5484d":t===2?"#f2c230":t===3?"#f28a3a":"#34c98a";
    if(lab)lab.textContent=t===0?"":t===1?"Weak":t===2?"Fair":t===3?"Good":"Strong";
  });
}
function burst(){
  if(reduc)return;
  const marks=["✦","◆","●"];
  for(let i=0;i<26;i++){
    const s=document.createElement("span");s.className="part";s.textContent=marks[i%3];
    const a=Math.random()*6.283,d=60+Math.random()*130;
    s.style.left="50%";s.style.top="46%";
    s.style.setProperty("--dx",Math.cos(a)*d+"px");s.style.setProperty("--dy",Math.sin(a)*d+"px");
    s.style.setProperty("--rot",(Math.random()*280-140)+"deg");
    s.style.color=SEV[Math.floor(Math.random()*4)];
    document.body.appendChild(s);setTimeout(()=>s.remove(),1000);
  }
}
async function bootLoginPage(){
  bootCommon();bootDisasterScene();
  const user=await refreshAuth();
  if(user){location.replace("app.html");return}
  typeAuthHero(["rescue teams.","first responders.","recovery planners.","your command room."]);
  wirePwEye("#pwEye","#pw");
  const form=$("#loginForm");if(!form)return;
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    const u=$("#user").value.trim(),p=$("#pw").value;
    if(!u||!p){authError("#lerr","Enter your email/username and password.",["#user","#pw"]);return}
    const btn=$("#lbtn");btn.classList.add("loading");btn.disabled=true;
    try{
      const r=await authFetch("/api/auth/login",{identity:u,password:p});
      if(!r.ok){btn.classList.remove("loading");btn.disabled=false;authError("#lerr",r.data.error||"Sign in failed.",["#user","#pw"]);return}
      store.logged=true;store.user=(r.data.user&&r.data.user.name)||u;AUTH.user=r.data.user||null;save();
      burst();setTimeout(()=>location.replace("app.html"),550);
    }catch(err){
      btn.classList.remove("loading");btn.disabled=false;
      authError("#lerr","Cannot reach the account server. Open the site through the server, not as a local file.");
    }
  });
}
async function bootSignupPage(){
  bootCommon();bootDisasterScene();
  const user=await refreshAuth();
  if(user){location.replace("app.html");return}
  typeAuthHero(["response command room.","your field team.","your dispatch desk."]);
  wirePwEye("#suPwEye","#suPw");
  strengthMeter("#suPw","#suStrength");
  const form=$("#signupForm");if(!form)return;
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    const name=$("#suName").value.trim(),email=$("#suEmail").value.trim(),username=$("#suUser").value.trim(),pw=$("#suPw").value,pw2=$("#suPw2").value;
    if(name.length<2){authError("#serr","Enter a display name of at least 2 characters.",["#suName"]);return}
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){authError("#serr","Enter a valid email address.",["#suEmail"]);return}
    if(username&&!/^[A-Za-z0-9_.-]{3,40}$/.test(username)){authError("#serr","Username must be 3-40 letters, numbers, dots, dashes or underscores.",["#suUser"]);return}
    if(pw.length<8){authError("#serr","Password must be at least 8 characters.",["#suPw"]);return}
    if(pw!==pw2){authError("#serr","Passwords do not match.",["#suPw","#suPw2"]);return}
    const btn=$("#suBtn");btn.classList.add("loading");btn.disabled=true;
    try{
      const r=await authFetch("/api/auth/signup",{name:name,email:email,username:username,password:pw});
      if(!r.ok){btn.classList.remove("loading");btn.disabled=false;authError("#serr",r.data.error||"Could not create account.");return}
      store.logged=false;store.user="Guest";AUTH.user=null;save();
      toast("Account created. Please sign in.");
      setTimeout(()=>location.replace("index.html"),700);
    }catch(err){
      btn.classList.remove("loading");btn.disabled=false;
      authError("#serr","Cannot reach the account server. Open the site through the server, not as a local file.");
    }
  });
}

/* ---------- disaster backdrop / reel ---------- */
function startDisasterScene(cv,cap,stat,autostart,rich){
  if(!cv)return null;
  const ctx=cv.getContext("2d");
  const PH=11200;
  const PAL={
    flood:{sky:["#3f5d7d","#22384e"],sun:"#ffe8c0",ground:["#5b6f51","#293426"],fac:["#e7d09a","#c9a672","#ab7f58","#d6b96f"]},
    tsunami:{sky:["#2e4a60","#13222e"],sun:"#cfe0e8",ground:["#5d6872","#303a44"],fac:["#aabac2","#8b98a2","#c6ad8d","#838085"]},
    earthquake:{sky:["#b08a55","#6b4626"],sun:"#ffd9a0",ground:["#8b6c45","#47331f"],fac:["#c09a72","#a67f57","#d2c0a0","#96714a"]},
    hurricane:{sky:["#47535f","#222b35"],sun:"#b8c8d6",ground:["#5f706e","#2a3837"],fac:["#93a0a4","#6f7d82","#a9b2b0","#7c8a88"]},
    wildfire:{sky:["#7a2a11","#2a0f08"],sun:"#ffb46b",ground:["#422c18","#1c1008"],fac:["#b58a42","#966c35","#caa155","#7f5a30"]}
  };
  let W=0,H=0,ground=0,blds=[],curIdx=-1,t=reduc?PH*0.8:0,last=performance.now(),raf=0,run=autostart!==false,curKey="flood",ppl=[];
  const rnd=(a,b)=>{const x=Math.sin(a*12.9898+b*78.233)*43758.5453;return x-Math.floor(x)};
  function shade(hex,amt){const n=parseInt(hex.slice(1),16),r=Math.max(0,Math.min(255,(n>>16)+amt)),g=Math.max(0,Math.min(255,((n>>8)&255)+amt)),b=Math.max(0,Math.min(255,(n&255)+amt));return "rgb("+r+","+g+","+b+")"}
  function build(){
    const n=Math.max(8,Math.round(W/118)),gap=W/n;blds=[];
    for(let i=0;i<n;i++){
      const bw=gap*(0.34+Math.random()*0.3),bh=H*(0.09+Math.random()*0.22);
      blds.push({x:i*gap+(gap-bw)/2,y:ground-bh,w:bw,h:bh,dmg:0,tilt:0,r:Math.random()});
    }
  }
  function resize(){
    const dpr=Math.min(1.5,window.devicePixelRatio||1);
    const r=cv.getBoundingClientRect();
    W=Math.max(320,r.width||cv.clientWidth||window.innerWidth);H=Math.max(220,r.height||cv.clientHeight||window.innerHeight);
    cv.width=Math.floor(W*dpr);cv.height=Math.floor(H*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ground=H*0.72;build();
  }
  function building(b){
    const x=b.x,y=b.y,w=b.w,h=b.h,E=rich?PAL[curKey]:null;
    const fac=E?E.fac[Math.floor(rnd(b.r*7,1)*E.fac.length)]:curKey==="wildfire"?"#7a5a36":curKey==="earthquake"?"#8c7a5a":"#6e8796";
    ctx.save();
    if(b.tilt){ctx.translate(x+w/2,y+h);ctx.rotate(b.tilt);ctx.translate(-(x+w/2),-(y+h))}
    if(b.dmg<3){
      ctx.fillStyle=fac;ctx.fillRect(x,y,w,h);
      const fg=ctx.createLinearGradient(0,y,0,y+Math.min(h,70));
      fg.addColorStop(0,rich?"rgba(255,255,255,.32)":"rgba(255,255,255,.1)");
      fg.addColorStop(1,"rgba(0,0,0,.15)");
      ctx.fillStyle=fg;ctx.fillRect(x,y,w,Math.min(h,70));
      if(b.dmg>=1){ctx.fillStyle="rgba(0,0,0,.2)";ctx.fillRect(x,y,w,Math.min(h*0.5,30))}
      if(rich&&h>H*0.11){
        ctx.strokeStyle="rgba(120,140,152,.7)";ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(x+w/2,y);ctx.lineTo(x+w/2,y-h*0.2);ctx.stroke();
        ctx.fillStyle=rnd(Math.floor(t/800)+b.r,9)>0.5?"rgba(255,84,70,.95)":"rgba(255,84,70,.25)";
        ctx.beginPath();ctx.arc(x+w/2,y-h*0.2,1.8,0,7);ctx.fill();
      }
      const cols=Math.max(1,Math.floor(w/8)),rows=Math.max(1,Math.floor(h/11)),ww=(w-4)/cols,wh=(h-4)/rows;
      for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
        if(rnd(r*3.1+c*7.7,b.r*40)<0.11)continue;
        ctx.fillStyle=rich?(rnd(r*3.1+c*7.7,b.r*40+1)<(b.dmg?0.18:0.38)?"#ffd27a":"#f7f2dd"):"rgba(232,214,160,.5)";
        ctx.fillRect(x+2+c*ww,y+3+r*wh,Math.max(1,ww-1.4),Math.max(1,wh-1.4));
      }
    }else{
      const rh=Math.max(7,h*0.32);
      ctx.fillStyle=shade(fac,-46);ctx.fillRect(x,y+h-rh,w,rh);
      ctx.fillStyle=shade(fac,-72);
      ctx.beginPath();ctx.moveTo(x,y+h);ctx.lineTo(x+w*0.16,y+h-rh-2);ctx.lineTo(x+w*0.38,y+h-rh*0.35);
      ctx.lineTo(x+w*0.6,y+h-rh*0.7);ctx.lineTo(x+w*0.82,y+h-rh*0.5);ctx.lineTo(x+w,y+h-4);ctx.closePath();ctx.fill();
      if(rich){ctx.strokeStyle="rgba(20,14,10,.55)";ctx.lineWidth=1;
        ctx.beginPath();ctx.moveTo(x+w*0.3,y+h);ctx.lineTo(x+w*0.46,y+h-rh*0.5);ctx.moveTo(x+w*0.62,y+h);ctx.lineTo(x+w*0.5,y+h-rh*0.42);ctx.stroke();}
    }
    if(b.dmg>=1){
      ctx.strokeStyle=rich?"rgba(24,16,10,.8)":"rgba(8,12,16,.7)";ctx.lineWidth=1;
      let cx=x+w*(0.3+b.r*0.4),cy=y+2;ctx.beginPath();ctx.moveTo(cx,cy);
      for(let k=0;k<4;k++){cx+=(rnd(k,b.r)-0.5)*10;cy+=h/4;ctx.lineTo(cx,cy)}ctx.stroke();
      if(b.dmg>=2){cx=x+w*(0.2+b.r*0.5);cy=y+h*0.3;ctx.beginPath();ctx.moveTo(cx,cy);
        for(let k=0;k<3;k++){cx+=(0.5-rnd(k,b.r))*12;cy+=h/3;ctx.lineTo(cx,cy)}ctx.stroke()}
    }
    ctx.restore();
  }
  function waterY(key,local){if(key==="flood"||key==="tsunami")return H-local*(H-(ground-0.12*H));return ground+(H-ground)*0.5}
  function newP(run){
    return{x:Math.random()*(W+120)-60,y:ground+4+Math.random()*3,dir:Math.random()<0.5?-1:1,s:(46+Math.random()*70)*(1+(run?0.7:0)),ph:Math.random()*6,c:["#ffab5e","#7fd8ff","#ffd27a","#f2f6fa","#ff7a7a","#9be89b"][Math.floor(Math.random()*6)]};
  }
  function person(p){
    const x=p.x,y=p.y,st=Math.sin(p.ph);
    ctx.lineCap="round";
    ctx.strokeStyle=p.c;ctx.lineWidth=1.3;
    ctx.beginPath();ctx.moveTo(x,y-6);ctx.lineTo(x,y);ctx.stroke();
    ctx.fillStyle=p.c;ctx.beginPath();ctx.arc(x,y-7.5,2,0,7);ctx.fill();
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-st*1.6,y+3.4);ctx.moveTo(x,y);ctx.lineTo(x+st*1.6,y+3.4);ctx.stroke();
    ctx.beginPath();ctx.moveTo(x,y-5);ctx.lineTo(x-st*2.2,y-8);ctx.moveTo(x,y-5);ctx.lineTo(x+st*2.2,y-8);ctx.stroke();
  }
  function peopleUpdate(key,local,dt){
    const run=local>0.12,want=Math.max(8,Math.min(30,Math.round(W/38))),k=dt/16.7;
    while(ppl.length<want)ppl.push(newP(run));
    for(let i=ppl.length-1;i>=0;i--){const p=ppl[i];
      p.x+=p.dir*p.s*(run?1.5:1)*k;p.ph+=(run?0.3:0.14)*k;
      if(p.x<-30)p.x=W+30;else if(p.x>W+30)p.x=-30;
      if(key==="flood"||key==="tsunami"){const wy=waterY(key,local);if(wy<=p.y){ppl.splice(i,1);continue}}
      if(key==="wildfire"&&local>0.35){const fx=local*W*1.1;if(p.x<fx-10)ppl.splice(i,1)}
    }
  }
  function drawPeople(){ppl.forEach(person)}
  function drawBase(){
    const E=rich?PAL[curKey]:null;
    const sky=ctx.createLinearGradient(0,0,0,ground);
    if(E){sky.addColorStop(0,E.sky[0]);sky.addColorStop(1,E.sky[1])}
    else{sky.addColorStop(0,"#050d14");sky.addColorStop(1,"#0a1e28")}
    ctx.fillStyle=sky;ctx.fillRect(0,0,W,ground);
    const gd=ctx.createLinearGradient(0,ground,0,H);
    if(E){gd.addColorStop(0,E.ground[0]);gd.addColorStop(1,E.ground[1])}
    else{gd.addColorStop(0,"#0c1a1f");gd.addColorStop(1,"#04090c")}
    ctx.fillStyle=gd;ctx.fillRect(0,ground,W,H-ground);
    if(E){
      if(curKey!=="hurricane"&&curKey!=="earthquake"){
        const gl=ctx.createRadialGradient(W*0.79,ground*0.22,3,W*0.79,ground*0.22,Math.min(W,H)*0.3);
        gl.addColorStop(0,E.sun);gl.addColorStop(1,"rgba(0,0,0,0)");
        ctx.fillStyle=gl;ctx.fillRect(0,0,W,ground);
      }
      ctx.fillStyle="rgba(0,0,0,.15)";
      for(let i=0;i<14;i++){const bx=rnd(i,3)*W,bw=20+rnd(i,4)*40;ctx.fillRect(bx,ground+18,bw,10)}
      ctx.fillStyle="rgba(8,10,12,.6)";ctx.fillRect(0,ground+2,W,12);
      ctx.strokeStyle="rgba(255,214,120,.5)";ctx.lineWidth=1;ctx.setLineDash([8,10]);
      ctx.beginPath();ctx.moveTo(0,ground+8);ctx.lineTo(W,ground+8);ctx.stroke();ctx.setLineDash([]);
      ctx.strokeStyle="rgba(235,240,245,.13)";
      for(let i=1;i<5;i++){ctx.beginPath();ctx.moveTo(0,ground-18*i);ctx.lineTo(W,ground-18*i);ctx.stroke()}
    }
  }
  function shake(local){
    const env=local<0.05?local/0.05:Math.max(0,1-(local-0.05)/0.45);
    return{x:Math.sin(t*0.055)*9*env,y:Math.sin(t*0.09)*4.5*env};
  }
  function setDamage(key,local){
    if(key==="flood"){
      const wy=H-local*(H-(ground-0.12*H));
      blds.forEach(b=>{const base=b.y+b.h;if(wy<=base)b.dmg=Math.max(b.dmg,wy<=b.y+b.h*0.45?2:1)});
    } else if(key==="tsunami"){
      const wx=-0.15*W+local*1.4*W;if(wx<-0.1*W)return;
      blds.forEach(b=>{const cx=b.x+b.w/2;
        if(cx<wx){if(b.dmg<3){b.dmg=3;b.tilt=(b.r-0.5)*0.45}}
        else if(cx<wx+W*0.05)b.dmg=Math.max(b.dmg,2);});
    } else if(key==="earthquake"){
      if(local<0.16)return;
      blds.forEach(b=>{if(b.dmg===0){const s=b.r;b.dmg=s<0.22?3:s<0.55?2:s<0.82?1:0;b.tilt=b.dmg===3?(b.r-0.5)*0.5:0}});
    } else if(key==="hurricane"){
      if(local<0.14)return;
      blds.forEach(b=>{if(b.dmg===0&&b.r<0.6)b.dmg=b.r<0.18?2:1});
    } else if(key==="wildfire"){
      const fx=local*W*1.1;
      blds.forEach(b=>{const cx=b.x+b.w/2;
        if(cx<fx)b.dmg=3;else if(cx<fx+W*0.06)b.dmg=Math.max(b.dmg,2);});
    }
  }
  function drawWater(wy,deep,top){
    const g=ctx.createLinearGradient(0,wy,0,H);
    g.addColorStop(0,top);g.addColorStop(.45,"rgba(30,120,165,.62)");g.addColorStop(1,deep);
    ctx.fillStyle=g;ctx.fillRect(0,wy,W,H-wy);
  }
  function drawEffects(key,local){
    if(key==="flood"){
      const wy=H-local*(H-(ground-0.12*H));
      if(rich){
        drawWater(wy,"rgba(8,48,84,.85)","rgba(80,190,220,.55)");
        ctx.globalAlpha=.2;ctx.save();ctx.beginPath();ctx.rect(0,wy,W,H-wy);ctx.clip();
        ctx.translate(0,2*wy);ctx.scale(1,-1);blds.forEach(building);ctx.restore();ctx.globalAlpha=1;
        ctx.strokeStyle="rgba(220,248,255,.5)";ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(0,wy);ctx.lineTo(W,wy);ctx.stroke();
        ctx.strokeStyle="rgba(190,235,250,.25)";ctx.lineWidth=1;
        for(let i=0;i<10;i++){const yy=wy+10+i*Math.max(14,(H-wy)/10);ctx.beginPath();
          for(let x=0;x<=W;x+=16){const y=yy+Math.sin(x*0.02+t*0.004+i)*3;(x?ctx.lineTo(x,y):ctx.moveTo(x,y))}ctx.stroke();}
        ctx.fillStyle="rgba(125,96,60,.9)";
        for(let i=0;i<16;i++){const dx=(rnd(i,21)*W+t*0.06*(0.6+rnd(i,24)))%W,dy=wy+18+(rnd(i,23)*(H-wy-36));
          ctx.save();ctx.translate(dx,dy);ctx.rotate(rnd(i,25)*6);ctx.fillRect(-4,-1.5,8,3);ctx.restore();}
      }else{
        const g=ctx.createLinearGradient(0,wy,0,H);
        g.addColorStop(0,"rgba(70,160,200,.42)");g.addColorStop(1,"rgba(20,70,110,.6)");
        ctx.fillStyle=g;ctx.fillRect(0,wy,W,H-wy);
        ctx.strokeStyle="rgba(160,225,245,.28)";ctx.lineWidth=1;
        for(let i=0;i<9;i++){const yy=wy+8+i*20;ctx.beginPath();
          for(let x=0;x<=W;x+=14){const y=yy+Math.sin(x*0.02+t*0.004+i)*3;(x?ctx.lineTo(x,y):ctx.moveTo(x,y))}ctx.stroke();}
      }
    }
    if(key==="tsunami"){
      if(rich){
        const wy=ground+(H-ground)*0.5;
        drawWater(wy,"rgba(6,36,60,.9)","rgba(50,150,190,.6)");
        const wx=-0.15*W+local*1.4*W;
        const wg=ctx.createLinearGradient(wx-W*0.16,0,wx,0);
        wg.addColorStop(0,"rgba(30,90,130,0)");wg.addColorStop(1,"rgba(40,140,185,.8)");
        ctx.fillStyle=wg;ctx.beginPath();ctx.moveTo(wx-W*0.16,H);ctx.lineTo(wx-W*0.16,ground+40);
        ctx.quadraticCurveTo(wx-W*0.04,ground-110,wx+6,ground-26);ctx.lineTo(wx,W*0.02+ground);ctx.lineTo(wx,H);ctx.closePath();ctx.fill();
        ctx.fillStyle="rgba(230,248,255,.5)";ctx.strokeStyle="rgba(235,250,255,.65)";ctx.lineWidth=1.5;
        ctx.beginPath();ctx.moveTo(wx-W*0.16,ground+40);ctx.quadraticCurveTo(wx-W*0.04,ground-110,wx+8,ground-26);ctx.stroke();
        for(let i=0;i<70;i++){const s=rnd(i,9);
          ctx.beginPath();ctx.arc(wx-W*0.06+s*W*0.07,ground-80+rnd(i,13)*120,1.5+s*2.4,0,6.283);ctx.fill();}
        ctx.strokeStyle="rgba(240,252,255,.35)";ctx.lineWidth=8;
        ctx.beginPath();ctx.moveTo(wx-W*0.16,H);ctx.lineTo(wx-W*0.16,ground+52);ctx.stroke();
      }else{
        const wy=ground+(H-ground)*0.5;
        const g=ctx.createLinearGradient(0,wy,0,H);
        g.addColorStop(0,"rgba(70,160,200,.42)");g.addColorStop(1,"rgba(20,70,110,.6)");
        ctx.fillStyle=g;ctx.fillRect(0,wy,W,H-wy);
        ctx.strokeStyle="rgba(160,225,245,.28)";ctx.lineWidth=1;
        for(let i=0;i<9;i++){const yy=wy+8+i*20;ctx.beginPath();
          for(let x=0;x<=W;x+=14){const y=yy+Math.sin(x*0.02+t*0.004+i)*3;(x?ctx.lineTo(x,y):ctx.moveTo(x,y))}ctx.stroke();}
        const wx=-0.15*W+local*1.4*W;
        const wg=ctx.createLinearGradient(wx-W*0.12,0,wx,0);
        wg.addColorStop(0,"rgba(30,90,130,0)");wg.addColorStop(1,"rgba(60,150,190,.55)");
        ctx.fillStyle=wg;ctx.beginPath();ctx.moveTo(wx-W*0.12,H);ctx.lineTo(wx-W*0.12,ground+30);
        ctx.quadraticCurveTo(wx-W*0.03,ground-70,wx,ground-30);ctx.lineTo(wx,H);ctx.closePath();ctx.fill();
        ctx.strokeStyle="rgba(220,245,255,.5)";ctx.lineWidth=2;ctx.beginPath();
        ctx.moveTo(wx-W*0.12,ground+30);ctx.quadraticCurveTo(wx-W*0.03,ground-70,wx,ground-30);ctx.stroke();
        ctx.fillStyle="rgba(230,248,255,.6)";
        for(let i=0;i<40;i++){const s=rnd(i,9);ctx.beginPath();
          ctx.arc(wx-W*0.05+s*W*0.06,ground-60+rnd(i,13)*90,1.6+s*2,0,6.283);ctx.fill();}
      }
    }
    if(key==="hurricane"){
      if(rich){
        ctx.fillStyle="rgba(6,14,20,.5)";ctx.fillRect(0,0,W,H);
        ctx.fillStyle="rgba(12,20,28,.55)";ctx.strokeStyle="rgba(15,24,33,.7)";
        for(let i=0;i<6;i++){const cxy=H*0.2+i*H*0.13+(rnd(i,15)*30);ctx.beginPath();ctx.ellipse(W*0.5+Math.sin(t*0.0008+i)*40,cxy,W*0.7,W*0.05+i*3,0,0,6.283);ctx.fill();ctx.stroke();}
        ctx.strokeStyle="rgba(168,205,228,.35)";ctx.lineWidth=1.4;
        for(let i=0;i<130;i++){
          const rx=(rnd(i,2)*W+t*0.7)%W,ry=(rnd(i,3)*H+t*2.2+rx*0.5)%H;
          ctx.beginPath();ctx.moveTo(rx,ry);ctx.lineTo(rx-11,ry+26);ctx.stroke();
        }
        const fl=(t%2600)/2600;
        if(fl<0.16){
          ctx.fillStyle="rgba(210,232,255,.25)";ctx.fillRect(0,0,W,H);
          if(fl<0.07){ctx.strokeStyle="rgba(255,255,255,.8)";ctx.lineWidth=2;ctx.beginPath();
            let lx=rnd(Math.floor(t/2600),31)*W*0.7+W*0.15,ly=0;ctx.moveTo(lx,ly);
            for(let k=0;k<5;k++){lx+= (rnd(Math.floor(t/2600)+k,32)-0.5)*90;ly+=H*0.16;ctx.lineTo(lx,ly)}ctx.stroke();}
        }
        ctx.fillStyle="rgba(30,34,40,.9)";
        for(let i=0;i<18;i++){const dx=(rnd(i,41)+t*0.08*(0.6+rnd(i,44)))%W,dy=H*0.1+rnd(i,45)*H;
          ctx.save();ctx.translate(dx,dy);ctx.rotate(rnd(i,46)*6);ctx.fillRect(-3,-2,6,4);ctx.restore();}
      }else{
        ctx.fillStyle="rgba(6,14,20,.35)";ctx.fillRect(0,0,W,H);
        ctx.strokeStyle="rgba(150,190,215,.32)";ctx.lineWidth=1;
        for(let i=0;i<110;i++){
          const rx=(rnd(i,2)*W+t*0.55)%W,ry=(rnd(i,3)*H+t*1.7+rx*0.6)%H;
          ctx.beginPath();ctx.moveTo(rx,ry);ctx.lineTo(rx-7,ry+17);ctx.stroke();
        }
        ctx.strokeStyle="rgba(190,220,235,.16)";
        for(let i=0;i<5;i++){const yy=H*0.2+i*H*0.14;ctx.beginPath();
          for(let x=0;x<=W;x+=18){const y=yy+Math.sin(x*0.012+t*0.006+i*2)*9;(x?ctx.lineTo(x,y):ctx.moveTo(x,y))}ctx.stroke();}
      }
    }
    if(key==="earthquake"){
      if(rich){
        ctx.fillStyle="rgba(150,130,95,.2)";
        for(let i=0;i<60;i++){const s=rnd(i,5);const px=(s*W+local*60)%W;
          ctx.beginPath();ctx.arc(px,ground-rnd(i,7)*70,1.4+s*3.4,0,6.283);ctx.fill();}
        ctx.strokeStyle="rgba(40,26,12,.65)";ctx.lineWidth=1.6;
        blds.forEach(b=>{if(b.dmg>=2){const cx=b.x+b.w*(0.4+b.r*0.2);
          ctx.beginPath();ctx.moveTo(cx,ground);
          ctx.lineTo(cx+ (rnd(3,b.r)-0.5)*70,ground+26+ (rnd(4,b.r))*30);
          ctx.lineTo(cx+ (rnd(5,b.r)-0.5)*90,ground+44+rnd(6,b.r)*26);ctx.stroke();}});
      }else{
        ctx.fillStyle="rgba(150,130,95,.18)";
        for(let i=0;i<40;i++){const s=rnd(i,5);const px=(s*W+ (local*40))%W;
          ctx.beginPath();ctx.arc(px,ground-rnd(i,7)*60,1+s*3,0,6.283);ctx.fill();}
      }
    }
    if(key==="wildfire"){
      const fx=local*W*1.1;
      if(rich){
        const glow=ctx.createRadialGradient(fx,ground,6,fx,ground,W*0.32);
        glow.addColorStop(0,"rgba(255,165,45,.75)");glow.addColorStop(.4,"rgba(230,80,20,.35)");glow.addColorStop(1,"rgba(120,20,0,0)");
        ctx.fillStyle=glow;ctx.fillRect(0,0,W,H);
        ctx.fillStyle="rgba(30,16,8,.55)";
        for(let x=0;x<fx;x+=14)ctx.fillRect(x,ground+3,10,14);
        for(let i=0;i<26;i++){const s=rnd(i,4),bx=fx-W*0.02+s*W*0.05,hgt=40+Math.sin(t*0.01+i)*16+s*55;
          ctx.fillStyle="rgba(255,214,120,.9)";ctx.beginPath();ctx.moveTo(bx-6,ground);ctx.quadraticCurveTo(bx-10,ground-hgt*0.5,bx,ground-hgt*1.1);ctx.quadraticCurveTo(bx+10,ground-hgt*0.5,bx+6,ground);ctx.fill();
          ctx.fillStyle="rgba(255,120,30,.95)";ctx.beginPath();ctx.moveTo(bx-5,ground);ctx.quadraticCurveTo(bx-8,ground-hgt*0.42,bx,ground-hgt*0.85);ctx.quadraticCurveTo(bx+8,ground-hgt*0.42,bx+5,ground);ctx.fill();
        }
        ctx.fillStyle="rgba(40,32,30,.55)";
        for(let i=0;i<12;i++){const s=rnd(i,51),sx=fx-W*0.04+s*W*0.08,sh=W*0.06+s*W*0.08;
          ctx.beginPath();ctx.moveTo(sx,ground);ctx.quadraticCurveTo(sx+sx*0.08-W*0.02,ground-sh,W*0.02+sx,ground-sh*(0.6+Math.sin(t*0.002+i)*0.2));
          ctx.quadraticCurveTo(sx,ground-sh*0.6,sx,ground);ctx.fill();}
        ctx.fillStyle="rgba(255,205,110,.9)";
        for(let i=0;i<90;i++){const s=rnd(i,8),px=fx-W*0.06+s*W*0.12;
          const py=ground-((t*0.05+i*41)%(H*0.6));ctx.globalAlpha=.35+.55*rnd(i,11);ctx.fillRect(px,py,2,2);}
        ctx.globalAlpha=1;
      }else{
        const fg=ctx.createRadialGradient(fx,ground,4,fx,ground,W*0.28);
        fg.addColorStop(0,"rgba(255,150,40,.5)");fg.addColorStop(0.5,"rgba(220,70,20,.22)");fg.addColorStop(1,"rgba(120,20,0,0)");
        ctx.fillStyle=fg;ctx.fillRect(0,0,W,H);
        ctx.fillStyle="rgba(255,180,60,.85)";
        for(let i=0;i<26;i++){const s=rnd(i,4);const bx=fx-W*0.02+s*W*0.05;
          const hgt=20+Math.sin(t*0.01+i)*14+s*40;
          ctx.beginPath();ctx.moveTo(bx,ground);ctx.quadraticCurveTo(bx-8,ground-hgt*0.6,bx,ground-hgt);ctx.quadraticCurveTo(bx+8,ground-hgt*0.6,bx+8,ground);ctx.fill();}
        ctx.fillStyle="rgba(255,205,120,.8)";
        for(let i=0;i<60;i++){const s=rnd(i,8);const px=fx-W*0.05+s*W*0.1;
          const py=ground - ((t*0.05+i*37)%(H*0.5));ctx.globalAlpha=0.3+0.5*rnd(i,11);ctx.fillRect(px,py,1.6,1.6);}
        ctx.globalAlpha=1;
      }
    }
  }
  function frame(now){
    if(!run)return;
    const cw=cv.clientWidth;if(cw>0&&cw!==W)resize();
    const dt=Math.min(48,now-last);last=now;if(!reduc)t+=dt;
    const idx=Math.floor(t/PH)%DIS.length,local=(t%PH)/PH,key=DIS[idx][0];
    if(idx!==curIdx){curIdx=idx;blds.forEach(b=>{b.dmg=0;b.tilt=0});if(cap)cap.textContent=DIS[idx][1];}
    curKey=key;
    const a=Math.max(0,Math.min(1,local/0.1,(1-local)/0.1));
    ctx.clearRect(0,0,W,H);
    const sh=key==="earthquake"?shake(local):{x:0,y:0};
    ctx.save();ctx.globalAlpha=a;ctx.translate(sh.x,sh.y);
    drawBase();setDamage(key,local);blds.forEach(building);
    ctx.restore();
    ctx.save();ctx.globalAlpha=a;peopleUpdate(key,local,dt);drawPeople();ctx.restore();
    ctx.save();ctx.globalAlpha=a;drawEffects(key,local);ctx.restore();
    if(stat)stat.textContent=blds.filter(b=>b.dmg>0).length+" damaged · "+ppl.length+" evacuating";
    if(!reduc)raf=requestAnimationFrame(frame);
  }
  function start(){if(run)return;run=true;resize();last=performance.now();if(reduc)frame(last);else raf=requestAnimationFrame(frame)}
  function stop(){run=false;if(raf)cancelAnimationFrame(raf);raf=0}
  resize();addEventListener("resize",resize);
  if(run){if(reduc)frame(last);else raf=requestAnimationFrame(frame)}
  return {start,stop,resize};
}
function bootDisasterScene(){startDisasterScene($("#disBg"),document.querySelector("#disCap span"),$("#disStat"))}
