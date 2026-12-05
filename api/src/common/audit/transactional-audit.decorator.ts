import {SetMetadata} from '@nestjs/common';

export const TRANSACTIONAL_AUDIT_KEY='transactional_business_audit';
/** The business service writes its audit record in the mutation transaction. */
export const TransactionalAudit=()=>SetMetadata(TRANSACTIONAL_AUDIT_KEY,true);
