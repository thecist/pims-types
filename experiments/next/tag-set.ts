import previous from '../resolutions/tag-set.js';
import type {Settings} from '../v2/tag-set.js';
import type {TagEdit, TagSet} from '../../types/tag-set.js';
import type {OrderedType} from '../../contracts/v2/resolutions/contract.js';

// Keep the type's validation and shorthand. In a compound input the removal
// phase can only free capacity. Validate each phase without cancelling pairs.
const tags:OrderedType<string|TagEdit,TagSet,TagEdit,Settings> = {
  ...previous,
  interpret(current,input,settings) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        input.kind !== 'TagsChanged' || Object.keys(input).length !== 3 ||
        !Array.isArray(input.remove) || !Array.isArray(input.add) ||
        !input.remove.length || !input.add.length) {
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
