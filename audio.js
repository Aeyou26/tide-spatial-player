import {bindLyrics} from '/lyrics.js';
import {faderPosition,linearGain,presets,presetPosition,stageTrackOrder} from '/presets.js';
import {orbitGeometry,orbitRingCount,snapOrbit,stageRadius} from '/orbit.js';
import {createClarity} from '/clarity.js';
import {bindPlayerUI} from '/player-ui.js';
const $ = id=>document.getElementById(id);
const demoKeys=['vocals','drums','bass','guitar','piano','other'];
const names={vocals:'人声',drums:'鼓',bass:'贝斯',guitar:'吉他',piano:'钢琴',other:'其他',kick:'底鼓',snare:'军鼓',toms:'通鼓',cymbals:'镲片'};
const colors=['#ffd3a1','#ff9b8e','#96c7ff','#a7efd3','#e3baff','#e7f3a0'];
const stemColors={vocals:'#f0b057',drums:'#f49486',bass:'#ee8a80',guitar:'#72ace2',piano:'#82bc98',
  other:'#b79ad8',kick:'#bcce79',snare:'#81aef2',toms:'#ee9b8c',cymbals:'#84c7e7'};
const positions=[[0,-.67],[.04,.66],[-.52,.32],[-.7,-.22],[.7,-.24],[.5,.4]];
const ctx=new AudioContext();
const master=ctx.createGain();
master.channelCount=2;
master.channelCountMode="explicit";
const splitter=ctx.createChannelSplitter(2);

const direct=ctx.createGain(), swapped=ctx.createGain();
const straight=ctx.createChannelMerger(2), reversed=ctx.createChannelMerger(2);
master.connect(splitter);
splitter.connect(straight,0,0); splitter.connect(straight,1,1);
splitter.connect(reversed,0,1); splitter.connect(reversed,1,0);
straight.connect(direct).connect(ctx.destination);
reversed.connect(swapped).connect(ctx.destination);

let swapOutput=true;
try { swapOutput=localStorage.getItem('tide-swap-output-v2')!=='false'; } catch {}
direct.gain.value=swapOutput?0:1;
swapped.gain.value=swapOutput?1:0;
function showCalibration(){
  $('swapOutput').setAttribute('aria-pressed',swapOutput);
}
$('swapOutput').onclick=()=>{
  swapOutput=!swapOutput;
  direct.gain.setTargetAtTime(swapOutput?0:1,ctx.currentTime,.012);
  swapped.gain.setTargetAtTime(swapOutput?1:0,ctx.currentTime,.012);
  try { localStorage.setItem('tide-swap-output-v2',String(swapOutput)); } catch {}
  showCalibration();
};
showCalibration();
async function testChannel(channel){
  if(playing)stop();
  await ctx.resume();
  const tone=ctx.createOscillator(), envelope=ctx.createGain(), pan=ctx.createStereoPanner();
  const now=ctx.currentTime;
  tone.frequency.value=channel<0?440:660;
  envelope.gain.setValueAtTime(0,now);
  envelope.gain.linearRampToValueAtTime(.22,now+.035);
  envelope.gain.setValueAtTime(.22,now+.38);
  envelope.gain.linearRampToValueAtTime(0,now+.48);
  pan.pan.value=channel;
  tone.connect(envelope).connect(pan).connect(master);
  tone.onended=()=>{tone.disconnect();envelope.disconnect();pan.disconnect();};
  tone.start(now);tone.stop(now+.5);
}
$('testLeft').onclick=()=>testChannel(-1).catch(error);
$('testRight').onclick=()=>testChannel(1).catch(error);
const original=new Audio();
original.preload="auto";
ctx.createMediaElementSource(original).connect(master);

const native=window.tideLibrary;
const online=window.tideMedia;
$('storageSettings').disabled=!native;
$('storageSettings').onclick=async()=>{
  try{
    const storage=await native.storage();
    $('storagePath').textContent=storage.root;
    $('storageMusic').textContent='音乐 · '+storage.music;
    $('storageStatus').textContent=storage.error||'音乐、分轨、解密文件和模型会保存在此目录下。';
    $('storageDialog').showModal();
  }catch(e){error(e);}
};
$('chooseStorage').onclick=async()=>{
  $('chooseStorage').disabled=true;
  try{
    const result=await native.chooseStorage();
    if(result.error)throw Error(result.error);
    if(result.changed)$('storageStatus').textContent='正在重启并迁移资料…';
  }catch(e){$('storageStatus').textContent=e.message;}
  finally{$('chooseStorage').disabled=false;}
};
const clamp=(n,min=-1,max=1)=>Math.max(min,Math.min(max,n));
const assetUrl=item=>'/local-audio/'+encodeURIComponent(item.id);
const announce=message=>{
  const notice=$('notice');
  notice.textContent=message;
  notice.classList.toggle('is-routine',/^(拖动乐器标签布置声场|播放原曲，或使用 AI 分轨|全局声场 · |本曲固定 · |已复用 .+ 轨分轨$)/.test(message));
};
const error=e=>{if(e.name!=='AbortError')announce(e.message);};
const loadSetting=(key,fallback)=>{
  try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}
};
const saveSetting=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));}catch{}};
const playbackKey='tide-playback-session';
const savedPlayback=loadSetting(playbackKey,{});
const volume=$('volume');
if(Number.isFinite(savedPlayback.volume))volume.value=clamp(savedPlayback.volume,0,1);
master.gain.value=Number(volume.value);
const trackMixMap=entries=>new Map((Array.isArray(entries)?entries:[]).filter(entry=>
  Array.isArray(entry)&&typeof entry[0]==='string'&&entry[1]&&typeof entry[1]==='object'&&!Array.isArray(entry[1])));
const defaults={autoDownload:true,autoSplit:true,preferStems:true,model:'htdemucs_9',preset:'studio',spatialMode:'headphones'};
const savedPreferences=loadSetting('tide-auto-mix',{});
let globalMix=trackMixMap(savedPreferences.trackMix);
delete savedPreferences.trackMix;
const modelDefaultRevision=1;
// Older settings stored the old default alongside every unrelated preference change.
if(savedPreferences.modelDefaultRevision!==modelDefaultRevision)delete savedPreferences.model;
const preferences={...defaults,...savedPreferences,modelDefaultRevision};
const songSettings=trackMixMap(loadSetting('tide-song-mix',[]));
const legacyClarityKey='tide-track-clarity-v2';
const legacyClarityEntries=loadSetting(legacyClarityKey,[]);
const legacyClarity=new Map((Array.isArray(legacyClarityEntries)?legacyClarityEntries:[]).filter(entry=>
  Array.isArray(entry)&&typeof entry[0]==='string'&&Number.isFinite(entry[1])));
const storedPreferences=()=>saveSetting('tide-auto-mix',{...preferences,trackMix:[...globalMix]});
const storedOverrides=()=>saveSetting('tide-song-mix',[...songSettings]);
const demoTrack={id:'demo',name:'潮间带',title:'潮间带',artist:'内置试听',demo:true};
const library=new Map([[demoTrack.id,demoTrack]]);
const qqReferences=new Map(loadSetting('tide-qq-references',[]));
for(const [id,item] of qqReferences)library.set(id,item);
let queue=['demo'], lists=loadSetting('tide-lists',[]), view=loadSetting('tide-view','queue'), selected=demoTrack;
let itemUrl, stems=[], sources=[], offset=0, started=0, playing=false, generation=0, playToken=0;
let loading=false, mode='stems', stemModel='', shuffleBag=[], shuffleHistory=[], shufflePick;
let motionTrack, clarityTrack, draggedOrbit, selectedTrackKey, lastTick=0;
let savedSplit;
let activeQueueId='demo', onlineLabel='', queueSource='queue';
let pendingSeek=null, restoredPlayback=false, lastPlaybackSave=0;
let preparation=0, originalRequested=false, activePreparation,playWhenReady=false;
const runningSplits=new Map(), runningDownloads=new Map(), onlineSources=new Map();
let preloading, preloaded;
const stagePoints=new Map();
const stageRings=Array.from({length:orbitRingCount},(_,index)=>{
  const ring=document.createElement('div');
  ring.className='orbit-path';
  ring.setAttribute('aria-hidden','true');
  ring.style.setProperty('--ring-scale',2*(index+1)/orbitRingCount);
  $('stage').append(ring);
  return ring;
});
let stageRadiusPixels=120;
function measureStage(){
  const stage=$('stage');
  if(!stage.clientWidth||!stage.clientHeight)return;
  const style=getComputedStyle(stage);
  stageRadiusPixels=stageRadius({
    width:stage.clientWidth,
    height:stage.clientHeight,
    horizontalScale:Number(style.getPropertyValue('--stage-horizontal-scale'))||.42,
    verticalScale:Number(style.getPropertyValue('--stage-vertical-scale'))||.4,
  });
  stage.style.setProperty('--orbit-radius',stageRadiusPixels+'px');
  for(const track of stems)positionPoint(track);
}
new ResizeObserver(measureStage).observe($('stage'));
new MutationObserver(measureStage).observe(document.body,{attributes:true,attributeFilter:['data-theme']});
const modelLabels={htdemucs:'快速四轨',htdemucs_6s:'标准六轨',htdemucs_9:'进阶九轨 · 鼓组细分'};
function addModelOption(id,label=modelLabels[id]){
  const quality=$('quality');
  if(label&&![...quality.options].some(option=>option.value===id))quality.add(new Option(label,id));
  const solo=$('songModel');
  if(solo&&label&&![...solo.options].some(option=>option.value===id))solo.add(new Option(label,id));
}
fetch('/split-models').then(response=>response.json()).then(result=>{
  for(const model of result.models||[])addModelOption(model.id,model.label);
  renderPreferences();
}).catch(()=>{});
const mediaDuration=()=>Number.isFinite(original.duration)&&original.duration>0?original.duration:0;
const duration=()=>mode==='original' ? mediaDuration()||(Number(selected?.duration)||0) : Math.max(0,...stems.map(t=>t.buffer.duration));
const current=()=>pendingSeek??(mode==='original' ? original.currentTime : offset+(playing?Math.max(0,ctx.currentTime-started):0));
function applyPendingSeek(){
  if(pendingSeek===null)return;
  const length=mode==='original'?mediaDuration():duration();
  if(!length)return;
  const at=clamp(pendingSeek,0,length);
  pendingSeek=null;
  if(mode==='original')original.currentTime=at;
  else offset=at;
}
function seekToPosition(at){
  pendingSeek=Math.max(0,Number(at)||0);
  applyPendingSeek();
}
original.addEventListener('loadedmetadata',()=>{
  if(mode==='original')applyPendingSeek();
});
function persistPlayback(){
  if(!restoredPlayback)return;
  lastPlaybackSave=performance.now();
  const item=library.get(activeQueueId);
  const id=item?.native||item?.ref||item?.demo?activeQueueId:null;
  saveSetting(playbackKey,{id, position:id?current():0, mode, originalRequested, queueSource, volume:Number(volume.value)});
}
window.addEventListener('beforeunload',persistPlayback);
window.addEventListener('pagehide',persistPlayback);
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden')persistPlayback();
});
const lyrics=bindLyrics({
  getTrack:()=>{
    if(!selected||selected.demo)return null;
    const reference=library.get(activeQueueId);
    const item=reference?.ref?reference:selected;
    return {
      id:activeQueueId,localId:selected.native&&!selected.custom?selected.id:null,
      mid:onlineItem(item)?.mid,title:item.title,artist:item.artist,album:item.album,
      duration:item.duration||selected.duration||duration(),
    };
  },
  getTime:current,
  loadLocal:id=>native?.lyrics(id),
  loadCache:id=>native?.cachedLyrics(id),
  saveCache:(id,entry)=>native?.saveLyrics(id,entry),
  seek,
});
const order=$('order');
order.value=loadSetting('tide-playback-order','sequence');
if(!order.value)order.value='sequence';
order.onchange=()=>{
  saveSetting('tide-playback-order',order.value);shuffleBag=[];shuffleHistory=[];shufflePick=null;
  schedulePreload();
};
const fileNameParts=name=>{
  const title=name.replace(/\.[^.]+$/,'').replace(/_(?:EM|HQ|SQ)$/i,'');
  const split=title.indexOf(' - ');
  return split<0?{title,artist:''}:{artist:title.slice(0,split).trim(),title:title.slice(split+3).trim()};
};

