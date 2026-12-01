const assert=require('node:assert/strict');
// Independent reader for the uncompressed ZIP export; Python/Excel validation
// additionally checks ZIP CRC and SpreadsheetML types on the saved file.
module.exports=function readWorkbook(input){
 const b=Buffer.from(input),files={};let offset=0,count=0;
 while(b.readUInt32LE(offset)===0x04034b50){
  assert.equal(b.readUInt16LE(offset+8),0);const size=b.readUInt32LE(offset+18),n=b.readUInt16LE(offset+26),extra=b.readUInt16LE(offset+28);
  const name=b.subarray(offset+30,offset+30+n).toString('utf8'),start=offset+30+n+extra;
  files[name]=b.subarray(start,start+size).toString('utf8');offset=start+size;count++;
 }
 assert.equal(b.readUInt32LE(offset),0x02014b50);assert.equal(b.readUInt32LE(b.length-22),0x06054b50);assert.equal(b.readUInt16LE(b.length-12),count);assert.equal(b.readUInt32LE(b.length-6),offset);
 return files;
};
