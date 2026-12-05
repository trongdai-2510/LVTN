import { AppError } from '../../common/errors/app-error';

export type BusinessCalendar = { timezone:'Asia/Ho_Chi_Minh'; weekdays:number[]; intervals:Array<{start:string;end:string}>; holidays:string[] };
type Pause = {start:string;end:string};
type HistoryEvent = {type:string;occurred_at:string;outcome?:string;next_status?:string};
type Rule = {enabled:boolean;anchor:'created'|'assigned'|'first_handling'|'review_requested';duration_minutes:number;calendar:BusinessCalendar;pause_on_waiting_customer:boolean};
const minute=60_000, day=24*60*minute, vietnamOffset=7*60*minute;
function invalid(message:string): never { throw new AppError({code:'SLA_CONFIG_INVALID',message,statusCode:400}); }
function clock(value:unknown) {
  if(typeof value!=='string'||! /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return invalid('Giờ làm việc phải có dạng HH:mm.');
  return Number(value.slice(0,2))*60+Number(value.slice(3));
}
function dateKey(value:unknown): string {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)) return invalid('Ngày nghỉ phải có dạng YYYY-MM-DD.');
  const parsed=new Date(value+'T00:00:00Z');if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==value)return invalid('Ngày nghỉ không hợp lệ.');return value;
}
export function normalizeCalendar(input:unknown):BusinessCalendar {
  if(!input||typeof input!=='object'||Array.isArray(input))return invalid('Cần cấu hình lịch làm việc.');
  const row=input as Record<string,unknown>;
  if(Object.keys(row).some(k=>!['timezone','weekdays','intervals','holidays'].includes(k))||row.timezone!=='Asia/Ho_Chi_Minh')return invalid('Lịch chỉ hỗ trợ múi giờ Asia/Ho_Chi_Minh và các trường đã khai báo.');
  if(!Array.isArray(row.weekdays)||!row.weekdays.length||row.weekdays.length>7||row.weekdays.some(x=>!Number.isInteger(x)||x<0||x>6)||new Set(row.weekdays).size!==row.weekdays.length)return invalid('Chọn các ngày làm việc hợp lệ, không trùng.');
  if(!Array.isArray(row.intervals)||!row.intervals.length||row.intervals.length>8)return invalid('Cần từ 1 đến 8 ca làm việc.');
  const intervals=row.intervals.map(value=>{
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['start','end'].includes(k)))return invalid('Ca làm việc không hợp lệ.');
    const item=value as Record<string,unknown>;if(clock(item.start)>=clock(item.end))return invalid('Giờ kết thúc phải sau giờ bắt đầu.');return{start:String(item.start),end:String(item.end)};
  }).sort((a,b)=>clock(a.start)-clock(b.start));
  for(let i=1;i<intervals.length;i++)if(clock(intervals[i].start)<clock(intervals[i-1].end))return invalid('Các ca làm việc không được chồng nhau.');
  if(!Array.isArray(row.holidays)||row.holidays.length>1000)return invalid('Danh sách ngày nghỉ không hợp lệ.');
  return{timezone:'Asia/Ho_Chi_Minh',weekdays:[...row.weekdays].sort((a,b)=>a-b),intervals,holidays:[...new Set(row.holidays.map(dateKey))].sort()};
}

/** Calendar is configured by the company. No default SLA or working hours are activated. */
export function addWorkingMinutes(start:string,duration:number,calendar:BusinessCalendar,pauses:Pause[]=[]):string {
  let cursor=Date.parse(start),remaining=duration*minute;
  if(!Number.isFinite(cursor)||!Number.isInteger(duration)||duration<0||duration>525600)return invalid('Mốc bắt đầu hoặc thời lượng SLA không hợp lệ.');
  if(!remaining)return new Date(cursor).toISOString();
  const excluded=pauses.map(p=>({start:Date.parse(p.start),end:Date.parse(p.end)})).sort((a,b)=>a.start-b.start);
  if(excluded.some(p=>!Number.isFinite(p.start)||!Number.isFinite(p.end)||p.end<p.start))return invalid('Khoảng dừng SLA không hợp lệ.');
  const holidays=new Set(calendar.holidays);
  for(let days=0;days<3660;days++){
    const local=new Date(cursor+vietnamOffset),midnight=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate())-vietnamOffset;
    if(calendar.weekdays.includes(local.getUTCDay())&&!holidays.has(local.toISOString().slice(0,10))){
      for(const interval of calendar.intervals){
        let position=Math.max(cursor,midnight+clock(interval.start)*minute);const end=midnight+clock(interval.end)*minute;
        while(position<end){
          const pause=excluded.find(p=>p.end>position&&p.start<end);
          if(pause&&pause.start<=position){position=Math.min(end,pause.end);continue;}
          const until=Math.min(end,pause?.start??end),used=Math.min(remaining,until-position);
          position+=used;remaining-=used;
          if(!remaining)return new Date(position).toISOString();
        }
      }
    }
    cursor=midnight+day;
  }
  return invalid('Lịch quá thưa để tính thời hạn trong giới hạn 10 năm. Hãy kiểm tra cấu hình.');
}

export function evaluateRequestDeadline(rule:Rule,source:{status:string;created_at:string;deleted_at:string|null},history:HistoryEvent[],now:string):{state:'disabled'|'resolved'|'insufficient_data'|'paused'|'pending'|'overdue';due_at:string|null;anchor_at:string|null} {
  const empty={due_at:null,anchor_at:null};
  if(!rule.enabled)return{state:'disabled',...empty};
  if(source.deleted_at||['done','spam','invalid','applied','cancelled','published','rejected'].includes(source.status))return{state:'resolved',...empty};
  const nowMs=Date.parse(now);if(!Number.isFinite(nowMs))return invalid('Thời điểm đánh giá SLA không hợp lệ.');
  const events=history.filter(e=>Number.isFinite(Date.parse(e.occurred_at))&&Date.parse(e.occurred_at)<=nowMs).sort((a,b)=>Date.parse(a.occurred_at)-Date.parse(b.occurred_at));
  const anchor=rule.anchor==='created'?source.created_at:rule.anchor==='assigned'?events.filter(e=>e.type==='assignee_changed').at(-1)?.occurred_at:rule.anchor==='review_requested'?events.filter(e=>e.type==='review_requested').at(-1)?.occurred_at:events.find(e=>e.type==='internal_note_added'||e.type==='interaction_recorded'||e.type==='status_changed'&&e.next_status==='in_progress')?.occurred_at;
  if(!anchor||!Number.isFinite(Date.parse(anchor)))return{state:'insufficient_data',...empty};
  const pauses:Pause[]=[];let waiting:string|null=null;
  if(rule.pause_on_waiting_customer){
    for(const event of events.filter(e=>e.type==='interaction_recorded')){
      if(event.outcome==='waiting_customer'){waiting??=event.occurred_at;}
      else if(waiting){pauses.push({start:waiting,end:event.occurred_at});waiting=null;}
    }
    if(waiting)return{state:'paused',due_at:null,anchor_at:anchor};
  }
  const due=addWorkingMinutes(anchor,rule.duration_minutes,rule.calendar,pauses);
  return{state:Date.parse(due)<nowMs?'overdue':'pending',due_at:due,anchor_at:anchor};
}
