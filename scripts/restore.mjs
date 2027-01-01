import {DatabaseSync,backup} from 'node:sqlite';
import {mkdir,chmod,rename,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
const [source,target,...extra]=process.argv.slice(2);
if(!source||!target||extra.length)throw Error('用法：npm run restore -- 可信备份.sqlite 尚不存在的数据目录；不会覆盖原库。');
if(!(await lstat(source)).isFile())throw Error('只接受工作台生成的常规 SQLite 备份文件。');
const db=new DatabaseSync(resolve(source),{readOnly:true});
try{
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('备份未通过完整性检查');
  const versions=db.prepare('SELECT version FROM migrations ORDER BY version').all();
  if(versions.length!==1||versions[0].version!==1)throw Error('不支持该数据版本');
  for(const [table,columns] of [['records','kind,stable,payload'],['settings','key,value'],['schedule_runs','slot,status,message']]){
    db.prepare(`SELECT ${columns} FROM ${table} LIMIT 0`).all();
  }
  const original=db.prepare('SELECT count(*) AS n FROM records').get().n;
  await mkdir(target,{mode:0o700});
  const staged=join(target,'.restore-pending.sqlite');
  await backup(db,staged);await chmod(staged,0o600);
  const copy=new DatabaseSync(staged);
  try{
    copy.exec('PRAGMA journal_mode=DELETE; BEGIN IMMEDIATE');
    const plan=copy.prepare("SELECT value FROM settings WHERE key='schedule'").get();
    if(plan){
      const saved=JSON.parse(plan.value);saved.settings.enabled=false;saved.next=0;
      copy.prepare("UPDATE settings SET value=? WHERE key='schedule'").run(JSON.stringify(saved));
    }
    copy.prepare("DELETE FROM settings WHERE key='feishu-target'").run();
    if(copy.prepare('SELECT count(*) AS n FROM records').get().n!==original)throw Error('恢复前后记录数不一致');
    copy.exec('COMMIT');
    if(copy.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('恢复库校验失败');
  }finally{copy.close();}
  await rename(staged,join(target,'workbench.sqlite'));
  console.log(`恢复 ${original} 条业务记录；计划已暂停，旧飞书目标已解绑。首次启动前请核对环境和权限。`);
}finally{db.close();}
