'use strict';

/*
 * Lembar | Aplikasi dokumen mahasiswa
 * Fungsi start() memuat data dan memanggil render().
 * Fungsi update() menyimpan perubahan ke IndexedDB sebelum menggambar ulang halaman.
 * Data contoh dan ikon berada di bagian akhir berkas.
 */

// 1. Elemen halaman dan pengaturan tampilan
const $ = (selector, parent=document) => parent.querySelector(selector);
const $$ = (selector, parent=document) => [...parent.querySelectorAll(selector)];
const elDialog = $('#dialog'), popover = $('#popover');
const viewNames = {home:'Dokumen saya', recent:'Terbaru', star:'Favorit', trash:'Sampah'};
const types = {all:'Semua jenis',note:'Dokumen',pdf:'PDF',sheet:'Spreadsheet',slide:'Presentasi',image:'Gambar',text:'Teks',other:'Lainnya'};
const view = {page:'home', search:'', type:'all', sort:'modified', order:-1, first:0, limit:50};
let library, database, objectURL, draftChanged=false;
let timer, sourceButton, onAccept;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,10);
const escapeText = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const folderBy = id => library.folders.find(folder=>folder.id===id);
const docBy = id => library.docs.find(doc=>doc.id===id);
const bytes = doc => doc.blob ? doc.blob.size : new Blob([doc.content||'']).size;
const findText = (text,needle) => text.toLocaleLowerCase('id').includes(needle.toLocaleLowerCase('id'));
const getPref = key => { try { return localStorage.getItem('lembar.'+key); } catch { return null; } };
function preference(key,value) { try { localStorage.setItem('lembar.'+key, value); } catch {} }
let mode = getPref('mode')==='grid' ? 'grid' : 'list';
function setTheme(isDark) {
  document.documentElement.classList.toggle('dark',isDark);
  const b=$('[data-action="theme"]');
  b.innerHTML=icon(isDark?'sun':'moon');
  b.title=isDark?'Mode terang':'Mode gelap';
  b.setAttribute('aria-label',b.title);
  preference('theme',isDark?'dark':'light');
}

