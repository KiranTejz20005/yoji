import { describe, expect, it } from 'vitest';
import { fieldsInMarkup, toolCallsInText, toolCallsOnly, withoutToolCalls } from './toolCallText';
import { LEAKED_FETCH } from './toolCallText.fixture';

// The reply yoji Agent saved on Nov 30 when Claude Sonnet 5.5 on the house route (text only) wrote its own tool-call
// markup instead of a JSON step: four getTask calls, none of them run, shown as the answer.
export const LEAKED = '<invoke name="getTask">\n<parameter name="task">YJ-108</parameter>\n</invoke>\n<invoke name="getTask">\n<parameter name="task">YJ-107</parameter>\n</invoke>\n<invoke name="getTask">\n<parameter name="task">YJ-105</parameter>\n</invoke>\n\n\n\n<invoke name="getTask">\n<parameter name="task">YJ-113</parameter>\n</invoke>';
const FENCE = '\x60\x60\x60';

describe('toolCallsInText', () => {
  it('reads Anthropic invoke tags as calls, in order, with each parameter', () => {
    expect(toolCallsInText(LEAKED)).toEqual(['YJ-108', 'YJ-107', 'YJ-105', 'YJ-113'].map((task) => ({ name: 'getTask', args: { task } })));
  });

  it('reads the function_calls wrapper, a namespace prefix, and JSON values, keeping dates and names as text', () => {
    const text = 'On it.\n<function_calls>\n<fn:invoke name="updateTask"><fn:parameter name="task">YJ-4</fn:parameter><fn:parameter name="priority">2</fn:parameter><fn:parameter name="due">2026-12-03</fn:parameter><fn:parameter name="labels">["design"]</fn:parameter><fn:parameter name="done">false</fn:parameter></fn:invoke>\n</function_calls>';
    expect(toolCallsInText(text)).toEqual([{ name: 'updateTask', args: { task: 'YJ-4', priority: 2, due: '2026-12-03', labels: ['design'], done: false } }]);
  });

  it('takes a call’s arguments from one args parameter holding them as JSON', () => {
    expect(toolCallsInText('<invoke name="findTasks">\n<parameter name="args">{"project":"Firecrawl","state":"all","limit":20}</parameter>\n</invoke>\n<invoke name="listLabels">\n<parameter name="args">{}</parameter>\n</invoke>')).toEqual([{ name: 'findTasks', args: { project: 'Firecrawl', state: 'all', limit: 20 } }, { name: 'listLabels', args: { args: {} } }]);
  });

  it('reads tool_call tags with arguments as an object or a JSON string, and tool/args spellings', () => {
    const text = '<tool_call>{"name": "web_search", "arguments": "{\\"query\\": \\"pdf parsing\\"}"}</tool_call>\n<tool_call>{"tool": "findTasks", "args": {"text": "launch"}}</tool_call>\n<tool_call>not json</tool_call>';
    expect(toolCallsInText(text)).toEqual([{ name: 'web_search', args: { query: 'pdf parsing' } }, { name: 'findTasks', args: { text: 'launch' } }]);
  });

  it('keeps the bare text of an invoke with no parameter tags as its body, and reads a JSON object there as the arguments', () => {
    expect(toolCallsInText('<invoke name="web_search">query>rogue honor costs</invoke>')).toEqual([{ name: 'web_search', args: {}, body: 'query>rogue honor costs' }]);
    expect(toolCallsInText('<invoke name="getTask">{"task": "YJ-1"}</invoke>')).toEqual([{ name: 'getTask', args: { task: 'YJ-1' } }]);
    expect(toolCallsInText('<invoke name="listLabels"></invoke>')).toEqual([{ name: 'listLabels', args: {} }]);
  });

  it('ignores markup inside code and text with no markup', () => {
    expect(toolCallsInText(FENCE + 'xml\n<invoke name="getTask"><parameter name="task">YJ-1</parameter></invoke>\n' + FENCE)).toEqual([]);
    expect(toolCallsInText('Use \x60<invoke name="x">\x60 tags.')).toEqual([]);
    expect(toolCallsInText('{"reply": "Done."}')).toEqual([]);
  });
});

describe('fieldsInMarkup', () => {
  it('reads the fields of an answer a model wrapped in an invoke with no tool name', () => {
    const text = '<invoke>\n<parameter name="calls">[{"tool":"listProjects","args":{}},{"tool":"findTasks","args":{"text":"visual","state":"all","limit":10}}]</parameter>\n<parameter name="note">Checking projects and past visuals</parameter>\n</invoke>';
    expect(fieldsInMarkup(text)).toEqual({ calls: [{ tool: 'listProjects', args: {} }, { tool: 'findTasks', args: { text: 'visual', state: 'all', limit: 10 } }], note: 'Checking projects and past visuals' });
    expect(fieldsInMarkup('<parameter name="calls">[{"tool":"listProjects","args":{}}]</parameter>\n<parameter name="note">Checking</parameter>\n</invoke>')).toEqual({ calls: [{ tool: 'listProjects', args: {} }], note: 'Checking' });
    expect(fieldsInMarkup('<invoke name="getTask"><parameter name="task">YJ-1</parameter></invoke>')).toBeNull();
    expect(fieldsInMarkup('no markup')).toBeNull();
  });
});

