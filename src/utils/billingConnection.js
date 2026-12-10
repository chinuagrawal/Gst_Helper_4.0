import { auth } from './firebase.js';
export const billingOrigin = 'https://billing-software-agd.vercel.app';
export async function billingRequest(body, signal) {
  if (!auth?.currentUser) throw Error('Sign in to GST Helper first.');
  const response = await fetch(`${billingOrigin}/api/gst-helper`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
    body: JSON.stringify(body), signal: signal || AbortSignal.timeout(20000),
  });
  let result;
  try { result = await response.json(); } catch { throw Error('Billing connection is not available yet. Retry after deployment.'); }
  if (!response.ok) throw Error(result.error || 'Billing sync failed.');
  return result;
}
export function connectBilling(gstin) {
  const nonce = crypto.randomUUID();
  const popup = window.open(`${billingOrigin}/?gstConnect=1&origin=${encodeURIComponent(location.origin)}&nonce=${nonce}&gstin=${gstin}`, 'gst-billing-connect', 'width=620,height=760');
  if (!popup) return Promise.reject(Error('Allow popups to connect your billing account.'));
  return new Promise((resolve, reject) => {
    const finish = (error) => {
      window.removeEventListener('message', receive); clearTimeout(timer); clearInterval(closed);
      if (error) reject(error); else { popup.close(); resolve(); }
    };
    const receive = async event => {
      if (event.origin !== billingOrigin || event.source !== popup || event.data?.nonce !== nonce) return;
      if (event.data.type === 'billing-ready') {
        try {
          if (!auth?.currentUser) throw Error('Sign in again.');
          popup.postMessage({ type: 'gst-auth', nonce, token: await auth.currentUser.getIdToken() }, billingOrigin);
        } catch (error) { finish(error); }
      }
      if (event.data.type === 'billing-connected') finish();
    };
    const timer = setTimeout(() => finish(Error('Connection timed out. Please retry.')), 300000);
    const closed = setInterval(() => { if (popup.closed) finish(Error('Connection window closed.')); }, 1000);
    window.addEventListener('message', receive);
  });
}
