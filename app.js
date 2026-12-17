'use strict';
const $ = (q, root = document) => root.querySelector(q);
const $$ = (q, root = document) => [...root.querySelectorAll(q)];
const page = document.body.dataset.page;
const apiBase = (window.CROISS_CONFIG?.apiBase || '').replace(/\/$/, '');
const catalogueOnly = window.CROISS_CONFIG?.mode === 'catalogue' && !apiBase;
function readStore(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
function saveStore(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { toast(t('storageWarning')); return false; } }
let lang = readStore('cd-language', 'fr');
if (typeof lang !== 'string' || !/^[a-z]{2,3}(-[A-Za-z]+)?$/.test(lang)) lang='fr';
if (!Object.hasOwn(translations,lang)) {
 const cached=readStore('pb-locale-v6-'+lang,null);
 if(cached?.cart)try{translations[lang]=safeMessages(cached);}catch{}
}
if (!Object.hasOwn(translations,lang)) lang='fr';
let cart = readStore('cd-cart', {});
if (!cart || typeof cart !== 'object' || Array.isArray(cart)) cart = {};
let catalogue = [], config = {}, filter = 'all', motionPaused = false, adminToken = '', adminFilter = 'active', adminOrders = [], activeOrder = null, trackingTimer;
let adminRefreshTimer, adminUpdated = null, adminBusy = false;
let savedOrders = readStore('cd-orders', []);
if (!Array.isArray(savedOrders)) savedOrders = [];
savedOrders = savedOrders.filter(x => x && typeof x.id === 'string' && typeof x.token === 'string');
let draft = readStore('cd-draft', null);
const t = key => translations[lang][key] || translations.fr[key] || key;

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const product = id => catalogue.find(p => p.id === id);

let preferences = {known:[], other:''};
try {
 const saved = JSON.parse(sessionStorage.getItem('pb-allergies'));
 if (Array.isArray(saved?.known) && typeof saved.other === 'string') preferences=saved;
} catch {}
const choices = new Map();
const angles = new Map();
const formats = new Map();
let submitting = false;
function money(cents) {
 if (!formats.has(lang)) formats.set(lang,new Intl.NumberFormat(({fr:'fr-CA',en:'en-CA'})[lang]||lang,{style:'currency',currency:'CAD'}));
 return formats.get(lang).format(cents/100);
}
function localText(value,key) {
 return value?.[lang] || translations[lang][key] || value?.en || value?.fr || '';
}
const nameOf=p=>localText(p.name,'product_'+p.id);
const drinks=()=>config.offers?.drinks || [];
const drinkById=id=>drinks().find(d=>d.id===id);
const drinkName=d=>localText(d.name,'drink_'+d.id);
const keyFor=(id,drink)=>drink ? id+'~'+drink : id;
function lines() {
 return Object.entries(cart).map(([key,quantity])=>{
  const [id,drinkId]=key.split('~');
  const p=product(id), drink=drinkById(drinkId);
  return {key,id,p,quantity,drink,unit:p.price+(drink?.price||0)};
 });
}
const count=()=>Object.values(cart).reduce((a,b)=>a+b,0);
const productCount=id=>lines().filter(row=>row.id===id).reduce((n,row)=>n+row.quantity,0);
function discount() {
 const b=config.offers?.bundle;
 if (!b) return 0;
 const eligible=lines().filter(row=>b.products.includes(row.id)).reduce((n,row)=>n+row.quantity,0);
 return Math.floor(eligible/b.quantity)*(product(b.products[0]).price*b.quantity-b.price);
}
const total=()=>lines().reduce((sum,row)=>sum+row.quantity*row.unit,0)-discount();
function restoreCart(value) {
 cart={};
 if(!value || typeof value!=='object' || Array.isArray(value)) return;
 for(const [key,n] of Object.entries(value)){
  const [id,drink]=key.split('~');
  if(!product(id) || key!==keyFor(id,drink) || (drink&&!drinkById(drink)) || !Number.isInteger(n) || n<=0) continue;
  if(n+productCount(id)<=30 && n+count()<=60)cart[key]=n;
 }
}
function allergyText(p,drink) {
 if(!preferences.known.length && !preferences.other) return '';
 const notices=[];
 for(const food of [p,drink].filter(Boolean)){
  const c=food.composition||{}, name=food===p?nameOf(p):drinkName(food);
  for(const [codes,label] of [[c.contains,'contains'],[c.mayContain,'mayContain'],[c.flavour?[c.flavour]:[],'namedFlavour']]){
   const hits=(codes||[]).filter(code=>preferences.known.includes(code));
   if(hits.length) notices.push(name+' · '+t(label)+' '+hits.map(code=>t('allergy_'+code)).join(', ')+'.');
  }
  if(!c.verified || preferences.other) notices.push(name+' · '+t('checkAllergens'));
 }
 return notices.join(' ');
}
function warnings(p,drink) {
 const msg=allergyText(p,drink);
 return msg?`<p class="food-warning" role="status">${escapeHTML(msg)}</p>`:'';
}
function updatePreferences(){
 try{sessionStorage.setItem('pb-allergies',JSON.stringify(preferences));}catch{}
 renderProducts();renderCart();
}
function renderPreferences(){
 const options=$('#allergy-options');
 if(!options)return;
 // Keep an earlier declaration editable until the customer removes it.
 const previous=(config.offers.otherAllergens||[]).filter(code=>preferences.known.includes(code));
 const visible=[...config.offers.allergens,...previous];
 options.innerHTML=visible.map(code=>`<label><input type="checkbox" value="${code}" ${preferences.known.includes(code)?'checked':''}> ${escapeHTML(t('allergy_'+code))}</label>`).join('');
 options.onchange=({target})=>{
  preferences.known=$$('input:checked',options).map(input=>input.value);
  if(previous.includes(target.value)&&!target.checked)target.closest('label').remove();
  updatePreferences();
 };
 const other=$('#other-allergy');
 other.value=preferences.other;
 other.oninput=()=>{preferences.other=other.value;updatePreferences();};
 $('#clear-allergies').onclick=()=>{preferences={known:[],other:''};renderPreferences();updatePreferences();};
}
function gallery(p){
 const i=angles.get(p.id)||0;
 return `<div class="product-visual"><img class="product-photo" loading="lazy" width="1000" height="1000" src="${p.images[i]}" alt="${escapeHTML(nameOf(p))}"><div class="gallery-controls"><button class="icon-button" data-angle="-1" aria-label="${t('previous')}">‹</button><span class="gallery-count">${i+1} / ${p.images.length}</span><button class="icon-button" data-angle="1" aria-label="${t('next')}">›</button></div></div>`;
}
function drinkOptions(selected){
 return drinks().map(d=>`<option value="${d.id}" ${selected===d.id?'selected':''}>${escapeHTML(drinkName(d))} (+${money(d.price)})</option>`).join('');
}
function ingredients(food) {
 const items=localText(food.composition?.ingredients,'ingredients_'+food.id);
 const ingredientsText=Array.isArray(items)?items.join(', '):items;
 const note=localText(food.composition?.ingredientNote,'ingredientNote_'+food.id);
 return escapeHTML(ingredientsText||t('unknownIngredients'))+(note?'<br><small>'+escapeHTML(note)+'</small>':'');
}
function detailCard(p){
 const choice=choices.get(p.id)||{formula:'A',drink:''};
 const b=choice.formula==='B', d=b?drinkById(choice.drink):null;
 return `<article class="menu-product" id="${p.slug}" data-id="${p.id}">${gallery(p)}
  <div class="menu-copy"><h2>${escapeHTML(nameOf(p))}</h2>
  <p>${escapeHTML(localText(p.description,'description_'+p.id))}</p>
  <p class="recipe"><strong>${t('ingredients')}</strong><br>${ingredients(p)}</p>
  <fieldset class="formula"><legend>${t('formula')}</legend>${['A','B'].map(v=>`<label><input type="radio" name="formula-${p.id}" value="${v}" ${v===choice.formula?'checked':''}>${t('option'+v)}</label>`).join('')}</fieldset>
  <div class="drink-field" ${b?'':'hidden'}><label>${t('drink')}<select data-drink><option value="">${t('chooseDrink')}</option>${drinkOptions(choice.drink)}</select></label>${config.offers.drinksProvisional?`<small>${t('sampleDrinks')}</small>`:''}${d?`<small>${t('ingredients')} · ${ingredients(d)}</small>`:''}</div>
  ${warnings(p,d)}<button class="button add-detail" data-add="${p.id}" ${b&&!d?'disabled':''}>${t('add')} <strong>${b&&!d?'':money(p.price+(d?.price||0))}</strong></button></div></article>`;
}
function renderProducts(){
 const grid=$('#product-grid'), details=$('#product-details');
 if(!grid&&!details)return;
 const host=details || grid;
 if(details){
  $('#product-jumps').innerHTML=catalogue.map(p=>`<a href="#${p.slug}">${escapeHTML(nameOf(p))}</a>`).join('');
  host.innerHTML=catalogue.map(detailCard).join('');
 }else{
  host.innerHTML=catalogue.filter(p=>filter==='all'||p.category===filter).map(p=>`<article class="product-card" data-id="${p.id}">${gallery(p)}<div class="product-info"><div class="product-top"><h3><a href="./produits.html#${p.slug}">${escapeHTML(nameOf(p))}</a></h3><span class="product-price">${money(p.price)}</span></div><a class="under-link product-config" href="./produits.html#${p.slug}">${t('seeOptions')}</a>${warnings(p)}<button class="product-add" data-add="${p.id}"><span>${t('quickAdd')}</span><span aria-hidden="true">＋</span></button></div></article>`).join('');
 }
 host.onclick=e=>{
  const button=e.target.closest('button'); if(!button)return;
  const card=button.closest('[data-id]'),p=product(card.dataset.id),img=$('img',card);
  if(button.hasAttribute('data-angle')){
   const i=((angles.get(p.id)||0)+Number(button.dataset.angle)+p.images.length)%p.images.length;
   angles.set(p.id,i);img.src=p.images[i];$('.gallery-count',card).textContent=`${i+1} / ${p.images.length}`;return;
  }
  if(button.hasAttribute('data-add'))addToCart(p.id,details&&choices.get(p.id)?.formula==='B'?choices.get(p.id).drink:'',img);
 };
 host.onchange=e=>{
  const card=e.target.closest('[data-id]');if(!card)return;
  const p=product(card.dataset.id), formula=$('input:checked',card)?.value;
  if(!formula)return;
  const drink=formula==='B'?$('select',card).value:'';
  choices.set(p.id,{formula,drink});const wasSelect=e.target.tagName==='SELECT';
  card.outerHTML=detailCard(p);
  const newCard=document.getElementById(p.slug);
  $(wasSelect?'select':'input:checked',newCard)?.focus({preventScroll:true});
 };
}
function addToCart(id,drink,img){
 if(count()>=60||productCount(id)>=30)return toast(t('limit'));
 const key=keyFor(id,drink);cart[key]=(cart[key]||0)+1;
 saveStore('cd-cart',cart);renderCart();flyToBasket(img);toast(nameOf(product(id))+' · '+t('added'));
}
function emptyMarkup(){return `<div class="empty">${basketSVG}<p>${t('empty')}</p><a href="./produits.html" class="under-link">${t('discover')}</a></div>`;}
function lineMarkup(){
 return lines().map(({key,p,quantity,drink,unit})=>`<div class="basket-line" data-item="${key}"><img src="${p.images[0]}" alt=""><div><p class="line-name">${escapeHTML(nameOf(p))}</p><label class="line-formula">${t('formula')}<select data-edit aria-label="${t('formula')} · ${escapeHTML(nameOf(p))}"><option value="">${t('optionA')}</option>${drinks().map(d=>`<option value="${d.id}" ${d.id===drink?.id?'selected':''}>B · ${escapeHTML(drinkName(d))} (+${money(d.price)})</option>`).join('')}</select></label>
 <p class="line-unit">${money(unit)} / ${t('item')}</p><div class="quantity-control"><button data-change="-1" aria-label="${t('decrease')}">−</button><span>${quantity}</span><button data-change="1" aria-label="${t('increase')}" ${count()>=60||productCount(p.id)>=30?'disabled':''}>+</button></div></div><div class="line-end"><strong>${money(unit*quantity)}</strong><button class="remove" data-remove>${t('remove')}</button></div>${warnings(p,drink)}</div>`).join('');
}
function renderCart(){
 const n=count(), amount=money(total()), markup=n?lineMarkup():emptyMarkup();
 $('#cart-count').textContent=n;$('#cart-total').textContent=amount;
 const checkout=$('#cart-checkout');
 checkout.setAttribute('aria-disabled',String(!n));
 checkout.onclick=e=>{if(!n)e.preventDefault();};
 checkout.tabIndex=n?0:-1;
 for(const area of [$('#cart-lines'),$('#checkout-lines')].filter(Boolean)){
  area.innerHTML=markup;
  if(n && config.offers.drinksProvisional && lines().some(row=>row.drink)){const info=document.createElement('small');info.className='fine';info.textContent=t('sampleDrinks');area.append(info);}
  area.onclick=e=>{
   const button=e.target.closest('button'),row=button?.closest('[data-item]');
   if(!row||submitting)return;const key=row.dataset.item;
   if(button.hasAttribute('data-remove'))delete cart[key];
   else if(button.hasAttribute('data-change')){
    cart[key]+=Number(button.dataset.change);
    if(cart[key]<=0)delete cart[key];
   }else return;
   saveStore('cd-cart',cart);renderCart();area.querySelector(`[data-item="${key}"] [data-change="${button.dataset.change}"]`)?.focus({preventScroll:true});
  };
  area.onchange=e=>{
   if(!e.target.hasAttribute('data-edit')||submitting)return;
   const key=e.target.closest('[data-item]').dataset.item, next=keyFor(key.split('~')[0],e.target.value);
   if(key===next)return;
   cart[next]=(cart[next]||0)+cart[key];delete cart[key];
   saveStore('cd-cart',cart);renderCart();area.querySelector(`[data-item="${next}"] select`)?.focus({preventScroll:true});
  };
 }
 for(const row of $$('[data-discount-row]')){
  row.hidden=!discount();$('[data-discount]',row).textContent='−'+money(discount());
 }
 if($('#checkout-total')){
  $('#checkout-total').textContent=amount;$('#submit-total').textContent=' · '+amount;
  $('#place-order').disabled=!n||submitting||catalogueOnly;
  const share=preferences.known.length||preferences.other.trim();
  $('#share-allergies-label').hidden=!share;
  $('#allergy-summary').textContent=share?[...preferences.known.map(c=>t('allergy_'+c)),preferences.other].filter(Boolean).join(', '):'';
 }
}
function fieldErrors(form,force=false){
 let first=null;
 for(const [id,key] of [['name','enterName'],['email','enterEmail']]){
  const field=form.elements[id],bad=!field.value.trim()||!field.validity.valid||(id==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(field.value.trim()));
  if(force||field.hasAttribute('aria-invalid')){
   field.setAttribute('aria-invalid',String(bad));$('#'+id+'-error').textContent=bad?t(key):'';
  }
  if(bad&&!first)first=field;
 }
 return first;
}
function receiptItem(i){
 const old={croissant:'oldCroissant',tresse:'oldBraid',triangle:'oldTriangle',rectangle:'oldClassic'};
 const name=i.name?localText(i.name,'product_'+i.id):t(old[i.id]||i.id);
 return escapeHTML([name,i.formula==='B'?'B · '+localText(i.drinkName,'drink_'+i.drink):i.formula==='A'?t('optionA'):''].filter(Boolean).join(' · '));
}


const basketSVG = '<svg viewBox="0 0 100 100" fill="none" aria-hidden="true"><path d="M15 38h70L74 84H26L15 38ZM29 38 50 13l21 25M36 51v20m14-20v20m14-20v20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M11 38h78" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>';
let toastTimer;
function toast(message) { const node = $('#toast'); node.textContent = message; node.classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.remove('visible'), 4200); }
function translate() {
 document.documentElement.lang = lang;
 document.title = t(catalogueOnly && page==='payment' ? 'basketReview' : {home:'home',shop:'shop',products:'productsPage',payment:'paymentTitle',tracking:'track',admin:'admin'}[page]) + ' · Puffberry';
 document.documentElement.dir = ['ar','he','fa','ur'].includes(lang) ? 'rtl' : 'ltr';
 if (!$('#language').querySelector(`option[value="${lang}"]`)) { const option = document.createElement('option');option.value=lang;option.textContent=lang.toUpperCase();$('#language').insertBefore(option,$('#language').lastElementChild); }
 $$('[data-t]').forEach(node => node.textContent = t(node.dataset.t));
 $$('[data-aria]').forEach(node => node.setAttribute('aria-label',t(node.dataset.aria)));
 $('#language').value = lang;$('#language').setAttribute('aria-label',t('language'));
 $('#open-cart').setAttribute('aria-label',t('cart'));
 $$('nav a').forEach(a => {const active=(page==='home' && a.dataset.t==='home')||(page==='shop'&&a.dataset.t==='shop')||(page==='tracking'&&a.dataset.t==='track')||(page==='products'&&a.dataset.t==='productsPage');a.classList.toggle('active',active);if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
 if(catalogue.length){if($('.hero-art'))$('.hero-art').setAttribute('aria-label',nameOf(product('croissant')));if($('.hero-pastry'))$('.hero-pastry').alt=nameOf(product('croissant'));if($('.story-image img'))$('.story-image img').alt=nameOf(product('tresse'));renderPreferences();renderProducts();renderCart();if($('#order-form'))fieldErrors($('#order-form'));if(activeOrder)renderTracking(activeOrder);if(adminToken)renderAdmin();}
}
async function api(path, options = {}) {
 if(catalogueOnly && path.startsWith('/api/')) throw new Error('ordersUnavailable');
 try {
  const response = await fetch(path.startsWith('/api/') ? apiBase + path : path, {cache:path.startsWith('/api/')?'no-store':'default',...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});
  let body; try { body=await response.json(); } catch { throw new Error('offline'); }
  if(!response.ok) throw new Error(body.error || 'genericError');
  return body;
 } catch (e) { if(e instanceof TypeError) throw new Error('offline'); throw e; }
}
function showError(e, target) { const text = t(e.message); if(target) target.textContent=text; else toast(text); }

function flyToBasket(img) {
 if(motionPaused||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const from=img.getBoundingClientRect(),to=$('#open-cart').getBoundingClientRect();const clone=img.cloneNode();clone.className='flying-photo';clone.setAttribute('aria-hidden','true');Object.assign(clone.style,{left:`${from.left}px`,top:`${from.top}px`,width:`${from.width}px`,height:`${from.height}px`});document.body.append(clone);
 const animation=clone.animate([{transform:'translate(0,0) scale(1)',opacity:1},{transform:`translate(${to.left+to.width/2-from.left-from.width/2}px,${to.top+to.height/2-from.top-from.height/2}px) scale(.08) rotate(14deg)`,opacity:.3}],{duration:650,easing:'cubic-bezier(.25,.6,.4,1)'});
 animation.onfinish=()=>{clone.remove();$('#open-cart').classList.remove('bump');void $('#open-cart').offsetWidth;$('#open-cart').classList.add('bump');};
}

async function submitOrder(event) {
 event.preventDefault();if(catalogueOnly)return toast(t('ordersUnavailable'));
 const button=$('#place-order');if(button.disabled||submitting)return;
 const invalid=fieldErrors(event.currentTarget,true);if(invalid){invalid.focus();return;}
 if(!count())return toast(t('nothing'));
 submitting=true;button.disabled=true;button.querySelector('[data-t]').textContent=t('placing');$('#form-error').textContent='';
 try {
  if(!globalThis.crypto?.subtle || !globalThis.crypto?.randomUUID)throw new Error('secureRequired');
  const data=Object.fromEntries(new FormData(event.currentTarget));
  data.items=lines().map(row=>({id:row.id,quantity:row.quantity,formula:row.drink?'B':'A',...(row.drink?{drink:row.drink.id}:{})})).sort((a,b)=>keyFor(a.id,a.drink).localeCompare(keyFor(b.id,b.drink)));
  const submittedCart=JSON.stringify(cart);
  if($('#share-allergies').checked)data.allergies=preferences;
const serialized=JSON.stringify(data);const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serialized));const fingerprint=Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
  if(!draft||draft.fingerprint!==fingerprint){draft={id:crypto.randomUUID(),token:crypto.randomUUID(),fingerprint};if(!saveStore('cd-draft',draft))return;}
  const order=await api('/api/orders',{method:'POST',body:serialized,headers:{'Idempotency-Key':draft.id,'X-Order-Token':draft.token}});
  const saved={id:order.id,token:draft.token};savedOrders=savedOrders.filter(o=>o.id!==order.id);savedOrders.push(saved);
  if(!saveStore('cd-orders',savedOrders))return;
  if(JSON.stringify(cart)===submittedCart){cart={};saveStore('cd-cart',cart);}saveStore('cd-draft',null);location.href='./suivi.html#'+encodeURIComponent(order.id);
 }catch(e){showError(e,$('#form-error'));}finally{submitting=false;button.disabled=!count();button.querySelector('[data-t]').textContent=t('place');}
}
async function loadTracking(id, silent=false) {
 if(catalogueOnly){$('#tracking-content').innerHTML=`<section class="panel"><p>${escapeHTML(t('ordersUnavailable'))}</p><a class="under-link" href="./boutique.html">${t('discover')}</a></section>`;return;}
 const saved=savedOrders.find(o=>o.id===id)||savedOrders.at(-1);
 if(!saved){$('#tracking-content').innerHTML=`<section class="panel">${emptyMarkup()}<p>${t('noOrder')}</p></section>`;return;}
 if(!silent)$('#tracking-content').innerHTML=`<p role="status">${t('loading')}</p>`;
 try {const order=await api('/api/orders/'+encodeURIComponent(saved.id),{headers:{'X-Order-Token':saved.token}});activeOrder=order;renderTracking(order);}
 catch(e){if(silent)toast(t(e.message));else $('#tracking-content').innerHTML=`<section class="panel"><p class="error" role="alert">${escapeHTML(t(e.message))}</p><button class="button" id="retry-tracking">${t('refresh')}</button></section>`;$('#retry-tracking')?.addEventListener('click',()=>loadTracking(saved.id));}
}
function receiptDiscount(order){
 const saving=order.items.reduce((sum,line)=>sum+line.price*line.quantity,0)-order.total;
 return saving>0?'<div class="basket-discount"><span>'+t('bundleSaving')+'</span><strong>−'+money(saving)+'</strong></div>':'';
}
function renderTracking(order) {
 if(page!=='tracking')return;
 const statusIndex=['waiting','preparing','ready','completed'].indexOf(order.status);
 $('#tracking-content').innerHTML=`<div class="tracking-toolbar"><label>${t('savedOrders')} <select id="order-select" class="notranslate">${savedOrders.map(o=>`<option value="${escapeHTML(o.id)}" ${o.id===order.id?'selected':''}>${escapeHTML(o.id)}</option>`).join('')}</select></label><button class="text-button" id="refresh-tracking">${t('refresh')}</button></div><section class="panel tracking-card"><div class="success-symbol" aria-hidden="true">${order.status==='cancelled'?'×':'✓'}</div><div class="tracking-top"><div><p class="eyebrow">${t('reference')}</p><h2 class="reference notranslate">${escapeHTML(order.id)}</h2></div><span class="badge">${t(order.status)}</span></div><p>${t('receivedText')}</p>${statusIndex>=0?`<ol class="progress-steps">${['waiting','preparing','ready','completed'].map((s,i)=>`<li class="${i<=statusIndex?'done':''}" ${i===statusIndex?'aria-current="step"':''}>${t(s)}</li>`).join('')}</ol>`:''}${order.position?`<div class="queue"><span class="queue-number">${order.position}</span><div><strong>${t('position')}</strong><p>${t('ahead')}</p></div></div><p class="fine">${t('queueInfo')}</p>`:''}<div>${order.items.map(item=>`<div class="order-details"><span>${item.quantity} × ${receiptItem(item)}</span><strong>${money(item.price*item.quantity)}</strong></div>`).join('')}</div>${receiptDiscount(order)}<div class="total-box"><strong>${t('total')}</strong><strong>${money(order.total)}</strong></div><div class="order-details"><span>${t(order.method)}</span><span class="badge">${t(order.payment)}</span></div>${order.method==='interac'&&order.payment!=='paid'&&order.status!=='cancelled'?`<div class="transfer-box notranslate"><h3>${t('interac')}</h3><p>${t('recipient')} : <strong>${escapeHTML(config.interac.recipient)}</strong></p><p>${t('transferEmail')} : <strong>${escapeHTML(config.interac.email)}</strong> <button class="text-button" data-copy="email">${t('copy')}</button></p><p>${t('reference')} : <strong>${escapeHTML(order.id)}</strong> <button class="text-button" data-copy="reference">${t('copy')}</button></p><p class="fine">${t('transferNote')}</p></div>`:''}<p class="fine">${t('lastUpdate')} : ${new Date().toLocaleTimeString(lang)} </p><a class="under-link" href="./boutique.html">${t('continue')}</a></section>`;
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
 $('#admin-orders').innerHTML=list.length?list.map(o=>`<article class="panel admin-order notranslate"><div class="tracking-top"><h2>${escapeHTML(o.id)} <span class="badge">${t(o.status)}</span></h2><strong>${money(o.total)}</strong></div><p>${escapeHTML(o.name)} · ${escapeHTML(o.email)}<br>${new Date(o.created*1000).toLocaleString(lang)} · ${t(o.method)} · ${t(o.payment)}${o.position?` · ${t('position')} ${o.position}`:''}</p><p>${o.items.map(i=>`${i.quantity} × ${receiptItem(i)}`).join(' · ')}</p>${o.allergies?.known?.length||o.allergies?.other ? '<p class="food-warning"><strong>'+t('allergies')+'</strong> · '+escapeHTML([...o.allergies.known.map(c=>t('allergy_'+c)),o.allergies.other].filter(Boolean).join(', '))+'</p>':''}${o.note?`<p>${escapeHTML(o.note)}</p>`:''}<div class="admin-actions">${o.status==='waiting'?`<button class="button" data-status="preparing" data-id="${o.id}">${t('start')}</button>`:''}${o.status==='preparing'?`<button class="button" data-status="ready" data-id="${o.id}">${t('readyAction')}</button>`:''}${o.status==='ready'?`<button class="button" data-status="completed" data-id="${o.id}" ${o.payment!=='paid'?'disabled':''}>${t('finish')}</button>`:''}${o.payment!=='paid'&&o.status!=='cancelled'?`<button class="button light" data-paid="${o.id}">${t('paidAction')}</button>`:''}${['waiting','preparing','ready'].includes(o.status)?`<button class="text-button" data-status="cancelled" data-id="${o.id}">${t('cancel')}</button>`:''}</div></article>`).join(''):`<p>${t(query||status!=='all'?'noMatchingOrders':'noOrders')}</p>`;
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

function sourceMessages(){
 const messages={...translations.en};
 for(const p of catalogue){
  messages['product_'+p.id]=p.name.en;messages['description_'+p.id]=p.description.en;
  for(const field of ['ingredients','ingredientNote']){
   const value=p.composition?.[field]?.en;
   if(value)messages[field+'_'+p.id]=value;
  }
 }
 for(const d of drinks())messages['drink_'+d.id]=d.name.en;
 return messages;
}
function safeMessages(messages){
 if(!messages||typeof messages!=='object'||Array.isArray(messages)) throw new Error('translationFail');
 return Object.fromEntries(Object.entries(messages).filter(([key])=>/^[a-zA-Z][\w-]*$/.test(key)).map(([key,value])=>{
  if(typeof value!=='string')throw new Error('translationFail');
  return [key,value.replace(/[<>&]/g,c=>({'<':'‹','>':'›','&':'＆'}[c])).replace(/"/g,'″')];
 }));
}
async function browserMessages(target,progress){
 if(!('Translator' in window)||await Translator.availability({sourceLanguage:'en',targetLanguage:target})==='unavailable')throw new Error('translationFail');
 const translator=await Translator.create({sourceLanguage:'en',targetLanguage:target});
 try{
  const entries=Object.entries(sourceMessages()), translated={};
  // Several keys share short labels. Translate each distinct string once.
  const groups=new Map();
  for(const [key,value] of entries){if(!groups.has(value))groups.set(value,[]);groups.get(value).push(key);}
  const tasks=Array.from(groups), iterator=tasks.values();let completed=0;
  async function worker(){
   for(const [value,keys] of iterator){
    const result=await translator.translate(value);
    for(const key of keys)translated[key]=result;
    completed++;if(completed%12===0)progress.textContent=t('loading')+' '+Math.round(completed*100/tasks.length)+'%';
   }
  }
  await Promise.all([worker(),worker(),worker()]);
  return translated;
 }finally{translator.destroy();}
}
$('#enable-translation').onclick=async()=>{
 const target=$('#auto-language').value,button=$('#enable-translation'),message=$('#translation-message');
 button.disabled=true;message.textContent=t('loading');
 try{
  if(!translations[target]){
   const cached=readStore('pb-locale-v6-'+target,null);
   if(cached) translations[target]=safeMessages(cached);
   else{
    let result;
    try{result=await browserMessages(target,message);}
    catch(e){if(!config.translation?.enabled)throw e;result=(await api('/api/translations/'+encodeURIComponent(target))).messages;}
    translations[target]=safeMessages(result);
    saveStore('pb-locale-v6-'+target,translations[target]);
   }
  }
  if(!$('#translation-dialog').open)return;
  lang=target;saveStore('cd-language',lang);translate();message.textContent='';$('#translation-dialog').close();
 }catch{message.textContent=t('translationFail');}
 finally{button.disabled=false;}
};


$$('[data-filter]').forEach(b=>b.onclick=()=>{filter=b.dataset.filter;$$('[data-filter]').forEach(x=>{const selected=x===b;x.classList.toggle('selected',selected);x.setAttribute('aria-pressed',String(selected));});renderProducts();});
$('#motion-toggle')?.addEventListener('click',e=>{motionPaused=!motionPaused;document.body.classList.toggle('motion-paused',motionPaused);e.currentTarget.textContent=t(motionPaused?'play':'pause');});
$('#order-form')?.addEventListener('submit',submitOrder);
$('#order-form')?.addEventListener('input',e=>{fieldErrors(e.currentTarget);$('#form-error').textContent='';});
$('#admin-login')?.addEventListener('submit',e=>{e.preventDefault();adminToken=$('#admin-key').value;$('#admin-key').value='';loadAdmin();});
$('#admin-refresh')?.addEventListener('click',loadAdmin);$('#logout')?.addEventListener('click',logoutAdmin);
$('#order-search')?.addEventListener('input',renderAdmin);
$('#order-status')?.addEventListener('change',renderAdmin);
$$('[data-admin-filter]').forEach(b=>b.onclick=()=>{adminFilter=b.dataset.adminFilter;$('#order-status').value='all';$$('[data-admin-filter]').forEach(x=>x.classList.toggle('selected',x===b));renderAdmin();});
window.addEventListener('storage',e=>{if(e.key==='cd-cart'&&catalogue.length){restoreCart(readStore('cd-cart',{}));renderCart();}});
async function init(){
 if(catalogueOnly)setupCatalogueMode();
 translate();
 try{
  if(catalogueOnly){
   const [products,offers]=await Promise.all([api('./catalogue.json?v=patisserie1'),api('./offres.json?v=patisserie1')]);
   config={products,offers,interac:{enabled:false},translation:{enabled:false}};
  }else config=await api('/api/catalogue');
  catalogue=config.products;restoreCart(cart);translate();
  if($('#payment-panel'))$('#payment-panel').hidden=catalogueOnly;
  if($('#interac-option'))$('#interac-option').hidden=!config.interac.enabled;
  if(page==='products'&&location.hash){
   const anchor=document.getElementById(location.hash.slice(1));if(anchor?.tagName==='DETAILS')anchor.open=true;anchor?.scrollIntoView();
  }

if(config.translation?.enabled){api('/api/languages').then(data=>populateAutoLanguages(Object.fromEntries(data.languages.map(l=>[l.code,l.name])))).catch(()=>{});}
 if(page==='tracking'){await loadTracking(decodeURIComponent(location.hash.slice(1)));trackingTimer=setInterval(()=>{if(!document.hidden&&activeOrder&&['waiting','preparing','ready'].includes(activeOrder.status))loadTracking(activeOrder.id,true);},20000);}
 }catch(e){const grid=$('#product-grid')||$('#product-details');if(grid)grid.innerHTML=`<div class="panel"><p class="error">${escapeHTML(t(catalogueOnly?'catalogueRetry':'offline'))}</p><p>${t(catalogueOnly?'catalogueRetry':'serverRequired')}</p></div>`;$('#to-payment')&&( $('#to-payment').disabled=true);toast(t(catalogueOnly?'catalogueRetry':'offline'));}
}
function setupCatalogueMode() {
 const notice=document.createElement('p');notice.className='catalogue-notice';notice.dataset.t='catalogueNotice';
 $('.header').after(notice);
 const relabel=(selector,key)=>$$(selector).forEach(n=>n.dataset.t=key);
 relabel('[data-t="checkout"]','basketReview');
 if(page==='payment'){
  relabel('[data-t="paymentTitle"]','basketReview');
  relabel('[data-t="paymentIntro"]','basketIntro');
  $('#catalogue-checkout').hidden=false;
  relabel('[data-t="total"]','subtotal');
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


