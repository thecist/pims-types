import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../scripts/reference.mjs';

test('INPUT-08/10 portable reference includes named examples, diagnostics and exact source downloads',()=>{
  const html=readFileSync('dist/PIMS-input-standards.html','utf8');
  assert.doesNotMatch(html,/<script|<iframe|<link| src=|useGraphemeClusters|undefined/);
  const links=[...html.matchAll(/download="([^"]+)" href="data:application\/json;base64,([^"]+)"/g)];
  assert.equal(links.length,4);
  let total=JSON.parse(readFileSync('test/configured-inputs.json')).length;
  for (const [,name,data] of links) {
    const original=readFileSync('standards/'+name);
    assert.deepEqual(Buffer.from(data,'base64'),original);
    const parsed=JSON.parse(original);
    total+=Array.isArray(parsed)?parsed.length:parsed.operations.flatMap(o=>o.cases).length;
  }
  assert.equal(html.match(/class="case"/g).length,total);
  assert.equal(html.match(/<code>Before  /g).length,total);
  const sections=[...html.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(sections).size,sections.length);
  for (const [,id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(sections.includes(id),id);
  for(const phrase of ['Invalid shape','Range or field rule','Delete one joined emoji','A👩‍💻B',
    'An insertion makes the text shorter','String says','This edit would leave 1 character. This field requires at least 2.',
    'TagSet says','Tag names cannot be blank.','Duration says','This field allows at most 2 milliseconds.',
    'x-pims-length','Maximum 100 characters','unicode-grapheme-17.0.0','valueLength','proposedLength',
    'When a reply arrives late','Maximum 4 tags','**tea**','**coffee**','one settings object','One emoji fits','Three become one','Renderer author','Data type author','Operation spec author','PIMS host']) assert.ok(html.includes(phrase));
  for(const [,example] of html.matchAll(/<pre>([^<]+)<\/pre>/g)) JSON.parse(example);
});
