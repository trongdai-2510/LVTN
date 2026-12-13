export function reportNumber(value:number|null){return value===null?'—':value.toLocaleString('vi-VN');}
export function reportDate(value:string){const[year,month,day]=value.slice(0,10).split('-');return `${day}/${month}/${year}`;}
export function reportPeriod(days=30,to=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())){
  return{from:new Date(Date.parse(`${to}T00:00:00Z`)-(days-1)*86400000).toISOString().slice(0,10),to};
}
export function reportDuration(minutes:number|null){
  if(minutes===null)return 'Chưa đủ mốc';
  if(minutes>0&&minutes<1)return 'Dưới 1 phút';
  const rounded=Math.round(minutes),days=Math.floor(rounded/1440),hours=Math.floor(rounded%1440/60),rest=rounded%60;
  return[days?`${days} ngày`:'',hours?`${hours} giờ`:'',rest||!rounded?`${rest} phút`:''].filter(Boolean).join(' ');
}
