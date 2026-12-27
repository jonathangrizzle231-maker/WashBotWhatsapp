'use strict';

// Offline regression tests for the WashCore public API. Simulated sends use
// only reserved fictional numbers. One example non-demo number tests local
// import and mandatory exclusion; no messages or network requests are made.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const store = new Map();
globalThis.localStorage = {
  getItem: key => store.has(String(key)) ? store.get(String(key)) : null,
  setItem: (key, value) => store.set(String(key), String(value)),
  removeItem: key => store.delete(String(key)),
  clear: () => store.clear(),
};
// A regression must fail instead of reaching an HTTP messaging provider.
globalThis.fetch = () => { throw new Error('Network access is forbidden in core tests'); };
const imported = require('../app/src/main/assets/core.js');
const core = imported.WashCore || globalThis.WashCore || imported;

const DEFAULT_NOW = new Date('2026-07-08T16:00:00Z'); // Noon US Eastern
const RealDate = Date;
let clock = DEFAULT_NOW.getTime();
class FrozenDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [clock])); }
  static now() { return clock; }
}
function freeze(iso) { clock = new RealDate(iso).getTime(); }
function fresh() {
  const state = core.load();
  state.settings.provider = 'whatsapp';
  state.settings.businessName = 'Reserved Test Car Wash';
  return state;
}
function contact(state, n, overrides = {}) {
  const phone = `+120255501${String(n).padStart(2, '0')}`;
  core.addContact(state, {
    name: `Reserved Test ${n}`, phone, state: 'DC', city: 'Washington',
    consent: true, verified: true, source: 'test fixture', ...overrides,
  });
  const normalized = core.normalizePhone(overrides.phone || phone);
  return state.contacts.find(c => c.phone === normalized);
}
function campaign(overrides = {}) {
  return { state: 'DC', city: 'Washington',
    message: 'Reserved Test Car Wash is in your area. Book online. Reply STOP to opt out.',
    now: new RealDate(clock).toISOString(), ...overrides };
}
function preview(state, overrides) { return core.preview(state, campaign(overrides)); }
function ids(result) { return result.eligible.map(c => c.id); }
function count(value) { return Array.isArray(value) ? value.length : Number(value); }
const IMPORT_FIELDS = [
  'name', 'phone', 'state', 'city',
  'verified', 'consent', 'consentSource', 'consentWording',
];
const IMPORT_MAPPING = Object.fromEntries(IMPORT_FIELDS.map((field, index) => [field, index]));
const PROOF = 'I agree to receive up to two area-specific promotional texts per 30 days; reply STOP to opt out.';
function importRow(n, overrides = {}) {
  const defaults = {
    name: 'Offline import test', phone: `202-555-01${String(n).padStart(2, '0')}`,
    state: 'DC', city: 'Washington', verified: 'true', consent: 'YES',
    consentSource: 'Opt-in form', consentWording: PROOF,
  };
  const values = { ...defaults, ...overrides };
  return IMPORT_FIELDS.map(field => values[field]);
}
function importMapped(state, data, options = { verifiedList: false }) {
  return core.importRows(state, [IMPORT_FIELDS, ...data], IMPORT_MAPPING, options);
}

beforeEach(() => {
  store.clear();
  freeze(DEFAULT_NOW);
  globalThis.Date = FrozenDate;
});
afterEach(() => { globalThis.Date = RealDate; });

test('public API exposes state list, normalization and persistence', () => {
  assert.ok(Array.isArray(core.states));
  assert.ok(core.states.includes('CA'));
  assert.equal(core.normalizePhone('(202) 555-0101'), '+12025550101');
  assert.equal(core.normalizePhone('+1 202-555-0101'), '+12025550101');
  const state = fresh();
  const c = contact(state, 1);
  assert.ok(c?.id);
  core.save(state);
  const restored = core.load();
  assert.equal(restored.contacts.find(x => x.id === c.id)?.phone, c.phone);
});

