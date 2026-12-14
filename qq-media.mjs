import {randomUUID} from 'node:crypto';
import {createWriteStream} from 'node:fs';
import {mkdir,rename,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const audioTypes={flac:'audio/flac',mp3:'audio/mpeg',m4a:'audio/mp4',ogg:'audio/ogg',wav:'audio/wav',ape:'audio/x-ape'};
const exactHosts=new Set(['aqqmusic.tc.qq.com','streamoc.music.tc.qq.com','stream.qqmusic.qq.com']);
const usableQuality=/^[a-z0-9-]{1,20}$/i;
const validMid=/^[a-z0-9]{8,32}$/i;
const cleanName=value=>String(value||'').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').replace(/[. ]+$/,'').slice(0,75);
const ttl=8*60*1000;
const problem=message=>({error:message});

function cdnUrl(value,base){
  try{
    const url=new URL(value,base);
    if(url.protocol==='http:')url.protocol='https:';
    if(url.protocol!=='https:'||url.port||url.username||url.password)return null;
    return exactHosts.has(url.hostname)||url.hostname.endsWith('.stream.qqmusic.qq.com')?url:null;
  }catch{return null;}
}

function signature(format,bytes){
  const chunk=Buffer.from(bytes);
  const head=chunk.subarray(0,4).toString('ascii');
  if(format==='flac')return head==='fLaC'||head.startsWith('ID3');
  if(format==='m4a')return chunk.subarray(4,8).toString('ascii')==='ftyp';
  if(format==='mp3')return head.startsWith('ID3')||(chunk[0]===255&&(chunk[1]&224)===224);
  if(format==='ogg')return head==='OggS';
  if(format==='ape')return head==='MAC ';
  return format==='wav'&&head==='RIFF';
}

export function createQqMedia({resolve,send=fetch,musicDir,registerDownload}){
  const streams=new Map(), jobs=new Map(), catalog=new Map(), pending=new Map();
  async function transfer(source,range,signal){
    let url=cdnUrl(source.url);
    for(let tries=0;tries<4&&url;tries++){
      const headers={Referer:'https://y.qq.com/'};
      if(range)headers.Range=range;
      const result=await send(url,{headers,signal,redirect:'manual',credentials:'omit'});
      if(![301,302,303,307,308].includes(result.status))return result;
      await result.body?.cancel();
      url=cdnUrl(result.headers.get('location'),url);
    }
    throw Error('QQ 音乐的音源地址无法使用。');
  }
  async function verified(source){
    if(source.kind!=='full'||!Object.hasOwn(audioTypes,source.format)||!cdnUrl(source.url))return null;
    try{
      const result=await transfer(source,'bytes=0-31',AbortSignal.timeout(7500));
      if(!result.ok||!result.body){await result.body?.cancel();return null;}
      const total=Number(result.headers.get('content-range')?.split('/').at(-1)||
        (result.status===200?result.headers.get('content-length'):0));
      const reader=result.body.getReader();
      let bytes;
      try{bytes=(await reader.read()).value;}finally{void reader.cancel().catch(()=>{});}
      if(!bytes||!signature(source.format,bytes))return null;
      if(source.size>0&&total>0&&total<source.size*.9)return null;
      return {...source,size:total||source.size||0};
    }catch{return null;}
  }
  function itemOf(item){
    if(!validMid.test(item?.mid||''))throw Error('QQ 音乐曲目编号无效。');
    return {
      mid:item.mid,mediaMid:validMid.test(item.mediaMid||'')?item.mediaMid:undefined,
      title:cleanName(item.title)||item.mid,artist:cleanName(item.artist),
      duration:Number(item.duration)||0,sizes:item.sizes&&typeof item.sizes==='object'?item.sizes:undefined,
    };
  }
  async function candidates(item){
    const current=catalog.get(item.mid);
    if(current?.expires>Date.now())return current.sources;
    if(pending.has(item.mid))return pending.get(item.mid);
    const request=resolve(item).then(result=>{
      if(!result.sources?.length)throw Error(result.error||'QQ 音乐暂未返回可用的完整音源。');
      catalog.set(item.mid,{sources:result.sources,expires:Date.now()+ttl});
      return result.sources;
    }).finally(()=>pending.delete(item.mid));
    pending.set(item.mid,request);
    return request;
  }
  async function choose(item,quality){
    const candidatesList=await candidates(item);
    const offered=quality?candidatesList.filter(source=>source.quality===quality):candidatesList;
    for(const source of offered){
      const ready=await verified(source);
      if(ready)return ready;
    }
    throw Error(quality?'该音质当前没有可用的完整音源。':'QQ 音乐没有返回可播放的完整音源。');
  }
  function prune(){
    const now=Date.now();
    for(const [key,entry] of streams)if(entry.expires<now)streams.delete(key);
    for(const [key,entry] of catalog)if(entry.expires<now)catalog.delete(key);
    for(const [key,entry] of jobs)if(entry.state!=='running'&&entry.finished+ttl<now)jobs.delete(key);
  }
  async function prepare(value,quality){
    prune();
    try{
      const item=itemOf(value);
      const source=await choose(item,quality);
      const token=randomUUID();
      streams.set(token,{item,source,expires:Date.now()+ttl});
      return {path:'/qq-audio/'+token,quality:source.quality,label:source.label};
    }catch(error){return problem(error.message);}
  }
  async function options(value){
    prune();
    try{
      const item=itemOf(value);
      const sources=await candidates(item);
      const checked=await Promise.all(sources.map(verified));
      const choices=checked.filter(Boolean).map(({quality,label,size,format})=>({quality,label,size,format}));
      return choices.length?{choices}:problem('这首歌当前没有可直接下载的完整音源。');
    }catch(error){return problem(error.message);}
  }
  async function play(request,token){
    const entry=streams.get(token);
    if(!entry)return new Response(null,{status:404});
    try{
      if(entry.expires<Date.now()){
        entry.source=await choose(entry.item,entry.source.quality);
        entry.expires=Date.now()+ttl;
      }
      const range=request.headers.get('range');
      if(range&&!/^bytes=\d*-\d*$/.test(range))return new Response(null,{status:416});
      const optionsSignal=AbortSignal.any([request.signal,AbortSignal.timeout(360000)]);
      const remote=await transfer(entry.source,range||undefined,optionsSignal);
      if(!remote.ok){await remote.body?.cancel();return new Response(null,{status:remote.status});}
      const headers={'Content-Type':audioTypes[entry.source.format]};
      for(const name of ['Content-Length','Accept-Ranges','Content-Range']){
        const value=remote.headers.get(name);
        if(value)headers[name]=value;
      }
      if(request.method==='HEAD'){
        await remote.body?.cancel();
        return new Response(null,{status:remote.status,headers});
      }
      return new Response(remote.body,{status:remote.status,headers});
    }catch{return new Response(null,{status:502});}
  }
  async function downloadToDisk(job,item,quality){
    let temporary;
    try{
      const source=await choose(item,quality);
      const destination=path.join(musicDir,'QQ 音乐',quality,item.mid);
      await mkdir(destination,{recursive:true});
      const filename=path.join(destination,[item.artist,item.title].filter(Boolean).join(' - ')+'.'+source.format);
      const existing=await stat(filename).catch(()=>null);
      if(!existing?.size){
        const response=await transfer(source,undefined,AbortSignal.timeout(360000));
        if(response.status!==200||!response.body)throw Error('QQ 音乐没有返回完整下载文件。');
        const length=Number(response.headers.get('content-length'))||0;
        job.total=length||source.size||0;
        temporary=filename+'.part-'+randomUUID();
        const count=new Transform({transform(chunk,_encoding,done){job.loaded+=chunk.length;done(null,chunk);}});
        await pipeline(Readable.fromWeb(response.body),count,createWriteStream(temporary,{flags:'wx'}));
        if(!job.loaded||(length&&job.loaded!==length)||(source.size&&job.loaded<source.size*.9))throw Error('下载文件没有收完整。');
        await rename(temporary,filename);
      }
      const track=await registerDownload(filename);
      if(!track||track.issue)throw Error(track?.issue||'下载完成，加入本地音乐库失败。');
      Object.assign(job,{state:'done',track});
    }catch(error){Object.assign(job,{state:'error',error:error.message});}
    finally{
      job.finished=Date.now();
      if(temporary)await rm(temporary,{force:true}).catch(()=>{});
    }
  }
  function download(value,quality){
    prune();
    if(!musicDir)return problem('请先设置音乐存储位置。');
    if(!usableQuality.test(quality||''))return problem('请选择要下载的音质。');
    try{
      const item=itemOf(value);
      const key=item.mid+'/'+quality;
      const running=[...jobs].find(([,job])=>job.key===key&&job.state==='running');
      if(running)return {id:running[0]};
      const id=randomUUID(),job={key,state:'running',loaded:0,total:0};
      jobs.set(id,job);
      void downloadToDisk(job,item,quality);
      return {id};
    }catch(error){return problem(error.message);}
  }
  return {prepare,options,play,download,status:id=>jobs.get(id)||problem('下载任务不存在。')};
}
