import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {realpath} from 'node:fs/promises';
import {isPathWithinFileLibraryStorageRoot,resolveStoredFilePath} from '../file/file-storage';

/** Missing, remote or outside-library files cannot prove a duplicate. */
export async function mediaFileDigest(file:Record<string,unknown>):Promise<string|null>{
  if(file.storage_location!=='local'||file.deleted_at||Number(file.file_size)>25*1024*1024||typeof file.stored_path!=='string')return null;
  try{
    const path=await realpath(resolveStoredFilePath(file.stored_path));if(!isPathWithinFileLibraryStorageRoot(path))return null;
    const digest=createHash('sha256');let size=0;
    for await(const chunk of createReadStream(path)){size+=chunk.length;if(size>25*1024*1024)return null;digest.update(chunk);}
    if(size!==Number(file.file_size))return null;return digest.digest('hex');
  }catch{return null;}
}
