import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class RequestVersionDto {
  @IsInt() @Min(1) @Max(2_147_483_647) expected_version!: number;
}
export class RequestMutationDto {
  @IsUUID() request_key!: string;
}
export class RequestInteractionDto extends RequestMutationDto {
  @IsIn(['phone','email','in_person','other']) channel!: string;
  @IsIn(['connected','no_response','waiting_customer','resolved','other']) outcome!: string;
  @IsString() @MaxLength(40) occurred_at!: string;
  @IsBoolean() confirmed!: boolean;
  @IsString() @MaxLength(10000) summary!: string;
  @IsOptional() @IsString() @MaxLength(2000) needed_info?: string;
  @IsOptional() @IsString() @MaxLength(2000) next_step?: string;
}