test('campaign targets selected state/city and excludes unverified or non-consenting numbers', () => {
  const state = fresh();
  const allowed = contact(state, 2);
  const unverified = contact(state, 3, { verified: false });
  const noConsent = contact(state, 4, { consent: false });
  const otherCity = contact(state, 6, { city: 'Other City' });
  const otherState = contact(state, 7, { state: 'VA' });
  const result = preview(state);
  assert.deepEqual(ids(result), [allowed.id]);
  for (const c of [unverified, noConsent]) {
    // Invalid recipients may be rejected on registration or retained but ineligible.
    if (c) assert.ok(!ids(result).includes(c.id));
  }
  for (const c of [otherCity, otherState]) {
    assert.ok(c && !ids(result).includes(c.id));
  }
  assert.ok(result.segments >= 1);
});

test('suppression is immediate, persists, and survives attempted re-import', () => {
  const state = fresh();
  const c = contact(state, 8);
  assert.ok(ids(preview(state)).includes(c.id));
  core.suppress(state, c.id);
  assert.ok(!ids(preview(state)).includes(c.id));
  importMapped(state, [importRow(8, { name: c.name, phone: c.phone })], { verifiedList: true });
  assert.ok(!preview(state).eligible.some(x => x.phone === c.phone));
  core.save(state);
  assert.ok(!preview(core.load()).eligible.some(x => x.phone === c.phone));
});

test('out-of-hours campaign cannot target or send to a recipient', () => {
  const state = fresh();
  const c = contact(state, 9);
  assert.ok(ids(preview(state)).includes(c.id));
  freeze('2026-07-08T03:00:00Z'); // 11 PM preceding day US Eastern
  assert.ok(!ids(preview(state)).includes(c.id));
  const report = core.send(state, campaign());
  assert.equal(count(report.sent), 0);
});

test('send rechecks suppression rather than trusting an earlier preview', () => {
  const state = fresh();
  const c = contact(state, 10);
  assert.ok(ids(preview(state)).includes(c.id));
  core.suppress(state, c.id);
  const report = core.send(state, campaign());
  assert.equal(count(report.sent), 0);
});

test('distinct fictional campaigns have no hardcoded frequency cap; duplicate IDs and STOP still block', () => {
  const state = fresh();
  const c = contact(state, 11);
  for (let i = 0; i < 4; i++) {
    freeze(`2026-07-${String(8 + i).padStart(2, '0')}T16:00:00Z`);
    assert.ok(ids(preview(state)).includes(c.id), `Distinct simulated campaign ${i + 1} should remain eligible`);
    assert.equal(count(core.send(state, campaign({ id: `demo-frequency-${i}` })).sent), 1);
  }
  assert.equal(state.messages.filter(m => m.contactId === c.id).length, 4);
  assert.throws(() => core.send(state, campaign({ id: 'demo-frequency-3' })), /already|duplicate/i);
  assert.equal(state.messages.filter(m => m.contactId === c.id).length, 4);
  core.suppress(state, c.id);
  assert.ok(!ids(preview(state)).includes(c.id));
  assert.equal(count(core.send(state, campaign({ id: 'demo-frequency-5' })).sent), 0);
});

test('actual engagement events advance tiers without later regression', () => {
  const state = fresh();
  const a = contact(state, 12);
  const b = contact(state, 13);
  core.event(state, a.id, 'delivered');
  assert.equal(core.tier(state, a.id), 3);
  core.event(state, a.id, 'click');
  assert.equal(core.tier(state, a.id), 2);
  core.event(state, a.id, 'booked');
  assert.equal(core.tier(state, a.id), 1);
  core.event(state, a.id, 'delivered');
  assert.equal(core.tier(state, a.id), 1);
  core.event(state, b.id, 'reply');
  assert.equal(core.tier(state, b.id), 2);
});

