/* Detect a visible user bookmark action, not an X API event. X UI may change. */
(() => {
  const cooldown = new Map();
  const statusId = /\/status\/(\d{1,25})(?:[/?#]|$)/;
  document.addEventListener('click', event => {
    if (!event.isTrusted) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest('button,[role="menuitem"],[data-testid]');
    if (!button) return;
    const label = [button.getAttribute('aria-label'), button.getAttribute('data-testid'), button.textContent]
      .filter(Boolean).join(' ').trim().slice(0,200);
    // Bookmarks may be toggled through a menu. Never interpret a remove action as a new Save.
    if (!/(?:^|\W)(bookmark|add to bookmarks|加入書籤|加入收藏|收藏)(?:\W|$)/i.test(label) ||
        /(remove|delete|undo|取消|移除|刪除|删除|已收藏)/i.test(label)) return;
    const article = button.closest('article');
    const link = article?.querySelector('a[href*="/status/"]');
    const id = link?.getAttribute('href')?.match(statusId)?.[1] || location.pathname.match(statusId)?.[1];
    if (!id) return;
    const last = cooldown.get(id) || 0;
    if (Date.now() - last < 15000) return;
    cooldown.set(id, Date.now());
    // Wait for X to process the click; the server's official API verifies the state.
    setTimeout(() => chrome.runtime.sendMessage({type:'x-bookmark-observed',postId:id}), 400);
  }, true);
})();
