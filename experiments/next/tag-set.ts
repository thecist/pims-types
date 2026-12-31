import previous from '../resolutions/tag-set.js';
import type {Settings} from '../v2/tag-set.js';
import type {TagEdit, TagSet} from '../../types/tag-set.js';
import type {OrderedType} from '../../contracts/v2/resolutions/contract.js';

function reject(message:string):never {
  throw {kind:'pims.rejection.v1',message};
}
function names(items:unknown) {
  if (!Array.isArray(items)) reject('Provide tag names as a list.');
  for (const tag of items) {
    if (typeof tag!=='string') reject('Each tag must be text.');
    if (!tag.trim()) reject('Tag names cannot be blank.');
    if (tag!==tag.trim()) reject('Remove spaces from the beginning or end of the tag.');
  }
}
function membership(items:TagSet,settings:Settings) {
  if (settings.allowedTags && items.some(t=>!settings.allowedTags!.includes(t))) {
    reject('Choose a tag from the allowed list for this field.');
  }
  const max=settings.maxTags;
  if (max!==undefined && items.length>max) {
    reject('This field allows at most '+max+(max===1?' tag.':' tags.'));
  }
}

// Keep the type's validation and shorthand. In a compound input the removal
// phase can only free capacity. Validate each phase without cancelling pairs.
const tags:OrderedType<string|TagEdit,TagSet,TagEdit,Settings> & {measureLength(value:TagSet,settings:Settings):number} = {
  ...previous,
  describe(settings) {
    const schema=previous.describe(settings);
    const maximum=schema.maxItems;
    return maximum===undefined ? schema : {...schema,'x-pims-length':{maximum,unit:'tags'}};
  },
  measureLength:value=>value.length,
  validate(value,settings,explain=false) {
    if (previous.validate(value,settings)) return true;
    if (!explain) return false;
    names(value);
    if (Array.isArray(value)) membership(value,settings);
    reject('Use a sorted list of distinct tags.');
  },
  interpret(current,input,settings) {
    const edit=typeof input==='string' ? {kind:'TagsChanged',remove:[],add:[input.trim()]} : input;
    if (!edit || typeof edit !== 'object' || Array.isArray(edit) ||
        edit.kind !== 'TagsChanged' || Object.keys(edit).length !== 3) {
      reject('Provide a TagsChanged input with add and remove lists.');
    }
    names(edit.remove);
    names(edit.add);
    const final=new Set(current);
    for (const t of edit.remove) final.delete(t);
    for (const t of edit.add) final.add(t);
    membership([...final],settings);
    if (typeof input==='string' || !input.remove.length || !input.add.length) {
      return previous.interpret(current,input,settings);
    }
    const removed = previous.interpret(current,{...input,add:[]},settings).operations;
    const dropped = new Set(input.remove);
    const remaining = current.filter(tag => !dropped.has(tag));
    const added = previous.interpret(remaining,{...input,remove:[]},settings).operations;
    return {operations:[removed[0],...removed.slice(1),...added]};
  }
};
export default tags;
