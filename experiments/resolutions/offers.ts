import type { MergeResult, Resolution } from '../../contracts/v2/resolutions/contract.js';

export function apply<E>(effectiveEdits: readonly E[], label = 'Apply the proposed changes'): Resolution<E> {
  return {kind:'Apply', id:'apply', label, effectiveEdits};
}

export function partial<E>(id:string, label:string, edits:readonly E[], held:number[], reason:string): Resolution<E> {
  if (!held.length) throw new TypeError('A partial needs remaining work.');
  return {kind:'Partial', id, label, reason, effectiveEdits:edits,
    unresolvedIndices:[held[0]!,...held.slice(1)]};
}

export function complete<E>(edits:readonly E[]): MergeResult<E> {
  return {selectedId:'apply',resolutions:[apply(edits,edits.length ? 'Apply the proposed changes' : 'Already satisfied')]};
}

export function alternatives<E>(reason:string, selectedId:string|null, ...other:Resolution<E>[]): MergeResult<E> {
  const back: Resolution<E> = {kind:'Return',id:'return',reason,label:'Return the whole proposal'};
  const resolutions: [Resolution<E>,...Resolution<E>[]] = [back,...other];
  if (selectedId === null) return {resolutions,selectedId,reason};
  return {resolutions,selectedId};
}
