#!/usr/bin/env python3
"""
AGENT USAGE COLLECTOR - Monitor del sistema -> tab "Agentes".

One copy per fleet Mac (launchd, every 5 minutes, low priority). It measures how
much each AI agent consumes and pushes NUMBERS ONLY to
POST /api/system-metrics/agents/ingest with a key that is only valid for this Mac.

What it reads (bounded paths, never a walk over HOME, never a protected folder):
  - libproc (ctypes): parent, start time, CPU time and physical footprint of the
    processes of this user. `launchctl list` is the only subprocess.
  - Claude Code session logs: ~/.<bot>/claude-config/projects/*/*.jsonl (and the
    subagents next to them), ~/.puente-hilos/<agent>-<env>/claude-config and
    ~/.claude. Only `usage`, model, ids and timestamps are used. Only new bytes
    are read (offset per file).
  - openclaw transcripts: ~/.openclaw*/agents/<agent>/agent/openclaw-agent.sqlite
    in read-only mode, only rows added since the last run.
  - sha256[:12] of the Claude token of each bot (which agents share an account).
    The token never leaves the machine and is never logged.

Attribution of processes: every launchd job is the root of a process tree
(agent + MCP servers + engram). Bridges are added to their agent. Shared trees
(openclaw gateway, strands decider) are published as their own row and split in
equal parts between the agents they serve (`sharedMemBytes`, `sharedCpuPct`).

Offline: samples wait in a local SQLite file (7 days) and token counters are
absolute totals per hour, so a retry never counts twice.

USAGE:
    agent_usage_collector.py [--config FILE]            collect and push
    agent_usage_collector.py [--config FILE] --dry-run  collect into a temp store, print a summary
CONFIG (chmod 600, outside the repo): JSON with machine, url, key.
"""
import collections
import ctypes
import glob
import hashlib
import json
import os
import re
import resource
import sqlite3
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

VERSION = '1.0.1'
HOME = os.path.expanduser('~')
DEFAULT_CONFIG = os.path.join(HOME, '.agent-usage', 'config.json')
BACKFILL_DAYS = 8
MAX_BYTES_PER_RUN = 400 * 1024 * 1024
MAX_SECONDS = 100
MAX_ROWS_PER_POST = 1500
MAX_POSTS = 12
SAMPLE_BUFFER_DAYS = 7
SEEN_DAYS = 10
MAX_LINE = 64 * 1024 * 1024

# (machine, runtime, local name) -> SynerLink agent code. Same table as
# scripts/agent-inventory/machine_metrics.py.
CODE_OVERRIDES = {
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
    ('horus', 'strands', 'duo-strands'): 'duostrands',
    ('horus', 'strands', 'duo-strands-b'): 'duostrands2',
}
STRANDS_PROFILES = {'duo-strands', 'duo-strands-b'}
ENV_SUFFIX = re.compile(r'-(prod|production|pruebas|test|testing)$')
JOB_PREFIX = re.compile(r'^(?:zz\.flota\.)?com\.[a-z0-9]+\.')
BRIDGE_JOB = re.compile(r'(?:puente-hilos\.|synerlink-(?:bridge|talk)-)(.+)$')


def log(msg):
    print('%s %s' % (time.strftime('%Y-%m-%dT%H:%M:%S'), msg), flush=True)


# --------------------------------------------------------------------------- processes

class Processes:
    """Snapshot of the processes of this user through libproc (no subprocess)."""

    def __init__(self):
        lib = ctypes.CDLL('/usr/lib/libproc.dylib', use_errno=True)
        libc = ctypes.CDLL('/usr/lib/libSystem.dylib')
        tb = (ctypes.c_uint32 * 2)()
        libc.mach_timebase_info(ctypes.byref(tb))
        scale = tb[0] / float(tb[1] or 1)  # mach ticks -> nanoseconds
        n = lib.proc_listallpids(None, 0)
        pids = (ctypes.c_int * (n + 256))()
        n = lib.proc_listallpids(pids, ctypes.sizeof(pids))
        self.info = {}
        bsd = ctypes.create_string_buffer(256)
        usage = ctypes.create_string_buffer(512)
        uid = os.getuid()
        for pid in pids[:max(0, n)]:
            if pid <= 0 or lib.proc_pidinfo(pid, 3, ctypes.c_uint64(0), bsd, 136) < 136:
                continue
            ppid, puid = struct.unpack_from('<II', bsd.raw, 16)
            if puid != uid or lib.proc_pid_rusage(pid, 4, usage) != 0:
                continue
            user, system = struct.unpack_from('<QQ', usage.raw, 16)
            footprint, start = struct.unpack_from('<QQ', usage.raw, 72)
            self.info[pid] = (ppid, footprint, (user + system) * scale / 1e9, start)
        self.children = collections.defaultdict(list)
        for pid, row in self.info.items():
            self.children[row[0]].append(pid)

    def tree(self, root):
        pending, seen = [root], set()
        while pending:
            pid = pending.pop()
            if pid in seen or pid not in self.info:
                continue
            seen.add(pid)
            pending.extend(self.children.get(pid, ()))
        return seen


