export interface ScheduleSettings {
  enabled:boolean; time:string; category:string; windowKey:'realtime'|'day'|'week'|'month'; file:string; account:string;
  source?:'file'|'compass'; pages?:number;
}
export interface ScheduleStatus {
  settings:ScheduleSettings|null; next:number|null;
  runs:{slot:number;status:string;message:string}[];
}
export interface LocalStatus { database:string; inbox:string; modelConfigured:boolean; retentionMode:string }
