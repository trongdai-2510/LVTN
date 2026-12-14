export type SpecificationDraft={id?:string;spec_name:string;spec_value:string};
export type SpecificationGroupDraft={id?:string;group_name:string;items:SpecificationDraft[]};
export function specificationDrafts(value:string):SpecificationGroupDraft[]{return JSON.parse(value||'[]') as SpecificationGroupDraft[];}
export function specificationPayload(value:string){return specificationDrafts(value).map(group=>({...group,items:group.items.filter(item=>item.id||item.spec_name.trim()||item.spec_value.trim())})).filter(group=>group.id||group.items.length);}
