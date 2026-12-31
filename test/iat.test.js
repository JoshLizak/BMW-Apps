'use strict';
const assert = require('assert');
const { IatPoll, CANDIDATES, IFACE } = require('../apps/markwwd_mtrack/mt_iat');
const app = require('../apps/markwwd_mtrack/app.json');
function rig(read) {
    let now = 1000, cancels = 0, opens = 0;
    const values = [], calls = [];
    const link = { ready: true, available: true, init: async () => {}, silent: () => false, cancel: () => { cancels++; } };
    const reader = { read: async (c) => { calls.push(c.did || c.obd); return read(c); } };
    const poll = new IatPoll({ now: () => now, onValue: (v) => values.push(v), open: () => { opens++; return { link, reader }; } });
    return { poll, values, calls, link, now: () => now, advance: (n) => { now += n; }, cancels: () => cancels, opens: () => opens };
}
module.exports = {
    'only the optional exact TASU transport is requested'() {
        assert.strictEqual(app.signals[IFACE], undefined);
        assert.deepStrictEqual(app.signalsToTry[IFACE], { _optional: 'Read-only intake air temperature',
            _instances: 'SystemFunctionsInternalTasuInst1', _methods: ['sendTasuRequest'], _broadcasts: ['sendTasuResponse'] });
        assert.deepStrictEqual(CANDIDATES.map((c) => [c.ecu, c.did || c.obd, c.at || 0, c.offset]), [
            [0x12, 'F40F', 0, -40], [0x12, 'F477', 1, -40], [0x12, '0F', 0, -40]]);
    },
    async 'inactive page never opens diagnostic link; success is rate limited'() {
        const r = rig(() => 25);
        await r.poll.tick(false, r.now());
        assert.strictEqual(r.opens(), 0);
        await r.poll.tick(true, r.now());
        assert.deepStrictEqual(r.values, [25]);
        r.advance(1999); await r.poll.tick(true, r.now());
        assert.deepStrictEqual(r.calls, ['F40F']);
        r.advance(1); await r.poll.tick(true, r.now());
        assert.deepStrictEqual(r.calls, ['F40F', 'F40F']);
        r.poll.stop();
        assert.strictEqual(r.cancels(), 1);
        assert.deepStrictEqual(r.values, [25, 25, null]);
    },
    async 'fallback gets priority next time; invalid sample is not displayed and backs off'() {
        let fail = false;
        const r = rig((c) => fail ? 151 : c.obd ? 30 : null);
        await r.poll.tick(true, r.now());
        assert.deepStrictEqual(r.calls, ['F40F', 'F477', '0F']);
        assert.deepStrictEqual(r.values, [30]);
        r.advance(2000); await r.poll.tick(true, r.now());
        assert.strictEqual(r.calls[3], '0F');
        fail = true; r.advance(2000); await r.poll.tick(true, r.now());
        assert.strictEqual(r.values[2], null);
        const n = r.calls.length;
        r.advance(59999); await r.poll.tick(true, r.now());
        assert.strictEqual(r.calls.length, n);
        r.advance(1); await r.poll.tick(true, r.now());
        assert.strictEqual(r.calls.length, n + 3);
    },
    async 'hiding the cluster drops pending result and prevents fallback'() {
        let finish;
        const r = rig(() => new Promise((resolve) => { finish = resolve; }));
        const p = r.poll.tick(true, r.now());
        await Promise.resolve();
        r.poll.tick(false, r.now());
        finish(null); await p;
        assert.deepStrictEqual(r.calls, ['F40F']);
        assert.deepStrictEqual(r.values, [null]);
        assert.strictEqual(r.cancels(), 1);
    },
    async 'missing or unavailable transport is harmless'() {
        const r = rig(() => { throw new Error('unexpected read'); });
        r.link.available = false;
        await r.poll.tick(true, r.now());
        assert.deepStrictEqual(r.calls, []);
        assert.deepStrictEqual(r.values, [null]);
        const values = [];
        const p = new IatPoll({ now: r.now, source: {}, onValue: (v) => values.push(v) });
        await p.tick(true, r.now());
        assert.deepStrictEqual(values, [null]);
        assert.strictEqual(p.disabled, true);
    },
};
