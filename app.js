'use strict';
(() => {
const $ = id => document.getElementById(id);
const encode = value => new TextEncoder().encode(value);
const fmt = x => x.toFixed(2).replace('.', ',');
const nav = document.querySelector('nav');
const dlg = $('viewer');
let key, catalog, panel = 0, frame = 0, preview, detail, previewURL, detailURL;
const types = {jpg:'image/jpeg', png:'image/png', json:'application/json', csv:'text/csv', obj:'model/obj'};
async function read(path, signal) {
  const res = await fetch(path, {signal, credentials:'omit', redirect:'error', referrerPolicy:'no-referrer'});
  if (!res.ok) throw Error('Download failed');
  return new Uint8Array(await res.arrayBuffer());
}
async function unlock(password, salt, encrypted) {
  const base = await crypto.subtle.importKey('raw', encode(password), 'PBKDF2', false, ['deriveKey']);
  const candidate = await crypto.subtle.deriveKey(
    {name:'PBKDF2', hash:'SHA-256', salt, iterations:600000}, base,
    {name:'AES-GCM', length:256}, false, ['decrypt']);
  const clear = await unpack('catalog.bin', encrypted, candidate);
  catalog = JSON.parse(new TextDecoder().decode(clear));
  key = candidate;
}
function unpack(path, bytes, k) {
  return crypto.subtle.decrypt({name:'AES-GCM', iv:bytes.subarray(0,12),
    additionalData:encode(path), tagLength:128}, k, bytes.subarray(12));
}
async function file(name, signal) {
  const parts = await Promise.all(catalog.assets[name].map(async path => {
    if (!/^a\/[0-9a-f]{32}\.bin$/.test(path)) throw Error('Invalid path');
    const data = await read(path, signal);
    return unpack(path, data, key);
  }));
  return new Blob(parts, {type:types[name.split('.').pop()] || 'application/octet-stream'});
}
function text(tag, value) {
  const el = document.createElement(tag);
  el.textContent = value;
  return el;
}
$('eye').onclick = () => {
  const show = $('password').type === 'password';
  $('password').type = show ? 'text' : 'password';
  $('eye').setAttribute('aria-pressed', String(show));
  $('eye').setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
};
$('unlock').onsubmit = async event => {
  event.preventDefault();
  if ($('enter').disabled) return;
  if (!window.crypto?.subtle) {
    $('message').textContent = 'Откройте страницу по HTTPS в современном браузере.';
    return;
  }
  $('enter').disabled = true;
  $('enter').textContent = 'Расшифровка…';
  $('message').textContent = '';
  const pass = $('password').value.trim();
  try {
    const [salt, encrypted] = await Promise.all([read('salt.bin'), read('catalog.bin')]);
    await unlock(pass, salt, encrypted);
  } catch (err) {
    $('message').textContent = err.name === 'OperationError' ? 'Неверный пароль. Попробуйте ещё раз.' :
      'Не удалось загрузить галерею. Проверьте соединение и повторите попытку.';
    $('password').select();
    return;
  } finally {
    $('enter').disabled = false;
    $('enter').textContent = 'Открыть галерею';
  }
  $('password').value = '';
  if ($('password').type === 'text') $('eye').click();
  catalog.series.forEach((d, i) => {
    const button = text('button', d.person);
    button.onclick = () => select(i);
    nav.append(button);
  });
  $('entry').hidden = true;
  $('gallery').hidden = false;
  $('obj').hidden = $('npz').hidden = true;
  const info = text('div', 'Доступны превью всех кадров. Полноразмерные PNG и модели ещё загружаются на сайт.');
  info.style.cssText = 'color:var(--mint);font-size:14px;margin:18px 0;line-height:1.5';
  nav.before(info);
  select(0);
  nav.firstChild.focus({preventScroll:true});
};
function reset() {
  $('password').value = '';
  if (!key) return;
  if (dlg.open) dlg.close();
  clearDetail();
  preview?.abort();
  if (previewURL) URL.revokeObjectURL(previewURL);
  $('gallery').hidden = true;
  $('entry').hidden = false;
  $('notice').hidden = true;
  for (const el of [nav, $('grid'), $('metrics'), $('filename')]) el.replaceChildren();
  catalog = key = null;
}
$('lock').onclick = () => { reset(); location.reload(); };
window.addEventListener('pagehide', reset);
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

async function select(i) {
  panel = i;
  const d = catalog.series[i];
  Array.from(nav.children).forEach((btn,k) => btn.setAttribute('aria-pressed', String(k===i)));
  $('metrics').replaceChildren(text('b', d.files.length + ' фото'), ' · ' + d.w + ' × ' + d.h +
    '   ·   Ошибка ' + fmt(d.before) + ' → ', text('b', fmt(d.after) + ' px'), '   ·   2 000 итераций');
  const grid = $('grid'), rows = Math.ceil((d.files.length+1)/d.cols);
  const w = 576*d.cols-6, h = 633*rows-6;
  preview?.abort();
  if (previewURL) URL.revokeObjectURL(previewURL);
  const job = preview = new AbortController();
  grid.style.setProperty('--ratio', w/h);
  grid.style.aspectRatio = w+'/'+h;
  grid.textContent = 'Загрузка превью…';
  try {
    const blob = await file(d.person+'/preview.jpg', job.signal);
    if (job.signal.aborted) return;
    const pic = new Image();
    pic.src = previewURL = URL.createObjectURL(blob);
    pic.alt = d.person + ' · Проекции и нейтральная модель';
    await pic.decode();
    if (job.signal.aborted) return;
    grid.replaceChildren(pic);
    for (let k=0; k<=d.files.length; k++) {
      const f = d.files[k], j = f ? k : d.cols*rows-1, b = document.createElement('button');
      b.setAttribute('aria-label', f ? f.file : 'Нейтральная модель');
      b.append(text('span', f ? fmt(f.error)+' px' : 'Нейтральная модель'));
      Object.assign(b.style, {width:57000/w+'%', height:62700/h+'%',
        left:(j%d.cols)*57600/w+'%', top:Math.floor(j/d.cols)*63300/h+'%'});
      b.onclick = () => show(k);
      grid.append(b);
    }
  } catch {
    if (job.signal.aborted) return;
    const retry = text('button','Загрузить превью ещё раз');
    retry.onclick = () => select(i);
    grid.replaceChildren(retry);
  }
}
function zoom(on) {
  const area = $('detailpic');
  area.classList.toggle('zoom',on);
  $('zoom').textContent = on ? 'Вписать' : '100%';
  if (on) {
    area.scrollLeft = (area.scrollWidth-area.clientWidth)/2;
    area.scrollTop = (area.scrollHeight-area.clientHeight)/2;
  }
}
function clearDetail() {
  detail?.abort();
  if (detailURL) URL.revokeObjectURL(detailURL);
  $('full').hidden = true;
  $('full').removeAttribute('src');
  $('full').alt = '';
  $('open').onclick = null;
  $('zoom').disabled = $('open').disabled = true;
  zoom(false);
}
function save(url, name) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}
async function show(k) {
  const d = catalog.series[panel], n = d.files.length+1, all = k === null;
  frame = all ? null : (k+n)%n;
  const f = all ? null : d.files[frame];
  const name = all ? 'heads.jpg' : d.person+'/'+(f ? 'overlays/'+f.stem+'.png' : 'neutral.png');
  const label = all ? 'Все модели' : d.person+' / '+(f ? f.file : 'Нейтральная модель');
  clearDetail();
  const job = detail = new AbortController();
  $('prev').hidden = $('next').hidden = all;
  $('filename').replaceChildren(text('b',label));
  if (f) $('filename').append(text('span', d.w+' × '+d.h+' · '+fmt(f.error)+' px'));
  $('loading').hidden = false;
  $('loading').textContent = 'Загрузка…';
  $('open').textContent = all ? 'Скачать JPG' : 'Скачать PNG';
  if (!dlg.open) dlg.showModal();
  try {
    let data;
    if (f) {
      const canvas = document.createElement('canvas');
      canvas.width = 570;
      canvas.height = 627;
      canvas.getContext('2d').drawImage($('grid').querySelector('img'),
        (frame%d.cols)*576,Math.floor(frame/d.cols)*633,570,627,0,0,570,627);
      data = await new Promise(resolve => canvas.toBlob(resolve));
      $('filename').lastChild.textContent = 'Превью · '+fmt(f.error)+' px';
    } else {
      data = await file(name, job.signal);
    }
    $('open').hidden = !!f;
    if (job.signal.aborted) return;
    const img = $('full');
    img.alt = label;
    img.src = detailURL = URL.createObjectURL(data);
    await img.decode();
    if (job.signal.aborted) return;
    $('loading').hidden = true;
    img.hidden = false;
    $('zoom').disabled = $('open').disabled = false;
    $('open').onclick = () => save(detailURL, name.replace('/overlays/', '-').replace('/', '-'));
  } catch {
    if (job.signal.aborted) return;
    const retry = text('button','Повторить');
    retry.onclick = () => show(k);
    $('loading').replaceChildren('Не удалось загрузить изображение. ', retry);
  }
}
$('heads').onclick = () => show(null);
$('close').onclick = () => dlg.close();
dlg.onclose = clearDetail;
$('prev').onclick = () => show(frame-1);
$('next').onclick = () => show(frame+1);
$('zoom').onclick = $('full').onclick = () => zoom(!$('detailpic').classList.contains('zoom'));
document.addEventListener('keydown', e => {
  if (!key || e.altKey || e.metaKey || e.ctrlKey || !['ArrowRight','ArrowLeft'].includes(e.key)) return;
  e.preventDefault();
  const delta = e.key==='ArrowRight' ? 1 : -1;
  if (!dlg.open) select((panel+catalog.series.length+delta)%catalog.series.length);
  else if (frame !== null) show(frame+delta);
});
let noticeTimer;
for (const btn of document.querySelectorAll('.file:not(#heads)')) {
  btn.onclick = async () => {
    const person = catalog.series[panel].person, dir = person+'/';
    const path = {summary:'summary.csv', frames:'frames.csv', obj:dir+person+'-neutral.obj',
      json:dir+'parameters.json', npz:dir+'fit.npz', sheet:dir+'preview.jpg'}[btn.id];
    btn.disabled = true;
    try {
      const blob = await file(path);
      if (!key) return;
      const url = URL.createObjectURL(blob);
      save(url, btn.id==='obj' ? path.slice(dir.length) : path.replace('/', '-'));
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      $('notice').textContent = 'Не удалось скачать файл. Попробуйте снова.';
      $('notice').hidden = false;
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 5000);
    } finally {
      btn.disabled = false;
    }
  };
}
})();
