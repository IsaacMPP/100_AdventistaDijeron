/* Lector XLSX local sin dependencias ni internet; solo primera hoja. */
async function readOfflineXlsx(buffer){
 var bytes=new Uint8Array(buffer),dv=new DataView(buffer),decoder=new TextDecoder('utf-8');
 function u16(i){return dv.getUint16(i,true)}function u32(i){return dv.getUint32(i,true)}
 var end=-1;for(var i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(u32(i)===0x06054b50){end=i;break;}
 if(end<0)throw Error('Archivo XLSX no válido. Puedes usar la plantilla CSV sin conexión.');
 var count=u16(end+10),pos=u32(end+16),entries={};
 for(var n=0;n<count;n++){
  if(u32(pos)!==0x02014b50)throw Error('Directorio XLSX corrupto');
  var method=u16(pos+10),compressed=u32(pos+20),nameLen=u16(pos+28),extra=u16(pos+30),comment=u16(pos+32);
  var name=decoder.decode(bytes.subarray(pos+46,pos+46+nameLen));
  entries[name]={method:method,length:compressed,offset:u32(pos+42)};
  pos+=46+nameLen+extra+comment;
 }
 async function file(name){
  var e=entries[name];if(!e)throw Error('Falta '+name+' en el archivo XLSX');
  var start=e.offset,headerName=u16(start+26),headerExtra=u16(start+28);
  if(u32(start)!==0x04034b50)throw Error('Entrada ZIP dañada');
  var data=bytes.slice(start+30+headerName+headerExtra,start+30+headerName+headerExtra+e.length);
  if(e.method===0)return decoder.decode(data);
  if(e.method!==8||typeof DecompressionStream==='undefined')throw Error('Este navegador no puede descomprimir XLSX sin conexión. Exporta el archivo como CSV.');
  try{var stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));return decoder.decode(await new Response(stream).arrayBuffer());}
  catch(ex){throw Error('No se pudo leer XLSX localmente. Guárdalo como CSV en Excel e impórtalo de nuevo.');}
 }
 var parser=new DOMParser(),names=[];
 if(entries['xl/sharedStrings.xml']){
  var shared=parser.parseFromString(await file('xl/sharedStrings.xml'),'application/xml');
  names=Array.from(shared.getElementsByTagName('si')).map(function(si){return Array.from(si.getElementsByTagName('t')).map(function(t){return t.textContent;}).join('');});
 }
 var path='xl/worksheets/sheet1.xml';
 if(entries['xl/workbook.xml']&&entries['xl/_rels/workbook.xml.rels']){
  var book=parser.parseFromString(await file('xl/workbook.xml'),'application/xml');
  var sheet=book.getElementsByTagName('sheet')[0];
  if(sheet){var rid=sheet.getAttribute('r:id');var rels=parser.parseFromString(await file('xl/_rels/workbook.xml.rels'),'application/xml');
   var rel=Array.from(rels.getElementsByTagName('Relationship')).find(function(r){return r.getAttribute('Id')===rid;});
   if(rel){var target=rel.getAttribute('Target');path=target.charAt(0)==='/'?target.slice(1):'xl/'+target.replace(/^\.\//,'');}
  }
 }
 var sheetDoc=parser.parseFromString(await file(path),'application/xml');
 if(sheetDoc.getElementsByTagName('parsererror').length)throw Error('XML de Excel no válido');
 var rows=[];
 Array.from(sheetDoc.getElementsByTagName('row')).forEach(function(row){
  var values=[];Array.from(row.getElementsByTagName('c')).forEach(function(c){
   var ref=c.getAttribute('r')||'',letters=(ref.match(/^[A-Z]+/i)||[])[0],col=0;
   if(letters){for(var k=0;k<letters.length;k++)col=col*26+letters.toUpperCase().charCodeAt(k)-64;col--;}
   else col=values.length;
   var v=c.getElementsByTagName('v')[0],inline=c.getElementsByTagName('is')[0],t=c.getAttribute('t');
   var text=inline?Array.from(inline.getElementsByTagName('t')).map(function(el){return el.textContent;}).join(''):(v?v.textContent:'');
   values[col]=t==='s'?(names[Number(text)]||''):text;
  });rows.push(Array.from({length:values.length},function(_,i){return values[i]||'';}));
 });
 return rows;
}
