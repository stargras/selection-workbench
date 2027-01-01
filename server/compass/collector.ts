import { BadRequestException, ConflictException } from '@nestjs/common';
import type { CompassSelection, CompassStatus } from '../../shared/compass.interface';
import { type BoardPort, emptyState } from './board';
import { buildEnvelope, samePath, selectionOf } from './result';

export class CompassCollector {
  private approved='';
  private generation=0;
  private busy=false;
  private session=new AbortController();
  constructor(private readonly port:BoardPort,private readonly desktopRequired=false){}
  private revoke(){this.approved='';this.generation++;this.session.abort();this.session=new AbortController();}
  async status():Promise<CompassStatus>{
    const generation=this.generation,opened=this.port.isOpen(),view=opened?await this.port.inspect():emptyState();
    if(this.approved && generation===this.generation && (!opened||view.blocked||!view.shop||view.shop!==this.approved))this.revoke();
    const phase=!opened?'closed':view.blocked?'blocked':!view.shop?'waiting':this.approved===view.shop?'authorized':'detected';
    return {phase,shop:view.shop,category:view.category,windowKey:view.windowKey,page:view.page,board:view.board,busy:this.busy,
      ...(this.desktopRequired?{desktopRequired:true as const}:{})};
  }
  private async exclusive<T>(operation:()=>Promise<T>){
    if(this.busy)throw new ConflictException('已有在线操作，请稍后再试。');
    this.busy=true;try{return await operation();}finally{this.busy=false;}
  }
  async open(){await this.exclusive(async()=>{
    if(this.desktopRequired)throw new ConflictException('罗盘登录需要宿主机桌面。请在桌面入口采集，或在这里导入已授权导出的文件。');
    if(!this.port.isOpen())this.revoke();
    const generation=this.generation;await this.port.open();
    if(generation!==this.generation){await this.port.close();throw new ConflictException('窗口打开已取消。');}
  });return this.status();}
  async confirm(shop:unknown){
    await this.exclusive(async()=>{
      const generation=this.generation,s=await this.status();
      if(generation!==this.generation||typeof shop!=='string'||!shop||s.shop!==shop||!['detected','authorized'].includes(s.phase))
        throw new BadRequestException('请先手动登录，在官网核对店铺名称，再刷新并确认。');
      this.revoke();this.approved=shop;
    });return this.status();
  }
  async close(){this.revoke();await this.port.close();return this.status();}
  async collect(raw:CompassSelection,external?:AbortSignal) {
    const selection=selectionOf(raw);
    return this.exclusive(async()=>{
      const generation=this.generation,start=Date.now();
      const signal=AbortSignal.any([this.session.signal,AbortSignal.timeout(110000),...(external?[external]:[])]);
      const check=async()=>{
        signal.throwIfAborted();const state=await this.status();
        if(generation!==this.generation||state.phase!=='authorized'||state.shop!==selection.shop)
          throw new ConflictException('未授权此店铺、店铺已变化或需要重新登录。');
        if(selection.mode==='follow'&&(!state.board||state.windowKey!==selection.windowKey||!samePath(state.category,selection.category)))
          throw new ConflictException('官方窗口选择已变化，请刷新后核对店铺、统计窗口和类目。');
      };
      await check();const pages=await this.port.read(selection,check,signal);await check();
      return buildEnvelope(pages,selection,start,Date.now());
    });
  }
}
