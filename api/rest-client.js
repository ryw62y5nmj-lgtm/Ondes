export function createRestClient(base,tokenProvider){
 const root=new URL(base);if(root.protocol!=='https:')throw new Error('HTTPS requis');
 if(root.username||root.password||root.search||root.hash)throw new Error('URL invalide');
 const request=async(path,payload,signal)=>{
 const token=await tokenProvider();if(!token)throw new Error('Session requise');
 const response=await fetch(root.href.replace(/\/$/,'')+'/api/v2/'+path,{method:payload===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload),signal});
 if(!response.ok)throw new Error('API Ondes : '+response.status);
 return response.json();
 };
 return Object.freeze({analyze:(p,s)=>request('analyze',p,s),automix:(p,s)=>request('automix',p,s),grandmix:(p,s)=>request('grandmix',p,s),capabilities:s=>request('capabilities',undefined,s)});
}