describe('withoutToolCalls', () => {
  it('drops an invoke with no name and a run of stray closing tags, keeping what follows', () => {
    expect(withoutToolCalls('<invoke>\n</invoke>\nHere is the plan.')).toBe('Here is the plan.');
    expect(withoutToolCalls('<invoke name="getItem">\n<parameter name="item">i:8k6x3p</parameter>\n</invoke>\n</invoke>\n</invoke>\n</invoke>\nDone.')).toBe('Done.');
  });

  it('drops every call, so a reply that was only markup is empty', () => {
    expect(withoutToolCalls(LEAKED)).toBe('');
  });

  it('keeps the words around the calls, and drops wrappers, stray tags and a call cut off mid-way', () => {
    expect(withoutToolCalls('Let me check those.\n\n<function_calls>\n<invoke name="getTask"><parameter name="task">YJ-1</parameter></invoke>\n</function_calls>\n\nBack soon.')).toBe('Let me check those.\n\nBack soon.');
    expect(withoutToolCalls('Checking. <tool_call>{"name": "a", "arguments": {}}</tool_call> Done.')).toBe('Checking.  Done.');
    expect(withoutToolCalls('Reading it now.\n<invoke name="getTask">\n<parameter name="task">YJ-1')).toBe('Reading it now.');
    expect(withoutToolCalls('Odd </invoke> tag and <parameter name="x">1</parameter> left.')).toBe('Odd  tag and  left.');
  });

  it('drops a tag the reply stopped partway through, at its very end (a chat once saved "</" as its reply)', () => {
    expect(withoutToolCalls('<invoke name="web_search">query>rogue honor costs</invoke>\n</')).toBe('');
    expect(withoutToolCalls('Here it is.\n\n</')).toBe('Here it is.');
    expect(withoutToolCalls('Here it is.\n</inv')).toBe('Here it is.');
    expect(withoutToolCalls('Here it is.\n<')).toBe('Here it is.');
    expect(withoutToolCalls('Here it is.\n<parameter name="q')).toBe('Here it is.');
    expect(withoutToolCalls('Here it is.\n<parameter name="query">rank 14')).toBe('Here it is.');
  });

  it('takes out the extra tags it is given, whole or cut off, and leaves other tags', () => {
    const tags = ['web_search', 'web_fetch'];
    expect(withoutToolCalls('<web_search>rogue honor</web_search>\nAnswer.', tags)).toBe('Answer.');
    expect(withoutToolCalls('Answer.\n<web_fetch>https://example.com', tags)).toBe('Answer.');
    expect(withoutToolCalls('Answer.\n</web_search>', tags)).toBe('Answer.');
    expect(withoutToolCalls('Moved to <b>Friday</b>.', tags)).toBe('Moved to <b>Friday</b>.');
    expect(withoutToolCalls('<web_search>x</web_search> stays without the names.')).toBe('<web_search>x</web_search> stays without the names.');
  });

  it('keeps a cut-off tag inside code, and text that only looks like one', () => {
    const open = 'Close it like this:\n\n' + FENCE + 'html\n</';
    expect(withoutToolCalls(open)).toBe(open);
    expect(withoutToolCalls('Use \x60</\x60')).toBe('Use \x60</\x60');
    expect(withoutToolCalls('I <3 it, and 2 < 3')).toBe('I <3 it, and 2 < 3');
    expect(withoutToolCalls('Wrap it in <b>bold</b>')).toBe('Wrap it in <b>bold</b>');
  });

  it('leaves code and ordinary text exactly as they were', () => {
    const code = 'Claude writes calls like this:\n\n' + FENCE + 'xml\n<invoke name="getTask">\n<parameter name="task">YJ-1</parameter>\n</invoke>\n' + FENCE + '\n\nand \x60<tool_call>\x60 for Qwen.';
    expect(withoutToolCalls(code)).toBe(code);
    const plain = 'Moved **YJ-4** to <b>Friday</b>.\n\n\n- one';
    expect(withoutToolCalls(plain)).toBe(plain);
  });
});

const NS = 'ant' + 'ml:';

