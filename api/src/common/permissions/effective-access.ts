import type { Knex } from 'knex';
import { AuthRepository } from '../../modules/auth/auth.repository';
import type { KnexService } from '../../db/knex.service';
import type { CurrentUser } from '../auth/auth.types';
import { assertSingleRole } from '../auth/singleRole';
import { AppError } from '../errors/app-error';

type EffectiveActor = CurrentUser & { logic_user_id: number };

/** Every path uses the same global role/account order, including access writes. */
async function lockPrincipalRows(trx:Knex.Transaction,input:readonly string[],extraRoles:readonly string[]=[],write=false){
  const ids = [...new Set(input)].sort();
  const memberships = () => trx('admin_user_role').whereIn('admin_user_id',ids).orderBy('admin_user_id').orderBy('admin_role_id').select('admin_user_id','admin_role_id');
  const membership = await memberships();
  const roles=trx('admin_role').whereIn('id',[...new Set([...membership.map(row=>row.admin_role_id),...extraRoles])]).orderBy('id').select('id');
  await(write?roles.forUpdate():roles.forShare());
  const accounts=trx('admin_user').whereIn('id',ids).orderBy('id').select('id','email','display_name','status','deleted_at','logic_user_id');
  const users=await(write?accounts.forUpdate():accounts.forShare());
  const current = await memberships();
  if (JSON.stringify(current) !== JSON.stringify(membership)) throw new AppError({ code: 'ACCESS_CHANGED', message: 'Vai trò vừa thay đổi. Vui lòng thực hiện lại thao tác.', statusCode: 409 });
  return users;
}

/** Lock ALL involved roles before ANY involved account, matching administration. */
export async function lockEffectiveActors(trx: Knex.Transaction, input: readonly string[]): Promise<Map<string, EffectiveActor>> {
  const users=await lockPrincipalRows(trx,input);
  const repository = new AuthRepository({ db: trx } as unknown as KnexService);
  const result = new Map<string, EffectiveActor>();
  for (const user of users) if (user.status === 'active' && !user.deleted_at) result.set(user.id, { ...user, ...await repository.getUserAccess(user.id) });
  return result;
}

/** Administrative access writes lock all affected principals, but need only
 * one effective actor lookup. A large role does not cause one access query per member. */
export async function authorizeAccessMutation(trx:Knex.Transaction,actorId:string,subjects:readonly string[],roleIds:readonly string[]=[]):Promise<EffectiveActor>{
  const users=await lockPrincipalRows(trx,[actorId,...subjects],roleIds,true),actor=users.find(user=>user.id===actorId&&user.status==='active'&&!user.deleted_at);
  if(!actor)return assertEffectiveAccess(undefined,[]);
  const access=await new AuthRepository({db:trx}as unknown as KnexService).getUserAccess(actorId);
  return assertEffectiveAccess({...actor,...access},[]);
}
export function assertEffectiveAccess(actor: EffectiveActor | undefined, permissions: readonly string[]): EffectiveActor {
  if (!actor) throw new AppError({ code: 'AUTH_FORBIDDEN', message: 'Tài khoản không còn quyền thao tác.', statusCode: 403 });
  assertSingleRole(actor.roles);
  if (permissions.some(code => !actor.permissions.includes(code))) throw new AppError({ code: 'AUTH_FORBIDDEN', message: 'Bạn không còn quyền thao tác với yêu cầu này.', statusCode: 403 });
  return actor;
}
export async function authorizeEffectiveActor(trx: Knex.Transaction, actorId: string, permissions: readonly string[]): Promise<EffectiveActor> {
  return assertEffectiveAccess((await lockEffectiveActors(trx,[actorId])).get(actorId), permissions);
}