function halt(){
  if(mode==='original')original.pause();
  else if(playing)offset=current();
  playToken++;
  for(const {source,gain,pan,depth,clarity} of sources){
    source.stop();source.disconnect();clarity.dispose();depth.disconnect();pan.disconnect();gain.disconnect();
  }
  sources=[];
  playing=false;
}
function stop(){halt();}

function displayedPosition(track,at=current()){
  return orbitGeometry(track,draggedOrbit===track?track.motion.origin:at);
}
function positionPoint(track){
  const point=stagePoints.get(track);
  if(!point)return;
  const {x,y}=displayedPosition(track);
  point.style.left='calc(50% + '+x*stageRadiusPixels+'px)';
  point.style.top='calc(50% + '+y*stageRadiusPixels+'px)';
  const label=track.motion.path==='circle'?'第 '+track.motion.ring+' 圈':'左右 '+Math.round(track.x*100)+'，前后 '+Math.round(track.y*100);
  point.setAttribute('aria-label',track.label+'，'+label);
}
function showOrbitGuides(){
  const active=mode==='stems'?new Set(stems.filter(track=>track.motion.path==='circle').map(track=>track.motion.ring)):new Set();
  for(const [index,ring] of stageRings.entries()){
    ring.classList.toggle('is-active',active.has(index+1));
    ring.classList.toggle('is-target',draggedOrbit?.motion.ring===index+1);
  }
}
function updateMix(){
  const now=ctx.currentTime, at=current(), solo=stems.some(track=>track.solo);
  for(const {track,gain,pan,depth} of sources){
    const {x,y}=displayedPosition(track,at);
    const distance=Math.hypot(x,y);
    const level=(track.mute || (solo&&!track.solo)?0:track.level)*(1-.33*distance/Math.SQRT2)*.68;
    gain.gain.setTargetAtTime(level,now,.018);
    if(pan.pan)pan.pan.setTargetAtTime(x,now,.018);
    else{
      pan.positionX.setTargetAtTime(x,now,.018);
      pan.positionY.setTargetAtTime(.16,now,.018);
      pan.positionZ.setTargetAtTime(y,now,.018);
    }
    const rear=Math.max(0,y);
    depth.frequency.setTargetAtTime(Math.min(ctx.sampleRate/2,20000-(pan.pan?10500:7000)*rear),now,.025);
  }
}
async function play(){
  if(!selected||selected.issue)return;
  const attempt=++playToken;
  if(mode==='original'){
    if(selected.ref&&!original.getAttribute('src')){await startOnline(selected,attempt);return;}
    await Promise.all([ctx.resume(),original.play()]);
    if(attempt===playToken){playing=!original.paused;schedulePreload();}
    return;
  }
  if(!duration())return;
  await ctx.resume();
  if(attempt!==playToken||playing||mode!=='stems')return;
  if(offset>=duration())offset=0;
  started=ctx.currentTime+.035;
  sources=stems.filter(track=>offset<track.buffer.duration).map(track=>{
    const source=ctx.createBufferSource(),gain=ctx.createGain(),depth=ctx.createBiquadFilter();
    const clarity=createClarity(ctx,track.key,track.clarity);
    const pan=preferences.spatialMode==='speakers'?ctx.createStereoPanner():new PannerNode(ctx,{
      panningModel:'HRTF',distanceModel:'inverse',rolloffFactor:0,positionY:.16,positionZ:-.1,
    });
    depth.type='lowpass';depth.Q.value=0;
    source.buffer=track.buffer;gain.gain.value=0;
    source.connect(clarity.input);
    clarity.output.connect(depth).connect(pan).connect(gain).connect(master);
    source.start(started,offset);
    return {track,source,gain,pan,depth,clarity};
  });
  updateMix();
  playing=true;
  schedulePreload();
}
function seek(at){
  if(mode==='original'){seekToPosition(at);persistPlayback();return;}
  const resume=playing;
  halt();seekToPosition(at);
  if(resume&&current()<duration())play().catch(error);
  persistPlayback();
}
function switchMode(next){
  if(mode===next||next==='stems'&&!stems.length||next==='original'&&(!selected||selected.demo||selected.custom||selected.issue))return;
  const at=current(),resume=playing;
  halt();mode=next;
  seekToPosition(at);
  renderMix();
  persistPlayback();
  if(resume)play().catch(error);
}
function addTrack(key,buffer,index){
  const {length}=positions;
  const angle=(index-length)*Math.PI*.618;
  const [x,y]=positions[index]||[Math.cos(angle)*.84,Math.sin(angle)*.78];
  return {
    key, label:Object.hasOwn(names,key)?names[key]:key,buffer,x,y,level:1,mute:false,solo:false,clarity:0,
    color:Object.hasOwn(stemColors,key)?stemColors[key]:colors[index%colors.length],
    motion:{path:'off',seconds:10,amount:.45,origin:0},
  };
}
const presetButtons=new Map();
for(const [key,preset] of Object.entries(presets)){
  const button=document.createElement('button');
  button.type='button';button.textContent=preset.name;button.dataset.preset=key;
  button.onclick=()=>{
    const locked=songSettings.get(activeQueueId)?.preset;
    const settings=scopedMix();
    const mix=new Map([...settings].map(([stem,{level,mute,solo,clarity}])=>[stem,{level,mute,solo,clarity}]));
    if(locked)writeSongSettings({...songSettings.get(activeQueueId),preset:key,mix:[...mix]});
    else{preferences.preset=key;globalMix=mix;storedPreferences();}
    applySavedMix();
    announce((locked?'本曲固定':'全局声场')+' · '+preset.name);
  };
  presetButtons.set(key,button);
  $('presetButtons').append(button);
}
function preferencesFor(id=activeQueueId){
  return {...preferences,...songSettings.get(id)};
}
function changeOverride(name,value){
  const next={...songSettings.get(activeQueueId)};
  if(value)next[name]=value;else delete next[name];
  writeSongSettings(next);
}
function writeSongSettings(next){
  if(Object.keys(next).length)songSettings.set(activeQueueId,next);
  else songSettings.delete(activeQueueId);
  storedOverrides();
}
function scopedMix(){
  const local=songSettings.get(activeQueueId);
  return local?.preset?trackMixMap(local.mix):globalMix;
}
function rememberTrack(track,change){
  const mix=scopedMix();
  mix.set(track.key,{...mix.get(track.key),...change});
  if(songSettings.get(activeQueueId)?.preset)changeOverride('mix',[...mix]);
  else storedPreferences();
}
function motionSettings({path,seconds,amount,ring,bearing}){
  return path==='circle'?{path,seconds,amount,ring,bearing}:{path,seconds,amount};
}
const bounded=(value,fallback,min=0,max=1)=>Number.isFinite(value)?clamp(value,min,max):fallback;
function savedClarity(key,setting){
  // Previous enhancement values remain local until this stem receives a shared value.
  return bounded(setting?.clarity,bounded(legacyClarity.get(JSON.stringify([activeQueueId,key])),0));
}
function renderPreferences(){
  const effective=preferencesFor(),override=songSettings.get(activeQueueId);
  for(const id of ['autoDownload','autoSplit','preferStems'])if($(id))$(id).checked=Boolean(preferences[id]);
  if($('lockPreset'))$('lockPreset').checked=Boolean(override?.preset);
  $('spatialMode').value=preferences.spatialMode;
  if($('songModel')){
    addModelOption(effective.model);
    $('songModel').value=override?.model||'inherit';
  }
  addModelOption(preferences.model);
  $('quality').value=preferences.model;
  if($('globalPresetLabel'))$('globalPresetLabel').textContent=presets[preferences.preset]?.name||presets.studio.name;
  for(const [key,button] of presetButtons)button.setAttribute('aria-pressed',key===effective.preset);
}
function applySavedMix(){
  const preset=presets[preferencesFor().preset]||presets.studio;
  const mix=scopedMix();
  const now=current();
  for(const [index,track] of stems.entries()){
    const setting=mix.get(track.key);
    const [x,y]=presetPosition(preset,track.key,index);
    track.x=bounded(setting?.x,x,-1,1);
    track.y=bounded(setting?.y,y,-1,1);
    track.level=bounded(setting?.level,1);
    track.mute=setting?.mute===true;
    track.solo=setting?.solo===true;
    track.clarity=savedClarity(track.key,setting);
    const orbit=setting?.motion;
    const path=['off','swing','circle'].includes(orbit?.path)?orbit.path:(preset.orbit?.includes(track.key)?'circle':'off');
    track.motion={path,seconds:bounded(orbit?.seconds,Math.min(30,13+index*2),2,30),amount:bounded(orbit?.amount,.34),origin:now};
    if(path==='circle'){
      const savedRing=Number.isInteger(orbit?.ring)&&orbit.ring>=1&&orbit.ring<=orbitRingCount;
      const anchor=savedRing&&Number.isFinite(orbit.bearing)?{ring:orbit.ring,bearing:orbit.bearing}:snapOrbit(track);
      Object.assign(track.motion,anchor);
    }
  }
  for(const {track,clarity} of sources)clarity.setAmount(track.clarity);
  renderMix();
  updateMix();
}
function openMotion(track){
  motionTrack=track;
  const state=track.motion;
  $('motionTitle').textContent=track.label+' · 动态环绕';
  $('motionPath').value=state.path;
  $('motionSpeed').value=state.seconds;
  $('motionRange').value=state.amount;
  showMotionControls(state);
  $('motionDialog').showModal();
}
function showMotionControls(state){
  $('motionTiming').hidden=state.path==='off';
  $('motionRangeLabel').hidden=state.path!=='swing';
  $('motionSeconds').textContent=state.seconds+' 秒';
  $('motionAmount').textContent=Math.round(state.amount*100)+'%';
}
function changeMotion(){
  if(!motionTrack)return;
  const state=motionTrack.motion;
  const path=$('motionPath').value,seconds=Number($('motionSpeed').value),now=current();
  if(state.path!==path){
    if(path==='circle')Object.assign(state,snapOrbit(displayedPosition(motionTrack,now)));
    state.origin=now;
  }else if(state.seconds!==seconds)state.origin=now-(now-state.origin)*seconds/state.seconds;
  state.path=path;
  state.seconds=seconds;
  state.amount=Number($('motionRange').value);
  rememberTrack(motionTrack,{motion:motionSettings(state)});
  showMotionControls(state);
  showOrbitGuides();
  positionPoint(motionTrack);
  updateMix();
}
for(const id of ['motionPath','motionSpeed','motionRange'])$(id).oninput=changeMotion;
$('motionDialog').onclose=()=>{motionTrack=null;renderMix();};

