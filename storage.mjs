import {cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import path from 'node:path';

const owned=['资料库','浏览器缓存','音乐','分轨','已解密','临时','.venv','工具'];
const inside=(parent,child)=>{
  const relative=path.relative(parent,child);
  return relative!==''&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative);
};

export function storageLayout(root){
  return {
    root, profile:path.join(root,'资料库'), session:path.join(root,'浏览器缓存'),
    music:path.join(root,'音乐'), stems:path.join(root,'分轨'), decoded:path.join(root,'已解密'),
    scratch:path.join(root,'临时'), tools:path.join(root,'工具'),
  };
}

function readConfig(file){
  try {return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
  catch {return {};}
}

function writeConfig(file,value){
  mkdirSync(path.dirname(file),{recursive:true});
  const staged=file+'.next';
  writeFileSync(staged,JSON.stringify(value,null,2),'utf8');
  renameSync(staged,file);
}

function rewriteLibrary(source,target){
  const database=path.join(target,'资料库','local-tracks.json');
  if(!existsSync(database))return;
  const rows=JSON.parse(readFileSync(database,'utf8').replace(/^\uFEFF/,''));
  for(const row of rows){
    for(const name of ['file','decoded','originalPath']){
      const item=row[name];
      if(typeof item==='string'&&inside(source,item))row[name]=path.join(target,path.relative(source,item));
    }
  }
  writeConfig(database,rows);
}

function aliasesFrom(config){
  return Array.isArray(config.aliases)?config.aliases.filter(item=>
    item&&typeof item.path==='string'&&path.isAbsolute(item.path)&&
    typeof item.relative==='string'&&!path.isAbsolute(item.relative)&&
    !item.relative.split(/[\\/]/).includes('..')
  ):[];
}

function retargetAliases(config,source,target,changed){
  for(const alias of aliasesFrom(config)){
    if(!existsSync(alias.path)||!lstatSync(alias.path).isSymbolicLink())continue;
    const old=path.resolve(source,alias.relative),next=path.resolve(target,alias.relative);
    if(!inside(source,old)||!inside(target,next)||!existsSync(next))continue;
    if(realpathSync(alias.path).toLowerCase()!==realpathSync(old).toLowerCase())continue;
    const original=readlinkSync(alias.path);
    rmdirSync(alias.path);
    try{
      symlinkSync(next,alias.path,'junction');
      changed.push({path:alias.path,original});
    }catch(error){
      symlinkSync(original,alias.path,'junction');
      throw error;
    }
  }
}

export function loadStorage(app){
  const existingFile=path.join(path.dirname(app.getPath('exe')),'tide-storage.json');
  const appData=path.join(process.env.LOCALAPPDATA||app.getPath('appData'),'Tide');
  const file=existsSync(existingFile)?existingFile:path.join(appData,'tide-storage.json');
  let config=readConfig(file);
  let error='';
  const external=process.env.TIDE_STORAGE_ROOT;
  if(!external&&config.root&&config.nextRoot){
    const old=path.resolve(config.root),next=path.resolve(config.nextRoot);
    const created=[],redirected=[];
    try{
      if(old===next||inside(old,next)||inside(next,old))throw Error('请选择与当前目录独立的位置。');
      mkdirSync(next,{recursive:true});
      if(owned.some(name=>existsSync(path.join(next,name))))throw Error('目标目录已包含潮声数据，请改选一个空目录。');
      for(const name of owned){
        const from=path.join(old,name),to=path.join(next,name);
        if(!existsSync(from)||name==='临时')continue;
        created.push(to);
        cpSync(from,to,{recursive:true,errorOnExist:true,force:false,preserveTimestamps:true});
      }
      rewriteLibrary(old,next);
      retargetAliases(config,old,next,redirected);
      const nextConfig={root:next,legacyEngineRoots:[...(config.legacyEngineRoots||[]),old],aliases:aliasesFrom(config)};
      writeConfig(file,nextConfig);
      config=nextConfig;
    }catch(reason){
      error='未能迁移存储：'+reason.message;
      for(const link of redirected.reverse()){
        try{rmdirSync(link.path);symlinkSync(link.original,link.path,'junction');}catch{}
      }
      for(const folder of created){try{rmSync(folder,{recursive:true,force:true,maxRetries:2});}catch{}}
      config={...config,nextRoot:undefined};
      writeConfig(file,config);
    }
  }
  const root=external||config.root||path.join(appData,'Data');
  const locations=storageLayout(path.resolve(root));
  for(const folder of Object.values(locations))mkdirSync(folder,{recursive:true});
  return {locations,file,error,legacyEngineRoots:Array.isArray(config.legacyEngineRoots)?config.legacyEngineRoots:[],aliases:aliasesFrom(config)};
}

export function queueStorageChange(state,directory){
  const root=path.resolve(directory);
  const current=state.locations?.root;
  if(!current)throw Error('请从已迁移的桌面客户端打开存储设置。');
  if(root===current)return false;
  if(root===path.parse(root).root||inside(current,root)||inside(root,current))throw Error('请选择与当前存储目录独立的文件夹。');
  if(owned.some(name=>existsSync(path.join(root,name))))throw Error('目标目录已包含同名资料，请选择空目录。');
  writeConfig(state.file,{root:current,nextRoot:root,legacyEngineRoots:state.legacyEngineRoots,aliases:state.aliases});
  return true;
}
