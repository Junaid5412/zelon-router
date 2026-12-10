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
