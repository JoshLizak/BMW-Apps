'use strict';
/**
 * mt_units.js - the units the values are written in on the cluster: the ones the car is set to, or the ones chosen here
 * (settings unitPress, unitTemp, unitCons). Inside M Track every value stays in bar, degC and l/100 km; only what is written
 * goes through this. Pure, Node 8. A missing value reads as dashes, as everywhere (mt_format.js).
 *
 *   resolve(get, car)   -> { press: 'bar' | 'psi' | 'kpa', temp: 'c' | 'f', cons: 'l100' | 'kml' | 'mpguk' | 'mpgus',
 *                            names: { press, temp, cons } as they are written }
 *                       car: { press, temp, cons } as far as the car has said (null each where not); then bar, degC, l/100 km
 *   press(bar, u), temp(degC, u), outside(degC, u), cons(l100, u)   the figures in those units
 *   say(car, known)     what the car is set to: 'psi, °C, km/l', with '-' where it has not said (known: that left out)
 */
const F = require('./mt_format');
const D = require('./mt_decode');

const num = (v) => typeof v === 'number' && isFinite(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const NAMES = {
    press: { bar: 'bar', psi: 'psi', kpa: 'kPa' },
    temp: { c: '\u00b0C', f: '\u00b0F' },
    cons: { l100: 'l/100 km', kml: 'km/l', mpguk: 'mpg', mpgus: 'mpg' },
};
const KINDS = Object.keys(NAMES);
const EUROPE = { press: 'bar', temp: 'c', cons: 'l100' };

function resolve(get, car) {
    const set = { press: get('unitPress'), temp: get('unitTemp'), cons: get('unitCons') }, out = { names: {} };
    KINDS.forEach((k) => {
        const of = NAMES[k], c = car && car[k];
        out[k] = has(of, set[k]) ? set[k] : has(of, c) ? c : EUROPE[k];
        out.names[k] = of[out[k]];
    });
    return out;
}

/** A tyre pressure: bar to 0.1, psi and kPa whole, as BMW shows them. */
function press(bar, u) {
    if (!num(bar) || u.press === 'bar') return F.bar(bar);
    return F.int(bar * (u.press === 'psi' ? D.PSI_PER_BAR : 100));
}
const degrees = (c, u) => (num(c) && u.temp === 'f' ? c * 9 / 5 + 32 : c);
function temp(c, u) { return F.temp(degrees(c, u)); }
/** The outside temperature with its sign: to 0.5 degC, or whole degF. */
function outside(c, u) { return u.temp === 'f' ? F.temp(degrees(c, u), true) : F.outside(c); }
function cons(l, u) {
    if (!num(l) || l <= 0 || u.cons === 'l100') return F.dec1(l);
    return F.dec1((u.cons === 'kml' ? 100 : u.cons === 'mpguk' ? D.MPG_UK : D.MPG_US) / l);
}

function say(car, known) {
    return KINDS.map((k) => (car && has(NAMES[k], car[k]) ? NAMES[k][car[k]] + (car[k] === 'mpguk' ? ' UK' : car[k] === 'mpgus' ? ' US' : '') : '-'))
        .filter((s) => !known || s !== '-').join(', ');
}

module.exports = { NAMES, resolve, press, temp, outside, cons, say };