// 2. Penyimpanan dokumen dan informasi berkas
// IndexedDB dapat menyimpan Blob (isi berkas) bersama data dokumen, tanpa server.
async function loadLibrary() {
  const db = await new Promise((resolve,reject)=>{
    const request=indexedDB.open('lembar-pribadi-v1',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('data');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  database=db;
  const saved=await new Promise((resolve,reject)=>{
    const read=db.transaction('data').objectStore('data').get('workspace');
    read.onsuccess=()=>resolve(read.result);
    read.onerror=()=>reject(read.error);
  });
  if(saved) return saved;
  const example=initialLibrary();
  await writeLibrary(example);
  return example;
}

function writeLibrary(data) {
  if(!database) return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const tx=database.transaction('data','readwrite');
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(tx.error);
    tx.objectStore('data').put(data,'workspace');
  });
}

async function update(change, message='') {
  const next={...library,folders:library.folders.map(f=>({...f})),docs:library.docs.map(d=>({...d}))};
  change(next);
  try { await writeLibrary(next); }
  catch {
    const warning='Perubahan gagal disimpan. Periksa ruang kosong di perangkat.';
    if(elDialog.open) showError(warning); else toast(warning);
    return false;
  }
  library=next;
  render();
  if(message) toast(message);
  return true;
}

function formatSize(n) {
  if(n<1024) return n+' B';
  const i=n<1048576?1:n<1073741824?2:3;
  return (n/1024**i).toLocaleString('id-ID',{maximumFractionDigits:1})+' '+['B','KB','MB','GB'][i];
}

function displayDate(time,relative=false) {
  const now=new Date(), date=new Date(time), gap=Math.floor((now-date)/60000);
  if(relative && gap<60) return gap<1?'baru saja':gap+' menit lalu';
  if(relative && gap<1440) return Math.floor(gap/60)+' jam lalu';
  const d=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  const clock=date.toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'});
  if(date>=d) return 'Hari ini, '+clock;
  d.setDate(d.getDate()-1);
  if(date>=d) return (relative?'kemarin, ':'Kemarin, ')+clock;
  return date.toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric'});
}

function detectType(file) {
  const ext=file.name.toLowerCase().split('.').pop();
  if(['png','webp','jpeg','jpg','gif','avif','bmp'].includes(ext)) return 'image';
  if(ext==='pdf') return 'pdf';
  if(['xls','xlsx','ods','csv'].includes(ext)) return 'sheet';
  if(['ppt','pptx','odp'].includes(ext)) return 'slide';
  if(['doc','docx','odt','rtf'].includes(ext)) return 'note';
  if(['txt','html','css','js','md','json','xml','py','java','ts','sql','log'].includes(ext)) return 'text';
  return 'other';
}

function toast(message) {
  const target=$('#toast');
  target.hidden=false;
  target.textContent=message;
  clearTimeout(timer);
  timer=setTimeout(()=>{target.hidden=true;},3100);
}

function showError(message) {
  const output=$('#error');
  if(output){output.hidden=false;output.textContent=message;return;}
  toast(message);
}

// 3. Pencarian, pengurutan, tabel, dan kartu
// Daftar dokumen selalu dihitung dari data asli agar pencarian dan filter bisa digabung.
function getResults() {
  const {page,type,search,sort,order}=view;
  const filtered=library.docs.filter(doc=>{
    if((page==='trash')!==Boolean(doc.deleted)) return false;
    if(type!=='all' && doc.type!==type) return false;
    if(search) return findText(doc.name,search) || findText(folderBy(doc.folder)?.name||'',search);
    if(page==='star') return doc.favorite;
    if(page==='recent') return doc.opened;
    if(folderBy(page)) return doc.folder===page;
    return true;
  });
  const value=d=>sort==='size'?bytes(d):sort==='folder'?folderBy(d.folder)?.name||'':d[sort];
  return filtered.sort((a,b)=>{
    const x=value(a), y=value(b);
    return order*(typeof x==='string'?x.localeCompare(y,'id',{numeric:true}):x-y);
  });
}

function go(page) {
  Object.assign(view,{page,search:'',first:0,type:'all',order:-1,sort:page==='recent'?'opened':page==='trash'?'deleted':'modified',limit:50});
  $('#search').value='';
  toggleSidebar(false);
  hideMenu();
  render();
  window.scrollTo(0,0);
}

function moreButton(doc) {
  return `<button class="icon-btn more" data-action="options" data-id="${doc.id}" aria-label="Opsi ${escapeText(doc.name)}" title="Opsi dokumen">${icon('more',19)}</button>`;
}

function card(doc,recent=false) {
  const name=escapeText(doc.name);
  let preview;
  if(!doc.blob) {
    const index=doc.cover||0;
    const [light,shade,ink]=designs[index];
    preview=`<div class="cover" style="background:linear-gradient(118deg,${light},${shade});color:${ink}">${artwork(index)}<span class="cover-title" aria-hidden="true">${name}</span></div>`;
  } else {
    const color=fileColors[doc.type];
    preview=`<div class="cover cover-plain" style="background:linear-gradient(130deg,${color}17,${color}39)">${paper(doc.type,58)}</div>`;
  }
  return `<article class="card"><button class="card-main" data-action="open" data-id="${doc.id}" title="${name}">${preview}
    <div class="file-meta">${paper(doc.type,28)}<div class="file-info"><strong class="truncate">${name}</strong>
    <small class="truncate">${doc.deleted?'Dihapus '+displayDate(doc.deleted,true):recent?'Diedit '+displayDate(doc.modified,true): (folderBy(doc.folder)?escapeText(folderBy(doc.folder).name):'Tanpa folder')+' · '+formatSize(bytes(doc))}</small></div></div></button>${moreButton(doc)}</article>`;
}

function renderRecent() {
  const docs=library.docs.filter(d=>d.opened && !d.deleted).sort((a,b)=>b.opened-a.opened);
  $('#recent').hidden=!(view.page==='home' && !view.search && docs.length);
  if($('#recent').hidden) return;
  const count=Number.parseInt(getComputedStyle($('#cards')).getPropertyValue('--columns'))||3;
  view.first=Math.min(view.first,Math.max(0,docs.length-count));
  $('[data-action="prev"]').disabled=view.first===0;
  $('[data-action="next"]').disabled=view.first+count>=docs.length;
  $('.slider-nav').hidden=docs.length<=count;
  $('#cards').innerHTML=docs.slice(view.first,view.first+count).map(doc=>card(doc,true)).join('');
}

function row(doc,when) {
  const folder=folderBy(doc.folder), name=escapeText(doc.name);
  const date=displayDate(doc[when] || doc.modified);
  const size=formatSize(bytes(doc));
  const folderBtn=folder?`<button data-view="${folder.id}" class="folder-name">${folderIcon(folder.color,17)}<span class="truncate">${escapeText(folder.name)}</span></button>`:'Tanpa folder';
  const action=doc.deleted?`<button class="icon-btn" aria-label="Pulihkan ${name}" title="Pulihkan" data-action="restore" data-id="${doc.id}">${icon('restore',18)}</button>`:
    `<button class="icon-btn star ${doc.favorite?'on':''}" title="${doc.favorite?'Hapus dari favorit':'Tambah ke favorit'}" aria-label="Favorit ${name}" aria-pressed="${!!doc.favorite}" data-action="favorite" data-id="${doc.id}">${icon('star',18,doc.favorite)}</button>`;
  return `<tr data-row="${doc.id}">
    <td><button data-action="open" data-id="${doc.id}" class="file-title" title="${name}">${paper(doc.type,25)}<span class="truncate">${name}<small class="mobile-info">${date} · ${size}</small></span></button></td>
    <td>${folderBtn}</td><td class="date">${date}</td><td class="size">${size}</td>
    <td><div class="item-tools">${action}${moreButton(doc)}</div></td></tr>`;
}

function table(docs) {
  const when=view.page==='recent'?'opened':view.page==='trash'?'deleted':'modified';
  const heads=[['name','Nama dokumen'],['folder','Folder'],[when,when==='opened'?'Terakhir dibuka':when==='deleted'?'Dihapus':'Terakhir diubah'],['size','Ukuran']];
  const cells=heads.map(([key,label])=>{
    const active=key===view.sort;
    return `<th scope="col" aria-sort="${active?(view.order===1?'ascending':'descending'):'none'}"><button data-action="sort" data-key="${key}">${label}${active?`<span class="${view.order===1?'ascending':''}">${icon('sort',15)}</span>`:''}</button></th>`;
  }).join('');
  return `<table class="table"><thead><tr>${cells}<th aria-label="Tindakan"></th></tr></thead><tbody>${docs.map(doc=>row(doc,when)).join('')}</tbody></table>`;
}

function emptyState() {
  const filtered=view.search||view.type!=='all';
  const title=filtered?'Dokumen tidak ditemukan':view.page==='trash'?'Sampah kosong':view.page==='star'?'Belum ada favorit':view.page==='recent'?'Belum ada riwayat':'Belum ada dokumen';
  const desc=filtered?'Coba kata kunci atau jenis berkas lain.':view.page==='star'?'Klik ikon bintang pada dokumen untuk menambahkannya ke sini.':view.page==='trash'?'Dokumen yang dihapus akan muncul di sini.':view.page==='recent'?'Buka dokumen untuk menambahkannya ke riwayat.':'Buat dokumen atau unggah berkas ke folder ini.';
  return `<div class="empty"><div class="empty-icon">${icon(filtered?'search':view.page==='star'?'star':view.page==='trash'?'trash':'folder',32)}</div><h3>${title}</h3><p>${desc}</p>${filtered?'<button class="btn compact" data-action="reset-filter">Atur ulang</button>':''}</div>`;
}

function render() {
  const page=view.page, trash=page==='trash', folder=folderBy(page);
  const title=view.search?(trash?'Pencarian di Sampah':'Hasil pencarian'):(folder?.name || viewNames[page]);
  $('#title').textContent=title;
  document.title='Lembar · '+title;
  $('#display-name').textContent=library.name;
  $('#folder-menu').hidden=!folder||!!view.search;
  $$('.actions button').forEach(btn=>{btn.hidden=trash!==(btn.dataset.action==='empty-trash');});
  $('[data-action="empty-trash"]').disabled=!library.docs.some(d=>d.deleted);
  $('#folders').innerHTML=library.folders.map(f=>`<button data-view="${f.id}" title="${escapeText(f.name)}">${folderIcon(f.color,21)}<span class="truncate">${escapeText(f.name)}</span></button>`).join('')||'<button data-action="new-folder">Buat folder</button>';
  $$('#sidebar [data-view]').forEach(b=>{
    const active=b.dataset.view===page&&!view.search;
    b.classList.toggle('selected',active);
    if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  });
  const total=library.docs.reduce((sum,doc)=>sum+bytes(doc),0);
  $('#storage-summary').textContent=library.docs.length+' dokumen · '+formatSize(total);
  $('.searchbox kbd').hidden=!!$('#search').value;
  $('[data-action="clear"]').hidden=!$('#search').value;
  const folderMatches=view.search&&!trash?library.folders.filter(f=>findText(f.name,view.search)):[];
  $('#search-folders').hidden=folderMatches.length===0;
  $('#search-folders').innerHTML=folderMatches.map(f=>`<button class="btn" data-view="${f.id}">${folderIcon(f.color)}${escapeText(f.name)}</button>`).join('');
  renderRecent();
  const filtered=getResults(), visible=filtered.slice(0,view.limit);
  $('#list-title').textContent=view.search?filtered.length+' dokumen':page==='home'?'Semua dokumen':page==='recent'?'Riwayat dibuka':page==='star'?'Dokumen favorit':trash?'Dokumen terhapus':'Isi folder';
  $('[data-action="filter"]').classList.toggle('active',view.type!=='all');
  $('#filter-label').textContent=view.type==='all'?'Filter':types[view.type];
  for(const option of ['grid','list']) $('[data-action="'+option+'"]').setAttribute('aria-pressed',mode===option);
  $('#results').innerHTML=visible.length===0?emptyState():mode==='grid'?
    `<div class="card-grid">${visible.map(doc=>card(doc)).join('')}</div>`:table(visible);
  if(visible.length<filtered.length) $('#results').insertAdjacentHTML('beforeend','<div class="more-results"><button class="btn" data-action="load">Tampilkan lebih banyak</button></div>');
}

// 4. Menu, folder, dan formulir
// Menu tindakan, formulir dan dialog.
function toggleSidebar(show) {
  document.body.classList.toggle('side-open',show);
  $('#shade').hidden=!show;
}

function hideMenu() {
  if(sourceButton) sourceButton.setAttribute('aria-expanded','false');
  sourceButton=null;
  popover.hidden=true;
}

function menu(button,items,id='') {
  if(sourceButton===button) return hideMenu();
  hideMenu();sourceButton=button;
  sourceButton.setAttribute('aria-expanded','true');
  popover.innerHTML=items.map(([action,label,symbol,key])=>action==='-'?'<hr>':
    `<button data-action="${action}" data-id="${id}" data-key="${key||''}" class="${['delete','destroy','delete-folder'].includes(action)?'warn':''}">
      ${symbol?icon(symbol,17):'<span class="spacer"></span>'}${label}</button>`).join('');
  popover.hidden=false;
  const box=button.getBoundingClientRect();
  const w=popover.offsetWidth,h=popover.offsetHeight;
  popover.style.left=Math.max(10,Math.min(window.innerWidth-w-10,box.right-w))+'px';
  popover.style.top=Math.max(10,box.bottom+h+10>innerHeight?box.top-h-5:box.bottom+6)+'px';
}

function options(button,doc) {
  if(doc.deleted) return menu(button,[['restore','Pulihkan','restore'],['destroy','Hapus permanen','trash']],doc.id);
  menu(button,[['open','Buka','doc'],['rename','Ganti nama','edit'],['move','Pindahkan','folder'],
    ['favorite',doc.favorite?'Hapus dari favorit':'Tambah ke favorit','star'],
    ['download','Unduh'+(doc.blob?'':' TXT'),'download'],['-'],['delete','Pindah ke sampah','trash']],doc.id);
}

function cleanPreview() {
  if(objectURL) URL.revokeObjectURL(objectURL);
  objectURL=null;
}

function closeDialog(force=false) {
  if(!force && draftChanged && !window.confirm('Tutup tanpa menyimpan perubahan dokumen?')) return;
  draftChanged=false;
  elDialog.close();
  elDialog.innerHTML='';
  onAccept=null;
  cleanPreview();
}

function openDialog(title,body,accept,callback,extra='') {
  toggleSidebar(false);
  cleanPreview();
  draftChanged=false;
  elDialog.className=extra;
  elDialog.innerHTML=`<form id="form">
    <div class="dialog-head"><h2 id="dialog-title" class="truncate">${escapeText(title)}</h2><button type="button" class="icon-btn" aria-label="Tutup" data-action="dismiss">${icon('x')}</button></div>
    <div class="dialog-body">${body}<p class="error" id="error" role="alert" hidden></p></div>
    <div class="dialog-foot">${accept?`<button type="button" data-action="dismiss" class="btn">Batal</button><button class="btn ${extra==='confirm'?'danger':'primary'}" type="submit">${accept}</button>`:'<button type="button" class="btn primary" data-action="dismiss">Tutup</button>'}</div></form>`;
  onAccept=callback;
  if(!elDialog.open)elDialog.showModal();
  const focus=$('[autofocus]',elDialog);
  if(focus){focus.focus();if(focus.select)focus.select();}
}
elDialog.addEventListener('cancel',e=>{e.preventDefault();closeDialog();});
elDialog.addEventListener('click',e=>{
  if(e.target===elDialog){
    const r=elDialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) closeDialog();
  }
});
elDialog.addEventListener('submit',async event=>{
  event.preventDefault();
  if(!onAccept) return;
  const ok=$('button[type="submit"]',event.target);
  if(ok.disabled)return;
  ok.disabled=true;
  try { if(await onAccept(new FormData(event.target))) closeDialog(true); }
  catch { showError('Aksi gagal. Coba sekali lagi.'); }
  finally { ok.disabled=false; }
});
function nameField(label,name='',max=90,placeholder='') {
  return `<label class="field">${label}<input autofocus required name="title" maxlength="${max}" placeholder="${placeholder}" value="${escapeText(name)}" autocomplete="off"></label>`;
}

