const SHEET_NAME = 'Orders';
function doGet(e) {
  const action = (e.parameter.action || 'list').toLowerCase();
  const cb = e.parameter.callback || '';
  const sheet = getSheet_();
  const values = sheet.getDataRange().getValues();
  const headers = values.shift() || [];
  const rows = values.map(r => Object.fromEntries(headers.map((h,i)=>[h,r[i]])));
  const orders = rows.filter(r=>r.OrderID).map(r=>({id:String(r.OrderID),createdAt:new Date(r.CreatedAt).toISOString(),type:r.OrderType,table:r.TableNo,items:JSON.parse(r.ItemsJson||'[]'),total:Number(r.Total),payment:r.Payment,status:r.Status,acknowledged:String(r.Acknowledged)==='TRUE'}));
  const result = {ok:true,orders};
  const json = JSON.stringify(result);
  return ContentService.createTextOutput(cb ? cb+'('+json+');' : json).setMimeType(cb ? ContentService.MimeType.JAVASCRIPT : ContentService.MimeType.JSON);
}
function doPost(e) {
  const data = JSON.parse(e.postData.contents || '{}');
  if(data.action !== 'upsert' || !data.order) throw new Error('Expected action=upsert and order');
  const o=data.order, sh=getSheet_(), vals=sh.getDataRange().getValues();
  let row=vals.findIndex((r,i)=>i>0 && String(r[0])===String(o.id));
  const record=[o.id,new Date(o.createdAt),o.type,o.table,JSON.stringify(o.items),o.total,o.payment,o.status,!!o.acknowledged];
  if(row<0) sh.appendRow(record); else sh.getRange(row+1,1,1,record.length).setValues([record]);
  return ContentService.createTextOutput(JSON.stringify({ok:true,id:o.id})).setMimeType(ContentService.MimeType.JSON);
}
function getSheet_(){
  const ss=SpreadsheetApp.getActiveSpreadsheet();
  let sh=ss.getSheetByName(SHEET_NAME);
  if(!sh){sh=ss.insertSheet(SHEET_NAME);sh.appendRow(['OrderID','CreatedAt','OrderType','TableNo','ItemsJson','Total','Payment','Status','Acknowledged']);}
  return sh;
}