test('reserved test number is not duplicated by alternative formatting', () => {
  const state = fresh();
  const c = contact(state, 15);
  try {
    core.addContact(state, { ...c, phone: '(202) 555-0115' });
  } catch (error) {
    // A rejection is an acceptable duplicate-handling policy.
    assert.ok(error);
  }
  assert.equal(state.contacts.filter(x => x.phone === '+12025550115').length, 1);
});

test('mapped imports require explicit consent and complete evidence even for a verified list', () => {
  const state = fresh();
  importMapped(state, [
    importRow(16, { verified: 'false', consent: 'false' }),
    importRow(18, { consentSource: '' }),
    importRow(19, { consentWording: '' }),
    importRow(27, { consent: 'verified' }), // verification is not explicit consent
    importRow(20, { verified: 'false' }), // list attestation can verify this number only
  ], { verifiedList: true });
  for (const n of [16, 18, 19, 27]) {
    const phone = `+120255501${n}`;
    assert.ok(!preview(state).eligible.some(x => x.phone === phone), `Missing consent proof accepted for ${n}`);
  }
  const complete = state.contacts.find(c => c.phone === '+12025550120');
  assert.ok(complete, 'Complete mapped row must be imported');
  assert.equal(complete.verified, true);
  assert.equal(complete.consent, true);
  assert.ok(ids(preview(state)).includes(complete.id));
});

test('mapped columns are selected by zero-based indexes rather than standardized source headers', () => {
  const state = fresh();
  const rows = [
    ['Mobile', 'Customer', 'City', 'State', 'Opted?', 'How', 'Copy', 'Verified?'],
    ['(202) 555-0121', 'Mapped name', 'Washington', 'DC', 'YES', 'Original opt-in form', PROOF, 'true'],
  ];
  core.importRows(state, rows, {
    phone: 0, name: 1, city: 2, state: 3, consent: 4,
    consentSource: 5, consentWording: 6, verified: 7,
  }, { verifiedList: false });
  const c = state.contacts.find(c => c.phone === '+12025550121');
  assert.ok(c, 'Mapped data row should be imported');
  assert.equal(c.name, 'Mapped name');
  assert.equal(c.city, 'Washington');
  assert.equal(c.state, 'DC');
  assert.equal(c.consent, true);
  assert.equal(c.verified, true);
  assert.equal(c.consentSource, 'Original opt-in form');
  assert.equal(c.consentWording, PROOF);
  assert.equal(c.consentRecordedAt, new RealDate(clock).toISOString(), 'Consent record timestamp is generated internally');
  assert.ok(ids(preview(state)).includes(c.id));
  assert.equal(state.contacts.length, 1, 'Header row must not be treated as data');
});

test('mapped import retains a non-demo US phone locally but excludes it from simulated sends', () => {
  const state = fresh();
  const example = '+14155552671';
  importMapped(state, [importRow(22, { phone: example, name: 'Offline record only' })], { verifiedList: true });
  const c = state.contacts.find(c => c.phone === example);
  assert.ok(c, 'Non-demo number should be retained as a local record');
  assert.equal(c.verified, true);
  assert.equal(c.consent, true);
  assert.ok(!ids(preview(state)).includes(c.id));
  assert.equal(count(core.send(state, campaign()).sent), 0);
  core.save(state);
  const restored = core.load();
  assert.ok(restored.contacts.some(x => x.phone === example));
  assert.ok(!preview(restored).eligible.some(x => x.phone === example));
});

test('mapped import preserves an unverified phone and canonical deduplication', () => {
  const state = fresh();
  importMapped(state, [
    importRow(23, { verified: 'false' }),
    importRow(23, { phone: '+12025550123', verified: 'true' }),
  ], { verifiedList: false });
  const matches = state.contacts.filter(x => x.phone === '+12025550123');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].verified, false, 'Later duplicate must not silently elevate verification');
  assert.ok(!ids(preview(state)).includes(matches[0].id));
});

