export const shanghaiDay=(instant=Date.now())=>new Date(instant+8*3600000).toISOString().slice(0,10);
export const scope={source:'抖音电商罗盘',windowKey:'week',windowLabel:'近7天',windowBegin:'',windowEnd:'',
  category:'家居 / 收纳',boardScope:'罗盘短视频商品榜',definition:'近7天滚动',currency:'CNY',timeZone:'Asia/Shanghai',verification:'verified'};
export function archiveFixture(day=shanghaiDay()){
  const presentScope={...scope,windowBegin:shanghaiDay(Date.parse(day+'T04:00:00Z')-6*86400000),windowEnd:day};
  return {fileName:'batch.csv',fingerprint:'a1'.repeat(32),rawCount:1,provenance:'history',sourceEvidence:'unknown',completeness:'单页',
    observations:[{productId:'810001',name:'虚构收纳盒',shopName:'',businessDate:day,collectedAt:null,timePrecision:'date',scope:presentScope,
      metrics:{gmv:{lo:100,hi:200,raw:'100-200'}},rawFields:{}}]};
}
export function exportCsv(day=shanghaiDay()){
  const begin=shanghaiDay(Date.parse(day+'T04:00:00Z')-6*86400000);
  const windows=JSON.stringify({week:{window:{begin,end:day,timezone:'Asia/Shanghai',label:'近7天',dateType:7},gmv:{lo:100,hi:200,text:'100-200'},rank:1}}).replaceAll('"','""');
  return `商品ID,产品名称,产品所属类目,统计窗口,选品来源,罗盘窗口数据\n810001,收纳盒,家居 / 收纳,近7天,抖音电商罗盘,"${windows}"\n`;
}