function showClarityAmount(amount){
  const percent=Math.round(amount*100);
  $('clarityAmount').value=percent;
  $('clarityValue').textContent=percent+'%';
}
function openClarity(track,button){
  clarityTrack={track,button};
  $('clarityTitle').textContent=track.label+' · 音质增强';
  showClarityAmount(track.clarity);
  $('clarityDialog').showModal();
}
function changeClarity(amount){
  if(!clarityTrack)return;
  const {track,button}=clarityTrack;
  track.clarity=amount;
  rememberTrack(track,{clarity:amount});
  sources.find(source=>source.track===track)?.clarity.setAmount(amount);
  button.setAttribute('aria-pressed',amount>0);
  if(track.key===selectedTrackKey){
    $('selectedTrackClarity').setAttribute('aria-pressed',amount>0);
    $('tracks').querySelector('.is-selected .track-clarity')?.setAttribute('aria-pressed',amount>0);
  }
  showClarityAmount(amount);
}
$('clarityAmount').oninput=event=>changeClarity(Number(event.currentTarget.value)/100);
$('clarityOff').onclick=()=>changeClarity(0);
$('clarityDialog').onclose=()=>{clarityTrack=null;};

function selectMixTrack(key){
  selectedTrackKey=key;
  for(const button of $('trackSelector').children)button.setAttribute('aria-pressed',String(button.dataset.key===key));
  for(const row of $('tracks').children)row.classList.toggle('is-selected',row.dataset.key===key);
  for(const [track,point] of stagePoints)point.classList.toggle('is-selected',track.key===key);
  const track=mode==='stems'&&stems.find(candidate=>candidate.key===key);
  $('selectedTrackControls').hidden=!track;
  if(!track)return;
  $('selectedTrackName').textContent=track.label;
  const orbit=$('selectedTrackOrbit'),clarity=$('selectedTrackClarity');
  orbit.setAttribute('aria-label',track.label+'环绕');
  orbit.setAttribute('aria-pressed',track.motion.path!=='off');
  orbit.onclick=()=>openMotion(track);
  clarity.setAttribute('aria-label',track.label+'音质增强');
  clarity.setAttribute('aria-pressed',track.clarity>0);
  clarity.onclick=()=>openClarity(track,clarity);
}
const trackScales=[0,-6,-12,-18,-24,-30,-36,-42,-48,-Infinity];
function faderScale(){
  const scale=document.createElement('div');
  scale.className='track-scale';scale.setAttribute('aria-hidden','true');
  for(const db of trackScales){
    const mark=document.createElement('span');
    mark.textContent=Number.isFinite(db)?String(db):'−∞';
    mark.style.setProperty('--tick',faderPosition(10**(db/20))*100+'%');
    scale.append(mark);
  }
  return scale;
}
function updateFader(gain,level){
  gain.style.setProperty('--fader-position',Number(gain.value)*100+'%');
  gain.setAttribute('aria-valuetext',level?(20*Math.log10(level)).toFixed(1)+' dB':'无声');
}
function mixButton(className,caption,iconName){
  const button=document.createElement('button');
  button.type='button';button.className=className;
  const icon=document.createElement('i');
  icon.className='ph ph-'+iconName;icon.setAttribute('aria-hidden','true');
  const text=document.createElement('span');
  text.textContent=caption;
  button.append(icon,text);
  return button;
}
function renderMix(){
  const originalAvailable=selected&&!selected.demo&&!selected.custom&&!selected.issue;
  $('qqDownload').hidden=!(online&&selected?.ref);
  $('original').disabled=!originalAvailable||(mode==='original'&&(!loading||originalRequested));
  $('showStems').disabled=!stems.length||mode==='stems';
  $('split').disabled=!originalAvailable||loading;
  $('quality').disabled=loading;
  $('split').textContent=savedSplit?.model===preferencesFor().model?'打开已保存分轨':'AI 分轨';
  renderPreferences();
  $('original').setAttribute('aria-pressed',mode==='original');
  $('showStems').setAttribute('aria-pressed',mode==='stems');
  const badge=mode==='original'?'原曲'
    : stemModel==='htdemucs_9'?'进阶九轨':stems.length?stems.length+' 条音轨':'分轨';
  $('modeBadge').textContent=badge;
  $('coverArtist').textContent=selected?.artist||'';
  $('coverArtist').hidden=!selected?.artist;
  $('mode').textContent=mode==='original'
    ? [selected?.artist,selected?.ref?onlineLabel||'QQ 在线':'原曲'].filter(Boolean).join(' · ')
    : [selected?.artist,badge].filter(Boolean).join(' · ');
  $('tracks').replaceChildren();
  $('trackSelector').replaceChildren();
  if(draggedOrbit)draggedOrbit.motion.origin=current();
  draggedOrbit=null;
  for(const point of stagePoints.values())point.remove();
  stagePoints.clear();
  showOrbitGuides();
  const showingStems=mode==='stems'&&stems.length>0;
  $('studioPanel').classList.toggle('has-stems',showingStems);
  $('studioPanel').classList.toggle('needs-split',!selected?.custom&&!selected?.demo&&(!showingStems||stemModel!==preferencesFor().model));
  $('stageEmpty').hidden=showingStems;
  $('mixerHeading').hidden=!showingStems;
  $('mixerHeading').textContent=stems.length===9?'九轨调音台':'音轨混音';
  $('selectedTrackControls').hidden=!showingStems;
  if(mode!=='stems')return;
  const tracks=stageTrackOrder(stems);
  if(!tracks.some(track=>track.key===selectedTrackKey))selectedTrackKey=tracks[0]?.key;
  for(const track of tracks){
    const point=document.createElement('button');
    point.className='point';point.dataset.key=track.key;point.textContent=track.label;point.title=track.label+' · 拖动或使用方向键调整';
    point.style.setProperty('--track',track.color);
    stagePoints.set(track,point);
    $('stage').append(point);positionPoint(track);
    function changePosition(x,y){
      track.x=clamp(x);track.y=clamp(y);
      if(track.motion.path==='circle'){
        const anchor=snapOrbit({x,y},track.motion.bearing);
        Object.assign(track.motion,anchor,{origin:current()});
        showOrbitGuides();
      }
      rememberTrack(track,{x:track.x,y:track.y,motion:motionSettings(track.motion)});
      positionPoint(track);updateMix();
    }
    point.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0)return;
      point.setPointerCapture(e.pointerId);
      selectMixTrack(track.key);
    };
    point.onclick=()=>selectMixTrack(track.key);
    point.onpointermove=e=>{
      if(!point.hasPointerCapture(e.pointerId))return;
      const stage=$('stage'),box=stage.getBoundingClientRect();
      if(track.motion.path==='circle')draggedOrbit=track;
      changePosition((e.clientX-box.left-stage.clientLeft-stage.clientWidth/2)/stageRadiusPixels,
        (e.clientY-box.top-stage.clientTop-stage.clientHeight/2)/stageRadiusPixels);
    };
    point.onlostpointercapture=()=>{
      if(draggedOrbit!==track)return;
      draggedOrbit=null;
      track.motion.origin=current();
      showOrbitGuides();positionPoint(track);updateMix();
    };
    point.onkeydown=e=>{
      const delta={ArrowLeft:[-.05,0],ArrowRight:[.05,0],ArrowUp:[0,-.05],ArrowDown:[0,.05]}[e.key];
      if(!delta)return;
      e.preventDefault();
      const {x,y}=displayedPosition(track);
      changePosition(x+delta[0],y+delta[1]);
    };
    const picker=document.createElement('button');picker.type='button';picker.textContent=track.label;picker.dataset.key=track.key;
    picker.style.setProperty('--track',track.color);
    picker.onclick=()=>selectMixTrack(track.key);
    $('trackSelector').append(picker);
    const row=document.createElement('div');row.className='track';row.dataset.key=track.key;row.style.setProperty('--track',track.color);
    const label=document.createElement('strong');
    const chooseTrack=document.createElement('button');
    chooseTrack.type='button';chooseTrack.className='track-label';chooseTrack.textContent=track.label;
    chooseTrack.title='选择'+track.label;
    chooseTrack.onclick=()=>selectMixTrack(track.key);
    label.append(chooseTrack);
    const gain=document.createElement('input');
    gain.type='range';gain.min=0;gain.max=1;gain.step=.001;gain.value=faderPosition(track.level);
    gain.setAttribute('aria-label',track.label+'音量');
    gain.oninput=()=>{
      track.level=linearGain(Number(gain.value));
      updateFader(gain,track.level);
      rememberTrack(track,{level:track.level});
      updateMix();
    };
    updateFader(gain,track.level);
    row.addEventListener('focusin',()=>selectMixTrack(track.key));
    row.append(label,gain,faderScale());
    for(const [key,caption,icon] of [['mute','静音','speaker-slash'],['solo','独奏','headphones']]){
      const button=mixButton('track-'+key,caption,icon);
      button.title=track.label+caption;
      button.setAttribute('aria-label',track.label+caption);
      button.setAttribute('aria-pressed',track[key]);
      button.onclick=()=>{track[key]=!track[key];rememberTrack(track,{[key]:track[key]});button.setAttribute('aria-pressed',track[key]);updateMix();};
      row.append(button);
    }
    const motion=mixButton('track-orbit','环绕','broadcast');
    motion.title='设置'+track.label+'的环绕';
    motion.setAttribute('aria-label',track.label+'环绕');
    motion.setAttribute('aria-pressed',track.motion.path!=='off');
    motion.onclick=()=>openMotion(track);
    const clarity=mixButton('track-clarity','增强','sparkle');
    clarity.title='调整'+track.label+'的音质增强';
    clarity.setAttribute('aria-label',track.label+'音质增强');
    clarity.setAttribute('aria-pressed',track.clarity>0);
    clarity.onclick=()=>openClarity(track,clarity);
    row.append(motion,clarity);$('tracks').append(row);
  }
  selectMixTrack(selectedTrackKey);
}

