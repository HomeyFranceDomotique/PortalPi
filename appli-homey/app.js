'use strict';
const Homey = require('homey');

module.exports = class PortalPiApp extends Homey.App {
  async onInit() {
    const { flow } = this.homey;
    const action = (id, run) => flow.getActionCard(id).registerRunListener(run);
    const order = (type, more = () => ({})) => action(type, async (args) => { await args.device.order({ type, ...more(args) }); });

    const soundList = async (query, args) => {
      const list = [{ id: 'none', name: 'Aucun' }, ...await args.device.sounds()];
      return list.filter((s) => s.name.toLowerCase().includes(query.toLowerCase()));
    };
    for (const id of ['message', 'sound']) flow.getActionCard(id).registerArgumentAutocompleteListener('sound', soundList);

    order('message', (a) => ({ title: a.title, text: a.text || '', color: a.color, sound: a.sound.id, duration: a.duration }));
    action('ask', async (a) => { await a.device.order({ type: 'question', id: a.tag.trim(), text: a.question, timeout: a.timeout }); });
    order('close');
    order('alert', (a) => ({ kind: a.kind, room: a.room || '' }));
    order('doorbell', (a) => ({ title: a.title }));
    action('mail', async (a) => { await a.device.order({ type: 'mail', on: a.state === 'on' }); });
    action('sound', async (a) => { await a.device.order({ type: 'sound', src: a.sound.id, volume: Math.round(a.volume * 100) }); });
    action('sound_url', async (a) => {
      if (!/^https?:\/\//.test(a.url)) throw new Error('Adresse web attendue (https://…)');
      await a.device.order({ type: 'sound', src: a.url });
    });
    action('stop_sound', async (a) => { await a.device.order({ type: 'stop' }); });
    action('set_volume', async (a) => { await a.device.setLight({ volume: Math.round(a.volume * 100) }); });
    action('set_brightness', async (a) => { await a.device.setLight({ [a.mode]: Math.max(a.mode === 'use' ? 5 : 0, Math.round(a.level * 100)) }); });
    order('wake');
    order('sleep');
    order('page', (a) => ({ page: a.page }));
    order('timer', (a) => ({ minutes: a.minutes }));
    action('stop_timer', async (a) => { await a.device.order({ type: 'timer', minutes: 0 }); });

    flow.getConditionCard('question').registerRunListener((a) => a.device.ask(a.question, a.timeout));
    flow.getConditionCard('awake').registerRunListener((a) => a.device.getCapabilityValue('onoff'));

    // « Faire sonner » depuis le panneau : un flow par personne, reconnue à son prénom
    flow.getDeviceTriggerCard('ring_person').registerRunListener(async (args, state) => state.person.toLowerCase().includes(args.person.trim().toLowerCase()));

    for (const id of ['answered_yes', 'answered_no', 'not_answered']) {
      flow.getDeviceTriggerCard(id).registerRunListener(async (args, state) => args.tag.trim().toLowerCase() === state.tag.toLowerCase());
    }
  }
};
