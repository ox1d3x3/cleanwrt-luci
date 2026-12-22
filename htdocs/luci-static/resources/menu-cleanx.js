'use strict';
'require baseclass';
'require ui';

/*
 * CleanX shell: the sidebar menu, page tabs, colour-scheme switch and clock.
 *
 * LuCI's own controls (tables, dropdowns, dialogs, Save & Apply) are left
 * exactly as LuCI builds them and are styled by main.css alone. The one thing
 * done to the page content is fitTables(): a class on tables too wide for
 * their card.
 */

const ICONS = {
	status:   '<rect x="3.5" y="3.5" width="7" height="8" rx="2"/><rect x="13.5" y="3.5" width="7" height="5" rx="2"/><rect x="13.5" y="12.5" width="7" height="8" rx="2"/><rect x="3.5" y="15.5" width="7" height="5" rx="2"/>',
	network:  '<circle cx="12" cy="12" r="8.7"/><path d="M3.3 12h17.4"/><path d="M12 3.3c2.4 2.4 3.6 5.3 3.6 8.7s-1.2 6.3-3.6 8.7c-2.4-2.4-3.6-5.3-3.6-8.7S9.6 5.7 12 3.3z"/>',
	system:   '<path d="M4 7h9M17.5 7H20M4 12h2.5M11 12h9M4 17h9M17.5 17H20"/><circle cx="15.2" cy="7" r="2.2"/><circle cx="8.7" cy="12" r="2.2"/><circle cx="15.2" cy="17" r="2.2"/>',
	services: '<path d="M12 3.3l8 4.2-8 4.2-8-4.2z"/><path d="M4 12l8 4.2 8-4.2"/><path d="M4 16.5l8 4.2 8-4.2"/>',
	vpn:      '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><path d="M12 14.5v2"/>',
	nas:      '<rect x="3.5" y="4" width="17" height="7" rx="2.2"/><rect x="3.5" y="13" width="17" height="7" rx="2.2"/><path d="M7.5 7.5h.01M7.5 16.5h.01"/>',
	statistics: '<path d="M4 20h16"/><path d="M7 16v-5M12 16V6M17 16v-8"/>',
	docker:   '<path d="M12 3.2l8 4.4v8.8l-8 4.4-8-4.4V7.6z"/><path d="M4.3 7.8L12 12l7.7-4.2M12 12v8.6"/>',
	logout:   '<path d="M10 20.5H6.5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2H10"/><path d="M15.5 16l4-4-4-4M19.5 12H10"/>',
	'cleanx-netmap': '<rect x="9" y="3" width="6" height="5" rx="1.6"/><rect x="3" y="16" width="6" height="5" rx="1.6"/><rect x="15" y="16" width="6" height="5" rx="1.6"/><path d="M12 8v4M6 16v-2a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2"/>',
	other:    '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8.5 12h7M12 8.5v7"/>'
};

const store = {
	get(area, key) { try { return window[area].getItem(key); } catch (e) { return null; } },
	set(area, key, value) { try { window[area].setItem(key, value); } catch (e) {} }
};