test('real and fictional offline records may omit city but cannot enter location-targeted campaigns', () => {
  const state = fresh();
  importMapped(state, [
    importRow(24, { name: 'Missing city', city: '' }),
    importRow(24, { name: 'Offline real record only', phone: '+14155552671', city: '' }),
  ], { verifiedList: true });
  for (const phone of ['+12025550124', '+14155552671']) {
    const c = state.contacts.find(c => c.phone === phone);
    assert.ok(c, 'Location-optional rows must remain readable records');
    assert.equal(c.verified, true);
    assert.equal(c.consent, true);
    assert.equal(c.city, '');
    assert.ok(!ids(preview(state)).includes(c.id));
    try {
      assert.ok(!ids(preview(state, { city: '' })).includes(c.id));
    } catch (error) {
      // Requiring a selected city is also a safe policy.
      if (error instanceof assert.AssertionError) throw error;
      assert.match(String(error.message), /city/i);
    }
  }
});

test('multi-zone state daytime requires the intersection of all inferred state zones', () => {
  const state = fresh();
  const c = contact(state, 25, { state: 'FL', city: 'Orlando' });
  const filter = { state: 'FL', city: 'Orlando' };
  freeze('2026-07-08T13:30:00Z'); // 9:30 Eastern, 8:30 Central
  assert.ok(!ids(preview(state, filter)).includes(c.id));
  freeze('2026-07-08T14:00:00Z'); // 10 Eastern, 9 Central
  assert.ok(ids(preview(state, filter)).includes(c.id));
  freeze('2026-07-08T22:00:00Z'); // 6 Eastern, 5 Central
  assert.ok(!ids(preview(state, filter)).includes(c.id));
});

test('legacy personal location and supplied consent date fields are removed on save and load', () => {
  const state = fresh();
  const c = contact(state, 26, {
    area: 'Sensitive district', zip: '20001', timezone: 'America/New_York', consentDate: '2025-01-01',
  });
  const legacy = { area: 'Sensitive district', neighborhood: 'Sensitive neighborhood', zip: '20001', timezone: 'America/New_York', consentDate: '2025-01-01', consentAt: '2025-01-01T00:00:00.000Z' };
  for (const key of ['area', 'zip', 'timezone', 'consentDate']) assert.ok(!Object.hasOwn(c, key));
  core.send(state, campaign());
  core.event(state, c.id, 'booked');
  const generatedAt = state.messages[0].at;
  const originalConsentAt = c.consentRecordedAt;
  Object.assign(c, legacy);
  Object.assign(state.campaigns[0], Object.fromEntries(Object.entries(legacy).filter(([key]) => key !== 'consentDate' && key !== 'consentAt')));
  state.bookings[0].at = '2025-01-01T00:00:00.000Z';
  core.save(state);
  const key = [...store.keys()][0];
  const saved = JSON.parse(store.get(key));
  for (const field of ['area', 'neighborhood', 'zip', 'timezone', 'consentDate', 'consentAt']) {
    assert.ok(!Object.hasOwn(saved.contacts[0], field), `Legacy contact field persisted: ${field}`);
    assert.ok(!Object.hasOwn(saved.campaigns[0], field), `Legacy campaign field persisted: ${field}`);
  }
  assert.ok(!Object.hasOwn(saved.bookings[0], 'at'));
  Object.assign(saved.contacts[0], legacy);
  Object.assign(saved.campaigns[0], Object.fromEntries(Object.entries(legacy).filter(([key]) => key !== 'consentDate' && key !== 'consentAt')));
  saved.bookings[0].at = '2025-01-01T00:00:00.000Z';
  store.set(key, JSON.stringify(saved)); // inject an old stored revision
  const migrated = core.load();
  for (const field of ['area', 'neighborhood', 'zip', 'timezone', 'consentDate', 'consentAt']) {
    assert.ok(!Object.hasOwn(migrated.contacts[0], field), `Legacy contact field survived load: ${field}`);
    assert.ok(!Object.hasOwn(migrated.campaigns[0], field), `Legacy campaign field survived load: ${field}`);
  }
  assert.ok(!Object.hasOwn(migrated.bookings[0], 'at'));
  assert.deepEqual(JSON.parse(store.get(key)), migrated, 'Migrated privacy fields must also be physically removed from persisted data');
  assert.ok(migrated.events[0].at);
  assert.equal(migrated.messages[0].at, generatedAt);
  assert.equal(migrated.contacts[0].consentRecordedAt, originalConsentAt);
});

