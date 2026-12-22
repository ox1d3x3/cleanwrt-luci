'use strict';
'require baseclass';
'require rpc';
'require poll';

/* one sample per refresh: five minutes at LuCI's default of 5 s */
const SAMPLES = 60;

return baseclass.extend({
	charts: {},
	previousNet: null,
	previousCpu: null,
	wanDevice: null,

	callSystemInfo: rpc.declare({ object: 'system', method: 'info' }),
	callInterfaceStatus: rpc.declare({ object: 'network.interface', method: 'status', params: [ 'interface' ] }),
	callInterfaceDump: rpc.declare({ object: 'network.interface', method: 'dump' }),
	callDeviceStatus: rpc.declare({ object: 'network.device', method: 'status', params: [ 'name' ] }),
	callProcStat: rpc.declare({ object: 'file', method: 'read', params: [ 'path' ], reject: false }),
	callBoard: rpc.declare({ object: 'system', method: 'board' }),

	__init__() {
		if (document.body.dataset.cleanxDashboard === '0') return;
		if (!this.isOverviewPage()) return;
		this.mount();
		/* a second reading soon after the first, so rates show right away */
		this.update().then(() => setTimeout(() => this.update(), 1200));
		this.describeRouter();
		/* Same interval as LuCI's own Overview sections (System → System →
		 * Language and Style → Refresh interval, 5 s by default), so the
		 * dashboard's calls ride in the same request instead of adding one. */
		poll.add(() => this.update(), Math.max(2, Number(L.env.pollinterval) || 5));
	},

	/* The page LuCI actually shows (dispatchpath), not the address typed:
	 * /admin can open another page first (another theme's start page, say). */
	isOverviewPage() {
		const path = (L.env.dispatchpath || []).join('/');
		if (path) return path === 'admin/status/overview';
		return (document.body.dataset.page || '') === 'admin-status-overview';
	},

	icon(type) {
		const icons = {
			down: '<svg viewBox="0 0 24 24"><path d="M12 3v14"/><path d="M6 11l6 6 6-6"/><path d="M5 21h14"/></svg>',
			up: '<svg viewBox="0 0 24 24"><path d="M12 21V7"/><path d="M6 13l6-6 6 6"/><path d="M5 3h14"/></svg>',
			cpu: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h6v6H9z"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3"/></svg>',
			ram: '<svg viewBox="0 0 24 24"><rect x="5" y="6" width="14" height="12" rx="2"/><path d="M8 10h8M8 14h5M8 2v4M12 2v4M16 2v4M8 18v4M12 18v4M16 18v4"/></svg>'
		};
		const span = E('span', { class: 'cleanx-stat-icon cleanx-stat-icon-' + type, 'aria-hidden': 'true' });
		span.innerHTML = icons[type] || icons.cpu;
		return span;
	},

	mount() {
		if (document.getElementById('cleanx-dashboard')) return;

		const dashboard = E('section', { id: 'cleanx-dashboard', class: 'cleanx-dashboard' }, [
			E('div', { class: 'cleanx-hero' }, [
				E('div', {}, [
					E('h1', {}, [ _('Overview') ]),
					E('p', { id: 'cleanx-router-line' }, [ '\u00a0' ])
				]),
				E('div', { class: 'cleanx-hero-facts' }, [
					E('div', { class: 'cleanx-pill' }, [ _('Uptime'), E('strong', { id: 'cleanx-system-uptime' }, [ '–' ]) ]),
					E('div', { class: 'cleanx-pill', id: 'cleanx-wan-pill' }, [ E('span', { class: 'cleanx-live-dot' }), 'WAN', E('span', { id: 'cleanx-wan-device' }, [ '–' ]) ])
				])
			]),
			E('div', { class: 'cleanx-stat-grid' }, [
				this.card('down', _('Download'), 'cleanx-down-rate', 'cleanx-total-rx', this.spark('down')),
				this.card('up', _('Upload'), 'cleanx-up-rate', 'cleanx-total-tx', this.spark('up')),
				this.card('cpu', _('CPU'), 'cleanx-cpu-usage', 'cleanx-cpu-load', this.bar('cleanx-cpu-meter')),
				this.card('ram', _('Memory'), 'cleanx-ram-usage', 'cleanx-ram-used', this.bar('cleanx-ram-meter'))
			])
		]);

		(document.getElementById('maincontent') || document.body).prepend(dashboard);
		this.restoreHistory();
	},

	card(type, label, valueId, noteId, chart) {
		return E('article', { class: 'cleanx-stat-card is-' + type }, [
			E('div', { class: 'cleanx-stat-top' }, [ E('span', { class: 'cleanx-stat-label' }, [ label ]), this.icon(type) ]),
			E('strong', { id: valueId }, [ '–' ]),
			E('small', { id: noteId }, [ '\u00a0' ]),
			chart
		]);
	},

	bar(id) {
		return E('span', { class: 'cleanx-meter' }, [ E('i', { id: id }) ]);
	},

	/* the last few minutes of traffic, as a filled line */
	spark(key) {
		const holder = E('div');
		holder.innerHTML = '<svg class="cleanx-spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path/><path/></svg>';
		const svg = holder.firstChild;
		this.charts[key] = { paths: svg.querySelectorAll('path'), points: [] };
		return svg;
	},

	plot(key, value) {
		const chart = this.charts[key];
		if (!chart) return;
		if (value != null) chart.points.push(Math.round(value));
		if (chart.points.length > SAMPLES) chart.points.splice(0, chart.points.length - SAMPLES);
		if (chart.points.length === 1) chart.points.push(chart.points[0]);
		if (!chart.points.length) return;
		/* at least 100 kbit/s full scale, so an idle line stays flat */
		const peak = Math.max(12500, ...chart.points) * 1.1;
		const start = SAMPLES - chart.points.length;
		const line = chart.points.map((v, i) => `${((start + i) / (SAMPLES - 1) * 100).toFixed(1)},${(38 - v / peak * 34).toFixed(1)}`).join('L');
		chart.paths[0].setAttribute('d', `M${(start / (SAMPLES - 1) * 100).toFixed(1)},40L${line}L100,40Z`);
		chart.paths[1].setAttribute('d', `M${line}`);
	},

	/* the graph continues when coming back from another page within a minute */
	restoreHistory() {
		try {
			const kept = JSON.parse(window.sessionStorage.getItem('cleanx.traffic'));
			if (!kept || Date.now() - kept.time > 60000) return;
			for (const key of [ 'down', 'up' ]) { this.charts[key].points = kept[key]; this.plot(key); }
		} catch (_) {}
	},

	keepHistory() {
		try { window.sessionStorage.setItem('cleanx.traffic', JSON.stringify({ time: Date.now(), down: this.charts.down.points, up: this.charts.up.points })); }
		catch (_) {}
	},

	async update() {
		/* Nothing is visible in a background tab; skip the RPC round-trips. The
		 * rate maths uses wall-clock deltas, so the first sample after the tab
		 * becomes visible again is still correct. */
		if (document.hidden) return;
		try {
			const [ system, device, cpuPct ] = await Promise.all([
				this.callSystemInfo(),
				this.getWanDeviceStatus(),
				this.getCpuUsage()
			]);
			this.updateNetwork(device);
			this.updateSystem(system, cpuPct);
		} catch (err) {
			this.text('cleanx-down-rate', 'Unavailable');
			this.text('cleanx-up-rate', 'Unavailable');
			console.warn('[CleanX] Dashboard update failed:', err);
		}
	},

	/* "Model · OpenWrt version" under the title, read once. */
	async describeRouter() {
		try {
			const b = await this.callBoard();
			const line = [ b?.model, b?.release?.description || [ b?.release?.distribution, b?.release?.version ].filter(Boolean).join(' ') ].filter(Boolean).join(' · ');
			if (line) this.text('cleanx-router-line', line);
		} catch (_) {}
	},

	async detectWanDevice() {
		let saved = null;
		try { saved = window.localStorage.getItem('cleanx.wanDevice'); } catch (_) {}
		if (saved && saved !== 'auto') return saved;
		try {
			const wan = await this.callInterfaceStatus('wan');
			if (wan?.l3_device) return wan.l3_device;
			if (wan?.device) return wan.device;
		} catch (_) {}
		try {
			const dump = await this.callInterfaceDump();
			const interfaces = dump?.interface || [];
			const candidate = interfaces.find((i) => i.interface === 'wan' || i.route?.some((r) => r.target === '0.0.0.0' || r.target === '::'));
			return candidate?.l3_device || candidate?.device || candidate?.interface || 'eth0';
		} catch (_) { return 'eth0'; }
	},

	async getWanDeviceStatus() {
		if (!this.wanDevice) this.wanDevice = await this.detectWanDevice();
		this.text('cleanx-wan-device', this.wanDevice);
		return this.callDeviceStatus(this.wanDevice);
	},

	async getCpuUsage() {
		try {
			const reply = await this.callProcStat('/proc/stat');
			const data = typeof reply === 'string' ? reply : (reply?.data || reply?.content || '');
			const first = data.split('\n').find((line) => line.indexOf('cpu ') === 0);
			if (!first) return null;
			const nums = first.trim().split(/\s+/).slice(1).map((n) => Number(n) || 0);
			const idle = (nums[3] || 0) + (nums[4] || 0);
			const total = nums.reduce((a, b) => a + b, 0);
			const current = { idle, total };
			let pct = null;
			if (this.previousCpu && total > this.previousCpu.total) {
				const totalDelta = total - this.previousCpu.total;
				const idleDelta = idle - this.previousCpu.idle;
				pct = Math.round(Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100)));
			}
			this.previousCpu = current;
			return pct;
		} catch (_) {
			return null;
		}
	},

	updateNetwork(device) {
		/* red dot when the WAN port has no link or is down */
		const pill = document.getElementById('cleanx-wan-pill');
		if (pill) pill.classList.toggle('is-down', !!device && typeof device === 'object' && (device.up === false || device.carrier === false));
		const stats = device?.statistics || device || {};
		const rx = Number(stats.rx_bytes || 0);
		const tx = Number(stats.tx_bytes || 0);
		const now = Date.now();
		/* LuCI's first refresh can coincide with ours; two readings from the
		 * same moment say nothing about speed (it would show 0 B/s) */
		if (this.previousNet && now - this.previousNet.time < 900) return;
		let down = 0;
		let up = 0;
		if (this.previousNet) {
			const seconds = Math.max((now - this.previousNet.time) / 1000, 1);
			down = Math.max((rx - this.previousNet.rx) / seconds, 0);
			up = Math.max((tx - this.previousNet.tx) / seconds, 0);
		}
		/* a rate needs two readings: leave the dash until the second one */
		if (this.previousNet) {
			this.plot('down', down);
			this.plot('up', up);
			this.keepHistory();
			this.text('cleanx-down-rate', this.formatRate(down));
			this.text('cleanx-up-rate', this.formatRate(up));
		}
		this.previousNet = { rx, tx, time: now };
		this.text('cleanx-total-rx', _('%s in total').format(this.formatBytes(rx)));
		this.text('cleanx-total-tx', _('%s in total').format(this.formatBytes(tx)));
	},

	updateSystem(system, cpuPct) {
		const uptime = this.formatDuration(Number(system?.uptime || 0));
		/* "used" as LuCI's Memory section counts it: total minus what the
		 * kernel can hand out (available), else free + buffers + cache */
		const mem = system?.memory || {};
		const memTotal = Number(mem.total || 0);
		const memFree = mem.available != null ? Number(mem.available)
			: Number(mem.free || 0) + Number(mem.buffered || 0) + Number(mem.cached || 0);
		const used = memTotal ? Math.max(memTotal - memFree, 0) : 0;
		const ramPct = memTotal ? Math.round((used / memTotal) * 100) : 0;
		const load = this.formatLoad(system?.load);

		if (cpuPct === null || cpuPct === undefined) {
			const normalized = this.loadToPct(system?.load);
			cpuPct = normalized.pct;
		}

		this.text('cleanx-cpu-usage', `${cpuPct}%`);
		this.text('cleanx-cpu-load', _('Load: %s').format(load));
		this.meter('cleanx-cpu-meter', cpuPct);

		this.text('cleanx-ram-usage', `${ramPct}%`);
		this.text('cleanx-ram-used', _('%s of %s used').format(this.formatBytes(used), this.formatBytes(memTotal)));
		this.text('cleanx-system-uptime', uptime);
		this.meter('cleanx-ram-meter', ramPct);
	},

	/* ubus system info reports load averages in 1/65536 units (always, also
	 * for a nearly idle router: 0.01 arrives as 655), as LuCI shows them. */
	formatLoad(load) {
		if (!Array.isArray(load) || !load.length) return 'n/a';
		return load.slice(0, 3).map((v) => (Number(v || 0) / 65535).toFixed(2)).join(', ');
	},

	loadToPct(load) {
		if (!Array.isArray(load) || !load.length) return { pct: 0 };
		const avg = Number(load[0] || 0) / 65535;
		return { pct: Math.max(0, Math.min(100, Math.round(avg * 100))) };
	},

	formatBytes(value) {
		const units = [ 'B', 'KB', 'MB', 'GB', 'TB', 'PB' ];
		let number = Number(value || 0);
		let unit = 0;
		while (number >= 1024 && unit < units.length - 1) { number /= 1024; unit++; }
		const digits = unit === 0 || number >= 100 ? 0 : number >= 10 ? 1 : 2;
		return `${number.toFixed(digits)} ${units[unit]}`;
	},

	formatRate(value) { return `${this.formatBytes(value)}/s`; },

	formatDuration(seconds) {
		const d = Math.floor(seconds / 86400);
		const h = Math.floor((seconds % 86400) / 3600);
		const m = Math.floor((seconds % 3600) / 60);
		const s = Math.floor(seconds % 60);
		if (d > 0) return `${d}d ${h}h ${m}m`;
		if (h > 0) return `${h}h ${m}m`;
		if (m > 0) return `${m}m ${s}s`;
		return `${s}s`;
	},

	/* unchanged values are left alone, so they cost no layout */
	text(id, value) { const el = document.getElementById(id); if (el && el.textContent !== value) el.textContent = value; },
	meter(id, pct) { const el = document.getElementById(id); if (el) el.style.width = Math.max(2, Math.min(100, pct || 0)) + '%'; }
});