function storeQueue(){
  saveSetting('tide-queue',queue.filter(id=>library.get(id)?.native||library.get(id)?.ref||id==='demo'));
  persistPlayback();
}
function storeLists(){
  const persisted=lists.map(list=>({...list,ids:list.ids.filter(track=>library.get(track)?.native||library.get(track)?.ref||!library.has(track))}));
  const references=[...qqReferences];
  if(native){
    native.savePlaylists({lists:persisted,references}).then(result=>{
      if(!result.ok)announce('歌单未能保存，请检查存储空间。');
    }).catch(error);
    return;
  }
  saveSetting('tide-lists',persisted);
  saveSetting('tide-qq-references',references);
}
function showPanel(panel){
  $('queuePanel').hidden=panel!=='queue';$('lyricsPanel').hidden=panel!=='lyrics';
  $('queueTab').setAttribute('aria-pressed',panel==='queue');$('lyricsTab').setAttribute('aria-pressed',panel==='lyrics');
  $('transportQueue').setAttribute('aria-pressed',panel==='queue');$('transportLyrics').setAttribute('aria-pressed',panel==='lyrics');
  if(panel==='lyrics')lyrics.tick(true);
}
const playerUI=bindPlayerUI({showPanel,announce});
$('queueTab').onclick=()=>playerUI.choosePanel('queue');
$('lyricsTab').onclick=()=>playerUI.choosePanel('lyrics');
function setView(next){
  view=next;
  saveSetting('tide-view',next);
  renderQueue();
  playerUI.inspect('queue');
}
$('showQueue').onclick=()=>setView('queue');
$('showLocal').onclick=()=>setView('local');
$('search').oninput=()=>{
  if($('search').value.trim()&&view!=='local')setView('local');
  else renderQueue();
};
function renderLists(){
  $('lists').replaceChildren();
  for(const list of lists){
    const button=document.createElement('button');
    const icon=document.createElement('i');
    icon.className='ph ph-playlist';icon.setAttribute('aria-hidden','true');
    button.append(icon,list.name);button.title=list.name;
    if(view===list.id)button.setAttribute('aria-current','page');
    button.onclick=()=>setView(list.id);
    $('lists').append(button);
  }
}
$('saveList').onclick=()=>{
  $('listForm').hidden=!$('listForm').hidden;
  if(!$('listForm').hidden)$('listName').focus();
};
$('listForm').onsubmit=e=>{
  e.preventDefault();
  const name=$('listName').value.trim(),ids=queue.filter(id=>id!=='demo');
  if(!name||!ids.length){announce('请先把曲目加入播放队列。');return;}
  const id=crypto.randomUUID();
  lists.push({id,name,ids});
  storeLists();
  $('listName').value='';$('listForm').hidden=true;setView(id);
};
function renderQueue(){
  const list=lists.find(candidate=>candidate.id===view);
  const source=view==='local'?[...library.keys()].filter(id=>id!=='demo'&&!library.get(id).ref):list?.ids||queue;
  const query=$('search').value.trim().toLowerCase();
  const items=source.map(id=>library.get(id)).filter(item=>item&&(!query||item.name.toLowerCase().includes(query)));
  const playingList=lists.find(candidate=>candidate.id===queueSource);
  $('queueTitle').textContent=view==='local'?'本地音乐':list?.name||(queueSource==='local'?'本地音乐':playingList?.name)||'播放队列';
  const count=list?.partial&&Number.isSafeInteger(list.total)&&list.total>items.length&&!query
    ? items.length+' / '+list.total+' 首' : items.length+' 首';
  $('queueCount').textContent=count;
  $('queueHelp').textContent=view==='queue'
    ? (queue.length>1?'拖动曲目调整顺序。':'导入音乐，建立播放队列。')
    : list?'点击曲目，播放此歌单。':'导入的本地文件会显示在这里。';
  $('queueList').replaceChildren();
  for(const item of items){
    const row=document.createElement('li');row.className='queue-row';
    if(item.id===selected?.id||item.id===activeQueueId)row.classList.add('current');
    const use=document.createElement('button');
    const title=document.createElement('strong');title.textContent=item.title;
    const detail=document.createElement('small');detail.textContent=item.issue||[item.artist,item.ref?'QQ 歌单曲目':''].filter(Boolean).join(' · ')||'本地音乐';
    use.append(title,detail);use.title=item.issue||item.name;
    use.onclick=()=>{
      if(item.issue){
        if(item.retryable&&native)void retryEncrypted(item);
        else announce(item.issue);
        return;
      }
      if(!isPlayable(item.id)){announce('这首歌暂不可播放，可以在 QQ 音乐中查看。');return;}
      if(view!=='queue'){queue=[...new Set(source.filter(isPlayable))];queueSource=view;storeQueue();shuffleBag=[];shuffleHistory=[];}
      activate(item.id,true);
    };
    row.append(use);
    const actions=document.createElement('div');actions.className='queue-commands';
    if(online&&item.ref&&onlineItem(item)){
      const download=document.createElement('button');
      download.textContent='↓';download.title='选择音质下载';
      download.setAttribute('aria-label','下载 '+item.title);
      download.onclick=()=>void showDownloads(item);
      actions.append(download);
    }
    if(view==='queue'&&item.id!=='demo'){
      const remove=document.createElement('button');remove.className='remove';remove.textContent='×';
      remove.setAttribute('aria-label','从队列移除 '+item.title);
      remove.onclick=()=>{
        queue=queue.filter(id=>id!==item.id);storeQueue();shuffleBag=[];renderQueue();
      };
      actions.append(remove);row.draggable=true;
      row.ondragstart=event=>event.dataTransfer.setData('text/plain',item.id);
      row.ondragover=event=>{event.preventDefault();row.classList.add('drag-over');};
      row.ondragleave=()=>row.classList.remove('drag-over');
      row.ondrop=event=>{
        event.preventDefault();
        const id=event.dataTransfer.getData('text/plain');
        const from=queue.indexOf(id),to=queue.indexOf(item.id);
        if(from>=0&&to>=0&&from!==to){queue.splice(from,1);queue.splice(to,0,id);storeQueue();schedulePreload();}
        renderQueue();
      };
    }
    if(actions.childElementCount)row.append(actions);
    $('queueList').append(row);
  }
  $('showQueue').toggleAttribute('aria-current',view==='queue');
  $('showLocal').toggleAttribute('aria-current',view==='local');
  if(view==='queue')$('showQueue').setAttribute('aria-current','page');
  if(view==='local')$('showLocal').setAttribute('aria-current','page');
  renderLists();
}
function activate(id,autoplay=false,resume=null){
  const item=library.get(resolvePlayable(id)||id);
  if(!item||item.issue){if(item?.issue)announce(item.issue);return;}
  if(activeQueueId===id&&selected?.id===item.id&&autoplay){
    if(loading&&preferencesFor().preferStems&&!originalRequested){playWhenReady=true;return;}
    seek(0);if(!playing)play().catch(error);return;
  }
  if($('clarityDialog').open)$('clarityDialog').close();
  if($('motionDialog').open)$('motionDialog').close();
  clarityTrack=null;motionTrack=null;
  halt();generation++;preparation++;loading=false;offset=0;pendingSeek=null;stemModel='';savedSplit=undefined;onlineLabel='';originalRequested=false;playWhenReady=false;
  if(itemUrl?.startsWith('blob:'))URL.revokeObjectURL(itemUrl);
  original.removeAttribute('src');original.load();
  selected=item;
  activeQueueId=id;
  if(item.native)saveSetting('tide-last-native',item.id);
  stems=item.demo?getDemo():Array.isArray(item.custom)?item.custom:[];
  mode=item.demo||item.custom?'stems':'original';
  if(mode==='original'&&!item.ref){
    itemUrl=item.native?assetUrl(item):URL.createObjectURL(item.extension==='mflac'?item.file.slice(0,item.file.size,'audio/flac'):item.file);
    original.src=itemUrl;
  }else itemUrl=undefined;
  if(resume){
    originalRequested=mode==='original'&&resume.mode==='original'&&resume.originalRequested===true;
    seekToPosition(resume.position);
  }
  $('title').textContent=item.title;
  $('transportTitle').textContent=item.title;
  $('transportDetail').textContent=item.artist||(item.ref?'QQ 在线':'本地音乐');
  announce(item.ref?'播放 QQ 音源，或选择音质下载。':mode==='original'?'播放原曲，或使用 AI 分轨重新布置声场。':'拖动乐器标签布置声场。');
  renderMix();renderQueue();lyrics.trackChanged();persistPlayback();
  if(item.custom&&!stems.length&&item.files){void loadManualGroup(item,autoplay);return;}
  if(mode==='original'){void prepareCurrent({autoplay,restoreStems:resume?.mode==='stems'});return;}
  applySavedMix();
  if(autoplay)play().catch(error);
}
async function loadManualGroup(item,autoplay){
  const token=generation;
  announce('正在读取已保存的独立音轨…');
  try{
    const decoded=[];
    for(const [index,file] of item.files.entries()){
      const response=await fetch('/local-stems/'+encodeURIComponent(item.id)+'/'+encodeURIComponent(file.name));
      if(!response.ok)throw Error('找不到已保存的音轨 '+file.label);
      decoded.push(addTrack(file.label,await ctx.decodeAudioData(await response.arrayBuffer()),index));
      if(token!==generation)return;
    }
    stems=decoded;
    applyPendingSeek();
    applySavedMix();
    announce('已载入 '+stems.length+' 条已保存的独立音轨。');
    if(autoplay)await play();
  }catch(e){if(token===generation)error(e);}
}
async function retryEncrypted(item){
  if(item.recovering)return;
  item.recovering=true;
  announce('正在调用 QQ 音乐解密工具…');
  try{
    const row=await native.retry(item.id);
    if(!row)throw Error('无法读取原始音频文件。');
    const fresh={...row,...fileNameParts(row.name)};
    library.set(row.id,fresh);
    renderQueue();
    if(row.issue)throw Error(row.issue);
    activate(row.id,true);
  }catch(e){error(e);}
  finally{item.recovering=false;}
}
function resolvePlayable(id){
  const item=library.get(id);
  if(!item||item.issue)return null;
  if(!item.ref)return id;
  const normalize=value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const title=normalize(item.title),artist=normalize(item.artist);
  return [...library.values()].find(track=>!track.ref&&!track.issue&&normalize(track.title)===title&&
    artist&&normalize(track.artist)===artist)?.id||(online&&onlineItem(item)?id:null);
}
function isPlayable(id){
  const track=library.get(id);
  return Boolean(track&&!track.issue&&(!track.ref||(online&&onlineItem(track))||resolvePlayable(id)));
}
function playableQueue(){return queue.filter(isPlayable);}
function nextTrackId(direction=1,ended=true){
  const ids=playableQueue(),index=ids.indexOf(activeQueueId);
  if(!ids.length)return null;
  if(ended&&order.value==='repeat-one')return activeQueueId;
  if(order.value==='shuffle'){
    if(direction<0&&shuffleHistory.length)return shuffleHistory.at(-1);
    shuffleBag=shuffleBag.filter(id=>ids.includes(id)&&id!==activeQueueId);
    if(!shuffleBag.length)shuffleBag=ids.filter(id=>id!==activeQueueId);
    if(!shuffleBag.length)return ids[0];
    if(!shuffleBag.includes(shufflePick))shufflePick=shuffleBag[Math.floor(Math.random()*shuffleBag.length)];
    return shufflePick;
  }
  const next=index<0?(direction>0?0:ids.length-1):index+direction;
  if(next>=0&&next<ids.length)return ids[next];
  return order.value==='repeat-all'?ids[(next+ids.length)%ids.length]:null;
}
function step(direction,ended=false){
  const next=nextTrackId(direction,ended);
  if(!next)return;
  if(ended&&next===activeQueueId){seek(0);play().catch(error);return;}
  if(order.value==='shuffle'){
    if(direction<0&&shuffleHistory.length)shuffleHistory.pop();
    else{
      if(activeQueueId!==next)shuffleHistory.push(activeQueueId);
      shuffleBag=shuffleBag.filter(id=>id!==next);
      shufflePick=null;
    }
  }
  activate(next,true);
}
function finish(){
  halt();offset=duration();step(1,true);
}
original.onended=()=>{if(mode==='original')finish();};
original.onerror=()=>{
  if(mode!=='original'||!original.getAttribute('src'))return;
  playing=false;
  if(selected?.ref){onlineSources.delete(selected.id);original.removeAttribute('src');announce('在线音源中断，点播放重试，或选择另一档音质下载。');}
  else announce('无法播放此音频。请确认文件可访问，并尝试标准 WAV 或 FLAC。');
};
original.onloadedmetadata=()=>{
  if(mode!=='original'||!selected)return;
  selected.duration=duration();lyrics.trackChanged();
};

