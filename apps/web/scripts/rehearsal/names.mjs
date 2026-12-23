// Loaded before every process of the rehearsal: the made-up domains lead to the front on this machine.
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import { setImmediate } from 'node:timers';

const OURS = /(^|\.)(voxigon|voxigon-sites)\.test$|\.example\.net$/;
const lookup = dns.lookup;
dns.lookup = function (host, options, callback) {
  const done = typeof options === 'function' ? options : callback;
  if (!OURS.test(host)) return lookup.call(this, host, options, callback);
  const all = typeof options === 'object' && options?.all;
  setImmediate(() =>
    all ? done(null, [{ address: '203.0.113.10', family: 4 }]) : done(null, '203.0.113.10', 4),
  );
};
syncBuiltinESMExports();
