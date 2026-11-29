const API='/api';let token=localStorage.getItem('formeToken')||'',me=null;
async function api(path,opts={}){let h=opts.headers||{};if(token)h.Authorization='Bearer '+token;if(!(opts.body instanceof FormData))h['Content-Type']='application/json';let r=await fetch(API+path,{...opts,headers:h});let d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Request failed');return d}
function esc(s){return String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function say(id,s){let e=document.getElementById(id);if(e)e.textContent=s}
async function getMe(){if(!token)throw Error('Please sign in first.');let d=await api('/me');me=d.user;return me}
function logout(){localStorage.removeItem('formeToken');location.href='/pages/login.html'}
async function requireAuth(){try{return await getMe()}catch(e){location.href='/pages/login.html';throw e}}
