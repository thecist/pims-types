import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPlan, checkResolutionTransition } from '../contracts/v2/resolutions/check.js';

const apply = { id: 'complete', kind: 'Apply', label: 'Use both', effectiveEdits: [3] };
const part = { id: 'one', kind: 'Partial', label: 'Add one', reason: 'Only one fits',
  effectiveEdits: [1], unresolvedIndices: [1] };
const back = { id: 'back', kind: 'Return', label: 'Revise both', reason: 'No room' };
const plan = { selectedId: 'one', resolutions: [back, part, apply] };

test('REVIEW-08/09 mixed offers, multiple splits, deliberate null and stable selection', () => {
  for (const resolutions of [plan.resolutions, [...plan.resolutions].reverse(),
      [part, { ...part, id: 'two', effectiveEdits: [2], unresolvedIndices: [0] }]]) {
    assert.equal(checkPlan({ ...plan, resolutions }, 2)?.id, 'one');
  }
  assert.equal(checkPlan({ resolutions: [back], selectedId: null, reason: 'Choose' }, 2), null);
  assert.equal(checkPlan({ resolutions: [back], selectedId: 'back' }, 2)?.kind, 'Return');
  assert.equal(checkPlan({ resolutions: [{ ...apply, effectiveEdits: [] }], selectedId: 'complete' }, 2)?.kind, 'Apply');
});

test('REVIEW-08/09 TYPE-04 reject missing, ambiguous, recursive, malformed or mutable results', () => {
  for (const value of [null, {}, {kind:'NeedsReview'}, {kind:'Apply',effectiveEdits:[]},
    { resolutions: [back] }, { ...plan, extra: true }, { ...plan, selectedId: null },
    { ...plan, selectedId: null, reason: ' ' }, { ...plan, selectedId: 'missing' },
    { ...plan, resolutions: [] }, { ...plan, resolutions: [part, part] },
    ...[{...back, effectiveEdits: []}, {...back, reason: ''}, {...apply, returnProposal: {}},
      {...apply, label: ' '}, {...back, id:' '}, {...back, id:'x'.repeat(161)}, {...back, choices:[apply]},
      {...back, kind:'NeedsReview'}, {...part, id:'sub', effectiveEdits:null},
      ...[[],[0,1],[1,0],[2],[-1],[1,1],[0.2]].map(unresolvedIndices => ({...part,id:'sub',unresolvedIndices}))
    ].map(bad => ({ ...plan, resolutions: [part, bad] }))]) {
    assert.throws(() => checkPlan(value, 2), JSON.stringify(value));
  }
});

test('REVIEW-08 HISTORY-02 all options replay against the head and retain the original indices', () => {
  const type = {apply:(x:number,d:number)=>x+d,validate:(n:unknown)=>typeof n==='number' && n<=6};
  const req={base:1,committedEdits:[2],proposedEdits:[1,2] as const,settings:{}};
  const result=checkResolutionTransition(type,req,3,plan);
  assert.deepEqual(result.options.map(o=>[o.id,o.value,o.remaining]),[
    ['back',3,[1,2]], ['one',4,[2]], ['complete',6,[]]
  ]);
  assert.throws(()=>checkResolutionTransition(type,req,2,plan));
  assert.throws(()=>checkResolutionTransition(type,req,3,{...plan,resolutions:[part,{...apply,effectiveEdits:[4]}]}));
});

test('REVIEW-12 zero effective edits still need a proper ordered remainder and an explicit reason',()=>{
  const held={...part,effectiveEdits:[],reason:'The first edit is settled. No space for the second.'};
  const offers={...plan,resolutions:[back,held]};
  const req={base:1,committedEdits:[1],proposedEdits:[1,2] as const,settings:{}};
  const type={apply:(x:number,d:number)=>x+d,validate:(n:unknown)=>typeof n==='number' && n<=4};
  const result=checkResolutionTransition(type,req,2,offers);
  assert.equal(result.selected?.kind,'Partial');
  assert.deepEqual(result.options,[{id:'back',value:2,remaining:[1,2]},{id:'one',value:2,remaining:[2]}]);
  for(const bad of [{reason:' '},{effectiveEdits:undefined},{effectiveEdits:null},
    ...[[],[0,1],[1,0],[1,1],[2],[-1]].map(unresolvedIndices=>({unresolvedIndices}))]) {
    assert.throws(()=>checkPlan({...offers,resolutions:[{...held,...bad}]},2));
  }
  assert.throws(()=>checkPlan({...offers,resolutions:[{...held,unresolvedIndices:[0]}]},1));
});
