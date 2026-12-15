#!/usr/bin/env python3
"""
MACHINE METRICS COLLECTOR - Agent audit -> Inventory -> "Maquinas" view.

Runs on the horus Mac (launchd, every 10 minutes). Over SSH (horus key,
BatchMode) it samples every fleet Mac READ-ONLY and publishes one snapshot per
machine to POST /api/chat/auditoria/inventario/machines with the inventory
collector key (same key and config files as recolector.py).

Per machine: model, chip, cores, RAM total/used, swap, load averages, free
disk, macOS version, boot time, SynerLink bridge count and, per agent, its
runtime (claude-code / openclaw), online state, resident memory of its process
tree (agent + MCP servers + engram + its puente-hilos / synerlink bridges; an
openclaw agent gets an equal share of its shared gateway) and the 12-hex
fingerprint of its Claude token (to see which agents share a quota).

READ-ONLY AND NO SECRETS: only sysctl, vm_stat, df, sw_vers, ps and
`launchctl list`. Process command lines are never read (only the executable
name). The token value never leaves the machine: only sha256[:12].

USAGE:
    machine_metrics.py                      # publish to collector.env (TESTING)
    machine_metrics.py --conf FILE [...]    # publish to each FILE (url + key)
    machine_metrics.py --dry-run [--only horus,lisa]   # print JSON, no publish

CONFIG (outside the repo, chmod 600), same as recolector.py:
    ~/.horus/agent-inventory/collector.env        # TESTING
    ~/.horus/agent-inventory/collector-prod.env   # PRODUCTION (only with --conf)
        SYNERLINK_INVENTORY_URL=...
        SYNERLINK_INVENTORY_KEY=<collector key, >= 32 chars>
"""
import concurrent.futures
import datetime
import json
import os
import pathlib
import re
import socket
import subprocess
import sys
import urllib.error
import urllib.request

VERSION = '1.0.0'
HERE = pathlib.Path(__file__).resolve().parent
DEFAULT_CONF = pathlib.Path(os.path.expanduser('~/.horus/agent-inventory/collector.env'))

# machine code -> (ssh alias or None for this Mac, label shown in SynerLink)
MACHINES = {
    'horus': (None, 'Mac de horus'),
    'jorge': ('jorge', 'Mac mini de Jorge'),
    'pedro': ('pedro', 'Mac mini de Pedro'),
    'cosmo': ('cosmo', 'Mac mini de Cosmo (OLP)'),
    'lisa': ('lisa', 'Mac mini de Lisa (UNIDOSSIS)'),
    'eva': ('eva', 'Mac mini de Eva'),
}

# Agent code overrides: (machine, runtime, local name) -> SynerLink agent code.
CODE_OVERRIDES = {
    ('horus', 'claude-code', 'horus'): 'horus',
    ('jorge', 'claude-code', 'jorgebot'): 'jorge',
    ('jorge', 'claude-code', 'josebot'): 'jose',
    ('jorge', 'claude-code', 'andreabot'): 'rex',
    ('jorge', 'claude-code', 'laurabot'): 'laura',
    ('jorge', 'claude-code', 'linabot'): 'lina',
    ('cosmo', 'claude-code', 'andreabot'): 'cosmo',
    ('pedro', 'claude-code', 'lisa'): 'lisa-cc',
    ('pedro', 'openclaw', 'main'): 'pedroloro',
    ('cosmo', 'openclaw', 'main'): 'cosmo-oc',
    ('lisa', 'openclaw', 'main'): 'lisa',
    ('eva', 'openclaw', 'main'): 'eva',
}