function selectFolder(id) {
  return `<label class="field">Folder<select name="folder"><option value="">Tanpa folder</option>${library.folders.map(f=>`<option value="${f.id}" ${id===f.id?'selected':''}>${escapeText(f.name)}</option>`).join('')}</select></label>`;
}

function renameOrMove(doc,move) {
  let ext=doc.blob?doc.name.match(/\.[^.]+$/)?.[0]||'':'';
  const base=ext?doc.name.slice(0,-ext.length):doc.name;
  openDialog(move?'Pindahkan dokumen':'Ganti nama',move?selectFolder(doc.folder):nameField('Nama dokumen',base,160)+(ext?'<small>Ekstensi '+escapeText(ext)+' dipertahankan.</small>':''),'Simpan',data=>{
    const title=data.get('title')?.trim();
    if(!move && !title) return showError('Isi nama dokumen.');
    return update(next=>{
      const target=next.docs.find(d=>d.id===doc.id);
      if(move) target.folder=data.get('folder');
      else {target.name=title+ext;target.modified=Date.now();}
    },move?'Dokumen dipindahkan.':'Nama dokumen diperbarui.');
  });
}

function folderForm(folder) {
  const body=nameField('Nama folder',folder?.name||'',44,'Misalnya, Semester 5')+
    `<fieldset class="field"><legend>Warna folder</legend><div class="swatches">${colors.map((c,i)=>`<label style="--tint:${c}"><input type="radio" name="color" value="${i}" aria-label="${['Kuning','Biru','Ungu','Hijau','Merah muda','Jingga'][i]}" ${i===(folder?.color??library.folders.length%colors.length)?'checked':''}><span></span></label>`).join('')}</div></fieldset>`;
  openDialog(folder?'Edit folder':'Buat folder',body,folder?'Simpan':'Buat folder',async data=>{
    const name=data.get('title').trim(),color=Number(data.get('color'));
    if(!name)return showError('Nama folder tidak boleh kosong.');
    if(library.folders.some(f=>f.id!==folder?.id && f.name.toLowerCase()===name.toLowerCase())) return showError('Nama folder sudah digunakan.');
    const val={name,color,id:folder?.id||uid()};
    const saved=await update(next=>{
      if(folder) next.folders=next.folders.map(f=>f.id===folder.id?val:f);
      else next.folders.push(val);
    },folder?'Folder diperbarui.':'Folder dibuat.');
    if(saved&&!folder)go(val.id);
    return saved;
  });
}

function removeFolder() {
  const f=folderBy(view.page);
  openDialog('Hapus folder?',`<p>Folder <b>${escapeText(f.name)}</b> akan dihapus. Isinya tetap tersimpan di Dokumen saya tanpa folder.</p>`,'Hapus folder',async()=>{
    const saved=await update(next=>{
      next.folders=next.folders.filter(item=>item.id!==f.id);
      next.docs.forEach(d=>{if(d.folder===f.id)d.folder='';});
    },'Folder dihapus.');
    if(saved)go('home');
    return saved;
  },'confirm');
}

function trashConfirm(doc) {
  const subject=doc?'“'+escapeText(doc.name)+'”':'Semua dokumen di Sampah';
  openDialog(doc?'Hapus permanen?':'Kosongkan sampah?',`<p>${subject} akan dihapus dari perangkat ini dan tidak bisa dipulihkan.</p>`,'Hapus permanen',()=>update(next=>{
    next.docs=next.docs.filter(d=>doc?d.id!==doc.id:!d.deleted);
  },'Dokumen dihapus permanen.'),'confirm');
}

function profile() {
  openDialog('Profil saya',nameField('Nama tampilan',library.name,24)+'<p class="hint">Nama ini hanya digunakan di browser ini.</p><label class="setting"><input type="checkbox" name="dark" '+(document.documentElement.classList.contains('dark')?'checked':'')+'> Gunakan mode gelap</label>','Simpan',async data=>{
    const name=data.get('title').trim();
    if(!name)return showError('Isi nama tampilan.');
    const saved=await update(next=>{next.name=name;},'Profil diperbarui.');
    if(saved)setTheme(data.has('dark'));
    return saved;
  });
}

function guide() {
  openDialog('Panduan Lembar',`<div class="guide">
    <h3>Menulis dokumen</h3><p>Pilih <b>Buat dokumen</b>, masukkan judul dan isi, lalu klik <b>Simpan</b>. Buka kembali judul untuk menyuntingnya.</p>
    <h3>Mengatur berkas</h3><p>Gunakan <b>Unggah</b> untuk menyimpan salinan berkas. Tombol + di samping Folder saya membuat folder baru. Menu tiga titik memuat pilihan untuk memindahkan, mengunduh, dan menghapus berkas.</p>
    <h3>Mencari dan memulihkan</h3><p>Tekan <kbd>Ctrl K</kbd> untuk mencari judul atau folder. Klik bintang untuk menandai favorit. Dokumen yang dihapus bisa dipulihkan dari Sampah sampai dihapus permanen.</p>
    <h3>Tempat penyimpanan</h3><p>Contoh awal tersedia bagi semua pengunjung. Perubahan hanya tersimpan di browser ini. Unduh salinan dokumen penting sebelum menghapus data situs.</p></div>`);
}

