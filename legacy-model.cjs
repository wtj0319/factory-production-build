const crypto = require('node:crypto');
const id = () => crypto.randomUUID();
const categories = ['轮椅','助行器','坐便器'];
const initial = () => ({version:2,customers:[],products:[],orders:[],events:[]});
function str(x,name){if(typeof x!=='string'||!x.trim())throw Error(name+'不能为空');return x.trim();}
function integer(x,name){if(!Number.isSafeInteger(x)||x<0)throw Error(name+'必须为非负整数');return x;}
function date(x){if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x)||new Date(x).toISOString().slice(0,10)!==x)throw Error('日期无效');return x;}
function validateLegacy(s){
 if(!s||s.version!==1||!Array.isArray(s.products)||!Array.isArray(s.orders)||!Array.isArray(s.events))throw Error('备份格式不正确');
 const ids=new Set(); for(const p of s.products){str(p.id,'产品ID');if(!/^[a-zA-Z0-9-]+$/.test(p.id))throw Error('产品ID无效');if(ids.has(p.id))throw Error('产品ID重复');ids.add(p.id);str(p.name,'产品名称');str(p.sku,'型号');if(!categories.includes(p.category))throw Error('产品分类无效');}
 if(new Set(s.products.map(p=>p.sku)).size!==s.products.length)throw Error('产品型号重复');
 const oids=new Set(),nos=new Set();for(const o of s.orders){str(o.id,'订单ID');if(!/^[a-zA-Z0-9-]+$/.test(o.id))throw Error('订单ID无效');str(o.number,'订单号');if(oids.has(o.id)||nos.has(o.number))throw Error('订单重复');oids.add(o.id);nos.add(o.number);if(!ids.has(o.productId))throw Error('订单产品不存在');str(o.customer,'客户');date(o.due);integer(o.qty,'数量');if(!o.qty)throw Error('数量必须大于零');integer(o.produced,'生产数量');integer(o.accepted,'合格数量');integer(o.shipped,'交货数量');if(o.produced>o.qty||o.accepted>o.produced||o.shipped>o.accepted)throw Error('数量关系不正确：交货 ≤ 合格 ≤ 已生产 ≤ 订单');if(!Number.isFinite(o.price)||o.price<0||o.price>1e9)throw Error('单价无效');}
 for(const e of s.events){str(e.id,'记录ID');if(!oids.has(e.orderId))throw Error('记录对应的订单不存在');if(!['produced','accepted','shipped'].includes(e.type))throw Error('记录类型无效');integer(e.amount,'记录数量');if(!e.amount)throw Error('记录数量无效');date(e.date);if(typeof e.note!=='string')throw Error('记录备注无效');}
 for(const o of s.orders)for(const type of ['produced','accepted','shipped'])if(s.events.filter(e=>e.orderId===o.id&&e.type===type).reduce((n,e)=>n+e.amount,0)!==o[type])throw Error('订单数量与记录不一致');
 return s;
}
function materials(rows){
 if(!Array.isArray(rows))throw Error('用料清单格式错误');
 return rows.map(r=>{const perUnit=Number(r.perUnit);if(!Number.isFinite(perUnit)||perUnit<=0||perUnit>1e8)throw Error('单件用量必须大于零');return {name:str(r.name,'材料名称'),spec:String(r.spec||''),unit:str(r.unit,'单位'),perUnit};});
}
function requirements(rows,qty){return materials(rows).map(r=>({...r,required:Math.round(r.perUnit*qty*1e6)/1e6,prepared:0}));}
function validate(s){
 if(!s||s.version!==2||!Array.isArray(s.customers))throw Error('数据版本或客户资料错误');
 validateLegacy({...s,version:1});const ids=new Set();
 for(const c of s.customers){str(c.id,'客户ID');if(!/^[a-zA-Z0-9-]+$/.test(c.id)||ids.has(c.id))throw Error('客户ID无效');ids.add(c.id);str(c.name,'客户名称');for(const k of ['person','phone','address','note'])if(typeof c[k]!=='string')throw Error('客户资料无效');}
 if(new Set(s.customers.map(c=>c.name)).size!==s.customers.length)throw Error('客户名称重复，请选择已有客户');
 for(const p of s.products)materials(p.bom);
 for(const o of s.orders){if(!ids.has(o.customerId))throw Error('订单客户不存在');if(!Array.isArray(o.materials))throw Error('订单用料缺失');materials(o.materials);for(const r of o.materials){if(!Number.isFinite(r.required)||r.required<=0||!Number.isFinite(r.prepared)||r.prepared<0||r.prepared>r.required)throw Error('备料数量无效');if(Math.abs(r.required-Math.round(r.perUnit*o.qty*1e6)/1e6)>1e-6)throw Error('应备量与订单用量不一致');}
 if(typeof o.kitReady!=='boolean'||typeof o.legacyReleased!=='boolean')throw Error('备料状态无效');
 if(o.kitReady&&!o.legacyReleased&&(!o.materials.length||o.materials.some(r=>r.prepared!==r.required)||!o.kitBy||!o.kitAt))throw Error('未齐套不能放行生产');if(o.produced>0&&!o.kitReady)throw Error('未确认备齐，不能生产');}
 return s;
}
function migrate(input){if(input.version===2)return validate(input);validateLegacy(input);const s=structuredClone(input);s.version=2;s.customers=[];for(const p of s.products)p.bom=[];for(const o of s.orders){let c=s.customers.find(c=>c.name===o.customer.trim());if(!c){c={id:id(),name:o.customer.trim(),person:'',phone:o.contact||'',address:'',note:'从旧版订单导入'};s.customers.push(c);}o.customerId=c.id;o.materials=[];o.kitReady=o.produced>0;o.legacyReleased=o.produced>0;o.kitBy='';o.kitAt='';}return validate(s);}
function mutate(state,action,p){const s=structuredClone(state);
 if(action==='customer'){const old=s.customers.find(x=>x.id===p.id);if(p.id&&!old)throw Error('客户不存在');const c={id:old?.id||id(),name:str(p.name,'客户名称'),person:String(p.person||''),phone:String(p.phone||''),address:String(p.address||''),note:String(p.note||'')};if(old)Object.assign(old,c);else s.customers.push(c);}
 else if(action==='product'){const old=s.products.find(x=>x.id===p.id);if(p.id&&!old)throw Error('产品不存在');const value={id:old?.id||id(),name:str(p.name,'产品名称'),sku:str(p.sku,'型号'),category:p.category,spec:String(p.spec||''),bom:materials(p.bom||[])};if(old)Object.assign(old,value);else s.products.push(value);}
 else if(action==='order'){const c=s.customers.find(c=>c.id===p.customerId),product=s.products.find(x=>x.id===p.productId);if(!c||!product)throw Error('请选择客户和产品');s.orders.push({id:id(),number:str(p.number,'订单号'),customerId:c.id,customer:c.name,contact:[c.person,c.phone].filter(Boolean).join(' '),productId:p.productId,qty:Number(p.qty),price:Number(p.price),due:p.due,note:String(p.note||''),produced:0,accepted:0,shipped:0,created:new Date().toISOString(),materials:requirements(product.bom,Number(p.qty)),kitReady:false,legacyReleased:false,kitBy:'',kitAt:''});}
 else if(action==='materials'){const o=s.orders.find(x=>x.id===p.orderId);if(!o||o.kitReady)throw Error('订单不存在或已放行，不能修改用料');if(o.materials.some(r=>r.prepared>0))throw Error('已有备料记录，不能修改用料；请先将已备数量调整为零');o.materials=requirements(p.rows,o.qty);}
 else if(action==='prepare'){const o=s.orders.find(x=>x.id===p.orderId);if(!o||o.kitReady)throw Error('订单不存在或已确认齐套');if(!Array.isArray(p.amounts)||p.amounts.length!==o.materials.length)throw Error('备料项目不匹配');o.materials.forEach((r,i)=>r.prepared=Number(p.amounts[i]));}
 else if(action==='release'){const o=s.orders.find(x=>x.id===p.orderId);if(!o||o.kitReady)throw Error('订单不存在或已放行');o.kitReady=true;o.kitBy=str(p.by,'确认人');o.kitAt=new Date().toISOString();}
 else if(action==='record'){const o=s.orders.find(x=>x.id===p.orderId);if(!o)throw Error('订单不存在');if(!o.kitReady)throw Error('库管尚未确认备齐，不能开始生产');if(!['produced','accepted','shipped'].includes(p.type))throw Error('记录类型无效');const amount=Number(p.amount);integer(amount,'数量');if(!amount)throw Error('数量必须大于零');o[p.type]+=amount;s.events.push({id:id(),orderId:o.id,type:p.type,amount,date:date(p.date),note:String(p.note||'')});}
 else throw Error('不支持的操作');return validate(s);
}
module.exports={initial,validate,migrate,mutate};