# Runs on each Mac with `python3 -` (stdlib only). Prints one JSON object.
REMOTE = r'''
import glob, hashlib, json, os, re, subprocess, time
def sh(a, t=20):
    try: return subprocess.run(a, capture_output=True, text=True, timeout=t, stdin=subprocess.DEVNULL).stdout
    except Exception: return ''
def ctl(k): return sh(['sysctl', '-n', k]).strip()
def num(v):
    try: return int(v)
    except Exception: return 0
o = {'model': ctl('hw.model'), 'chip': ctl('machdep.cpu.brand_string'), 'cpuCores': num(ctl('hw.ncpu')),
     'perfCores': num(ctl('hw.perflevel0.physicalcpu')), 'effCores': num(ctl('hw.perflevel1.physicalcpu')),
     'memTotal': num(ctl('hw.memsize')), 'osVersion': sh(['sw_vers', '-productVersion']).strip()}
vm = sh(['vm_stat'])
m = re.search(r'page size of (\d+)', vm); page = int(m.group(1)) if m else 16384
def pg(n):
    m = re.search(n + r':\s+(\d+)', vm); return int(m.group(1)) * page if m else 0
o['memUsed'] = pg('Anonymous pages') + pg('Pages wired down') + pg('Pages occupied by compressor') - pg('Pages purgeable')
sw = ctl('vm.swapusage')
def mb(k):
    m = re.search(k + r' = ([\d.]+)M', sw); return int(float(m.group(1)) * 1048576) if m else 0
o['swapTotal'], o['swapUsed'] = mb('total'), mb('used')
la = re.findall(r'[\d.]+', ctl('vm.loadavg'))
o['load'] = [float(x) for x in la[:3]]
d = sh(['df', '-k', '/System/Volumes/Data']).splitlines()
if len(d) > 1:
    f = d[1].split(); o['diskTotal'], o['diskFree'] = int(f[1]) * 1024, int(f[3]) * 1024
m = re.search(r'sec = (\d+)', ctl('kern.boottime')); o['bootEpoch'] = int(m.group(1)) if m else None
procs = {}
for l in sh(['ps', '-axo', 'pid=,ppid=,rss=']).splitlines():
    p = l.split()
    if len(p) == 3: procs[int(p[0])] = (int(p[1]), int(p[2]) * 1024)
kids = {}
for pid, (pp, _) in procs.items(): kids.setdefault(pp, []).append(pid)
def tree(pid):
    st, seen, tot = [pid], set(), 0
    while st:
        x = st.pop()
        if x in seen or x not in procs: continue
        seen.add(x); tot += procs[x][1]; st.extend(kids.get(x, []))
    return tot
jobs = {}
for l in sh(['launchctl', 'list']).splitlines()[1:]:
    p = l.split('\t')
    if len(p) != 3 or p[2].startswith('com.apple.'): continue
    pid = int(p[0]) if p[0].strip().isdigit() else None
    jobs[p[2]] = {'pid': pid, 'rss': tree(pid) if pid else 0}
o['jobs'] = jobs
H = os.path.expanduser('~')
bots = {}
for c in glob.glob(H + '/.*/claude-config'):
    name = os.path.basename(os.path.dirname(c))[1:]
    fp = None
    try:
        for l in open(H + '/.' + name + '/.env', errors='ignore'):
            m = re.match(r'\s*(?:export\s+)?CLAUDE_CODE_OAUTH_TOKEN\s*=\s*["\']?([^"\'\s]+)', l)
            if m: fp = hashlib.sha256(m.group(1).encode()).hexdigest()[:12]
    except Exception: pass
    bots[name] = fp
o['bots'] = bots
oc = {}
for d in glob.glob(H + '/.openclaw*/agents'):
    prof = d.split('/')[-2]
    if re.search(r'backup|retirado|retired|bak', prof): continue
    try: oc[prof] = sorted(x for x in os.listdir(d) if not x.startswith('.'))
    except Exception: pass
o['openclaw'] = oc
print(json.dumps(o))
'''


def log(msg):
    print('%s %s' % (datetime.datetime.now().isoformat(timespec='seconds'), msg), flush=True)


def sample(code):
    alias, _ = MACHINES[code]
    cmd = ['python3', '-'] if alias is None else [
        'ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', alias, 'python3 -']
    try:
        r = subprocess.run(cmd, input=REMOTE, capture_output=True, text=True, timeout=90)
        if r.returncode != 0:
            return None, 'SSH/python exit %s' % r.returncode
        return json.loads(r.stdout), None
    except subprocess.TimeoutExpired:
        return None, 'timeout'
    except (OSError, ValueError) as e:
        return None, str(e)[:120]


BRIDGE_RX = re.compile(r'(puente-hilos|synerlink-bridge|synerlink-talk)')


