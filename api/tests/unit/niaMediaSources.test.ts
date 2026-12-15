import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {fileModelCode,titleContainsModel,importedModelForVariant,type ImportedMediaModel} from '../../src/modules/nia/nia.media-sources';

const source:ImportedMediaModel={raw_data_id:'source',import_batch_id:'batch',row_number:241,model_code:'SC68N/C3010',name:'MCB 3P 10A',brand:'Sino',source_file_name:'catalog.xlsx'};
const item={id:'image',original_filename:'01_SC68NC3010.webp'};
const variant={id:'variant',product_group_id:'group',model_code:'SC68N/3010',variant_name:'MCB 3P 10A 6kA SC68N/C3010',brand_name:'SINO'};
test('an exact imported manufacturer code can identify a product whose saved title contains the full code',()=>{
  assert.equal(fileModelCode(item.original_filename),'SC68NC3010');
  assert.equal(importedModelForVariant(item,variant,[source]),source);
});
test('an import alias never guesses from a similar code, another brand, or a title without that code',()=>{
  assert.equal(importedModelForVariant(item,{...variant,brand_name:'Panasonic'},[source]),undefined);
  assert.equal(importedModelForVariant(item,{...variant,variant_name:'MCB 3P 10A'},[source]),undefined);
  assert.equal(importedModelForVariant(item,{...variant,model_code:'SC68N/C3060'},[source]),undefined);
  assert.equal(importedModelForVariant({...item,original_filename:'01_SC68NC3016.webp'},variant,[source]),undefined);
  assert.equal(titleContainsModel('Ổ cắm SCUE2','SCU'),false);
  assert.equal(titleContainsModel('MCB XSC68N/C3010','SC68N/C3010'),false);
});
