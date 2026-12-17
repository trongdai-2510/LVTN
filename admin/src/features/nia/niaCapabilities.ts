import type {NiaResource} from './niaPresentation';

const readPermissions:Record<NiaResource,string>={product:'product_group.read',variant:'product_variant.read',content:'page_content.read',contact:'contact.read',quote:'quote.read',customer:'customer.read',project:'project.read',service:'service.read',file:'file.read',media:'file.read',import:'import.read',audit:'audit_log.read'};
const editPermissions:Partial<Record<NiaResource,string[]>>={product:['product_group.update'],variant:['product_variant.update'],content:['page_content.update'],contact:['contact_note.create','contact.assign','contact.update_status'],quote:['quote_note.create','quote.assign','quote.update_status']};

export function readableNiaResources(permissions:string[]){
  return (Object.keys(readPermissions)as NiaResource[]).filter(resource=>permissions.includes(readPermissions[resource])&&(resource!=='media'||['product_group.read','product_variant.read'].every(code=>permissions.includes(code))));
}
export function editableNiaResources(permissions:string[]){
  return readableNiaResources(permissions).filter(resource=>editPermissions[resource]?.some(code=>permissions.includes(code)));
}
