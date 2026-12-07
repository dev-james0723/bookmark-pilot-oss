/* Token stays in extension storage, never in X page or content script. */
const nextAllowedByPost = new Map();
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'x-bookmark-observed' || !sender.tab?.url?.match(/^https:\/\/(?:www\.)?(?:x|twitter)\.com\//)) return;
  if (!/^\d{1,25}$/.test(message.postId)) return;
  const now = Date.now();
  if (now < (nextAllowedByPost.get(message.postId) || 0)) return;
  nextAllowedByPost.set(message.postId, now + 15000);
  if (nextAllowedByPost.size > 200) nextAllowedByPost.clear();
  chrome.storage.local.get(['feedToken','enabled'], async config => {
    if (config.enabled !== true || !/^[a-zA-Z0-9_-]{50,110}$/.test(config.feedToken || '')) return;
    try {
      const response = await fetch('http://localhost:3000/api/social-feed/events', {
        method:'POST',headers:{'Authorization':'Bearer '+config.feedToken,'Content-Type':'application/json'},
        body:JSON.stringify({postId:message.postId,source:'mac_browser'}),cache:'no-store'
      });
      await chrome.storage.local.set({lastWakeAt:new Date().toISOString(),lastWakeStatus:response.status});
    } catch {
      await chrome.storage.local.set({lastWakeAt:new Date().toISOString(),lastWakeStatus:'network-error'});
    }
  });
});