function storage() {
  const groups=Object.keys(types).filter(k=>k!=='all'&&library.docs.some(d=>d.type===k));
  const lines=groups.map(k=>{
    const docs=library.docs.filter(d=>d.type===k);
    return `<div class="storage-row">${paper(k,20)}${types[k]} (${docs.length}) <strong>${formatSize(docs.reduce((sum,d)=>sum+bytes(d),0))}</strong></div>`;
  }).join('');
  openDialog('Penyimpanan lokal',`<p>Ukuran isi ${library.docs.length} dokumen, termasuk yang berada di Sampah.</p>${lines}
    <p class="hint">${database?'Data disimpan di browser perangkat ini.':'Mode sementara aktif. Data akan hilang saat halaman ditutup.'} Berkas tetap berada di perangkat dan tidak dikirim ke GitHub. Dokumen penting sebaiknya diunduh sebagai cadangan.</p>`);
}

// 5. Editor teks dan unduhan
// Untuk keamanan, hanya format teks dasar yang diperbolehkan saat isi editor disimpan.
function cleanMarkup(source) {
  const container=document.createElement('div');
  container.innerHTML=source;
  const allowed=['P','BR','DIV','STRONG','B','I','EM','U','UL','OL','LI','H2','H3','BLOCKQUOTE','S'];
  for(const el of $$('*',container)){
    if(!allowed.includes(el.tagName))el.replaceWith(...el.childNodes);
    else [...el.attributes].forEach(a=>el.removeAttribute(a.name));
  }
  return container.innerHTML;
}

