'use strict';
// Optional IAT read from the uploaded idv7lol car_extra mapping. No coding, sessions or writes.
const IFACE = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
const ECU = 0x12;
const CANDIDATES = [{ did: 'F40F' }, { did: 'F477', at: 1 }, { obd: '0F' }].map((c) =>
    Object.assign({ ecu: ECU, bytes: 1, offset: -40, min: -40, max: 150, timeoutMs: 800 }, c));

function open(source, log, allowed) {
    if (!source || typeof source.loadConfig !== 'function' || typeof source.proxy !== 'function') return null;
    // Optional manifest entry: don't even open a proxy if this unit's build left it out.
    try { source.loadConfig(IFACE); } catch (e) { return null; }
    const { ReadOnlyDiag } = require('./kit/readonly-diag');
    const { DidReader } = require('./kit/dids');
    const guarded = Object.create(source);
    guarded.call = function (p, method, params, timeout) {
        // Also gate any internal transport retry after the cluster has been released.
        const b = params && Array.from(params.udsData || []);
        const valid = params && params.targetAddress === ECU && params.subroutineID === 0 &&
            ((params.serviceID === 0x22 && b.length === 2 && b[0] === 0xF4 && (b[1] === 0x0F || b[1] === 0x77)) ||
            (params.serviceID === 0x01 && b.length === 1 && b[0] === 0x0F));
        if (!allowed() || method !== 'sendTasuRequest' || !valid) return Promise.reject(new Error('IAT read inactive or disallowed'));
        return source.call(p, method, params, timeout);
    };
    const link = new ReadOnlyDiag(guarded, log);
    return { link, reader: new DidReader(link, { ecu: ECU }) };
}

class IatPoll {
    constructor(o) {
        this.now = o.now;
        this.onValue = o.onValue;
        this.open = o.open || ((allowed) => open(o.source, o.log, allowed));
        this.active = false; this.gen = 0; this.busy = false;
        this.next = -Infinity; this.transport = null; this.disabled = false; this.pick = 0;
    }

    tick(active, now) {
        if (!active) {
            if (this.active) {
                this.active = false; this.gen++;
                if (this.transport) this.transport.link.cancel();
                this.onValue(null);
            }
            return;
        }
        this.active = true;
        if (this.disabled || this.busy || now < this.next) return;
        this.busy = true;
        const gen = this.gen;
        const live = () => this.active && this.gen === gen;
        this.requestLive = live;
        return this._read(live).then((value) => {
            if (live()) {
                this.onValue(value);
                this.next = this.now() + (value === null ? 60000 : 2000);
            }
        }, () => {
            if (live()) { this.onValue(null); this.next = this.now() + 60000; }
        }).then(() => { this.busy = false; });
    }

    async _read(live) {
        if (!this.transport) {
            this.transport = this.open(() => this.requestLive && this.requestLive());
            if (!this.transport) { this.disabled = true; return null; }
            await this.transport.link.init();
        }
        const { link, reader } = this.transport;
        if (!live() || !link.ready || !link.available || link.error) return null;
        // A failed set of reads is not retried for a minute. No functional scan or ECU wake-up command.
        if (link.silent(ECU)) link.wake(ECU); // clears only the local miss counter
        for (let k = 0; k < CANDIDATES.length && live(); k++) {
            const i = (this.pick + k) % CANDIDATES.length;
            const value = await reader.read(CANDIDATES[i]);
            if (!live()) return null;
            if (typeof value === 'number' && isFinite(value) && value >= -40 && value <= 150) {
                this.pick = i; return value;
            }
        }
        return null;
    }

    stop() { this.tick(false, this.now()); }
}
module.exports = { IatPoll, CANDIDATES, IFACE };
