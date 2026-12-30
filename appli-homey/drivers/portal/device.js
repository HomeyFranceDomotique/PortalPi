'use strict';
const Homey = require('homey');
const portal = require('../../client');

const LIGHT = ['use', 'sleep', 'contrast', 'color', 'volume'];
const AUTO = ['auto_fire', 'auto_water', 'auto_intrusion', 'auto_doorbell', 'auto_mail'];
// réglages d'un panneau : [valeur de départ, mini, maxi]
const NUMBERS = { use: [100, 5, 100], sleep: [30, 0, 100], contrast: [100, 80, 150], color: [100, 50, 150], volume: [100, 0, 100], delay: [0, 0, 600] };

function clean(values) {
  const out = {};
  for (const [k, [, min, max]] of Object.entries(NUMBERS)) if (Number.isFinite(values[k])) out[k] = Math.min(max, Math.max(min, Math.round(values[k])));
  for (const k of AUTO) if (typeof values[k] === 'boolean') out[k] = values[k];
  return out;
}
const wait = (homey, ms) => new Promise((r) => homey.setTimeout(r, ms));

module.exports = class PortalDevice extends Homey.Device {
  async onInit() {
    this.questions = new Map(); // id -> réponse attendue par une carte « et »
    // les réglages sont passés des paramètres de l'appareil à la page de l'appli : on reprend les anciennes valeurs
    if (!this.getStoreValue('reglages')) await this.setStoreValue('reglages', clean(this.getSettings()));
    this.registerCapabilityListener('onoff', (on) => this.order({ type: on ? 'wake' : 'sleep' }));
    // ni réglette de son ni image de l'écran sur la fiche : on retire les anciennes
    for (const c of ['dim', 'dim.sleep', 'volume_set']) if (this.hasCapability(c)) await this.removeCapability(c).catch(this.error);
    for (const c of ['timer_state', 'timer_ringing']) if (!this.hasCapability(c)) await this.addCapability(c).catch(this.error);
    this.restart();
  }

  // le minuteur du panneau, affiché sur sa fiche
  async showTimer(state, end) {
    this.timer = { state, end }; // lu par le widget
    const hour = () => new Date(end).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: this.homey.clock.getTimezone() });
    const text = state === 'sonne' ? 'Sonne' : state === 'marche' && Number.isFinite(end) ? `En cours, fin à ${hour()}` : 'Arrêté';
    await this.setCapabilityValue('timer_state', text);
    await this.setCapabilityValue('timer_ringing', state === 'sonne');
  }

  call(path, options = {}) {
    return portal(this.getSetting('ip'), path, { secret: this.getStoreValue('secret'), ...options });
  }
  order(body) { return this.call('/pont/commande', { method: 'POST', body }); }
  sounds() { return this.call('/pont/sons', { timeout: 15000 }); }

  async setLight(light) {
    await this.call('/pont/reglages', { method: 'POST', body: { light } });
    await this.keep(light);
  }
  reglages() {
    const start = Object.fromEntries(Object.entries(NUMBERS).map(([k, [v]]) => [k, v]));
    for (const k of AUTO) start[k] = true;
    return { ...start, ...this.getStoreValue('reglages') };
  }
  keep(values) { return this.setStoreValue('reglages', { ...this.reglages(), ...clean(values) }); }
  // depuis la page de l'appli : le panneau d'abord, on ne garde que ce qu'il a reçu
  async save(values) {
    const next = { ...this.reglages(), ...clean(values) };
    await this.push(next);
    await this.keep(next);
    return next;
  }
  push(settings) {
    const light = Object.fromEntries(LIGHT.map((k) => [k, settings[k]]));
    const auto = Object.fromEntries(['fire', 'water', 'intrusion', 'doorbell', 'mail'].map((k) => [k, settings[`auto_${k}`]]));
    return this.call('/pont/reglages', { method: 'POST', body: { light, auto, delay: settings.delay } });
  }
  async onSettings({ changedKeys }) {
    if (changedKeys.includes('ip')) this.homey.setTimeout(() => this.restart(), 500);
  }

  // pose la question et attend oui (vrai) ; non ou silence : faux
  async ask(text, timeout) {
    const id = `attente-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const seconds = Math.min(50, Math.max(5, timeout || 30));
    const answer = new Promise((done) => {
      this.questions.set(id, done);
      this.homey.setTimeout(() => done(false), (seconds + 3) * 1000);
    });
    try {
      await this.order({ type: 'question', id, text, timeout: seconds });
      return await answer;
    } finally { this.questions.delete(id); }
  }

  restart() {
    this.run = (this.run || 0) + 1;
    this.listen(this.run).catch(this.error);
  }

  async listen(run) {
    let since = 0, linkedAt = 0;
    while (run === this.run) {
      try {
        if (Date.now() - linkedAt > 30 * 60000) { // l'accès à la Homey donné au panneau est renouvelé
          await this.call('/pont/homey', { method: 'POST', body: await this.driver.access(), timeout: 30000 });
          await this.push(this.reglages());
          linkedAt = Date.now();
        }
        const r = await this.call(`/pont/evenements?depuis=${since}`, { timeout: 30000 });
        await this.setAvailable();
        since = r.n;
        for (const event of r.events) await this.handle(event).catch(this.error);
      } catch (e) {
        if (run !== this.run) return;
        linkedAt = 0; since = 0;
        await this.setUnavailable(`Panneau injoignable : ${e.message}`).catch(this.error);
        await wait(this.homey, 10000);
      }
    }
  }

  async handle(e) {
    const card = (id, tokens = {}, state = {}) => this.homey.flow.getDeviceTriggerCard(id).trigger(this, tokens, state);
    if (e.type === 'answer') {
      const waiting = this.questions.get(e.id);
      if (waiting) return waiting(e.answer === 'yes');
      if (e.essai) return null;
      const tag = String(e.id || '');
      const question = String(e.question || '');
      if (e.answer !== 'none') await card('answered', { tag, question, yes: e.answer === 'yes' });
      return card({ yes: 'answered_yes', no: 'answered_no', none: 'not_answered' }[e.answer], { question }, { tag });
    }
    if (e.type === 'closed') return card('message_closed', { title: String(e.title || '') });
    if (e.type === 'wake' || e.type === 'sleep') {
      await this.setCapabilityValue('onoff', e.type === 'wake');
      return card(e.type === 'wake' ? 'screen_woke' : 'screen_slept');
    }
    if (e.type === 'timer') return card('timer_done');
    if (e.type === 'minuteur') return this.showTimer(e.state, e.end);
    if (e.type === 'ring') return card('ring_person', { person: String(e.person || '') }, { person: String(e.person || '') });
    return null;
  }

  onDeleted() { this.run += 1; }
  async onUninit() { this.run += 1; }
};
