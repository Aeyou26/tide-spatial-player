import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { copyFile, link, mkdir, mkdtemp, readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {drumModelReady,runDrumSeparation} from './drum-separate.mjs';

const profiles = {
  htdemucs: { label: '快速四轨', tracks: ['vocals','drums','bass','other'], shifts: 0, weights: '955717e8-8726e21a.th' },
  htdemucs_6s: { label: '标准六轨', tracks: ['vocals','drums','bass','guitar','piano','other'], shifts: 1, weights: '5c90dfd2-34c22ccb.th' },
  htdemucs_9: { label: '进阶九轨 · 鼓组细分', tracks: ['vocals','kick','snare','toms','cymbals','bass','guitar','piano','other'], base: 'htdemucs_6s' },
};
const extensions = /^\.(flac|wav|aif|aiff|m4a|mp3|ogg|opus|aac|alac|wma)$/i;
const cacheVersion = 'demucs-f32-v1';
const executable = process.platform === 'win32' ? ['Scripts','python.exe'] : ['bin','python'];
const legacyCache = engineRoot => path.join(engineRoot,'.venv','split-runtime','cache',cacheVersion);
const hashFor = model => createHash('sha256').update(model).update('\0');

async function fingerprints(input, models) {
  const hashes = models.map(hashFor);
  for await (const chunk of input) {
    for (const hash of hashes) hash.update(chunk);
  }
  return hashes.map(hash=>hash.digest('hex'));
}

async function entries(directory) {
  try {
    return await readdir(directory,{withFileTypes:true});
  } catch (error) {
    if (error.code==='ENOENT') return [];
    throw error;
  }
}

const run = (python, args, options, job) => new Promise(resolve => {
  const child = spawn(python,args,options);
  job.child=child;
  const log = chunk => {
    const line=String(chunk).split(/[\r\n]/).map(value=>value.trim()).filter(Boolean).at(-1);
    if (!line) return;
    job.lastLog=line.slice(-500);
    const progress=line.match(/^\s*(\d+)%/);
    if(progress)job.progress=Number(progress[1]);
  };
  child.stdout.on('data',log);
  child.stderr.on('data',log);
  child.once('error',error=>{job.lastLog=error.code==='ENOENT'?'本机 Demucs 运行环境尚未安装。':error.message;});
  child.once('close',code=>{
    job.child=null;
    resolve(code===0);
  });
});

async function completedFiles(directory, profile) {
  const expected=profile.tracks.map(name=>name+'.wav');
  const sizes=await Promise.all(expected.map(name=>stat(path.join(directory,name)).catch(()=>null)));
  if(sizes.some(info=>!info?.isFile()||info.size<=44))return null;
  return {files:expected,bytes:sizes.reduce((total,info)=>total+info.size,0)};
}

export function createSplitEngine(engineRoot, storageRoot, legacyEngineRoots=[]) {
  const environment=path.join(engineRoot,'.venv');
  const runtime=storageRoot?path.join(storageRoot,'临时','split-runtime'):path.join(environment,'split-runtime');
  const storage=storageRoot ? path.resolve(storageRoot,'分轨') : null;
  const temporary=storage ? path.join(storage,'.临时任务') : path.join(runtime,'jobs');
  const cache=storage ? path.join(storage,cacheVersion) : legacyCache(engineRoot);
  const legacy=[...new Set([engineRoot,...legacyEngineRoots].filter(Boolean).map(root=>path.resolve(legacyCache(root))))]
    .filter(source=>source!==path.resolve(cache));
  const repo=path.join(environment,'model-cache','hub','checkpoints');
  const cpuPython=process.env.DEMUCS_PYTHON || path.join(environment,...executable);
  const gpuEnvironment=path.join(environment,'gpu-runtime');
  const gpuPython=process.env.DEMUCS_CUDA_PYTHON || path.join(gpuEnvironment,...executable);
  const gpuInstalled=() => existsSync(gpuPython) && Boolean(process.env.DEMUCS_CUDA_PYTHON || existsSync(path.join(gpuEnvironment,'cuda-ready')));
  const windows=process.platform==='win32';
  const packages=windows?['Lib','site-packages']:['lib','python3.10','site-packages'];
  const threads=String(Math.max(1, Math.min(12, Number.parseInt(process.env.SOUNDSTAGE_CPU_THREADS,10)||4)));
  const jobs=new Map();
  let active=false;
  let stopping=false;

  async function publish(directory,destination,profile) {
    const existing=await completedFiles(destination,profile);
    if(existing)return existing;
    if(existsSync(destination)) {
      await rename(destination,destination+'.incomplete-'+randomUUID());
    }
    try {
      await rename(directory,destination);
    } catch (error) {
      const concurrent=await completedFiles(destination,profile);
      if(concurrent)return concurrent;
      throw error;
    }
    return completedFiles(destination,profile);
  }

  async function copySaved(source,destination,profile,hit) {
    await Promise.all([mkdir(temporary,{recursive:true}),mkdir(cache,{recursive:true})]);
    const stage=await mkdtemp(path.join(temporary,'migrate-'));
    try {
      const dates=await stat(source);
      await Promise.all(hit.files.map(name=>copyFile(path.join(source,name),path.join(stage,name))));
      if(!await completedFiles(stage,profile))throw Error('分轨文件不完整');
      await utimes(stage,dates.atime,dates.mtime).catch(()=>{});
      return await publish(stage,destination,profile);
    } finally {
      await rm(stage,{recursive:true,force:true}).catch(()=>{});
    }
  }

  async function savedCandidate(model,digest) {
    const profile=profiles[model];
    const destination=path.join(cache,digest);
    const current=await completedFiles(destination,profile);
    if(current) return {model,digest,output:destination,...current,savedAt:(await stat(destination)).mtimeMs};
    for(const root of legacy) {
      const source=path.join(root,digest);
      const hit=await completedFiles(source,profile);
      if(!hit)continue;
      const savedAt=(await stat(source)).mtimeMs;
      let output=source;
      try {
        if(await copySaved(source,destination,profile,hit))output=destination;
      } catch {
        // A disconnected destination should not cause an existing split to be rerun.
      }
      return {model,digest,output,...hit,savedAt};
    }
    return null;
  }

  function savedJob(candidate,started) {
    const id='saved-'+candidate.digest;
    jobs.set(id,{...candidate,cached:true,progress:100,state:'done',message:'已载入保存的分轨',elapsedMs:Date.now()-started});
    return Response.json({id,model:candidate.model,cached:true,found:true});
  }

  async function migrateSaved({legacyTempRoot}={}) {
    const report={copied:[],existing:[],skipped:[],errors:[]};
    async function migrate(source,digest,model) {
      const profile=profiles[model];
      const destination=path.join(cache,digest);
      try {
        if(await completedFiles(destination,profile)) {
          report.existing.push({source,digest,model});
          return;
        }
        const hit=await completedFiles(source,profile);
        if(!hit) {
          report.skipped.push({source,reason:'分轨文件不完整'});
          return;
        }
        if(!await copySaved(source,destination,profile,hit))throw Error('分轨文件不完整');
        report.copied.push({source,digest,model});
      } catch (error) {
        report.errors.push({source,message:error.message});
      }
    }
    for(const root of legacy) {
      for(const entry of await entries(root)) {
        if(!entry.isDirectory()||!/^[a-f0-9]{64}$/.test(entry.name))continue;
        const source=path.join(root,entry.name);
        const model=await completedFiles(source,profiles.htdemucs_9) ? 'htdemucs_9'
          : await completedFiles(source,profiles.htdemucs_6s) ? 'htdemucs_6s' : 'htdemucs';
        await migrate(source,entry.name,model);
      }
    }
    if(!legacyTempRoot)return report;
    for(const entry of await entries(legacyTempRoot)) {
      if(!entry.isDirectory()||!/^soundstage-[\w-]+$/.test(entry.name))continue;
      const dir=path.join(legacyTempRoot,entry.name);
      const sourceFile=(await entries(dir)).find(file=>file.isFile()&&path.parse(file.name).name==='source'
        &&extensions.test(path.extname(file.name)));
      if(!sourceFile) {
        report.skipped.push({source:dir,reason:'缺少可用于校验的原曲'});
        continue;
      }
      for(const model of Object.keys(profiles)) {
        const source=path.join(dir,model,'source');
        if(!await completedFiles(source,profiles[model]))continue;
        try {
          const [digest]=await fingerprints(createReadStream(path.join(dir,sourceFile.name)),[model]);
          await migrate(source,digest,model);
        } catch (error) {
          report.errors.push({source,message:error.message});
        }
      }
    }
    return report;
  }

  function environmentFor(device){
    const env={...process.env, PYTHONUTF8:'1', TMP:temporary, TEMP:temporary, TMPDIR:temporary,
      TORCH_HOME:path.join(runtime,'torch'), OMP_NUM_THREADS:threads, MKL_NUM_THREADS:threads};
    const bundledTools=path.join(engineRoot,'bin');
    if(windows&&existsSync(path.join(bundledTools,'ffmpeg.exe'))){
      const pathKey=Object.keys(env).find(key=>key.toLowerCase()==='path')||'Path';
      env[pathKey]=[bundledTools,env[pathKey]].filter(Boolean).join(path.delimiter);
    }
    if(device==='cuda'&&!process.env.DEMUCS_CUDA_PYTHON){
      env.PYTHONPATH=[path.join(gpuEnvironment,...packages),path.join(environment,...packages)].join(path.delimiter);
    }
    return env;
  }

  async function executeBase(job,model,input,dir,destination) {
    const profile=profiles[model];
    const localWeights=existsSync(path.join(repo,model+'.yaml'))&&existsSync(path.join(repo,profile.weights));
    const repository=localWeights?['--repo',repo]:[];
    const useGpu=gpuInstalled();
    const devices=useGpu?['cuda','cpu']:['cpu'];
    for(const device of devices){
      if(stopping)break;
      job.device=device;
      job.progress=0;
      job.message=device==='cuda'?'正在使用 NVIDIA GPU 分轨':useGpu?'GPU 分轨未完成，正在使用 CPU 重试':'正在使用 CPU 分轨';
      const ok=await run(device==='cuda'?gpuPython:cpuPython,[
        '-m','demucs','-n',model,...repository,'-d',device,'--shifts',String(profile.shifts),
        '--float32','--clip-mode','none','-o',dir,input,
      ],{windowsHide:true,env:environmentFor(device)},job);
      if(!ok)continue;
      const generated=path.join(dir,model,'source');
      const output=await completedFiles(generated,profile);
      if(!output)continue;
      const saved=await publish(generated,destination,profile);
      if(!saved)throw Error('分轨文件未能完整保存');
      return {output:destination,...saved};
    }
    throw Error(job.lastLog||'分轨失败，请稍后重试。');
  }

  async function executeDerived(job,profile,input,dir,destination,baseDigest){
    const base=await savedCandidate(profile.base,baseDigest)||
      await executeBase(job,profile.base,input,dir,path.join(cache,baseDigest));
    const workspace=path.join(dir,'drum-derivative');
    await mkdir(workspace,{recursive:true});
    let failure;
    for(const device of gpuInstalled()?['cuda','cpu']:['cpu']){
      if(stopping)throw Error('分轨任务已停止。');
      job.device=device;
      job.message='正在细分鼓组';
      job.progress=0;
      try{
        await runDrumSeparation({
          engineRoot,input:path.join(base.output,'drums.wav'),outDir:workspace,device,
          python:device==='cuda'?gpuPython:cpuPython,env:environmentFor(device),
          onChild:child=>{job.child=child;},onProgress:progress=>{job.progress=progress;},
        });
        failure=undefined;
        break;
      }catch(error){failure=error;}
    }
    if(failure)throw failure;
    for(const name of base.files.filter(name=>name!=='drums.wav')){
      const original=path.join(base.output,name),target=path.join(workspace,name);
      await link(original,target).catch(()=>copyFile(original,target));
    }
    if(!await completedFiles(workspace,profile))throw Error('鼓组细分输出不完整。');
    const saved=await publish(workspace,destination,profile);
    if(!saved)throw Error('九轨文件未能完整保存。');
    return {output:destination,...saved};
  }

  async function execute(job,profile,input,dir,destination,baseDigest){
    const result=profile.base
      ? await executeDerived(job,profile,input,dir,destination,baseDigest)
      : await executeBase(job,job.model,input,dir,destination);
    Object.assign(job,result,{progress:100,message:'分轨完成，已保存',state:'done'});
  }

  async function separate(request, url) {
    const extension=url.searchParams.get('ext');
    const requestedModel=url.searchParams.get('model');
    const lookupOnly=url.searchParams.get('lookup')==='1';
    const started=Date.now();
    if(requestedModel&&!Object.hasOwn(profiles,requestedModel))return Response.json({error:'此分轨模式不可用'},{status:400});
    if(!request.body||(!lookupOnly&&!extensions.test(extension||'')))return Response.json({error:'请选择常见音频格式'},{status:400});
    if(lookupOnly) {
      try {
        const models=requestedModel?[requestedModel]:Object.keys(profiles);
        const digests=await fingerprints(Readable.fromWeb(request.body),models);
        const found=(await Promise.all(models.map((model,index)=>savedCandidate(model,digests[index]))))
          .filter(Boolean).sort((a,b)=>b.savedAt-a.savedAt)[0];
        return found?savedJob(found,started):Response.json({found:false});
      } catch(error) {
        return Response.json({error:error.message},{status:500});
      }
    }
    if(active)return Response.json(
      {error:'正在处理另一首曲目',code:'busy'},
      {status:409,headers:{'Retry-After':'1'}},
    );
    const model=requestedModel||(drumModelReady(engineRoot)?'htdemucs_9':'htdemucs_6s');
    const profile=profiles[model];
    active=true;
    let dir;
    let id;
    try {
      await Promise.all([mkdir(temporary,{recursive:true}),mkdir(cache,{recursive:true})]);
      dir=await mkdtemp(path.join(temporary,'track-'));
      id=path.basename(dir);
      const job={model,state:'running',message:'正在载入本地音频',progress:0,cached:false};
      jobs.set(id,job);
      const input=path.join(dir,'source'+extension.toLowerCase());
      const hash=hashFor(model);
      const baseHash=profile.base?hashFor(profile.base):null;
      const checksum=new Transform({
        transform(chunk,_encoding,done){hash.update(chunk);baseHash?.update(chunk);done(null,chunk);},
      });
      await pipeline(Readable.fromWeb(request.body),checksum,createWriteStream(input));
      const digest=hash.digest('hex');
      const baseDigest=baseHash?.digest('hex');
      const destination=path.join(cache,digest);
      const hit=await savedCandidate(model,digest);
      if(hit){
        jobs.delete(id);
        active=false;
        await rm(dir,{recursive:true,force:true}).catch(()=>{});
        return savedJob(hit,started);
      }else{
        if(profile.base&&!drumModelReady(engineRoot)){
          jobs.delete(id);
          active=false;
          await rm(dir,{recursive:true,force:true}).catch(()=>{});
          return Response.json({error:'鼓组细分模型尚未安装。'},{status:409});
        }
        void execute(job,profile,input,dir,destination,baseDigest).catch(error=>{
          job.state='error';
          job.message=error.message;
        }).finally(()=>{
          job.elapsedMs=Date.now()-started;
          active=false;
          void rm(dir,{recursive:true,force:true}).catch(()=>{});
        });
      }
      return Response.json({id,model,device:job.device,cached:job.cached});
    } catch(error) {
      active=false;
      if(id)jobs.delete(id);
      if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});
      return Response.json({error:error.message},{status:500});
    }
  }

  return {
    separate,
    migrateSaved,
    models: () => ({
      busy:active,
      preferredDevice:gpuInstalled()?'cuda':'cpu',
      models:Object.entries(profiles).filter(([,profile])=>!profile.base||drumModelReady(engineRoot))
        .map(([id,{label,tracks}])=>({id,label,tracks})),
    }),
    status(id) {
      const job=jobs.get(id);
      if(!job)return null;
      const {state,message,files,bytes,model,device,cached,progress,elapsedMs}=job;
      return {state,message,files,bytes,model,device,cached,progress,elapsedMs,busy:active};
    },
    stem(id,name) {
      const job=jobs.get(id);
      return job?.state==='done'&&job.files.includes(name)?path.join(job.output,name):null;
    },
    stopJobs(){
      stopping=true;
      for(const job of jobs.values())job.child?.kill();
    },
  };
}
