'use strict';
const assert = require('assert');
const A = '../apps/markwwd_mtrack/';
const U = require(A + 'mt_units');
const D = require(A + 'mt_decode');
const V = require(A + 'mt_view');
const R = require(A + 'mt_rpm');
const G = require(A + 'mt_guard');
const E = require(A + 'mt_engine').Engine.prototype;
const get = (settings) => (k) => settings[k];
function build(speed, settings, extra) {
    const g = get(settings);
    return V.build(Object.assign({ t: { speed, stage: 'D', gear: 3, rpm: 2000 },
        sc: R.resolveScale(g, 'petrol'), rpm: 2000, mode: 'sport', get: g }, extra || {}));
}
module.exports = {
    'mph display: 60 mph, optional 97 km/h; same primary glyphs as 60 km/h'() {
        const m = build(96.56064, { speedPrimary: 'mph', speed2: 'kmh' });
        const k = build(60, { speedPrimary: 'kmh' });
        assert.deepStrictEqual(m.uniforms.centre.u_src.slice(12), k.uniforms.centre.u_src.slice(12));
        assert.deepStrictEqual([m.texts.unit.text, m.texts.speed2.text, m.texts.unit2.text], ['mph', '97', 'km/h']);
        assert.strictEqual(build(96.56064, { speedPrimary: 'mph', speed2: 'mph' }).texts.speed2.text, '');
        assert.strictEqual(build(96.56064, { speedPrimary: 'mph', speed2: 'off' }).texts.unit2.text, '');
    },
    'auto unit, unknown fallback, calibrated speeds and missing values'() {
        assert.strictEqual(D.bcSpeedUnit('MPH__MLS'), 'mph');
        assert.strictEqual(D.bcSpeedUnit(1), 'kmh');
        assert.strictEqual(D.bcSpeedUnit('INVALID'), null);
        assert.strictEqual(U.speedUnits(get({ speedPrimary: 'car' }), { speed: 'mph' }).primary, 'mph');
        assert.strictEqual(U.speedUnits(get({ speedPrimary: 'car' }), {}).primary, 'kmh');
        assert.strictEqual(U.speedText(96.56064, 'mph', 3), '62');
        assert.strictEqual(U.speedText(null, 'mph', 3), '--');
        assert.strictEqual(build(null, { speedPrimary: 'mph', speed2: 'other' }).texts.speed2.text, '--');
    },
    'open-door speed uses the same primary unit, while secondary makes room'() {
        const v = build(96.56064, { speedPrimary: 'mph', speed2: 'other' },
            { message: { doors: 1, view: 'window', triangle: 1 } });
        assert.deepStrictEqual([v.texts.doorSpeed.text, v.texts.doorUnit.text, v.texts.speed2.text], ['60', 'mph', '']);
    },
    'verified cruise source converted once, without vehicle-speed calibration'() {
        const lim = { state: 2, set: 65, assist: true };
        const mph = build(96.56064, { speedPrimary: 'mph', assistSpeedSource: 'mph', speedCal: 5 }, { lim });
        assert.strictEqual(mph.texts.limSet.text, '65');
        const kmh = build(96.56064, { speedPrimary: 'kmh', assistSpeedSource: 'mph' }, { lim });
        assert.strictEqual(kmh.texts.limSet.text, '105');
        const acc = { state: 2, sym: 2, set: 100, bars: 2 };
        assert.strictEqual(build(96.56064, { speedPrimary: 'mph', assistSpeedSource: 'kmh' }, { acc }).texts.limSet.text, '62');
        assert.strictEqual(build(96.56064, { speedPrimary: 'mph' }, { acc }).texts.limSet.text, '');
    },
    'MPH signs defer to native sign window rather than converting a metric sign'() {
        const v = build(96.56064, { speedPrimary: 'mph' }, { sign: { limit: 100, off: false } });
        assert.strictEqual(v.texts.limit.text, '');
        assert.strictEqual(v.uniforms.bg.u_fade[0] & 1, 1);
    },
    'safe assistance mode yields to BMW with missing or active state, preserves CC priority'() {
        const ctx = { get: get({ speedPrimary: 'mph' }), _carUnits: () => ({ speed: 'mph' }), probe: null };
        assert.strictEqual(E._assistantFallback.call(ctx, 0), true);
        ctx.probe = { limiter: () => ({ known: true, state: 0 }), cruise: () => ({ known: true, state: 0 }) };
        assert.strictEqual(E._assistantFallback.call(ctx, 0), false);
        ctx.probe.cruise = () => ({ known: true, state: 2 });
        assert.strictEqual(E._assistantFallback.call(ctx, 0), true);
        ctx.get = get({ speedPrimary: 'mph', assistSpeedSource: 'mph' });
        assert.strictEqual(E._assistantFallback.call(ctx, 0), false);
        assert.strictEqual(G.blocker({ enabled: true, link: 'ready', assistantFallback: true }, 0), 'assistantUnits');
        assert.strictEqual(G.blocker({ enabled: true, link: 'ready', assistantFallback: true, ccActive: true }, 0), 'cc');
    }
};
