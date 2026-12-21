import { pendingReviews } from '../request-work/pendingReviews';
import { Injectable, type MessageEvent } from '@nestjs/common';
import { createHash } from 'node:crypto';
import * as jwt from 'jsonwebtoken';
import { Observable } from 'rxjs';
import { KnexService } from '../../db/knex.service';
import { getEnv } from '../../config/env';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import type { AccessTokenPayload } from '../../common/auth/auth.types';
import { AppError } from '../../common/errors/app-error';
import { operationsActor } from './operationsSources';
import { retiredReminder, scopedNotifications } from './operationsInbox';

@Injectable()
export class OperationsStream {
  constructor(private readonly connection:KnexService) {}
  async snapshot(actorId:string,token:string) {
    let payload:AccessTokenPayload;
    try { const verified=jwt.verify(token,getEnv().jwt.accessSecret);if(typeof verified!=='object'||verified.sub!==actorId)throw new Error();payload=verified as AccessTokenPayload; }
    catch {throw new AppError({code:'AUTH_UNAUTHORIZED',message:'Phiên đăng nhập không còn hợp lệ.',statusCode:401});}
    return this.connection.db.transaction(async trx=>{
      const effective=await authorizeEffectiveActor(trx,actorId,[]);
      const account=await trx('admin_user').where({id:actorId}).first('updated_at');
      if(new Date(account.updated_at).getTime()!==payload.revision)throw new AppError({code:'AUTH_UNAUTHORIZED',message:'Phiên đăng nhập đã thay đổi.',statusCode:401});
      const actor=operationsActor(effective);
      // Source completion also refreshes saved read cards. Events are scoped to
      // authorized notification sources, never to global business activity.
      const sourceSequence=trx.raw("max((select max(be.sequence) from business_event be where be.source_module=n.source_module and be.source_record_id=n.source_record_id and (be.type<>'interaction_recorded' or (be.source_module='contact' and ?::boolean) or (be.source_module='quote' and ?::boolean))))::text as latest_source_event",[actor.permissions.includes('contact_interaction.read'),actor.permissions.includes('quote_interaction.read')]);
      const row=await scopedNotifications(trx,actor).select(trx.raw("count(*) filter(where r.read_at is null and r.archived_at is null and not (?))::int as unread_count, count(*)::text as visible_count, coalesce(max(n.sequence),0)::text as latest, max(r.read_at) as last_read, max(r.archived_at) as last_archived, max(c.version) as contact_version, max(q.version) as quote_version",[retiredReminder(trx)]),sourceSequence).first();
      const reviews = await pendingReviews(trx, effective);
      const revision=createHash('sha256').update(JSON.stringify([row,reviews,actor.permissions,actor.logic_user_id])).digest('hex');
      return {unread_count:Number(row?.unread_count??0) + reviews.length,revision};
    });
  }
  open(actorId:string,token:string):Observable<MessageEvent> {
    return new Observable(subscriber=>{
      let closed=false,busy=false,last='',heartbeat=0;
      const poll=async()=>{
        if(closed||busy)return;busy=true;
        try {
          const snapshot=await this.snapshot(actorId,token);
          if(!closed && (snapshot.revision!==last||++heartbeat>=15)){
            last=snapshot.revision;heartbeat=0;subscriber.next({type:'inbox',id:snapshot.revision,data:snapshot,retry:5000});
          }
        } catch { if(!closed)subscriber.complete(); }
        finally {busy=false;}
      };
      void poll();const timer=setInterval(()=>void poll(),2000);timer.unref();
      return()=>{closed=true;clearInterval(timer);};
    });
  }
}