async function inspectBrowserFile(file){
  const extension=file.name.split('.').at(-1).toLowerCase();
  let issue='';
  if(extension==='mflac'){
    if(await file.slice(-8).text()==='musicex\0')issue='MusicEx 加密，需导入来源播放器提供的标准 FLAC 或 WAV。';
    else if(await file.slice(0,4).text()!=='fLaC')issue='无法读取此 MFLAC 封装。';
  }
  return {id:crypto.randomUUID(),name:file.name,file,extension,issue};
}
function addItems(items){
  if(!items.length)return;
  for(const item of items)library.set(item.id,{...item,...fileNameParts(item.name)});
  const wasDemo=selected?.demo;
  if(queue.length===1&&queue[0]==='demo')queue=[];
  for(const item of items)if(!queue.includes(item.id))queue.push(item.id);
  shuffleBag=[];shuffleHistory=[];
  storeQueue();setView('queue');
  const playable=items.find(item=>!item.issue);
  if(wasDemo&&playable)activate(playable.id);
  else if(!playable)announce(items[0].issue);
  else announce('已加入 '+items.length+' 首曲目。');
}
async function pick(fromQQ=false){
  if(!native){$('file').click();return;}
  $('pickFiles').disabled=true;
  announce(fromQQ?'选择 QQ 音乐文件。加密曲目会自动解密。':'选择要导入本地音乐库的文件。');
  try{addItems(await native.pick(fromQQ));}catch(e){error(e);}
  finally{$('pickFiles').disabled=false;}
}
$('pickFiles').onclick=()=>pick();
$('openQQ').onclick=()=>pick(true);
$('file').onchange=async()=>{
  const files=Array.from($('file').files);
  $('file').value='';
  try{addItems(await Promise.all(files.map(inspectBrowserFile)));}catch(e){error(e);}
};
document.addEventListener('dragover',event=>{
  if(event.dataTransfer?.types.includes('Files'))event.preventDefault();
});
document.addEventListener('drop',async event=>{
  const files=Array.from(event.dataTransfer?.files||[]);
  if(!files.length)return;
  event.preventDefault();
  announce('正在导入文件。加密曲目会自动解密。');
  try{addItems(native?await native.drop(files):await Promise.all(files.map(inspectBrowserFile)));}
  catch(e){error(e);}
});
function restore(){
  const initialGeneration=generation;
  const profile=native?Promise.all([native.list(),native.groups(),native.playlists()]):Promise.resolve([[],[],null]);
  profile.then(([files,groups,savedPlaylists])=>{
    const items=[...files,...groups];
    for(const item of items)library.set(item.id,{...item,...fileNameParts(item.name)});
    if(Array.isArray(savedPlaylists?.lists)&&Array.isArray(savedPlaylists.references)){
      lists=savedPlaylists.lists;
      for(const [id,item] of savedPlaylists.references){qqReferences.set(id,item);library.set(id,item);}
    }else if(lists.length)storeLists();
    const saved=loadSetting('tide-queue',null);
    if(generation===initialGeneration&&queue.length===1&&queue[0]==='demo'){
      const restored=Array.isArray(saved)?saved.filter(id=>library.has(id)):[];
      if(Array.isArray(saved))queue=restored;
      if(savedPlayback.queueSource==='local'||lists.some(list=>list.id===savedPlayback.queueSource))queueSource=savedPlayback.queueSource;
      if(view!=='queue'&&view!=='local'&&!lists.some(list=>list.id===view))view='queue';
      const last=savedPlayback.id||loadSetting('tide-last-native',null);
      if(last&&isPlayable(last))activate(last,false,last===savedPlayback.id?savedPlayback:null);
      else if(!queue.includes('demo')&&queue.some(isPlayable))activate(queue.find(isPlayable));
    }
    renderQueue();
    restoredPlayback=true;
  }).catch(error);
}