def launchd_jobs():
    out = subprocess.run(['/bin/launchctl', 'list'], capture_output=True, text=True, timeout=20,
                         stdin=subprocess.DEVNULL).stdout
    jobs = {}
    for line in out.splitlines()[1:]:
        parts = line.split('\t')
        if len(parts) == 3 and not parts[2].startswith(('com.apple.', 'application.')):
            jobs[parts[2]] = int(parts[0]) if parts[0].strip().isdigit() else None
    return jobs


# --------------------------------------------------------------------------- agents of this Mac

def token_hash(env_file):
    try:
        with open(env_file, errors='ignore') as fh:
            for line in fh:
                m = re.match(r'\s*(?:export\s+)?CLAUDE_CODE_OAUTH_TOKEN\s*=\s*["\']?([^"\'\s]+)', line)
                if m:
                    return hashlib.sha256(m.group(1).encode()).hexdigest()[:12]
    except OSError:
        pass
    return None


class Fleet:
    """Agents of this Mac: code, platform, account hash, launchd job and log sources."""

    def __init__(self, machine, jobs, home=HOME):
        self.machine = machine
        self.home = home
        self.agents = {}   # (code, platform) -> dict(job, account)
        self.sources = []  # (kind, path, code, platform, account, default mode)
        by_name = {JOB_PREFIX.sub('', label): label for label in jobs if JOB_PREFIX.match(label)}
        for config in sorted(glob.glob(home + '/.*/claude-config')):
            name = os.path.basename(os.path.dirname(config))[1:]
            if name not in by_name:
                continue  # retired or helper profile without a service
            platform = 'strands' if name in STRANDS_PROFILES else 'claude-code'
            code = CODE_OVERRIDES.get((machine, platform, name), name)
            account = token_hash('%s/.%s/.env' % (home, name))
            self.agents[(code, platform)] = {'job': by_name[name], 'account': account}
            mode = 'interactive' if platform == 'strands' else 'background'
            self.sources.append(('claude', config, code, platform, account, mode))
        self.gateway = [label for label in jobs if label.endswith('ai.openclaw.gateway')]
        self.gateway_agents = []
        for path in sorted(glob.glob(home + '/.openclaw/agents/*/agent/openclaw-agent.sqlite')
                           + glob.glob(home + '/.openclaw-lunaris/agents/main/agent/openclaw-agent.sqlite')):
            profile, name = path.split('/')[-5], path.split('/')[-3]
            if profile == '.openclaw-lunaris':
                code = 'lunaris'  # local profile without gateway: it runs per turn
            else:
                code = CODE_OVERRIDES.get((machine, 'openclaw', name), name)
                self.gateway_agents.append((code, 'openclaw'))
            self.agents[(code, 'openclaw')] = {'job': None, 'account': None}
            self.sources.append(('openclaw', path, code, 'openclaw', None, 'interactive'))
        for config in sorted(glob.glob(home + '/.puente-hilos/*/claude-config')):
            key = self.owner(ENV_SUFFIX.sub('', config.split('/')[-2]))
            if key:
                self.sources.append(('claude', config, key[0], key[1], self.agents[key]['account'], 'bridge'))
        # Consoles and scripts of this Mac that use Claude without being an agent.
        if os.path.isdir(home + '/.claude/projects'):
            self.sources.append(('claude', home + '/.claude', 'console-' + machine, 'other', None, 'background'))

    def companion_owner(self, label):
        """Strands agent of a helper job (voice, grants): its label is the one of the agent plus a suffix."""
        for key, agent in sorted(self.agents.items(), key=lambda item: -len(item[1]['job'] or '')):
            if key[1] == 'strands' and label.startswith(agent['job'] + '-'):
                return key
        return None

    def owner(self, name):
        """Agent that owns a bridge called `name` (a running Claude Code bot wins over openclaw)."""
        for platform in ('claude-code', 'openclaw', 'strands'):
            for code in (name, CODE_OVERRIDES.get((self.machine, platform, name))):
                if code and (code, platform) in self.agents:
                    return (code, platform)
        return None


