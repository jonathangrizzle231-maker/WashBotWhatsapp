/* Offline XLSX and CSV reader. Does not evaluate formulas, contact a server,
 * or load external workbook links. Uses native deflate and bundled SAX XML parsing. */
(function(root,factory){
 if(typeof module==='object'&&module.exports)module.exports=factory(require('./sax.js'));
 else root.WashExcel=factory(root.sax);
})(globalThis,function(sax){
'use strict';
const MAX_FILE=5*1024*1024,MAX_EXPANDED=32*1024*1024,MAX_ENTRY=12*1024*1024,MAX_ROWS=5001,MAX_COLS=100,MAX_SHEETS=20;
const dec=new TextDecoder('utf-8',{fatal:true});
const fail=(message)=>{throw Error(message);};
const local=n=>n.split(':').pop();
const children=(n,name)=>n?.children?.filter(x=>local(x.name)===name)||[];
const first=(n,name)=>children(n,name)[0];
function xml(input){
 if(!sax)fail('Local XML reader could not start.');
 if(/<!DOCTYPE|<!ENTITY/i.test(input))fail('External XML declarations are not supported.');
 const p=sax.parser(true,{trim:false,normalize:false,xmlns:false}), root={children:[]},stack=[root];let count=0;
 p.onopentag=t=>{if(++count>500000||stack.length>64)fail('Workbook XML too complex.');const n={name:t.name,attrs:t.attributes,children:[],text:''};stack.at(-1).children.push(n);stack.push(n);};
 p.onclosetag=()=>{stack.pop();};
 p.ontext=t=>{stack.at(-1).text+=t;};p.oncdata=p.ontext;
 p.onerror=()=>fail('Malformed workbook XML.');
 p.write(input).close();return root.children[0];
}
function textOf(n){return n?n.text+n.children.map(textOf).join(''):'';}
function richText(n){return children(n,'t').map(textOf).join('')+children(n,'r').map(r=>textOf(first(r,'t'))).join('');}
const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
class Zip {
 constructor(buf){
  this.bytes=new Uint8Array(buf);this.dv=new DataView(buf);this.entries=new Map();this.total=0;const v=this.dv,u16=o=>v.getUint16(o,true),u32=o=>v.getUint32(o,true);let end=-1;
  for(let i=this.bytes.length-22;i>=Math.max(0,this.bytes.length-65557);i--){if(u32(i)===0x06054b50&&i+22+u16(i+20)===this.bytes.length){end=i;break;}}
  if(end===-1)fail('Not a valid XLSX workbook.');
  if(u16(end+4)||u16(end+6)||u16(end+8)!==u16(end+10))fail('Multi-part ZIP workbooks are unsupported.');
  const count=u16(end+10),offset=u32(end+16),size=u32(end+12);
  if(count>2000||offset+size>end||count===65535)fail('Workbook ZIP directory exceeds limits.');
  let pos=offset;
  for(let i=0;i<count;i++){
   if(pos+46>offset+size||u32(pos)!==0x02014b50)fail('Invalid workbook ZIP directory.');
   const flags=u16(pos+8),method=u16(pos+10),crc=u32(pos+16),compressed=u32(pos+20),uncompressed=u32(pos+24),nl=u16(pos+28),xl=u16(pos+30),cl=u16(pos+32),start=u32(pos+42);
   if(pos+46+nl+xl+cl>offset+size)fail('Invalid ZIP member.');
   const name=dec.decode(this.bytes.subarray(pos+46,pos+46+nl));
   if(flags&1||name.startsWith('/')||name.includes('\\')||name.split('/').includes('..')||this.entries.has(name)||compressed===0xffffffff||uncompressed===0xffffffff)fail('Unsupported or unsafe ZIP member.');
   if(start+30>offset||u32(start)!==0x04034b50||u16(start+8)!==method)fail('Invalid ZIP local header.');
   const data=start+30+u16(start+26)+u16(start+28);
   if(data+compressed>offset)fail('ZIP member exceeds archive bounds.');
   this.entries.set(name,{method,crc,compressed,uncompressed,data});
   pos+=46+nl+xl+cl;
  }
 }
 async read(name,optional=false){
  if(!this.entries.has(name)){if(optional)return null;fail('Workbook is missing '+name);}
  const e=this.entries.get(name);
  if(e.uncompressed>MAX_ENTRY||this.total+e.uncompressed>MAX_EXPANDED)fail('Expanded workbook exceeds safety limits.');
  const src=this.bytes.subarray(e.data,e.data+e.compressed);let out;
  if(e.method===0)out=src;
  else if(e.method===8){
   if(typeof DecompressionStream==='undefined')fail('This browser cannot open compressed XLSX files. Update Android System WebView or convert to CSV.');
   let stream;try{stream=new DecompressionStream('deflate-raw');}catch{fail('This browser cannot decompress XLSX files. Update Android System WebView or convert to CSV.');}
   const reader=new Blob([src]).stream().pipeThrough(stream).getReader();
   const chunks=[];let total=0;
   try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>MAX_ENTRY||total>e.uncompressed)fail('Workbook ZIP entry exceeds declared size.');chunks.push(value);}}
   finally{try{await reader.cancel();}catch{}}
   out=new Uint8Array(total);let off=0;for(const c of chunks){out.set(c,off);off+=c.length;}
  }else fail('Unsupported workbook compression.');
  if(out.length!==e.uncompressed||crc32(out)!==e.crc)fail('Workbook ZIP integrity check failed.');
  this.total+=out.length;return dec.decode(out);
 }
}
function targetPath(target){
 if(!target||target.includes('\\')||target.includes(':')||target.includes('?')||target.includes('#'))fail('Unsupported workbook relationship.');
 const parts=(target.startsWith('/')?target.slice(1):'xl/'+target).split('/'),out=[];
 for(const x of parts){if(x==='..'){if(!out.length)fail('Unsafe worksheet path.');out.pop();}else if(x&&x!=='.')out.push(x);}
 const path=out.join('/');if(!path.startsWith('xl/'))fail('Worksheet is outside workbook.');return path;
}
function colIndex(ref){const m=/^([A-Z]+)\d+$/.exec(ref||'');if(!m)return null;let n=0;for(const c of m[1])n=n*26+c.charCodeAt(0)-64;return n-1;}
function limited(value){const s=String(value??'');if(s.length>4000)fail('A spreadsheet cell exceeds 4,000 characters.');return s;}
function sheetRows(tree,shared){
 const raw=children(first(tree,'sheetData'),'row'),rows=[];
 for(const r of raw){
  const out=[];let fallback=0;
  for(const c of children(r,'c')){
   const i=colIndex(c.attrs.r)??fallback;fallback=i+1;if(i>=MAX_COLS)fail('Worksheet exceeds 100 columns.');
   const type=c.attrs.t;let val=textOf(first(c,'v'));
   if(type==='s'){const index=Number(val);if(!/^\d+$/.test(val)||index>=shared.length)fail('Invalid shared-string index.');val=shared[index];}
   else if(type==='inlineStr')val=richText(first(c,'is'));
   else if(type==='b')val=val==='1'?'true':'false';
   else if(type==='e')val='';
   // Formula cells are never evaluated; only stored cached values are read.
   if(first(c,'f'))val=''; // require literal source values for customer data/consent
   out[i]=limited(val);
  }
  if(out.some(x=>x&&x.trim()))rows.push(Array.from({length:out.length},(_,i)=>out[i]||''));
  if(rows.length>MAX_ROWS)fail('Worksheet exceeds 5,000 data rows plus a header.');
 }
 const max=Math.max(0,...rows.map(r=>r.length));return rows.map(r=>Array.from({length:max},(_,i)=>r[i]||''));
}
function csv(text){
 const rows=[];let row=[],cell='',quoted=false,closed=false;
 const push=()=>{row.push(limited(cell));cell='';closed=false;if(row.length>MAX_COLS)fail('CSV exceeds 100 columns.');};
 const end=()=>{push();if(row.some(x=>x.trim()))rows.push(row);row=[];if(rows.length>MAX_ROWS)fail('CSV exceeds 5,000 data rows plus a header.');};
 for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;}
 else if(c===',' ){push();}
 else if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;end();}
 else if(c==='"'&&!cell&&!closed)quoted=true;
 else if(closed){if(c!==' '&&c!=='\t')fail('Invalid CSV after closing quote.');}
 else cell+=c;
 }if(quoted)fail('Unclosed CSV quote.');if(cell||row.length||closed)end();const max=Math.max(0,...rows.map(r=>r.length));return rows.map(r=>Array.from({length:max},(_,i)=>r[i]||''));
}
async function read(file){
 if(!file||typeof file.arrayBuffer!=='function'||file.size>MAX_FILE||file.size===0)fail('Choose an Excel .xlsx or CSV file up to 5 MB.');
 const name=String(file.name||''),ext=name.toLowerCase().split('.').at(-1);
 const buf=await file.arrayBuffer();if(buf.byteLength>MAX_FILE)fail('File exceeds 5 MB.');
 if(ext==='csv'){const rows=csv(dec.decode(buf).replace(/^\uFEFF/,''));if(!rows.length)fail('CSV contains no data.');return {sheets:[{name,rows}]};}
 if(ext!=='xlsx')fail('Legacy .xls or other files are not supported. Save as .xlsx or CSV first.');
 const zip=new Zip(buf),book=xml(await zip.read('xl/workbook.xml')),rels=xml(await zip.read('xl/_rels/workbook.xml.rels'));
 const relMap=new Map(children(rels,'Relationship').filter(r=>r.attrs.TargetMode!=='External'&&String(r.attrs.Type).endsWith('/worksheet')).map(r=>[r.attrs.Id,r.attrs.Target]));
 const entries=children(first(book,'sheets'),'sheet');if(entries.length>MAX_SHEETS)fail('Workbook exceeds 20 worksheets.');
 const sharedRaw=await zip.read('xl/sharedStrings.xml',true),shared=sharedRaw?children(xml(sharedRaw),'si').map(r=>limited(richText(r))):[];
 const sheets=[];for(const sh of entries){const key=sh.attrs['r:id']||Object.entries(sh.attrs).find(([k])=>k.endsWith(':id'))?.[1];const t=relMap.get(key);if(!t)continue;sheets.push({name:limited(sh.attrs.name||'Worksheet'),rows:sheetRows(xml(await zip.read(targetPath(t))),shared)});}
 if(!sheets.length)fail('Workbook has no readable worksheets.');
 return {sheets};
}
return {read,csv};
});