$('original').onclick=()=>{
  originalRequested=true;
  const requested=playWhenReady;
  playWhenReady=false;
  switchMode('original');
  if(requested&&!playing)void play().catch(error);
  renderMix();
  persistPlayback();
};
$('showStems').onclick=()=>{originalRequested=false;switchMode('stems');};
const splitRoute=item=>item.native?'/local-split/'+encodeURIComponent(item.id):'/split';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function readJob(id){
  const response=await fetch('/job/'+encodeURIComponent(id));
  const state=await response.json();
  if(!response.ok||state.state==='error')throw Error(state.message||state.error||'分轨失败。');
  return state;
}
async function lookupSplit(item,model){
  const response=await fetch(splitRoute(item)+'?'+new URLSearchParams({lookup:'1',model}),{method:'POST',body:item.file});
  const result=await response.json();
  if(!response.ok||!result.found)return null;
  return {id:result.id,model,state:await readJob(result.id)};
}
function performSplit(item,model,progress){
  const key=item.id+'/'+model;
  if(runningSplits.has(key))return runningSplits.get(key);
  const work=(async()=>{
    const ext='.'+(item.extension==='mflac'?'flac':item.extension);
    const params=new URLSearchParams({ext,model});
    let job;
    for(let tries=0;tries<240;tries++){
      const response=await fetch(splitRoute(item)+'?'+params,{method:'POST',body:item.file});
      const result=await response.json();
      if(response.ok){job=result;break;}
      if(response.status!==409||result.code!=='busy')throw Error(result.error||'无法提交分轨。');
      progress('等待前一首分轨完成…');
      await delay(1100);
    }
    if(!job)throw Error('分轨队列等待超时，请稍后重试。');
    for(;;){
      const state=await readJob(job.id);
      if(state.state==='done')return {id:job.id,model,state};
      const device=state.device==='cuda'?'GPU':state.device==='cpu'?'CPU':'本机';
      progress(device+' 分轨 · '+(Number.isFinite(state.progress)?state.progress+'%':'准备中'));
      await delay(850);
    }
  })().finally(()=>runningSplits.delete(key));
  runningSplits.set(key,work);
  return work;
}
function availableSource(item){
  const saved=onlineSources.get(item.id);
  if(saved?.until>Date.now())return saved.work;
  const source=onlineItem(item);
  if(!online||!source)return Promise.reject(Error('这首歌没有可用的 QQ 音乐编号。'));
  const work=online.prepare(source).then(result=>{
    if(result.error)throw Error(result.error);
    return result;
  }).catch(e=>{onlineSources.delete(item.id);throw e;});
  onlineSources.set(item.id,{work,until:Date.now()+240000});
  return work;
}
function downloadForSplit(item,progress){
  if(runningDownloads.has(item.id))return runningDownloads.get(item.id);
  const work=(async()=>{
    progress('正在查找最高可用音质…');
    const choice=await availableSource(item);
    const task=await online.download(onlineItem(item),choice.quality);
    if(task.error)throw Error(task.error);
    for(;;){
      const status=await online.status(task.id);
      if(status.error)throw Error(status.error);
      if(status.state==='done'){
        const row=status.track,local={...row,...fileNameParts(row.name)};
        library.set(local.id,local);
        return local;
      }
      progress('正在保存 '+choice.label+(status.total>0?' · '+Math.min(99,Math.round(100*status.loaded/status.total))+'%':'…'));
      await delay(450);
    }
  })().finally(()=>runningDownloads.delete(item.id));
  runningDownloads.set(item.id,work);
  return work;
}
async function decodeSplit(result){
  const order=Object.keys(names);
  const files=result.state.files.toSorted((a,b)=>order.indexOf(a.replace('.wav',''))-order.indexOf(b.replace('.wav','')));
  return Promise.all(files.map(async (filename,index)=>{
    const response=await fetch('/stem/'+encodeURIComponent(result.id)+'/'+encodeURIComponent(filename));
    if(!response.ok)throw Error('无法读取 '+filename);
    return addTrack(filename.replace('.wav',''),await ctx.decodeAudioData(await response.arrayBuffer()),index);
  }));
}
function schedulePreload(){
  const status=$('preloadStatus');
  if(!playing||loading||!status)return;
  const target=nextTrackId();
  if(!target||target===activeQueueId){
    status.textContent='';preloading=null;preloaded=null;return;
  }
  const settings=preferencesFor(target),key=target+'/'+settings.model;
  if(!settings.autoDownload&&!settings.autoSplit){
    status.textContent='';preloading=null;preloaded=null;return;
  }
  if(preloaded?.key===key){
    status.textContent='下一首已准备 · '+preloaded.title;
    return;
  }
  if(preloading?.key===key)return;
  preloaded=null;
  const job={key};preloading=job;
  const item=library.get(resolvePlayable(target)||target);
  if(!item||item.issue||item.custom||item.demo){preloading=null;return;}
  const valid=()=>preloading===job;
  const report=text=>{if(valid())status.textContent='下一首 · '+item.title+' · '+text;};
  report('正在预载');
  void (async()=>{
    try{
      let local=item;
      if(item.ref){
        if(!settings.autoDownload){report('自动下载已关闭');return;}
        local=await downloadForSplit(item,report);
      }
      if(!valid())return;
      let result=await lookupSplit(local,settings.model).catch(()=>null);
      if(!valid())return;
      if(!result&&settings.autoSplit)result=await performSplit(local,settings.model,report);
      if(!valid())return;
      const bytes=result?.state.bytes;
      const predecode=settings.preferStems&&bytes>0&&bytes*(1+ctx.sampleRate/44100)<800_000_000;
      const decoded=predecode?await decodeSplit(result):null;
      if(!valid())return;
      preloaded={key,title:item.title,local,result,decoded};
      status.textContent='下一首已准备 · '+item.title+(result?' · '+result.state.files.length+' 轨':'');
    }catch(e){
      if(valid())report('暂无法预载，播放时会重试');
    }finally{
      if(valid())preloading=null;
    }
  })();
}
async function prepareCurrent({autoplay=false,force=false,restoreStems=false}={}){
  const item=selected;
  if(!item||item.demo||item.custom||item.issue){
    if(autoplay)await play().catch(error);
    return;
  }
  const settings=preferencesFor(),model=settings.model;
  if(stems.length&&stemModel===model){
    if((force||settings.preferStems||restoreStems)&&!originalRequested)switchMode('stems');
    if(autoplay&&!playing)await play().catch(error);
    schedulePreload();
    return;
  }
  const marker=++preparation,trackGeneration=generation;
  activePreparation=marker;
  const valid=()=>marker===preparation&&trackGeneration===generation;
  const progress=message=>{if(valid())announce(message);};
  let fallback=false,local=item;
  const ready=preloaded?.key===activeQueueId+'/'+model?preloaded:null;
  if(ready)preloaded=null;
  if(autoplay)playWhenReady=true;
  const playFallback=()=>{
    if(!playWhenReady||fallback||!valid())return;
    fallback=true;
    playWhenReady=false;
    void play().catch(e=>{if(valid())error(e);});
  };
  loading=true;renderMix();
  try{
    if(ready?.local)local=ready.local;
    else if(item.ref){
      if(!settings.preferStems||originalRequested||!settings.autoSplit)playFallback();
      if(!(force||settings.autoDownload)){playFallback();progress('在线播放，自动下载已关闭。');return;}
      local=await downloadForSplit(item,progress);
      if(!valid())return;
      renderQueue();
    }
    progress('正在查找已保存的分轨…');
    let result=ready?.result||await lookupSplit(local,model).catch(()=>null);
    if(!valid())return;
    if(!result){
      if(!settings.preferStems||originalRequested)playFallback();
      if(!(force||settings.autoSplit)){playFallback();progress('自动分轨已关闭。');return;}
      result=await performSplit(local,model,progress);
      if(!valid())return;
    }
    savedSplit=result;
    if(!force&&!restoreStems&&!preferencesFor().preferStems){
      playFallback();
      progress('分轨已保存，点「打开已保存分轨」可切换。');
      return;
    }
    progress('正在载入分轨…');
    const decoded=ready?.decoded||await decodeSplit(result);
    if(!valid())return;
    const resume=playing||playWhenReady,at=current();
    if(originalRequested&&!force){
      stems=decoded;stemModel=model;
      applySavedMix();
      progress('分轨已保存，点「声场」可切换。');
      return;
    }
    halt();playWhenReady=false;stems=decoded;stemModel=model;mode='stems';seekToPosition(at);
    if(item.ref&&local.native){itemUrl=assetUrl(local);original.src=itemUrl;}
    applySavedMix();
    persistPlayback();
    progress((result.state.cached?'已复用':'已保存')+' '+stems.length+' 轨分轨');
    if(resume)await play().catch(error);
  }catch(e){
    playFallback();
    if(valid())error(e);
  }finally{
    if(activePreparation===marker&&valid()){
      loading=false;activePreparation=undefined;renderMix();schedulePreload();
    }
  }
}
$('split').onclick=()=>{originalRequested=false;void prepareCurrent({force:true});};
$('preferences').onclick=()=>{renderPreferences();$('preferencesDialog').showModal();};
for(const id of ['autoDownload','autoSplit','preferStems']){
  $(id).onchange=()=>{
    preferences[id]=$(id).checked;storedPreferences();renderPreferences();
    if(preferences[id])void prepareCurrent();
    else if(id==='preferStems'&&mode==='stems')switchMode('original');
  };
}
$('quality').onchange=()=>{
  preferences.model=$('quality').value;storedPreferences();renderPreferences();
  if(!songSettings.get(activeQueueId)?.model)void prepareCurrent();
};
$('songModel').onchange=()=>{
  const value=$('songModel').value;
  changeOverride('model',value==='inherit'?null:value);
  renderPreferences();void prepareCurrent();
};
$('lockPreset').onchange=()=>{
  const next={...songSettings.get(activeQueueId)};
  if($('lockPreset').checked){
    const mix=new Map(globalMix);
    for(const {key,x,y,level,mute,solo,clarity,motion} of stems)mix.set(key,{x,y,level,mute,solo,clarity,motion:motionSettings(motion)});
    next.preset=preferences.preset;
    next.mix=[...mix];
    writeSongSettings(next);
    renderPreferences();
    return;
  }
  delete next.preset;
  delete next.mix;
  writeSongSettings(next);
  const prefix=JSON.stringify([activeQueueId]).slice(0,-1)+',';
  let changed=false;
  for(const key of legacyClarity.keys()){
    if(typeof key==='string'&&key.startsWith(prefix))changed=legacyClarity.delete(key)||changed;
  }
  if(changed)saveSetting(legacyClarityKey,[...legacyClarity]);
  applySavedMix();
};
$('spatialMode').onchange=()=>{
  preferences.spatialMode=$('spatialMode').value;storedPreferences();
  if(mode==='stems'&&playing)seek(current());
};
$('play').onclick=()=>{
  if(playing){playWhenReady=false;halt();persistPlayback();return;}
  if(loading&&preferencesFor().preferStems&&!originalRequested){
    playWhenReady=!playWhenReady;
    return;
  }
  play().catch(error);
};
$('prev').onclick=()=>step(-1);
$('next').onclick=()=>step(1);
volume.oninput=()=>{
  master.gain.setTargetAtTime(Number(volume.value),ctx.currentTime,.02);
  persistPlayback();
};
$('seek').oninput=e=>seek(e.target.value);
const format=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
function clock(now){
  if(now-lastTick>=40){
    lastTick=now;
    const length=duration();
    if(mode==='stems'&&playing&&current()>=length)finish();
    if(playing&&now-lastPlaybackSave>=2000)persistPlayback();
    $('seek').max=length||1;
    $('seek').value=clamp(current(),0,length);
    $('time').textContent=format(Math.max(0,current()));
    $('totalTime').textContent=format(length);
    const playIcon=playing?'pause':playWhenReady?'circle-notch':'play';
    const playButton=$('play');
    if(playButton.dataset.icon!==playIcon){
      playButton.dataset.icon=playIcon;
      playButton.querySelector('.ph').className='ph ph-'+playIcon;
      playButton.setAttribute('aria-label',playing?'暂停':playWhenReady?'取消自动播放':'播放');
    }
    if(playing&&mode==='stems'&&stems.some(track=>track.motion.path!=='off')){
      for(const track of stems)if(track.motion.path!=='off')positionPoint(track);
      updateMix();
    }
    lyrics.tick();
    playerUI.sendCue({...lyrics.desktopCue(),playing,title:selected?.title||''});
  }
}
$('importStems').onclick=async()=>{
  if(!native){$('stemFiles').click();return;}
  try{
    const item=await native.pickStems();
    if(item){addItems([item]);activate(item.id);}
  }catch(e){error(e);}
};
$('stemFiles').onchange=async()=>{
  const files=Array.from($('stemFiles').files);$('stemFiles').value='';
  if(!files.length)return;
  if(files.length>24){announce('一次最多导入 24 条独立音轨。');return;}
  const request=generation;
  announce('正在读取 '+files.length+' 条独立音轨…');
  try{
    const decoded=[];
    for(const [index,input] of files.entries()){
      if(request!==generation)return;
      decoded.push(addTrack(input.name.replace(/\.[^.]+$/,''),await ctx.decodeAudioData(await input.arrayBuffer()),index));
    }
    if(request!==generation)return;
    const id=crypto.randomUUID();
    library.set(id,{id,name:'自定义分轨',title:'自定义分轨',artist:'本地多轨',custom:decoded});
    queue.push(id);storeQueue();setView('queue');activate(id);
  }catch(e){if(request===generation)error(e);}
};
function demo(key,index){
  const rate=24000, length=24, buffer=ctx.createBuffer(1,rate*length,rate);
  const signal=buffer.getChannelData(0);
  const chords=[[48,55,59,62],[45,52,55,60],[41,48,52,55],[43,50,53,59]];
  const step=[.75,.375,.75,.375,.75,3][index];
  for(let beat=0;beat<length/step;beat++){
    const chord=chords[Math.floor((beat*step)/3)%4], midi=chord[(beat+index)%4]+[24,0,-12,12,12,12][index];
    const h=440*2**((midi-69)/12);
    for(let j=0;j<Math.min(rate*step,signal.length-Math.round(beat*step*rate));j++){
      const t=j/rate, envelope=Math.min(1,t*75,(step-t)*95)*Math.exp(-t*[3,16,4,6,4,.5][index]);
      const phase=2*Math.PI*h*t;
      const wave=index===1?(beat%4===0?Math.sin(2*Math.PI*(48*t+3*(1-Math.exp(-40*t)))):.5*(Math.random()*2-1)):Math.sin(phase)+.22*Math.sin(2*phase)+.11*Math.sin(3*phase);
      signal[Math.round(beat*step*rate)+j]+=wave*envelope*[.10,.19,.15,.1,.16,.07][index];
    }
  }
  return addTrack(key,buffer,index);
}

