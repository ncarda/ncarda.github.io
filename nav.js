(function () {
    'use strict';

    var dropdowns = document.querySelectorAll('.nav-dropdown');

    function closeAll(except) {
        dropdowns.forEach(function (dd) {
            if (dd === except) return;
            dd.classList.remove('open');
            var btn = dd.querySelector('.nav-dropdown-toggle');
            if (btn) btn.setAttribute('aria-expanded', 'false');
        });
    }

    dropdowns.forEach(function (dd) {
        var btn = dd.querySelector('.nav-dropdown-toggle');
        if (!btn) return;

        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            var willOpen = !dd.classList.contains('open');
            closeAll(dd);
            dd.classList.toggle('open', willOpen);
            btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        });

        dd.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                dd.classList.remove('open');
                btn.setAttribute('aria-expanded', 'false');
                btn.focus();
            }
        });
    });

    document.addEventListener('click', function (e) {
        if (!e.target.closest('.nav-dropdown')) closeAll(null);
    });
})();
