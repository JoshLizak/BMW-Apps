'use strict';
// Optional IAT (idv7lol car_extra), gearbox (Redline gearbox.js) and charge-air temperature.
// One read-only diagnostic connection, no coding, sessions or writes.
const IFACE = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
const ECU = 0x12;
const CANDIDATES = [{ did: 'F40F' }, { did: 'F477', at: 1 }, { obd: '0F' }].map((c) =>
    Object.assign({ ecu: ECU, bytes: 1, offset: -40, min: -40, max: 150, timeoutMs: 800 }, c));

// Live Data's DME8FF_R catalog, 59D4 (ANSAUGLUFTTEMP_VOR_DK): measured charge air before throttle.
// The B48/B58 DME family uses a separate two-byte value. Do not fall back to IAT.
const CHG = [{ ecu: ECU, did: '59D4', bytes: 2, at: 0, factor: 0.0234375, offset: -273.15, min: -40, max: 180, timeoutMs: 800 }];

// Redline: https://github.com/cauliflowermossgrape/idrive7-apps/blob/main/apps/redline/gearbox.js
// 6000 is the confirmed ZF 8HP oil temperature; DA12 is Redline's unconfirmed fallback.
const EGS = [
    { ecu: 0x18, did: '6000', bytes: 1, at: 0, factor: 1, offset: -40, min: -40, max: 160, timeoutMs: 800 },
    { ecu: 0x18, did: 'DA12', bytes: 1, at: 0, factor: 1, offset: -48, min: -40, max: 160, timeoutMs: 800 },
];

function allowedRead(params) {
    if (!params || params.subroutineID !== 0) return false;
    const b = Array.from(params.udsData || []);
    if (params.targetAddress === ECU) {
        return (params.serviceID === 0x22 && b.length === 2 && b[0] === 0x59 && b[1] === 0xD4) ||
            (params.serviceID === 0x22 && b.length === 2 && b[0] === 0xF4 && (b[1] === 0x0F || b[1] === 0x77)) ||
            (params.serviceID === 0x01 && b.length === 1 && b[0] === 0x0F);
    }
    return params.targetAddress === 0x18 && params.serviceID === 0x22 && b.length === 2 &&
        ((b[0] === 0x60 && b[1] === 0x00) || (b[0] === 0xDA && b[1] === 0x12));
}

function open(source, log, allowed) {
    if (!source || typeof source.loadConfig !== 'function' || typeof source.proxy !== 'function') return null;
    // Optional manifest entry: don't even open a proxy if this unit's build left it out.
    try { source.loadConfig(IFACE); } catch (e) { return null; }
    const { ReadOnlyDiag } = require('./kit/readonly-diag');
    const { DidReader } = require('./kit/dids');
    const guarded = Object.create(source);
    guarded.call = function (p, method, params, timeout) {
        // Also gate any internal transport retry after the cluster has been released.
        if (!allowed() || method !== 'sendTasuRequest' || !allowedRead(params)) return Promise.reject(new Error('Temperature read inactive or disallowed'));
        return source.call(p, method, params, timeout);
    };
    const link = new ReadOnlyDiag(guarded, log);
    return { link, reader: new DidReader(link, { ecu: ECU }) };
}

class IatPoll {
    constructor(o) {
        this.now = o.now;
        this.open = o.open || ((allowed) => open(o.source, o.log, allowed));
        this.log = o.log;
        this.active = false; this.gen = 0; this.busy = false;
        this.transport = null; this.disabled = false;
        // At most one request at a time, separate cadence and backoff for each ECU.
        this.channels = [
            { name: 'gearbox', candidates: EGS, pollMs: 5000, onValue: o.onGearbox || (() => {}) },
            { name: 'iat', candidates: CANDIDATES, pollMs: 2000, onValue: o.onValue || (() => {}) },
            { name: 'charge air', candidates: CHG, pollMs: 3000, onValue: o.onCharge || (() => {}) },
        ].map((c) => Object.assign(c, { active: false, next: -Infinity, pick: 0, reported: null }));
    }

    tick(iatActive, now, gearboxActive, chargeActive) {
        const wanted = [!!gearboxActive, !!iatActive, !!chargeActive];
        if (this.channels.some((c, i) => c.active !== wanted[i])) {
            this.gen++;
            if (this.transport) this.transport.link.cancel();
            this.channels.forEach((c, i) => {
                if (c.active && !wanted[i]) c.onValue(null);
                c.active = wanted[i];
            });
        }
        this.active = wanted.some(Boolean);
        if (!this.active || this.disabled || this.busy) return;
        const c = this.channels.filter((x) => x.active && now >= x.next).sort((a, b) => a.next - b.next)[0];
        if (!c) return;
        this.busy = true;
        const gen = this.gen;
        const live = () => c.active && this.gen === gen;
        this.requestLive = live;
        const finish = (value) => {
            if (!live()) return;
            c.onValue(value);
            c.next = this.now() + (value === null ? 60000 : c.pollMs);
            const info = value === null ? 'unavailable' : (c.candidates[c.pick].did || 'OBD ' + c.candidates[c.pick].obd);
            if (info !== c.reported) {
                c.reported = info;
                if (this.log && this.log.info) this.log.info(c.name + ': ' + info);
            }
        };
        return this._read(c, live).then(finish, () => finish(null)).then(() => { this.busy = false; }, () => { this.busy = false; });
    }

    async _read(c, live) {
        if (!this.transport) {
            this.transport = this.open(() => this.requestLive && this.requestLive());
            if (!this.transport) { this.disabled = true; return null; }
            await this.transport.link.init();
        }
        const { link, reader } = this.transport;
        if (!live() || !link.ready || !link.available || link.error) return null;
        const ecu = c.candidates[0].ecu;
        if (link.silent(ecu)) link.wake(ecu); // clears only the local miss counter, not an ECU command
        for (let k = 0; k < c.candidates.length && live(); k++) {
            const i = (c.pick + k) % c.candidates.length, candidate = c.candidates[i];
            const value = await reader.read(candidate);
            if (!live()) return null;
            if (typeof value === 'number' && isFinite(value) && value >= candidate.min && value <= candidate.max) {
                c.pick = i; return value;
            }
        }
        return null;
    }

    stop() { this.tick(false, this.now(), false); }
}
module.exports = { IatPoll, CANDIDATES, EGS, CHG, IFACE, allowedRead };
