import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { CompassSelection } from '../../shared/compass.interface';
import { CompassCollector } from './collector';

@Controller('api/compass')
export class CompassController {
  constructor(private readonly compass:CompassCollector){}
  @Get('status') status(){return this.compass.status();}
  @Post('open') open(){return this.compass.open();}
  @Post('confirm') confirm(@Body() body:{shop?:string}){return this.compass.confirm(body?.shop);}
  @Post('close') close(){return this.compass.close();}
  @Post('collect') async collect(@Body() body:CompassSelection,@Req() req:Request){
    const abort=new AbortController(),stop=()=>abort.abort();
    req.res?.once('close',stop);
    try{return await this.compass.collect(body,abort.signal);}finally{req.res?.off('close',stop);}
  }
}
