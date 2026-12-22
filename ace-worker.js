import {hybridRender} from './ace-dsp.js?v=1';
self.onmessage=({data})=>{
  try{
    if(data.op!=='hybrid')throw Error('Unknown ACE DSP operation');
    const r=hybridRender(data);
    self.postMessage({id:data.id,ok:true,...r},r.accepted?[r.L.buffer,r.R.buffer]:[]);
  }catch(e){self.postMessage({id:data.id,ok:false,error:String(e.message||e)})}
};
