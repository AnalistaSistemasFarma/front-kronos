"""python3 scripts/agent-usage/test_agent_usage_collector.py"""
import json
import os
import sqlite3
import sys
import tempfile
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import agent_usage_collector as c  # noqa: E402


def iso(at):
    return time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(at))


class CollectorTest(unittest.TestCase):
    def setUp(self):
        self.home = os.path.realpath(tempfile.mkdtemp())
        self.now = time.time()
        self.store = c.Store(os.path.join(self.home, 'state.sqlite'))

    def session(self, name, lines):
        folder = os.path.join(self.home, name)
        os.makedirs(os.path.dirname(folder), exist_ok=True)
        with open(folder, 'a') as fh:
            fh.write(lines)

    def user(self, uuid, text, **extra):
        return json.dumps(dict({'type': 'user', 'uuid': uuid, 'timestamp': iso(self.now - 60), 'entrypoint': 'cli',
                                'message': {'content': text}}, **extra), separators=(',', ':')) + '\n'

    def answer(self, ident, output, **extra):
        return json.dumps(dict({'type': 'assistant', 'uuid': ident + 'u', 'timestamp': iso(self.now - 50), 'message': {
            'id': ident, 'model': 'claude-opus-5-6', 'usage': {
                'input_tokens': 2, 'cache_read_input_tokens': 100, 'cache_creation_input_tokens': 30, 'output_tokens': output,
                'cache_creation': {'ephemeral_1h_input_tokens': 10}}}}, **extra), separators=(',', ':')) + '\n'

    def read(self):
        reader = c.UsageReader(self.store, self.now)
        reader.read_claude(self.home + '/cfg', 'horus', 'claude-code', 'abc', 'background')
        return reader

    def usage(self):
        return {r[0]: r[1:] for r in self.store.db.execute('''SELECT mode, SUM(input), SUM(cache_read), SUM(cache_write_5m),
            SUM(cache_write_1h), SUM(output), SUM(requests), SUM(turns) FROM usage GROUP BY mode''')}

    def test_incremental_dedupe_and_modes(self):
        path = 'cfg/projects/p/s.jsonl'
        self.session(path, self.user('1', '<channel source="synerlink-prod">x') + self.answer('m1', 5) + self.answer('m1', 9))
        self.session(path, self.user('2', '<task-notification>x') + self.answer('m2', 1))
        self.session('cfg/projects/p/s/subagents/agent-a.jsonl', self.answer('m3', 7))
        self.session(path, '{"type":"assistant","usage"')  # line still being written
        self.read()
        expected = {'interactive': (2, 100, 20, 10, 9, 1, 1), 'background': (2, 100, 20, 10, 1, 1, 1), 'subagent': (2, 100, 20, 10, 7, 1, 0)}
        self.assertEqual(self.usage(), expected)
        self.assertEqual(self.read().bytes_read, 0)
        self.session('cfg/projects/p/copy.jsonl', self.answer('m1', 9))  # a resumed session copies old messages
        self.read()
        self.assertEqual(self.usage(), expected)

    def test_project_turns_and_tool_results(self):
        self.assertEqual(c.turn_mode({'cwd': '/x/.puente-hilos/a', 'message': {'content': 'hi'}}, 'background'), 'bridge')
        self.assertIsNone(c.turn_mode({'message': {'content': [{'type': 'tool_result'}]}}, 'background'))
        self.assertEqual(c.turn_mode({'turnOrigin': 'scheduled', 'isMeta': True, 'message': {'content': 'x'}}, 'background'), 'background')

    def test_openclaw_reads_only_new_rows(self):
        path = os.path.join(self.home, 'oc.sqlite')
        db = sqlite3.connect(path)
        db.executescript('''CREATE TABLE session_windows(session_id TEXT, session_key TEXT);
            CREATE TABLE transcript_events(session_id TEXT, seq INT, event_json TEXT, created_at INT, event_zstd BLOB,
              event_utf8_bytes INT, message_role TEXT);
            INSERT INTO session_windows VALUES('s','agent:duo:synerlink-47');''')
        event = json.dumps({'message': {'model': 'claude-opus-5-6', 'responseId': 'r1', 'usage': {
            'input': 1, 'output': 2, 'cacheRead': 3, 'cacheWrite': 4}}})
        add = 'INSERT INTO transcript_events VALUES(?,?,?,?,NULL,NULL,?)'
        db.execute(add, ('s', 1, event, 1000 * (self.now - 90 * 86400), 'assistant'))  # older than the backfill
        db.execute(add, ('s', 2, None, 1000 * self.now, 'user'))
        db.execute(add, ('s', 3, event.replace('r1', 'r2'), 1000 * self.now, 'assistant'))
        db.commit()
        # A run without budget must not mark the history as read.
        c.UsageReader(self.store, self.now, max_bytes=0).read_openclaw(path, 'duo')
        self.assertEqual(self.usage(), {})
        for _ in range(2):
            c.UsageReader(self.store, self.now).read_openclaw(path, 'duo')
        self.assertEqual(self.usage(), {'interactive': (1, 3, 4, 0, 2, 1, 1)})

    def test_shared_gateway_is_split_in_equal_parts(self):
        for name in ('a', 'b'):
            os.makedirs(self.home + '/.openclaw/agents/%s/agent' % name)
            open(self.home + '/.openclaw/agents/%s/agent/openclaw-agent.sqlite' % name, 'w').close()
        jobs = {'ai.openclaw.gateway': 10, 'com.gss.puente-hilos.a-prod': 20}
        procs = type('P', (), {'info': {10: (1, 100, 0.0, 1), 11: (10, 300, 0.0, 1), 20: (1, 50, 0.0, 1)},
                               'tree': lambda self, pid: {10, 11} if pid == 10 else {pid}})()
        rows = {r['agent']: r for r in c.measure(c.Fleet('x', jobs, self.home), jobs, procs, self.store, self.now)}
        self.assertEqual((rows['a']['memBytes'], rows['a']['sharedMemBytes']), (50, 200))
        self.assertEqual((rows['b']['memBytes'], rows['b']['sharedMemBytes']), (0, 200))
        self.assertEqual((rows['gateway-x']['memBytes'], rows['gateway-x']['kind']), (400, 'shared'))

    def test_strands_helpers_belong_to_their_agent(self):
        for name in ('duo-strands', 'duo-strands-b'):
            os.makedirs(self.home + '/.%s/claude-config' % name)
        jobs = {'com.horus.duo-strands': 1, 'com.horus.duo-strands-b': 2, 'com.horus.duo-strands-voice': 3}
        fleet = c.Fleet('horus', jobs, self.home)
        self.assertEqual(set(fleet.agents), {('duostrands', 'strands'), ('duostrands2', 'strands')})
        self.assertEqual(fleet.companion_owner('com.horus.duo-strands-voice'), ('duostrands', 'strands'))
        self.assertIsNone(fleet.companion_owner('com.horus.other'))


if __name__ == '__main__':
    unittest.main()
