import {test} from 'node:test';
import assert from 'node:assert/strict';
import {temporaryData,removeTemporary} from '../support/service.mjs';
import {initStudy,startTrial,finishTrial,summarizeTrials} from '../../scripts/operator-timing.mjs';
test('同人同题配对，需要两份完整且通过质量检查的计时；失败与未完成不能冒充提效',async()=>{
  const dir=await temporaryData();const base=Date.UTC(2027,0,1);
  try{
    await assert.rejects(startTrial(dir,'R1','C1','manual',base));
    await initStudy(dir,'rehearsal','abcdef0','sample-v1','quality-v1');
    await assert.rejects(initStudy(dir,'field','abcdef0','sample-v1','quality-v1'));
    assert.equal((await summarizeTrials(dir)).medianSecondsSaved,null);
    await startTrial(dir,'R1','C1','manual',base);
    await assert.rejects(startTrial(dir,'R1','C1','manual',base));
    await assert.rejects(finishTrial(dir,'R1','C1','manual','pass',2,base-1));
    await finishTrial(dir,'R1','C1','manual','pass',8,base+90000);
    await startTrial(dir,'R1','C1','workbench',base+100000);
    await finishTrial(dir,'R1','C1','workbench','pass',3,base+130000);
    await startTrial(dir,'R2','C1','workbench',base);
    await finishTrial(dir,'R2','C1','workbench','fail',4,base+10000);
    await startTrial(dir,'R3','C1','manual',base);
    const result=await summarizeTrials(dir);assert.equal(result.acceptedPairs,1);assert.equal(result.medianSecondsSaved,60);
    assert.equal(result.medianActionsSaved,5);assert.equal(result.attemptedRuns,4);assert.equal(result.failedRuns,1);assert.equal(result.unfinishedRuns,1);
    assert.equal(result.pairs[0].order,'manual-first');assert.equal(result.fieldEvidence,false);
    await assert.rejects(finishTrial(dir,'R1','C1','workbench','pass',7,base+150000));
    await assert.rejects(startTrial(dir,'../private','C2','manual',base));
    await startTrial(dir,'R1','C2','manual',base+20000);await finishTrial(dir,'R1','C2','manual','pass',1,base+25000);
    const overlap=await summarizeTrials(dir);assert.equal(overlap.acceptedPairs,0);assert.equal(overlap.medianSecondsSaved,null);
  }finally{await removeTemporary(dir);}
});
