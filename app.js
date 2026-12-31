(() => {
  const cfg = window.DJ_REQUEST_CONFIG || {};
  const configured = cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes('PASTE_') && cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_ANON_KEY.includes('PASTE_');
  const isDashboard = new URLSearchParams(location.search).has('dashboard') || location.hash === '#dashboard';
  const $ = id => document.getElementById(id);
  $('customer-view').classList.toggle('hidden', isDashboard);
  $('dashboard-view').classList.toggle('hidden', !isDashboard);
  let supabase = null, requests = [], channel = null, toastTimer = null, lastIds = new Set();
  if (configured && window.supabase) supabase = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  const configError = 'The website has not been connected to Supabase yet. Please check config.js.';
  function showMessage(id, msg, success=false){const el=$(id);el.textContent=msg;el.classList.toggle('success',success)}
  function toast(msg){const el=$('toast');el.textContent=msg;el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),3500)}
  function safe(value){return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
  function timeLabel(value){return new Date(value).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}
  function statusLabel(s){return ({pending:'WAITING',approved:'APPROVED',declined:'DECLINED',played:'PLAYED'})[s]||s.toUpperCase()}

  if(!isDashboard){
    $('request-form').addEventListener('submit', async e=>{
      e.preventDefault(); const button=$('submit-request'); if(button.disabled)return;
      if(!supabase){showMessage('customer-message',configError);return;}
      const artist=$('artist').value.trim(), song=$('song').value.trim();
      if(!artist||!song){showMessage('customer-message','Please enter both the artist name and song title.');return;}
      button.disabled=true;button.textContent='SENDING REQUEST…';showMessage('customer-message','');
      try{const {error}=await supabase.from('song_requests').insert({artist_name:artist,song_title:song});if(error)throw error;
        $('request-form').reset();showMessage('customer-message','YOUR REQUEST HAS BEEN SENT! Thanks for getting involved. The DJ will review your request.',true);
      }catch(err){console.error(err);showMessage('customer-message','Sorry, your request could not be sent. Please check your connection and try again.');}
      finally{button.disabled=false;button.innerHTML='SUBMIT REQUEST <span aria-hidden="true">↗</span>';}
    });
    return;
  }
  if(!supabase){$('connection-state').textContent='NOT CONFIGURED';showMessage('login-message',configError);$('login-message').textContent=configError;return;}

  $('login-form').addEventListener('submit',async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;showMessage('login-message','Signing in…');
    const {error}=await supabase.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});b.disabled=false;
    if(error){showMessage('login-message','Sign-in failed. Check your email and password.');return;}showMessage('login-message','');await startDashboard();});
  $('logout-button').addEventListener('click',async()=>{if(channel)await supabase.removeChannel(channel);await supabase.auth.signOut();$('dashboard-content').classList.add('hidden');$('login-panel').classList.remove('hidden');$('connection-state').textContent='SIGNED OUT';});
  $('search-requests').addEventListener('input',render);$('filter-status').addEventListener('change',render);
  $('clear-played').addEventListener('click',async()=>{const count=requests.filter(r=>r.status==='played').length;if(!count){toast('There are no completed requests to clear.');return;}if(!confirm(`Delete all ${count} played requests? This cannot be undone.`))return;
    const {error}=await supabase.from('song_requests').delete().eq('status','played');if(error)toast('Could not clear completed requests.');else toast('Completed requests cleared.');});
  $('download-qr').addEventListener('click',()=>{const canvas=$('qr-holder').querySelector('canvas');if(!canvas){toast('QR code is not ready. Check your published website URL in config.js.');return;}const a=document.createElement('a');a.href=canvas.toDataURL('image/png');a.download='dj-song-request-qr.png';a.click();});
  supabase.auth.getSession().then(({data})=>{if(data.session)startDashboard();else $('connection-state').textContent='AWAITING SIGN IN';});
  supabase.auth.onAuthStateChange((event,session)=>{if(event==='SIGNED_OUT'){$('dashboard-content').classList.add('hidden');$('login-panel').classList.remove('hidden');}});

  async function startDashboard(){
    $('login-panel').classList.add('hidden');$('dashboard-content').classList.remove('hidden');$('connection-state').innerHTML='<i></i> CONNECTING';
    const {data,error}=await supabase.from('song_requests').select('*').order('created_at',{ascending:false}).limit(1000);
    if(error){toast('Could not load requests. Check your DJ account permissions.');console.error(error);return;}
    requests=data||[];lastIds=new Set(requests.map(r=>r.id));render();$('connection-state').classList.add('online');$('connection-state').innerHTML='<i></i> DATABASE CONNECTED';
    if(channel)await supabase.removeChannel(channel);
    channel=supabase.channel('dj-song-requests-live').on('postgres_changes',{event:'*',schema:'public',table:'song_requests'},payload=>{
      if(payload.eventType==='INSERT'){const row=payload.new;if(!lastIds.has(row.id)){lastIds.add(row.id);requests.unshift(row);toast(`NEW REQUEST: ${row.artist_name} — ${row.song_title}`);$('live-pill').classList.add('new-request');setTimeout(()=>$('live-pill').classList.remove('new-request'),2500);}}
      else if(payload.eventType==='UPDATE'){requests=requests.map(r=>r.id===payload.new.id?payload.new:r);}
      else if(payload.eventType==='DELETE'){requests=requests.filter(r=>r.id!==payload.old.id);}
      render();
    }).subscribe(status=>{if(status==='SUBSCRIBED'){$('connection-state').classList.add('online');$('connection-state').innerHTML='<i></i> LIVE UPDATES ON';}else if(status==='CHANNEL_ERROR'){$('connection-state').classList.remove('online');$('connection-state').textContent='LIVE CONNECTION ISSUE';}});
    buildQr();
  }
  function render(){
    const counts={pending:0,approved:0,declined:0,played:0};requests.forEach(r=>counts[r.status]=(counts[r.status]||0)+1);
    $('waiting-count').textContent=counts.pending;$('approved-count').textContent=counts.approved;$('played-count').textContent=counts.played;$('declined-count').textContent=counts.declined;
    const q=$('search-requests').value.toLowerCase().trim(),filter=$('filter-status').value;
    const filtered=requests.filter(r=>(filter==='all'||r.status===filter)&&(`${r.artist_name} ${r.song_title}`).toLowerCase().includes(q));
    $('requests-list').innerHTML=filtered.length?filtered.map(r=>`<article class="request-item" data-id="${safe(r.id)}"><div class="request-main"><div><div class="track-artist">${safe(r.artist_name)}</div><div class="track-title">${safe(r.song_title)}</div></div><div class="track-time">${timeLabel(r.created_at)}</div></div><span class="status-tag status-${safe(r.status)}">${statusLabel(r.status)}</span><div class="request-actions">${r.status==='pending'?`<button class="action-button accept" data-action="approved">✓ ACCEPT / ADD TO PLAYLIST</button><button class="action-button decline" data-action="declined">DECLINE</button>`:''}${r.status==='approved'?`<button class="action-button played" data-action="played">✓ MARK AS PLAYED</button>`:''}<button class="action-button delete" data-action="delete">DELETE</button></div></article>`).join(''):'<div class="empty-state">No matching requests found.</div>';
    $('requests-list').querySelectorAll('button[data-action]').forEach(btn=>btn.addEventListener('click',()=>changeRequest(btn.closest('[data-id]').dataset.id,btn.dataset.action)));
    const approved=requests.filter(r=>r.status==='approved');$('approved-queue').innerHTML=approved.length?approved.map((r,i)=>`<div class="queue-item"><span class="queue-number">${String(i+1).padStart(2,'0')}</span><div><strong>${safe(r.artist_name)}</strong><small>${safe(r.song_title)}</small></div></div>`).join(''):'<div class="empty-state">No approved requests yet.</div>';
  }
  async function changeRequest(id,action){const row=requests.find(r=>r.id===id);if(!row)return;let result;
    if(action==='delete'){if(!confirm(`Delete “${row.song_title}” by ${row.artist_name}?`))return;result=await supabase.from('song_requests').delete().eq('id',id);}
    else{result=await supabase.from('song_requests').update({status:action}).eq('id',id);}
    if(result.error){console.error(result.error);toast('That change could not be saved. Please try again.');return;}
    if(action==='approved')toast('Added to your approved playlist queue.');else if(action==='declined')toast('Request declined.');else if(action==='played')toast('Marked as played.');else toast('Request deleted.');
  }
  function buildQr(){const holder=$('qr-holder');holder.innerHTML='';const url=cfg.SITE_URL||'';if(!url.startsWith('https://')||url.includes('YOUR-GITHUB')){holder.innerHTML='<span>ADD YOUR PUBLISHED HTTPS WEBSITE URL TO config.js</span>';$('qr-note').textContent='The QR code will use this exact published URL.';return;}
    if(!window.QRCode){holder.textContent='QR library unavailable. Check internet connection.';return;}new QRCode(holder,{text:url,width:170,height:170,colorDark:'#080912',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.H});$('qr-note').textContent=url;
  }
})();
