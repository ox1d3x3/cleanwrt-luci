// Checks of CleanX's own shell, run against the harness server (see run.sh):
//   node shell.test.js <base-url>
// Sidebar (folding, sections, drawer), LuCI's header indicators, the kept
// menu, tables that stack when they do not fit, and menus of pinned bars.
// Exits non-zero on failure.
'use strict';
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8199';

let failed = 0;
function check(name, ok, detail = '') {
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
	if (!ok) failed++;
}

(async () => {
	const browser = await chromium.launch();
	const open = async (width, height, path) => {
		const ctx = await browser.newContext({ viewport: { width, height } });
		await ctx.addCookies([{ name: 'theme', value: 'cleanx', url: BASE }]);
		const page = await ctx.newPage();
		page.errors = [];
		page.on('pageerror', (e) => page.errors.push(e.message));
		page.go = async (p) => { await page.goto(`${BASE}/cgi-bin/luci/${p}`, { waitUntil: 'load' }); await page.waitForSelector('#topmenu a', { state: 'attached' }); await page.waitForFunction(() => !document.querySelector('#view > .spinning')); await page.waitForTimeout(500); };
		await page.go(path);
		return page;
	};
	const shown = (page, sel) => page.$eval(sel, (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getBoundingClientRect().right > 0);

	// ------------------------------------------------------------ desktop
	{
		const page = await open(1440, 900, 'admin/system/system');
		const nav = await page.$$eval('#topmenu > li', (ls) => ls.map((l) => ({ path: l.dataset.path, open: l.classList.contains('open') })));
		check('sidebar opens only the current section', nav.filter((n) => n.open).map((n) => n.path).join() === 'admin/system', JSON.stringify(nav));
		const cur = await page.$$eval('#topmenu [aria-current="page"]', (as) => as.map((a) => a.textContent.trim()));
		check('sidebar marks one current page', cur.join() === 'System', cur.join());

		await page.click('#topmenu > li[data-path="admin/network"] > a');
		await page.waitForTimeout(400);
		check('a section unfolds without leaving the page', page.url().endsWith('admin/system/system') && await shown(page, '#topmenu li[data-path="admin/network/dhcp"] a'));
		await page.click('#topmenu > li[data-path="admin/network"] > a');
		await page.waitForTimeout(400);
		check('and folds again, out of keyboard reach', await page.$eval('#topmenu li[data-path="admin/network/dhcp"] a', (e) => getComputedStyle(e).visibility) === 'hidden');

		await page.click('#cleanx-mobile-menu');
		const folded = !(await shown(page, '#cleanx-sidebar'));
		await page.go('admin/system/startup');
		check('menu button folds the sidebar, remembered on the next page', folded && !(await shown(page, '#cleanx-sidebar')));
		await page.click('#cleanx-mobile-menu');
		check('and brings it back', await shown(page, '#cleanx-sidebar'));

		/* the menu of the last page is drawn by the HTML itself */
		await page.route('**/menu-cleanx.js*', (r) => r.abort());
		await page.goto(`${BASE}/cgi-bin/luci/admin/network/dhcp`, { waitUntil: 'domcontentloaded' });
		const kept = await page.$$eval('#topmenu li.active', (ls) => ls.map((l) => l.dataset.path));
		check('sidebar is there with the first paint', JSON.stringify(kept) === '["admin/network","admin/network/dhcp"]', JSON.stringify(kept));
		await page.unroute('**/menu-cleanx.js*');
		page.errors.length = 0;

		// LuCI's own header indicators
		await page.go('admin/system/system');
		check('auto refresh can be paused from the top bar', /Refreshing/.test(await page.$eval('#indicators', (e) => e.textContent)));
		await page.evaluate(() => L.require('ui').then((ui) => ui.changes.renderChangeIndicator({ system: [ [ 'set', 'cfg01', 'hostname', 'router' ] ] })));
		await page.click('#indicators [data-indicator="uci-changes"]');
		await page.waitForTimeout(400);
		check('unsaved changes are shown and open the change list', /uci set system/.test(await page.$eval('#modal_overlay .modal', (e) => e.textContent)));
		await page.keyboard.press('Escape');
		await page.waitForTimeout(300);

		// the pinned Save bar: visible without scrolling, its menu on screen
		const bar = await page.$eval('.cbi-page-actions', (e) => e.getBoundingClientRect().bottom <= innerHeight + 1);
		await page.click('.cbi-page-actions .cbi-dropdown > .open');
		await page.waitForTimeout(400);
		const menu = await page.$eval('.cbi-page-actions .cbi-dropdown > ul.dropdown', (e) => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: innerHeight, li: e.querySelectorAll('li').length }; });
		check('Save bar stays in view and its menu opens on screen', bar && menu.li === 2 && menu.top > 0 && menu.bottom <= menu.h, JSON.stringify(menu));
		await page.click('#cleanx-theme-toggle');
		check('LuCI apps are told about dark mode', await page.$eval('html', (h) => (h.dataset.darkmode === 'true') === (h.dataset.cleanxTheme === 'dark')));
		check('no page errors (desktop)', page.errors.length === 0, page.errors.join(' | '));

		// tables: normal when they fit, stacked when they do not, and back
		await page.go('admin/network/firewall/zones');
		const stacked = () => page.$eval('#view .cbi-section-table', (t) => ({ stack: t.classList.contains('cx-stack'), over: Math.round(t.getBoundingClientRect().right - t.parentElement.getBoundingClientRect().right) }));
		const wide = await stacked();
		await page.setViewportSize({ width: 720, height: 900 }); await page.waitForTimeout(300);
		const slim = await stacked();
		await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(300);
		const again = await stacked();
		check('tables stack when too wide and return when there is room', !wide.stack && slim.stack && slim.over <= 0 && !again.stack, JSON.stringify([ wide, slim, again ]));

		// the Overview: rates within seconds, and the graph goes on next time
		await page.go('admin/status/overview');
		await page.waitForFunction(() => /B\/s/.test(document.querySelector('#cleanx-down-rate')?.textContent || ''), null, { timeout: 6000 }).catch(() => {});
		const dash = await page.evaluate(() => ({ down: document.querySelector('#cleanx-down-rate').textContent, line: document.querySelectorAll('.is-down .cleanx-spark path[d]').length, titles: [ ...document.querySelectorAll('h1, h2') ].filter((h) => h.getBoundingClientRect().width > 2).length }));
		check('Overview shows live rates and a traffic graph', /^[1-9].* [KM]B\/s$/.test(dash.down) && dash.line === 2 && dash.titles === 1, JSON.stringify(dash));
		await page.waitForTimeout(6000);
		const before = await page.evaluate(() => JSON.parse(sessionStorage.getItem('cleanx.traffic')).down.length);
		await page.go('admin/status/overview');
		const after = await page.evaluate(() => JSON.parse(sessionStorage.getItem('cleanx.traffic')).down.length);
		check('the traffic graph continues on the next visit', after >= before && before >= 2, `${before} -> ${after}`);
		await page.context().close();
	}

	// -------------------------------------------------------------- phone
	{
		const page = await open(390, 844, 'admin/network/firewall/ipsets');
		check('phone: menu starts closed', !(await shown(page, '#cleanx-sidebar')));
		const tab = await page.$eval('#tabmenu .active', (e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; });
		check('phone: current tab is scrolled into view', tab);
		await page.click('#cleanx-mobile-menu');
		await page.waitForTimeout(350);
		check('phone: menu opens as a drawer with focus inside', await shown(page, '#cleanx-sidebar') && await page.evaluate(() => !!document.activeElement.closest('#cleanx-sidebar')));
		await page.keyboard.press('Escape');
		await page.waitForTimeout(350);
		check('phone: Escape closes it and returns focus', !(await shown(page, '#cleanx-sidebar')) && await page.evaluate(() => document.activeElement.id) === 'cleanx-mobile-menu');
		await page.click('#cleanx-mobile-menu');
		await page.waitForTimeout(350);
		await page.mouse.click(370, 500);
		await page.waitForTimeout(350);
		check('phone: a tap beside the drawer closes it', !(await shown(page, '#cleanx-sidebar')));
		check('no page errors (phone)', page.errors.length === 0, page.errors.join(' | '));
		await page.context().close();
	}

	await browser.close();
	console.log(failed ? `SHELL: ${failed} check(s) failed` : 'SHELL: all checks passed');
	process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
