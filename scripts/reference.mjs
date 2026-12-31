// Static, offline reference. Captions, diagnostics and layout are not protocol data.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import Ajv from 'ajv/dist/2020.js';
const read = name => readFileSync('standards/'+name,'utf8');
const source = ns => JSON.parse(read(ns+'.json'));
const escape = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const json = (value,indent=0) => escape(JSON.stringify(value,null,indent)
  .replaceAll('"\u200d"','"\\u200d"').replaceAll('"\u0301"','"\\u0301"'));
const download = (name,title) => `<a class="get" download="${name}.json" href="data:application/json;base64,${Buffer.from(read(name+'.json')).toString('base64')}">${title} ↓</a>`;
const validator=new Ajv({strict:true});
const shapes=new Map();
const material = {
  insert:[
    ['Add a word','Gap 4 is between the space and “tea”.'],
    ['Insert after a joined emoji','The gap after the emoji is 2.'],
    ['Use the final gap','This records a specific gap even though the result looks like an append.'],
    ['Start with empty text','The only available gap is 0.'],
    ['Past the last gap','Three characters have four gaps, numbered 0 through 3.'],
    ['Negative position','A gap must be a nonnegative integer.']
  ],
  delete:[
    ['Delete one joined emoji','Woman, the zero-width joiner U+200D and laptop form one extended grapheme cluster. Select just that cluster or press Backspace once after it.'],
    ['Remove a letter and its accent','The combining mark belongs to the preceding e. Both code points leave together.'],
    ['Delete a single emoji','The emoji occupies one visible position.'],
    ['Delete the last character','The resulting string is empty and still present.'],
    ['Backwards range','The end must come after the start.'],
    ['A fraction of a character','The schema requires whole positions.'],
    ['Count visible characters','The last gap is 3. An end of 4 is outside this value.']
  ],
  replace:[
    ['Replace a word','The range covers “tea” and leaves the space in place.'],
    ['Replace a joined emoji','The whole emoji is one character.'],
    ['Keep replacement intent','The value looks the same. The submitted replacement still matters.'],
    ['Empty selection','Use insert when there is no text to replace.'],
    ['Missing replacement','The text property is required. Use an empty string for an empty replacement.']
  ],
  append:[
    ['Finish a sentence','Append targets the end without supplying a position.'],
    ['Add an accent','A combining mark joins the preceding letter without normalizing the stored text.'],
    ['Unexpected argument','Append does not take a position.']
  ],
  prepend:[
    ['Add a prefix','Prepend targets the start of the text.'],
    ['A number instead of text','The text property must be a string.']
  ],
  set:[
    ['Set a quarter hour','900,000 milliseconds replaces the previous value.'],
    ['Set zero','A duration can be zero.'],
    ['Negative target','The target must be at least zero.'],
    ['Half a millisecond','The operand must be a whole number.']
  ],
  adjust:[
    ['Add a quarter hour','The current 30 minutes becomes 45 minutes.'],
    ['Subtract down to zero','A signed adjustment may reach zero.'],
    ['Subtract too much','The operand is valid but the result would be negative.'],
    ['Fractional adjustment','The schema requires an integer.'],
    ['Overflow','The result would exceed the largest safe integer.']
  ],
  change:[
    ['Remove, then add','Removing x from an empty set does nothing. Adding it next leaves one member.'],
    ['Preserve neutral intent','The membership is unchanged. Keep both edits. A concurrent removal by someone else must still stand.'],
    ['Preserve repeated edits','The three additions retain their order. The resulting set contains each member once.'],
    ['Empty lists','Neither list changes membership.'],
    ['Numeric name','Every tag in add must be a string.'],
    ['Missing list value','The remove property must be an array, even when it is empty.']
  ],
  sequences:[
    ['Recount after a join','The inserted joiner and laptop complete a single emoji. The next input removes that whole cluster.'],
    ['Count on the new draft','After the insertion, B has moved to position 2.'],
    ['Reject the entire batch','After appending, the last gap is 3. The second input fails, so neither edit is submitted.']
  ],
  configured:[
    ['Text · One emoji fits','Woman, U+200D and laptop form one visible character. That uses the single available place.'],
    ['Text · An insertion makes the text shorter','U+200D joins 👩 and 💻 into 👩‍💻. The result has one character, below the minimum of two.'],
    ['Text · Three become one','Deleting X brings two regional indicators together. They would form the single flag 🇳🇬.'],
    ['Text · Add an accent at the limit','U+0301 attaches to the preceding e. The text still contains one character.'],
    ['Text · One character too many','The exclamation mark would occupy its own position after the emoji.'],
    ['Tags · Empty name','The shape accepts an empty string. This TagSet requires a nonempty name.'],
    ['Text · Keep at least one','Removing the only letter would leave fewer than one visible character.'],
    ['Text · Replace in one step','The replacement never leaves an empty intermediate value.'],
    ['Text · Full field','An extra character would exceed the configured limit of three visible characters.'],
    ['Text · Single line','This field disallows the line break.'],
    ['Text · No more space','Prepending would exceed the configured length.'],
    ['Tags · Make room first','Removing x frees the one available slot before y is added.'],
    ['Tags · Blank name','This TagSet rejects a whitespace-only name. Other types can set their own policy.'],
    ['Tags · Allowed list','This field only accepts names on its configured list.'],
    ['Tags · Full set','A second distinct member would exceed the field limit.'],
    ['Duration · Set above limit','The target exceeds this field’s two-millisecond limit.'],
    ['Duration · Adjust above limit','The resulting duration exceeds two milliseconds.'],
    ['Tags · Padded name','This structured TagSet input rejects outer whitespace. The reusable schema accepts the string.']
  ]
};

