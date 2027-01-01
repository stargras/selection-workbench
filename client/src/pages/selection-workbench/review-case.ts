import { assessPoolEvidence, poolReportEvidenceIndex } from './service-report/pool-report-evidence.ts';
import type { ServiceReportDetailRow } from './service-report/types.ts';

const samples:ServiceReportDetailRow[]=['蓝色收纳盒','便携桌面架'].map((name,index)=>({
  key:`sample-${index}`,name,productId:'',shopName:'',category:'家居 / 收纳',window:'week',windowLabel:'近七日',
  begin:'2026-12-01',end:'2026-12-07',timezone:'Asia/Shanghai',source:'虚构样例',datasetName:'同批样例',datasetMode:'demo',
  rankText:String(index+1),rankChangeText:'待核',priceBandText:'待核',priceBandSource:'missing',
  gmvText:index===0?'100–200':'50–80',clicksText:'待核',qtyText:'待核',videosText:'待核',videoOverlayLabel:'',
  returnedVideoCount:0,selectedAt:'',note:'',gmv:{lo:index===0?100:50,hi:index===0?200:80,estimated:false,source:'window',unit:'元'},
  qty:null,clicks:null,videos:null,
}));
export function evaluateExampleEvidence(basis:'observation'|'comparison'|'gap',references:string[]) {
  const {items,error}=assessPoolEvidence(references,basis,poolReportEvidenceIndex(samples));
  return {items,pass:!error,message:error??`${references.join('、')} 属于本次样本；引用成立，但建议是否有效仍需运营判断。`};
}
export function runEvidenceCase(ref:string) {return evaluateExampleEvidence('observation',[ref]);}
