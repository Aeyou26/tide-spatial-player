import { safeStorage, shell, ipcMain } from 'electron';
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { isQqGatewayKey, searchQqGateway, readQqGatewayPlaylist } from './qq-gateway.mjs';

const issuer='https://y.qq.com/n/ryqq_v2/qqmusic_skills';
export function registerQqAccount(dataDir) {
  const keyFile=path.join(dataDir,'qq-music-gateway.bin');
  function handle(name,callback) {
    ipcMain.handle('qq-account:'+name,async(event,...args)=>{
      if(event.senderFrame?.url!=='tide://player/'||event.senderFrame.parent)return {error:'此操作仅限潮声播放器。'};
      try{return await callback(...args);}
      catch(e){return {error:e.status?e.message:'QQ 音乐操作未完成，请重试。'};}
    });
  }
  async function readKey() {
    if(!safeStorage.isEncryptionAvailable())return null;
    try{
      const key=safeStorage.decryptString(await readFile(keyFile));
      return isQqGatewayKey(key)?key:null;
    }catch{return null;}
  }
  async function authorized(operation) {
    const key=await readKey();
    return key?operation(key):{error:'请先在本机保存 QQ 音乐授权码。'};
  }
  handle('status',async()=>({connected:Boolean(await readKey())}));
  handle('save',async key=>{
    if(!isQqGatewayKey(key))return {error:'请输入 QQ 音乐发放的 qmk- 授权码。'};
    if(!safeStorage.isEncryptionAvailable())return {error:'系统的安全存储当前不可用。'};
    await writeFile(keyFile+'.next',safeStorage.encryptString(key),{mode:0o600});
    await rename(keyFile+'.next',keyFile);
    return {connected:true};
  });
  handle('clear',async()=>{await rm(keyFile,{force:true});return {connected:false};});
  handle('issuer',async()=>{await shell.openExternal(issuer);return {};});
  handle('search',async(query,kind,page)=>authorized(key=>searchQqGateway(key,query,kind,page)));
  handle('playlist',async(id,page)=>authorized(key=>readQqGatewayPlaylist(key,id,page)));
}