describe('tool calls in a namespace, and JSON tool calls', () => {
  const WEB = ['web_search', 'web_fetch'];

  it('takes out the Dec 2 reply whole, with or without the web tool names, and calls it only markup', () => {
    expect(withoutToolCalls(LEAKED_FETCH, WEB)).toBe('');
    expect(withoutToolCalls(LEAKED_FETCH)).toBe('');
    expect(toolCallsOnly(LEAKED_FETCH, WEB)).toBe(true);
    expect(toolCallsOnly(LEAKED_FETCH)).toBe(true);
  });

  it('takes out any tag in Anthropic’s namespace, whole, left open or a stray closer, keeping the words around it', () => {
    expect(withoutToolCalls('Checking.\n<' + NS + 'getTask>YJ-1</' + NS + 'getTask>\nDone.')).toBe('Checking.\n\nDone.');
    expect(withoutToolCalls('Here it is.\n</' + NS + 'web_search>')).toBe('Here it is.');
    expect(withoutToolCalls('Reading it.\n<' + NS + 'web_fetch url="https://a.example">')).toBe('Reading it.');
    expect(withoutToolCalls('<' + NS + 'function_calls>\n<' + NS + 'invoke name="web_search">\n<' + NS + 'parameter name="query">av gear</' + NS + 'parameter>\n</' + NS + 'invoke>\n</' + NS + 'function_calls>')).toBe('');
  });

  it('takes out a named tool tag with any namespace or attributes when the caller names the tool', () => {
    expect(withoutToolCalls('<fn:web_fetch>https://a.example</fn:web_fetch>\nAnswer.', WEB)).toBe('Answer.');
    expect(withoutToolCalls('Answer.\n<web_search query="av">', WEB)).toBe('Answer.');
    expect(withoutToolCalls('<web_fetch>https://a.example\n', WEB)).toBe('');
  });

  it('reads JSON tool calls in the shapes providers send, alone in their paragraph, and takes them out', () => {
    const shapes = [
      '{"name": "web_fetch", "arguments": {"url": "https://a.example"}}',
      '{"name": "web_fetch", "parameters": {"url": "https://a.example"}}',
      '{"type": "function", "function": {"name": "web_fetch", "arguments": "{\\"url\\": \\"https://a.example\\"}"}}',
      '{"tool_calls": [{"id": "c1", "type": "function", "function": {"name": "web_fetch", "arguments": "{\\"url\\": \\"https://a.example\\"}"}}]}',
      '{"type": "tool_use", "id": "tu1", "name": "web_fetch", "input": {"url": "https://a.example"}}',
      '{"functionCall": {"name": "web_fetch", "args": {"url": "https://a.example"}}}',
      '{"tool": "web_fetch", "args": {"url": "https://a.example"}}',
      '[{"name": "web_fetch", "arguments": {"url": "https://a.example"}}]',
    ];
    for (const s of shapes) {
      expect(toolCallsInText(s)).toEqual([{ name: 'web_fetch', args: { url: 'https://a.example' } }]);
      expect(withoutToolCalls('Let me read that.\n\n' + s)).toBe('Let me read that.');
      expect(toolCallsOnly(s)).toBe(true);
    }
    expect(toolCallsInText('[{"name": "web_search", "arguments": {"query": "av"}}, {"name": "web_fetch", "arguments": {"url": "https://a.example"}}]').map((c) => c.name)).toEqual(['web_search', 'web_fetch']);
  });

  it('calls a reply mostly markup when under a quarter of it is left, and not when the answer is the bulk', () => {
    expect(toolCallsOnly('Let me look.\n' + LEAKED_FETCH)).toBe(true);
    expect(toolCallsOnly('Horde buy Alterac Valley gear from the quartermasters in Alterac Mountains, at /way 62.6 59.1, and in Orgrimmar.\n</' + NS + 'web_fetch>')).toBe(false);
    expect(toolCallsOnly('A plain answer.')).toBe(false);
    expect(toolCallsOnly('')).toBe(false);
  });
});

describe('false positives: real answers keep their code, HTML, XML and JSON', () => {
  const WEB = ['web_search', 'web_fetch'];

  it('keeps every kind of call inside a code block or inline code', () => {
    const block = 'Claude calls tools like this:\n\n' + FENCE + 'xml\n<' + NS + 'web_fetch>https://a.example</' + NS + 'web_fetch>\n' + FENCE + '\n\nand JSON tools like this:\n\n' + FENCE + 'json\n{"name": "web_fetch", "arguments": {"url": "https://a.example"}}\n' + FENCE + '\n\nOr inline: \x60<web_search>q</web_search>\x60.';
    expect(withoutToolCalls(block, WEB)).toBe(block);
    expect(toolCallsInText(block)).toEqual([]);
    expect(toolCallsOnly(block, WEB)).toBe(false);
  });

  it('keeps quoted HTML and XML in prose, other namespaces included', () => {
    const html = 'Wrap it in <div class="card"><b>bold</b></div>, and in SVG write <svg:rect width="4"/>; XSLT uses <xsl:value-of select="name"/> and <xs:element name="id">.';
    expect(withoutToolCalls(html, WEB)).toBe(html);
    expect(toolCallsOnly(html, WEB)).toBe(false);
  });

  it('keeps JSON that is data, or a call inside a sentence', () => {
    const data = 'Your profile:\n\n{"name": "Ada", "age": 36}\n\nand a list: [{"name": "a", "role": "admin"}]';
    expect(withoutToolCalls(data)).toBe(data);
    expect(toolCallsInText(data)).toEqual([]);
    const sentence = 'Send {"name": "web_fetch", "arguments": {}} as the body.';
    expect(withoutToolCalls(sentence)).toBe(sentence);
  });

  it('keeps a tag that only shares a tool’s name prefix', () => {
    expect(withoutToolCalls('<web_fetcher>ok</web_fetcher>', WEB)).toBe('<web_fetcher>ok</web_fetcher>');
  });
});
