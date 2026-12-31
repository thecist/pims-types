import string from './string.js';
import {describe,validate} from './visible.js';
import {dialect} from '../../contracts/v2/contract.js';
import type {Edit} from '../../types/string.js';
import type {ResolutionType} from '../../contracts/v2/resolutions/contract.js';

// A distinct source-text type. The renderer needs neither these settings
// nor any Markdown parser to use the shared text operations.
interface Settings {characterLimit?:number}
function valid(settings:Settings) {
  return !!settings && typeof settings==='object' && !Array.isArray(settings) &&
    Object.keys(settings).every(key=>key==='characterLimit' &&
      Number.isSafeInteger(settings.characterLimit) && settings.characterLimit!>=0 &&
      settings.characterLimit!<=65536);
}
function options(settings:Settings) {
  if (!valid(settings)) throw new TypeError('Invalid Markdown settings.');
  return {maxLength:settings.characterLimit??65536};
}

const markdown:ResolutionType<Edit,string,Edit,Settings> & {measureLength(value:string,settings:Settings):number}={
  settingsSchema:{$schema:dialect,type:'object',additionalProperties:false,
    properties:{characterLimit:{type:'integer',minimum:0,maximum:65536,default:65536}}},
  describe: settings=>({$schema:dialect,...describe(options(settings),'source characters'),title:'Markdown source'}),
  measureLength:(value,settings)=>string.measureLength(value,options(settings)),
  validate(value,settings,explain=false) {
    if (!valid(settings)) return false;
    return validate(value,options(settings),explain);
  },
  interpret:(value,input,settings)=>string.interpret(value,input,options(settings)),
  apply:string.apply,
  diff:string.diff,
  merge:(base,committed,proposed,settings)=>string.merge(base,committed,proposed,options(settings))
};
export default markdown;
