import { DatabaseSync, backup } from 'node:sqlite';
import { open, chmod, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
if(existsSync('.env'))process.loadEnvFile('.env');
const destination=process.argv[2];
if(!destination)throw Error('用法：npm run backup -- 备份到的新文件.sqlite（不会覆盖）');
const source=resolve(process.env.WORKBENCH_DATA_DIR||'.runtime','workbench.sqlite');
const db=new DatabaseSync(source,{readOnly:true});
try {
  const handle=await open(destination,'wx',0o600);await handle.close();
  try{await backup(db,destination);await chmod(destination,0o600);}
  catch(error){await unlink(destination);throw error;}
  console.log('SQLite 在线快照已保存；不包含浏览器本地的小盘/报告和收件目录。');
} finally {db.close();}
