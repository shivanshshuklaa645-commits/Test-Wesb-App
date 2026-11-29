
/* Shared social API helpers used by the existing pages */
const API='/api';
let token=localStorage.getItem('formeToken')||'',me=null;
async function api(path,opts={}){const headers={...(opts.headers||{})};if(token)headers.Authorization='Bearer '+token;if(!(opts.body instanceof FormData))headers['Content-Type']='application/json';const response=await fetch(API+path,{...opts,headers});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Request failed');return data}
function esc(value){return safe(value)}
function say(id,message){const el=document.getElementById(id);if(el)el.textContent=message}
async function getMe(){if(!token)throw new Error('Please sign in first.');const data=await api('/me');me=data.user;return me}
async function requireAuth(){try{return await getMe()}catch(error){location.href='/pages/login.html';throw error}}

const FORME_STORE='forme_ultimate_v1';
const $=id=>document.getElementById(id);
let state={plans:{},water:0,notes:[],meals:[]};
try{state={...state,...JSON.parse(localStorage.getItem(FORME_STORE)||'{}')}}catch(e){}
function save(){localStorage.setItem(FORME_STORE,JSON.stringify(state));render()}
function safe(s){return String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
const weekdays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];let activeDay=weekdays[(new Date().getDay()+6)%7];
function render(){if($('waterCount'))$('waterCount').textContent=state.water;if($('notesList'))$('notesList').innerHTML=state.notes.slice(-5).reverse().map(n=>`<div class="listitem"><span>✦</span><div><b>${safe(n.text)}</b><div class="muted tiny">${safe(n.date)}</div></div></div>`).join('')||'<p class="muted tiny">Your session notes will appear here.</p>';if($('habitCount')){let n=[!!state.plans[activeDay],state.water>0,state.notes.length>0].filter(Boolean).length;$('habitCount').textContent=n+' / 3';$('habitBar').style.width=(n/3*100)+'%'}}
function initPlanner(){if(!$('dayButtons'))return;$('dayButtons').innerHTML=weekdays.map(d=>`<button class="${d===activeDay?'active':''}" data-day="${d}">${d}</button>`).join('');$('dayButtons').querySelectorAll('button').forEach(b=>b.onclick=()=>{activeDay=b.dataset.day;initPlanner();loadDay()});loadDay()}
function loadDay(){let p=state.plans[activeDay]||{};if($('activity'))$('activity').value=p.activity||'Strength basics';if($('minutes'))$('minutes').value=p.minutes||'20–30 min';if($('dayNote'))$('dayNote').value=p.note||''}
function saveDay(){state.plans[activeDay]={activity:$('activity').value,minutes:$('minutes').value,note:$('dayNote').value};save();$('planMessage').textContent='Plan saved for '+activeDay+' ✓'}
function addWater(){state.water++;save()}
function addNote(){let v=$('noteInput').value.trim();if(!v)return;$('noteInput').value='';state.notes.push({text:v,date:new Date().toLocaleString()});save()}
function makeMeal(){let v=['Base: '+$('mealBase').value,'Protein: '+$('mealProtein').value,'Plants: '+$('mealPlants').value,'Extra: '+$('mealExtra').value].join(' · ');state.meals.unshift(v);state.meals=state.meals.slice(0,8);save();$('mealResult').textContent=v}
function renderMeals(){if($('mealHistory'))$('mealHistory').innerHTML=state.meals.map(x=>`<div class="listitem">🥗 ${safe(x)}</div>`).join('')}
function logout(){localStorage.removeItem('formeToken');location.href='/pages/login.html'}
document.addEventListener('DOMContentLoaded',()=>{initPlanner();render();renderMeals();if($('savePlan'))$('savePlan').onclick=saveDay;if($('addWater'))$('addWater').onclick=addWater;if($('resetWater'))$('resetWater').onclick=()=>{state.water=0;save()};if($('saveNote'))$('saveNote').onclick=addNote;if($('buildMeal'))$('buildMeal').onclick=makeMeal;document.querySelectorAll('[data-scroll]').forEach(b=>b.onclick=()=>document.querySelector(b.dataset.scroll)?.scrollIntoView({behavior:'smooth'}));});