def measure(fleet, jobs, procs, store, now):
    """One row per agent plus the shared rows. CPU is the average since the previous run."""
    previous, prev_at = store.load_cpu()
    wall = now - prev_at if prev_at else None
    current = {pid: (row[3], row[2]) for pid, row in procs.info.items()}

    def totals(pids):
        mem = sum(procs.info[p][1] for p in pids)
        if not wall or wall <= 0 or wall > 3600:
            return mem, None
        cpu = 0.0
        for p in pids:
            start, used = current[p]
            old = previous.get(p)
            cpu += max(0.0, used - (old[1] if old and old[0] == start else 0.0))
        return mem, round(100.0 * cpu / wall, 2)

    trees = {label: procs.tree(pid) for label, pid in jobs.items() if pid}
    owned = {key: set() for key in fleet.agents}
    shared = {'gateway': set(), 'decider': set(), 'services': set()}
    online = set()
    for label, pids in trees.items():
        if label in fleet.gateway:
            shared['gateway'] |= pids
            continue
        key = next((k for k, a in fleet.agents.items() if a['job'] == label), None)
        if key:
            online.add(key)
        else:
            bridge = BRIDGE_JOB.search(label)
            key = fleet.owner(ENV_SUFFIX.sub('', bridge.group(1))) if bridge else None
            if key is None and re.search(r'synerlink-bridge(-prod|-test)?$', label):
                key = fleet.owner('main')
            key = key or fleet.companion_owner(label)
        if key:
            owned[key] |= pids
        elif label.endswith('strands-decider'):
            shared['decider'] |= pids
        elif JOB_PREFIX.match(label):
            shared['services'] |= pids
    served = {'gateway': fleet.gateway_agents, 'decider': [k for k in fleet.agents if k[1] == 'strands']}
    split = collections.defaultdict(lambda: [0, 0.0])
    rows = []
    for name, pids in shared.items():
        if not pids:
            continue
        mem, cpu = totals(pids)
        members = served.get(name) or []
        for key in members:
            split[key][0] += mem // len(members)
            split[key][1] += (cpu or 0.0) / len(members)
        rows.append({'agent': '%s-%s' % (name, fleet.machine), 'platform': 'openclaw' if name == 'gateway' else
                     'strands' if name == 'decider' else 'other', 'kind': 'shared', 'online': True,
                     'memBytes': mem, 'cpuPct': cpu, 'sharedMemBytes': 0, 'sharedCpuPct': 0.0,
                     'processes': len(pids), 'account': None})
    for key, agent in fleet.agents.items():
        mem, cpu = totals(owned[key])
        up = key in online or (key in fleet.gateway_agents and bool(shared['gateway'])) or \
            (key[0] == 'lunaris' and bool(owned[key]))
        rows.append({'agent': key[0], 'platform': key[1], 'kind': 'agent', 'online': up, 'memBytes': mem,
                     'cpuPct': cpu, 'sharedMemBytes': split[key][0], 'sharedCpuPct': round(split[key][1], 2),
                     'processes': len(owned[key]), 'account': agent['account']})
    store.save_cpu(current, now)
    return rows


# --------------------------------------------------------------------------- local store