let demoCache;
function getDemo(){
  if(!demoCache)demoCache=demoKeys.map(demo);
  return demoCache;
}
stems=getDemo();
measureStage();
applySavedMix();renderQueue();restore();
setInterval(()=>clock(performance.now()),40);

$('shareQQ').onclick=()=>{$('qqStatus').textContent='';$('qqDialog').showModal();};
$('closeQQ').onclick=()=>$('qqDialog').close();
$('qqForm').onsubmit=async event=>{
  event.preventDefault();
  const link=$('qqUrl').value.trim();
  if(!link)return;
  $('readQQ').disabled=true;
  $('qqStatus').textContent='正在读取公开歌单…';
  try{
    const response=await fetch('/qq-playlist?url='+encodeURIComponent(link));
    const data=await response.json();
    if(!response.ok)throw Error(data.error);
    finishQqImport(data);
  }catch(e){$('qqStatus').textContent=e.message;}
  finally{$('readQQ').disabled=false;}
};


function addQqList(data){
  const id='qq-list-'+data.id;
  const ids=data.tracks.map(track=>{
    const key='qq-'+track.id;
    const reference={...track,id:key,name:[track.artist,track.title].filter(Boolean).join(' - '),ref:true};
    qqReferences.set(key,reference);library.set(key,reference);
    return key;
  });
  const existing=lists.find(list=>list.id===id);
  const merged=data.partial&&existing?[...new Set([...ids,...existing.ids])]:ids;
  const partial=Boolean(data.partial)&&(!Number.isSafeInteger(data.total)||merged.length<data.total);
  const fields={name:data.title,ids:merged,total:data.total,partial};
  if(existing)Object.assign(existing,fields);
  else lists.push({id,...fields});
  return {id,count:merged.length};
}
function finishQqImport(data){
  const {id,count}=addQqList(data);
  storeLists();
  if($('accountDialog').open)$('accountDialog').close();
  if($('qqDialog').open)$('qqDialog').close();
  setView(id);
  announce('已导入歌单，共 '+count+' 首。匹配本地文件的歌曲可播放。');
}

