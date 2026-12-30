'use strict';
const portal = require('./client');

// la page de réglages de l'appli parle au panneau par ici
module.exports = {
  async getPanels({ homey }) {
    return homey.drivers.getDriver('portal').getDevices().map((d) => ({ id: d.getData().id, name: d.getName() }));
  },
  async postPanel({ homey, body }) {
    const device = homey.drivers.getDriver('portal').getDevices().find((d) => d.getData().id === body.id);
    if (!device) throw new Error('Panneau introuvable');
    const panel = (path, options = {}) => portal(device.getSetting('ip'), path, { secret: device.getStoreValue('secret'), timeout: 20000, ...options });
    switch (body.action) {
      case 'reglages': return device.reglages();
      case 'regler': return device.save(body.values || {});
      case 'appareils': return panel('/pont/appareils');
      case 'choisir': return panel('/pont/appareils', { method: 'POST', body: { key: body.key, ids: body.ids } });
      case 'maj': return panel('/pont/maj', body.order ? { method: 'POST', body: body.order, timeout: 120000 } : {});
      case 'cle': await device.order({ type: 'cle' }); return true;
      case 'logo': return panel('/pont/logo', { method: 'POST', body: { image: body.image } });
      default: throw new Error('Demande inconnue');
    }
  },
};
