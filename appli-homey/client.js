'use strict';
// Dialogue avec le panneau, sur le réseau de la maison
const PORT = 8423;
module.exports = async (ip, path, { method = 'GET', body, secret, timeout = 8000 } = {}) => {
  const r = await fetch(`http://${ip}:${PORT}${path}`, {
    method, signal: AbortSignal.timeout(timeout),
    headers: { ...(body && { 'Content-Type': 'application/json' }), ...(secret && { Authorization: `Bearer ${secret}` }) },
    body: body && JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Le panneau répond ${r.status}`);
  return data;
};