const account=window.tideQq;
$('accountQQ').disabled=!account;
let qqSearch,qqBusy=false;
function showAccount(connected){
  $('accountForm').hidden=connected;$('qqSearchForm').hidden=!connected;
  $('accountStatus').textContent=connected?'使用 QQ 音乐授权码搜索歌曲和歌单。':'在 QQ 音乐领取授权码，并保存在这台电脑。';
}
$('accountQQ').onclick=async()=>{
  if(!account)return;
  try{
    const status=await account.status();
    if(status.error)throw Error(status.error);
    showAccount(status.connected);$('accountDialog').showModal();
  }catch(e){error(e);}
};
$('closeAccount').onclick=()=>$('accountDialog').close();
$('getAccountKey').onclick=()=>account.issuer();
$('accountForm').onsubmit=async event=>{
  event.preventDefault();
  try{
    const result=await account.save($('accountKey').value.trim());
    if(result.error)throw Error(result.error);
    $('accountKey').value='';showAccount(result.connected);
  }catch(e){$('accountStatus').textContent=e.message;}
};
$('clearAccount').onclick=async()=>{
  if(qqBusy)return;
  try{
    const result=await account.clear();
    if(result.error)throw Error(result.error);
    $('qqResults').replaceChildren();$('qqNext').hidden=true;qqSearch=null;
    showAccount(false);
  }catch(e){$('accountStatus').textContent=e.message;}
};
async function useGatewayPlaylist(playlist){
  if(qqBusy)return;
  qqBusy=true;
  $('accountStatus').textContent='正在读取歌单…';
  try{
    const data=await account.playlist(playlist.id,0);
    if(data.error)throw Error(data.error);
    const tracks=[...data.tracks];
    let more=data.hasMore;
    for(let page=1;more&&page<15&&$('accountDialog').open;page++){
      const section=await account.playlist(playlist.id,page);
      if(section.error)throw Error(section.error);
      tracks.push(...section.tracks);more=section.hasMore;
    }
    if($('accountDialog').open)finishQqImport({...data,tracks});
  }catch(e){$('accountStatus').textContent=e.message;}
  finally{qqBusy=false;}
}
async function showGatewayResults(search){
  if(qqBusy||!account)return;
  qqBusy=true;
  $('qqGo').disabled=true;$('qqNext').disabled=true;
  $('accountStatus').textContent='正在搜索…';
  try{
    const result=await account.search(search.query,search.kind,search.page);
    if(result.error)throw Error(result.error);
    if(search.page===0)$('qqResults').replaceChildren();
    const items=search.kind==='song'?result.tracks:result.playlists;
    for(const item of items){
      const button=document.createElement('button');
      button.type='button';
      button.textContent=[item.title,item.artist||item.creator].filter(Boolean).join(' · ');
      button.onclick=async()=>{
        if(search.kind==='playlist'){await useGatewayPlaylist(item);return;}
        const id='qq-'+item.id;
        library.set(id,{...item,id,name:item.title,ref:true});
        const local=resolvePlayable(id);
        if(local){
          if(!queue.includes(local)){queue.push(local);storeQueue();}
          $('accountDialog').close();activate(local,true);
        }else $('accountStatus').textContent='尚无本地音频。可从 QQ 音乐下载目录导入。';
      };
      $('qqResults').append(button);
    }
    $('accountStatus').textContent=items.length?'选择歌单导入，或选择已有本地音频的歌曲。':'没有更多匹配。';
    $('qqNext').hidden=!result.hasMore;qqSearch=search;
  }catch(e){$('accountStatus').textContent=e.message;}
  finally{qqBusy=false;$('qqGo').disabled=false;$('qqNext').disabled=false;}
}
$('qqSearchForm').onsubmit=event=>{
  event.preventDefault();
  const query=$('qqSearch').value.trim();
  if(query)showGatewayResults({query,kind:$('qqKind').value,page:0});
};
$('qqNext').onclick=()=>{if(qqSearch)showGatewayResults({...qqSearch,page:qqSearch.page+1});};

const personal=window.tidePersonal;
let accountPlaylists=[],personalBusy=false;
const personalStatus=message=>{$('personalStatus').textContent=message;};
$('personalQQ').disabled=!personal;
$('personalQQ').onclick=()=>{$('personalDialog').showModal();};
$('closePersonal').onclick=()=>$('personalDialog').close();
$('loginPersonal').onclick=async()=>{
  try{
    const result=await personal.open();
    if(result.error)throw Error(result.error);
    personalStatus('请在 QQ 音乐窗口完成登录，回来后点「读取我的歌单」。');
  }catch(e){personalStatus(e.message);}
};
$('readPersonal').onclick=async()=>{
  if(personalBusy)return;
  personalBusy=true;
  $('readPersonal').disabled=true;
  personalStatus('正在读取已登录的 QQ 音乐账号…');
  try{
    const result=await personal.list();
    if(result.error)throw Error(result.error);
    const labels={created:'自建',favorite:'收藏',liked:'我喜欢'};
    accountPlaylists=result.playlists;
    $('personalResults').replaceChildren();
    for(const row of accountPlaylists){
      const button=document.createElement('button');
      button.textContent=[row.title,labels[row.source],row.total!=null?row.total+' 首':''].filter(Boolean).join(' · ');
      button.onclick=()=>importPersonalLists([row]);
      $('personalResults').append(button);
    }
    $('importPersonal').hidden=!accountPlaylists.length;
    const warnings=result.partial?' '+(result.warnings?.join(' ')||'部分分类暂未返回。'):'';
    personalStatus('读取到 '+accountPlaylists.length+' 个歌单。'+warnings);
  }catch(e){personalStatus(e.message);}
  finally{personalBusy=false;$('readPersonal').disabled=false;}
};
async function importPersonalLists(chosen){
  if(personalBusy||!chosen.length)return;
  personalBusy=true;$('importPersonal').disabled=true;$('readPersonal').disabled=true;
  const failed=[];
  let imported=0,recent;
  try{
    for(const [index,row] of chosen.entries()){
      if(!$('personalDialog').open)break;
      personalStatus('正在读取 '+(index+1)+' / '+chosen.length+'：'+row.title);
      try{
        const data=await personal.tracks(row.id);
        if(data.error)throw Error(data.error);
        if(data.partial&&!data.tracks.length){failed.push(row.title);continue;}
        recent=addQqList({...data,id:row.source==='liked'?'personal-liked':data.id}).id;
        imported++;
        if(data.partial)failed.push(row.title+'（部分）');
      }catch {failed.push(row.title);}
    }
    if(imported)storeLists();
    if(recent)setView(recent);
    if(failed.length)personalStatus('已导入 '+imported+' 个歌单。未读完整：'+failed.join('、')+'。');
    else if(imported){
      $('personalDialog').close();
      announce('已导入 '+imported+' 个 QQ 音乐歌单。');
    }
  }finally{personalBusy=false;$('importPersonal').disabled=false;$('readPersonal').disabled=false;}
}
$('importPersonal').onclick=()=>importPersonalLists(accountPlaylists);
function onlineItem(item){
  const mid=item?.ref&&item.id.startsWith('qq-')?item.id.slice(3):'';
  if(!/^[a-z0-9]{8,32}$/i.test(mid))return null;
  return {mid,mediaMid:item.mediaMid,sizes:item.sizes,title:item.title,artist:item.artist,duration:item.duration};
}

async function startOnline(item,attempt){
  const token=generation;
  const valid=()=>token===generation&&attempt===playToken&&mode==='original';
  const source=onlineItem(item);
  if(!source){announce('这首歌缺少 QQ 音乐编号。');return;}
  announce('正在连接 QQ 音乐音源…');
  try{
    await ctx.resume();
    const result=await availableSource(item);
    if(!valid())return;
    if(result.error)throw Error(result.error);
    original.src=result.path;
    onlineLabel='QQ 在线 · '+result.label;
    $('transportDetail').textContent=result.label+' · QQ 在线';
    renderMix();
    await original.play();
    if(!valid())return;
    playing=!original.paused;
    schedulePreload();
    if(!loading)announce('在线播放 · '+result.label);
  }catch(e){
    if(valid()){
      original.removeAttribute('src');
      announce((e.message||'QQ 音乐暂时未返回可用音源。')+' 可点击「下载音质」查看可用版本。');
    }
  }
}

let downloadItem, downloadRequest=0, downloading=false;
async function showDownloads(item){
  const source=onlineItem(item);
  if(!online||!source)return;
  if(downloading){announce('有一首 QQ 音乐正在下载。');return;}
  const request=++downloadRequest;
  downloadItem=source;
  $('downloadTitle').textContent='下载 · '+source.title;
  $('downloadQuality').replaceChildren();
  $('downloadStart').disabled=true;
  $('downloadProgress').hidden=true;
  $('downloadStatus').textContent='正在检查 QQ 音乐实际可用的音质…';
  if(!$('downloadDialog').open)$('downloadDialog').showModal();
  try{
    const result=await online.options(source);
    if(request!==downloadRequest||!$('downloadDialog').open)return;
    if(result.error)throw Error(result.error);
    for(const quality of result.choices){
      const size=quality.size?' · '+(quality.size/1e6).toFixed(1)+' MB':'';
      $('downloadQuality').add(new Option(quality.label+size,quality.quality));
    }
    $('downloadStatus').textContent='保存到本地音乐库，之后可离线播放和分轨。';
    $('downloadStart').disabled=!result.choices.length;
  }catch(e){if(request===downloadRequest)$('downloadStatus').textContent=e.message;}
}
$('qqDownload').onclick=()=>void showDownloads(selected);
$('downloadClose').onclick=()=>$('downloadDialog').close();
$('downloadOfficial').onclick=async()=>{
  if(!downloadItem)return;
  try{const result=await window.tidePersonal.openSong(downloadItem.mid);if(result.error)throw Error(result.error);}
  catch(e){$('downloadStatus').textContent=e.message;}
};
$('downloadForm').onsubmit=async event=>{
  event.preventDefault();
  const quality=$('downloadQuality').value;
  if(!downloadItem||!quality||downloading)return;
  downloading=true;
  $('downloadStart').disabled=true;
  $('downloadQuality').disabled=true;
  const progress=$('downloadProgress');
  progress.hidden=false;progress.removeAttribute('value');
  $('downloadStatus').textContent='正在连接下载源…';
  try{
    const result=await online.download(downloadItem,quality);
    if(result.error)throw Error(result.error);
    for(;;){
      const status=await online.status(result.id);
      if(status.error)throw Error(status.error);
      if(status.state==='done'){
        const row=status.track;
        library.set(row.id,{...row,...fileNameParts(row.name)});
        renderQueue();
        progress.value=100;
        $('downloadStatus').textContent='下载完成，已加入本地音乐。';
        announce('已保存「'+downloadItem.title+'」，下次优先使用本地音频。');
        break;
      }
      if(status.total>0){
        progress.value=Math.min(99,Math.round(status.loaded/status.total*100));
        $('downloadStatus').textContent='正在下载 '+progress.value+'%';
      }else if(status.loaded>0)$('downloadStatus').textContent='已下载 '+(status.loaded/1e6).toFixed(1)+' MB';
      await new Promise(resolve=>setTimeout(resolve,400));
    }
  }catch(e){$('downloadStatus').textContent=e.message;}
  finally{downloading=false;$('downloadQuality').disabled=false;$('downloadStart').disabled=false;}
};

