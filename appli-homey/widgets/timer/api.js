'use strict';

// le panneau choisi dans les réglages du widget (par son nom), sinon le premier
function panneau(homey, nom) {
  const all = homey.drivers.getDriver('portal').getDevices();
  const voulu = String(nom || '').trim().toLowerCase();
  const device = all.find((d) => d.getName().toLowerCase() === voulu) || all[0];
  if (!device) throw new Error('Aucun panneau Portal Pi');
  return device;
}
const etat = (device) => {
  const t = device.timer || { state: 'arret', end: 0 };
  return { state: t.state, left: t.state === 'marche' ? Math.max(0, t.end - Date.now()) : 0, ok: device.getAvailable() };
};

module.exports = {
  async getTimer({ homey, query }) {
    return etat(panneau(homey, query.panel));
  },
  async setTimer({ homey, body }) {
    const device = panneau(homey, body.panel);
    const minutes = Math.min(60, Math.max(0, Math.round(Number(body.minutes) || 0)));
    await device.order({ type: 'timer', minutes });
    device.timer = minutes ? { state: 'marche', end: Date.now() + minutes * 60000 } : { state: 'arret', end: 0 };
    return etat(device);
  },
};
