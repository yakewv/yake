// Adds the 写小说 entry to the top bar. Installed only in yake's user extension folder,
// and additionally gated by the server (/api/plugins/uake-novel/allowed).
(async function () {
    try {
        const r = await fetch('/api/plugins/uake-novel/allowed', { credentials: 'same-origin', cache: 'no-store' });
        if (!r.ok) return;
        const j = await r.json();
        if (!j.allowed) return;
        const holder = document.getElementById('top-settings-holder');
        if (!holder || document.getElementById('uake-novel-drawer')) return;
        const d = document.createElement('div');
        d.id = 'uake-novel-drawer';
        d.className = 'drawer';
        d.innerHTML = '<div class="drawer-toggle"><div class="drawer-icon fa-solid fa-feather-pointed closedIcon interactable" title="写小说（单独窗口）" data-i18n="[title]写小说" tabindex="0" role="button"></div></div>';
        const open = () => {
            const w = window.open('/api/plugins/uake-novel/page', 'uake-novel');
            if (!w) location.assign('/api/plugins/uake-novel/page');
        };
        const icon = d.querySelector('.drawer-icon');
        icon.addEventListener('click', open);
        icon.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
        holder.appendChild(d);
    } catch (e) { /* silent */ }
})();
