import { config, type Region } from './config';

/**
 * Region is decided ONLY from the Host header of the request (which domain was opened),
 * never from anything the browser sends in the body/query/localStorage.
 */
export function getRegion(headers: Headers): Region {
  const host = (headers.get('host') || '').toLowerCase().split(':')[0];
  if (config.indiaHosts.includes(host)) return 'IN';
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.vercel.app')) {
    return config.devRegion;
  }
  return 'GLOBAL';
}