function examples(key,cases,id) {
  if (material[key].length!==cases.length) throw Error('Review the '+key+' example captions.');
  return cases.map((c,i)=>{
    const [title,reason]=material[key][i];
    const before=c.before, rejected=c.reject || c.expected?.accepted===false;
    const valid=c.inputs ? c.inputs.every(x=>shapes.get('pims.text.'+x.kind+'@1')(x)) : shapes.get(c.operation??id)(c.input);
    if (!valid && !rejected) throw Error('Invalid successful example.');
    const label=!rejected?'Accepted':valid?'Range or field rule':'Invalid shape';
    const fields=[
      ...(c.settings && Object.keys(c.settings).length?[['Settings',c.settings]]:[]),
      [c.inputs?'Inputs':'Input',c.inputs??c.input],
      ['Matches schema',valid],
      ...(c.message?[[({tags:'TagSet',duration:'Duration',text:'String'})[c.operation.split('.')[1]]+' says',c.message]]:[]),
      [rejected?'Unchanged':'After',rejected?before:c.expected?.value??c.after]
    ];
    return `<details class="case" ${i===0?'open':''}><summary><span>${escape(title)}</span><b class="${rejected?'reject':'accept'}">${label}</b><code>Before  ${json(before)}</code></summary>
      <div class="body"><dl>${fields.map(([k,v])=>`<dt>${k}</dt><dd><code>${json(v)}</code></dd>`).join('')}</dl><p>${escape(reason)}</p></div></details>`;
  }).join('');
}