class Store:
    def __init__(self, path):
        self.db = sqlite3.connect(path, timeout=10)
        self.db.executescript('''
            PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
            CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, inode INT, offset INT, mode TEXT, touched INT);
            CREATE TABLE IF NOT EXISTS seen(id INTEGER PRIMARY KEY, hour INT, output INT);
            CREATE TABLE IF NOT EXISTS usage(hour INT, agent TEXT, platform TEXT, mode TEXT, model TEXT, account TEXT,
              input INT DEFAULT 0, cache_read INT DEFAULT 0, cache_write_5m INT DEFAULT 0, cache_write_1h INT DEFAULT 0,
              output INT DEFAULT 0, requests INT DEFAULT 0, turns INT DEFAULT 0, dirty INT DEFAULT 1,
              PRIMARY KEY(hour, agent, platform, mode, model, account));
            CREATE TABLE IF NOT EXISTS samples(at INT, row TEXT);
            CREATE TABLE IF NOT EXISTS cpu(pid INTEGER PRIMARY KEY, start INT, used REAL);
            CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
        ''')

    def meta(self, key, value=None):
        if value is None:
            row = self.db.execute('SELECT v FROM meta WHERE k=?', (key,)).fetchone()
            return row[0] if row else None
        self.db.execute('INSERT OR REPLACE INTO meta VALUES(?,?)', (key, str(value)))

    def load_cpu(self):
        rows = {p: (s, u) for p, s, u in self.db.execute('SELECT pid, start, used FROM cpu')}
        return rows, float(self.meta('cpu_at') or 0)

    def save_cpu(self, current, now):
        self.db.execute('DELETE FROM cpu')
        self.db.executemany('INSERT INTO cpu VALUES(?,?,?)', ((p, s & 0x7fffffffffffffff, u) for p, (s, u) in current.items()))
        self.meta('cpu_at', now)

    def add_usage(self, key, values):
        self.db.execute('''INSERT INTO usage(hour,agent,platform,mode,model,account,input,cache_read,cache_write_5m,
            cache_write_1h,output,requests,turns,dirty) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)
            ON CONFLICT(hour,agent,platform,mode,model,account) DO UPDATE SET input=input+excluded.input,
            cache_read=cache_read+excluded.cache_read, cache_write_5m=cache_write_5m+excluded.cache_write_5m,
            cache_write_1h=cache_write_1h+excluded.cache_write_1h, output=output+excluded.output,
            requests=requests+excluded.requests, turns=turns+excluded.turns, dirty=1''', key + tuple(values))

    def count_once(self, ident, hour, output):
        """(is new, extra output tokens): the same message can appear in several lines and files."""
        key = int.from_bytes(hashlib.blake2b(ident.encode(), digest_size=8).digest(), 'big', signed=True)
        row = self.db.execute('SELECT output FROM seen WHERE id=?', (key,)).fetchone()
        if row is None:
            self.db.execute('INSERT INTO seen VALUES(?,?,?)', (key, hour, output))
            return True, output
        extra = max(0, output - row[0])
        if extra:
            self.db.execute('UPDATE seen SET output=? WHERE id=?', (output, key))
        return False, extra

    def prune(self, now):
        self.db.execute('DELETE FROM seen WHERE hour < ?', (int(now) - SEEN_DAYS * 86400,))
        self.db.execute('DELETE FROM usage WHERE dirty=0 AND hour < ?', (int(now) - SEEN_DAYS * 86400,))
        self.db.execute('DELETE FROM samples WHERE at < ?', (int(now) - SAMPLE_BUFFER_DAYS * 86400,))


# --------------------------------------------------------------------------- token usage

def parse_epoch(value):
    """ISO timestamp (UTC, 'Z') -> epoch seconds."""
    try:
        return int(time.mktime(time.strptime(value[:19], '%Y-%m-%dT%H:%M:%S')) - time.timezone)
    except (TypeError, ValueError):
        return None


def number(value):
    return int(value) if isinstance(value, (int, float)) and value > 0 else 0


def turn_mode(record, default):
    """Mode started by a user record, or None when the record does not start a turn."""
    content = (record.get('message') or {}).get('content')
    if isinstance(content, list):
        if any(isinstance(b, dict) and b.get('type') == 'tool_result' for b in content):
            return None
        content = next((b.get('text') for b in content if isinstance(b, dict) and b.get('type') == 'text'), '')
    text = content if isinstance(content, str) else ''
    origin = record.get('turnOrigin')
    if default == 'bridge' or '/.puente-hilos/' in (record.get('cwd') or ''):
        return 'bridge'
    if text.startswith('<channel source='):
        return 'interactive'
    if text.startswith('<task-notification') or origin in ('task_notification', 'scheduled'):
        return 'background'
    if record.get('isMeta') or text.startswith('<local-command'):
        return None
    if origin == 'sdk' or record.get('promptSource') == 'sdk':
        return default
    return default if default == 'interactive' else 'interactive' if record.get('entrypoint') == 'cli' else default


