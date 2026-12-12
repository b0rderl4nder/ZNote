import {request as httpRequest} from 'node:http';
import {request as httpsRequest} from 'node:https';
import {proxyAgent} from './network-proxy.js';

// Fixed origins only: a cloud job can supply a share link, never a local API
// path, destination address, credential, file path or executable command.
export function jsonClient(origin,credential,{remote=false,timeoutMs=20000}={}){
 const base=new URL(origin);
 if(base.username||base.password||base.search||base.hash||base.pathname!=='/')throw Error('服务器地址必须是根地址');
 if(remote?base.protocol!=='https:':base.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(base.hostname))throw Error('连接器仅支持 HTTPS 收件箱与本机 ZNote');
 return (path,method='GET',input)=>new Promise((resolve,reject)=>{
  if(!/^\/(?:api|connector)\/[a-zA-Z0-9/_-]+$/.test(path))return reject(Error('无效的接口路径'));
  const data=input===undefined?undefined:Buffer.from(JSON.stringify(input));let settled=false,response;
  const done=(error,result)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(result);};
  const request=(base.protocol==='https:'?httpsRequest:httpRequest)(new URL(path,base),{method,headers:{Authorization:'Bearer '+credential,...(data?{'Content-Type':'application/json','Content-Length':data.length}:{})},...(remote?{agent:proxyAgent()}:{})},res=>{
   response=res;const chunks=[];let bytes=0;
   res.on('data',chunk=>{bytes+=chunk.length;if(bytes>2*1024*1024){res.destroy();done(Error('接口响应过大'));}else chunks.push(chunk);});
   res.on('error',error=>done(error));res.on('aborted',()=>done(Error('接口响应中断')));
   res.on('end',()=>{if(res.statusCode===204&&bytes===0)return done(null,null);let result;try{result=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return done(Error('接口没有返回有效数据'));}
    if(res.statusCode<200||res.statusCode>=300)return done(Object.assign(Error(result.error||'接口请求失败'),{status:res.statusCode}));done(null,result);
   });
  });
  const timer=setTimeout(()=>{response?.destroy();request.destroy();done(Error('接口连接超时'));},timeoutMs);
  request.on('error',error=>done(error));request.end(data);
 });
}
