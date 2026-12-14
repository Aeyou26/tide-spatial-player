import {constants, createReadStream} from 'node:fs';
import {access, copyFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import path from 'node:path';
import {promisify} from 'node:util';
import {decodeQqMusic} from './qq-music.mjs';

export const types = Object.freeze({
  flac:'audio/flac', mflac:'audio/flac', wav:'audio/wav', aif:'audio/aiff', aiff:'audio/aiff',
  m4a:'audio/mp4', mp3:'audio/mpeg', ogg:'audio/ogg', opus:'audio/ogg', aac:'audio/aac',
  alac:'audio/mp4', wma:'audio/x-ms-wma', webm:'audio/webm',
});
export const qqExtensions=['mflac0','mflac1','mflach','mgg','mgg0','mgg1','mggl','mmp4','qmc0','qmc2','qmc3','qmcflac','qmcogg'];
const extension = filename => path.extname(filename).slice(1).toLowerCase();
const samePath = (a,b) => typeof a==='string'&&typeof b==='string'&&path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
const probe=promisify(execFile);
const lyricLimit=256_000;

export async function createLocalLibrary(dataDir, decodedDir, {musicDir, pythonPath, stemsDir, ffprobePath='ffprobe'}={}) {
  const database=path.join(dataDir,'local-tracks.json');
  const lyricCache=path.join(dataDir,'歌词');
  const saved=await readFile(database,'utf8').then(JSON.parse).catch(()=>[]);
  const tracks=new Map((Array.isArray(saved)?saved:[]).filter(row=>row?.id&&row?.file).map(row=>[row.id,row]));
  let writes=Promise.resolve(), imports=Promise.resolve();
  const publicRow = ({id,file,size,issue,decoded,originalPath}) => ({
    id,name:path.basename(originalPath||file),size,issue,native:true,extension:extension(decoded||file),
    retryable:extension(file)==='mflac'||qqExtensions.includes(extension(file)),
  });
  function persist() {
    const content=JSON.stringify([...tracks.values()]);
    writes=writes.catch(()=>{}).then(async()=>{
      await mkdir(dataDir,{recursive:true});
      await writeFile(database+'.next',content);
      await rename(database+'.next',database);
    });
    return writes;
  }
  async function importCopy(filename,previous,info){
    if(!musicDir)return filename;
    const relative=path.relative(musicDir,filename);
    if(relative&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative))return filename;
    if(previous?.file&&previous.originalModified===info.mtimeMs&&previous.size===info.size&&
      await access(previous.file).then(()=>true,()=>false))return previous.file;
    await mkdir(musicDir,{recursive:true});
    const base=path.parse(filename);
    for(let i=0;;i++){
      const destination=path.join(musicDir,base.name+(i?' ('+i+')':'')+base.ext);
      try{
        await copyFile(filename,destination,constants.COPYFILE_EXCL);
        if(await access(filename.slice(0,-base.ext.length)+'.lrc').then(()=>true,()=>false)){
          await copyFile(filename.slice(0,-base.ext.length)+'.lrc',destination.slice(0,-base.ext.length)+'.lrc',constants.COPYFILE_EXCL).catch(()=>{});
        }
        return destination;
      }catch(error){if(error.code!=='EEXIST')throw error;}
    }
  }
  async function inspect(picked){
    const origin=path.resolve(picked);
    const info=await stat(origin);
    const ext=extension(origin);
    if(!info.isFile()||!Object.hasOwn(types,ext)&&!qqExtensions.includes(ext))return null;
    const previous=[...tracks.values()].find(track=>samePath(track.file,origin)||samePath(track.originalPath,origin));
    const filename=await importCopy(origin,previous,info);
    const stored=await stat(filename);
    let issue='', decoded, encrypted=qqExtensions.includes(ext);
    if(ext==='mflac'){
      const file=await open(filename,'r');
      try {
        const head=Buffer.alloc(4);
        await file.read(head,0,4,0);
        encrypted=head.toString()!=='fLaC';
      } finally { await file.close(); }
    }
    if(encrypted){
      const validCache=previous?.decoded&&samePath(previous.file,filename)&&previous.modified===stored.mtimeMs&&await access(previous.decoded).then(()=>true,()=>false);
      const result=validCache?{path:previous.decoded}:await decodeQqMusic(filename,decodedDir,pythonPath);
      decoded=result.path;
      issue=decoded?'':result.error;
    }
    const row={
      id:previous?.id||randomUUID(),file:filename,originalPath:samePath(origin,filename)?previous?.originalPath:origin,
      originalModified:info.mtimeMs,size:stored.size,modified:stored.mtimeMs,decoded,issue,
    };
    tracks.set(row.id,row);
    return publicRow(row);
  }
  async function retry(id){
    const row=tracks.get(id);
    if(!row)return null;
    const [updated]=await add([row.file]);
    return updated||publicRow(row);
  }
  function add(files) {
    const pending=imports.catch(()=>{}).then(async()=>{
      const results=[];
      for(const file of new Set(files)){
        const row=await inspect(file).catch(()=>null);
        if(row)results.push(row);
      }
      await persist();
      return results;
    });
    imports=pending;
    return pending;
  }
  async function localAudio(request, id) {
    const track=tracks.get(id);
    if(!track||track.issue)return new Response(null,{status:404});
    try {
      const filename=track.decoded||track.file;
      const {size}=await stat(filename);
      const headers={'Accept-Ranges':'bytes','Content-Type':types[extension(filename)]};
      let start=0,end=size-1,status=200;
      const range=request.headers.get('range');
      if(range){
        const parsed=/^bytes=(\d*)-(\d*)$/.exec(range);
        if(!parsed||(!parsed[1]&&!parsed[2]))return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
        if(parsed[1]){start=Number(parsed[1]);if(parsed[2])end=Math.min(end,Number(parsed[2]));}
        else start=Math.max(0,size-Number(parsed[2]));
        if(start>end||start>=size)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
        status=206;
        headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
      }
      headers['Content-Length']=String(Math.max(0,end-start+1));
      if(request.method==='HEAD'||!size)return new Response(null,{status,headers});
      return new Response(Readable.toWeb(createReadStream(filename,{start,end})),{status,headers});
    } catch { return new Response(null,{status:404}); }
  }
  async function readSidecar(lrc){
    let bytes;
    try {
      const info=await stat(lrc);
      if(!info.isFile()||info.size>lyricLimit)return null;
      bytes=await readFile(lrc);
    }catch{return null;}
    if(bytes[0]===255&&bytes[1]===254)return new TextDecoder('utf-16le').decode(bytes);
    if(bytes[0]===254&&bytes[1]===255)return new TextDecoder('utf-16be').decode(bytes);
    try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
    catch {try{return new TextDecoder('gb18030',{fatal:true}).decode(bytes);}catch{return null;}}
  }
  async function lyrics(id){
    const track=tracks.get(id);
    if(!track)return null;
    for(const input of [track.file,track.originalPath].filter(Boolean)){
      const text=await readSidecar(input.slice(0,-path.extname(input).length)+'.lrc');
      if(text?.trim())return {text,source:'同名文件'};
    }
    if(track.issue)return null;
    try{
      const {stdout}=await probe(ffprobePath,['-v','error','-show_entries','format=duration:format_tags','-of','json','-i',track.decoded||track.file],{
        encoding:'utf8',timeout:3500,maxBuffer:512_000,windowsHide:true,
      });
      const format=JSON.parse(stdout)?.format;
      const tags=Object.fromEntries(Object.entries(format?.tags||{}).map(([key,value])=>[key.toLowerCase(),value]));
      const embedded=Object.entries(tags).find(([key,value])=>/^(?:(?:un)?synced)?lyrics(?:[-_:].*)?$|^uslt$|^sylt$/i.test(key)&&typeof value==='string'&&value.length<=lyricLimit)?.[1];
      const trim=value=>typeof value==='string'?value.trim().slice(0,180):'';
      return {text:embedded,source:'音频内嵌',title:trim(tags.title),artist:trim(tags.artist||tags.album_artist),album:trim(tags.album),duration:Number(format?.duration)||null};
    }catch{return null;}
  }
  function lyricCacheFile(id){
    if(typeof id!=='string'||!id.trim()||id.length>200)return null;
    return path.join(lyricCache,createHash('sha256').update(id).digest('hex')+'.json');
  }
  async function cachedLyrics(id){
    const file=lyricCacheFile(id);
    if(!file)return null;
    return readFile(file,'utf8').then(JSON.parse).catch(()=>null);
  }
  async function saveLyrics(id,entry){
    const file=lyricCacheFile(id);
    if(!file||!entry||!Array.isArray(entry.lines))return false;
    const data=JSON.stringify(entry);
    if(Buffer.byteLength(data)>640_000)return false;
    await mkdir(lyricCache,{recursive:true});
    const temporary=file+'.'+randomUUID()+'.next';
    try{
      await writeFile(temporary,data,{flag:'wx'});
      await rename(temporary,file);
      return true;
    }catch{return false;}
    finally{await rm(temporary,{force:true}).catch(()=>{});}
  }
  async function groups(){
    if(!stemsDir)return [];
    const directories=await readdir(stemsDir,{withFileTypes:true}).catch(()=>[]);
    const result=[];
    for(const dir of directories){
      if(!dir.isDirectory()||!/^manual-[0-9a-f-]{36}$/.test(dir.name))continue;
      try {
        const meta=JSON.parse(await readFile(path.join(stemsDir,dir.name,'group.json'),'utf8'));
        if(Array.isArray(meta.files)&&meta.files.every(file=>typeof file.name==='string'&&path.basename(file.name)===file.name)){
          result.push({id:dir.name,name:meta.name,files:meta.files,custom:true,native:true});
        }
      }catch{}
    }
    return result;
  }
  async function addGroup(files){
    if(!stemsDir||files.length<1||files.length>24)throw Error('请选择 1 至 24 条独立音轨。');
    const id='manual-'+randomUUID(), directory=path.join(stemsDir,id);
    await mkdir(directory,{recursive:true});
    const entries=[];
    for(const [index,source] of files.entries()){
      const ext=extension(source);
      if(!Object.hasOwn(types,ext)||ext==='mflac')throw Error('独立音轨请使用 WAV、FLAC 或其他标准音频格式。');
      const name=String(index+1).padStart(2,'0')+'.'+ext;
      await copyFile(source,path.join(directory,name));
      entries.push({name,label:path.parse(source).name});
    }
    const name=path.basename(path.dirname(files[0]))||'自定义分轨';
    await writeFile(path.join(directory,'group.json'),JSON.stringify({name,files:entries}),'utf8');
    return {id,name,files:entries,custom:true,native:true};
  }
  async function groupAudio(id,name){
    if(!stemsDir||!/^manual-[0-9a-f-]{36}$/.test(id)||!/^\d{2}\.[a-z0-9]+$/.test(name))return new Response(null,{status:404});
    try{
      const filename=path.join(stemsDir,id,name);
      const {size}=await stat(filename);
      return new Response(Readable.toWeb(createReadStream(filename)),{headers:{'Content-Type':types[extension(filename)],'Content-Length':String(size)}});
    }catch{return new Response(null,{status:404});}
  }
  return {
    add, localAudio, lyrics, cachedLyrics, saveLyrics, retry, addGroup, groups, groupAudio,
    list:async()=>Promise.all([...tracks.values()].map(async row=>{
      const present=await access(row.decoded||row.file).then(()=>true,()=>false);
      return {...publicRow(row),issue:present?row.issue:'找不到音频文件，请重新导入。'};
    })),
  };
}



