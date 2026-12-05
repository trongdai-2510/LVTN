import {IsOptional,IsString,Matches} from 'class-validator';

export class ProductChildVersionDto {
  @IsOptional()
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  expected_fingerprint?:string;
}
