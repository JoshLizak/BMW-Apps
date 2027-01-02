'use strict';
const assert = require('assert');
const A = '../apps/markwwd_mtrack/';
const V = require(A + 'mt_view');
const R = require(A + 'mt_rpm');
const D = require(A + 'mt_decode');
const E = require(A + 'mt_engine').Engine.prototype;
const T = require(A + 'mt_telemetry').Telemetry;
const C = require(A + 'mt_config');
const U = require(A + 'mt_units');
const get = (o) => (k) => o[k];
function build(settings, t, page) {
    const g = get(settings);
    return V.build({ t: Object.assign({ speed: 0, rpm: 0, stage: 'P', gear: 0, oil: 85, rangeKm: 133, fuelL: 15 }, t),
        sc: R.resolveScale(g, 'petrol'), rpm: 0, mode: 'sportind', get: g, bc: { page: page || 'setup' } });
}
module.exports = {
    'range follows primary without applying speed calibration'() {
        const mph = build({ speedPrimary: 'mph', speedCal: 5 });
        assert.deepStrictEqual([mph.texts.range.text, mph.texts.rangeUnit.text], ['83', 'mi']);
        const kmh = build({ speedPrimary: 'kmh' });
        assert.deepStrictEqual([kmh.texts.range.text, kmh.texts.rangeUnit.text], ['133', 'km']);
        const bc = build({ speedPrimary: 'mph' }, {}, 'range');
        assert.deepStrictEqual([bc.texts.r1Value.text, bc.texts.r1Unit.text], ['83', 'mi']);
        assert.strictEqual(U.distanceText(null, 'mi'), '--');
        assert.strictEqual(U.distanceText(0, 'mi'), '0');
    },
    'badge width expands symmetrically around original center and respects disable'() {
        const b = C.CAR.badgeWindow, settings = { badgeWindowX: 886, badgeWindowY: 64, badgeWindowWidth: 248 };
        const w = build(settings).uniforms.bg.u_badgeWin;
        assert.deepStrictEqual(w, [834, 64, 248, 70]);
        assert.strictEqual(w[0] + w[2] / 2, b.x + b.w / 2);
        assert.deepStrictEqual(build(Object.assign({}, settings, { carBadge: false })).uniforms.bg.u_badgeWin, [0, 0, 0, 0]);
        assert.strictEqual(build({ badgeWindowWidth: 9999 }).uniforms.bg.u_badgeWin[2], 288);
        assert.deepStrictEqual(build({}).uniforms.bg.u_badgeWin, [814, 64, 288, 70]);
        assert.strictEqual(require(A + 'app.json').settings.find((s) => s.key === 'badgeWindowWidth').default, 288);
    },
    'read-only signal scalings and invalid values'() {
        assert.strictEqual(D.boostBar({ displayBoostPressure: 100 }), 1);
        assert.strictEqual(D.boostBar({ displayBoostPressure: 0 }), 0);
        assert.strictEqual(D.transOilC({ valueTemperatureTransmissionOil: 128 }), 80);
        [undefined, null, -1, 255, 256, NaN, '123', 12.5].forEach((x) => {
            assert.strictEqual(D.boostBar({ displayBoostPressure: x }), null);
            assert.strictEqual(D.transOilC({ valueTemperatureTransmissionOil: x }), null);
        });
        assert.strictEqual(D.transOilC({ valueTemperatureTransmissionOil: 254 }), null);
    },
    'performance overview shows labels, actual values, no old bars or redundant fuel'() {
        const v = build({ rightOverview: 'performance', unitTemp: 'f' }, { boostPeakBar: 1.5, transOilC: 80, iatC: 25, chgC: 40 });
        const rows = [0, 1, 2, 3, 4].map((i) => v.texts['setup' + i].text);
        assert.deepStrictEqual(rows, ['Oil 185 °F', 'Trans 176 °F', 'IAT 77 °F', 'CHG 104 °F', 'Boost 21.8 psi']);
        assert.deepStrictEqual(v.uniforms.bg.u_setup, [0, 0, 0, 0]);
        assert.deepStrictEqual(v.uniforms.bg.u_mSetup, [2]);
        const missing = build({ rightOverview: 'performance', unitTemp: 'f' });
        assert.deepStrictEqual([missing.texts.setup1.text, missing.texts.setup2.text, missing.texts.setup3.text, missing.texts.setup4.text], ['Trans -- °F', 'IAT -- °F', 'CHG -- °F', 'Boost -- psi']);
        assert.strictEqual(build({ rightOverview: 'performance' }, {}, 'trip').texts.setup0.text, '');
        assert.strictEqual(build({ rightOverview: 'original' }).texts.setup3.text, '15 L');
        assert.strictEqual(build({ rightOverview: 'original' }).texts.setup4.text, '');
        assert.strictEqual(build({ rightOverview: 'performance' }, {}, 'trip').texts.setup4.text, '');
        assert.strictEqual(build({ rightOverview: 'performance', unitTemp: 'c' }, { iatC: 22, chgC: 38 }).texts.setup3.text, 'CHG 38 °C');
        assert.strictEqual(v.uniforms.bg.u_parkWin[2], C.CAR.parkWindow.w);
    },
    'optional values are ingested, expire and drop without inventing readings'() {
        let now = 1000;
        const tele = new T(() => now), ctx = { tele, now: () => now, heardAt: {}, tyreRead: {} };
        const fes = 'de.bmw.infotainment.drivingexcitement.FES', analytics = 'de.bmw.infrastructure.analytics.BasicDataSet';
        E._signal.call(ctx, fes, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: 150 });
        E._signal.call(ctx, analytics, 'basicDataSet', { valueTemperatureTransmissionOil: 128 });
        assert.deepStrictEqual([E._snap.call(ctx, now).boostBar, E._snap.call(ctx, now).transOilC], [1.5, 80]);
        tele.set('iatC', 25); tele.set('chgC', 40);
        assert.strictEqual(E._snap.call(ctx, now).chgC, 40);
        assert.strictEqual(E._snap.call(ctx, now).iatC, 25);
        now += 3001;
        assert.strictEqual(E._snap.call(ctx, now).boostBar, null);
        assert.strictEqual(E._snap.call(ctx, now).transOilC, 80);
        now += 27000;
        assert.strictEqual(E._snap.call(ctx, now).transOilC, null);
        assert.strictEqual(E._snap.call(ctx, now).iatC, null);
        assert.strictEqual(E._snap.call(ctx, now).chgC, null);
        E._signal.call(ctx, analytics, 'basicDataSet', { valueTemperatureTransmissionOil: 128 });
        tele.drop(analytics);
        assert.strictEqual(E._snap.call(ctx, now).transOilC, null);
        E._signal.call(ctx, fes, 'statusSwitchDriveDynamicSport2', { displayBoostPressure: 255 });
        assert.strictEqual(E._snap.call(ctx, now).boostBar, null);
    },
    'boost peak uses actual samples, expires individually after four seconds, and resets if invalid'() {
        let now = 1000;
        const tele = new T(() => now), ctx = { tele, tyreRead: {} };
        const sample = (at, v) => { now = at; tele.set('boostBar', v); };
        const peak = (at) => { now = at; return E._snap.call(ctx, now).boostPeakBar; };
        assert.strictEqual(peak(1000), null);
        sample(1000, 1); sample(2000, 2); sample(3000, 1.5); sample(4000, 0);
        assert.strictEqual(peak(5999), 2);
        assert.strictEqual(peak(6000), 1.5);
        assert.strictEqual(peak(7000), 0);
        assert.strictEqual(peak(8000), null);
        sample(10000, 2);
        assert.strictEqual(peak(13999), 2, 'a held raw value is not re-timestamped by a render');
        assert.strictEqual(peak(14000), null);
        sample(16000, 1.5); sample(16100, null);
        assert.strictEqual(peak(16100), null, 'explicit invalid signal clears the history');
        tele.from = 'fes'; sample(17000, 2); tele.drop('fes');
        assert.strictEqual(peak(17001), null, 'lost provider');
        sample(19000, 2); sample(18000, 0);
        assert.strictEqual(peak(18000), 0, 'clock reversal clears the old samples');
    },
    'fresh EGS temperature takes priority and stale or missing EGS falls back to broadcast'() {
        let now = 1000;
        const tele = new T(() => now), ctx = { tele, tyreRead: {} };
        tele.set('transOilC', 55); tele.set('transDiagC', 80);
        assert.strictEqual(E._snap.call(ctx, now).transOilC, 80);
        assert.strictEqual(build({rightOverview: 'performance', unitTemp: 'f'}, E._snap.call(ctx, now)).texts.setup1.text, 'Trans 176 °F');
        now += 20001;
        assert.strictEqual(E._snap.call(ctx, now).transOilC, 55);
        now += 10000;
        assert.strictEqual(E._snap.call(ctx, now).transOilC, null);
        tele.set('transOilC', 65); tele.set('transDiagC', 90); tele.set('transDiagC', null);
        assert.strictEqual(E._snap.call(ctx, now).transOilC, 65);
    },
};
