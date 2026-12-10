'use strict';
const $ = (q, root = document) => root.querySelector(q);
const $$ = (q, root = document) => [...root.querySelectorAll(q)];
const page = document.body.dataset.page;
const apiBase = (window.CROISS_CONFIG?.apiBase || '').replace(/\/$/, '');
const catalogueOnly = window.CROISS_CONFIG?.mode === 'catalogue' && !apiBase;
function readStore(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
function saveStore(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { toast(t('storageWarning')); return false; } }
let lang = readStore('cd-language', 'fr');
const cachedTranslation = readStore('cd-auto-translation', null);
if (cachedTranslation && cachedTranslation.version===2 && cachedTranslation.lang === lang && cachedTranslation.messages) translations[lang] = cachedTranslation.messages;
if (!translations[lang]) lang = 'fr';
let cart = readStore('cd-cart', {});
if (!cart || typeof cart !== 'object' || Array.isArray(cart)) cart = {};
let catalogue = [], config = {}, filter = 'all', motionPaused = false, adminToken = '', adminFilter = 'active', adminOrders = [], activeOrder = null, trackingTimer;
let adminRefreshTimer, adminUpdated = null, adminBusy = false;
let savedOrders = readStore('cd-orders', []);
if (!Array.isArray(savedOrders)) savedOrders = [];
savedOrders = savedOrders.filter(x => x && typeof x.id === 'string' && typeof x.token === 'string');
let draft = readStore('cd-draft', null);
const t = key => translations[lang][key] || translations.fr[key] || key;
const money = cents => new Intl.NumberFormat(({fr:'fr-CA',en:'en-CA',sw:'sw'}[lang] || lang), {style:'currency',currency:'CAD'}).format(cents / 100);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const product = id => catalogue.find(p => p.id === id);
const nameOf = p => translations[lang]['product_'+p.id] || p.name[lang] || p.name.fr;
const count = () => Object.values(cart).reduce((a,b) => a+b,0);
const total = () => catalogue.reduce((sum,p) => sum+p.price*(cart[p.id] || 0),0);
const basketSVG = '<svg viewBox="0 0 100 100" fill="none" aria-hidden="true"><path d="M15 38h70L74 84H26L15 38ZM29 38 50 13l21 25M36 51v20m14-20v20m14-20v20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M11 38h78" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>';
let toastTimer;
function toast(message) { const node = $('#toast'); node.textContent = message; node.classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.remove('visible'), 4200); }
function translate() {
 document.documentElement.lang = lang;
 document.title = t(catalogueOnly && page==='payment' ? 'basketReview' : {home:'home',shop:'shop',payment:'paymentTitle',tracking:'track',admin:'admin'}[page]) + ' · Puffberry';
 document.documentElement.dir = ['ar','he','fa','ur'].includes(lang) ? 'rtl' : 'ltr';
 if (!$('#language').querySelector(`option[value="${lang}"]`)) { const option = document.createElement('option');option.value=lang;option.textContent=lang.toUpperCase();$('#language').insertBefore(option,$('#language').lastElementChild); }
 $$('[data-t]').forEach(node => node.textContent = t(node.dataset.t));
 $$('[data-aria]').forEach(node => node.setAttribute('aria-label',t(node.dataset.aria)));
 $('#language').value = lang;$('#language').setAttribute('aria-label',t('language'));
 $('#open-cart').setAttribute('aria-label',t('cart'));
 $$('nav a').forEach(a => {const active=(page==='home' && a.dataset.t==='home')||(page==='shop'&&a.dataset.t==='shop')||(page==='tracking'&&a.dataset.t==='track');a.classList.toggle('active',active);if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
 if(catalogue.length){if($('.hero-pastry'))$('.hero-pastry').alt=nameOf(product('croissant'));if($('.story-image img'))$('.story-image img').alt=nameOf(product('tresse'));renderProducts();renderCart();if(activeOrder)renderTracking(activeOrder);if(adminToken)renderAdmin();}
}
async function api(path, options = {}) {
 if(catalogueOnly && path.startsWith('/api/')) throw new Error('ordersUnavailable');
 try {
  const response = await fetch(path.startsWith('/api/') ? apiBase + path : path, {cache:'no-store',...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});
  let body; try { body=await response.json(); } catch { throw new Error('offline'); }
  if(!response.ok) throw new Error(body.error || 'genericError');
  return body;
 } catch (e) { if(e instanceof TypeError) throw new Error('offline'); throw e; }
}
function showError(e, target) { const text = t(e.message); if(target) target.textContent=text; else toast(text); }
function renderProducts() {
 const grid=$('#product-grid');if(!grid)return;
 const list=catalogue.filter(p=>filter==='all'||p.category===filter);
 grid.innerHTML=list.map(p=>`<article class="product-card" data-id="${p.id}"><div class="product-visual"><img class="product-photo" src="${p.images[0]}" alt="${escapeHTML(nameOf(p))}" loading="lazy"><div class="gallery-controls"><button class="icon-button gallery-prev" aria-label="${t('previous')}">‹</button><span class="gallery-count">1 / ${p.images.length}</span><button class="icon-button gallery-next" aria-label="${t('next')}">›</button></div></div><div class="product-info"><div class="product-top"><h3>${escapeHTML(nameOf(p))}</h3><span class="product-price">${money(p.price)}</span></div><button class="product-add" data-add="${p.id}"><span>${t('add')}</span><span aria-hidden="true">＋</span></button></div></article>`).join('');
 $$('.product-card',grid).forEach(card=>{
  let angle=0,busy=false;const p=product(card.dataset.id),img=$('.product-photo',card);
  const cycle=direction=>{if(busy)return;busy=true;angle=(angle+direction+p.images.length)%p.images.length;img.classList.add('changing');setTimeout(()=>{img.src=p.images[angle];$('.gallery-count',card).textContent=`${angle+1} / ${p.images.length}`;img.classList.remove('changing');busy=false;},150);};
  $('.gallery-prev',card).onclick=()=>cycle(-1);$('.gallery-next',card).onclick=()=>cycle(1);
  $('.product-add',card).onclick=e=>addToCart(p.id,img,e.currentTarget);
 });
}
function flyToBasket(img) {
 if(motionPaused||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const from=img.getBoundingClientRect(),to=$('#open-cart').getBoundingClientRect();const clone=img.cloneNode();clone.className='flying-photo';clone.setAttribute('aria-hidden','true');Object.assign(clone.style,{left:`${from.left}px`,top:`${from.top}px`,width:`${from.width}px`,height:`${from.height}px`});document.body.append(clone);
 const animation=clone.animate([{transform:'translate(0,0) scale(1)',opacity:1},{transform:`translate(${to.left+to.width/2-from.left-from.width/2}px,${to.top+to.height/2-from.top-from.height/2}px) scale(.08) rotate(14deg)`,opacity:.3}],{duration:650,easing:'cubic-bezier(.25,.6,.4,1)'});
 animation.onfinish=()=>{clone.remove();$('#open-cart').classList.remove('bump');void $('#open-cart').offsetWidth;$('#open-cart').classList.add('bump');};
}
function addToCart(id,img) {
 if((cart[id]||0)>=30||count()>=60)return toast(t('limit'));
 cart[id]=(cart[id]||0)+1;saveStore('cd-cart',cart);renderCart();flyToBasket(img);toast(`${nameOf(product(id))} · ${t('added')}`);
}
function emptyMarkup() { return `<div class="empty">${basketSVG}<p>${t('empty')}</p><a class="under-link" href="./boutique.html">${t('discover')}</a></div>`; }
function lineMarkup() { return catalogue.filter(p=>cart[p.id]>0).map(p=>`<div class="basket-line" data-item="${p.id}"><img src="${p.images[0]}" alt="${escapeHTML(nameOf(p))}"><div><p class="line-name">${escapeHTML(nameOf(p))}</p><p class="line-unit">${money(p.price)} / ${t('item')}</p><div class="quantity-control"><button data-change="-1" aria-label="${t('decrease')} — ${escapeHTML(nameOf(p))}">−</button><span aria-label="${t('quantity')}">${cart[p.id]}</span><button data-change="1" aria-label="${t('increase')} — ${escapeHTML(nameOf(p))}" ${(cart[p.id]>=30||count()>=60)?'disabled':''}>+</button></div></div><div class="line-end"><strong>${money(p.price*cart[p.id])}</strong><button class="remove" data-remove="${p.id}">${t('remove')}</button></div></div>`).join(''); }
function renderCart() {
 $('#cart-count').textContent=count();$('#cart-total').textContent=money(total());
 $('#cart-lines').innerHTML=count()?lineMarkup():emptyMarkup();
 $('#cart-checkout').setAttribute('aria-disabled',String(!count()));$('#cart-checkout').tabIndex=count()?0:-1;
 if($('#checkout-lines')){ $('#checkout-lines').innerHTML=count()?lineMarkup():emptyMarkup();$('#checkout-total').textContent=money(total());$('#to-payment').disabled=catalogueOnly||!count();$('#place-order').disabled=catalogueOnly||!count();if(!count())showReview();}
 $$('.basket-line').forEach(line=>{
  $$('[data-change]',line).forEach(button=>button.onclick=()=>{const id=line.dataset.item;const delta=Number(button.dataset.change);if(delta>0&&(cart[id]>=30||count()>=60))return toast(t('limit'));const area=line.closest('#checkout-lines') || $('#cart-lines');cart[id]+=delta;if(cart[id]<=0)delete cart[id];saveStore('cd-cart',cart);renderCart();const selector=`[data-item="${id}"] [data-change="${delta}"]`;$(selector,area)?.focus();});
  $('[data-remove]',line).onclick=()=>{delete cart[line.dataset.item];saveStore('cd-cart',cart);renderCart();};
 });
}
function showReview(){if(!$('#review-panel'))return;$('#review-panel').hidden=false;$('#payment-panel').hidden=true;$('#review-step').classList.add('current');$('#payment-step').classList.remove('current');}
function showPayment(){if(catalogueOnly||!count())return;$('#review-panel').hidden=true;$('#payment-panel').hidden=false;$('#review-step').classList.remove('current');$('#payment-step').classList.add('current');$('#customer-name').focus();}
async function submitOrder(event) {
 event.preventDefault();if(catalogueOnly)return toast(t('ordersUnavailable'));
 const button=$('#place-order');if(button.disabled)return;
 if(!count())return toast(t('nothing'));
 button.disabled=true;button.textContent=t('placing');$('#form-error').textContent='';
 try {
  if(!globalThis.crypto?.subtle || !globalThis.crypto?.randomUUID)throw new Error('secureRequired');
  const data=Object.fromEntries(new FormData(event.currentTarget));data.items=Object.entries(cart).map(([id,quantity])=>({id,quantity})).sort((a,b)=>a.id.localeCompare(b.id));
  const serialized=JSON.stringify(data);const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serialized));const fingerprint=Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
  if(!draft||draft.fingerprint!==fingerprint){draft={id:crypto.randomUUID(),token:crypto.randomUUID(),fingerprint};if(!saveStore('cd-draft',draft))return;}
  const order=await api('/api/orders',{method:'POST',body:serialized,headers:{'Idempotency-Key':draft.id,'X-Order-Token':draft.token}});
  const saved={id:order.id,token:draft.token};savedOrders=savedOrders.filter(o=>o.id!==order.id);savedOrders.push(saved);
  if(!saveStore('cd-orders',savedOrders))return;
  cart={};saveStore('cd-cart',cart);saveStore('cd-draft',null);location.href='./suivi.html#'+encodeURIComponent(order.id);
 }catch(e){showError(e,$('#form-error'));}finally{button.disabled=!count();button.textContent=t('place');}
}
async function loadTracking(id, silent=false) {
 if(catalogueOnly){$('#tracking-content').innerHTML=`<section class="panel"><p>${escapeHTML(t('ordersUnavailable'))}</p><a class="under-link" href="./boutique.html">${t('discover')}</a></section>`;return;}
 const saved=savedOrders.find(o=>o.id===id)||savedOrders.at(-1);
 if(!saved){$('#tracking-content').innerHTML=`<section class="panel">${emptyMarkup()}<p>${t('noOrder')}</p></section>`;return;}
 if(!silent)$('#tracking-content').innerHTML=`<p role="status">${t('loading')}</p>`;
 try {const order=await api('/api/orders/'+encodeURIComponent(saved.id),{headers:{'X-Order-Token':saved.token}});activeOrder=order;renderTracking(order);}
 catch(e){if(silent)toast(t(e.message));else $('#tracking-content').innerHTML=`<section class="panel"><p class="error" role="alert">${escapeHTML(t(e.message))}</p><button class="button" id="retry-tracking">${t('refresh')}</button></section>`;$('#retry-tracking')?.addEventListener('click',()=>loadTracking(saved.id));}
}
function renderTracking(order) {
 if(page!=='tracking')return;
 const statusIndex=['waiting','preparing','ready','completed'].indexOf(order.status);
 $('#tracking-content').innerHTML=`<div class="tracking-toolbar"><label>${t('savedOrders')} <select id="order-select" class="notranslate">${savedOrders.map(o=>`<option value="${escapeHTML(o.id)}" ${o.id===order.id?'selected':''}>${escapeHTML(o.id)}</option>`).join('')}</select></label><button class="text-button" id="refresh-tracking">${t('refresh')}</button></div><section class="panel tracking-card"><div class="success-symbol" aria-hidden="true">${order.status==='cancelled'?'×':'✓'}</div><div class="tracking-top"><div><p class="eyebrow">${t('reference')}</p><h2 class="reference notranslate">${escapeHTML(order.id)}</h2></div><span class="badge">${t(order.status)}</span></div><p>${t('receivedText')}</p>${statusIndex>=0?`<ol class="progress-steps">${['waiting','preparing','ready','completed'].map((s,i)=>`<li class="${i<=statusIndex?'done':''}" ${i===statusIndex?'aria-current="step"':''}>${t(s)}</li>`).join('')}</ol>`:''}${order.position?`<div class="queue"><span class="queue-number">${order.position}</span><div><strong>${t('position')}</strong><p>${t('ahead')}</p></div></div><p class="fine">${t('queueInfo')}</p>`:''}<div>${order.items.map(item=>`<div class="order-details"><span>${item.quantity} × ${escapeHTML(product(item.id)?nameOf(product(item.id)):item.id)}</span><strong>${money(item.price*item.quantity)}</strong></div>`).join('')}</div><div class="total-box"><strong>${t('total')}</strong><strong>${money(order.total)}</strong></div><div class="order-details"><span>${t(order.method)}</span><span class="badge">${t(order.payment)}</span></div>${order.method==='interac'&&order.payment!=='paid'&&order.status!=='cancelled'?`<div class="transfer-box notranslate"><h3>${t('interac')}</h3><p>${t('recipient')} : <strong>${escapeHTML(config.interac.recipient)}</strong></p><p>${t('transferEmail')} : <strong>${escapeHTML(config.interac.email)}</strong> <button class="text-button" data-copy="email">${t('copy')}</button></p><p>${t('reference')} : <strong>${escapeHTML(order.id)}</strong> <button class="text-button" data-copy="reference">${t('copy')}</button></p><p class="fine">${t('transferNote')}</p></div>`:''}<p class="fine">${t('lastUpdate')} : ${new Date().toLocaleTimeString(lang)} </p><a class="under-link" href="./boutique.html">${t('continue')}</a></section>`;
 $('#order-select').onchange=e=>{location.hash=e.target.value;loadTracking(e.target.value);};$('#refresh-tracking').onclick=()=>loadTracking(order.id,true);
 $$('[data-copy]').forEach(b=>b.onclick=async()=>{try{await navigator.clipboard.writeText(b.dataset.copy==='email'?config.interac.email:order.id);toast(t('copied'));}catch{toast(t('copyFail'));}});
}
async function loadAdmin() {
 if(catalogueOnly)return toast(t('ordersUnavailable'));
 if(!adminToken || adminBusy)return;
 const token=adminToken;adminBusy=true;
 try {
  const data=await api('/api/admin/orders',{headers:{Authorization:'Bearer '+token}});
  if(adminToken!==token)return;
  adminOrders=data.orders;adminUpdated=new Date();
  $('#admin-login').hidden=true;$('#admin-board').hidden=false;$('#admin-error').textContent='';renderAdmin();
  if(!adminRefreshTimer)adminRefreshTimer=setInterval(()=>{if(!document.hidden&&adminToken)loadAdmin();},20000);
 } catch(e){
  if(adminToken!==token)return;
  showError(e,$('#admin-error'));
  if(e.message==='unauthorized')logoutAdmin();
 } finally {adminBusy=false;}
}
function logoutAdmin(){
 adminToken='';adminOrders=[];adminUpdated=null;clearInterval(adminRefreshTimer);adminRefreshTimer=null;
 $('#admin-orders').replaceChildren();$('#admin-summary').replaceChildren();$('#admin-results').textContent='';$('#admin-updated').textContent='';
 $('#admin-board').hidden=true;$('#admin-login').hidden=false;
}
function renderAdmin() {
 const query=($('#order-search')?.value||'').trim().toLocaleLowerCase();
 const status=$('#order-status')?.value||'all';
 const list=adminOrders.filter(o=>(adminFilter==='active'?['waiting','preparing','ready'].includes(o.status):['completed','cancelled'].includes(o.status)) && (status==='all'||o.status===status) && (!query||[o.id,o.name,o.email].some(v=>String(v||'').toLocaleLowerCase().includes(query))));
 $('#admin-summary').innerHTML=['waiting','preparing','ready'].map(state=>`<div class="admin-stat"><span>${t(state)}</span><strong>${adminOrders.filter(o=>o.status===state).length}</strong></div>`).join('');
 $('#admin-results').textContent=`${list.length} ${t('ordersShown')}`;
 $('#admin-updated').textContent=adminUpdated?`${t('lastUpdate')} : ${adminUpdated.toLocaleTimeString(lang)}`:'';
 $('#admin-orders').innerHTML=list.length?list.map(o=>`<article class="panel admin-order notranslate"><div class="tracking-top"><h2>${escapeHTML(o.id)} <span class="badge">${t(o.status)}</span></h2><strong>${money(o.total)}</strong></div><p>${escapeHTML(o.name)} · ${escapeHTML(o.email)}<br>${new Date(o.created*1000).toLocaleString(lang)} · ${t(o.method)} · ${t(o.payment)}${o.position?` · ${t('position')} ${o.position}`:''}</p><p>${o.items.map(i=>`${i.quantity} × ${escapeHTML(product(i.id)?nameOf(product(i.id)):i.id)}`).join(' · ')}</p>${o.note?`<p>${escapeHTML(o.note)}</p>`:''}<div class="admin-actions">${o.status==='waiting'?`<button class="button" data-status="preparing" data-id="${o.id}">${t('start')}</button>`:''}${o.status==='preparing'?`<button class="button" data-status="ready" data-id="${o.id}">${t('readyAction')}</button>`:''}${o.status==='ready'?`<button class="button" data-status="completed" data-id="${o.id}" ${o.payment!=='paid'?'disabled':''}>${t('finish')}</button>`:''}${o.payment!=='paid'&&o.status!=='cancelled'?`<button class="button light" data-paid="${o.id}">${t('paidAction')}</button>`:''}${['waiting','preparing','ready'].includes(o.status)?`<button class="text-button" data-status="cancelled" data-id="${o.id}">${t('cancel')}</button>`:''}</div></article>`).join(''):`<p>${t(query||status!=='all'?'noMatchingOrders':'noOrders')}</p>`;
 $$('[data-status]').forEach(b=>b.onclick=()=>{if(b.dataset.status==='cancelled'&&!confirm(t('confirmCancel')))return;updateOrder(b.dataset.id,{status:b.dataset.status},b);});
 $$('[data-paid]').forEach(b=>b.onclick=()=>{if(confirm(t('confirmPaid')))updateOrder(b.dataset.paid,{payment:'paid'},b);});
}
async function updateOrder(id,change,button){button.disabled=true;try{await api('/api/admin/orders/'+encodeURIComponent(id),{method:'POST',headers:{Authorization:'Bearer '+adminToken},body:JSON.stringify(change)});await loadAdmin();}catch(e){showError(e,$('#admin-error'));button.disabled=false;}}
$('#open-cart').onclick=()=>$('#cart-dialog').showModal();
$$('.close-dialog').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$$('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();}}));
$('#language').onchange=e=>{if(e.target.value==='more'){e.target.value=lang;$('#translation-dialog').showModal();return;}lang=e.target.value;saveStore('cd-language',lang);translate();if(page==='tracking'&&!activeOrder)loadTracking();};
const autoLanguages = {ar:'العربية',bg:'Български',bn:'বাংলা',cs:'Čeština',da:'Dansk',de:'Deutsch',el:'Ελληνικά',es:'Español',fi:'Suomi',he:'עברית',hi:'हिन्दी',hr:'Hrvatski',hu:'Magyar',id:'Bahasa Indonesia',it:'Italiano',ja:'日本語',kn:'ಕನ್ನಡ',ko:'한국어',lt:'Lietuvių',mr:'मराठी',nl:'Nederlands',no:'Norsk',pl:'Polski',pt:'Português',ro:'Română',ru:'Русский',sk:'Slovenčina',sl:'Slovenščina',sv:'Svenska',sw:'Kiswahili',ta:'தமிழ்',te:'తెలుగు',th:'ไทย',tr:'Türkçe',uk:'Українська',vi:'Tiếng Việt',zh:'中文','zh-Hant':'中文（繁體）'};
function populateAutoLanguages(languages) {
 $('#auto-language').replaceChildren(...Object.entries(languages).map(([code,name])=>{const option=document.createElement('option');option.value=code;option.textContent=name;return option;}));
}
populateAutoLanguages(autoLanguages);
$('#enable-translation').onclick=async()=>{
 const target=$('#auto-language').value,button=$('#enable-translation'),message=$('#translation-message');
 button.disabled=true;message.textContent=t('loading');
 let translator;
 try {
  let messages;
  if (translations[target]) messages=translations[target];
  else if ('Translator' in window) {
   const availability=await Translator.availability({sourceLanguage:'en',targetLanguage:target});
   if(availability==='unavailable')throw new Error('translationFail');
   translator=await Translator.create({sourceLanguage:'en',targetLanguage:target,monitor(m){m.addEventListener('downloadprogress',e=>{message.textContent=`${t('loading')} ${Math.round(e.loaded*100)}%`;});}});
   messages={};const source={...translations.en,...Object.fromEntries(catalogue.map(p=>['product_'+p.id,p.name.en]))};const entries=Object.entries(source);
   for(let i=0;i<entries.length;i++){const [key,value]=entries[i];messages[key]=await translator.translate(value);message.textContent=`${t('loading')} ${i+1} / ${entries.length}`;}
  } else if(config.translation?.enabled){messages=(await api('/api/translations/'+encodeURIComponent(target))).messages;}
  else throw new Error('translationFail');
  if(!messages || !Object.values(messages).every(v=>typeof v==='string'))throw new Error('translationFail');
  // A remote translation is plain text, never executable markup.
  messages=Object.fromEntries(Object.entries(messages).map(([key,value])=>[key,value.replace(/[<>]/g,'')]));
  translations[target]=messages;lang=target;saveStore('cd-auto-translation',{lang:target,messages,version:2});saveStore('cd-language',lang);translate();message.textContent='';$('#translation-dialog').close();
 }catch(e){
  if(config.translation?.enabled) {
   try {const result=await api('/api/translations/'+encodeURIComponent(target));const messages=Object.fromEntries(Object.entries(result.messages).map(([k,v])=>[k,String(v).replace(/[<>]/g,'')]));translations[target]=messages;lang=target;saveStore('cd-auto-translation',{lang,messages,version:2});saveStore('cd-language',lang);translate();$('#translation-dialog').close();} catch {message.textContent=t('translationFail');}
  }else message.textContent=t('translationFail');
 }finally{translator?.destroy();button.disabled=false;}
};
$$('[data-filter]').forEach(b=>b.onclick=()=>{filter=b.dataset.filter;$$('[data-filter]').forEach(x=>{const selected=x===b;x.classList.toggle('selected',selected);x.setAttribute('aria-pressed',String(selected));});renderProducts();});
$('#motion-toggle')?.addEventListener('click',e=>{motionPaused=!motionPaused;document.body.classList.toggle('motion-paused',motionPaused);e.currentTarget.textContent=t(motionPaused?'play':'pause');});
$('#to-payment')?.addEventListener('click',showPayment);$('#back-review')?.addEventListener('click',showReview);$('#review-step')?.addEventListener('click',showReview);$('#order-form')?.addEventListener('submit',submitOrder);
$('#admin-login')?.addEventListener('submit',e=>{e.preventDefault();adminToken=$('#admin-key').value;$('#admin-key').value='';loadAdmin();});
$('#admin-refresh')?.addEventListener('click',loadAdmin);$('#logout')?.addEventListener('click',logoutAdmin);
$('#order-search')?.addEventListener('input',renderAdmin);
$('#order-status')?.addEventListener('change',renderAdmin);
$$('[data-admin-filter]').forEach(b=>b.onclick=()=>{adminFilter=b.dataset.adminFilter;$('#order-status').value='all';$$('[data-admin-filter]').forEach(x=>x.classList.toggle('selected',x===b));renderAdmin();});
window.addEventListener('storage',e=>{if(e.key==='cd-cart'){const value=readStore('cd-cart',{});cart={};for(const p of catalogue){const n=value?.[p.id];if(Number.isInteger(n)&&n>0&&n<=30&&count()+n<=60)cart[p.id]=n;}renderCart();}});
async function init(){
 if(catalogueOnly)setupCatalogueMode();
 translate();
 try{config=catalogueOnly?{products:await api('./catalogue.json'),interac:{enabled:false},translation:{enabled:false}}:await api('/api/catalogue');catalogue=config.products;const clean={};let units=0;for(const p of catalogue){const n=cart[p.id];if(Number.isInteger(n)&&n>0&&n<=30&&units+n<=60){clean[p.id]=n;units+=n;}}cart=clean;translate();if($('#interac-option'))$('#interac-option').hidden=!config.interac.enabled;
 if(config.translation?.enabled){api('/api/languages').then(data=>populateAutoLanguages(Object.fromEntries(data.languages.map(l=>[l.code,l.name])))).catch(()=>{});}
 if(page==='tracking'){await loadTracking(decodeURIComponent(location.hash.slice(1)));trackingTimer=setInterval(()=>{if(!document.hidden&&activeOrder&&['waiting','preparing','ready'].includes(activeOrder.status))loadTracking(activeOrder.id,true);},20000);}
 }catch(e){const grid=$('#product-grid');if(grid)grid.innerHTML=`<div class="panel"><p class="error">${escapeHTML(t(catalogueOnly?'catalogueRetry':'offline'))}</p><p>${t(catalogueOnly?'catalogueRetry':'serverRequired')}</p></div>`;$('#to-payment')&&( $('#to-payment').disabled=true);toast(t(catalogueOnly?'catalogueRetry':'offline'));}
}
function setupCatalogueMode() {
 const notice=document.createElement('p');notice.className='catalogue-notice';notice.dataset.t='catalogueNotice';
 $('.header').after(notice);
 const relabel=(selector,key)=>$$(selector).forEach(n=>n.dataset.t=key);
 relabel('[data-t="checkout"]','basketReview');
 if(page==='payment'){
  relabel('[data-t="paymentTitle"]','basketReview');
  relabel('[data-t="paymentIntro"]','basketIntro');
  relabel('[data-t="verifyText"]','ordersUnavailable');
  $('.steps').hidden=true;$('#to-payment').hidden=true;
  $('[data-t="checkoutHint"]').hidden=true;
  $$('#order-form input, #order-form textarea, #order-form button').forEach(n=>n.disabled=true);
 }
 if(page==='tracking'){
  relabel('[data-t="trackingTitle"]','trackingUnavailable');
  relabel('[data-t="trackingText"]','ordersUnavailable');
 }
 if(page==='admin'){
  $('#admin-login').hidden=true;$('#admin-unavailable').hidden=false;
  relabel('[data-t="adminIntro"]','adminOverview');
 }
}
init();