return baseclass.extend({
	__init__() {
		this.bindShell();
		this.startClock();
		this.fitTables();
		ui.menu.load().then((tree) => this.render(tree));
	},

	bindShell() {
		const html = document.documentElement;
		const button = document.getElementById('cleanx-mobile-menu');
		const toggle = document.getElementById('cleanx-theme-toggle');
		const sidebar = document.getElementById('cleanx-sidebar');
		const nav = document.getElementById('topmenu');
		const narrow = window.matchMedia('(max-width: 960px)');
		if (!button || !toggle || !sidebar || !nav) return;

		const isOpen = () => narrow.matches ? html.classList.contains('cleanx-nav-open') : html.dataset.cleanxSidebar !== 'closed';
		const sync = () => button.setAttribute('aria-expanded', isOpen() ? 'true' : 'false');

		/* narrow windows: a drawer over the page; wide ones: fold the sidebar */
		const drawer = (open) => {
			if (open === html.classList.contains('cleanx-nav-open')) return;
			html.classList.toggle('cleanx-nav-open', open);
			sync();
			if (open) sidebar.querySelector('#topmenu .active > a, #topmenu a')?.focus({ preventScroll: true });
			else button.focus({ preventScroll: true });
		};

		button.addEventListener('click', () => {
			if (narrow.matches) { drawer(!isOpen()); return; }
			const closed = isOpen();
			if (closed) html.dataset.cleanxSidebar = 'closed';
			else delete html.dataset.cleanxSidebar;
			store.set('localStorage', 'cleanx.sidebar', closed ? 'closed' : 'open');
			sync();
		});
		document.getElementById('cleanx-sidebar-close')?.addEventListener('click', () => drawer(false));
		document.getElementById('cleanx-scrim')?.addEventListener('click', () => drawer(false));
		document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') drawer(false); });
		narrow.addEventListener?.('change', () => { html.classList.remove('cleanx-nav-open'); sync(); });
		sync();

		/* sections fold open in place */
		nav.addEventListener('click', (ev) => {
			const link = ev.target.closest('li.has-sub > a');
			if (!link || link.closest('.cleanx-submenu') || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
			ev.preventDefault();
			const open = link.parentNode.classList.toggle('open');
			link.setAttribute('aria-expanded', open ? 'true' : 'false');
		});

		toggle.addEventListener('click', () => {
			store.set('localStorage', 'cleanx.theme', html.dataset.cleanxTheme === 'dark' ? 'light' : 'dark');
			const still = html.dataset.cleanxAnimations === 'off' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
			if (document.startViewTransition && !still) document.startViewTransition(window.cleanxApplyTheme);
			else window.cleanxApplyTheme();
		});
	},

	/* Tables wider than their card, and any with buttons or many columns on a
	 * phone, get the stacked layout (cx-stack). A ResizeObserver runs after
	 * the browser's own layout and before it paints: reading widths here costs
	 * nothing extra and nobody sees the table in the wrong shape. */
	fitTables() {
		const view = document.getElementById('view');
		if (!window.ResizeObserver || !view) return;
		const phone = window.matchMedia('(max-width: 700px)');

		const fit = (table) => {
			const box = table.parentElement;
			if (!box?.clientWidth || table.closest('.cbi-dropdown')) return;
			const pad = getComputedStyle(box);
			const room = box.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
			const shaped = table.classList.contains('cx-stack') || table.classList.contains('cx-scroll');
			/* once stacked, its natural width is only known from before */
			if (shaped && table._cleanxRoom === room) return;
			const need = shaped ? table._cleanxNeed : table.offsetWidth;
			const wide = need > room + 1;
			const small = phone.matches && !!table.querySelector('.td.cbi-section-actions, .th:nth-child(4)');
			if (!shaped) table._cleanxNeed = need;
			table._cleanxRoom = room;
			/* stacked cells need their titles, unless there are none to lose */
			const stackable = !!table.querySelector('.td[data-title], .td.cbi-section-actions') || !table.querySelector('.th');
			table.classList.toggle('cx-stack', (wide || small) && stackable);
			table.classList.toggle('cx-scroll', wide && !stackable);
		};
		const observer = new ResizeObserver((entries) => entries.forEach((e) => e.target.querySelectorAll('.table').forEach(fit)));
		observer.observe(view);
		/* LuCI keeps one dialog element for the whole page */
		const dialog = document.querySelector('#modal_overlay > .modal');
		if (dialog) observer.observe(dialog);
	},

	startClock() {
		const el = document.getElementById('cleanx-clock');
		if (!el) return;
		const tick = () => {
			const now = new Date();
			el.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
			/* wake up right after the next minute starts instead of polling */
			setTimeout(tick, 60500 - (now.getSeconds() * 1000 + now.getMilliseconds()));
		};
		tick();
	},

	render(tree) {
		const path = L.env.dispatchpath;

		this.renderModeMenu(tree);
		if (path.length >= 3) {
			let node = tree;
			for (let i = 0; i < 3 && node; i++) node = node.children?.[path[i]];
			if (node) this.renderTabMenu(node, path.slice(0, 3).join('/'), 3);
		}
	},

	/* Menu entries another installed theme adds for itself (its overview,
	 * network map and settings pages) belong to that theme, not to CleanX.
	 * CleanX leaves them out of its menu at every level; Status → Overview,
	 * CleanX's Network Map and System → CleanX Theme cover them, and
	 * header.ut forwards anyone who still lands on one. */
	visibleChildren(node) {
		return ui.menu.getChildren(node).filter((c) => !/^uniwrt(-|$)/.test(c.name));
	},

	renderModeMenu(tree) {
		const ul = document.getElementById('modemenu');
		const children = ui.menu.getChildren(tree);
		children.forEach((child, index) => {
			const active = L.env.requestpath.length ? child.name === L.env.requestpath[0] : index === 0;
			ul?.appendChild(E('li', { 'class': active ? 'active' : '' }, [ E('a', { 'href': L.url(child.name) }, [ _(child.title) ]) ]));
			if (active) this.renderMainMenu(child, child.name);
		});
		if (ul && children.length > 1) ul.style.display = '';
	},

	/* Builds the menu without marking a page. header.ut keeps that markup for
	 * the browser tab and draws it with the next page's first paint, so the
	 * sidebar is there at once; the DOM is only replaced if it changed. */
	renderMainMenu(tree, url) {
		const top = document.getElementById('topmenu');
		if (!top) return;

		const title = (node) => E('span', { 'class': 'cleanx-nav-title' }, [ _(node.title) ]);
		const next = E('ul', {}, this.visibleChildren(tree).map((child) => {
			const sub = this.visibleChildren(child);
			const icon = E('span', { 'class': 'cleanx-nav-icon', 'aria-hidden': 'true' });
			icon.innerHTML = '<svg viewBox="0 0 24 24">' + (ICONS[child.name] || ICONS.other) + '</svg>';

			if (!sub.length)
				return E('li', { 'data-path': url + '/' + child.name }, [ E('a', { 'href': L.url(url, child.name) }, [ icon, title(child) ]) ]);

			return E('li', { 'class': 'has-sub', 'data-path': url + '/' + child.name }, [
				E('a', { 'href': L.url(url, child.name, sub[0].name), 'role': 'button', 'aria-expanded': 'false' },
					[ icon, title(child), E('span', { 'class': 'cleanx-nav-chevron', 'aria-hidden': 'true' }) ]),
				E('div', { 'class': 'cleanx-submenu-wrap' }, [ E('ul', { 'class': 'cleanx-submenu' }, sub.map((item) =>
					E('li', { 'data-path': url + '/' + child.name + '/' + item.name }, [ E('a', { 'href': L.url(url, child.name, item.name) }, [ title(item) ]) ])
				)) ])
			]);
		}));

		if (window.cleanxNavMarkup === next.innerHTML) return;
		store.set('sessionStorage', 'cleanx.nav', JSON.stringify({ key: window.cleanxNavKey, html: next.innerHTML }));
		top.replaceChildren(...next.children);
		window.cleanxMarkNav(top, L.env.dispatchpath.join('/'));
	},

	renderTabMenu(tree, url, level) {
		const container = document.getElementById('tabmenu');
		const children = this.visibleChildren(tree);
		if (!container || !children.length) return;

		let current = null;
		const ul = E('ul', { 'class': 'tabs' }, children.map((child) => {
			const active = L.env.dispatchpath[level] === child.name;
			if (active) current = child;
			const a = E('a', { 'href': L.url(url, child.name) }, [ _(child.title) ]);
			if (active) a.setAttribute('aria-current', 'page');
			return E('li', { 'class': active ? 'active' : '' }, [ a ]);
		}));
		container.appendChild(ul);
		container.style.display = '';
		/* on a phone the strip scrolls: start with the current tab in view */
		const here = ul.querySelector('.active');
		if (here && ul.scrollWidth > ul.clientWidth) ul.scrollLeft = here.offsetLeft - ul.offsetLeft - 40;
		if (current) this.renderTabMenu(current, url + '/' + current.name, level + 1);
	}
});
