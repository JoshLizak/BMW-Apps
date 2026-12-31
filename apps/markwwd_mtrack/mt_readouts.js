'use strict';
/**
 * mt_readouts.js - what a side panel or a BC page can show. Every readout is backed by a car signal; with no
 * valid value it reads "--". Pure, Node 8.
 *
 *   READOUTS[id] = { label, short, unit(u) -> string, value(t, u) -> string }   t: the telemetry snapshot
 *                                              (mt_telemetry.snapshot()); u: the units to write it in (mt_units.resolve())
 *   (short: the label in the BC block's narrow column)
 */
const F = require('./mt_format');
const Un = require('./mt_units');

const is = (name) => () => name, temp = (u) => u.names.temp;
const READOUTS = {
    oil: { short: 'OIL', label: 'OIL', unit: temp, value: (t, u) => Un.temp(t.oil, u) },
    coolant: { short: 'COOL', label: 'COOLANT', unit: temp, value: (t, u) => Un.temp(t.coolant, u) },
    outside: { short: 'OUT', label: 'OUTSIDE', unit: temp, value: (t, u) => Un.outside(t.outside, u) },
    range: { short: 'RNG', label: 'RANGE', unit: (u) => u.distance || 'km', value: (t, u) => Un.distanceText(t.rangeKm, u.distance) },
    fuelL: { short: 'FUEL', label: 'FUEL', unit: is('L'), value: (t) => F.int(t.fuelL) },
    consumption: { short: 'AVG', label: 'AVG CONSUMPTION', unit: (u) => u.names.cons, value: (t, u) => Un.cons(t.consumption, u) },
    avgSpeed: { short: 'AVG', label: 'AVG SPEED', unit: is('km/h'), value: (t) => F.int(t.avgSpeed) },
    tripKm: { short: 'DIST', label: 'DISTANCE', unit: is('km'), value: (t) => F.int(t.tripKm) },
    tripTime: { short: 'TIME', label: 'DRIVE TIME', unit: is('h'), value: (t) => F.duration(t.tripMin) },
    none: { short: '', label: '', unit: is(''), value: is('') },
};
/** For the settings' choices: [id, name]. */
const CHOICES = [
    ['oil', 'Oil temperature'], ['coolant', 'Coolant temperature'], ['outside', 'Outside temperature'],
    ['range', 'Range'], ['fuelL', 'Fuel (litres)'], ['consumption', 'Average consumption'],
    ['avgSpeed', 'Average speed'], ['tripKm', 'Trip distance'], ['tripTime', 'Drive time'], ['none', 'Nothing'],
];

module.exports = { READOUTS, CHOICES };
