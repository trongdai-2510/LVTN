'use client';
import {useEffect,useState} from 'react';
import {apiClient} from '@/lib/api-client';
import {extractItems} from '@/features/shared/extract';
import {NiaRecordPicker} from './NiaRecordPicker';
import type {NiaRecord} from './niaPresentation';
import styles from './nia.module.css';

export function NiaMediaTargetPicker({product,disabled,onChange}:{product:NiaRecord;disabled:boolean;onChange:(value:{ready:boolean;variant_id:string|null})=>void}){
  const [models,setModels]=useState<NiaRecord[]|null>(null),[chosen,setChosen]=useState<NiaRecord|null>(null),[error,setError]=useState(false),[retry,setRetry]=useState(0);
  useEffect(()=>{
    let active=true;setModels(null);setError(false);setChosen(null);onChange({ready:false,variant_id:null});
    apiClient.get<unknown>(`/song-thanh/product-variants?product_group_id=${product.id}&status=active&page_size=2`).then(data=>{
      if(!active)return;const items=extractItems(data).flatMap(row=>typeof row.id==='string'?[{id:row.id,label:String(row.model_code??row.variant_name??'Model sản phẩm')}]:[]);
      setModels(items);onChange({ready:items.length<=1,variant_id:items.length===1?items[0].id:null});
    }).catch(()=>{if(active)setError(true);});
    return()=>{active=false;};
  },[product.id,retry,onChange]);
  if(error)return <div role="alert"><p>Chưa tải được model của sản phẩm.</p><button type="button" disabled={disabled} onClick={()=>setRetry(value=>value+1)}>Thử lại</button></div>;
  if(!models)return <p role="status">Đang kiểm tra model nhận ảnh…</p>;
  if(models.length<2)return <p className={styles.meta}>{models.length?<>Model nhận ảnh: <strong>{models[0].label}</strong></>:'Ảnh sẽ được gán vào thông tin chung của sản phẩm.'}</p>;
  return <NiaRecordPicker resource="variant" productGroupId={product.id} value={chosen} disabled={disabled} onChange={value=>{setChosen(value);onChange({ready:Boolean(value),variant_id:value?.id??null});}}/>;
}