test('sample data remains within the explicitly reserved fictional range', () => {
  const state = fresh();
  core.sample(state);
  assert.ok(state.contacts.length > 0);
  for (const c of state.contacts) assert.match(c.phone, /^\+120255501\d{2}$/);
});

test('WhatsApp preview needs independently attested channel consent and exact area', () => {
  const s=fresh(), wording='I explicitly agree to promotional WhatsApp messages and can reply STOP.';
  importMapped(s,[importRow(42,{phone:'+14155552671',consentWording:wording})],{verifiedList:true});
  const c=s.contacts[0];
  assert.throws(()=>core.manualPreview(s,c.id,campaign()),/consent/i);
  c.whatsappConsent=true;
  assert.throws(()=>core.manualPreview(s,c.id,campaign({city:'Elsewhere'})),/state and city/i);
  const p=core.manualPreview(s,c.id,campaign({message:'Hi {name}! Reply STOP to opt out.'}));
  assert.equal(new URL(p.url).hostname,'wa.me');
  assert.equal(new URL(p.url).searchParams.get('text'),'Hi Offline import test! Reply STOP to opt out.');
  assert.equal(s.messages.length,0);
  assert.equal(s.events.length,0);
  assert.equal(core.preview(s,campaign()).eligible.length,0);
  freeze('2026-07-08T04:00:00Z');
  assert.throws(()=>core.manualPreview(s,c.id,campaign()),/Outside/);
});
test('WhatsApp import attestation cannot elevate SMS-only consent or a verification-only row',()=>{
  const s=fresh();
  importMapped(s,[importRow(43,{phone:'+14155552671'}),importRow(44,{phone:'+14155552672',consent:'no',consentWording:'WhatsApp'})],{verifiedList:true,whatsappConsent:true});
  assert.equal(s.contacts[0].whatsappConsent,false);
  assert.equal(s.contacts[1].whatsappConsent,false);
});
test('manual chats are blocked by STOP permanently, including after normal reset and reimport',()=>{
  const s=fresh(), row=importRow(45,{phone:'+14155552671',consentWording:'I agree to WhatsApp promotions, reply STOP.'});
  importMapped(s,[row],{verifiedList:true,whatsappConsent:true});
  const c=s.contacts[0];
  assert.ok(core.manualPreview(s,c.id,campaign()).url);
  core.suppress(s,c.id);core.save(s);
  assert.throws(()=>core.manualPreview(core.load(),c.id,campaign()),/unsubscribed/i);
  const reset=core.reset();
  importMapped(reset,[row],{verifiedList:true,whatsappConsent:true});
  assert.equal(reset.contacts[0].suppressed,true);
  assert.throws(()=>core.manualPreview(reset,reset.contacts[0].id,campaign()),/unsubscribed/i);
});
test('fictional contacts cannot launch live URL, owner recorded booking is distinct from simulation',()=>{
  const s=fresh(),demo=contact(s,9);
  assert.throws(()=>core.manualPreview(s,demo.id,campaign()),/Fictional/);
  importMapped(s,[importRow(46,{phone:'+14155552671'})]);
  const real=s.contacts[1];
  assert.throws(()=>core.manualEvent(s,demo.id,'booked'));
  core.manualEvent(s,real.id,'booked');
  assert.equal(core.tier(s,real.id),1);
  assert.equal(s.events.at(-1).simulated,false);
  assert.equal(s.bookings.at(-1).status,'Owner-recorded booking');
});
