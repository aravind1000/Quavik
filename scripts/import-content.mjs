import assert from 'node:assert/strict';
const origin=new URL(process.env.QUAVIK_API_URL??'http://127.0.0.1:8080');
const loopback=['127.0.0.1','localhost','[::1]'].includes(origin.hostname);
if(origin.protocol!=='https:'&&!loopback)throw new Error('Remote administrator requests require HTTPS');
const cookies=new Map();let csrf;let authenticated=false;
async function request(path,method='GET',body){
  if(method!=='GET'&&!csrf)csrf=await request('/auth/csrf');
  const headers={Accept:'application/json',Cookie:[...cookies].map(([k,v])=>`${k}=${v}`).join('; ')};
  if(body!==undefined)headers['Content-Type']='application/json';
  if(method!=='GET')headers[csrf.headerName]=csrf.token;
  const response=await fetch(new URL('/api'+path,origin),{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(20000)});
  for(const cookie of response.headers.getSetCookie()){
    const part=cookie.split(';')[0],index=part.indexOf('=');
    if(/max-age=0/i.test(cookie))cookies.delete(part.slice(0,index));else cookies.set(part.slice(0,index),part.slice(index+1));
  }
  const data=await response.json();
  if(!response.ok)throw new Error(`${method} ${path}: HTTP ${response.status}: ${data.message??'Import request failed'}`);
  if(path==='/auth/login'||path==='/auth/logout')csrf=undefined;
  return data;
}
try{
  const config=await request('/config');
  if(!config.development&&origin.protocol!=='https:')throw new Error('Production administrator requests require HTTPS');
  const localDemo=loopback&&config.development;
  const email=process.env.QUAVIK_ADMIN_EMAIL??(localDemo?'admin@quavik.local':undefined);
  const password=process.env.QUAVIK_ADMIN_PASSWORD??(localDemo?'AdminQuavik!2026':undefined);
  if(!email||!password)throw new Error('Set QUAVIK_ADMIN_EMAIL and QUAVIK_ADMIN_PASSWORD in a private environment');
  const user=await request('/auth/login','POST',{email,password});authenticated=true;
  assert.equal(user.role,'ADMIN','Administrator access is required');
  const result=await request('/admin/import','POST');
  console.log(JSON.stringify(result,null,2));
}finally{
  if(authenticated)await request('/auth/logout','POST');
}
