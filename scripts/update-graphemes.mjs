// Offline regeneration from the Unicode 17.0.0 UCD. See the resolution draft guide.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const directory=process.argv[2];
if (!directory) throw Error('Supply the directory containing the four UCD files and LICENSE.txt.');
function read(name,digest) {
  const bytes=readFileSync(join(directory,name));
  if (digest) assert.equal(createHash('sha256').update(bytes).digest('hex'),digest,name);
  return bytes.toString('utf8').replaceAll('\r','').trimEnd();
}
const license=read('LICENSE.txt');
assert.ok(license.startsWith('UNICODE LICENSE V3') && !license.includes('*/'));
const grapheme=read('GraphemeBreakProperty.txt','d6b51d1d2ae5c33b451b7ed994b48f1f4dc62b2272a5831e7fd418514a6bae89');
const indic=read('DerivedCoreProperties.txt','24c7fed1195c482faaefd5c1e7eb821c5ee1fb6de07ecdbaa64b56a99da22c08');
const emoji=read('emoji-data.txt','2cb2bb9455cda83e8481541ecf5b6dfda66a3bb89efa3fa7c5297eccf607b72b');
const tests=read('GraphemeBreakTest.txt','e2d134d2c52919bace503ebb6a551c1855fe1a1faec18478c78fff254a1793ec');

const data=new Uint8Array(0x110000);
const classes=['Other','CR','LF','Control','L','V','T','LV','LVT','Extend','ZWJ','SpacingMark','Prepend','Regional_Indicator'];
const indicClass={Consonant:32, Extend:64, Linker:96};
function fill(source,getMask) {
  for(const line of source.split('\n')){
    const [range,property,sub]=line.split('#')[0].trim().split(/\s*;\s*/);
    if (!range) continue;
    const mask=getMask(property,sub);
    assert.ok(Number.isInteger(mask) && mask>=0, line);
    const [a,b=a]=range.split('..').map(n=>parseInt(n,16));
    if(mask) for(let i=a;i<=b;i++) data[i]|=mask;
  }
}
fill(grapheme,p=>classes.indexOf(p));
fill(indic,(p,s)=>p==='InCB'?indicClass[s]:0);
fill(emoji,p=>p==='Extended_Pictographic'?16:0);
for (let c=0x1f1e6;c<=0x1f1ff;c++) assert.equal(data[c],classes.indexOf('Regional_Indicator'));
// Calculate Hangul LV/LVT directly instead of storing 798 alternating ranges.
for(let c=0xac00;c<=0xd7a3;c++){
  assert.equal(data[c],classes.indexOf((c-0xac00)%28?'LVT':'LV'));
  data[c]=0;
}
const ranges=[];
for(let i=0;i<data.length;i++){
  if (i===0 || data[i]!==data[i-1]) ranges.push(i*128+data[i]);
}
const header='// Generated from Unicode 17.0.0 by scripts/update-graphemes.mjs.\n/*\n'+license+'\n*/\n';
const members=[...classes.map((name,i)=>name+' = '+i),'Extended_Pictographic = 16',
  ...Object.entries(indicClass).map(([name,value])=>'InCB_'+name+' = '+value)];
// Keep the notice attached to a runtime export when tsc inlines the enum.
const body="export const unicodeVersion='17.0.0';\n\n"+
  'export const enum Property {\n  '+members.join(',\n  ')+'\n}\n'+
  '// Each change point packs its inclusive start in the upper bits and its flags in the low seven.\n'+
  'export const ranges: readonly number[] = [\n'+ranges.reduce((s,n,i)=>s+(i%12?' ':'  ')+n+','+((i%12===11)?'\n':''),'').trimEnd()+'\n];\n';
writeFileSync('experiments/resolutions/unicode-grapheme-data.ts',header+body);
const vectors=[];
for(const line of tests.split('\n')){
  const part=line.split('#')[0].trim();
  if(!part) continue;
  const chars=[], stops=[];
  for(const token of part.split(/\s+/)){
    if(token==='÷') stops.push(chars.length);
    else if(token!=='×') chars.push(parseInt(token,16));
  }
  vectors.push(JSON.stringify([chars,stops]));
}
assert.equal(vectors.length,766);
writeFileSync('test/grapheme-vectors.ts',header+'export const vectors: [number[],number[]][] = [\n  '+vectors.join(',\n  ')+'\n];\n');
console.log(ranges.length+' change points and '+vectors.length+' conformance cases');
