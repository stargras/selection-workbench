export type CompassWindow = 'realtime'|'day'|'week'|'month';
export interface CompassSelection { shop:string; category:string; windowKey:CompassWindow; pages:number; mode:'follow'|'fixed' }
export interface CompassStatus {
  desktopRequired?:true;
  phase:'closed'|'waiting'|'blocked'|'detected'|'authorized';
  shop:string; category:string; windowKey:CompassWindow|''; board:boolean; page:number|null; busy:boolean;
}
export interface CompassEnvelope {
  version:1; name:string; csv:string; products:Record<string,unknown>[];
  metadata:{surface:'official-visible-board';shopName:string;category:string;windowKey:CompassWindow;
    date:string;finishedAt:string;complete:boolean;bounded:boolean;collected:number;pagesRead:number;
    period:{begin:string;end:string}|null;preview:{rank:number;productId:string;name:string;gmv:string}[];warnings:string[];reports:Record<string,unknown>[]};
}
