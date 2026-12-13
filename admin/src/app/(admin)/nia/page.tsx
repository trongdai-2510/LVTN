import { NiaWorkspace } from '@/features/nia/NiaWorkspace';
export default async function Page({ searchParams }: { searchParams: Promise<{ media_batch_id?: string | string[];context_resource?:string|string[];context_id?:string|string[] }> }) {
  const params=await searchParams;
  const value=params.media_batch_id ?? params.context_id;
  const id=typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)?value:undefined;
  const resource=params.media_batch_id?'media':typeof params.context_resource==='string'&&['product','variant','quote','contact','customer','import','file','content','media','operations','dashboard'].includes(params.context_resource)?params.context_resource:undefined;
  return <NiaWorkspace context={resource?{resource,...(id?{id}:{})}:{}} />;
}
