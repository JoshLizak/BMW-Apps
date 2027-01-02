'use strict';
const assert = require('assert');
const { IatPoll, CANDIDATES, EGS, CHG, IFACE, allowedRead } = require('../apps/markwwd_mtrack/mt_iat');
const app = require('../apps/markwwd_mtrack/app.json');
function rig(read) {
    let now = 1000, cancels = 0, opens = 0;
    const values = [], gearbox = [], charge = [], calls = [];
    const link = { ready: true, available: true, init: async () => {}, silent: () => false, cancel: () => { cancels++; } };
    const reader = { read: async (c) => { calls.push(c.did || c.obd); return read(c); } };
    const poll = new IatPoll({ now: () => now, onValue: (v) => values.push(v), onGearbox: (v) => gearbox.push(v), onCharge: (v) => charge.push(v), open: () => { opens++; return { link, reader }; } });
    return { poll, values, gearbox, charge, calls, link, now: () => now, advance: (n) => { now += n; }, cancels: () => cancels, opens: () => opens };
}
module.exports = {
    'only the optional exact TASU transport is requested'() {
        assert.strictEqual(app.signals[IFACE], undefined);
        assert.deepStrictEqual(app.signalsToTry[IFACE], { _optional: 'Read-only intake, charge air and gearbox temperatures',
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
    'diagnostic allowlist accepts only the specific read requests'() {
        const request = (ecu, sid, bytes) => ({ targetAddress: ecu, serviceID: sid, subroutineID: 0, udsData: bytes });
        [request(0x18, 0x22, [0x60, 0]), request(0x18, 0x22, [0xDA, 0x12]), request(0x12, 0x22, [0xF4, 0x0F]),
            request(0x12, 0x22, [0x59, 0xD4]), request(0x12, 0x22, [0xF4, 0x77]), request(0x12, 0x01, [0x0F])].forEach((p) => assert.ok(allowedRead(p)));
        [request(0x18, 0x2E, [0x60, 0]), request(0x18, 0x22, [0x60, 1]), request(0x12, 0x22, [0x60, 0]),
            request(0x12, 0x22, [0x59, 0xD5]), request(0x12, 0x2E, [0x59, 0xD4]), request(0x18, 0x22, [0x59, 0xD4]), request(0xDF, 0x22, [0x60, 0]), request(0x18, 0x22, [0x60, 0, 0xDA, 0x12])].forEach((p) => assert.ok(!allowedRead(p)));
    },
    async 'Redline EGS mappings decode actual positive replies and reject invalid readings'() {
        const { DidReader } = require('../kit/runtime/dids');
        let raw = 120;
        const reader = new DidReader({ physical: async (ecu, sid, bytes, timeout, accept) => {
            assert.strictEqual(ecu, 0x18); assert.strictEqual(sid, 0x22);
            const reply = [0x62].concat(bytes, [raw]);
            assert.ok(accept(reply));
            return reply;
        } });
        assert.strictEqual(await reader.read(EGS[0]), 80);
        assert.strictEqual(await reader.read(EGS[1]), 72);
        raw = 255; assert.strictEqual(await reader.read(EGS[0]), null);
        assert.strictEqual(await reader.read(EGS[1]), null);
    },
    async 'gearbox and IAT share one connection and stagger their requests'() {
        const r = rig((c) => c.ecu === 0x18 ? 80 : 25);
        await r.poll.tick(true, r.now(), true);
        await r.poll.tick(true, r.now(), true);
        assert.deepStrictEqual(r.calls, ['6000', 'F40F']);
        assert.deepStrictEqual(r.gearbox, [80]); assert.deepStrictEqual(r.values, [25]);
        assert.strictEqual(r.opens(), 1);
        r.advance(2000); await r.poll.tick(true, r.now(), true);
        assert.deepStrictEqual(r.calls, ['6000', 'F40F', 'F40F']);
        r.advance(3000); await r.poll.tick(false, r.now(), true);
        assert.deepStrictEqual(r.calls, ['6000', 'F40F', 'F40F', '6000']);
        assert.deepStrictEqual(r.gearbox, [80, 80]); assert.strictEqual(r.values[r.values.length - 1], null);
        r.poll.stop(); assert.strictEqual(r.gearbox[r.gearbox.length - 1], null);
    },
    async 'CHG is read as its own two-byte value, not an IAT fallback'() {
        const { DidReader } = require('../kit/runtime/dids');
        let raw = Math.round((40 + 273.15) / 0.0234375);
        const reader = new DidReader({ physical: async (ecu, sid, bytes, timeout, accept) => {
            assert.strictEqual(ecu, 0x12); assert.strictEqual(sid, 0x22);
            assert.deepStrictEqual(bytes, [0x59, 0xD4]);
            const reply = [0x62].concat(bytes, [raw >> 8, raw & 255]);
            assert.ok(accept(reply)); return reply;
        } });
        assert.ok(Math.abs(await reader.read(CHG[0]) - 40) < 0.02);
        raw = 0xFFFF; assert.strictEqual(await reader.read(CHG[0]), null);
        const r = rig((c) => c.did === '59D4' ? 40 : c.ecu === 0x18 ? 80 : 25);
        for (let i = 0; i < 3; i++) await r.poll.tick(true, r.now(), true, true);
        assert.deepStrictEqual(r.calls, ['6000', 'F40F', '59D4']);
        assert.deepStrictEqual(r.charge, [40]); assert.deepStrictEqual(r.values, [25]);
        assert.strictEqual(r.opens(), 1);
        r.advance(2999); await r.poll.tick(false, r.now(), false, true);
        assert.strictEqual(r.calls.length, 3);
        r.advance(1); await r.poll.tick(false, r.now(), false, true);
        assert.strictEqual(r.calls[3], '59D4');
        r.poll.stop(); assert.strictEqual(r.charge[r.charge.length - 1], null);
        const missing = rig(() => null);
        await missing.poll.tick(false, missing.now(), false, true);
        assert.deepStrictEqual(missing.calls, ['59D4']); assert.deepStrictEqual(missing.charge, [null]);
        missing.advance(59999); await missing.poll.tick(false, missing.now(), false, true);
        assert.strictEqual(missing.calls.length, 1);
    },
    async 'gearbox fallback and failure backoff do not block IAT'() {
        const r = rig((c) => c.ecu === 0x18 ? null : 25);
        await r.poll.tick(true, r.now(), true);
        assert.deepStrictEqual(r.calls, ['6000', 'DA12']);
        assert.deepStrictEqual(r.gearbox, [null]);
        await r.poll.tick(true, r.now(), true);
        r.advance(5000); await r.poll.tick(true, r.now(), true);
        assert.deepStrictEqual(r.calls, ['6000', 'DA12', 'F40F', 'F40F']);
    },
};