function download(doc) {
  const temp=document.createElement('div');
  if(!doc.blob) {
    temp.innerHTML=cleanMarkup(doc.content);
    $$('p,div,li,h2,h3,br',temp).forEach(item=>item.after('\n'));
  }
  const blob=doc.blob||new Blob([doc.name+'\n\n'+temp.textContent],{type:'text/plain;charset=utf-8'});
  const url=URL.createObjectURL(blob), a=document.createElement('a');
  a.download=(doc.name+(doc.blob?'':'.txt')).replace(/[\\/:*?"<>|]/g,'_');
  a.href=url;
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
}

function editor(doc) {
  const commands=[['undo','Urungkan',icon('undo',18)],['redo','Ulangi',icon('redo',18)],['bold','Tebal','<b>B</b>'],['italic','Miring','<em>I</em>'],['underline','Garis bawah','<u>U</u>'],['formatBlock','Subjudul','H₂'],['insertUnorderedList','Daftar poin',icon('list',18)],['insertOrderedList','Daftar nomor',icon('numbered',18)]];
  const tools=commands.map(([cmd,label,symbol])=>`<button type="button" class="icon-btn" data-cmd="${cmd}" title="${label}" aria-label="${label}">${symbol}</button>`).join('');
  const initial=doc?.folder??folderBy(view.page)?.id??'';
  const body=`<div class="doc-properties">${nameField('Judul',doc?.name||'',100,'Judul dokumen')}${selectFolder(initial)}</div>
    <div class="editor-box"><div class="format-bar">${tools}<button type="button" class="icon-btn" data-action="print" title="Cetak atau simpan sebagai PDF" aria-label="Cetak atau simpan sebagai PDF">${icon('print',18)}</button></div>
    <div id="writing" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Isi dokumen" data-placeholder="Mulai menulis di sini..." spellcheck="false">${cleanMarkup(doc?.content||'')}</div></div>
    <div class="editor-end"><div class="swatches">Sampul ${designs.map(([a,b],i)=>`<label style="--tint:${b}"><input type="radio" name="cover" aria-label="Sampul ${['ungu','jingga','hijau','biru'][i]}" value="${i}" ${i===(doc?.cover??0)?'checked':''}><span></span></label>`).join('')}</div><small id="count"></small></div>`;
  openDialog(doc?'Edit dokumen':'Buat dokumen',body,'Simpan',async data=>{
    const name=data.get('title').trim(),content=cleanMarkup($('#writing').innerHTML);
    if(!name) return showError('Isi judul dokumen.');
    const time=Date.now();
    const saved=await update(next=>{
      const value={...doc,id:doc?.id||uid(),name,content,cover:Number(data.get('cover')),folder:data.get('folder'),type:'note',modified:time,opened:time};
      if(doc)next.docs=next.docs.map(d=>d.id===doc.id?value:d);
      else next.docs.unshift(value);
    },database?'Dokumen disimpan.':'Dokumen disimpan sementara.');
    if(saved && !doc)go(data.get('folder')||'home');
    return saved;
  },'editor');
  const writing=$('#writing');
  const count=()=>{$('#count').textContent=(writing.innerText.trim().match(/\S+/g)||[]).length+' kata';};
  count();
  $('#form').addEventListener('input',()=>{draftChanged=true;count();});
  writing.addEventListener('paste',e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'));});
  writing.addEventListener('drop',e=>e.preventDefault());
  const refresh=()=>{
    $$('[data-cmd]').forEach(button=>{
      const cmd=button.dataset.cmd;
      if(!['undo','redo'].includes(cmd)) button.classList.toggle('on',cmd==='formatBlock'?document.queryCommandValue('formatBlock')==='h2':document.queryCommandState(cmd));
    });
  };
  writing.addEventListener('keyup',refresh);
  writing.addEventListener('mouseup',refresh);
  $$('[data-cmd]').forEach(button=>{
    button.onmousedown=e=>e.preventDefault();
    button.onclick=()=>{
      writing.focus();
      const cmd=button.dataset.cmd;
      document.execCommand(cmd,false,cmd==='formatBlock'?(document.queryCommandValue('formatBlock')==='h2'?'p':'h2'):null);
      refresh();
    };
  });
}

function printNote() {
  $('#print-area').innerHTML='<h1>'+escapeText($('[name="title"]').value||'Dokumen')+'</h1>'+cleanMarkup($('#writing').innerHTML);
  window.print();
}


// 6. Unggahan dan pratinjau
// Unggahan diproses di perangkat. Berkas HTML dan kode hanya ditampilkan sebagai teks.
async function preview(doc) {
  const extra=`<p class="preview-details">${escapeText(folderBy(doc.folder)?.name||'Tanpa folder')} · ${formatSize(bytes(doc))} · ${displayDate(doc.modified)}</p>`;
  openDialog(doc.name,extra+'<div class="preview-area" id="preview"></div>','Unduh',()=>{download(doc);return false;},'preview');
  $('.dialog-foot [data-action="dismiss"]').textContent='Tutup';
  const area=$('#preview'), ext=doc.name.split('.').pop().toLowerCase();
  objectURL=URL.createObjectURL(doc.blob);
  if(doc.type==='image') {
    const img=new Image();
    img.alt=doc.name;
    img.onerror=()=>{area.textContent='Gambar tidak bisa ditampilkan. Berkas asli tetap bisa diunduh.';};
    img.src=objectURL;area.append(img);
  } else if(doc.type==='pdf' && navigator.pdfViewerEnabled!==false) {
    const frame=document.createElement('iframe');
    frame.title=doc.name;
    frame.src=URL.createObjectURL(doc.blob.slice(0,doc.blob.size,'application/pdf'));
    URL.revokeObjectURL(objectURL);objectURL=frame.src;
    area.append(frame);
  } else if(doc.type==='text'||ext==='csv') {
    const pre=document.createElement('pre');
    pre.textContent=await doc.blob.slice(0,256000).text()+(doc.blob.size>256000?'\n\n… Unduh untuk membaca seluruh isi.':'');
    area.append(pre);
  } else {
    area.innerHTML=`<div class="empty">${paper(doc.type,58)}<h3>Pratinjau tidak tersedia</h3><p>Unduh berkas untuk membukanya di aplikasi yang sesuai.</p></div>`;
  }
}

async function openDoc(doc) {
  if(doc.deleted) {
    openDialog('Dokumen di Sampah','<p>Pulihkan dokumen ini terlebih dahulu agar bisa dibuka kembali.</p>','Pulihkan',()=>restore(doc));
    return;
  }
  view.first=0;
  if(!await update(next=>{next.docs.find(d=>d.id===doc.id).opened=Date.now();}))return;
  if(doc.blob)preview(doc);else editor(doc);
}

function restore(doc) {
  return update(next=>{delete next.docs.find(d=>d.id===doc.id).deleted;},'Dokumen dipulihkan.');
}

async function upload(files) {
  if(!files.length)return;
  const folder=folderBy(view.page)?.id||'';
  const items=files.map((file,i)=>({
    id:uid(),name:file.name,folder,type:detectType(file),modified:Date.now()-i,opened:0,
    blob:file.slice(0,file.size,file.type)
  }));
  const saved=await update(next=>{next.docs.unshift(...items);},items.length+' berkas ditambahkan.');
  if(saved) go(folder||'home');
}
$('#file-picker').addEventListener('change',e=>{
  const files=Array.from(e.target.files);
  e.target.value='';
  upload(files);
});
const shortSearch = matchMedia('(max-width: 580px)');
function setPlaceholder(){ $('#search').placeholder = shortSearch.matches ? 'Cari dokumen...' : 'Cari dokumen atau folder...'; }
setPlaceholder();
shortSearch.addEventListener('change',setPlaceholder);
$('#search').addEventListener('input',e=>{view.search=e.target.value.trim();view.limit=50;render();});
$('#shade').onclick=()=>toggleSidebar(false);

// 7. Tombol dan pintasan keyboard
// Satu listener juga menangani tombol yang baru dibuat saat dokumen dirender.
document.addEventListener('click',async event=>{
  const b=event.target.closest('button');
  const action=b?.dataset.action;
  if(!event.target.closest('#popover')&&b!==sourceButton)hideMenu();
  if(!b) {
    const tr=event.target.closest('[data-row]');
    if(tr&&!elDialog.open)openDoc(docBy(tr.dataset.row));
    return;
  }
  if(b.dataset.view)return go(b.dataset.view);
  if(!action)return;
  const doc=b.dataset.id?docBy(b.dataset.id):null;
  const key=b.dataset.key;
  if(b.closest('#popover'))hideMenu();
  switch(action){
    case 'open-sidebar':toggleSidebar(true);break;
    case 'close-sidebar':toggleSidebar(false);break;
    case 'home':go('home');break;
    case 'theme':setTheme(!document.documentElement.classList.contains('dark'));break;
    case 'help':guide();break;
    case 'profile':profile();break;
    case 'storage':storage();break;
    case 'new-folder':folderForm();break;
    case 'folder-menu':menu(b,[['edit-folder','Edit folder','edit'],['delete-folder','Hapus folder','trash']]);break;
    case 'edit-folder':folderForm(folderBy(view.page));break;
    case 'delete-folder':removeFolder();break;
    case 'new':editor();break;
    case 'upload':$('#file-picker').click();break;
    case 'dismiss':closeDialog();break;
    case 'prev':case 'next':view.first=Math.max(0,view.first+(action==='prev'?-1:1));renderRecent();break;
    case 'list':case 'grid':mode=action;preference('mode',mode);render();break;
    case 'clear':view.search='';$('#search').value='';render();$('#search').focus();break;
    case 'reset-filter':go(view.page);break;
    case 'sort':view.order=view.sort===key?-view.order:['name','folder'].includes(key)?1:-1;view.sort=key;render();break;
    case 'filter':menu(b,Object.entries(types).map(([k,v])=>['select-type',v,view.type===k?'check':'',k]));break;
    case 'select-type':view.type=key;view.limit=50;render();break;
    case 'load':view.limit+=50;render();break;
    case 'options':options(b,doc);break;
    case 'open':await openDoc(doc);break;
    case 'favorite':await update(next=>{next.docs.find(d=>d.id===doc.id).favorite=!doc.favorite;},doc.favorite?'Dihapus dari favorit.':'Ditambahkan ke favorit.');break;
    case 'rename':case 'move':renameOrMove(doc,action==='move');break;
    case 'download':download(doc);break;
    case 'print':printNote();break;
    case 'delete':await update(next=>{next.docs.find(d=>d.id===doc.id).deleted=Date.now();},'Dokumen dipindahkan ke Sampah.');break;
    case 'restore':await restore(doc);break;
    case 'destroy':trashConfirm(doc);break;
    case 'empty-trash':trashConfirm();break;
  }
});
document.addEventListener('keydown',e=>{
  if(elDialog.open){
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s' && $('#writing')){e.preventDefault();$('#form').requestSubmit();}
    return;
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
    e.preventDefault();hideMenu();toggleSidebar(false);$('#search').focus();$('#search').select();
  }
  if(e.key==='Escape'){
    if(sourceButton)sourceButton.focus();
    hideMenu();toggleSidebar(false);
    if(document.activeElement===$('#search')){$('#search').value='';view.search='';render();}
  }
});
window.addEventListener('resize',()=>{hideMenu();if(library)renderRecent();if(innerWidth>900)toggleSidebar(false);});
window.addEventListener('scroll',hideMenu,{passive:true});
window.addEventListener('beforeunload',event=>{if(draftChanged){event.preventDefault();event.returnValue='';}});
// 8. Persiapan saat halaman pertama kali dibuka
async function start(){
  $$('[data-icon]').forEach(el=>{el.innerHTML=icon(el.dataset.icon);});
  $('.avatar').innerHTML=portrait;
  $('#flight').innerHTML=flightArt;
  setTheme(getPref('theme')==='dark');
  try { library=await loadLibrary(); }
  catch {
    database=null;
    library=initialLibrary();
    $('#notice').textContent='Penyimpanan browser tidak tersedia. Perubahan hanya berlaku selama halaman ini terbuka.';
    $('#notice').hidden=false;
  }
  render();
}

// 9. Koleksi awal untuk pengunjung baru
/* Data latihan untuk pengunjung baru. Seluruh contoh dapat diedit atau dihapus. */
const defaultFolders = [
  {id:'tugas', name:'Tugas Kuliah', color:0},
  {id:'materi', name:'Materi Kuliah', color:1},
  {id:'proyek', name:'Proyek', color:2},
  {id:'pribadi', name:'Pribadi', color:3}
];

// Berkas PDF satu halaman untuk mendemonstrasikan pratinjau dan unduhan secara offline.
function samplePDF() {
  const stream = [
    '0.93 0.92 1 rg 0 685 595 157 re f',
    '0.36 0.28 0.87 rg 46 764 4 40 re f',
    'BT /F2 12 Tf 63 789 Td (HIMPUNAN MAHASISWA INFORMATIKA) Tj ET',
    '0.11 0.12 0.23 rg BT /F2 30 Tf 60 739 Td (Proposal Seminar Teknologi) Tj ET',
    'BT /F2 17 Tf 60 623 Td (Latar belakang) Tj ET',
    'BT /F1 13 Tf 60 594 Td 21 TL (Mahasiswa sering membuat antarmuka web tanpa menguji kemudahan) Tj T* (penggunaannya. Seminar ini mengajak peserta mengevaluasi rancangan) Tj T* (web bersama pengguna dan memperbaikinya berdasarkan hasil uji.) Tj ET',
    'BT /F2 17 Tf 60 490 Td (Tujuan kegiatan) Tj ET',
    'BT /F1 13 Tf 60 461 Td 21 TL (Peserta mampu menyusun skenario uji, mencatat hambatan pengguna,) Tj T* (dan mengusulkan satu perbaikan antarmuka yang dapat diukur.) Tj ET',
    'BT /F2 17 Tf 60 375 Td (Rangkaian acara) Tj ET',
    'BT /F1 13 Tf 60 346 Td 25 TL (09.00    Pembukaan dan pengenalan narasumber) Tj T* (09.15    Dasar pengujian antarmuka web) Tj T* (10.00    Praktik berpasangan dan pengamatan) Tj T* (11.00    Diskusi temuan dan penutup) Tj ET',
    'BT /F2 17 Tf 60 209 Td (Luaran) Tj ET',
    'BT /F1 13 Tf 60 180 Td (Setiap kelompok menyerahkan catatan uji dan satu rancangan perbaikan.) Tj ET',
    '0.35 0.29 0.88 rg BT /F2 10 Tf 60 50 Td (LEMBAR     /     CONTOH DOKUMEN KULIAH) Tj ET'
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'
  ];
  let pdf='%PDF-1.4\n', xref='xref\n0 7\n0000000000 65535 f \n';
  objects.forEach((obj,i)=>{
    xref += String(pdf.length).padStart(10,'0')+' 00000 n \n';
    pdf += (i+1)+' 0 obj\n'+obj+'\nendobj\n';
  });
  return new Blob([pdf+xref+'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF'],{type:'application/pdf'});
}

function initialLibrary() {
  const time = Date.now();
  const minutesAgo = m => time - m * 60000;
  const note = (id, name, folder, cover, minutes, opened, favorite, content) => ({
    id, name, folder, cover, type:'note', favorite, content,
    modified:minutesAgo(minutes), opened:minutesAgo(opened)
  });
  return {
    folders: defaultFolders.map(item=>({...item})),
    name:'Mahasiswa',
    docs:[
      note('web','Pemrograman Web','tugas',0,12,3,true,
        '<h2>Laporan praktikum</h2><p>Tujuan praktikum ini adalah membuat halaman daftar dokumen yang tetap mudah digunakan di laptop maupun ponsel.</p><h2>Pembagian fungsi</h2><ul><li><b>HTML</b> membentuk struktur navigasi, kolom pencarian, dan daftar dokumen.</li><li><b>CSS</b> mengatur warna, jarak, ukuran huruf, dan tata letak sesuai lebar layar.</li><li><b>JavaScript</b> menangani interaksi pengguna dan menyimpan perubahan.</li></ul><h2>Pengujian</h2><p>Buat dokumen baru, masukkan satu paragraf, lalu simpan. Cari dokumen berdasarkan judul dan muat ulang halaman. Periksa apakah isi, judul, dan folder masih sama.</p>'),
      {id:'proposal',name:'Proposal Seminar Teknologi.pdf',folder:'proyek',type:'pdf',modified:minutesAgo(48),opened:minutesAgo(160),favorite:false,blob:samplePDF()},
      note('design','Desain Antarmuka','proyek',1,95,22,false,
        '<h2>Rancangan ruang dokumen mahasiswa</h2><p>Mahasiswa perlu menemukan tugas yang sering dibuka tanpa mengingat lokasi foldernya. Halaman utama menampilkan dokumen terakhir, kolom pencarian, dan tautan ke Favorit.</p><h2>Alur utama</h2><ol><li>Pilih Buat dokumen.</li><li>Isi judul dan tentukan folder.</li><li>Tulis isi dokumen dan pilih Simpan.</li><li>Tandai dokumen dengan bintang untuk membukanya dari Favorit.</li></ol><h2>Uji kegunaan</h2><p>Minta teman mencari satu tugas, memindahkannya ke folder lain, lalu memulihkannya dari Sampah. Catat langkah yang membingungkan untuk diperbaiki.</p>'),
      {id:'jadwal',name:'Jadwal Perkuliahan.csv',folder:'pribadi',type:'sheet',modified:minutesAgo(170),opened:0,favorite:true,
        blob:new Blob(['Hari,Mata kuliah,Jam,Ruang\nSenin,Pemrograman Web,08.00,Lab 1\nSelasa,Sistem Operasi,10.00,302\nRabu,Jaringan Komputer,13.00,Lab 3\nKamis,Interaksi Manusia dan Komputer,09.00,204\nJumat,Manajemen Proyek,08.00,303'],{type:'text/csv'})},
      note('jaringan','Jaringan Komputer','materi',2,1440,75,false,
        '<h2>Topologi jaringan</h2><p>Topologi menggambarkan hubungan antarkomputer dalam suatu jaringan. Pemilihan topologi memengaruhi biaya pemasangan dan cara jaringan menangani gangguan.</p><ul><li><b>Star.</b> Setiap komputer terhubung ke perangkat pusat. Gangguan di satu kabel biasanya hanya memengaruhi satu komputer.</li><li><b>Bus.</b> Semua perangkat berbagi satu jalur utama. Gangguan di jalur tersebut dapat memutus komunikasi seluruh jaringan.</li><li><b>Mesh.</b> Perangkat memiliki beberapa jalur penghubung. Jalur cadangan membantu menjaga koneksi.</li></ul><h2>Contoh kasus</h2><p>Untuk laboratorium dengan dua puluh komputer, topologi star memudahkan teknisi memeriksa koneksi setiap meja melalui satu switch.</p>'),
      note('so','Sistem Operasi','materi',3,1920,250,false,
        '<h2>Manajemen berkas di Terminal</h2><p>Terminal menyediakan antarmuka berbasis teks untuk menjalankan perintah pada sistem operasi.</p><ul><li><b>pwd</b> menampilkan lokasi direktori aktif.</li><li><b>ls -a</b> menampilkan semua entri, termasuk file tersembunyi.</li><li><b>ls -l</b> menampilkan rincian izin, pemilik, dan ukuran berkas.</li><li><b>man ls</b> membuka panduan perintah ls. Tekan q untuk kembali.</li></ul>'),
      note('data','Perancangan Basis Data','tugas',2,3030,420,true,
        '<h2>Studi kasus perpustakaan</h2><p>Sistem menyimpan data anggota, buku, serta riwayat peminjaman. Setiap transaksi memuat identitas anggota, kode buku, tanggal pinjam, dan tanggal kembali.</p><h2>Relasi</h2><p>Satu anggota dapat melakukan banyak peminjaman. Sebuah buku juga dapat dipinjam berkali-kali pada waktu yang berbeda.</p>'),
      note('rapat','Notulen Kelompok','proyek',1,4900,680,false,
        '<h2>Agenda rapat</h2><p>Pembagian pekerjaan untuk demo aplikasi dokumen.</p><ul><li>Susun daftar fitur inti.</li><li>Uji tampilan pada laptop dan ponsel.</li><li>Latih alur presentasi dari membuat dokumen sampai memulihkannya.</li></ul>')
    ]
  };
}

// 10. Gambar dan ikon antarmuka
/* Ikon garis dan ilustrasi vektor. Semua tersedia tanpa koneksi internet. */
const paths = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
  clock: '<circle cx="12" cy="12" r="9.2"/><path d="M12 6.5V12l3.6 2.3"/>',
  star: '<path d="m12 2.4 3.07 6.25 6.91 1.02-4.99 4.88 1.17 6.89L12 18.18l-6.16 3.26 1.17-6.89-4.99-4.88 6.91-1.02Z"/>',
  trash: '<path d="M3.2 6h17.6m-15.7 0 .98 13.3a2.1 2.1 0 0 0 2.1 2h7.6a2.1 2.1 0 0 0 2.1-2L19 6M8.8 5.7V3.9c0-.8.65-1.4 1.4-1.4h3.6c.76 0 1.4.6 1.4 1.4v1.8M10 10.3v6.4m4-6.4v6.4"/>',
  search: '<circle cx="10.7" cy="10.7" r="7.45"/><path d="m16.1 16.1 5.25 5.25"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  upload: '<path d="M12 15V3m-4.8 4.9L12 3l4.8 4.9M4 14v4.5C4 20 5 21 6.4 21h11.2C19 21 20 20 20 18.5V14"/>',
  download: '<path d="M12 3v12m-4.5-4.5L12 15l4.5-4.5M4 15v3.5C4 20 5 21 6.4 21h11.2C19 21 20 20 20 18.5V15"/>',
  drive: '<rect x="2.5" y="12" width="19" height="8" rx="2.5"/><path d="M2.7 13.5 5.3 5.8A2.6 2.6 0 0 1 7.8 4h8.4a2.6 2.6 0 0 1 2.5 1.8l2.6 7.7M6.5 16h.1m3.2 0h.1"/>',
  info: '<circle cx="12" cy="12" r="9.5"/><path d="M12 11.5v5M12 7.5h.01"/>',
  help: '<circle cx="12" cy="12" r="9.4"/><path d="M9.35 9.2a2.72 2.72 0 0 1 5.4.4c0 2.05-2.75 2.3-2.75 4M12 16.75h.01"/>',
  moon: '<path d="M20.85 13.5A9.12 9.12 0 0 1 10.65 3a9.18 9.18 0 1 0 10.2 10.5Z"/>',
  sun: '<circle cx="12" cy="12" r="4.4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.5 1.5m11.2 11.2 1.5 1.5m0-14.2-1.5 1.5M6.4 17.6l-1.5 1.5"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  sort: '<path d="M12 4v16m-5-5 5 5 5-5"/>',
  more: '<path stroke-width="3.6" d="M5 12h.01M12 12h.01M19 12h.01"/>',
  filter: '<path d="M3 7h4m4.5 0H21M3 17h9m5 0h4"/><circle cx="9.25" cy="7" r="2.25"/><circle cx="14.5" cy="17" r="2.25"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13"/><path d="M3 5h.2M3 12h.2M3 19h.2" stroke-width="2.8"/>',
  tiles: '<rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><rect x="14" y="14" width="7" height="7" rx="1.2"/>',
  check: '<path d="m4.5 12.5 5 5L20 6.5"/>',
  edit: '<path d="m3.5 16.5-.75 4.75L7.5 20.5l13-13a2.2 2.2 0 0 0 0-3l-1-1a2.2 2.2 0 0 0-3 0l-13 13ZM14.5 5.5l4 4"/>',
  folder: '<path d="M2 18V6c0-1.1.9-2 2-2h5l2.5 2.8H20c1.1 0 2 .9 2 2V18c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2ZM2 10h20"/>',
  doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12c1.1 0 2-.9 2-2V8l-6-6Zm0 0v6h6M8 12h8m-8 4h6"/>',
  restore: '<path d="M3 11a9 9 0 1 1 2.7 7.4M3 5v6h6m3-3v5l3.5 2"/>',
  undo: '<path d="m9 5-5 5 5 5M4 10h10a6 6 0 0 1 6 6v2"/>',
  redo: '<path d="m15 5 5 5-5 5m5-5H10a6 6 0 0 0-6 6v2"/>',
  print: '<path d="M6 8V3h12v5m0 10h2a2 2 0 0 0 2-2v-5c0-1.1-.9-2-2-2H4a2 2 0 0 0-2 2v5c0 1.1.9 2 2 2h2m0-4h12v7H6zM17 11.6h1"/>',
  numbered: '<path d="M9 5h12M9 12h12M9 19h12M3 4l1-1v5m-1 7a1.7 1.7 0 1 1 3 1l-3 4h3.5"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2.5"/><path d="M15 4a2 2 0 0 0-2-1H5a2 2 0 0 0-2 2v8q0 2 2 2"/>'
};

function icon(name, size=20, fill=false) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
}

const colors = ['#f4b349','#6299f6','#a287f4','#50bfa0','#f17b92','#fc9067'];
function folderIcon(color, size=20) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${colors[color] || '#a7b0c3'}">
    <path d="M1.2 6A2.7 2.7 0 0 1 4 3.3h5a2.6 2.6 0 0 1 1.9.8l1.9 2h7.3a2.7 2.7 0 0 1 2.7 2.7v9.1a2.7 2.7 0 0 1-2.7 2.7H4a2.7 2.7 0 0 1-2.8-2.7Z"/>
    <path d="M1.2 10.1a2.5 2.5 0 0 1 2.5-2.5h16.6a2.5 2.5 0 0 1 2.5 2.5v7.6q0 2.9-2.8 2.9H4q-2.8 0-2.8-2.9Z" fill="white" opacity=".16"/>
  </svg>`;
}

const fileColors = {note:'#5086f7',pdf:'#f26567',sheet:'#36b785',slide:'#fb9552',image:'#9676ed',text:'#5797db',other:'#929eb1'};
function paper(type, size=29) {
  const symbols = {
    pdf:'<path d="M7 24c-3-3 14-10 15-6 .8 3-7-1-9-6s2-6 2-2-6 17-8 14Z" stroke-width="1.5"/>',
    sheet:'<rect x="7.1" y="12.3" width="13.8" height="11.5" rx="1"/><path d="M12 12.5v11M7.3 16.3h13.2M7.3 20h13.2" stroke-width="1.35"/>',
    image:'<circle cx="18" cy="14" r="1.5"/><path d="m6 23 6-7 4.5 5 2.5-2.3 3 4.3Z"/>',
    slide:'<path d="M13 11a6.5 6.5 0 1 0 7 7h-7Z"/><path d="M16 10.5v4.7h4.8A6 6 0 0 0 16 10.5" fill="white"/>'
  };
  return `<svg aria-hidden="true" width="${size}" height="${size*1.14}" viewBox="0 0 28 32"><path fill="${fileColors[type]}" d="M5.6.8H17l8.8 8.9v18A3.4 3.4 0 0 1 22.4 31H5.6a3.4 3.4 0 0 1-3.4-3.3V4.2A3.4 3.4 0 0 1 5.6.8Z"/><path fill="#fff" opacity=".53" d="M17 .8v6.1c0 1.5 1.2 2.8 2.8 2.8h6Z"/><g stroke="#fff" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${symbols[type] || '<path d="M8 13.4h12M8 18h12M8 22.6h8"/>'}</g></svg>`;
}

/* Gambar profil ilustratif, bukan foto pengguna. */
const portrait = `<svg viewBox="0 0 64 64" aria-hidden="true">
 <circle cx="32" cy="32" r="32" fill="#d7ddff"/>
 <path fill="#383d75" d="M8 64q1-14 18-17l14 1q13 3 17 16Z"/>
 <path fill="#eda774" d="M25 41h15v9q-5 10-15 0Z"/>
 <path fill="#ffc395" d="M17 26q0-18 16-17 17 0 15 21 5-3 4 3-.4 4-5 5Q44 49 33 49q-10 0-14-12-6 1-6-6 0-4 4-2Z"/>
 <path fill="#202138" d="M17 31q-6-13 1-18-3-1-2-5 6 3 14-1 13-5 17 5 8 0 2 18l-2 3-3-13q-13 6-22 0l-3 12Z"/>
 <path fill="none" stroke="#202138" stroke-width="1.7" stroke-linecap="round" d="M24 27q2-2 5-1m8 0q3-1 5 1m-13 13q4 3 8 0"/>
 <path fill="none" stroke="#d28a65" stroke-width="1.3" stroke-linecap="round" d="m33 32-1 4h2"/>
 <path stroke="#202138" stroke-linecap="round" stroke-width="3" d="M27 31v1m12-1v1"/>
 <path d="M21 49q10 14 22 0" fill="none" stroke="#fafafa" stroke-width="2.5"/></svg>`;

const flightArt = `<svg viewBox="0 0 224 107" fill="none" aria-hidden="true">
  <defs><linearGradient id="wing" x2=".7" y2=".8"><stop stop-color="#b1a9ff"/><stop offset="1" stop-color="#7a66f1"/></linearGradient></defs>
  <path d="M-15 70C38 108 103 47 68 44C37 41 65 107 131 54" stroke="#a29ad9" stroke-dasharray="4 5" stroke-linecap="round" stroke-width="1.6"/>
  <path d="m104 37 79-22-49 48-6-18Z" fill="#b3adfc"/>
  <path d="m128 45 55-30-48 47Z" fill="#8276e1"/>
  <path d="m134 63 12-18 37-30Z" fill="#5e50be"/>
  <path d="m134 49 49-34-17 53Z" fill="url(#wing)"/>
  <path d="M94 12v12m-6-6h12m84 51v10m-5-5h10" stroke="#cbc5ff" stroke-width="2"/>
  <circle cx="54" cy="26" r="2.2" fill="#a694fa"/><circle cx="200" cy="37" r="2.2" fill="#b1b7f8"/>
</svg>`;

// Setiap sampul memakai ID sendiri agar gradasinya tetap benar saat berganti tampilan.
let artNumber = 0;
const designs = [
  ['#edeaff','#c9c0ff','#322767'],
  ['#fff0de','#ffd3ac','#67351e'],
  ['#def7f4','#a2e4e1','#104845'],
  ['#e7efff','#c0d7ff','#183c7e']
];

function artwork(index) {
  const suffix = 'c' + (++artNumber);
  const [, , ink] = designs[index];
  const [base, mid, dark] = [
    ['#d5d0ff','#9381ff','#5b40df'],['#ffe6c5','#fdaf68','#e36638'],
    ['#c8f8ed','#4cc9bf','#007b86'],['#e0ebff','#74aeff','#3769ea']
  ][index];
  const defs = `<defs>
    <linearGradient id="a@" x1=".1" y1="0" x2=".9" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="${base}"/></linearGradient>
    <linearGradient id="b@" x1=".1" y1="0" x2=".85" y2="1"><stop stop-color="${base}"/><stop offset="1" stop-color="${mid}"/></linearGradient>
    <linearGradient id="d@" x2="1" y2=".2"><stop stop-color="${mid}"/><stop offset="1" stop-color="${dark}"/></linearGradient>
    <linearGradient id="e@" x2="0" y2="1"><stop stop-color="${mid}"/><stop offset="1" stop-color="${dark}"/></linearGradient>
    <radialGradient id="r@" cx=".28" cy=".16" r=".92"><stop stop-color="#fffffe"/><stop offset=".5" stop-color="${mid}"/><stop offset="1" stop-color="${dark}"/></radialGradient>
    <pattern id="grid@" width="44" height="22" patternUnits="userSpaceOnUse">
      <path d="m0 0 44 22m0-22L0 22" fill="none" stroke="white" opacity=".63" stroke-width=".9"/>
    </pattern>
  </defs>`;
  const layer = (y,top,side)=> `<g transform="translate(0 ${y})">
    <path d="M55 70v10q0 5 8 9l65 32q12 6 24 0l65-32q8-4 8-9V70Z" fill="${side}"/>
    <path d="m63 62 64-32q13-6 26 0l64 32q16 8 0 16l-64 32q-13 7-26 0L63 78Q47 70 63 62Z" stroke="white" stroke-opacity=".49" fill="url(#${top}@)"/>
    </g>`;
  let art;
  if (index === 0) {
    art = `<path d="M0 190V120L250 0v190" fill="url(#grid@)"/>
    <ellipse cx="149" cy="152" rx="78" ry="24" fill="${dark}" opacity=".12"/>
    ${layer(52,'d','#5941cf')}${layer(25,'b','#806be9')}${layer(-3,'a','#aca1f9')}
    <path stroke="#7154eb" stroke-width="6.6" stroke-linecap="round" stroke-linejoin="round" fill="none" d="m118 55-18 9 18 9m44-18 18 9-18 9m-14-24-16 30"/>
    <circle cx="49" cy="43" r="9" fill="url(#r@)"/><circle cx="215" cy="136" r="12" fill="url(#r@)"/>
    <path d="M197 14q1 13 12 14-11 1-12 14-1-13-12-14 11-1 12-14M31 102q1 9 9 10-8 1-9 10-1-9-9-10 8-1 9-10" fill="white"/>`;
  } else if (index === 1) {
    art = `<circle cx="163" cy="96" r="84" fill="none" stroke="white" stroke-width="1.4"/>
    <circle cx="163" cy="96" r="71" fill="none" stroke="white" opacity=".63"/>
    <circle cx="88" cy="64" r="32" fill="url(#e@)"/>
    <path d="M98 196v-77a80 80 0 0 1 160 0v77h-38v-77a42 42 0 0 0-84 0v77Z" fill="url(#d@)"/>
    <path d="M121 196v-69a78 78 0 0 1 156 0v69h-35v-69a43 43 0 0 0-86 0v69Z" fill="url(#b@)"/>
    <path d="M236 85v109h-27V90q13-6 27-5" fill="#ff9956"/>
    <path d="M148 195v-61a67 67 0 0 1 134 0v61h-27v-61a40 40 0 1 0-80 0v61Z" fill="url(#a@)"/>
    <path d="m183 142 76-26v74H20Z" fill="url(#e@)"/>
    ${Array.from({length:6}, (_,i)=>`<g transform="translate(${10+i*18},${177-i*15})"><path d="M0 0h62v85H0Z" fill="url(#e@)"/><path d="m0 0 26-11h63L62 0Z" fill="#ffe6c3"/><path d="m62 0 27-11v80l-27 16Z" fill="url(#d@)"/></g>`).join('')}
    <circle cx="40" cy="122" r="9" fill="url(#r@)"/><circle cx="220" cy="32" r="5" fill="white"/>`;
  } else {
    const mesh = Array.from({length:32},(_,i)=>`<path d="M-18 ${172+i*2} C72 ${165-i*4},100 ${-58+i*6},182 ${92+i*2} Q224 ${160+i},278 ${67+i*4}"/>`).join('');
    art = `<circle cx="160" cy="96" r="74" stroke="white" fill="none" stroke-width="1.2"/>
      <circle cx="160" cy="96" r="55" stroke="white" fill="none" opacity=".6"/>
      <circle cx="164" cy="77" r="50" fill="url(#r@)"/>
      <path d="M50 190Q200 136 257 26v165Z" fill="url(#b@)"/>
      <path d="M0 175C69 158 104-50 182 92Q224 160 269 67V198H0Z" fill="url(#d@)"/>
      <g fill="none" stroke="#efffff" stroke-width=".85" opacity=".73">${mesh}</g>
      <path d="M48 190C176 185 198 68 254 52V192Z" fill="url(#d@)" opacity=".82"/>
      <g stroke="white" opacity=".58" fill="none" stroke-width=".8">${Array.from({length:19},(_,i)=>`<path d="M${38+i*8} 195C${170+i*4} 190 184 ${64+i*5} 266 ${50+i*5}"/>`).join('')}</g>
      <circle cx="60" cy="50" r="12" fill="url(#r@)"/><circle cx="221" cy="114" r="10" fill="url(#a@)"/>
      <circle cx="100" cy="22" r="4" fill="#fff"/>
      <path d="M72 125q1 13 12 14-11 1-12 14-1-13-12-14 11-1 12-14" fill="white"/>`;
  }
  return `<svg class="cover-art" viewBox="0 0 250 190" aria-hidden="true" fill="${ink}">${(defs+art).replaceAll('@',suffix)}</svg>`;
}

// Semua fungsi dan data sudah siap.
start();
