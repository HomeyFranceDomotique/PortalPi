'use strict';
const Homey = require('homey');
const portal = require('../../client');

module.exports = class PortalDriver extends Homey.Driver {
  async access() {
    const ip = (await this.homey.cloud.getLocalAddress()).split(':')[0];
    return { address: `http://${ip}`, token: await this.homey.api.getOwnerApiToken() };
  }

  // ajout et réparation : adresse, code affiché sur le panneau, secret
  handlers(session, done) {
    session.setHandler('found', async () => Object.values(this.homey.discovery.getStrategy('portalpi').getDiscoveryResults())
      .map((r) => ({ ip: r.address, name: r.name })));
    session.setHandler('ask', async (ip) => {
      this.checkIp(ip);
      await portal(ip, '/pont/association', { method: 'POST', body: {} });
    });
    session.setHandler('confirm', async ({ ip, code }) => {
      this.checkIp(ip);
      const { secret } = await portal(ip, '/pont/association/valider', { method: 'POST', body: { code, homey: await this.access() }, timeout: 30000 });
      return done(ip, secret);
    });
  }

  checkIp(ip) {
    // seulement une adresse du réseau local
    if (!/^(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$/.test(ip)) throw new Error('Adresse IP locale attendue, par exemple 192.168.1.38');
  }

  async onPair(session) {
    this.handlers(session, async (ip, secret) => ({ name: 'Portal Pi', data: { id: `portal-${Date.now()}` }, settings: { ip }, store: { secret } }));
  }

  async onRepair(session, device) {
    this.handlers(session, async (ip, secret) => {
      await device.setStoreValue('secret', secret);
      await device.setSettings({ ip });
      device.restart();
      return null;
    });
  }
};
