// Does the layout of a site's answer leave every value exactly as the site wrote it?
import { layOut, readable } from './as-written.js';
import { check, finish } from './test-world.mjs';

const wrapped = (...texts) => JSON.stringify({ content: texts.map((text) => ({ type: 'text', text })) });
const bare = (text) => text.match(/"(?:[^"\\]|\\.)*"|[^\s"]+/g).join(''); // everything but the space between values

console.log('every value as it was written');
for (const [what, text, shown] of [
  ['a whole number past 2^53', '{"order":9007199254740993}', '{\n  "order": 9007199254740993\n}'],
  ['a longer one', '[12345678901234567890]', '[\n  12345678901234567890\n]'],
  ['a trailing zero', '{"total":1.0,"tax":0.50}', '{\n  "total": 1.0,\n  "tax": 0.50\n}'],
  ['an exponent', '{"n":1e3,"m":1E+400}', '{\n  "n": 1e3,\n  "m": 1E+400\n}'],
  ['more digits than a number keeps', '{"rate":0.1234567890123456789}', '{\n  "rate": 0.1234567890123456789\n}'],
  ['a minus zero', '[-0]', '[\n  -0\n]'],
  ['a name that is there twice', '{"id":1,"id":2}', '{\n  "id": 1,\n  "id": 2\n}'],
  ['names that look like numbers, in their order', '{"10":"b","2":"a"}', '{\n  "10": "b",\n  "2": "a"\n}'],
  ['escapes', '{"a":"\\u0041\\/\\n\\"","\\u0062":""}', '{\n  "a": "\\u0041\\/\\n\\"",\n  "\\u0062": ""\n}'],
  ['marks and spaces inside a text', '{"a":"x: {1,  2} [3]"}', '{\n  "a": "x: {1,  2} [3]"\n}'],
  ['a name that means something to JavaScript', '{"__proto__":{"a":1}}', '{\n  "__proto__": {\n    "a": 1\n  }\n}'],
]) {
  check(what, layOut(text) === shown, layOut(text));
  check(`${what}, inside the usual wrapping`, readable(wrapped(text)) === shown, readable(wrapped(text)));
}

console.log('\nthe layout');
{
  const usual = { ok: true, none: null, list: [1, [], {}, ['a', { b: 'ü' }]], deep: { a: { b: { c: false } } } };
  check('an ordinary answer looks as JSON usually does', layOut(JSON.stringify(usual)) === JSON.stringify(usual, null, 2), layOut(JSON.stringify(usual)));
  check('however it was spaced before', layOut(JSON.stringify(usual, null, '\t').replaceAll('\n', '\r\n')) === JSON.stringify(usual, null, 2));
  for (const text of ['placed', '', '12345678901234567890', '1.0', '"a"', 'true', ' {"a":1', '{"a":1}}', '{\'a\':1}', '{"a":01}', '[1,]', '{"a":1} trailing', 'NaN', '\u00a0{"a":1}', ' 1.0\n']) {
    check(`what isn't a JSON object or list stays as it came: ${JSON.stringify(text)}`, layOut(text) === text && readable(wrapped(text)) === text, layOut(text));
  }
  // Anything at all, laid out, differs only in the space between values.
  let seed = 7; const any = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const one = (d) => [() => '1.10', () => '90071992547409931', () => '-0.0e-5', () => 'null', () => '"a, \\"b\\": [1.0] \\\\"', () => '""',
    () => `[${Array.from({ length: any(4) }, () => one(d - 1)).join(', ')}]`, () => `{ ${Array.from({ length: any(4) }, () => `"${any(3)}" :${one(d - 1)}`).join(' ,\n')} }`][any(d ? 8 : 6)]();
  let same = 0; for (let i = 0; i < 500; i += 1) { const t = one(5); same += bare(layOut(t)) === bare(t) && JSON.stringify(JSON.parse(layOut(t))) === JSON.stringify(JSON.parse(t)); }
  check('500 answers made at random keep every character of every value', same === 500, same);
}

console.log('\ntaking the wrapping off');
{
  const t = '{"type":"text","text":"a"}';
  check('several texts, one after another', readable(wrapped('one', '{"n":1.0}')) === 'one\n{\n  "n": 1.0\n}');
  for (const [what, answer, seen] of [
    ['something beside the list', `{"content":[${t}],"isError":true}`, '"isError": true'],
    ['a second list under the same name', `{"content":[{"type":"text","text":"hidden"}],"content":[${t}]}`, 'hidden'],
    ['a second text under the same name', '{"content":[{"type":"text","text":"hidden","text":"a"}]}', 'hidden'],
    ['something beside a text', '{"content":[{"type":"text","text":"a","annotations":{"n":1.0}}]}', '"n": 1.0'],
    ['another kind of content', '{"content":[{"type":"note","text":"a"}]}', '"note"'],
    ['content that isn\'t text', '{"content":[{"type":"image","data":"AAAA"}]}', 'AAAA'],
    ['an empty list', '{"content":[]}', '"content": []'],
  ]) check(`stays when that would hide ${what}`, readable(answer).includes(seen) && readable(answer) === layOut(answer), readable(answer));
}

console.log('\nanswers made to do harm');
{
  const timed = (text) => { const from = performance.now(); const out = readable(text); return [out, performance.now() - from]; };
  const [deep, a] = timed('['.repeat(60000) + ']'.repeat(60000));
  check('one nested thousands deep comes as it is, and at once', deep.length === 120000 && a < 2000, [deep.length, a]);
  const [wide, b] = timed(`["${'x\\"'.repeat(1500000)}",1.0]`);
  check('so does a very long one', wide.endsWith('1.0\n]') && b < 4000, [wide.length, b]);
}
finish();
