const token=document.getElementById('token'), enabled=document.getElementById('enabled'), status=document.getElementById('status');
chrome.storage.local.get(['enabled'],data=>enabled.checked===undefined?null:(enabled.checked=data.enabled===true));
document.getElementById('save').addEventListener('click',async()=>{
  const value=token.value.trim();
  if(!/^[a-zA-Z0-9_-]{50,110}$/.test(value)){status.textContent='Invalid Feed token format';return;}
  await chrome.storage.local.set({feedToken:value,enabled:enabled.checked});
  token.value='';status.textContent='Saved locally. The extension does not confirm X has saved the post.';
});
document.getElementById('clear').addEventListener('click',async()=>{
  await chrome.storage.local.remove(['feedToken']);await chrome.storage.local.set({enabled:false});
  token.value='';enabled.checked=false;status.textContent='Disabled and token erased.';
});