let nav='', body='';
for (const [ns,title,info] of [
  ['text','Text',`<p>Count visible characters from zero in the text just before each edit. A range includes its start and excludes its end. Unicode 17.0 extended grapheme clusters define those characters.</p>
  <div class="unit" aria-label="Three visible characters"><div>A<span>0</span></div><div>👩‍💻<span>1</span></div><div>B<span>2</span></div></div>
  <div class="flow"><code>A👩‍💻B</code><strong>delete [1, 2)</strong><span>→</span><code>AB</code></div>
  <p>The woman, joiner and laptop form one character. The selection stops just before B. Backspace immediately after the emoji removes the same selection.</p>`],
  ['duration','Duration','<p>Use whole milliseconds. A signed adjustment can be negative. A duration must remain a nonnegative safe integer.</p>'],
  ['tags','Tags',`<p>Remove in list order, then add in list order. A name may occur on both sides. Keep repeated operations and use several inputs when order matters.</p>
   <div class="flow"><code>[]</code><strong>remove x, add x</strong><span>→</span><code>["x"]</code></div>
   <p>To add first and remove last, send two inputs. Starting from an empty set, the result is empty.</p>
   <pre>${json([{kind:'TagsChanged',add:['x'],remove:[]},{kind:'TagsChanged',add:[],remove:['x']}],2)}</pre>`]
]) {
  const def=source(ns);
  nav+=`<a class="group" href="#${ns}">${title}</a>`;
  body+=`<section id="${ns}"><header><div class="over">${def.standards[0]}</div><h2>${title}</h2>${info}${download(ns,'Download '+title+' source')}</header>`;
  for (const op of def.operations) {
    const token=op.id.split('.')[2].split('@')[0], anchor=ns+'-'+token;
    const fields=op.inputSchema.properties;
    const kind=fields.kind.const;
    const args=Object.keys(fields).filter(k=>k!=='kind').join(', ');
    nav+=`<a href="#${anchor}">${token}</a>`;
    shapes.set(op.id,validator.compile(op.inputSchema));
    const summary=op.behavior.split('. ')[0].replace(/\.$/,'')+'.';
    body+=`<article id="${anchor}"><div class="over">${op.id}</div>
      <h3>${token}<span> &nbsp;{ ${args} }</span></h3><p>${escape(ns==='tags'?'The operation accepts string names. Each type defines its blank-name and whitespace policy.':summary)}</p>
      ${examples(token,op.cases,op.id)}
      <details><summary>Input schema · ${kind}</summary><pre>${json(op.inputSchema,2)}</pre></details></article>`;
  }
  body+='</section>';
}
const sequences=source('text-sequences');
const configured=JSON.parse(readFileSync('test/configured-inputs.json','utf8'));
const html=`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PIMS · Input standards</title><style>${read('reference.css')}</style></head>
<body><div class="layout"><nav aria-label="Contents"><div class="logo">PIMS</div>
<a class="group" href="#top">Overview</a><a class="group" href="#shared">Shared operations</a>${nav}<a class="group" href="#sequences">Sequences</a>
<a class="group" href="#length">Length &amp; counters</a><a class="group" href="#fields">Configured fields</a><a class="group" href="#responsibility">Responsibilities</a><a class="group" href="#offline">Offline use</a></nav>
<main id="top"><div class="over">REFERENCE &nbsp; / &nbsp; LOCAL DRAFT</div><h1>Input standards</h1>
<p class="lead">Choose an operation or a complete group. Send named inputs through <code>interpret</code>. Each input sees the draft left by the previous one.</p>
<pre>{ "standards": ["pims.text.edit@1"] }</pre>
<p>Need only replacement? Declare <code>pims.text.replace@1</code>. Property order is immaterial. A renderer can present the operation however it likes.</p>
<aside><strong>String, TagSet, Duration and Markdown source</strong><p>These are unsigned sources for review. The current signed 3.0.0 releases retain their original behavior. Each example shows interpretation before review or concurrent changes.</p></aside>
<section id="shared"><header><h2>One edit, two types</h2>
<p>A renderer already knows <code>pims.text.replace@1</code>. String and a new Markdown source type both support the same signed definition. The renderer can edit either field without knowing the new type’s name.</p>
<div class="flow"><code>**tea**</code><strong>replace [2, 5)</strong><span>→</span><code>**coffee**</code></div>
<pre>${json({kind:'replace',start:2,end:5,text:'coffee'},2)}</pre>
<p>The first two asterisks take positions 0 and 1. Only the three letters change. The source keeps both pairs of asterisks.</p>
<p>Match the field pin to the installed release, then look for the independently reviewed operation ID, kind and signed digest. A match enables that operation on an existing value. The host checks permission and records the input and resulting edits. A missing match leaves that action unavailable.</p>
</header></section>
${body}<section id="sequences"><header><h2>Text sequences</h2>
<p>A failed step leaves the starting value unchanged. The host records no partial batch at this stage.</p>${download('text-sequences','Download sequence tests')}</header>
${examples('sequences',sequences)}</section>
<section id="length"><header><div class="over">OPTIONAL VALUE SCHEMA</div><h2>Length &amp; counters</h2>
<p>Give a minimum, a maximum or both. Bounds include their endpoints. A unit tells readers what the numbers mean. A measurement tells software how to count.</p>
<pre>${json({'x-pims-length':{maximum:100,unit:'characters',measurement:'unicode-grapheme-17.0.0'}},2)}</pre>
<dl><dt>Bound only</dt><dd>Maximum 100</dd>
<dt>With a unit</dt><dd>Maximum 100 characters</dd>
<dt>Known rule</dt><dd>3 / 100 characters for <code>${json('A👩‍💻B')}</code></dd></dl>
<p>The type enforces its limit. Unknown measurements leave editing available. Keep the positions defined by the operation.</p>
<h3>Markdown counts the source</h3>
<div class="flow"><code>**tea**</code><strong>7 source characters</strong><span>→</span><code>**coffee**</code><strong>10</strong></div>
<p>A limit of 8 rejects the change. The four asterisks count. A different type could count formatted text and use the same operations.</p>
<h3>When a reply arrives late</h3>
<p>The type can supply <code>measureLength(value, settings)</code>. A normal cell read can include <code>valueLength</code> for its saved value. A submission can include <code>proposedLength</code> for the proposed value. Review can change what gets saved.</p>
<pre>${json({version:2,state:{present:true,value:'**coffee**'},valueLength:10},2)}</pre>
<p>In this response fragment the count is 10. If you already typed <code>**coffee!**</code>, keep 11 on screen. When the measurement is unfamiliar, keep the limit until the type measures this draft.</p>
<details><summary>Another unit · tags</summary><pre>${json({'x-pims-length':{maximum:4,unit:'tags'}},2)}</pre>
<p>Show “Maximum 4 tags” before a count is available. When a read reports two tags for the displayed value, show “2 / 4 tags”.</p></details>
</header></section>
<section id="fields"><header><h2>Configured fields</h2>
<p>Types choose defaults and validation. The configured JSON Schema describes the field’s values. A valid input can still produce a value the field rejects.</p>
<p>String uses the same visible characters for positions and length limits. After each edit it recounts the complete result. An insertion can make text shorter when it joins two characters.</p>
<div class="flow"><code>👩💻</code><strong>insert U+200D at 1</strong><span>→</span><code>👩‍💻</code></div>
<p>The examples below are separate type tests. A full conformance run uses one settings object for every operation. The default here is <code>{}</code>.</p>
</header>${examples('configured',configured)}</section>
<section id="responsibility"><header><h2>Who handles a problem?</h2></header>
<table><thead><tr><th>What went wrong</th><th>Responsible party</th></tr></thead><tbody>
<tr><td>Incorrect operation sent</td><td>Renderer author</td></tr>
<tr><td>Correct operation interpreted incorrectly</td><td>Data type author</td></tr>
<tr><td>Ambiguous expected behavior</td><td>Operation spec author</td></tr>
<tr><td>Incorrectly preserved history or permissions</td><td>PIMS host</td></tr></tbody></table>
<p>String, TagSet and Duration explain field rejections. The host carries the message to the renderer, which displays it alongside the draft. Access errors and unexpected runtime failures have separate host messages.</p>
<p>Compare the intended selection with the submitted input, then replay that input with the same version, starting value and field settings. In <code>aaa</code>, removing the first or last letter gives the same visible result. Keeping the original selection can prevent a future merge from targeting the wrong letter.</p></section>
<section id="offline"><header><h2>Offline use</h2></header>
<p>Each signed type can carry a verified copy of its chosen definitions. The host advertises exact operations at <code>GET /v1/types</code>. Recover a bundle through <code>POST /v1/types/standards</code> or <code>pims standards:export</code> with the installed type and pin.</p>
<p>Keep a copy of the signed type and its approved pin. A mirror can provide identical bytes. Editing needs no connection to a standards website.</p><a href="#top">Back to overview ↑</a></section>
</main></div></body></html>`;
mkdirSync('dist',{recursive:true});
writeFileSync('dist/PIMS-input-standards.html',html);