def load_zstd():
    """libzstd from Homebrew when present: openclaw stores its long events compressed."""
    for path in ('/opt/homebrew/lib/libzstd.1.dylib', '/usr/local/lib/libzstd.1.dylib'):
        try:
            lib = ctypes.CDLL(path)
            lib.ZSTD_decompress.restype = ctypes.c_size_t
            lib.ZSTD_decompress.argtypes = [ctypes.c_char_p, ctypes.c_size_t, ctypes.c_char_p, ctypes.c_size_t]
            lib.ZSTD_isError.argtypes = [ctypes.c_size_t]
            return lib
        except (OSError, AttributeError):
            continue
    return None


def unzstd(lib, blob, size):
    if not lib or not blob or not size or size > MAX_LINE:
        return None
    out = ctypes.create_string_buffer(size)
    n = lib.ZSTD_decompress(out, size, blob, len(blob))
    return None if lib.ZSTD_isError(n) else out.raw[:n].decode('utf-8', 'replace')


class UsageReader:
    def __init__(self, store, now, max_bytes=MAX_BYTES_PER_RUN):
        self.store, self.now, self.budget = store, now, max_bytes
        self.cutoff = now - BACKFILL_DAYS * 86400
        self.deadline = time.monotonic() + MAX_SECONDS
        self.bytes_read = 0
        self.backlog = 0
        self.skipped = 0
        self.zstd = load_zstd()

    def exhausted(self):
        return self.budget <= 0 or time.monotonic() > self.deadline

    def read_claude(self, config, code, platform, account, default):
        base = config + '/projects/*/'
        for sub, pattern in ((False, '*.jsonl'), (True, '*/subagents/*.jsonl'), (True, '*/subagents/*/*/*.jsonl')):
            for path in glob.iglob(base + pattern):
                try:
                    st = os.stat(path)
                except OSError:
                    continue
                if st.st_mtime < self.cutoff:
                    continue
                row = self.store.db.execute('SELECT inode, offset, mode FROM files WHERE path=?', (path,)).fetchone()
                offset, mode = (row[1], row[2]) if row and row[0] == st.st_ino and row[1] <= st.st_size else (0, None)
                if offset == st.st_size:
                    continue
                if self.exhausted():
                    self.backlog += st.st_size - offset
                    continue
                offset, mode = self.read_file(path, offset, mode or ('subagent' if sub else default), sub, code,
                                              platform, account or '', default)
                self.store.db.execute('INSERT OR REPLACE INTO files VALUES(?,?,?,?,?)',
                                      (path, st.st_ino, offset, mode, int(self.now)))
                self.backlog += max(0, st.st_size - offset)
                self.store.db.commit()

    def read_file(self, path, offset, mode, sub, code, platform, account, default):
        with open(path, 'rb') as fh:
            fh.seek(offset)
            while not self.exhausted():
                line = fh.readline(MAX_LINE)
                if not line or not line.endswith(b'\n'):
                    if len(line) >= MAX_LINE:
                        offset += len(line)
                        continue
                    break  # end of file or a line still being written
                offset += len(line)
                self.budget -= len(line)
                self.bytes_read += len(line)
                assistant = b'"usage"' in line and b'"type":"assistant"' in line
                if not assistant and (sub or b'"type":"user"' not in line):
                    continue
                try:
                    record = json.loads(line)
                except ValueError:
                    self.skipped += 1
                    continue
                at = parse_epoch(record.get('timestamp'))
                if record.get('type') == 'user' and not sub:
                    started = turn_mode(record, default)
                    if started:
                        mode = started
                        if at and at >= self.cutoff and self.store.count_once('u:' + str(record.get('uuid')), at, 0)[0]:
                            self.store.add_usage((at - at % 3600, code, platform, mode, '', account), (0, 0, 0, 0, 0, 0, 1))
                    continue
                message = record.get('message') if record.get('type') == 'assistant' else None
                usage = message.get('usage') if isinstance(message, dict) else None
                model = message.get('model') if isinstance(message, dict) else None
                if not isinstance(usage, dict) or not at or at < self.cutoff or not model or model.startswith('<'):
                    continue
                created = usage.get('cache_creation') or {}
                one_hour = number(created.get('ephemeral_1h_input_tokens'))
                self.add(str(message.get('id') or record.get('uuid')), at, (code, platform, mode, model, account),
                         number(usage.get('input_tokens')), number(usage.get('cache_read_input_tokens')),
                         max(0, number(usage.get('cache_creation_input_tokens')) - one_hour), one_hour,
                         number(usage.get('output_tokens')))
        return offset, mode

    def add(self, ident, at, key, fresh, read, write_5m, write_1h, output):
        code, platform, mode, model, account = key
        new, extra = self.store.count_once('m:' + ident, at, output)
        if new or extra:
            self.store.add_usage((at - at % 3600, code, platform, mode, model[:80], account),
                                 (fresh, read, write_5m, write_1h, extra, 1, 0) if new else (0, 0, 0, 0, extra, 0, 0))

    def read_openclaw(self, path, code):
        db = sqlite3.connect('file:%s?mode=ro' % path, uri=True, timeout=3)
        try:
            top = db.execute('SELECT MAX(rowid) FROM transcript_events').fetchone()[0] or 0
            row = self.store.db.execute('SELECT offset FROM files WHERE path=?', (path,)).fetchone()
            first = row is None
            last = row[0] if row and row[0] <= top else 0
            modes = {}
            query = '''SELECT rowid, session_id, created_at,
                CASE WHEN message_role='assistant' THEN event_json END, message_role,
                CASE WHEN message_role='assistant' THEN event_zstd END, event_utf8_bytes
                FROM transcript_events WHERE rowid > ? AND rowid <= ? ORDER BY rowid '''
            # First run: newest first, stop at the backfill limit. Later runs: only new rows, in order.
            for rowid, session, created, event, role, packed, size in db.execute(query + ('DESC' if first else 'ASC'), (last, top)):
                if first and created < self.cutoff * 1000:
                    break
                if self.exhausted():
                    # The first run goes backwards, so it has no resume point: the next run starts again
                    # and count_once() skips what is already counted.
                    top = None if first else last
                    break
                last = rowid
                if role not in ('assistant', 'user'):
                    continue
                if session not in modes:
                    found = db.execute('SELECT session_key FROM session_windows WHERE session_id=?', (session,)).fetchone()
                    modes[session] = openclaw_mode(found[0] if found else '')
                at = int(created / 1000)
                if role == 'user':
                    if self.store.count_once('u:%s:%s' % (path, rowid), at, 0)[0]:
                        self.store.add_usage((at - at % 3600, code, 'openclaw', modes[session], '', ''), (0, 0, 0, 0, 0, 0, 1))
                    continue
                event = event or unzstd(self.zstd, packed, size)
                if not event:
                    self.skipped += 1  # compressed event and no libzstd on this Mac
                    continue
                self.budget -= len(event)
                self.bytes_read += len(event)
                message = json.loads(event).get('message') or {}
                usage = message.get('usage')
                if not isinstance(usage, dict) or not message.get('model'):
                    continue
                write, one_hour = number(usage.get('cacheWrite')), number(usage.get('cacheWrite1h'))
                ident = message.get('responseId') or '%s:%s' % (path, rowid)
                if not any(number(usage.get(k)) for k in ('input', 'output', 'cacheRead', 'cacheWrite')):
                    continue
                self.add(ident, at, (code, 'openclaw', modes[session], message['model'], ''), number(usage.get('input')),
                         number(usage.get('cacheRead')), max(0, write - one_hour), min(write, one_hour),
                         number(usage.get('output')))
            if top is not None:
                self.store.db.execute('INSERT OR REPLACE INTO files VALUES(?,?,?,?,?)', (path, 0, top, None, int(self.now)))
            self.store.db.commit()
        finally:
            db.close()


