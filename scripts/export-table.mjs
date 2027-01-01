import { DatabaseSync } from 'node:sqlite';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
if(existsSync('.env'))process.loadEnvFile('.env');
const [table,destination]=process.argv.slice(2);
if(!['batches','snapshots','signals','followups'].includes(table)||!destination)throw Error('用法：npm run export:table -- snapshots 新文件.csv');
const db=new DatabaseSync(resolve(process.env.WORKBENCH_DATA_DIR||'.runtime','workbench.sqlite'),{readOnly:true});
try{
  const rows=db.prepare('SELECT payload FROM records WHERE kind=? ORDER BY id').all(table).map(row=>JSON.parse(row.payload));
  if(!rows.length)throw Error('该表没有记录，未生成文件');
  const keys=Array.from(new Set(rows.flatMap(Object.keys))).sort();
  const esc=value=>{let text=value==null?'':typeof value==='object'?JSON.stringify(value):String(value);
    if(typeof value==='string' && /^\s*[=+\-@\t\r]/.test(text))text="'"+text;
    return '"'+text.replaceAll('"','""')+'"';};
  writeFileSync(destination,'\ufeff'+[keys.map(esc).join(','),...rows.map(row=>keys.map(key=>esc(row[key])).join(','))].join('\r\n')+'\r\n',{flag:'wx',mode:0o600});
  console.log(`已导出 ${rows.length} 条至本机。请复核字段与授权后再手动导入其他表格。`);
}finally{db.close();}
