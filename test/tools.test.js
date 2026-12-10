import assert from 'node:assert/strict';
import test from 'node:test';
import { ToolCallStream, canonicalReply, normalizeToolSpecs, parseToolCalls, renderAssistantTurn, toolInstructions } from '../lib/tools.js';
import { prepareAnthropicRequest, prepareOpenAiRequest } from '../lib/agent.js';

const known = new Set(['read_file', 'run']);

test('parses tool_call blocks and drops text the model invents after them', () => {
  const raw = 'Reading it.\n<tool_call>\n{"name":"read_file","arguments":{"path":"a.txt"}}\n</tool_call>\n[Tool result: read_file]\nmade up';
  const out = parseToolCalls(raw, known);
  assert.equal(out.text, 'Reading it.');
  assert.deepEqual(out.calls.map((c) => [c.name, c.arguments]), [['read_file', { path: 'a.txt' }]]);
});

test('accepts invoke/parameter style and repairs sloppy JSON', () => {
  const a = parseToolCalls('<invoke name="run"><parameter name="cmd">npm test</parameter><parameter name="n">2</parameter></invoke>', known);
  assert.deepEqual(a.calls[0].arguments, { cmd: 'npm test', n: 2 });
  const b = parseToolCalls('<tool_call>```json\n{"name":"run","arguments":{"cmd":"ls",},}\n```</tool_call>', known);
  assert.equal(b.calls[0].name, 'run');
});

test('unknown tools are left as plain text', () => {
  const out = parseToolCalls('<tool_call>{"name":"hack","arguments":{}}</tool_call>', known);
  assert.equal(out.calls.length, 0);
});

test('streaming never leaks tool syntax, even when a tag is split across chunks', () => {
  const stream = new ToolCallStream(known);
  let shown = '';
  for (const piece of ['Sure. <to', 'ol_call>\n{"name":"run","argu', 'ments":{"cmd":"ls"}}\n</tool_call>']) shown += stream.push(piece);
  const end = stream.end();
  shown += end.text;
  assert.equal(shown.trim(), 'Sure.');
  assert.equal(end.calls[0].name, 'run');
});

test('history renders back to the same canonical text (so chat reuse matches)', () => {
  const raw = 'Ok.\n<tool_call>{"name": "read_file", "arguments": {"path": "a"}}</tool_call>';
  const parsed = parseToolCalls(raw, known);
  assert.equal(canonicalReply(raw, known), renderAssistantTurn(parsed.text, parsed.calls));
});

test('OpenAI and Anthropic requests become the same tool transcript', () => {
  const openai = prepareOpenAiRequest(
    { tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } }] },
    [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: 'Ok.', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'hello' },
    ],
  );
  const anthropic = prepareAnthropicRequest({
    tools: [{ name: 'read_file', input_schema: { type: 'object' } }],
    messages: [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: [{ type: 'text', text: 'Ok.' }, { type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'a' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'hello' }] },
    ],
  });
  const tail = (prepared) => prepared.messages.filter((m) => m.role !== 'system').map((m) => m.content);
  assert.deepEqual(tail(openai), tail(anthropic));
  assert.match(tail(openai)[2], /^\[Tool result: read_file\]\nhello$/);
});

test('tool instructions include every tool; DeepSeek gets a compact version', () => {
  const specs = normalizeToolSpecs([{ name: 'read_file', description: 'x'.repeat(2000), input_schema: { type: 'object', properties: { path: { type: 'string', description: 'y'.repeat(500) } } } }]);
  const full = toolInstructions(specs);
  const compact = toolInstructions(specs, { mode: 'auto' }, { compact: true });
  assert.match(full, /### read_file/);
  assert.ok(compact.length < full.length / 2);
  assert.equal(toolInstructions(specs, { mode: 'none' }), '');
});

test('parses DeepSeek DSML tool calls and maps shell to the client tool', () => {
  const raw = 'Creating it.\n<｜DSML｜function_calls>\n<｜DSML｜invoke name="shell">\n<｜DSML｜parameter name="command" string="true">mkdir "C:\\x"</｜DSML｜parameter>\n<｜DSML｜parameter name="timeout" string="false">30</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜function_calls>';
  const out = parseToolCalls(raw, new Set(['Bash', 'Read']));
  assert.equal(out.text, 'Creating it.');
  assert.equal(out.calls.length, 1);
  assert.equal(out.calls[0].name, 'Bash');
  assert.deepEqual(out.calls[0].arguments, { command: 'mkdir "C:\\x"', timeout: 30 });
});

test('parses DeepSeek native tool tokens and never streams them', () => {
  const raw = 'Sure<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>Read\n```json\n{"file_path":"a.js"}\n```<｜tool▁call▁end｜><｜tool▁calls▁end｜>';
  const stream = new ToolCallStream(new Set(['Read']));
  let text = '';
  for (let i = 0; i < raw.length; i += 2) text += stream.push(raw.slice(i, i + 2));
  const end = stream.end();
  text += end.text;
  assert.equal(text, 'Sure');
  assert.equal(end.calls[0].name, 'Read');
  assert.deepEqual(end.calls[0].arguments, { file_path: 'a.js' });
});

test('infers the tool when DeepSeek drops <invoke name>, and parses loose JSON values', () => {
  const k = new Set(['edit_file', 'read_file']);
  k.specs = [
    { name: 'edit_file', schema: { type: 'object', properties: { path: { type: 'string' }, edits: { type: 'array' } }, required: ['path', 'edits'] } },
    { name: 'read_file', schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  ];
  const raw = 'Now the tabs.\n<｜DSML｜function_calls>\n<｜DSML｜parameter name="path" string="true">index.html</｜DSML｜parameter>\n<｜DSML｜parameter name="edits" string="false">[{"newText": ".a{x:1}\n.b{y:2}", "oldText": "/* @@CSS */"}]</｜DSML｜parameter>\n</｜DSML｜function_calls>';
  const out = parseToolCalls(raw, k);
  assert.equal(out.calls[0].name, 'edit_file');
  assert.equal(out.calls[0].arguments.path, 'index.html');
  assert.deepEqual(out.calls[0].arguments.edits, [{ newText: '.a{x:1}\n.b{y:2}', oldText: '/* @@CSS */' }]);
});

test('unreadable tool markup is flagged broken and never returned as raw markup', () => {
  const k = new Set(['read_file']);
  k.specs = [{ name: 'read_file', schema: { type: 'object', properties: { path: { type: 'string' } } } }];
  const raw = 'Doing it.\n<｜DSML｜function_calls>\n<｜DSML｜parameter name="zzz" string="true">1</｜DSML｜parameter>';
  const out = parseToolCalls(raw, k);
  assert.equal(out.broken, true);
  assert.equal(out.head, 'Doing it.');
  assert.ok(!/DSML|parameter/.test(out.text));
  const stream = new ToolCallStream(k);
  let text = '';
  for (let i = 0; i < raw.length; i += 4) text += stream.push(raw.slice(i, i + 4));
  const end = stream.end();
  assert.equal(end.broken, true);
  assert.ok(!/DSML|parameter/.test(text + end.text));
});