def openclaw_mode(session_key):
    name = session_key.split(':', 2)[-1]
    if name.startswith('subagent'):
        return 'subagent'
    if name.startswith(('proyecto-', 'proy-')):
        return 'bridge'
    if name.startswith(('cron', 'heartbeat', 'prueba', 'probe', 'verif', 'diag', 'duo-verif', 'recovered')):
        return 'background'
    return 'interactive'


# --------------------------------------------------------------------------- push

USAGE_FIELDS = ('hour', 'agent', 'platform', 'mode', 'model', 'account', 'input', 'cacheRead', 'cacheWrite5m',
                'cacheWrite1h', 'output', 'requests', 'turns')


def push(store, config, stats):
    sent = 0
    for _ in range(MAX_POSTS):
        samples = store.db.execute('SELECT rowid, at, row FROM samples ORDER BY rowid LIMIT ?', (MAX_ROWS_PER_POST,)).fetchall()
        usage = store.db.execute('''SELECT rowid, hour, agent, platform, mode, model, account, input, cache_read,
            cache_write_5m, cache_write_1h, output, requests, turns FROM usage WHERE dirty=1 ORDER BY hour DESC LIMIT ?''',
                                 (MAX_ROWS_PER_POST,)).fetchall()
        if not samples and not usage:
            break
        body = {'machine': config['machine'], 'version': VERSION, 'collector': stats,
                'samples': [dict(json.loads(r), at=at) for _, at, r in samples],
                'usage': [dict(zip(USAGE_FIELDS, r[1:])) for r in usage]}
        request = urllib.request.Request(config['url'].rstrip('/') + '/api/system-metrics/agents/ingest', method='POST',
                                         data=json.dumps(body, separators=(',', ':')).encode(),
                                         headers={'Content-Type': 'application/json',
                                                  'Authorization': 'Bearer ' + config['key']})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                response.read()
        except urllib.error.HTTPError as e:
            return sent, 'HTTP %s' % e.code
        except (urllib.error.URLError, OSError) as e:
            return sent, 'offline: %s' % str(getattr(e, 'reason', e))[:120]
        store.db.executemany('DELETE FROM samples WHERE rowid=?', [(r[0],) for r in samples])
        store.db.executemany('UPDATE usage SET dirty=0 WHERE rowid=?', [(r[0],) for r in usage])
        store.db.commit()
        sent += len(samples) + len(usage)
    return sent, None


