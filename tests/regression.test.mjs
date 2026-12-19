import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const source=await readFile(new URL('../engine.js',import.meta.url),'utf8');
const start=source.indexOf('export function createEngine(');
const end=source.indexOf('export async function analyseFile',start);
assert.ok(start>=0&&end>start);
const createEngine=new Function('Worker',source.slice(start,end).replace('export function','function')+'\nreturn createEngine;');
class FakeWorker {
  static instances=[];
  constructor(){FakeWorker.instances.push(this)}
  postMessage(message){this.message=message;if(message.fail)throw new Error('post failed')}
  terminate(){this.terminated=true}
  reply(data){this.onmessage({data:{id:this.message.id,...data}})}
}
test('worker success, error recovery, termination and posting failure',async()=>{
  const engine=createEngine(FakeWorker)();
  const first=engine.call({op:'analyse'});
  let worker=FakeWorker.instances.at(-1);
  worker.reply({ok:true,value:42});
  assert.equal((await first).value,42);
  const a=engine.call({op:'analyse'}),b=engine.call({op:'level'});
  const settled=Promise.allSettled([a,b]);
  worker.onerror({message:'crash'});
  assert.ok((await settled).every(x=>x.status==='rejected'));
  assert.equal(worker.terminated,true);
  const next=engine.call({op:'analyse'});
  const replacement=FakeWorker.instances.at(-1);
  assert.notEqual(worker,replacement);
  replacement.reply({ok:true});
  await next;
  await assert.rejects(engine.call({fail:true}),/post failed/);
  const last=engine.call({op:'analyse'});
  const rejection=assert.rejects(last,/interrompu/);
  engine.terminate();
  await rejection;
});
const logic=await readFile(new URL('../supabase/functions/paypal-ipn/logic.js',import.meta.url),'utf8');
const {decide}=await import('data:text/javascript;base64,'+Buffer.from(logic).toString('base64'));
test('payment verification, recipient, amount and currency',()=>{
  const base={receiver_id:'merchant',custom:'12345678-1234-1234-1234-123456789abc',txn_type:'subscr_payment',payment_status:'Completed',mc_gross:'9.99',mc_currency:'EUR'};
  const check=(patch={},verified=true)=>decide(new URLSearchParams({...base,...patch}),verified,'merchant').action;
  assert.equal(check(),'extend');
  assert.equal(check({},false),null);
  assert.equal(check({receiver_id:'other'}),null);
  assert.equal(check({mc_gross:'0.01'}),null);
  assert.equal(check({mc_currency:'USD'}),null);
  assert.equal(check({payment_status:'Pending'}),null);
});
