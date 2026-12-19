const os = require('os');

const VIRTUAL_NAME_RE = /(vethernet|wsl|docker|hyper-v|vmware|virtualbox|vbox|loopback|tailscale|zerotier|hamachi|tun|tap|utun|bridge|awdl|llw|anpi)/i;

function isPrivateLanIp(ip) {
  if (/^192\.168\./.test(ip)) return 100;
  if (/^10\./.test(ip)) return 85;
  const m172 = /^172\.(\d+)\./.exec(ip);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return 40;
  }
  return 10;
}

function isLinkLocalIp(ip) {
  return /^169\.254\./.test(ip);
}

function getNetworkInfo(port, preferredIpOverride = '') {
  const nets = os.networkInterfaces();
  const candidates = [];

  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      const isIpv4 = net.family === 'IPv4' || net.family === 4;
      if (!isIpv4 || net.internal) continue;
      if (isLinkLocalIp(net.address)) continue;

      const isVirtual = VIRTUAL_NAME_RE.test(name);
      let score = isPrivateLanIp(net.address);
      if (/wi-?fi|wlan|en0|airport|wireless/i.test(name)) score += 35;
      else if (/ethernet|en\d+/i.test(name)) score += 20;
      if (isVirtual) score -= 90;

      candidates.push({
        name,
        address: net.address,
        url: `http://${net.address}:${port}`,
        isVirtual,
        score
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  const uniqueByIp = [];
  const seen = new Set();
  for (const item of candidates) {
    if (!seen.has(item.address)) {
      seen.add(item.address);
      uniqueByIp.push(item);
    }
  }

  let preferred = '';
  if (preferredIpOverride) {
    const match = uniqueByIp.find(
      (x) => x.address === preferredIpOverride || x.url === preferredIpOverride
    );
    if (match) preferred = match.url;
  }
  if (!preferred) {
    const nonVirtual = uniqueByIp.find((x) => !x.isVirtual);
    preferred = (nonVirtual || uniqueByIp[0] || {}).url || '';
  }

  const networkUrls = uniqueByIp.map((x) => x.url);
  const urls = [`http://localhost:${port}`, ...networkUrls];

  return {
    port,
    urls: [...new Set(urls)],
    networkUrls,
    interfaces: uniqueByIp,
    preferred
  };
}

module.exports = { getNetworkInfo };