def build_machine(code, raw):
    """Turns the raw sample of one Mac into the published machine object."""
    jobs = raw.get('jobs') or {}
    host_prefix = re.compile(r'^(?:zz\.flota\.)?com\.[a-z0-9]+\.')
    agents = []

    def bridge_rss(*names):
        rx = re.compile(r'(puente-hilos\.(%s)-|synerlink-(bridge|talk)-(%s)(-|$))' % ('|'.join(names), '|'.join(names)))
        return sum(j['rss'] for l, j in jobs.items() if j['pid'] and rx.search(l))

    # Claude Code bots: ~/.<bot>/claude-config + launchd job com.<host>.<bot>
    for name, fp in sorted((raw.get('bots') or {}).items()):
        label = next((l for l in jobs if host_prefix.match(l) and host_prefix.sub('', l) == name), None)
        if label is None:
            continue  # config dir without a service (retired or helper profile)
        agent_code = CODE_OVERRIDES.get((code, 'claude-code', name), name)
        job = jobs[label]
        rss = job['rss'] + bridge_rss(re.escape(agent_code.replace('-cc', '')), re.escape(name))
        agents.append({'code': agent_code, 'runtime': 'claude-code', 'online': bool(job['pid']),
                       'rssBytes': rss, 'tokenGroup': fp})

    # openclaw: agents of each profile, sharing the gateway of that Mac.
    gateways = {l: j for l, j in jobs.items() if l.endswith('ai.openclaw.gateway')}
    if gateways:
        gw_rss = sum(j['rss'] for j in gateways.values())
        gw_on = any(j['pid'] for j in gateways.values())
        names = []
        for prof, lst in (raw.get('openclaw') or {}).items():
            if prof == '.openclaw':
                names += lst
            elif prof == '.openclaw-lunaris':
                names.append('lunaris')  # local profile without gateway (runs per turn)
        share = gw_rss // max(1, len([n for n in names if n != 'lunaris']))
        for n in sorted(set(names)):
            agent_code = CODE_OVERRIDES.get((code, 'openclaw', n), n)
            own = bridge_rss(re.escape(n), re.escape(agent_code))
            if n == 'main':
                own += sum(j['rss'] for l, j in jobs.items() if j['pid'] and re.search(r'synerlink-bridge(-prod|-test)?$', l))
            online = (own > 0) if n == 'lunaris' else gw_on
            agents.append({'code': agent_code, 'runtime': 'openclaw', 'online': online,
                           'rssBytes': own + (0 if n == 'lunaris' else share), 'tokenGroup': None})

    load = (raw.get('load') or []) + [0, 0, 0]
    boot = raw.get('bootEpoch')
    return {
        'code': code, 'label': MACHINES[code][1], 'reachable': True, 'error': None,
        'model': raw.get('model'), 'chip': raw.get('chip'),
        'cpuCores': raw.get('cpuCores'), 'perfCores': raw.get('perfCores'), 'effCores': raw.get('effCores'),
        'memTotalBytes': raw.get('memTotal'), 'memUsedBytes': raw.get('memUsed'),
        'swapTotalBytes': raw.get('swapTotal'), 'swapUsedBytes': raw.get('swapUsed'),
        'load1': load[0], 'load5': load[1], 'load15': load[2],
        'diskTotalBytes': raw.get('diskTotal'), 'diskFreeBytes': raw.get('diskFree'),
        'osVersion': raw.get('osVersion'),
        'bootAt': datetime.datetime.fromtimestamp(boot, datetime.timezone.utc).isoformat() if boot else None,
        'bridges': sum(1 for l, j in jobs.items() if j['pid'] and BRIDGE_RX.search(l)),
        'agents': agents,
    }


def collect(only=None):
    codes = [c for c in MACHINES if not only or c in only]
    out = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(codes)) as ex:
        for code, (raw, err) in zip(codes, ex.map(sample, codes)):
            if raw is None:
                out.append({'code': code, 'label': MACHINES[code][1], 'reachable': False, 'error': err, 'agents': []})
            else:
                out.append(build_machine(code, raw))
    return out


def read_conf(path):
    conf = {}
    if path.exists():
        for line in path.read_text().splitlines():
            if '=' in line and not line.lstrip().startswith('#'):
                k, v = line.split('=', 1)
                conf[k.strip()] = v.strip().strip('"')
    url = conf.get('SYNERLINK_INVENTORY_URL', '').rstrip('/')
    key = conf.get('SYNERLINK_INVENTORY_KEY', '')
    if not url or len(key) < 32:
        log('Missing config in %s (URL and key of 32+ chars).' % path)
        return None
    return url, key


def post(url, key, body):
    req = urllib.request.Request(url + '/api/chat/auditoria/inventario/machines', method='POST',
                                 data=json.dumps(body).encode('utf-8'),
                                 headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, json.loads(r.read().decode('utf-8') or '{}')
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode('utf-8') or '{}')
        except Exception:
            return e.code, {}
    except (urllib.error.URLError, OSError, ValueError) as e:
        return 'no connection', {'error': str(getattr(e, 'reason', e))[:200]}


def main():
    args = sys.argv[1:]
    only = set(args[args.index('--only') + 1].split(',')) if '--only' in args else None
    machines = collect(only)
    body = {'collector': {'host': socket.gethostname(), 'version': VERSION},
            'sampledAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'machines': machines}
    if '--dry-run' in args:
        print(json.dumps(body, indent=1))
        return
    paths = [pathlib.Path(os.path.expanduser(args[i + 1])) for i, x in enumerate(args) if x == '--conf' and i + 1 < len(args)]
    targets = [t for t in (read_conf(p) for p in (paths or [DEFAULT_CONF])) if t]
    if not targets:
        sys.exit('No target configured.')
    failed = 0
    for url, key in targets:
        code, resp = post(url, key, body)
        if code != 200:
            failed += 1
            log('%s: rejected HTTP %s %s' % (url, code, resp.get('error', '')))
        else:
            log('%s: published %s machines (%s unreachable)' % (
                url, resp.get('saved'), sum(1 for m in machines if not m['reachable'])))
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
