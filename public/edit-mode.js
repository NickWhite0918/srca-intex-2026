// Registered wording only. Dynamic business records retain their own forms and permissions.
(() => {
 const controls=document.querySelector('.edit-mode-banner[data-inline-controls]');if(!controls)return;
 const bar=document.querySelector('.inline-editor-bar'),status=bar.querySelector('[data-inline-status]'),description=bar.querySelector('[data-inline-description]'),browseButton=controls.querySelector('[data-inline-browse]');
 let active=null,busy=false,browse=false,loading=0;
 try{browse=sessionStorage.getItem('srca:inline-browse')==='yes';}catch{}
 const showMode=()=>{document.body.classList.toggle('inline-browsing',browse);browseButton.setAttribute('aria-pressed',String(browse));browseButton.textContent=browse?'Click to edit wording':'Browse / use forms';};showMode();
 const tell=(text,error=false)=>{status.textContent=text;status.classList.toggle('error',error);};
 const text=node=>node.innerText.replace(/\r\n/g,'\n'),dirty=()=>active&&text(active.node).trim()!==String(active.data.value).trim();
 const ready=value=>{busy=value;for(const button of bar.querySelectorAll('button'))button.disabled=value;};
 const finishNode=node=>{node.contentEditable='false';if(node.parentElement.closest('a,button')){node.removeAttribute('role');node.tabIndex=-1;}else{node.setAttribute('role','button');node.tabIndex=0;}node.removeAttribute('aria-multiline');node.classList.remove('inline-copy-active');};
 const restore=()=>{loading++;if(active){active.node.textContent=active.original;finishNode(active.node);}active=null;bar.hidden=true;};
 const leave=()=>{if(dirty()&&!window.confirm('Discard this unsaved text change?'))return false;restore();return true;};
 async function api(url,options={}){
  let response;try{response=await fetch(url,{...options,headers:{Accept:'application/json',...options.headers}});}catch{throw Error('Could not connect. Your unsaved text is still here; check your connection and try again.');}const data=await response.json().catch(()=>null);
  if(!data||response.redirected)throw Object.assign(Error('Sign in again, then reopen the wording. Your unsaved text is still here.'),{status:401});
  if(!response.ok)throw Object.assign(Error(data?.error||'Could not save. Your text is still here; check your connection and try again.'),{status:response.status});return data;
 }
 async function open(node){
  if(busy||active?.node===node||!leave())return;const request=++loading;
  bar.hidden=false;tell('Loading the latest draft…');description.textContent='Edit wording';ready(true);
  try{
   const data=await api('/api/content/inline?'+new URLSearchParams({target:node.dataset.inlineTarget,field:node.dataset.inlineField}));if(request!==loading)return;
   active={node,data,original:node.textContent};node.textContent=data.value;node.contentEditable='plaintext-only';node.setAttribute('role','textbox');node.setAttribute('aria-multiline',String(data.multiline));node.classList.add('inline-copy-active');
   description.textContent=(data.shared?'Shared wording · ':'')+data.max+' characters maximum';bar.querySelector('[data-inline-review]').href=data.reviewUrl;
   tell(data.draft?'Editing the latest draft. Visitors still see the published version.':'Type here. Ctrl+Enter saves; Escape cancels.');
   node.focus();const range=document.createRange();range.selectNodeContents(node);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);requestAnimationFrame(()=>node.scrollIntoView({block:'center',behavior:'instant'}));
  }catch(error){tell(error.message,true);}finally{ready(false);}
 }
 async function save(publish=false){
  if(!active||busy)return;const value=text(active.node);
  if(value.length>active.data.max){tell('Use at most '+active.data.max+' characters. Your text has '+value.length+'.',true);return;}
  ready(true);tell(publish?'Publishing…':'Saving draft…');
  try{
   const data=await api('/api/content/inline',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':controls.dataset.csrf},body:JSON.stringify({target:active.data.target,field:active.data.field,version:active.data.version,value,publish})});
   for(const node of document.querySelectorAll('[data-inline-target]'))if(node.dataset.inlineTarget===active.data.target&&node.dataset.inlineField===active.data.field)node.textContent=data.value;
   finishNode(active.node);active=null;const url=new URL(location.href);if(publish)url.searchParams.delete('preview');else url.searchParams.set('preview',data.previewId);history.replaceState(null,'',url);
   bar.querySelector('[data-inline-review]').href=data.reviewUrl;description.textContent='';tell(publish?'Published. This wording is now live.':'Draft saved. Visitors still see the published version. Open the draft to send it for review.');
  }catch(error){tell(error.status===409?'Someone changed this text. Your unsaved text is still here. Copy it, then cancel and reopen the wording to review the latest draft.':error.message,true);}finally{ready(false);}
 }
 bar.querySelector('[data-inline-save]').addEventListener('click',()=>save());bar.querySelector('[data-inline-publish]')?.addEventListener('click',()=>save(true));bar.querySelector('[data-inline-cancel]').addEventListener('click',()=>{if(!busy)restore();});
 browseButton.addEventListener('click',()=>{if(busy||!leave())return;browse=!browse;try{sessionStorage.setItem('srca:inline-browse',browse?'yes':'no');}catch{}showMode();});
 controls.querySelector('form').addEventListener('submit',()=>{try{sessionStorage.removeItem('srca:inline-browse');}catch{}});
 function targetFor(event){if(browse||event.target.closest('[data-inline-controls],.edit-panel,.edit-button'))return null;return event.target.closest('[data-inline-target]')||event.target.closest('button,a')?.querySelector('[data-inline-target]');}
 for(const node of document.querySelectorAll('[data-inline-target]'))finishNode(node);
 document.addEventListener('click',event=>{const node=targetFor(event);if(!node)return;event.preventDefault();event.stopImmediatePropagation();if(active?.node!==node)open(node);},true);
 document.addEventListener('keydown',event=>{
  if(event.target===active?.node){if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(!busy)restore();}else if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();save();}else if(event.key==='Enter'&&!active.data.multiline)event.preventDefault();return;}
  const node=targetFor(event);if(node&&(event.key==='Enter'||event.key===' ')){event.preventDefault();event.stopImmediatePropagation();open(node);}
 },true);
 document.addEventListener('paste',event=>{if(event.target!==active?.node)return;event.preventDefault();const value=event.clipboardData.getData('text/plain'),selection=getSelection();if(!selection.rangeCount)return;const range=selection.getRangeAt(0);range.deleteContents();const node=document.createTextNode(value);range.insertNode(node);range.setStartAfter(node);range.collapse(true);selection.removeAllRanges();selection.addRange(range);});
 document.addEventListener('input',event=>{if(event.target===active?.node)requestAnimationFrame(()=>{const rect=active?.node.getBoundingClientRect();if(rect&&(rect.top<controls.getBoundingClientRect().bottom+12||rect.bottom>innerHeight-bar.offsetHeight-20))active.node.scrollIntoView({block:'center',behavior:'instant'});});});
 window.addEventListener('beforeunload',event=>{if(dirty()){event.preventDefault();event.returnValue='';}});

 // Complex section/photo forms and their consent controls remain available in the existing panel.
 const panel=document.createElement('dialog');panel.className='edit-panel';panel.setAttribute('aria-label','Edit this part of the page');panel.innerHTML='<div class="edit-panel-bar"><strong class="edit-panel-title"></strong><button type="button" class="edit-panel-close">Close</button></div><iframe class="edit-panel-frame" title="Content editor"></iframe>';document.body.append(panel);const frame=panel.querySelector('iframe');
 const close=()=>{panel.close();frame.src='about:blank';};panel.querySelector('.edit-panel-close').addEventListener('click',close);panel.addEventListener('cancel',close);
 const openPanel=(target,label)=>{if(busy||!leave())return;panel.querySelector('.edit-panel-title').textContent=label||'Edit';frame.src='/admin/content/open?'+new URLSearchParams({target,embed:'1'});panel.showModal();};
 for(const button of document.querySelectorAll('[data-edit-all]'))button.addEventListener('click',()=>openPanel(button.dataset.editAll,button.dataset.editLabel));
 for(const part of document.querySelectorAll('[data-edit]')){
  const host=part.tagName==='IMG'?part.parentElement:part;if(getComputedStyle(host).position==='static')host.classList.add('edit-host');const button=document.createElement('button');button.type='button';button.className='edit-button'+(part.tagName==='IMG'?' is-photo':'');button.textContent=part.tagName==='IMG'?'✎ Photo':'Section settings';button.setAttribute('aria-label','Edit '+(part.dataset.editLabel||'this part'));button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();openPanel(part.dataset.edit,part.dataset.editLabel);});host.prepend(button);if(part.dataset.edit.startsWith('page:'))discover(part);
 }
 async function discover(part){
  try{const data=await api('/api/content/inline-section?'+new URLSearchParams({target:part.dataset.edit}));const walker=document.createTreeWalker(part,NodeFilter.SHOW_TEXT),nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
   for(const node of nodes){if(!node.textContent.trim()||node.parentElement.closest('[data-inline-target],button,input,textarea,select,script,style,.edit-button,[aria-hidden="true"]'))continue;const matches=data.fields.filter(f=>f.values.some(v=>typeof v==='string'&&v.trim()===node.textContent.trim()));if(matches.length!==1)continue;const span=document.createElement('span');span.className='inline-copy';span.tabIndex=0;span.dataset.inlineTarget=data.target;span.dataset.inlineField=matches[0].field;span.textContent=node.textContent;node.replaceWith(span);}
  }catch{/* Section settings remains usable if field discovery is unavailable. */}
 }
 window.addEventListener('message',event=>{if(event.origin!==location.origin||event.source!==frame.contentWindow||event.data?.type!=='srca-content')return;const url=new URL(location.href);url.searchParams.delete('preview');if(event.data.status==='saved'&&/^[a-f0-9-]{36}$/.test(event.data.previewId||''))url.searchParams.set('preview',event.data.previewId);location.assign(url);});
})();