def collect(store, machine, now, home=HOME):
    jobs = launchd_jobs()
    fleet = Fleet(machine, jobs, home)
    rows = measure(fleet, jobs, Processes(), store, now)
    minute = int(now) - int(now) % 60
    store.db.executemany('INSERT INTO samples VALUES(?,?)', [(minute, json.dumps(r)) for r in rows])
    store.db.commit()
    reader = UsageReader(store, now)
    for kind, path, code, platform, account, mode in fleet.sources:
        try:
            if kind == 'claude':
                reader.read_claude(path, code, platform, account, mode)
            else:
                reader.read_openclaw(path, code)
        except (OSError, sqlite3.Error, ValueError) as e:
            log('source %s/%s failed: %s' % (platform, code, type(e).__name__))
    store.prune(now)
    store.db.commit()
    return rows, reader


def main():
    args = sys.argv[1:]
    path = args[args.index('--config') + 1] if '--config' in args else DEFAULT_CONFIG
    with open(path) as fh:
        config = json.load(fh)
    os.nice(5)
    dry = '--dry-run' in args
    folder = tempfile.mkdtemp(prefix='agent-usage-') if dry else os.path.dirname(os.path.abspath(path))
    store = Store(os.path.join(folder, 'state.sqlite'))
    os.chmod(os.path.join(folder, 'state.sqlite'), 0o600)
    began, now = time.monotonic(), time.time()
    rows, reader = collect(store, config['machine'], now)
    used = resource.getrusage(resource.RUSAGE_SELF)
    child = resource.getrusage(resource.RUSAGE_CHILDREN)
    stats = {'cpuMs': int(1000 * (used.ru_utime + used.ru_stime + child.ru_utime + child.ru_stime)),
             'wallMs': int(1000 * (time.monotonic() - began)), 'maxRssBytes': used.ru_maxrss,
             'bytesRead': reader.bytes_read, 'backlogBytes': reader.backlog, 'skipped': reader.skipped}
    if dry:
        print(json.dumps({'stats': stats, 'samples': rows}, indent=1))
        for r in store.db.execute('''SELECT agent, platform, mode, SUM(input), SUM(cache_read), SUM(cache_write_5m+cache_write_1h),
                SUM(output), SUM(requests), SUM(turns) FROM usage GROUP BY 1,2,3 ORDER BY 7 DESC'''):
            print(r)
        return
    sent, error = push(store, config, stats)
    log('v%s agents=%d sent=%d cpu=%dms wall=%dms rss=%dMB read=%dKB backlog=%dMB%s' % (
        VERSION, sum(1 for r in rows if r['kind'] == 'agent'), sent, stats['cpuMs'], stats['wallMs'],
        stats['maxRssBytes'] >> 20, stats['bytesRead'] >> 10, stats['backlogBytes'] >> 20, ' ERROR ' + error if error else ''))
    sys.exit(1 if error else 0)


if __name__ == '__main__':
    main()
