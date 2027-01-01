(() => {
    'use strict';

    const NAV = [
        { href: 'index.html', label: 'Directory' },
        { href: 'numara.html', label: 'Numara' },
        { href: 'diff-merge.html', label: 'Diff &amp; Merge' },
        { href: 'wordle/wordle.html', label: 'Wordle' },
        { href: 'team-ranking/team-ranking.html', label: 'Team Ranking' },
    ];

    const OTHER = [
        { href: 'loan.html', title: 'Loan', desc: 'Amortization calculator' },
        { href: 'auto.html', title: 'Car Loan', desc: 'Auto payment solver' },
        { href: 'pop-history/index.html', title: 'Population Map', desc: 'U.S. history, 1790&ndash;2020' },
    ];

    const FOOTERS = {
        'index.html': {
            title: 'Personal Web Utilities',
            right: 'Hosted on GitHub Pages &bull; <a href="llms.txt">llms.txt</a>',
        },
        'auto.html': { title: 'Car Loan Calculator', note: 'Real-time browser solver' },
        'diff-merge.html': { title: 'Diff &amp; Merge Tool', note: 'Client-side text comparison' },
        'loan.html': { title: 'Loan Amortization Calculator', note: 'All calculations run locally in your browser' },
        'pop-history/index.html': {
            title: 'U.S. Population History',
            right: '<a href="DATA_GUIDE.md">Data guide</a> &bull; <a href="../index.html">Back to Directory</a>',
        },
        'team-ranking/team-ranking.html': { title: 'Team Ranking', note: 'Graph analytics run locally in your browser' },
        'wordle/wordle.html': { title: 'Entropy Wordle Solver', note: 'Information theory solver' },
    };

    const BASE = new URL('./', document.currentScript ? document.currentScript.src : location.href);
    let rel = location.pathname.startsWith(BASE.pathname) ? location.pathname.slice(BASE.pathname.length) : location.pathname.slice(1);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const prefix = '../'.repeat(rel.split('/').length - 1);
    const href = (p) => prefix + p;
    const isActive = (p) => p === rel;
    const activeAttr = (on) => on ? ' active' : '';
    const currentAttr = (on) => on ? ' aria-current="page"' : '';

    const header = document.querySelector('.site-header');
    if (header) {
        const otherActive = OTHER.some((i) => isActive(i.href));
        header.innerHTML = `
            <div class="site-header-inner">
                <a href="${href('index.html')}" class="site-brand">
                    <span class="site-brand-mark">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 17.5h7M17.5 14v7"/></svg>
                    </span>
                    <span class="site-brand-text">
                        <span class="site-brand-name">hughbert.org</span>
                        <span class="site-brand-sub">Browser Utilities</span>
                    </span>
                </a>
                <nav class="site-nav" aria-label="Primary">
                    ${NAV.map((i) => `<a href="${href(i.href)}" class="nav-link${activeAttr(isActive(i.href))}"${currentAttr(isActive(i.href))}>${i.label}</a>`).join('\n                    ')}
                    <div class="nav-dropdown">
                        <button type="button" class="nav-link nav-dropdown-toggle${activeAttr(otherActive)}" aria-expanded="false" aria-haspopup="true" aria-controls="other-menu">
                            Other
                            <svg class="nav-dropdown-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
                        </button>
                        <div class="nav-dropdown-menu" id="other-menu" role="menu">
                            ${OTHER.map((i) => `<a href="${href(i.href)}" class="nav-dropdown-item${activeAttr(isActive(i.href))}" role="menuitem"${currentAttr(isActive(i.href))}>
                                <span class="nav-dropdown-item-title">${i.title}</span>
                                <span class="nav-dropdown-item-desc">${i.desc}</span>
                            </a>`).join('\n                            ')}
                        </div>
                    </div>
                </nav>
            </div>`;
    }

    const footer = document.querySelector('.site-footer');
    const foot = FOOTERS[rel];
    if (footer && foot) {
        const right = foot.right || `<span class="site-footer-note">${foot.note} &bull; </span><a href="${href('index.html')}">Back to Directory</a>`;
        footer.innerHTML = `<div class="site-footer-inner"><span>hughbert.org &mdash; ${foot.title}</span><span>${right}</span></div>`;
    }

    const dropdowns = document.querySelectorAll('.nav-dropdown');

    function closeAll(except) {
        dropdowns.forEach((dd) => {
            if (dd === except) return;
            dd.classList.remove('open');
            const btn = dd.querySelector('.nav-dropdown-toggle');
            if (btn) btn.setAttribute('aria-expanded', 'false');
        });
    }

    dropdowns.forEach((dd) => {
        const btn = dd.querySelector('.nav-dropdown-toggle');
        if (!btn) return;

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const willOpen = !dd.classList.contains('open');
            closeAll(dd);
            dd.classList.toggle('open', willOpen);
            btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        });

        dd.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                dd.classList.remove('open');
                btn.setAttribute('aria-expanded', 'false');
                btn.focus();
            }
        });
    });

    document.addEventListener('click', (e) => {
        if (!e.target.closest('.nav-dropdown')) closeAll(null);
    });
})();
