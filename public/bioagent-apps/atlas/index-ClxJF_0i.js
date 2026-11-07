(function(){const a=document.createElement("link").relList;if(a&&a.supports&&a.supports("modulepreload"))return;for(const c of document.querySelectorAll('link[rel="modulepreload"]'))o(c);new MutationObserver(c=>{for(const u of c)if(u.type==="childList")for(const p of u.addedNodes)p.tagName==="LINK"&&p.rel==="modulepreload"&&o(p)}).observe(document,{childList:!0,subtree:!0});function s(c){const u={};return c.integrity&&(u.integrity=c.integrity),c.referrerPolicy&&(u.referrerPolicy=c.referrerPolicy),c.crossOrigin==="use-credentials"?u.credentials="include":c.crossOrigin==="anonymous"?u.credentials="omit":u.credentials="same-origin",u}function o(c){if(c.ep)return;c.ep=!0;const u=s(c);fetch(c.href,u)}})();var Yd={exports:{}},dr={};var sg;function h0(){if(sg)return dr;sg=1;var t=Symbol.for("react.transitional.element"),a=Symbol.for("react.fragment");function s(o,c,u){var p=null;if(u!==void 0&&(p=""+u),c.key!==void 0&&(p=""+c.key),"key"in c){u={};for(var f in c)f!=="key"&&(u[f]=c[f])}else u=c;return c=u.ref,{$$typeof:t,type:o,key:p,ref:c!==void 0?c:null,props:u}}return dr.Fragment=a,dr.jsx=s,dr.jsxs=s,dr}var rg;function f0(){return rg||(rg=1,Yd.exports=h0()),Yd.exports}var r=f0(),Or=class{constructor(){this.listeners=new Set,this.subscribe=this.subscribe.bind(this)}subscribe(t){return this.listeners.add(t),this.onSubscribe(),()=>{this.listeners.delete(t),this.onUnsubscribe()}}hasListeners(){return this.listeners.size>0}onSubscribe(){}onUnsubscribe(){}},ri=typeof window>"u"||"Deno"in globalThis;function Tt(){}function m0(t,a){return typeof t=="function"?t(a):t}function yu(t){return typeof t=="number"&&t>=0&&t!==1/0}function Ux(t,a){return Math.max(t+(a||0)-Date.now(),0)}function Ra(t,a){return typeof t=="function"?t(a):t}function en(t,a){return typeof t=="function"?t(a):t}function lg(t,a){const{type:s="all",exact:o,fetchStatus:c,predicate:u,queryKey:p,stale:f}=t;if(p){if(o){if(a.queryHash!==Ku(p,a.options))return!1}else if(!jr(a.queryKey,p))return!1}if(s!=="all"){const g=a.isActive();if(s==="active"&&!g||s==="inactive"&&g)return!1}return!(typeof f=="boolean"&&a.isStale()!==f||c&&c!==a.state.fetchStatus||u&&!u(a))}function og(t,a){const{exact:s,status:o,predicate:c,mutationKey:u}=t;if(u){if(!a.options.mutationKey)return!1;if(s){if(Sr(a.options.mutationKey)!==Sr(u))return!1}else if(!jr(a.options.mutationKey,u))return!1}return!(o&&a.state.status!==o||c&&!c(a))}function Ku(t,a){return(a?.queryKeyHashFn||Sr)(t)}function Sr(t){return JSON.stringify(t,(a,s)=>vu(s)?Object.keys(s).sort().reduce((o,c)=>(o[c]=s[c],o),{}):s)}function jr(t,a){return t===a?!0:typeof t!=typeof a?!1:t&&a&&typeof t=="object"&&typeof a=="object"?Object.keys(a).every(s=>jr(t[s],a[s])):!1}function Gx(t,a){if(t===a)return t;const s=cg(t)&&cg(a);if(s||vu(t)&&vu(a)){const o=s?t:Object.keys(t),c=o.length,u=s?a:Object.keys(a),p=u.length,f=s?[]:{},g=new Set(o);let m=0;for(let x=0;x<p;x++){const _=s?x:u[x];(!s&&g.has(_)||s)&&t[_]===void 0&&a[_]===void 0?(f[_]=void 0,m++):(f[_]=Gx(t[_],a[_]),f[_]===t[_]&&t[_]!==void 0&&m++)}return c===p&&m===c?t:f}return a}function _u(t,a){if(!a||Object.keys(t).length!==Object.keys(a).length)return!1;for(const s in t)if(t[s]!==a[s])return!1;return!0}function cg(t){return Array.isArray(t)&&t.length===Object.keys(t).length}function vu(t){if(!dg(t))return!1;const a=t.constructor;if(a===void 0)return!0;const s=a.prototype;return!(!dg(s)||!s.hasOwnProperty("isPrototypeOf")||Object.getPrototypeOf(t)!==Object.prototype)}function dg(t){return Object.prototype.toString.call(t)==="[object Object]"}function g0(t){return new Promise(a=>{setTimeout(a,t)})}function wu(t,a,s){return typeof s.structuralSharing=="function"?s.structuralSharing(t,a):s.structuralSharing!==!1?Gx(t,a):a}function x0(t,a,s=0){const o=[...t,a];return s&&o.length>s?o.slice(1):o}function b0(t,a,s=0){const o=[a,...t];return s&&o.length>s?o.slice(0,-1):o}var Qu=Symbol();function Hx(t,a){return!t.queryFn&&a?.initialPromise?()=>a.initialPromise:!t.queryFn||t.queryFn===Qu?()=>Promise.reject(new Error(`Missing queryFn: '${t.queryHash}'`)):t.queryFn}function y0(t,a){return typeof t=="function"?t(...a):!!t}var _0=class extends Or{#t;#e;#n;constructor(){super(),this.#n=t=>{if(!ri&&window.addEventListener){const a=()=>t();return window.addEventListener("visibilitychange",a,!1),()=>{window.removeEventListener("visibilitychange",a)}}}}onSubscribe(){this.#e||this.setEventListener(this.#n)}onUnsubscribe(){this.hasListeners()||(this.#e?.(),this.#e=void 0)}setEventListener(t){this.#n=t,this.#e?.(),this.#e=t(a=>{typeof a=="boolean"?this.setFocused(a):this.onFocus()})}setFocused(t){this.#t!==t&&(this.#t=t,this.onFocus())}onFocus(){const t=this.isFocused();this.listeners.forEach(a=>{a(t)})}isFocused(){return typeof this.#t=="boolean"?this.#t:globalThis.document?.visibilityState!=="hidden"}},Xu=new _0,v0=class extends Or{#t=!0;#e;#n;constructor(){super(),this.#n=t=>{if(!ri&&window.addEventListener){const a=()=>t(!0),s=()=>t(!1);return window.addEventListener("online",a,!1),window.addEventListener("offline",s,!1),()=>{window.removeEventListener("online",a),window.removeEventListener("offline",s)}}}}onSubscribe(){this.#e||this.setEventListener(this.#n)}onUnsubscribe(){this.hasListeners()||(this.#e?.(),this.#e=void 0)}setEventListener(t){this.#n=t,this.#e?.(),this.#e=t(this.setOnline.bind(this))}setOnline(t){this.#t!==t&&(this.#t=t,this.listeners.forEach(s=>{s(t)}))}isOnline(){return this.#t}},lo=new v0;function Cu(){let t,a;const s=new Promise((c,u)=>{t=c,a=u});s.status="pending",s.catch(()=>{});function o(c){Object.assign(s,c),delete s.resolve,delete s.reject}return s.resolve=c=>{o({status:"fulfilled",value:c}),t(c)},s.reject=c=>{o({status:"rejected",reason:c}),a(c)},s}function w0(t){return Math.min(1e3*2**t,3e4)}function $x(t){return(t??"online")==="online"?lo.isOnline():!0}var Ix=class extends Error{constructor(t){super("CancelledError"),this.revert=t?.revert,this.silent=t?.silent}};function Zd(t){return t instanceof Ix}function Vx(t){let a=!1,s=0,o=!1,c;const u=Cu(),p=T=>{o||(w(new Ix(T)),t.abort?.())},f=()=>{a=!0},g=()=>{a=!1},m=()=>Xu.isFocused()&&(t.networkMode==="always"||lo.isOnline())&&t.canRun(),x=()=>$x(t.networkMode)&&t.canRun(),_=T=>{o||(o=!0,t.onSuccess?.(T),c?.(),u.resolve(T))},w=T=>{o||(o=!0,t.onError?.(T),c?.(),u.reject(T))},v=()=>new Promise(T=>{c=U=>{(o||m())&&T(U)},t.onPause?.()}).then(()=>{c=void 0,o||t.onContinue?.()}),R=()=>{if(o)return;let T;const U=s===0?t.initialPromise:void 0;try{T=U??t.fn()}catch(C){T=Promise.reject(C)}Promise.resolve(T).then(_).catch(C=>{if(o)return;const z=t.retry??(ri?0:3),Y=t.retryDelay??w0,D=typeof Y=="function"?Y(s,C):Y,F=z===!0||typeof z=="number"&&s<z||typeof z=="function"&&z(s,C);if(a||!F){w(C);return}s++,t.onFail?.(s,C),g0(D).then(()=>m()?void 0:v()).then(()=>{a?w(C):R()})})};return{promise:u,cancel:p,continue:()=>(c?.(),u),cancelRetry:f,continueRetry:g,canStart:x,start:()=>(x()?R():v().then(R),u)}}var C0=t=>setTimeout(t,0);function E0(){let t=[],a=0,s=f=>{f()},o=f=>{f()},c=C0;const u=f=>{a?t.push(f):c(()=>{s(f)})},p=()=>{const f=t;t=[],f.length&&c(()=>{o(()=>{f.forEach(g=>{s(g)})})})};return{batch:f=>{let g;a++;try{g=f()}finally{a--,a||p()}return g},batchCalls:f=>(...g)=>{u(()=>{f(...g)})},schedule:u,setNotifyFunction:f=>{s=f},setBatchNotifyFunction:f=>{o=f},setScheduler:f=>{c=f}}}var gt=E0(),Yx=class{#t;destroy(){this.clearGcTimeout()}scheduleGc(){this.clearGcTimeout(),yu(this.gcTime)&&(this.#t=setTimeout(()=>{this.optionalRemove()},this.gcTime))}updateGcTime(t){this.gcTime=Math.max(this.gcTime||0,t??(ri?1/0:300*1e3))}clearGcTimeout(){this.#t&&(clearTimeout(this.#t),this.#t=void 0)}},S0=class extends Yx{#t;#e;#n;#a;#i;#l;#r;constructor(t){super(),this.#r=!1,this.#l=t.defaultOptions,this.setOptions(t.options),this.observers=[],this.#a=t.client,this.#n=this.#a.getQueryCache(),this.queryKey=t.queryKey,this.queryHash=t.queryHash,this.#t=j0(this.options),this.state=t.state??this.#t,this.scheduleGc()}get meta(){return this.options.meta}get promise(){return this.#i?.promise}setOptions(t){this.options={...this.#l,...t},this.updateGcTime(this.options.gcTime)}optionalRemove(){!this.observers.length&&this.state.fetchStatus==="idle"&&this.#n.remove(this)}setData(t,a){const s=wu(this.state.data,t,this.options);return this.#s({data:s,type:"success",dataUpdatedAt:a?.updatedAt,manual:a?.manual}),s}setState(t,a){this.#s({type:"setState",state:t,setStateOptions:a})}cancel(t){const a=this.#i?.promise;return this.#i?.cancel(t),a?a.then(Tt).catch(Tt):Promise.resolve()}destroy(){super.destroy(),this.cancel({silent:!0})}reset(){this.destroy(),this.setState(this.#t)}isActive(){return this.observers.some(t=>en(t.options.enabled,this)!==!1)}isDisabled(){return this.getObserversCount()>0?!this.isActive():this.options.queryFn===Qu||this.state.dataUpdateCount+this.state.errorUpdateCount===0}isStatic(){return this.getObserversCount()>0?this.observers.some(t=>Ra(t.options.staleTime,this)==="static"):!1}isStale(){return this.getObserversCount()>0?this.observers.some(t=>t.getCurrentResult().isStale):this.state.data===void 0||this.state.isInvalidated}isStaleByTime(t=0){return this.state.data===void 0?!0:t==="static"?!1:this.state.isInvalidated?!0:!Ux(this.state.dataUpdatedAt,t)}onFocus(){this.observers.find(a=>a.shouldFetchOnWindowFocus())?.refetch({cancelRefetch:!1}),this.#i?.continue()}onOnline(){this.observers.find(a=>a.shouldFetchOnReconnect())?.refetch({cancelRefetch:!1}),this.#i?.continue()}addObserver(t){this.observers.includes(t)||(this.observers.push(t),this.clearGcTimeout(),this.#n.notify({type:"observerAdded",query:this,observer:t}))}removeObserver(t){this.observers.includes(t)&&(this.observers=this.observers.filter(a=>a!==t),this.observers.length||(this.#i&&(this.#r?this.#i.cancel({revert:!0}):this.#i.cancelRetry()),this.scheduleGc()),this.#n.notify({type:"observerRemoved",query:this,observer:t}))}getObserversCount(){return this.observers.length}invalidate(){this.state.isInvalidated||this.#s({type:"invalidate"})}fetch(t,a){if(this.state.fetchStatus!=="idle"){if(this.state.data!==void 0&&a?.cancelRefetch)this.cancel({silent:!0});else if(this.#i)return this.#i.continueRetry(),this.#i.promise}if(t&&this.setOptions(t),!this.options.queryFn){const g=this.observers.find(m=>m.options.queryFn);g&&this.setOptions(g.options)}const s=new AbortController,o=g=>{Object.defineProperty(g,"signal",{enumerable:!0,get:()=>(this.#r=!0,s.signal)})},c=()=>{const g=Hx(this.options,a),x=(()=>{const _={client:this.#a,queryKey:this.queryKey,meta:this.meta};return o(_),_})();return this.#r=!1,this.options.persister?this.options.persister(g,x,this):g(x)},p=(()=>{const g={fetchOptions:a,options:this.options,queryKey:this.queryKey,client:this.#a,state:this.state,fetchFn:c};return o(g),g})();this.options.behavior?.onFetch(p,this),this.#e=this.state,(this.state.fetchStatus==="idle"||this.state.fetchMeta!==p.fetchOptions?.meta)&&this.#s({type:"fetch",meta:p.fetchOptions?.meta});const f=g=>{Zd(g)&&g.silent||this.#s({type:"error",error:g}),Zd(g)||(this.#n.config.onError?.(g,this),this.#n.config.onSettled?.(this.state.data,g,this)),this.scheduleGc()};return this.#i=Vx({initialPromise:a?.initialPromise,fn:p.fetchFn,abort:s.abort.bind(s),onSuccess:g=>{if(g===void 0){f(new Error(`${this.queryHash} data is undefined`));return}try{this.setData(g)}catch(m){f(m);return}this.#n.config.onSuccess?.(g,this),this.#n.config.onSettled?.(g,this.state.error,this),this.scheduleGc()},onError:f,onFail:(g,m)=>{this.#s({type:"failed",failureCount:g,error:m})},onPause:()=>{this.#s({type:"pause"})},onContinue:()=>{this.#s({type:"continue"})},retry:p.options.retry,retryDelay:p.options.retryDelay,networkMode:p.options.networkMode,canRun:()=>!0}),this.#i.start()}#s(t){const a=s=>{switch(t.type){case"failed":return{...s,fetchFailureCount:t.failureCount,fetchFailureReason:t.error};case"pause":return{...s,fetchStatus:"paused"};case"continue":return{...s,fetchStatus:"fetching"};case"fetch":return{...s,...Zx(s.data,this.options),fetchMeta:t.meta??null};case"success":return this.#e=void 0,{...s,data:t.data,dataUpdateCount:s.dataUpdateCount+1,dataUpdatedAt:t.dataUpdatedAt??Date.now(),error:null,isInvalidated:!1,status:"success",...!t.manual&&{fetchStatus:"idle",fetchFailureCount:0,fetchFailureReason:null}};case"error":const o=t.error;return Zd(o)&&o.revert&&this.#e?{...this.#e,fetchStatus:"idle"}:{...s,error:o,errorUpdateCount:s.errorUpdateCount+1,errorUpdatedAt:Date.now(),fetchFailureCount:s.fetchFailureCount+1,fetchFailureReason:o,fetchStatus:"idle",status:"error"};case"invalidate":return{...s,isInvalidated:!0};case"setState":return{...s,...t.state}}};this.state=a(this.state),gt.batch(()=>{this.observers.forEach(s=>{s.onQueryUpdate()}),this.#n.notify({query:this,type:"updated",action:t})})}};function Zx(t,a){return{fetchFailureCount:0,fetchFailureReason:null,fetchStatus:$x(a.networkMode)?"fetching":"paused",...t===void 0&&{error:null,status:"pending"}}}function j0(t){const a=typeof t.initialData=="function"?t.initialData():t.initialData,s=a!==void 0,o=s?typeof t.initialDataUpdatedAt=="function"?t.initialDataUpdatedAt():t.initialDataUpdatedAt:0;return{data:a,dataUpdateCount:0,dataUpdatedAt:s?o??Date.now():0,error:null,errorUpdateCount:0,errorUpdatedAt:0,fetchFailureCount:0,fetchFailureReason:null,fetchMeta:null,isInvalidated:!1,status:s?"success":"pending",fetchStatus:"idle"}}var A0=class extends Or{constructor(t={}){super(),this.config=t,this.#t=new Map}#t;build(t,a,s){const o=a.queryKey,c=a.queryHash??Ku(o,a);let u=this.get(c);return u||(u=new S0({client:t,queryKey:o,queryHash:c,options:t.defaultQueryOptions(a),state:s,defaultOptions:t.getQueryDefaults(o)}),this.add(u)),u}add(t){this.#t.has(t.queryHash)||(this.#t.set(t.queryHash,t),this.notify({type:"added",query:t}))}remove(t){const a=this.#t.get(t.queryHash);a&&(t.destroy(),a===t&&this.#t.delete(t.queryHash),this.notify({type:"removed",query:t}))}clear(){gt.batch(()=>{this.getAll().forEach(t=>{this.remove(t)})})}get(t){return this.#t.get(t)}getAll(){return[...this.#t.values()]}find(t){const a={exact:!0,...t};return this.getAll().find(s=>lg(a,s))}findAll(t={}){const a=this.getAll();return Object.keys(t).length>0?a.filter(s=>lg(t,s)):a}notify(t){gt.batch(()=>{this.listeners.forEach(a=>{a(t)})})}onFocus(){gt.batch(()=>{this.getAll().forEach(t=>{t.onFocus()})})}onOnline(){gt.batch(()=>{this.getAll().forEach(t=>{t.onOnline()})})}},N0=class extends Yx{#t;#e;#n;constructor(t){super(),this.mutationId=t.mutationId,this.#e=t.mutationCache,this.#t=[],this.state=t.state||k0(),this.setOptions(t.options),this.scheduleGc()}setOptions(t){this.options=t,this.updateGcTime(this.options.gcTime)}get meta(){return this.options.meta}addObserver(t){this.#t.includes(t)||(this.#t.push(t),this.clearGcTimeout(),this.#e.notify({type:"observerAdded",mutation:this,observer:t}))}removeObserver(t){this.#t=this.#t.filter(a=>a!==t),this.scheduleGc(),this.#e.notify({type:"observerRemoved",mutation:this,observer:t})}optionalRemove(){this.#t.length||(this.state.status==="pending"?this.scheduleGc():this.#e.remove(this))}continue(){return this.#n?.continue()??this.execute(this.state.variables)}async execute(t){const a=()=>{this.#a({type:"continue"})};this.#n=Vx({fn:()=>this.options.mutationFn?this.options.mutationFn(t):Promise.reject(new Error("No mutationFn found")),onFail:(c,u)=>{this.#a({type:"failed",failureCount:c,error:u})},onPause:()=>{this.#a({type:"pause"})},onContinue:a,retry:this.options.retry??0,retryDelay:this.options.retryDelay,networkMode:this.options.networkMode,canRun:()=>this.#e.canRun(this)});const s=this.state.status==="pending",o=!this.#n.canStart();try{if(s)a();else{this.#a({type:"pending",variables:t,isPaused:o}),await this.#e.config.onMutate?.(t,this);const u=await this.options.onMutate?.(t);u!==this.state.context&&this.#a({type:"pending",context:u,variables:t,isPaused:o})}const c=await this.#n.start();return await this.#e.config.onSuccess?.(c,t,this.state.context,this),await this.options.onSuccess?.(c,t,this.state.context),await this.#e.config.onSettled?.(c,null,this.state.variables,this.state.context,this),await this.options.onSettled?.(c,null,t,this.state.context),this.#a({type:"success",data:c}),c}catch(c){try{throw await this.#e.config.onError?.(c,t,this.state.context,this),await this.options.onError?.(c,t,this.state.context),await this.#e.config.onSettled?.(void 0,c,this.state.variables,this.state.context,this),await this.options.onSettled?.(void 0,c,t,this.state.context),c}finally{this.#a({type:"error",error:c})}}finally{this.#e.runNext(this)}}#a(t){const a=s=>{switch(t.type){case"failed":return{...s,failureCount:t.failureCount,failureReason:t.error};case"pause":return{...s,isPaused:!0};case"continue":return{...s,isPaused:!1};case"pending":return{...s,context:t.context,data:void 0,failureCount:0,failureReason:null,error:null,isPaused:t.isPaused,status:"pending",variables:t.variables,submittedAt:Date.now()};case"success":return{...s,data:t.data,failureCount:0,failureReason:null,error:null,status:"success",isPaused:!1};case"error":return{...s,data:void 0,error:t.error,failureCount:s.failureCount+1,failureReason:t.error,isPaused:!1,status:"error"}}};this.state=a(this.state),gt.batch(()=>{this.#t.forEach(s=>{s.onMutationUpdate(t)}),this.#e.notify({mutation:this,type:"updated",action:t})})}};function k0(){return{context:void 0,data:void 0,error:null,failureCount:0,failureReason:null,isPaused:!1,status:"idle",variables:void 0,submittedAt:0}}var R0=class extends Or{constructor(t={}){super(),this.config=t,this.#t=new Set,this.#e=new Map,this.#n=0}#t;#e;#n;build(t,a,s){const o=new N0({mutationCache:this,mutationId:++this.#n,options:t.defaultMutationOptions(a),state:s});return this.add(o),o}add(t){this.#t.add(t);const a=Wl(t);if(typeof a=="string"){const s=this.#e.get(a);s?s.push(t):this.#e.set(a,[t])}this.notify({type:"added",mutation:t})}remove(t){if(this.#t.delete(t)){const a=Wl(t);if(typeof a=="string"){const s=this.#e.get(a);if(s)if(s.length>1){const o=s.indexOf(t);o!==-1&&s.splice(o,1)}else s[0]===t&&this.#e.delete(a)}}this.notify({type:"removed",mutation:t})}canRun(t){const a=Wl(t);if(typeof a=="string"){const o=this.#e.get(a)?.find(c=>c.state.status==="pending");return!o||o===t}else return!0}runNext(t){const a=Wl(t);return typeof a=="string"?this.#e.get(a)?.find(o=>o!==t&&o.state.isPaused)?.continue()??Promise.resolve():Promise.resolve()}clear(){gt.batch(()=>{this.#t.forEach(t=>{this.notify({type:"removed",mutation:t})}),this.#t.clear(),this.#e.clear()})}getAll(){return Array.from(this.#t)}find(t){const a={exact:!0,...t};return this.getAll().find(s=>og(a,s))}findAll(t={}){return this.getAll().filter(a=>og(t,a))}notify(t){gt.batch(()=>{this.listeners.forEach(a=>{a(t)})})}resumePausedMutations(){const t=this.getAll().filter(a=>a.state.isPaused);return gt.batch(()=>Promise.all(t.map(a=>a.continue().catch(Tt))))}};function Wl(t){return t.options.scope?.id}function ug(t){return{onFetch:(a,s)=>{const o=a.options,c=a.fetchOptions?.meta?.fetchMore?.direction,u=a.state.data?.pages||[],p=a.state.data?.pageParams||[];let f={pages:[],pageParams:[]},g=0;const m=async()=>{let x=!1;const _=R=>{Object.defineProperty(R,"signal",{enumerable:!0,get:()=>(a.signal.aborted?x=!0:a.signal.addEventListener("abort",()=>{x=!0}),a.signal)})},w=Hx(a.options,a.fetchOptions),v=async(R,T,U)=>{if(x)return Promise.reject();if(T==null&&R.pages.length)return Promise.resolve(R);const z=(()=>{const Z={client:a.client,queryKey:a.queryKey,pageParam:T,direction:U?"backward":"forward",meta:a.options.meta};return _(Z),Z})(),Y=await w(z),{maxPages:D}=a.options,F=U?b0:x0;return{pages:F(R.pages,Y,D),pageParams:F(R.pageParams,T,D)}};if(c&&u.length){const R=c==="backward",T=R?T0:pg,U={pages:u,pageParams:p},C=T(o,U);f=await v(U,C,R)}else{const R=t??u.length;do{const T=g===0?p[0]??o.initialPageParam:pg(o,f);if(g>0&&T==null)break;f=await v(f,T),g++}while(g<R)}return f};a.options.persister?a.fetchFn=()=>a.options.persister?.(m,{client:a.client,queryKey:a.queryKey,meta:a.options.meta,signal:a.signal},s):a.fetchFn=m}}}function pg(t,{pages:a,pageParams:s}){const o=a.length-1;return a.length>0?t.getNextPageParam(a[o],a,s[o],s):void 0}function T0(t,{pages:a,pageParams:s}){return a.length>0?t.getPreviousPageParam?.(a[0],a,s[0],s):void 0}var D0=class{#t;#e;#n;#a;#i;#l;#r;#s;constructor(t={}){this.#t=t.queryCache||new A0,this.#e=t.mutationCache||new R0,this.#n=t.defaultOptions||{},this.#a=new Map,this.#i=new Map,this.#l=0}mount(){this.#l++,this.#l===1&&(this.#r=Xu.subscribe(async t=>{t&&(await this.resumePausedMutations(),this.#t.onFocus())}),this.#s=lo.subscribe(async t=>{t&&(await this.resumePausedMutations(),this.#t.onOnline())}))}unmount(){this.#l--,this.#l===0&&(this.#r?.(),this.#r=void 0,this.#s?.(),this.#s=void 0)}isFetching(t){return this.#t.findAll({...t,fetchStatus:"fetching"}).length}isMutating(t){return this.#e.findAll({...t,status:"pending"}).length}getQueryData(t){const a=this.defaultQueryOptions({queryKey:t});return this.#t.get(a.queryHash)?.state.data}ensureQueryData(t){const a=this.defaultQueryOptions(t),s=this.#t.build(this,a),o=s.state.data;return o===void 0?this.fetchQuery(t):(t.revalidateIfStale&&s.isStaleByTime(Ra(a.staleTime,s))&&this.prefetchQuery(a),Promise.resolve(o))}getQueriesData(t){return this.#t.findAll(t).map(({queryKey:a,state:s})=>{const o=s.data;return[a,o]})}setQueryData(t,a,s){const o=this.defaultQueryOptions({queryKey:t}),u=this.#t.get(o.queryHash)?.state.data,p=m0(a,u);if(p!==void 0)return this.#t.build(this,o).setData(p,{...s,manual:!0})}setQueriesData(t,a,s){return gt.batch(()=>this.#t.findAll(t).map(({queryKey:o})=>[o,this.setQueryData(o,a,s)]))}getQueryState(t){const a=this.defaultQueryOptions({queryKey:t});return this.#t.get(a.queryHash)?.state}removeQueries(t){const a=this.#t;gt.batch(()=>{a.findAll(t).forEach(s=>{a.remove(s)})})}resetQueries(t,a){const s=this.#t;return gt.batch(()=>(s.findAll(t).forEach(o=>{o.reset()}),this.refetchQueries({type:"active",...t},a)))}cancelQueries(t,a={}){const s={revert:!0,...a},o=gt.batch(()=>this.#t.findAll(t).map(c=>c.cancel(s)));return Promise.all(o).then(Tt).catch(Tt)}invalidateQueries(t,a={}){return gt.batch(()=>(this.#t.findAll(t).forEach(s=>{s.invalidate()}),t?.refetchType==="none"?Promise.resolve():this.refetchQueries({...t,type:t?.refetchType??t?.type??"active"},a)))}refetchQueries(t,a={}){const s={...a,cancelRefetch:a.cancelRefetch??!0},o=gt.batch(()=>this.#t.findAll(t).filter(c=>!c.isDisabled()&&!c.isStatic()).map(c=>{let u=c.fetch(void 0,s);return s.throwOnError||(u=u.catch(Tt)),c.state.fetchStatus==="paused"?Promise.resolve():u}));return Promise.all(o).then(Tt)}fetchQuery(t){const a=this.defaultQueryOptions(t);a.retry===void 0&&(a.retry=!1);const s=this.#t.build(this,a);return s.isStaleByTime(Ra(a.staleTime,s))?s.fetch(a):Promise.resolve(s.state.data)}prefetchQuery(t){return this.fetchQuery(t).then(Tt).catch(Tt)}fetchInfiniteQuery(t){return t.behavior=ug(t.pages),this.fetchQuery(t)}prefetchInfiniteQuery(t){return this.fetchInfiniteQuery(t).then(Tt).catch(Tt)}ensureInfiniteQueryData(t){return t.behavior=ug(t.pages),this.ensureQueryData(t)}resumePausedMutations(){return lo.isOnline()?this.#e.resumePausedMutations():Promise.resolve()}getQueryCache(){return this.#t}getMutationCache(){return this.#e}getDefaultOptions(){return this.#n}setDefaultOptions(t){this.#n=t}setQueryDefaults(t,a){this.#a.set(Sr(t),{queryKey:t,defaultOptions:a})}getQueryDefaults(t){const a=[...this.#a.values()],s={};return a.forEach(o=>{jr(t,o.queryKey)&&Object.assign(s,o.defaultOptions)}),s}setMutationDefaults(t,a){this.#i.set(Sr(t),{mutationKey:t,defaultOptions:a})}getMutationDefaults(t){const a=[...this.#i.values()],s={};return a.forEach(o=>{jr(t,o.mutationKey)&&Object.assign(s,o.defaultOptions)}),s}defaultQueryOptions(t){if(t._defaulted)return t;const a={...this.#n.queries,...this.getQueryDefaults(t.queryKey),...t,_defaulted:!0};return a.queryHash||(a.queryHash=Ku(a.queryKey,a)),a.refetchOnReconnect===void 0&&(a.refetchOnReconnect=a.networkMode!=="always"),a.throwOnError===void 0&&(a.throwOnError=!!a.suspense),!a.networkMode&&a.persister&&(a.networkMode="offlineFirst"),a.queryFn===Qu&&(a.enabled=!1),a}defaultMutationOptions(t){return t?._defaulted?t:{...this.#n.mutations,...t?.mutationKey&&this.getMutationDefaults(t.mutationKey),...t,_defaulted:!0}}clear(){this.#t.clear(),this.#e.clear()}},Kx=class extends Or{constructor(t,a){super(),this.options=a,this.#t=t,this.#s=null,this.#r=Cu(),this.options.experimental_prefetchInRender||this.#r.reject(new Error("experimental_prefetchInRender feature flag is not enabled")),this.bindMethods(),this.setOptions(a)}#t;#e=void 0;#n=void 0;#a=void 0;#i;#l;#r;#s;#m;#p;#h;#c;#d;#o;#f=new Set;bindMethods(){this.refetch=this.refetch.bind(this)}onSubscribe(){this.listeners.size===1&&(this.#e.addObserver(this),hg(this.#e,this.options)?this.#u():this.updateResult(),this.#y())}onUnsubscribe(){this.hasListeners()||this.destroy()}shouldFetchOnReconnect(){return Eu(this.#e,this.options,this.options.refetchOnReconnect)}shouldFetchOnWindowFocus(){return Eu(this.#e,this.options,this.options.refetchOnWindowFocus)}destroy(){this.listeners=new Set,this.#_(),this.#v(),this.#e.removeObserver(this)}setOptions(t){const a=this.options,s=this.#e;if(this.options=this.#t.defaultQueryOptions(t),this.options.enabled!==void 0&&typeof this.options.enabled!="boolean"&&typeof this.options.enabled!="function"&&typeof en(this.options.enabled,this.#e)!="boolean")throw new Error("Expected enabled to be a boolean or a callback that returns a boolean");this.#w(),this.#e.setOptions(this.options),a._defaulted&&!_u(this.options,a)&&this.#t.getQueryCache().notify({type:"observerOptionsUpdated",query:this.#e,observer:this});const o=this.hasListeners();o&&fg(this.#e,s,this.options,a)&&this.#u(),this.updateResult(),o&&(this.#e!==s||en(this.options.enabled,this.#e)!==en(a.enabled,this.#e)||Ra(this.options.staleTime,this.#e)!==Ra(a.staleTime,this.#e))&&this.#g();const c=this.#x();o&&(this.#e!==s||en(this.options.enabled,this.#e)!==en(a.enabled,this.#e)||c!==this.#o)&&this.#b(c)}getOptimisticResult(t){const a=this.#t.getQueryCache().build(this.#t,t),s=this.createResult(a,t);return O0(this,s)&&(this.#a=s,this.#l=this.options,this.#i=this.#e.state),s}getCurrentResult(){return this.#a}trackResult(t,a){return new Proxy(t,{get:(s,o)=>(this.trackProp(o),a?.(o),Reflect.get(s,o))})}trackProp(t){this.#f.add(t)}getCurrentQuery(){return this.#e}refetch({...t}={}){return this.fetch({...t})}fetchOptimistic(t){const a=this.#t.defaultQueryOptions(t),s=this.#t.getQueryCache().build(this.#t,a);return s.fetch().then(()=>this.createResult(s,a))}fetch(t){return this.#u({...t,cancelRefetch:t.cancelRefetch??!0}).then(()=>(this.updateResult(),this.#a))}#u(t){this.#w();let a=this.#e.fetch(this.options,t);return t?.throwOnError||(a=a.catch(Tt)),a}#g(){this.#_();const t=Ra(this.options.staleTime,this.#e);if(ri||this.#a.isStale||!yu(t))return;const s=Ux(this.#a.dataUpdatedAt,t)+1;this.#c=setTimeout(()=>{this.#a.isStale||this.updateResult()},s)}#x(){return(typeof this.options.refetchInterval=="function"?this.options.refetchInterval(this.#e):this.options.refetchInterval)??!1}#b(t){this.#v(),this.#o=t,!(ri||en(this.options.enabled,this.#e)===!1||!yu(this.#o)||this.#o===0)&&(this.#d=setInterval(()=>{(this.options.refetchIntervalInBackground||Xu.isFocused())&&this.#u()},this.#o))}#y(){this.#g(),this.#b(this.#x())}#_(){this.#c&&(clearTimeout(this.#c),this.#c=void 0)}#v(){this.#d&&(clearInterval(this.#d),this.#d=void 0)}createResult(t,a){const s=this.#e,o=this.options,c=this.#a,u=this.#i,p=this.#l,g=t!==s?t.state:this.#n,{state:m}=t;let x={...m},_=!1,w;if(a._optimisticResults){const O=this.hasListeners(),j=!O&&hg(t,a),k=O&&fg(t,s,a,o);(j||k)&&(x={...x,...Zx(m.data,t.options)}),a._optimisticResults==="isRestoring"&&(x.fetchStatus="idle")}let{error:v,errorUpdatedAt:R,status:T}=x;w=x.data;let U=!1;if(a.placeholderData!==void 0&&w===void 0&&T==="pending"){let O;c?.isPlaceholderData&&a.placeholderData===p?.placeholderData?(O=c.data,U=!0):O=typeof a.placeholderData=="function"?a.placeholderData(this.#h?.state.data,this.#h):a.placeholderData,O!==void 0&&(T="success",w=wu(c?.data,O,a),_=!0)}if(a.select&&w!==void 0&&!U)if(c&&w===u?.data&&a.select===this.#m)w=this.#p;else try{this.#m=a.select,w=a.select(w),w=wu(c?.data,w,a),this.#p=w,this.#s=null}catch(O){this.#s=O}this.#s&&(v=this.#s,w=this.#p,R=Date.now(),T="error");const C=x.fetchStatus==="fetching",z=T==="pending",Y=T==="error",D=z&&C,F=w!==void 0,B={status:T,fetchStatus:x.fetchStatus,isPending:z,isSuccess:T==="success",isError:Y,isInitialLoading:D,isLoading:D,data:w,dataUpdatedAt:x.dataUpdatedAt,error:v,errorUpdatedAt:R,failureCount:x.fetchFailureCount,failureReason:x.fetchFailureReason,errorUpdateCount:x.errorUpdateCount,isFetched:x.dataUpdateCount>0||x.errorUpdateCount>0,isFetchedAfterMount:x.dataUpdateCount>g.dataUpdateCount||x.errorUpdateCount>g.errorUpdateCount,isFetching:C,isRefetching:C&&!z,isLoadingError:Y&&!F,isPaused:x.fetchStatus==="paused",isPlaceholderData:_,isRefetchError:Y&&F,isStale:Wu(t,a),refetch:this.refetch,promise:this.#r,isEnabled:en(a.enabled,t)!==!1};if(this.options.experimental_prefetchInRender){const O=H=>{B.status==="error"?H.reject(B.error):B.data!==void 0&&H.resolve(B.data)},j=()=>{const H=this.#r=B.promise=Cu();O(H)},k=this.#r;switch(k.status){case"pending":t.queryHash===s.queryHash&&O(k);break;case"fulfilled":(B.status==="error"||B.data!==k.value)&&j();break;case"rejected":(B.status!=="error"||B.error!==k.reason)&&j();break}}return B}updateResult(){const t=this.#a,a=this.createResult(this.#e,this.options);if(this.#i=this.#e.state,this.#l=this.options,this.#i.data!==void 0&&(this.#h=this.#e),_u(a,t))return;this.#a=a;const s=()=>{if(!t)return!0;const{notifyOnChangeProps:o}=this.options,c=typeof o=="function"?o():o;if(c==="all"||!c&&!this.#f.size)return!0;const u=new Set(c??this.#f);return this.options.throwOnError&&u.add("error"),Object.keys(this.#a).some(p=>{const f=p;return this.#a[f]!==t[f]&&u.has(f)})};this.#C({listeners:s()})}#w(){const t=this.#t.getQueryCache().build(this.#t,this.options);if(t===this.#e)return;const a=this.#e;this.#e=t,this.#n=t.state,this.hasListeners()&&(a?.removeObserver(this),t.addObserver(this))}onQueryUpdate(){this.updateResult(),this.hasListeners()&&this.#y()}#C(t){gt.batch(()=>{t.listeners&&this.listeners.forEach(a=>{a(this.#a)}),this.#t.getQueryCache().notify({query:this.#e,type:"observerResultsUpdated"})})}};function M0(t,a){return en(a.enabled,t)!==!1&&t.state.data===void 0&&!(t.state.status==="error"&&a.retryOnMount===!1)}function hg(t,a){return M0(t,a)||t.state.data!==void 0&&Eu(t,a,a.refetchOnMount)}function Eu(t,a,s){if(en(a.enabled,t)!==!1&&Ra(a.staleTime,t)!=="static"){const o=typeof s=="function"?s(t):s;return o==="always"||o!==!1&&Wu(t,a)}return!1}function fg(t,a,s,o){return(t!==a||en(o.enabled,t)===!1)&&(!s.suspense||t.state.status!=="error")&&Wu(t,s)}function Wu(t,a){return en(a.enabled,t)!==!1&&t.isStaleByTime(Ra(a.staleTime,t))}function O0(t,a){return!_u(t.getCurrentResult(),a)}var Kd={exports:{}},ye={};var mg;function L0(){if(mg)return ye;mg=1;var t=Symbol.for("react.transitional.element"),a=Symbol.for("react.portal"),s=Symbol.for("react.fragment"),o=Symbol.for("react.strict_mode"),c=Symbol.for("react.profiler"),u=Symbol.for("react.consumer"),p=Symbol.for("react.context"),f=Symbol.for("react.forward_ref"),g=Symbol.for("react.suspense"),m=Symbol.for("react.memo"),x=Symbol.for("react.lazy"),_=Symbol.iterator;function w(N){return N===null||typeof N!="object"?null:(N=_&&N[_]||N["@@iterator"],typeof N=="function"?N:null)}var v={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},R=Object.assign,T={};function U(N,X,ce){this.props=N,this.context=X,this.refs=T,this.updater=ce||v}U.prototype.isReactComponent={},U.prototype.setState=function(N,X){if(typeof N!="object"&&typeof N!="function"&&N!=null)throw Error("takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,N,X,"setState")},U.prototype.forceUpdate=function(N){this.updater.enqueueForceUpdate(this,N,"forceUpdate")};function C(){}C.prototype=U.prototype;function z(N,X,ce){this.props=N,this.context=X,this.refs=T,this.updater=ce||v}var Y=z.prototype=new C;Y.constructor=z,R(Y,U.prototype),Y.isPureReactComponent=!0;var D=Array.isArray,F={H:null,A:null,T:null,S:null},Z=Object.prototype.hasOwnProperty;function B(N,X,ce,re,ee,ve){return ce=ve.ref,{$$typeof:t,type:N,key:X,ref:ce!==void 0?ce:null,props:ve}}function O(N,X){return B(N.type,X,void 0,void 0,void 0,N.props)}function j(N){return typeof N=="object"&&N!==null&&N.$$typeof===t}function k(N){var X={"=":"=0",":":"=2"};return"$"+N.replace(/[=:]/g,function(ce){return X[ce]})}var H=/\/+/g;function ne(N,X){return typeof N=="object"&&N!==null&&N.key!=null?k(""+N.key):X.toString(36)}function ge(){}function de(N){switch(N.status){case"fulfilled":return N.value;case"rejected":throw N.reason;default:switch(typeof N.status=="string"?N.then(ge,ge):(N.status="pending",N.then(function(X){N.status==="pending"&&(N.status="fulfilled",N.value=X)},function(X){N.status==="pending"&&(N.status="rejected",N.reason=X)})),N.status){case"fulfilled":return N.value;case"rejected":throw N.reason}}throw N}function je(N,X,ce,re,ee){var ve=typeof N;(ve==="undefined"||ve==="boolean")&&(N=null);var be=!1;if(N===null)be=!0;else switch(ve){case"bigint":case"string":case"number":be=!0;break;case"object":switch(N.$$typeof){case t:case a:be=!0;break;case x:return be=N._init,je(be(N._payload),X,ce,re,ee)}}if(be)return ee=ee(N),be=re===""?"."+ne(N,0):re,D(ee)?(ce="",be!=null&&(ce=be.replace(H,"$&/")+"/"),je(ee,X,ce,"",function($e){return $e})):ee!=null&&(j(ee)&&(ee=O(ee,ce+(ee.key==null||N&&N.key===ee.key?"":(""+ee.key).replace(H,"$&/")+"/")+be)),X.push(ee)),1;be=0;var dt=re===""?".":re+":";if(D(N))for(var Ae=0;Ae<N.length;Ae++)re=N[Ae],ve=dt+ne(re,Ae),be+=je(re,X,ce,ve,ee);else if(Ae=w(N),typeof Ae=="function")for(N=Ae.call(N),Ae=0;!(re=N.next()).done;)re=re.value,ve=dt+ne(re,Ae++),be+=je(re,X,ce,ve,ee);else if(ve==="object"){if(typeof N.then=="function")return je(de(N),X,ce,re,ee);throw X=String(N),Error("Objects are not valid as a React child (found: "+(X==="[object Object]"?"object with keys {"+Object.keys(N).join(", ")+"}":X)+"). If you meant to render a collection of children, use an array instead.")}return be}function S(N,X,ce){if(N==null)return N;var re=[],ee=0;return je(N,re,"","",function(ve){return X.call(ce,ve,ee++)}),re}function $(N){if(N._status===-1){var X=N._result;X=X(),X.then(function(ce){(N._status===0||N._status===-1)&&(N._status=1,N._result=ce)},function(ce){(N._status===0||N._status===-1)&&(N._status=2,N._result=ce)}),N._status===-1&&(N._status=0,N._result=X)}if(N._status===1)return N._result.default;throw N._result}var W=typeof reportError=="function"?reportError:function(N){if(typeof window=="object"&&typeof window.ErrorEvent=="function"){var X=new window.ErrorEvent("error",{bubbles:!0,cancelable:!0,message:typeof N=="object"&&N!==null&&typeof N.message=="string"?String(N.message):String(N),error:N});if(!window.dispatchEvent(X))return}else if(typeof process=="object"&&typeof process.emit=="function"){process.emit("uncaughtException",N);return}console.error(N)};function he(){}return ye.Children={map:S,forEach:function(N,X,ce){S(N,function(){X.apply(this,arguments)},ce)},count:function(N){var X=0;return S(N,function(){X++}),X},toArray:function(N){return S(N,function(X){return X})||[]},only:function(N){if(!j(N))throw Error("React.Children.only expected to receive a single React element child.");return N}},ye.Component=U,ye.Fragment=s,ye.Profiler=c,ye.PureComponent=z,ye.StrictMode=o,ye.Suspense=g,ye.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE=F,ye.act=function(){throw Error("act(...) is not supported in production builds of React.")},ye.cache=function(N){return function(){return N.apply(null,arguments)}},ye.cloneElement=function(N,X,ce){if(N==null)throw Error("The argument must be a React element, but you passed "+N+".");var re=R({},N.props),ee=N.key,ve=void 0;if(X!=null)for(be in X.ref!==void 0&&(ve=void 0),X.key!==void 0&&(ee=""+X.key),X)!Z.call(X,be)||be==="key"||be==="__self"||be==="__source"||be==="ref"&&X.ref===void 0||(re[be]=X[be]);var be=arguments.length-2;if(be===1)re.children=ce;else if(1<be){for(var dt=Array(be),Ae=0;Ae<be;Ae++)dt[Ae]=arguments[Ae+2];re.children=dt}return B(N.type,ee,void 0,void 0,ve,re)},ye.createContext=function(N){return N={$$typeof:p,_currentValue:N,_currentValue2:N,_threadCount:0,Provider:null,Consumer:null},N.Provider=N,N.Consumer={$$typeof:u,_context:N},N},ye.createElement=function(N,X,ce){var re,ee={},ve=null;if(X!=null)for(re in X.key!==void 0&&(ve=""+X.key),X)Z.call(X,re)&&re!=="key"&&re!=="__self"&&re!=="__source"&&(ee[re]=X[re]);var be=arguments.length-2;if(be===1)ee.children=ce;else if(1<be){for(var dt=Array(be),Ae=0;Ae<be;Ae++)dt[Ae]=arguments[Ae+2];ee.children=dt}if(N&&N.defaultProps)for(re in be=N.defaultProps,be)ee[re]===void 0&&(ee[re]=be[re]);return B(N,ve,void 0,void 0,null,ee)},ye.createRef=function(){return{current:null}},ye.forwardRef=function(N){return{$$typeof:f,render:N}},ye.isValidElement=j,ye.lazy=function(N){return{$$typeof:x,_payload:{_status:-1,_result:N},_init:$}},ye.memo=function(N,X){return{$$typeof:m,type:N,compare:X===void 0?null:X}},ye.startTransition=function(N){var X=F.T,ce={};F.T=ce;try{var re=N(),ee=F.S;ee!==null&&ee(ce,re),typeof re=="object"&&re!==null&&typeof re.then=="function"&&re.then(he,W)}catch(ve){W(ve)}finally{F.T=X}},ye.unstable_useCacheRefresh=function(){return F.H.useCacheRefresh()},ye.use=function(N){return F.H.use(N)},ye.useActionState=function(N,X,ce){return F.H.useActionState(N,X,ce)},ye.useCallback=function(N,X){return F.H.useCallback(N,X)},ye.useContext=function(N){return F.H.useContext(N)},ye.useDebugValue=function(){},ye.useDeferredValue=function(N,X){return F.H.useDeferredValue(N,X)},ye.useEffect=function(N,X){return F.H.useEffect(N,X)},ye.useId=function(){return F.H.useId()},ye.useImperativeHandle=function(N,X,ce){return F.H.useImperativeHandle(N,X,ce)},ye.useInsertionEffect=function(N,X){return F.H.useInsertionEffect(N,X)},ye.useLayoutEffect=function(N,X){return F.H.useLayoutEffect(N,X)},ye.useMemo=function(N,X){return F.H.useMemo(N,X)},ye.useOptimistic=function(N,X){return F.H.useOptimistic(N,X)},ye.useReducer=function(N,X,ce){return F.H.useReducer(N,X,ce)},ye.useRef=function(N){return F.H.useRef(N)},ye.useState=function(N){return F.H.useState(N)},ye.useSyncExternalStore=function(N,X,ce){return F.H.useSyncExternalStore(N,X,ce)},ye.useTransition=function(){return F.H.useTransition()},ye.version="19.0.0",ye}var gg;function Ju(){return gg||(gg=1,Kd.exports=L0()),Kd.exports}var A=Ju(),Qx=A.createContext(void 0),ep=t=>{const a=A.useContext(Qx);if(!a)throw new Error("No QueryClient set, use QueryClientProvider to set one");return a},z0=({client:t,children:a})=>(A.useEffect(()=>(t.mount(),()=>{t.unmount()}),[t]),r.jsx(Qx.Provider,{value:t,children:a})),Xx=A.createContext(!1),B0=()=>A.useContext(Xx);Xx.Provider;function Wx(){let t=!1;return{clearReset:()=>{t=!1},reset:()=>{t=!0},isReset:()=>t}}var Jx=A.createContext(Wx()),F0=()=>A.useContext(Jx),P0=({children:t})=>{const[a]=A.useState(()=>Wx());return r.jsx(Jx.Provider,{value:a,children:typeof t=="function"?t(a):t})},q0=(t,a)=>{(t.suspense||t.throwOnError||t.experimental_prefetchInRender)&&(a.isReset()||(t.retryOnMount=!1))},U0=t=>{A.useEffect(()=>{t.clearReset()},[t])},G0=({result:t,errorResetBoundary:a,throwOnError:s,query:o,suspense:c})=>t.isError&&!a.isReset()&&!t.isFetching&&o&&(c&&t.data===void 0||y0(s,[t.error,o])),H0=(t,a)=>a.state.data===void 0,$0=t=>{if(t.suspense){const a=o=>o==="static"?o:Math.max(o??1e3,1e3),s=t.staleTime;t.staleTime=typeof s=="function"?(...o)=>a(s(...o)):a(s),typeof t.gcTime=="number"&&(t.gcTime=Math.max(t.gcTime,1e3))}},I0=(t,a)=>t.isLoading&&t.isFetching&&!a,V0=(t,a)=>t?.suspense&&a.isPending,xg=(t,a,s)=>a.fetchOptimistic(t).catch(()=>{s.clearReset()});function eb(t,a,s){const o=B0(),c=F0(),u=ep(),p=u.defaultQueryOptions(t);u.getDefaultOptions().queries?._experimental_beforeQuery?.(p),p._optimisticResults=o?"isRestoring":"optimistic",$0(p),q0(p,c),U0(c);const f=!u.getQueryCache().get(p.queryHash),[g]=A.useState(()=>new a(u,p)),m=g.getOptimisticResult(p),x=!o&&t.subscribed!==!1;if(A.useSyncExternalStore(A.useCallback(_=>{const w=x?g.subscribe(gt.batchCalls(_)):Tt;return g.updateResult(),w},[g,x]),()=>g.getCurrentResult(),()=>g.getCurrentResult()),A.useEffect(()=>{g.setOptions(p)},[p,g]),V0(p,m))throw xg(p,g,c);if(G0({result:m,errorResetBoundary:c,throwOnError:p.throwOnError,query:u.getQueryCache().get(p.queryHash),suspense:p.suspense}))throw m.error;return u.getDefaultOptions().queries?._experimental_afterQuery?.(p,m),p.experimental_prefetchInRender&&!ri&&I0(m,o)&&(f?xg(p,g,c):u.getQueryCache().get(p.queryHash)?.promise)?.catch(Tt).finally(()=>{g.updateResult()}),p.notifyOnChangeProps?m:g.trackResult(m)}function tb(t,a){return eb(t,Kx)}function nb(t,a){return eb({...t,enabled:!0,suspense:!0,throwOnError:H0,placeholderData:void 0},Kx)}var Qd={exports:{}},ur={},Xd={exports:{}},Wd={};var bg;function Y0(){return bg||(bg=1,(function(t){function a(S,$){var W=S.length;S.push($);e:for(;0<W;){var he=W-1>>>1,N=S[he];if(0<c(N,$))S[he]=$,S[W]=N,W=he;else break e}}function s(S){return S.length===0?null:S[0]}function o(S){if(S.length===0)return null;var $=S[0],W=S.pop();if(W!==$){S[0]=W;e:for(var he=0,N=S.length,X=N>>>1;he<X;){var ce=2*(he+1)-1,re=S[ce],ee=ce+1,ve=S[ee];if(0>c(re,W))ee<N&&0>c(ve,re)?(S[he]=ve,S[ee]=W,he=ee):(S[he]=re,S[ce]=W,he=ce);else if(ee<N&&0>c(ve,W))S[he]=ve,S[ee]=W,he=ee;else break e}}return $}function c(S,$){var W=S.sortIndex-$.sortIndex;return W!==0?W:S.id-$.id}if(t.unstable_now=void 0,typeof performance=="object"&&typeof performance.now=="function"){var u=performance;t.unstable_now=function(){return u.now()}}else{var p=Date,f=p.now();t.unstable_now=function(){return p.now()-f}}var g=[],m=[],x=1,_=null,w=3,v=!1,R=!1,T=!1,U=typeof setTimeout=="function"?setTimeout:null,C=typeof clearTimeout=="function"?clearTimeout:null,z=typeof setImmediate<"u"?setImmediate:null;function Y(S){for(var $=s(m);$!==null;){if($.callback===null)o(m);else if($.startTime<=S)o(m),$.sortIndex=$.expirationTime,a(g,$);else break;$=s(m)}}function D(S){if(T=!1,Y(S),!R)if(s(g)!==null)R=!0,de();else{var $=s(m);$!==null&&je(D,$.startTime-S)}}var F=!1,Z=-1,B=5,O=-1;function j(){return!(t.unstable_now()-O<B)}function k(){if(F){var S=t.unstable_now();O=S;var $=!0;try{e:{R=!1,T&&(T=!1,C(Z),Z=-1),v=!0;var W=w;try{t:{for(Y(S),_=s(g);_!==null&&!(_.expirationTime>S&&j());){var he=_.callback;if(typeof he=="function"){_.callback=null,w=_.priorityLevel;var N=he(_.expirationTime<=S);if(S=t.unstable_now(),typeof N=="function"){_.callback=N,Y(S),$=!0;break t}_===s(g)&&o(g),Y(S)}else o(g);_=s(g)}if(_!==null)$=!0;else{var X=s(m);X!==null&&je(D,X.startTime-S),$=!1}}break e}finally{_=null,w=W,v=!1}$=void 0}}finally{$?H():F=!1}}}var H;if(typeof z=="function")H=function(){z(k)};else if(typeof MessageChannel<"u"){var ne=new MessageChannel,ge=ne.port2;ne.port1.onmessage=k,H=function(){ge.postMessage(null)}}else H=function(){U(k,0)};function de(){F||(F=!0,H())}function je(S,$){Z=U(function(){S(t.unstable_now())},$)}t.unstable_IdlePriority=5,t.unstable_ImmediatePriority=1,t.unstable_LowPriority=4,t.unstable_NormalPriority=3,t.unstable_Profiling=null,t.unstable_UserBlockingPriority=2,t.unstable_cancelCallback=function(S){S.callback=null},t.unstable_continueExecution=function(){R||v||(R=!0,de())},t.unstable_forceFrameRate=function(S){0>S||125<S?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):B=0<S?Math.floor(1e3/S):5},t.unstable_getCurrentPriorityLevel=function(){return w},t.unstable_getFirstCallbackNode=function(){return s(g)},t.unstable_next=function(S){switch(w){case 1:case 2:case 3:var $=3;break;default:$=w}var W=w;w=$;try{return S()}finally{w=W}},t.unstable_pauseExecution=function(){},t.unstable_requestPaint=function(){},t.unstable_runWithPriority=function(S,$){switch(S){case 1:case 2:case 3:case 4:case 5:break;default:S=3}var W=w;w=S;try{return $()}finally{w=W}},t.unstable_scheduleCallback=function(S,$,W){var he=t.unstable_now();switch(typeof W=="object"&&W!==null?(W=W.delay,W=typeof W=="number"&&0<W?he+W:he):W=he,S){case 1:var N=-1;break;case 2:N=250;break;case 5:N=1073741823;break;case 4:N=1e4;break;default:N=5e3}return N=W+N,S={id:x++,callback:$,priorityLevel:S,startTime:W,expirationTime:N,sortIndex:-1},W>he?(S.sortIndex=W,a(m,S),s(g)===null&&S===s(m)&&(T?(C(Z),Z=-1):T=!0,je(D,W-he))):(S.sortIndex=N,a(g,S),R||v||(R=!0,de())),S},t.unstable_shouldYield=j,t.unstable_wrapCallback=function(S){var $=w;return function(){var W=w;w=$;try{return S.apply(this,arguments)}finally{w=W}}}})(Wd)),Wd}var yg;function Z0(){return yg||(yg=1,Xd.exports=Y0()),Xd.exports}var Jd={exports:{}},wt={};var _g;function K0(){if(_g)return wt;_g=1;var t=Ju();function a(g){var m="https://react.dev/errors/"+g;if(1<arguments.length){m+="?args[]="+encodeURIComponent(arguments[1]);for(var x=2;x<arguments.length;x++)m+="&args[]="+encodeURIComponent(arguments[x])}return"Minified React error #"+g+"; visit "+m+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}function s(){}var o={d:{f:s,r:function(){throw Error(a(522))},D:s,C:s,L:s,m:s,X:s,S:s,M:s},p:0,findDOMNode:null},c=Symbol.for("react.portal");function u(g,m,x){var _=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:c,key:_==null?null:""+_,children:g,containerInfo:m,implementation:x}}var p=t.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;function f(g,m){if(g==="font")return"";if(typeof m=="string")return m==="use-credentials"?m:""}return wt.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE=o,wt.createPortal=function(g,m){var x=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!m||m.nodeType!==1&&m.nodeType!==9&&m.nodeType!==11)throw Error(a(299));return u(g,m,null,x)},wt.flushSync=function(g){var m=p.T,x=o.p;try{if(p.T=null,o.p=2,g)return g()}finally{p.T=m,o.p=x,o.d.f()}},wt.preconnect=function(g,m){typeof g=="string"&&(m?(m=m.crossOrigin,m=typeof m=="string"?m==="use-credentials"?m:"":void 0):m=null,o.d.C(g,m))},wt.prefetchDNS=function(g){typeof g=="string"&&o.d.D(g)},wt.preinit=function(g,m){if(typeof g=="string"&&m&&typeof m.as=="string"){var x=m.as,_=f(x,m.crossOrigin),w=typeof m.integrity=="string"?m.integrity:void 0,v=typeof m.fetchPriority=="string"?m.fetchPriority:void 0;x==="style"?o.d.S(g,typeof m.precedence=="string"?m.precedence:void 0,{crossOrigin:_,integrity:w,fetchPriority:v}):x==="script"&&o.d.X(g,{crossOrigin:_,integrity:w,fetchPriority:v,nonce:typeof m.nonce=="string"?m.nonce:void 0})}},wt.preinitModule=function(g,m){if(typeof g=="string")if(typeof m=="object"&&m!==null){if(m.as==null||m.as==="script"){var x=f(m.as,m.crossOrigin);o.d.M(g,{crossOrigin:x,integrity:typeof m.integrity=="string"?m.integrity:void 0,nonce:typeof m.nonce=="string"?m.nonce:void 0})}}else m==null&&o.d.M(g)},wt.preload=function(g,m){if(typeof g=="string"&&typeof m=="object"&&m!==null&&typeof m.as=="string"){var x=m.as,_=f(x,m.crossOrigin);o.d.L(g,x,{crossOrigin:_,integrity:typeof m.integrity=="string"?m.integrity:void 0,nonce:typeof m.nonce=="string"?m.nonce:void 0,type:typeof m.type=="string"?m.type:void 0,fetchPriority:typeof m.fetchPriority=="string"?m.fetchPriority:void 0,referrerPolicy:typeof m.referrerPolicy=="string"?m.referrerPolicy:void 0,imageSrcSet:typeof m.imageSrcSet=="string"?m.imageSrcSet:void 0,imageSizes:typeof m.imageSizes=="string"?m.imageSizes:void 0,media:typeof m.media=="string"?m.media:void 0})}},wt.preloadModule=function(g,m){if(typeof g=="string")if(m){var x=f(m.as,m.crossOrigin);o.d.m(g,{as:typeof m.as=="string"&&m.as!=="script"?m.as:void 0,crossOrigin:x,integrity:typeof m.integrity=="string"?m.integrity:void 0})}else o.d.m(g)},wt.requestFormReset=function(g){o.d.r(g)},wt.unstable_batchedUpdates=function(g,m){return g(m)},wt.useFormState=function(g,m,x){return p.H.useFormState(g,m,x)},wt.useFormStatus=function(){return p.H.useHostTransitionStatus()},wt.version="19.0.0",wt}var vg;function ab(){if(vg)return Jd.exports;vg=1;function t(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(t)}catch(a){console.error(a)}}return t(),Jd.exports=K0(),Jd.exports}var wg;function Q0(){if(wg)return ur;wg=1;var t=Z0(),a=Ju(),s=ab();function o(e){var n="https://react.dev/errors/"+e;if(1<arguments.length){n+="?args[]="+encodeURIComponent(arguments[1]);for(var i=2;i<arguments.length;i++)n+="&args[]="+encodeURIComponent(arguments[i])}return"Minified React error #"+e+"; visit "+n+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}function c(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}var u=Symbol.for("react.element"),p=Symbol.for("react.transitional.element"),f=Symbol.for("react.portal"),g=Symbol.for("react.fragment"),m=Symbol.for("react.strict_mode"),x=Symbol.for("react.profiler"),_=Symbol.for("react.provider"),w=Symbol.for("react.consumer"),v=Symbol.for("react.context"),R=Symbol.for("react.forward_ref"),T=Symbol.for("react.suspense"),U=Symbol.for("react.suspense_list"),C=Symbol.for("react.memo"),z=Symbol.for("react.lazy"),Y=Symbol.for("react.offscreen"),D=Symbol.for("react.memo_cache_sentinel"),F=Symbol.iterator;function Z(e){return e===null||typeof e!="object"?null:(e=F&&e[F]||e["@@iterator"],typeof e=="function"?e:null)}var B=Symbol.for("react.client.reference");function O(e){if(e==null)return null;if(typeof e=="function")return e.$$typeof===B?null:e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case g:return"Fragment";case f:return"Portal";case x:return"Profiler";case m:return"StrictMode";case T:return"Suspense";case U:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case v:return(e.displayName||"Context")+".Provider";case w:return(e._context.displayName||"Context")+".Consumer";case R:var n=e.render;return e=e.displayName,e||(e=n.displayName||n.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case C:return n=e.displayName||null,n!==null?n:O(e.type)||"Memo";case z:n=e._payload,e=e._init;try{return O(e(n))}catch{}}return null}var j=a.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE,k=Object.assign,H,ne;function ge(e){if(H===void 0)try{throw Error()}catch(i){var n=i.stack.trim().match(/\n( *(at )?)/);H=n&&n[1]||"",ne=-1<i.stack.indexOf(`
    at`)?" (<anonymous>)":-1<i.stack.indexOf("@")?"@unknown:0:0":""}return`
`+H+e+ne}var de=!1;function je(e,n){if(!e||de)return"";de=!0;var i=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{var l={DetermineComponentFrameRoot:function(){try{if(n){var Q=function(){throw Error()};if(Object.defineProperty(Q.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(Q,[])}catch(I){var G=I}Reflect.construct(e,[],Q)}else{try{Q.call()}catch(I){G=I}e.call(Q.prototype)}}else{try{throw Error()}catch(I){G=I}(Q=e())&&typeof Q.catch=="function"&&Q.catch(function(){})}}catch(I){if(I&&G&&typeof I.stack=="string")return[I.stack,G.stack]}return[null,null]}};l.DetermineComponentFrameRoot.displayName="DetermineComponentFrameRoot";var d=Object.getOwnPropertyDescriptor(l.DetermineComponentFrameRoot,"name");d&&d.configurable&&Object.defineProperty(l.DetermineComponentFrameRoot,"name",{value:"DetermineComponentFrameRoot"});var h=l.DetermineComponentFrameRoot(),b=h[0],y=h[1];if(b&&y){var E=b.split(`
`),L=y.split(`
`);for(d=l=0;l<E.length&&!E[l].includes("DetermineComponentFrameRoot");)l++;for(;d<L.length&&!L[d].includes("DetermineComponentFrameRoot");)d++;if(l===E.length||d===L.length)for(l=E.length-1,d=L.length-1;1<=l&&0<=d&&E[l]!==L[d];)d--;for(;1<=l&&0<=d;l--,d--)if(E[l]!==L[d]){if(l!==1||d!==1)do if(l--,d--,0>d||E[l]!==L[d]){var V=`
`+E[l].replace(" at new "," at ");return e.displayName&&V.includes("<anonymous>")&&(V=V.replace("<anonymous>",e.displayName)),V}while(1<=l&&0<=d);break}}}finally{de=!1,Error.prepareStackTrace=i}return(i=e?e.displayName||e.name:"")?ge(i):""}function S(e){switch(e.tag){case 26:case 27:case 5:return ge(e.type);case 16:return ge("Lazy");case 13:return ge("Suspense");case 19:return ge("SuspenseList");case 0:case 15:return e=je(e.type,!1),e;case 11:return e=je(e.type.render,!1),e;case 1:return e=je(e.type,!0),e;default:return""}}function $(e){try{var n="";do n+=S(e),e=e.return;while(e);return n}catch(i){return`
Error generating stack: `+i.message+`
`+i.stack}}function W(e){var n=e,i=e;if(e.alternate)for(;n.return;)n=n.return;else{e=n;do n=e,(n.flags&4098)!==0&&(i=n.return),e=n.return;while(e)}return n.tag===3?i:null}function he(e){if(e.tag===13){var n=e.memoizedState;if(n===null&&(e=e.alternate,e!==null&&(n=e.memoizedState)),n!==null)return n.dehydrated}return null}function N(e){if(W(e)!==e)throw Error(o(188))}function X(e){var n=e.alternate;if(!n){if(n=W(e),n===null)throw Error(o(188));return n!==e?null:e}for(var i=e,l=n;;){var d=i.return;if(d===null)break;var h=d.alternate;if(h===null){if(l=d.return,l!==null){i=l;continue}break}if(d.child===h.child){for(h=d.child;h;){if(h===i)return N(d),e;if(h===l)return N(d),n;h=h.sibling}throw Error(o(188))}if(i.return!==l.return)i=d,l=h;else{for(var b=!1,y=d.child;y;){if(y===i){b=!0,i=d,l=h;break}if(y===l){b=!0,l=d,i=h;break}y=y.sibling}if(!b){for(y=h.child;y;){if(y===i){b=!0,i=h,l=d;break}if(y===l){b=!0,l=h,i=d;break}y=y.sibling}if(!b)throw Error(o(189))}}if(i.alternate!==l)throw Error(o(190))}if(i.tag!==3)throw Error(o(188));return i.stateNode.current===i?e:n}function ce(e){var n=e.tag;if(n===5||n===26||n===27||n===6)return e;for(e=e.child;e!==null;){if(n=ce(e),n!==null)return n;e=e.sibling}return null}var re=Array.isArray,ee=s.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE,ve={pending:!1,data:null,method:null,action:null},be=[],dt=-1;function Ae(e){return{current:e}}function $e(e){0>dt||(e.current=be[dt],be[dt]=null,dt--)}function Be(e,n){dt++,be[dt]=e.current,e.current=n}var bt=Ae(null),Ma=Ae(null),sn=Ae(null),fi=Ae(null);function ie(e,n){switch(Be(sn,n),Be(Ma,e),Be(bt,null),e=n.nodeType,e){case 9:case 11:n=(n=n.documentElement)&&(n=n.namespaceURI)?Om(n):0;break;default:if(e=e===8?n.parentNode:n,n=e.tagName,e=e.namespaceURI)e=Om(e),n=Lm(e,n);else switch(n){case"svg":n=1;break;case"math":n=2;break;default:n=0}}$e(bt),Be(bt,n)}function yt(){$e(bt),$e(Ma),$e(sn)}function En(e){e.memoizedState!==null&&Be(fi,e);var n=bt.current,i=Lm(n,e.type);n!==i&&(Be(Ma,e),Be(bt,i))}function Sn(e){Ma.current===e&&($e(bt),$e(Ma)),fi.current===e&&($e(fi),sr._currentValue=ve)}var Po=Object.prototype.hasOwnProperty,qo=t.unstable_scheduleCallback,Uo=t.unstable_cancelCallback,Iy=t.unstable_shouldYield,Vy=t.unstable_requestPaint,hn=t.unstable_now,Yy=t.unstable_getCurrentPriorityLevel,wp=t.unstable_ImmediatePriority,Cp=t.unstable_UserBlockingPriority,Ur=t.unstable_NormalPriority,Zy=t.unstable_LowPriority,Ep=t.unstable_IdlePriority,Ky=t.log,Qy=t.unstable_setDisableYieldValue,fs=null,Mt=null;function Xy(e){if(Mt&&typeof Mt.onCommitFiberRoot=="function")try{Mt.onCommitFiberRoot(fs,e,void 0,(e.current.flags&128)===128)}catch{}}function ta(e){if(typeof Ky=="function"&&Qy(e),Mt&&typeof Mt.setStrictMode=="function")try{Mt.setStrictMode(fs,e)}catch{}}var Ot=Math.clz32?Math.clz32:e_,Wy=Math.log,Jy=Math.LN2;function e_(e){return e>>>=0,e===0?32:31-(Wy(e)/Jy|0)|0}var Gr=128,Hr=4194304;function Oa(e){var n=e&42;if(n!==0)return n;switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:return 64;case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194176;case 4194304:case 8388608:case 16777216:case 33554432:return e&62914560;case 67108864:return 67108864;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 0;default:return e}}function $r(e,n){var i=e.pendingLanes;if(i===0)return 0;var l=0,d=e.suspendedLanes,h=e.pingedLanes,b=e.warmLanes;e=e.finishedLanes!==0;var y=i&134217727;return y!==0?(i=y&~d,i!==0?l=Oa(i):(h&=y,h!==0?l=Oa(h):e||(b=y&~b,b!==0&&(l=Oa(b))))):(y=i&~d,y!==0?l=Oa(y):h!==0?l=Oa(h):e||(b=i&~b,b!==0&&(l=Oa(b)))),l===0?0:n!==0&&n!==l&&(n&d)===0&&(d=l&-l,b=n&-n,d>=b||d===32&&(b&4194176)!==0)?n:l}function ms(e,n){return(e.pendingLanes&~(e.suspendedLanes&~e.pingedLanes)&n)===0}function t_(e,n){switch(e){case 1:case 2:case 4:case 8:return n+250;case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return n+5e3;case 4194304:case 8388608:case 16777216:case 33554432:return-1;case 67108864:case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function Sp(){var e=Gr;return Gr<<=1,(Gr&4194176)===0&&(Gr=128),e}function jp(){var e=Hr;return Hr<<=1,(Hr&62914560)===0&&(Hr=4194304),e}function Go(e){for(var n=[],i=0;31>i;i++)n.push(e);return n}function gs(e,n){e.pendingLanes|=n,n!==268435456&&(e.suspendedLanes=0,e.pingedLanes=0,e.warmLanes=0)}function n_(e,n,i,l,d,h){var b=e.pendingLanes;e.pendingLanes=i,e.suspendedLanes=0,e.pingedLanes=0,e.warmLanes=0,e.expiredLanes&=i,e.entangledLanes&=i,e.errorRecoveryDisabledLanes&=i,e.shellSuspendCounter=0;var y=e.entanglements,E=e.expirationTimes,L=e.hiddenUpdates;for(i=b&~i;0<i;){var V=31-Ot(i),Q=1<<V;y[V]=0,E[V]=-1;var G=L[V];if(G!==null)for(L[V]=null,V=0;V<G.length;V++){var I=G[V];I!==null&&(I.lane&=-536870913)}i&=~Q}l!==0&&Ap(e,l,0),h!==0&&d===0&&e.tag!==0&&(e.suspendedLanes|=h&~(b&~n))}function Ap(e,n,i){e.pendingLanes|=n,e.suspendedLanes&=~n;var l=31-Ot(n);e.entangledLanes|=n,e.entanglements[l]=e.entanglements[l]|1073741824|i&4194218}function Np(e,n){var i=e.entangledLanes|=n;for(e=e.entanglements;i;){var l=31-Ot(i),d=1<<l;d&n|e[l]&n&&(e[l]|=n),i&=~d}}function kp(e){return e&=-e,2<e?8<e?(e&134217727)!==0?32:268435456:8:2}function Rp(){var e=ee.p;return e!==0?e:(e=window.event,e===void 0?32:Jm(e.type))}function a_(e,n){var i=ee.p;try{return ee.p=e,n()}finally{ee.p=i}}var na=Math.random().toString(36).slice(2),_t="__reactFiber$"+na,Nt="__reactProps$"+na,mi="__reactContainer$"+na,Ho="__reactEvents$"+na,i_="__reactListeners$"+na,s_="__reactHandles$"+na,Tp="__reactResources$"+na,xs="__reactMarker$"+na;function $o(e){delete e[_t],delete e[Nt],delete e[Ho],delete e[i_],delete e[s_]}function La(e){var n=e[_t];if(n)return n;for(var i=e.parentNode;i;){if(n=i[mi]||i[_t]){if(i=n.alternate,n.child!==null||i!==null&&i.child!==null)for(e=Fm(e);e!==null;){if(i=e[_t])return i;e=Fm(e)}return n}e=i,i=e.parentNode}return null}function gi(e){if(e=e[_t]||e[mi]){var n=e.tag;if(n===5||n===6||n===13||n===26||n===27||n===3)return e}return null}function bs(e){var n=e.tag;if(n===5||n===26||n===27||n===6)return e.stateNode;throw Error(o(33))}function xi(e){var n=e[Tp];return n||(n=e[Tp]={hoistableStyles:new Map,hoistableScripts:new Map}),n}function rt(e){e[xs]=!0}var Dp=new Set,Mp={};function za(e,n){bi(e,n),bi(e+"Capture",n)}function bi(e,n){for(Mp[e]=n,e=0;e<n.length;e++)Dp.add(n[e])}var jn=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),r_=RegExp("^[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD][:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$"),Op={},Lp={};function l_(e){return Po.call(Lp,e)?!0:Po.call(Op,e)?!1:r_.test(e)?Lp[e]=!0:(Op[e]=!0,!1)}function Ir(e,n,i){if(l_(n))if(i===null)e.removeAttribute(n);else{switch(typeof i){case"undefined":case"function":case"symbol":e.removeAttribute(n);return;case"boolean":var l=n.toLowerCase().slice(0,5);if(l!=="data-"&&l!=="aria-"){e.removeAttribute(n);return}}e.setAttribute(n,""+i)}}function Vr(e,n,i){if(i===null)e.removeAttribute(n);else{switch(typeof i){case"undefined":case"function":case"symbol":case"boolean":e.removeAttribute(n);return}e.setAttribute(n,""+i)}}function An(e,n,i,l){if(l===null)e.removeAttribute(i);else{switch(typeof l){case"undefined":case"function":case"symbol":case"boolean":e.removeAttribute(i);return}e.setAttributeNS(n,i,""+l)}}function Ut(e){switch(typeof e){case"bigint":case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function zp(e){var n=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(n==="checkbox"||n==="radio")}function o_(e){var n=zp(e)?"checked":"value",i=Object.getOwnPropertyDescriptor(e.constructor.prototype,n),l=""+e[n];if(!e.hasOwnProperty(n)&&typeof i<"u"&&typeof i.get=="function"&&typeof i.set=="function"){var d=i.get,h=i.set;return Object.defineProperty(e,n,{configurable:!0,get:function(){return d.call(this)},set:function(b){l=""+b,h.call(this,b)}}),Object.defineProperty(e,n,{enumerable:i.enumerable}),{getValue:function(){return l},setValue:function(b){l=""+b},stopTracking:function(){e._valueTracker=null,delete e[n]}}}}function Yr(e){e._valueTracker||(e._valueTracker=o_(e))}function Bp(e){if(!e)return!1;var n=e._valueTracker;if(!n)return!0;var i=n.getValue(),l="";return e&&(l=zp(e)?e.checked?"true":"false":e.value),e=l,e!==i?(n.setValue(e),!0):!1}function Zr(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}var c_=/[\n"\\]/g;function Gt(e){return e.replace(c_,function(n){return"\\"+n.charCodeAt(0).toString(16)+" "})}function Io(e,n,i,l,d,h,b,y){e.name="",b!=null&&typeof b!="function"&&typeof b!="symbol"&&typeof b!="boolean"?e.type=b:e.removeAttribute("type"),n!=null?b==="number"?(n===0&&e.value===""||e.value!=n)&&(e.value=""+Ut(n)):e.value!==""+Ut(n)&&(e.value=""+Ut(n)):b!=="submit"&&b!=="reset"||e.removeAttribute("value"),n!=null?Vo(e,b,Ut(n)):i!=null?Vo(e,b,Ut(i)):l!=null&&e.removeAttribute("value"),d==null&&h!=null&&(e.defaultChecked=!!h),d!=null&&(e.checked=d&&typeof d!="function"&&typeof d!="symbol"),y!=null&&typeof y!="function"&&typeof y!="symbol"&&typeof y!="boolean"?e.name=""+Ut(y):e.removeAttribute("name")}function Fp(e,n,i,l,d,h,b,y){if(h!=null&&typeof h!="function"&&typeof h!="symbol"&&typeof h!="boolean"&&(e.type=h),n!=null||i!=null){if(!(h!=="submit"&&h!=="reset"||n!=null))return;i=i!=null?""+Ut(i):"",n=n!=null?""+Ut(n):i,y||n===e.value||(e.value=n),e.defaultValue=n}l=l??d,l=typeof l!="function"&&typeof l!="symbol"&&!!l,e.checked=y?e.checked:!!l,e.defaultChecked=!!l,b!=null&&typeof b!="function"&&typeof b!="symbol"&&typeof b!="boolean"&&(e.name=b)}function Vo(e,n,i){n==="number"&&Zr(e.ownerDocument)===e||e.defaultValue===""+i||(e.defaultValue=""+i)}function yi(e,n,i,l){if(e=e.options,n){n={};for(var d=0;d<i.length;d++)n["$"+i[d]]=!0;for(i=0;i<e.length;i++)d=n.hasOwnProperty("$"+e[i].value),e[i].selected!==d&&(e[i].selected=d),d&&l&&(e[i].defaultSelected=!0)}else{for(i=""+Ut(i),n=null,d=0;d<e.length;d++){if(e[d].value===i){e[d].selected=!0,l&&(e[d].defaultSelected=!0);return}n!==null||e[d].disabled||(n=e[d])}n!==null&&(n.selected=!0)}}function Pp(e,n,i){if(n!=null&&(n=""+Ut(n),n!==e.value&&(e.value=n),i==null)){e.defaultValue!==n&&(e.defaultValue=n);return}e.defaultValue=i!=null?""+Ut(i):""}function qp(e,n,i,l){if(n==null){if(l!=null){if(i!=null)throw Error(o(92));if(re(l)){if(1<l.length)throw Error(o(93));l=l[0]}i=l}i==null&&(i=""),n=i}i=Ut(n),e.defaultValue=i,l=e.textContent,l===i&&l!==""&&l!==null&&(e.value=l)}function _i(e,n){if(n){var i=e.firstChild;if(i&&i===e.lastChild&&i.nodeType===3){i.nodeValue=n;return}}e.textContent=n}var d_=new Set("animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth MozAnimationIterationCount MozBoxFlex MozBoxFlexGroup MozLineClamp msAnimationIterationCount msFlex msZoom msFlexGrow msFlexNegative msFlexOrder msFlexPositive msFlexShrink msGridColumn msGridColumnSpan msGridRow msGridRowSpan WebkitAnimationIterationCount WebkitBoxFlex WebKitBoxFlexGroup WebkitBoxOrdinalGroup WebkitColumnCount WebkitColumns WebkitFlex WebkitFlexGrow WebkitFlexPositive WebkitFlexShrink WebkitLineClamp".split(" "));function Up(e,n,i){var l=n.indexOf("--")===0;i==null||typeof i=="boolean"||i===""?l?e.setProperty(n,""):n==="float"?e.cssFloat="":e[n]="":l?e.setProperty(n,i):typeof i!="number"||i===0||d_.has(n)?n==="float"?e.cssFloat=i:e[n]=(""+i).trim():e[n]=i+"px"}function Gp(e,n,i){if(n!=null&&typeof n!="object")throw Error(o(62));if(e=e.style,i!=null){for(var l in i)!i.hasOwnProperty(l)||n!=null&&n.hasOwnProperty(l)||(l.indexOf("--")===0?e.setProperty(l,""):l==="float"?e.cssFloat="":e[l]="");for(var d in n)l=n[d],n.hasOwnProperty(d)&&i[d]!==l&&Up(e,d,l)}else for(var h in n)n.hasOwnProperty(h)&&Up(e,h,n[h])}function Yo(e){if(e.indexOf("-")===-1)return!1;switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var u_=new Map([["acceptCharset","accept-charset"],["htmlFor","for"],["httpEquiv","http-equiv"],["crossOrigin","crossorigin"],["accentHeight","accent-height"],["alignmentBaseline","alignment-baseline"],["arabicForm","arabic-form"],["baselineShift","baseline-shift"],["capHeight","cap-height"],["clipPath","clip-path"],["clipRule","clip-rule"],["colorInterpolation","color-interpolation"],["colorInterpolationFilters","color-interpolation-filters"],["colorProfile","color-profile"],["colorRendering","color-rendering"],["dominantBaseline","dominant-baseline"],["enableBackground","enable-background"],["fillOpacity","fill-opacity"],["fillRule","fill-rule"],["floodColor","flood-color"],["floodOpacity","flood-opacity"],["fontFamily","font-family"],["fontSize","font-size"],["fontSizeAdjust","font-size-adjust"],["fontStretch","font-stretch"],["fontStyle","font-style"],["fontVariant","font-variant"],["fontWeight","font-weight"],["glyphName","glyph-name"],["glyphOrientationHorizontal","glyph-orientation-horizontal"],["glyphOrientationVertical","glyph-orientation-vertical"],["horizAdvX","horiz-adv-x"],["horizOriginX","horiz-origin-x"],["imageRendering","image-rendering"],["letterSpacing","letter-spacing"],["lightingColor","lighting-color"],["markerEnd","marker-end"],["markerMid","marker-mid"],["markerStart","marker-start"],["overlinePosition","overline-position"],["overlineThickness","overline-thickness"],["paintOrder","paint-order"],["panose-1","panose-1"],["pointerEvents","pointer-events"],["renderingIntent","rendering-intent"],["shapeRendering","shape-rendering"],["stopColor","stop-color"],["stopOpacity","stop-opacity"],["strikethroughPosition","strikethrough-position"],["strikethroughThickness","strikethrough-thickness"],["strokeDasharray","stroke-dasharray"],["strokeDashoffset","stroke-dashoffset"],["strokeLinecap","stroke-linecap"],["strokeLinejoin","stroke-linejoin"],["strokeMiterlimit","stroke-miterlimit"],["strokeOpacity","stroke-opacity"],["strokeWidth","stroke-width"],["textAnchor","text-anchor"],["textDecoration","text-decoration"],["textRendering","text-rendering"],["transformOrigin","transform-origin"],["underlinePosition","underline-position"],["underlineThickness","underline-thickness"],["unicodeBidi","unicode-bidi"],["unicodeRange","unicode-range"],["unitsPerEm","units-per-em"],["vAlphabetic","v-alphabetic"],["vHanging","v-hanging"],["vIdeographic","v-ideographic"],["vMathematical","v-mathematical"],["vectorEffect","vector-effect"],["vertAdvY","vert-adv-y"],["vertOriginX","vert-origin-x"],["vertOriginY","vert-origin-y"],["wordSpacing","word-spacing"],["writingMode","writing-mode"],["xmlnsXlink","xmlns:xlink"],["xHeight","x-height"]]),p_=/^[\u0000-\u001F ]*j[\r\n\t]*a[\r\n\t]*v[\r\n\t]*a[\r\n\t]*s[\r\n\t]*c[\r\n\t]*r[\r\n\t]*i[\r\n\t]*p[\r\n\t]*t[\r\n\t]*:/i;function Kr(e){return p_.test(""+e)?"javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')":e}var Zo=null;function Ko(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var vi=null,wi=null;function Hp(e){var n=gi(e);if(n&&(e=n.stateNode)){var i=e[Nt]||null;e:switch(e=n.stateNode,n.type){case"input":if(Io(e,i.value,i.defaultValue,i.defaultValue,i.checked,i.defaultChecked,i.type,i.name),n=i.name,i.type==="radio"&&n!=null){for(i=e;i.parentNode;)i=i.parentNode;for(i=i.querySelectorAll('input[name="'+Gt(""+n)+'"][type="radio"]'),n=0;n<i.length;n++){var l=i[n];if(l!==e&&l.form===e.form){var d=l[Nt]||null;if(!d)throw Error(o(90));Io(l,d.value,d.defaultValue,d.defaultValue,d.checked,d.defaultChecked,d.type,d.name)}}for(n=0;n<i.length;n++)l=i[n],l.form===e.form&&Bp(l)}break e;case"textarea":Pp(e,i.value,i.defaultValue);break e;case"select":n=i.value,n!=null&&yi(e,!!i.multiple,n,!1)}}}var Qo=!1;function $p(e,n,i){if(Qo)return e(n,i);Qo=!0;try{var l=e(n);return l}finally{if(Qo=!1,(vi!==null||wi!==null)&&(Dl(),vi&&(n=vi,e=wi,wi=vi=null,Hp(n),e)))for(n=0;n<e.length;n++)Hp(e[n])}}function ys(e,n){var i=e.stateNode;if(i===null)return null;var l=i[Nt]||null;if(l===null)return null;i=l[n];e:switch(n){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(l=!l.disabled)||(e=e.type,l=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!l;break e;default:e=!1}if(e)return null;if(i&&typeof i!="function")throw Error(o(231,n,typeof i));return i}var Xo=!1;if(jn)try{var _s={};Object.defineProperty(_s,"passive",{get:function(){Xo=!0}}),window.addEventListener("test",_s,_s),window.removeEventListener("test",_s,_s)}catch{Xo=!1}var aa=null,Wo=null,Qr=null;function Ip(){if(Qr)return Qr;var e,n=Wo,i=n.length,l,d="value"in aa?aa.value:aa.textContent,h=d.length;for(e=0;e<i&&n[e]===d[e];e++);var b=i-e;for(l=1;l<=b&&n[i-l]===d[h-l];l++);return Qr=d.slice(e,1<l?1-l:void 0)}function Xr(e){var n=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&n===13&&(e=13)):e=n,e===10&&(e=13),32<=e||e===13?e:0}function Wr(){return!0}function Vp(){return!1}function kt(e){function n(i,l,d,h,b){this._reactName=i,this._targetInst=d,this.type=l,this.nativeEvent=h,this.target=b,this.currentTarget=null;for(var y in e)e.hasOwnProperty(y)&&(i=e[y],this[y]=i?i(h):h[y]);return this.isDefaultPrevented=(h.defaultPrevented!=null?h.defaultPrevented:h.returnValue===!1)?Wr:Vp,this.isPropagationStopped=Vp,this}return k(n.prototype,{preventDefault:function(){this.defaultPrevented=!0;var i=this.nativeEvent;i&&(i.preventDefault?i.preventDefault():typeof i.returnValue!="unknown"&&(i.returnValue=!1),this.isDefaultPrevented=Wr)},stopPropagation:function(){var i=this.nativeEvent;i&&(i.stopPropagation?i.stopPropagation():typeof i.cancelBubble!="unknown"&&(i.cancelBubble=!0),this.isPropagationStopped=Wr)},persist:function(){},isPersistent:Wr}),n}var Ba={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},Jr=kt(Ba),vs=k({},Ba,{view:0,detail:0}),h_=kt(vs),Jo,ec,ws,el=k({},vs,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:nc,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==ws&&(ws&&e.type==="mousemove"?(Jo=e.screenX-ws.screenX,ec=e.screenY-ws.screenY):ec=Jo=0,ws=e),Jo)},movementY:function(e){return"movementY"in e?e.movementY:ec}}),Yp=kt(el),f_=k({},el,{dataTransfer:0}),m_=kt(f_),g_=k({},vs,{relatedTarget:0}),tc=kt(g_),x_=k({},Ba,{animationName:0,elapsedTime:0,pseudoElement:0}),b_=kt(x_),y_=k({},Ba,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),__=kt(y_),v_=k({},Ba,{data:0}),Zp=kt(v_),w_={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},C_={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},E_={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function S_(e){var n=this.nativeEvent;return n.getModifierState?n.getModifierState(e):(e=E_[e])?!!n[e]:!1}function nc(){return S_}var j_=k({},vs,{key:function(e){if(e.key){var n=w_[e.key]||e.key;if(n!=="Unidentified")return n}return e.type==="keypress"?(e=Xr(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?C_[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:nc,charCode:function(e){return e.type==="keypress"?Xr(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?Xr(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),A_=kt(j_),N_=k({},el,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),Kp=kt(N_),k_=k({},vs,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:nc}),R_=kt(k_),T_=k({},Ba,{propertyName:0,elapsedTime:0,pseudoElement:0}),D_=kt(T_),M_=k({},el,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),O_=kt(M_),L_=k({},Ba,{newState:0,oldState:0}),z_=kt(L_),B_=[9,13,27,32],ac=jn&&"CompositionEvent"in window,Cs=null;jn&&"documentMode"in document&&(Cs=document.documentMode);var F_=jn&&"TextEvent"in window&&!Cs,Qp=jn&&(!ac||Cs&&8<Cs&&11>=Cs),Xp=" ",Wp=!1;function Jp(e,n){switch(e){case"keyup":return B_.indexOf(n.keyCode)!==-1;case"keydown":return n.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function eh(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var Ci=!1;function P_(e,n){switch(e){case"compositionend":return eh(n);case"keypress":return n.which!==32?null:(Wp=!0,Xp);case"textInput":return e=n.data,e===Xp&&Wp?null:e;default:return null}}function q_(e,n){if(Ci)return e==="compositionend"||!ac&&Jp(e,n)?(e=Ip(),Qr=Wo=aa=null,Ci=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(n.ctrlKey||n.altKey||n.metaKey)||n.ctrlKey&&n.altKey){if(n.char&&1<n.char.length)return n.char;if(n.which)return String.fromCharCode(n.which)}return null;case"compositionend":return Qp&&n.locale!=="ko"?null:n.data;default:return null}}var U_={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function th(e){var n=e&&e.nodeName&&e.nodeName.toLowerCase();return n==="input"?!!U_[e.type]:n==="textarea"}function nh(e,n,i,l){vi?wi?wi.push(l):wi=[l]:vi=l,n=Bl(n,"onChange"),0<n.length&&(i=new Jr("onChange","change",null,i,l),e.push({event:i,listeners:n}))}var Es=null,Ss=null;function G_(e){km(e,0)}function tl(e){var n=bs(e);if(Bp(n))return e}function ah(e,n){if(e==="change")return n}var ih=!1;if(jn){var ic;if(jn){var sc="oninput"in document;if(!sc){var sh=document.createElement("div");sh.setAttribute("oninput","return;"),sc=typeof sh.oninput=="function"}ic=sc}else ic=!1;ih=ic&&(!document.documentMode||9<document.documentMode)}function rh(){Es&&(Es.detachEvent("onpropertychange",lh),Ss=Es=null)}function lh(e){if(e.propertyName==="value"&&tl(Ss)){var n=[];nh(n,Ss,e,Ko(e)),$p(G_,n)}}function H_(e,n,i){e==="focusin"?(rh(),Es=n,Ss=i,Es.attachEvent("onpropertychange",lh)):e==="focusout"&&rh()}function $_(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return tl(Ss)}function I_(e,n){if(e==="click")return tl(n)}function V_(e,n){if(e==="input"||e==="change")return tl(n)}function Y_(e,n){return e===n&&(e!==0||1/e===1/n)||e!==e&&n!==n}var Lt=typeof Object.is=="function"?Object.is:Y_;function js(e,n){if(Lt(e,n))return!0;if(typeof e!="object"||e===null||typeof n!="object"||n===null)return!1;var i=Object.keys(e),l=Object.keys(n);if(i.length!==l.length)return!1;for(l=0;l<i.length;l++){var d=i[l];if(!Po.call(n,d)||!Lt(e[d],n[d]))return!1}return!0}function oh(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function ch(e,n){var i=oh(e);e=0;for(var l;i;){if(i.nodeType===3){if(l=e+i.textContent.length,e<=n&&l>=n)return{node:i,offset:n-e};e=l}e:{for(;i;){if(i.nextSibling){i=i.nextSibling;break e}i=i.parentNode}i=void 0}i=oh(i)}}function dh(e,n){return e&&n?e===n?!0:e&&e.nodeType===3?!1:n&&n.nodeType===3?dh(e,n.parentNode):"contains"in e?e.contains(n):e.compareDocumentPosition?!!(e.compareDocumentPosition(n)&16):!1:!1}function uh(e){e=e!=null&&e.ownerDocument!=null&&e.ownerDocument.defaultView!=null?e.ownerDocument.defaultView:window;for(var n=Zr(e.document);n instanceof e.HTMLIFrameElement;){try{var i=typeof n.contentWindow.location.href=="string"}catch{i=!1}if(i)e=n.contentWindow;else break;n=Zr(e.document)}return n}function rc(e){var n=e&&e.nodeName&&e.nodeName.toLowerCase();return n&&(n==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||n==="textarea"||e.contentEditable==="true")}function Z_(e,n){var i=uh(n);n=e.focusedElem;var l=e.selectionRange;if(i!==n&&n&&n.ownerDocument&&dh(n.ownerDocument.documentElement,n)){if(l!==null&&rc(n)){if(e=l.start,i=l.end,i===void 0&&(i=e),"selectionStart"in n)n.selectionStart=e,n.selectionEnd=Math.min(i,n.value.length);else if(i=(e=n.ownerDocument||document)&&e.defaultView||window,i.getSelection){i=i.getSelection();var d=n.textContent.length,h=Math.min(l.start,d);l=l.end===void 0?h:Math.min(l.end,d),!i.extend&&h>l&&(d=l,l=h,h=d),d=ch(n,h);var b=ch(n,l);d&&b&&(i.rangeCount!==1||i.anchorNode!==d.node||i.anchorOffset!==d.offset||i.focusNode!==b.node||i.focusOffset!==b.offset)&&(e=e.createRange(),e.setStart(d.node,d.offset),i.removeAllRanges(),h>l?(i.addRange(e),i.extend(b.node,b.offset)):(e.setEnd(b.node,b.offset),i.addRange(e)))}}for(e=[],i=n;i=i.parentNode;)i.nodeType===1&&e.push({element:i,left:i.scrollLeft,top:i.scrollTop});for(typeof n.focus=="function"&&n.focus(),n=0;n<e.length;n++)i=e[n],i.element.scrollLeft=i.left,i.element.scrollTop=i.top}}var K_=jn&&"documentMode"in document&&11>=document.documentMode,Ei=null,lc=null,As=null,oc=!1;function ph(e,n,i){var l=i.window===i?i.document:i.nodeType===9?i:i.ownerDocument;oc||Ei==null||Ei!==Zr(l)||(l=Ei,"selectionStart"in l&&rc(l)?l={start:l.selectionStart,end:l.selectionEnd}:(l=(l.ownerDocument&&l.ownerDocument.defaultView||window).getSelection(),l={anchorNode:l.anchorNode,anchorOffset:l.anchorOffset,focusNode:l.focusNode,focusOffset:l.focusOffset}),As&&js(As,l)||(As=l,l=Bl(lc,"onSelect"),0<l.length&&(n=new Jr("onSelect","select",null,n,i),e.push({event:n,listeners:l}),n.target=Ei)))}function Fa(e,n){var i={};return i[e.toLowerCase()]=n.toLowerCase(),i["Webkit"+e]="webkit"+n,i["Moz"+e]="moz"+n,i}var Si={animationend:Fa("Animation","AnimationEnd"),animationiteration:Fa("Animation","AnimationIteration"),animationstart:Fa("Animation","AnimationStart"),transitionrun:Fa("Transition","TransitionRun"),transitionstart:Fa("Transition","TransitionStart"),transitioncancel:Fa("Transition","TransitionCancel"),transitionend:Fa("Transition","TransitionEnd")},cc={},hh={};jn&&(hh=document.createElement("div").style,"AnimationEvent"in window||(delete Si.animationend.animation,delete Si.animationiteration.animation,delete Si.animationstart.animation),"TransitionEvent"in window||delete Si.transitionend.transition);function Pa(e){if(cc[e])return cc[e];if(!Si[e])return e;var n=Si[e],i;for(i in n)if(n.hasOwnProperty(i)&&i in hh)return cc[e]=n[i];return e}var fh=Pa("animationend"),mh=Pa("animationiteration"),gh=Pa("animationstart"),Q_=Pa("transitionrun"),X_=Pa("transitionstart"),W_=Pa("transitioncancel"),xh=Pa("transitionend"),bh=new Map,yh="abort auxClick beforeToggle cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll scrollEnd toggle touchMove waiting wheel".split(" ");function rn(e,n){bh.set(e,n),za(n,[e])}var Ht=[],ji=0,dc=0;function nl(){for(var e=ji,n=dc=ji=0;n<e;){var i=Ht[n];Ht[n++]=null;var l=Ht[n];Ht[n++]=null;var d=Ht[n];Ht[n++]=null;var h=Ht[n];if(Ht[n++]=null,l!==null&&d!==null){var b=l.pending;b===null?d.next=d:(d.next=b.next,b.next=d),l.pending=d}h!==0&&_h(i,d,h)}}function al(e,n,i,l){Ht[ji++]=e,Ht[ji++]=n,Ht[ji++]=i,Ht[ji++]=l,dc|=l,e.lanes|=l,e=e.alternate,e!==null&&(e.lanes|=l)}function uc(e,n,i,l){return al(e,n,i,l),il(e)}function ia(e,n){return al(e,null,null,n),il(e)}function _h(e,n,i){e.lanes|=i;var l=e.alternate;l!==null&&(l.lanes|=i);for(var d=!1,h=e.return;h!==null;)h.childLanes|=i,l=h.alternate,l!==null&&(l.childLanes|=i),h.tag===22&&(e=h.stateNode,e===null||e._visibility&1||(d=!0)),e=h,h=h.return;d&&n!==null&&e.tag===3&&(h=e.stateNode,d=31-Ot(i),h=h.hiddenUpdates,e=h[d],e===null?h[d]=[n]:e.push(n),n.lane=i|536870912)}function il(e){if(50<Ws)throw Ws=0,xd=null,Error(o(185));for(var n=e.return;n!==null;)e=n,n=e.return;return e.tag===3?e.stateNode:null}var Ai={},vh=new WeakMap;function $t(e,n){if(typeof e=="object"&&e!==null){var i=vh.get(e);return i!==void 0?i:(n={value:e,source:n,stack:$(n)},vh.set(e,n),n)}return{value:e,source:n,stack:$(n)}}var Ni=[],ki=0,sl=null,rl=0,It=[],Vt=0,qa=null,Nn=1,kn="";function Ua(e,n){Ni[ki++]=rl,Ni[ki++]=sl,sl=e,rl=n}function wh(e,n,i){It[Vt++]=Nn,It[Vt++]=kn,It[Vt++]=qa,qa=e;var l=Nn;e=kn;var d=32-Ot(l)-1;l&=~(1<<d),i+=1;var h=32-Ot(n)+d;if(30<h){var b=d-d%5;h=(l&(1<<b)-1).toString(32),l>>=b,d-=b,Nn=1<<32-Ot(n)+d|i<<d|l,kn=h+e}else Nn=1<<h|i<<d|l,kn=e}function pc(e){e.return!==null&&(Ua(e,1),wh(e,1,0))}function hc(e){for(;e===sl;)sl=Ni[--ki],Ni[ki]=null,rl=Ni[--ki],Ni[ki]=null;for(;e===qa;)qa=It[--Vt],It[Vt]=null,kn=It[--Vt],It[Vt]=null,Nn=It[--Vt],It[Vt]=null}var Et=null,ut=null,De=!1,ln=null,fn=!1,fc=Error(o(519));function Ga(e){var n=Error(o(418,""));throw Rs($t(n,e)),fc}function Ch(e){var n=e.stateNode,i=e.type,l=e.memoizedProps;switch(n[_t]=e,n[Nt]=l,i){case"dialog":Ne("cancel",n),Ne("close",n);break;case"iframe":case"object":case"embed":Ne("load",n);break;case"video":case"audio":for(i=0;i<er.length;i++)Ne(er[i],n);break;case"source":Ne("error",n);break;case"img":case"image":case"link":Ne("error",n),Ne("load",n);break;case"details":Ne("toggle",n);break;case"input":Ne("invalid",n),Fp(n,l.value,l.defaultValue,l.checked,l.defaultChecked,l.type,l.name,!0),Yr(n);break;case"select":Ne("invalid",n);break;case"textarea":Ne("invalid",n),qp(n,l.value,l.defaultValue,l.children),Yr(n)}i=l.children,typeof i!="string"&&typeof i!="number"&&typeof i!="bigint"||n.textContent===""+i||l.suppressHydrationWarning===!0||Mm(n.textContent,i)?(l.popover!=null&&(Ne("beforetoggle",n),Ne("toggle",n)),l.onScroll!=null&&Ne("scroll",n),l.onScrollEnd!=null&&Ne("scrollend",n),l.onClick!=null&&(n.onclick=Fl),n=!0):n=!1,n||Ga(e)}function Eh(e){for(Et=e.return;Et;)switch(Et.tag){case 3:case 27:fn=!0;return;case 5:case 13:fn=!1;return;default:Et=Et.return}}function Ns(e){if(e!==Et)return!1;if(!De)return Eh(e),De=!0,!1;var n=!1,i;if((i=e.tag!==3&&e.tag!==27)&&((i=e.tag===5)&&(i=e.type,i=!(i!=="form"&&i!=="button")||Od(e.type,e.memoizedProps)),i=!i),i&&(n=!0),n&&ut&&Ga(e),Eh(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(o(317));e:{for(e=e.nextSibling,n=0;e;){if(e.nodeType===8)if(i=e.data,i==="/$"){if(n===0){ut=cn(e.nextSibling);break e}n--}else i!=="$"&&i!=="$!"&&i!=="$?"||n++;e=e.nextSibling}ut=null}}else ut=Et?cn(e.stateNode.nextSibling):null;return!0}function ks(){ut=Et=null,De=!1}function Rs(e){ln===null?ln=[e]:ln.push(e)}var Ts=Error(o(460)),Sh=Error(o(474)),mc={then:function(){}};function jh(e){return e=e.status,e==="fulfilled"||e==="rejected"}function ll(){}function Ah(e,n,i){switch(i=e[i],i===void 0?e.push(n):i!==n&&(n.then(ll,ll),n=i),n.status){case"fulfilled":return n.value;case"rejected":throw e=n.reason,e===Ts?Error(o(483)):e;default:if(typeof n.status=="string")n.then(ll,ll);else{if(e=Pe,e!==null&&100<e.shellSuspendCounter)throw Error(o(482));e=n,e.status="pending",e.then(function(l){if(n.status==="pending"){var d=n;d.status="fulfilled",d.value=l}},function(l){if(n.status==="pending"){var d=n;d.status="rejected",d.reason=l}})}switch(n.status){case"fulfilled":return n.value;case"rejected":throw e=n.reason,e===Ts?Error(o(483)):e}throw Ds=n,Ts}}var Ds=null;function Nh(){if(Ds===null)throw Error(o(459));var e=Ds;return Ds=null,e}var Ri=null,Ms=0;function ol(e){var n=Ms;return Ms+=1,Ri===null&&(Ri=[]),Ah(Ri,e,n)}function Os(e,n){n=n.props.ref,e.ref=n!==void 0?n:null}function cl(e,n){throw n.$$typeof===u?Error(o(525)):(e=Object.prototype.toString.call(n),Error(o(31,e==="[object Object]"?"object with keys {"+Object.keys(n).join(", ")+"}":e)))}function kh(e){var n=e._init;return n(e._payload)}function Rh(e){function n(P,M){if(e){var q=P.deletions;q===null?(P.deletions=[M],P.flags|=16):q.push(M)}}function i(P,M){if(!e)return null;for(;M!==null;)n(P,M),M=M.sibling;return null}function l(P){for(var M=new Map;P!==null;)P.key!==null?M.set(P.key,P):M.set(P.index,P),P=P.sibling;return M}function d(P,M){return P=ga(P,M),P.index=0,P.sibling=null,P}function h(P,M,q){return P.index=q,e?(q=P.alternate,q!==null?(q=q.index,q<M?(P.flags|=33554434,M):q):(P.flags|=33554434,M)):(P.flags|=1048576,M)}function b(P){return e&&P.alternate===null&&(P.flags|=33554434),P}function y(P,M,q,K){return M===null||M.tag!==6?(M=cd(q,P.mode,K),M.return=P,M):(M=d(M,q),M.return=P,M)}function E(P,M,q,K){var se=q.type;return se===g?V(P,M,q.props.children,K,q.key):M!==null&&(M.elementType===se||typeof se=="object"&&se!==null&&se.$$typeof===z&&kh(se)===M.type)?(M=d(M,q.props),Os(M,q),M.return=P,M):(M=Al(q.type,q.key,q.props,null,P.mode,K),Os(M,q),M.return=P,M)}function L(P,M,q,K){return M===null||M.tag!==4||M.stateNode.containerInfo!==q.containerInfo||M.stateNode.implementation!==q.implementation?(M=dd(q,P.mode,K),M.return=P,M):(M=d(M,q.children||[]),M.return=P,M)}function V(P,M,q,K,se){return M===null||M.tag!==7?(M=Wa(q,P.mode,K,se),M.return=P,M):(M=d(M,q),M.return=P,M)}function Q(P,M,q){if(typeof M=="string"&&M!==""||typeof M=="number"||typeof M=="bigint")return M=cd(""+M,P.mode,q),M.return=P,M;if(typeof M=="object"&&M!==null){switch(M.$$typeof){case p:return q=Al(M.type,M.key,M.props,null,P.mode,q),Os(q,M),q.return=P,q;case f:return M=dd(M,P.mode,q),M.return=P,M;case z:var K=M._init;return M=K(M._payload),Q(P,M,q)}if(re(M)||Z(M))return M=Wa(M,P.mode,q,null),M.return=P,M;if(typeof M.then=="function")return Q(P,ol(M),q);if(M.$$typeof===v)return Q(P,El(P,M),q);cl(P,M)}return null}function G(P,M,q,K){var se=M!==null?M.key:null;if(typeof q=="string"&&q!==""||typeof q=="number"||typeof q=="bigint")return se!==null?null:y(P,M,""+q,K);if(typeof q=="object"&&q!==null){switch(q.$$typeof){case p:return q.key===se?E(P,M,q,K):null;case f:return q.key===se?L(P,M,q,K):null;case z:return se=q._init,q=se(q._payload),G(P,M,q,K)}if(re(q)||Z(q))return se!==null?null:V(P,M,q,K,null);if(typeof q.then=="function")return G(P,M,ol(q),K);if(q.$$typeof===v)return G(P,M,El(P,q),K);cl(P,q)}return null}function I(P,M,q,K,se){if(typeof K=="string"&&K!==""||typeof K=="number"||typeof K=="bigint")return P=P.get(q)||null,y(M,P,""+K,se);if(typeof K=="object"&&K!==null){switch(K.$$typeof){case p:return P=P.get(K.key===null?q:K.key)||null,E(M,P,K,se);case f:return P=P.get(K.key===null?q:K.key)||null,L(M,P,K,se);case z:var Ce=K._init;return K=Ce(K._payload),I(P,M,q,K,se)}if(re(K)||Z(K))return P=P.get(q)||null,V(M,P,K,se,null);if(typeof K.then=="function")return I(P,M,q,ol(K),se);if(K.$$typeof===v)return I(P,M,q,El(M,K),se);cl(M,K)}return null}function oe(P,M,q,K){for(var se=null,Ce=null,ue=M,pe=M=0,ct=null;ue!==null&&pe<q.length;pe++){ue.index>pe?(ct=ue,ue=null):ct=ue.sibling;var Me=G(P,ue,q[pe],K);if(Me===null){ue===null&&(ue=ct);break}e&&ue&&Me.alternate===null&&n(P,ue),M=h(Me,M,pe),Ce===null?se=Me:Ce.sibling=Me,Ce=Me,ue=ct}if(pe===q.length)return i(P,ue),De&&Ua(P,pe),se;if(ue===null){for(;pe<q.length;pe++)ue=Q(P,q[pe],K),ue!==null&&(M=h(ue,M,pe),Ce===null?se=ue:Ce.sibling=ue,Ce=ue);return De&&Ua(P,pe),se}for(ue=l(ue);pe<q.length;pe++)ct=I(ue,P,pe,q[pe],K),ct!==null&&(e&&ct.alternate!==null&&ue.delete(ct.key===null?pe:ct.key),M=h(ct,M,pe),Ce===null?se=ct:Ce.sibling=ct,Ce=ct);return e&&ue.forEach(function(Ca){return n(P,Ca)}),De&&Ua(P,pe),se}function xe(P,M,q,K){if(q==null)throw Error(o(151));for(var se=null,Ce=null,ue=M,pe=M=0,ct=null,Me=q.next();ue!==null&&!Me.done;pe++,Me=q.next()){ue.index>pe?(ct=ue,ue=null):ct=ue.sibling;var Ca=G(P,ue,Me.value,K);if(Ca===null){ue===null&&(ue=ct);break}e&&ue&&Ca.alternate===null&&n(P,ue),M=h(Ca,M,pe),Ce===null?se=Ca:Ce.sibling=Ca,Ce=Ca,ue=ct}if(Me.done)return i(P,ue),De&&Ua(P,pe),se;if(ue===null){for(;!Me.done;pe++,Me=q.next())Me=Q(P,Me.value,K),Me!==null&&(M=h(Me,M,pe),Ce===null?se=Me:Ce.sibling=Me,Ce=Me);return De&&Ua(P,pe),se}for(ue=l(ue);!Me.done;pe++,Me=q.next())Me=I(ue,P,pe,Me.value,K),Me!==null&&(e&&Me.alternate!==null&&ue.delete(Me.key===null?pe:Me.key),M=h(Me,M,pe),Ce===null?se=Me:Ce.sibling=Me,Ce=Me);return e&&ue.forEach(function(p0){return n(P,p0)}),De&&Ua(P,pe),se}function Ke(P,M,q,K){if(typeof q=="object"&&q!==null&&q.type===g&&q.key===null&&(q=q.props.children),typeof q=="object"&&q!==null){switch(q.$$typeof){case p:e:{for(var se=q.key;M!==null;){if(M.key===se){if(se=q.type,se===g){if(M.tag===7){i(P,M.sibling),K=d(M,q.props.children),K.return=P,P=K;break e}}else if(M.elementType===se||typeof se=="object"&&se!==null&&se.$$typeof===z&&kh(se)===M.type){i(P,M.sibling),K=d(M,q.props),Os(K,q),K.return=P,P=K;break e}i(P,M);break}else n(P,M);M=M.sibling}q.type===g?(K=Wa(q.props.children,P.mode,K,q.key),K.return=P,P=K):(K=Al(q.type,q.key,q.props,null,P.mode,K),Os(K,q),K.return=P,P=K)}return b(P);case f:e:{for(se=q.key;M!==null;){if(M.key===se)if(M.tag===4&&M.stateNode.containerInfo===q.containerInfo&&M.stateNode.implementation===q.implementation){i(P,M.sibling),K=d(M,q.children||[]),K.return=P,P=K;break e}else{i(P,M);break}else n(P,M);M=M.sibling}K=dd(q,P.mode,K),K.return=P,P=K}return b(P);case z:return se=q._init,q=se(q._payload),Ke(P,M,q,K)}if(re(q))return oe(P,M,q,K);if(Z(q)){if(se=Z(q),typeof se!="function")throw Error(o(150));return q=se.call(q),xe(P,M,q,K)}if(typeof q.then=="function")return Ke(P,M,ol(q),K);if(q.$$typeof===v)return Ke(P,M,El(P,q),K);cl(P,q)}return typeof q=="string"&&q!==""||typeof q=="number"||typeof q=="bigint"?(q=""+q,M!==null&&M.tag===6?(i(P,M.sibling),K=d(M,q),K.return=P,P=K):(i(P,M),K=cd(q,P.mode,K),K.return=P,P=K),b(P)):i(P,M)}return function(P,M,q,K){try{Ms=0;var se=Ke(P,M,q,K);return Ri=null,se}catch(ue){if(ue===Ts)throw ue;var Ce=Qt(29,ue,null,P.mode);return Ce.lanes=K,Ce.return=P,Ce}}}var Ha=Rh(!0),Th=Rh(!1),Ti=Ae(null),dl=Ae(0);function Dh(e,n){e=qn,Be(dl,e),Be(Ti,n),qn=e|n.baseLanes}function gc(){Be(dl,qn),Be(Ti,Ti.current)}function xc(){qn=dl.current,$e(Ti),$e(dl)}var Yt=Ae(null),mn=null;function sa(e){var n=e.alternate;Be(nt,nt.current&1),Be(Yt,e),mn===null&&(n===null||Ti.current!==null||n.memoizedState!==null)&&(mn=e)}function Mh(e){if(e.tag===22){if(Be(nt,nt.current),Be(Yt,e),mn===null){var n=e.alternate;n!==null&&n.memoizedState!==null&&(mn=e)}}else ra()}function ra(){Be(nt,nt.current),Be(Yt,Yt.current)}function Rn(e){$e(Yt),mn===e&&(mn=null),$e(nt)}var nt=Ae(0);function ul(e){for(var n=e;n!==null;){if(n.tag===13){var i=n.memoizedState;if(i!==null&&(i=i.dehydrated,i===null||i.data==="$?"||i.data==="$!"))return n}else if(n.tag===19&&n.memoizedProps.revealOrder!==void 0){if((n.flags&128)!==0)return n}else if(n.child!==null){n.child.return=n,n=n.child;continue}if(n===e)break;for(;n.sibling===null;){if(n.return===null||n.return===e)return null;n=n.return}n.sibling.return=n.return,n=n.sibling}return null}var J_=typeof AbortController<"u"?AbortController:function(){var e=[],n=this.signal={aborted:!1,addEventListener:function(i,l){e.push(l)}};this.abort=function(){n.aborted=!0,e.forEach(function(i){return i()})}},ev=t.unstable_scheduleCallback,tv=t.unstable_NormalPriority,at={$$typeof:v,Consumer:null,Provider:null,_currentValue:null,_currentValue2:null,_threadCount:0};function bc(){return{controller:new J_,data:new Map,refCount:0}}function Ls(e){e.refCount--,e.refCount===0&&ev(tv,function(){e.controller.abort()})}var zs=null,yc=0,Di=0,Mi=null;function nv(e,n){if(zs===null){var i=zs=[];yc=0,Di=Sd(),Mi={status:"pending",value:void 0,then:function(l){i.push(l)}}}return yc++,n.then(Oh,Oh),n}function Oh(){if(--yc===0&&zs!==null){Mi!==null&&(Mi.status="fulfilled");var e=zs;zs=null,Di=0,Mi=null;for(var n=0;n<e.length;n++)(0,e[n])()}}function av(e,n){var i=[],l={status:"pending",value:null,reason:null,then:function(d){i.push(d)}};return e.then(function(){l.status="fulfilled",l.value=n;for(var d=0;d<i.length;d++)(0,i[d])(n)},function(d){for(l.status="rejected",l.reason=d,d=0;d<i.length;d++)(0,i[d])(void 0)}),l}var Lh=j.S;j.S=function(e,n){typeof n=="object"&&n!==null&&typeof n.then=="function"&&nv(e,n),Lh!==null&&Lh(e,n)};var $a=Ae(null);function _c(){var e=$a.current;return e!==null?e:Pe.pooledCache}function pl(e,n){n===null?Be($a,$a.current):Be($a,n.pool)}function zh(){var e=_c();return e===null?null:{parent:at._currentValue,pool:e}}var la=0,we=null,Le=null,Xe=null,hl=!1,Oi=!1,Ia=!1,fl=0,Bs=0,Li=null,iv=0;function Qe(){throw Error(o(321))}function vc(e,n){if(n===null)return!1;for(var i=0;i<n.length&&i<e.length;i++)if(!Lt(e[i],n[i]))return!1;return!0}function wc(e,n,i,l,d,h){return la=h,we=n,n.memoizedState=null,n.updateQueue=null,n.lanes=0,j.H=e===null||e.memoizedState===null?Va:oa,Ia=!1,h=i(l,d),Ia=!1,Oi&&(h=Fh(n,i,l,d)),Bh(e),h}function Bh(e){j.H=gn;var n=Le!==null&&Le.next!==null;if(la=0,Xe=Le=we=null,hl=!1,Bs=0,Li=null,n)throw Error(o(300));e===null||lt||(e=e.dependencies,e!==null&&Cl(e)&&(lt=!0))}function Fh(e,n,i,l){we=e;var d=0;do{if(Oi&&(Li=null),Bs=0,Oi=!1,25<=d)throw Error(o(301));if(d+=1,Xe=Le=null,e.updateQueue!=null){var h=e.updateQueue;h.lastEffect=null,h.events=null,h.stores=null,h.memoCache!=null&&(h.memoCache.index=0)}j.H=Ya,h=n(i,l)}while(Oi);return h}function sv(){var e=j.H,n=e.useState()[0];return n=typeof n.then=="function"?Fs(n):n,e=e.useState()[0],(Le!==null?Le.memoizedState:null)!==e&&(we.flags|=1024),n}function Cc(){var e=fl!==0;return fl=0,e}function Ec(e,n,i){n.updateQueue=e.updateQueue,n.flags&=-2053,e.lanes&=~i}function Sc(e){if(hl){for(e=e.memoizedState;e!==null;){var n=e.queue;n!==null&&(n.pending=null),e=e.next}hl=!1}la=0,Xe=Le=we=null,Oi=!1,Bs=fl=0,Li=null}function Rt(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return Xe===null?we.memoizedState=Xe=e:Xe=Xe.next=e,Xe}function We(){if(Le===null){var e=we.alternate;e=e!==null?e.memoizedState:null}else e=Le.next;var n=Xe===null?we.memoizedState:Xe.next;if(n!==null)Xe=n,Le=e;else{if(e===null)throw we.alternate===null?Error(o(467)):Error(o(310));Le=e,e={memoizedState:Le.memoizedState,baseState:Le.baseState,baseQueue:Le.baseQueue,queue:Le.queue,next:null},Xe===null?we.memoizedState=Xe=e:Xe=Xe.next=e}return Xe}var ml;ml=function(){return{lastEffect:null,events:null,stores:null,memoCache:null}};function Fs(e){var n=Bs;return Bs+=1,Li===null&&(Li=[]),e=Ah(Li,e,n),n=we,(Xe===null?n.memoizedState:Xe.next)===null&&(n=n.alternate,j.H=n===null||n.memoizedState===null?Va:oa),e}function gl(e){if(e!==null&&typeof e=="object"){if(typeof e.then=="function")return Fs(e);if(e.$$typeof===v)return vt(e)}throw Error(o(438,String(e)))}function jc(e){var n=null,i=we.updateQueue;if(i!==null&&(n=i.memoCache),n==null){var l=we.alternate;l!==null&&(l=l.updateQueue,l!==null&&(l=l.memoCache,l!=null&&(n={data:l.data.map(function(d){return d.slice()}),index:0})))}if(n==null&&(n={data:[],index:0}),i===null&&(i=ml(),we.updateQueue=i),i.memoCache=n,i=n.data[n.index],i===void 0)for(i=n.data[n.index]=Array(e),l=0;l<e;l++)i[l]=D;return n.index++,i}function Tn(e,n){return typeof n=="function"?n(e):n}function xl(e){var n=We();return Ac(n,Le,e)}function Ac(e,n,i){var l=e.queue;if(l===null)throw Error(o(311));l.lastRenderedReducer=i;var d=e.baseQueue,h=l.pending;if(h!==null){if(d!==null){var b=d.next;d.next=h.next,h.next=b}n.baseQueue=d=h,l.pending=null}if(h=e.baseState,d===null)e.memoizedState=h;else{n=d.next;var y=b=null,E=null,L=n,V=!1;do{var Q=L.lane&-536870913;if(Q!==L.lane?(ke&Q)===Q:(la&Q)===Q){var G=L.revertLane;if(G===0)E!==null&&(E=E.next={lane:0,revertLane:0,action:L.action,hasEagerState:L.hasEagerState,eagerState:L.eagerState,next:null}),Q===Di&&(V=!0);else if((la&G)===G){L=L.next,G===Di&&(V=!0);continue}else Q={lane:0,revertLane:L.revertLane,action:L.action,hasEagerState:L.hasEagerState,eagerState:L.eagerState,next:null},E===null?(y=E=Q,b=h):E=E.next=Q,we.lanes|=G,xa|=G;Q=L.action,Ia&&i(h,Q),h=L.hasEagerState?L.eagerState:i(h,Q)}else G={lane:Q,revertLane:L.revertLane,action:L.action,hasEagerState:L.hasEagerState,eagerState:L.eagerState,next:null},E===null?(y=E=G,b=h):E=E.next=G,we.lanes|=Q,xa|=Q;L=L.next}while(L!==null&&L!==n);if(E===null?b=h:E.next=y,!Lt(h,e.memoizedState)&&(lt=!0,V&&(i=Mi,i!==null)))throw i;e.memoizedState=h,e.baseState=b,e.baseQueue=E,l.lastRenderedState=h}return d===null&&(l.lanes=0),[e.memoizedState,l.dispatch]}function Nc(e){var n=We(),i=n.queue;if(i===null)throw Error(o(311));i.lastRenderedReducer=e;var l=i.dispatch,d=i.pending,h=n.memoizedState;if(d!==null){i.pending=null;var b=d=d.next;do h=e(h,b.action),b=b.next;while(b!==d);Lt(h,n.memoizedState)||(lt=!0),n.memoizedState=h,n.baseQueue===null&&(n.baseState=h),i.lastRenderedState=h}return[h,l]}function Ph(e,n,i){var l=we,d=We(),h=De;if(h){if(i===void 0)throw Error(o(407));i=i()}else i=n();var b=!Lt((Le||d).memoizedState,i);if(b&&(d.memoizedState=i,lt=!0),d=d.queue,Tc(Gh.bind(null,l,d,e),[e]),d.getSnapshot!==n||b||Xe!==null&&Xe.memoizedState.tag&1){if(l.flags|=2048,zi(9,Uh.bind(null,l,d,i,n),{destroy:void 0},null),Pe===null)throw Error(o(349));h||(la&60)!==0||qh(l,n,i)}return i}function qh(e,n,i){e.flags|=16384,e={getSnapshot:n,value:i},n=we.updateQueue,n===null?(n=ml(),we.updateQueue=n,n.stores=[e]):(i=n.stores,i===null?n.stores=[e]:i.push(e))}function Uh(e,n,i,l){n.value=i,n.getSnapshot=l,Hh(n)&&$h(e)}function Gh(e,n,i){return i(function(){Hh(n)&&$h(e)})}function Hh(e){var n=e.getSnapshot;e=e.value;try{var i=n();return!Lt(e,i)}catch{return!0}}function $h(e){var n=ia(e,2);n!==null&&St(n,e,2)}function kc(e){var n=Rt();if(typeof e=="function"){var i=e;if(e=i(),Ia){ta(!0);try{i()}finally{ta(!1)}}}return n.memoizedState=n.baseState=e,n.queue={pending:null,lanes:0,dispatch:null,lastRenderedReducer:Tn,lastRenderedState:e},n}function Ih(e,n,i,l){return e.baseState=i,Ac(e,Le,typeof l=="function"?l:Tn)}function rv(e,n,i,l,d){if(_l(e))throw Error(o(485));if(e=n.action,e!==null){var h={payload:d,action:e,next:null,isTransition:!0,status:"pending",value:null,reason:null,listeners:[],then:function(b){h.listeners.push(b)}};j.T!==null?i(!0):h.isTransition=!1,l(h),i=n.pending,i===null?(h.next=n.pending=h,Vh(n,h)):(h.next=i.next,n.pending=i.next=h)}}function Vh(e,n){var i=n.action,l=n.payload,d=e.state;if(n.isTransition){var h=j.T,b={};j.T=b;try{var y=i(d,l),E=j.S;E!==null&&E(b,y),Yh(e,n,y)}catch(L){Rc(e,n,L)}finally{j.T=h}}else try{h=i(d,l),Yh(e,n,h)}catch(L){Rc(e,n,L)}}function Yh(e,n,i){i!==null&&typeof i=="object"&&typeof i.then=="function"?i.then(function(l){Zh(e,n,l)},function(l){return Rc(e,n,l)}):Zh(e,n,i)}function Zh(e,n,i){n.status="fulfilled",n.value=i,Kh(n),e.state=i,n=e.pending,n!==null&&(i=n.next,i===n?e.pending=null:(i=i.next,n.next=i,Vh(e,i)))}function Rc(e,n,i){var l=e.pending;if(e.pending=null,l!==null){l=l.next;do n.status="rejected",n.reason=i,Kh(n),n=n.next;while(n!==l)}e.action=null}function Kh(e){e=e.listeners;for(var n=0;n<e.length;n++)(0,e[n])()}function Qh(e,n){return n}function Xh(e,n){if(De){var i=Pe.formState;if(i!==null){e:{var l=we;if(De){if(ut){t:{for(var d=ut,h=fn;d.nodeType!==8;){if(!h){d=null;break t}if(d=cn(d.nextSibling),d===null){d=null;break t}}h=d.data,d=h==="F!"||h==="F"?d:null}if(d){ut=cn(d.nextSibling),l=d.data==="F!";break e}}Ga(l)}l=!1}l&&(n=i[0])}}return i=Rt(),i.memoizedState=i.baseState=n,l={pending:null,lanes:0,dispatch:null,lastRenderedReducer:Qh,lastRenderedState:n},i.queue=l,i=gf.bind(null,we,l),l.dispatch=i,l=kc(!1),h=zc.bind(null,we,!1,l.queue),l=Rt(),d={state:n,dispatch:null,action:e,pending:null},l.queue=d,i=rv.bind(null,we,d,h,i),d.dispatch=i,l.memoizedState=e,[n,i,!1]}function Wh(e){var n=We();return Jh(n,Le,e)}function Jh(e,n,i){n=Ac(e,n,Qh)[0],e=xl(Tn)[0],n=typeof n=="object"&&n!==null&&typeof n.then=="function"?Fs(n):n;var l=We(),d=l.queue,h=d.dispatch;return i!==l.memoizedState&&(we.flags|=2048,zi(9,lv.bind(null,d,i),{destroy:void 0},null)),[n,h,e]}function lv(e,n){e.action=n}function ef(e){var n=We(),i=Le;if(i!==null)return Jh(n,i,e);We(),n=n.memoizedState,i=We();var l=i.queue.dispatch;return i.memoizedState=e,[n,l,!1]}function zi(e,n,i,l){return e={tag:e,create:n,inst:i,deps:l,next:null},n=we.updateQueue,n===null&&(n=ml(),we.updateQueue=n),i=n.lastEffect,i===null?n.lastEffect=e.next=e:(l=i.next,i.next=e,e.next=l,n.lastEffect=e),e}function tf(){return We().memoizedState}function bl(e,n,i,l){var d=Rt();we.flags|=e,d.memoizedState=zi(1|n,i,{destroy:void 0},l===void 0?null:l)}function yl(e,n,i,l){var d=We();l=l===void 0?null:l;var h=d.memoizedState.inst;Le!==null&&l!==null&&vc(l,Le.memoizedState.deps)?d.memoizedState=zi(n,i,h,l):(we.flags|=e,d.memoizedState=zi(1|n,i,h,l))}function nf(e,n){bl(8390656,8,e,n)}function Tc(e,n){yl(2048,8,e,n)}function af(e,n){return yl(4,2,e,n)}function sf(e,n){return yl(4,4,e,n)}function rf(e,n){if(typeof n=="function"){e=e();var i=n(e);return function(){typeof i=="function"?i():n(null)}}if(n!=null)return e=e(),n.current=e,function(){n.current=null}}function lf(e,n,i){i=i!=null?i.concat([e]):null,yl(4,4,rf.bind(null,n,e),i)}function Dc(){}function of(e,n){var i=We();n=n===void 0?null:n;var l=i.memoizedState;return n!==null&&vc(n,l[1])?l[0]:(i.memoizedState=[e,n],e)}function cf(e,n){var i=We();n=n===void 0?null:n;var l=i.memoizedState;if(n!==null&&vc(n,l[1]))return l[0];if(l=e(),Ia){ta(!0);try{e()}finally{ta(!1)}}return i.memoizedState=[l,n],l}function Mc(e,n,i){return i===void 0||(la&1073741824)!==0?e.memoizedState=n:(e.memoizedState=i,e=um(),we.lanes|=e,xa|=e,i)}function df(e,n,i,l){return Lt(i,n)?i:Ti.current!==null?(e=Mc(e,i,l),Lt(e,n)||(lt=!0),e):(la&42)===0?(lt=!0,e.memoizedState=i):(e=um(),we.lanes|=e,xa|=e,n)}function uf(e,n,i,l,d){var h=ee.p;ee.p=h!==0&&8>h?h:8;var b=j.T,y={};j.T=y,zc(e,!1,n,i);try{var E=d(),L=j.S;if(L!==null&&L(y,E),E!==null&&typeof E=="object"&&typeof E.then=="function"){var V=av(E,l);Ps(e,n,V,Pt(e))}else Ps(e,n,l,Pt(e))}catch(Q){Ps(e,n,{then:function(){},status:"rejected",reason:Q},Pt())}finally{ee.p=h,j.T=b}}function ov(){}function Oc(e,n,i,l){if(e.tag!==5)throw Error(o(476));var d=pf(e).queue;uf(e,d,n,ve,i===null?ov:function(){return hf(e),i(l)})}function pf(e){var n=e.memoizedState;if(n!==null)return n;n={memoizedState:ve,baseState:ve,baseQueue:null,queue:{pending:null,lanes:0,dispatch:null,lastRenderedReducer:Tn,lastRenderedState:ve},next:null};var i={};return n.next={memoizedState:i,baseState:i,baseQueue:null,queue:{pending:null,lanes:0,dispatch:null,lastRenderedReducer:Tn,lastRenderedState:i},next:null},e.memoizedState=n,e=e.alternate,e!==null&&(e.memoizedState=n),n}function hf(e){var n=pf(e).next.queue;Ps(e,n,{},Pt())}function Lc(){return vt(sr)}function ff(){return We().memoizedState}function mf(){return We().memoizedState}function cv(e){for(var n=e.return;n!==null;){switch(n.tag){case 24:case 3:var i=Pt();e=ua(i);var l=pa(n,e,i);l!==null&&(St(l,n,i),Gs(l,n,i)),n={cache:bc()},e.payload=n;return}n=n.return}}function dv(e,n,i){var l=Pt();i={lane:l,revertLane:0,action:i,hasEagerState:!1,eagerState:null,next:null},_l(e)?xf(n,i):(i=uc(e,n,i,l),i!==null&&(St(i,e,l),bf(i,n,l)))}function gf(e,n,i){var l=Pt();Ps(e,n,i,l)}function Ps(e,n,i,l){var d={lane:l,revertLane:0,action:i,hasEagerState:!1,eagerState:null,next:null};if(_l(e))xf(n,d);else{var h=e.alternate;if(e.lanes===0&&(h===null||h.lanes===0)&&(h=n.lastRenderedReducer,h!==null))try{var b=n.lastRenderedState,y=h(b,i);if(d.hasEagerState=!0,d.eagerState=y,Lt(y,b))return al(e,n,d,0),Pe===null&&nl(),!1}catch{}if(i=uc(e,n,d,l),i!==null)return St(i,e,l),bf(i,n,l),!0}return!1}function zc(e,n,i,l){if(l={lane:2,revertLane:Sd(),action:l,hasEagerState:!1,eagerState:null,next:null},_l(e)){if(n)throw Error(o(479))}else n=uc(e,i,l,2),n!==null&&St(n,e,2)}function _l(e){var n=e.alternate;return e===we||n!==null&&n===we}function xf(e,n){Oi=hl=!0;var i=e.pending;i===null?n.next=n:(n.next=i.next,i.next=n),e.pending=n}function bf(e,n,i){if((i&4194176)!==0){var l=n.lanes;l&=e.pendingLanes,i|=l,n.lanes=i,Np(e,i)}}var gn={readContext:vt,use:gl,useCallback:Qe,useContext:Qe,useEffect:Qe,useImperativeHandle:Qe,useLayoutEffect:Qe,useInsertionEffect:Qe,useMemo:Qe,useReducer:Qe,useRef:Qe,useState:Qe,useDebugValue:Qe,useDeferredValue:Qe,useTransition:Qe,useSyncExternalStore:Qe,useId:Qe};gn.useCacheRefresh=Qe,gn.useMemoCache=Qe,gn.useHostTransitionStatus=Qe,gn.useFormState=Qe,gn.useActionState=Qe,gn.useOptimistic=Qe;var Va={readContext:vt,use:gl,useCallback:function(e,n){return Rt().memoizedState=[e,n===void 0?null:n],e},useContext:vt,useEffect:nf,useImperativeHandle:function(e,n,i){i=i!=null?i.concat([e]):null,bl(4194308,4,rf.bind(null,n,e),i)},useLayoutEffect:function(e,n){return bl(4194308,4,e,n)},useInsertionEffect:function(e,n){bl(4,2,e,n)},useMemo:function(e,n){var i=Rt();n=n===void 0?null:n;var l=e();if(Ia){ta(!0);try{e()}finally{ta(!1)}}return i.memoizedState=[l,n],l},useReducer:function(e,n,i){var l=Rt();if(i!==void 0){var d=i(n);if(Ia){ta(!0);try{i(n)}finally{ta(!1)}}}else d=n;return l.memoizedState=l.baseState=d,e={pending:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:d},l.queue=e,e=e.dispatch=dv.bind(null,we,e),[l.memoizedState,e]},useRef:function(e){var n=Rt();return e={current:e},n.memoizedState=e},useState:function(e){e=kc(e);var n=e.queue,i=gf.bind(null,we,n);return n.dispatch=i,[e.memoizedState,i]},useDebugValue:Dc,useDeferredValue:function(e,n){var i=Rt();return Mc(i,e,n)},useTransition:function(){var e=kc(!1);return e=uf.bind(null,we,e.queue,!0,!1),Rt().memoizedState=e,[!1,e]},useSyncExternalStore:function(e,n,i){var l=we,d=Rt();if(De){if(i===void 0)throw Error(o(407));i=i()}else{if(i=n(),Pe===null)throw Error(o(349));(ke&60)!==0||qh(l,n,i)}d.memoizedState=i;var h={value:i,getSnapshot:n};return d.queue=h,nf(Gh.bind(null,l,h,e),[e]),l.flags|=2048,zi(9,Uh.bind(null,l,h,i,n),{destroy:void 0},null),i},useId:function(){var e=Rt(),n=Pe.identifierPrefix;if(De){var i=kn,l=Nn;i=(l&~(1<<32-Ot(l)-1)).toString(32)+i,n=":"+n+"R"+i,i=fl++,0<i&&(n+="H"+i.toString(32)),n+=":"}else i=iv++,n=":"+n+"r"+i.toString(32)+":";return e.memoizedState=n},useCacheRefresh:function(){return Rt().memoizedState=cv.bind(null,we)}};Va.useMemoCache=jc,Va.useHostTransitionStatus=Lc,Va.useFormState=Xh,Va.useActionState=Xh,Va.useOptimistic=function(e){var n=Rt();n.memoizedState=n.baseState=e;var i={pending:null,lanes:0,dispatch:null,lastRenderedReducer:null,lastRenderedState:null};return n.queue=i,n=zc.bind(null,we,!0,i),i.dispatch=n,[e,n]};var oa={readContext:vt,use:gl,useCallback:of,useContext:vt,useEffect:Tc,useImperativeHandle:lf,useInsertionEffect:af,useLayoutEffect:sf,useMemo:cf,useReducer:xl,useRef:tf,useState:function(){return xl(Tn)},useDebugValue:Dc,useDeferredValue:function(e,n){var i=We();return df(i,Le.memoizedState,e,n)},useTransition:function(){var e=xl(Tn)[0],n=We().memoizedState;return[typeof e=="boolean"?e:Fs(e),n]},useSyncExternalStore:Ph,useId:ff};oa.useCacheRefresh=mf,oa.useMemoCache=jc,oa.useHostTransitionStatus=Lc,oa.useFormState=Wh,oa.useActionState=Wh,oa.useOptimistic=function(e,n){var i=We();return Ih(i,Le,e,n)};var Ya={readContext:vt,use:gl,useCallback:of,useContext:vt,useEffect:Tc,useImperativeHandle:lf,useInsertionEffect:af,useLayoutEffect:sf,useMemo:cf,useReducer:Nc,useRef:tf,useState:function(){return Nc(Tn)},useDebugValue:Dc,useDeferredValue:function(e,n){var i=We();return Le===null?Mc(i,e,n):df(i,Le.memoizedState,e,n)},useTransition:function(){var e=Nc(Tn)[0],n=We().memoizedState;return[typeof e=="boolean"?e:Fs(e),n]},useSyncExternalStore:Ph,useId:ff};Ya.useCacheRefresh=mf,Ya.useMemoCache=jc,Ya.useHostTransitionStatus=Lc,Ya.useFormState=ef,Ya.useActionState=ef,Ya.useOptimistic=function(e,n){var i=We();return Le!==null?Ih(i,Le,e,n):(i.baseState=e,[e,i.queue.dispatch])};function Bc(e,n,i,l){n=e.memoizedState,i=i(l,n),i=i==null?n:k({},n,i),e.memoizedState=i,e.lanes===0&&(e.updateQueue.baseState=i)}var Fc={isMounted:function(e){return(e=e._reactInternals)?W(e)===e:!1},enqueueSetState:function(e,n,i){e=e._reactInternals;var l=Pt(),d=ua(l);d.payload=n,i!=null&&(d.callback=i),n=pa(e,d,l),n!==null&&(St(n,e,l),Gs(n,e,l))},enqueueReplaceState:function(e,n,i){e=e._reactInternals;var l=Pt(),d=ua(l);d.tag=1,d.payload=n,i!=null&&(d.callback=i),n=pa(e,d,l),n!==null&&(St(n,e,l),Gs(n,e,l))},enqueueForceUpdate:function(e,n){e=e._reactInternals;var i=Pt(),l=ua(i);l.tag=2,n!=null&&(l.callback=n),n=pa(e,l,i),n!==null&&(St(n,e,i),Gs(n,e,i))}};function yf(e,n,i,l,d,h,b){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(l,h,b):n.prototype&&n.prototype.isPureReactComponent?!js(i,l)||!js(d,h):!0}function _f(e,n,i,l){e=n.state,typeof n.componentWillReceiveProps=="function"&&n.componentWillReceiveProps(i,l),typeof n.UNSAFE_componentWillReceiveProps=="function"&&n.UNSAFE_componentWillReceiveProps(i,l),n.state!==e&&Fc.enqueueReplaceState(n,n.state,null)}function Za(e,n){var i=n;if("ref"in n){i={};for(var l in n)l!=="ref"&&(i[l]=n[l])}if(e=e.defaultProps){i===n&&(i=k({},i));for(var d in e)i[d]===void 0&&(i[d]=e[d])}return i}var vl=typeof reportError=="function"?reportError:function(e){if(typeof window=="object"&&typeof window.ErrorEvent=="function"){var n=new window.ErrorEvent("error",{bubbles:!0,cancelable:!0,message:typeof e=="object"&&e!==null&&typeof e.message=="string"?String(e.message):String(e),error:e});if(!window.dispatchEvent(n))return}else if(typeof process=="object"&&typeof process.emit=="function"){process.emit("uncaughtException",e);return}console.error(e)};function vf(e){vl(e)}function wf(e){console.error(e)}function Cf(e){vl(e)}function wl(e,n){try{var i=e.onUncaughtError;i(n.value,{componentStack:n.stack})}catch(l){setTimeout(function(){throw l})}}function Ef(e,n,i){try{var l=e.onCaughtError;l(i.value,{componentStack:i.stack,errorBoundary:n.tag===1?n.stateNode:null})}catch(d){setTimeout(function(){throw d})}}function Pc(e,n,i){return i=ua(i),i.tag=3,i.payload={element:null},i.callback=function(){wl(e,n)},i}function Sf(e){return e=ua(e),e.tag=3,e}function jf(e,n,i,l){var d=i.type.getDerivedStateFromError;if(typeof d=="function"){var h=l.value;e.payload=function(){return d(h)},e.callback=function(){Ef(n,i,l)}}var b=i.stateNode;b!==null&&typeof b.componentDidCatch=="function"&&(e.callback=function(){Ef(n,i,l),typeof d!="function"&&(ba===null?ba=new Set([this]):ba.add(this));var y=l.stack;this.componentDidCatch(l.value,{componentStack:y!==null?y:""})})}function uv(e,n,i,l,d){if(i.flags|=32768,l!==null&&typeof l=="object"&&typeof l.then=="function"){if(n=i.alternate,n!==null&&Us(n,i,d,!0),i=Yt.current,i!==null){switch(i.tag){case 13:return mn===null?_d():i.alternate===null&&Ze===0&&(Ze=3),i.flags&=-257,i.flags|=65536,i.lanes=d,l===mc?i.flags|=16384:(n=i.updateQueue,n===null?i.updateQueue=new Set([l]):n.add(l),wd(e,l,d)),!1;case 22:return i.flags|=65536,l===mc?i.flags|=16384:(n=i.updateQueue,n===null?(n={transitions:null,markerInstances:null,retryQueue:new Set([l])},i.updateQueue=n):(i=n.retryQueue,i===null?n.retryQueue=new Set([l]):i.add(l)),wd(e,l,d)),!1}throw Error(o(435,i.tag))}return wd(e,l,d),_d(),!1}if(De)return n=Yt.current,n!==null?((n.flags&65536)===0&&(n.flags|=256),n.flags|=65536,n.lanes=d,l!==fc&&(e=Error(o(422),{cause:l}),Rs($t(e,i)))):(l!==fc&&(n=Error(o(423),{cause:l}),Rs($t(n,i))),e=e.current.alternate,e.flags|=65536,d&=-d,e.lanes|=d,l=$t(l,i),d=Pc(e.stateNode,l,d),ed(e,d),Ze!==4&&(Ze=2)),!1;var h=Error(o(520),{cause:l});if(h=$t(h,i),Qs===null?Qs=[h]:Qs.push(h),Ze!==4&&(Ze=2),n===null)return!0;l=$t(l,i),i=n;do{switch(i.tag){case 3:return i.flags|=65536,e=d&-d,i.lanes|=e,e=Pc(i.stateNode,l,e),ed(i,e),!1;case 1:if(n=i.type,h=i.stateNode,(i.flags&128)===0&&(typeof n.getDerivedStateFromError=="function"||h!==null&&typeof h.componentDidCatch=="function"&&(ba===null||!ba.has(h))))return i.flags|=65536,d&=-d,i.lanes|=d,d=Sf(d),jf(d,e,i,l),ed(i,d),!1}i=i.return}while(i!==null);return!1}var Af=Error(o(461)),lt=!1;function pt(e,n,i,l){n.child=e===null?Th(n,null,i,l):Ha(n,e.child,i,l)}function Nf(e,n,i,l,d){i=i.render;var h=n.ref;if("ref"in l){var b={};for(var y in l)y!=="ref"&&(b[y]=l[y])}else b=l;return Qa(n),l=wc(e,n,i,b,h,d),y=Cc(),e!==null&&!lt?(Ec(e,n,d),Dn(e,n,d)):(De&&y&&pc(n),n.flags|=1,pt(e,n,l,d),n.child)}function kf(e,n,i,l,d){if(e===null){var h=i.type;return typeof h=="function"&&!od(h)&&h.defaultProps===void 0&&i.compare===null?(n.tag=15,n.type=h,Rf(e,n,h,l,d)):(e=Al(i.type,null,l,n,n.mode,d),e.ref=n.ref,e.return=n,n.child=e)}if(h=e.child,!Zc(e,d)){var b=h.memoizedProps;if(i=i.compare,i=i!==null?i:js,i(b,l)&&e.ref===n.ref)return Dn(e,n,d)}return n.flags|=1,e=ga(h,l),e.ref=n.ref,e.return=n,n.child=e}function Rf(e,n,i,l,d){if(e!==null){var h=e.memoizedProps;if(js(h,l)&&e.ref===n.ref)if(lt=!1,n.pendingProps=l=h,Zc(e,d))(e.flags&131072)!==0&&(lt=!0);else return n.lanes=e.lanes,Dn(e,n,d)}return qc(e,n,i,l,d)}function Tf(e,n,i){var l=n.pendingProps,d=l.children,h=(n.stateNode._pendingVisibility&2)!==0,b=e!==null?e.memoizedState:null;if(qs(e,n),l.mode==="hidden"||h){if((n.flags&128)!==0){if(l=b!==null?b.baseLanes|i:i,e!==null){for(d=n.child=e.child,h=0;d!==null;)h=h|d.lanes|d.childLanes,d=d.sibling;n.childLanes=h&~l}else n.childLanes=0,n.child=null;return Df(e,n,l,i)}if((i&536870912)!==0)n.memoizedState={baseLanes:0,cachePool:null},e!==null&&pl(n,b!==null?b.cachePool:null),b!==null?Dh(n,b):gc(),Mh(n);else return n.lanes=n.childLanes=536870912,Df(e,n,b!==null?b.baseLanes|i:i,i)}else b!==null?(pl(n,b.cachePool),Dh(n,b),ra(),n.memoizedState=null):(e!==null&&pl(n,null),gc(),ra());return pt(e,n,d,i),n.child}function Df(e,n,i,l){var d=_c();return d=d===null?null:{parent:at._currentValue,pool:d},n.memoizedState={baseLanes:i,cachePool:d},e!==null&&pl(n,null),gc(),Mh(n),e!==null&&Us(e,n,l,!0),null}function qs(e,n){var i=n.ref;if(i===null)e!==null&&e.ref!==null&&(n.flags|=2097664);else{if(typeof i!="function"&&typeof i!="object")throw Error(o(284));(e===null||e.ref!==i)&&(n.flags|=2097664)}}function qc(e,n,i,l,d){return Qa(n),i=wc(e,n,i,l,void 0,d),l=Cc(),e!==null&&!lt?(Ec(e,n,d),Dn(e,n,d)):(De&&l&&pc(n),n.flags|=1,pt(e,n,i,d),n.child)}function Mf(e,n,i,l,d,h){return Qa(n),n.updateQueue=null,i=Fh(n,l,i,d),Bh(e),l=Cc(),e!==null&&!lt?(Ec(e,n,h),Dn(e,n,h)):(De&&l&&pc(n),n.flags|=1,pt(e,n,i,h),n.child)}function Of(e,n,i,l,d){if(Qa(n),n.stateNode===null){var h=Ai,b=i.contextType;typeof b=="object"&&b!==null&&(h=vt(b)),h=new i(l,h),n.memoizedState=h.state!==null&&h.state!==void 0?h.state:null,h.updater=Fc,n.stateNode=h,h._reactInternals=n,h=n.stateNode,h.props=l,h.state=n.memoizedState,h.refs={},Wc(n),b=i.contextType,h.context=typeof b=="object"&&b!==null?vt(b):Ai,h.state=n.memoizedState,b=i.getDerivedStateFromProps,typeof b=="function"&&(Bc(n,i,b,l),h.state=n.memoizedState),typeof i.getDerivedStateFromProps=="function"||typeof h.getSnapshotBeforeUpdate=="function"||typeof h.UNSAFE_componentWillMount!="function"&&typeof h.componentWillMount!="function"||(b=h.state,typeof h.componentWillMount=="function"&&h.componentWillMount(),typeof h.UNSAFE_componentWillMount=="function"&&h.UNSAFE_componentWillMount(),b!==h.state&&Fc.enqueueReplaceState(h,h.state,null),$s(n,l,h,d),Hs(),h.state=n.memoizedState),typeof h.componentDidMount=="function"&&(n.flags|=4194308),l=!0}else if(e===null){h=n.stateNode;var y=n.memoizedProps,E=Za(i,y);h.props=E;var L=h.context,V=i.contextType;b=Ai,typeof V=="object"&&V!==null&&(b=vt(V));var Q=i.getDerivedStateFromProps;V=typeof Q=="function"||typeof h.getSnapshotBeforeUpdate=="function",y=n.pendingProps!==y,V||typeof h.UNSAFE_componentWillReceiveProps!="function"&&typeof h.componentWillReceiveProps!="function"||(y||L!==b)&&_f(n,h,l,b),da=!1;var G=n.memoizedState;h.state=G,$s(n,l,h,d),Hs(),L=n.memoizedState,y||G!==L||da?(typeof Q=="function"&&(Bc(n,i,Q,l),L=n.memoizedState),(E=da||yf(n,i,E,l,G,L,b))?(V||typeof h.UNSAFE_componentWillMount!="function"&&typeof h.componentWillMount!="function"||(typeof h.componentWillMount=="function"&&h.componentWillMount(),typeof h.UNSAFE_componentWillMount=="function"&&h.UNSAFE_componentWillMount()),typeof h.componentDidMount=="function"&&(n.flags|=4194308)):(typeof h.componentDidMount=="function"&&(n.flags|=4194308),n.memoizedProps=l,n.memoizedState=L),h.props=l,h.state=L,h.context=b,l=E):(typeof h.componentDidMount=="function"&&(n.flags|=4194308),l=!1)}else{h=n.stateNode,Jc(e,n),b=n.memoizedProps,V=Za(i,b),h.props=V,Q=n.pendingProps,G=h.context,L=i.contextType,E=Ai,typeof L=="object"&&L!==null&&(E=vt(L)),y=i.getDerivedStateFromProps,(L=typeof y=="function"||typeof h.getSnapshotBeforeUpdate=="function")||typeof h.UNSAFE_componentWillReceiveProps!="function"&&typeof h.componentWillReceiveProps!="function"||(b!==Q||G!==E)&&_f(n,h,l,E),da=!1,G=n.memoizedState,h.state=G,$s(n,l,h,d),Hs();var I=n.memoizedState;b!==Q||G!==I||da||e!==null&&e.dependencies!==null&&Cl(e.dependencies)?(typeof y=="function"&&(Bc(n,i,y,l),I=n.memoizedState),(V=da||yf(n,i,V,l,G,I,E)||e!==null&&e.dependencies!==null&&Cl(e.dependencies))?(L||typeof h.UNSAFE_componentWillUpdate!="function"&&typeof h.componentWillUpdate!="function"||(typeof h.componentWillUpdate=="function"&&h.componentWillUpdate(l,I,E),typeof h.UNSAFE_componentWillUpdate=="function"&&h.UNSAFE_componentWillUpdate(l,I,E)),typeof h.componentDidUpdate=="function"&&(n.flags|=4),typeof h.getSnapshotBeforeUpdate=="function"&&(n.flags|=1024)):(typeof h.componentDidUpdate!="function"||b===e.memoizedProps&&G===e.memoizedState||(n.flags|=4),typeof h.getSnapshotBeforeUpdate!="function"||b===e.memoizedProps&&G===e.memoizedState||(n.flags|=1024),n.memoizedProps=l,n.memoizedState=I),h.props=l,h.state=I,h.context=E,l=V):(typeof h.componentDidUpdate!="function"||b===e.memoizedProps&&G===e.memoizedState||(n.flags|=4),typeof h.getSnapshotBeforeUpdate!="function"||b===e.memoizedProps&&G===e.memoizedState||(n.flags|=1024),l=!1)}return h=l,qs(e,n),l=(n.flags&128)!==0,h||l?(h=n.stateNode,i=l&&typeof i.getDerivedStateFromError!="function"?null:h.render(),n.flags|=1,e!==null&&l?(n.child=Ha(n,e.child,null,d),n.child=Ha(n,null,i,d)):pt(e,n,i,d),n.memoizedState=h.state,e=n.child):e=Dn(e,n,d),e}function Lf(e,n,i,l){return ks(),n.flags|=256,pt(e,n,i,l),n.child}var Uc={dehydrated:null,treeContext:null,retryLane:0};function Gc(e){return{baseLanes:e,cachePool:zh()}}function Hc(e,n,i){return e=e!==null?e.childLanes&~i:0,n&&(e|=Xt),e}function zf(e,n,i){var l=n.pendingProps,d=!1,h=(n.flags&128)!==0,b;if((b=h)||(b=e!==null&&e.memoizedState===null?!1:(nt.current&2)!==0),b&&(d=!0,n.flags&=-129),b=(n.flags&32)!==0,n.flags&=-33,e===null){if(De){if(d?sa(n):ra(),De){var y=ut,E;if(E=y){e:{for(E=y,y=fn;E.nodeType!==8;){if(!y){y=null;break e}if(E=cn(E.nextSibling),E===null){y=null;break e}}y=E}y!==null?(n.memoizedState={dehydrated:y,treeContext:qa!==null?{id:Nn,overflow:kn}:null,retryLane:536870912},E=Qt(18,null,null,0),E.stateNode=y,E.return=n,n.child=E,Et=n,ut=null,E=!0):E=!1}E||Ga(n)}if(y=n.memoizedState,y!==null&&(y=y.dehydrated,y!==null))return y.data==="$!"?n.lanes=16:n.lanes=536870912,null;Rn(n)}return y=l.children,l=l.fallback,d?(ra(),d=n.mode,y=Ic({mode:"hidden",children:y},d),l=Wa(l,d,i,null),y.return=n,l.return=n,y.sibling=l,n.child=y,d=n.child,d.memoizedState=Gc(i),d.childLanes=Hc(e,b,i),n.memoizedState=Uc,l):(sa(n),$c(n,y))}if(E=e.memoizedState,E!==null&&(y=E.dehydrated,y!==null)){if(h)n.flags&256?(sa(n),n.flags&=-257,n=Vc(e,n,i)):n.memoizedState!==null?(ra(),n.child=e.child,n.flags|=128,n=null):(ra(),d=l.fallback,y=n.mode,l=Ic({mode:"visible",children:l.children},y),d=Wa(d,y,i,null),d.flags|=2,l.return=n,d.return=n,l.sibling=d,n.child=l,Ha(n,e.child,null,i),l=n.child,l.memoizedState=Gc(i),l.childLanes=Hc(e,b,i),n.memoizedState=Uc,n=d);else if(sa(n),y.data==="$!"){if(b=y.nextSibling&&y.nextSibling.dataset,b)var L=b.dgst;b=L,l=Error(o(419)),l.stack="",l.digest=b,Rs({value:l,source:null,stack:null}),n=Vc(e,n,i)}else if(lt||Us(e,n,i,!1),b=(i&e.childLanes)!==0,lt||b){if(b=Pe,b!==null){if(l=i&-i,(l&42)!==0)l=1;else switch(l){case 2:l=1;break;case 8:l=4;break;case 32:l=16;break;case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:l=64;break;case 268435456:l=134217728;break;default:l=0}if(l=(l&(b.suspendedLanes|i))!==0?0:l,l!==0&&l!==E.retryLane)throw E.retryLane=l,ia(e,l),St(b,e,l),Af}y.data==="$?"||_d(),n=Vc(e,n,i)}else y.data==="$?"?(n.flags|=128,n.child=e.child,n=jv.bind(null,e),y._reactRetry=n,n=null):(e=E.treeContext,ut=cn(y.nextSibling),Et=n,De=!0,ln=null,fn=!1,e!==null&&(It[Vt++]=Nn,It[Vt++]=kn,It[Vt++]=qa,Nn=e.id,kn=e.overflow,qa=n),n=$c(n,l.children),n.flags|=4096);return n}return d?(ra(),d=l.fallback,y=n.mode,E=e.child,L=E.sibling,l=ga(E,{mode:"hidden",children:l.children}),l.subtreeFlags=E.subtreeFlags&31457280,L!==null?d=ga(L,d):(d=Wa(d,y,i,null),d.flags|=2),d.return=n,l.return=n,l.sibling=d,n.child=l,l=d,d=n.child,y=e.child.memoizedState,y===null?y=Gc(i):(E=y.cachePool,E!==null?(L=at._currentValue,E=E.parent!==L?{parent:L,pool:L}:E):E=zh(),y={baseLanes:y.baseLanes|i,cachePool:E}),d.memoizedState=y,d.childLanes=Hc(e,b,i),n.memoizedState=Uc,l):(sa(n),i=e.child,e=i.sibling,i=ga(i,{mode:"visible",children:l.children}),i.return=n,i.sibling=null,e!==null&&(b=n.deletions,b===null?(n.deletions=[e],n.flags|=16):b.push(e)),n.child=i,n.memoizedState=null,i)}function $c(e,n){return n=Ic({mode:"visible",children:n},e.mode),n.return=e,e.child=n}function Ic(e,n){return om(e,n,0,null)}function Vc(e,n,i){return Ha(n,e.child,null,i),e=$c(n,n.pendingProps.children),e.flags|=2,n.memoizedState=null,e}function Bf(e,n,i){e.lanes|=n;var l=e.alternate;l!==null&&(l.lanes|=n),Qc(e.return,n,i)}function Yc(e,n,i,l,d){var h=e.memoizedState;h===null?e.memoizedState={isBackwards:n,rendering:null,renderingStartTime:0,last:l,tail:i,tailMode:d}:(h.isBackwards=n,h.rendering=null,h.renderingStartTime=0,h.last=l,h.tail=i,h.tailMode=d)}function Ff(e,n,i){var l=n.pendingProps,d=l.revealOrder,h=l.tail;if(pt(e,n,l.children,i),l=nt.current,(l&2)!==0)l=l&1|2,n.flags|=128;else{if(e!==null&&(e.flags&128)!==0)e:for(e=n.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&Bf(e,i,n);else if(e.tag===19)Bf(e,i,n);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===n)break e;for(;e.sibling===null;){if(e.return===null||e.return===n)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}l&=1}switch(Be(nt,l),d){case"forwards":for(i=n.child,d=null;i!==null;)e=i.alternate,e!==null&&ul(e)===null&&(d=i),i=i.sibling;i=d,i===null?(d=n.child,n.child=null):(d=i.sibling,i.sibling=null),Yc(n,!1,d,i,h);break;case"backwards":for(i=null,d=n.child,n.child=null;d!==null;){if(e=d.alternate,e!==null&&ul(e)===null){n.child=d;break}e=d.sibling,d.sibling=i,i=d,d=e}Yc(n,!0,i,null,h);break;case"together":Yc(n,!1,null,null,void 0);break;default:n.memoizedState=null}return n.child}function Dn(e,n,i){if(e!==null&&(n.dependencies=e.dependencies),xa|=n.lanes,(i&n.childLanes)===0)if(e!==null){if(Us(e,n,i,!1),(i&n.childLanes)===0)return null}else return null;if(e!==null&&n.child!==e.child)throw Error(o(153));if(n.child!==null){for(e=n.child,i=ga(e,e.pendingProps),n.child=i,i.return=n;e.sibling!==null;)e=e.sibling,i=i.sibling=ga(e,e.pendingProps),i.return=n;i.sibling=null}return n.child}function Zc(e,n){return(e.lanes&n)!==0?!0:(e=e.dependencies,!!(e!==null&&Cl(e)))}function pv(e,n,i){switch(n.tag){case 3:ie(n,n.stateNode.containerInfo),ca(n,at,e.memoizedState.cache),ks();break;case 27:case 5:En(n);break;case 4:ie(n,n.stateNode.containerInfo);break;case 10:ca(n,n.type,n.memoizedProps.value);break;case 13:var l=n.memoizedState;if(l!==null)return l.dehydrated!==null?(sa(n),n.flags|=128,null):(i&n.child.childLanes)!==0?zf(e,n,i):(sa(n),e=Dn(e,n,i),e!==null?e.sibling:null);sa(n);break;case 19:var d=(e.flags&128)!==0;if(l=(i&n.childLanes)!==0,l||(Us(e,n,i,!1),l=(i&n.childLanes)!==0),d){if(l)return Ff(e,n,i);n.flags|=128}if(d=n.memoizedState,d!==null&&(d.rendering=null,d.tail=null,d.lastEffect=null),Be(nt,nt.current),l)break;return null;case 22:case 23:return n.lanes=0,Tf(e,n,i);case 24:ca(n,at,e.memoizedState.cache)}return Dn(e,n,i)}function Pf(e,n,i){if(e!==null)if(e.memoizedProps!==n.pendingProps)lt=!0;else{if(!Zc(e,i)&&(n.flags&128)===0)return lt=!1,pv(e,n,i);lt=(e.flags&131072)!==0}else lt=!1,De&&(n.flags&1048576)!==0&&wh(n,rl,n.index);switch(n.lanes=0,n.tag){case 16:e:{e=n.pendingProps;var l=n.elementType,d=l._init;if(l=d(l._payload),n.type=l,typeof l=="function")od(l)?(e=Za(l,e),n.tag=1,n=Of(null,n,l,e,i)):(n.tag=0,n=qc(null,n,l,e,i));else{if(l!=null){if(d=l.$$typeof,d===R){n.tag=11,n=Nf(null,n,l,e,i);break e}else if(d===C){n.tag=14,n=kf(null,n,l,e,i);break e}}throw n=O(l)||l,Error(o(306,n,""))}}return n;case 0:return qc(e,n,n.type,n.pendingProps,i);case 1:return l=n.type,d=Za(l,n.pendingProps),Of(e,n,l,d,i);case 3:e:{if(ie(n,n.stateNode.containerInfo),e===null)throw Error(o(387));var h=n.pendingProps;d=n.memoizedState,l=d.element,Jc(e,n),$s(n,h,null,i);var b=n.memoizedState;if(h=b.cache,ca(n,at,h),h!==d.cache&&Xc(n,[at],i,!0),Hs(),h=b.element,d.isDehydrated)if(d={element:h,isDehydrated:!1,cache:b.cache},n.updateQueue.baseState=d,n.memoizedState=d,n.flags&256){n=Lf(e,n,h,i);break e}else if(h!==l){l=$t(Error(o(424)),n),Rs(l),n=Lf(e,n,h,i);break e}else for(ut=cn(n.stateNode.containerInfo.firstChild),Et=n,De=!0,ln=null,fn=!0,i=Th(n,null,h,i),n.child=i;i;)i.flags=i.flags&-3|4096,i=i.sibling;else{if(ks(),h===l){n=Dn(e,n,i);break e}pt(e,n,h,i)}n=n.child}return n;case 26:return qs(e,n),e===null?(i=Gm(n.type,null,n.pendingProps,null))?n.memoizedState=i:De||(i=n.type,e=n.pendingProps,l=Pl(sn.current).createElement(i),l[_t]=n,l[Nt]=e,ht(l,i,e),rt(l),n.stateNode=l):n.memoizedState=Gm(n.type,e.memoizedProps,n.pendingProps,e.memoizedState),null;case 27:return En(n),e===null&&De&&(l=n.stateNode=Pm(n.type,n.pendingProps,sn.current),Et=n,fn=!0,ut=cn(l.firstChild)),l=n.pendingProps.children,e!==null||De?pt(e,n,l,i):n.child=Ha(n,null,l,i),qs(e,n),n.child;case 5:return e===null&&De&&((d=l=ut)&&(l=Gv(l,n.type,n.pendingProps,fn),l!==null?(n.stateNode=l,Et=n,ut=cn(l.firstChild),fn=!1,d=!0):d=!1),d||Ga(n)),En(n),d=n.type,h=n.pendingProps,b=e!==null?e.memoizedProps:null,l=h.children,Od(d,h)?l=null:b!==null&&Od(d,b)&&(n.flags|=32),n.memoizedState!==null&&(d=wc(e,n,sv,null,null,i),sr._currentValue=d),qs(e,n),pt(e,n,l,i),n.child;case 6:return e===null&&De&&((e=i=ut)&&(i=Hv(i,n.pendingProps,fn),i!==null?(n.stateNode=i,Et=n,ut=null,e=!0):e=!1),e||Ga(n)),null;case 13:return zf(e,n,i);case 4:return ie(n,n.stateNode.containerInfo),l=n.pendingProps,e===null?n.child=Ha(n,null,l,i):pt(e,n,l,i),n.child;case 11:return Nf(e,n,n.type,n.pendingProps,i);case 7:return pt(e,n,n.pendingProps,i),n.child;case 8:return pt(e,n,n.pendingProps.children,i),n.child;case 12:return pt(e,n,n.pendingProps.children,i),n.child;case 10:return l=n.pendingProps,ca(n,n.type,l.value),pt(e,n,l.children,i),n.child;case 9:return d=n.type._context,l=n.pendingProps.children,Qa(n),d=vt(d),l=l(d),n.flags|=1,pt(e,n,l,i),n.child;case 14:return kf(e,n,n.type,n.pendingProps,i);case 15:return Rf(e,n,n.type,n.pendingProps,i);case 19:return Ff(e,n,i);case 22:return Tf(e,n,i);case 24:return Qa(n),l=vt(at),e===null?(d=_c(),d===null&&(d=Pe,h=bc(),d.pooledCache=h,h.refCount++,h!==null&&(d.pooledCacheLanes|=i),d=h),n.memoizedState={parent:l,cache:d},Wc(n),ca(n,at,d)):((e.lanes&i)!==0&&(Jc(e,n),$s(n,null,null,i),Hs()),d=e.memoizedState,h=n.memoizedState,d.parent!==l?(d={parent:l,cache:l},n.memoizedState=d,n.lanes===0&&(n.memoizedState=n.updateQueue.baseState=d),ca(n,at,l)):(l=h.cache,ca(n,at,l),l!==d.cache&&Xc(n,[at],i,!0))),pt(e,n,n.pendingProps.children,i),n.child;case 29:throw n.pendingProps}throw Error(o(156,n.tag))}var Kc=Ae(null),Ka=null,Mn=null;function ca(e,n,i){Be(Kc,n._currentValue),n._currentValue=i}function On(e){e._currentValue=Kc.current,$e(Kc)}function Qc(e,n,i){for(;e!==null;){var l=e.alternate;if((e.childLanes&n)!==n?(e.childLanes|=n,l!==null&&(l.childLanes|=n)):l!==null&&(l.childLanes&n)!==n&&(l.childLanes|=n),e===i)break;e=e.return}}function Xc(e,n,i,l){var d=e.child;for(d!==null&&(d.return=e);d!==null;){var h=d.dependencies;if(h!==null){var b=d.child;h=h.firstContext;e:for(;h!==null;){var y=h;h=d;for(var E=0;E<n.length;E++)if(y.context===n[E]){h.lanes|=i,y=h.alternate,y!==null&&(y.lanes|=i),Qc(h.return,i,e),l||(b=null);break e}h=y.next}}else if(d.tag===18){if(b=d.return,b===null)throw Error(o(341));b.lanes|=i,h=b.alternate,h!==null&&(h.lanes|=i),Qc(b,i,e),b=null}else b=d.child;if(b!==null)b.return=d;else for(b=d;b!==null;){if(b===e){b=null;break}if(d=b.sibling,d!==null){d.return=b.return,b=d;break}b=b.return}d=b}}function Us(e,n,i,l){e=null;for(var d=n,h=!1;d!==null;){if(!h){if((d.flags&524288)!==0)h=!0;else if((d.flags&262144)!==0)break}if(d.tag===10){var b=d.alternate;if(b===null)throw Error(o(387));if(b=b.memoizedProps,b!==null){var y=d.type;Lt(d.pendingProps.value,b.value)||(e!==null?e.push(y):e=[y])}}else if(d===fi.current){if(b=d.alternate,b===null)throw Error(o(387));b.memoizedState.memoizedState!==d.memoizedState.memoizedState&&(e!==null?e.push(sr):e=[sr])}d=d.return}e!==null&&Xc(n,e,i,l),n.flags|=262144}function Cl(e){for(e=e.firstContext;e!==null;){if(!Lt(e.context._currentValue,e.memoizedValue))return!0;e=e.next}return!1}function Qa(e){Ka=e,Mn=null,e=e.dependencies,e!==null&&(e.firstContext=null)}function vt(e){return qf(Ka,e)}function El(e,n){return Ka===null&&Qa(e),qf(e,n)}function qf(e,n){var i=n._currentValue;if(n={context:n,memoizedValue:i,next:null},Mn===null){if(e===null)throw Error(o(308));Mn=n,e.dependencies={lanes:0,firstContext:n},e.flags|=524288}else Mn=Mn.next=n;return i}var da=!1;function Wc(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,lanes:0,hiddenCallbacks:null},callbacks:null}}function Jc(e,n){e=e.updateQueue,n.updateQueue===e&&(n.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,callbacks:null})}function ua(e){return{lane:e,tag:0,payload:null,callback:null,next:null}}function pa(e,n,i){var l=e.updateQueue;if(l===null)return null;if(l=l.shared,(Ve&2)!==0){var d=l.pending;return d===null?n.next=n:(n.next=d.next,d.next=n),l.pending=n,n=il(e),_h(e,null,i),n}return al(e,l,n,i),il(e)}function Gs(e,n,i){if(n=n.updateQueue,n!==null&&(n=n.shared,(i&4194176)!==0)){var l=n.lanes;l&=e.pendingLanes,i|=l,n.lanes=i,Np(e,i)}}function ed(e,n){var i=e.updateQueue,l=e.alternate;if(l!==null&&(l=l.updateQueue,i===l)){var d=null,h=null;if(i=i.firstBaseUpdate,i!==null){do{var b={lane:i.lane,tag:i.tag,payload:i.payload,callback:null,next:null};h===null?d=h=b:h=h.next=b,i=i.next}while(i!==null);h===null?d=h=n:h=h.next=n}else d=h=n;i={baseState:l.baseState,firstBaseUpdate:d,lastBaseUpdate:h,shared:l.shared,callbacks:l.callbacks},e.updateQueue=i;return}e=i.lastBaseUpdate,e===null?i.firstBaseUpdate=n:e.next=n,i.lastBaseUpdate=n}var td=!1;function Hs(){if(td){var e=Mi;if(e!==null)throw e}}function $s(e,n,i,l){td=!1;var d=e.updateQueue;da=!1;var h=d.firstBaseUpdate,b=d.lastBaseUpdate,y=d.shared.pending;if(y!==null){d.shared.pending=null;var E=y,L=E.next;E.next=null,b===null?h=L:b.next=L,b=E;var V=e.alternate;V!==null&&(V=V.updateQueue,y=V.lastBaseUpdate,y!==b&&(y===null?V.firstBaseUpdate=L:y.next=L,V.lastBaseUpdate=E))}if(h!==null){var Q=d.baseState;b=0,V=L=E=null,y=h;do{var G=y.lane&-536870913,I=G!==y.lane;if(I?(ke&G)===G:(l&G)===G){G!==0&&G===Di&&(td=!0),V!==null&&(V=V.next={lane:0,tag:y.tag,payload:y.payload,callback:null,next:null});e:{var oe=e,xe=y;G=n;var Ke=i;switch(xe.tag){case 1:if(oe=xe.payload,typeof oe=="function"){Q=oe.call(Ke,Q,G);break e}Q=oe;break e;case 3:oe.flags=oe.flags&-65537|128;case 0:if(oe=xe.payload,G=typeof oe=="function"?oe.call(Ke,Q,G):oe,G==null)break e;Q=k({},Q,G);break e;case 2:da=!0}}G=y.callback,G!==null&&(e.flags|=64,I&&(e.flags|=8192),I=d.callbacks,I===null?d.callbacks=[G]:I.push(G))}else I={lane:G,tag:y.tag,payload:y.payload,callback:y.callback,next:null},V===null?(L=V=I,E=Q):V=V.next=I,b|=G;if(y=y.next,y===null){if(y=d.shared.pending,y===null)break;I=y,y=I.next,I.next=null,d.lastBaseUpdate=I,d.shared.pending=null}}while(!0);V===null&&(E=Q),d.baseState=E,d.firstBaseUpdate=L,d.lastBaseUpdate=V,h===null&&(d.shared.lanes=0),xa|=b,e.lanes=b,e.memoizedState=Q}}function Uf(e,n){if(typeof e!="function")throw Error(o(191,e));e.call(n)}function Gf(e,n){var i=e.callbacks;if(i!==null)for(e.callbacks=null,e=0;e<i.length;e++)Uf(i[e],n)}function Is(e,n){try{var i=n.updateQueue,l=i!==null?i.lastEffect:null;if(l!==null){var d=l.next;i=d;do{if((i.tag&e)===e){l=void 0;var h=i.create,b=i.inst;l=h(),b.destroy=l}i=i.next}while(i!==d)}}catch(y){Fe(n,n.return,y)}}function ha(e,n,i){try{var l=n.updateQueue,d=l!==null?l.lastEffect:null;if(d!==null){var h=d.next;l=h;do{if((l.tag&e)===e){var b=l.inst,y=b.destroy;if(y!==void 0){b.destroy=void 0,d=n;var E=i;try{y()}catch(L){Fe(d,E,L)}}}l=l.next}while(l!==h)}}catch(L){Fe(n,n.return,L)}}function Hf(e){var n=e.updateQueue;if(n!==null){var i=e.stateNode;try{Gf(n,i)}catch(l){Fe(e,e.return,l)}}}function $f(e,n,i){i.props=Za(e.type,e.memoizedProps),i.state=e.memoizedState;try{i.componentWillUnmount()}catch(l){Fe(e,n,l)}}function Xa(e,n){try{var i=e.ref;if(i!==null){var l=e.stateNode;switch(e.tag){case 26:case 27:case 5:var d=l;break;default:d=l}typeof i=="function"?e.refCleanup=i(d):i.current=d}}catch(h){Fe(e,n,h)}}function zt(e,n){var i=e.ref,l=e.refCleanup;if(i!==null)if(typeof l=="function")try{l()}catch(d){Fe(e,n,d)}finally{e.refCleanup=null,e=e.alternate,e!=null&&(e.refCleanup=null)}else if(typeof i=="function")try{i(null)}catch(d){Fe(e,n,d)}else i.current=null}function If(e){var n=e.type,i=e.memoizedProps,l=e.stateNode;try{e:switch(n){case"button":case"input":case"select":case"textarea":i.autoFocus&&l.focus();break e;case"img":i.src?l.src=i.src:i.srcSet&&(l.srcset=i.srcSet)}}catch(d){Fe(e,e.return,d)}}function Vf(e,n,i){try{var l=e.stateNode;Bv(l,e.type,i,n),l[Nt]=n}catch(d){Fe(e,e.return,d)}}function Yf(e){return e.tag===5||e.tag===3||e.tag===26||e.tag===27||e.tag===4}function nd(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||Yf(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==27&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function ad(e,n,i){var l=e.tag;if(l===5||l===6)e=e.stateNode,n?i.nodeType===8?i.parentNode.insertBefore(e,n):i.insertBefore(e,n):(i.nodeType===8?(n=i.parentNode,n.insertBefore(e,i)):(n=i,n.appendChild(e)),i=i._reactRootContainer,i!=null||n.onclick!==null||(n.onclick=Fl));else if(l!==4&&l!==27&&(e=e.child,e!==null))for(ad(e,n,i),e=e.sibling;e!==null;)ad(e,n,i),e=e.sibling}function Sl(e,n,i){var l=e.tag;if(l===5||l===6)e=e.stateNode,n?i.insertBefore(e,n):i.appendChild(e);else if(l!==4&&l!==27&&(e=e.child,e!==null))for(Sl(e,n,i),e=e.sibling;e!==null;)Sl(e,n,i),e=e.sibling}var Ln=!1,Ye=!1,id=!1,Zf=typeof WeakSet=="function"?WeakSet:Set,ot=null,Kf=!1;function hv(e,n){if(e=e.containerInfo,Dd=Il,e=uh(e),rc(e)){if("selectionStart"in e)var i={start:e.selectionStart,end:e.selectionEnd};else e:{i=(i=e.ownerDocument)&&i.defaultView||window;var l=i.getSelection&&i.getSelection();if(l&&l.rangeCount!==0){i=l.anchorNode;var d=l.anchorOffset,h=l.focusNode;l=l.focusOffset;try{i.nodeType,h.nodeType}catch{i=null;break e}var b=0,y=-1,E=-1,L=0,V=0,Q=e,G=null;t:for(;;){for(var I;Q!==i||d!==0&&Q.nodeType!==3||(y=b+d),Q!==h||l!==0&&Q.nodeType!==3||(E=b+l),Q.nodeType===3&&(b+=Q.nodeValue.length),(I=Q.firstChild)!==null;)G=Q,Q=I;for(;;){if(Q===e)break t;if(G===i&&++L===d&&(y=b),G===h&&++V===l&&(E=b),(I=Q.nextSibling)!==null)break;Q=G,G=Q.parentNode}Q=I}i=y===-1||E===-1?null:{start:y,end:E}}else i=null}i=i||{start:0,end:0}}else i=null;for(Md={focusedElem:e,selectionRange:i},Il=!1,ot=n;ot!==null;)if(n=ot,e=n.child,(n.subtreeFlags&1028)!==0&&e!==null)e.return=n,ot=e;else for(;ot!==null;){switch(n=ot,h=n.alternate,e=n.flags,n.tag){case 0:break;case 11:case 15:break;case 1:if((e&1024)!==0&&h!==null){e=void 0,i=n,d=h.memoizedProps,h=h.memoizedState,l=i.stateNode;try{var oe=Za(i.type,d,i.elementType===i.type);e=l.getSnapshotBeforeUpdate(oe,h),l.__reactInternalSnapshotBeforeUpdate=e}catch(xe){Fe(i,i.return,xe)}}break;case 3:if((e&1024)!==0){if(e=n.stateNode.containerInfo,i=e.nodeType,i===9)Bd(e);else if(i===1)switch(e.nodeName){case"HEAD":case"HTML":case"BODY":Bd(e);break;default:e.textContent=""}}break;case 5:case 26:case 27:case 6:case 4:case 17:break;default:if((e&1024)!==0)throw Error(o(163))}if(e=n.sibling,e!==null){e.return=n.return,ot=e;break}ot=n.return}return oe=Kf,Kf=!1,oe}function Qf(e,n,i){var l=i.flags;switch(i.tag){case 0:case 11:case 15:Bn(e,i),l&4&&Is(5,i);break;case 1:if(Bn(e,i),l&4)if(e=i.stateNode,n===null)try{e.componentDidMount()}catch(y){Fe(i,i.return,y)}else{var d=Za(i.type,n.memoizedProps);n=n.memoizedState;try{e.componentDidUpdate(d,n,e.__reactInternalSnapshotBeforeUpdate)}catch(y){Fe(i,i.return,y)}}l&64&&Hf(i),l&512&&Xa(i,i.return);break;case 3:if(Bn(e,i),l&64&&(l=i.updateQueue,l!==null)){if(e=null,i.child!==null)switch(i.child.tag){case 27:case 5:e=i.child.stateNode;break;case 1:e=i.child.stateNode}try{Gf(l,e)}catch(y){Fe(i,i.return,y)}}break;case 26:Bn(e,i),l&512&&Xa(i,i.return);break;case 27:case 5:Bn(e,i),n===null&&l&4&&If(i),l&512&&Xa(i,i.return);break;case 12:Bn(e,i);break;case 13:Bn(e,i),l&4&&Jf(e,i);break;case 22:if(d=i.memoizedState!==null||Ln,!d){n=n!==null&&n.memoizedState!==null||Ye;var h=Ln,b=Ye;Ln=d,(Ye=n)&&!b?fa(e,i,(i.subtreeFlags&8772)!==0):Bn(e,i),Ln=h,Ye=b}l&512&&(i.memoizedProps.mode==="manual"?Xa(i,i.return):zt(i,i.return));break;default:Bn(e,i)}}function Xf(e){var n=e.alternate;n!==null&&(e.alternate=null,Xf(n)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(n=e.stateNode,n!==null&&$o(n)),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}var Je=null,Bt=!1;function zn(e,n,i){for(i=i.child;i!==null;)Wf(e,n,i),i=i.sibling}function Wf(e,n,i){if(Mt&&typeof Mt.onCommitFiberUnmount=="function")try{Mt.onCommitFiberUnmount(fs,i)}catch{}switch(i.tag){case 26:Ye||zt(i,n),zn(e,n,i),i.memoizedState?i.memoizedState.count--:i.stateNode&&(i=i.stateNode,i.parentNode.removeChild(i));break;case 27:Ye||zt(i,n);var l=Je,d=Bt;for(Je=i.stateNode,zn(e,n,i),i=i.stateNode,n=i.attributes;n.length;)i.removeAttributeNode(n[0]);$o(i),Je=l,Bt=d;break;case 5:Ye||zt(i,n);case 6:d=Je;var h=Bt;if(Je=null,zn(e,n,i),Je=d,Bt=h,Je!==null)if(Bt)try{e=Je,l=i.stateNode,e.nodeType===8?e.parentNode.removeChild(l):e.removeChild(l)}catch(b){Fe(i,n,b)}else try{Je.removeChild(i.stateNode)}catch(b){Fe(i,n,b)}break;case 18:Je!==null&&(Bt?(n=Je,i=i.stateNode,n.nodeType===8?zd(n.parentNode,i):n.nodeType===1&&zd(n,i),cr(n)):zd(Je,i.stateNode));break;case 4:l=Je,d=Bt,Je=i.stateNode.containerInfo,Bt=!0,zn(e,n,i),Je=l,Bt=d;break;case 0:case 11:case 14:case 15:Ye||ha(2,i,n),Ye||ha(4,i,n),zn(e,n,i);break;case 1:Ye||(zt(i,n),l=i.stateNode,typeof l.componentWillUnmount=="function"&&$f(i,n,l)),zn(e,n,i);break;case 21:zn(e,n,i);break;case 22:Ye||zt(i,n),Ye=(l=Ye)||i.memoizedState!==null,zn(e,n,i),Ye=l;break;default:zn(e,n,i)}}function Jf(e,n){if(n.memoizedState===null&&(e=n.alternate,e!==null&&(e=e.memoizedState,e!==null&&(e=e.dehydrated,e!==null))))try{cr(e)}catch(i){Fe(n,n.return,i)}}function fv(e){switch(e.tag){case 13:case 19:var n=e.stateNode;return n===null&&(n=e.stateNode=new Zf),n;case 22:return e=e.stateNode,n=e._retryCache,n===null&&(n=e._retryCache=new Zf),n;default:throw Error(o(435,e.tag))}}function sd(e,n){var i=fv(e);n.forEach(function(l){var d=Av.bind(null,e,l);i.has(l)||(i.add(l),l.then(d,d))})}function Zt(e,n){var i=n.deletions;if(i!==null)for(var l=0;l<i.length;l++){var d=i[l],h=e,b=n,y=b;e:for(;y!==null;){switch(y.tag){case 27:case 5:Je=y.stateNode,Bt=!1;break e;case 3:Je=y.stateNode.containerInfo,Bt=!0;break e;case 4:Je=y.stateNode.containerInfo,Bt=!0;break e}y=y.return}if(Je===null)throw Error(o(160));Wf(h,b,d),Je=null,Bt=!1,h=d.alternate,h!==null&&(h.return=null),d.return=null}if(n.subtreeFlags&13878)for(n=n.child;n!==null;)em(n,e),n=n.sibling}var on=null;function em(e,n){var i=e.alternate,l=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:Zt(n,e),Kt(e),l&4&&(ha(3,e,e.return),Is(3,e),ha(5,e,e.return));break;case 1:Zt(n,e),Kt(e),l&512&&(Ye||i===null||zt(i,i.return)),l&64&&Ln&&(e=e.updateQueue,e!==null&&(l=e.callbacks,l!==null&&(i=e.shared.hiddenCallbacks,e.shared.hiddenCallbacks=i===null?l:i.concat(l))));break;case 26:var d=on;if(Zt(n,e),Kt(e),l&512&&(Ye||i===null||zt(i,i.return)),l&4){var h=i!==null?i.memoizedState:null;if(l=e.memoizedState,i===null)if(l===null)if(e.stateNode===null){e:{l=e.type,i=e.memoizedProps,d=d.ownerDocument||d;t:switch(l){case"title":h=d.getElementsByTagName("title")[0],(!h||h[xs]||h[_t]||h.namespaceURI==="http://www.w3.org/2000/svg"||h.hasAttribute("itemprop"))&&(h=d.createElement(l),d.head.insertBefore(h,d.querySelector("head > title"))),ht(h,l,i),h[_t]=e,rt(h),l=h;break e;case"link":var b=Im("link","href",d).get(l+(i.href||""));if(b){for(var y=0;y<b.length;y++)if(h=b[y],h.getAttribute("href")===(i.href==null?null:i.href)&&h.getAttribute("rel")===(i.rel==null?null:i.rel)&&h.getAttribute("title")===(i.title==null?null:i.title)&&h.getAttribute("crossorigin")===(i.crossOrigin==null?null:i.crossOrigin)){b.splice(y,1);break t}}h=d.createElement(l),ht(h,l,i),d.head.appendChild(h);break;case"meta":if(b=Im("meta","content",d).get(l+(i.content||""))){for(y=0;y<b.length;y++)if(h=b[y],h.getAttribute("content")===(i.content==null?null:""+i.content)&&h.getAttribute("name")===(i.name==null?null:i.name)&&h.getAttribute("property")===(i.property==null?null:i.property)&&h.getAttribute("http-equiv")===(i.httpEquiv==null?null:i.httpEquiv)&&h.getAttribute("charset")===(i.charSet==null?null:i.charSet)){b.splice(y,1);break t}}h=d.createElement(l),ht(h,l,i),d.head.appendChild(h);break;default:throw Error(o(468,l))}h[_t]=e,rt(h),l=h}e.stateNode=l}else Vm(d,e.type,e.stateNode);else e.stateNode=$m(d,l,e.memoizedProps);else h!==l?(h===null?i.stateNode!==null&&(i=i.stateNode,i.parentNode.removeChild(i)):h.count--,l===null?Vm(d,e.type,e.stateNode):$m(d,l,e.memoizedProps)):l===null&&e.stateNode!==null&&Vf(e,e.memoizedProps,i.memoizedProps)}break;case 27:if(l&4&&e.alternate===null){d=e.stateNode,h=e.memoizedProps;try{for(var E=d.firstChild;E;){var L=E.nextSibling,V=E.nodeName;E[xs]||V==="HEAD"||V==="BODY"||V==="SCRIPT"||V==="STYLE"||V==="LINK"&&E.rel.toLowerCase()==="stylesheet"||d.removeChild(E),E=L}for(var Q=e.type,G=d.attributes;G.length;)d.removeAttributeNode(G[0]);ht(d,Q,h),d[_t]=e,d[Nt]=h}catch(oe){Fe(e,e.return,oe)}}case 5:if(Zt(n,e),Kt(e),l&512&&(Ye||i===null||zt(i,i.return)),e.flags&32){d=e.stateNode;try{_i(d,"")}catch(oe){Fe(e,e.return,oe)}}l&4&&e.stateNode!=null&&(d=e.memoizedProps,Vf(e,d,i!==null?i.memoizedProps:d)),l&1024&&(id=!0);break;case 6:if(Zt(n,e),Kt(e),l&4){if(e.stateNode===null)throw Error(o(162));l=e.memoizedProps,i=e.stateNode;try{i.nodeValue=l}catch(oe){Fe(e,e.return,oe)}}break;case 3:if(Gl=null,d=on,on=ql(n.containerInfo),Zt(n,e),on=d,Kt(e),l&4&&i!==null&&i.memoizedState.isDehydrated)try{cr(n.containerInfo)}catch(oe){Fe(e,e.return,oe)}id&&(id=!1,tm(e));break;case 4:l=on,on=ql(e.stateNode.containerInfo),Zt(n,e),Kt(e),on=l;break;case 12:Zt(n,e),Kt(e);break;case 13:Zt(n,e),Kt(e),e.child.flags&8192&&e.memoizedState!==null!=(i!==null&&i.memoizedState!==null)&&(fd=hn()),l&4&&(l=e.updateQueue,l!==null&&(e.updateQueue=null,sd(e,l)));break;case 22:if(l&512&&(Ye||i===null||zt(i,i.return)),E=e.memoizedState!==null,L=i!==null&&i.memoizedState!==null,V=Ln,Q=Ye,Ln=V||E,Ye=Q||L,Zt(n,e),Ye=Q,Ln=V,Kt(e),n=e.stateNode,n._current=e,n._visibility&=-3,n._visibility|=n._pendingVisibility&2,l&8192&&(n._visibility=E?n._visibility&-2:n._visibility|1,E&&(n=Ln||Ye,i===null||L||n||Bi(e)),e.memoizedProps===null||e.memoizedProps.mode!=="manual"))e:for(i=null,n=e;;){if(n.tag===5||n.tag===26||n.tag===27){if(i===null){L=i=n;try{if(d=L.stateNode,E)h=d.style,typeof h.setProperty=="function"?h.setProperty("display","none","important"):h.display="none";else{b=L.stateNode,y=L.memoizedProps.style;var I=y!=null&&y.hasOwnProperty("display")?y.display:null;b.style.display=I==null||typeof I=="boolean"?"":(""+I).trim()}}catch(oe){Fe(L,L.return,oe)}}}else if(n.tag===6){if(i===null){L=n;try{L.stateNode.nodeValue=E?"":L.memoizedProps}catch(oe){Fe(L,L.return,oe)}}}else if((n.tag!==22&&n.tag!==23||n.memoizedState===null||n===e)&&n.child!==null){n.child.return=n,n=n.child;continue}if(n===e)break e;for(;n.sibling===null;){if(n.return===null||n.return===e)break e;i===n&&(i=null),n=n.return}i===n&&(i=null),n.sibling.return=n.return,n=n.sibling}l&4&&(l=e.updateQueue,l!==null&&(i=l.retryQueue,i!==null&&(l.retryQueue=null,sd(e,i))));break;case 19:Zt(n,e),Kt(e),l&4&&(l=e.updateQueue,l!==null&&(e.updateQueue=null,sd(e,l)));break;case 21:break;default:Zt(n,e),Kt(e)}}function Kt(e){var n=e.flags;if(n&2){try{if(e.tag!==27){e:{for(var i=e.return;i!==null;){if(Yf(i)){var l=i;break e}i=i.return}throw Error(o(160))}switch(l.tag){case 27:var d=l.stateNode,h=nd(e);Sl(e,h,d);break;case 5:var b=l.stateNode;l.flags&32&&(_i(b,""),l.flags&=-33);var y=nd(e);Sl(e,y,b);break;case 3:case 4:var E=l.stateNode.containerInfo,L=nd(e);ad(e,L,E);break;default:throw Error(o(161))}}}catch(V){Fe(e,e.return,V)}e.flags&=-3}n&4096&&(e.flags&=-4097)}function tm(e){if(e.subtreeFlags&1024)for(e=e.child;e!==null;){var n=e;tm(n),n.tag===5&&n.flags&1024&&n.stateNode.reset(),e=e.sibling}}function Bn(e,n){if(n.subtreeFlags&8772)for(n=n.child;n!==null;)Qf(e,n.alternate,n),n=n.sibling}function Bi(e){for(e=e.child;e!==null;){var n=e;switch(n.tag){case 0:case 11:case 14:case 15:ha(4,n,n.return),Bi(n);break;case 1:zt(n,n.return);var i=n.stateNode;typeof i.componentWillUnmount=="function"&&$f(n,n.return,i),Bi(n);break;case 26:case 27:case 5:zt(n,n.return),Bi(n);break;case 22:zt(n,n.return),n.memoizedState===null&&Bi(n);break;default:Bi(n)}e=e.sibling}}function fa(e,n,i){for(i=i&&(n.subtreeFlags&8772)!==0,n=n.child;n!==null;){var l=n.alternate,d=e,h=n,b=h.flags;switch(h.tag){case 0:case 11:case 15:fa(d,h,i),Is(4,h);break;case 1:if(fa(d,h,i),l=h,d=l.stateNode,typeof d.componentDidMount=="function")try{d.componentDidMount()}catch(L){Fe(l,l.return,L)}if(l=h,d=l.updateQueue,d!==null){var y=l.stateNode;try{var E=d.shared.hiddenCallbacks;if(E!==null)for(d.shared.hiddenCallbacks=null,d=0;d<E.length;d++)Uf(E[d],y)}catch(L){Fe(l,l.return,L)}}i&&b&64&&Hf(h),Xa(h,h.return);break;case 26:case 27:case 5:fa(d,h,i),i&&l===null&&b&4&&If(h),Xa(h,h.return);break;case 12:fa(d,h,i);break;case 13:fa(d,h,i),i&&b&4&&Jf(d,h);break;case 22:h.memoizedState===null&&fa(d,h,i),Xa(h,h.return);break;default:fa(d,h,i)}n=n.sibling}}function rd(e,n){var i=null;e!==null&&e.memoizedState!==null&&e.memoizedState.cachePool!==null&&(i=e.memoizedState.cachePool.pool),e=null,n.memoizedState!==null&&n.memoizedState.cachePool!==null&&(e=n.memoizedState.cachePool.pool),e!==i&&(e!=null&&e.refCount++,i!=null&&Ls(i))}function ld(e,n){e=null,n.alternate!==null&&(e=n.alternate.memoizedState.cache),n=n.memoizedState.cache,n!==e&&(n.refCount++,e!=null&&Ls(e))}function ma(e,n,i,l){if(n.subtreeFlags&10256)for(n=n.child;n!==null;)nm(e,n,i,l),n=n.sibling}function nm(e,n,i,l){var d=n.flags;switch(n.tag){case 0:case 11:case 15:ma(e,n,i,l),d&2048&&Is(9,n);break;case 3:ma(e,n,i,l),d&2048&&(e=null,n.alternate!==null&&(e=n.alternate.memoizedState.cache),n=n.memoizedState.cache,n!==e&&(n.refCount++,e!=null&&Ls(e)));break;case 12:if(d&2048){ma(e,n,i,l),e=n.stateNode;try{var h=n.memoizedProps,b=h.id,y=h.onPostCommit;typeof y=="function"&&y(b,n.alternate===null?"mount":"update",e.passiveEffectDuration,-0)}catch(E){Fe(n,n.return,E)}}else ma(e,n,i,l);break;case 23:break;case 22:h=n.stateNode,n.memoizedState!==null?h._visibility&4?ma(e,n,i,l):Vs(e,n):h._visibility&4?ma(e,n,i,l):(h._visibility|=4,Fi(e,n,i,l,(n.subtreeFlags&10256)!==0)),d&2048&&rd(n.alternate,n);break;case 24:ma(e,n,i,l),d&2048&&ld(n.alternate,n);break;default:ma(e,n,i,l)}}function Fi(e,n,i,l,d){for(d=d&&(n.subtreeFlags&10256)!==0,n=n.child;n!==null;){var h=e,b=n,y=i,E=l,L=b.flags;switch(b.tag){case 0:case 11:case 15:Fi(h,b,y,E,d),Is(8,b);break;case 23:break;case 22:var V=b.stateNode;b.memoizedState!==null?V._visibility&4?Fi(h,b,y,E,d):Vs(h,b):(V._visibility|=4,Fi(h,b,y,E,d)),d&&L&2048&&rd(b.alternate,b);break;case 24:Fi(h,b,y,E,d),d&&L&2048&&ld(b.alternate,b);break;default:Fi(h,b,y,E,d)}n=n.sibling}}function Vs(e,n){if(n.subtreeFlags&10256)for(n=n.child;n!==null;){var i=e,l=n,d=l.flags;switch(l.tag){case 22:Vs(i,l),d&2048&&rd(l.alternate,l);break;case 24:Vs(i,l),d&2048&&ld(l.alternate,l);break;default:Vs(i,l)}n=n.sibling}}var Ys=8192;function Pi(e){if(e.subtreeFlags&Ys)for(e=e.child;e!==null;)am(e),e=e.sibling}function am(e){switch(e.tag){case 26:Pi(e),e.flags&Ys&&e.memoizedState!==null&&n0(on,e.memoizedState,e.memoizedProps);break;case 5:Pi(e);break;case 3:case 4:var n=on;on=ql(e.stateNode.containerInfo),Pi(e),on=n;break;case 22:e.memoizedState===null&&(n=e.alternate,n!==null&&n.memoizedState!==null?(n=Ys,Ys=16777216,Pi(e),Ys=n):Pi(e));break;default:Pi(e)}}function im(e){var n=e.alternate;if(n!==null&&(e=n.child,e!==null)){n.child=null;do n=e.sibling,e.sibling=null,e=n;while(e!==null)}}function Zs(e){var n=e.deletions;if((e.flags&16)!==0){if(n!==null)for(var i=0;i<n.length;i++){var l=n[i];ot=l,rm(l,e)}im(e)}if(e.subtreeFlags&10256)for(e=e.child;e!==null;)sm(e),e=e.sibling}function sm(e){switch(e.tag){case 0:case 11:case 15:Zs(e),e.flags&2048&&ha(9,e,e.return);break;case 3:Zs(e);break;case 12:Zs(e);break;case 22:var n=e.stateNode;e.memoizedState!==null&&n._visibility&4&&(e.return===null||e.return.tag!==13)?(n._visibility&=-5,jl(e)):Zs(e);break;default:Zs(e)}}function jl(e){var n=e.deletions;if((e.flags&16)!==0){if(n!==null)for(var i=0;i<n.length;i++){var l=n[i];ot=l,rm(l,e)}im(e)}for(e=e.child;e!==null;){switch(n=e,n.tag){case 0:case 11:case 15:ha(8,n,n.return),jl(n);break;case 22:i=n.stateNode,i._visibility&4&&(i._visibility&=-5,jl(n));break;default:jl(n)}e=e.sibling}}function rm(e,n){for(;ot!==null;){var i=ot;switch(i.tag){case 0:case 11:case 15:ha(8,i,n);break;case 23:case 22:if(i.memoizedState!==null&&i.memoizedState.cachePool!==null){var l=i.memoizedState.cachePool.pool;l!=null&&l.refCount++}break;case 24:Ls(i.memoizedState.cache)}if(l=i.child,l!==null)l.return=i,ot=l;else e:for(i=e;ot!==null;){l=ot;var d=l.sibling,h=l.return;if(Xf(l),l===i){ot=null;break e}if(d!==null){d.return=h,ot=d;break e}ot=h}}}function mv(e,n,i,l){this.tag=e,this.key=i,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.refCleanup=this.ref=null,this.pendingProps=n,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=l,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function Qt(e,n,i,l){return new mv(e,n,i,l)}function od(e){return e=e.prototype,!(!e||!e.isReactComponent)}function ga(e,n){var i=e.alternate;return i===null?(i=Qt(e.tag,n,e.key,e.mode),i.elementType=e.elementType,i.type=e.type,i.stateNode=e.stateNode,i.alternate=e,e.alternate=i):(i.pendingProps=n,i.type=e.type,i.flags=0,i.subtreeFlags=0,i.deletions=null),i.flags=e.flags&31457280,i.childLanes=e.childLanes,i.lanes=e.lanes,i.child=e.child,i.memoizedProps=e.memoizedProps,i.memoizedState=e.memoizedState,i.updateQueue=e.updateQueue,n=e.dependencies,i.dependencies=n===null?null:{lanes:n.lanes,firstContext:n.firstContext},i.sibling=e.sibling,i.index=e.index,i.ref=e.ref,i.refCleanup=e.refCleanup,i}function lm(e,n){e.flags&=31457282;var i=e.alternate;return i===null?(e.childLanes=0,e.lanes=n,e.child=null,e.subtreeFlags=0,e.memoizedProps=null,e.memoizedState=null,e.updateQueue=null,e.dependencies=null,e.stateNode=null):(e.childLanes=i.childLanes,e.lanes=i.lanes,e.child=i.child,e.subtreeFlags=0,e.deletions=null,e.memoizedProps=i.memoizedProps,e.memoizedState=i.memoizedState,e.updateQueue=i.updateQueue,e.type=i.type,n=i.dependencies,e.dependencies=n===null?null:{lanes:n.lanes,firstContext:n.firstContext}),e}function Al(e,n,i,l,d,h){var b=0;if(l=e,typeof e=="function")od(e)&&(b=1);else if(typeof e=="string")b=e0(e,i,bt.current)?26:e==="html"||e==="head"||e==="body"?27:5;else e:switch(e){case g:return Wa(i.children,d,h,n);case m:b=8,d|=24;break;case x:return e=Qt(12,i,n,d|2),e.elementType=x,e.lanes=h,e;case T:return e=Qt(13,i,n,d),e.elementType=T,e.lanes=h,e;case U:return e=Qt(19,i,n,d),e.elementType=U,e.lanes=h,e;case Y:return om(i,d,h,n);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case _:case v:b=10;break e;case w:b=9;break e;case R:b=11;break e;case C:b=14;break e;case z:b=16,l=null;break e}b=29,i=Error(o(130,e===null?"null":typeof e,"")),l=null}return n=Qt(b,i,n,d),n.elementType=e,n.type=l,n.lanes=h,n}function Wa(e,n,i,l){return e=Qt(7,e,l,n),e.lanes=i,e}function om(e,n,i,l){e=Qt(22,e,l,n),e.elementType=Y,e.lanes=i;var d={_visibility:1,_pendingVisibility:1,_pendingMarkers:null,_retryCache:null,_transitions:null,_current:null,detach:function(){var h=d._current;if(h===null)throw Error(o(456));if((d._pendingVisibility&2)===0){var b=ia(h,2);b!==null&&(d._pendingVisibility|=2,St(b,h,2))}},attach:function(){var h=d._current;if(h===null)throw Error(o(456));if((d._pendingVisibility&2)!==0){var b=ia(h,2);b!==null&&(d._pendingVisibility&=-3,St(b,h,2))}}};return e.stateNode=d,e}function cd(e,n,i){return e=Qt(6,e,null,n),e.lanes=i,e}function dd(e,n,i){return n=Qt(4,e.children!==null?e.children:[],e.key,n),n.lanes=i,n.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},n}function Fn(e){e.flags|=4}function cm(e,n){if(n.type!=="stylesheet"||(n.state.loading&4)!==0)e.flags&=-16777217;else if(e.flags|=16777216,!Ym(n)){if(n=Yt.current,n!==null&&((ke&4194176)===ke?mn!==null:(ke&62914560)!==ke&&(ke&536870912)===0||n!==mn))throw Ds=mc,Sh;e.flags|=8192}}function Nl(e,n){n!==null&&(e.flags|=4),e.flags&16384&&(n=e.tag!==22?jp():536870912,e.lanes|=n,Ui|=n)}function Ks(e,n){if(!De)switch(e.tailMode){case"hidden":n=e.tail;for(var i=null;n!==null;)n.alternate!==null&&(i=n),n=n.sibling;i===null?e.tail=null:i.sibling=null;break;case"collapsed":i=e.tail;for(var l=null;i!==null;)i.alternate!==null&&(l=i),i=i.sibling;l===null?n||e.tail===null?e.tail=null:e.tail.sibling=null:l.sibling=null}}function Ie(e){var n=e.alternate!==null&&e.alternate.child===e.child,i=0,l=0;if(n)for(var d=e.child;d!==null;)i|=d.lanes|d.childLanes,l|=d.subtreeFlags&31457280,l|=d.flags&31457280,d.return=e,d=d.sibling;else for(d=e.child;d!==null;)i|=d.lanes|d.childLanes,l|=d.subtreeFlags,l|=d.flags,d.return=e,d=d.sibling;return e.subtreeFlags|=l,e.childLanes=i,n}function gv(e,n,i){var l=n.pendingProps;switch(hc(n),n.tag){case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return Ie(n),null;case 1:return Ie(n),null;case 3:return i=n.stateNode,l=null,e!==null&&(l=e.memoizedState.cache),n.memoizedState.cache!==l&&(n.flags|=2048),On(at),yt(),i.pendingContext&&(i.context=i.pendingContext,i.pendingContext=null),(e===null||e.child===null)&&(Ns(n)?Fn(n):e===null||e.memoizedState.isDehydrated&&(n.flags&256)===0||(n.flags|=1024,ln!==null&&(bd(ln),ln=null))),Ie(n),null;case 26:return i=n.memoizedState,e===null?(Fn(n),i!==null?(Ie(n),cm(n,i)):(Ie(n),n.flags&=-16777217)):i?i!==e.memoizedState?(Fn(n),Ie(n),cm(n,i)):(Ie(n),n.flags&=-16777217):(e.memoizedProps!==l&&Fn(n),Ie(n),n.flags&=-16777217),null;case 27:Sn(n),i=sn.current;var d=n.type;if(e!==null&&n.stateNode!=null)e.memoizedProps!==l&&Fn(n);else{if(!l){if(n.stateNode===null)throw Error(o(166));return Ie(n),null}e=bt.current,Ns(n)?Ch(n):(e=Pm(d,l,i),n.stateNode=e,Fn(n))}return Ie(n),null;case 5:if(Sn(n),i=n.type,e!==null&&n.stateNode!=null)e.memoizedProps!==l&&Fn(n);else{if(!l){if(n.stateNode===null)throw Error(o(166));return Ie(n),null}if(e=bt.current,Ns(n))Ch(n);else{switch(d=Pl(sn.current),e){case 1:e=d.createElementNS("http://www.w3.org/2000/svg",i);break;case 2:e=d.createElementNS("http://www.w3.org/1998/Math/MathML",i);break;default:switch(i){case"svg":e=d.createElementNS("http://www.w3.org/2000/svg",i);break;case"math":e=d.createElementNS("http://www.w3.org/1998/Math/MathML",i);break;case"script":e=d.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild);break;case"select":e=typeof l.is=="string"?d.createElement("select",{is:l.is}):d.createElement("select"),l.multiple?e.multiple=!0:l.size&&(e.size=l.size);break;default:e=typeof l.is=="string"?d.createElement(i,{is:l.is}):d.createElement(i)}}e[_t]=n,e[Nt]=l;e:for(d=n.child;d!==null;){if(d.tag===5||d.tag===6)e.appendChild(d.stateNode);else if(d.tag!==4&&d.tag!==27&&d.child!==null){d.child.return=d,d=d.child;continue}if(d===n)break e;for(;d.sibling===null;){if(d.return===null||d.return===n)break e;d=d.return}d.sibling.return=d.return,d=d.sibling}n.stateNode=e;e:switch(ht(e,i,l),i){case"button":case"input":case"select":case"textarea":e=!!l.autoFocus;break e;case"img":e=!0;break e;default:e=!1}e&&Fn(n)}}return Ie(n),n.flags&=-16777217,null;case 6:if(e&&n.stateNode!=null)e.memoizedProps!==l&&Fn(n);else{if(typeof l!="string"&&n.stateNode===null)throw Error(o(166));if(e=sn.current,Ns(n)){if(e=n.stateNode,i=n.memoizedProps,l=null,d=Et,d!==null)switch(d.tag){case 27:case 5:l=d.memoizedProps}e[_t]=n,e=!!(e.nodeValue===i||l!==null&&l.suppressHydrationWarning===!0||Mm(e.nodeValue,i)),e||Ga(n)}else e=Pl(e).createTextNode(l),e[_t]=n,n.stateNode=e}return Ie(n),null;case 13:if(l=n.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(d=Ns(n),l!==null&&l.dehydrated!==null){if(e===null){if(!d)throw Error(o(318));if(d=n.memoizedState,d=d!==null?d.dehydrated:null,!d)throw Error(o(317));d[_t]=n}else ks(),(n.flags&128)===0&&(n.memoizedState=null),n.flags|=4;Ie(n),d=!1}else ln!==null&&(bd(ln),ln=null),d=!0;if(!d)return n.flags&256?(Rn(n),n):(Rn(n),null)}if(Rn(n),(n.flags&128)!==0)return n.lanes=i,n;if(i=l!==null,e=e!==null&&e.memoizedState!==null,i){l=n.child,d=null,l.alternate!==null&&l.alternate.memoizedState!==null&&l.alternate.memoizedState.cachePool!==null&&(d=l.alternate.memoizedState.cachePool.pool);var h=null;l.memoizedState!==null&&l.memoizedState.cachePool!==null&&(h=l.memoizedState.cachePool.pool),h!==d&&(l.flags|=2048)}return i!==e&&i&&(n.child.flags|=8192),Nl(n,n.updateQueue),Ie(n),null;case 4:return yt(),e===null&&kd(n.stateNode.containerInfo),Ie(n),null;case 10:return On(n.type),Ie(n),null;case 19:if($e(nt),d=n.memoizedState,d===null)return Ie(n),null;if(l=(n.flags&128)!==0,h=d.rendering,h===null)if(l)Ks(d,!1);else{if(Ze!==0||e!==null&&(e.flags&128)!==0)for(e=n.child;e!==null;){if(h=ul(e),h!==null){for(n.flags|=128,Ks(d,!1),e=h.updateQueue,n.updateQueue=e,Nl(n,e),n.subtreeFlags=0,e=i,i=n.child;i!==null;)lm(i,e),i=i.sibling;return Be(nt,nt.current&1|2),n.child}e=e.sibling}d.tail!==null&&hn()>kl&&(n.flags|=128,l=!0,Ks(d,!1),n.lanes=4194304)}else{if(!l)if(e=ul(h),e!==null){if(n.flags|=128,l=!0,e=e.updateQueue,n.updateQueue=e,Nl(n,e),Ks(d,!0),d.tail===null&&d.tailMode==="hidden"&&!h.alternate&&!De)return Ie(n),null}else 2*hn()-d.renderingStartTime>kl&&i!==536870912&&(n.flags|=128,l=!0,Ks(d,!1),n.lanes=4194304);d.isBackwards?(h.sibling=n.child,n.child=h):(e=d.last,e!==null?e.sibling=h:n.child=h,d.last=h)}return d.tail!==null?(n=d.tail,d.rendering=n,d.tail=n.sibling,d.renderingStartTime=hn(),n.sibling=null,e=nt.current,Be(nt,l?e&1|2:e&1),n):(Ie(n),null);case 22:case 23:return Rn(n),xc(),l=n.memoizedState!==null,e!==null?e.memoizedState!==null!==l&&(n.flags|=8192):l&&(n.flags|=8192),l?(i&536870912)!==0&&(n.flags&128)===0&&(Ie(n),n.subtreeFlags&6&&(n.flags|=8192)):Ie(n),i=n.updateQueue,i!==null&&Nl(n,i.retryQueue),i=null,e!==null&&e.memoizedState!==null&&e.memoizedState.cachePool!==null&&(i=e.memoizedState.cachePool.pool),l=null,n.memoizedState!==null&&n.memoizedState.cachePool!==null&&(l=n.memoizedState.cachePool.pool),l!==i&&(n.flags|=2048),e!==null&&$e($a),null;case 24:return i=null,e!==null&&(i=e.memoizedState.cache),n.memoizedState.cache!==i&&(n.flags|=2048),On(at),Ie(n),null;case 25:return null}throw Error(o(156,n.tag))}function xv(e,n){switch(hc(n),n.tag){case 1:return e=n.flags,e&65536?(n.flags=e&-65537|128,n):null;case 3:return On(at),yt(),e=n.flags,(e&65536)!==0&&(e&128)===0?(n.flags=e&-65537|128,n):null;case 26:case 27:case 5:return Sn(n),null;case 13:if(Rn(n),e=n.memoizedState,e!==null&&e.dehydrated!==null){if(n.alternate===null)throw Error(o(340));ks()}return e=n.flags,e&65536?(n.flags=e&-65537|128,n):null;case 19:return $e(nt),null;case 4:return yt(),null;case 10:return On(n.type),null;case 22:case 23:return Rn(n),xc(),e!==null&&$e($a),e=n.flags,e&65536?(n.flags=e&-65537|128,n):null;case 24:return On(at),null;case 25:return null;default:return null}}function dm(e,n){switch(hc(n),n.tag){case 3:On(at),yt();break;case 26:case 27:case 5:Sn(n);break;case 4:yt();break;case 13:Rn(n);break;case 19:$e(nt);break;case 10:On(n.type);break;case 22:case 23:Rn(n),xc(),e!==null&&$e($a);break;case 24:On(at)}}var bv={getCacheForType:function(e){var n=vt(at),i=n.data.get(e);return i===void 0&&(i=e(),n.data.set(e,i)),i}},yv=typeof WeakMap=="function"?WeakMap:Map,Ve=0,Pe=null,Ee=null,ke=0,qe=0,Ft=null,Pn=!1,qi=!1,ud=!1,qn=0,Ze=0,xa=0,Ja=0,pd=0,Xt=0,Ui=0,Qs=null,xn=null,hd=!1,fd=0,kl=1/0,Rl=null,ba=null,Tl=!1,ei=null,Xs=0,md=0,gd=null,Ws=0,xd=null;function Pt(){if((Ve&2)!==0&&ke!==0)return ke&-ke;if(j.T!==null){var e=Di;return e!==0?e:Sd()}return Rp()}function um(){Xt===0&&(Xt=(ke&536870912)===0||De?Sp():536870912);var e=Yt.current;return e!==null&&(e.flags|=32),Xt}function St(e,n,i){(e===Pe&&qe===2||e.cancelPendingCommit!==null)&&(Gi(e,0),Un(e,ke,Xt,!1)),gs(e,i),((Ve&2)===0||e!==Pe)&&(e===Pe&&((Ve&2)===0&&(Ja|=i),Ze===4&&Un(e,ke,Xt,!1)),bn(e))}function pm(e,n,i){if((Ve&6)!==0)throw Error(o(327));var l=!i&&(n&60)===0&&(n&e.expiredLanes)===0||ms(e,n),d=l?wv(e,n):vd(e,n,!0),h=l;do{if(d===0){qi&&!l&&Un(e,n,0,!1);break}else if(d===6)Un(e,n,0,!Pn);else{if(i=e.current.alternate,h&&!_v(i)){d=vd(e,n,!1),h=!1;continue}if(d===2){if(h=n,e.errorRecoveryDisabledLanes&h)var b=0;else b=e.pendingLanes&-536870913,b=b!==0?b:b&536870912?536870912:0;if(b!==0){n=b;e:{var y=e;d=Qs;var E=y.current.memoizedState.isDehydrated;if(E&&(Gi(y,b).flags|=256),b=vd(y,b,!1),b!==2){if(ud&&!E){y.errorRecoveryDisabledLanes|=h,Ja|=h,d=4;break e}h=xn,xn=d,h!==null&&bd(h)}d=b}if(h=!1,d!==2)continue}}if(d===1){Gi(e,0),Un(e,n,0,!0);break}e:{switch(l=e,d){case 0:case 1:throw Error(o(345));case 4:if((n&4194176)===n){Un(l,n,Xt,!Pn);break e}break;case 2:xn=null;break;case 3:case 5:break;default:throw Error(o(329))}if(l.finishedWork=i,l.finishedLanes=n,(n&62914560)===n&&(h=fd+300-hn(),10<h)){if(Un(l,n,Xt,!Pn),$r(l,0)!==0)break e;l.timeoutHandle=zm(hm.bind(null,l,i,xn,Rl,hd,n,Xt,Ja,Ui,Pn,2,-0,0),h);break e}hm(l,i,xn,Rl,hd,n,Xt,Ja,Ui,Pn,0,-0,0)}}break}while(!0);bn(e)}function bd(e){xn===null?xn=e:xn.push.apply(xn,e)}function hm(e,n,i,l,d,h,b,y,E,L,V,Q,G){var I=n.subtreeFlags;if((I&8192||(I&16785408)===16785408)&&(ir={stylesheets:null,count:0,unsuspend:t0},am(n),n=a0(),n!==null)){e.cancelPendingCommit=n(_m.bind(null,e,i,l,d,b,y,E,1,Q,G)),Un(e,h,b,!L);return}_m(e,i,l,d,b,y,E,V,Q,G)}function _v(e){for(var n=e;;){var i=n.tag;if((i===0||i===11||i===15)&&n.flags&16384&&(i=n.updateQueue,i!==null&&(i=i.stores,i!==null)))for(var l=0;l<i.length;l++){var d=i[l],h=d.getSnapshot;d=d.value;try{if(!Lt(h(),d))return!1}catch{return!1}}if(i=n.child,n.subtreeFlags&16384&&i!==null)i.return=n,n=i;else{if(n===e)break;for(;n.sibling===null;){if(n.return===null||n.return===e)return!0;n=n.return}n.sibling.return=n.return,n=n.sibling}}return!0}function Un(e,n,i,l){n&=~pd,n&=~Ja,e.suspendedLanes|=n,e.pingedLanes&=~n,l&&(e.warmLanes|=n),l=e.expirationTimes;for(var d=n;0<d;){var h=31-Ot(d),b=1<<h;l[h]=-1,d&=~b}i!==0&&Ap(e,i,n)}function Dl(){return(Ve&6)===0?(Js(0),!1):!0}function yd(){if(Ee!==null){if(qe===0)var e=Ee.return;else e=Ee,Mn=Ka=null,Sc(e),Ri=null,Ms=0,e=Ee;for(;e!==null;)dm(e.alternate,e),e=e.return;Ee=null}}function Gi(e,n){e.finishedWork=null,e.finishedLanes=0;var i=e.timeoutHandle;i!==-1&&(e.timeoutHandle=-1,Pv(i)),i=e.cancelPendingCommit,i!==null&&(e.cancelPendingCommit=null,i()),yd(),Pe=e,Ee=i=ga(e.current,null),ke=n,qe=0,Ft=null,Pn=!1,qi=ms(e,n),ud=!1,Ui=Xt=pd=Ja=xa=Ze=0,xn=Qs=null,hd=!1,(n&8)!==0&&(n|=n&32);var l=e.entangledLanes;if(l!==0)for(e=e.entanglements,l&=n;0<l;){var d=31-Ot(l),h=1<<d;n|=e[d],l&=~h}return qn=n,nl(),i}function fm(e,n){we=null,j.H=gn,n===Ts?(n=Nh(),qe=3):n===Sh?(n=Nh(),qe=4):qe=n===Af?8:n!==null&&typeof n=="object"&&typeof n.then=="function"?6:1,Ft=n,Ee===null&&(Ze=1,wl(e,$t(n,e.current)))}function mm(){var e=j.H;return j.H=gn,e===null?gn:e}function gm(){var e=j.A;return j.A=bv,e}function _d(){Ze=4,Pn||(ke&4194176)!==ke&&Yt.current!==null||(qi=!0),(xa&134217727)===0&&(Ja&134217727)===0||Pe===null||Un(Pe,ke,Xt,!1)}function vd(e,n,i){var l=Ve;Ve|=2;var d=mm(),h=gm();(Pe!==e||ke!==n)&&(Rl=null,Gi(e,n)),n=!1;var b=Ze;e:do try{if(qe!==0&&Ee!==null){var y=Ee,E=Ft;switch(qe){case 8:yd(),b=6;break e;case 3:case 2:case 6:Yt.current===null&&(n=!0);var L=qe;if(qe=0,Ft=null,Hi(e,y,E,L),i&&qi){b=0;break e}break;default:L=qe,qe=0,Ft=null,Hi(e,y,E,L)}}vv(),b=Ze;break}catch(V){fm(e,V)}while(!0);return n&&e.shellSuspendCounter++,Mn=Ka=null,Ve=l,j.H=d,j.A=h,Ee===null&&(Pe=null,ke=0,nl()),b}function vv(){for(;Ee!==null;)xm(Ee)}function wv(e,n){var i=Ve;Ve|=2;var l=mm(),d=gm();Pe!==e||ke!==n?(Rl=null,kl=hn()+500,Gi(e,n)):qi=ms(e,n);e:do try{if(qe!==0&&Ee!==null){n=Ee;var h=Ft;t:switch(qe){case 1:qe=0,Ft=null,Hi(e,n,h,1);break;case 2:if(jh(h)){qe=0,Ft=null,bm(n);break}n=function(){qe===2&&Pe===e&&(qe=7),bn(e)},h.then(n,n);break e;case 3:qe=7;break e;case 4:qe=5;break e;case 7:jh(h)?(qe=0,Ft=null,bm(n)):(qe=0,Ft=null,Hi(e,n,h,7));break;case 5:var b=null;switch(Ee.tag){case 26:b=Ee.memoizedState;case 5:case 27:var y=Ee;if(!b||Ym(b)){qe=0,Ft=null;var E=y.sibling;if(E!==null)Ee=E;else{var L=y.return;L!==null?(Ee=L,Ml(L)):Ee=null}break t}}qe=0,Ft=null,Hi(e,n,h,5);break;case 6:qe=0,Ft=null,Hi(e,n,h,6);break;case 8:yd(),Ze=6;break e;default:throw Error(o(462))}}Cv();break}catch(V){fm(e,V)}while(!0);return Mn=Ka=null,j.H=l,j.A=d,Ve=i,Ee!==null?0:(Pe=null,ke=0,nl(),Ze)}function Cv(){for(;Ee!==null&&!Iy();)xm(Ee)}function xm(e){var n=Pf(e.alternate,e,qn);e.memoizedProps=e.pendingProps,n===null?Ml(e):Ee=n}function bm(e){var n=e,i=n.alternate;switch(n.tag){case 15:case 0:n=Mf(i,n,n.pendingProps,n.type,void 0,ke);break;case 11:n=Mf(i,n,n.pendingProps,n.type.render,n.ref,ke);break;case 5:Sc(n);default:dm(i,n),n=Ee=lm(n,qn),n=Pf(i,n,qn)}e.memoizedProps=e.pendingProps,n===null?Ml(e):Ee=n}function Hi(e,n,i,l){Mn=Ka=null,Sc(n),Ri=null,Ms=0;var d=n.return;try{if(uv(e,d,n,i,ke)){Ze=1,wl(e,$t(i,e.current)),Ee=null;return}}catch(h){if(d!==null)throw Ee=d,h;Ze=1,wl(e,$t(i,e.current)),Ee=null;return}n.flags&32768?(De||l===1?e=!0:qi||(ke&536870912)!==0?e=!1:(Pn=e=!0,(l===2||l===3||l===6)&&(l=Yt.current,l!==null&&l.tag===13&&(l.flags|=16384))),ym(n,e)):Ml(n)}function Ml(e){var n=e;do{if((n.flags&32768)!==0){ym(n,Pn);return}e=n.return;var i=gv(n.alternate,n,qn);if(i!==null){Ee=i;return}if(n=n.sibling,n!==null){Ee=n;return}Ee=n=e}while(n!==null);Ze===0&&(Ze=5)}function ym(e,n){do{var i=xv(e.alternate,e);if(i!==null){i.flags&=32767,Ee=i;return}if(i=e.return,i!==null&&(i.flags|=32768,i.subtreeFlags=0,i.deletions=null),!n&&(e=e.sibling,e!==null)){Ee=e;return}Ee=e=i}while(e!==null);Ze=6,Ee=null}function _m(e,n,i,l,d,h,b,y,E,L){var V=j.T,Q=ee.p;try{ee.p=2,j.T=null,Ev(e,n,i,l,Q,d,h,b,y,E,L)}finally{j.T=V,ee.p=Q}}function Ev(e,n,i,l,d,h,b,y){do $i();while(ei!==null);if((Ve&6)!==0)throw Error(o(327));var E=e.finishedWork;if(l=e.finishedLanes,E===null)return null;if(e.finishedWork=null,e.finishedLanes=0,E===e.current)throw Error(o(177));e.callbackNode=null,e.callbackPriority=0,e.cancelPendingCommit=null;var L=E.lanes|E.childLanes;if(L|=dc,n_(e,l,L,h,b,y),e===Pe&&(Ee=Pe=null,ke=0),(E.subtreeFlags&10256)===0&&(E.flags&10256)===0||Tl||(Tl=!0,md=L,gd=i,Nv(Ur,function(){return $i(),null})),i=(E.flags&15990)!==0,(E.subtreeFlags&15990)!==0||i?(i=j.T,j.T=null,h=ee.p,ee.p=2,b=Ve,Ve|=4,hv(e,E),em(E,e),Z_(Md,e.containerInfo),Il=!!Dd,Md=Dd=null,e.current=E,Qf(e,E.alternate,E),Vy(),Ve=b,ee.p=h,j.T=i):e.current=E,Tl?(Tl=!1,ei=e,Xs=l):vm(e,L),L=e.pendingLanes,L===0&&(ba=null),Xy(E.stateNode),bn(e),n!==null)for(d=e.onRecoverableError,E=0;E<n.length;E++)L=n[E],d(L.value,{componentStack:L.stack});return(Xs&3)!==0&&$i(),L=e.pendingLanes,(l&4194218)!==0&&(L&42)!==0?e===xd?Ws++:(Ws=0,xd=e):Ws=0,Js(0),null}function vm(e,n){(e.pooledCacheLanes&=n)===0&&(n=e.pooledCache,n!=null&&(e.pooledCache=null,Ls(n)))}function $i(){if(ei!==null){var e=ei,n=md;md=0;var i=kp(Xs),l=j.T,d=ee.p;try{if(ee.p=32>i?32:i,j.T=null,ei===null)var h=!1;else{i=gd,gd=null;var b=ei,y=Xs;if(ei=null,Xs=0,(Ve&6)!==0)throw Error(o(331));var E=Ve;if(Ve|=4,sm(b.current),nm(b,b.current,y,i),Ve=E,Js(0,!1),Mt&&typeof Mt.onPostCommitFiberRoot=="function")try{Mt.onPostCommitFiberRoot(fs,b)}catch{}h=!0}return h}finally{ee.p=d,j.T=l,vm(e,n)}}return!1}function wm(e,n,i){n=$t(i,n),n=Pc(e.stateNode,n,2),e=pa(e,n,2),e!==null&&(gs(e,2),bn(e))}function Fe(e,n,i){if(e.tag===3)wm(e,e,i);else for(;n!==null;){if(n.tag===3){wm(n,e,i);break}else if(n.tag===1){var l=n.stateNode;if(typeof n.type.getDerivedStateFromError=="function"||typeof l.componentDidCatch=="function"&&(ba===null||!ba.has(l))){e=$t(i,e),i=Sf(2),l=pa(n,i,2),l!==null&&(jf(i,l,n,e),gs(l,2),bn(l));break}}n=n.return}}function wd(e,n,i){var l=e.pingCache;if(l===null){l=e.pingCache=new yv;var d=new Set;l.set(n,d)}else d=l.get(n),d===void 0&&(d=new Set,l.set(n,d));d.has(i)||(ud=!0,d.add(i),e=Sv.bind(null,e,n,i),n.then(e,e))}function Sv(e,n,i){var l=e.pingCache;l!==null&&l.delete(n),e.pingedLanes|=e.suspendedLanes&i,e.warmLanes&=~i,Pe===e&&(ke&i)===i&&(Ze===4||Ze===3&&(ke&62914560)===ke&&300>hn()-fd?(Ve&2)===0&&Gi(e,0):pd|=i,Ui===ke&&(Ui=0)),bn(e)}function Cm(e,n){n===0&&(n=jp()),e=ia(e,n),e!==null&&(gs(e,n),bn(e))}function jv(e){var n=e.memoizedState,i=0;n!==null&&(i=n.retryLane),Cm(e,i)}function Av(e,n){var i=0;switch(e.tag){case 13:var l=e.stateNode,d=e.memoizedState;d!==null&&(i=d.retryLane);break;case 19:l=e.stateNode;break;case 22:l=e.stateNode._retryCache;break;default:throw Error(o(314))}l!==null&&l.delete(n),Cm(e,i)}function Nv(e,n){return qo(e,n)}var Ol=null,Ii=null,Cd=!1,Ll=!1,Ed=!1,ti=0;function bn(e){e!==Ii&&e.next===null&&(Ii===null?Ol=Ii=e:Ii=Ii.next=e),Ll=!0,Cd||(Cd=!0,Rv(kv))}function Js(e,n){if(!Ed&&Ll){Ed=!0;do for(var i=!1,l=Ol;l!==null;){if(e!==0){var d=l.pendingLanes;if(d===0)var h=0;else{var b=l.suspendedLanes,y=l.pingedLanes;h=(1<<31-Ot(42|e)+1)-1,h&=d&~(b&~y),h=h&201326677?h&201326677|1:h?h|2:0}h!==0&&(i=!0,jm(l,h))}else h=ke,h=$r(l,l===Pe?h:0),(h&3)===0||ms(l,h)||(i=!0,jm(l,h));l=l.next}while(i);Ed=!1}}function kv(){Ll=Cd=!1;var e=0;ti!==0&&(Fv()&&(e=ti),ti=0);for(var n=hn(),i=null,l=Ol;l!==null;){var d=l.next,h=Em(l,n);h===0?(l.next=null,i===null?Ol=d:i.next=d,d===null&&(Ii=i)):(i=l,(e!==0||(h&3)!==0)&&(Ll=!0)),l=d}Js(e)}function Em(e,n){for(var i=e.suspendedLanes,l=e.pingedLanes,d=e.expirationTimes,h=e.pendingLanes&-62914561;0<h;){var b=31-Ot(h),y=1<<b,E=d[b];E===-1?((y&i)===0||(y&l)!==0)&&(d[b]=t_(y,n)):E<=n&&(e.expiredLanes|=y),h&=~y}if(n=Pe,i=ke,i=$r(e,e===n?i:0),l=e.callbackNode,i===0||e===n&&qe===2||e.cancelPendingCommit!==null)return l!==null&&l!==null&&Uo(l),e.callbackNode=null,e.callbackPriority=0;if((i&3)===0||ms(e,i)){if(n=i&-i,n===e.callbackPriority)return n;switch(l!==null&&Uo(l),kp(i)){case 2:case 8:i=Cp;break;case 32:i=Ur;break;case 268435456:i=Ep;break;default:i=Ur}return l=Sm.bind(null,e),i=qo(i,l),e.callbackPriority=n,e.callbackNode=i,n}return l!==null&&l!==null&&Uo(l),e.callbackPriority=2,e.callbackNode=null,2}function Sm(e,n){var i=e.callbackNode;if($i()&&e.callbackNode!==i)return null;var l=ke;return l=$r(e,e===Pe?l:0),l===0?null:(pm(e,l,n),Em(e,hn()),e.callbackNode!=null&&e.callbackNode===i?Sm.bind(null,e):null)}function jm(e,n){if($i())return null;pm(e,n,!0)}function Rv(e){qv(function(){(Ve&6)!==0?qo(wp,e):e()})}function Sd(){return ti===0&&(ti=Sp()),ti}function Am(e){return e==null||typeof e=="symbol"||typeof e=="boolean"?null:typeof e=="function"?e:Kr(""+e)}function Nm(e,n){var i=n.ownerDocument.createElement("input");return i.name=n.name,i.value=n.value,e.id&&i.setAttribute("form",e.id),n.parentNode.insertBefore(i,n),e=new FormData(e),i.parentNode.removeChild(i),e}function Tv(e,n,i,l,d){if(n==="submit"&&i&&i.stateNode===d){var h=Am((d[Nt]||null).action),b=l.submitter;b&&(n=(n=b[Nt]||null)?Am(n.formAction):b.getAttribute("formAction"),n!==null&&(h=n,b=null));var y=new Jr("action","action",null,l,d);e.push({event:y,listeners:[{instance:null,listener:function(){if(l.defaultPrevented){if(ti!==0){var E=b?Nm(d,b):new FormData(d);Oc(i,{pending:!0,data:E,method:d.method,action:h},null,E)}}else typeof h=="function"&&(y.preventDefault(),E=b?Nm(d,b):new FormData(d),Oc(i,{pending:!0,data:E,method:d.method,action:h},h,E))},currentTarget:d}]})}}for(var jd=0;jd<yh.length;jd++){var Ad=yh[jd],Dv=Ad.toLowerCase(),Mv=Ad[0].toUpperCase()+Ad.slice(1);rn(Dv,"on"+Mv)}rn(fh,"onAnimationEnd"),rn(mh,"onAnimationIteration"),rn(gh,"onAnimationStart"),rn("dblclick","onDoubleClick"),rn("focusin","onFocus"),rn("focusout","onBlur"),rn(Q_,"onTransitionRun"),rn(X_,"onTransitionStart"),rn(W_,"onTransitionCancel"),rn(xh,"onTransitionEnd"),bi("onMouseEnter",["mouseout","mouseover"]),bi("onMouseLeave",["mouseout","mouseover"]),bi("onPointerEnter",["pointerout","pointerover"]),bi("onPointerLeave",["pointerout","pointerover"]),za("onChange","change click focusin focusout input keydown keyup selectionchange".split(" ")),za("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" ")),za("onBeforeInput",["compositionend","keypress","textInput","paste"]),za("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" ")),za("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" ")),za("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var er="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),Ov=new Set("beforetoggle cancel close invalid load scroll scrollend toggle".split(" ").concat(er));function km(e,n){n=(n&4)!==0;for(var i=0;i<e.length;i++){var l=e[i],d=l.event;l=l.listeners;e:{var h=void 0;if(n)for(var b=l.length-1;0<=b;b--){var y=l[b],E=y.instance,L=y.currentTarget;if(y=y.listener,E!==h&&d.isPropagationStopped())break e;h=y,d.currentTarget=L;try{h(d)}catch(V){vl(V)}d.currentTarget=null,h=E}else for(b=0;b<l.length;b++){if(y=l[b],E=y.instance,L=y.currentTarget,y=y.listener,E!==h&&d.isPropagationStopped())break e;h=y,d.currentTarget=L;try{h(d)}catch(V){vl(V)}d.currentTarget=null,h=E}}}}function Ne(e,n){var i=n[Ho];i===void 0&&(i=n[Ho]=new Set);var l=e+"__bubble";i.has(l)||(Rm(n,e,2,!1),i.add(l))}function Nd(e,n,i){var l=0;n&&(l|=4),Rm(i,e,l,n)}var zl="_reactListening"+Math.random().toString(36).slice(2);function kd(e){if(!e[zl]){e[zl]=!0,Dp.forEach(function(i){i!=="selectionchange"&&(Ov.has(i)||Nd(i,!1,e),Nd(i,!0,e))});var n=e.nodeType===9?e:e.ownerDocument;n===null||n[zl]||(n[zl]=!0,Nd("selectionchange",!1,n))}}function Rm(e,n,i,l){switch(Jm(n)){case 2:var d=r0;break;case 8:d=l0;break;default:d=Gd}i=d.bind(null,n,i,e),d=void 0,!Xo||n!=="touchstart"&&n!=="touchmove"&&n!=="wheel"||(d=!0),l?d!==void 0?e.addEventListener(n,i,{capture:!0,passive:d}):e.addEventListener(n,i,!0):d!==void 0?e.addEventListener(n,i,{passive:d}):e.addEventListener(n,i,!1)}function Rd(e,n,i,l,d){var h=l;if((n&1)===0&&(n&2)===0&&l!==null)e:for(;;){if(l===null)return;var b=l.tag;if(b===3||b===4){var y=l.stateNode.containerInfo;if(y===d||y.nodeType===8&&y.parentNode===d)break;if(b===4)for(b=l.return;b!==null;){var E=b.tag;if((E===3||E===4)&&(E=b.stateNode.containerInfo,E===d||E.nodeType===8&&E.parentNode===d))return;b=b.return}for(;y!==null;){if(b=La(y),b===null)return;if(E=b.tag,E===5||E===6||E===26||E===27){l=h=b;continue e}y=y.parentNode}}l=l.return}$p(function(){var L=h,V=Ko(i),Q=[];e:{var G=bh.get(e);if(G!==void 0){var I=Jr,oe=e;switch(e){case"keypress":if(Xr(i)===0)break e;case"keydown":case"keyup":I=A_;break;case"focusin":oe="focus",I=tc;break;case"focusout":oe="blur",I=tc;break;case"beforeblur":case"afterblur":I=tc;break;case"click":if(i.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":I=Yp;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":I=m_;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":I=R_;break;case fh:case mh:case gh:I=b_;break;case xh:I=D_;break;case"scroll":case"scrollend":I=h_;break;case"wheel":I=O_;break;case"copy":case"cut":case"paste":I=__;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":I=Kp;break;case"toggle":case"beforetoggle":I=z_}var xe=(n&4)!==0,Ke=!xe&&(e==="scroll"||e==="scrollend"),P=xe?G!==null?G+"Capture":null:G;xe=[];for(var M=L,q;M!==null;){var K=M;if(q=K.stateNode,K=K.tag,K!==5&&K!==26&&K!==27||q===null||P===null||(K=ys(M,P),K!=null&&xe.push(tr(M,K,q))),Ke)break;M=M.return}0<xe.length&&(G=new I(G,oe,null,i,V),Q.push({event:G,listeners:xe}))}}if((n&7)===0){e:{if(G=e==="mouseover"||e==="pointerover",I=e==="mouseout"||e==="pointerout",G&&i!==Zo&&(oe=i.relatedTarget||i.fromElement)&&(La(oe)||oe[mi]))break e;if((I||G)&&(G=V.window===V?V:(G=V.ownerDocument)?G.defaultView||G.parentWindow:window,I?(oe=i.relatedTarget||i.toElement,I=L,oe=oe?La(oe):null,oe!==null&&(Ke=W(oe),xe=oe.tag,oe!==Ke||xe!==5&&xe!==27&&xe!==6)&&(oe=null)):(I=null,oe=L),I!==oe)){if(xe=Yp,K="onMouseLeave",P="onMouseEnter",M="mouse",(e==="pointerout"||e==="pointerover")&&(xe=Kp,K="onPointerLeave",P="onPointerEnter",M="pointer"),Ke=I==null?G:bs(I),q=oe==null?G:bs(oe),G=new xe(K,M+"leave",I,i,V),G.target=Ke,G.relatedTarget=q,K=null,La(V)===L&&(xe=new xe(P,M+"enter",oe,i,V),xe.target=q,xe.relatedTarget=Ke,K=xe),Ke=K,I&&oe)t:{for(xe=I,P=oe,M=0,q=xe;q;q=Vi(q))M++;for(q=0,K=P;K;K=Vi(K))q++;for(;0<M-q;)xe=Vi(xe),M--;for(;0<q-M;)P=Vi(P),q--;for(;M--;){if(xe===P||P!==null&&xe===P.alternate)break t;xe=Vi(xe),P=Vi(P)}xe=null}else xe=null;I!==null&&Tm(Q,G,I,xe,!1),oe!==null&&Ke!==null&&Tm(Q,Ke,oe,xe,!0)}}e:{if(G=L?bs(L):window,I=G.nodeName&&G.nodeName.toLowerCase(),I==="select"||I==="input"&&G.type==="file")var se=ah;else if(th(G))if(ih)se=V_;else{se=$_;var Ce=H_}else I=G.nodeName,!I||I.toLowerCase()!=="input"||G.type!=="checkbox"&&G.type!=="radio"?L&&Yo(L.elementType)&&(se=ah):se=I_;if(se&&(se=se(e,L))){nh(Q,se,i,V);break e}Ce&&Ce(e,G,L),e==="focusout"&&L&&G.type==="number"&&L.memoizedProps.value!=null&&Vo(G,"number",G.value)}switch(Ce=L?bs(L):window,e){case"focusin":(th(Ce)||Ce.contentEditable==="true")&&(Ei=Ce,lc=L,As=null);break;case"focusout":As=lc=Ei=null;break;case"mousedown":oc=!0;break;case"contextmenu":case"mouseup":case"dragend":oc=!1,ph(Q,i,V);break;case"selectionchange":if(K_)break;case"keydown":case"keyup":ph(Q,i,V)}var ue;if(ac)e:{switch(e){case"compositionstart":var pe="onCompositionStart";break e;case"compositionend":pe="onCompositionEnd";break e;case"compositionupdate":pe="onCompositionUpdate";break e}pe=void 0}else Ci?Jp(e,i)&&(pe="onCompositionEnd"):e==="keydown"&&i.keyCode===229&&(pe="onCompositionStart");pe&&(Qp&&i.locale!=="ko"&&(Ci||pe!=="onCompositionStart"?pe==="onCompositionEnd"&&Ci&&(ue=Ip()):(aa=V,Wo="value"in aa?aa.value:aa.textContent,Ci=!0)),Ce=Bl(L,pe),0<Ce.length&&(pe=new Zp(pe,e,null,i,V),Q.push({event:pe,listeners:Ce}),ue?pe.data=ue:(ue=eh(i),ue!==null&&(pe.data=ue)))),(ue=F_?P_(e,i):q_(e,i))&&(pe=Bl(L,"onBeforeInput"),0<pe.length&&(Ce=new Zp("onBeforeInput","beforeinput",null,i,V),Q.push({event:Ce,listeners:pe}),Ce.data=ue)),Tv(Q,e,L,i,V)}km(Q,n)})}function tr(e,n,i){return{instance:e,listener:n,currentTarget:i}}function Bl(e,n){for(var i=n+"Capture",l=[];e!==null;){var d=e,h=d.stateNode;d=d.tag,d!==5&&d!==26&&d!==27||h===null||(d=ys(e,i),d!=null&&l.unshift(tr(e,d,h)),d=ys(e,n),d!=null&&l.push(tr(e,d,h))),e=e.return}return l}function Vi(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5&&e.tag!==27);return e||null}function Tm(e,n,i,l,d){for(var h=n._reactName,b=[];i!==null&&i!==l;){var y=i,E=y.alternate,L=y.stateNode;if(y=y.tag,E!==null&&E===l)break;y!==5&&y!==26&&y!==27||L===null||(E=L,d?(L=ys(i,h),L!=null&&b.unshift(tr(i,L,E))):d||(L=ys(i,h),L!=null&&b.push(tr(i,L,E)))),i=i.return}b.length!==0&&e.push({event:n,listeners:b})}var Lv=/\r\n?/g,zv=/\u0000|\uFFFD/g;function Dm(e){return(typeof e=="string"?e:""+e).replace(Lv,`
`).replace(zv,"")}function Mm(e,n){return n=Dm(n),Dm(e)===n}function Fl(){}function ze(e,n,i,l,d,h){switch(i){case"children":typeof l=="string"?n==="body"||n==="textarea"&&l===""||_i(e,l):(typeof l=="number"||typeof l=="bigint")&&n!=="body"&&_i(e,""+l);break;case"className":Vr(e,"class",l);break;case"tabIndex":Vr(e,"tabindex",l);break;case"dir":case"role":case"viewBox":case"width":case"height":Vr(e,i,l);break;case"style":Gp(e,l,h);break;case"data":if(n!=="object"){Vr(e,"data",l);break}case"src":case"href":if(l===""&&(n!=="a"||i!=="href")){e.removeAttribute(i);break}if(l==null||typeof l=="function"||typeof l=="symbol"||typeof l=="boolean"){e.removeAttribute(i);break}l=Kr(""+l),e.setAttribute(i,l);break;case"action":case"formAction":if(typeof l=="function"){e.setAttribute(i,"javascript:throw new Error('A React form was unexpectedly submitted. If you called form.submit() manually, consider using form.requestSubmit() instead. If you\\'re trying to use event.stopPropagation() in a submit event handler, consider also calling event.preventDefault().')");break}else typeof h=="function"&&(i==="formAction"?(n!=="input"&&ze(e,n,"name",d.name,d,null),ze(e,n,"formEncType",d.formEncType,d,null),ze(e,n,"formMethod",d.formMethod,d,null),ze(e,n,"formTarget",d.formTarget,d,null)):(ze(e,n,"encType",d.encType,d,null),ze(e,n,"method",d.method,d,null),ze(e,n,"target",d.target,d,null)));if(l==null||typeof l=="symbol"||typeof l=="boolean"){e.removeAttribute(i);break}l=Kr(""+l),e.setAttribute(i,l);break;case"onClick":l!=null&&(e.onclick=Fl);break;case"onScroll":l!=null&&Ne("scroll",e);break;case"onScrollEnd":l!=null&&Ne("scrollend",e);break;case"dangerouslySetInnerHTML":if(l!=null){if(typeof l!="object"||!("__html"in l))throw Error(o(61));if(i=l.__html,i!=null){if(d.children!=null)throw Error(o(60));e.innerHTML=i}}break;case"multiple":e.multiple=l&&typeof l!="function"&&typeof l!="symbol";break;case"muted":e.muted=l&&typeof l!="function"&&typeof l!="symbol";break;case"suppressContentEditableWarning":case"suppressHydrationWarning":case"defaultValue":case"defaultChecked":case"innerHTML":case"ref":break;case"autoFocus":break;case"xlinkHref":if(l==null||typeof l=="function"||typeof l=="boolean"||typeof l=="symbol"){e.removeAttribute("xlink:href");break}i=Kr(""+l),e.setAttributeNS("http://www.w3.org/1999/xlink","xlink:href",i);break;case"contentEditable":case"spellCheck":case"draggable":case"value":case"autoReverse":case"externalResourcesRequired":case"focusable":case"preserveAlpha":l!=null&&typeof l!="function"&&typeof l!="symbol"?e.setAttribute(i,""+l):e.removeAttribute(i);break;case"inert":case"allowFullScreen":case"async":case"autoPlay":case"controls":case"default":case"defer":case"disabled":case"disablePictureInPicture":case"disableRemotePlayback":case"formNoValidate":case"hidden":case"loop":case"noModule":case"noValidate":case"open":case"playsInline":case"readOnly":case"required":case"reversed":case"scoped":case"seamless":case"itemScope":l&&typeof l!="function"&&typeof l!="symbol"?e.setAttribute(i,""):e.removeAttribute(i);break;case"capture":case"download":l===!0?e.setAttribute(i,""):l!==!1&&l!=null&&typeof l!="function"&&typeof l!="symbol"?e.setAttribute(i,l):e.removeAttribute(i);break;case"cols":case"rows":case"size":case"span":l!=null&&typeof l!="function"&&typeof l!="symbol"&&!isNaN(l)&&1<=l?e.setAttribute(i,l):e.removeAttribute(i);break;case"rowSpan":case"start":l==null||typeof l=="function"||typeof l=="symbol"||isNaN(l)?e.removeAttribute(i):e.setAttribute(i,l);break;case"popover":Ne("beforetoggle",e),Ne("toggle",e),Ir(e,"popover",l);break;case"xlinkActuate":An(e,"http://www.w3.org/1999/xlink","xlink:actuate",l);break;case"xlinkArcrole":An(e,"http://www.w3.org/1999/xlink","xlink:arcrole",l);break;case"xlinkRole":An(e,"http://www.w3.org/1999/xlink","xlink:role",l);break;case"xlinkShow":An(e,"http://www.w3.org/1999/xlink","xlink:show",l);break;case"xlinkTitle":An(e,"http://www.w3.org/1999/xlink","xlink:title",l);break;case"xlinkType":An(e,"http://www.w3.org/1999/xlink","xlink:type",l);break;case"xmlBase":An(e,"http://www.w3.org/XML/1998/namespace","xml:base",l);break;case"xmlLang":An(e,"http://www.w3.org/XML/1998/namespace","xml:lang",l);break;case"xmlSpace":An(e,"http://www.w3.org/XML/1998/namespace","xml:space",l);break;case"is":Ir(e,"is",l);break;case"innerText":case"textContent":break;default:(!(2<i.length)||i[0]!=="o"&&i[0]!=="O"||i[1]!=="n"&&i[1]!=="N")&&(i=u_.get(i)||i,Ir(e,i,l))}}function Td(e,n,i,l,d,h){switch(i){case"style":Gp(e,l,h);break;case"dangerouslySetInnerHTML":if(l!=null){if(typeof l!="object"||!("__html"in l))throw Error(o(61));if(i=l.__html,i!=null){if(d.children!=null)throw Error(o(60));e.innerHTML=i}}break;case"children":typeof l=="string"?_i(e,l):(typeof l=="number"||typeof l=="bigint")&&_i(e,""+l);break;case"onScroll":l!=null&&Ne("scroll",e);break;case"onScrollEnd":l!=null&&Ne("scrollend",e);break;case"onClick":l!=null&&(e.onclick=Fl);break;case"suppressContentEditableWarning":case"suppressHydrationWarning":case"innerHTML":case"ref":break;case"innerText":case"textContent":break;default:if(!Mp.hasOwnProperty(i))e:{if(i[0]==="o"&&i[1]==="n"&&(d=i.endsWith("Capture"),n=i.slice(2,d?i.length-7:void 0),h=e[Nt]||null,h=h!=null?h[i]:null,typeof h=="function"&&e.removeEventListener(n,h,d),typeof l=="function")){typeof h!="function"&&h!==null&&(i in e?e[i]=null:e.hasAttribute(i)&&e.removeAttribute(i)),e.addEventListener(n,l,d);break e}i in e?e[i]=l:l===!0?e.setAttribute(i,""):Ir(e,i,l)}}}function ht(e,n,i){switch(n){case"div":case"span":case"svg":case"path":case"a":case"g":case"p":case"li":break;case"img":Ne("error",e),Ne("load",e);var l=!1,d=!1,h;for(h in i)if(i.hasOwnProperty(h)){var b=i[h];if(b!=null)switch(h){case"src":l=!0;break;case"srcSet":d=!0;break;case"children":case"dangerouslySetInnerHTML":throw Error(o(137,n));default:ze(e,n,h,b,i,null)}}d&&ze(e,n,"srcSet",i.srcSet,i,null),l&&ze(e,n,"src",i.src,i,null);return;case"input":Ne("invalid",e);var y=h=b=d=null,E=null,L=null;for(l in i)if(i.hasOwnProperty(l)){var V=i[l];if(V!=null)switch(l){case"name":d=V;break;case"type":b=V;break;case"checked":E=V;break;case"defaultChecked":L=V;break;case"value":h=V;break;case"defaultValue":y=V;break;case"children":case"dangerouslySetInnerHTML":if(V!=null)throw Error(o(137,n));break;default:ze(e,n,l,V,i,null)}}Fp(e,h,y,E,L,b,d,!1),Yr(e);return;case"select":Ne("invalid",e),l=b=h=null;for(d in i)if(i.hasOwnProperty(d)&&(y=i[d],y!=null))switch(d){case"value":h=y;break;case"defaultValue":b=y;break;case"multiple":l=y;default:ze(e,n,d,y,i,null)}n=h,i=b,e.multiple=!!l,n!=null?yi(e,!!l,n,!1):i!=null&&yi(e,!!l,i,!0);return;case"textarea":Ne("invalid",e),h=d=l=null;for(b in i)if(i.hasOwnProperty(b)&&(y=i[b],y!=null))switch(b){case"value":l=y;break;case"defaultValue":d=y;break;case"children":h=y;break;case"dangerouslySetInnerHTML":if(y!=null)throw Error(o(91));break;default:ze(e,n,b,y,i,null)}qp(e,l,d,h),Yr(e);return;case"option":for(E in i)i.hasOwnProperty(E)&&(l=i[E],l!=null)&&(E==="selected"?e.selected=l&&typeof l!="function"&&typeof l!="symbol":ze(e,n,E,l,i,null));return;case"dialog":Ne("cancel",e),Ne("close",e);break;case"iframe":case"object":Ne("load",e);break;case"video":case"audio":for(l=0;l<er.length;l++)Ne(er[l],e);break;case"image":Ne("error",e),Ne("load",e);break;case"details":Ne("toggle",e);break;case"embed":case"source":case"link":Ne("error",e),Ne("load",e);case"area":case"base":case"br":case"col":case"hr":case"keygen":case"meta":case"param":case"track":case"wbr":case"menuitem":for(L in i)if(i.hasOwnProperty(L)&&(l=i[L],l!=null))switch(L){case"children":case"dangerouslySetInnerHTML":throw Error(o(137,n));default:ze(e,n,L,l,i,null)}return;default:if(Yo(n)){for(V in i)i.hasOwnProperty(V)&&(l=i[V],l!==void 0&&Td(e,n,V,l,i,void 0));return}}for(y in i)i.hasOwnProperty(y)&&(l=i[y],l!=null&&ze(e,n,y,l,i,null))}function Bv(e,n,i,l){switch(n){case"div":case"span":case"svg":case"path":case"a":case"g":case"p":case"li":break;case"input":var d=null,h=null,b=null,y=null,E=null,L=null,V=null;for(I in i){var Q=i[I];if(i.hasOwnProperty(I)&&Q!=null)switch(I){case"checked":break;case"value":break;case"defaultValue":E=Q;default:l.hasOwnProperty(I)||ze(e,n,I,null,l,Q)}}for(var G in l){var I=l[G];if(Q=i[G],l.hasOwnProperty(G)&&(I!=null||Q!=null))switch(G){case"type":h=I;break;case"name":d=I;break;case"checked":L=I;break;case"defaultChecked":V=I;break;case"value":b=I;break;case"defaultValue":y=I;break;case"children":case"dangerouslySetInnerHTML":if(I!=null)throw Error(o(137,n));break;default:I!==Q&&ze(e,n,G,I,l,Q)}}Io(e,b,y,E,L,V,h,d);return;case"select":I=b=y=G=null;for(h in i)if(E=i[h],i.hasOwnProperty(h)&&E!=null)switch(h){case"value":break;case"multiple":I=E;default:l.hasOwnProperty(h)||ze(e,n,h,null,l,E)}for(d in l)if(h=l[d],E=i[d],l.hasOwnProperty(d)&&(h!=null||E!=null))switch(d){case"value":G=h;break;case"defaultValue":y=h;break;case"multiple":b=h;default:h!==E&&ze(e,n,d,h,l,E)}n=y,i=b,l=I,G!=null?yi(e,!!i,G,!1):!!l!=!!i&&(n!=null?yi(e,!!i,n,!0):yi(e,!!i,i?[]:"",!1));return;case"textarea":I=G=null;for(y in i)if(d=i[y],i.hasOwnProperty(y)&&d!=null&&!l.hasOwnProperty(y))switch(y){case"value":break;case"children":break;default:ze(e,n,y,null,l,d)}for(b in l)if(d=l[b],h=i[b],l.hasOwnProperty(b)&&(d!=null||h!=null))switch(b){case"value":G=d;break;case"defaultValue":I=d;break;case"children":break;case"dangerouslySetInnerHTML":if(d!=null)throw Error(o(91));break;default:d!==h&&ze(e,n,b,d,l,h)}Pp(e,G,I);return;case"option":for(var oe in i)G=i[oe],i.hasOwnProperty(oe)&&G!=null&&!l.hasOwnProperty(oe)&&(oe==="selected"?e.selected=!1:ze(e,n,oe,null,l,G));for(E in l)G=l[E],I=i[E],l.hasOwnProperty(E)&&G!==I&&(G!=null||I!=null)&&(E==="selected"?e.selected=G&&typeof G!="function"&&typeof G!="symbol":ze(e,n,E,G,l,I));return;case"img":case"link":case"area":case"base":case"br":case"col":case"embed":case"hr":case"keygen":case"meta":case"param":case"source":case"track":case"wbr":case"menuitem":for(var xe in i)G=i[xe],i.hasOwnProperty(xe)&&G!=null&&!l.hasOwnProperty(xe)&&ze(e,n,xe,null,l,G);for(L in l)if(G=l[L],I=i[L],l.hasOwnProperty(L)&&G!==I&&(G!=null||I!=null))switch(L){case"children":case"dangerouslySetInnerHTML":if(G!=null)throw Error(o(137,n));break;default:ze(e,n,L,G,l,I)}return;default:if(Yo(n)){for(var Ke in i)G=i[Ke],i.hasOwnProperty(Ke)&&G!==void 0&&!l.hasOwnProperty(Ke)&&Td(e,n,Ke,void 0,l,G);for(V in l)G=l[V],I=i[V],!l.hasOwnProperty(V)||G===I||G===void 0&&I===void 0||Td(e,n,V,G,l,I);return}}for(var P in i)G=i[P],i.hasOwnProperty(P)&&G!=null&&!l.hasOwnProperty(P)&&ze(e,n,P,null,l,G);for(Q in l)G=l[Q],I=i[Q],!l.hasOwnProperty(Q)||G===I||G==null&&I==null||ze(e,n,Q,G,l,I)}var Dd=null,Md=null;function Pl(e){return e.nodeType===9?e:e.ownerDocument}function Om(e){switch(e){case"http://www.w3.org/2000/svg":return 1;case"http://www.w3.org/1998/Math/MathML":return 2;default:return 0}}function Lm(e,n){if(e===0)switch(n){case"svg":return 1;case"math":return 2;default:return 0}return e===1&&n==="foreignObject"?0:e}function Od(e,n){return e==="textarea"||e==="noscript"||typeof n.children=="string"||typeof n.children=="number"||typeof n.children=="bigint"||typeof n.dangerouslySetInnerHTML=="object"&&n.dangerouslySetInnerHTML!==null&&n.dangerouslySetInnerHTML.__html!=null}var Ld=null;function Fv(){var e=window.event;return e&&e.type==="popstate"?e===Ld?!1:(Ld=e,!0):(Ld=null,!1)}var zm=typeof setTimeout=="function"?setTimeout:void 0,Pv=typeof clearTimeout=="function"?clearTimeout:void 0,Bm=typeof Promise=="function"?Promise:void 0,qv=typeof queueMicrotask=="function"?queueMicrotask:typeof Bm<"u"?function(e){return Bm.resolve(null).then(e).catch(Uv)}:zm;function Uv(e){setTimeout(function(){throw e})}function zd(e,n){var i=n,l=0;do{var d=i.nextSibling;if(e.removeChild(i),d&&d.nodeType===8)if(i=d.data,i==="/$"){if(l===0){e.removeChild(d),cr(n);return}l--}else i!=="$"&&i!=="$?"&&i!=="$!"||l++;i=d}while(i);cr(n)}function Bd(e){var n=e.firstChild;for(n&&n.nodeType===10&&(n=n.nextSibling);n;){var i=n;switch(n=n.nextSibling,i.nodeName){case"HTML":case"HEAD":case"BODY":Bd(i),$o(i);continue;case"SCRIPT":case"STYLE":continue;case"LINK":if(i.rel.toLowerCase()==="stylesheet")continue}e.removeChild(i)}}function Gv(e,n,i,l){for(;e.nodeType===1;){var d=i;if(e.nodeName.toLowerCase()!==n.toLowerCase()){if(!l&&(e.nodeName!=="INPUT"||e.type!=="hidden"))break}else if(l){if(!e[xs])switch(n){case"meta":if(!e.hasAttribute("itemprop"))break;return e;case"link":if(h=e.getAttribute("rel"),h==="stylesheet"&&e.hasAttribute("data-precedence"))break;if(h!==d.rel||e.getAttribute("href")!==(d.href==null?null:d.href)||e.getAttribute("crossorigin")!==(d.crossOrigin==null?null:d.crossOrigin)||e.getAttribute("title")!==(d.title==null?null:d.title))break;return e;case"style":if(e.hasAttribute("data-precedence"))break;return e;case"script":if(h=e.getAttribute("src"),(h!==(d.src==null?null:d.src)||e.getAttribute("type")!==(d.type==null?null:d.type)||e.getAttribute("crossorigin")!==(d.crossOrigin==null?null:d.crossOrigin))&&h&&e.hasAttribute("async")&&!e.hasAttribute("itemprop"))break;return e;default:return e}}else if(n==="input"&&e.type==="hidden"){var h=d.name==null?null:""+d.name;if(d.type==="hidden"&&e.getAttribute("name")===h)return e}else return e;if(e=cn(e.nextSibling),e===null)break}return null}function Hv(e,n,i){if(n==="")return null;for(;e.nodeType!==3;)if((e.nodeType!==1||e.nodeName!=="INPUT"||e.type!=="hidden")&&!i||(e=cn(e.nextSibling),e===null))return null;return e}function cn(e){for(;e!=null;e=e.nextSibling){var n=e.nodeType;if(n===1||n===3)break;if(n===8){if(n=e.data,n==="$"||n==="$!"||n==="$?"||n==="F!"||n==="F")break;if(n==="/$")return null}}return e}function Fm(e){e=e.previousSibling;for(var n=0;e;){if(e.nodeType===8){var i=e.data;if(i==="$"||i==="$!"||i==="$?"){if(n===0)return e;n--}else i==="/$"&&n++}e=e.previousSibling}return null}function Pm(e,n,i){switch(n=Pl(i),e){case"html":if(e=n.documentElement,!e)throw Error(o(452));return e;case"head":if(e=n.head,!e)throw Error(o(453));return e;case"body":if(e=n.body,!e)throw Error(o(454));return e;default:throw Error(o(451))}}var Wt=new Map,qm=new Set;function ql(e){return typeof e.getRootNode=="function"?e.getRootNode():e.ownerDocument}var Gn=ee.d;ee.d={f:$v,r:Iv,D:Vv,C:Yv,L:Zv,m:Kv,X:Xv,S:Qv,M:Wv};function $v(){var e=Gn.f(),n=Dl();return e||n}function Iv(e){var n=gi(e);n!==null&&n.tag===5&&n.type==="form"?hf(n):Gn.r(e)}var Yi=typeof document>"u"?null:document;function Um(e,n,i){var l=Yi;if(l&&typeof n=="string"&&n){var d=Gt(n);d='link[rel="'+e+'"][href="'+d+'"]',typeof i=="string"&&(d+='[crossorigin="'+i+'"]'),qm.has(d)||(qm.add(d),e={rel:e,crossOrigin:i,href:n},l.querySelector(d)===null&&(n=l.createElement("link"),ht(n,"link",e),rt(n),l.head.appendChild(n)))}}function Vv(e){Gn.D(e),Um("dns-prefetch",e,null)}function Yv(e,n){Gn.C(e,n),Um("preconnect",e,n)}function Zv(e,n,i){Gn.L(e,n,i);var l=Yi;if(l&&e&&n){var d='link[rel="preload"][as="'+Gt(n)+'"]';n==="image"&&i&&i.imageSrcSet?(d+='[imagesrcset="'+Gt(i.imageSrcSet)+'"]',typeof i.imageSizes=="string"&&(d+='[imagesizes="'+Gt(i.imageSizes)+'"]')):d+='[href="'+Gt(e)+'"]';var h=d;switch(n){case"style":h=Zi(e);break;case"script":h=Ki(e)}Wt.has(h)||(e=k({rel:"preload",href:n==="image"&&i&&i.imageSrcSet?void 0:e,as:n},i),Wt.set(h,e),l.querySelector(d)!==null||n==="style"&&l.querySelector(nr(h))||n==="script"&&l.querySelector(ar(h))||(n=l.createElement("link"),ht(n,"link",e),rt(n),l.head.appendChild(n)))}}function Kv(e,n){Gn.m(e,n);var i=Yi;if(i&&e){var l=n&&typeof n.as=="string"?n.as:"script",d='link[rel="modulepreload"][as="'+Gt(l)+'"][href="'+Gt(e)+'"]',h=d;switch(l){case"audioworklet":case"paintworklet":case"serviceworker":case"sharedworker":case"worker":case"script":h=Ki(e)}if(!Wt.has(h)&&(e=k({rel:"modulepreload",href:e},n),Wt.set(h,e),i.querySelector(d)===null)){switch(l){case"audioworklet":case"paintworklet":case"serviceworker":case"sharedworker":case"worker":case"script":if(i.querySelector(ar(h)))return}l=i.createElement("link"),ht(l,"link",e),rt(l),i.head.appendChild(l)}}}function Qv(e,n,i){Gn.S(e,n,i);var l=Yi;if(l&&e){var d=xi(l).hoistableStyles,h=Zi(e);n=n||"default";var b=d.get(h);if(!b){var y={loading:0,preload:null};if(b=l.querySelector(nr(h)))y.loading=5;else{e=k({rel:"stylesheet",href:e,"data-precedence":n},i),(i=Wt.get(h))&&Fd(e,i);var E=b=l.createElement("link");rt(E),ht(E,"link",e),E._p=new Promise(function(L,V){E.onload=L,E.onerror=V}),E.addEventListener("load",function(){y.loading|=1}),E.addEventListener("error",function(){y.loading|=2}),y.loading|=4,Ul(b,n,l)}b={type:"stylesheet",instance:b,count:1,state:y},d.set(h,b)}}}function Xv(e,n){Gn.X(e,n);var i=Yi;if(i&&e){var l=xi(i).hoistableScripts,d=Ki(e),h=l.get(d);h||(h=i.querySelector(ar(d)),h||(e=k({src:e,async:!0},n),(n=Wt.get(d))&&Pd(e,n),h=i.createElement("script"),rt(h),ht(h,"link",e),i.head.appendChild(h)),h={type:"script",instance:h,count:1,state:null},l.set(d,h))}}function Wv(e,n){Gn.M(e,n);var i=Yi;if(i&&e){var l=xi(i).hoistableScripts,d=Ki(e),h=l.get(d);h||(h=i.querySelector(ar(d)),h||(e=k({src:e,async:!0,type:"module"},n),(n=Wt.get(d))&&Pd(e,n),h=i.createElement("script"),rt(h),ht(h,"link",e),i.head.appendChild(h)),h={type:"script",instance:h,count:1,state:null},l.set(d,h))}}function Gm(e,n,i,l){var d=(d=sn.current)?ql(d):null;if(!d)throw Error(o(446));switch(e){case"meta":case"title":return null;case"style":return typeof i.precedence=="string"&&typeof i.href=="string"?(n=Zi(i.href),i=xi(d).hoistableStyles,l=i.get(n),l||(l={type:"style",instance:null,count:0,state:null},i.set(n,l)),l):{type:"void",instance:null,count:0,state:null};case"link":if(i.rel==="stylesheet"&&typeof i.href=="string"&&typeof i.precedence=="string"){e=Zi(i.href);var h=xi(d).hoistableStyles,b=h.get(e);if(b||(d=d.ownerDocument||d,b={type:"stylesheet",instance:null,count:0,state:{loading:0,preload:null}},h.set(e,b),(h=d.querySelector(nr(e)))&&!h._p&&(b.instance=h,b.state.loading=5),Wt.has(e)||(i={rel:"preload",as:"style",href:i.href,crossOrigin:i.crossOrigin,integrity:i.integrity,media:i.media,hrefLang:i.hrefLang,referrerPolicy:i.referrerPolicy},Wt.set(e,i),h||Jv(d,e,i,b.state))),n&&l===null)throw Error(o(528,""));return b}if(n&&l!==null)throw Error(o(529,""));return null;case"script":return n=i.async,i=i.src,typeof i=="string"&&n&&typeof n!="function"&&typeof n!="symbol"?(n=Ki(i),i=xi(d).hoistableScripts,l=i.get(n),l||(l={type:"script",instance:null,count:0,state:null},i.set(n,l)),l):{type:"void",instance:null,count:0,state:null};default:throw Error(o(444,e))}}function Zi(e){return'href="'+Gt(e)+'"'}function nr(e){return'link[rel="stylesheet"]['+e+"]"}function Hm(e){return k({},e,{"data-precedence":e.precedence,precedence:null})}function Jv(e,n,i,l){e.querySelector('link[rel="preload"][as="style"]['+n+"]")?l.loading=1:(n=e.createElement("link"),l.preload=n,n.addEventListener("load",function(){return l.loading|=1}),n.addEventListener("error",function(){return l.loading|=2}),ht(n,"link",i),rt(n),e.head.appendChild(n))}function Ki(e){return'[src="'+Gt(e)+'"]'}function ar(e){return"script[async]"+e}function $m(e,n,i){if(n.count++,n.instance===null)switch(n.type){case"style":var l=e.querySelector('style[data-href~="'+Gt(i.href)+'"]');if(l)return n.instance=l,rt(l),l;var d=k({},i,{"data-href":i.href,"data-precedence":i.precedence,href:null,precedence:null});return l=(e.ownerDocument||e).createElement("style"),rt(l),ht(l,"style",d),Ul(l,i.precedence,e),n.instance=l;case"stylesheet":d=Zi(i.href);var h=e.querySelector(nr(d));if(h)return n.state.loading|=4,n.instance=h,rt(h),h;l=Hm(i),(d=Wt.get(d))&&Fd(l,d),h=(e.ownerDocument||e).createElement("link"),rt(h);var b=h;return b._p=new Promise(function(y,E){b.onload=y,b.onerror=E}),ht(h,"link",l),n.state.loading|=4,Ul(h,i.precedence,e),n.instance=h;case"script":return h=Ki(i.src),(d=e.querySelector(ar(h)))?(n.instance=d,rt(d),d):(l=i,(d=Wt.get(h))&&(l=k({},i),Pd(l,d)),e=e.ownerDocument||e,d=e.createElement("script"),rt(d),ht(d,"link",l),e.head.appendChild(d),n.instance=d);case"void":return null;default:throw Error(o(443,n.type))}else n.type==="stylesheet"&&(n.state.loading&4)===0&&(l=n.instance,n.state.loading|=4,Ul(l,i.precedence,e));return n.instance}function Ul(e,n,i){for(var l=i.querySelectorAll('link[rel="stylesheet"][data-precedence],style[data-precedence]'),d=l.length?l[l.length-1]:null,h=d,b=0;b<l.length;b++){var y=l[b];if(y.dataset.precedence===n)h=y;else if(h!==d)break}h?h.parentNode.insertBefore(e,h.nextSibling):(n=i.nodeType===9?i.head:i,n.insertBefore(e,n.firstChild))}function Fd(e,n){e.crossOrigin==null&&(e.crossOrigin=n.crossOrigin),e.referrerPolicy==null&&(e.referrerPolicy=n.referrerPolicy),e.title==null&&(e.title=n.title)}function Pd(e,n){e.crossOrigin==null&&(e.crossOrigin=n.crossOrigin),e.referrerPolicy==null&&(e.referrerPolicy=n.referrerPolicy),e.integrity==null&&(e.integrity=n.integrity)}var Gl=null;function Im(e,n,i){if(Gl===null){var l=new Map,d=Gl=new Map;d.set(i,l)}else d=Gl,l=d.get(i),l||(l=new Map,d.set(i,l));if(l.has(e))return l;for(l.set(e,null),i=i.getElementsByTagName(e),d=0;d<i.length;d++){var h=i[d];if(!(h[xs]||h[_t]||e==="link"&&h.getAttribute("rel")==="stylesheet")&&h.namespaceURI!=="http://www.w3.org/2000/svg"){var b=h.getAttribute(n)||"";b=e+b;var y=l.get(b);y?y.push(h):l.set(b,[h])}}return l}function Vm(e,n,i){e=e.ownerDocument||e,e.head.insertBefore(i,n==="title"?e.querySelector("head > title"):null)}function e0(e,n,i){if(i===1||n.itemProp!=null)return!1;switch(e){case"meta":case"title":return!0;case"style":if(typeof n.precedence!="string"||typeof n.href!="string"||n.href==="")break;return!0;case"link":if(typeof n.rel!="string"||typeof n.href!="string"||n.href===""||n.onLoad||n.onError)break;return n.rel==="stylesheet"?(e=n.disabled,typeof n.precedence=="string"&&e==null):!0;case"script":if(n.async&&typeof n.async!="function"&&typeof n.async!="symbol"&&!n.onLoad&&!n.onError&&n.src&&typeof n.src=="string")return!0}return!1}function Ym(e){return!(e.type==="stylesheet"&&(e.state.loading&3)===0)}var ir=null;function t0(){}function n0(e,n,i){if(ir===null)throw Error(o(475));var l=ir;if(n.type==="stylesheet"&&(typeof i.media!="string"||matchMedia(i.media).matches!==!1)&&(n.state.loading&4)===0){if(n.instance===null){var d=Zi(i.href),h=e.querySelector(nr(d));if(h){e=h._p,e!==null&&typeof e=="object"&&typeof e.then=="function"&&(l.count++,l=Hl.bind(l),e.then(l,l)),n.state.loading|=4,n.instance=h,rt(h);return}h=e.ownerDocument||e,i=Hm(i),(d=Wt.get(d))&&Fd(i,d),h=h.createElement("link"),rt(h);var b=h;b._p=new Promise(function(y,E){b.onload=y,b.onerror=E}),ht(h,"link",i),n.instance=h}l.stylesheets===null&&(l.stylesheets=new Map),l.stylesheets.set(n,e),(e=n.state.preload)&&(n.state.loading&3)===0&&(l.count++,n=Hl.bind(l),e.addEventListener("load",n),e.addEventListener("error",n))}}function a0(){if(ir===null)throw Error(o(475));var e=ir;return e.stylesheets&&e.count===0&&qd(e,e.stylesheets),0<e.count?function(n){var i=setTimeout(function(){if(e.stylesheets&&qd(e,e.stylesheets),e.unsuspend){var l=e.unsuspend;e.unsuspend=null,l()}},6e4);return e.unsuspend=n,function(){e.unsuspend=null,clearTimeout(i)}}:null}function Hl(){if(this.count--,this.count===0){if(this.stylesheets)qd(this,this.stylesheets);else if(this.unsuspend){var e=this.unsuspend;this.unsuspend=null,e()}}}var $l=null;function qd(e,n){e.stylesheets=null,e.unsuspend!==null&&(e.count++,$l=new Map,n.forEach(i0,e),$l=null,Hl.call(e))}function i0(e,n){if(!(n.state.loading&4)){var i=$l.get(e);if(i)var l=i.get(null);else{i=new Map,$l.set(e,i);for(var d=e.querySelectorAll("link[data-precedence],style[data-precedence]"),h=0;h<d.length;h++){var b=d[h];(b.nodeName==="LINK"||b.getAttribute("media")!=="not all")&&(i.set(b.dataset.precedence,b),l=b)}l&&i.set(null,l)}d=n.instance,b=d.getAttribute("data-precedence"),h=i.get(b)||l,h===l&&i.set(null,d),i.set(b,d),this.count++,l=Hl.bind(this),d.addEventListener("load",l),d.addEventListener("error",l),h?h.parentNode.insertBefore(d,h.nextSibling):(e=e.nodeType===9?e.head:e,e.insertBefore(d,e.firstChild)),n.state.loading|=4}}var sr={$$typeof:v,Provider:null,Consumer:null,_currentValue:ve,_currentValue2:ve,_threadCount:0};function s0(e,n,i,l,d,h,b,y){this.tag=1,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.next=this.pendingContext=this.context=this.cancelPendingCommit=null,this.callbackPriority=0,this.expirationTimes=Go(-1),this.entangledLanes=this.shellSuspendCounter=this.errorRecoveryDisabledLanes=this.finishedLanes=this.expiredLanes=this.warmLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=Go(0),this.hiddenUpdates=Go(null),this.identifierPrefix=l,this.onUncaughtError=d,this.onCaughtError=h,this.onRecoverableError=b,this.pooledCache=null,this.pooledCacheLanes=0,this.formState=y,this.incompleteTransitions=new Map}function Zm(e,n,i,l,d,h,b,y,E,L,V,Q){return e=new s0(e,n,i,b,y,E,L,Q),n=1,h===!0&&(n|=24),h=Qt(3,null,null,n),e.current=h,h.stateNode=e,n=bc(),n.refCount++,e.pooledCache=n,n.refCount++,h.memoizedState={element:l,isDehydrated:i,cache:n},Wc(h),e}function Km(e){return e?(e=Ai,e):Ai}function Qm(e,n,i,l,d,h){d=Km(d),l.context===null?l.context=d:l.pendingContext=d,l=ua(n),l.payload={element:i},h=h===void 0?null:h,h!==null&&(l.callback=h),i=pa(e,l,n),i!==null&&(St(i,e,n),Gs(i,e,n))}function Xm(e,n){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var i=e.retryLane;e.retryLane=i!==0&&i<n?i:n}}function Ud(e,n){Xm(e,n),(e=e.alternate)&&Xm(e,n)}function Wm(e){if(e.tag===13){var n=ia(e,67108864);n!==null&&St(n,e,67108864),Ud(e,67108864)}}var Il=!0;function r0(e,n,i,l){var d=j.T;j.T=null;var h=ee.p;try{ee.p=2,Gd(e,n,i,l)}finally{ee.p=h,j.T=d}}function l0(e,n,i,l){var d=j.T;j.T=null;var h=ee.p;try{ee.p=8,Gd(e,n,i,l)}finally{ee.p=h,j.T=d}}function Gd(e,n,i,l){if(Il){var d=Hd(l);if(d===null)Rd(e,n,l,Vl,i),eg(e,l);else if(c0(d,e,n,i,l))l.stopPropagation();else if(eg(e,l),n&4&&-1<o0.indexOf(e)){for(;d!==null;){var h=gi(d);if(h!==null)switch(h.tag){case 3:if(h=h.stateNode,h.current.memoizedState.isDehydrated){var b=Oa(h.pendingLanes);if(b!==0){var y=h;for(y.pendingLanes|=2,y.entangledLanes|=2;b;){var E=1<<31-Ot(b);y.entanglements[1]|=E,b&=~E}bn(h),(Ve&6)===0&&(kl=hn()+500,Js(0))}}break;case 13:y=ia(h,2),y!==null&&St(y,h,2),Dl(),Ud(h,2)}if(h=Hd(l),h===null&&Rd(e,n,l,Vl,i),h===d)break;d=h}d!==null&&l.stopPropagation()}else Rd(e,n,l,null,i)}}function Hd(e){return e=Ko(e),$d(e)}var Vl=null;function $d(e){if(Vl=null,e=La(e),e!==null){var n=W(e);if(n===null)e=null;else{var i=n.tag;if(i===13){if(e=he(n),e!==null)return e;e=null}else if(i===3){if(n.stateNode.current.memoizedState.isDehydrated)return n.tag===3?n.stateNode.containerInfo:null;e=null}else n!==e&&(e=null)}}return Vl=e,null}function Jm(e){switch(e){case"beforetoggle":case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"toggle":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 2;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 8;case"message":switch(Yy()){case wp:return 2;case Cp:return 8;case Ur:case Zy:return 32;case Ep:return 268435456;default:return 32}default:return 32}}var Id=!1,ya=null,_a=null,va=null,rr=new Map,lr=new Map,wa=[],o0="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset".split(" ");function eg(e,n){switch(e){case"focusin":case"focusout":ya=null;break;case"dragenter":case"dragleave":_a=null;break;case"mouseover":case"mouseout":va=null;break;case"pointerover":case"pointerout":rr.delete(n.pointerId);break;case"gotpointercapture":case"lostpointercapture":lr.delete(n.pointerId)}}function or(e,n,i,l,d,h){return e===null||e.nativeEvent!==h?(e={blockedOn:n,domEventName:i,eventSystemFlags:l,nativeEvent:h,targetContainers:[d]},n!==null&&(n=gi(n),n!==null&&Wm(n)),e):(e.eventSystemFlags|=l,n=e.targetContainers,d!==null&&n.indexOf(d)===-1&&n.push(d),e)}function c0(e,n,i,l,d){switch(n){case"focusin":return ya=or(ya,e,n,i,l,d),!0;case"dragenter":return _a=or(_a,e,n,i,l,d),!0;case"mouseover":return va=or(va,e,n,i,l,d),!0;case"pointerover":var h=d.pointerId;return rr.set(h,or(rr.get(h)||null,e,n,i,l,d)),!0;case"gotpointercapture":return h=d.pointerId,lr.set(h,or(lr.get(h)||null,e,n,i,l,d)),!0}return!1}function tg(e){var n=La(e.target);if(n!==null){var i=W(n);if(i!==null){if(n=i.tag,n===13){if(n=he(i),n!==null){e.blockedOn=n,a_(e.priority,function(){if(i.tag===13){var l=Pt(),d=ia(i,l);d!==null&&St(d,i,l),Ud(i,l)}});return}}else if(n===3&&i.stateNode.current.memoizedState.isDehydrated){e.blockedOn=i.tag===3?i.stateNode.containerInfo:null;return}}}e.blockedOn=null}function Yl(e){if(e.blockedOn!==null)return!1;for(var n=e.targetContainers;0<n.length;){var i=Hd(e.nativeEvent);if(i===null){i=e.nativeEvent;var l=new i.constructor(i.type,i);Zo=l,i.target.dispatchEvent(l),Zo=null}else return n=gi(i),n!==null&&Wm(n),e.blockedOn=i,!1;n.shift()}return!0}function ng(e,n,i){Yl(e)&&i.delete(n)}function d0(){Id=!1,ya!==null&&Yl(ya)&&(ya=null),_a!==null&&Yl(_a)&&(_a=null),va!==null&&Yl(va)&&(va=null),rr.forEach(ng),lr.forEach(ng)}function Zl(e,n){e.blockedOn===n&&(e.blockedOn=null,Id||(Id=!0,t.unstable_scheduleCallback(t.unstable_NormalPriority,d0)))}var Kl=null;function ag(e){Kl!==e&&(Kl=e,t.unstable_scheduleCallback(t.unstable_NormalPriority,function(){Kl===e&&(Kl=null);for(var n=0;n<e.length;n+=3){var i=e[n],l=e[n+1],d=e[n+2];if(typeof l!="function"){if($d(l||i)===null)continue;break}var h=gi(i);h!==null&&(e.splice(n,3),n-=3,Oc(h,{pending:!0,data:d,method:i.method,action:l},l,d))}}))}function cr(e){function n(E){return Zl(E,e)}ya!==null&&Zl(ya,e),_a!==null&&Zl(_a,e),va!==null&&Zl(va,e),rr.forEach(n),lr.forEach(n);for(var i=0;i<wa.length;i++){var l=wa[i];l.blockedOn===e&&(l.blockedOn=null)}for(;0<wa.length&&(i=wa[0],i.blockedOn===null);)tg(i),i.blockedOn===null&&wa.shift();if(i=(e.ownerDocument||e).$$reactFormReplay,i!=null)for(l=0;l<i.length;l+=3){var d=i[l],h=i[l+1],b=d[Nt]||null;if(typeof h=="function")b||ag(i);else if(b){var y=null;if(h&&h.hasAttribute("formAction")){if(d=h,b=h[Nt]||null)y=b.formAction;else if($d(d)!==null)continue}else y=b.action;typeof y=="function"?i[l+1]=y:(i.splice(l,3),l-=3),ag(i)}}}function Vd(e){this._internalRoot=e}Ql.prototype.render=Vd.prototype.render=function(e){var n=this._internalRoot;if(n===null)throw Error(o(409));var i=n.current,l=Pt();Qm(i,l,e,n,null,null)},Ql.prototype.unmount=Vd.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var n=e.containerInfo;e.tag===0&&$i(),Qm(e.current,2,null,e,null,null),Dl(),n[mi]=null}};function Ql(e){this._internalRoot=e}Ql.prototype.unstable_scheduleHydration=function(e){if(e){var n=Rp();e={blockedOn:null,target:e,priority:n};for(var i=0;i<wa.length&&n!==0&&n<wa[i].priority;i++);wa.splice(i,0,e),i===0&&tg(e)}};var ig=a.version;if(ig!=="19.0.0")throw Error(o(527,ig,"19.0.0"));ee.findDOMNode=function(e){var n=e._reactInternals;if(n===void 0)throw typeof e.render=="function"?Error(o(188)):(e=Object.keys(e).join(","),Error(o(268,e)));return e=X(n),e=e!==null?ce(e):null,e=e===null?null:e.stateNode,e};var u0={bundleType:0,version:"19.0.0",rendererPackageName:"react-dom",currentDispatcherRef:j,findFiberByHostInstance:La,reconcilerVersion:"19.0.0"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"){var Xl=__REACT_DEVTOOLS_GLOBAL_HOOK__;if(!Xl.isDisabled&&Xl.supportsFiber)try{fs=Xl.inject(u0),Mt=Xl}catch{}}return ur.createRoot=function(e,n){if(!c(e))throw Error(o(299));var i=!1,l="",d=vf,h=wf,b=Cf,y=null;return n!=null&&(n.unstable_strictMode===!0&&(i=!0),n.identifierPrefix!==void 0&&(l=n.identifierPrefix),n.onUncaughtError!==void 0&&(d=n.onUncaughtError),n.onCaughtError!==void 0&&(h=n.onCaughtError),n.onRecoverableError!==void 0&&(b=n.onRecoverableError),n.unstable_transitionCallbacks!==void 0&&(y=n.unstable_transitionCallbacks)),n=Zm(e,1,!1,null,null,i,l,d,h,b,y,null),e[mi]=n.current,kd(e.nodeType===8?e.parentNode:e),new Vd(n)},ur.hydrateRoot=function(e,n,i){if(!c(e))throw Error(o(299));var l=!1,d="",h=vf,b=wf,y=Cf,E=null,L=null;return i!=null&&(i.unstable_strictMode===!0&&(l=!0),i.identifierPrefix!==void 0&&(d=i.identifierPrefix),i.onUncaughtError!==void 0&&(h=i.onUncaughtError),i.onCaughtError!==void 0&&(b=i.onCaughtError),i.onRecoverableError!==void 0&&(y=i.onRecoverableError),i.unstable_transitionCallbacks!==void 0&&(E=i.unstable_transitionCallbacks),i.formState!==void 0&&(L=i.formState)),n=Zm(e,1,!0,n,i??null,l,d,h,b,y,E,L),n.context=Km(null),i=n.current,l=Pt(),d=ua(l),d.callback=null,pa(i,d,l),n.current.lanes=l,gs(n,l),bn(n),e[mi]=n.current,kd(e),new Ql(n)},ur.version="19.0.0",ur}var Cg;function X0(){if(Cg)return Qd.exports;Cg=1;function t(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(t)}catch(a){console.error(a)}}return t(),Qd.exports=Q0(),Qd.exports}var W0=X0();var Eg="popstate";function J0(t={}){let{initialEntries:a=["/"],initialIndex:s,v5Compat:o=!1}=t,c;c=a.map((v,R)=>x(v,typeof v=="string"?null:v.state,R===0?"default":void 0));let u=g(s??c.length-1),p="POP",f=null;function g(v){return Math.min(Math.max(v,0),c.length-1)}function m(){return c[u]}function x(v,R=null,T){let U=oo(c?m().pathname:"/",v,R,T);return nn(U.pathname.charAt(0)==="/",`relative pathnames are not supported in memory history: ${JSON.stringify(v)}`),U}function _(v){return typeof v=="string"?v:ls(v)}return{get index(){return u},get action(){return p},get location(){return m()},createHref:_,createURL(v){return new URL(_(v),"http://localhost")},encodeLocation(v){let R=typeof v=="string"?ui(v):v;return{pathname:R.pathname||"",search:R.search||"",hash:R.hash||""}},push(v,R){p="PUSH";let T=x(v,R);u+=1,c.splice(u,c.length,T),o&&f&&f({action:p,location:T,delta:1})},replace(v,R){p="REPLACE";let T=x(v,R);c[u]=T,o&&f&&f({action:p,location:T,delta:0})},go(v){p="POP";let R=g(u+v),T=c[R];u=R,f&&f({action:p,location:T,delta:v})},listen(v){return f=v,()=>{f=null}}}}function e1(t={}){function a(o,c){let{pathname:u,search:p,hash:f}=o.location;return oo("",{pathname:u,search:p,hash:f},c.state&&c.state.usr||null,c.state&&c.state.key||"default")}function s(o,c){return typeof c=="string"?c:ls(c)}return n1(a,s,null,t)}function He(t,a){if(t===!1||t===null||typeof t>"u")throw new Error(a)}function nn(t,a){if(!t){typeof console<"u"&&console.warn(a);try{throw new Error(a)}catch{}}}function t1(){return Math.random().toString(36).substring(2,10)}function Sg(t,a){return{usr:t.state,key:t.key,idx:a}}function oo(t,a,s=null,o){return{pathname:typeof t=="string"?t:t.pathname,search:"",hash:"",...typeof a=="string"?ui(a):a,state:s,key:a&&a.key||o||t1()}}function ls({pathname:t="/",search:a="",hash:s=""}){return a&&a!=="?"&&(t+=a.charAt(0)==="?"?a:"?"+a),s&&s!=="#"&&(t+=s.charAt(0)==="#"?s:"#"+s),t}function ui(t){let a={};if(t){let s=t.indexOf("#");s>=0&&(a.hash=t.substring(s),t=t.substring(0,s));let o=t.indexOf("?");o>=0&&(a.search=t.substring(o),t=t.substring(0,o)),t&&(a.pathname=t)}return a}function n1(t,a,s,o={}){let{window:c=document.defaultView,v5Compat:u=!1}=o,p=c.history,f="POP",g=null,m=x();m==null&&(m=0,p.replaceState({...p.state,idx:m},""));function x(){return(p.state||{idx:null}).idx}function _(){f="POP";let U=x(),C=U==null?null:U-m;m=U,g&&g({action:f,location:T.location,delta:C})}function w(U,C){f="PUSH";let z=oo(T.location,U,C);m=x()+1;let Y=Sg(z,m),D=T.createHref(z);try{p.pushState(Y,"",D)}catch(F){if(F instanceof DOMException&&F.name==="DataCloneError")throw F;c.location.assign(D)}u&&g&&g({action:f,location:T.location,delta:1})}function v(U,C){f="REPLACE";let z=oo(T.location,U,C);m=x();let Y=Sg(z,m),D=T.createHref(z);p.replaceState(Y,"",D),u&&g&&g({action:f,location:T.location,delta:0})}function R(U){return a1(U)}let T={get action(){return f},get location(){return t(c,p)},listen(U){if(g)throw new Error("A history only accepts one active listener");return c.addEventListener(Eg,_),g=U,()=>{c.removeEventListener(Eg,_),g=null}},createHref(U){return a(c,U)},createURL:R,encodeLocation(U){let C=R(U);return{pathname:C.pathname,search:C.search,hash:C.hash}},push:w,replace:v,go(U){return p.go(U)}};return T}function a1(t,a=!1){let s="http://localhost";typeof window<"u"&&(s=window.location.origin!=="null"?window.location.origin:window.location.href),He(s,"No window.location.(origin|href) available to create URL");let o=typeof t=="string"?t:ls(t);return o=o.replace(/ $/,"%20"),!a&&o.startsWith("//")&&(o=s+o),new URL(o,s)}function ib(t,a,s="/"){return i1(t,a,s,!1)}function i1(t,a,s,o){let c=typeof a=="string"?ui(a):a,u=Wn(c.pathname||"/",s);if(u==null)return null;let p=sb(t);s1(p);let f=null;for(let g=0;f==null&&g<p.length;++g){let m=g1(u);f=f1(p[g],m,o)}return f}function sb(t,a=[],s=[],o="",c=!1){let u=(p,f,g=c,m)=>{let x={relativePath:m===void 0?p.path||"":m,caseSensitive:p.caseSensitive===!0,childrenIndex:f,route:p};if(x.relativePath.startsWith("/")){if(!x.relativePath.startsWith(o)&&g)return;He(x.relativePath.startsWith(o),`Absolute route path "${x.relativePath}" nested under path "${o}" is not valid. An absolute child route path must start with the combined path of all its parent routes.`),x.relativePath=x.relativePath.slice(o.length)}let _=Zn([o,x.relativePath]),w=s.concat(x);p.children&&p.children.length>0&&(He(p.index!==!0,`Index routes must not have child routes. Please remove all child routes from route path "${_}".`),sb(p.children,a,w,_,g)),!(p.path==null&&!p.index)&&a.push({path:_,score:p1(_,p.index),routesMeta:w})};return t.forEach((p,f)=>{if(p.path===""||!p.path?.includes("?"))u(p,f);else for(let g of rb(p.path))u(p,f,!0,g)}),a}function rb(t){let a=t.split("/");if(a.length===0)return[];let[s,...o]=a,c=s.endsWith("?"),u=s.replace(/\?$/,"");if(o.length===0)return c?[u,""]:[u];let p=rb(o.join("/")),f=[];return f.push(...p.map(g=>g===""?u:[u,g].join("/"))),c&&f.push(...p),f.map(g=>t.startsWith("/")&&g===""?"/":g)}function s1(t){t.sort((a,s)=>a.score!==s.score?s.score-a.score:h1(a.routesMeta.map(o=>o.childrenIndex),s.routesMeta.map(o=>o.childrenIndex)))}var r1=/^:[\w-]+$/,l1=3,o1=2,c1=1,d1=10,u1=-2,jg=t=>t==="*";function p1(t,a){let s=t.split("/"),o=s.length;return s.some(jg)&&(o+=u1),a&&(o+=o1),s.filter(c=>!jg(c)).reduce((c,u)=>c+(r1.test(u)?l1:u===""?c1:d1),o)}function h1(t,a){return t.length===a.length&&t.slice(0,-1).every((o,c)=>o===a[c])?t[t.length-1]-a[a.length-1]:0}function f1(t,a,s=!1){let{routesMeta:o}=t,c={},u="/",p=[];for(let f=0;f<o.length;++f){let g=o[f],m=f===o.length-1,x=u==="/"?a:a.slice(u.length)||"/",_=co({path:g.relativePath,caseSensitive:g.caseSensitive,end:m},x),w=g.route;if(!_&&m&&s&&!o[o.length-1].route.index&&(_=co({path:g.relativePath,caseSensitive:g.caseSensitive,end:!1},x)),!_)return null;Object.assign(c,_.params),p.push({params:c,pathname:Zn([u,_.pathname]),pathnameBase:_1(Zn([u,_.pathnameBase])),route:w}),_.pathnameBase!=="/"&&(u=Zn([u,_.pathnameBase]))}return p}function co(t,a){typeof t=="string"&&(t={path:t,caseSensitive:!1,end:!0});let[s,o]=m1(t.path,t.caseSensitive,t.end),c=a.match(s);if(!c)return null;let u=c[0],p=u.replace(/(.)\/+$/,"$1"),f=c.slice(1);return{params:o.reduce((m,{paramName:x,isOptional:_},w)=>{if(x==="*"){let R=f[w]||"";p=u.slice(0,u.length-R.length).replace(/(.)\/+$/,"$1")}const v=f[w];return _&&!v?m[x]=void 0:m[x]=(v||"").replace(/%2F/g,"/"),m},{}),pathname:u,pathnameBase:p,pattern:t}}function m1(t,a=!1,s=!0){nn(t==="*"||!t.endsWith("*")||t.endsWith("/*"),`Route path "${t}" will be treated as if it were "${t.replace(/\*$/,"/*")}" because the \`*\` character must always follow a \`/\` in the pattern. To get rid of this warning, please change the route path to "${t.replace(/\*$/,"/*")}".`);let o=[],c="^"+t.replace(/\/*\*?$/,"").replace(/^\/*/,"/").replace(/[\\.*+^${}|()[\]]/g,"\\$&").replace(/\/:([\w-]+)(\?)?/g,(p,f,g)=>(o.push({paramName:f,isOptional:g!=null}),g?"/?([^\\/]+)?":"/([^\\/]+)")).replace(/\/([\w-]+)\?(\/|$)/g,"(/$1)?$2");return t.endsWith("*")?(o.push({paramName:"*"}),c+=t==="*"||t==="/*"?"(.*)$":"(?:\\/(.+)|\\/*)$"):s?c+="\\/*$":t!==""&&t!=="/"&&(c+="(?:(?=\\/|$))"),[new RegExp(c,a?void 0:"i"),o]}function g1(t){try{return t.split("/").map(a=>decodeURIComponent(a).replace(/\//g,"%2F")).join("/")}catch(a){return nn(!1,`The URL path "${t}" could not be decoded because it is a malformed URL segment. This is probably due to a bad percent encoding (${a}).`),t}}function Wn(t,a){if(a==="/")return t;if(!t.toLowerCase().startsWith(a.toLowerCase()))return null;let s=a.endsWith("/")?a.length-1:a.length,o=t.charAt(s);return o&&o!=="/"?null:t.slice(s)||"/"}function x1(t,a="/"){let{pathname:s,search:o="",hash:c=""}=typeof t=="string"?ui(t):t;return{pathname:s?s.startsWith("/")?s:b1(s,a):a,search:v1(o),hash:w1(c)}}function b1(t,a){let s=a.replace(/\/+$/,"").split("/");return t.split("/").forEach(c=>{c===".."?s.length>1&&s.pop():c!=="."&&s.push(c)}),s.length>1?s.join("/"):"/"}function eu(t,a,s,o){return`Cannot include a '${t}' character in a manually specified \`to.${a}\` field [${JSON.stringify(o)}].  Please separate it out to the \`to.${s}\` field. Alternatively you may provide the full path as a string in <Link to="..."> and the router will parse it for you.`}function y1(t){return t.filter((a,s)=>s===0||a.route.path&&a.route.path.length>0)}function tp(t){let a=y1(t);return a.map((s,o)=>o===a.length-1?s.pathname:s.pathnameBase)}function np(t,a,s,o=!1){let c;typeof t=="string"?c=ui(t):(c={...t},He(!c.pathname||!c.pathname.includes("?"),eu("?","pathname","search",c)),He(!c.pathname||!c.pathname.includes("#"),eu("#","pathname","hash",c)),He(!c.search||!c.search.includes("#"),eu("#","search","hash",c)));let u=t===""||c.pathname==="",p=u?"/":c.pathname,f;if(p==null)f=s;else{let _=a.length-1;if(!o&&p.startsWith("..")){let w=p.split("/");for(;w[0]==="..";)w.shift(),_-=1;c.pathname=w.join("/")}f=_>=0?a[_]:"/"}let g=x1(c,f),m=p&&p!=="/"&&p.endsWith("/"),x=(u||p===".")&&s.endsWith("/");return!g.pathname.endsWith("/")&&(m||x)&&(g.pathname+="/"),g}var Zn=t=>t.join("/").replace(/\/\/+/g,"/"),_1=t=>t.replace(/\/+$/,"").replace(/^\/*/,"/"),v1=t=>!t||t==="?"?"":t.startsWith("?")?t:"?"+t,w1=t=>!t||t==="#"?"":t.startsWith("#")?t:"#"+t;function C1(t){return t!=null&&typeof t.status=="number"&&typeof t.statusText=="string"&&typeof t.internal=="boolean"&&"data"in t}var lb=["POST","PUT","PATCH","DELETE"];new Set(lb);var E1=["GET",...lb];new Set(E1);var ps=A.createContext(null);ps.displayName="DataRouter";var To=A.createContext(null);To.displayName="DataRouterState";A.createContext(!1);var ob=A.createContext({isTransitioning:!1});ob.displayName="ViewTransition";var S1=A.createContext(new Map);S1.displayName="Fetchers";var j1=A.createContext(null);j1.displayName="Await";var un=A.createContext(null);un.displayName="Navigation";var Lr=A.createContext(null);Lr.displayName="Location";var pn=A.createContext({outlet:null,matches:[],isDataRoute:!1});pn.displayName="Route";var ap=A.createContext(null);ap.displayName="RouteError";function A1(t,{relative:a}={}){He(hs(),"useHref() may be used only in the context of a <Router> component.");let{basename:s,navigator:o}=A.useContext(un),{hash:c,pathname:u,search:p}=zr(t,{relative:a}),f=u;return s!=="/"&&(f=u==="/"?s:Zn([s,u])),o.createHref({pathname:f,search:p,hash:c})}function hs(){return A.useContext(Lr)!=null}function At(){return He(hs(),"useLocation() may be used only in the context of a <Router> component."),A.useContext(Lr).location}var cb="You should call navigate() in a React.useEffect(), not when your component is first rendered.";function db(t){A.useContext(un).static||A.useLayoutEffect(t)}function Do(){let{isDataRoute:t}=A.useContext(pn);return t?q1():N1()}function N1(){He(hs(),"useNavigate() may be used only in the context of a <Router> component.");let t=A.useContext(ps),{basename:a,navigator:s}=A.useContext(un),{matches:o}=A.useContext(pn),{pathname:c}=At(),u=JSON.stringify(tp(o)),p=A.useRef(!1);return db(()=>{p.current=!0}),A.useCallback((g,m={})=>{if(nn(p.current,cb),!p.current)return;if(typeof g=="number"){s.go(g);return}let x=np(g,JSON.parse(u),c,m.relative==="path");t==null&&a!=="/"&&(x.pathname=x.pathname==="/"?a:Zn([a,x.pathname])),(m.replace?s.replace:s.push)(x,m.state,m)},[a,s,u,c,t])}A.createContext(null);function Mo(){let{matches:t}=A.useContext(pn),a=t[t.length-1];return a?a.params:{}}function zr(t,{relative:a}={}){let{matches:s}=A.useContext(pn),{pathname:o}=At(),c=JSON.stringify(tp(s));return A.useMemo(()=>np(t,JSON.parse(c),o,a==="path"),[t,c,o,a])}function k1(t,a){return ub(t,a)}function ub(t,a,s,o,c){He(hs(),"useRoutes() may be used only in the context of a <Router> component.");let{navigator:u}=A.useContext(un),{matches:p}=A.useContext(pn),f=p[p.length-1],g=f?f.params:{},m=f?f.pathname:"/",x=f?f.pathnameBase:"/",_=f&&f.route;{let z=_&&_.path||"";pb(m,!_||z.endsWith("*")||z.endsWith("*?"),`You rendered descendant <Routes> (or called \`useRoutes()\`) at "${m}" (under <Route path="${z}">) but the parent route path has no trailing "*". This means if you navigate deeper, the parent won't match anymore and therefore the child routes will never render.

Please change the parent <Route path="${z}"> to <Route path="${z==="/"?"*":`${z}/*`}">.`)}let w=At(),v;if(a){let z=typeof a=="string"?ui(a):a;He(x==="/"||z.pathname?.startsWith(x),`When overriding the location using \`<Routes location>\` or \`useRoutes(routes, location)\`, the location pathname must begin with the portion of the URL pathname that was matched by all parent routes. The current pathname base is "${x}" but pathname "${z.pathname}" was given in the \`location\` prop.`),v=z}else v=w;let R=v.pathname||"/",T=R;if(x!=="/"){let z=x.replace(/^\//,"").split("/");T="/"+R.replace(/^\//,"").split("/").slice(z.length).join("/")}let U=ib(t,{pathname:T});nn(_||U!=null,`No routes matched location "${v.pathname}${v.search}${v.hash}" `),nn(U==null||U[U.length-1].route.element!==void 0||U[U.length-1].route.Component!==void 0||U[U.length-1].route.lazy!==void 0,`Matched leaf route at location "${v.pathname}${v.search}${v.hash}" does not have an element or Component. This means it will render an <Outlet /> with a null value by default resulting in an "empty" page.`);let C=O1(U&&U.map(z=>Object.assign({},z,{params:Object.assign({},g,z.params),pathname:Zn([x,u.encodeLocation?u.encodeLocation(z.pathname).pathname:z.pathname]),pathnameBase:z.pathnameBase==="/"?x:Zn([x,u.encodeLocation?u.encodeLocation(z.pathnameBase).pathname:z.pathnameBase])})),p,s,o,c);return a&&C?A.createElement(Lr.Provider,{value:{location:{pathname:"/",search:"",hash:"",state:null,key:"default",...v},navigationType:"POP"}},C):C}function R1(){let t=P1(),a=C1(t)?`${t.status} ${t.statusText}`:t instanceof Error?t.message:JSON.stringify(t),s=t instanceof Error?t.stack:null,o="rgba(200,200,200, 0.5)",c={padding:"0.5rem",backgroundColor:o},u={padding:"2px 4px",backgroundColor:o},p=null;return console.error("Error handled by React Router default ErrorBoundary:",t),p=A.createElement(A.Fragment,null,A.createElement("p",null,"💿 Hey developer 👋"),A.createElement("p",null,"You can provide a way better UX than this when your app throws errors by providing your own ",A.createElement("code",{style:u},"ErrorBoundary")," or"," ",A.createElement("code",{style:u},"errorElement")," prop on your route.")),A.createElement(A.Fragment,null,A.createElement("h2",null,"Unexpected Application Error!"),A.createElement("h3",{style:{fontStyle:"italic"}},a),s?A.createElement("pre",{style:c},s):null,p)}var T1=A.createElement(R1,null),D1=class extends A.Component{constructor(t){super(t),this.state={location:t.location,revalidation:t.revalidation,error:t.error}}static getDerivedStateFromError(t){return{error:t}}static getDerivedStateFromProps(t,a){return a.location!==t.location||a.revalidation!=="idle"&&t.revalidation==="idle"?{error:t.error,location:t.location,revalidation:t.revalidation}:{error:t.error!==void 0?t.error:a.error,location:a.location,revalidation:t.revalidation||a.revalidation}}componentDidCatch(t,a){this.props.unstable_onError?this.props.unstable_onError(t,a):console.error("React Router caught the following error during render",t)}render(){return this.state.error!==void 0?A.createElement(pn.Provider,{value:this.props.routeContext},A.createElement(ap.Provider,{value:this.state.error,children:this.props.component})):this.props.children}};function M1({routeContext:t,match:a,children:s}){let o=A.useContext(ps);return o&&o.static&&o.staticContext&&(a.route.errorElement||a.route.ErrorBoundary)&&(o.staticContext._deepestRenderedBoundaryId=a.route.id),A.createElement(pn.Provider,{value:t},s)}function O1(t,a=[],s=null,o=null,c=null){if(t==null){if(!s)return null;if(s.errors)t=s.matches;else if(a.length===0&&!s.initialized&&s.matches.length>0)t=s.matches;else return null}let u=t,p=s?.errors;if(p!=null){let m=u.findIndex(x=>x.route.id&&p?.[x.route.id]!==void 0);He(m>=0,`Could not find a matching route for errors on route IDs: ${Object.keys(p).join(",")}`),u=u.slice(0,Math.min(u.length,m+1))}let f=!1,g=-1;if(s)for(let m=0;m<u.length;m++){let x=u[m];if((x.route.HydrateFallback||x.route.hydrateFallbackElement)&&(g=m),x.route.id){let{loaderData:_,errors:w}=s,v=x.route.loader&&!_.hasOwnProperty(x.route.id)&&(!w||w[x.route.id]===void 0);if(x.route.lazy||v){f=!0,g>=0?u=u.slice(0,g+1):u=[u[0]];break}}}return u.reduceRight((m,x,_)=>{let w,v=!1,R=null,T=null;s&&(w=p&&x.route.id?p[x.route.id]:void 0,R=x.route.errorElement||T1,f&&(g<0&&_===0?(pb("route-fallback",!1,"No `HydrateFallback` element provided to render during initial hydration"),v=!0,T=null):g===_&&(v=!0,T=x.route.hydrateFallbackElement||null)));let U=a.concat(u.slice(0,_+1)),C=()=>{let z;return w?z=R:v?z=T:x.route.Component?z=A.createElement(x.route.Component,null):x.route.element?z=x.route.element:z=m,A.createElement(M1,{match:x,routeContext:{outlet:m,matches:U,isDataRoute:s!=null},children:z})};return s&&(x.route.ErrorBoundary||x.route.errorElement||_===0)?A.createElement(D1,{location:s.location,revalidation:s.revalidation,component:R,error:w,children:C(),routeContext:{outlet:null,matches:U,isDataRoute:!0},unstable_onError:o}):C()},null)}function ip(t){return`${t} must be used within a data router.  See https://reactrouter.com/en/main/routers/picking-a-router.`}function L1(t){let a=A.useContext(ps);return He(a,ip(t)),a}function z1(t){let a=A.useContext(To);return He(a,ip(t)),a}function B1(t){let a=A.useContext(pn);return He(a,ip(t)),a}function sp(t){let a=B1(t),s=a.matches[a.matches.length-1];return He(s.route.id,`${t} can only be used on routes that contain a unique "id"`),s.route.id}function F1(){return sp("useRouteId")}function P1(){let t=A.useContext(ap),a=z1("useRouteError"),s=sp("useRouteError");return t!==void 0?t:a.errors?.[s]}function q1(){let{router:t}=L1("useNavigate"),a=sp("useNavigate"),s=A.useRef(!1);return db(()=>{s.current=!0}),A.useCallback(async(c,u={})=>{nn(s.current,cb),s.current&&(typeof c=="number"?t.navigate(c):await t.navigate(c,{fromRouteId:a,...u}))},[t,a])}var Ag={};function pb(t,a,s){!a&&!Ag[t]&&(Ag[t]=!0,nn(!1,s))}A.memo(U1);function U1({routes:t,future:a,state:s,unstable_onError:o}){return ub(t,void 0,s,o,a)}function G1({basename:t,children:a,initialEntries:s,initialIndex:o}){let c=A.useRef();c.current==null&&(c.current=J0({initialEntries:s,initialIndex:o,v5Compat:!0}));let u=c.current,[p,f]=A.useState({action:u.action,location:u.location}),g=A.useCallback(m=>{A.startTransition(()=>f(m))},[f]);return A.useLayoutEffect(()=>u.listen(g),[u,g]),A.createElement(hb,{basename:t,children:a,location:p.location,navigationType:p.action,navigator:u})}function Su({to:t,replace:a,state:s,relative:o}){He(hs(),"<Navigate> may be used only in the context of a <Router> component.");let{static:c}=A.useContext(un);nn(!c,"<Navigate> must not be used on the initial render in a <StaticRouter>. This is a no-op, but you should modify your code so the <Navigate> is only ever rendered in response to some user interaction or state change.");let{matches:u}=A.useContext(pn),{pathname:p}=At(),f=Do(),g=np(t,tp(u),p,o==="path"),m=JSON.stringify(g);return A.useEffect(()=>{f(JSON.parse(m),{replace:a,state:s,relative:o})},[f,m,o,a,s]),null}function Xi(t){He(!1,"A <Route> is only ever to be used as the child of <Routes> element, never rendered directly. Please wrap your <Route> in a <Routes>.")}function hb({basename:t="/",children:a=null,location:s,navigationType:o="POP",navigator:c,static:u=!1}){He(!hs(),"You cannot render a <Router> inside another <Router>. You should never have more than one in your app.");let p=t.replace(/^\/*/,"/"),f=A.useMemo(()=>({basename:p,navigator:c,static:u,future:{}}),[p,c,u]);typeof s=="string"&&(s=ui(s));let{pathname:g="/",search:m="",hash:x="",state:_=null,key:w="default"}=s,v=A.useMemo(()=>{let R=Wn(g,p);return R==null?null:{location:{pathname:R,search:m,hash:x,state:_,key:w},navigationType:o}},[p,g,m,x,_,w,o]);return nn(v!=null,`<Router basename="${p}"> is not able to match the URL "${g}${m}${x}" because it does not start with the basename, so the <Router> won't render anything.`),v==null?null:A.createElement(un.Provider,{value:f},A.createElement(Lr.Provider,{children:a,value:v}))}function H1({children:t,location:a}){return k1(ju(t),a)}function ju(t,a=[]){let s=[];return A.Children.forEach(t,(o,c)=>{if(!A.isValidElement(o))return;let u=[...a,c];if(o.type===A.Fragment){s.push.apply(s,ju(o.props.children,u));return}He(o.type===Xi,`[${typeof o.type=="string"?o.type:o.type.name}] is not a <Route> component. All component children of <Routes> must be a <Route> or <React.Fragment>`),He(!o.props.index||!o.props.children,"An index route cannot have child routes.");let p={id:o.props.id||u.join("-"),caseSensitive:o.props.caseSensitive,element:o.props.element,Component:o.props.Component,index:o.props.index,path:o.props.path,loader:o.props.loader,action:o.props.action,hydrateFallbackElement:o.props.hydrateFallbackElement,HydrateFallback:o.props.HydrateFallback,errorElement:o.props.errorElement,ErrorBoundary:o.props.ErrorBoundary,hasErrorBoundary:o.props.hasErrorBoundary===!0||o.props.ErrorBoundary!=null||o.props.errorElement!=null,shouldRevalidate:o.props.shouldRevalidate,handle:o.props.handle,lazy:o.props.lazy};o.props.children&&(p.children=ju(o.props.children,u)),s.push(p)}),s}var no="get",ao="application/x-www-form-urlencoded";function Oo(t){return t!=null&&typeof t.tagName=="string"}function $1(t){return Oo(t)&&t.tagName.toLowerCase()==="button"}function I1(t){return Oo(t)&&t.tagName.toLowerCase()==="form"}function V1(t){return Oo(t)&&t.tagName.toLowerCase()==="input"}function Y1(t){return!!(t.metaKey||t.altKey||t.ctrlKey||t.shiftKey)}function Z1(t,a){return t.button===0&&(!a||a==="_self")&&!Y1(t)}var Jl=null;function K1(){if(Jl===null)try{new FormData(document.createElement("form"),0),Jl=!1}catch{Jl=!0}return Jl}var Q1=new Set(["application/x-www-form-urlencoded","multipart/form-data","text/plain"]);function tu(t){return t!=null&&!Q1.has(t)?(nn(!1,`"${t}" is not a valid \`encType\` for \`<Form>\`/\`<fetcher.Form>\` and will default to "${ao}"`),null):t}function X1(t,a){let s,o,c,u,p;if(I1(t)){let f=t.getAttribute("action");o=f?Wn(f,a):null,s=t.getAttribute("method")||no,c=tu(t.getAttribute("enctype"))||ao,u=new FormData(t)}else if($1(t)||V1(t)&&(t.type==="submit"||t.type==="image")){let f=t.form;if(f==null)throw new Error('Cannot submit a <button> or <input type="submit"> without a <form>');let g=t.getAttribute("formaction")||f.getAttribute("action");if(o=g?Wn(g,a):null,s=t.getAttribute("formmethod")||f.getAttribute("method")||no,c=tu(t.getAttribute("formenctype"))||tu(f.getAttribute("enctype"))||ao,u=new FormData(f,t),!K1()){let{name:m,type:x,value:_}=t;if(x==="image"){let w=m?`${m}.`:"";u.append(`${w}x`,"0"),u.append(`${w}y`,"0")}else m&&u.append(m,_)}}else{if(Oo(t))throw new Error('Cannot submit element that is not <form>, <button>, or <input type="submit|image">');s=no,o=null,c=ao,p=t}return u&&c==="text/plain"&&(p=u,u=void 0),{action:o,method:s.toLowerCase(),encType:c,formData:u,body:p}}Object.getOwnPropertyNames(Object.prototype).sort().join("\0");function rp(t,a){if(t===!1||t===null||typeof t>"u")throw new Error(a)}function W1(t,a,s){let o=typeof t=="string"?new URL(t,typeof window>"u"?"server://singlefetch/":window.location.origin):t;return o.pathname==="/"?o.pathname=`_root.${s}`:a&&Wn(o.pathname,a)==="/"?o.pathname=`${a.replace(/\/$/,"")}/_root.${s}`:o.pathname=`${o.pathname.replace(/\/$/,"")}.${s}`,o}async function J1(t,a){if(t.id in a)return a[t.id];try{let s=await import(t.module);return a[t.id]=s,s}catch(s){return console.error(`Error loading route module \`${t.module}\`, reloading page...`),console.error(s),window.__reactRouterContext&&window.__reactRouterContext.isSpaMode,window.location.reload(),new Promise(()=>{})}}function ew(t){return t==null?!1:t.href==null?t.rel==="preload"&&typeof t.imageSrcSet=="string"&&typeof t.imageSizes=="string":typeof t.rel=="string"&&typeof t.href=="string"}async function tw(t,a,s){let o=await Promise.all(t.map(async c=>{let u=a.routes[c.route.id];if(u){let p=await J1(u,s);return p.links?p.links():[]}return[]}));return sw(o.flat(1).filter(ew).filter(c=>c.rel==="stylesheet"||c.rel==="preload").map(c=>c.rel==="stylesheet"?{...c,rel:"prefetch",as:"style"}:{...c,rel:"prefetch"}))}function Ng(t,a,s,o,c,u){let p=(g,m)=>s[m]?g.route.id!==s[m].route.id:!0,f=(g,m)=>s[m].pathname!==g.pathname||s[m].route.path?.endsWith("*")&&s[m].params["*"]!==g.params["*"];return u==="assets"?a.filter((g,m)=>p(g,m)||f(g,m)):u==="data"?a.filter((g,m)=>{let x=o.routes[g.route.id];if(!x||!x.hasLoader)return!1;if(p(g,m)||f(g,m))return!0;if(g.route.shouldRevalidate){let _=g.route.shouldRevalidate({currentUrl:new URL(c.pathname+c.search+c.hash,window.origin),currentParams:s[0]?.params||{},nextUrl:new URL(t,window.origin),nextParams:g.params,defaultShouldRevalidate:!0});if(typeof _=="boolean")return _}return!0}):[]}function nw(t,a,{includeHydrateFallback:s}={}){return aw(t.map(o=>{let c=a.routes[o.route.id];if(!c)return[];let u=[c.module];return c.clientActionModule&&(u=u.concat(c.clientActionModule)),c.clientLoaderModule&&(u=u.concat(c.clientLoaderModule)),s&&c.hydrateFallbackModule&&(u=u.concat(c.hydrateFallbackModule)),c.imports&&(u=u.concat(c.imports)),u}).flat(1))}function aw(t){return[...new Set(t)]}function iw(t){let a={},s=Object.keys(t).sort();for(let o of s)a[o]=t[o];return a}function sw(t,a){let s=new Set;return new Set(a),t.reduce((o,c)=>{let u=JSON.stringify(iw(c));return s.has(u)||(s.add(u),o.push({key:u,link:c})),o},[])}function fb(){let t=A.useContext(ps);return rp(t,"You must render this element inside a <DataRouterContext.Provider> element"),t}function rw(){let t=A.useContext(To);return rp(t,"You must render this element inside a <DataRouterStateContext.Provider> element"),t}var lp=A.createContext(void 0);lp.displayName="FrameworkContext";function mb(){let t=A.useContext(lp);return rp(t,"You must render this element inside a <HydratedRouter> element"),t}function lw(t,a){let s=A.useContext(lp),[o,c]=A.useState(!1),[u,p]=A.useState(!1),{onFocus:f,onBlur:g,onMouseEnter:m,onMouseLeave:x,onTouchStart:_}=a,w=A.useRef(null);A.useEffect(()=>{if(t==="render"&&p(!0),t==="viewport"){let T=C=>{C.forEach(z=>{p(z.isIntersecting)})},U=new IntersectionObserver(T,{threshold:.5});return w.current&&U.observe(w.current),()=>{U.disconnect()}}},[t]),A.useEffect(()=>{if(o){let T=setTimeout(()=>{p(!0)},100);return()=>{clearTimeout(T)}}},[o]);let v=()=>{c(!0)},R=()=>{c(!1),p(!1)};return s?t!=="intent"?[u,w,{}]:[u,w,{onFocus:pr(f,v),onBlur:pr(g,R),onMouseEnter:pr(m,v),onMouseLeave:pr(x,R),onTouchStart:pr(_,v)}]:[!1,w,{}]}function pr(t,a){return s=>{t&&t(s),s.defaultPrevented||a(s)}}function ow({page:t,...a}){let{router:s}=fb(),o=A.useMemo(()=>ib(s.routes,t,s.basename),[s.routes,t,s.basename]);return o?A.createElement(dw,{page:t,matches:o,...a}):null}function cw(t){let{manifest:a,routeModules:s}=mb(),[o,c]=A.useState([]);return A.useEffect(()=>{let u=!1;return tw(t,a,s).then(p=>{u||c(p)}),()=>{u=!0}},[t,a,s]),o}function dw({page:t,matches:a,...s}){let o=At(),{manifest:c,routeModules:u}=mb(),{basename:p}=fb(),{loaderData:f,matches:g}=rw(),m=A.useMemo(()=>Ng(t,a,g,c,o,"data"),[t,a,g,c,o]),x=A.useMemo(()=>Ng(t,a,g,c,o,"assets"),[t,a,g,c,o]),_=A.useMemo(()=>{if(t===o.pathname+o.search+o.hash)return[];let R=new Set,T=!1;if(a.forEach(C=>{let z=c.routes[C.route.id];!z||!z.hasLoader||(!m.some(Y=>Y.route.id===C.route.id)&&C.route.id in f&&u[C.route.id]?.shouldRevalidate||z.hasClientLoader?T=!0:R.add(C.route.id))}),R.size===0)return[];let U=W1(t,p,"data");return T&&R.size>0&&U.searchParams.set("_routes",a.filter(C=>R.has(C.route.id)).map(C=>C.route.id).join(",")),[U.pathname+U.search]},[p,f,o,c,m,a,t,u]),w=A.useMemo(()=>nw(x,c),[x,c]),v=cw(x);return A.createElement(A.Fragment,null,_.map(R=>A.createElement("link",{key:R,rel:"prefetch",as:"fetch",href:R,...s})),w.map(R=>A.createElement("link",{key:R,rel:"modulepreload",href:R,...s})),v.map(({key:R,link:T})=>A.createElement("link",{key:R,nonce:s.nonce,...T})))}function uw(...t){return a=>{t.forEach(s=>{typeof s=="function"?s(a):s!=null&&(s.current=a)})}}var gb=typeof window<"u"&&typeof window.document<"u"&&typeof window.document.createElement<"u";try{gb&&(window.__reactRouterVersion="7.8.2")}catch{}function pw({basename:t,children:a,window:s}){let o=A.useRef();o.current==null&&(o.current=e1({window:s,v5Compat:!0}));let c=o.current,[u,p]=A.useState({action:c.action,location:c.location}),f=A.useCallback(g=>{A.startTransition(()=>p(g))},[p]);return A.useLayoutEffect(()=>c.listen(f),[c,f]),A.createElement(hb,{basename:t,children:a,location:u.location,navigationType:u.action,navigator:c})}var xb=/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i,tn=A.forwardRef(function({onClick:a,discover:s="render",prefetch:o="none",relative:c,reloadDocument:u,replace:p,state:f,target:g,to:m,preventScrollReset:x,viewTransition:_,...w},v){let{basename:R}=A.useContext(un),T=typeof m=="string"&&xb.test(m),U,C=!1;if(typeof m=="string"&&T&&(U=m,gb))try{let j=new URL(window.location.href),k=m.startsWith("//")?new URL(j.protocol+m):new URL(m),H=Wn(k.pathname,R);k.origin===j.origin&&H!=null?m=H+k.search+k.hash:C=!0}catch{nn(!1,`<Link to="${m}"> contains an invalid URL which will probably break when clicked - please update to a valid URL path.`)}let z=A1(m,{relative:c}),[Y,D,F]=lw(o,w),Z=gw(m,{replace:p,state:f,target:g,preventScrollReset:x,relative:c,viewTransition:_});function B(j){a&&a(j),j.defaultPrevented||Z(j)}let O=A.createElement("a",{...w,...F,href:U||z,onClick:C||u?a:B,ref:uw(v,D),target:g,"data-discover":!T&&s==="render"?"true":void 0});return Y&&!T?A.createElement(A.Fragment,null,O,A.createElement(ow,{page:z})):O});tn.displayName="Link";var hw=A.forwardRef(function({"aria-current":a="page",caseSensitive:s=!1,className:o="",end:c=!1,style:u,to:p,viewTransition:f,children:g,...m},x){let _=zr(p,{relative:m.relative}),w=At(),v=A.useContext(To),{navigator:R,basename:T}=A.useContext(un),U=v!=null&&vw(_)&&f===!0,C=R.encodeLocation?R.encodeLocation(_).pathname:_.pathname,z=w.pathname,Y=v&&v.navigation&&v.navigation.location?v.navigation.location.pathname:null;s||(z=z.toLowerCase(),Y=Y?Y.toLowerCase():null,C=C.toLowerCase()),Y&&T&&(Y=Wn(Y,T)||Y);const D=C!=="/"&&C.endsWith("/")?C.length-1:C.length;let F=z===C||!c&&z.startsWith(C)&&z.charAt(D)==="/",Z=Y!=null&&(Y===C||!c&&Y.startsWith(C)&&Y.charAt(C.length)==="/"),B={isActive:F,isPending:Z,isTransitioning:U},O=F?a:void 0,j;typeof o=="function"?j=o(B):j=[o,F?"active":null,Z?"pending":null,U?"transitioning":null].filter(Boolean).join(" ");let k=typeof u=="function"?u(B):u;return A.createElement(tn,{...m,"aria-current":O,className:j,ref:x,style:k,to:p,viewTransition:f},typeof g=="function"?g(B):g)});hw.displayName="NavLink";var fw=A.forwardRef(({discover:t="render",fetcherKey:a,navigate:s,reloadDocument:o,replace:c,state:u,method:p=no,action:f,onSubmit:g,relative:m,preventScrollReset:x,viewTransition:_,...w},v)=>{let R=yw(),T=_w(f,{relative:m}),U=p.toLowerCase()==="get"?"get":"post",C=typeof f=="string"&&xb.test(f),z=Y=>{if(g&&g(Y),Y.defaultPrevented)return;Y.preventDefault();let D=Y.nativeEvent.submitter,F=D?.getAttribute("formmethod")||p;R(D||Y.currentTarget,{fetcherKey:a,method:F,navigate:s,replace:c,state:u,relative:m,preventScrollReset:x,viewTransition:_})};return A.createElement("form",{ref:v,method:U,action:T,onSubmit:o?g:z,...w,"data-discover":!C&&t==="render"?"true":void 0})});fw.displayName="Form";function mw(t){return`${t} must be used within a data router.  See https://reactrouter.com/en/main/routers/picking-a-router.`}function bb(t){let a=A.useContext(ps);return He(a,mw(t)),a}function gw(t,{target:a,replace:s,state:o,preventScrollReset:c,relative:u,viewTransition:p}={}){let f=Do(),g=At(),m=zr(t,{relative:u});return A.useCallback(x=>{if(Z1(x,a)){x.preventDefault();let _=s!==void 0?s:ls(g)===ls(m);f(t,{replace:_,state:o,preventScrollReset:c,relative:u,viewTransition:p})}},[g,f,m,s,o,a,t,c,u,p])}var xw=0,bw=()=>`__${String(++xw)}__`;function yw(){let{router:t}=bb("useSubmit"),{basename:a}=A.useContext(un),s=F1();return A.useCallback(async(o,c={})=>{let{action:u,method:p,encType:f,formData:g,body:m}=X1(o,a);if(c.navigate===!1){let x=c.fetcherKey||bw();await t.fetch(x,s,c.action||u,{preventScrollReset:c.preventScrollReset,formData:g,body:m,formMethod:c.method||p,formEncType:c.encType||f,flushSync:c.flushSync})}else await t.navigate(c.action||u,{preventScrollReset:c.preventScrollReset,formData:g,body:m,formMethod:c.method||p,formEncType:c.encType||f,replace:c.replace,state:c.state,fromRouteId:s,flushSync:c.flushSync,viewTransition:c.viewTransition})},[t,a,s])}function _w(t,{relative:a}={}){let{basename:s}=A.useContext(un),o=A.useContext(pn);He(o,"useFormAction must be used inside a RouteContext");let[c]=o.matches.slice(-1),u={...zr(t||".",{relative:a})},p=At();if(t==null){u.search=p.search;let f=new URLSearchParams(u.search),g=f.getAll("index");if(g.some(x=>x==="")){f.delete("index"),g.filter(_=>_).forEach(_=>f.append("index",_));let x=f.toString();u.search=x?`?${x}`:""}}return(!t||t===".")&&c.route.index&&(u.search=u.search?u.search.replace(/^\?/,"?index&"):"?index"),s!=="/"&&(u.pathname=u.pathname==="/"?s:Zn([s,u.pathname])),ls(u)}function vw(t,{relative:a}={}){let s=A.useContext(ob);He(s!=null,"`useViewTransitionState` must be used within `react-router-dom`'s `RouterProvider`.  Did you accidentally import `RouterProvider` from `react-router`?");let{basename:o}=bb("useViewTransitionState"),c=zr(t,{relative:a});if(!s.isTransitioning)return!1;let u=Wn(s.currentLocation.pathname,o)||s.currentLocation.pathname,p=Wn(s.nextLocation.pathname,o)||s.nextLocation.pathname;return co(c.pathname,p)!=null||co(c.pathname,u)!=null}var ww=ab(),Te;(function(t){t.assertEqual=c=>{};function a(c){}t.assertIs=a;function s(c){throw new Error}t.assertNever=s,t.arrayToEnum=c=>{const u={};for(const p of c)u[p]=p;return u},t.getValidEnumValues=c=>{const u=t.objectKeys(c).filter(f=>typeof c[c[f]]!="number"),p={};for(const f of u)p[f]=c[f];return t.objectValues(p)},t.objectValues=c=>t.objectKeys(c).map(function(u){return c[u]}),t.objectKeys=typeof Object.keys=="function"?c=>Object.keys(c):c=>{const u=[];for(const p in c)Object.prototype.hasOwnProperty.call(c,p)&&u.push(p);return u},t.find=(c,u)=>{for(const p of c)if(u(p))return p},t.isInteger=typeof Number.isInteger=="function"?c=>Number.isInteger(c):c=>typeof c=="number"&&Number.isFinite(c)&&Math.floor(c)===c;function o(c,u=" | "){return c.map(p=>typeof p=="string"?`'${p}'`:p).join(u)}t.joinValues=o,t.jsonStringifyReplacer=(c,u)=>typeof u=="bigint"?u.toString():u})(Te||(Te={}));var kg;(function(t){t.mergeShapes=(a,s)=>({...a,...s})})(kg||(kg={}));const ae=Te.arrayToEnum(["string","nan","number","integer","float","boolean","date","bigint","symbol","function","undefined","null","array","object","unknown","promise","void","never","map","set"]),Na=t=>{switch(typeof t){case"undefined":return ae.undefined;case"string":return ae.string;case"number":return Number.isNaN(t)?ae.nan:ae.number;case"boolean":return ae.boolean;case"function":return ae.function;case"bigint":return ae.bigint;case"symbol":return ae.symbol;case"object":return Array.isArray(t)?ae.array:t===null?ae.null:t.then&&typeof t.then=="function"&&t.catch&&typeof t.catch=="function"?ae.promise:typeof Map<"u"&&t instanceof Map?ae.map:typeof Set<"u"&&t instanceof Set?ae.set:typeof Date<"u"&&t instanceof Date?ae.date:ae.object;default:return ae.unknown}},J=Te.arrayToEnum(["invalid_type","invalid_literal","custom","invalid_union","invalid_union_discriminator","invalid_enum_value","unrecognized_keys","invalid_arguments","invalid_return_type","invalid_date","invalid_string","too_small","too_big","invalid_intersection_types","not_multiple_of","not_finite"]);class Jn extends Error{get errors(){return this.issues}constructor(a){super(),this.issues=[],this.addIssue=o=>{this.issues=[...this.issues,o]},this.addIssues=(o=[])=>{this.issues=[...this.issues,...o]};const s=new.target.prototype;Object.setPrototypeOf?Object.setPrototypeOf(this,s):this.__proto__=s,this.name="ZodError",this.issues=a}format(a){const s=a||function(u){return u.message},o={_errors:[]},c=u=>{for(const p of u.issues)if(p.code==="invalid_union")p.unionErrors.map(c);else if(p.code==="invalid_return_type")c(p.returnTypeError);else if(p.code==="invalid_arguments")c(p.argumentsError);else if(p.path.length===0)o._errors.push(s(p));else{let f=o,g=0;for(;g<p.path.length;){const m=p.path[g];g===p.path.length-1?(f[m]=f[m]||{_errors:[]},f[m]._errors.push(s(p))):f[m]=f[m]||{_errors:[]},f=f[m],g++}}};return c(this),o}static assert(a){if(!(a instanceof Jn))throw new Error(`Not a ZodError: ${a}`)}toString(){return this.message}get message(){return JSON.stringify(this.issues,Te.jsonStringifyReplacer,2)}get isEmpty(){return this.issues.length===0}flatten(a=s=>s.message){const s={},o=[];for(const c of this.issues)if(c.path.length>0){const u=c.path[0];s[u]=s[u]||[],s[u].push(a(c))}else o.push(a(c));return{formErrors:o,fieldErrors:s}}get formErrors(){return this.flatten()}}Jn.create=t=>new Jn(t);const Au=(t,a)=>{let s;switch(t.code){case J.invalid_type:t.received===ae.undefined?s="Required":s=`Expected ${t.expected}, received ${t.received}`;break;case J.invalid_literal:s=`Invalid literal value, expected ${JSON.stringify(t.expected,Te.jsonStringifyReplacer)}`;break;case J.unrecognized_keys:s=`Unrecognized key(s) in object: ${Te.joinValues(t.keys,", ")}`;break;case J.invalid_union:s="Invalid input";break;case J.invalid_union_discriminator:s=`Invalid discriminator value. Expected ${Te.joinValues(t.options)}`;break;case J.invalid_enum_value:s=`Invalid enum value. Expected ${Te.joinValues(t.options)}, received '${t.received}'`;break;case J.invalid_arguments:s="Invalid function arguments";break;case J.invalid_return_type:s="Invalid function return type";break;case J.invalid_date:s="Invalid date";break;case J.invalid_string:typeof t.validation=="object"?"includes"in t.validation?(s=`Invalid input: must include "${t.validation.includes}"`,typeof t.validation.position=="number"&&(s=`${s} at one or more positions greater than or equal to ${t.validation.position}`)):"startsWith"in t.validation?s=`Invalid input: must start with "${t.validation.startsWith}"`:"endsWith"in t.validation?s=`Invalid input: must end with "${t.validation.endsWith}"`:Te.assertNever(t.validation):t.validation!=="regex"?s=`Invalid ${t.validation}`:s="Invalid";break;case J.too_small:t.type==="array"?s=`Array must contain ${t.exact?"exactly":t.inclusive?"at least":"more than"} ${t.minimum} element(s)`:t.type==="string"?s=`String must contain ${t.exact?"exactly":t.inclusive?"at least":"over"} ${t.minimum} character(s)`:t.type==="number"?s=`Number must be ${t.exact?"exactly equal to ":t.inclusive?"greater than or equal to ":"greater than "}${t.minimum}`:t.type==="bigint"?s=`Number must be ${t.exact?"exactly equal to ":t.inclusive?"greater than or equal to ":"greater than "}${t.minimum}`:t.type==="date"?s=`Date must be ${t.exact?"exactly equal to ":t.inclusive?"greater than or equal to ":"greater than "}${new Date(Number(t.minimum))}`:s="Invalid input";break;case J.too_big:t.type==="array"?s=`Array must contain ${t.exact?"exactly":t.inclusive?"at most":"less than"} ${t.maximum} element(s)`:t.type==="string"?s=`String must contain ${t.exact?"exactly":t.inclusive?"at most":"under"} ${t.maximum} character(s)`:t.type==="number"?s=`Number must be ${t.exact?"exactly":t.inclusive?"less than or equal to":"less than"} ${t.maximum}`:t.type==="bigint"?s=`BigInt must be ${t.exact?"exactly":t.inclusive?"less than or equal to":"less than"} ${t.maximum}`:t.type==="date"?s=`Date must be ${t.exact?"exactly":t.inclusive?"smaller than or equal to":"smaller than"} ${new Date(Number(t.maximum))}`:s="Invalid input";break;case J.custom:s="Invalid input";break;case J.invalid_intersection_types:s="Intersection results could not be merged";break;case J.not_multiple_of:s=`Number must be a multiple of ${t.multipleOf}`;break;case J.not_finite:s="Number must be finite";break;default:s=a.defaultError,Te.assertNever(t)}return{message:s}};let Cw=Au;function Ew(){return Cw}const Sw=t=>{const{data:a,path:s,errorMaps:o,issueData:c}=t,u=[...s,...c.path||[]],p={...c,path:u};if(c.message!==void 0)return{...c,path:u,message:c.message};let f="";const g=o.filter(m=>!!m).slice().reverse();for(const m of g)f=m(p,{data:a,defaultError:f}).message;return{...c,path:u,message:f}};function te(t,a){const s=Ew(),o=Sw({issueData:a,data:t.data,path:t.path,errorMaps:[t.common.contextualErrorMap,t.schemaErrorMap,s,s===Au?void 0:Au].filter(c=>!!c)});t.common.issues.push(o)}class jt{constructor(){this.value="valid"}dirty(){this.value==="valid"&&(this.value="dirty")}abort(){this.value!=="aborted"&&(this.value="aborted")}static mergeArray(a,s){const o=[];for(const c of s){if(c.status==="aborted")return fe;c.status==="dirty"&&a.dirty(),o.push(c.value)}return{status:a.value,value:o}}static async mergeObjectAsync(a,s){const o=[];for(const c of s){const u=await c.key,p=await c.value;o.push({key:u,value:p})}return jt.mergeObjectSync(a,o)}static mergeObjectSync(a,s){const o={};for(const c of s){const{key:u,value:p}=c;if(u.status==="aborted"||p.status==="aborted")return fe;u.status==="dirty"&&a.dirty(),p.status==="dirty"&&a.dirty(),u.value!=="__proto__"&&(typeof p.value<"u"||c.alwaysSet)&&(o[u.value]=p.value)}return{status:a.value,value:o}}}const fe=Object.freeze({status:"aborted"}),yr=t=>({status:"dirty",value:t}),an=t=>({status:"valid",value:t}),Rg=t=>t.status==="aborted",Tg=t=>t.status==="dirty",os=t=>t.status==="valid",uo=t=>typeof Promise<"u"&&t instanceof Promise;var le;(function(t){t.errToObj=a=>typeof a=="string"?{message:a}:a||{},t.toString=a=>typeof a=="string"?a:a?.message})(le||(le={}));class wn{constructor(a,s,o,c){this._cachedPath=[],this.parent=a,this.data=s,this._path=o,this._key=c}get path(){return this._cachedPath.length||(Array.isArray(this._key)?this._cachedPath.push(...this._path,...this._key):this._cachedPath.push(...this._path,this._key)),this._cachedPath}}const Dg=(t,a)=>{if(os(a))return{success:!0,data:a.value};if(!t.common.issues.length)throw new Error("Validation failed but no issues detected.");return{success:!1,get error(){if(this._error)return this._error;const s=new Jn(t.common.issues);return this._error=s,this._error}}};function _e(t){if(!t)return{};const{errorMap:a,invalid_type_error:s,required_error:o,description:c}=t;if(a&&(s||o))throw new Error(`Can't use "invalid_type_error" or "required_error" in conjunction with custom error map.`);return a?{errorMap:a,description:c}:{errorMap:(p,f)=>{const{message:g}=t;return p.code==="invalid_enum_value"?{message:g??f.defaultError}:typeof f.data>"u"?{message:g??o??f.defaultError}:p.code!=="invalid_type"?{message:f.defaultError}:{message:g??s??f.defaultError}},description:c}}class Se{get description(){return this._def.description}_getType(a){return Na(a.data)}_getOrReturnCtx(a,s){return s||{common:a.parent.common,data:a.data,parsedType:Na(a.data),schemaErrorMap:this._def.errorMap,path:a.path,parent:a.parent}}_processInputParams(a){return{status:new jt,ctx:{common:a.parent.common,data:a.data,parsedType:Na(a.data),schemaErrorMap:this._def.errorMap,path:a.path,parent:a.parent}}}_parseSync(a){const s=this._parse(a);if(uo(s))throw new Error("Synchronous parse encountered promise.");return s}_parseAsync(a){const s=this._parse(a);return Promise.resolve(s)}parse(a,s){const o=this.safeParse(a,s);if(o.success)return o.data;throw o.error}safeParse(a,s){const o={common:{issues:[],async:s?.async??!1,contextualErrorMap:s?.errorMap},path:s?.path||[],schemaErrorMap:this._def.errorMap,parent:null,data:a,parsedType:Na(a)},c=this._parseSync({data:a,path:o.path,parent:o});return Dg(o,c)}"~validate"(a){const s={common:{issues:[],async:!!this["~standard"].async},path:[],schemaErrorMap:this._def.errorMap,parent:null,data:a,parsedType:Na(a)};if(!this["~standard"].async)try{const o=this._parseSync({data:a,path:[],parent:s});return os(o)?{value:o.value}:{issues:s.common.issues}}catch(o){o?.message?.toLowerCase()?.includes("encountered")&&(this["~standard"].async=!0),s.common={issues:[],async:!0}}return this._parseAsync({data:a,path:[],parent:s}).then(o=>os(o)?{value:o.value}:{issues:s.common.issues})}async parseAsync(a,s){const o=await this.safeParseAsync(a,s);if(o.success)return o.data;throw o.error}async safeParseAsync(a,s){const o={common:{issues:[],contextualErrorMap:s?.errorMap,async:!0},path:s?.path||[],schemaErrorMap:this._def.errorMap,parent:null,data:a,parsedType:Na(a)},c=this._parse({data:a,path:o.path,parent:o}),u=await(uo(c)?c:Promise.resolve(c));return Dg(o,u)}refine(a,s){const o=c=>typeof s=="string"||typeof s>"u"?{message:s}:typeof s=="function"?s(c):s;return this._refinement((c,u)=>{const p=a(c),f=()=>u.addIssue({code:J.custom,...o(c)});return typeof Promise<"u"&&p instanceof Promise?p.then(g=>g?!0:(f(),!1)):p?!0:(f(),!1)})}refinement(a,s){return this._refinement((o,c)=>a(o)?!0:(c.addIssue(typeof s=="function"?s(o,c):s),!1))}_refinement(a){return new ci({schema:this,typeName:me.ZodEffects,effect:{type:"refinement",refinement:a}})}superRefine(a){return this._refinement(a)}constructor(a){this.spa=this.safeParseAsync,this._def=a,this.parse=this.parse.bind(this),this.safeParse=this.safeParse.bind(this),this.parseAsync=this.parseAsync.bind(this),this.safeParseAsync=this.safeParseAsync.bind(this),this.spa=this.spa.bind(this),this.refine=this.refine.bind(this),this.refinement=this.refinement.bind(this),this.superRefine=this.superRefine.bind(this),this.optional=this.optional.bind(this),this.nullable=this.nullable.bind(this),this.nullish=this.nullish.bind(this),this.array=this.array.bind(this),this.promise=this.promise.bind(this),this.or=this.or.bind(this),this.and=this.and.bind(this),this.transform=this.transform.bind(this),this.brand=this.brand.bind(this),this.default=this.default.bind(this),this.catch=this.catch.bind(this),this.describe=this.describe.bind(this),this.pipe=this.pipe.bind(this),this.readonly=this.readonly.bind(this),this.isNullable=this.isNullable.bind(this),this.isOptional=this.isOptional.bind(this),this["~standard"]={version:1,vendor:"zod",validate:s=>this["~validate"](s)}}optional(){return Kn.create(this,this._def)}nullable(){return di.create(this,this._def)}nullish(){return this.nullable().optional()}array(){return _n.create(this)}promise(){return xo.create(this,this._def)}or(a){return ho.create([this,a],this._def)}and(a){return fo.create(this,a,this._def)}transform(a){return new ci({..._e(this._def),schema:this,typeName:me.ZodEffects,effect:{type:"transform",transform:a}})}default(a){const s=typeof a=="function"?a:()=>a;return new bo({..._e(this._def),innerType:this,defaultValue:s,typeName:me.ZodDefault})}brand(){return new wb({typeName:me.ZodBranded,type:this,..._e(this._def)})}catch(a){const s=typeof a=="function"?a:()=>a;return new yo({..._e(this._def),innerType:this,catchValue:s,typeName:me.ZodCatch})}describe(a){const s=this.constructor;return new s({...this._def,description:a})}pipe(a){return cp.create(this,a)}readonly(){return _o.create(this)}isOptional(){return this.safeParse(void 0).success}isNullable(){return this.safeParse(null).success}}const jw=/^c[^\s-]{8,}$/i,Aw=/^[0-9a-z]+$/,Nw=/^[0-9A-HJKMNP-TV-Z]{26}$/i,kw=/^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i,Rw=/^[a-z0-9_-]{21}$/i,Tw=/^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/,Dw=/^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/,Mw=/^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i,Ow="^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$";let nu;const Lw=/^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/,zw=/^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/(3[0-2]|[12]?[0-9])$/,Bw=/^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/,Fw=/^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/,Pw=/^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$/,qw=/^([0-9a-zA-Z-_]{4})*(([0-9a-zA-Z-_]{2}(==)?)|([0-9a-zA-Z-_]{3}(=)?))?$/,yb="((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))",Uw=new RegExp(`^${yb}$`);function _b(t){let a="[0-5]\\d";t.precision?a=`${a}\\.\\d{${t.precision}}`:t.precision==null&&(a=`${a}(\\.\\d+)?`);const s=t.precision?"+":"?";return`([01]\\d|2[0-3]):[0-5]\\d(:${a})${s}`}function Gw(t){return new RegExp(`^${_b(t)}$`)}function Hw(t){let a=`${yb}T${_b(t)}`;const s=[];return s.push(t.local?"Z?":"Z"),t.offset&&s.push("([+-]\\d{2}:?\\d{2})"),a=`${a}(${s.join("|")})`,new RegExp(`^${a}$`)}function $w(t,a){return!!((a==="v4"||!a)&&Lw.test(t)||(a==="v6"||!a)&&Bw.test(t))}function Iw(t,a){if(!Tw.test(t))return!1;try{const[s]=t.split(".");if(!s)return!1;const o=s.replace(/-/g,"+").replace(/_/g,"/").padEnd(s.length+(4-s.length%4)%4,"="),c=JSON.parse(atob(o));return!(typeof c!="object"||c===null||"typ"in c&&c?.typ!=="JWT"||!c.alg||a&&c.alg!==a)}catch{return!1}}function Vw(t,a){return!!((a==="v4"||!a)&&zw.test(t)||(a==="v6"||!a)&&Fw.test(t))}class Vn extends Se{_parse(a){if(this._def.coerce&&(a.data=String(a.data)),this._getType(a)!==ae.string){const u=this._getOrReturnCtx(a);return te(u,{code:J.invalid_type,expected:ae.string,received:u.parsedType}),fe}const o=new jt;let c;for(const u of this._def.checks)if(u.kind==="min")a.data.length<u.value&&(c=this._getOrReturnCtx(a,c),te(c,{code:J.too_small,minimum:u.value,type:"string",inclusive:!0,exact:!1,message:u.message}),o.dirty());else if(u.kind==="max")a.data.length>u.value&&(c=this._getOrReturnCtx(a,c),te(c,{code:J.too_big,maximum:u.value,type:"string",inclusive:!0,exact:!1,message:u.message}),o.dirty());else if(u.kind==="length"){const p=a.data.length>u.value,f=a.data.length<u.value;(p||f)&&(c=this._getOrReturnCtx(a,c),p?te(c,{code:J.too_big,maximum:u.value,type:"string",inclusive:!0,exact:!0,message:u.message}):f&&te(c,{code:J.too_small,minimum:u.value,type:"string",inclusive:!0,exact:!0,message:u.message}),o.dirty())}else if(u.kind==="email")Mw.test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"email",code:J.invalid_string,message:u.message}),o.dirty());else if(u.kind==="emoji")nu||(nu=new RegExp(Ow,"u")),nu.test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"emoji",code:J.invalid_string,message:u.message}),o.dirty());else if(u.kind==="uuid")kw.test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"uuid",code:J.invalid_string,message:u.message}),o.dirty());else if(u.kind==="nanoid")Rw.test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"nanoid",code:J.invalid_string,message:u.message}),o.dirty());else if(u.kind==="cuid")jw.test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"cuid",code:J.invalid_string,message:u.message}),o.dirty());else if(u.kind==="cuid2")Aw.test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"cuid2",code:J.invalid_string,message:u.message}),o.dirty());else if(u.kind==="ulid")Nw.test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"ulid",code:J.invalid_string,message:u.message}),o.dirty());else if(u.kind==="url")try{new URL(a.data)}catch{c=this._getOrReturnCtx(a,c),te(c,{validation:"url",code:J.invalid_string,message:u.message}),o.dirty()}else u.kind==="regex"?(u.regex.lastIndex=0,u.regex.test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"regex",code:J.invalid_string,message:u.message}),o.dirty())):u.kind==="trim"?a.data=a.data.trim():u.kind==="includes"?a.data.includes(u.value,u.position)||(c=this._getOrReturnCtx(a,c),te(c,{code:J.invalid_string,validation:{includes:u.value,position:u.position},message:u.message}),o.dirty()):u.kind==="toLowerCase"?a.data=a.data.toLowerCase():u.kind==="toUpperCase"?a.data=a.data.toUpperCase():u.kind==="startsWith"?a.data.startsWith(u.value)||(c=this._getOrReturnCtx(a,c),te(c,{code:J.invalid_string,validation:{startsWith:u.value},message:u.message}),o.dirty()):u.kind==="endsWith"?a.data.endsWith(u.value)||(c=this._getOrReturnCtx(a,c),te(c,{code:J.invalid_string,validation:{endsWith:u.value},message:u.message}),o.dirty()):u.kind==="datetime"?Hw(u).test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{code:J.invalid_string,validation:"datetime",message:u.message}),o.dirty()):u.kind==="date"?Uw.test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{code:J.invalid_string,validation:"date",message:u.message}),o.dirty()):u.kind==="time"?Gw(u).test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{code:J.invalid_string,validation:"time",message:u.message}),o.dirty()):u.kind==="duration"?Dw.test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"duration",code:J.invalid_string,message:u.message}),o.dirty()):u.kind==="ip"?$w(a.data,u.version)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"ip",code:J.invalid_string,message:u.message}),o.dirty()):u.kind==="jwt"?Iw(a.data,u.alg)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"jwt",code:J.invalid_string,message:u.message}),o.dirty()):u.kind==="cidr"?Vw(a.data,u.version)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"cidr",code:J.invalid_string,message:u.message}),o.dirty()):u.kind==="base64"?Pw.test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"base64",code:J.invalid_string,message:u.message}),o.dirty()):u.kind==="base64url"?qw.test(a.data)||(c=this._getOrReturnCtx(a,c),te(c,{validation:"base64url",code:J.invalid_string,message:u.message}),o.dirty()):Te.assertNever(u);return{status:o.value,value:a.data}}_regex(a,s,o){return this.refinement(c=>a.test(c),{validation:s,code:J.invalid_string,...le.errToObj(o)})}_addCheck(a){return new Vn({...this._def,checks:[...this._def.checks,a]})}email(a){return this._addCheck({kind:"email",...le.errToObj(a)})}url(a){return this._addCheck({kind:"url",...le.errToObj(a)})}emoji(a){return this._addCheck({kind:"emoji",...le.errToObj(a)})}uuid(a){return this._addCheck({kind:"uuid",...le.errToObj(a)})}nanoid(a){return this._addCheck({kind:"nanoid",...le.errToObj(a)})}cuid(a){return this._addCheck({kind:"cuid",...le.errToObj(a)})}cuid2(a){return this._addCheck({kind:"cuid2",...le.errToObj(a)})}ulid(a){return this._addCheck({kind:"ulid",...le.errToObj(a)})}base64(a){return this._addCheck({kind:"base64",...le.errToObj(a)})}base64url(a){return this._addCheck({kind:"base64url",...le.errToObj(a)})}jwt(a){return this._addCheck({kind:"jwt",...le.errToObj(a)})}ip(a){return this._addCheck({kind:"ip",...le.errToObj(a)})}cidr(a){return this._addCheck({kind:"cidr",...le.errToObj(a)})}datetime(a){return typeof a=="string"?this._addCheck({kind:"datetime",precision:null,offset:!1,local:!1,message:a}):this._addCheck({kind:"datetime",precision:typeof a?.precision>"u"?null:a?.precision,offset:a?.offset??!1,local:a?.local??!1,...le.errToObj(a?.message)})}date(a){return this._addCheck({kind:"date",message:a})}time(a){return typeof a=="string"?this._addCheck({kind:"time",precision:null,message:a}):this._addCheck({kind:"time",precision:typeof a?.precision>"u"?null:a?.precision,...le.errToObj(a?.message)})}duration(a){return this._addCheck({kind:"duration",...le.errToObj(a)})}regex(a,s){return this._addCheck({kind:"regex",regex:a,...le.errToObj(s)})}includes(a,s){return this._addCheck({kind:"includes",value:a,position:s?.position,...le.errToObj(s?.message)})}startsWith(a,s){return this._addCheck({kind:"startsWith",value:a,...le.errToObj(s)})}endsWith(a,s){return this._addCheck({kind:"endsWith",value:a,...le.errToObj(s)})}min(a,s){return this._addCheck({kind:"min",value:a,...le.errToObj(s)})}max(a,s){return this._addCheck({kind:"max",value:a,...le.errToObj(s)})}length(a,s){return this._addCheck({kind:"length",value:a,...le.errToObj(s)})}nonempty(a){return this.min(1,le.errToObj(a))}trim(){return new Vn({...this._def,checks:[...this._def.checks,{kind:"trim"}]})}toLowerCase(){return new Vn({...this._def,checks:[...this._def.checks,{kind:"toLowerCase"}]})}toUpperCase(){return new Vn({...this._def,checks:[...this._def.checks,{kind:"toUpperCase"}]})}get isDatetime(){return!!this._def.checks.find(a=>a.kind==="datetime")}get isDate(){return!!this._def.checks.find(a=>a.kind==="date")}get isTime(){return!!this._def.checks.find(a=>a.kind==="time")}get isDuration(){return!!this._def.checks.find(a=>a.kind==="duration")}get isEmail(){return!!this._def.checks.find(a=>a.kind==="email")}get isURL(){return!!this._def.checks.find(a=>a.kind==="url")}get isEmoji(){return!!this._def.checks.find(a=>a.kind==="emoji")}get isUUID(){return!!this._def.checks.find(a=>a.kind==="uuid")}get isNANOID(){return!!this._def.checks.find(a=>a.kind==="nanoid")}get isCUID(){return!!this._def.checks.find(a=>a.kind==="cuid")}get isCUID2(){return!!this._def.checks.find(a=>a.kind==="cuid2")}get isULID(){return!!this._def.checks.find(a=>a.kind==="ulid")}get isIP(){return!!this._def.checks.find(a=>a.kind==="ip")}get isCIDR(){return!!this._def.checks.find(a=>a.kind==="cidr")}get isBase64(){return!!this._def.checks.find(a=>a.kind==="base64")}get isBase64url(){return!!this._def.checks.find(a=>a.kind==="base64url")}get minLength(){let a=null;for(const s of this._def.checks)s.kind==="min"&&(a===null||s.value>a)&&(a=s.value);return a}get maxLength(){let a=null;for(const s of this._def.checks)s.kind==="max"&&(a===null||s.value<a)&&(a=s.value);return a}}Vn.create=t=>new Vn({checks:[],typeName:me.ZodString,coerce:t?.coerce??!1,..._e(t)});function Yw(t,a){const s=(t.toString().split(".")[1]||"").length,o=(a.toString().split(".")[1]||"").length,c=s>o?s:o,u=Number.parseInt(t.toFixed(c).replace(".","")),p=Number.parseInt(a.toFixed(c).replace(".",""));return u%p/10**c}class cs extends Se{constructor(){super(...arguments),this.min=this.gte,this.max=this.lte,this.step=this.multipleOf}_parse(a){if(this._def.coerce&&(a.data=Number(a.data)),this._getType(a)!==ae.number){const u=this._getOrReturnCtx(a);return te(u,{code:J.invalid_type,expected:ae.number,received:u.parsedType}),fe}let o;const c=new jt;for(const u of this._def.checks)u.kind==="int"?Te.isInteger(a.data)||(o=this._getOrReturnCtx(a,o),te(o,{code:J.invalid_type,expected:"integer",received:"float",message:u.message}),c.dirty()):u.kind==="min"?(u.inclusive?a.data<u.value:a.data<=u.value)&&(o=this._getOrReturnCtx(a,o),te(o,{code:J.too_small,minimum:u.value,type:"number",inclusive:u.inclusive,exact:!1,message:u.message}),c.dirty()):u.kind==="max"?(u.inclusive?a.data>u.value:a.data>=u.value)&&(o=this._getOrReturnCtx(a,o),te(o,{code:J.too_big,maximum:u.value,type:"number",inclusive:u.inclusive,exact:!1,message:u.message}),c.dirty()):u.kind==="multipleOf"?Yw(a.data,u.value)!==0&&(o=this._getOrReturnCtx(a,o),te(o,{code:J.not_multiple_of,multipleOf:u.value,message:u.message}),c.dirty()):u.kind==="finite"?Number.isFinite(a.data)||(o=this._getOrReturnCtx(a,o),te(o,{code:J.not_finite,message:u.message}),c.dirty()):Te.assertNever(u);return{status:c.value,value:a.data}}gte(a,s){return this.setLimit("min",a,!0,le.toString(s))}gt(a,s){return this.setLimit("min",a,!1,le.toString(s))}lte(a,s){return this.setLimit("max",a,!0,le.toString(s))}lt(a,s){return this.setLimit("max",a,!1,le.toString(s))}setLimit(a,s,o,c){return new cs({...this._def,checks:[...this._def.checks,{kind:a,value:s,inclusive:o,message:le.toString(c)}]})}_addCheck(a){return new cs({...this._def,checks:[...this._def.checks,a]})}int(a){return this._addCheck({kind:"int",message:le.toString(a)})}positive(a){return this._addCheck({kind:"min",value:0,inclusive:!1,message:le.toString(a)})}negative(a){return this._addCheck({kind:"max",value:0,inclusive:!1,message:le.toString(a)})}nonpositive(a){return this._addCheck({kind:"max",value:0,inclusive:!0,message:le.toString(a)})}nonnegative(a){return this._addCheck({kind:"min",value:0,inclusive:!0,message:le.toString(a)})}multipleOf(a,s){return this._addCheck({kind:"multipleOf",value:a,message:le.toString(s)})}finite(a){return this._addCheck({kind:"finite",message:le.toString(a)})}safe(a){return this._addCheck({kind:"min",inclusive:!0,value:Number.MIN_SAFE_INTEGER,message:le.toString(a)})._addCheck({kind:"max",inclusive:!0,value:Number.MAX_SAFE_INTEGER,message:le.toString(a)})}get minValue(){let a=null;for(const s of this._def.checks)s.kind==="min"&&(a===null||s.value>a)&&(a=s.value);return a}get maxValue(){let a=null;for(const s of this._def.checks)s.kind==="max"&&(a===null||s.value<a)&&(a=s.value);return a}get isInt(){return!!this._def.checks.find(a=>a.kind==="int"||a.kind==="multipleOf"&&Te.isInteger(a.value))}get isFinite(){let a=null,s=null;for(const o of this._def.checks){if(o.kind==="finite"||o.kind==="int"||o.kind==="multipleOf")return!0;o.kind==="min"?(s===null||o.value>s)&&(s=o.value):o.kind==="max"&&(a===null||o.value<a)&&(a=o.value)}return Number.isFinite(s)&&Number.isFinite(a)}}cs.create=t=>new cs({checks:[],typeName:me.ZodNumber,coerce:t?.coerce||!1,..._e(t)});class Ar extends Se{constructor(){super(...arguments),this.min=this.gte,this.max=this.lte}_parse(a){if(this._def.coerce)try{a.data=BigInt(a.data)}catch{return this._getInvalidInput(a)}if(this._getType(a)!==ae.bigint)return this._getInvalidInput(a);let o;const c=new jt;for(const u of this._def.checks)u.kind==="min"?(u.inclusive?a.data<u.value:a.data<=u.value)&&(o=this._getOrReturnCtx(a,o),te(o,{code:J.too_small,type:"bigint",minimum:u.value,inclusive:u.inclusive,message:u.message}),c.dirty()):u.kind==="max"?(u.inclusive?a.data>u.value:a.data>=u.value)&&(o=this._getOrReturnCtx(a,o),te(o,{code:J.too_big,type:"bigint",maximum:u.value,inclusive:u.inclusive,message:u.message}),c.dirty()):u.kind==="multipleOf"?a.data%u.value!==BigInt(0)&&(o=this._getOrReturnCtx(a,o),te(o,{code:J.not_multiple_of,multipleOf:u.value,message:u.message}),c.dirty()):Te.assertNever(u);return{status:c.value,value:a.data}}_getInvalidInput(a){const s=this._getOrReturnCtx(a);return te(s,{code:J.invalid_type,expected:ae.bigint,received:s.parsedType}),fe}gte(a,s){return this.setLimit("min",a,!0,le.toString(s))}gt(a,s){return this.setLimit("min",a,!1,le.toString(s))}lte(a,s){return this.setLimit("max",a,!0,le.toString(s))}lt(a,s){return this.setLimit("max",a,!1,le.toString(s))}setLimit(a,s,o,c){return new Ar({...this._def,checks:[...this._def.checks,{kind:a,value:s,inclusive:o,message:le.toString(c)}]})}_addCheck(a){return new Ar({...this._def,checks:[...this._def.checks,a]})}positive(a){return this._addCheck({kind:"min",value:BigInt(0),inclusive:!1,message:le.toString(a)})}negative(a){return this._addCheck({kind:"max",value:BigInt(0),inclusive:!1,message:le.toString(a)})}nonpositive(a){return this._addCheck({kind:"max",value:BigInt(0),inclusive:!0,message:le.toString(a)})}nonnegative(a){return this._addCheck({kind:"min",value:BigInt(0),inclusive:!0,message:le.toString(a)})}multipleOf(a,s){return this._addCheck({kind:"multipleOf",value:a,message:le.toString(s)})}get minValue(){let a=null;for(const s of this._def.checks)s.kind==="min"&&(a===null||s.value>a)&&(a=s.value);return a}get maxValue(){let a=null;for(const s of this._def.checks)s.kind==="max"&&(a===null||s.value<a)&&(a=s.value);return a}}Ar.create=t=>new Ar({checks:[],typeName:me.ZodBigInt,coerce:t?.coerce??!1,..._e(t)});class Nu extends Se{_parse(a){if(this._def.coerce&&(a.data=!!a.data),this._getType(a)!==ae.boolean){const o=this._getOrReturnCtx(a);return te(o,{code:J.invalid_type,expected:ae.boolean,received:o.parsedType}),fe}return an(a.data)}}Nu.create=t=>new Nu({typeName:me.ZodBoolean,coerce:t?.coerce||!1,..._e(t)});class po extends Se{_parse(a){if(this._def.coerce&&(a.data=new Date(a.data)),this._getType(a)!==ae.date){const u=this._getOrReturnCtx(a);return te(u,{code:J.invalid_type,expected:ae.date,received:u.parsedType}),fe}if(Number.isNaN(a.data.getTime())){const u=this._getOrReturnCtx(a);return te(u,{code:J.invalid_date}),fe}const o=new jt;let c;for(const u of this._def.checks)u.kind==="min"?a.data.getTime()<u.value&&(c=this._getOrReturnCtx(a,c),te(c,{code:J.too_small,message:u.message,inclusive:!0,exact:!1,minimum:u.value,type:"date"}),o.dirty()):u.kind==="max"?a.data.getTime()>u.value&&(c=this._getOrReturnCtx(a,c),te(c,{code:J.too_big,message:u.message,inclusive:!0,exact:!1,maximum:u.value,type:"date"}),o.dirty()):Te.assertNever(u);return{status:o.value,value:new Date(a.data.getTime())}}_addCheck(a){return new po({...this._def,checks:[...this._def.checks,a]})}min(a,s){return this._addCheck({kind:"min",value:a.getTime(),message:le.toString(s)})}max(a,s){return this._addCheck({kind:"max",value:a.getTime(),message:le.toString(s)})}get minDate(){let a=null;for(const s of this._def.checks)s.kind==="min"&&(a===null||s.value>a)&&(a=s.value);return a!=null?new Date(a):null}get maxDate(){let a=null;for(const s of this._def.checks)s.kind==="max"&&(a===null||s.value<a)&&(a=s.value);return a!=null?new Date(a):null}}po.create=t=>new po({checks:[],coerce:t?.coerce||!1,typeName:me.ZodDate,..._e(t)});class Mg extends Se{_parse(a){if(this._getType(a)!==ae.symbol){const o=this._getOrReturnCtx(a);return te(o,{code:J.invalid_type,expected:ae.symbol,received:o.parsedType}),fe}return an(a.data)}}Mg.create=t=>new Mg({typeName:me.ZodSymbol,..._e(t)});class ku extends Se{_parse(a){if(this._getType(a)!==ae.undefined){const o=this._getOrReturnCtx(a);return te(o,{code:J.invalid_type,expected:ae.undefined,received:o.parsedType}),fe}return an(a.data)}}ku.create=t=>new ku({typeName:me.ZodUndefined,..._e(t)});class Ru extends Se{_parse(a){if(this._getType(a)!==ae.null){const o=this._getOrReturnCtx(a);return te(o,{code:J.invalid_type,expected:ae.null,received:o.parsedType}),fe}return an(a.data)}}Ru.create=t=>new Ru({typeName:me.ZodNull,..._e(t)});class Og extends Se{constructor(){super(...arguments),this._any=!0}_parse(a){return an(a.data)}}Og.create=t=>new Og({typeName:me.ZodAny,..._e(t)});class Lg extends Se{constructor(){super(...arguments),this._unknown=!0}_parse(a){return an(a.data)}}Lg.create=t=>new Lg({typeName:me.ZodUnknown,..._e(t)});class Ta extends Se{_parse(a){const s=this._getOrReturnCtx(a);return te(s,{code:J.invalid_type,expected:ae.never,received:s.parsedType}),fe}}Ta.create=t=>new Ta({typeName:me.ZodNever,..._e(t)});class zg extends Se{_parse(a){if(this._getType(a)!==ae.undefined){const o=this._getOrReturnCtx(a);return te(o,{code:J.invalid_type,expected:ae.void,received:o.parsedType}),fe}return an(a.data)}}zg.create=t=>new zg({typeName:me.ZodVoid,..._e(t)});class _n extends Se{_parse(a){const{ctx:s,status:o}=this._processInputParams(a),c=this._def;if(s.parsedType!==ae.array)return te(s,{code:J.invalid_type,expected:ae.array,received:s.parsedType}),fe;if(c.exactLength!==null){const p=s.data.length>c.exactLength.value,f=s.data.length<c.exactLength.value;(p||f)&&(te(s,{code:p?J.too_big:J.too_small,minimum:f?c.exactLength.value:void 0,maximum:p?c.exactLength.value:void 0,type:"array",inclusive:!0,exact:!0,message:c.exactLength.message}),o.dirty())}if(c.minLength!==null&&s.data.length<c.minLength.value&&(te(s,{code:J.too_small,minimum:c.minLength.value,type:"array",inclusive:!0,exact:!1,message:c.minLength.message}),o.dirty()),c.maxLength!==null&&s.data.length>c.maxLength.value&&(te(s,{code:J.too_big,maximum:c.maxLength.value,type:"array",inclusive:!0,exact:!1,message:c.maxLength.message}),o.dirty()),s.common.async)return Promise.all([...s.data].map((p,f)=>c.type._parseAsync(new wn(s,p,s.path,f)))).then(p=>jt.mergeArray(o,p));const u=[...s.data].map((p,f)=>c.type._parseSync(new wn(s,p,s.path,f)));return jt.mergeArray(o,u)}get element(){return this._def.type}min(a,s){return new _n({...this._def,minLength:{value:a,message:le.toString(s)}})}max(a,s){return new _n({...this._def,maxLength:{value:a,message:le.toString(s)}})}length(a,s){return new _n({...this._def,exactLength:{value:a,message:le.toString(s)}})}nonempty(a){return this.min(1,a)}}_n.create=(t,a)=>new _n({type:t,minLength:null,maxLength:null,exactLength:null,typeName:me.ZodArray,..._e(a)});function Wi(t){if(t instanceof tt){const a={};for(const s in t.shape){const o=t.shape[s];a[s]=Kn.create(Wi(o))}return new tt({...t._def,shape:()=>a})}else return t instanceof _n?new _n({...t._def,type:Wi(t.element)}):t instanceof Kn?Kn.create(Wi(t.unwrap())):t instanceof di?di.create(Wi(t.unwrap())):t instanceof li?li.create(t.items.map(a=>Wi(a))):t}class tt extends Se{constructor(){super(...arguments),this._cached=null,this.nonstrict=this.passthrough,this.augment=this.extend}_getCached(){if(this._cached!==null)return this._cached;const a=this._def.shape(),s=Te.objectKeys(a);return this._cached={shape:a,keys:s},this._cached}_parse(a){if(this._getType(a)!==ae.object){const m=this._getOrReturnCtx(a);return te(m,{code:J.invalid_type,expected:ae.object,received:m.parsedType}),fe}const{status:o,ctx:c}=this._processInputParams(a),{shape:u,keys:p}=this._getCached(),f=[];if(!(this._def.catchall instanceof Ta&&this._def.unknownKeys==="strip"))for(const m in c.data)p.includes(m)||f.push(m);const g=[];for(const m of p){const x=u[m],_=c.data[m];g.push({key:{status:"valid",value:m},value:x._parse(new wn(c,_,c.path,m)),alwaysSet:m in c.data})}if(this._def.catchall instanceof Ta){const m=this._def.unknownKeys;if(m==="passthrough")for(const x of f)g.push({key:{status:"valid",value:x},value:{status:"valid",value:c.data[x]}});else if(m==="strict")f.length>0&&(te(c,{code:J.unrecognized_keys,keys:f}),o.dirty());else if(m!=="strip")throw new Error("Internal ZodObject error: invalid unknownKeys value.")}else{const m=this._def.catchall;for(const x of f){const _=c.data[x];g.push({key:{status:"valid",value:x},value:m._parse(new wn(c,_,c.path,x)),alwaysSet:x in c.data})}}return c.common.async?Promise.resolve().then(async()=>{const m=[];for(const x of g){const _=await x.key,w=await x.value;m.push({key:_,value:w,alwaysSet:x.alwaysSet})}return m}).then(m=>jt.mergeObjectSync(o,m)):jt.mergeObjectSync(o,g)}get shape(){return this._def.shape()}strict(a){return le.errToObj,new tt({...this._def,unknownKeys:"strict",...a!==void 0?{errorMap:(s,o)=>{const c=this._def.errorMap?.(s,o).message??o.defaultError;return s.code==="unrecognized_keys"?{message:le.errToObj(a).message??c}:{message:c}}}:{}})}strip(){return new tt({...this._def,unknownKeys:"strip"})}passthrough(){return new tt({...this._def,unknownKeys:"passthrough"})}extend(a){return new tt({...this._def,shape:()=>({...this._def.shape(),...a})})}merge(a){return new tt({unknownKeys:a._def.unknownKeys,catchall:a._def.catchall,shape:()=>({...this._def.shape(),...a._def.shape()}),typeName:me.ZodObject})}setKey(a,s){return this.augment({[a]:s})}catchall(a){return new tt({...this._def,catchall:a})}pick(a){const s={};for(const o of Te.objectKeys(a))a[o]&&this.shape[o]&&(s[o]=this.shape[o]);return new tt({...this._def,shape:()=>s})}omit(a){const s={};for(const o of Te.objectKeys(this.shape))a[o]||(s[o]=this.shape[o]);return new tt({...this._def,shape:()=>s})}deepPartial(){return Wi(this)}partial(a){const s={};for(const o of Te.objectKeys(this.shape)){const c=this.shape[o];a&&!a[o]?s[o]=c:s[o]=c.optional()}return new tt({...this._def,shape:()=>s})}required(a){const s={};for(const o of Te.objectKeys(this.shape))if(a&&!a[o])s[o]=this.shape[o];else{let u=this.shape[o];for(;u instanceof Kn;)u=u._def.innerType;s[o]=u}return new tt({...this._def,shape:()=>s})}keyof(){return vb(Te.objectKeys(this.shape))}}tt.create=(t,a)=>new tt({shape:()=>t,unknownKeys:"strip",catchall:Ta.create(),typeName:me.ZodObject,..._e(a)});tt.strictCreate=(t,a)=>new tt({shape:()=>t,unknownKeys:"strict",catchall:Ta.create(),typeName:me.ZodObject,..._e(a)});tt.lazycreate=(t,a)=>new tt({shape:t,unknownKeys:"strip",catchall:Ta.create(),typeName:me.ZodObject,..._e(a)});class ho extends Se{_parse(a){const{ctx:s}=this._processInputParams(a),o=this._def.options;function c(u){for(const f of u)if(f.result.status==="valid")return f.result;for(const f of u)if(f.result.status==="dirty")return s.common.issues.push(...f.ctx.common.issues),f.result;const p=u.map(f=>new Jn(f.ctx.common.issues));return te(s,{code:J.invalid_union,unionErrors:p}),fe}if(s.common.async)return Promise.all(o.map(async u=>{const p={...s,common:{...s.common,issues:[]},parent:null};return{result:await u._parseAsync({data:s.data,path:s.path,parent:p}),ctx:p}})).then(c);{let u;const p=[];for(const g of o){const m={...s,common:{...s.common,issues:[]},parent:null},x=g._parseSync({data:s.data,path:s.path,parent:m});if(x.status==="valid")return x;x.status==="dirty"&&!u&&(u={result:x,ctx:m}),m.common.issues.length&&p.push(m.common.issues)}if(u)return s.common.issues.push(...u.ctx.common.issues),u.result;const f=p.map(g=>new Jn(g));return te(s,{code:J.invalid_union,unionErrors:f}),fe}}get options(){return this._def.options}}ho.create=(t,a)=>new ho({options:t,typeName:me.ZodUnion,..._e(a)});const Hn=t=>t instanceof Du?Hn(t.schema):t instanceof ci?Hn(t.innerType()):t instanceof go?[t.value]:t instanceof oi?t.options:t instanceof Mu?Te.objectValues(t.enum):t instanceof bo?Hn(t._def.innerType):t instanceof ku?[void 0]:t instanceof Ru?[null]:t instanceof Kn?[void 0,...Hn(t.unwrap())]:t instanceof di?[null,...Hn(t.unwrap())]:t instanceof wb||t instanceof _o?Hn(t.unwrap()):t instanceof yo?Hn(t._def.innerType):[];class op extends Se{_parse(a){const{ctx:s}=this._processInputParams(a);if(s.parsedType!==ae.object)return te(s,{code:J.invalid_type,expected:ae.object,received:s.parsedType}),fe;const o=this.discriminator,c=s.data[o],u=this.optionsMap.get(c);return u?s.common.async?u._parseAsync({data:s.data,path:s.path,parent:s}):u._parseSync({data:s.data,path:s.path,parent:s}):(te(s,{code:J.invalid_union_discriminator,options:Array.from(this.optionsMap.keys()),path:[o]}),fe)}get discriminator(){return this._def.discriminator}get options(){return this._def.options}get optionsMap(){return this._def.optionsMap}static create(a,s,o){const c=new Map;for(const u of s){const p=Hn(u.shape[a]);if(!p.length)throw new Error(`A discriminator value for key \`${a}\` could not be extracted from all schema options`);for(const f of p){if(c.has(f))throw new Error(`Discriminator property ${String(a)} has duplicate value ${String(f)}`);c.set(f,u)}}return new op({typeName:me.ZodDiscriminatedUnion,discriminator:a,options:s,optionsMap:c,..._e(o)})}}function Tu(t,a){const s=Na(t),o=Na(a);if(t===a)return{valid:!0,data:t};if(s===ae.object&&o===ae.object){const c=Te.objectKeys(a),u=Te.objectKeys(t).filter(f=>c.indexOf(f)!==-1),p={...t,...a};for(const f of u){const g=Tu(t[f],a[f]);if(!g.valid)return{valid:!1};p[f]=g.data}return{valid:!0,data:p}}else if(s===ae.array&&o===ae.array){if(t.length!==a.length)return{valid:!1};const c=[];for(let u=0;u<t.length;u++){const p=t[u],f=a[u],g=Tu(p,f);if(!g.valid)return{valid:!1};c.push(g.data)}return{valid:!0,data:c}}else return s===ae.date&&o===ae.date&&+t==+a?{valid:!0,data:t}:{valid:!1}}class fo extends Se{_parse(a){const{status:s,ctx:o}=this._processInputParams(a),c=(u,p)=>{if(Rg(u)||Rg(p))return fe;const f=Tu(u.value,p.value);return f.valid?((Tg(u)||Tg(p))&&s.dirty(),{status:s.value,value:f.data}):(te(o,{code:J.invalid_intersection_types}),fe)};return o.common.async?Promise.all([this._def.left._parseAsync({data:o.data,path:o.path,parent:o}),this._def.right._parseAsync({data:o.data,path:o.path,parent:o})]).then(([u,p])=>c(u,p)):c(this._def.left._parseSync({data:o.data,path:o.path,parent:o}),this._def.right._parseSync({data:o.data,path:o.path,parent:o}))}}fo.create=(t,a,s)=>new fo({left:t,right:a,typeName:me.ZodIntersection,..._e(s)});class li extends Se{_parse(a){const{status:s,ctx:o}=this._processInputParams(a);if(o.parsedType!==ae.array)return te(o,{code:J.invalid_type,expected:ae.array,received:o.parsedType}),fe;if(o.data.length<this._def.items.length)return te(o,{code:J.too_small,minimum:this._def.items.length,inclusive:!0,exact:!1,type:"array"}),fe;!this._def.rest&&o.data.length>this._def.items.length&&(te(o,{code:J.too_big,maximum:this._def.items.length,inclusive:!0,exact:!1,type:"array"}),s.dirty());const u=[...o.data].map((p,f)=>{const g=this._def.items[f]||this._def.rest;return g?g._parse(new wn(o,p,o.path,f)):null}).filter(p=>!!p);return o.common.async?Promise.all(u).then(p=>jt.mergeArray(s,p)):jt.mergeArray(s,u)}get items(){return this._def.items}rest(a){return new li({...this._def,rest:a})}}li.create=(t,a)=>{if(!Array.isArray(t))throw new Error("You must pass an array of schemas to z.tuple([ ... ])");return new li({items:t,typeName:me.ZodTuple,rest:null,..._e(a)})};class mo extends Se{get keySchema(){return this._def.keyType}get valueSchema(){return this._def.valueType}_parse(a){const{status:s,ctx:o}=this._processInputParams(a);if(o.parsedType!==ae.object)return te(o,{code:J.invalid_type,expected:ae.object,received:o.parsedType}),fe;const c=[],u=this._def.keyType,p=this._def.valueType;for(const f in o.data)c.push({key:u._parse(new wn(o,f,o.path,f)),value:p._parse(new wn(o,o.data[f],o.path,f)),alwaysSet:f in o.data});return o.common.async?jt.mergeObjectAsync(s,c):jt.mergeObjectSync(s,c)}get element(){return this._def.valueType}static create(a,s,o){return s instanceof Se?new mo({keyType:a,valueType:s,typeName:me.ZodRecord,..._e(o)}):new mo({keyType:Vn.create(),valueType:a,typeName:me.ZodRecord,..._e(s)})}}class Bg extends Se{get keySchema(){return this._def.keyType}get valueSchema(){return this._def.valueType}_parse(a){const{status:s,ctx:o}=this._processInputParams(a);if(o.parsedType!==ae.map)return te(o,{code:J.invalid_type,expected:ae.map,received:o.parsedType}),fe;const c=this._def.keyType,u=this._def.valueType,p=[...o.data.entries()].map(([f,g],m)=>({key:c._parse(new wn(o,f,o.path,[m,"key"])),value:u._parse(new wn(o,g,o.path,[m,"value"]))}));if(o.common.async){const f=new Map;return Promise.resolve().then(async()=>{for(const g of p){const m=await g.key,x=await g.value;if(m.status==="aborted"||x.status==="aborted")return fe;(m.status==="dirty"||x.status==="dirty")&&s.dirty(),f.set(m.value,x.value)}return{status:s.value,value:f}})}else{const f=new Map;for(const g of p){const m=g.key,x=g.value;if(m.status==="aborted"||x.status==="aborted")return fe;(m.status==="dirty"||x.status==="dirty")&&s.dirty(),f.set(m.value,x.value)}return{status:s.value,value:f}}}}Bg.create=(t,a,s)=>new Bg({valueType:a,keyType:t,typeName:me.ZodMap,..._e(s)});class Nr extends Se{_parse(a){const{status:s,ctx:o}=this._processInputParams(a);if(o.parsedType!==ae.set)return te(o,{code:J.invalid_type,expected:ae.set,received:o.parsedType}),fe;const c=this._def;c.minSize!==null&&o.data.size<c.minSize.value&&(te(o,{code:J.too_small,minimum:c.minSize.value,type:"set",inclusive:!0,exact:!1,message:c.minSize.message}),s.dirty()),c.maxSize!==null&&o.data.size>c.maxSize.value&&(te(o,{code:J.too_big,maximum:c.maxSize.value,type:"set",inclusive:!0,exact:!1,message:c.maxSize.message}),s.dirty());const u=this._def.valueType;function p(g){const m=new Set;for(const x of g){if(x.status==="aborted")return fe;x.status==="dirty"&&s.dirty(),m.add(x.value)}return{status:s.value,value:m}}const f=[...o.data.values()].map((g,m)=>u._parse(new wn(o,g,o.path,m)));return o.common.async?Promise.all(f).then(g=>p(g)):p(f)}min(a,s){return new Nr({...this._def,minSize:{value:a,message:le.toString(s)}})}max(a,s){return new Nr({...this._def,maxSize:{value:a,message:le.toString(s)}})}size(a,s){return this.min(a,s).max(a,s)}nonempty(a){return this.min(1,a)}}Nr.create=(t,a)=>new Nr({valueType:t,minSize:null,maxSize:null,typeName:me.ZodSet,..._e(a)});class Du extends Se{get schema(){return this._def.getter()}_parse(a){const{ctx:s}=this._processInputParams(a);return this._def.getter()._parse({data:s.data,path:s.path,parent:s})}}Du.create=(t,a)=>new Du({getter:t,typeName:me.ZodLazy,..._e(a)});class go extends Se{_parse(a){if(a.data!==this._def.value){const s=this._getOrReturnCtx(a);return te(s,{received:s.data,code:J.invalid_literal,expected:this._def.value}),fe}return{status:"valid",value:a.data}}get value(){return this._def.value}}go.create=(t,a)=>new go({value:t,typeName:me.ZodLiteral,..._e(a)});function vb(t,a){return new oi({values:t,typeName:me.ZodEnum,..._e(a)})}class oi extends Se{_parse(a){if(typeof a.data!="string"){const s=this._getOrReturnCtx(a),o=this._def.values;return te(s,{expected:Te.joinValues(o),received:s.parsedType,code:J.invalid_type}),fe}if(this._cache||(this._cache=new Set(this._def.values)),!this._cache.has(a.data)){const s=this._getOrReturnCtx(a),o=this._def.values;return te(s,{received:s.data,code:J.invalid_enum_value,options:o}),fe}return an(a.data)}get options(){return this._def.values}get enum(){const a={};for(const s of this._def.values)a[s]=s;return a}get Values(){const a={};for(const s of this._def.values)a[s]=s;return a}get Enum(){const a={};for(const s of this._def.values)a[s]=s;return a}extract(a,s=this._def){return oi.create(a,{...this._def,...s})}exclude(a,s=this._def){return oi.create(this.options.filter(o=>!a.includes(o)),{...this._def,...s})}}oi.create=vb;class Mu extends Se{_parse(a){const s=Te.getValidEnumValues(this._def.values),o=this._getOrReturnCtx(a);if(o.parsedType!==ae.string&&o.parsedType!==ae.number){const c=Te.objectValues(s);return te(o,{expected:Te.joinValues(c),received:o.parsedType,code:J.invalid_type}),fe}if(this._cache||(this._cache=new Set(Te.getValidEnumValues(this._def.values))),!this._cache.has(a.data)){const c=Te.objectValues(s);return te(o,{received:o.data,code:J.invalid_enum_value,options:c}),fe}return an(a.data)}get enum(){return this._def.values}}Mu.create=(t,a)=>new Mu({values:t,typeName:me.ZodNativeEnum,..._e(a)});class xo extends Se{unwrap(){return this._def.type}_parse(a){const{ctx:s}=this._processInputParams(a);if(s.parsedType!==ae.promise&&s.common.async===!1)return te(s,{code:J.invalid_type,expected:ae.promise,received:s.parsedType}),fe;const o=s.parsedType===ae.promise?s.data:Promise.resolve(s.data);return an(o.then(c=>this._def.type.parseAsync(c,{path:s.path,errorMap:s.common.contextualErrorMap})))}}xo.create=(t,a)=>new xo({type:t,typeName:me.ZodPromise,..._e(a)});class ci extends Se{innerType(){return this._def.schema}sourceType(){return this._def.schema._def.typeName===me.ZodEffects?this._def.schema.sourceType():this._def.schema}_parse(a){const{status:s,ctx:o}=this._processInputParams(a),c=this._def.effect||null,u={addIssue:p=>{te(o,p),p.fatal?s.abort():s.dirty()},get path(){return o.path}};if(u.addIssue=u.addIssue.bind(u),c.type==="preprocess"){const p=c.transform(o.data,u);if(o.common.async)return Promise.resolve(p).then(async f=>{if(s.value==="aborted")return fe;const g=await this._def.schema._parseAsync({data:f,path:o.path,parent:o});return g.status==="aborted"?fe:g.status==="dirty"||s.value==="dirty"?yr(g.value):g});{if(s.value==="aborted")return fe;const f=this._def.schema._parseSync({data:p,path:o.path,parent:o});return f.status==="aborted"?fe:f.status==="dirty"||s.value==="dirty"?yr(f.value):f}}if(c.type==="refinement"){const p=f=>{const g=c.refinement(f,u);if(o.common.async)return Promise.resolve(g);if(g instanceof Promise)throw new Error("Async refinement encountered during synchronous parse operation. Use .parseAsync instead.");return f};if(o.common.async===!1){const f=this._def.schema._parseSync({data:o.data,path:o.path,parent:o});return f.status==="aborted"?fe:(f.status==="dirty"&&s.dirty(),p(f.value),{status:s.value,value:f.value})}else return this._def.schema._parseAsync({data:o.data,path:o.path,parent:o}).then(f=>f.status==="aborted"?fe:(f.status==="dirty"&&s.dirty(),p(f.value).then(()=>({status:s.value,value:f.value}))))}if(c.type==="transform")if(o.common.async===!1){const p=this._def.schema._parseSync({data:o.data,path:o.path,parent:o});if(!os(p))return fe;const f=c.transform(p.value,u);if(f instanceof Promise)throw new Error("Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.");return{status:s.value,value:f}}else return this._def.schema._parseAsync({data:o.data,path:o.path,parent:o}).then(p=>os(p)?Promise.resolve(c.transform(p.value,u)).then(f=>({status:s.value,value:f})):fe);Te.assertNever(c)}}ci.create=(t,a,s)=>new ci({schema:t,typeName:me.ZodEffects,effect:a,..._e(s)});ci.createWithPreprocess=(t,a,s)=>new ci({schema:a,effect:{type:"preprocess",transform:t},typeName:me.ZodEffects,..._e(s)});class Kn extends Se{_parse(a){return this._getType(a)===ae.undefined?an(void 0):this._def.innerType._parse(a)}unwrap(){return this._def.innerType}}Kn.create=(t,a)=>new Kn({innerType:t,typeName:me.ZodOptional,..._e(a)});class di extends Se{_parse(a){return this._getType(a)===ae.null?an(null):this._def.innerType._parse(a)}unwrap(){return this._def.innerType}}di.create=(t,a)=>new di({innerType:t,typeName:me.ZodNullable,..._e(a)});class bo extends Se{_parse(a){const{ctx:s}=this._processInputParams(a);let o=s.data;return s.parsedType===ae.undefined&&(o=this._def.defaultValue()),this._def.innerType._parse({data:o,path:s.path,parent:s})}removeDefault(){return this._def.innerType}}bo.create=(t,a)=>new bo({innerType:t,typeName:me.ZodDefault,defaultValue:typeof a.default=="function"?a.default:()=>a.default,..._e(a)});class yo extends Se{_parse(a){const{ctx:s}=this._processInputParams(a),o={...s,common:{...s.common,issues:[]}},c=this._def.innerType._parse({data:o.data,path:o.path,parent:{...o}});return uo(c)?c.then(u=>({status:"valid",value:u.status==="valid"?u.value:this._def.catchValue({get error(){return new Jn(o.common.issues)},input:o.data})})):{status:"valid",value:c.status==="valid"?c.value:this._def.catchValue({get error(){return new Jn(o.common.issues)},input:o.data})}}removeCatch(){return this._def.innerType}}yo.create=(t,a)=>new yo({innerType:t,typeName:me.ZodCatch,catchValue:typeof a.catch=="function"?a.catch:()=>a.catch,..._e(a)});class Fg extends Se{_parse(a){if(this._getType(a)!==ae.nan){const o=this._getOrReturnCtx(a);return te(o,{code:J.invalid_type,expected:ae.nan,received:o.parsedType}),fe}return{status:"valid",value:a.data}}}Fg.create=t=>new Fg({typeName:me.ZodNaN,..._e(t)});class wb extends Se{_parse(a){const{ctx:s}=this._processInputParams(a),o=s.data;return this._def.type._parse({data:o,path:s.path,parent:s})}unwrap(){return this._def.type}}class cp extends Se{_parse(a){const{status:s,ctx:o}=this._processInputParams(a);if(o.common.async)return(async()=>{const u=await this._def.in._parseAsync({data:o.data,path:o.path,parent:o});return u.status==="aborted"?fe:u.status==="dirty"?(s.dirty(),yr(u.value)):this._def.out._parseAsync({data:u.value,path:o.path,parent:o})})();{const c=this._def.in._parseSync({data:o.data,path:o.path,parent:o});return c.status==="aborted"?fe:c.status==="dirty"?(s.dirty(),{status:"dirty",value:c.value}):this._def.out._parseSync({data:c.value,path:o.path,parent:o})}}static create(a,s){return new cp({in:a,out:s,typeName:me.ZodPipeline})}}class _o extends Se{_parse(a){const s=this._def.innerType._parse(a),o=c=>(os(c)&&(c.value=Object.freeze(c.value)),c);return uo(s)?s.then(c=>o(c)):o(s)}unwrap(){return this._def.innerType}}_o.create=(t,a)=>new _o({innerType:t,typeName:me.ZodReadonly,..._e(a)});var me;(function(t){t.ZodString="ZodString",t.ZodNumber="ZodNumber",t.ZodNaN="ZodNaN",t.ZodBigInt="ZodBigInt",t.ZodBoolean="ZodBoolean",t.ZodDate="ZodDate",t.ZodSymbol="ZodSymbol",t.ZodUndefined="ZodUndefined",t.ZodNull="ZodNull",t.ZodAny="ZodAny",t.ZodUnknown="ZodUnknown",t.ZodNever="ZodNever",t.ZodVoid="ZodVoid",t.ZodArray="ZodArray",t.ZodObject="ZodObject",t.ZodUnion="ZodUnion",t.ZodDiscriminatedUnion="ZodDiscriminatedUnion",t.ZodIntersection="ZodIntersection",t.ZodTuple="ZodTuple",t.ZodRecord="ZodRecord",t.ZodMap="ZodMap",t.ZodSet="ZodSet",t.ZodFunction="ZodFunction",t.ZodLazy="ZodLazy",t.ZodLiteral="ZodLiteral",t.ZodEnum="ZodEnum",t.ZodEffects="ZodEffects",t.ZodNativeEnum="ZodNativeEnum",t.ZodOptional="ZodOptional",t.ZodNullable="ZodNullable",t.ZodDefault="ZodDefault",t.ZodCatch="ZodCatch",t.ZodPromise="ZodPromise",t.ZodBranded="ZodBranded",t.ZodPipeline="ZodPipeline",t.ZodReadonly="ZodReadonly"})(me||(me={}));const st=Vn.create,Qn=cs.create,vo=Nu.create;Ta.create;const Zw=_n.create,xt=tt.create;ho.create;const Kw=op.create;fo.create;li.create;const kr=mo.create,Pg=go.create,Qw=oi.create;xo.create;Kn.create;di.create;function Xw(t,a,s){const o=`${t}:v1`;let c,u=a;try{window.parent===window&&(c=window.localStorage);const x=JSON.parse(c?.getItem(o)||"null"),_=s.safeParse(x);_.success&&(u=_.data)}catch{}const p=new Set,f=()=>u,g=x=>{u=typeof x=="function"?x(u):x;try{c?.setItem(o,JSON.stringify(u))}catch{}p.forEach(_=>_())},m=x=>(p.add(x),()=>{p.delete(x)});return{get:f,set:g,useValue:()=>A.useSyncExternalStore(m,f)}}function Cb(t){return t==="Olink pQTL"}function Eb(t){return t.includes("GWAS")&&t!=="GWAS"}function Lo(t){return t==="Clinical Validation"||t==="Known Drug"||t.startsWith("ClinicalTrials.gov Trial ")}function Ww(t){return t==="CAR-T Clinical"}const Jw=["Agora Nomination Count","OTOT Risk","Tumor RNA Proxy PDAC (TCGA/GTEx)","Sample Heterogeneity Gastric (proxy)","DepMap Selectivity (NSCLC)","Disease Mechanism (DCM)","Disease Mechanism (NSCLC)","AD Mech Breadth","RA Max |Δ% Expr.| (scRNAseq proxy)","RA Max |\\u0394% Expr.| (scRNAseq proxy)"];function zo(t){return t.startsWith("Direction ")||t.startsWith("Preclinical ")||Jw.includes(t)}const e2=["IntOGen driver evidence (Open Targets)","Cancer Gene Census driver evidence (Open Targets)"],Sb="Amplification/fusion driver evidence (not assessed)";function t2(t){return Array.from(new Set(t.map(a=>a.includes("GWAS")?"GWAS":a)))}function n2(t){return Cb(t)||Eb(t)||Lo(t)||zo(t)||["Surface Accessibility","Isoform Risk","DepMap Window","ECD Size","Cardiac Safety","Renal Safety","Literature"].includes(t)}const a2={dev:{"Target Properties":["Surface Protein","Surface MS","SM Tractability","ECD Size","Surface Accessibility","Isoform Risk"],Safety:["Genetic Constraint","Gene Essentiality","DepMap Window","Mouse Safety","Cancer Driver","Tissue Specificity","Cardiac Safety","Renal Safety","OTOT Risk"],Competition:["Clinical Validation","Competitive Whitespace"]},disease:{Genetics:["GWAS",...e2,Sb,"ClinVar","Somatic Mutations","pLoF Burden HF","Missense Burden HF","pLoF Burden CKD","Missense Burden CKD","pLoF Burden CRC","Missense Burden CRC","pLoF Burden UC","Missense Burden UC","pLoF Burden PDAC","Missense Burden PDAC","pLoF Burden Gastric","Missense Burden Gastric","GWAS HF (HERMES)","GWAS CKD (CKDGen)","GWAS BP","AD GWAS/L2G","AD ClinVar","AD Gene Burden","Mut Freq NSCLC (%)","Cardiomyopathy Panel (DCM)","Mut Freq CRC (%)","Mut Freq PDAC (%)","Mut Freq Gastric (%)"],"Functional (disease)":["Literature support (proxy)","Agora Nomination Count","Literature","AD Mech Breadth","AD Mech Direct Count","Affected Pathway","IMPC Cardiac KO","IMPC Renal KO","DepMap Dependency (NSCLC)","DepMap Selectivity (NSCLC)","Disease Mechanism (DCM)","Disease Mechanism (NSCLC)","Preclinical CRC","Preclinical PDAC","Preclinical UC","Preclinical Gastric"],Expression:["RNA Expression","GTEx Heart Expr.","GTEx Kidney Expr.","ReHeaT Log2FC HF","KPMP DE CKD","HPA Heart Protein","HPA Kidney Protein","Olink pQTL","AD Microglia Expr. (scRNAseq)","AD Neuron Expr. (scRNAseq)","AD Astrocyte Expr. (scRNAseq)","AD Oligo Expr. (scRNAseq)","AD Max |Δ% Expr.| (scRNAseq proxy)","AD Microglia |Δ% Expr.| (scRNAseq proxy)","AD Neuron |Δ% Expr.| (scRNAseq proxy)","AD Max |Log2FC| (scRNAseq)","AD Significant Cell Types (scRNAseq)","AD Atlas DEG Support","AD Atlas Cell Types","AD Atlas Max |Effect|","AD Atlas Microglia DEG","AD Atlas Neuron DEG","AD Atlas Direction Agreement (proxy)","AD Atlas Up Evidence","AD Atlas Down Evidence","AD Atlas Sources","GTEx Lung Expr.","DCM Cardiomyocyte Expr. (scRNAseq)","DCM Fibroblast Expr. (scRNAseq)","DCM Endothelial Expr. (scRNAseq)","DCM Myeloid Expr. (scRNAseq)","DCM Max |Δ% Expr.| (scRNAseq proxy)","DCM Max |Log2FC| (scRNAseq)","DCM Significant Cell Types (scRNAseq)","NSCLC Tumor Expr. (scRNAseq)","NSCLC Lung epithelial Expr. (scRNAseq)","NSCLC T cell Expr. (scRNAseq)","NSCLC Myeloid Expr. (scRNAseq)","NSCLC Max |Δ% Expr.| (scRNAseq proxy)","NSCLC Max |Log2FC| (scRNAseq)","NSCLC Significant Cell Types (scRNAseq)","CRC Tumor Expr. (scRNAseq)","CRC Colonocyte Expr. (scRNAseq)","CRC Secretory Expr. (scRNAseq)","CRC Crypt stem Expr. (scRNAseq)","CRC Max |Δ% Expr.| (scRNAseq proxy)","CRC Max |Log2FC| (scRNAseq)","CRC Significant Cell Types (scRNAseq)","UC Epithelial Expr. (scRNAseq)","UC T cell Expr. (scRNAseq)","UC B/Plasma Expr. (scRNAseq)","UC Myeloid Expr. (scRNAseq)","UC Max |Δ% Expr.| (scRNAseq proxy)","UC Max |Log2FC| (scRNAseq)","UC Significant Cell Types (scRNAseq)","CKD Proximal tubule Expr. (scRNAseq)","CKD Loop/Distal Expr. (scRNAseq)","CKD Collecting duct Expr. (scRNAseq)","CKD Stromal/Immune Expr. (scRNAseq)","CKD Max |Δ% Expr.| (scRNAseq proxy)","CKD Max |Log2FC| (scRNAseq)","CKD Significant Cell Types (scRNAseq)","HF Cardiomyocyte Expr. (scRNAseq)","HF Fibroblast Expr. (scRNAseq)","HF Endothelial Expr. (scRNAseq)","HF Myeloid Expr. (scRNAseq)","HF Max |Δ% Expr.| (scRNAseq proxy)","HF Max |Log2FC| (scRNAseq)","HF Significant Cell Types (scRNAseq)","Gastric Epithelial Expr. (scRNAseq)","Gastric T cell Expr. (scRNAseq)","Gastric B/Plasma Expr. (scRNAseq)","Gastric Stroma Expr. (scRNAseq)","Gastric Max |Δ% Expr.| (scRNAseq proxy)","Gastric Max |Log2FC| (scRNAseq)","Gastric Significant Cell Types (scRNAseq)","PDAC Tumor Expr. (scRNAseq)","PDAC Fibroblast Expr. (scRNAseq)","PDAC Myeloid Expr. (scRNAseq)","PDAC Endothelial Expr. (scRNAseq)","RCC Tubule epithelium Expr. (scRNAseq)","RCC T cell Expr. (scRNAseq)","RCC Myeloid Expr. (scRNAseq)","RCC Endothelial Expr. (scRNAseq)","RCC Max |Δ% Expr.| (scRNAseq proxy)","RCC Max |Log2FC| (scRNAseq)","RCC Significant Cell Types (scRNAseq)","MS Oligodendrocyte Expr. (scRNAseq)","MS Neuron Expr. (scRNAseq)","MS Astrocyte Expr. (scRNAseq)","MS Microglia Expr. (scRNAseq)","MS Max |Δ% Expr.| (scRNAseq proxy)","MS Max |Log2FC| (scRNAseq)","MS Significant Cell Types (scRNAseq)","IHD Cardiomyocyte Expr. (scRNAseq)","IHD Fibroblast Expr. (scRNAseq)","IHD Endothelial Expr. (scRNAseq)","IHD Pericyte Expr. (scRNAseq)","IHD Max |Δ% Expr.| (scRNAseq proxy)","IHD Max |Log2FC| (scRNAseq)","IHD Significant Cell Types (scRNAseq)","IPF Alveolar/airway epithelium Expr. (scRNAseq)","IPF Alveolar macrophage Expr. (scRNAseq)","IPF Fibroblast Expr. (scRNAseq)","IPF Endothelial Expr. (scRNAseq)","IPF Max |Δ% Expr.| (scRNAseq proxy)","IPF Max |Log2FC| (scRNAseq)","IPF Significant Cell Types (scRNAseq)","COPD Macrophage/Myeloid Expr. (scRNAseq)","COPD T cell Expr. (scRNAseq)","COPD Alveolar epithelium Expr. (scRNAseq)","COPD B / plasma Expr. (scRNAseq)","COPD Max |Δ% Expr.| (scRNAseq proxy)","COPD Max |Log2FC| (scRNAseq)","COPD Significant Cell Types (scRNAseq)","ALS Neuron Expr. (scRNAseq)","ALS Oligodendrocyte Expr. (scRNAseq)","ALS Astrocyte Expr. (scRNAseq)","ALS Microglia Expr. (scRNAseq)","ALS Max |Δ% Expr.| (scRNAseq proxy)","ALS Max |Log2FC| (scRNAseq)","ALS Significant Cell Types (scRNAseq)","SLE T cell Expr. (scRNAseq)","SLE Monocyte Expr. (scRNAseq)","SLE B cell Expr. (scRNAseq)","SLE Dendritic (incl. pDC) Expr. (scRNAseq)","SLE Max |Δ% Expr.| (scRNAseq proxy)","SLE Max |Log2FC| (scRNAseq)","SLE Significant Cell Types (scRNAseq)","RA Fibroblast Expr. (scRNAseq)","RA T cell Expr. (scRNAseq)","RA Myeloid Expr. (scRNAseq)","RA B / plasma Expr. (scRNAseq)","RA Max |Δ% Expr.| (scRNAseq proxy)","RA Max |Log2FC| (scRNAseq)","RA Significant Cell Types (scRNAseq)","CD Epithelium Expr. (scRNAseq)","CD T cell Expr. (scRNAseq)","CD Plasma / B Expr. (scRNAseq)","CD Myeloid Expr. (scRNAseq)","CD Mesenchymal Expr. (scRNAseq)","CD Max |Δ% Expr.| (scRNAseq proxy)","CD Max |Log2FC| (scRNAseq)","CD Significant Cell Types (scRNAseq)","FTD Neuron Expr. (scRNAseq)","FTD Oligodendrocyte Expr. (scRNAseq)","FTD Astrocyte Expr. (scRNAseq)","FTD Microglia Expr. (scRNAseq)","FTD Max |Δ% Expr.| (scRNAseq proxy)","FTD Max |Log2FC| (scRNAseq)","FTD Significant Cell Types (scRNAseq)","PSP Neuron Expr. (scRNAseq)","PSP Oligodendrocyte Expr. (scRNAseq)","PSP Astrocyte Expr. (scRNAseq)","PSP Microglia Expr. (scRNAseq)","PSP Max |Δ% Expr.| (scRNAseq proxy)","PSP Max |Log2FC| (scRNAseq)","PSP Significant Cell Types (scRNAseq)","VAD Neuron Expr. (scRNAseq)","VAD Oligodendrocyte Expr. (scRNAseq)","VAD Astrocyte Expr. (scRNAseq)","VAD Microglia Expr. (scRNAseq)","VAD Max |Δ% Expr.| (scRNAseq proxy)","VAD Max |Log2FC| (scRNAseq)","VAD Significant Cell Types (scRNAseq)","SJO Acinar/ductal epithelium Expr. (scRNAseq)","SJO Plasma / B Expr. (scRNAseq)","SJO T cell Expr. (scRNAseq)","SJO Fibroblast Expr. (scRNAseq)","SJO Max |Δ% Expr.| (scRNAseq proxy)","SJO Max |Log2FC| (scRNAseq)","SJO Significant Cell Types (scRNAseq)","DCM Significant Cell-Type Fraction (scRNAseq)","CD Inflamed vs Uninflamed Significant Cell-Type Fraction (scRNAseq)","NSCLC Significant Cell-Type Fraction (scRNAseq)","CRC Significant Cell-Type Fraction (scRNAseq)","UC Significant Cell-Type Fraction (scRNAseq)","CKD Significant Cell-Type Fraction (scRNAseq)","HF Significant Cell-Type Fraction (scRNAseq)","Gastric Significant Cell-Type Fraction (scRNAseq)","RCC Significant Cell-Type Fraction (scRNAseq)","MS Significant Cell-Type Fraction (scRNAseq)","IHD Significant Cell-Type Fraction (scRNAseq)","IPF Significant Cell-Type Fraction (scRNAseq)","COPD Significant Cell-Type Fraction (scRNAseq)","ALS Significant Cell-Type Fraction (scRNAseq)","SLE Significant Cell-Type Fraction (scRNAseq)","RA Significant Cell-Type Fraction (scRNAseq)","CD Significant Cell-Type Fraction (scRNAseq)","FTD Significant Cell-Type Fraction (scRNAseq)","PSP Significant Cell-Type Fraction (scRNAseq)","VAD Significant Cell-Type Fraction (scRNAseq)","SJO Significant Cell-Type Fraction (scRNAseq)","AD Significant Cell-Type Fraction (scRNAseq)","RCC Bulk DE Evidence (bulk)","MS Bulk DE Evidence (bulk)","IHD Bulk DE Evidence (bulk)","IPF Bulk DE Evidence (bulk)","COPD Bulk DE Evidence (bulk)","ALS Bulk DE Evidence (bulk)","SLE Bulk DE Evidence (bulk)","RA Bulk DE Evidence (bulk)","CD Bulk DE Evidence (bulk)","SJO Bulk DE Evidence (bulk)","FTD Bulk DE Evidence (bulk)","VAD Bulk DE Evidence (bulk)","UC Bulk DE Evidence (bulk)","DCM Bulk DE Evidence (bulk)","NSCLC Bulk DE Evidence (bulk)","PSP Bulk DE Evidence (bulk)","ReHeaT DE Evidence HF","RCC Bulk Log2FC (bulk)","MS Bulk Log2FC (bulk)","IHD Bulk Log2FC (bulk)","IPF Bulk Log2FC (bulk)","COPD Bulk Log2FC (bulk)","ALS Bulk Log2FC (bulk)","SLE Bulk Log2FC (bulk)","RA Bulk Log2FC (bulk)","CD Bulk Log2FC (bulk)","SJO Bulk Log2FC (bulk)","FTD Bulk Log2FC (bulk)","VAD Bulk Log2FC (bulk)","UC Bulk Log2FC (bulk)","AD Bulk Log2FC (bulk)","DCM Bulk Log2FC (bulk)","NSCLC Bulk Log2FC (bulk)","PSP Bulk Log2FC (bulk)","T/N Ratio CRC","D/N Ratio UC","T/N Ratio PDAC","Cell Specificity CRC","Cell Specificity UC","Sample Heterogeneity Gastric (proxy)","Tumor RNA Z-Score CRC (TCGA)","Tumor RNA Proxy PDAC (TCGA/GTEx)","Tumor RNA Z-Score Gastric (TCGA)"],Clinical:["OT Max Stage Any","Known Drug","OT Max Stage AD","OT Max Stage HF","OT Max Stage CKD","OT Max Stage CRC","OT Max Stage UC","OT Max Stage PDAC","OT Max Stage Gastric","OT Max Stage NSCLC","OT Max Stage RCC","OT Max Stage DCM","OT Max Stage IHD","OT Max Stage MS","OT Max Stage RA","OT Max Stage SLE","OT Max Stage SJO","OT Max Stage CD","OT Max Stage COPD","OT Max Stage IPF","OT Max Stage ALS","OT Max Stage FTD","OT Max Stage PSP","OT Max Stage VAD","ClinicalTrials.gov Trial AD","ClinicalTrials.gov Trial HF","ClinicalTrials.gov Trial CKD","ClinicalTrials.gov Trial CRC","ClinicalTrials.gov Trial UC","ClinicalTrials.gov Trial PDAC","ClinicalTrials.gov Trial Gastric","CAR-T Clinical"]}},qg=Object.fromEntries(Object.entries(a2).flatMap(([t,a])=>Object.entries(a).flatMap(([s,o])=>o.map(c=>[c,[t,s]]))));function jb(t){return Cb(t)||Eb(t)||Lo(t)||Ww(t)||zo(t)||t===Sb||t==="Literature"||t.startsWith("Preclinical ")||t==="Reactome Pathways"||t==="Therapeutic Direction"||t.startsWith("Direction ")}const Bo="Literature support (proxy)",i2=[["human_genetics","Human genetics"],["patient_samples","Patient samples"],["in_vivo","In vivo"],["in_vitro","In vitro"]];function Ab(t){const a=t.literature_claim_policy_version===2&&!!t.literature_assessment_notice,s=i2.map(([c,u])=>{const p=a?t[`literature_${c}_assessment_status`]:null,f=t[`literature_${c}_score`],g=a&&typeof f=="number"&&Number.isInteger(f)&&f>=0&&f<=2?f:null;return{key:c,label:u,score:g,partial:p==="reviewed_partial"}}),o=s.filter(c=>c.score!==null).length;return{tiers:s,assessed:o,partial:s.some(c=>c.partial),total:o===4?s.reduce((c,u)=>c+u.score,0):null}}function Nb(t){return[...new Set(t.map(a=>a==="Literature"?Bo:a))]}function kb(t){const s=Ab(t).tiers.filter(c=>c.key!=="human_genetics"),o=s.filter(c=>c.score!==null).length;return{tiers:s,assessed:o,partial:s.some(c=>c.partial),total:o?s.reduce((c,u)=>c+(u.score??0),0):null}}function Rb(t){const a=/^literature_(patient_samples|in_vivo|in_vitro)_support$/.exec(t||"");return a?a[1]:null}const Br="retraction_reassessment_required",Tb="Reassessment required after a retracted publication was removed";function Fo(t){if(t==="Known Drug")return"Drug evidence";if(t==="CAR-T Clinical")return"CAR-T phase (any)";if(t.startsWith("OT Max Stage ")){const a=t.slice(13);return a==="Any"?"Stage (any dis.)":`Stage (${a})`}if(t.startsWith("ClinicalTrials.gov Trial "))return`Trial evidence (${t.slice(25)})`;if(t===Db)return"CT.gov programs"}const Db="Clinical programmes (ClinicalTrials.gov, reconciled)";function s2(t,a){const s=t===Db,o=s||t.startsWith("ClinicalTrials.gov Trial ");if(!(!o&&!t.startsWith("OT Max Stage "))&&!(a==null||a===""))return{.25:o&&!s?"Phase I or phase not specified":"Phase I",.5:"Phase II",.75:o?"Phase III":"Phase III or Phase IV trial",1:o?"Phase IV trial":"Approved"}[Number(a)]}function r2(t){return Object.fromEntries(t.metrics.map(a=>[a.metric_name,a.default_weight_present?a.default_weight??0:a.weight??0]))}function Mb(t){return JSON.stringify([t.scoring_policy??null,t.metrics.map(a=>[a.metric_name,a.definition_version,a.default_weight,a.weight,a.normalization_minimum,a.normalization_maximum]).sort((a,s)=>String(a[0]).localeCompare(String(s[0])))])}function l2(t,a){const s=Mb(t);if(a===void 0||a===s)return!0;try{const[o,c]=JSON.parse(a),[u,p]=JSON.parse(s);if(!o||!Array.isArray(c)||!c.every(m=>Array.isArray(m)&&typeof m[0]=="string"))return!1;const f=new Set(p.map(m=>m[0])),g=c.filter(m=>!f.has(m[0])).map(m=>m[0]);if(!g.length)return!1;if(o.missing_state_overrides)for(const m of g)delete o.missing_state_overrides[m];return JSON.stringify(o)===JSON.stringify(u)&&JSON.stringify(c.filter(m=>f.has(m[0])))===JSON.stringify(p)}catch{return!1}}function Fr(t){const a=t.scoring_policy;if(!a?.version||!a.shrinkage||!Array.isArray(a.score_zero)||!Array.isArray(a.exclude_with_shrinkage)||!Array.isArray(a.exclude_without_shrinkage))throw new Error("Dashboard response has no scoring policy; complete the database scoring stage.");return a}function Ob(t,a){return a.score_zero.includes(t)?"zero":a.exclude_without_shrinkage.includes(t)?"excluded":"unknown"}function Lb(t,a,s=a.shrinkage.normalized===!0){if(!(t>0))return 0;const{k:o,n:c}=a.shrinkage,u=Math.pow(t,c),p=Math.pow(o,c);return s?Math.min(1,u*(1+p)/(u+p)):u/(u+p)}function o2(t,a,s){return s.combine.degenerate_columns!=="withheld"||!a.length?new Set:new Set(t.filter(o=>!a.some(c=>(c[o]??0)>0)))}function zb(t,a,s){const o=a.metricStates?.[s];if(o)return o;const c=Fr(t),u=c.missing_state_overrides?.[s];if(u?.precedence==="override_first")return u.state;const p=t.metrics.find(m=>m.metric_name===s),f=p?.profile_column?a.profile.metric_annotations?.[p.profile_column]?.availability:void 0,g=t.disease.missing_data_rules?.states||{};return f&&f!=="present"&&f!=="measured_zero"&&g[f]?f:u?.state??c.unrecorded_state}function si(t){let a=0,s=0;for(const o of t){const c=a+o;s+=Math.abs(a)>=Math.abs(o)?a-c+o:o-c+a,a=c}return a+s}function Ug(t){return si(t.slice().sort((a,s)=>s-a).map((a,s)=>a/((s+1)*(s+1))))}function c2(t){const a=t.filter(c=>c.weight>0&&c.treatment!=="excluded"),s=a.filter(c=>c.treatment==="value"||c.treatment==="zero");if(!a.length)return{value:null,state:"excluded"};if(!s.length)return{value:null,state:"unknown"};const o=Ug(a.map(c=>c.weight));return{value:Ug(s.map(c=>c.weight*(c.value??0)))/o,state:"known"}}function d2(t,a,s,o,c,u={}){const p={};for(const v of Object.keys(t).sort()){const R=c(v);if(!R||!(t[v]>0))continue;const T=a[v]!==void 0;(p[R]||=[]).push({weight:t[v],value:T?a[v]:null,treatment:T?"value":Ob(s(v),o)})}const f={};for(const v of o.pillars){const R=v.budget*(u[v.id]??o.multiplier.default),T=c2(p[v.id]||[]);f[v.id]={...T,state:R>0?T.state:"excluded",weight:R}}const g=o.pillars.filter(v=>f[v.id].state==="known"),m=o.pillars.filter(v=>f[v.id].state==="unknown"),x=si(g.map(v=>f[v.id].weight)),_=si([...g,...m].map(v=>f[v.id].weight)),w=x>0?si(g.map(v=>f[v.id].weight*f[v.id].value))/x:null;return{knownWeight:x,applicableWeight:_,evidenceMean:w,coverage:_>0?x/_:0,pillars:f}}function Gg(t,a,s,o={}){const c={};for(const[u,p]of Object.entries(t)){const f=s(u);f&&p>0&&(c[f]=(c[f]??0)+p)}return Object.fromEntries(Object.entries(t).flatMap(([u,p])=>{const f=s(u),g=a.pillars.find(x=>x.id===f),m=g?g.budget*(o[g.id]??a.multiplier.default):0;return f&&p>0&&m>0?[[u,m*p/c[f]]]:[]}))}function u2(t){const a=t.filter(s=>s!=null);return a.length?si(a)/a.length:null}function p2(t,a,s){if(t.evidenceMean==null||a==null)return{score:null,shrinkage:null};const o=Lb(t.coverage,s);return{score:o*t.evidenceMean+(1-o)*a,shrinkage:o}}function h2(t,a,s,o){if(!a[s])return"Not a Score input with the current weights.";const c=Ob(o,Fr(t));return c==="zero"?"Scores 0 in its pillar: a negative result, not missing evidence.":c==="excluded"?"Not applicable: excluded from its pillar and from coverage.":"Unknown: adds nothing to its pillar; if no column of the pillar is known, the pillar leaves the Score denominator and coverage shrinkage pulls the Score toward the cohort mean."}const f2={search:"",targetClass:""},vr=["No documented route","Predicted tractable","Human modality demonstrated","Indication clinical precedent"],Hg=["Unresolved","Decrease / inhibit","Increase / restore","Context-specific","Conflicting"],m2={disease:["Genetics","Expression","Clinical","Functional (disease)"],dev:["Target Properties","Safety","Competition"]},Ji=t=>Math.round(t*1e3)/1e3;function Bb(t){return t.dashboard_profile_parameter||t.profile_parameter||t.code.toLowerCase()}function Fb(t){return`/dashboards/${Bb(t)}.html`}function ds(t){return t.dashboard_view_keys?.[0]||t.code}function wo(t){const a=t.disease,s=ds(a),o=Bb(a);return[{key:s,label:a.dashboard_title||a.display_name,subtitle:a.dashboard_subtitle||"",profileParam:o,filterIndication:a.dashboard_disease_filter||a.code}]}function Pb(t,a){return wo(t).find(s=>s.key===a)||wo(t)[0]}function g2(t){return t.diseases.map(a=>({value:ds(a),label:a.display_name,category:a.category}))}function Co(t){return Nb(t.metrics.filter(a=>a.profile_column&&!Lo(a.metric_name)&&!zo(a.metric_name)).map(a=>a.metric_name))}function Ue(t,a){const s=t.metrics.find(c=>c.metric_name===a);if(s&&a==="Competitive Whitespace")return{...s,metric_group:"Clinical",short_label:"Landscape"};if(s&&a==="RNA Expression")return{...s,short_label:"RNA DE",definition_name:"Differential-expression evidence (proxy)"};const o=Fo(a);return s&&o?{...s,short_label:o}:s}function pi(t,a){return["Score","Disease Evidence","Developability","Intervention Readiness"].includes(a)?"derived":a==="Therapeutic Direction"?"label":jb(a)?"unscored":"metric"}function ea(t,a){return pi(t,a)==="derived"}function x2(t,a){return Nb(t2(t.disease.dashboard_visible_columns||Co(t)))}function Da(t,a){const s=x2(t).filter(c=>Ue(t,c)&&!n2(c)),o=s.indexOf("Competitive Whitespace");if(o>=0){s.splice(o,1);const c=s.reduce((u,p,f)=>Ue(t,p)?.metric_group==="Clinical"?f:u,-1);s.splice(c>=0?c+1:o,0,"Competitive Whitespace")}return s}function qb(t,a){return r2(t)[a]??0}function b2(t){return Fr(t).shrinkage}function y2(t,a){if(ea(t,a)||["label","unscored"].includes(pi(t,a)))return[null,null];if(qg[a])return qg[a];if(Rb(Ue(t,a)?.profile_column))return["disease","Functional (disease)"];const s=Ue(t,a)?.metric_group||"Other";if(s==="Biology")return["GWAS","ClinVar","Somatic Mutations","Known Drug","Literature","RNA Expression","Affected Pathway","Animal Model"].includes(a)||t.diseases.flatMap(c=>c.source_keys||[c.code]).some(c=>a.includes(c))?["disease","Functional (disease)"]:["dev","Target Properties"];for(const[o,c]of Object.entries(m2))if(c.includes(s))return[o,s];return[null,null]}function Ub(t,a){return Object.fromEntries(Co(t).map(s=>[s,{enabled:!0,weight:ea(t,s)||["label","unscored"].includes(pi(t,s))?null:qb(t,s)}]))}function wr(t,a){const s=Ue(t,a);return s?.scoring_eligible?s.pillar_id??null:null}function _2(t,a,s,o={}){return Object.fromEntries(Gb(t,a,s).flatMap(c=>{const u=s[c],p=u?.weight==null||ea(t,c)||jb(c)||!wr(t,c)?0:u.weight;return p?[[c,p]]:[]}))}function Gb(t,a,s){return Da(t).filter(o=>(Ue(t,o)?.metric_group!=="Score"||o==="Score")&&(o==="Score"||s[o]?.enabled!==!1))}const v2={high:1,moderate:.66,low:.33,unknown:0},w2={approved:1,"phase iii":.8,"phase ii":.6,"phase i":.4,preclinical:.2,none:0};function C2(t,a){if(t==null)return null;if(typeof t=="number")return t;const s=String(t).trim().toLowerCase();if(["","n/a","undefined"].includes(s))return null;if(typeof t=="boolean"||a==="Surface Protein")return t?1:0;if(a==="SM Tractability")return v2[s]??0;if(a==="CAR-T Clinical")return w2[s]??0;const o=parseFloat(s);return Number.isNaN(o)?null:o}function Hb(t,a,s){if(t==null)return null;const{min:o,max:c}=s[a]??{min:0,max:1};return c===o?t>0?1:0:Ji(Math.max(0,Math.min(1,(t-o)/(c-o))))}function E2(t){if(t==null)return"#E8E8E8";const a=Math.max(0,Math.min(1,t));return`rgb(${Math.round(251-35*a)}, ${Math.round(250-29*a)}, ${Math.round(244-162*a)})`}function $g(t,a){const s=t.map(o=>o.encoded[a]).filter(o=>o!=null&&Number.isFinite(o));return s.length?{min:Math.min(...s),max:Math.max(...s)}:{min:0,max:1}}function S2(t,a,s=Ub(t),o={},c=!1){const u=Pb(t,a),p=Co(t),f=Fr(t),g=t.rows.map(({target:j,profile:k,metric_values:H,metric_states:ne},ge)=>{const de={...H};delete de.Literature;for(const S of Object.keys(de))(Lo(S)||zo(S))&&delete de[S];const je=Object.fromEntries(p.map(S=>[S,C2(de[S],S)]));return{geneId:j.gene_symbol,ensemblId:j.ensembl_id||"",synonyms:(j.synonyms||[]).join(" ").toLowerCase(),indications:t.disease.dashboard_disease_filter||t.disease.code,cartClinical:String(de["CAR-T Clinical"]??""),targetClass:(j.target_classes||[]).join(", "),target:j,profile:k,values:de,encoded:je,metricStates:ne??{},scoreCoverage:0,axisRaw:{disease:null,dev:null},axisCoverage:{disease:null,dev:null},rank:ge+1}}),m=Object.fromEntries(p.map(j=>{const k=Ue(t,j),H=k?.normalization_present?k.normalization_minimum:k?.definition_reference_minimum,ne=k?.normalization_present?k.normalization_maximum:k?.definition_reference_maximum;return[j,H!=null&&ne!=null?{min:H,max:ne}:$g(g,j)]})),x=g.filter(j=>!u.filterIndication||j.indications.split(",").map(k=>k.trim()).includes(u.filterIndication)),_=_2(t,a,s),w=j=>wr(t,j),v=Gg(_,f,w,o),R=["disease","dev"],T=j=>Object.keys(v).filter(k=>y2(t,k)[0]===j).sort(),U={disease:T("disease"),dev:T("dev")},C={disease:0,dev:0};for(const j of R)C[j]=U[j].reduce((k,H)=>k+(x.some(ne=>ne.encoded[H]!=null)?v[H]:0),0);const z=new Map;for(const j of g){const k=Object.fromEntries(Object.keys(v).flatMap(H=>{const ne=Hb(j.encoded[H],H,m);return ne==null?[]:[[H,ne]]}));z.set(j,k);for(const H of R){const ne=U[H].filter(S=>k[S]!==void 0),ge=ne.reduce((S,$)=>S+v[$],0),de=ge?Ji(si(ne.map(S=>k[S]*v[S]))/ge):null,je=H==="disease"?"Disease Evidence":"Developability";j.axisRaw[H]=de,j.axisCoverage[H]=C[H]?Ji(Math.min(1,ge/C[H])):0,j.values[je]=j.encoded[je]=de}}const Y=o2(Object.keys(_),x.map(j=>z.get(j)??{}),f),D=Object.fromEntries(Object.entries(_).filter(([j])=>!Y.has(j)));for(const j of g){const k=d2(D,z.get(j)??{},H=>zb(t,j,H),f,w,o);j.scorePillars=k.pillars,j.scoreKnownWeight=k.knownWeight,j.scoreApplicableWeight=k.applicableWeight,j.scoreEvidenceMean=k.evidenceMean,j.scoreCoverage=Ji(k.coverage)}const F=x.map(j=>j.scoreEvidenceMean??null),Z=u2(F);for(const j of g){const k=j.scoreApplicableWeight?(j.scoreKnownWeight??0)/j.scoreApplicableWeight:0,{score:H,shrinkage:ne}=p2({evidenceMean:j.scoreEvidenceMean??null,coverage:k},Z,f);j.scoreShrinkageWeight=ne,j.values.Score=j.encoded.Score=H==null?null:Ji(H)}const B=x.map(j=>j.axisRaw.disease).filter(j=>j!=null).sort((j,k)=>j-k),O=B.length?B.reduce((j,k)=>j+k,0)/B.length:null;for(const j of g){if(j.axisRaw.disease!=null&&O!=null){const $=Lb(j.axisCoverage.disease??0,f,!1);j.values["Disease Evidence"]=j.encoded["Disease Evidence"]=Ji($*j.axisRaw.disease+(1-$)*O)}const k=j.profile,H=a===ds(t.disease),ne=H&&k.readiness_status!=null,ge=ne&&k.readiness_label||"",de=ne?k.readiness_stage_index:null,je=ge==="Not assessed"?null:vr.includes(ge)?vr.indexOf(ge):de==null?null:Math.max(0,Math.min(3,de||0));j.values["Intervention Readiness"]=je==null?"Not assessed":vr[je],j.encoded["Intervention Readiness"]=je;const S=H&&k.direction_call||"Unresolved";j.values["Therapeutic Direction"]=Hg.includes(S)?S:"Unresolved",j.encoded["Therapeutic Direction"]=Math.max(0,Hg.indexOf(S))}for(const j of[...Co(t).filter(k=>ea(t,k)),"Intervention Readiness"])m[j]=$g(g,j);return m.Score={min:0,max:1},{data:t,viewKey:a,view:u,rows:g,stats:m,columns:Gb(t,a,s),weights:Gg(D,f,w,o),cohortMean:O,cohortN:B.length,scoreCohortMean:Z,scoreCohortN:F.filter(j=>j!=null).length,columnWeights:_,withheldColumns:[...Y].sort(),pillars:j2(t,f,D,o,s,a,Y)}}function j2(t,a,s,o,c,u,p){const f=Da(t).filter(_=>wr(t,_)),g=a.pillars.filter(_=>f.some(w=>wr(t,w)===_.id&&s[w]>0)),m=_=>o[_]??a.multiplier.default,x=si(g.map(_=>_.budget*m(_.id)));return a.pillars.map(_=>({id:_.id,label:_.label,budget:_.budget,multiplier:m(_.id),effectiveShare:x>0&&g.includes(_)?_.budget*m(_.id)/x:0,columns:f.filter(w=>wr(t,w)===_.id).map(w=>({column:w,label:Ue(t,w)?.short_label||Ue(t,w)?.definition_name||w,weight:c[w]?.enabled===!1?0:c[w]?.weight??0,defaultWeight:qb(t,w),withheld:p.has(w)}))}))}function Ou(){return{column:"Score",direction:"desc"}}function A2(t,a){return t.column!==a?{column:a,direction:"asc"}:t.direction==="asc"?{column:a,direction:"desc"}:{column:"",direction:"asc"}}function N2(t,a,s){return s.column?a.slice().sort((o,c)=>{const u=pi(t.data,s.column)==="label",p=s.column==="target"?o.geneId.toLowerCase():u?String(o.values[s.column]??""):o.encoded[s.column],f=s.column==="target"?c.geneId.toLowerCase():u?String(c.values[s.column]??""):c.encoded[s.column],g=p==null||p===""||typeof p=="number"&&Number.isNaN(p),m=f==null||f===""||typeof f=="number"&&Number.isNaN(f);if(g||m)return g===m?0:g?1:-1;const x=typeof p=="string"&&typeof f=="string"?p.localeCompare(f):Number(p)-Number(f);return x?x*(s.direction==="asc"?1:-1):u||s.column==="target"?0:o.geneId<c.geneId?-1:o.geneId>c.geneId?1:0}):a.slice()}function Ig(t,a){const s=t.view,o=t.rows.filter(g=>(!s.filterIndication||g.indications.split(",").map(m=>m.trim()).includes(s.filterIndication))&&(!s.requireSurface||g.encoded["Surface Protein"]===1)),c=g=>g.profile.open_targets_association_score,u=new Set(o.slice().sort((g,m)=>{const x=c(g),_=c(m);return x==null?_==null?0:1:_==null?-1:_-x}).slice(0,500).map(g=>g.geneId)),p=a.search.toLowerCase();return{rows:o.filter(g=>u.has(g.geneId)&&(!p||g.geneId.toLowerCase().includes(p)||g.synonyms.includes(p))&&(!a.targetClass||g.targetClass.includes(a.targetClass))),total:Math.min(500,o.length)}}function dp(t,a,s){const o=t.data,c=zb(o,a,s),u=t.withheldColumns.includes(s)?"Withheld for this disease: no target in the cohort has a nonzero value, so the column is not scored here.":h2(o,t.weights,s,c),p=Ue(o,s),f=Rb(p?.profile_column);if(f)return{state:c,why:c==="assessed_none"?"The completed literature search retained no eligible, target-confirmed study in this tier: a searched negative, scored 0.":a.profile[`literature_${f}_assessment_status`]===Br?`${Tb}.`:"Not assessed: at least one retained source is unresolved and no supporting group has been confirmed.",note:u};const g=Fr(o).missing_state_overrides?.[s];if(g&&g.state===c)return{state:c,why:g.explanation,note:u};if(s===Bo)return{state:"not_assessed",why:`${kb(a.profile).assessed}/3 non-genetic tier scores known.`,note:"Display-only summary; the Score uses the three literature tier inputs."};const m=o.disease.missing_data_rules.states||{},x=p?.profile_column?a.profile.metric_annotations?.[p.profile_column]:void 0;return c==="not_assessed"&&x?.availability==="not_assessed"&&x.missing_data_explanation?{state:c,why:x.missing_data_explanation,note:[x.missing_data_note,u].filter(Boolean).join(" ")}:x?.availability!==c||!m[c]?{state:c,why:"No assessment is recorded for this target and metric.",note:u}:{state:c,why:x?.missing_data_explanation||m[c]?.blurb||"",note:[x?.missing_data_note,u].filter(Boolean).join(" ")}}const $b=Qn().finite().min(0).max(100),Ib=Qn().finite().min(0).max(2),Lu=xt({column:st(),direction:Qw(["asc","desc"])}).strict(),up=xt({settings:kr(xt({enabled:vo().optional(),weight:$b.nullable().optional()}).strict()),multipliers:kr(Ib),filters:xt({search:st(),targetClass:st()}).strict(),sort:Lu.nullable(),page:Qn().int().min(1),axes:xt({x:st(),y:st()}).strict(),weightsOpen:vo(),details:Kw("kind",[xt({kind:Pg("target"),key:st()}).strict(),xt({kind:Pg("axis"),key:st()}).strict()]).nullable(),policy:st().optional()}).strict(),k2=xt({settings:kr(xt({enabled:vo().optional(),weight:$b.nullable().optional()}).strict()).optional(),multipliers:kr(Ib).optional(),filters:xt({search:st().optional(),targetClass:st().optional()}).strict().optional(),sort:Lu.nullable().optional(),pairSort:Lu.optional(),page:Qn().int().min(1).optional(),axes:xt({x:st().optional(),y:st().optional()}).strict().optional(),weightsOpen:vo().optional(),details:up.shape.details.optional()}).strict().refine(t=>Object.keys(t).length>0,"Dashboard patch cannot be empty"),Vb=kr(up),R2=xt({route:st().regex(/^\/(?:dashboards|targets)\/[A-Za-z0-9_.-]+(?:\?[^#]*)?(?:#.*)?$/).optional(),dashboards:Vb.optional(),dashboardPatch:k2.optional()}).strict().refine(t=>t.route!==void 0||t.dashboards!==void 0||t.dashboardPatch!==void 0,"App state cannot be empty");function Yb(t){const a=new URL(t,"https://target-atlas.local"),s=a.pathname.match(/^\/dashboards\/([A-Za-z0-9_.-]+)\.html$/);if(!s)return null;if(a.searchParams.get("view")==="pairs")return`${s[1]}:pairs`;const c=a.searchParams.get("ind");return c?`${s[1]}:ind:${c}`:`${s[1]}:main`}function T2(t,a){return up.parse({...t,...a,settings:a.settings?{...t.settings,...Object.fromEntries(Object.entries(a.settings).map(([s,o])=>[s,{...t.settings[s],...o}]))}:t.settings,multipliers:a.multipliers?{...t.multipliers,...a.multipliers}:t.multipliers,filters:a.filters?{...t.filters,...a.filters}:t.filters,axes:a.axes?{...t.axes,...a.axes}:t.axes})}function D2(t,a){const s=Yb(t);return s?(as.set(o=>({...o,[s]:T2(o[s]??Eo(),a)})),!0):!1}function au(t,a,s){const o=new Set(Da(t).filter(p=>p==="Score"||Ue(t,p)?.metric_group!=="Score")),c=Eo(),u=(p,f)=>o.has(p)?p:o.has(f)?f:"Score";return{...s,settings:Object.fromEntries(Object.entries(s.settings).filter(([p])=>o.has(p))),sort:s.sort&&!["","target"].includes(s.sort.column)&&!o.has(s.sort.column)?Ou():s.sort,axes:{x:u(s.axes.x,c.axes.x),y:u(s.axes.y,c.axes.y)},details:s.details?.kind==="axis"&&!o.has(s.details.key)?null:s.details}}function Eo(){return{settings:{},multipliers:{},filters:{...f2},sort:null,page:1,axes:{x:"Competitive Whitespace",y:"Score"},weightsOpen:!1,details:null}}const as=Xw("target-atlas:dashboards:database-policy-v2",{},Vb);function pp(t){return/timed? out|timeout|statement timeout/i.test(t.message)?"The request took too long. Try again.":/failed to fetch|network|load failed/i.test(t.message)?"The local app could not be reached. Check that it is running and try again.":"The data could not be loaded. Try again."}class M2 extends A.Component{state={error:null};static getDerivedStateFromError(a){return{error:a instanceof Error?a:new Error(String(a))}}componentDidUpdate(a){this.state.error&&a.resetKey!==this.props.resetKey&&this.retry()}retry=()=>{this.props.onReset(),this.setState({error:null})};render(){const{error:a}=this.state;return a?r.jsxs("main",{className:"atlas-page-state",role:"alert",children:[r.jsx("h1",{children:"This page could not be loaded"}),r.jsx("p",{children:pp(a)}),r.jsx("p",{className:"atlas-page-state-detail",children:a.message}),r.jsxs("div",{className:"atlas-page-state-actions",children:[r.jsx("button",{type:"button",onClick:this.retry,children:"Retry"}),r.jsx(tn,{to:"/dashboards/ad.html",children:"Back to the dashboard"})]})]}):this.props.children}}const Rr="Target Atlas";function O2(t){return t?t.replace(/^Target Atlas\b/,Rr):Rr}function Zb(t){return t.replace(/\s*—\s*/g," | ")}function L2(){return r.jsxs("div",{className:"atlas-loading-table",children:[r.jsx("div",{className:"atlas-loading-table-head",children:Array.from({length:27},(a,s)=>r.jsx("span",{children:r.jsx("i",{className:"atlas-placeholder"})},s))}),Array.from({length:14},(a,s)=>r.jsx("div",{className:"atlas-loading-table-row",children:Array.from({length:27},(o,c)=>r.jsx("span",{children:r.jsx("i",{className:"atlas-placeholder"})},c))},s))]})}function z2(){return r.jsxs("div",{className:"atlas-loading-scatter",children:[r.jsxs("div",{className:"atlas-loading-scatter-head",children:[r.jsx("span",{className:"atlas-placeholder atlas-loading-subtitle"}),r.jsxs("div",{className:"atlas-loading-controls",children:[r.jsx("span",{className:"atlas-placeholder atlas-loading-control wide"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-control wide"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-control"})]}),r.jsx("span",{className:"atlas-placeholder atlas-loading-line"})]}),r.jsxs("div",{className:"atlas-loading-plot",children:[r.jsx("span",{className:"atlas-placeholder atlas-loading-axis-y"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-axis-x"}),r.jsx("div",{className:"atlas-loading-plot-grid"})]})]})}function B2({mode:t="dashboard"}){const a=t==="scatter"?"Loading the 2×2 view…":"Loading target evidence…";return r.jsxs("main",{className:`atlas-loading atlas-loading-dashboard atlas-loading-${t}`,"aria-busy":"true","aria-label":a,"data-loading-view":t,children:[r.jsxs("header",{className:"atlas-loading-dashboard-header",children:[r.jsxs("h1",{children:[Rr," ",r.jsx("span",{className:"atlas-placeholder atlas-loading-heading","aria-hidden":"true"})]}),r.jsx("p",{className:"atlas-sr-only",role:"status",children:a}),r.jsxs("div",{"aria-hidden":"true",children:[r.jsxs("div",{className:"atlas-loading-controls",children:[r.jsx("span",{className:"atlas-placeholder atlas-loading-control search"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-control"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-control"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-legend"})]}),r.jsx("div",{className:"atlas-loading-filters",children:Array.from({length:3},(s,o)=>r.jsxs("div",{className:"atlas-loading-filter",children:[r.jsx("span",{className:"atlas-placeholder atlas-loading-filter-label"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-control"})]},o))})]})]}),r.jsx("div",{className:"atlas-loading-dashboard-content","aria-hidden":"true",children:t==="scatter"?r.jsx(z2,{}):r.jsxs(r.Fragment,{children:[r.jsx(L2,{}),r.jsxs("div",{className:"atlas-loading-pager",children:[r.jsx("span",{className:"atlas-placeholder"}),r.jsx("span",{className:"atlas-placeholder"}),r.jsx("span",{className:"atlas-placeholder"})]})]})})]})}function F2(){return r.jsxs("main",{className:"atlas-loading atlas-loading-profile","aria-busy":"true","aria-label":"Loading target profile","data-loading-view":"profile",children:[r.jsx("div",{className:"atlas-loading-topbar",children:r.jsxs("div",{className:"atlas-loading-profile-width",children:[r.jsx("span",{className:"atlas-loading-brand",children:"Target Atlas"}),r.jsxs("div",{className:"atlas-loading-controls","aria-hidden":"true",children:[r.jsx("span",{className:"atlas-placeholder atlas-loading-control"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-control"})]})]})}),r.jsxs("header",{className:"atlas-loading-hero atlas-loading-profile-width",children:[r.jsx("p",{className:"atlas-sr-only",role:"status",children:"Loading target profile…"}),r.jsxs("div",{"aria-hidden":"true",children:[r.jsx("span",{className:"atlas-placeholder atlas-loading-gene"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-protein"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-identifiers"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-aliases"})]})]}),r.jsxs("div",{className:"atlas-loading-profile-content","aria-hidden":"true",children:[r.jsxs("div",{className:"atlas-loading-nav",children:[r.jsx("span",{className:"atlas-placeholder atlas-loading-nav-heading"}),Array.from({length:14},(t,a)=>r.jsxs("div",{className:"atlas-loading-nav-card",children:[r.jsx("span",{className:"atlas-placeholder atlas-loading-nav-icon"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-line"})]},a))]}),r.jsxs("div",{className:"atlas-loading-overview",children:[r.jsxs("div",{className:"atlas-loading-overview-row heading",children:[r.jsx("span",{className:"atlas-placeholder"}),r.jsx("span",{className:"atlas-placeholder"})]}),Array.from({length:3},(t,a)=>r.jsxs("div",{className:"atlas-loading-overview-row",children:[r.jsx("span",{className:"atlas-placeholder"}),r.jsx("span",{className:"atlas-placeholder"})]},a))]}),r.jsxs("div",{className:"atlas-loading-section",children:[r.jsx("div",{className:"atlas-loading-section-header",children:r.jsx("span",{className:"atlas-placeholder atlas-loading-subtitle"})}),r.jsxs("div",{className:"atlas-loading-section-body",children:[r.jsx("span",{className:"atlas-placeholder atlas-loading-line long"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-line long"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-line"}),r.jsx("span",{className:"atlas-placeholder atlas-loading-line long"})]})]}),Array.from({length:3},(t,a)=>r.jsx("div",{className:"atlas-loading-section",children:r.jsx("div",{className:"atlas-loading-section-header",children:r.jsx("span",{className:"atlas-placeholder atlas-loading-subtitle"})})},a))]})]})}const P2="phylo-app-request",q2="phylo-app-response",U2=3e4,G2="app-data-changed",zu="source/public/";function Kb(t){return typeof t=="object"&&t!==null}function H2(t,a){return Kb(t)&&t.type===q2&&t.requestId===a&&typeof t.ok=="boolean"}function Pr(){return window.parent!==window}function $2(t){const a=s=>{s.source===window.parent&&Kb(s.data)&&s.data.type===G2&&t()};return window.addEventListener("message",a),()=>window.removeEventListener("message",a)}function Qb(t,a,s){if(t!=="app.getFileUrl"&&t!=="app.query")return Promise.reject(new Error("Unsupported Phylo app operation"));if(!Pr())return Promise.reject(new Error("Phylo app bridge is unavailable outside an embedded app"));const o=crypto.randomUUID(),c=window.parent;return new Promise((u,p)=>{const f=()=>{window.clearTimeout(x),window.removeEventListener("message",g),s?.removeEventListener("abort",m)},g=_=>{if(!(_.source!==c||!H2(_.data,o))){if(f(),_.data.ok){u(_.data.data);return}p(new Error(_.data.error||"Phylo app request failed"))}},m=()=>{f(),p(new DOMException("The request was aborted","AbortError"))},x=window.setTimeout(()=>{f(),p(new Error("Phylo app request timed out"))},U2);if(window.addEventListener("message",g),s?.addEventListener("abort",m,{once:!0}),s?.aborted){m();return}c.postMessage({type:P2,requestId:o,operation:t,payload:a},"*")})}async function Xb(t){if(!t||t.startsWith("/")||t.split("/").includes(".."))throw new Error("Invalid app file path");return Pr()?Qb("app.getFileUrl",{path:t}):`/${t.startsWith(zu)?t.slice(zu.length):t}`}async function I2(t){const a=Array.from(t.matchAll(/url\((['"]?)\/(fonts\/[^)'"\s]+)\1\)/g)).map(u=>u[2]),s=Array.from(new Set(a));if(s.length===0)return t;const o=await Promise.all(s.map(async u=>[u,await Xb(`${zu}${u}`)])),c=new Map(o);return t.replace(/url\((['"]?)\/(fonts\/[^)'"\s]+)\1\)/g,(u,p,f)=>{const g=c.get(f);return g?`url("${g}")`:u})}function hp(t){const[a,s]=A.useState(t);return A.useEffect(()=>{let o=!1;return I2(t).then(c=>{o||s(c)}).catch(()=>{o||s(t)}),()=>{o=!0}},[t]),a}function Cn(t){return t.replace(/(https?:\/\/[^\s<>]+)|\b(indication)(s?)\b/gi,(a,s,o,c)=>s||(o===o.toUpperCase()?"DISEASE":o[0]===o[0].toUpperCase()?"Disease":"disease")+(c?c==="S"?"S":"s":""))}function Vg(t){const a={mdash:"—",ndash:"–",amp:"&",quot:'"',apos:"'",nbsp:" ",times:"×",lt:"<",gt:">","#39":"'","#x27":"'"};return Cn(t.replace(/&([a-z]+|#39|#x27);/gi,(s,o)=>a[o.toLowerCase()]??s))}function V2({data:t,viewKey:a,filters:s,onFiltersChange:o,onViewChange:c,scatter:u,onScatterChange:p,onOpenWeights:f,total:g,weightsOpen:m=!1}){const x=A.useRef(null);A.useEffect(()=>{const D=x.current,F=D?.parentElement;if(!D||!F)return;const Z=()=>F.style.setProperty("--dashboard-header-height",`${D.getBoundingClientRect().height}px`);Z();const B=new ResizeObserver(Z);return B.observe(D),()=>{B.disconnect(),F.style.removeProperty("--dashboard-header-height")}},[]);const _=Pb(t,a),w=O2(Vg(_?.label||""));A.useEffect(()=>{document.title=Zb(w)},[w]);const v=new Map;for(const{target:D}of t.rows)for(const F of(D.target_classes??[]).flatMap(Z=>Z.split(",")).map(Z=>Z.trim()).filter(Boolean))v.set(F,(v.get(F)||0)+1);const R=[...v].sort((D,F)=>F[1]-D[1]).map(([D])=>D),T={ALS:"ALS",PDAC:"PDAC",IHD:"Ischemic Heart Disease (MI/CAD)"},U=g2(t).map(D=>({...D,label:T[D.value]||D.label})),C=[...new Set(U.map(D=>D.category))],z=(D,F)=>o({...s,[D]:F}),Y=_?.requireSurface?"cell surface targets":"targets";return r.jsxs("div",{className:"dashboard-header",ref:x,children:[r.jsxs("div",{className:"dashboard-title-row",children:[r.jsx("h1",{children:w}),r.jsx("div",{className:"stats-bar",children:r.jsxs("div",{className:"stat",children:[r.jsx("span",{className:"stat-val",children:g})," ",Y]})})]}),r.jsxs("div",{className:"dashboard-toolbar",children:[r.jsxs("div",{className:"dashboard-copy",children:[r.jsxs("p",{className:"dashboard-disclaimer",role:"note","aria-label":"Beta disclaimer",children:[r.jsxs("span",{className:"dashboard-disclaimer-line",children:[r.jsx("strong",{children:"Target Atlas is in beta."})," ","Data are sourced and reviewed using AI agents, with expert input."]})," ",r.jsxs("span",{className:"dashboard-disclaimer-line",children:["Errors may remain. Help us improve by reporting issues to"," ",r.jsx("a",{href:"mailto:support@phylo.bio",children:"support@phylo.bio"}),"."]})]}),r.jsx("div",{className:"subtitle",children:Vg(_?.subtitle||"")})]}),r.jsxs("div",{className:"controls",children:[r.jsxs("div",{className:"controls-row",children:[r.jsx("input",{className:"search-box",id:"searchBox","aria-label":"Search targets or synonyms",placeholder:"Search targets or synonyms...",value:s.search,onChange:D=>z("search",D.target.value)}),r.jsxs("button",{className:`col-options-btn${m?" active":""}`,id:"colOptionsBtn",title:"Column Weights",onClick:f,children:[r.jsx("svg",{viewBox:"0 0 20 20",children:r.jsx("path",{d:"M17.14 8.43l-1.39-.23a5.78 5.78 0 00-.59-1.43l.84-1.12a.5.5 0 00-.05-.65l-1.97-1.97a.5.5 0 00-.65-.05l-1.12.84a5.78 5.78 0 00-1.43-.59l-.23-1.39a.5.5 0 00-.49-.41H7.47a.5.5 0 00-.49.41l-.23 1.39c-.51.13-1 .33-1.43.59l-1.12-.84a.5.5 0 00-.65.05L1.58 5a.5.5 0 00-.05.65l.84 1.12c-.26.44-.46.92-.59 1.43l-1.39.23a.5.5 0 00-.41.49v2.78c0 .24.17.44.41.49l1.39.23c.13.51.33 1 .59 1.43l-.84 1.12a.5.5 0 00.05.65l1.97 1.97a.5.5 0 00.65.05l1.12-.84c.44.26.92.46 1.43.59l.23 1.39a.5.5 0 00.49.41h2.78a.5.5 0 00.49-.41l.23-1.39c.51-.13 1-.33 1.43-.59l1.12.84a.5.5 0 00.65-.05l1.97-1.97a.5.5 0 00.05-.65l-.84-1.12c.26-.44.46-.92.59-1.43l1.39-.23a.5.5 0 00.41-.49V8.92a.5.5 0 00-.41-.49zM8.86 13a3.14 3.14 0 110-6.28 3.14 3.14 0 010 6.28z"})}),"Column Weights"]}),r.jsxs("button",{className:`scatter-btn${u?" active":""}`,id:"scatterBtn","aria-pressed":u,title:u?"Return to the disease dashboard.":"Plot the active cohort as weighted average score (Y) versus competitive whitespace (X).",onClick:()=>p(!u),children:[r.jsxs("svg",{className:"toggle-icon-plot",viewBox:"0 0 20 20","aria-hidden":"true",children:[r.jsx("path",{d:"M3 3v14h14",strokeLinecap:"round"}),r.jsx("circle",{cx:"7.5",cy:"12.5",r:"1.6",fill:"currentColor",stroke:"none"}),r.jsx("circle",{cx:"12",cy:"7.5",r:"1.6",fill:"currentColor",stroke:"none"}),r.jsx("circle",{cx:"15.5",cy:"12",r:"1.6",fill:"currentColor",stroke:"none"})]}),r.jsxs("svg",{className:"toggle-icon-dash",viewBox:"0 0 24 24","aria-hidden":"true",children:[r.jsx("rect",{x:"4",y:"5",width:"16",height:"14",rx:"1.5"}),r.jsx("path",{d:"M4 10h16M4 14h16M9 5v14M15 5v14"})]}),r.jsx("span",{id:"scatterBtnLabel",children:u?"Dashboard":"2×2 View"})]}),r.jsxs("div",{className:"legend-bar",children:[r.jsx("span",{children:"0"}),r.jsx("div",{className:"legend-gradient"}),r.jsx("span",{children:"1"})]})]}),r.jsxs("div",{className:"filter-dropdowns",children:[r.jsxs("div",{className:"filter-group disease-filter",children:[r.jsx("label",{className:"filter-label",htmlFor:"indicationFilter",children:"Disease:"}),r.jsx("select",{className:"filter-select",id:"indicationFilter","aria-label":"Disease",value:a,onChange:D=>c(D.target.value),children:C.map(D=>r.jsx("optgroup",{label:D,children:U.filter(F=>F.category===D).map(F=>r.jsx("option",{value:F.value,title:F.title,children:F.label},F.value))},D))})]}),r.jsxs("div",{className:"filter-group protein-class-filter",children:[r.jsx("label",{className:"filter-label",htmlFor:"targetClassFilter",children:"Protein Class:"}),r.jsxs("select",{className:"filter-select",id:"targetClassFilter","aria-label":"Protein Class",value:s.targetClass,onChange:D=>z("targetClass",D.target.value),children:[r.jsx("option",{value:"",children:"All"}),R.map(D=>r.jsx("option",{value:D,children:D},D))]})]})]})]})]})]})}function Dt(t){return Cn(String(t??""))}const mt=(t,a,s)=>({meaning:t,interpretation:a,source:s}),Yg={[Bo]:mt("Display-only sum of the known non-genetic literature tier scores (proxy, 0–6).",["Patient samples, in vivo and in vitro are scored as three separate Score inputs; this sum is not scored.","Each tier scores 0 = retained studies assessed, none with direct support; 1 = one independent supporting group; 2 = two or more.","Higher = more supporting evidence, not proven efficacy."],"Target Atlas literature review · source-assessed studies on the target profile."),Score:mt("Evidence score (proxy, 0–1).",["Pillars; unknown pillars excluded (shrunk to mean); negatives score 0."],"Target Atlas · column sources."),GWAS:mt("Genetic association (Open Targets): the Open Targets genetic-association score for this target and disease (0–1), recomputed from eligible evidence.",["Combines GWAS credible sets assigned by locus-to-gene, ClinVar germline records, gene burden, UniProt variants and Orphanet with the Open Targets method. It is not a GWAS-only score, a p-value or an effect size.","Only the disease and its reviewed subtypes count; other descendant diseases and evidence failing study, credible-set or ClinVar eligibility are excluded (see the profile).","Blank: examined and none found only where the disease scope holds an eligible genome-wide association study; otherwise not covered."],"Open Targets Platform 26.09 · genetic_association evidence, recomputed by Target Atlas."),"Known Drug":mt("Drug-association evidence for this target in the selected disease (0–1).",["Higher = stronger Open Targets drug evidence.","This is an association score; it does not identify a clinical phase or demonstrate efficacy."],"Open Targets Platform / ChEMBL."),"CAR-T Clinical":mt("Highest recorded CAR-T development stage for this target, across all diseases.",["CAR-T programs only; other drug modalities are excluded.","Hover a cell for the recorded stage. Colors run from none / preclinical to approved.","A stage in another disease does not establish benefit in the selected disease.","Context only; excluded from ranking weights to avoid counting programs twice."],"ClinicalTrials.gov · Phylo-curated CAR-T records."),"Competitive Whitespace":mt("How few clinical or approved competitors are recorded (proxy, 0–1).",["Higher = fewer distinct drugs and sponsors; 1 = none recorded.","Measures competition, not therapeutic potential. Default ranking weight is zero."],"Open Targets / ChEMBL and ClinicalTrials.gov."),"AD Mech Breadth":mt("Number of Alzheimer’s mechanism families linked to this target.",["Includes direct evidence and contextual/proxy assignments.","More families means broader coverage, not stronger support. Hover a cell to see the families."],"Target Atlas AD mechanism map · supporting references on the target profile."),"AD Mech Direct Count":mt("Number of Alzheimer’s mechanism families with direct evidence for this target.",["Contextual/proxy assignments are excluded.","Hover a cell to see the supported families."],"Target Atlas AD mechanism map · supporting references on the target profile."),"AD Atlas Max |Effect|":mt("Largest absolute reported effect among significant AD atlas results for this target.",["Effect scales differ between studies; values are not harmonized fold-changes."],"Published AD atlas result tables · Mathys/Boix/Akay 2024 and ROSMAP AD/Aging Brain Atlas PFC."),"Genetic Constraint":mt("Tolerance to loss-of-function variants, measured by LOEUF.",["Higher = greater tolerance in population genetics data.","This is safety context; it does not establish that inhibiting the target is safe."],"gnomAD v2.1.1 via Open Targets Platform."),"Gene Essentiality":mt("A measure of how rarely cell lines depend on this gene.",["Higher = less essential across the tested cell lines.","Cell-line results do not establish safety in healthy tissues. Blank = no source-backed value."],"DepMap / Broad Institute via Open Targets Platform."),"Tissue Specificity":mt("How restricted expression is across tissues (Tau, 0–1).",["Higher = expression concentrated in fewer tissues.","Tissue restriction alone does not establish safety."],"Human Protein Atlas / GTEx via Open Targets Platform.")},Y2=["Open Targets Platform","Open Targets","ClinicalTrials.gov","CELLxGENE Census","CELLxGENE","Expression Atlas","GEO","Genebass","ClinGen","ClinVar","GWAS Catalog","DepMap","Human Protein Atlas","HPA","GTEx","UniProt","gnomAD","Reactome","STRING","Agora","IMPC","MGI","ChEMBL","CPTAC","TCGA","KPMP","ReHeaT","ROSMAP","ArrayExpress","CZI"];function Zg(t){if(t.startsWith("AD Atlas "))return"Published AD atlas result tables · Mathys/Boix/Akay 2024 and ROSMAP AD/Aging Brain Atlas PFC.";if(t.includes("(scRNAseq)")||t.includes("(scRNAseq proxy)"))return{MS:"GEO GSE118257 · Jäkel et al. 2019",RA:"GEO GSE243917 · Zhang et al. 2024",CD:"ArrayExpress E-MTAB-16999 · IBDverse",PDAC:"GEO GSE202051 · Hwang et al. 2022"}[t.split(" ")[0]]||"CELLxGENE Census · study and analysis details on the target profile.";if(t==="Sample Heterogeneity Gastric (proxy)")return"GEO GSE183904 · Kumar et al. 2022."}function Kg(t,a=""){if(Yg[t])return Yg[t];if(t.endsWith("Bulk DE Evidence (bulk)")||t==="ReHeaT DE Evidence HF")return mt("Significance-aware bulk differential-expression magnitude (0–1).",["0 when adjusted P > 0.05 or |log2FC| < 0.25; otherwise |log2FC| capped at 1, so a significant 2-fold change earns full credit.","Direction is not used; the signed fold-change is shown in the bulk Log2FC column.","Gray = the gene was not measured in this experiment. The experiment’s study design has not been audited."],t==="ReHeaT DE Evidence HF"?"ReHeaT heart-failure meta-analysis (Ramirez Flores et al. 2021).":"GEO / Expression Atlas bulk RNA-seq or microarray experiment · accession in the column description.");if(t.endsWith("Significant Cell-Type Fraction (scRNAseq)"))return mt("Share of tested cell types with significant donor-level differential expression (0–1).",["Significant = adjusted P ≤ 0.05 and |log2FC| ≥ 0.25 within a cell type, in either direction. Hover a cell for k of n and the up/down split.","Fixed 0–1 scale, not rescaled to the cohort maximum, so one marginal call no longer earns full credit in a small atlas.","Gray = no valid test: not in the dataset, too sparse to test, or a withheld design (disease and control donors from different studies)."],Zg(t)||"CELLxGENE Census · study and analysis details on the target profile.");if(t.startsWith("OT Max Stage ")){const m=t.slice(13);return mt(`Max clinical stage — curated from Open Targets and ClinicalTrials.gov: the highest development stage reached by a drug targeting this gene ${m==="Any"?"across all diseases":`in ${m}`}. Historical precedent, not evidence of efficacy.`,[m==="Any"?"Includes the selected disease. Scored in the Clinical pillar beside the disease-specific phase (lower column weight); see the weights panel.":`Only phase records attributable to ${m}. Scored in the Clinical pillar; any-disease precedent carries a lower column weight.`,"0.25 = Phase I; 0.50 = Phase II; 0.75 = Phase III, or a Phase 4 trial without an approval for this disease (Open Targets' definition); 1 = an approval record (the historical maximum stage). The profile names the record, marks approvals found only in DailyMed/TTD, and shows Open Targets' own value next to this one.",m==="Any"?"Counts only drugs whose own mechanism names this target (single protein, selectivity group, cited drug-bound complex or family member, or actionable fusion component). Trials stopped for efficacy or safety, failed programmes and withdrawn drugs count at their stage; the profile annotates them.":"Counts only drugs whose own mechanism names this target (single protein, selectivity group, cited drug-bound complex or family member, or actionable fusion component), and only trials whose registered record names the drug. Family-level candidates, label-mention or diagnostic approvals, and symptom, procedure, comorbidity or drug-interaction studies are shown on the profile but not counted. Trials stopped for efficacy or safety, failed programmes and withdrawn drugs count at their stage and are annotated.","A programme Open Targets lacks counts at its trial phase when the ClinicalTrials.gov reconciliation resolves it to this target through a credited mechanism or a cited agent.","Gray = the cell’s recorded state: a reconciled programme that cannot be verified (unknown), or searched with no programme found. A phase indicates development progress, not treatment success."],"Open Targets Platform · drug and clinical-candidate records.")}if(t==="Clinical programmes (ClinicalTrials.gov, reconciled)")return mt("Highest phase of ClinicalTrials.gov programmes resolved to this target in this disease, including programmes Open Targets does not list.",["0.25 = Phase I; 0.50 = Phase II; 0.75 = Phase III; 1 = Phase IV trial (not an approval).","Unscored display column. Verified programmes Open Targets lacks also set the scored stage at their trial phase; unverified ones make a blank stage unknown rather than a searched negative."],"ClinicalTrials.gov API v2 · reconciled to targets by ChEMBL drug synonyms, cited investigational agents and registry records.");if(t.startsWith("ClinicalTrials.gov Trial "))return mt(`Trial evidence for this target in ${t.slice(25)}, scored by the highest reported phase.`,["0.25 = Phase I or a confirmed trial with no phase; 0.50 = Phase II; 0.75 = Phase III; 1 = Phase IV.","Gray = no matching trial record joined; this does not rule out other trials. This is not a trial count or evidence of efficacy."],"ClinicalTrials.gov · matched trial IDs from Open Targets known-drug records.");const s=a.split(new RegExp("(?<=[.!?])\\s+(?=[A-Z])")).filter(Boolean),o=a.match(/\bSources?:\s*(.+)/i)?.[1],c=Y2.filter(m=>`${a} ${t}`.includes(m)),u=o?o.split(new RegExp("(?<=[.!?])\\s+(?=[A-Z])"))[0]:Zg(t)||c.filter(m=>!c.some(x=>x!==m&&x.includes(m))).map(m=>m==="CZI"?"CELLxGENE Census":m).join(" / ")||"Not specified in the loaded metric definition; see the target profile.",p=s.filter(m=>!/^(?:Sources?:|As of |CORRECTED |Policy )/i.test(m)),f=p[0]||t,g=p.slice(1,3);return{meaning:f,interpretation:g,source:u,details:a}}const Z2=new RegExp("(?<=[.!?])\\s+(?=[A-Z])");function Wb(t,a){if(t==="RNA Expression")return"Open Targets disease differential-expression evidence (proxy, 0–1), not RNA abundance or a fold-change.";if(t==="OT Max Stage Any")return"Highest historical clinical stage across any disease for a drug acting on this target; not evidence of efficacy.";const s=a?.hover_summary?.trim();if(s)return s;const o=a?.description||"",c=o.split(Z2).find(Boolean)?.trim()||t;return/\bproxy\b/i.test(`${t} ${o}`)&&!/\bproxy\b/i.test(c)?c.replace(/[.!?]?$/,u=>` (proxy)${u}`):c}const K2=/\d{4}-\d{2}(?:-\d{2})?/;function Q2(t){return t.match(/\b(?:as of|fetched|queried|retrieved|refreshed|recomputed|generated|cached|retained fetch|release|implementation|Census)\s+(\d{4}-\d{2}(?:-\d{2})?)/i)?.[1]??null}const X2={Score:"Computed by Target Atlas from the column sources","Intervention Readiness":"Open Targets tractability and clinical-candidate records","Therapeutic Direction":"Target Atlas therapeutic-direction rubric","Clinical programmes (ClinicalTrials.gov, reconciled)":"ClinicalTrials.gov API v2","AD Atlas DEG Support":"Mathys/Boix/Akay 2024 AD multiregion atlas"};function W2(t,a){if(!/ Bulk (?:DE Evidence|Log2FC) \(bulk\)$/.test(t))return null;const s=a.match(/\bSource(?: accession)?:?\s+(E-[A-Z]+-\d+|GSE\d+|10\.\d{4,}\/[^\s(;,]+)/)?.[1];return s?s.startsWith("GSE")?`GEO ${s}`:s.startsWith("E-")?`Expression Atlas ${s}`:`Published study, doi:${s}`:null}function iu(t){let a=t.replace(/\s*\((?:[^()]*(?:\d{4}-\d{2}|\b(?:scripts|data)\/)[^()]*)\)/g,"").replace(/[;,]?\s*\b(?:scripts|data)\/[^\s;,)]+/g,"").replace(/[;,]?\s*\b(?:rule|method)\s+[\w.-]*\d[\w.-]*/gi,"").replace(/[;,]?\s*(?:(?:evidence |counts |payloads |panel )?(?:fetched|queried|retrieved|refreshed|cached|read)|as of|retained fetch|analysis as of)\s+\d{4}-\d{2}(?:-\d{2})?(?:\s*\(UTC\))?/gi,"").replace(/\s*\([^()]*\.json\)/g,"").replace(/\s*·\s*study and analysis details on the target profile/,"").replace(/\s{2,}/g," ").replace(/^[\s;,.·]+|[\s;,.·]+$/g,"").trim();return/^Not specified/.test(a)?"Not specified in the metric definition":(a.length>100&&a.includes("; ")&&(a=a.split("; ")[0]),a.length>100&&(a=`${a.slice(0,100).replace(/[\s,;(]+\S*$/,"")}…`),a)}function J2(t,a){const s=a?.description||"",o=a?.source_release?.trim(),c=a?.source_as_of?String(a.source_as_of).slice(0,10):null,u=(o?iu(o):null)||X2[t]||W2(t,s)||iu(Kg(t,s).source)||iu(Kg(t,s.replace(/\bSources?:[^]*$/i,"")).source)||"Not specified in the metric definition",p=c||(o?null:Q2(s));return a?.source_provenance&&!p?`${u} · as-of date not recorded`:p&&K2.test(p)&&!u.includes(p)?`${u} · as of ${p}`:u}function eC(t,a=2){if(!Number.isFinite(t)||t===0)return t;const s=Number(Math.abs(t).toExponential().split("e")[1]),o=a-1-s,c=Math.round(Number((Math.abs(t)*10**o).toPrecision(15))),u=o>=0?c/10**o:c*10**-o;return Math.sign(t)*Number(u.toPrecision(a))}function Ct(t){if(!Number.isFinite(t)||Number.isInteger(t))return String(t);const a=eC(t),s=Math.abs(a);return a===0?"0":s<.001?a.toExponential(1):s>=100?String(a):a.toPrecision(2)}function Bu(t){return t==null?"":Array.isArray(t)?t.map(Bu).join(", "):typeof t=="number"?Ct(t):typeof t=="object"?"":String(t)}function tC({state:t,onEnter:a,onLeave:s}){const o=A.useRef(null),[c,u]=A.useState({left:0,top:0});return A.useLayoutEffect(()=>{if(!t||!o.current)return;const p=o.current,f=()=>{const m=p.getBoundingClientRect(),x=12;let _=t.clientX+x,w=t.clientY+x;_+m.width>window.innerWidth-10&&(_=t.clientX-m.width-x),w+m.height>window.innerHeight-10&&(w=t.clientY-m.height-x),u({left:Math.max(10,_),top:Math.max(10,w)})};f();const g=new ResizeObserver(f);return g.observe(p),()=>g.disconnect()},[t]),r.jsx("div",{ref:o,className:"tooltip",id:"tooltip",role:"tooltip",style:t?{display:"block",...c}:{display:"none"},onMouseEnter:a,onMouseLeave:s,onFocus:a,onBlur:p=>{p.currentTarget.contains(p.relatedTarget)||s?.()},children:t?.content})}const nC=[["Open Targets Platform","https://platform.opentargets.org/"],["Open Targets","https://platform.opentargets.org/"],["GWAS Catalog","https://www.ebi.ac.uk/gwas/"],["ClinicalTrials.gov","https://clinicaltrials.gov/"],["CELLxGENE Census","https://cellxgene.cziscience.com/census-models"],["CELLxGENE","https://cellxgene.cziscience.com/"],["Expression Atlas","https://www.ebi.ac.uk/gxa/home"],["Human Protein Atlas","https://www.proteinatlas.org/"],["DepMap","https://depmap.org/portal/"],["ClinGen","https://clinicalgenome.org/"],["Genebass","https://genebass.org/"],["Reactome","https://reactome.org/"],["STRING","https://string-db.org/"],["GTEx","https://gtexportal.org/home/"],["GEO","https://www.ncbi.nlm.nih.gov/geo/"],["UniProt","https://www.uniprot.org/"],["gnomAD","https://gnomad.broadinstitute.org/"],["ChEMBL","https://www.ebi.ac.uk/chembl/"],["IMPC","https://www.mousephenotype.org/"]];function Cr({text:t}){const a=[];let s=t;for(;s;){const c=nC.map(([u,p])=>({label:u,url:p,index:s.indexOf(u)})).filter(u=>u.index>=0).sort((u,p)=>u.index-p.index||p.label.length-u.label.length)[0];if(!c){a.push(Dt(s));break}c.index&&a.push(Dt(s.slice(0,c.index))),a.push(r.jsx("a",{href:c.url,target:"_blank",rel:"noopener noreferrer",children:Dt(c.label)},a.length)),s=s.slice(c.index+c.label.length)}return r.jsx(r.Fragment,{children:a})}const Xn=t=>t==null?"":Array.isArray(t)?t.map(Xn).join(", "):typeof t=="object"?"":String(t);function Fu({data:t,column:a}){const s=Ue(t,a);return r.jsxs(r.Fragment,{children:[r.jsx("div",{className:"tt-title",children:Dt(s?.short_label||a)}),a!=="Score"&&a!=="GWAS"&&!Fo(a)&&s?.short_label!==a&&r.jsx("div",{style:{color:"#888",fontSize:11,marginBottom:4},children:a==="RNA Expression"?"Differential-expression evidence (proxy)":a==="Surface MS"?"Surface Mass Spec":a}),r.jsx("p",{className:"tt-meaning",children:r.jsx(Cr,{text:Wb(a,s)})}),r.jsxs("div",{className:"tt-source",children:[r.jsx("strong",{children:"Source: "}),r.jsx(Cr,{text:J2(a,s)})]})]})}function aC({row:t}){const a=Xn(t.target.protein_name).trim();return r.jsxs("div",{className:"tt-title tt-target",children:[t.geneId,a&&r.jsxs("span",{className:"tt-protein",children:[" · ",a]})]})}function Qg(t,a,s){const{state:o}=dp(t,a,s);return o==="not_assessed"?"Not assessed":Xn(t.data.disease.missing_data_rules?.states?.[o]?.label)||o.replaceAll("_"," ")}function iC(t,a,s){const{data:o}=t,c=a.values[s];if(s==="Score")return a.encoded.Score==null?"No score":Ct(a.encoded.Score);if(s===Bo){const{total:u}=kb(a.profile);return u===null?"Not assessed":Ct(u)}if(s==="Intervention Readiness"){const u=a.encoded[s];return Dt(u==null?Xn(c)||"Not assessed":vr[Math.max(0,Math.min(3,u))])}if(ea(o,s)){const u=a.encoded[s];return u==null?Qg(t,a,s):Ct(u)}return c==null||pi(o,s)==="label"&&!Xn(c).trim()?Qg(t,a,s):Fo(s)&&s2(s,c)||Bu(c)}const sC={assessed_none:"No qualifying evidence found",not_applicable:"Not applicable",source_failed:"Source unavailable"};function rC({state:t}){return r.jsxs(r.Fragment,{children:[r.jsx("div",{className:"tt-row",children:r.jsx("b",{children:sC[t.state]||"No data"})}),t.why&&r.jsx("p",{className:"tt-missing-reason",children:t.why}),t.note&&r.jsx("p",{className:"tt-missing-note",children:t.note})]})}function lC({row:t,column:a,model:s}){const o=Ue(s.data,a)?.short_label||a,c=t.values[a],u=ea(s.data,a)?t.encoded[a]==null:c==null||pi(s.data,a)==="label"&&!Xn(c).trim();return r.jsxs(r.Fragment,{children:[r.jsx("div",{className:"tt-title",children:t.geneId}),r.jsxs("div",{className:"tt-row",children:[r.jsxs("span",{className:"tt-label",children:[Dt(o),":"]}),!u&&r.jsx("span",{className:"tt-value",children:iC(s,t,a)})]}),u&&r.jsx(rC,{state:dp(s,t,a)})]})}function Jb(){const[t,a]=A.useState(null),s=A.useRef(null),o=()=>{s.current&&clearTimeout(s.current),s.current=null};A.useEffect(()=>()=>{s.current&&clearTimeout(s.current)},[]);const c={show(u,p){o(),a({content:u,clientX:p.clientX,clientY:p.clientY})},move(){},hide(){o(),s.current=setTimeout(()=>{const u=document.getElementById("tooltip");!u?.matches(":hover")&&!u?.contains(document.activeElement)&&a(null)},350)}};return{handlers:c,overlay:r.jsx(tC,{state:t,onEnter:o,onLeave:c.hide})}}const oC={"No documented route":["#d9d5c7","#4f4b40"],"Predicted tractable":["#d9c98f","#3c3525"],"Human modality demonstrated":["#9eaa7b","#27301f"],"Indication clinical precedent":["#667348","#ffffff"],Blocked:["#b96a5f","#ffffff"],Unresolved:["#d9d5c7","#4f4b40"],Conditional:["#d3b75a","#322d1f"],Ready:["#6f8453","#ffffff"],"Decrease / inhibit":["#4f78a5","#ffffff"],"Increase / restore":["#bf7a3d","#ffffff"],"Context-specific":["#7c6e91","#ffffff"],Conflicting:["#a45f5b","#ffffff"],Inhibit:["#3a6ea5","#ffffff"],Activate:["#c47d3c","#ffffff"],"Context-dependent":["#7a7a7a","#ffffff"],"Pan-essential":["#b5651d","#ffffff"],Open:["#dde5ec","#3a4a57"],Moderate:["#9aabb8","#1f2a33"],Crowded:["#566571","#ffffff"]};function Xg({active:t}){return r.jsxs("span",{className:`sort-icon${t?` ${t}`:""}`,children:[r.jsx("span",{className:"arrow arrow-up",children:"▲"}),r.jsx("span",{className:"arrow arrow-down",children:"▼"})]})}function cC({model:t,rows:a,columns:s,sort:o,onSort:c,page:u,onPageChange:p,total:f,onTarget:g,tooltip:m}){const{data:x,view:_}=t,w=_.profileParam,v=b2(x).k,R=H=>Ue(x,H)?.metric_group||"Other",T=A.useRef(null),U=Jb(),{show:C,move:z,hide:Y}=m||U.handlers;A.useEffect(()=>{T.current&&(T.current.scrollTop=0)},[u]);const D=(H,ne="gene-name")=>x.target_page_genes.includes(H)?r.jsx(tn,{className:ne,to:`/targets/${encodeURIComponent(H)}.html${w?`?ind=${encodeURIComponent(w)}`:""}`,onClick:ge=>ge.stopPropagation(),children:H}):r.jsx("span",{className:ne,children:H}),F=new Set(s.map((H,ne)=>ne===0||R(H)!==R(s[ne-1])?ne:-1).filter(H=>H>=0)),Z=H=>{let ne=H+1;for(;ne<s.length&&!F.has(ne);)ne++;return ne-H},B=Math.max(1,Math.ceil(f/100)),O=Math.min(Math.max(u,1),B),j=(O-1)*100,k=Math.min(O*100,f);return r.jsxs(r.Fragment,{children:[r.jsx("div",{className:"table-container",id:"tableContainer",ref:T,children:r.jsxs("table",{id:"heatmapTable",style:{borderCollapse:"separate",borderSpacing:1,background:"#CFCBBE"},children:[r.jsx("thead",{children:r.jsxs("tr",{id:"headerRow",children:[r.jsx("th",{className:"sortable",onClick:()=>c("target"),children:r.jsxs("div",{className:"target-header-label",children:[r.jsx("span",{className:"col-label",children:"Target"}),r.jsx(Xg,{active:o.column==="target"?o.direction:null})]})}),s.map((H,ne)=>r.jsxs("th",{className:`sortable${ne>0&&F.has(ne)?" group-start":""}`,"data-col":H,style:{zIndex:100+s.length-ne},onClick:()=>c(H),tabIndex:0,onFocus:ge=>{const de=ge.currentTarget.getBoundingClientRect();C(r.jsx(Fu,{data:x,column:H}),{clientX:de.right,clientY:de.bottom})},onBlur:Y,onKeyDown:ge=>{(ge.key==="Enter"||ge.key===" ")&&(ge.preventDefault(),c(H)),ge.key==="Escape"&&Y()},onMouseEnter:ge=>C(r.jsx(Fu,{data:x,column:H}),ge),onMouseMove:z,onMouseLeave:Y,children:[ne>0&&F.has(ne)&&r.jsx("div",{className:"group-label",style:{left:Z(ne)*36/2},children:R(H)}),r.jsxs("div",{className:"col-label-wrap",children:[r.jsx("span",{className:"col-label",children:Cn(Ue(x,H)?.short_label||H)}),r.jsx(Xg,{active:o.column===H?o.direction:null})]})]},H))]})}),r.jsx("tbody",{id:"heatmapBody",children:a.map((H,ne)=>{const ge=H.profile.readiness_label||(H.profile.readiness_stage_index==null?"Not assessed":vr[Math.max(0,Math.min(3,H.profile.readiness_stage_index))]);return r.jsxs("tr",{id:`target-row-${H.geneId.toLowerCase().replace(/[^a-z0-9]+/g,"-")}`,className:`readiness-${ge.toLowerCase().replace(/[^a-z]+/g,"-")}${ne<j||ne>=k?" page-hidden":""}`,"data-gene":H.geneId.toLowerCase(),"data-gene-symbol":H.geneId,"data-synonyms":H.synonyms,"data-indications":H.indications,"data-targetclass":H.targetClass,"data-surface":H.encoded["Surface Protein"]===1?"1":"0",children:[r.jsx("td",{"data-row-idx":ne,onMouseEnter:de=>C(r.jsx(aC,{row:H}),de),onMouseMove:z,onMouseLeave:Y,children:r.jsx("div",{className:"target-cell-inner",children:D(H.geneId,"gene-link")})}),s.map((de,je)=>{const S=H.values[de],$=H.encoded[de],W=Hb($,de,t.stats),he=ea(x,de),N=pi(x,de)==="label",X=he?$==null:S==null||N&&!Xn(S).trim(),ce=X?dp(t,H,de):null,re=de==="Disease Evidence"?"disease":de==="Developability"?"dev":null,ee=re?H.axisCoverage[re]:null,ve=oC[Xn(S)]||["#c8c8c0","#333333"];return r.jsx("td",{className:[je>0&&F.has(je)?"group-start":"",de==="Therapeutic Direction"?"therapeutic-direction-cell":"",re?"axis-cell":"",X?"null-cell":"",ce?`missing-${ce.state}`:"",ee!=null&&W!=null&&W>.5?"cov-on-dark":"",re==="disease"&&ee!=null&&ee<v?"cov-thin":""].filter(Boolean).join(" "),style:{backgroundColor:N&&!X?ve[0]:E2(W)},"data-row-idx":ne,"data-col":de,"data-raw":Xn(S),"data-missing":X?"1":"0","data-norm":W?.toFixed(3)||"","data-missing-state":ce?.state,onMouseEnter:be=>C(r.jsx(lC,{row:H,column:de,model:t}),be),onMouseMove:z,onMouseLeave:Y,onClick:he?()=>g(H.geneId):void 0,children:de==="Score"&&typeof $=="number"&&Number.isFinite($)&&r.jsx("span",{style:{fontSize:10,fontVariantNumeric:"tabular-nums",color:"#555"},children:Ct($)})},de)})]},H.geneId)})})]})}),r.jsxs("div",{className:"kd-pager",id:"heatmapPager",style:f<=100?{display:"none"}:void 0,children:[r.jsx("span",{className:"pager-info",children:`${f?j+1:0}–${k} of ${f} targets`}),r.jsxs("span",{className:"pager-btns",children:[r.jsx("button",{className:"pager-btn",disabled:O<=1,onClick:()=>p(O-1),children:"‹ Prev"}),r.jsx("span",{className:"pager-pages",children:`Page ${O} / ${B}`}),r.jsx("button",{className:"pager-btn",disabled:O>=B,onClick:()=>p(O+1),children:"Next ›"})]})]}),!m&&U.overlay]})}const Wg=xt({min:Qn().finite(),max:Qn().finite()}).passthrough().refine(t=>t.min<=t.max,"range min exceeds max"),dC=xt({version:st().min(1),pillars:Zw(xt({id:st().min(1),label:st().min(1),budget:Qn().finite().nonnegative(),order:Qn().finite().optional(),scope:st().min(1).optional()}).passthrough()).min(1),multiplier:Wg.and(xt({default:Qn().finite()}).passthrough()),column_weight:Wg,combine:xt({degenerate_columns:st().optional()}).passthrough().optional(),missing_evidence_text:st().optional()}).passthrough();function hi(t){const a=t.scoring_policy;if(a?.pillars==null)return null;const s=dC.safeParse(a);if(!s.success)throw new Error("Dashboard scoring policy has malformed pillars; complete the database scoring stage.");const o=s.data,c=o.pillars.map((g,m)=>({pillar:g,index:m})).sort((g,m)=>(g.pillar.order??g.index)-(m.pillar.order??m.index)||g.index-m.index).map(({pillar:g})=>({id:g.id,label:g.label,budget:g.budget,scope:g.scope??null})),u=new Set(c.map(g=>g.id));if(u.size!==c.length)throw new Error("Dashboard scoring policy repeats a pillar id.");const p=new Map,f=new Map;for(const g of t.metrics)if(!(!g.pillar_id||g.scoring_eligible!==!0)){if(!u.has(g.pillar_id))throw new Error(`Column ${g.metric_name} names unknown scoring pillar ${g.pillar_id}.`);p.set(g.metric_name,g.pillar_id),g.scoring_rationale&&f.set(g.metric_name,g.scoring_rationale)}return{version:o.version,pillars:c,membership:p,rationale:f,multiplier:{default:o.multiplier.default,min:o.multiplier.min,max:o.multiplier.max},columnWeight:{min:o.column_weight.min,max:o.column_weight.max},missingEvidenceText:o.missing_evidence_text?.trim()||null,withheldReason:o.combine?.degenerate_columns==="withheld"?"Withheld for this disease: no target in the cohort has a nonzero value, so it is not scored here.":"Withheld for this disease by the scoring policy, so it is not scored here."}}function ey(t){const a=hi(t);return a?new Set(a.membership.keys()):new Set(t.metrics.filter(s=>((s.default_weight_present?s.default_weight:s.weight)??0)>0).map(s=>s.metric_name))}function Jg(t,a){const s=hi(t);if(!s)return{};const{min:o,max:c}=s.multiplier;return Object.fromEntries(s.pillars.flatMap(u=>{const p=a?.[u.id];return typeof p=="number"&&p>=o&&p<=c?[[u.id,p]]:[]}))}function uC(t){const a=t.withheldColumns;return Array.isArray(a)?a.filter(s=>typeof s=="string"):[]}function pC(t,a){const s=Da(t),o=hi(t);if(o)return o.pillars.flatMap(u=>s.filter(p=>o.membership.get(p)===u.id));const c=ey(t);return s.filter(u=>c.has(u))}function hC(t,a,s,o){return Object.fromEntries(Object.entries(Ub(t)).map(([c,u])=>{const p=s[c]?.weight,f=typeof p=="number"&&(!o||p>=o.min&&p<=o.max);return[c,{...u,...s[c],weight:u.weight===null?null:f?p:u.weight}]}))}function ty(t,a){return Da(t).filter(s=>!ea(t,s)&&Ue(t,s)?.metric_group!=="Score")}function ny(t,a){const s=Ue(t,a),o=Fo(a),c=s?.short_label||s?.definition_name||a,u=s?.definition_name||null;return{label:c,name:c,detail:!o&&u&&u!==c?u:null,help:Wb(a,s)}}function fC(t,a,s,o,c=new Set){const u=hi(t);if(!u)return null;const p=Da(t),f=u.pillars.map(m=>{const x=o[m.id]??u.multiplier.default,_=p.filter(v=>u.membership.get(v)===m.id).map(v=>({column:v,...ny(t,v),rationale:u.rationale.get(v)??null,weight:s[v]?.weight??0,visible:s[v]?.enabled!==!1,withheld:c.has(v)})),w=x>0&&_.some(v=>v.visible&&v.weight>0&&!v.withheld);return{id:m.id,label:m.label,scope:m.scope??null,budget:m.budget,multiplier:x,effective:m.budget*x,active:w,withheld:_.length>0&&_.every(v=>v.withheld),share:0,columns:_}}),g=f.reduce((m,x)=>m+(x.active?x.effective:0),0);for(const m of f)m.share=m.active&&g>0?m.effective/g:0;return{pillars:f,total:g}}const eo=t=>t.toFixed(1);function mC({data:t,viewKey:a,settings:s,pillarMultipliers:o,onSettingChange:c,onPillarChange:u,onReset:p,onEqualWeights:f,onSelectAll:g,onDeselectAll:m,open:x,onClose:_,withheldColumns:w=[]}){A.useEffect(()=>{if(!x)return;const k=H=>{H.key==="Escape"&&_()};return window.addEventListener("keydown",k),()=>window.removeEventListener("keydown",k)},[x,_]);const v=hi(t),R=fC(t,a,s,o,new Set(w)),T=new Set(pC(t)),U=ty(t).filter(k=>!(R&&T.has(k))),C=U.filter(k=>s[k]?.enabled!==!1).length,z=[];for(const k of U){const H=Ue(t,k)?.metric_group||"Other";z[z.length-1]?.name!==H&&z.push({name:H,columns:[]}),z[z.length-1].columns.push(k)}const Y=k=>`${(100*k).toFixed(1).replace(/\.0$/,"")}%`,D=v?.withheldReason??"",F=k=>k.help?Cn(k.help):void 0,Z=k=>r.jsxs("label",{className:"toggle-switch",title:k.visible?"Shown":"Hidden: not in the Score",children:[r.jsx("input",{type:"checkbox","aria-label":`Show ${k.name}`,checked:k.visible,onChange:H=>c(k.column,{enabled:H.target.checked})}),r.jsx("span",{className:"toggle-slider"})]}),B=r.jsx("span",{className:"weight-val withheld",title:D,children:"withheld"}),O=k=>r.jsxs("div",{className:`col-option-row${k.visible?"":" disabled"}${k.withheld?" withheld":""}`,"data-col":k.column,children:[Z(k),r.jsxs("span",{className:"col-option-name",title:F(k),children:[r.jsx("span",{className:"col-option-label",children:k.label}),k.detail&&r.jsx("span",{className:"col-option-detail",children:k.detail}),k.withheld&&r.jsx("span",{className:"col-option-withheld",children:D})]}),k.withheld?B:r.jsxs("div",{className:"col-option-weight",children:[r.jsx("input",{type:"range","aria-label":`${k.name} weight`,min:v?.columnWeight.min,max:v?.columnWeight.max,step:"0.01",value:k.weight,onChange:H=>c(k.column,{weight:Number(H.target.value)})}),r.jsx("span",{className:"weight-val",title:`Column weight within its pillar (${v?.columnWeight.min}–${v?.columnWeight.max})`,children:k.weight.toFixed(2)})]})]},k.column),j=k=>r.jsxs("div",{className:`col-option-row sole-column${k.visible?"":" disabled"}${k.withheld?" withheld":""}`,"data-col":k.column,children:[Z(k),r.jsxs("span",{className:"col-option-name",title:F(k),children:[r.jsx("span",{className:"col-option-label",children:k.label}),k.detail&&r.jsx("span",{className:"col-option-detail",children:k.detail}),k.help&&r.jsx("span",{className:"col-option-help",children:Cn(k.help)})]}),k.withheld?B:r.jsx("span",{className:"weight-val sole",title:"The pillar’s only column: its weight has no separate effect. Use the pillar multiplier.",children:"only column"})]},k.column);return r.jsxs(r.Fragment,{children:[r.jsx("div",{className:`col-options-overlay${x?" open":""}`,id:"colOptionsOverlay",onClick:_}),r.jsxs("div",{className:`col-options-panel${x?" open":""}`,id:"colOptionsPanel",role:"dialog","aria-modal":"true","aria-labelledby":"columnWeightsTitle","aria-hidden":!x,inert:!x,children:[r.jsxs("div",{className:"col-options-header",children:[r.jsx("h3",{id:"columnWeightsTitle",children:"Column Weights"}),r.jsx("button",{className:"col-options-close",id:"colOptionsClose",onClick:_,"aria-label":"Close column weights",children:"×"})]}),r.jsxs("div",{className:"col-options-actions",children:[r.jsx("button",{className:"primary",id:"colOptionsReset",onClick:p,children:"Reset to defaults"}),r.jsx("button",{id:"colOptionsEqual",title:"Set every column weight to 1.00 and every pillar multiplier to ×1.00",disabled:!R,onClick:f,children:"Equal weights"}),r.jsx("button",{id:"colOptionsSelectAll",onClick:g,children:"Select all"}),r.jsx("button",{id:"colOptionsDeselectAll",onClick:m,children:"Deselect all"})]}),r.jsx("div",{className:"col-options-hint",id:"scoreWeightsHint",children:R?r.jsxs("b",{id:"activeWeightTotal",children:["Active pillar weight: ",eo(R.total)]}):r.jsx("b",{id:"activeWeightTotal",children:"No scoring pillars in this release"})}),r.jsxs("div",{className:"col-options-list",id:"colOptionsList",children:[R&&r.jsxs("div",{className:"weight-normalization",children:[r.jsx("p",{children:"Min–max scaling puts each number on a 0–1 scale using its own column’s bounds."}),r.jsxs("details",{children:[r.jsx("summary",{children:"How normalization and weights work"}),r.jsxs("div",{className:"normalization-equation",role:"math","aria-label":"Normalized value s equals x minus minimum L, divided by maximum U minus minimum L. Limited to zero through one.",children:[r.jsxs("span",{"aria-hidden":"true",children:[r.jsx("i",{children:"s"})," ="]}),r.jsxs("span",{className:"normalization-fraction","aria-hidden":"true",children:[r.jsxs("span",{children:[r.jsx("i",{children:"x"})," − ",r.jsx("i",{children:"L"})]}),r.jsxs("span",{children:[r.jsx("i",{children:"U"})," − ",r.jsx("i",{children:"L"})]})]})]}),r.jsxs("ul",{className:"normalization-symbols",children:[r.jsxs("li",{children:[r.jsx("strong",{children:"x"})," = this value"]}),r.jsxs("li",{children:[r.jsx("strong",{children:"L"})," = column minimum"]}),r.jsxs("li",{children:[r.jsx("strong",{children:"U"})," = column maximum"]}),r.jsxs("li",{children:[r.jsx("strong",{children:"s"})," = normalized value"]})]}),r.jsx("p",{className:"normalization-limit",children:"Results below 0 become 0; above 1 become 1."}),r.jsxs("p",{children:[r.jsx("strong",{children:"Minimum (L) is 0"})," for every scored column in this release. The numerator subtracts this minimum; the denominator is the maximum minus the minimum."]}),r.jsxs("p",{children:[r.jsx("strong",{children:"Each column has its own maximum:"})," 2 for a literature tier, 12 for AD Atlas DEG Support, and 1 for most other scored columns. For example, a literature value of 1 becomes (1 − 0) ÷ (2 − 0) = 0.5."]}),r.jsxs("p",{children:[r.jsx("strong",{children:"Across columns:"})," Values from different columns are never pooled to calculate these scales."]}),r.jsxs("p",{children:[r.jsx("strong",{children:"Across diseases:"})," The same column uses the same scale in every disease. RNA DE’s maximum was chosen from that column’s values across diseases, then fixed for the release."]}),r.jsx("p",{children:"Switching diseases or filtering targets does not recalculate these scales."}),r.jsxs("p",{children:[r.jsx("strong",{children:"Weights:"})," Column weights set importance within a pillar (such as Genetics). Pillar multipliers adjust that pillar’s influence on the Score."]})]})]}),R?.pillars.map(k=>r.jsxs("div",{className:`pillar-block${k.active?"":" inactive"}${k.withheld?" withheld":""}`,"data-pillar":k.id,children:[r.jsxs("div",{className:"pillar-row",children:[r.jsx("span",{className:"pillar-name",title:`${k.label}: budget ${eo(k.budget)} × multiplier${k.scope?`. ${k.scope}`:""}`,children:k.label}),r.jsx("input",{type:"range",className:"pillar-slider","aria-label":`${k.label} multiplier`,min:v?.multiplier.min,max:v?.multiplier.max,step:"0.05",value:k.multiplier,disabled:k.withheld||!k.columns.length,title:k.withheld?D:void 0,onChange:H=>u(k.id,Number(H.target.value))}),r.jsxs("span",{className:"pillar-mult",children:["×",k.multiplier.toFixed(2)]}),r.jsx("span",{className:"pillar-total","data-pillar":k.id,title:k.active?`Effective weight: budget ${eo(k.budget)} × ${k.multiplier.toFixed(2)}`:"Not in the Score",children:eo(k.active?k.effective:0)}),r.jsx("span",{className:"pillar-share","data-pillar":k.id,title:"Share of the active pillar weight",children:Y(k.share)})]}),k.scope&&r.jsx("div",{className:"pillar-note pillar-scope","data-pillar":k.id,children:k.scope}),!k.active&&r.jsx("div",{className:"pillar-note",children:k.columns.length?k.withheld?D:k.multiplier>0?"No shown column has weight, so this pillar is not in the Score.":"Multiplier ×0: this pillar is not in the Score.":"No column for this disease, so this pillar is not in the Score."}),k.columns.length?k.columns.length===1?r.jsx("div",{className:"pillar-cols pillar-sole",children:j(k.columns[0])}):r.jsxs("details",{className:"pillar-cols",children:[r.jsxs("summary",{children:[k.columns.length," columns — per-column weights"]}),k.columns.map(O)]}):null]},k.id)),r.jsxs("details",{className:"column-visibility",id:"columnVisibility",children:[r.jsxs("summary",{children:["Show or hide table columns"," ",r.jsxs("span",{className:"column-visibility-count",children:["(",C," of ",U.length," shown)"]})]}),r.jsx("p",{className:"column-visibility-hint",children:R?"These columns are not in the Score. Scored columns are shown or hidden in their pillar above.":"Hiding a scored input removes it from the Score."}),z.map((k,H)=>r.jsxs("div",{className:"column-visibility-group",children:[r.jsx("div",{className:"col-option-group-header",children:k.name}),k.columns.map(ne=>{const{label:ge,name:de}=ny(t,ne);return r.jsxs("label",{className:"column-visibility-row","data-col":ne,children:[r.jsx("input",{type:"checkbox","aria-label":`Show ${de}`,checked:s[ne]?.enabled!==!1,onChange:je=>c(ne,{enabled:je.target.checked})}),r.jsx("span",{className:"column-visibility-name",title:de,children:ge}),!R&&T.has(ne)&&r.jsx("span",{className:"scored-tag",title:"Hiding this column removes it from the Score.",children:"Scored"})]},ne)})]},`${k.name}-${H}`))]})]})]})]})}const is=["No documented route","Predicted tractable","Human modality demonstrated","Indication clinical precedent"],ay=["No Phase 1+ target-directed asset and no high/moderate small-molecule or antibody tractability annotation in the held sources.","High/moderate Open Targets modality tractability, but no held target-directed human clinical asset.","A target-directed Phase 1+ asset exists in any disease. This shows practical modulation precedent, not efficacy in this disease.","A Phase 4 target-directed asset is recorded in the selected disease. It is not called approved unless the source explicitly says so."],su=["Unresolved","Decrease / inhibit","Increase / restore","Context-specific","Conflicting"],gC=["Inhibit","Activate","Unclear","Limited Coverage"],ex={Inhibit:"#0072b2",Activate:"#009e73",Unclear:"#cc79a7","Limited Coverage":"#b7b7b0"},xC={Inhibit:"Qualifying evidence supports reducing or inhibiting target activity.",Activate:"Qualifying evidence supports increasing or restoring target activity.",Unclear:"The source-backed call is context-specific or conflicting.","Limited Coverage":"No qualifying source-backed therapeutic-direction call is available."},bC="Competitive Whitespace",yC="Score",Pu=893,io=547,ft={t:16,r:30,b:66,l:100},So=t=>t==null?"":String(t),qu=t=>t!=null&&t!==""&&Number.isFinite(Number(t))?Number(t):null;function _C(t){if(t.readiness_status===null||t.readiness_label==="Not assessed")return"Not assessed";if(is.includes(So(t.readiness_label)))return So(t.readiness_label);const a=qu(t.readiness_stage_index);return a===null?"Not assessed":is[Math.max(0,Math.min(3,a))]}function vC(t){return t.direction_call==="Decrease / inhibit"?"Inhibit":t.direction_call==="Increase / restore"?"Activate":t.direction_call==="Context-specific"||t.direction_call==="Conflicting"?"Unclear":"Limited Coverage"}function wC(t){return Number.isFinite(t)?Ct(t):"Not available"}function iy(t,a){if(a==="Score")return"Weighted Average Score";const s=Dt(a);return(a==="Competitive Whitespace"||Ue(t.data,a)?.short_label?.includes("(proxy)"))&&!/proxy/i.test(s)?`${s} (proxy)`:s}function Uu(t,a,s){const o={key:a,label:iy(t,a),categories:[],transform:p=>p,format:wC};if(a==="Intervention Readiness")return{...o,kind:"ordinal",categories:is.map(Dt),valueFor:p=>{const f=is.indexOf(_C(p.profile));return f<0?null:f},format:p=>Dt(is[Math.round(p)]||"Unknown")};if(a==="Therapeutic Direction")return{...o,kind:"ordinal",categories:su,valueFor:p=>Math.max(0,su.indexOf(So(p.profile.direction_call))),format:p=>su[Math.round(p)]||"Unresolved"};if(s.some(p=>qu(p.encoded[a])!==null))return{...o,kind:"continuous",valueFor:p=>qu(p.encoded[a])};const c=p=>{const f=p.values[a];return f==null||f===""?null:Array.isArray(f)?f.length?f.join(", "):null:typeof f=="object"?null:String(f)},u=[...new Set(s.map(c).filter(p=>p!==null))].sort((p,f)=>p.localeCompare(f,void 0,{numeric:!0}));return{...o,kind:"ordinal",categories:u,valueFor:p=>{const f=c(p);return f===null?null:u.indexOf(f)},format:p=>u[Math.round(p)]||"Unknown"}}function CC(t){return[...new Set([yC,bC,...Da(t.data,t.viewKey)])].filter(a=>Ue(t.data,a)&&(Ue(t.data,a)?.metric_group!=="Score"||a==="Score"))}function EC(t){const a=t.filter(Number.isFinite).sort((s,o)=>s-o);return a.length?a.length%2?a[Math.floor(a.length/2)]:(a[a.length/2-1]+a[a.length/2])/2:null}function tx(t,a){return t.key==="Intervention Readiness"?1.5:t.kind==="ordinal"?Math.max(0,(t.categories.length-1)/2):EC(a)}function nx(t,a,s,o,c=!1){let u=a.slice();u.length||(u=[0,1]);let p,f;if(t.kind==="ordinal")p=-.5,f=Math.max(.5,t.categories.length-.5);else{const m=u.map(t.transform).filter(Number.isFinite);p=Math.min(...m),f=Math.max(...m),p===f&&(p-=.5,f+=.5);const x=Math.max(.04,(f-p)*.06);p-=x,f+=x}return m=>{const x=(t.transform(m)-p)/(f-p||1);return c?o-x*(o-s):s+x*(o-s)}}function ax(t,a){if(t.kind==="ordinal")return t.categories.map((u,p)=>({label:u,value:p})).filter((u,p)=>t.categories.length<=10||p%Math.ceil(t.categories.length/10)===0||p===t.categories.length-1);if(!a.length)return[];const s=Math.min(...a),o=Math.max(...a);let c=[];if(s===o)c=[s];else{const u=(o-s)/5,p=10**Math.floor(Math.log10(Math.abs(u))),f=u/p,g=(f<=1?1:f<=2?2:f<=5?5:10)*p;for(let m=Math.ceil(s/g)*g;m<=o+g*1e-8;m+=g)c.push(Number(m.toPrecision(12)));c.length||(c=[s,o])}return c.map(u=>({value:u,label:t.format(u)}))}function Gu(t){let a=0;for(const s of t)a+="MW@%".includes(s)?8.3:"Iil1.,".includes(s)?3.2:6;return a*1.12+4}function ix(t,a){if(Gu(t)<=a)return t;for(;t.length>1&&Gu(t+"…")>a;)t=t.slice(0,-1);return t+"…"}function SC(t,a,s){const o=s.slice(),c=[],u=[0,180,-42,42,-138,138,-90,90,-68,68,-112,112],p=(g,m)=>!(g.x+g.w<=m.x||m.x+m.w<=g.x||g.y+g.h<=m.y||m.y+m.h<=g.y),f=(g,m)=>Math.pow(m.px-Math.max(g.x,Math.min(m.px,g.x+g.w)),2)+Math.pow(m.py-Math.max(g.y,Math.min(m.py,g.y+g.h)),2)<Math.pow(m.r+1.5,2);for(const g of[...t].sort((m,x)=>x.labelPriority-m.labelPriority||m.gene.localeCompare(x.gene))){const m=Gu(g.gene);let x;for(const _ of[g.r+5,g.r+13,g.r+23,g.r+36,g.r+50]){for(const w of u){const v=w*Math.PI/180,R=g.px+Math.cos(v)*_,T=g.py+Math.sin(v)*_+3,U=Math.cos(v)<-.35?"end":Math.cos(v)>.35?"start":"middle",C=U==="end"?R-m:U==="middle"?R-m/2:R,z={x:C,y:T-10,w:m,h:13};if(!(z.x<a.left||z.x+z.w>a.right||z.y<a.top||z.y+z.h>a.bottom||o.some(Y=>p(z,Y))||t.some(Y=>f(z,Y)))){x={point:g,x:R,y:T,anchor:U,box:z};break}}if(x)break}x&&(o.push(x.box),c.push(x))}return c}function jC(t,a,s,o){const c=Uu(t,s,a),u=Uu(t,o,a),p=ft,f=Z=>Z!==null&&Number.isFinite(Z),g=[];for(const Z of a){const B=c.valueFor(Z),O=u.valueFor(Z);if(!f(B)||!f(O))continue;const j=Z.profile;g.push({gene:Z.geneId,data:Z,x:B,y:O,direction:j,category:vC(j),px:0,py:0,r:3.6,highBoth:!1,labelPriority:0})}const m=g.map(Z=>Z.x),x=g.map(Z=>Z.y),_=tx(c,m),w=tx(u,x),v=p.t,R=io-v-p.b,T=Pu-p.l-p.r,U=nx(u,x,v,v+R,!0),C=nx(c,m,p.l,p.l+T),z=new Map;for(const Z of g){Z.px=C(Z.x),Z.py=U(Z.y),Z.highBoth=_!==null&&w!==null&&Z.x>=_&&Z.y>=w;const B=Math.round(Z.px/8)+"|"+Math.round(Z.py/8);z.set(B,[...z.get(B)||[],Z])}for(const Z of z.values())if(Z.length>1){const B=Math.min(11,3+Z.length*1.2);Z.forEach((O,j)=>{const k=j/Z.length*Math.PI*2;O.px=Math.max(p.l+O.r,Math.min(p.l+T-O.r,O.px+Math.cos(k)*B)),O.py=Math.max(v+O.r,Math.min(v+R-O.r,O.py+Math.sin(k)*B))})}const Y=Math.max(...m,1)-Math.min(...m,0)||1,D=Math.max(...x,1)-Math.min(...x,0)||1;for(const Z of g)Z.labelPriority=(Z.highBoth?20:0)+(Z.x-Math.min(...m,Z.x))/Y+(Z.y-Math.min(...x,Z.y))/D;const F=SC(g,{left:p.l+3,right:p.l+T-3,top:v+3,bottom:v+R-3},[{x:p.l+6,y:v+3,w:54,h:14},{x:p.l+T-72,y:v+3,w:66,h:14},{x:p.l+6,y:v+R-17,w:58,h:14},{x:p.l+T-64,y:v+R-17,w:58,h:14}]);return{xs:c,ys:u,points:g,labels:F,xv:m,yv:x,xc:_,yc:w,sx:C,sy:U,iw:T,ih:R,top:v}}const it=t=>Number(t.toFixed(1)),sx=(t,a)=>{(t.key==="Enter"||t.key===" ")&&(t.preventDefault(),a())};function AC({model:t,rows:a,x:s,y:o,onAxesChange:c,onTarget:u,onAxis:p,tooltip:f}){const g=A.useMemo(()=>jC(t,a,s,o),[t,a,s,o]),{xs:m,ys:x,points:_,labels:w,xv:v,yv:R,xc:T,yc:U,sx:C,sy:z,iw:Y,ih:D,top:F}=g,[Z,B]=A.useState(null),O=CC(t),j=["Default axes",...new Set(t.data.metrics.map(S=>S.metric_group).filter(S=>!!S)),"Other"],k=(S,$)=>r.jsx("select",{id:$?"scatterYAxis":"scatterXAxis","aria-label":`Choose the ${$?"vertical":"horizontal"} axis`,value:S,onChange:W=>c($?s:W.target.value,$?W.target.value:o),children:j.map(W=>{const he=O.filter(N=>(["Score","Competitive Whitespace"].includes(N)?"Default axes":Ue(t.data,N)?.metric_group||"Other")===W);return he.length?r.jsx("optgroup",{label:W,children:he.map(N=>r.jsx("option",{value:N,children:iy(t,N)},N))},W):null})}),H=(S,$)=>{const W=S.key==="Intervention Readiness"?`${S.categories[$]}: ${ay[$]}`:null;return W?{className:"sc-readiness-help",tabIndex:0,"aria-describedby":"scatterReadinessTooltip",onMouseEnter:he=>B({text:W,x:he.clientX,y:he.clientY}),onMouseLeave:()=>B(null),onFocus:he=>{const N=he.currentTarget.getBoundingClientRect();B({text:W,x:N.left,y:N.bottom})},onBlur:()=>B(null)}:{}},ne=S=>({onMouseEnter:$=>f?.show(r.jsx(Fu,{data:t.data,column:S.key}),$),onMouseMove:$=>f?.move($),onMouseLeave:()=>f?.hide(),"data-axis":S.key,"data-col":S.key,role:"button",tabIndex:0,onClick:()=>p(S.key),onKeyDown:$=>sx($,()=>p(S.key))}),ge=S=>({"data-gene":S,role:"button",tabIndex:0,onClick:()=>u(S),onKeyDown:$=>sx($,()=>u(S))}),de=ax(m,v),je=ax(x,R);return r.jsxs("div",{className:"scatter-container active",id:"scatterContainer",children:[r.jsxs("div",{className:"scatter-head",children:[r.jsxs("div",{className:"scatter-title",id:"scatterTitle",children:[r.jsx("button",{className:"scatter-axis-open",...ne(x),children:x.label})," ",r.jsx("span",{className:"scatter-vs",children:"vs"})," ",r.jsx("button",{className:"scatter-axis-open",...ne(m),children:m.label})]}),r.jsxs("div",{className:"scatter-axis-pickers","aria-label":"2×2 plot axes",children:[r.jsxs("label",{className:"scatter-axis-picker",children:["Y axis",k(o,!0)]}),r.jsxs("label",{className:"scatter-axis-picker",children:["X axis",k(s,!1)]}),r.jsx("button",{type:"button",className:"scatter-swap",id:"scatterSwap",title:"Swap the two axes",onClick:()=>c(o,s),children:"Swap axes"})]}),r.jsxs("div",{className:"scatter-color-key",id:"scatterColorKey",role:"list","aria-label":"Point colour key",children:[r.jsx("span",{className:"scatter-color-key-label",children:"Point colour — therapeutic direction:"}),gC.map(S=>r.jsxs("span",{className:"scatter-color-key-item",role:"listitem",title:xC[S],children:[r.jsx("span",{className:"scatter-color-key-dot",style:{background:ex[S]}}),S]},S))]})]}),r.jsx("div",{className:"scatter-plot",id:"scatterPlot",role:"region","aria-label":"2×2 plot",tabIndex:0,onScroll:()=>{B(null),f?.hide()},children:r.jsxs("svg",{viewBox:`0 0 ${Pu} ${io}`,width:Pu,height:io,role:"img","aria-label":`${x.label} versus ${m.label}`,children:[m.kind==="ordinal"&&m.categories.map((S,$)=>r.jsx("g",{...H(m,$),children:r.jsx("rect",{className:`sc-band${$%2?" alt":""}`,x:it(C($-.5)),y:F,width:it(C($+.5)-C($-.5)),height:D})},`xb${$}`)),x.kind==="ordinal"&&x.categories.map((S,$)=>r.jsx("g",{...H(x,$),children:r.jsx("rect",{className:`sc-band${$%2?" alt":""}`,x:ft.l,y:it(z($+.5)),width:Y,height:it(z($-.5)-z($+.5))})},`yb${$}`)),je.map(S=>r.jsxs(A.Fragment,{children:[r.jsx("line",{className:"sc-grid",x1:ft.l,y1:it(z(S.value)),x2:ft.l+Y,y2:it(z(S.value))}),r.jsx("text",{...H(x,S.value),className:`sc-tick${x.key==="Intervention Readiness"?" sc-readiness-help":""}`,x:ft.l-9,y:it(z(S.value)+3),textAnchor:"end",children:ix(S.label,ft.l-14)})]},`yt${S.value}`)),de.map(S=>{const $=m.kind==="ordinal"&&de.length>6,W=it(C(S.value));return r.jsxs(A.Fragment,{children:[r.jsx("line",{className:"sc-grid",x1:W,y1:F,x2:W,y2:F+D}),r.jsx("text",{...H(m,S.value),className:`sc-tick${m.key==="Intervention Readiness"?" sc-readiness-help":""}`,x:W,y:F+D+17,textAnchor:$?"end":"middle",transform:$?`rotate(-28 ${W} ${F+D+17})`:void 0,children:ix(S.label,$?74:Math.max(52,Y/Math.max(1,de.length)-6))})]},`xt${S.value}`)}),r.jsx("line",{className:"sc-axis",x1:ft.l,y1:F+D,x2:ft.l+Y,y2:F+D}),r.jsx("line",{className:"sc-axis",x1:ft.l,y1:F,x2:ft.l,y2:F+D}),T!==null&&r.jsx("line",{className:"sc-median",x1:it(C(T)),y1:F,x2:it(C(T)),y2:F+D}),U!==null&&r.jsx("line",{className:"sc-median",x1:ft.l,y1:it(z(U)),x2:ft.l+Y,y2:it(z(U))}),r.jsxs("text",{className:"sc-axis-label sc-axis-open",...ne(m),x:ft.l+Y/2,y:io-10,textAnchor:"middle",children:[m.label," →"]}),r.jsxs("text",{className:"sc-axis-label sc-axis-open",...ne(x),transform:`translate(15,${F+D/2}) rotate(-90)`,textAnchor:"middle",children:[x.label," ","→"]}),r.jsx("text",{className:"sc-quad",x:ft.l+8,y:F+13,children:"HIGH Y"}),r.jsx("text",{className:"sc-quad",x:ft.l+Y-8,y:F+13,textAnchor:"end",children:"HIGH BOTH"}),r.jsx("text",{className:"sc-quad",x:ft.l+8,y:F+D-7,children:"LOW BOTH"}),r.jsx("text",{className:"sc-quad",x:ft.l+Y-8,y:F+D-7,textAnchor:"end",children:"HIGH X"}),_.map(S=>r.jsx("g",{className:"sc-gate-pt",...ge(S.gene),"aria-label":`Open ${S.gene} details: ${x.label} ${x.format(S.y)}, ${m.label} ${m.format(S.x)}, therapeutic direction ${S.category}, source call ${S.direction.direction_call||"Unresolved"} ${S.direction.direction_confidence_tier||"D0"}`,children:r.jsx("circle",{r:S.r,cx:it(S.px),cy:it(S.py),fill:ex[S.category],fillOpacity:S.category==="Limited Coverage"?.76:.94,stroke:S.highBoth?"#2f3029":"#4a4a42",strokeWidth:S.highBoth?1.8:1})},S.gene)),w.map(S=>r.jsxs(A.Fragment,{children:[Math.hypot(S.x-S.point.px,S.y-S.point.py)>S.point.r+11&&r.jsx("line",{className:"sc-leader",x1:it(S.point.px),y1:it(S.point.py),x2:it(S.anchor==="start"?S.x-2:S.anchor==="end"?S.x+2:S.x),y2:it(S.y-3)}),r.jsx("g",{className:"sc-gate-label",...ge(S.point.gene),"aria-label":`Open ${S.point.gene} details`,children:r.jsx("text",{className:`sc-label${S.point.highBoth?" sc-label-top":""}`,x:S.x,y:it(S.y),textAnchor:S.anchor,children:S.point.gene})})]},S.point.gene))]})}),r.jsx("div",{className:`scatter-readiness-tooltip${Z?" visible":""}`,id:"scatterReadinessTooltip",role:"tooltip","aria-hidden":!Z,style:Z?{display:"block",left:Z.x+12,top:Z.y+12}:void 0,children:Z?.text})]})}const NC=`-- A target profile uses only the normalized scientific records in
-- Exact gene symbols take precedence; an ambiguous synonym has no selected target.
WITH exact_match AS (
  SELECT t.id
  FROM targets t
  WHERE upper(t.gene_symbol) = upper(:'slug')
), candidate_ids AS (
  SELECT id FROM exact_match
  UNION ALL
  SELECT t.id
  FROM targets t
  WHERE NOT EXISTS (SELECT 1 FROM exact_match)
    AND EXISTS (
      SELECT 1 FROM unnest(t.synonyms) AS synonym(symbol)
      WHERE upper(synonym.symbol) = upper(:'slug')
    )
), selected AS (
  SELECT t.*
  FROM targets t
  JOIN candidate_ids c ON c.id = t.id
  WHERE (SELECT count(*) FROM candidate_ids) = 1
), selected_assets AS MATERIALIZED (
  SELECT e.*
  FROM asset_evidence e
  JOIN selected t ON t.id = e.target_id
  WHERE e.evidence_origin IS DISTINCT FROM 'published_clinical_candidate_target'
    AND e.evidence_origin IS DISTINCT FROM 'published_clinical_candidate_indication'
), linked_assets AS MATERIALIZED (
  SELECT a.*
  FROM therapeutic_assets a
  JOIN (SELECT DISTINCT e.asset_id FROM selected_assets e) ids ON ids.asset_id = a.id
), linked_trial_ids AS MATERIALIZED (
  SELECT unnest(e.trial_ids) AS id FROM selected_assets e
  UNION
  SELECT c.id
  FROM clinical_trials c
  JOIN (
    SELECT DISTINCT unnest(a.nct_ids) AS nct_id FROM linked_assets a
  ) nct ON nct.nct_id = c.nct_id
), selected_trials AS (
  SELECT c.*
  FROM clinical_trials c
  JOIN linked_trial_ids ids ON ids.id = c.id
)
SELECT coalesce((
  SELECT jsonb_build_object(
    'target', to_jsonb(t) - ARRAY['competition_landscape','citation_literature_labels','citation_gap_labels','citation_gap_references',
      'gene_burden_details','gene_burden_source_release','gene_burden_source_acquired_date','gene_burden_source_sha256','competition_details','competition_source_release','competition_source_sha256','competition_loaded_at','competition_baseline_details','competition_baseline_presentation','competition_baseline_method_version','competition_baseline_source_sha256','competition_baseline_loaded_at','competition_acquired_details','competition_acquired_presentation','competition_acquired_source_release','competition_acquired_source_sha256','competition_acquired_loaded_at','competition_review_source_release','competition_review_source_sha256','competition_review_reviewed_at','competition_attempt_status','competition_attempt_run_id','competition_attempt_attempted_at','competition_attempt_error_code','competition_attempt_source_release','competition_attempt_source_sha256'],
    'competition_landscape', nullif(to_jsonb(t)->'competition_landscape','null'::jsonb) - 'mapping_audit',
    'competition_reviewed', nullif(to_jsonb(t)->'competition_review_source_release','null'::jsonb) IS NOT NULL,
    -- Only the attempt status is shown; run identifiers and error codes stay in the database.
    'competition_attempt', CASE WHEN nullif(to_jsonb(t)->'competition_attempt_status','null'::jsonb) IS NOT NULL THEN jsonb_build_object(
      'status',to_jsonb(t)->'competition_attempt_status') END,
    'competition', nullif(to_jsonb(t)->'competition_details','null'::jsonb) || jsonb_build_object('source_release',to_jsonb(t)->'competition_source_release','source_sha256',to_jsonb(t)->'competition_source_sha256'),
    'gene_burden', t.gene_burden_details,
    'citations', CASE WHEN t.citation_literature_labels IS NOT NULL THEN jsonb_build_object(
      'literature_labels', t.citation_literature_labels, 'gap_labels', t.citation_gap_labels,
      'gap_references', t.citation_gap_references) END,
    'artwork', (SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'target_id',a.target_id,
      'disease_id',a.disease_id,'indication',a.indication,'src',a.src,'image_sha256',a.image_sha256,
      'evidence_fingerprint',a.evidence_fingerprint,'assessment_status',a.assessment_status,
      'assessment_reason',a.assessment_reason,'provenance',a.provenance,'composition',nullif(to_jsonb(a)->'composition','null'::jsonb),'requires_composition',coalesce((to_jsonb(a)->>'requires_composition')::boolean,false)) ORDER BY a.indication,a.src),'[]'::jsonb)
      FROM target_annotations a
      JOIN target_disease_profiles p ON p.target_id=a.target_id AND p.disease_id=a.disease_id
      -- Owner decision D24 (2026-09-26): an unreviewed image without a recorded problem is served,
      -- unlabeled; a reviewed image only while bound to the placement's current direction evidence.
      -- withheld_policy, withheld_claim and retired rows are never served.
      WHERE a.target_id=t.id AND a.annotation_kind='artwork'
      AND ((NOT coalesce((to_jsonb(a)->>'requires_composition')::boolean,false) AND nullif(to_jsonb(a)->'composition','null'::jsonb) IS NULL) OR (
        nullif(to_jsonb(a)->'composition','null'::jsonb) IS NOT NULL
        AND nullif(to_jsonb(a)->'composition','null'::jsonb)->>'image_sha256'=a.image_sha256
        AND nullif(to_jsonb(a)->'composition','null'::jsonb)->>'version'='1'
        AND nullif(to_jsonb(a)->'composition','null'::jsonb)->>'required'='true'
        AND CASE WHEN jsonb_typeof(nullif(to_jsonb(a)->'composition','null'::jsonb)->'panels')='array'
          THEN jsonb_array_length(nullif(to_jsonb(a)->'composition','null'::jsonb)->'panels')=3 ELSE false END))
      AND (a.assessment_status='review_required' OR (a.assessment_status='reviewed'
      AND a.evidence_fingerprint IS NOT NULL
      AND a.evidence_fingerprint=p.direction_evidence_fingerprint))),
    'diseases', (
      -- The reviewed genetics scope (diseases.genetic_scope_*) is build provenance, not profile data.
      SELECT coalesce(jsonb_agg(to_jsonb(d) - 'missing_data_rules' - ARRAY['genetic_scope_ot_release',
        'genetic_scope_ot_api_version','genetic_scope_evidence_fetched_at','genetic_scope_method_id',
        'genetic_scope_root_disease_ids','genetic_scope_review_root_disease_ids','genetic_scope_terms',
        'genetic_scope_denied_terms','genetic_scope_eligible_gwas_studies','genetic_scope_blank_state',
        'genetic_scope_blank_explanation','genetic_scope_source','genetic_scope_eligibility_modules',
        'genetic_scope_members','genetic_scope_members_scored','genetic_scope_artifact_sha256']
        ORDER BY d.display_order NULLS LAST, d.code, d.id), '[]'::jsonb)
      FROM diseases d
    ),
    -- The retired September 10 import columns (literature methods text, full-text references and
    -- mechanism citation links) are never served (migration 20260927_r7c_legacy_profile_citation_columns).
    'profiles', (
      SELECT coalesce(jsonb_agg((to_jsonb(p) - 'metric_annotations' - 'literature_methods_text' - 'literature_full_text_references' - 'mechanism_key_citation_urls') || jsonb_build_object('gaps', target_atlas_core.active_profile_items(p.gaps, p.gaps_opportunities_review->'withheld'->'gaps'), 'opportunities', target_atlas_core.active_profile_items(p.opportunities, p.gaps_opportunities_review->'withheld'->'opportunities'), 'prose_claim_audit', target_atlas_core.active_prose_claim_audit(p.prose_claim_audit, p.gaps, p.opportunities, p.gaps_opportunities_review->'withheld')) ORDER BY d.display_order NULLS LAST, d.code, p.id), '[]'::jsonb)
      FROM target_disease_profiles p
      JOIN diseases d ON d.id = p.disease_id
      WHERE p.target_id = t.id
    ),
    'genetics', (
      SELECT coalesce(jsonb_agg(to_jsonb(g) - ARRAY['somatic_driver_evidence_id', 'somatic_driver_datasource_id', 'somatic_driver_ot_disease_id',
        'somatic_driver_ot_disease_name', 'somatic_driver_query_root_disease_id', 'somatic_driver_evidence_score',
        'somatic_driver_resource_score', 'somatic_driver_cohort_id', 'somatic_driver_cohort_short_name',
        'somatic_driver_cohort_description', 'somatic_driver_methods', 'somatic_driver_mutated_samples',
        'somatic_driver_literature', 'somatic_driver_eligible', 'somatic_driver_exclusion_rule',
        'somatic_driver_exclusion_reason', 'somatic_driver_rule_version', 'somatic_driver_ot_release',
        'somatic_driver_fetched_at', 'burden_interpretation', 'burden_interpretation_version', 'burden_evidence', 'burden_phenotype_id', 'burden_phenotype_label', 'burden_indication_label', 'burden_cohort_description', 'burden_explanation', 'burden_study_wide_significance', 'burden_therapeutic_direction', 'burden_source_url']
        -- The Genebass interpretation object from its typed columns (or the older jsonb column).
        || jsonb_build_object('burden_interpretation', coalesce(to_jsonb(g)->'burden_interpretation',
          CASE WHEN to_jsonb(g)->>'burden_interpretation_version' IS NOT NULL THEN jsonb_build_object(
            'version', to_jsonb(g)->'burden_interpretation_version', 'burden_evidence', to_jsonb(g)->'burden_evidence',
            'phenotype_id', to_jsonb(g)->'burden_phenotype_id', 'phenotype_label', to_jsonb(g)->'burden_phenotype_label',
            'indication_label', to_jsonb(g)->'burden_indication_label', 'cohort_description', to_jsonb(g)->'burden_cohort_description',
            'explanation', to_jsonb(g)->'burden_explanation', 'study_wide_significance', to_jsonb(g)->'burden_study_wide_significance',
            'therapeutic_direction', to_jsonb(g)->'burden_therapeutic_direction', 'source_url', to_jsonb(g)->'burden_source_url',
            'phenotype', to_jsonb(g)->'reported_context', 'variant_mask', to_jsonb(g)->'variant_annotation') END))
        ORDER BY g.display_order NULLS LAST, g.input_position NULLS LAST, g.result_kind, g.id), '[]'::jsonb)
      FROM genetic_results g
      WHERE g.target_id = t.id
        AND g.assessment_status IS DISTINCT FROM 'withdrawn'
        AND g.result_kind <> 'clingen' -- superseded target-wide context; use matched mendelian_support
        AND (g.result_kind <> 'clinvar' OR g.clinvar_current)
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(g.gwas_exclusion_details, '[]'::jsonb)) reason
                        WHERE reason->>'module' = 'disease_scope' OR
                          (reason->>'module' = 'gwas' AND reason->>'rule' = 'study_eligibility' AND
                           reason->>'reason' IN ('trait_not_indication', 'cross_trait_composite',
                             'mortality_or_multimorbidity_composite', 'broader_phenotype_minority', 'composite_with_risk_factor')))
        AND g.result_kind NOT IN ('gwas', 'somatic_driver') -- historical snapshot and redundant supplement: audit only
        AND (g.result_kind <> 'gwas_credible_set' OR g.gwas_current)
    ),
    'expression', (
      SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.result_kind, e.display_order NULLS LAST, e.reported_context NULLS LAST, e.study_id NULLS LAST, e.id), '[]'::jsonb)
      FROM expression_results e
      WHERE e.target_id = t.id
        AND (e.result_kind <> 'single_cell_differential_expression' OR e.analysis_status='tested')
        -- Any row the loader marked superseded or withheld stays for audit only.
        AND (e.analysis_status IS NULL OR e.analysis_status='tested')
    ),
    -- Database-owned executive-summary rules (FDR direction, reportable population).
    'expression_summary', (
      SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.target_disease_profile_id), '[]'::jsonb)
      FROM profile_expression_summary s
      WHERE s.target_id = t.id
    ),
    'publications', (
      SELECT coalesce(jsonb_agg(to_jsonb(e) || jsonb_build_object('publication',
        jsonb_build_object('id', p.id, 'title', p.title, 'year', p.year, 'first_publication_date', p.first_publication_date, 'online_publication_date', p.online_publication_date, 'print_publication_date', p.print_publication_date, 'publication_year_basis', p.publication_year_basis, 'publication_date_source_url', p.publication_date_source_url, 'pmid', p.pmid, 'doi', p.doi))
        ORDER BY e.disease_id NULLS LAST, e.target_disease_profile_id NULLS LAST, e.evidence_origin, e.display_order NULLS LAST, e.id), '[]'::jsonb)
      FROM publication_evidence e
      JOIN publications p ON p.id = e.publication_id
      WHERE e.target_id = t.id
        -- Retain superseded occurrences for audit without exposing them as active evidence.
        AND e.evidence_origin IS DISTINCT FROM 'superseded_profile_duplicate'
        AND coalesce(e.target_disease_assessment->>'status','') <> 'retracted'
    ),
    'assets', (
      SELECT coalesce(jsonb_agg((to_jsonb(e) - 'trial_source_observations') || jsonb_build_object('asset',
        jsonb_build_object('id', a.id, 'asset_name', a.asset_name, 'drug_id', a.drug_id, 'modality', a.modality, 'nct_ids', a.nct_ids))
        ORDER BY e.disease_id NULLS LAST, e.target_disease_profile_id NULLS LAST, e.evidence_origin, e.display_order NULLS LAST, e.id), '[]'::jsonb)
      FROM selected_assets e
      JOIN linked_assets a ON a.id = e.asset_id
    ),
    'clinical_candidates', (
      SELECT coalesce(jsonb_agg((to_jsonb(e) - 'trial_source_observations') || jsonb_build_object('asset',
        jsonb_build_object('id', a.id, 'asset_name', a.asset_name, 'drug_id', a.drug_id, 'modality', a.modality, 'nct_ids', a.nct_ids))
        ORDER BY e.disease_id NULLS LAST, e.evidence_origin, e.display_order NULLS LAST, e.id), '[]'::jsonb)
      FROM asset_evidence e
      LEFT JOIN therapeutic_assets a ON a.id = e.asset_id
      WHERE e.target_id = t.id
        AND e.evidence_origin IN ('published_clinical_candidate_target', 'published_clinical_candidate_indication')
    ),
    'annotations', (
      -- Pathways precede mechanism assignments; artwork is served in 'artwork', profile items never.
      SELECT coalesce(jsonb_agg(to_jsonb(a) - ARRAY['indication', 'src', 'image_sha256', 'evidence_fingerprint',
          'assessment_status', 'assessment_reason', 'provenance', 'target_disease_profile_id', 'item_kind', 'item_text',
          'text_md5', 'asserted_direction', 'dependencies', 'authored_dependency_fingerprint',
          'current_dependency_fingerprint', 'review_status', 'withheld_reason', 'rule_version', 'composition', 'requires_composition']
        ORDER BY a.annotation_kind = 'disease_mechanism_assignment', a.display_order NULLS LAST, a.source_position NULLS LAST, a.id), '[]'::jsonb)
      FROM target_annotations a
      WHERE a.target_id = t.id AND a.annotation_kind IN ('reactome_pathway', 'disease_mechanism_assignment')
    ),
    'trials', (
      SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.nct_id, c.id), '[]'::jsonb)
      FROM selected_trials c
    )
  )
  FROM selected t
), 'null'::jsonb)::text;
`,kC=`WITH selected AS (
 SELECT d.* FROM diseases d
 WHERE lower(coalesce(d.dashboard_profile_parameter,d.profile_parameter,d.code))=lower(:'slug')
), disease_docs AS (
 -- The reviewed genetics scope (diseases.genetic_scope_*) is build provenance, not dashboard data.
 SELECT x.id, x.code, x.display_order, to_jsonb(x) - ARRAY['genetic_scope_ot_release','genetic_scope_ot_api_version',
   'genetic_scope_evidence_fetched_at','genetic_scope_method_id','genetic_scope_root_disease_ids',
   'genetic_scope_review_root_disease_ids','genetic_scope_terms','genetic_scope_denied_terms',
   'genetic_scope_eligible_gwas_studies','genetic_scope_blank_state','genetic_scope_blank_explanation',
   'genetic_scope_source','genetic_scope_eligibility_modules','genetic_scope_members',
   'genetic_scope_members_scored','genetic_scope_artifact_sha256'] AS doc
 FROM selected x
), profile_fields AS (
 -- DASHBOARD_PROFILE_FIELDS (src/features/dashboard/dashboardData.ts) and every metric's column.
 -- The profile API serves the other profile fields.
 SELECT ARRAY['id','disease_id','cohort_status','inclusion_channel','admission_channels','supporting_channels',
   'dashboard_score','score_rank','score_disease_score','score_disease_score_adjusted','score_disease_coverage',
   'score_developability_coverage','score_shrinkage_factor','overall_evidence_coverage',
   'open_targets_association_score','metric_annotations','scientific_validity','single_cell_de_unavailability',
   'direction_call','direction_label','direction_confidence_tier','dashboard_therapeutic_direction',
   'direction_burden_status','direction_burden_label','direction_burden_direction','direction_burden_rationale',
   'direction_burden_qualifies','direction_burden_source','direction_burden_source_url','direction_burden_beta',
   'direction_burden_direction_on_target','direction_burden_direction_on_trait','direction_burden_disease_id',
   'direction_burden_mask_class','direction_burden_odds_ratio','direction_burden_p_value','direction_burden_project',
   'direction_burden_source_phenotype','direction_burden_threshold',
   'direction_clinical_status','direction_clinical_label','direction_clinical_direction','direction_clinical_rationale',
   'direction_clinical_qualifies','direction_clinical_source','direction_clinical_source_url',
   'direction_literature_status','direction_literature_label','direction_literature_direction',
   'direction_literature_rationale','direction_literature_qualifies','direction_literature_source',
   'direction_literature_source_url',
   'direction_twas_status','direction_twas_label','direction_twas_direction','direction_twas_rationale',
   'direction_twas_qualifies','direction_twas_source','direction_twas_source_url',
   'readiness_label','readiness_status','readiness_stage_index','readiness_maximum_same_disease_phase',
   'dashboard_intervention_readiness','clinical_candidate_maximum_phase','mendelian_label','mendelian_confidence_tier',
   'literature_claim_policy_version','literature_assessment_notice','literature_support_score',
   'literature_direction_label','literature_direction_assessment_status',
   'literature_human_genetics_score','literature_human_genetics_assessment_status',
   'literature_patient_samples_score','literature_patient_samples_assessment_status',
   'literature_patient_samples_papers_reported','literature_patient_samples_support',
   'literature_in_vivo_score','literature_in_vivo_assessment_status','literature_in_vivo_papers_reported',
   'literature_in_vivo_support',
   'literature_in_vitro_score','literature_in_vitro_assessment_status','literature_in_vitro_papers_reported',
   'literature_in_vitro_support']
   || coalesce(array_agg(m.profile_column) FILTER (WHERE m.profile_column IS NOT NULL),'{}'::text[]) AS names
 FROM selected d LEFT JOIN dashboard_metrics m ON m.disease_id=d.id
), profile_rows AS MATERIALIZED (
 SELECT p.id,p.target_id,p.disease_id,p.readiness_representative_drug_id,p.direction_clinical_asset_disease_name,p.dashboard_row_position,p.score_input_states,
   -- Fields missing from an older or newer release stay absent.
   coalesce((SELECT jsonb_object_agg(n,r.stored_profile->n) FROM unnest(f.names) n WHERE r.stored_profile ? n),'{}'::jsonb)
   -- Annotations ship only the missing-data state the dashboard reads (plus E's basis note of a measured value), never historical values (H).
   || jsonb_build_object('metric_annotations',(SELECT coalesce(jsonb_object_agg(a.key,
     jsonb_strip_nulls(jsonb_build_object('availability',a.value->'availability','missing_data_explanation',a.value->'missing_data_explanation','missing_data_note',a.value->'missing_data_note',
       -- E: the recorded basis of a measured value ("2 of 9 tested cell types"); never for withheld or unmeasured cells.
       'value_note',CASE WHEN a.value->>'availability' IN ('present','measured_zero','assessed_none') THEN a.value->'value_note' END))),
     CASE WHEN p.metric_annotations IS NOT NULL THEN '{}'::jsonb END)
     FROM jsonb_each(p.metric_annotations) a WHERE jsonb_typeof(a.value)='object')) AS profile,
   -- DASHBOARD_TARGET_FIELDS; the profile API serves the rest of the target.
   (SELECT jsonb_object_agg(n,r.stored_target->n) FROM unnest(ARRAY['id','gene_symbol','ensembl_id','protein_name','synonyms',
     'target_classes']) n WHERE r.stored_target ? n) AS target
 FROM target_disease_profiles p JOIN selected d ON p.disease_id=d.id
 JOIN targets t ON t.id=p.target_id CROSS JOIN profile_fields f
 -- OFFSET 0 keeps PostgreSQL from inlining to_jsonb once per field lookup.
 CROSS JOIN LATERAL (SELECT to_jsonb(p) AS stored_profile,to_jsonb(t) AS stored_target OFFSET 0) r WHERE p.dashboard_member
), empty_columns AS MATERIALIZED (
 -- Presentation projection over the COMPLETE disease cohort, before browser filters/paging.
 -- Zero and false are data. Computed columns have no required stored scalar and stay.
 -- Scored blanks can be omitted only under the release's cohort-withholding policy.
 SELECT m.metric_name, m.profile_column
 FROM dashboard_metrics m JOIN selected d ON d.id=m.disease_id
 WHERE m.metric_name=ANY(d.dashboard_visible_columns) AND m.profile_column IS NOT NULL
   AND m.metric_name NOT IN ('Score','Disease Evidence','Developability','Intervention Readiness','Therapeutic Direction')
   AND (NOT m.scoring_eligible OR d.scoring_policy #>> '{combine,degenerate_columns}'='withheld')
   AND NOT EXISTS (
     SELECT 1 FROM profile_rows p
     WHERE jsonb_typeof(p.profile->m.profile_column) IN ('number','boolean','string')
       AND p.profile->>m.profile_column NOT IN ('','n/a','undefined')
   )
), omitted AS (
 -- Remove aliases of the same empty field too, so hidden definitions cannot reintroduce it.
 SELECT coalesce(array_agg(DISTINCT m.metric_name),'{}'::text[]) AS names,
        coalesce(array_agg(DISTINCT m.profile_column),'{}'::text[]) AS fields
 FROM dashboard_metrics m JOIN selected d ON d.id=m.disease_id
 WHERE m.profile_column IN (SELECT profile_column FROM empty_columns)
), served_metrics AS MATERIALIZED (
 SELECT m.* FROM dashboard_metrics m JOIN selected d ON d.id=m.disease_id
 WHERE NOT m.metric_name=ANY((SELECT names FROM omitted)::text[])
), served_policy AS (
 SELECT CASE WHEN d.scoring_policy ? 'missing_state_overrides'
   THEN jsonb_set(d.scoring_policy, '{missing_state_overrides}',
     (d.scoring_policy->'missing_state_overrides') - o.names)
   ELSE d.scoring_policy END AS policy
 FROM selected d CROSS JOIN omitted o
), served_disease AS (
 SELECT x.doc || jsonb_build_object(
   'dashboard_visible_columns', ARRAY(SELECT c FROM unnest(d.dashboard_visible_columns) c WHERE NOT c=ANY(o.names)),
   'dashboard_czi_columns', ARRAY(SELECT c FROM unnest(d.dashboard_czi_columns) c WHERE NOT c=ANY(o.names)),
   'dashboard_removed_columns', ARRAY(SELECT c FROM unnest(d.dashboard_removed_columns) c WHERE NOT c=ANY(o.names)),
   -- Only per-cell states are consumed at runtime; source matching rules stay in PostgreSQL.
   'missing_data_rules', d.missing_data_rules - ARRAY['rules','scrna_de_markers','scrna_de_presence_suffix'],
   'scoring_policy', (SELECT policy FROM served_policy)) AS doc
 FROM selected d JOIN disease_docs x ON x.id=d.id CROSS JOIN omitted o
), rows AS (
 SELECT p.id,p.dashboard_row_position,json_build_object(
   'profile',(p.profile - o.fields) || jsonb_build_object(
     'metric_annotations',(p.profile->'metric_annotations') - o.fields),
   'target',p.target,'metric_states',coalesce(p.score_input_states,'{}'::jsonb) - o.names,
   'metric_values',(SELECT coalesce(jsonb_object_agg(m.metric_name,
       CASE WHEN jsonb_typeof(p.profile -> m.profile_column) IN ('number','string','boolean')
         THEN p.profile -> m.profile_column ELSE 'null'::jsonb END), '{}'::jsonb)
     FROM served_metrics m WHERE m.profile_column IS NOT NULL)
 ) AS data FROM profile_rows p CROSS JOIN omitted o
), representative_assets AS (
 SELECT p.target_id,t.drug_id,t.modality,
   coalesce(array_agg(DISTINCT i.label ORDER BY i.label)
     FILTER (WHERE a.evidence_origin='published_known_drugs' AND i.label IS NOT NULL),'{}'::text[]) AS reported_indications
 FROM profile_rows p JOIN asset_evidence a ON a.target_id=p.target_id
 JOIN therapeutic_assets t ON t.id=a.asset_id AND t.drug_id=p.readiness_representative_drug_id
 LEFT JOIN LATERAL unnest(a.reported_indications) i(label)
   ON a.evidence_origin='published_known_drugs' AND i.label=p.direction_clinical_asset_disease_name
 GROUP BY p.target_id,t.drug_id,t.modality

)
SELECT json_build_object(
 'disease',(SELECT doc FROM served_disease),'scoring_policy',(SELECT policy FROM served_policy),
 'scored_metric_count',(SELECT count(*) FROM served_metrics x WHERE x.scoring_eligible),
 -- The disease menu needs identities/routes, not other diseases' metric configurations.
 'diseases',(SELECT json_agg(json_build_object('id',x.id,'code',x.code,'name',x.name,
   'display_name',x.display_name,'category',x.category,'source_keys',x.source_keys,
   'dashboard_view_keys',x.dashboard_view_keys,'dashboard_profile_parameter',x.dashboard_profile_parameter,
   'profile_parameter',x.profile_parameter) ORDER BY x.display_order NULLS LAST,x.code) FROM diseases x),
 -- source_provenance is rebuilt from its typed columns (or the older jsonb column).
 'metrics',(SELECT coalesce(jsonb_agg((to_jsonb(x) - ARRAY['source_provenance','source_policy','source_status',
     'source_as_of_status','source_basis','source_dataset_ids','source_tissue'])
   || jsonb_build_object('source_provenance', coalesce(to_jsonb(x)->'source_provenance',
     CASE WHEN to_jsonb(x)->>'source_policy' IS NOT NULL THEN jsonb_build_object('policy',to_jsonb(x)->'source_policy',
       'source_status',to_jsonb(x)->'source_status','as_of_status',to_jsonb(x)->'source_as_of_status',
       'basis',to_jsonb(x)->'source_basis','dataset_ids',to_jsonb(x)->'source_dataset_ids','tissue',to_jsonb(x)->'source_tissue') END))
   ORDER BY x.display_position NULLS LAST,x.metric_name),'[]'::jsonb) FROM served_metrics x),
 'rows',(SELECT coalesce(json_agg(data ORDER BY dashboard_row_position,id),'[]'::json) FROM rows),
 'genetic_assessments',(SELECT coalesce(jsonb_agg(to_jsonb(g) - ARRAY['somatic_driver_evidence_id', 'somatic_driver_datasource_id', 'somatic_driver_ot_disease_id', 'somatic_driver_ot_disease_name',
   'somatic_driver_query_root_disease_id', 'somatic_driver_evidence_score', 'somatic_driver_resource_score', 'somatic_driver_cohort_id',
   'somatic_driver_cohort_short_name', 'somatic_driver_cohort_description', 'somatic_driver_methods', 'somatic_driver_mutated_samples',
   'somatic_driver_literature', 'somatic_driver_eligible', 'somatic_driver_exclusion_rule', 'somatic_driver_exclusion_reason',
   'somatic_driver_rule_version', 'somatic_driver_ot_release', 'somatic_driver_fetched_at', 'burden_interpretation', 'burden_interpretation_version', 'burden_evidence', 'burden_phenotype_id', 'burden_phenotype_label', 'burden_indication_label', 'burden_cohort_description', 'burden_explanation', 'burden_study_wide_significance', 'burden_therapeutic_direction', 'burden_source_url']
   || jsonb_build_object('burden_interpretation', to_jsonb(g)->'burden_interpretation')
   ORDER BY g.target_disease_profile_id,g.evidence_family,g.id),'[]'::jsonb) FROM genetic_results g WHERE g.target_disease_profile_id IN (SELECT id FROM rows) AND g.evidence_family IS NOT NULL),
 'annotations',(SELECT coalesce(json_agg(json_build_object(
   'id',a.id,'target_id',a.target_id,'disease_id',a.disease_id,'annotation_kind',a.annotation_kind,
   'mechanism_id',a.mechanism_id,'mechanism_label',a.mechanism_label,'evidence_level',a.evidence_level,'is_proxy',a.is_proxy
   ) ORDER BY a.target_id,a.display_order NULLS LAST,a.id),'[]'::json)
   FROM target_annotations a WHERE a.target_id IN (SELECT target_id FROM profile_rows)
   AND a.disease_id=d.id AND a.annotation_kind='disease_mechanism_assignment'),
 'representative_assets',(SELECT coalesce(json_agg(a ORDER BY a.target_id,a.drug_id),'[]'::json) FROM representative_assets a),
 'target_page_genes',(SELECT json_agg(t.gene_symbol ORDER BY t.gene_symbol) FROM targets t WHERE t.published_target))::text
FROM selected d;
`;function rx(t){return typeof t=="object"&&t!==null&&!Array.isArray(t)}function RC(t){return`'${t.replaceAll("'","''")}'`}function sy(t,a){const s=a.replace(/\.html$/,"");if(!/^[A-Za-z0-9_.-]+$/.test(s))throw new Error("Invalid identifier");return t.replaceAll(":'slug'",RC(s))}async function ry(t,a){const s=await Qb("app.query",{sql:t},a);if(!rx(s)||!Array.isArray(s.columns)||!s.columns.every(o=>typeof o=="string")||!Array.isArray(s.rows)||s.row_count!==s.rows.length||typeof s.truncated!="boolean")throw new Error("Invalid app query response");if(s.truncated)throw new Error("Database query response was truncated");if(s.rows.length===0)return null;if(s.rows.length!==1||s.columns.length!==1||!rx(s.rows[0])||Object.keys(s.rows[0]).length!==1||typeof s.rows[0][s.columns[0]]!="string")throw new Error("Invalid app query document");try{return JSON.parse(s.rows[0][s.columns[0]])}catch{throw new Error("Invalid JSON in app query response")}}async function ly(t,a){const s=await fetch(t,{signal:a});if(s.status===404)return null;if(!s.ok){const o=await s.json().catch(()=>null),c=typeof o=="object"&&o!==null&&"error"in o&&typeof o.error=="string"?o.error:`Database request failed (${s.status}).`;throw new Error(c)}return s.json()}async function TC(t,a){return Pr()?ry(sy(NC,t),a):ly(`/api/targets/${encodeURIComponent(t)}`,a)}async function DC(t,a){return Pr()?ry(sy(kC,t),a):ly(`/api/dashboard/${encodeURIComponent(t)}`,a)}const MC=new D0({defaultOptions:{queries:{staleTime:1/0,gcTime:1/0,retry:!1}}}),fp={dashboard:t=>["dashboard",t],profile:t=>["profile",t]};function oy(t){return{queryKey:fp.dashboard(t),queryFn:({signal:a})=>DC(t,a)}}function cy(t){return{queryKey:fp.profile(t),queryFn:({signal:a})=>TC(t,a)}}const dy=A.createContext(null);function uy({value:t,children:a}){if(!t)throw new Error("Profile citations are missing. Load the matching database release.");return r.jsx(dy.Provider,{value:t,children:a})}function py(){const t=A.useContext(dy);if(!t)throw new Error("Profile citations require a ProfileCitationProvider.");return t}function OC({gene:t,children:a}){const s=tb(cy(t));return s.isPending?r.jsx("p",{role:"status",children:"Loading target details…"}):s.error?r.jsxs("div",{role:"alert",children:[r.jsx("p",{children:pp(s.error)}),r.jsx("button",{type:"button",disabled:s.isFetching,onClick:()=>{s.refetch()},children:"Retry"})]}):s.data?r.jsx(uy,{value:s.data.citations,children:typeof a=="function"?a(s.data):a}):r.jsx("p",{role:"alert",children:"Target profile unavailable."})}function LC(t){const a=t?.find(s=>s.trim())?.replace(/\s+/g," ").trim();if(!a)return"";for(const{segment:s}of new Intl.Segmenter("en",{granularity:"sentence"}).segment(a))return s.trim();return""}function zC({current:t}){return r.jsx("div",{className:"axis-rubric-ladder",children:is.map((a,s)=>r.jsxs("div",{className:"axis-rubric-rung"+(t===a?" is-current":""),children:[r.jsxs("strong",{children:[s," · ",Cn(a)]}),r.jsx("span",{children:ay[s]})]},a))})}function BC({model:t,axis:a}){return a==="Therapeutic Direction"?r.jsxs(r.Fragment,{children:[r.jsx("p",{className:"axis-rubric-lede",children:"Which modulation direction is supported for this target in this disease?"}),r.jsxs("div",{className:"axis-rubric-method",children:[r.jsx("b",{children:"How it is analyzed:"})," The rubric evaluates two explicit hypotheses—",r.jsx("b",{children:"increase or restore target activity"})," and"," ",r.jsx("b",{children:"decrease or inhibit target activity"}),". It assigns a categorical call and confidence rung from source-backed, direction-harmonized evidence. It is not a weighted average, classifier, or probability of success."]}),r.jsx("div",{className:"axis-rubric-section-title",children:"Calls"}),r.jsxs("div",{className:"axis-rubric-ladder",children:[r.jsxs("div",{className:"axis-rubric-rung",children:[r.jsx("strong",{children:"Decrease / inhibit"}),r.jsx("span",{children:"Qualifying evidence supports reducing target activity."})]}),r.jsxs("div",{className:"axis-rubric-rung",children:[r.jsx("strong",{children:"Increase / restore"}),r.jsx("span",{children:"Qualifying evidence supports increasing or restoring target activity."})]}),r.jsxs("div",{className:"axis-rubric-rung",children:[r.jsx("strong",{children:"Context-specific"}),r.jsx("span",{children:"Direction depends materially on cell type, disease stage, genotype, dose, or modality."})]}),r.jsxs("div",{className:"axis-rubric-rung",children:[r.jsx("strong",{children:"Conflicting"}),r.jsx("span",{children:"Credible qualifying families support opposing directions."})]}),r.jsxs("div",{className:"axis-rubric-rung",children:[r.jsx("strong",{children:"Unresolved"}),r.jsx("span",{children:"No qualifying held source establishes a therapeutic modulation direction."})]})]}),r.jsx("div",{className:"axis-rubric-section-title",children:"Confidence ladder"}),r.jsxs("div",{className:"axis-rubric-ladder",children:[r.jsxs("div",{className:"axis-rubric-rung",children:[r.jsx("strong",{children:"D0 · Unresolved"}),r.jsx("span",{children:"No qualifying signed family."})]}),r.jsxs("div",{className:"axis-rubric-rung",children:[r.jsx("strong",{children:"D1 · Suggested"}),r.jsx("span",{children:"One qualifying family, or a source-backed context-specific call."})]}),r.jsxs("div",{className:"axis-rubric-rung",children:[r.jsx("strong",{children:"D2 · Convergent"}),r.jsx("span",{children:"Two distinct qualifying evidence classes agree."})]}),r.jsxs("div",{className:"axis-rubric-rung",children:[r.jsx("strong",{children:"D3 · Triangulated"}),r.jsx("span",{children:"Direction-harmonized human genetics and an orthogonal disease-context perturbation agree."})]}),r.jsxs("div",{className:"axis-rubric-rung",children:[r.jsx("strong",{children:"Conflict"}),r.jsx("span",{children:"Qualifying families disagree; the rubric does not break the tie."})]})]}),r.jsx("div",{className:"axis-rubric-section-title",children:"Evidence eligible to move the call"}),r.jsxs("div",{className:"axis-rubric-card",children:[r.jsx("h4",{children:"Direction-harmonized coding burden"}),r.jsx("p",{children:"Significant LoF/GoF variation must be linked to risk or protection for the selected disease. The current exome-wide threshold is p≤2.5×10⁻⁶."})]}),r.jsxs("div",{className:"axis-rubric-card",children:[r.jsx("h4",{children:"Disease-context directional perturbation"}),r.jsx("p",{children:"A signed CRISPRi/CRISPRa or comparable experiment must connect increased or decreased target activity to a beneficial disease-relevant phenotype."})]}),r.jsxs("div",{className:"axis-rubric-card",children:[r.jsx("h4",{children:"Curated literature synthesis"}),r.jsx("p",{children:"A reviewable target–disease record must state the proposed direction, rationale, supporting evidence and cautions. It counts as one family regardless of the number of papers summarized."})]}),r.jsxs("div",{className:"axis-rubric-card",children:[r.jsx("h4",{children:"Signed, colocalized regulatory genetics"}),r.jsx("p",{children:"A disease-matched S-MultiXcan result must pass the configured PICCOLO H4≥0.90 gate and a transcriptome-wide p-value threshold. Consistent tissue z-signs nominate increase or decrease; mixed signs produce a context-specific call."})]}),r.jsx("div",{className:"axis-rubric-section-title",children:"Clinical context"}),r.jsxs("div",{className:"axis-rubric-method",children:[r.jsx("b",{children:"Disease-matched clinical pharmacology"})," is shown as context but cannot advance the call or confidence. Clinical outcomes may also occur in literature, so no unbiased holdout is established. Disease-state expression alone and an unpaired eQTL sign do not nominate therapeutic direction. Regulatory genetics is used only where an exact disease match is configured; other target–disease assessments remain explicitly not covered."]}),r.jsxs("p",{className:"axis-rubric-note",children:[r.jsx("b",{children:"Plot interpretation:"})," this categorical axis groups strategies; left-to-right position is not a quality ranking."]})]}):a==="Intervention Readiness"?r.jsxs(r.Fragment,{children:[r.jsx("p",{className:"axis-rubric-lede",children:"How directly do we know how to modulate this target?"}),r.jsxs("div",{className:"axis-rubric-method",children:[r.jsx("b",{children:"How it is analyzed:"})," The target receives the highest rung whose fixed evidence requirement is met. The inputs are Open Targets small-molecule/antibody tractability and target-directed clinical-candidate records. Nothing is averaged, normalized, or fitted. genetic evidence is never reused on this axis."]}),r.jsxs("p",{className:"axis-rubric-note",children:[r.jsx("b",{children:"Missingness rule:"})," No documented route is a completed source assessment with neither qualifying tractability nor clinical precedent. A target without an assessment is labeled Not assessed and is not drawn on the chart, rather than placed at rung 0."]}),r.jsx("div",{className:"axis-rubric-section-title",children:"Anchored readiness ladder"}),r.jsx(zC,{}),r.jsx("div",{className:"axis-rubric-section-title",children:"What this axis deliberately does not claim"}),r.jsxs("div",{className:"axis-rubric-card",children:[r.jsx("h4",{children:"Clinical precedent is not therapeutic validation"}),r.jsx("p",{children:"A Phase 1+ asset shows that a modality has reached humans against the target. It does not prove disease efficacy, CNS exposure, a safe therapeutic index, or the correct modulation direction."}),r.jsx("span",{className:"axis-rubric-chip",children:"modality maturity"}),r.jsx("span",{className:"axis-rubric-chip",children:"tractability"}),r.jsx("span",{className:"axis-rubric-chip",children:"clinical precedent"})]}),r.jsx("div",{className:"axis-rubric-section-title",children:"Where the full feasibility rubric fits"}),r.jsx("div",{className:"axis-rubric-method",children:"After a target, direction, modality, tissue/cell destination, biomarker, population, and product profile are declared, the separate six-gate program rubric assesses: (1) intervention concept and direction, (2) modality–target match, (3) delivery and exposure, (4) safety and therapeutic index, (5) target engagement/PD, and (6) translational disease context. Its worst critical status determines Blocked, Unresolved, Conditional, or Ready. Because those program records do not yet exist for each target–disease cohort, that rubric is not used as the plot axis."})]}):r.jsxs(r.Fragment,{children:[r.jsx("p",{className:"axis-rubric-lede",children:a}),r.jsxs("div",{className:"axis-rubric-method",children:[r.jsx("div",{className:"axis-rubric-method-title",children:"How it is plotted"}),r.jsx("p",{children:"The chart uses the stored dashboard value for this target and disease without reweighting or combining it with the other axis. Numeric values retain their native scale; categorical values use ordered display bands. A target without a value on either selected axis is not drawn."})]}),r.jsx("div",{className:"axis-rubric-section-title",children:"Column definition"}),r.jsxs("div",{className:"axis-rubric-card",children:[r.jsx("h4",{children:Ue(t.data,a)?.metric_group||"Other"}),r.jsx(FC,{description:Ue(t.data,a)?.description||"No additional column definition is available."})]}),r.jsxs("div",{className:"axis-rubric-guide",children:[r.jsx("div",{className:"axis-rubric-guide-title",children:"2×2 guide"}),r.jsx("p",{children:"For continuous columns, the dashed line is the median among currently plotted targets. It is a visual comparison guide, not a scientific or decision threshold."})]})]})}function FC({description:t}){const a=t.trim().replace(/\be\.g\./g,"e§g§").replace(/\bi\.e\./g,"i§e§").replace(/\bet al\./g,"et al§").replace(/\bU\.S\./g,"U§S§").replace(/([.!?])\s+(?=[A-Z0-9“‘])/g,`$1
`).split(/\n+/).map(u=>u.trim().replace(/e§g§/g,"e.g.").replace(/i§e§/g,"i.e.").replace(/et al§/g,"et al.").replace(/U§S§/g,"U.S.")).filter(Boolean),s=[],o=[],c=()=>{for(;o.length;)s.push(r.jsx("p",{children:r.jsx(Cr,{text:o.splice(0,2).join(" ")})},s.length))};for(const u of a){const p=u.match(/^([^:]{2,46}):\s*(.+)$/),f=p?.[1].trim()||"",g=p?.[2].trim()||"",m=/^(source|missingness policy|coverage adjustment(?: \(shrinkage\))?|implementation status)$/i.test(f),x=p&&!m?g.split(";").map(v=>v.trim()).filter(Boolean):[];if(x.length>=3){c(),s.push(r.jsxs("div",{className:"axis-rubric-definition-block",children:[r.jsx("div",{className:"axis-rubric-definition-label",children:f}),r.jsx("ul",{className:"axis-rubric-definition-list",children:x.map(v=>r.jsx("li",{children:r.jsx(Cr,{text:v})},v))})]},s.length));continue}if(p&&m){c(),s.push(r.jsxs("div",{className:"axis-rubric-definition-block axis-rubric-definition-meta",children:[r.jsx("div",{className:"axis-rubric-definition-label",children:f}),r.jsx("p",{children:r.jsx(Cr,{text:g})})]},s.length));continue}const _=u.indexOf(" — "),w=_>0?u.slice(0,_).trim():"";if(w&&/[A-Z]/.test(w)&&w===w.toUpperCase()){c(),s.push(r.jsxs("p",{className:"axis-rubric-definition-alert",children:[r.jsx("strong",{children:w})," — ",u.slice(_+3).trim()]},s.length));continue}o.push(u)}return c(),r.jsx("div",{className:"axis-rubric-definition",children:s.length?s:r.jsx("p",{children:"No definition available."})})}function PC(t){return t==null?!1:Array.isArray(t)?t.length>0:typeof t=="object"?Object.keys(t).length>0:String(t).trim()!==""}function qC({rows:t}){const a=t.filter(([,s])=>PC(s));return a.length?r.jsx("div",{className:"target-summary-rows",children:a.map(([s,o])=>r.jsxs("div",{className:"target-summary-row",children:[r.jsx("span",{className:"target-summary-label",children:s}),r.jsx("span",{className:"target-summary-value",children:Cn(So(o))})]},s))}):null}function jo({title:t,children:a}){return r.jsxs("section",{className:"target-summary-section",children:[r.jsx("h4",{children:t}),r.jsx("div",{className:"target-summary-card",children:a})]})}const UC={genetics_common_variant:"common-variant genetics (GWAS)",genetics_rare_burden:"rare-variant gene burden",genetics_rare_coding:"rare coding / Mendelian genetics",genetics_literature_variant:"rare variant reported in our literature review",clinical:"clinical programs in this disease",biomarker:"clinical biomarker",curated_review:"literature nomination (curated full-text review)",differential_expression:"bulk differential expression",cell_type_enrichment:"single-cell differential expression"},lx=["clinical","biomarker","genetics_common_variant","genetics_rare_burden","genetics_rare_coding","genetics_literature_variant","differential_expression","cell_type_enrichment","curated_review"],ox=t=>{const a=lx.indexOf(t);return a<0?lx.length:a},GC=[["expression_only_admission","Expression-only admission"],["curated_review_only_admission","Review-only admission"],["legacy_pooled_view","Legacy pooled view"]];function hy(t){const a=new Set(t?.admission_flags??[]);if(a.has("provenance_withheld"))return{withheld:!0,reason:Cn(t?.admission_reason??"")};const s=t?.admission_channels??[];return s.length?{withheld:!1,channels:[...s].sort((o,c)=>ox(o)-ox(c)).map(o=>UC[o]??o.replace(/_/g," ")),badges:GC.filter(([o])=>a.has(o)).map(([,o])=>o),legacyNote:a.has("legacy_pooled_view")?(t?.admission_notes??[]).find(o=>o.startsWith("Legacy pooled view"))??null:null,reason:Cn(t?.admission_reason??"")}:null}function fy({profile:t,variant:a="drawer"}){const s=hy(t);return s?s.withheld?a==="hero"?null:r.jsx(jo,{title:"How this target entered the cohort",children:r.jsx("p",{className:"target-summary-note",children:s.reason})}):a==="hero"?r.jsxs("div",{className:"hero-synonyms hero-admission",children:[r.jsx("span",{children:"Included because:"}),r.jsx("ul",{className:"admission-reasons",children:s.channels.map(o=>r.jsx("li",{children:o},o))}),s.badges.length>0&&r.jsx("div",{className:"hero-admission-note",children:s.badges.join(", ")}),s.legacyNote&&r.jsx("div",{className:"hero-admission-note",children:Cn(s.legacyNote)})]}):r.jsxs(jo,{title:"How this target entered the cohort",children:[r.jsx("p",{className:"target-summary-note",style:{marginBottom:8},children:"Included because:"}),r.jsx("ul",{className:"target-summary-list","aria-label":"Included because",children:s.channels.map(o=>r.jsx("li",{children:o},o))}),(s.badges.length>0||s.legacyNote)&&r.jsx("div",{style:{marginTop:12},children:r.jsx(qC,{rows:[["Admission notes",[...s.badges,...s.legacyNote?[s.legacyNote]:[]].join("; ")]]})})]}):null}const HC={M0:"No established link",M1:"Submitted / limited",M2:"Reviewed / moderate",M3:"Expert-supported",MX:"Conflicting / disputed"},cx={MX:0,M3:1,M2:2,M1:3,M0:4},mp=t=>HC[String(t)]||"Review level unavailable",$C={AD:"Autosomal dominant",AR:"Autosomal recessive",XLD:"X-linked dominant",XLR:"X-linked recessive"},my=t=>t?`Inheritance: ${$C[t]||t}`:"",IC="ClinVar and ClinGen reports linking this gene to disease. Labels summarize source review and evidence strength; they are not statistical scores.";function us(t,a){return t.profiles.filter(s=>!a||s.disease_id===a).slice().sort((s,o)=>s.source_indication_key.localeCompare(o.source_indication_key)).flatMap(s=>t.genetics.filter(o=>o.result_kind==="mendelian_support"&&o.assessment_status!=="withdrawn"&&(o.target_disease_profile_id?o.target_disease_profile_id===s.id:o.disease_id===s.disease_id)&&[o.classification,o.reported_condition,o.variant_id].some(c=>c!=null&&String(c).trim()!=="")).sort((o,c)=>(cx[String(o.mendelian_confidence_tier)]??5)-(cx[String(c.mendelian_confidence_tier)]??5)).map(o=>({profile:s,row:o,disease:t.diseases.find(c=>c.id===s.disease_id)?.display_name||s.source_indication_key})))}const VC={descendant:"Subtype match",cross_mapped:"Subtype match",parent_term:"Parent-term match",syndromic_named:"Syndrome naming this disease",germline_predisposition:"Hereditary predisposition syndrome"};function gy(t){const a=t.mendelian_matched_via?VC[t.mendelian_matched_via]:void 0;return a&&t.mendelian_matched_term?`${a}: ${t.mendelian_matched_term}`:""}const YC="ClinGen: no known disease relationship",ZC=t=>t.reported_source==="ClinGen"&&String(t.classification??"").trim().toLowerCase()==="no known disease relationship";function xy(t,a){const s=new Set,o=new Map,c=f=>{const g=o.get(f);return!g||g===f?f:c(g)},u=f=>[`id:${f.publication_id}`,...f.publication.pmid?[`pmid:${f.publication.pmid}`]:[],...f.publication.doi?[`doi:${f.publication.doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,"").toLowerCase().replace(/^(10\.3389\/[^/]+)\/(?:full|pdf)\/?$/,"$1")}`]:[]];t.publications.forEach(f=>{const g=u(f);for(const m of g.slice(1))o.set(c(m),c(g[0]))});const p=new Map;return t.publications.forEach(f=>{const g=f.target_disease_assessment;f.tier!=="human_genetics"||f.evidence_origin!=="published_profile"||f.target_id!==t.target.id||f.disease_id!==a.disease_id||f.target_disease_profile_id!==a.id||g?.basis!=="primary_source"||g.target_specificity!=="direct"||g.disease_relevance!=="direct"||!["supports","mixed","null","contradicts"].includes(g.status)||(f.variant_annotations||[]).forEach(m=>{const x=m.variant_key||`${m.gene}:${m.allele}`,w=`${c(u(f)[0])}/${x}`;if(m.gene!==t.target.gene_symbol||!m.allele||!m.annotation||!m.source_fingerprint||m.source_fingerprint!==g.evidence_fingerprint||s.has(w))return;s.add(w);const v=p.get(x)||{variant:{...m},findings:[]};v.findings.push({variant:m,study:f}),v.variant.aliases=Array.from(new Set([...v.variant.aliases||[],...m.aliases||[]])),v.variant.database_refs=Array.from(new Map([...v.variant.database_refs||[],...m.database_refs||[]].map(R=>[R.url,R])).values()),p.set(x,v)})}),Array.from(p.values())}const ru=t=>(t.source_urls||[]).filter(a=>/^https?:\/\//i.test(a)),gp=t=>Tr(t)&&t.gwas_scored===!0,KC=new Set(["trait_not_indication","cross_trait_composite","mortality_or_multimorbidity_composite","broader_phenotype_minority","composite_with_risk_factor"]),QC=t=>t.gwas_exclusion_details?.some(a=>a.module==="disease_scope"||a.module==="gwas"&&a.rule==="study_eligibility"&&KC.has(a.reason))??!1,Tr=t=>t.result_kind==="gwas_credible_set"&&t.gwas_current===!0&&t.assessment_status!=="withdrawn"&&!QC(t),XC=new Set(["pathogenic","likely pathogenic","risk factor","established risk allele","likely risk allele","association","protective"]),by=t=>t.result_kind==="clinvar"&&t.clinvar_current!==!1&&(t.clinvar_attribution_status==="reassigned"||t.clinvar_attribution_status==="multi_gene");function WC(t){return t.result_kind==="clinvar"&&t.clinvar_current!==!1&&!by(t)&&(t.clinvar_classifications||[t.classification||""]).some(a=>a.toLowerCase().split(/[/,;]/).some(s=>XC.has(s.trim())))}const yy=(t,a,s)=>t.clinvar_indications?.length?t.clinvar_indications.some(o=>o.toLowerCase()===s?.toLowerCase()):t.disease_id===a.disease_id,JC={"attribution:variant_attributed_to_other_gene":"the variant is another gene's","attribution:multi_gene_variant":"the variant spans several genes","clinical_significance:zero_star_without_curated_gene_validity":"no assertion criteria and no curated gene–disease validity","clinical_significance:risk_or_association_only":"risk-factor or association assertion, not a pathogenicity classification","clinical_significance:vus_only":"uncertain significance","clinical_significance:benign_or_likely_benign":"benign or likely benign","clinical_significance:conflicting_classifications":"conflicting classifications","clinical_significance:not_a_pathogenicity_assertion":"not a pathogenicity classification","panel_rcv:single_submission_multi_condition_panel":"one submission listing a gene-panel set of conditions","panel_rcv:patient_phenotype_list_without_gene_validity":"one patient's list of observed phenotypes, with no curated gene–disease validity for this disease","cancer_germline_validity:gene_without_germline_predisposition_validity":"no germline predisposition validity for this cancer","cancer_germline_validity:congenital_syndrome_record":"a congenital-syndrome record filed under this cancer"};function Ao(t,a){const s=`${a||""}:`.toLowerCase(),o=[...new Set((t.clinvar_exclusion_reasons||[]).filter(c=>c.toLowerCase().startsWith(s)).map(c=>{const u=c.slice(s.length);return JC[u]||u.replaceAll("_"," ")}))];return o.length?`Not credited as genetic evidence for this disease: ${o.join("; ")}.`:""}function _y(t,a){const s=t.diseases.find(c=>c.id===a.disease_id)?.code,o=new Map;for(const c of t.genetics){if(c.target_id!==t.target.id||!by(c)||!yy(c,a,s))continue;const u=c.clinvar_attribution_status==="multi_gene"?"several genes":c.clinvar_reassigned_from||"another gene";o.set(u,(o.get(u)||0)+1)}return[...o].sort((c,u)=>u[1]-c[1]||c[0].localeCompare(u[0]))}function dx(t){const a=t?.match(/^(?:rs\d+\s+)?(?:chr)?([1-9]|1\d|2[0-2]|X|Y|MT)_(\d+)_([ACGT]+)_([ACGT]+)$/);if(!a||Number(a[2])<1)return;let s=Number(a[2])-1,o=a[3],c=a[4];for(;o&&c&&o.at(-1)===c.at(-1);)o=o.slice(0,-1),c=c.slice(0,-1);for(;o&&c&&o[0]===c[0];)s++,o=o.slice(1),c=c.slice(1);if(o!==c)return`GRCh38:${a[1]}:${s}:${o}:${c}`}function eE(t){const a=[...new Set(t.genomic_ids||[])];return a.length===1&&/^GRCh38:(?:[1-9]|1\d|2[0-2]|X|Y|MT):\d+:[ACGT]*:[ACGT]*$/.test(a[0])&&t.identity_kind!=="repeat_expansion"?a[0]:void 0}const In=t=>[...new Set(t.filter(a=>!!a))].sort();function Hu(t){return t.result_kind==="clinvar"||t.clinvar_accession?JSON.stringify(["clinvar",t.clinvar_accession||t.study_id||"",t.clinvar_disease_id||"",t.reported_condition||"",In(t.clinvar_classifications||[t.classification])]):JSON.stringify(["gwas",t.study_id||"",In(t.publication_ids||[]),t.trait_or_study||t.reported_disease||"",t.p_value,t.effect,t.effect_type,t.standard_error,t.odds_ratio,t.odds_ratio_reported,t.odds_ratio_ci_lower,t.odds_ratio_ci_upper])}function $u(t,a){const s=new Map,o=t.diseases.find(p=>p.id===a.disease_id)?.code,c=(p,f,g)=>{let m=s.get(p);return m||(m={key:p,label:f,identity:g,aliases:[],hgvs:[],refs:[],clinvar:[],clinicalReview:[],findings:[]},s.set(p,m)),m};for(const p of t.genetics){if(p.target_id!==t.target.id||!(WC(p)&&yy(p,a,o)))continue;const g=dx(p.variant_id),m=p.rsid||p.variant_id?.match(/\brs\d+\b/)?.[0],x=g||`unresolved:${p.result_kind}:${p.variant_id||p.hgvs_id||p.id}:${p.hgvs_id||""}`,_=c(x,m||p.variant_id||p.hgvs_id||"Unresolved variant",g?"sequence":"unresolved");_.aliases.push(...In([m,p.variant_id?.replace(/^rs\d+\s+/,"")])),_.hgvs.push(...In([p.hgvs_id]));const w=_.clinvar,v=w.find(R=>Hu(R)===Hu(p));v?v.source_urls=In([...v.source_urls||[],...p.source_urls||[]]):w.push({...p,source_urls:In(p.source_urls||[])});for(const R of ru(p))/\/clinvar\//.test(R)?_.refs.push({label:p.clinvar_accession||"ClinVar assertion",url:R}):/\/variants?\//.test(R)?_.refs.push({label:/^https:\/\/platform\.opentargets\.org\//.test(R)?"Open Targets variant":"GWAS Catalog variant",url:R}):/\/snp\//.test(R)&&_.refs.push({label:m||"dbSNP",url:R})}const u=p=>p.clinvar_accession||[...ru(p),p.assessment_source_url||""].join(" ").match(/\bRCV\d+\b/)?.[0];for(const{row:p}of us(t,a.disease_id).filter(({row:f})=>f.target_id===t.target.id&&f.reported_source==="ClinVar")){const f=u(p),g=f&&[...s.values()].find(_=>_.clinvar.some(w=>u(w)===f)),m=dx(p.variant_id),x=g||c(m||`clinical-review:${f||p.id}`,p.rsid||p.variant_id||p.hgvs_id||f||"Clinical variant",m?"sequence":"unresolved");if(x.clinicalReview.some(_=>_.id===p.id)||x.clinicalReview.push(p),!g){x.clinvar.push({...p,clinvar_accession:f||null}),x.hgvs.push(...In([p.hgvs_id]));for(const _ of ru(p))/\/clinvar\//.test(_)&&x.refs.push({label:f||"ClinVar assertion",url:_})}}for(const{variant:p,findings:f}of xy(t,a)){const g=eE(p),m=c(g||`curated:${p.variant_key||`${p.gene}:${p.allele}`}`,p.name||p.allele,p.identity_kind==="repeat_expansion"?"repeat_expansion":g?"sequence":"unresolved");m.findings.length||(m.label=p.name||p.allele),m.aliases.push(p.allele,...p.aliases||[],...p.rsids||[]),m.hgvs.push(...p.hgvs||[]),m.refs.push(...p.database_refs||[]),m.findings.push(...f)}for(const p of s.values())p.aliases=In(p.aliases).filter(f=>f!==p.label),p.hgvs=In(p.hgvs),p.refs=[...new Map(p.refs.map(f=>[f.url,f])).values()];return[...s.values()].sort((p,f)=>+!!f.findings.length-+!!p.findings.length||+!!f.clinvar.length-+!!p.clinvar.length||p.label.localeCompare(f.label))}function tE({data:t,diseaseId:a,geneValidityOnly:s=!1}){const o=us(t,a).filter(({row:m})=>!s||m.reported_source!=="ClinVar"),[c,u]=A.useState(0),p=Math.min(c,Math.max(0,Math.ceil(o.length/5)-1));if(!o.length)return null;const f=p*5,g=Math.min(f+5,o.length);return r.jsxs("div",{className:"mendelian-evidence",id:"mendelian-evidence",style:{margin:"16px 0 22px"},children:[r.jsx("h3",{children:s?"Gene–disease validity":"ClinVar & ClinGen evidence"}),r.jsx("p",{className:"ad-source-note",children:s?"Curated gene–disease validity, distinct from variant-level clinical assertions.":IC}),r.jsx("div",{className:"axis-audit-table-wrap",children:r.jsxs("table",{className:"gv-table","aria-label":s?"Gene–disease validity":"Disease-matched ClinVar and ClinGen evidence",children:[r.jsx("thead",{children:r.jsxs("tr",{children:[r.jsx("th",{children:"Disease"}),r.jsx("th",{children:"Evidence level"}),r.jsx("th",{children:"Finding"}),r.jsx("th",{children:"Source"})]})}),r.jsx("tbody",{children:o.slice(f,g).map(({profile:m,row:x,disease:_})=>{const v=[...x.source_urls||[],x.assessment_source_url].find(C=>typeof C=="string"&&/^https?:\/\//i.test(C)),R=Dt(x.reported_source||"Source"),T=[x.reported_condition,x.variant_id,my(x.mode_of_inheritance)].filter(Boolean).join(" · "),U=gy(x);return r.jsxs("tr",{children:[r.jsx("td",{children:_}),r.jsx("td",{children:mp(x.mendelian_confidence_tier)}),r.jsxs("td",{children:[Dt(x.classification||""),T&&r.jsx("div",{className:"gv-sub",children:Dt(T)}),U&&r.jsx("div",{className:"gv-sub mendelian-match",children:Dt(U)}),Ao(x,t.diseases.find(C=>C.id===m.disease_id)?.code)&&r.jsx("div",{className:"gv-sub clinvar-credit-note",children:Ao(x,t.diseases.find(C=>C.id===m.disease_id)?.code)})]}),r.jsxs("td",{children:[v?r.jsx("a",{href:v,target:"_blank",rel:"noopener noreferrer",children:R}):R,x.variant_review_status&&r.jsx("div",{className:"gv-sub",children:Dt(x.variant_review_status).replaceAll("_"," ")})]})]},`${m.id}:${x.id}`)})})]})}),o.length>5&&r.jsxs("div",{className:"tbl-pager",children:[r.jsx("button",{type:"button","aria-label":"Previous ClinVar and ClinGen records",disabled:p===0,onClick:()=>u(p-1),children:"‹ Prev"}),r.jsx("button",{type:"button","aria-label":"Next ClinVar and ClinGen records",disabled:g===o.length,onClick:()=>u(p+1),children:"Next ›"}),r.jsxs("span",{className:"tbl-pager-info","aria-live":"polite",children:[f+1,"–",g," of ",o.length]})]})]})}const nE=`
ACS Med Chem Lett|Acta Neuropathol|Adv Sci|Alz Dement|Alz&Dem|Alzheimers Dement
Am J Hum Genet|Am J Pathol|Am J Respir Crit Care Med|Ann Neurol|Ann Rheum Dis|Ann Surg Oncol
Arthritis Res Ther|Arthritis Rheumatol|BMC Cancer|BMC Endocr Disord|BMC Pulm Med|BMC Rheumatol
Biol Sex Differ|Blood|Br J Cancer|Brain|Cancer Cell|Cancer Discov|Cancer Gene Ther
Cancer Immunol Immunother|Cancer Medicine|Cancer Res Commun|Cancer Res|Cancers|Carcinogenesis
Cardiovasc Drugs Ther|Cardiovasc Res|Cell Death & Disease|Cell Death Dis|Cell Discov
Cell HGG Advances|Cell Metab|Cell Rep|Cell Research / Med|Cell|Cells
Circ Genom Precis Med|CircGen|Circulation: Heart Failure|Circulation Research|Circulation
Clin Cancer Res|Clin Epigenetics|Clin Genitourin Cancer|Clin Respir J|Comms Biol|Commun Biol
Curr Alzheimer Res|ECCO-JCC|EHJ|EMBO Mol Med|ERJ Open Res|Eur J Cancer|Eur J Heart Fail
Eur Respir J|Exp Mol Med|FASEB J|FEBS Letters|Front Aging Neurosci|Front Chem|Front Genet
Front Oncol|Front Pharmacol|Frontiers Genet|Frontiers Immunol|Frontiers Med|Frontiers Oncol
Gastroenterol Res Pract|Genome Biology|Genomics Proteomics Bioinformatics|Gut|HMG
Heart Rhythm|Heliyon|Hum Mol Genet|IJMS|IUBMB Life|Immunity|Int J Biol Sci
J Biol Chem|J Cancer|J Clin Invest|J Clin Oncol|J Exp Med|J Immunol Res|J Immunol|J Med Chem
J Nanobiotechnology|J Neurochem|J Neuroinflammation|J Neurol|J Neurosci|J Thorac Oncol
J Transl Med|JACC|JAHA|JAMA Cardiol|JAMA Neurology|JAMA Neurol|JAMA Oncol|JCDD
JCI Insight|JCI|JCO|JEM|JPAD|JTO|Kaohsiung J Med Sci|Kidney Int
Lancet Diab|Lancet Neurol|Lancet|Mediators Inflamm|Mol Cancer Res|Mol Cancer Ther
Mol Neurobiol|Mol Neurodegener|Molecular Cancer|NDT|NEJM|Nat Cardiovasc Res|Nat Cell Biol
Nat Chem Biol|Nat Commun|Nat Genet|Nat Immunol|Nat Med|Nat Neurosci|Nat Rev Neurol
Nature Cancer|Nature Commun|Nature Exp Mol Med|Nature Medicine|Nature Neuroscience
Nature Signal Transduct Target Ther|Nature|Neurology|Neuron|Oncogene|PLOS Genet|PLOS One|PLoS One
PNAS|PONE|Redox Biology|Sci Adv|Sci Rep|Sci Transl Med|Science Advances|Science
Scientific Reports|Theranostics|Thorac Cancer|Thorax|Transl Androl Urol|Transl Res|eLife
`.trim().split(/[|\n]/).sort((t,a)=>a.length-t.length),vy=t=>t.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),aE=`(?:${nE.map(t=>vy(t).replaceAll(" ","\\s+")).join("|")})\\.?`,iE=String.raw`(?:19|20)\d{2}`,sE=String.raw`(?:\d{1,4}(?:\(\d+\))?:[a-z]*\d[\da-z]*(?:[-–]\d+)?|[a-z]{1,4}\d{3,}|\d{5,})`,xp=`${aE}(?:[,;\\s]+(?<year>${iE}))?(?:[,;\\s]+${sE})?`,rE=new RegExp(`(?<![\\p{L}])${xp}[,;\\s]*(?<opening>\\(\\s*)?$`,"u"),lE=new RegExp(`^[,\\s]+${xp}(?=\\s*[,;)\\]]|$)`,"u"),oE=new RegExp(`^\\s*\\(${xp}\\)`,"u"),ux=t=>!!t.href&&/^https:\/\/(?:pubmed\.ncbi\.nlm\.nih\.gov\/(?:\d+\/|\?term=)|pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC\d+|doi\.org\/)/.test(t.href);function cE(t){const a=t.map(s=>({...s}));for(let s=0;s<a.length;s++){const o=a[s];if(!ux(o))continue;const c=a[s-1],u=a[s+1],p=/^\(?(.+), ((?:19|20)\d{2})\)?$/.exec(o.text),f=(g,m)=>g.replace(m,(...x)=>{const _=x[x.length-1];return _.year&&_.year!==p?.[2]?x[0]:_.opening||""});if(c&&!c.href&&(c.text=c.text.replace(/\b(?:PMID(?:\s+via(?:\s+ASCOpubs)?)?|PMC)[\s/]*$/,""),c.text=f(c.text,rE),p)){const g=vy(p[1]).replaceAll(" ","\\s+"),m=new RegExp(`(?<![\\p{L}'’-])${g}(?:\\s+et al\\.?)?(?:[,\\s]+${p[2]})?[,;\\s]*$`,"iu");c.text=c.text.replace(m,"")}u&&!u.href&&(u.text=f(f(u.text,oE),lE))}return a.reduce((s,o)=>{const c=s[s.length-1],u=s[s.length-2];return ux(o)&&c&&!c.href&&u?.href===o.href&&/^[,;\s]*$/.test(c.text)?(s.pop(),s):(s.push(o),s)},[])}const es=t=>t.normalize("NFD").replace(new RegExp("\\p{M}","gu"),"").replace(/\s+et al\.?$/,"").replace(/\s+[A-Z]{1,4}$/,"").toLowerCase();function dE(t){let a=t.replace(/[.,;:]+$/,"");for(;a.endsWith(")")&&(a.match(/\)/g)?.length||0)>(a.match(/\(/g)?.length||0);)a=a.slice(0,-1).replace(/[.,;:]+$/,"");return a.toLowerCase()}function wy(t,a,s=!1){if(!/10\.\d{4,9}\/|\bPMIDs?\s*:?\s*\d|pubmed\.ncbi\.nlm|ncbi\.nlm\.nih\.gov\/pubmed\//i.test(t)&&!(s&&/\bPMC\d+\b/i.test(t)))return t?[{text:t}]:[];t=t.replace(/\b(PMID\s*:?\s*)(\d{1,3}(?:,\d{3}){2})\b/gi,(m,x,_)=>x+_.replaceAll(",",""));const o=[],c=/(?:(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}\/[^\s"\[\]{}]*?|\bdoi\s*:?\s*)?(10\.\d{4,9}\/[^\s"\[\]{}]+)|\bPMIDs?\s*:?\s*(\d{4,9}(?:\s*(?:[,;/]|,?\s+and|&)\s*\d{6,9})*)\b|https?:\/\/(?:pubmed\.ncbi\.nlm\.nih\.gov\/|(?:www\.)?ncbi\.nlm\.nih\.gov\/pubmed\/)(\d{4,9})\b\/?/gi,u=/(?:https?:\/\/(?:pmc\.ncbi\.nlm\.nih\.gov\/articles\/|(?:www\.)?ncbi\.nlm\.nih\.gov\/pmc\/articles\/))?\b(PMC\d+)\b\/?/i,p=s?new RegExp(`${c.source}|${u.source}`,"gi"):c,f=new RegExp("(?<![\\p{L}])((?:(?:[Dd]e|[Vv]an|[Vv]on|[Dd]el|[Dd]a|[Dd]i)\\s+){0,2}[\\p{Lu}][\\p{L}'’.-]+(?:\\s+[A-Z]{1,4})?(?:\\s+et al\\.?)?)[,\\s]+((?:19|20)\\d{2})(\\s+(?:full text|preprint|abstract))?[,\\s]*([\\[(]\\s*)?$","u");let g=0;for(const m of t.matchAll(p)){const x=m[1]?dE(m[1]):null,_=x?[x]:m[4]?[`pmcid:${m[4].toUpperCase()}`]:(m[2]||m[3]).match(/\d+/g).map(D=>`pmid:${D}`),w=t.slice(g,m.index),v=f.exec(w),R=a[_[0]],T=_.length===1&&v&&R?.author&&(es(R.author)===es(v[1])||es(R.author).endsWith(` ${es(v[1])}`))?v:null;let U=m.index,C=m.index+m[0].length-(x?m[1].length-x.length:0);T&&(U=g+T.index,T[4]&&t[C]===(T[4].trim()==="["?"]":")")&&(C+=1));const z=t.slice(0,U),Y=(z.match(/\(/g)?.length||0)>(z.match(/\)/g)?.length||0)||(z.match(/\[/g)?.length||0)>(z.match(/\]/g)?.length||0);U>g&&o.push({text:t.slice(g,U)}),_.forEach((D,F)=>{const Z=a[D],B=D.startsWith("pmid:")?D.slice(5):null,O=D.startsWith("pmcid:")?D.slice(6):null,j=Z?.kind==="Unresolved citation",k=j?"Unresolved citation":Z?`${Z.author||Z.kind||"Paper"}${Z.year==null?"":`, ${Z.year}`}`:B?`PMID ${B}`:O||`doi:${D}`,H=B?`https://pubmed.ncbi.nlm.nih.gov/${B}/`:O?`https://pmc.ncbi.nlm.nih.gov/articles/${O}/`:`https://doi.org/${encodeURIComponent(D).replace(/%2F/gi,"/")}`;F&&o.push({text:"; "}),o.push({text:`${!Y&&F===0?"(":""}${k}${!Y&&F===_.length-1?")":""}`,href:j?H:Z?.url||H})}),T?.[3]&&o.push({text:T[3]}),g=C}return g<t.length&&o.push({text:t.slice(g)}),o}function uE(t,a){return wy(t,a,!0).flatMap(s=>{if(s.href)return[s];const o=[],c=/https?:\/\/[^\s<>"']*[A-Za-z0-9/#]|NCT\d{8}/gi;let u=0;for(const p of s.text.matchAll(c)){o.push({text:s.text.slice(u,p.index)});const f=p[0];o.push({text:f,href:/^NCT/i.test(f)?`https://clinicaltrials.gov/study/${f.toUpperCase()}`:f}),u=p.index+f.length}return o.push({text:s.text.slice(u)}),o})}function pE(t,a,s){const o=s[t]||[],c=t.replace(new RegExp("(?<![\\w/.])(?:s\\d{5}-\\d{2,4}-\\d{4,6}-[a-z0-9]|ng\\.\\d{3,6})\\b","gi"),g=>{const x=(/^(?:s13075|s41927)-/i.test(g)?"10.1186/":"10.1038/")+g.toLowerCase();return a[x]?`doi:${x}`:g}),u=uE(c,a),p=String.raw`(?:[\p{Lu}][\p{L}.'’/-]*|bioRxiv|medRxiv|et\s+al\.?|of|the|and)`,f=new RegExp(String.raw`(?<![\p{L}])${p}(?:[,\s]+${p})*[,\s]+(?:19|20)\d{2}(?:\s+\d{1,4}:\d{1,6})?[,;]\s*$`,"u");for(let g=1;g<u.length;g++){if(u[g-1].href||!u[g].href||!/^https:\/\/(?:pubmed\.ncbi|pmc\.ncbi|doi\.org)/.test(u[g].href))continue;const m=u[g-1].text,x=f.exec(m),_=u[g].text.replace(/^\(/,"").replace(/, (?:19|20)\d{2}\)?$/,""),w=x&&es(x[0]).replace(","," ").startsWith(`${es(_)} `);x&&w&&(u[g-1]={text:m.slice(0,x.index)})}return cE(u.flatMap(g=>{if(g.href||!o.length)return[g];const m=[];let x=0;for(;x<g.text.length;){const w=o.map(v=>({...v,start:g.text.indexOf(v.match,x)})).filter(v=>v.start>=0&&(v.identifier&&a[v.identifier]?.author||v.searchAuthor&&v.searchYear)).sort((v,R)=>v.start-R.start||R.match.length-v.match.length)[0];if(!w)break;if(w.start>x&&m.push({text:g.text.slice(x,w.start)}),w.identifier){const v=a[w.identifier],R=v.url||(w.identifier.startsWith("pmid:")?`https://pubmed.ncbi.nlm.nih.gov/${w.identifier.slice(5)}/`:w.identifier.startsWith("pmcid:")?`https://pmc.ncbi.nlm.nih.gov/articles/${w.identifier.slice(6)}/`:`https://doi.org/${w.identifier}`);m.push({text:`${v.author}, ${v.year}`,href:R})}else{const v=`${w.searchAuthor}[Author] AND ${w.searchYear}[Date - Publication]`;m.push({text:`${w.searchAuthor}, ${w.searchYear}`,href:`https://pubmed.ncbi.nlm.nih.gov/?term=${encodeURIComponent(v)}`,title:"Search PubMed for this authored reference; a unique paper has not been verified."})}x=w.start+w.match.length}return x<g.text.length&&m.push({text:g.text.slice(x)}),m}))}function Yn({children:t}){const{literature_labels:a}=py();return r.jsx(r.Fragment,{children:wy(t||"",a).map((s,o)=>s.href?r.jsx("a",{href:s.href,target:"_blank",rel:"noopener noreferrer",children:s.text},o):r.jsx(A.Fragment,{children:s.text},o))})}const hE={credible_sets:{label:"GWAS",sources:["gwas_credible_sets"],explanation:"Combines locus-to-gene (L2G) scores: how strongly each genetic signal is assigned to this gene. Higher-scoring records contribute more."},clinvar:{label:"ClinVar",sources:["eva"],explanation:"Combines Open Targets evidence scores for eligible ClinVar germline variant assertions, supplied through the European Variation Archive."},gene_burden:{label:"Gene burden",sources:["gene_burden"],explanation:"Combines Open Targets evidence scores for rare-variant burden associations: tests of whether variants in this gene are associated with the disease."},curated_mendelian:{label:"Curated Mendelian",sources:["uniprot_variants","orphanet"],explanation:"Pools Open Targets evidence scores from UniProt variants and Orphanet: curated gene or variant links to inherited disease."}},Cy=t=>typeof t=="number"&&Number.isFinite(t),px=t=>Cy(t)?t.toFixed(2):"—",lu=t=>Cy(t)?t.toExponential(2).replace(/e([+-])(\d)$/,"e$10$2"):"—";function fE(t){const a=t.burden_interpretation;return a?.phenotype_id?[a.phenotype_id,a.phenotype_label,a.indication_label]:void 0}const hx=["pLoF","missense|LC"],fx=t=>{const a=hx.indexOf(String(t.variant_annotation));return a<0?hx.length:a};function bp(t,a){return t.genetics.filter(s=>s.result_kind==="gene_burden"&&(!a||s.disease_id===a)).sort((s,o)=>fx(s)-fx(o)||String(s.variant_annotation).localeCompare(String(o.variant_annotation))||String(s.study_id).localeCompare(String(o.study_id))||s.id.localeCompare(o.id))}function mE({rows:t,compact:a=!1}){return r.jsxs(r.Fragment,{children:[r.jsxs("table",{className:"gb-table paginate-5",children:[r.jsx("thead",{children:r.jsx("tr",{children:["Annotation","P (SKAT-O, nominal)","P (Burden, nominal)",...a?[]:["P (SKAT, nominal)"],"Beta","SE"].map(s=>r.jsx("th",{children:s},s))})}),r.jsx("tbody",{children:t.map(s=>r.jsxs("tr",{children:[r.jsx("td",{children:r.jsx("strong",{children:String(s.variant_annotation)})}),r.jsx("td",{children:lu(s.skat_o_p_value)}),r.jsx("td",{children:lu(s.burden_p_value)}),!a&&r.jsx("td",{children:lu(s.skat_p_value)}),r.jsx("td",{children:px(s.effect)}),r.jsx("td",{children:px(s.standard_error)})]},s.id))})]}),r.jsxs("div",{className:"tbl-pager",children:[r.jsx("button",{disabled:!0,children:"‹ Prev"}),r.jsx("button",{disabled:!0,children:"Next ›"}),r.jsxs("span",{className:"tbl-pager-info",children:["1–",t.length," of ",t.length]})]})]})}function gE({data:t,diseaseId:a}){const s=bp(t,a);if(!s.length)return null;const o=fE(s[0]);return r.jsxs("div",{className:"genebass-compact",children:[r.jsx("div",{className:"ad-subsection-title",style:{marginTop:10},children:"Rare-variant burden (Genebass, UK Biobank)"}),r.jsxs("div",{className:"ad-source-note",style:{margin:"0 0 6px"},children:["Phenotype: ",o?.[1]||String(s[0].reported_context)]}),r.jsx(mE,{rows:s,compact:!0}),r.jsx("p",{className:"ad-source-note",children:s[0].burden_interpretation?.explanation||"Interpretation is unavailable in this evidence release."})]})}function xE({headings:t,headingHelp:a,rows:s}){const[o,c]=A.useState(0),u=Math.min(o,Math.max(0,Math.ceil(s.length/5)-1)),p=u*5,f=Math.min(p+5,s.length);return r.jsxs("div",{className:"axis-audit-table-wrap",children:[r.jsxs("table",{className:"axis-audit-table paginate-5",children:[r.jsx("thead",{children:r.jsx("tr",{children:t.map(g=>r.jsx("th",{title:a?.[g],children:g},g))})}),r.jsx("tbody",{children:s.map((g,m)=>r.jsx("tr",{style:m<p||m>=f?{display:"none"}:void 0,children:g},m))})]}),s.length>0&&r.jsxs("div",{className:"tbl-pager",children:[r.jsx("button",{type:"button","aria-label":"Previous 5 rows",disabled:u===0,onClick:()=>c(u-1),children:"‹ Prev"}),r.jsx("button",{type:"button","aria-label":"Next 5 rows",disabled:f===s.length,onClick:()=>c(u+1),children:"Next ›"}),r.jsxs("span",{className:"tbl-pager-info","aria-live":"polite",children:[p+1,"–",f," of ",s.length]})]})]})}const qt=t=>typeof t=="number"&&Number.isFinite(t),so=t=>t==null||t===""?"—":String(t),ka=t=>qt(t)?String(Number(t.toPrecision(4))):"—",ou=t=>qt(t)?t.toLocaleString("en-US"):"—";function bE(t){let a=t.disease?.trim()||"";return t.project_id==="AstraZeneca PheWAS Portal"&&a.includes("#")&&(a=a.slice(a.lastIndexOf("#")+1).trim()),so(a.replace(/^(?:ICD10\s+)?[A-Z]\d{2,3}(?:\.\d+)?[:\s]+/,"").replace(/^(Source of report of)\s+[A-Z]\d{2,3}(?:\.\d+)?\s+/i,"$1 ").replace(/alzheimers disease/gi,"Alzheimer’s disease").replace(/\|/g,"; "))}function No(t,a){if(!t.gene_burden)throw new Error("Gene-burden details are missing. Load the matching database release.");if(!t.profiles.some(o=>o.id===a.id&&o.disease_id===a.disease_id&&o.source_indication_key===a.source_indication_key))return;const s=t.gene_burden[a.source_indication_key];return s?.indication===a.source_indication_key&&s.tests.length?s:void 0}function yE({row:t}){return qt(t.p_mantissa)&&t.p_mantissa>0&&Number.isInteger(t.p_exponent)?r.jsxs(r.Fragment,{children:[t.p_mantissa," × 10",r.jsx("sup",{children:t.p_exponent})]}):r.jsx(r.Fragment,{children:qt(t.p_value)&&t.p_value>0?String(t.p_value):"—"})}const _E={se_1:"±1 SE",ci95:"95% CI",unspecified:"reported interval"};function mx({lower:t,upper:a,kind:s,consistent:o}){if(!qt(t)&&!qt(a))return null;const c=qt(t)&&qt(a)?`${ka(t)}–${ka(a)}`:qt(t)?`lower: ${ka(t)}`:`upper: ${ka(a)}`;return o===!1?r.jsxs("div",{className:"burden-interval-flag",children:["Source interval ",c," excludes the estimate; not shown as a confidence interval."]}):r.jsxs(r.Fragment,{children:[" (",_E[s||"unspecified"]??"reported interval"," ",c,")"]})}function vE({row:t}){const a=[t.odds_ratio,t.odds_ratio_ci_lower,t.odds_ratio_ci_upper].some(qt),s=[t.beta,t.beta_ci_lower,t.beta_ci_upper].some(qt);return r.jsxs(r.Fragment,{children:[a&&r.jsxs("div",{children:["OR ",ka(t.odds_ratio),r.jsx(mx,{lower:t.odds_ratio_ci_lower,upper:t.odds_ratio_ci_upper,kind:t.interval_kind,consistent:t.interval_consistent})]}),s&&r.jsxs("div",{children:["β ",ka(t.beta),r.jsx(mx,{lower:t.beta_ci_lower,upper:t.beta_ci_upper,kind:t.interval_kind,consistent:t.interval_consistent}),t.interval_kind==="se_1"&&qt(t.beta_ci95_lower)&&qt(t.beta_ci95_upper)&&r.jsxs("div",{className:"burden-interval-derived",children:["95% CI ",ka(t.beta_ci95_lower),"–",ka(t.beta_ci95_upper)," (derived as β ± 1.96 SE)"]})]}),!a&&!s&&"—"]})}function wE({row:t}){const a=t.project_id==="CVDI Human Disease Portal"?[{label:"CVDI study portal",url:"https://hugeamp.org/r/humandiseasecvdi"}]:t.source_urls||[];return r.jsxs(r.Fragment,{children:[a.map(({label:s,url:o},c)=>/^https?:\/\//i.test(o)?r.jsx("div",{children:r.jsx("a",{href:o,target:"_blank",rel:"noopener noreferrer",children:s||"Source record"})},`${o}:${c}`):null),(t.pmids||[]).map(s=>/^\d+$/.test(s)?r.jsx("div",{children:r.jsxs("a",{href:`https://pubmed.ncbi.nlm.nih.gov/${s}/`,target:"_blank",rel:"noopener noreferrer",children:["PMID ",s]})},s):null)]})}function CE({record:t}){return r.jsxs("div",{className:"gene-burden-studies","data-burden-indication":t.indication,children:[r.jsx("div",{className:"ad-subsection-title",style:{marginTop:12},children:"Gene Burden study details"}),r.jsx(xE,{headings:["Study / cohort","Phenotype","Method / mask","Reported P","Effect / interval","Participants","Sources"],headingHelp:{"Study / cohort":"Analyses may share participants; rows are not independent replications.","Effect / interval":"OR: odds ratio. β: study-reported effect. Each interval is labelled: ±1 SE (Genebass, FinnGen; a derived 95% CI is shown beneath), 95% CI (CVDI) or reported interval (coverage not stated by the source). Units vary by study; — means not reported.",Sources:"Selected published results via Open Targets. A missing result does not establish no association."},rows:t.tests.map(a=>r.jsxs(r.Fragment,{children:[r.jsxs("td",{children:[r.jsx("strong",{children:so(a.project_id)}),r.jsx("div",{children:so(a.cohort_id)}),a.ancestry&&r.jsxs("div",{children:["Ancestry: ",a.ancestry]})]}),r.jsx("td",{children:bE(a)}),r.jsxs("td",{children:[r.jsx("strong",{children:so(a.statistical_method)}),a.method_overview&&r.jsx("div",{children:a.method_overview})]}),r.jsx("td",{children:r.jsx(yE,{row:a})}),r.jsx("td",{children:r.jsx(vE,{row:a})}),r.jsxs("td",{children:["Reported N: ",ou(a.study_sample_size),r.jsxs("div",{children:["Cases: ",ou(a.study_cases)]}),r.jsxs("div",{children:["Cases with qualifying variants:"," ",ou(a.study_cases_with_qualifying_variants)]})]}),r.jsx("td",{children:r.jsx(wE,{row:a})})]}))})]})}const ss=t=>t==null?"":Array.isArray(t)?t.join(", "):String(t),Ge=t=>typeof t=="number"&&Number.isFinite(t),cu=t=>Ge(t)?Ct(t):"—",gx={AD:"Alzheimer's disease",HF:"Heart failure",DCM:"Dilated cardiomyopathy",VAD:"Vascular dementia",CKD:"Chronic kidney disease",COPD:"Chronic obstructive pulmonary disease",RA:"Rheumatoid arthritis",UC:"Ulcerative colitis",CD:"Crohn's disease",IPF:"Idiopathic pulmonary fibrosis",MS:"Multiple sclerosis",SJO:"Sjögren's syndrome",SLE:"Systemic lupus erythematosus",CRC:"Colorectal cancer",PDAC:"Pancreatic cancer",Gastric:"Gastric cancer",NSCLC:"Non-small cell lung cancer",RCC:"Renal cell carcinoma",ALS:"Amyotrophic lateral sclerosis",IHD:"Ischemic heart disease",FTD:"Frontotemporal dementia",PSP:"Progressive supranuclear palsy"},ko=t=>(Array.isArray(t.source_urls)?t.source_urls:[]).filter(a=>/^https?:\/\//i.test(a));function vn({href:t,children:a,className:s}){return t&&/^https?:\/\//i.test(t)?r.jsx("a",{href:t,className:s,target:"_blank",rel:"noopener noreferrer",children:a}):r.jsx(r.Fragment,{children:a})}const EE=()=>r.jsxs(r.Fragment,{children:["Sources:"," ",r.jsx(vn,{href:"https://platform.opentargets.org/",children:"Open Targets"})," ·"," ",r.jsx(vn,{href:"https://genebass.org",children:"Genebass"})," (UK Biobank) ·"," ",r.jsx(vn,{href:"https://search.clinicalgenome.org/",children:"ClinGen"})," · published studies."]}),yp=["GI Cancer","PDAC","Gastric","NSCLC","RCC"];function SE(t){const a=t.somatic_driver_provenance,s=a?.intogen_cohorts?.length??0,o=a?.intogen_best_q;return`Driver calls in ${s} of ${a?.indication_intogen_cohort_count??s} histology-matched cohorts`+(o!=null?`; best combined q ${o.toExponential(1)}`:"")+` (Open Targets ${a?.ot_release??""})`}const jE={census_column:"counted in the Census column",credited_to_partner:"credited to the activated gene",cgc_catalogue_only:"not counted (catalogue-only Census row)",cgc_unspecified_alteration:"not counted"};function AE({profile:t}){const a=t.somatic_driver_provenance?.structural_alterations;if(!a)return null;const s=a.fusion_registry?.partner_of??[],o=["amplification","deletion","fusion"].flatMap(c=>{const u=a.records.filter(m=>m.alteration===c);if(!u.length)return[];const p=[],f=u.filter(m=>m.source==="cgi_biomarker");if(f.length){const m=Array.from(new Set(f.map(_=>_.biomarker))).join("; "),x=Array.from(new Set(f.map(_=>[_.drug,_.response].filter(Boolean).join(": ")).filter(Boolean))).slice(0,2).join("; ");p.push(`${m}: Cancer Genome Interpreter drug-response biomarker, ${f.length} record${f.length===1?"":"s"}`+(x?` (e.g. ${x})`:""))}const g=u.filter(m=>m.source==="cosmic_census");if(g.length){const m=g.reduce((_,w)=>(w.fusion_samples??0)>(_.fusion_samples??0)?w:_),x=g.some(_=>_.counted==="census_column")?"census_column":g.some(_=>_.counted==="credited_to_partner")?"credited_to_partner":m.counted??"";p.push(`COSMIC fusion samples: ${m.fusion_samples} of ${m.samples_tested} tested in ${m.disease_name}, `+(x==="credited_to_partner"?`5′ fusion partner${s.length?` (fusion registry: partner of ${s.join(", ")})`:""}; credited to the activated gene`:jE[x]??"not counted"))}return[{alteration:c,text:p.join(". ")}]});return r.jsxs("div",{className:"somatic-structural","data-assessed":"false",children:[r.jsxs("p",{className:"somatic-structural-scope",children:[r.jsx("strong",{children:"Amplification/fusion drivers: not assessed."})," The scored columns measure coding-mutation drivers; copy-number drivers have no scored source, and fusions count only where the Cancer Gene Census records COSMIC fusion samples for a catalogued fusion gene."]}),o.length>0&&r.jsx("ul",{className:"somatic-structural-records",children:o.map(c=>r.jsxs("li",{children:[r.jsx("strong",{children:c.alteration[0].toUpperCase()+c.alteration.slice(1)})," (recorded, not scored): ",c.text,"."]},c.alteration))})]})}const NE=t=>["gwas_score","clinvar_score"].some(a=>Ge(t[a]))||yp.includes(t.source_indication_key)&&(Ge(t.somatic_mutations)||Ge(t.somatic_driver_intogen_score)||Ge(t.somatic_driver_cgc_score)||!!t.somatic_driver_provenance),kE=t=>t.source_indication_key==="AD"&&["ad_clinvar","ad_gene_burden"].some(a=>Ge(t[a]));function Ey(t,a){return us(t,a).some(({row:s})=>s.reported_source!=="ClinVar")||t.profiles.filter(s=>!a||s.disease_id===a).some(s=>{const o=s.genetic_association;return Object.values(o?.components||{}).some(c=>Ge(c.score))||!!o?.excluded_evidence_rows||$u(t,s).length>0||_y(t,s).length>0||t.genetics.some(c=>Tr(c)&&c.disease_id===s.disease_id)||!!No(t,s)||bp(t,s.disease_id).length>0||yp.includes(s.source_indication_key)&&(Ge(s.somatic_driver_intogen_score)||Ge(s.somatic_driver_cgc_score)||Ge(s.somatic_mutations)||!!s.somatic_driver_provenance)})}function Sy({headings:t,rows:a,name:s}){const[c,u]=A.useState(0),p=Math.min(c,Math.max(0,Math.ceil(a.length/5)-1)),f=p*5,g=Math.min(f+5,a.length);return r.jsxs(r.Fragment,{children:[r.jsxs("table",{className:"gv-table paginate-5","aria-label":s,children:[r.jsx("thead",{children:r.jsx("tr",{children:t.map(m=>r.jsx("th",{className:m.className,children:m.label},m.label))})}),r.jsx("tbody",{children:a.map((m,x)=>r.jsx("tr",{style:x<f||x>=g?{display:"none"}:void 0,children:m},x))})]}),r.jsxs("div",{className:"tbl-pager",children:[r.jsx("button",{type:"button","aria-label":`Previous ${s} 5 rows`,disabled:p===0,onClick:()=>u(p-1),children:"‹ Prev"}),r.jsx("button",{type:"button","aria-label":`Next ${s} 5 rows`,disabled:g===a.length,onClick:()=>u(p+1),children:"Next ›"}),r.jsxs("span",{className:"tbl-pager-info","aria-live":"polite",children:[f+1,"–",g," of ",a.length]})]})]})}function ro({label:t,value:a,note:s=""}){return r.jsxs("div",{className:"ad-card",children:[r.jsx("div",{className:"ad-card-label",children:t}),r.jsx("div",{className:"ad-card-value",children:a}),r.jsx("div",{className:"ad-card-note",children:s})]})}function RE({row:t}){const a=ss(t.odds_ratio_reported);if(a){const s=a.indexOf(" ("),o=s<0?a:a.slice(0,s),c=s<0?"":a.slice(s+1),u=c.startsWith("(from β"),p=t.odds_ratio_details||(u?c:void 0),f=r.jsxs(r.Fragment,{children:[o,c&&!u&&r.jsxs(r.Fragment,{children:[" ",r.jsx("span",{className:"gv-sub",children:c})]})]});return p?r.jsxs("details",{className:"gwas-effect-details",children:[r.jsx("summary",{title:p,children:f}),r.jsx("div",{className:"gv-sub",children:p})]}):r.jsx(r.Fragment,{children:f})}return r.jsx(r.Fragment,{children:Ge(t.odds_ratio)?`OR ${t.odds_ratio.toFixed(2)}`:"—"})}function TE({row:t}){return t.gwas_locus_note?r.jsx("div",{className:"gv-sub gwas-locus-note",children:t.gwas_locus_note.split(/(PMID:\d+)/).map((a,s)=>/^PMID:\d+$/.test(a)?r.jsx(vn,{href:`https://pubmed.ncbi.nlm.nih.gov/${a.slice(5)}/`,children:a.replace(":"," ")},s):a)}):null}function DE({row:t}){const a=ss(t.trait_or_study)||ss(t.reported_disease)||"—",s=ss(t.study_id)||a.match(/\bGCST\d+\b/)?.[0]||"",o=s?a.indexOf(s):-1,c=o>=0?a.slice(0,o).trim():a,u=Array.isArray(t.publication_ids)?t.publication_ids:[],p=ko(t);return r.jsxs(r.Fragment,{children:[c,r.jsxs("div",{className:"gv-sub",children:[s&&r.jsx(vn,{href:p.find(f=>f.includes(`/study/${s}`)||f.includes(`/studies/${s}`)),children:s}),u.map((f,g)=>r.jsxs("span",{children:[s||g?" · ":"",r.jsxs(vn,{href:p.find(m=>m.includes(`pubmed.ncbi.nlm.nih.gov/${f}`)),children:["PMID ",f]})]},f)),!s&&!u.length&&"—"]})]})}function ME({gene:t,counts:a}){const s=a.reduce((o,[,c])=>o+c,0);return r.jsxs("p",{className:"ad-source-note",children:[s," ClinVar ",s===1?"record":"records"," that Open Targets files under ",t," because the variant overlaps it ",s===1?"is":"are"," not shown: ClinVar assigns ",s===1?"it":"them"," to ",a.map(([o,c])=>`${o} (${c})`).join(", "),". They are another gene's evidence and are not credited as ",t," genetic evidence."]})}const OE=t=>ss(t.gwas_p_value_display)||(Ge(t.p_value)?t.p_value.toExponential(2):"unavailable"),jy=t=>ss(t.variant_id).split(" ").pop()||"—";function LE(t){const a=new Map;for(const s of[...t].sort((o,c)=>(o.display_order??0)-(c.display_order??0))){const c=`${s.publication_ids?.length?[...s.publication_ids].sort().join(","):s.study_id||s.id}/${jy(s)}`,u=a.get(c)||[];u.push(s),a.set(c,u)}return[...a.values()]}function zE({rows:t,release:a}){const[s,o]=A.useState(!1);if(!t.length)return null;const c=t.filter(gp),u=LE(s?c:t),p=a||t[0].gwas_annotation_release||"";return r.jsxs("div",{className:"gwas-current",children:[r.jsxs("p",{className:"ad-source-note",children:["Open Targets ",p,": ",Ay(t.length,"evidence row"),"; ",c.length," counted in the Atlas GWAS score. Rows from the same publication and lead variant are grouped; they may share participants or describe the same study on different disease terms."]}),r.jsxs("label",{className:"gwas-filter",children:["Show"," ",r.jsxs("select",{"aria-label":"GWAS associations to show",value:s?"counted":"all",onChange:f=>o(f.target.value==="counted"),children:[r.jsxs("option",{value:"all",children:["All disease-matched associations (",t.length,")"]}),r.jsxs("option",{value:"counted",children:["Counted in score (",c.length,")"]})]})]}),u.length?r.jsx("div",{style:{overflowX:"auto"},children:r.jsx(Sy,{name:"GWAS associations",headings:[{label:"Study / analysis"},{label:"Lead variant"},{label:"P value"},{label:"Effect"},{label:"Locus-to-gene"},{label:"Atlas score"}],rows:u.flatMap(f=>f.map((g,m)=>r.jsxs(r.Fragment,{children:[r.jsxs("td",{children:[f.length>1&&r.jsxs("div",{className:"gv-sub gwas-related",children:["Related evidence row ",m+1," of ",f.length," · same publication and lead variant"]}),r.jsx(DE,{row:g}),g.reported_disease&&r.jsxs("div",{className:"gv-sub",children:["Disease term: ",g.reported_disease]})]}),r.jsxs("td",{children:[g.rsid&&r.jsx("strong",{children:g.rsid}),r.jsx("div",{className:"gv-sub",children:r.jsx(vn,{href:ko(g).find(x=>x.includes("/variant/")),children:jy(g)})}),g.study_locus_id&&r.jsx("div",{className:"gv-sub",children:r.jsxs(vn,{href:ko(g).find(x=>x.includes("/credible-set/")),children:[g.finemapping_method||"View"," credible set"]})})]}),r.jsx("td",{style:{whiteSpace:"nowrap"},children:OE(g)}),r.jsxs("td",{children:[r.jsx(RE,{row:g}),g.effect_direction_conflict&&r.jsx("div",{className:"gv-sub gwas-direction-conflict",children:"Direction disagrees with harmonised studies of this variant; curated allele orientation may be wrong."})]}),r.jsx("td",{children:Ge(g.l2g_score)?`${Ct(g.l2g_score)} · ${g.l2g_rank===1?"top-ranked gene":`signal led by ${g.l2g_top_gene||"another gene"}${Ge(g.l2g_top_score)?` (${Ct(g.l2g_top_score)})`:""}`}`:"Unavailable"}),r.jsx("td",{children:r.jsxs("details",{className:`gwas-eligibility gwas-eligibility-${g.gwas_eligibility||"unknown"}`,children:[r.jsx("summary",{children:g.gwas_scored?g.gwas_eligibility==="proxy"?"Counted (proxy)":"Counted":"Not counted"}),r.jsx("div",{className:"gv-sub",children:g.gwas_eligibility_label}),(g.gwas_exclusion_details?.length??0)>1&&r.jsxs("div",{className:"gv-sub",children:["All reasons: ",g.gwas_exclusion_details.map(x=>`${x.rule.replaceAll("_"," ")}: ${x.reason.replaceAll("_"," ")}`).join("; "),"."]}),r.jsx(TE,{row:g})]})})]})))},String(s))}):r.jsx("p",{className:"ad-source-note",children:"None of these GWAS associations is counted in the Atlas score."})]})}function BE({rows:t,code:a}){const s=t.filter(o=>o.identity==="unresolved").length;return r.jsxs(r.Fragment,{children:[r.jsxs("p",{className:"ad-source-note",children:[t.length," variant entries. ClinVar condition assertions and reviewed literature share one entry when sequence identity matches. Rare risk and protective variants include disease modifiers; frequency varies by population. References may share participants and are not replication counts.",!!s&&r.jsxs(r.Fragment,{children:[" ",s," entries have unresolved sequence identity and may overlap other entries."]})]}),r.jsx("div",{className:"rare-variant-table",style:{overflowX:"auto"},children:r.jsx(Sy,{name:"Rare and clinical variants",headings:[{label:"Variant / aliases"},{label:"Disease-specific effect"},{label:"Evidence strength"},{label:"Annotation & study details"},{label:"Papers & databases"}],rows:t.map(o=>r.jsxs(r.Fragment,{children:[r.jsxs("td",{children:[r.jsx("strong",{children:o.label}),r.jsx("div",{className:"gv-sub",children:o.aliases.join(" · ")}),o.identity!=="sequence"&&r.jsx("div",{className:"gv-sub",children:o.identity==="repeat_expansion"?"Expansion class; repeat length varies":"Exact sequence identity unresolved"}),!!o.hgvs.length&&r.jsxs("details",{children:[r.jsx("summary",{children:"Sequence reference"}),o.hgvs.map(c=>r.jsx("div",{children:c},c))]})]}),r.jsxs("td",{children:[[...new Set(o.findings.map(c=>c.variant.reported_effect))].map(c=>r.jsx("p",{children:c},c)),!!o.clinvar.length&&r.jsxs("div",{children:["ClinVar: ",[...new Set(o.clinvar.map(c=>c.classification||"Unclassified"))].join("; "),r.jsx("div",{className:"gv-sub",children:"Condition-specific assertions below"})]})]}),r.jsxs("td",{children:[[...new Set(o.findings.map(c=>c.variant.evidence_strength||c.variant.evidence_context))].map(c=>r.jsx("p",{children:c},c)),!!o.clinvar.length&&r.jsx("p",{children:"ClinVar assertions; review status is shown for each condition."}),[...new Set(o.clinicalReview.map(c=>mp(c.mendelian_confidence_tier)))].map(c=>r.jsxs("div",{className:"gv-sub",children:["Variant review: ",c]},c))]}),r.jsxs("td",{children:[o.clinicalReview.map(c=>r.jsx("div",{className:"gv-sub",children:[gy(c),my(c.mode_of_inheritance)].filter(Boolean).join(" · ")},c.id)),o.findings.map(({variant:c,study:u})=>r.jsxs("p",{children:[r.jsx("strong",{children:c.evidence_context}),r.jsx("br",{}),c.annotation," ",r.jsx(Yn,{children:u.publication.pmid?`PMID:${u.publication.pmid}`:u.publication.doi?`doi:${u.publication.doi}`:u.publication.title})]},`${u.publication_id}/${c.variant_key}`)),!!o.clinvar.length&&r.jsxs("details",{open:!o.findings.length,children:[r.jsxs("summary",{children:[o.clinvar.length," ClinVar assertions"]}),o.clinvar.map(c=>r.jsxs("div",{className:"variant-analysis",children:[r.jsx("strong",{children:c.reported_condition||"Condition unavailable"}),r.jsx("br",{}),c.classification||"Classification unavailable",r.jsxs("div",{className:"gv-sub",children:[c.variant_consequence?.replaceAll("_"," ")," · ",c.variant_review_status||"Review status unavailable"]}),Ao(c,a)&&r.jsx("div",{className:"gv-sub clinvar-credit-note",children:Ao(c,a)}),r.jsx(vn,{href:ko(c).find(u=>/\/clinvar\//.test(u)),children:c.clinvar_accession||"ClinVar"}),c.clinvar_source_date&&r.jsxs("div",{className:"gv-sub",children:["Retrieved ",c.clinvar_source_date]})]},Hu(c)))]})]}),r.jsxs("td",{children:[[...new Map(o.findings.map(({study:c})=>[c.publication_id,c])).values()].map(c=>r.jsx("div",{children:r.jsx(Yn,{children:c.publication.pmid?`PMID:${c.publication.pmid}`:c.publication.doi?`doi:${c.publication.doi}`:c.publication.title})},c.publication_id)),o.refs.map(c=>r.jsx("div",{children:r.jsx(vn,{href:c.url,children:c.label})},c.url))]})]}))})})]})}const FE=["credible_sets","clinvar","gene_burden","curated_mendelian"],Ay=(t,a)=>`${t} ${a}${t===1?"":"s"}`;function PE({provenance:t}){const a=FE.flatMap(u=>{const p=t.components?.[u];return p&&Ge(p.score)?[{key:u,...p}]:[]}),s=t.method_id==="open_targets_platform_api_v26.9.0_qaotf",o=a.some(u=>u.key==="credible_sets"),c=t.contributing_diseases||[];return r.jsxs("div",{className:"genetic-association-summary",children:[a.length>0?r.jsx("div",{className:"genetic-score-grid",children:a.map(u=>{const p=hE[u.key],f=p.sources.map(m=>t.eligible_evidence_by_datasource?.[m]),g=f.some(m=>typeof m=="number")?f.reduce((m,x)=>m+(x??0),0):void 0;return r.jsxs("div",{className:"genetic-score-card","data-component":u.key,children:[r.jsx(ro,{label:`${p.label} evidence score`,value:Ct(u.score)}),s?r.jsxs("div",{className:"genetic-score-description",children:[r.jsxs("p",{children:["Calculated by Target Atlas from ",g===void 0?"eligible Open Targets evidence":`${Ay(g,"eligible Open Targets evidence record")}`," for this disease and included subtypes."]}),r.jsx("p",{children:p.explanation})]}):r.jsx("p",{className:"genetic-score-description",children:"Reported score from the loaded evidence release."})]},u.key)})}):r.jsx("p",{className:"genetic-score-description",children:"No eligible genetic evidence contributes a score for this disease in this release."}),r.jsxs("p",{className:"ad-source-note",children:["Source: Open Targets ",t.ot_release," · retrieved ",t.evidence_fetched_at.slice(0,10)]}),r.jsxs("details",{className:"genetics-methods",children:[r.jsx("summary",{children:"How calculated"}),s&&a.length>0?r.jsxs(r.Fragment,{children:[r.jsxs("ul",{className:"genetics-method-list",children:[r.jsxs("li",{children:[r.jsx("strong",{children:"Selection:"})," Disease and quality filters apply.",o&&" For GWAS, the gene normally qualifies when it has the highest L2G score at the signal or L2G ≥ 0.5; reviewed locus-specific exceptions may apply."," Excluded evidence contributes nothing to these scores."]}),r.jsxs("li",{children:[r.jsx("strong",{children:"Calculation:"})," Sort each component’s eligible evidence scores from highest to lowest, then apply Open Targets’ normalized harmonic sum: ",r.jsx("span",{className:"genetic-score-formula",children:"(first + second/4 + third/9 + …) ÷ 1.644924"})," (rounded denominator).",o&&" GWAS uses L2G as its input score."]}),r.jsxs("li",{children:[r.jsx("strong",{children:"Interpretation:"})," Scores summarize genetic evidence, not disease risk or treatment success. Records can include related analyses; they are not counts of independent replications."]})]}),c.length>0&&r.jsxs("p",{className:"ad-source-note",children:["Included disease terms: ",c.map(u=>u.name||u.disease_id).join("; "),"."]})]}):r.jsx("p",{className:"ad-source-note",children:a.length?`Recorded scoring method: ${t.method_id||"not provided"}.`:"Excluded evidence contributes nothing to a score."})]})]})}function hr({title:t,scope:a,children:s}){return s.some(Boolean)?r.jsxs("section",{className:"genetics-evidence-group","aria-label":t,children:[r.jsxs("div",{className:"genetics-group-header",children:[r.jsx("h3",{className:"genetics-group-title",children:t}),r.jsx("span",{className:"genetics-group-scope",children:a})]}),s]}):null}function qE({data:t,diseaseId:a}){if(!Ey(t,a))return null;const s=t.diseases.find(p=>p.id===a),o=t.profiles.filter(p=>!a||p.disease_id===a),c=o.filter(p=>$u(t,p).length>0||NE(p)||kE(p)||xy(t,p).length>0||No(t,p)||t.genetics.some(f=>(Tr(f)||gp(f))&&f.disease_id===p.disease_id)),u=(p,f)=>{const g=t.diseases.find(m=>m.id===p.disease_id);return r.jsxs("div",{className:"genetics-ind-block","data-ind":g?.profile_parameter,children:[r.jsx("h4",{className:"gb-disease-title",children:gx[g?.code||p.source_indication_key]||g?.display_name||p.source_indication_key}),f]},p.id)};return r.jsxs(r.Fragment,{children:[!c.length&&s&&!us(t,a).length&&r.jsxs("div",{className:"ind-empty-note",children:["No disease-specific genetic evidence is available for"," ",gx[s.code]||s.display_name," in the loaded sources."]}),r.jsx(hr,{title:"Genetic evidence summary",scope:"Disease-specific component scores",children:o.map(p=>{const f=p.genetic_association,g=Object.values(f?.components||{}).some(m=>Ge(m.score));return!f||!g&&!f.excluded_evidence_rows?null:u(p,r.jsx(r.Fragment,{children:f&&r.jsx(PE,{provenance:f})}))})}),r.jsx(hr,{title:"GWAS associations",scope:"Disease-matched Open Targets evidence",children:o.map(p=>{const f=t.genetics.filter(g=>Tr(g)&&g.disease_id===p.disease_id);return f.length?u(p,r.jsx(zE,{rows:f,release:p.genetic_association?.ot_release},p.id)):null})}),r.jsx(hr,{title:"Rare and clinical variants",scope:"ClinVar and reviewed risk/protective findings",children:o.map(p=>{const f=$u(t,p),g=_y(t,p);if(!f.length&&!g.length)return null;const m=t.diseases.find(x=>x.id===p.disease_id)?.code;return u(p,r.jsxs(r.Fragment,{children:[!!f.length&&r.jsx(BE,{rows:f,code:m},p.id),!!g.length&&r.jsx(ME,{gene:t.target.gene_symbol,counts:g})]}))})}),r.jsx(hr,{title:"Gene burden",scope:"Disease-specific studies",children:c.map(p=>{const f=No(t,p);return!f&&!bp(t,p.disease_id).length?null:u(p,r.jsxs(r.Fragment,{children:[f&&r.jsx(CE,{record:f}),r.jsx(gE,{data:t,diseaseId:p.disease_id})]}))})}),r.jsx(hr,{title:"Somatic mutations",scope:"Coding-mutation drivers (IntOGen, CGC); amplification/fusion not assessed",children:c.map(p=>yp.includes(p.source_indication_key)&&(Ge(p.somatic_driver_intogen_score)||Ge(p.somatic_driver_cgc_score)||Ge(p.somatic_mutations)||p.somatic_driver_provenance)?u(p,r.jsxs(r.Fragment,{children:[r.jsxs("div",{className:"ad-card-grid",children:[Ge(p.somatic_driver_intogen_score)&&r.jsx(ro,{label:"IntOGen coding-mutation drivers",value:cu(p.somatic_driver_intogen_score),note:SE(p)}),Ge(p.somatic_driver_cgc_score)&&r.jsx(ro,{label:"Cancer Gene Census drivers",value:cu(p.somatic_driver_cgc_score),note:"Entries enriched in this cancer: coding mutations; Census-recorded fusions credited to the activated gene (0–1)"}),Ge(p.somatic_mutations)&&r.jsx(ro,{label:"Open Targets somatic datatype",value:cu(p.somatic_mutations),note:"Unfiltered composite incl. catalogue-only and ClinVar somatic rows (0–1); not scored"})]}),p.somatic_driver_provenance&&!Ge(p.somatic_driver_intogen_score)&&!Ge(p.somatic_driver_cgc_score)&&r.jsx("p",{className:"somatic-none",children:"No coding-mutation driver signal in IntOGen or the Cancer Gene Census for this cancer (searched, none qualifying)."}),r.jsx(AE,{profile:p})]})):null)}),us(t,a).some(({row:p})=>p.reported_source!=="ClinVar")&&r.jsx("div",{className:"genetics-evidence-group",children:r.jsx(tE,{data:t,diseaseId:a,geneValidityOnly:!0},a||"all")})]})}const _p={AD:{region_title:"DLPFC",tissue_noun:"brain",dotplot_cell_types:[["microglial cell","Microglia"],["glutamatergic neuron","Glut. neuron"],["GABAergic neuron","GABA neuron"],["astrocyte","Astrocyte"],["oligodendrocyte","Oligo."],["oligodendrocyte precursor cell","OPC"],["capillary endothelial cell","Capillary EC"],["endothelial cell of artery","Artery EC"],["vein endothelial cell","Vein EC"],["pericyte","Pericyte"],["fibroblast","Fibroblast"],["smooth muscle cell","Smooth muscle"]],source_note_tissue:"human brain DLPFC cells",column_groups:[{display:"Microglia",profile_column:"ad_microglia_expression_scrnaseq",labels:["microglial cell","microglia"],card_labels:["microglial cell"],card_note:"pct expressing"},{display:"Neuron",profile_column:"ad_neuron_expression_scrnaseq",labels:["glutamatergic neuron","gabaergic neuron","neuron","excitatory neuron","inhibitory neuron"],card_label:"Neuron max",card_labels:["glutamatergic neuron","GABAergic neuron","neural cell"],card_note:"max across neuronal labels"},{display:"Astrocyte",profile_column:"ad_astrocyte_expression_percent",labels:["astrocyte"],card_labels:["astrocyte"],card_note:"pct expressing"},{display:"Oligo",profile_column:"ad_oligo_expression_scrnaseq",labels:["oligodendrocyte","oligodendrocyte precursor cell","oligodendrocyte precursor","opc"],card_label:"Oligo / OPC max",card_labels:["oligodendrocyte","oligodendrocyte precursor cell"],card_note:"max across oligodendrocyte labels"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},DCM:{region_title:"Heart",tissue_noun:"heart",dotplot_cell_types:[["cardiac muscle cell","Cardiomyocyte"],["fibroblast of cardiac tissue","Fibroblast"],["endothelial cell","Endothelial"],["mural cell","Mural"],["myeloid cell","Myeloid"],["lymphocyte","Lymphocyte"],["cardiac neuron","Cardiac neuron"],["adipocyte","Adipocyte"],["mast cell","Mast cell"]],source_note_tissue:"human heart cells",column_groups:[{display:"Cardiomyocyte",profile_column:"dcm_cardiomyocyte_expression_scrnaseq",labels:["cardiac muscle cell"],card_note:"pct expressing"},{display:"Fibroblast",profile_column:"dcm_fibroblast_expression_scrnaseq",labels:["fibroblast of cardiac tissue"],card_note:"pct expressing"},{display:"Endothelial",profile_column:"dcm_endothelial_expression_scrnaseq",labels:["endothelial cell"],card_note:"pct expressing"},{display:"Myeloid",profile_column:"dcm_myeloid_expression_scrnaseq",labels:["myeloid cell"],card_note:"pct expressing"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},NSCLC:{region_title:"Lung",tissue_noun:"lung",dotplot_cell_types:[["malignant cell","Malignant"],["epithelial cell of lung","Lung epithelial"],["pulmonary alveolar type 2 cell","AT2"],["pulmonary alveolar type 1 cell","AT1"],["CD4-positive, alpha-beta T cell","CD4 T"],["CD8-positive, alpha-beta T cell","CD8 T"],["regulatory T cell","Treg"],["natural killer cell","NK"],["B cell","B cell"],["plasma cell","Plasma"],["alveolar macrophage","Alv. macro."],["macrophage","Macrophage"],["classical monocyte","Monocyte"],["capillary endothelial cell","Capillary EC"],["fibroblast of lung","Fibroblast"],["smooth muscle cell","Smooth muscle"]],source_note_tissue:"human lung cells",column_groups:[{display:"Tumor",profile_column:"nsclc_tumor_expression_scrnaseq",labels:["malignant cell"],card_label:"Malignant cells",card_note:"pct expressing"},{display:"Lung epithelial",profile_column:"nsclc_lung_epithelial_expression_scrnaseq",labels:["epithelial cell of lung","pulmonary alveolar type 2 cell","pulmonary alveolar type 1 cell","club cell","multiciliated epithelial cell"],card_label:"Epithelial max",card_note:"max across lung epithelial labels"},{display:"T cell",profile_column:"nsclc_t_cell_expression_scrnaseq",labels:["cd4-positive, alpha-beta t cell","cd8-positive, alpha-beta t cell","regulatory t cell"],card_label:"T cell max",card_note:"max across T-cell labels"},{display:"Myeloid",profile_column:"nsclc_myeloid_expression_scrnaseq",labels:["alveolar macrophage","macrophage","classical monocyte","non-classical monocyte"],card_label:"Myeloid max",card_note:"max across myeloid labels"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},CRC:{region_title:"Colon",tissue_noun:"colon",dotplot_cell_types:[["malignant cell","Malignant"],["early colonocyte","Early colono."],["colonocyte","Colonocyte"],["BEST4+ colonocyte","BEST4+ colono."],["colon goblet cell","Goblet"],["secretory cell","Secretory"],["tuft cell of colon","Tuft"],["intestinal crypt stem cell of colon","Crypt stem"],["enteroendocrine cell of colon","EEC"]],source_note_tissue:"human colon cells",column_groups:[{display:"Tumor",profile_column:"crc_tumor_expression_scrnaseq",labels:["malignant cell"],card_label:"Malignant cells",card_note:"pct expressing"},{display:"Colonocyte",profile_column:"crc_colonocyte_expression_scrnaseq",labels:["colonocyte","early colonocyte","best4+ colonocyte"],card_label:"Colonocyte max",card_note:"max across colonocyte labels"},{display:"Secretory",profile_column:"crc_secretory_expression_scrnaseq",labels:["colon goblet cell","secretory cell","tuft cell of colon","enteroendocrine cell of colon"],card_label:"Secretory max",card_note:"max across secretory labels"},{display:"Crypt stem",profile_column:"crc_crypt_stem_expression_scrnaseq",labels:["intestinal crypt stem cell of colon"],card_note:"pct expressing"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},UC:{region_title:"Colon",tissue_noun:"colon",dotplot_cell_types:[["colonocyte","Colonocyte"],["intestine goblet cell","Goblet"],["BEST4+ enterocyte","BEST4+ ent."],["transit amplifying cell","TA cell"],["CD4-positive, alpha-beta memory T cell","CD4 Tm"],["CD8-positive, alpha-beta memory T cell","CD8 Tm"],["gamma-delta T cell","GD T"],["IgA plasma cell","IgA plasma"],["IgG plasma cell","IgG plasma"],["memory B cell","Memory B"],["naive B cell","Naive B"],["gastrointestinal tract (lamina propria) macrophage","LP macro."],["fibroblast","Fibroblast"],["endothelial cell","Endothelial"],["enteroglial cell","Enteroglia"]],source_note_tissue:"human colon cells",column_groups:[{display:"Epithelial",profile_column:"uc_epithelial_expression_scrnaseq",labels:["colonocyte","intestine goblet cell","best4+ enterocyte","transit amplifying cell","intestinal crypt stem cell"],card_label:"Epithelial max",card_note:"max across epithelial labels"},{display:"T cell",profile_column:"uc_t_cell_expression_scrnaseq",labels:["cd4-positive, alpha-beta memory t cell","cd8-positive, alpha-beta memory t cell","gamma-delta t cell","t follicular helper cell","regulatory t cell"],card_label:"T cell max",card_note:"max across T-cell labels"},{display:"B/Plasma",profile_column:"uc_b_plasma_expression_scrnaseq",labels:["iga plasma cell","igg plasma cell","igm plasma cell","memory b cell","naive b cell","germinal center b cell"],card_label:"B/Plasma max",card_note:"max across B/plasma labels"},{display:"Myeloid",profile_column:"uc_myeloid_expression_scrnaseq",labels:["gastrointestinal tract (lamina propria) macrophage","trem2-positive macrophage","monocyte","conventional dendritic cell"],card_label:"Myeloid max",card_note:"max across myeloid labels"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},CKD:{region_title:"Kidney",tissue_noun:"kidney",dotplot_cell_types:[["epithelial cell of proximal tubule","Proximal tubule"],["kidney loop of Henle thick ascending limb epithelial cell","TAL"],["kidney distal convoluted tubule epithelial cell","DCT"],["kidney connecting tubule epithelial cell","CNT"],["kidney collecting duct principal cell","CD principal"],["kidney collecting duct intercalated cell","CD interc."],["kidney loop of Henle thin ascending limb epithelial cell","tAL"],["kidney loop of Henle thin descending limb epithelial cell","tDL"],["endothelial cell","Endothelial"],["kidney interstitial cell","Interstitial"],["T cell","T cell"],["monocyte","Monocyte"],["B cell","B cell"],["conventional dendritic cell","cDC"]],source_note_tissue:"human kidney cells",column_groups:[{display:"Proximal tubule",profile_column:"ckd_proximal_tubule_expression_scrnaseq",labels:["epithelial cell of proximal tubule"],card_note:"pct expressing"},{display:"Loop/Distal",profile_column:"ckd_loop_distal_expression_scrnaseq",labels:["kidney loop of henle thick ascending limb epithelial cell","kidney loop of henle thin ascending limb epithelial cell","kidney loop of henle thin descending limb epithelial cell","kidney distal convoluted tubule epithelial cell","kidney connecting tubule epithelial cell"],card_label:"Loop/distal max",card_note:"max across loop/distal tubule labels"},{display:"Collecting duct",profile_column:"ckd_collecting_duct_expression_scrnaseq",labels:["kidney collecting duct principal cell","kidney collecting duct intercalated cell"],card_label:"Collecting duct max",card_note:"max across collecting-duct labels"},{display:"Stromal/Immune",profile_column:"ckd_stromal_immune_expression_scrnaseq",labels:["endothelial cell","kidney interstitial cell","t cell","monocyte","b cell","conventional dendritic cell"],card_label:"Stromal/immune max",card_note:"max across stromal/immune labels"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},HF:{region_title:"Heart",tissue_noun:"heart",dotplot_cell_types:[["cardiac muscle cell","Cardiomyocyte"],["fibroblast","Fibroblast"],["endocardial cell","Endocardial"],["cardiac blood vessel endothelial cell","Vessel EC"],["mesothelial cell","Mesothelial"],["macrophage","Macrophage"],["lymphocyte","Lymphocyte"],["pericyte","Pericyte"],["smooth muscle cell","Smooth muscle"],["adipocyte","Adipocyte"]],source_note_tissue:"human heart cells",column_groups:[{display:"Cardiomyocyte",profile_column:"hf_cardiomyocyte_expression_scrnaseq",labels:["cardiac muscle cell"],card_note:"pct expressing"},{display:"Fibroblast",profile_column:"hf_fibroblast_expression_scrnaseq",labels:["fibroblast"],card_note:"pct expressing"},{display:"Endothelial",profile_column:"hf_endothelial_expression_scrnaseq",labels:["cardiac blood vessel endothelial cell","endocardial cell"],card_label:"Endothelial max",card_note:"max across endothelial labels"},{display:"Myeloid",profile_column:"hf_myeloid_expression_scrnaseq",labels:["macrophage","lymphocyte"],card_label:"Immune max",card_note:"max across immune labels"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},Gastric:{region_title:"Stomach",tissue_noun:"stomach",dotplot_cell_types:[["epithelial cell","Epithelial"],["foveolar cell of stomach","Foveolar"],["mucous neck cell of gastric gland","Mucous neck"],["enterocyte","Enterocyte"],["IgA plasma cell","IgA plasma"],["IgG plasma cell","IgG plasma"],["memory B cell","Memory B"],["naive B cell","Naive B"],["CD4-positive, alpha-beta memory T cell","CD4 Tm"],["CD8-positive, alpha-beta memory T cell","CD8 Tm"],["regulatory T cell","Treg"],["T-helper 17 cell","Th17"],["fibroblast","Fibroblast"]],source_note_tissue:"human stomach cells",column_groups:[{display:"Epithelial",profile_column:"gastric_epithelial_expression_scrnaseq",labels:["epithelial cell","foveolar cell of stomach","mucous neck cell of gastric gland","enterocyte","peptic cell"],card_label:"Epithelial max",card_note:"max across gastric epithelial labels"},{display:"T cell",profile_column:"gastric_t_cell_expression_scrnaseq",labels:["cd4-positive, alpha-beta memory t cell","cd8-positive, alpha-beta memory t cell","effector memory cd8-positive, alpha-beta t cell","regulatory t cell","t-helper 17 cell"],card_label:"T cell max",card_note:"max across T-cell labels"},{display:"B/Plasma",profile_column:"gastric_b_plasma_expression_scrnaseq",labels:["iga plasma cell","igg plasma cell","memory b cell","naive b cell"],card_label:"B/Plasma max",card_note:"max across B/plasma labels"},{display:"Stroma",profile_column:"gastric_stroma_expression_scrnaseq",labels:["fibroblast"],card_note:"pct expressing"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},PDAC:{region_title:"Untreated PDAC tumors",tissue_noun:"pancreas",dotplot_cell_types:[["Epithelial (malignant)","Tumor"],["Cancer-associated fibroblast","Fibroblast"],["Myeloid","Myeloid"],["Endothelial","Endothelial"],["Epithelial (non-malignant)","Non-malignant epithelial"],["Lymphoid","Lymphoid"],["Pericyte","Pericyte"],["Endocrine","Endocrine"],["Vascular smooth muscle","Vascular smooth muscle"],["Schwann","Schwann"],["Adipocyte","Adipocyte"],["Intra-pancreatic neurons","Intra-pancreatic neurons"]],tumor_only:!0,baseline_note:"Untreated tumor expression only. Non-malignant cells in tumor specimens are not normal donor controls; no tumor-normal DE or delta-percent comparison is available.",source_note_tissue:"untreated PDAC tumor nuclei",expression_method:"Direct fractions with raw UMI count > 0 in layers/counts; means are raw UMI counts. Author Level 1 Annotation; untreated U1–U18 only.",column_groups:[{display:"Tumor",profile_column:"pdac_tumor_expression_scrnaseq",labels:["Epithelial (malignant)"],card_note:"raw UMI > 0 in malignant epithelial nuclei"},{display:"Fibroblast",profile_column:"pdac_fibroblast_expression_scrnaseq",labels:["Cancer-associated fibroblast"],card_note:"pct expressing in tumor-associated fibroblasts"},{display:"Myeloid",profile_column:"pdac_myeloid_expression_scrnaseq",labels:["Myeloid"],card_note:"pct expressing"},{display:"Endothelial",profile_column:"pdac_endothelial_expression_scrnaseq",labels:["Endothelial"],card_note:"pct expressing"}],source:{label:"Hwang et al. 2022 / GEO GSE202051",url:"https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE202051",assay_label:"single-cell / nucleus RNA-seq",census:!1}},RCC:{region_title:"Kidney",tissue_noun:"kidney",dotplot_cell_types:[["CD8-positive, alpha-beta T cell","CD8 T"],["CD4-positive, alpha-beta T cell","CD4 T"],["macrophage","Macrophage"],["classical monocyte","Monocyte"],["natural killer cell","NK"],["epithelial cell of proximal tubule","Prox tubule"],["endothelial cell","Endothelial"]],source_note_tissue:"human kidney cells",column_groups:[{display:"Tubule epithelium",profile_column:"rcc_tubule_epithelium_expression_scrnaseq",labels:["epithelial cell of proximal tubule"],card_note:"pct expressing (tumor origin)"},{display:"T cell",profile_column:"rcc_t_cell_expression_scrnaseq",labels:["cd8-positive, alpha-beta t cell","cd4-positive, alpha-beta t cell","effector memory cd8-positive, alpha-beta t cell","effector memory cd4-positive, alpha-beta t cell"],card_note:"max across T-cell labels"},{display:"Myeloid",profile_column:"rcc_myeloid_expression_scrnaseq",labels:["macrophage","classical monocyte"],card_note:"pct expressing"},{display:"Endothelial",profile_column:"rcc_endothelial_expression_scrnaseq",labels:["endothelial cell"],card_note:"pct expressing"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},MS:{region_title:"White matter",tissue_noun:"brain",dotplot_cell_types:[["oligodendrocyte","Oligo."],["neuron","Neuron"],["astrocyte","Astrocyte"],["microglia/immune cell","Microglia/Imm."],["oligodendrocyte precursor cell","OPC/COPs"],["endothelial/vascular cell","Endo/Vasc."]],source_note_tissue:"human MS white-matter snRNA-seq nuclei (GEO GSE118257, Jäkel et al. 2019)",column_groups:[{display:"Oligodendrocyte",profile_column:"ms_oligodendrocyte_expression_scrnaseq",labels:["oligodendrocyte","oligodendrocyte precursor cell"],card_note:"max across oligo labels"},{display:"Neuron",profile_column:"ms_neuron_expression_scrnaseq",labels:["neuron"],card_note:"pct expressing"},{display:"Astrocyte",profile_column:"ms_astrocyte_expression_scrnaseq",labels:["astrocyte"],card_note:"pct expressing"},{display:"Microglia",profile_column:"ms_microglia_expression_scrnaseq",labels:["microglia/immune cell"],card_note:"pct expressing"}],source:{label:"GEO GSE118257 (Jäkel et al. 2019, off-Census)",url:"https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE118257",assay_label:"single-cell / nucleus RNA-seq",census:!1}},IHD:{region_title:"Heart",tissue_noun:"heart",dotplot_cell_types:[["cardiac muscle myoblast","Cardiomyocyte"],["fibroblast of cardiac tissue","Fibroblast"],["cardiac endothelial cell","Endothelial"],["pericyte","Pericyte"],["mast cell","Mast"]],source_note_tissue:"human heart cells",column_groups:[{display:"Cardiomyocyte",profile_column:"ihd_cardiomyocyte_expression_scrnaseq",labels:["cardiac muscle myoblast"],card_note:"pct expressing"},{display:"Fibroblast",profile_column:"ihd_fibroblast_expression_scrnaseq",labels:["fibroblast of cardiac tissue"],card_note:"pct expressing"},{display:"Endothelial",profile_column:"ihd_endothelial_expression_scrnaseq",labels:["cardiac endothelial cell"],card_note:"pct expressing"},{display:"Pericyte",profile_column:"ihd_pericyte_expression_scrnaseq",labels:["pericyte"],card_note:"pct expressing"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},IPF:{region_title:"Lung",tissue_noun:"lung",dotplot_cell_types:[["alveolar macrophage","Alv. macrophage"],["pulmonary alveolar type 2 cell","AT2"],["respiratory basal cell","Basal"],["CD8-positive, alpha-beta T cell","CD8 T"],["capillary endothelial cell","Capillary EC"],["alveolar type 1 fibroblast cell","Fibroblast"]],source_note_tissue:"human lung cells",column_groups:[{display:"Alveolar/airway epithelium",profile_column:"ipf_alveolar_airway_epithelium_expression_scrnaseq",labels:["pulmonary alveolar type 2 cell","respiratory basal cell","club cell","nasal mucosa goblet cell","multiciliated columnar cell of tracheobronchial tree"],card_note:"max across epithelial labels"},{display:"Alveolar macrophage",profile_column:"ipf_alveolar_macrophage_expression_scrnaseq",labels:["alveolar macrophage","elicited macrophage","classical monocyte"],card_note:"pct expressing"},{display:"Fibroblast",profile_column:"ipf_fibroblast_expression_scrnaseq",labels:["alveolar type 1 fibroblast cell"],card_note:"pct expressing (fibrosis)"},{display:"Endothelial",profile_column:"ipf_endothelial_expression_scrnaseq",labels:["capillary endothelial cell"],card_note:"pct expressing"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},COPD:{region_title:"Lung",tissue_noun:"lung",dotplot_cell_types:[["alveolar macrophage","Alv. macrophage"],["CD4-positive, alpha-beta T cell","CD4 T"],["CD8-positive, alpha-beta T cell","CD8 T"],["classical monocyte","Monocyte"],["B cell","B cell"],["pulmonary alveolar type 2 cell","AT2"]],source_note_tissue:"human lung cells",column_groups:[{display:"Macrophage/Myeloid",profile_column:"copd_macrophage_myeloid_expression_scrnaseq",labels:["alveolar macrophage","macrophage","classical monocyte"],card_note:"max across myeloid labels"},{display:"T cell",profile_column:"copd_t_cell_expression_scrnaseq",labels:["cd4-positive, alpha-beta t cell","cd8-positive, alpha-beta t cell","regulatory t cell"],card_note:"max across T-cell labels"},{display:"Alveolar epithelium",profile_column:"copd_alveolar_epithelium_expression_scrnaseq",labels:["pulmonary alveolar type 2 cell","epithelial cell of lung"],card_note:"max across epithelial labels"},{display:"B / plasma",profile_column:"copd_b_plasma_expression_scrnaseq",labels:["b cell","plasma cell"],card_note:"pct expressing"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},ALS:{region_title:"Brain/CNS",tissue_noun:"brain",dotplot_cell_types:[["neuron","Neuron"],["oligodendrocyte","Oligo."],["astrocyte","Astrocyte"],["oligodendrocyte precursor cell","OPC"],["microglial cell","Microglia"],["endothelial cell","Endothelial"]],source_note_tissue:"human CNS cells",column_groups:[{display:"Neuron",profile_column:"als_neuron_expression_scrnaseq",labels:["neuron"],card_note:"pct expressing"},{display:"Oligodendrocyte",profile_column:"als_oligodendrocyte_expression_scrnaseq",labels:["oligodendrocyte","oligodendrocyte precursor cell"],card_note:"max across oligo labels"},{display:"Astrocyte",profile_column:"als_astrocyte_expression_scrnaseq",labels:["astrocyte"],card_note:"pct expressing"},{display:"Microglia",profile_column:"als_microglia_expression_scrnaseq",labels:["microglial cell"],card_note:"pct expressing (neuroinflammation)"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},SLE:{region_title:"Blood (PBMC)",tissue_noun:"blood",dotplot_cell_types:[["CD4-positive, alpha-beta T cell","CD4 T"],["CD8-positive, alpha-beta T cell","CD8 T"],["classical monocyte","Monocyte"],["B cell","B cell"],["natural killer cell","NK"],["plasmacytoid dendritic cell","pDC"]],source_note_tissue:"human peripheral blood mononuclear cells",column_groups:[{display:"T cell",profile_column:"sle_t_cell_expression_scrnaseq",labels:["cd4-positive, alpha-beta t cell","cd8-positive, alpha-beta t cell"],card_note:"max across T-cell labels"},{display:"Monocyte",profile_column:"sle_monocyte_expression_scrnaseq",labels:["classical monocyte","non-classical monocyte"],card_note:"max across monocyte labels"},{display:"B cell",profile_column:"sle_b_cell_expression_scrnaseq",labels:["b cell","plasmablast"],card_note:"pct expressing"},{display:"Dendritic (incl. pDC)",profile_column:"sle_dendritic_incl_pdc_expression_scrnaseq",labels:["plasmacytoid dendritic cell","conventional dendritic cell"],card_note:"max across DC labels (IFN)"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},RA:{region_title:"Synovium",tissue_noun:"synovium",dotplot_cell_types:[["fibroblast","Fibroblast"],["T cell","T cell"],["myeloid cell","Myeloid"],["endothelial cell","Endothelial"],["B cell","B cell"],["plasma cell","Plasma"],["natural killer cell","NK"],["mural cell","Mural"]],source_note_tissue:"human RA synovial tissue cells (GEO GSE243917, Zhang 2024)",column_groups:[{display:"Fibroblast",profile_column:"ra_fibroblast_expression_scrnaseq",labels:["fibroblast"],card_note:"pct expressing (synovial fibroblast/pannus)"},{display:"T cell",profile_column:"ra_t_cell_expression_scrnaseq",labels:["t cell"],card_note:"pct expressing (synovial T infiltrate)"},{display:"Myeloid",profile_column:"ra_myeloid_expression_scrnaseq",labels:["myeloid cell"],card_note:"pct expressing"},{display:"B / plasma",profile_column:"ra_b_plasma_expression_scrnaseq",labels:["b cell","plasma cell"],card_note:"max across B/plasma labels"}],source:{label:"GEO GSE243917 (Zhang et al. 2024, synovium multiome, off-Census)",url:"https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE243917",assay_label:"single-cell / nucleus RNA-seq",census:!1}},CD:{region_title:"Terminal ileum",tissue_noun:"terminal ileum",dotplot_cell_types:[["Enterocyte","Enterocyte"],["Secretory","Secretory"],["Stem cell","Stem cell"],["T cell","T cell"],["B cell","B cell"],["Plasma B cell","Plasma B"],["Myeloid","Myeloid"],["Mesenchymal","Mesenchymal"]],source_note_tissue:"human terminal ileal biopsy cells (IBDverse, ArrayExpress E-MTAB-16999)",column_groups:[{display:"Epithelium",profile_column:"cd_epithelium_expression_scrnaseq",labels:["enterocyte","secretory","stem cell"],card_note:"max across epithelial lineages"},{display:"T cell",profile_column:"cd_t_cell_expression_scrnaseq",labels:["t cell"],card_note:"pct expressing"},{display:"Plasma / B",profile_column:"cd_plasma_b_expression_scrnaseq",labels:["plasma b cell","b cell"],card_note:"max across plasma/B lineages"},{display:"Myeloid",profile_column:"cd_myeloid_expression_scrnaseq",labels:["myeloid"],card_note:"pct expressing (inflammation)"},{display:"Mesenchymal",profile_column:"cd_mesenchymal_expression_scrnaseq",labels:["mesenchymal"],card_note:"pct expressing"}],source:{label:"ArrayExpress E-MTAB-16999 (IBDverse terminal-ileum atlas, Krzak/Alegbe et al. 2026, off-Census)",url:"https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-16999",assay_label:"single-cell / nucleus RNA-seq",census:!1}},FTD:{region_title:"Brain",tissue_noun:"brain",dotplot_cell_types:[["neuron","Neuron"],["oligodendrocyte","Oligo."],["astrocyte","Astrocyte"],["microglial cell","Microglia"],["oligodendrocyte precursor cell","OPC"],["endothelial cell","Endothelial"]],source_note_tissue:"human brain cells",column_groups:[{display:"Neuron",profile_column:"ftd_neuron_expression_scrnaseq",labels:["neuron"],card_note:"pct expressing"},{display:"Oligodendrocyte",profile_column:"ftd_oligodendrocyte_expression_scrnaseq",labels:["oligodendrocyte","oligodendrocyte precursor cell"],card_note:"max across oligo labels"},{display:"Astrocyte",profile_column:"ftd_astrocyte_expression_scrnaseq",labels:["astrocyte"],card_note:"pct expressing"},{display:"Microglia",profile_column:"ftd_microglia_expression_scrnaseq",labels:["microglial cell"],card_note:"pct expressing (neuroinflammation)"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},PSP:{region_title:"Brain",tissue_noun:"brain",dotplot_cell_types:[["glutamatergic neuron","Glut. neuron"],["inhibitory interneuron","Inhib. neuron"],["oligodendrocyte","Oligo."],["astrocyte","Astrocyte"],["microglial cell","Microglia"],["oligodendrocyte precursor cell","OPC"]],source_note_tissue:"human brain cells",column_groups:[{display:"Neuron",profile_column:"psp_neuron_expression_scrnaseq",labels:["glutamatergic neuron","inhibitory interneuron","gabaergic neuron"],card_note:"max across neuronal labels"},{display:"Oligodendrocyte",profile_column:"psp_oligodendrocyte_expression_scrnaseq",labels:["oligodendrocyte","oligodendrocyte precursor cell"],card_note:"max across oligo labels"},{display:"Astrocyte",profile_column:"psp_astrocyte_expression_scrnaseq",labels:["astrocyte"],card_note:"pct expressing"},{display:"Microglia",profile_column:"psp_microglia_expression_scrnaseq",labels:["microglial cell"],card_note:"pct expressing (neuroinflammation)"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},VAD:{region_title:"Brain",tissue_noun:"brain",dotplot_cell_types:[["L2/3 intratelencephalic projecting glutamatergic neuron","Glut. neuron"],["GABAergic neuron","GABA neuron"],["oligodendrocyte","Oligo."],["astrocyte","Astrocyte"],["microglial cell","Microglia"],["oligodendrocyte precursor cell","OPC"]],source_note_tissue:"human brain cells",column_groups:[{display:"Neuron",profile_column:"vad_neuron_expression_scrnaseq",labels:["l2/3 intratelencephalic projecting glutamatergic neuron","l2/3-6 intratelencephalic projecting glutamatergic neuron","l6 intratelencephalic projecting glutamatergic neuron","gabaergic neuron","vip gabaergic cortical interneuron","pvalb gabaergic cortical interneuron","sst gabaergic cortical interneuron","lamp5 gabaergic cortical interneuron"],card_note:"max across neuronal subtypes"},{display:"Oligodendrocyte",profile_column:"vad_oligodendrocyte_expression_scrnaseq",labels:["oligodendrocyte","oligodendrocyte precursor cell"],card_note:"max across oligo labels"},{display:"Astrocyte",profile_column:"vad_astrocyte_expression_scrnaseq",labels:["astrocyte"],card_note:"pct expressing"},{display:"Microglia",profile_column:"vad_microglia_expression_scrnaseq",labels:["microglial cell"],card_note:"pct expressing (neuroinflammation)"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}},SJO:{region_title:"Salivary gland",tissue_noun:"salivary gland",dotplot_cell_types:[["acinar cell of salivary gland","Acinar"],["duct epithelial cell","Ductal"],["IgA plasma cell","IgA plasma"],["CD4-positive, alpha-beta T cell","CD4 T"],["fibroblast","Fibroblast"],["myoepithelial cell","Myoepithelial"]],source_note_tissue:"human salivary gland cells",column_groups:[{display:"Acinar/ductal epithelium",profile_column:"sjo_acinar_ductal_epithelium_expression_scrnaseq",labels:["acinar cell of salivary gland","duct epithelial cell","myoepithelial cell"],card_note:"max across epithelial labels"},{display:"Plasma / B",profile_column:"sjo_plasma_b_expression_scrnaseq",labels:["iga plasma cell","igg plasma cell","b cell"],card_note:"max across plasma/B labels"},{display:"T cell",profile_column:"sjo_t_cell_expression_scrnaseq",labels:["cd4-positive, alpha-beta t cell","effector cd8-positive, alpha-beta t cell","cd8-positive, alpha-beta cytotoxic t cell"],card_note:"max across T-cell labels (infiltrate)"},{display:"Fibroblast",profile_column:"sjo_fibroblast_expression_scrnaseq",labels:["fibroblast"],card_note:"pct expressing"}],source:{label:"CELLxGENE Census",url:"https://cellxgene.cziscience.com/",assay_label:"CZI CELLxGENE scRNAseq",census:!0}}};function UE(t,a){return t.literature_claim_policy_version!==2||!t.literature_assessment_notice||!["reviewed","reviewed_partial"].includes(t[`literature_${a}_assessment_status`]||"")?null:{interpretation:t[`literature_${a}_extracted_interpretation`]||"",synthesis:t[`literature_${a}_synthesis`]||""}}function GE(t){return t.replace(/\s*\((?:PMID|PMC)\s*\d+(?:\s*[,;]\s*(?:(?:PMID|PMC)\s*)?\d+)*\)/g,"").replace(/\b(?:Abeta|Aβ)(?![a-z])/gi,"amyloid-beta").replace(/amyloid-beta-processing/g,"amyloid-beta processing").replace(/γ-secretase/gi,"gamma-secretase").replace(/\biPSC-derived\b/g,"stem-cell-derived").replace(/\bCSF\b/g,"cerebrospinal fluid").replace(/\bDLPFC\b/g,"dorsolateral prefrontal cortex").replace(/\s+/g," ").trim()}function HE(t,a="",s=!1){const o=t.split(new RegExp("(?<=[.!?])\\s+(?=[A-Z])")).filter(Boolean);if(!o.length)return a;const c=o[0],u=o[1],p=u&&(s||/^(?:But\b|However\b|Yet\b|In contrast\b|Effects vary\b|These (?:studies|results|mechanisms)\b|Their (?:abstracts|results)\b)/.test(u)),f=c+(p?` ${u}`:"");return f.length<=420?f:a}function $E(t){return t.literature_claim_policy_version===2&&t.literature_direction_assessment_status==="reviewed"&&!!(t.literature_direction_label||t.literature_direction_rationale)}function IE(t){return!!(t.direction_call||t.direction_label||t.direction_explanation||t.literature_direction_label||t.literature_direction_rationale)}const Ea=t=>typeof t=="number"&&Number.isFinite(t),VE=t=>`${t>0?"+":""}${t.toFixed(2)}`,yn=(t,a,s=`${a}s`)=>`${t.toLocaleString("en-US")} ${t===1?a:s}`,YE=t=>t<.001?t.toExponential(1):String(Number(t.toPrecision(2))),Iu=(t,a=180)=>{const s=t.replace(/\s+/g," ").trim();return s.length<=a?s:`${s.slice(0,a).replace(/\s+\S*$/,"")}…`},xx=t=>{const a=Iu(t);return a?a[0].toUpperCase()+a.slice(1)+(/[.!?…]$/.test(a)?"":"."):""},bx=(t,a)=>t.target_disease_profile_id?t.target_disease_profile_id===a.id:t.disease_id===a.disease_id;function ZE(t,a){const s=t.profiles.find(ie=>ie.disease_id===a);if(!s)return[["Genetics","No disease-matched evidence available"],["Therapeutic direction","Direction not established"],["Differential expression","No disease-matched results available"],["Single-cell expression","No disease-matched measurements available"],["Literature","Source assessment unavailable"]].map(([ie,yt])=>({label:ie,finding:yt,detail:"No profile is available for the selected disease."}));const o=t.diseases.find(ie=>ie.id===s.disease_id),c=GE,u=(ie,yt=!1)=>{const En=UE(s,ie);if(!En)return null;const Sn=c(En.interpretation);return{interpretation:Sn,excerpt:HE(c(En.synthesis),Sn,yt)}},p=t.expression.filter(ie=>bx(ie,s)),f=t.genetics.filter(ie=>bx(ie,s)),g=f.filter(Tr),m=f.filter(gp),x=new Set(m.map(ie=>ie.variant_id||ie.rsid||ie.id)).size,_=us(t,s.disease_id),w=No(t,s),v=["GI Cancer","PDAC","Gastric","NSCLC","RCC"].includes(s.source_indication_key)&&Ea(s.somatic_mutations)&&s.somatic_mutations>0,R=[_.length?`${yn(_.length,"disease-matched ClinVar/ClinGen report")}: ${[...new Set(_.map(({row:ie})=>mp(ie.mendelian_confidence_tier)))].join(", ")}.`:"",w?`${yn(w.tests.length,"gene-burden analysis","gene-burden analyses")}.`:"",v?`Open Targets somatic-mutation association score: ${Ct(s.somatic_mutations)} (0–1).`:""].filter(Boolean);!R.length&&Ea(s.ga_credible_sets_score)&&R.push(`GWAS (eligible Open Targets credible sets): ${Ct(s.ga_credible_sets_score)} (0–1).`);const T={label:"Genetics",finding:m.length?`${yn(x,"GWAS lead variant")} counted (${yn(m.length,"credible set")})`:g.length?"GWAS analyses shown are not counted as disease genetics":_.length?_.every(({row:ie})=>ZC(ie))?YC:"Disease-matched ClinVar/ClinGen evidence":w?"Gene-burden evidence available":v?"Somatic mutation association reported":"No disease-matched variant evidence available",detail:Iu(R.join(" ")),section:m.length||g.length||_.length||w||v||Ea(s.gwas_score)?"genetics":void 0},U=u("human_genetics");U?.interpretation&&(T.finding=U.interpretation,T.detail=U.excerpt!==U.interpretation?U.excerpt:"",T.section||(T.section="literature"));const C=s.direction_call?.trim(),z=/reassess|retract/i.test(s.direction_explanation||""),Y=$E(s)?c(s.literature_direction_label?.trim()||""):"",D=Y&&`Literature: ${Y}${/[.!?]$/.test(Y)?"":"."}`,F={label:"Therapeutic direction",finding:C==="Unresolved"||!C?"Whether to block or boost the target is unclear":C==="Context-specific"?"The best approach depends on the biological context":C==="Decrease / inhibit"?"Evidence favors reducing target activity":C==="Increase / restore"||C==="Increase / activate"?"Evidence favors restoring or increasing target activity":C,detail:z?xx(s.direction_explanation||""):C==="Context-specific"?"The evidence does not support one overall increase-or-decrease strategy.":xx(s.direction_explanation||"Available evidence does not establish a modulation direction."),section:D||s.literature_assessment_notice?"literature":void 0,sectionTitle:"Evidence and limitations in Literature"};D?F.detail=z?`${D} The formal direction call is pending reassessment.`:D:C==="Unresolved"&&!z&&(F.detail="The available evidence does not establish whether increasing or decreasing target activity would help.");const Z=[...s.direction_increase_supporting_family_ids||[],...s.direction_decrease_supporting_family_ids||[]];if(s.scientific_validity?.reviewer_claim_correction?.direction_summary_mode==="reviewed_mechanism"&&Y&&!z&&Z.length&&Z.every(ie=>ie==="literature_synthesis")&&["Increase / restore","Increase / activate","Decrease / inhibit"].includes(C||"")&&(F.finding=Y,F.detail=""),(C==="Increase / restore"||C==="Decrease / inhibit")&&Z.length&&Z.every(ie=>ie==="coding_burden")){F.finding=C==="Increase / restore"?"Genetic hypothesis favors restoring target function":"Genetic hypothesis favors reducing target activity";const ie="Genetic hypothesis from study-wide significant loss-of-function burden, not a validated intervention.",yt=s.literature_direction_assessment_status==="reviewed"&&s.literature_direction_label?` Literature: ${c(s.literature_direction_label)}`:"";F.detail=D?`${F.detail} ${ie}`:Iu(`${ie}${yt}`,260)}const B=t.expression_summary?.find(ie=>ie.target_disease_profile_id===s.id),O=p.filter(ie=>ie.result_kind==="bulk_differential_expression"||ie.result_kind==="expression_atlas"),j=B?.de_contrasts??0,k=B?.de_significant??0,H=B?.de_reported_contrast??null,ne=B?.fdr_threshold??.05,ge={label:"Differential expression",finding:!B||!j?"No quantified disease–control contrast available":k?B.de_direction==="mixed"?`RNA changes differ in direction across ${yn(k,"significant comparison")} (of ${j})`:`${B.de_direction==="higher"?"Higher":"Lower"} RNA levels in ${k===j?yn(j,"disease–control comparison"):`${k} of ${yn(j,"disease–control comparison")}`} (FDR ≤ ${ne})`:`No significant disease–control difference (${yn(j,"comparison")} tested)`,detail:H?(()=>{const ie=H.tissue||H.contrast?.match(/\bin\s+'([^']+)'/)?.[1],yt=ie?` in ${ie}`:"",En=Ea(H.adjusted_p_value)?` (FDR ${YE(H.adjusted_p_value)})`:"",Sn=Ea(H.adjusted_p_value)?H.significant?"":` Not statistically significant (FDR > ${ne}).`:" Multiple-testing correction is unavailable for this comparison.";return`${H.significant?"Largest significant difference":"Largest reported difference"}${yt}: Log2FC ${VE(H.log2_fold_change)}${En}.${Sn}`})():"No measured disease–control RNA comparison is available.",section:O.length?"rna-expression-atlas":void 0},de=_p[o?.code||""],je=de?.normal_only?s.single_cell_control_label:s.single_cell_disease_label,S=B?.sc_top_population??null,$=S?.cell_type||"reported cell type",W=/\bcells\b/.test($)?$:/\bcell\b/.test($)?$.replace(/\bcell\b/,"cells"):/(?:neuron|astrocyte|oligodendrocyte|pericyte|fibroblast)$/.test($)?`${$}s`:`${$} cells`,he=S?Ea(S.cell_count)?` (${yn(S.cell_count,"cell")})`:" (population size not recorded)":"",N=B?.min_cells_per_population??10,X=S?S.reportability==="below_minimum_population"?`No population in this cohort has at least ${N} cells; this fraction rests on ${yn(S.cell_count??0,"cell")}. `:S.reportability==="population_size_unrecorded"?"The measured population size is not recorded. ":"":"",ce=p.filter(ie=>ie.result_kind==="single_cell_differential_expression"||ie.result_kind==="single_cell_expression"&&ie.condition==null&&Ea(ie.log2_fold_change)),re=ce.filter(ie=>Ea(ie.adjusted_p_value)),ee=new Set(re.filter(ie=>ie.adjusted_p_value<=.05).map(ie=>ie.cell_type)),ve=new Set(re.map(ie=>ie.cell_type)),be=de?.normal_only?"Normal tissue only; no disease comparison.":de?.tumor_only?"Tumor samples only; no control comparison.":re.length?ee.size?`Disease–control changes pass multiple-testing correction in ${ee.size} of ${ve.size} cell types.`:`No disease–control change passes multiple-testing correction across ${ve.size} tested cell types.`:!ce.length&&s.single_cell_de_unavailability?.trim()||"Disease–control statistical significance is unavailable.",dt={label:"Single-cell expression",finding:S?`RNA detected in ${S.percent_expressing.toFixed(1)}% of ${W}${he}`:"No measured expression for this disease cohort",detail:`${S?`Highest measured fraction in ${je||"the reported cohort"}${de?.region_title?` (${c(de.region_title)})`:""}${S.reportability==="reportable"?` among populations of at least ${N} cells`:""}. ${X}`:""}${be}${re.length&&re.length<ce.length?" Some cell types lack adjusted p-values.":""}`,section:p.some(ie=>ie.result_kind==="single_cell_expression")?`${o?.profile_parameter||s.source_indication_key.toLowerCase()}-cellxgene`:void 0},Ae=Ab(s),$e=Ae.tiers.filter(ie=>ie.score!==null&&ie.score>0),Be=["in_vitro","in_vivo","patient_samples","human_genetics"].map(ie=>({tier:ie,source:u(ie,!0)})).filter(({source:ie})=>ie?.excerpt),bt=Be.find(({tier:ie})=>$e.some(yt=>yt.key===ie))||Be[0],Ma=bt?.tier==="in_vitro"?"Cell studies; these experiments do not establish benefit in patients.":bt?.tier==="in_vivo"?"Animal studies; these experiments do not establish benefit in patients.":bt?.tier==="patient_samples"?"Studies of patient samples; associations do not establish a treatment effect.":"Human genetic studies; disease association does not establish a treatment effect.",sn=Ae.partial?" Some papers could not be fully assessed.":"",fi={label:"Literature",finding:bt?.source?.excerpt||($e.length?"Biological summary unavailable":Ae.assessed?"Direct support was not identified in the assessed studies":"Source assessment unavailable"),detail:bt?Ma+sn:Ae.assessed?`See the literature review for individual findings and limitations.${sn}`:"Paper counts alone do not explain the target’s role in disease.",section:s.literature_intro||s.literature_source_summary?"literature":void 0};return[T,F,ge,dt,fi]}function Ny({data:t,diseaseId:a,profileHref:s,showContext:o=!0}){const c=At(),u=t.diseases.find(p=>p.id===a);return r.jsxs("div",{className:"executive-snapshot",children:[o&&r.jsxs("p",{className:"executive-snapshot-context",children:[r.jsx("strong",{children:t.target.gene_symbol}),u&&r.jsxs(r.Fragment,{children:[" in ",u.display_name]}),t.target.protein_name&&r.jsx("span",{children:t.target.protein_name})]}),r.jsx("dl",{className:"executive-snapshot-rows",children:ZE(t,a).map(p=>r.jsxs("div",{className:"executive-snapshot-row",children:[r.jsx("dt",{children:p.section?r.jsxs(tn,{to:s?`${s}#${p.section}`:{search:c.search,hash:`#${p.section}`},title:p.sectionTitle,children:[p.label,r.jsx("span",{"aria-hidden":"true",children:" →"})]}):p.label}),r.jsxs("dd",{children:[r.jsx("strong",{children:p.finding}),p.detail&&r.jsx("p",{children:p.detail})]})]},p.label))})]})}function KE({model:t,rows:a=t.rows,details:s,onClose:o}){A.useEffect(()=>{if(!s)return;const m=x=>{x.key==="Escape"&&o()};return document.addEventListener("keydown",m),()=>document.removeEventListener("keydown",m)},[s,o]);const c=s?.kind==="target"?t.rows.find(m=>m.geneId===s.key):void 0,u=t.view,p=u?.profileParam,f=c?`/targets/${encodeURIComponent(c.geneId)}.html${p?"?ind="+encodeURIComponent(p):""}`:"",g=s?.kind==="target"?`${s.key} in ${u?.filterIndication||t.viewKey}`:s?Uu(t,s.key,a).label:"Details";return r.jsxs(r.Fragment,{children:[r.jsx("div",{className:`axis-rubric-overlay${s?" open":""}`,id:"axisRubricOverlay",onClick:o}),r.jsxs("aside",{className:`axis-rubric-panel${s?" open":""}`,id:"axisRubricPanel",role:"dialog","aria-modal":"true","aria-labelledby":"axisRubricTitle","aria-hidden":!s,children:[r.jsxs("div",{className:"axis-rubric-header",children:[r.jsxs("div",{children:[r.jsx("div",{className:"axis-rubric-kicker",id:"axisRubricKicker",children:s?.kind==="target"?"Target summary":"2×2 axis methodology"}),r.jsx("h3",{id:"axisRubricTitle",children:g})]}),r.jsx("button",{type:"button",className:"axis-rubric-close",id:"axisRubricClose","aria-label":"Close details panel",onClick:o,children:"×"})]}),r.jsx("div",{className:"axis-rubric-body",id:"axisRubricBody",children:s?.kind==="axis"?r.jsx(BC,{model:t,axis:s.key}):c?r.jsx(OC,{gene:c.geneId,children:m=>{const x=LC(m.target.function_descriptions),_=m.profiles.find(w=>w.disease_id===c.profile.disease_id);return r.jsxs(r.Fragment,{children:[t.data.target_page_genes.includes(c.geneId)&&r.jsx("p",{className:"axis-rubric-lede",children:r.jsxs(tn,{to:f,children:["Open ",c.geneId," profile ↗"]})}),x&&r.jsx("p",{className:"target-summary-description",children:x}),r.jsx(jo,{title:"Executive Summary",children:r.jsx(Ny,{data:m,diseaseId:c.profile.disease_id,profileHref:f,showContext:!1})}),hy(_)?r.jsx(fy,{profile:_}):r.jsx(jo,{title:"How this target entered the cohort",children:r.jsx("p",{className:"target-summary-note",children:"No cohort-entry explanation is recorded for this target in the selected disease."})})]})}}):null},s?.key)]})]})}function QE(t,a){const s=new URLSearchParams(a),o=wo(t),c=ds(t.disease),u=s.get("ind");return o.find(p=>p.key===u||p.profileParam===u)?.key??c}function XE({data:t}){const a=Jb(),s=At(),o=Do(),c=QE(t,s.search);A.useEffect(()=>{const S=new URLSearchParams(s.search),$=S.get("view")==="pairs",W=/-pairs$/i.test(S.get("ind")||"");!$&&!W||($&&S.delete("view"),W&&S.delete("ind"),o({pathname:s.pathname,search:S.toString()?`?${S}`:"",hash:s.hash},{replace:!0}))},[s.pathname,s.search,s.hash,o]);const u=as.useValue(),p=Yb(`${s.pathname}${s.search}`);if(!p)throw new Error("Dashboard rendered outside a dashboard route");const f=`${t.disease.id}:${c}`,g=Mb(t),m=A.useCallback(S=>S?au(t,c,{...S,...l2(t,S.policy)?{}:{settings:{},multipliers:{}},policy:g}):void 0,[t,c,g]),x=A.useMemo(()=>Eo(),[p]),_=u[p]??u[f],w=m(_)??au(t,c,x);A.useEffect(()=>{!_||JSON.stringify(_)===JSON.stringify(w)||as.set(S=>{const $={...S,[p]:w};return delete $[f],$})},[_,w,p,f]);const v=A.useCallback(S=>{as.set($=>{const W=m($[p])??m($[f])??Eo(),he={...W,...typeof S=="function"?S(W):S};return{...$,[p]:{...au(t,c,he),multipliers:Jg(t,he.multipliers),policy:g}}})},[t,c,m,f,g,p]),R=A.useMemo(()=>hi(t),[t]),T=A.useMemo(()=>hC(t,c,w.settings,R?.columnWeight),[t,c,w.settings,R]),U=A.useMemo(()=>Jg(t,w.multipliers),[t,w.multipliers]),C=A.useMemo(()=>S2(t,c,T,U),[t,c,T,U]),z=A.useMemo(()=>Ig(C,w.filters),[C,w.filters]),Y=w.sort??Ou(),D=w.axes,F=A.useMemo(()=>N2(C,z.rows,Y),[C,z.rows,Y.column,Y.direction]),Z=A.useMemo(()=>Ig(C,{...w.filters,search:""}).rows,[C,w.filters]);C.view;const B=new URLSearchParams(s.search),O=["scatter","2x2"].includes(B.get("view")??B.get("page")??""),j=S=>{const $=new URLSearchParams(s.search);$.delete("page"),S?$.set("view","2x2"):$.delete("view"),o({pathname:s.pathname,search:$.toString()?`?${$}`:"",hash:s.hash})},k=A.useCallback(S=>v({details:{kind:"target",key:S}}),[v]),H=A.useCallback(()=>v({details:null}),[v]),ne=A.useCallback(()=>v({weightsOpen:!1}),[v]);A.useEffect(()=>{const S=$=>{$.key==="Escape"&&v({details:null,weightsOpen:!1})};return window.addEventListener("keydown",S),()=>window.removeEventListener("keydown",S)},[v]);const ge=S=>{const $=wo(t).find(he=>he.key===S);if(!$){const he=t.diseases.find(N=>(N.dashboard_view_keys??[N.code]).includes(S));he&&o(Fb(he));return}const W=new URLSearchParams(s.search);$.profileParam?W.set("ind",$.profileParam):W.delete("ind"),W.get("view")==="pairs"&&W.delete("view"),o({pathname:s.pathname,search:W.toString()?`?${W}`:"",hash:s.hash},{replace:!0})},de=(S,$)=>v(W=>({settings:{...W.settings,[S]:{...W.settings[S],...$}},...$.weight!==void 0||$.enabled!==void 0?{sort:W.sort?.column==="Score"?W.sort:{column:"Score",direction:"desc"}}:{},page:1})),je=S=>v($=>({settings:Object.fromEntries(Object.entries(T).map(([W,he])=>[W,{...$.settings[W],enabled:ea(t,W)?he.enabled:S}]))}));return r.jsxs("div",{className:`atlas-dashboard${O?" scatter-active":""}`,children:[r.jsx(V2,{data:t,viewKey:c,filters:w.filters,onFiltersChange:S=>v({filters:S,page:1}),onViewChange:ge,scatter:O,onScatterChange:j,onOpenWeights:()=>v({weightsOpen:!0}),weightsOpen:w.weightsOpen,total:z.total}),r.jsx("div",{style:O?{display:"none"}:void 0,children:r.jsx(cC,{tooltip:a.handlers,model:C,rows:F,columns:C.columns,sort:Y,onSort:S=>v($=>({sort:A2($.sort??Ou(),S),page:1})),page:w.page,onPageChange:S=>v({page:S}),total:F.length,onTarget:k})}),O&&r.jsx(AC,{tooltip:a.handlers,model:C,rows:F,frameRows:Z,x:D.x,y:D.y,onAxesChange:(S,$)=>v({axes:{x:S,y:$}}),onTarget:k,onAxis:S=>v({details:{kind:"axis",key:S}})}),r.jsx(mC,{data:t,viewKey:c,settings:T,pillarMultipliers:U,onSettingChange:de,onPillarChange:(S,$)=>v(W=>({multipliers:{...W.multipliers,[S]:$},sort:W.sort?.column==="Score"?W.sort:{column:"Score",direction:"desc"},page:1})),onReset:()=>v({settings:{},multipliers:{},sort:{column:"Score",direction:"desc"},page:1}),onEqualWeights:()=>v(S=>({multipliers:{},sort:{column:"Score",direction:"desc"},settings:{...S.settings,...Object.fromEntries([...R?.membership.keys()??[]].map($=>[$,{...S.settings[$],weight:1}]))},page:1})),onSelectAll:()=>je(!0),onDeselectAll:()=>je(!1),open:w.weightsOpen,onClose:ne,withheldColumns:uC(C)}),a.overlay,r.jsx(KE,{rows:F,model:C,details:w.details,onClose:H})]})}function qr({message:t}){return r.jsxs("main",{className:"atlas-page-state",children:[r.jsx("h1",{children:t}),r.jsx(tn,{to:"/dashboards/ad.html",children:"Back to the dashboard"})]})}function ky({error:t,retry:a,pending:s}){return t?r.jsxs("div",{className:"atlas-refresh-error",role:"alert",children:[r.jsxs("p",{children:["Showing previously loaded data. ",pp(t)]}),r.jsx("button",{type:"button",disabled:s,onClick:a,children:s?"Retrying…":"Retry"})]}):null}const WE=`@font-face { font-family: "DieGrotesk"; src: url("/fonts/DieGrotesk-Regular.otf") format("opentype"); font-weight: 400; font-style: normal; font-display: swap; }
@font-face { font-family: "Signifier"; src: url("/fonts/Signifier-Regular.otf") format("opentype"); font-weight: 400; font-style: normal; font-display: swap; }
@font-face { font-family: "Signifier"; src: url("/fonts/Signifier-RegularItalic.otf") format("opentype"); font-weight: 400; font-style: italic; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-300.woff2") format("woff2"); font-weight: 300; font-style: normal; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-400.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-500.woff2") format("woff2"); font-weight: 500; font-style: normal; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-600.woff2") format("woff2"); font-weight: 600; font-style: normal; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-700.woff2") format("woff2"); font-weight: 700; font-style: normal; font-display: swap; }










* { margin: 0; padding: 0; box-sizing: border-box; }

body {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  background: #F7F6F2;
  color: #2A2622;
  font-size: 13px;
}

.dashboard-header {
  padding: 20px 30px 12px;
  background: #F7F6F2;
  border-bottom: 1px solid #DCDAD1;
  position: sticky;
  top: 0;
  z-index: 200;
}

.dashboard-header h1 {
  font-size: 22px;
  font-weight: 600;
  color: #2A2622;
  margin-bottom: 4px;
  letter-spacing: -0.3px;
}

.dashboard-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 16px;
  margin-bottom: 4px;
}

.dashboard-title-row h1 { margin-bottom: 0; }
.dashboard-title-row .stats-bar { flex: 0 0 auto; margin-bottom: 0; }

.dashboard-header .subtitle {
  font-size: 13px;
  color: #6B6558;
  margin-bottom: 12px;
}

.dashboard-disclaimer {
  margin: 0 0 12px;
  color: #6B6558;
  font-size: 12px;
  line-height: 1.5;
}

.dashboard-disclaimer-line { display: block; }
.dashboard-disclaimer strong { color: #4A453C; font-weight: 600; }
.dashboard-disclaimer a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
.dashboard-disclaimer a:hover { color: #2A2622; }
.dashboard-disclaimer a:focus-visible { outline: 2px solid #A39A2E; outline-offset: 3px; }

.stats-bar {
  display: flex;
  gap: 18px;
  margin-bottom: 10px;
  font-size: 12px;
  color: #6B6558;
}

.stats-bar .stat {
  display: flex;
  align-items: center;
  gap: 4px;
}

.stats-bar .stat-val {
  font-weight: 600;
  color: #3B372F;
}

/* An ACTIVE developability floor means the headline count is a FILTERED cohort, not the whole
   view. It has to be unmistakable in the stats bar -- reading "282 targets" while a floor is
   hiding rows is a wrong claim about the cohort. */
.stats-bar .stat.filtered {
  color: #8a4b00;
}
.stats-bar .stat.filtered .stat-val {
  color: #8a4b00;
}
.stats-bar .stat-filtered-tag {
  display: inline-block;
  padding: 1px 5px;
  border-radius: 3px;
  background: #f6d9a8;
  color: #7a3d00;
  font-weight: 700;
  font-size: 10px;
  letter-spacing: 0.04em;
}

.controls {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.controls-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.search-box {
  padding: 6px 12px;
  border: 1px solid #CFCCC2;
  border-radius: 6px;
  font-size: 13px;
  width: 240px;
  background: #fff;
  outline: none;
}
.search-box:focus { border-color: #A39A2E; }

.filter-dropdowns {
  display: grid;
  grid-template-columns: repeat(3, 240px);
  gap: 10px;
  align-items: center;
  justify-content: flex-start;
}

.filter-group {
  display: grid;
  grid-template-columns: 72px minmax(0, 160px);
  column-gap: 8px;
  row-gap: 4px;
  align-items: center;
  justify-content: flex-start;
  width: 240px;
  min-width: 0;
}

.filter-group .filter-select {
  flex: 0 0 160px;
  min-width: 0;
  width: 160px;
  max-width: 160px;
}

.filter-label {
  font-size: 11px;
  color: #8B8477;
  font-weight: 500;
  white-space: nowrap;
  flex: 0 0 auto;
  text-align: right;
}

.filter-select {
  padding: 5px 24px 5px 8px;
  border: 1px solid #CFCCC2;
  border-radius: 6px;
  background: #fff;
  font-size: 12px;
  color: #3B372F;
  cursor: pointer;
  outline: none;
  appearance: none;
  -webkit-appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='%23888'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 8px center;
  min-width: 0;
  width: auto;
  transition: border-color 0.15s;
}
.filter-select:hover { border-color: #A39A2E; }
.filter-select:focus { border-color: #A39A2E; box-shadow: 0 0 0 2px rgba(197,185,70,0.15); }
.filter-select.active-filter { border-color: #A39A2E; background-color: #FAFBE6; font-weight: 500; }

/* Legacy slider styles are retained for archived builds; the current product filter is the
   categorical feasibility-gate select below. */
.dev-slider {
  -webkit-appearance: none;
  appearance: none;
  width: 92px;
  height: 4px;
  border-radius: 2px;
  background: #ddd9c8;
  outline: none;
  cursor: pointer;
}
.dev-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: #7d8a5c;
  border: 1px solid #6a7550;
  cursor: pointer;
}
.dev-slider::-moz-range-thumb {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: #7d8a5c;
  border: 1px solid #6a7550;
  cursor: pointer;
}
.dev-filter-readout {
  display: none;
  grid-column: 1 / -1;
  justify-self: end;
  font-size: 11px;
  color: #8B8477;
  white-space: nowrap;
  min-width: 0;
}
/* An ACTIVE floor must be impossible to miss: a filtered cohort read as the full cohort is a
   wrong answer, not a cosmetic issue. The whole group gets a tinted, outlined pill and the
   readout states the threshold, what is hidden, and what is kept. */
.dev-filter-readout.active {
  display: inline-flex;
  color: #5b6647;
  font-weight: 600;
  background: #eef1e2;
  border: 1px solid #b9c39a;
  border-radius: 10px;
  padding: 1px 7px;
}
#gateFilterGroup.active {
  background: #f7f8ec;
  border: 0;
  border-radius: 8px;
  padding: 0;
  margin-left: 0;
  outline: 1px solid #cdd6ae;
  outline-offset: 3px;
}
#gateFilterGroup.active .filter-label { color: #5b6647; font-weight: 600; }
/* Trivially clearable: one click back to "show everything". */
.dev-filter-clear {
  font-family: inherit;
  font-size: 10px;
  line-height: 1;
  color: #5b6647;
  background: #fff;
  border: 1px solid #b9c39a;
  border-radius: 9px;
  padding: 3px 7px;
  cursor: pointer;
  white-space: nowrap;
}
.dev-filter-clear:hover { background: #eef1e2; border-color: #8d9a6a; }
.dev-filter-clear[hidden] { display: none; }
/* "Nothing measured on the developability axis" — shown ON the row so a target kept by a
   floor cannot be misread as one that passed it. Never a number: a 0 would claim it was
   measured and bad. */
.dev-unknown-tag {
  display: inline-block;
  margin-left: 5px;
  font-size: 8.5px;
  font-weight: 700;
  letter-spacing: 0.03em;
  color: #7a6a3f;
  background: #f2ecd6;
  border: 1px solid #ddd2a8;
  border-radius: 3px;
  padding: 0 3px;
  vertical-align: middle;
  cursor: default;
}
tbody tr.dev-unknown .dev-unknown-tag { display: inline-block; }
/* When a floor is active the tag is doing load-bearing work (these rows were KEPT despite
   having no measurement), so make it read louder. */
body.dev-floor-on .dev-unknown-tag {
  color: #6a5320;
  background: #efe4bf;
  border-color: #cbb87a;
}
/* Composite axis cells get a hairline so the two axes read as a block, not as metrics */
tbody td.axis-cell { box-shadow: inset 0 0 0 1px rgba(0,0,0,0.04); position: relative; }
/* EVIDENCE COVERAGE, always visible on the axis cell -- a strip along the bottom edge whose
   width is the fraction of attainable weight actually measured for this target. Two cells with
   the same number are not the same claim: 0.72 on 90% coverage is a measured result, 0.72 on
   8% is one metric. That distinction used to live only in the hover tooltip, so a user
   scanning a ranked list could not see which scores were thin without hovering every row.
   Rendered as a bar, not a second number: the cell is 36px wide and already carries the score,
   and a length is comparable down a column at a glance in a way "72%/8%" is not. */
tbody td.axis-cell .cov-strip {
  position: absolute;
  left: 0;
  bottom: 0;
  height: 3px;
  min-width: 2px;         /* a real 2% coverage must still be visible, not round away to 0 */
  background: rgba(0, 0, 0, 0.34);
  pointer-events: none;   /* the cell keeps its own tooltip handlers */
}
/* On a dark (high-score) cell a black strip disappears; invert it there. */
tbody td.axis-cell.cov-on-dark .cov-strip { background: rgba(255, 255, 255, 0.72); }
/* THIN coverage is the case worth catching, so mark it rather than relying on a short bar
   being noticed: an amber strip on a nearly-empty track. Applied to the DISEASE axis only --
   see addCoverageStrip for why developability gets a strip but never the warning color. */
tbody td.axis-cell.cov-thin .cov-strip { background: #d98b18; }
tbody td.axis-cell.cov-thin { box-shadow: inset 0 0 0 1px rgba(217, 139, 24, 0.45); }
/* The unmeasured track, so a 10% bar reads as "10% of the way" and not as a stray mark. */
tbody td.axis-cell .cov-track {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: rgba(0, 0, 0, 0.07);
  pointer-events: none;
}
tbody td.axis-cell.cov-on-dark .cov-track { background: rgba(255, 255, 255, 0.18); }

.legend-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: 0;
  font-size: 11px;
  color: #8B8477;
  white-space: nowrap;
}

.legend-gradient {
  width: 120px;
  height: 14px;
  border-radius: 3px;
  background: linear-gradient(to right, #FFFFFF, #E4E58C, #A39A2E);
  border: 1px solid #CFCCC2;
}

.table-container {
  overflow: auto;
  /* Reserve viewport space for both the dashboard header and the separate pager
     below the table. Without the pager allowance its controls sit below the fold. */
  max-height: calc(100vh - 232px);
  position: relative;
}

table {
  border-collapse: separate;
  border-spacing: 1px;
  background: #E6E4DB;
}

thead th {
  position: sticky;
  top: 0;
  z-index: 100;
  background: #F7F6F2;
  padding: 0;
  vertical-align: bottom;
  min-width: 36px;
}

thead th .col-label-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 95px;
  width: 36px;
  position: relative;
}

thead th .col-label {
  display: block;
  font-size: 11.5px;
  font-weight: 500;
  color: #3B372F;
  cursor: default;
  writing-mode: vertical-lr;
  transform: rotate(195deg);
  white-space: nowrap;
  max-height: 90px;
  line-height: 36px;
  text-align: left;
}

thead th:first-child {
  position: sticky;
  left: 0;
  z-index: 150;
  min-width: 100px;
  width: 100px;
  vertical-align: middle;
  padding: 8px 10px;
}

thead th:first-child .col-label-wrap {
  width: auto;
  height: auto;
}

thead th:first-child .col-label {
  writing-mode: horizontal-tb;
  transform: none;
  font-size: 12px;
  font-weight: 600;
  color: #2A2622;
  max-height: none;
  line-height: normal;
}

/* ── Column group dividers ── */
thead th.group-start,
tbody td.group-start {
  border-left: 2px solid #9B9487 !important;
}

thead th .group-label {
  position: absolute;
  top: 1px;
  font-size: 7.5px;
  font-weight: 600;
  color: #9B9487;
  text-transform: uppercase;
  letter-spacing: 0.3px;
  white-space: nowrap;
  writing-mode: horizontal-tb;
  pointer-events: none;
  z-index: 10;
  transform: translateX(-50%);
}

/* Group headers in Column Weights panel */
.col-option-group-header {
  padding: 10px 20px 4px;
  font-size: 10px;
  font-weight: 700;
  color: #8B8477;
  text-transform: uppercase;
  letter-spacing: 0.8px;
  border-top: 1px solid #DCDAD1;
  margin-top: 4px;
}
.col-option-group-header:first-child {
  border-top: none;
  margin-top: 0;
}

tbody td {
  width: 36px;
  min-width: 36px;
  height: 22px;
  text-align: center;
  cursor: default;
  transition: outline 0.1s;
  border: none;
}
/* Therapeutic direction is a categorical annotation, not prose. Keep its visible label to one
   compact line so a long call cannot make only some target rows taller. The full source-backed
   call, confidence and rationale remain available in the cell tooltip. */
thead th[data-col="Therapeutic Direction"],
tbody td.therapeutic-direction-cell {
  width: 48px;
  min-width: 48px;
  max-width: 48px;
}
thead th[data-col="Therapeutic Direction"] .col-label-wrap { width: 48px; }
tbody td.therapeutic-direction-cell {
  height: 22px;
  line-height: 22px;
  padding: 0 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* Blank cells share one neutral gray; the tooltip explains their recorded state. */
tbody td.null-cell {
  background-color: #E8E8E8 !important;
  background-image: none;
  color: transparent;
}
tbody td:hover {
  outline: 2px solid #3B372F;
  outline-offset: -1px;
  z-index: 10;
  position: relative;
}

tbody td:first-child {
  position: sticky;
  left: 0;
  z-index: 50;
  background: #F7F6F2;
  min-width: 100px;
  width: 100px;
  text-align: left;
  padding: 2px 10px;
  font-size: 12px;
  font-weight: 500;
  color: #3B372F;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  border-right: 1px solid #D8D6CC;
}

tbody td:first-child:hover {
  background: #ECEAE0;
  outline: none;
}

tbody td:first-child a.gene-link {
  color: #0279EE;
  text-decoration: none;
  font-weight: 500;
}
tbody td:first-child a.gene-link:hover {
  text-decoration: underline;
  color: #004B95;
}
tbody td:first-child .gene-label {
  font-weight: 500;
  color: #59544A;
}

tbody tr.hidden { display: none; }
tbody tr.page-hidden { display: none; }
.kd-pager { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 14px; font-size: 12px; color: #59544A; border-top: 1px solid #E6E4DB; background: #F7F6F2; }
.kd-pager .pager-btns { display: flex; align-items: center; gap: 10px; }
.kd-pager .pager-btn { padding: 4px 12px; border: 1px solid #CBC8BE; background: #fff; border-radius: 4px; cursor: pointer; font-size: 12px; color: #3B372F; }
.kd-pager .pager-btn:disabled { opacity: 0.4; cursor: default; }
.kd-pager .pager-btn:not(:disabled):hover { background: #f0f0f0; }
.kd-pager .pager-pages { min-width: 90px; text-align: center; }

/* Sort icon */
.sort-icon {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 0px;
  line-height: 1;
  vertical-align: middle;
  margin-left: 3px;
  cursor: pointer;
}
.sort-icon .arrow {
  font-size: 8px;
  line-height: 8px;
  color: #CBC8BE;
  transition: color 0.15s;
}
.sort-icon.asc .arrow-up { color: #2A2622; }
.sort-icon.desc .arrow-down { color: #2A2622; }
thead th.sortable { cursor: pointer; }
thead th.sortable:hover .sort-icon .arrow { color: #9B9487; }
thead th.sortable:hover .sort-icon.asc .arrow-up,
thead th.sortable:hover .sort-icon.desc .arrow-down { color: #2A2622; }

/* Sort icon in rotated column headers */
thead th .col-label-wrap .sort-icon {
  position: absolute;
  bottom: 2px;
  left: 50%;
  transform: translateX(-50%);
}

/* Sort icon in the Target (first) column */
thead th:first-child .sort-icon {
  position: static;
  display: inline-flex;
}

/* Tooltip */
.tooltip {
  max-height: calc(100vh - 20px);
  overflow-y: auto;
  position: fixed;
  z-index: 1000;
  background: #fff;
  border: 1px solid #CBC8BE;
  border-radius: 8px;
  padding: 10px 14px;
  font-size: 12px;
  box-shadow: 0 4px 16px rgba(0,0,0,0.12);
  pointer-events: auto;
  max-width: 420px;
  line-height: 1.5;
  display: none;
}
.tooltip a { color: #4e6532; text-decoration: underline; text-underline-offset: 2px; }
.tooltip a:hover { color: #263419; }
.tooltip .tt-meaning { margin: 6px 0; color: #3B372F; }
.tooltip .tt-bullets { padding-left: 17px; margin: 7px 0; }
.tooltip .tt-bullets li { margin: 4px 0; }
.tooltip .tt-source { border-top: 1px solid #E6E4DB; margin-top: 8px; padding-top: 7px; color: #555; }
.tooltip .tt-method { margin-top: 7px; }
.tooltip .tt-method summary { cursor: pointer; color: #4e6532; }
.tooltip .tt-warning { margin-top: 5px; color: #7b6032; font-size: 11px; }

.tooltip .tt-title {
  font-weight: 600;
  font-size: 13px;
  margin-bottom: 6px;
  color: #2A2622;
  border-bottom: 1px solid #E6E4DB;
  padding-bottom: 4px;
}
/* One-line target-name hover: symbol · protein name. */
.tooltip .tt-title.tt-target { margin-bottom: 0; padding-bottom: 0; border-bottom: 0; }
.tooltip .tt-target .tt-protein { font-weight: 400; color: #5d584f; }

.tooltip .tt-row {
  display: flex;
  gap: 6px;
  margin-bottom: 2px;
}

.tooltip .tt-label {
  color: #8B8477;
  min-width: 100px;
  flex-shrink: 0;
}

.tooltip .tt-value {
  color: #3B372F;
  font-weight: 500;
  word-break: break-word;
}

.tooltip .tt-score {
  display: inline-block;
  margin-top: 6px;
  padding: 3px 8px;
  border-radius: 4px;
  font-weight: 600;
  font-size: 13px;
}


/* ── Column Weights Panel ── */
.col-options-btn,
.scatter-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 12px;
  border: 1px solid #CFCCC2;
  border-radius: 6px;
  background: #fff;
  font-size: 12px;
  color: #59544A;
  cursor: pointer;
  transition: all 0.15s;
  white-space: nowrap;
}
#colOptionsBtn,
#scatterBtn {
  width: 100%;
  min-width: 0;
  justify-content: center;
}
.col-options-btn:hover,
.scatter-btn:hover {
  border-color: #A39A2E;
  color: #3B372F;
}
.col-options-btn.active,
.scatter-btn.active {
  border-color: #A39A2E;
  background: #FAFBE6;
  color: #3B372F;
  font-weight: 500;
}
.col-options-btn svg,
.scatter-btn svg {
  width: 14px;
  height: 14px;
}
.col-options-btn svg {
  fill: currentColor;
}
.scatter-btn svg {
  stroke: currentColor;
  fill: none;
  stroke-width: 1.8;
}
.scatter-btn .toggle-icon-dash { display: none; }
.scatter-btn.active .toggle-icon-plot { display: none; }
.scatter-btn.active .toggle-icon-dash { display: inline-block; }

.col-options-overlay {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background: rgba(0,0,0,0.2);
  z-index: 500;
  opacity: 0;
  visibility: hidden;
  transition: opacity 0.25s, visibility 0.25s;
}
.col-options-overlay.open {
  opacity: 1;
  visibility: visible;
}

.col-options-panel {
  position: fixed;
  top: 0;
  right: 0;
  width: 380px;
  height: 100%;
  background: #F7F6F2;
  box-shadow: -4px 0 20px rgba(0,0,0,0.12);
  z-index: 510;
  transform: translateX(100%);
  transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.col-options-panel.open {
  transform: translateX(0);
}

.col-options-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid #DCDAD1;
  flex-shrink: 0;
}
.col-options-header h3 {
  font-size: 15px;
  font-weight: 600;
  color: #2A2622;
  margin: 0;
}
.col-options-close {
  width: 28px;
  height: 28px;
  border: none;
  background: transparent;
  font-size: 18px;
  cursor: pointer;
  color: #8B8477;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.col-options-close:hover {
  background: #e8e5d8;
  color: #3B372F;
}

.col-options-actions {
  display: flex;
  gap: 8px;
  padding: 12px 20px;
  border-bottom: 1px solid #DCDAD1;
  flex-shrink: 0;
}
.col-options-actions button {
  padding: 5px 12px;
  border: 1px solid #CFCCC2;
  border-radius: 5px;
  background: #fff;
  font-size: 11px;
  color: #59544A;
  cursor: pointer;
  transition: all 0.15s;
}
.col-options-actions button:hover {
  border-color: #A39A2E;
  color: #3B372F;
}
.col-options-actions button.primary {
  background: #A39A2E;
  border-color: #A39A2E;
  color: #fff;
  font-weight: 500;
}
.col-options-actions button.primary:hover {
  background: #857D25;
}

.col-options-hint {
  padding: 8px 20px;
  font-size: 11px;
  color: #9B9487;
  border-bottom: 1px solid #ECEAE0;
  flex-shrink: 0;
}

.col-options-list {
  flex: 1;
  overflow-y: auto;
  padding: 8px 0;
}
.weight-normalization {
  margin: 4px 16px 12px;
  padding: 12px;
  border: 1px solid #DCDAD1;
  border-radius: 6px;
  background: #F7F6F2;
  color: #59544A;
  font-size: 12px;
  line-height: 1.5;
}
.weight-normalization p { margin: 0 0 8px; }
.weight-normalization p:last-child { margin-bottom: 0; }
.weight-normalization .normalization-symbols { margin: 0 0 8px; padding-left: 20px; list-style: disc; }
.weight-normalization .normalization-symbols li { margin: 2px 0; }
.weight-normalization summary { cursor: pointer; font-weight: 600; }
.weight-normalization details[open] summary { margin-bottom: 8px; }
.normalization-equation {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px;
  margin: 12px 0 8px;
  color: #2A2622;
}
.normalization-fraction { display: inline-flex; flex-direction: column; text-align: center; }
.normalization-fraction > span { padding: 2px 4px; }
.normalization-fraction > span:first-child { border-bottom: 1px solid currentColor; }
.weight-normalization .normalization-limit { font-size: 11px; text-align: center; }

.col-option-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 20px;
  border-bottom: 1px solid #ECEAE0;
  transition: background 0.1s;
}
.col-option-row:hover {
  background: #EFEEE7;
}
.col-option-row.disabled {
  opacity: 0.45;
}

/* Toggle switch */
.toggle-switch {
  position: relative;
  width: 34px;
  height: 18px;
  flex-shrink: 0;
}
.toggle-switch input {
  opacity: 0;
  width: 0;
  height: 0;
}
.toggle-slider {
  position: absolute;
  cursor: pointer;
  top: 0; left: 0; right: 0; bottom: 0;
  background: #CBC8BE;
  border-radius: 18px;
  transition: background 0.2s;
}
.toggle-slider:before {
  content: "";
  position: absolute;
  height: 14px;
  width: 14px;
  left: 2px;
  bottom: 2px;
  background: white;
  border-radius: 50%;
  transition: transform 0.2s;
}
.toggle-switch input:checked + .toggle-slider {
  background: #A39A2E;
}
.toggle-switch input:checked + .toggle-slider:before {
  transform: translateX(16px);
}

.col-option-name {
  flex: 1;
  font-size: 12px;
  font-weight: 500;
  color: #3B372F;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.col-option-weight {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.col-option-weight input[type=range] {
  width: 80px;
  height: 4px;
  -webkit-appearance: none;
  appearance: none;
  background: #D8D6CC;
  border-radius: 2px;
  outline: none;
}
.col-option-weight input[type=range]::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #A39A2E;
  cursor: pointer;
  border: 2px solid #fff;
  box-shadow: 0 1px 3px rgba(0,0,0,0.2);
}
.col-option-weight input[type=range]::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #A39A2E;
  cursor: pointer;
  border: 2px solid #fff;
  box-shadow: 0 1px 3px rgba(0,0,0,0.2);
}
.weight-val {
  font-size: 11px;
  font-weight: 600;
  color: #6B6558;
  width: 28px;
  text-align: right;
}

/* ── Pillar weights (D6): pillar rows with ×multiplier and per-column weights ── */
.pillar-block { border-bottom: 1px solid #efeee6; }
.pillar-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 20px 4px;
}
.pillar-name {
  flex: 1 1 auto;
  font-size: 12px;
  font-weight: 600;
  color: #3B372F;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pillar-slider {
  -webkit-appearance: none;
  appearance: none;
  flex: 0 0 72px;
  height: 4px;
  border-radius: 2px;
  background: #ddd9c8;
  outline: none;
  cursor: pointer;
}
.pillar-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 13px; height: 13px; border-radius: 50%;
  background: #8a9a5b; border: 1px solid #74814c; cursor: pointer;
}
.pillar-slider::-moz-range-thumb {
  width: 13px; height: 13px; border-radius: 50%;
  background: #8a9a5b; border: 1px solid #74814c; cursor: pointer;
}
.pillar-mult { font-size: 11px; font-weight: 600; color: #6B6558; width: 40px; text-align: right; }
.pillar-total { font-size: 11px; color: #9B9487; width: 34px; text-align: right; }
.pillar-share { font-size: 11px; font-weight: 600; color: #3B372F; width: 36px; text-align: right; flex-shrink: 0; }
/* Pillar names wrap instead of truncating ("Germline genetics" beside the share column). */
.pillar-row .pillar-name { flex: 0 0 96px; white-space: normal; overflow: visible; text-overflow: clip; line-height: 1.25; min-width: 0; }
.pillar-row .pillar-slider { flex: 1 1 60px; min-width: 60px; }
.pillar-row .pillar-mult,
.pillar-row .pillar-total { flex-shrink: 0; }
.pillar-slider:disabled { opacity: 0.45; cursor: default; }
.pillar-block.withheld .pillar-name,
.pillar-block.withheld .pillar-share { color: #9B9487; }
.weight-val.withheld {
  width: auto;
  font-weight: 600;
  color: #7A5B1F;
  white-space: nowrap;
}
.col-option-withheld {
  margin-top: 2px;
  font-size: 10px;
  line-height: 1.35;
  color: #7A5B1F;
  white-space: normal;
}
.pillar-cols > summary {
  cursor: pointer;
  padding: 2px 20px 8px 20px;
  font-size: 10.5px;
  color: #9B9487;
  list-style: none;
}
.pillar-cols > summary::-webkit-details-marker { display: none; }
.pillar-cols > summary::before { content: '\\25B8  '; }
.pillar-cols[open] > summary::before { content: '\\25BE  '; }
.pillar-cols > summary:hover { color: #6B6558; }
.pillar-cols .col-option-row { padding-left: 30px; }

.col-option-name {
  display: flex;
  flex-direction: column;
}
.col-option-label,
.col-option-detail {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.col-option-detail {
  font-size: 10px;
  font-weight: 400;
  color: #8B8477;
}
.pillar-sole .col-option-row { padding-left: 30px; align-items: flex-start; }
.col-option-row.sole-column .col-option-name { white-space: normal; }
.col-option-help {
  margin-top: 2px;
  font-size: 10px;
  line-height: 1.35;
  color: #8B8477;
  white-space: normal;
  display: -webkit-box;
  -webkit-line-clamp: 6;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.weight-val.sole {
  width: auto;
  font-weight: 400;
  color: #9B9487;
  white-space: nowrap;
}
.pillar-block.inactive .pillar-name,
.pillar-block.inactive .pillar-total { color: #9B9487; }
.pillar-note {
  padding: 0 20px 4px;
  font-size: 10.5px;
  color: #7A5B1F;
}
.col-options-actions button:disabled {
  opacity: 0.45;
  cursor: default;
}

/* Table column visibility: collapsed disclosure, separate from the weights */
.column-visibility {
  margin-top: 6px;
  border-top: 1px solid #DCDAD1;
}
.column-visibility > summary {
  padding: 12px 20px;
  font-size: 12px;
  font-weight: 600;
  color: #3B372F;
  cursor: pointer;
  list-style: none;
}
.column-visibility > summary::-webkit-details-marker { display: none; }
.column-visibility > summary::before { content: '\\25B8  '; color: #8B8477; }
.column-visibility[open] > summary::before { content: '\\25BE  '; }
.column-visibility-count {
  font-weight: 400;
  color: #8B8477;
}
.column-visibility-hint {
  margin: 0;
  padding: 0 20px 8px;
  font-size: 11px;
  color: #6B6558;
}
.column-visibility-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 20px;
  font-size: 12px;
  color: #3B372F;
  cursor: pointer;
}
.column-visibility-row:hover { background: #EFEEE7; }
.column-visibility-row input { margin: 0; accent-color: #A39A2E; flex-shrink: 0; }
.column-visibility-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.scored-tag {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 9999px;
  background: #F1F2C6;
  color: #4F4A12;
  font-size: 10px;
  font-weight: 600;
}

/* ── 2x2 view (any two active-view columns; Score × Competitive Whitespace by default) ── */
.scatter-container {
  display: none;
  padding: 0 30px 12px;
  background: #F7F6F2;
}
.scatter-container.active { display: block; }
/* Keep controls outside the plot's scroll area, including in embedded views. */
.atlas-dashboard.scatter-active {
  display: flex;
  flex-direction: column;
  height: 100dvh;
}
.atlas-dashboard.scatter-active > .dashboard-header { flex: 0 0 auto; }
.atlas-dashboard.scatter-active .scatter-container {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}
.atlas-dashboard.scatter-active .scatter-container::before,
.atlas-dashboard.scatter-active .scatter-head { flex: 0 0 auto; }
.atlas-dashboard.scatter-active .scatter-plot {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
}
.scatter-plot:focus-visible { outline: 2px solid #A39A2E; outline-offset: -2px; }
.scatter-container::before {
  content: "";
  display: block;
  border-top: 1px solid #d8d4c6;
  margin: 3px 0 8px;
}
.scatter-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas: "title" "pickers" "key";
  align-items: center;
  column-gap: 20px;
  row-gap: 4px;
  padding: 8px 14px 9px;
  margin-bottom: 6px;
  background: #eeecdf;
  border-radius: 8px;
}
.scatter-axis-pickers {
  grid-area: pickers;
  display: flex; align-items: center; justify-self: start; justify-content: flex-start;
  width: min(calc(100% + 14px), calc(893px - 14px));
  gap: 18px; flex-wrap: wrap;
}
.scatter-axis-picker {
  display: inline-flex; align-items: center; gap: 7px; color: #777; font-size: 11.5px;
}
.scatter-axis-picker select {
  height: 30px; min-width: 200px; max-width: 330px; padding: 0 28px 0 10px;
  border: 1px solid #d8d4c6; border-radius: 6px; background: #fff; color: #3B372F;
  font: inherit; font-size: 12px; cursor: pointer;
}
.scatter-title {
  grid-area: title; min-width: 0; min-height: 24px; overflow: hidden;
  white-space: nowrap; text-overflow: ellipsis;
  font-family: Georgia, serif; font-size: 17px; font-weight: 400; color: #2A2622;
}
.scatter-vs { color: #9B9487; font-weight: 400; }
.scatter-color-key {
  grid-area: key;
  display: flex; align-items: center; gap: 14px; flex-wrap: wrap;
  margin-top: 7px; color: #6B6558; font-size: 11px;
}
.scatter-color-key-label { color: #8a877a; font-weight: 600; }
.scatter-color-key-item { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
.scatter-color-key-dot {
  width: 9px; height: 9px; display: inline-block; flex: 0 0 auto;
  border: 1px solid rgba(42,38,34,0.35); border-radius: 50%;
}
.scatter-axis-open {
  border: 0; padding: 0; margin: 0; background: transparent; color: inherit;
  font: inherit; font-weight: inherit; cursor: pointer; text-decoration: underline;
  text-decoration-style: dotted; text-underline-offset: 3px;
}
.scatter-axis-open:hover { color: #56643b; text-decoration-style: solid; }
.scatter-swap {
  height: 30px; padding: 0 11px; border: 1px solid #d8d4c6; border-radius: 6px;
  background: #fff; color: #59544A; font: inherit; font-size: 11.5px; font-weight: 600;
  cursor: pointer; white-space: nowrap;
}
.scatter-swap:hover { border-color: #A39A2E; color: #3B372F; }
.scatter-mode {
  display: inline-block; margin-left: 6px; padding: 1px 6px; border-radius: 8px;
  background: #f1eedf; color: #716b52; font-size: 9px; font-weight: 600;
  text-transform: uppercase; letter-spacing: .35px; vertical-align: 1px;
}
.scatter-plot { width: 100%; min-height: 547px; }
.scatter-plot svg { display: block; max-width: 100%; height: auto; }
.scatter-plot .sc-axis { stroke: #c9c5b4; stroke-width: 1; }
.scatter-plot .sc-grid { stroke: #e8e5d8; stroke-width: 1; }
.scatter-plot .sc-median { stroke: #b0ac9a; stroke-width: 1; stroke-dasharray: 4 3; }
.scatter-plot .sc-threshold { stroke: #8f8a75; stroke-width: 1; stroke-dasharray: 5 3; }
.scatter-plot .sc-band { fill: #fff; fill-opacity: .36; }
.scatter-plot .sc-band.alt { fill: #eeecdf; fill-opacity: .46; }
.scatter-plot .sc-tick { font-size: 10px; fill: #9B9487; }
.scatter-plot .sc-readiness-help { cursor: pointer; }
.scatter-plot .sc-tick.sc-readiness-help { text-decoration: underline dotted; text-underline-offset: 3px; }
.scatter-readiness-tooltip {
  display: none; position: fixed; z-index: 610; max-width: 340px;
  padding: 8px 10px; border: 1px solid #c9c5b4; border-radius: 5px;
  background: #fff; color: #3B372F; box-shadow: 0 3px 12px rgba(0,0,0,.14);
  font-size: 11.5px; line-height: 1.4; pointer-events: none;
}
.scatter-readiness-tooltip.visible { display: block; }
.scatter-plot .sc-axis-label { font-size: 11.5px; fill: #6B6558; font-weight: 600; }
.scatter-plot .sc-axis-open {
  cursor: pointer; text-decoration: underline dotted; text-decoration-color: #c2bda9;
  text-underline-offset: 3px;
}
.scatter-plot .sc-axis-open:hover { fill: #4e5c36; }
.scatter-plot .sc-quad { font-size: 10.5px; fill: #a8a494; font-weight: 600; text-transform: uppercase; letter-spacing: 0.4px; }
.scatter-plot .sc-pt { cursor: pointer; }
/* Point labels. paint-order:stroke draws a white halo UNDER the glyph, so a label stays legible
   where it crosses a grid line without needing a background rectangle. */
.scatter-plot .sc-label {
  font-size: 9.5px; font-weight: 600; fill: #6a6552; pointer-events: auto; cursor: pointer;
  paint-order: stroke; stroke: #F7F6F2; stroke-width: 2.6px; stroke-linejoin: round;
}
.scatter-plot .sc-label-top { fill: #414a26; }
.scatter-plot .sc-leader { stroke: #b5b0a0; stroke-width: 0.7; pointer-events: none; }
.scatter-plot .sc-gate-pt, .scatter-plot .sc-gate-label { cursor: pointer; }
.scatter-plot .sc-gate-pt:hover circle,
.scatter-plot .sc-gate-pt:focus circle { stroke: #2A2622; stroke-width: 1.5; }
@media (max-width: 820px) {
  .scatter-head {
    grid-template-columns: 1fr;
    grid-template-areas: "title" "pickers" "key";
  }
  .scatter-axis-pickers { justify-self: start; }
  .scatter-axis-picker { width: 100%; }
  .scatter-axis-picker select { flex: 1; min-width: 0; max-width: none; }
}
body.scatter-active .legend-bar,
body.scatter-active #heatmapPager { display: none !important; }

/* Axis methodology drawer. The structure mirrors the portfolio rubric: definition, method,
   a deterministic ladder, then individually named criteria with their evidence inputs. */
.axis-rubric-overlay {
  position: fixed; inset: 0; background: rgba(0,0,0,.2); z-index: 520;
  opacity: 0; visibility: hidden; transition: opacity .2s, visibility .2s;
}
.axis-rubric-overlay.open { opacity: 1; visibility: visible; }
.axis-rubric-panel {
  position: fixed; top: 0; right: 0; width: min(540px, 94vw); height: 100%;
  background: #F7F6F2; box-shadow: -4px 0 20px rgba(0,0,0,.14); z-index: 530;
  transform: translateX(100%); transition: transform .25s cubic-bezier(.4,0,.2,1);
  display: flex; flex-direction: column;
}
.axis-rubric-panel.open { transform: translateX(0); }
.axis-rubric-header {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 14px;
  padding: 17px 20px 14px; border-bottom: 1px solid #DCDAD1;
}
.axis-rubric-header h3 { margin: 0; font-size: 17px; color: #24231f; }
.axis-rubric-kicker { font-size: 10px; color: #8a847c; text-transform: uppercase; letter-spacing: .6px; }
.axis-rubric-close {
  flex: none; width: 28px; height: 28px; border: 0; border-radius: 4px;
  background: transparent; color: #777; font-size: 20px; cursor: pointer;
}
.axis-rubric-close:hover { background: #e8e5d8; color: #222; }
.axis-rubric-body {
  overflow-y: auto; padding: 18px 22px 32px; color: #403d37;
  font-size: 12px; line-height: 1.55;
}
.axis-rubric-lede { margin: 0 0 15px; color: #5f5a53; font-size: 12.5px; line-height: 1.55; }
.axis-rubric-method {
  margin: 12px 0 18px; padding: 12px 13px; background: #fbf9fc;
  border: 1px solid #ece1ef; border-radius: 7px; font-size: 12px; line-height: 1.55;
}
.axis-rubric-method-title, .axis-rubric-guide-title {
  margin: 0 0 6px; color: #292721; font-size: 10.5px; font-weight: 750;
  letter-spacing: .04em; text-transform: uppercase;
}
.axis-rubric-method p, .axis-rubric-guide p { margin: 0; }
.axis-rubric-method b, .axis-rubric-section-title { color: #292721; }
.axis-rubric-section-title { margin: 20px 0 9px; font-size: 12.5px; font-weight: 700; }
.axis-rubric-ladder { display: flex; flex-direction: column; gap: 7px; }
.axis-rubric-rung { display: flex; gap: 10px; align-items: flex-start; font-size: 11.5px; line-height: 1.5; }
.axis-rubric-rung strong {
  flex: none; min-width: 78px; text-align: center; border-radius: 5px; padding: 2px 6px;
  background: #eeeade; color: #4a463d; font-size: 10.5px;
}
.axis-rubric-rung.is-current {
  padding: 5px 6px; margin: 1px -6px; border-radius: 6px; background: #f0f3e7;
}
.axis-rubric-rung.is-current strong { background: #667348; color: #fff; }
.axis-rubric-card {
  background: #fff; border: 1px solid #ece7e0; border-radius: 10px;
  padding: 14px 15px; margin: 10px 0; font-size: 12px; line-height: 1.55;
}
.axis-rubric-card h4 {
  margin: 0 0 9px; font-family: inherit; font-size: 13px; line-height: 1.4;
  color: #33312f;
}
.axis-rubric-card p { margin: 0 0 10px; font-size: 12px; line-height: 1.55; }
.axis-rubric-card p:last-child { margin-bottom: 0; }
.axis-rubric-card > .axis-rubric-chip + p { margin-top: 10px; }
.axis-rubric-card ul { margin: 6px 0 12px; padding-left: 20px; }
.axis-rubric-card li { margin: 0 0 7px; padding-left: 2px; font-size: 12px; line-height: 1.5; }
.axis-rubric-card li:last-child { margin-bottom: 0; }
.axis-rubric-card li::marker { color: #667348; }
.axis-rubric-definition > p { margin-bottom: 11px; }
.axis-rubric-definition-alert {
  padding: 9px 10px; border-left: 3px solid #7c873e; border-radius: 0 5px 5px 0;
  background: #f5f5e8; color: #34332d;
}
.axis-rubric-definition-alert strong { color: #292721; }
.axis-rubric-definition-block {
  margin: 13px 0 0; padding-top: 11px; border-top: 1px solid #eee9df;
}
.axis-rubric-definition-label {
  margin: 0 0 7px; color: #292721; font-size: 10.5px; font-weight: 750;
  letter-spacing: .04em; text-transform: uppercase;
}
.axis-rubric-definition-block p { margin: 0; }
.axis-rubric-definition-list { margin: 0 !important; padding-left: 21px !important; }
.axis-rubric-definition-list li { margin-bottom: 6px; }
.axis-rubric-definition-list li:last-child { margin-bottom: 0; }
.axis-rubric-definition-meta { color: #676158; }
.axis-rubric-content-block { margin-top: 12px; padding-top: 11px; border-top: 1px solid #eee9df; }
.axis-rubric-content-label {
  margin: 0 0 7px; color: #292721; font-size: 11px; font-weight: 700;
  letter-spacing: .03em; text-transform: uppercase;
}
.axis-rubric-content-block p, .axis-rubric-content-block ul { margin-bottom: 0; }
.axis-rubric-value { font-size: 20px; font-weight: 650; color: #3d4929; margin: 2px 0 6px; }
.axis-rubric-formula {
  margin: 7px 0; padding: 7px 8px; background: #f7f5ed; border-left: 3px solid #b8b29b;
  font-size: 11px; line-height: 1.45;
}
.axis-rubric-details { margin-top: 8px; font-size: 11px; }
.axis-rubric-details summary { cursor: pointer; color: #59683e; font-weight: 600; }
.axis-rubric-section {
  margin: 10px 0; border: 1px solid #e7e1d7; border-radius: 8px; background: #fff;
}
.axis-rubric-section > summary {
  position: relative; padding: 10px 34px 10px 11px; cursor: pointer; list-style: none;
  color: #292721; font-size: 12px; font-weight: 700;
}
.axis-rubric-section > summary::-webkit-details-marker { display: none; }
.axis-rubric-section > summary::after {
  content: '+'; position: absolute; right: 12px; top: 50%; transform: translateY(-50%);
  color: #59683e; font-size: 16px; font-weight: 500;
}
.axis-rubric-section[open] > summary::after { content: '−'; }
.axis-rubric-section-content { padding: 2px 13px 14px; border-top: 1px solid #eee9df; }
.axis-rubric-section-content > .axis-rubric-section-title:first-child { margin-top: 10px; }
.axis-rubric-table-wrap { overflow-x: auto; margin-top: 6px; }
.axis-rubric-table { width: 100%; border-collapse: collapse; font-size: 10px; }
.axis-rubric-table th, .axis-rubric-table td {
  padding: 4px 5px; border-bottom: 1px solid #eee9df; text-align: right; vertical-align: top;
}
.axis-rubric-table th:first-child, .axis-rubric-table td:first-child { text-align: left; }
.axis-rubric-table th { color: #817b70; font-weight: 600; }
.axis-rubric-chip {
  display: inline-block; margin: 2px 3px 0 0; padding: 1px 7px; border-radius: 12px;
  background: #f3ecf8; border: 1px solid #e6d8ee; color: #665b6c; font-size: 10.5px;
}
.axis-rubric-note { margin-top: 14px; color: #766f63; font-size: 11.5px; line-height: 1.5; }
.axis-rubric-guide {
  margin-top: 15px; padding-top: 13px; border-top: 1px solid #e6e0d7;
  color: #766f63; font-size: 11.5px; line-height: 1.5;
}
.axis-rubric-body a { color: #4e6532; }
.target-summary-section { margin: 0 0 18px; }
.target-summary-section > h4 {
  margin: 0 0 7px; color: #292721; font-family: inherit; font-size: 12.5px;
  line-height: 1.35;
}
.target-summary-card {
  background: #fff; border: 1px solid #e7e1d7; border-radius: 9px;
  padding: 12px 13px;
}
.target-summary-description { margin: 0 0 10px; color: #555047; line-height: 1.55; }
.target-summary-rows { display: grid; gap: 0; }
.target-summary-row {
  display: grid; grid-template-columns: minmax(108px, .72fr) minmax(0, 1fr); gap: 12px;
  padding: 6px 0; border-top: 1px solid #f0ece4; align-items: start;
}
.target-summary-row:first-child { border-top: 0; padding-top: 0; }
.target-summary-row:last-child { padding-bottom: 0; }
.target-summary-label { color: #817b70; font-size: 10.5px; font-weight: 650; }
.target-summary-value { color: #37342f; font-size: 11.5px; text-align: right; overflow-wrap: anywhere; }
.target-summary-groups { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.target-summary-group {
  min-width: 0; padding: 10px 11px; border: 1px solid #eee9df; border-radius: 7px;
  background: #fcfbf7;
}
.target-summary-group h5 {
  margin: 0 0 7px; color: #696358; font-size: 10px; letter-spacing: .04em;
  text-transform: uppercase;
}
.target-summary-metric { display: flex; justify-content: space-between; gap: 8px; margin-top: 5px; }
.target-summary-metric:first-of-type { margin-top: 0; }
.target-summary-metric-name { color: #5d584f; min-width: 0; overflow-wrap: anywhere; }
.target-summary-metric-value { color: #303529; font-weight: 650; white-space: nowrap; }
.target-summary-subtitle {
  margin: 11px 0 5px; color: #696358; font-size: 10px; font-weight: 700;
  letter-spacing: .04em; text-transform: uppercase;
}
.target-summary-list { margin: 0; padding-left: 17px; }
.target-summary-list li { margin: 0 0 7px; line-height: 1.5; }
.target-summary-list li:last-child { margin-bottom: 0; }
.target-summary-list li::marker { color: #7c873e; }
.target-summary-note { margin: 0; color: #766f63; font-size: 11px; line-height: 1.5; }
/* Drawer "Columns in this view": each cell's value, its basis or why it is blank. */
.view-columns-lede { margin-top: 10px; }
.view-columns-group .axis-rubric-section-title { margin: 14px 0 4px; }
.view-column { padding: 5px 0; border-top: 1px solid #f0ece4; }
.view-columns-group .axis-rubric-section-title + .view-column { border-top: 0; }
.view-column-head { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
.view-column-label { color: #5d584f; font-size: 11px; font-weight: 650; min-width: 0; overflow-wrap: anywhere; }
.view-column-value { color: #303529; font-size: 11.5px; font-weight: 650; text-align: right; }
.view-column.is-blank .view-column-value { color: #766f63; font-weight: 600; }
.view-column-informative { color: #7a6a3f; font-weight: 500; }
.view-column-note { margin: 3px 0 0; color: #766f63; font-size: 10.5px; line-height: 1.45; }
.view-column-note b { color: #5d584f; }
.view-column-effect { color: #8a4b00; }
@media (max-width: 560px) {
  .target-summary-groups { grid-template-columns: 1fr; }
  .target-summary-row { grid-template-columns: minmax(95px, .65fr) minmax(0, 1fr); }
}





/* ── Phylo design-system polish (design-guidelines.md) ── */
h1,h2,h3,h4,h5,h6 { font-family: "Signifier", Georgia, serif; }
::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-thumb { background: rgba(107,101,88,0.30); border-radius: 4px; }
::-webkit-scrollbar-thumb:hover { background: rgba(107,101,88,0.45); }
::-webkit-scrollbar-track { background: transparent; }
* { scrollbar-width: thin; scrollbar-color: rgba(107,101,88,0.30) transparent; }
:focus-visible { outline: 2px solid #A39A2E; outline-offset: 1px; }
/* no question-mark cursors — info tooltips get a plain arrow (catches runtime-set inline styles too) */
[style*="cursor: help"], [style*="cursor:help"] { cursor: default !important; }

body { font-family: "DieGrotesk", "Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #F7F6F2; color: #2A2622; }
.dashboard-header h1 { font-family: "Signifier", Georgia, serif; font-weight: 400; letter-spacing: 0; }
/* No table pager while the inline knowledge graph is open (nothing to page through). */
body.kg-open #heatmapPager { display: none !important; }
/* Drop the header's full-width bottom border — past the table's right edge it ran
   as a stray line through the empty area. The header panel bg separates it enough. */
.dashboard-header { border-bottom: none; }
/* Yellow-lime primary CTA, black text (Phylo primary is a surface colour) */
.col-options-actions button.primary { background: #EAED69; border-color: #D9DB43; color: #000; font-weight: 600; }
.col-options-actions button.primary:hover { background: #E1E44A; border-color: #C9CB3A; }

/* ── BMS-reference match ─────────────────────────────────────────────────── */
/* Keep the whole page within the viewport so the body never scrolls: reserve for
   BOTH the measured sticky dashboard-header and the pagination bar below the table
   (.kd-pager, ~45px). Otherwise body scroll slides the sticky column headers under
   the higher-z dashboard-header and clips the group labels + name tops on open. */
.table-container { max-height: max(200px, calc(100dvh - var(--dashboard-header-height, 181px) - 51px)) !important; }
/* Darker grid gaps so the (cream/yellow) cells stand out more */
.table-container table { background: #CFCBBE !important; }
/* Header as a defined light-warm panel with darker labels */
.table-container thead th,
.table-container thead th:first-child { background: #EFEDE4 !important; }
.table-container thead th .col-label { color: #2A2622; }
.table-container thead th .group-label { color: #4A453C; }
/* Rotated column headers: taller so names fit, with a reserved top band for the
   group label (so it isn't clipped at the top on first paint) and the names
   bottom-aligned so they sit just above the sort arrows (small, even gap). */
.table-container thead th:not(:first-child) .col-label-wrap {
  height: 136px; box-sizing: border-box; align-items: flex-end; padding: 20px 0 26px;
}
.table-container thead th:not(:first-child) .col-label { max-height: 90px; }
/* group label lower from the top edge (more breathing room; no longer clipped) */
.table-container thead th .group-label { top: 8px; }

/* Shared tracks align disease with search and protein class with both buttons.
   The heatmap key occupies the space above the view toggle, beside the notice. */
.search-box, .filter-select, .col-options-btn, .scatter-btn, .kg-toolbar-btn {
  height: 32px; box-sizing: border-box; flex: 0 0 auto;
}
.dashboard-toolbar {
  display: grid;
  grid-template-columns: minmax(280px, 1.6fr) repeat(2, minmax(150px, 1fr));
  grid-template-areas:
    "copy copy key"
    "search weights view"
    "disease protein protein";
  width: min(100%, 880px);
  gap: 12px 16px;
  align-items: center;
}
.dashboard-copy { grid-area: copy; min-width: 0; }
.dashboard-copy .dashboard-disclaimer { margin-bottom: 0; }
.dashboard-copy .subtitle { margin: 6px 0 0; }
.dashboard-copy .subtitle:empty { display: none; }
.dashboard-toolbar .controls,
.dashboard-toolbar .controls-row,
.dashboard-toolbar .filter-dropdowns { display: contents; }
.dashboard-toolbar #searchBox { grid-area: search; }
.dashboard-toolbar #colOptionsBtn { grid-area: weights; }
.dashboard-toolbar #scatterBtn { grid-area: view; }
.dashboard-toolbar .legend-bar { grid-area: key; align-self: end; margin: 0; min-width: 0; }
.dashboard-toolbar .legend-gradient { flex: 1; min-width: 0; }

.filter-group {
  display: flex;
  gap: 10px;
  width: auto;
  min-width: 0;
  align-items: center;
}
.disease-filter { grid-area: disease; }
.protein-class-filter { grid-area: protein; }
.filter-label {
  flex: 0 0 auto;
  text-align: left;
  color: #6B6558;
}
.filter-group .filter-select {
  flex: 1 1 0;
  width: 100%;
  min-width: 0;
  max-width: none;
}
.search-box {
  border-radius: 6px; border: 1px solid #D6D4CD; padding: 0 12px;
  background: #FFFFFF; width: 240px;
}
.search-box::placeholder { color: #9B9487; }
.search-box:focus { border-color: #A39A2E; box-shadow: 0 0 0 2px rgba(163,154,46,0.12); }
.filter-select {
  border-radius: 6px; border: 1px solid #D6D4CD; padding: 0 24px 0 10px;
  background-color: #FFFFFF;
}
#searchBox { width: 100%; min-width: 0; }
#indicationFilter { width: 100%; min-width: 0; }
#colOptionsBtn, #scatterBtn {
  width: 100%;
  min-width: 0;
  justify-content: center;
}
.filter-select:hover, .filter-select:focus { border-color: #A39A2E; }
.filter-select.active-filter { border-color: #A39A2E; background-color: #FBFBEE; }
.col-options-btn, .scatter-btn, .kg-toolbar-btn {
  border-radius: 6px; border: 1px solid #D6D4CD; padding: 0 14px;
  background: #FFFFFF; color: #3B372F; justify-content: center;
}
.col-options-btn:hover, .scatter-btn:hover, .kg-toolbar-btn:hover {
  border-color: #A39A2E; color: #2A2622;
}
/* A single yellow-lime pill marks whichever destination switches back to the dashboard. */
.col-options-btn.active, .scatter-btn.active, .kg-toolbar-btn.active {
  background: #EAED69 !important; border-color: #D9DB43 !important;
  color: #000 !important; font-weight: 600;
}
.scatter-btn .toggle-icon-dash { display: none; }
.scatter-btn.active .toggle-icon-plot { display: none; }
.scatter-btn.active .toggle-icon-dash { display: inline-block; }
/* Column Weights panel toggles + sliders in the dashboard yellow (not the old gold) */
.toggle-switch input:checked + .toggle-slider { background: #D8DD52 !important; }
.col-option-weight input[type=range]::-webkit-slider-thumb { background: #D8DD52 !important; }
.col-option-weight input[type=range]::-moz-range-thumb { background: #D8DD52 !important; }
/* Colour key: rounded pill bar with the softened heatmap gradient */
.legend-bar { color: #6B6558; }
.legend-gradient { width: 150px; height: 12px; border-radius: 9999px; border: 1px solid #CFCCC2; background: linear-gradient(to right, #FBFAF4, #E6E99A, #D8DD52) !important; }

/* The 2x2 controls are the alternate face of the heatmap, matching MJFF's warm header card. */
.scatter-container::before { border-color: #DCDAD1; }
.scatter-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas: "title" "pickers" "key";
  align-items: center;
  column-gap: 20px;
  row-gap: 4px;
  padding: 8px 14px 9px;
  margin-bottom: 6px;
  background: #EFEDE4;
  border-radius: 8px;
}
.scatter-title {
  grid-area: title;
  min-width: 0;
  min-height: 24px;
  font-family: "Signifier", Georgia, serif;
  font-size: 17px;
  font-weight: 400;
  color: #2A2622;
}
.scatter-axis-pickers {
  grid-area: pickers;
  justify-self: start;
  justify-content: flex-start;
  width: min(calc(100% + 14px), calc(893px - 14px));
  gap: 18px;
}
.scatter-axis-picker { gap: 7px; font-size: 11.5px; color: #6B6558; }
.scatter-axis-picker select {
  height: 30px;
  min-width: 200px;
  border: 1px solid #D6D4CD;
  border-radius: 6px;
  padding: 0 26px 0 10px;
  background-color: #FFFFFF;
  color: #3B372F;
  appearance: none;
  -webkit-appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='%23888'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 8px center;
}
.scatter-axis-picker select:hover, .scatter-axis-picker select:focus { border-color: #A39A2E; }
.scatter-swap {
  height: 30px; padding: 0 11px; border: 1px solid #D6D4CD; border-radius: 6px;
  background: #FFFFFF; color: #59544A; font-family: inherit;
  font-size: 11.5px; font-weight: 600;
}
.scatter-swap:hover { border-color: #A39A2E; color: #2A2622; }
.scatter-color-key { grid-area: key; gap: 14px; }

@media (max-width: 900px) {
  .dashboard-toolbar {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-areas:
      "copy copy"
      "search search"
      "weights key"
      "weights view"
      "disease protein";
    row-gap: 10px;
  }
  .dashboard-toolbar #colOptionsBtn { align-self: end; }
  .filter-group { flex-direction: column; align-items: stretch; gap: 6px; }
  .filter-group .filter-select { flex: none; }
  .scatter-head {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: "title" "pickers" "key";
  }
  .scatter-axis-pickers { justify-self: start; }
}

@media (max-width: 540px) {
  .dashboard-toolbar {
    grid-template-areas:
      "copy copy"
      "search search"
      "weights key"
      "weights view"
      "disease disease"
      "protein protein";
  }
}

/* The profile summary uses a single column inside the narrow target drawer. */
.axis-rubric-panel .executive-snapshot-context { font-size: 13px; }
.axis-rubric-panel .executive-snapshot-context > span { width: 100%; margin: 3px 0 0; padding: 0; font-size: 12px; }
.axis-rubric-panel .executive-snapshot-row { grid-template-columns: 1fr; gap: 5px; padding: 12px 0; }
.axis-rubric-panel .executive-snapshot-row dd > strong { font-size: 13px; }
.axis-rubric-panel .target-summary-card { overflow-wrap: anywhere; }
.axis-rubric-panel .target-summary-card > p:first-child { margin-top: 0; }
.axis-rubric-panel .target-summary-card > p:last-child { margin-bottom: 0; }
`,JE=WE.replaceAll("body.scatter-active",".atlas-dashboard.scatter-active").replaceAll("body.dev-floor-on",".atlas-dashboard.dev-floor-on");function eS({slug:t}){const{data:a,error:s,refetch:o,isFetching:c}=nb(oy(t)),u=hp(JE);return a?r.jsxs(r.Fragment,{children:[r.jsx("style",{children:u}),r.jsx(ky,{error:s,retry:()=>{o()},pending:c}),r.jsx(XE,{data:a},t)]}):r.jsx(qr,{message:`No dashboard named "${t}".`})}function tS(){const{slug:t=""}=Mo(),a=t.replace(/\.html$/i,"");return/^[A-Za-z0-9_.-]+$/.test(a)?r.jsx(eS,{slug:a}):r.jsx(qr,{message:"Page not found."})}const nS="No known safety liabilities identified in Open Targets.",aS="No observed safety liabilities recorded in Open Targets.",iS="In-vitro assay endpoints (ToxCast; not observed adverse events)",sS="Records without a held datasource (unclassified; not established as observed adverse events)";function du(t,a){return t.filter(s=>s.evidence_kind===a)}function Ry(t){return typeof t!="string"?null:t.match(/Known Safety Events\s+([\s\S]*?)\s+Cancer Driver Status/)?.[1]?.trim()??null}function Ty(t){const a=Ry(t);if(a==="No known safety liabilities identified in Open Targets.")return[];if(!a?.startsWith("Event Source Study Type ⚠ "))return null;const s=a.slice(24).split("⚠ ");if(s.shift()!=="")return null;const o=[];for(const c of s){const u=c.trim().match(/^(.+?) (ToxCast|AOP-Wiki|ClinPGx|[A-Z][A-Za-z-]+ et al\. \(\d{4}\)) (cell-based|preclinical|biochemical|clinical|—)$/);if(u){o.push({event:u[1],source:u[2],studyType:u[3]});continue}const p=c.trim().match(/^(.+) —$/);if(!p)return null;o.push({event:p[1],source:"",studyType:"—"})}return o.length?o:null}function yx({lead:t,rows:a}){return a.length?r.jsxs(r.Fragment,{children:[r.jsx("p",{className:"safety-interp",children:t}),r.jsx("table",{className:"detail-table",children:r.jsxs("tbody",{children:[r.jsxs("tr",{children:[r.jsx("th",{children:"Endpoint"}),r.jsx("th",{children:"Assay component"}),r.jsx("th",{children:"Study Type"})]}),a.map(s=>r.jsxs("tr",{children:[r.jsx("td",{children:s.event}),r.jsx("td",{children:s.assay_components.join(", ")||"—"}),r.jsx("td",{children:s.study_types.join(", ")||"—"})]},s.position))]})})]}):null}function rS({narrative:t,records:a}){const s=Array.isArray(a),o=s?du(a,"observed_liability").map(f=>({event:f.event,source:f.datasource??"",studyType:f.study_types.join(", ")||"—"})):null,c=s?o:Ty(t),[u,p]=A.useState(0);if(s&&a){const f=du(a,"assay_endpoint"),g=du(a,"unclassified");return r.jsxs(r.Fragment,{children:[o?.length?r.jsx(_x,{rows:o,page:u,setPage:p}):f.length?r.jsx("p",{className:"safety-na",children:aS}):a.length?null:r.jsx("p",{className:"safety-na",children:nS}),r.jsx(yx,{lead:iS,rows:f}),r.jsx(yx,{lead:sS,rows:g})]})}return c===null?r.jsx("p",{children:Ry(t)??"Known safety event records are unavailable in the loaded source."}):c.length?r.jsx(_x,{rows:c,page:u,setPage:p}):r.jsx("div",{className:"safety-clean",children:"No known safety liabilities identified in Open Targets."})}function _x({rows:t,page:a,setPage:s}){const o=Math.min(a,Math.ceil(t.length/5)-1),c=o*5,u=Math.min(c+5,t.length);return r.jsxs(r.Fragment,{children:[r.jsx("table",{className:"detail-table paginate-5",children:r.jsxs("tbody",{children:[r.jsxs("tr",{children:[r.jsx("th",{children:"Event"}),r.jsx("th",{children:"Source"}),r.jsx("th",{children:"Study Type"})]}),t.map((p,f)=>r.jsxs("tr",{style:f<c||f>=u?{display:"none"}:void 0,children:[r.jsxs("td",{children:["⚠ ",p.event]}),r.jsx("td",{children:p.source}),r.jsx("td",{children:p.studyType})]},f))]})}),r.jsxs("div",{className:"tbl-pager",children:[r.jsx("button",{type:"button","aria-label":"Previous 5 rows",disabled:o===0,onClick:()=>s(o-1),children:"‹ Prev"}),r.jsx("button",{type:"button","aria-label":"Next 5 rows",disabled:u===t.length,onClick:()=>s(o+1),children:"Next ›"}),r.jsxs("span",{className:"tbl-pager-info",children:[c+1,"–",u," of ",t.length]})]})]})}const uu=t=>typeof t=="number"&&Number.isFinite(t),to=t=>!!(t?.trim()&&Number.isFinite(Number.parseFloat(t.replace(/^(?:LOEUF|Tau)\s+/,""))));function Dy(t){const a=t.target,s=a.mouse_phenotypes_summary?.trim()||"",o=t.expression.filter(c=>c.result_kind==="vital_organ_expression"&&uu(c.mean_expression));return{constraint:to(a.loeuf_summary)||uu(a.loss_of_function_observed_expected)||uu(a.missense_observed_expected),essentiality:a.essentiality_coverage?a.essentiality_coverage==="screened":to(a.mean_gene_effect_summary)||to(a.dependent_cell_line_fraction_summary),mouse:!!s&&!/^(?:No mouse phenotype data|Mouse phenotype source returned no observed phenotypes|0 phenotype\(s\) observed)/i.test(s),events:Array.isArray(a.safety_liability_records)?a.safety_liability_records.length>0:!!Ty(a.safety_narrative)?.length,driver:a.driver_annotation_state?["cancer_hallmarks","cancer_role","hallmark_attributes_only"].includes(a.driver_annotation_state):!!(a.cancer_roles?.length||a.cancer_hallmarks_promoted||a.cancer_hallmarks_suppressed||/^(?:Cancer Driver|COSMIC cancer role:|COSMIC attributes only)/.test(a.cancer_driver_status||"")),tissue:to(a.tissue_specificity_tau_summary),vital:o.length>0}}const lS=t=>Object.values(Dy(t)).some(Boolean);function My({composition:t}){return r.jsx("div",{className:"infographic-supporting-text",style:{gridTemplateColumns:t.panel_widths.map(a=>`${a}fr`).join(" ")},children:t.panels.map(a=>r.jsxs("section",{"aria-label":`Panel ${a.id} supporting text and references`,children:[r.jsx("p",{children:a.text}),r.jsx("h4",{children:"References"}),r.jsx("p",{className:"infographic-references",children:a.references.map((s,o)=>r.jsxs(A.Fragment,{children:[o>0&&r.jsx("br",{}),s.citations.map((c,u)=>r.jsxs(A.Fragment,{children:[u>0&&"; ",r.jsx("a",{href:c.url,target:"_blank",rel:"noreferrer",children:c.label})]},c.url)),s.description&&` — ${s.description}`]},o))})]},a.id))})}const Dr=t=>t.replace(/\s+/gu," ").trim(),oS=t=>t.citations.map(a=>Dr(a.label)).join("; ")+(t.description?` — ${Dr(t.description)}`:"");function cS(t){const a=Dr(t.text),s=[a,"References",...t.references.map(oS)].join(" "),o=c=>c.split(/\s+/u).filter(u=>/[\p{L}\p{N}_]/u.test(u)).length;return{prose_words:o(a),prose_characters:Array.from(a).length,total_words:o(s),total_characters:Array.from(s).length}}const vx=t=>typeof t=="string"&&/^[a-f0-9]{64}$/.test(t),fr=t=>t!==null&&typeof t=="object"&&!Array.isArray(t);function dS(t){if(typeof t!="string"||/\s/u.test(t))return!1;try{const a=new URL(t);return a.protocol==="https:"&&!!a.hostname&&!a.username&&!a.password}catch{return!1}}function uS(t,a){if(!fr(t)||t.version!==1||t.required!==!0||!vx(t.image_sha256)||t.image_sha256!==a||!Array.isArray(t.panel_widths)||t.panel_widths.length!==3||!t.panel_widths.every(o=>typeof o=="number"&&Number.isFinite(o)&&o>0)||Math.abs(t.panel_widths.reduce((o,c)=>o+c,0)-100)>.01||!Array.isArray(t.panels)||t.panels.length!==3)return!1;for(let o=0;o<3;o++){const c=t.panels[o];if(!fr(c)||c.id!==["A","B","C"][o]||typeof c.text!="string"||!Dr(c.text)||!Array.isArray(c.references)||!c.references.length)return!1;for(const p of c.references){if(!fr(p)||typeof p.description!="string"||!Array.isArray(p.citations)||!p.citations.length)return!1;for(const f of p.citations)if(!fr(f)||typeof f.label!="string"||!Dr(f.label)||!dS(f.url))return!1}const u=cS(c);if(u.prose_words>62||u.prose_characters>405||u.total_words>89||u.total_characters>578)return!1}const s=t.native;return fr(s)&&typeof s.path=="string"&&!!s.path&&vx(s.sha256)&&typeof s.width=="number"&&Number.isInteger(s.width)&&s.width>0&&typeof s.height=="number"&&Number.isInteger(s.height)&&s.height>0&&(t.cap_policy===void 0||t.cap_policy==="app-framework-20260928")}function pS(t){return!t.requires_composition&&t.composition==null?!0:uS(t.composition,t.image_sha256)}function hS({selected:t,onClose:a}){const s=A.useRef(null),o=A.useRef(null);return A.useEffect(()=>{const c=document.activeElement,u=document.body.style.overflow;document.body.style.overflow="hidden",o.current?.focus();const p=f=>{if(f.key==="Escape"&&(f.preventDefault(),a()),f.key!=="Tab")return;const g=Array.from(s.current?.querySelectorAll('a[href],button:not([disabled]),[tabindex]:not([tabindex="-1"])')||[]),m=g[0],x=g[g.length-1];!m||!x||(f.shiftKey&&(document.activeElement===m||!s.current?.contains(document.activeElement))?(f.preventDefault(),x.focus()):!f.shiftKey&&(document.activeElement===x||!s.current?.contains(document.activeElement))&&(f.preventDefault(),m.focus()))};return document.addEventListener("keydown",p),()=>{document.removeEventListener("keydown",p),document.body.style.overflow=u,c?.focus()}},[a]),r.jsxs("div",{id:"infographic-lightbox",className:"open",ref:s,role:"dialog","aria-modal":"true","aria-label":"Target mechanism infographic and supporting evidence",onClick:c=>{c.target===c.currentTarget&&a()},children:[r.jsxs("figure",{className:"ilb-content",children:[r.jsx("img",{src:t.src,alt:t.alt}),t.composition&&r.jsx("figcaption",{children:r.jsx(My,{composition:t.composition})})]}),r.jsx("button",{ref:o,type:"button",className:"ilb-close","aria-label":"Close infographic",onClick:a,children:"✕"}),r.jsx("div",{className:"ilb-hint",children:"Click outside the infographic or press Esc to close"})]})}const wx=3e3*1e3;function fS({asset:t,gene:a,label:s,enlarge:o,onLayout:c}){const u=A.useRef(null),[p,f]=A.useState(!1),[g,m]=A.useState(!1),x=`source/public${t.src}`,_=tb({queryKey:["asset-url",x],queryFn:()=>Xb(x),enabled:p,staleTime:wx,gcTime:wx}),w=_.data,v=`${a} in ${s} — target mechanism infographic`;A.useEffect(()=>{if(typeof IntersectionObserver>"u"){f(!0);return}const C=new IntersectionObserver(z=>{z.some(Y=>Y.isIntersecting)&&(f(!0),C.disconnect())},{rootMargin:"200px"});return u.current&&C.observe(u.current),()=>C.disconnect()},[]),A.useEffect(()=>m(!1),[w]);const R=!w&&_.isError||g,T=!!w&&_.isError&&!g,U=()=>{_.refetch().then(()=>m(!1))};return r.jsxs("figure",{ref:u,className:`target-infographic${t.composition?" has-external-text":""}`,"data-ind":t.indication,children:[R?r.jsxs("div",{role:"status",style:{padding:24},children:[r.jsx("p",{children:"Infographic could not be loaded."}),r.jsx("button",{type:"button",disabled:_.isFetching,onClick:U,children:"Retry infographic"})]}):w?r.jsx("button",{type:"button",className:"infographic-zoom",title:"Enlarge infographic",onClick:()=>o(w,v),children:r.jsx("img",{src:w,alt:v,loading:"lazy",onLoad:c,onError:()=>m(!0)})}):r.jsx("div",{className:"atlas-placeholder",role:"status","aria-label":"Loading infographic",style:{minHeight:200}}),r.jsxs("figcaption",{children:[t.composition&&r.jsx(My,{composition:t.composition}),r.jsxs("div",{className:"infographic-caption-actions",children:[a," · ",s," ",r.jsx("button",{type:"button",className:"infographic-fullres",disabled:!w||R,onClick:()=>{w&&!R&&o(w,v)},children:"Enlarge"})]})]}),T&&r.jsxs("div",{role:"status",style:{padding:12},children:["Infographic link could not be refreshed."," ",r.jsx("button",{type:"button",disabled:_.isFetching,onClick:U,children:"Retry infographic"})]})]})}function mS({artwork:t=[],gene:a,indication:s,labels:o,superseded:c=[],onLayout:u}){const[p,f]=A.useState(null),g=A.useCallback(()=>f(null),[]),m=c.filter(_=>t.some(w=>w.src===_.path&&(!s||!w.indication||w.indication===s))),x=t.filter(_=>(!s||!_.indication||_.indication===s)&&!m.some(w=>w.path===_.src)&&pS(_));return r.jsxs(r.Fragment,{children:[m.map(_=>r.jsxs("p",{role:"status",className:"cl-note",children:[_.reason," ",r.jsx("a",{href:"#competitive-landscape",children:"See reviewed competitive landscape"}),"."]},_.path)),x.length>0&&r.jsx("div",{className:"target-infographics",id:"target-infographics",children:x.map(_=>r.jsx(fS,{asset:_,gene:a,onLayout:u,label:o[_.indication||""]||_.indication||"",enlarge:(w,v)=>f({src:w,alt:v,composition:_.composition})},_.src))}),p&&r.jsx(hS,{selected:p,onClose:g})]})}function gS({target:t}){const[a,s]=A.useState(!1),o=A.useId(),c=[...new Set(t.synonyms)].filter(p=>p!==t.gene_symbol&&p!==t.protein_name&&p.length<=10&&!p.includes(" ")&&!/^[a-z]/.test(p)).sort();if(!c.length)return null;const u=c.slice(8);return r.jsxs("div",{className:"hero-synonyms",children:["Also known as: ",c.slice(0,8).join(", "),u.length>0&&r.jsxs(r.Fragment,{children:[r.jsxs("span",{id:o,hidden:!a,children:[", ",u.join(", ")]})," ",r.jsx("button",{type:"button",className:"hero-alias-toggle","aria-expanded":a,"aria-controls":o,onClick:()=>s(p=>!p),children:a?"(Show less)":`(+${u.length} more)`})]})]})}function xS({context:t}){return r.jsx(r.Fragment,{children:t&&r.jsxs("div",{className:"cl-status-context",style:{fontSize:11,marginTop:4},title:t.reason,children:[t.status," · ",t.jurisdiction,t.announced_on&&r.jsxs(r.Fragment,{children:[" · withdrawal announced ",t.announced_on]}),t.source_updated_on&&r.jsxs(r.Fragment,{children:[" · source updated ",t.source_updated_on]}),t.status_source_as_of&&r.jsxs(r.Fragment,{children:[" · status source as of ",t.status_source_as_of]}),r.jsxs("span",{title:t.status_source_url?"Date the regulatory source was checked; its stated coverage date is shown separately.":t.retrieval_scope,children:[" · ",t.status_source_checked_on||t.retrieved_on?`source checked ${t.status_source_checked_on||t.retrieved_on}`:"source check date unknown"]}),t.status_source_url&&r.jsxs(r.Fragment,{children:[" ",r.jsx("a",{href:t.status_source_url,target:"_blank",rel:"noopener noreferrer",children:"status source"})]}),t.source_url&&r.jsxs(r.Fragment,{children:[" ",r.jsx("a",{href:t.source_url,target:"_blank",rel:"noopener noreferrer",children:t.status_source_url?"withdrawal source":"source"})]})]})})}const bS=`/* Reviewed competition tables stay inside the profile at desktop widths. */
.cl-reviewed { min-width: 0; }
.cl-reviewed .cl-reviewed-table-wrap { width: 100%; max-width: 100%; overflow-x: auto; }
.cl-reviewed .cl-reviewed-table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 13px; }
.cl-reviewed .cl-reviewed-table th,
.cl-reviewed .cl-reviewed-table td { box-sizing: border-box; padding: 10px 9px; white-space: normal; overflow-wrap: anywhere; vertical-align: top; line-height: 1.45; }
.cl-reviewed .cl-reviewed-table th { font-size: 12px; }
.cl-reviewed .cl-reviewed-table td small { display: block; margin-top: 3px; font-size: 11px; line-height: 1.4; color: #6b6558; }
.cl-reviewed .cl-reviewed-table td > div + div { margin-top: 10px; }
.cl-reviewed .cl-reviewed-evidence { max-width: none; font-size: 12px; }
.cl-reviewed .cl-reviewed-source-links { list-style: none; margin: 0; padding: 0; }
.cl-reviewed .cl-reviewed-source-links li + li { margin-top: 6px; }
.cl-reviewed .cl-reviewed-filters { display: flex; gap: 14px 20px; flex-wrap: wrap; margin: 8px 0 24px; font-size: 14px; }
.cl-reviewed .cl-reviewed-filters label { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 14px; min-width: 0; max-width: 100%; }
.cl-reviewed .cl-reviewed-filters select { box-sizing: border-box; max-width: 100%; height: 32px; padding: 4px 24px 4px 8px; font: inherit; color: inherit; background-color: #fff; border: 1px solid #d0cbc0; border-radius: 4px; }
.cl-reviewed .cl-reviewed-filters select:focus-visible { outline: 2px solid #52694c; outline-offset: 3px; }
.cl-reviewed caption { text-align: left; font-size: 12px; color: #6b6558; padding: 0 0 8px; }
.cl-reviewed .cl-evidence-toggle { position: relative; margin-top: 10px; padding: 5px 8px; cursor: pointer; }
.cl-reviewed .cl-evidence-toggle:focus-visible { outline: 2px solid #52694c; outline-offset: 3px; }
.cl-reviewed .cl-evidence-row > td { background: #f8f7f3; padding: 16px; }
.cl-reviewed .cl-program-evidence h5 { margin: 0 0 8px; font-size: 14px; }
.cl-reviewed .cl-program-evidence p { margin: 8px 0; }
.cl-reviewed .cl-program-evidence details { margin-top: 14px; }
.cl-reviewed .cl-program-evidence summary { cursor: pointer; }
.cl-reviewed .cl-evidence-table { width: 100%; table-layout: auto; border-collapse: collapse; margin-top: 14px; }
.cl-reviewed .cl-evidence-table th, .cl-reviewed .cl-evidence-table td { text-align: left; border-bottom: 1px solid #e0ddd5; }
.cl-reviewed .cl-mapping-sources { display: flex; flex-wrap: wrap; gap: 8px 16px; }
.cl-visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
@media (max-width: 1000px) {
  .cl-reviewed .cl-reviewed-table { min-width: 900px; }
}
`,Vu=t=>({ACTIVE_NOT_RECRUITING:"Active, not recruiting",COMPLETED:"Completed",RECRUITING:"Recruiting",NOT_YET_RECRUITING:"Not yet recruiting",TERMINATED:"Terminated",WITHDRAWN:"Withdrawn",SUSPENDED:"Suspended",ENROLLING_BY_INVITATION:"Enrolling by invitation",UNKNOWN:"Unknown"})[t]??t,Cx={direct_binding:"Direct binding",expression_lowering:"Expression lowering",expression_raising:"Expression raising",protective_gene_delivery:"Protective gene delivery",gene_editing:"Gene editing",rna_editing:"RNA editing",complex_binding:"Protein complex binding",protein_delivery:"Protein delivery",protein_function_restoration:"Protein function restoration",protein_degradation:"Protein degradation",antigen_immunization:"Antigen immunization",transport_inhibition:"Transport inhibition",indirect_pathway:"Indirect pathway program",unknown:"Target relationship uncertain",development_program:"Development program",research_only:"Research only",platform_only:"Platform disclosure",patent_only:"Patent only",unreviewed:"Previously loaded"};function yS(t,a){const s=t.coverage?.status;if(t.schema_version!==1||!["reviewed","searched_no_qualified","baseline","clinical_source_checked","source_checked"].includes(s)||!Array.isArray(t.programs)||["reviewed","clinical_source_checked","source_checked"].includes(s)&&!t.programs.length&&t.presentation_version!==1||s==="searched_no_qualified"&&t.programs.length>0)throw new Error("Reviewed competition evidence is incomplete. Load the matching database release.");if(t.presentation_version===1&&(!t.indication_views||typeof t.indication_views!="object"))throw new Error("Compact competition indication views are missing. Load the matching database release.");return(t.presentation_version===1&&a?t.indication_views[a.toUpperCase()]??[]:t.programs).filter(c=>!a||c.indication_codes.some(u=>u.toUpperCase()===a.toUpperCase()))}function _S(t,a){const s=Math.max(0,Math.min(a,Math.ceil(t/5)-1)),o=s*5;return{current:s,start:o,end:Math.min(o+5,t)}}function vS({row:t,sources:a}){const[s,o]=A.useState(0),[c,u]=A.useState(0),p=m=>{const x=a.get(m);return x?r.jsxs("a",{href:x.url,target:"_blank",rel:"noopener noreferrer",children:[x.publisher,x.source_date?` · ${x.source_date}`:""]},m):null},f=(m,x,_,w)=>r.jsxs("div",{className:"tbl-pager","aria-label":`${t.asset_name} ${w} pagination`,children:[r.jsxs("button",{type:"button",disabled:x===0,onClick:()=>_(x-1),children:["Previous ",w]}),r.jsxs("button",{type:"button",disabled:(x+1)*10>=m,onClick:()=>_(x+1),children:["Next ",w]}),r.jsxs("span",{"aria-live":"polite",children:[x*10+1,"–",Math.min((x+1)*10,m)," of ",m]})]}),g=t.evidence_records??[];return r.jsxs("div",{className:"cl-program-evidence",children:[r.jsx("h5",{children:"Target mapping"}),r.jsx("div",{className:"cl-mapping-sources",children:t.target_mapping?.source_ids.map(p)}),t.target_mapping?.mechanisms.map(m=>r.jsx("p",{children:m},m)),t.evidence_summaries?.map(m=>r.jsx("p",{children:m},m)),t.uncertainties?.length?r.jsx("ul",{children:t.uncertainties.map(m=>r.jsx("li",{children:m},m))}):null,t.organizations.length>2&&r.jsxs("details",{children:[r.jsxs("summary",{children:["All organizations (",t.organizations.length,")"]}),r.jsx("ul",{children:t.organizations.map(m=>r.jsxs("li",{children:[m.name," · ",m.role]},`${m.name}-${m.role}`))})]}),t.aliases.length>2&&r.jsxs("details",{children:[r.jsxs("summary",{children:["All aliases (",t.aliases.length,")"]}),r.jsx("p",{children:t.aliases.join("; ")})]}),t.trials.length>0&&r.jsxs(r.Fragment,{children:[r.jsxs("table",{className:"cl-evidence-table",children:[r.jsxs("caption",{children:["Trial evidence for ",t.asset_name]}),r.jsx("thead",{children:r.jsx("tr",{children:["Registry","Indication / population","Phase","Status","Last update"].map(m=>r.jsx("th",{scope:"col",children:m},m))})}),r.jsx("tbody",{children:t.trials.slice(s*10,(s+1)*10).map(m=>r.jsxs("tr",{children:[r.jsx("td",{children:r.jsx("a",{href:m.url,target:"_blank",rel:"noopener noreferrer",children:m.registry_id})}),r.jsxs("td",{children:[m.conditions.join("; "),m.population&&r.jsx("small",{children:m.population})]}),r.jsx("td",{children:m.phase}),r.jsx("td",{children:Vu(m.status)}),r.jsx("td",{children:m.last_update??"Not reported"})]},m.registry_id))})]}),f(t.trials.length,s,o,"trials")]}),g.length>0&&r.jsxs("details",{children:[r.jsxs("summary",{children:["Reported drug–disease records (",g.length,")"]}),r.jsxs("table",{className:"cl-evidence-table",children:[r.jsxs("caption",{children:["Source-reported evidence for ",t.asset_name]}),r.jsx("thead",{children:r.jsx("tr",{children:["Indication","Reported phase","Reported status","Mechanism","Source"].map(m=>r.jsx("th",{scope:"col",children:m},m))})}),r.jsx("tbody",{children:g.slice(c*10,(c+1)*10).map(m=>r.jsxs("tr",{children:[r.jsx("td",{children:m.indication_labels.join("; ")||"Not reported"}),r.jsx("td",{children:m.phase??"Not reported"}),r.jsx("td",{children:m.status?Vu(m.status):"Not reported"}),r.jsx("td",{children:m.mechanism??"Not reported"}),r.jsx("td",{children:m.source_urls.map(x=>r.jsx("div",{children:r.jsx("a",{href:x,target:"_blank",rel:"noopener noreferrer",children:x.match(/NCT\d+/)?.[0]??(x.includes("opentargets.org")?"Open Targets":"Source")})},x))})]},m.evidence_id))})]}),f(g.length,c,u,"records")]}),r.jsxs("details",{children:[r.jsxs("summary",{children:["All sources (",t.source_ids.length,")"]}),r.jsx("ul",{children:t.source_ids.map(m=>r.jsx("li",{children:p(m)},m))})]})]})}function wS({evidence:t,disease:a,attempt:s}){const[o,c]=A.useState("selected"),[u,p]=A.useState({clinical:0,preclinical:0}),[f,g]=A.useState(null),m=()=>{p({clinical:0,preclinical:0}),g(null)},x=yS(t,o==="selected"?a?.code:void 0),_=new Map(t.sources.map(T=>[T.source_id,T])),w=T=>T.display_trial_ids?T.display_trial_ids.flatMap(U=>T.trials.filter(C=>C.registry_id===U)):T.scope_kind?T.trials.slice(0,2):T.trials,v=T=>{const U=new Map((T.display_source_ids??[...T.source_ids.filter(C=>!T.trials.some(z=>z.source_id===C)).slice(0,1),...w(T).map(C=>C.source_id),...T.source_ids]).map(C=>{const z=_.get(C);if(!z)throw new Error(`Competition citation missing: ${C}`);return[z.url,z]}));return r.jsx("ul",{className:"cl-reviewed-source-links",children:[...U.values()].slice(0,3).map(C=>r.jsx("li",{children:r.jsxs("a",{href:C.url,target:"_blank",rel:"noopener noreferrer",title:C.title,children:[C.publisher,C.source_date?` · ${C.source_date}`:""]})},C.url))})},R=T=>{const U=x.filter(O=>O.classification===T),{current:C,start:z,end:Y}=_S(U.length,u[T]),D=T==="clinical"?"Clinical-stage competition":"Preclinical competition",F=`reviewed-${T}-table`,Z=O=>{p(j=>({...j,[T]:O})),g(null)},B=T==="clinical"?[14,11,14,10,10,18,10,13]:[15,14,18,11,15,10,17];return r.jsxs(r.Fragment,{children:[r.jsx("div",{className:"cl-reviewed-table-wrap",children:r.jsxs("table",{id:F,"aria-label":D,className:"cl-table cl-reviewed-table",children:[r.jsxs("caption",{children:[T==="clinical"?"Clinical programs":"Preclinical programs"," · ",o==="selected"&&a?a.display_name:"All indications"]}),r.jsx("colgroup",{children:B.map((O,j)=>r.jsx("col",{style:{width:`${O}%`}},j))}),r.jsx("thead",{children:r.jsx("tr",{children:["Organization / role","Program","Modality / relationship","Indication",T==="clinical"?"Clinical phase":"Preclinical stage",...T==="clinical"?["Trial status / registry"]:[],"Program activity","Sources / evidence"].map(O=>r.jsx("th",{scope:"col",children:O},O))})}),r.jsxs("tbody",{children:[U.slice(z,Y).map(O=>r.jsxs(A.Fragment,{children:[r.jsxs("tr",{children:[r.jsxs("td",{children:[O.organizations.slice(0,2).map(j=>r.jsxs("div",{children:[j.name,r.jsx("small",{style:{display:"block"},children:j.role})]},`${j.name}-${j.role}`)),(O.total_organization_count??O.organizations.length)>2&&r.jsxs("small",{children:["+",(O.total_organization_count??O.organizations.length)-2," more organizations"]})]}),r.jsxs("td",{children:[r.jsx("strong",{title:O.clinical_status_contexts?.length?O.evidence_summary:void 0,children:O.asset_name}),O.aliases.length>0&&r.jsxs("small",{style:{display:"block"},children:["Aliases: ",O.aliases.slice(0,2).join(", ")]}),O.evidence_tier!=="development_program"&&r.jsx("div",{children:Cx[O.evidence_tier]}),O.clinical_status_contexts?.some(j=>j.historical_approval)&&r.jsx("small",{style:{display:"block"},children:"Historically approved"}),O.regulatory_approvals?.map((j,k)=>r.jsxs("small",{style:{display:"block"},children:[j.stage," · ",j.indication_labels.slice(0,2).join("; ")]},k))]}),r.jsxs("td",{children:[O.modality??"Unknown",r.jsx("small",{style:{display:"block"},children:O.target_relationship==="unknown"&&O.target_mapping?"Curated target mapping; binding not established":Cx[O.target_relationship]}),O.target_mapping?.mechanisms.slice(0,1).map(j=>r.jsx("small",{children:j},j))]}),r.jsxs("td",{children:[o==="selected"&&a?a.display_name:O.indication_labels.slice(0,2).join("; ")||"Indication not established",(o==="all"||!a)&&(O.total_condition_count??O.indication_labels.length)>2&&r.jsxs("small",{style:{display:"block"},children:["+",(O.total_condition_count??O.indication_labels.length)-2," more conditions"]})]}),r.jsx("td",{children:O.indication_stage?r.jsxs(r.Fragment,{children:[O.indication_stage,r.jsxs("small",{style:{display:"block"},children:["Registry overall: ",w(O).map(j=>j.phase).join("; ")]})]}):T==="clinical"&&w(O).some(j=>j.phase!=="Not reported")?w(O).map(j=>r.jsxs("div",{children:[j.phase,r.jsx("small",{style:{display:"block"},children:j.registry_id}),O.scope_kind==="all_indications"&&r.jsxs("small",{style:{display:"block"},children:[j.conditions.slice(0,2).join("; "),(j.total_condition_count??j.conditions.length)>2?` (+${(j.total_condition_count??j.conditions.length)-2} conditions)`:""]})]},j.registry_id)):r.jsxs(r.Fragment,{children:[O.stage_values?.join("; ")||O.stage||"Unknown",O.source_layer==="baseline"&&O.trials.length>0&&r.jsx("small",{style:{display:"block"},children:"Reported program stage; trial phase unavailable"})]})}),T==="clinical"&&r.jsxs("td",{children:[O.trials.length?w(O).map(j=>r.jsxs("div",{children:[r.jsx("strong",{children:Vu(j.status)}),r.jsx("br",{}),r.jsx("a",{href:j.url,target:"_blank",rel:"noopener noreferrer",children:j.registry_id}),j.last_update&&r.jsxs("small",{style:{display:"block"},children:["Registry updated ",j.last_update]}),j.population&&r.jsxs("small",{style:{display:"block"},children:["Population: ",j.population]})]},j.registry_id)):"No linked trial in loaded evidence",O.trial_search_url&&(O.total_trial_count??O.trials.length)>w(O).length&&r.jsx("small",{children:r.jsxs("a",{href:O.trial_search_url,target:"_blank",rel:"noopener noreferrer",children:[O.total_trial_count??O.trials.length," linked trials · search registry ↗"]})})]}),r.jsxs("td",{children:[O.activity_status==="unknown"?"Current activity unknown":O.activity_status,O.clinical_status_contexts?.map((j,k)=>r.jsx(xS,{context:j},k))]}),r.jsxs("td",{className:"cl-reviewed-evidence",children:[v(O),r.jsxs("button",{type:"button",className:"cl-evidence-toggle","aria-expanded":f===O.record_id,"aria-controls":f===O.record_id?`evidence-${O.record_id}`:void 0,onClick:()=>g(f===O.record_id?null:O.record_id),children:[f===O.record_id?"Hide":"View"," evidence",r.jsxs("span",{className:"cl-visually-hidden",children:[" for ",O.asset_name]})]})]})]}),f===O.record_id&&r.jsx("tr",{className:"cl-evidence-row",children:r.jsx("td",{colSpan:B.length,id:`evidence-${O.record_id}`,children:r.jsx(vS,{row:O,sources:_},O.record_id)})})]},O.record_id)),!U.length&&r.jsx("tr",{children:r.jsxs("td",{colSpan:B.length,children:["No source-mapped ",T==="clinical"?"clinical drugs or programs":"preclinical programs"," match ",o==="selected"&&a?a.display_name:"this indication scope"," in the loaded evidence."]})})]})]})}),r.jsxs("div",{className:"tbl-pager","aria-label":`${D} pagination`,children:[r.jsx("button",{type:"button","aria-label":`Previous ${D} 5 rows`,"aria-controls":F,disabled:C===0,onClick:()=>Z(C-1),children:"‹ Prev"}),r.jsx("button",{type:"button","aria-label":`Next ${D} 5 rows`,"aria-controls":F,disabled:Y===U.length,onClick:()=>Z(C+1),children:"Next ›"}),r.jsxs("span",{className:"tbl-pager-info","aria-live":"polite",children:[U.length?z+1:0,"–",Y," of ",U.length," rows"]})]})]})};return r.jsxs("div",{className:"cl-reviewed","data-evidence-release":t.source_release,children:[r.jsx("style",{children:bS}),t.coverage.status==="baseline"&&r.jsxs("p",{className:"cl-note",children:["Previously loaded evidence · ",s?.status==="failed"?"review could not be completed":"review pending","."]}),["clinical_source_checked","source_checked"].includes(t.coverage.status)&&s?.status==="failed"&&r.jsx("p",{className:"cl-note",children:"Competition review could not be completed."}),t.coverage.status==="searched_no_qualified"&&r.jsx("p",{className:"cl-note",children:"Completed search: no qualified programs."}),r.jsx("div",{className:"cl-reviewed-filters",children:r.jsxs("label",{children:[r.jsx("span",{children:"Indication scope"}),r.jsxs("select",{"aria-label":"Competition indication scope",value:o,onChange:T=>{c(T.target.value),m()},children:[a&&r.jsx("option",{value:"selected",children:a.display_name}),r.jsx("option",{value:a?"all":"selected",children:"All indications"})]})]})}),r.jsx("h4",{children:"Clinical-stage programs & trials"}),R("clinical"),x.some(T=>T.classification==="preclinical")&&r.jsxs(r.Fragment,{children:[r.jsx("h4",{children:"Preclinical programs"}),R("preclinical")]})]})}const Oy={crc:{name:"colorectal cancer",label:"Colorectal Cancer",include:["colorectal","colon cancer","colon carcinoma","colon adenocarcinoma","colon neoplasm","colonic neoplasm","neoplasm of colon","colonic carcinoma","rectal cancer","rectal carcinoma","rectal adenocarcinoma","rectal neoplasm","rectum adenocarcinoma","rectum cancer","rectum carcinoma","cancer of the colon","carcinoma of the colon","cancer of the rectum","adenocarcinoma of the rectum","colon and rectum","colon or rectum","colonic and rectal","rectal and colonic"],exclude:["non colorectal","colorectal surgery","colonoscopy","anorectal","proctitis","colorectal polyp","colorectal adenoma","colorectal disease","colorectal diseases"]},uc:{name:"ulcerative colitis",label:"Ulcerative Colitis",include:["ulcerative colitis","ulcerative proctitis","acute severe colitis","pancolitis","inflammatory bowel disease"],exclude:["crohn"]},pdac:{name:"pancreatic cancer",label:"Pancreatic Ductal Adenocarcinoma",include:["pancreatic ductal adenocarcinoma","pancreatic adenocarcinoma","pancreatic cancer","pancreatic carcinoma","pancreatic ductal cancer","pancreatic ductal carcinoma","malignant pancreatic neoplasm","pancreatic malignancy","pancreatic malignancies","pancreatic head","pancreatic adenosquamous","pancreas adenocarcinoma","pancreas cancer","pancreas carcinoma","cancer of the pancreas","carcinoma of the pancreas","adenocarcinoma of the pancreas","adenocarcinoma of the head of pancreas"],exclude:["neuroendocrine","islet","insulinoma","pancreatitis","cystic","cystadenoma","intraductal papillary mucinous","pancreaticobiliary","diabetes","ampullary"]},gastric:{name:"gastric cancer",label:"Gastric Cancer",include:["gastric cancer","gastric carcinoma","gastric adenocarcinoma","gastric neoplasm","gastric tumor","gastric tumour","gastric cardia","gastric peritoneal","stomach cancer","stomach carcinoma","stomach adenocarcinoma","stomach neoplasm","adenocarcinoma of stomach","adenocarcinoma of the stomach","gastric junction","esophageal junction","oesophageal junction","gastroesophageal junction","gastro esophageal junction","gastro oesophageal junction","esophagogastric junction","oesophagogastric junction","gastroesophageal cancer","gastroesophageal carcinoma","gastroesophageal adenocarcinoma","gastroesophageal adenocarcinomas","gastro esophageal","gastro oesophageal","gastric esophageal","gastric oesophageal","esophagogastric cancer","oesophagogastric cancer","esophagogastric carcinoma","oesophagogastric carcinoma","esophagogastric adenocarcinoma","oesophagogastric adenocarcinoma","gastrooesophageal","gastroesophagal","oesophagal junction","oesogastric","esogastric"],exclude:["squamous","gastrointestinal","gastro intestinal","endoscopy","gastroscopy","gastroenteroscopy","oesophagogastroduodenoscopy","esophagogastroduodenoscopy","bypass","emptying","peristalsis","reflux","ulcer","ulcers","gastritis","residual","gastric acid","cervix","varices","bariatric","gastroparesis","gastric band","outflow obstruction","motility","aspiration"]},hf:{name:"heart failure",label:"Heart Failure",include:["heart failure","cardiac failure","congestive cardiac insufficiency","hfpef","hfref","cardiac decompensation"],exclude:[]},ckd:{name:"chronic kidney disease",label:"Chronic Kidney Disease",include:["chronic kidney disease","chronic kidney failure","chronic kidney injury","chronic kidney dysfunction","progressive kidney disease","proteinuric kidney disease","chronic renal disease","chronic renal failure","chronic renal insufficiency","chronic renal impairment","chronic nephropathy","chronic proteinuric nephropathy","diabetic nephropathy","diabetic kidney disease","end stage renal disease","end stage kidney disease","end stage renal failure","esrd","eskd","uremia","uraemia"],exclude:["polycystic","acute kidney","acute renal","transplant","allograft","graft","nephrogenic diabetes insipidus"]},dcm:{name:"dilated cardiomyopathy",label:"Dilated Cardiomyopathy",include:["dilated cardiomyopathy","non ischemic cardiomyopathy","nonischemic cardiomyopathy","non ischaemic cardiomyopathy","idiopathic cardiomyopathy","familial cardiomyopathy"],exclude:["ischemic dilated cardiomyopathy","ischaemic dilated cardiomyopathy"]},nsclc:{name:"non-small cell lung cancer",label:"Non-Small Cell Lung Cancer",include:["non small cell","nsclc","lung adenocarcinoma","adenocarcinoma of the lung","pulmonary adenocarcinoma","squamous cell lung carcinoma","lung squamous cell carcinoma","squamous carcinoma of the lung","squamous cell carcinoma of the lung","non squamous cell lung","non squamous lung","nonsquamous lung","large cell lung carcinoma","lung large cell carcinoma","bronchioloalveolar","lung signet ring cell carcinoma"],exclude:["small cell lung cancer with","mesothelioma"]},ad:{name:"Alzheimer's disease",label:"Alzheimer's Disease",include:["alzheimer"],exclude:["non alzheimer"]},rcc:{name:"renal cell carcinoma",label:"Renal Cell Carcinoma",include:["renal cell carcinoma","renal cell cancer","renal cell adenocarcinoma","renal carcinoma","renal cancer","kidney cancer","kidney carcinoma","clear cell renal","renal clear cell","kidney medullary carcinoma","renal medullary carcinoma","hypernephroma"],exclude:["extra renal","extrarenal","renal pelvis","renal pelvic","urothelial","transitional cell","wilms","nephroblastoma","sarcoma"]},ms:{name:"multiple sclerosis",label:"Multiple Sclerosis",include:["multiple sclerosis"],exclude:[]},ihd:{name:"ischemic heart disease",label:"Ischemic Heart Disease (MI/CAD)",include:["ischemic heart disease","ischaemic heart disease","myocardial infarction","myocardial ischemia","myocardial ischaemia","coronary artery disease","coronary artery disorder","coronary heart disease","coronary syndrome","coronary atherosclerosis","coronary disease","coronary artery stenosis","non obstructive coronary","angina","ischemic cardiomyopathy","ischaemic cardiomyopathy"],exclude:["ischemic stroke","ischaemic stroke","transient ischemic attack","ludwig","vincent","abdominal angina"]},ipf:{name:"idiopathic pulmonary fibrosis",label:"Idiopathic Pulmonary Fibrosis",include:["idiopathic pulmonary fibrosis","pulmonary fibrosis","fibrosing interstitial lung disease","fibrotic interstitial lung disease","idiopathic interstitial pneumonia","usual interstitial pneumonia"],exclude:["cystic fibrosis","systemic sclerosis","scleroderma","radiation"]},copd:{name:"chronic obstructive pulmonary disease",label:"Chronic Obstructive Pulmonary Disease",include:["chronic obstructive pulmonary","obstructive pulmonary disease","copd","emphysema","chronic bronchitis"],exclude:["subcutaneous emphysema","surgical emphysema"]},als:{name:"amyotrophic lateral sclerosis",label:"Amyotrophic Lateral Sclerosis",include:["amyotrophic lateral sclerosis","als","lou gehrig","motor neuron disease","motor neurone disease","motor neuron disorder"],exclude:["spinal muscular atrophy"]},sle:{name:"systemic lupus erythematosus",label:"Systemic Lupus Erythematosus",include:["lupus"],exclude:["cutaneous lupus","discoid lupus","drug induced lupus","lupus vulgaris","lupus pernio","neonatal lupus"]},ra:{name:"rheumatoid arthritis",label:"Rheumatoid Arthritis",include:["rheumatoid arthritis","felty"],exclude:["juvenile rheumatoid arthritis"]},cd:{name:"Crohn's disease",label:"Crohn's Disease",include:["crohn","inflammatory bowel disease"],exclude:["ulcerative colitis"]},ftd:{name:"frontotemporal dementia",label:"Frontotemporal Dementia",include:["frontotemporal","frontal lobe dementia","primary progressive aphasia","semantic dementia","pick disease","picks disease"],exclude:["niemann pick"]},psp:{name:"progressive supranuclear palsy",label:"Progressive Supranuclear Palsy",include:["progressive supranuclear palsy","progressive supranuclear paresis","steele richardson"],exclude:[]},vad:{name:"vascular dementia",label:"Vascular Dementia",include:["vascular dementia","multi infarct dementia","multiinfarct dementia","vascular cognitive impairment","binswanger"],exclude:["no dementia","without dementia"]},sjo:{name:"Sjögren's syndrome",label:"Sjögren's Syndrome",include:["sjogren"],exclude:[]}};function CS(t,a){return!!t.target}function ES({data:t,disease:a}){if(t.competition_reviewed&&!t.competition)throw new Error("Reviewed competition evidence is missing. Load the matching database release.");const s=t.competition_landscape;return s?r.jsx(wS,{evidence:s,disease:a,attempt:t.competition_attempt},`${s.gene_symbol}:${a?.code??"all"}`):r.jsxs("div",{className:"cl-reviewed",children:[r.jsx("p",{className:"cl-note",children:t.competition_attempt?.status==="failed"?"Competition review could not be completed.":"Competition review pending."}),r.jsx("h4",{children:"Clinical-stage programs & trials"}),r.jsx("p",{className:"cl-empty",children:"Source-mapped drug evidence is unavailable."})]})}function mr({headings:t,rows:a,firstColumnWidth:s}){const[o,c]=A.useState(0),u=Math.min(o,Math.max(0,Math.ceil(a.length/5)-1)),p=u*5,f=Math.min(p+5,a.length);return r.jsxs(r.Fragment,{children:[r.jsx("table",{className:"detail-table paginate-5",children:r.jsxs("tbody",{children:[t&&r.jsx("tr",{children:t.map((g,m)=>r.jsx("th",{style:m===0&&s!==void 0?{width:s}:void 0,children:g},g))}),a.map((g,m)=>r.jsx("tr",{style:m<p||m>=f?{display:"none"}:void 0,children:g},m))]})}),r.jsxs("div",{className:"tbl-pager",children:[r.jsx("button",{type:"button","aria-label":"Previous 5 rows",disabled:u===0,onClick:()=>c(u-1),children:"‹ Prev"}),r.jsx("button",{type:"button","aria-label":"Next 5 rows",disabled:f===a.length,onClick:()=>c(u+1),children:"Next ›"}),r.jsxs("span",{className:"tbl-pager-info",children:[a.length?p+1:0,"–",f," of ",a.length]})]})]})}const Qi=8;function SS({label:t,description:a}){const s=A.useId(),o=A.useRef(null),c=A.useRef(null),[u,p]=A.useState(!1);return A.useLayoutEffect(()=>{if(!u||!o.current||!c.current)return;const f=o.current.getBoundingClientRect(),g=c.current,m=Math.max(Qi,Math.min(f.left,window.innerWidth-g.offsetWidth-Qi)),x=f.bottom+Qi+g.offsetHeight<=window.innerHeight?f.bottom+Qi:Math.max(Qi,f.top-g.offsetHeight-Qi);g.style.left=`${m}px`,g.style.top=`${x}px`},[u]),A.useEffect(()=>{if(!u)return;const f=()=>p(!1),g=m=>{m.key==="Escape"&&f()};return window.addEventListener("scroll",f,!0),window.addEventListener("resize",f),window.addEventListener("keydown",g),()=>{window.removeEventListener("scroll",f,!0),window.removeEventListener("resize",f),window.removeEventListener("keydown",g)}},[u]),a?r.jsxs("span",{ref:o,onMouseEnter:()=>p(!0),onMouseLeave:()=>{o.current?.contains(document.activeElement)||p(!1)},children:[t," ",r.jsx("button",{type:"button",className:"profile-info-button","aria-label":`About ${t}`,"aria-describedby":u?s:void 0,onFocus:()=>p(!0),onBlur:()=>p(!1),onClick:()=>p(!0),children:"ⓘ"}),u&&ww.createPortal(r.jsx("span",{ref:c,id:s,role:"tooltip",className:"profile-info-tooltip",children:a}),document.body)]}):r.jsx(r.Fragment,{children:t})}const $n=t=>t==null||t===""?"—":Array.isArray(t)?t.join(", "):String(t),Sa=t=>t!=null&&t!=="";function gr({value:t,color:a}){return r.jsx("span",{className:`safety-badge badge-${a}`,children:$n(t)})}const jS={"Genetic Constraint (gnomAD)":"Genetic Constraint (gnomAD v4): how strongly natural selection has removed variants in this gene. Genes depleted of loss-of-function variants are dosage-sensitive, which can signal higher on-target toxicity risk if the gene is inhibited.","LOEUF Score":"LOEUF — Loss-of-function Observed/Expected Upper-bound Fraction (gnomAD v4). The upper bound of the 90% CI for observed ÷ expected loss-of-function variants. Lower = more constrained (≲0.35 strongly LoF-intolerant); higher (≳1) = LoF-tolerant.","LoF Observed/Expected":"Observed ÷ expected count of loss-of-function (protein-truncating) variants in gnomAD. Below 1 means fewer than expected — evidence of purifying selection / genetic constraint.","Missense O/E":"Observed ÷ expected count of missense variants in gnomAD. Below 1 indicates missense constraint.","Gene Essentiality (DepMap)":"Measures how gene disruption affects the viability of screened cancer cell lines in DepMap. More negative gene-effect scores indicate greater dependency; the dependent fraction is the share of screened lines with effect < −1. Cancer-cell dependency does not directly measure toxicity in healthy tissues. Unscreened genes remain unknown.","Mouse Phenotypes (MGI)":"Phenotypes recorded by Mouse Genome Informatics after genetic alteration of the mouse gene, grouped by phenotype class. These observations flag biological systems affected in mice; they do not directly predict the effects of a particular drug or establish human safety.","Known Safety Events":"Observed safety liabilities reported in the retained Open Targets sources, with their available study context. In-vitro assay endpoints such as ToxCast are listed separately because they are not observed adverse events. No recorded event does not establish safety.","Cancer Driver Status":"COSMIC annotations describing the gene’s role in cancer and cancer hallmarks it promotes or suppresses. These provide context for possible consequences of altering the target; absence of an annotation does not establish that the gene is safe to perturb.","Tissue Specificity":"How restricted normal-tissue RNA expression is across a balanced GTEx organ panel. Tau is calculated from log2(TPM + 1): values near 0 indicate broad expression and values near 1 indicate restricted expression. The panel uses the highest TPM among sub-tissues of each organ. Expression specificity alone does not establish a therapeutic safety margin.","Tissue Distribution — Vital Organs":"RNA expression in selected vital organs, measured as transcripts per million (TPM) in GTEx. The Risk labels are expression-based screening proxies, not measured toxicity: High above 5,000 TPM, Moderate above 1,000 through 5,000 TPM, and Low at or below 1,000 TPM. Low expression does not establish safety."};function ja({name:t}){return r.jsx(SS,{label:t,description:jS[t]})}function xr({value:t}){return r.jsx(r.Fragment,{children:t?.split(/\n\s*\n/).filter(Boolean).map((a,s)=>{if(a.startsWith("●")){const c=a.split("●").map(u=>u.trim()).filter(Boolean);return r.jsx("ul",{className:"safety-list",style:{marginTop:8},children:c.map((u,p)=>{const f=u.match(/^(.*?) \(([^()]*)\)$/);return r.jsxs("li",{children:[r.jsx("span",{className:"safety-icon",children:"●"}),f?f[1]:u,f&&r.jsxs(r.Fragment,{children:[" ",r.jsxs("span",{style:{color:"#888",fontSize:11},children:["(",f[2],")"]})]})]},p)})},s)}if(/^\d+ tissue\(s\) with high expression overall\.$/.test(a))return r.jsx("p",{style:{marginTop:6,fontSize:12,color:"#666"},children:a},s);const o=/^No (?:gnomAD|DepMap|mouse phenotype|cancer-driver|tissue (?:expression|distribution))/.test(a);return r.jsx("p",{className:o?"safety-na":"safety-interp",children:a},s)})})}function AS({value:t}){return r.jsx(r.Fragment,{children:String(t??"").split(/\n\s*\n/).filter(Boolean).map((a,s)=>{const o=a.match(/^(\d+) phenotype\(s\) observed across (\d+) phenotype class\(es\)\.$/);if(o)return r.jsxs("p",{style:{marginBottom:8},children:[r.jsx("strong",{children:o[1]})," phenotype(s) observed across"," ",r.jsx("strong",{children:o[2]})," phenotype class(es)."]},s);if(/^[⚠●]/.test(a)){const c=[...a.matchAll(/([⚠●])\s*([^⚠●]+)/g)];return r.jsx("ul",{className:"safety-list",children:c.map((u,p)=>r.jsxs("li",{children:[r.jsx("span",{className:"safety-icon",children:u[1]}),u[2].trim()]},p))},s)}return a.startsWith("Other phenotypes:")?r.jsx("p",{style:{marginTop:6,fontSize:12,color:"#666"},children:a},s):a.startsWith("MGI mortality/aging")?r.jsx("p",{className:"safety-interp",style:{color:"#b71c1c"},children:a},s):a.startsWith("No mouse phenotype data")?r.jsx("p",{className:"safety-na",children:a},s):r.jsx("p",{style:{marginBottom:8},children:a},s)})})}const Jt=(t,a)=>r.jsxs(r.Fragment,{children:[r.jsx("td",{style:{width:160},children:r.jsx(ja,{name:t})}),r.jsx("td",{children:a})]});function NS({data:t}){const a=t.target,s=Dy(t),o=t.expression.filter(p=>p.result_kind==="vital_organ_expression"&&typeof p.mean_expression=="number"&&Number.isFinite(p.mean_expression)).sort((p,f)=>String(p.tissue).localeCompare(String(f.tissue))),c=String(a.loeuf_summary??""),u=String(a.tissue_specificity_tau_summary??"");return r.jsxs(r.Fragment,{children:[s.constraint&&r.jsxs("div",{className:"safety-subsection","data-safety-section":"constraint",children:[r.jsx("h4",{children:r.jsx(ja,{name:"Genetic Constraint (gnomAD)"})}),s.constraint?r.jsx(mr,{rows:[...c?[Jt("LOEUF Score",r.jsx(gr,{value:c,color:c.includes("Highly")?"red":c.includes("Constrained")?"amber":"green"}))]:[],...typeof a.loss_of_function_observed_expected=="number"?[Jt("LoF Observed/Expected",a.loss_of_function_observed_expected.toFixed(3))]:[],...typeof a.missense_observed_expected=="number"?[Jt("Missense O/E",a.missense_observed_expected.toFixed(3))]:[]]}):null,r.jsx(xr,{value:a.genetic_constraint_summary})]}),s.essentiality&&r.jsxs("div",{className:"safety-subsection","data-safety-section":"essentiality",children:[r.jsx("h4",{children:r.jsx(ja,{name:"Gene Essentiality (DepMap)"})}),Sa(a.gene_essentiality)&&r.jsx(mr,{rows:[Jt("Essentiality",r.jsx(gr,{value:a.gene_essentiality,color:a.essentiality_coverage==="not_screened"||["Not screened","No essentiality call"].includes(String(a.gene_essentiality))?"neutral":a.gene_essentiality==="Non-essential"?"green":String(a.gene_essentiality).includes("Essential")?"red":"amber"})),...Sa(a.mean_gene_effect_summary)?[Jt("Mean Gene Effect",$n(a.mean_gene_effect_summary))]:[],...Sa(a.dependent_cell_line_fraction_summary)?[Jt("Dependent Fraction",$n(a.dependent_cell_line_fraction_summary))]:[]]}),r.jsx(xr,{value:a.gene_essentiality_summary})]}),s.mouse&&r.jsxs("div",{className:"safety-subsection","data-safety-section":"mouse",children:[r.jsx("h4",{children:r.jsx(ja,{name:"Mouse Phenotypes (MGI)"})}),r.jsx(AS,{value:a.mouse_phenotypes_summary})]}),s.events&&r.jsxs("div",{className:"safety-subsection","data-safety-section":"events",children:[r.jsx("h4",{children:r.jsx(ja,{name:"Known Safety Events"})}),r.jsx(rS,{narrative:a.safety_narrative,records:a.safety_liability_records})]}),s.driver&&r.jsxs("div",{className:"safety-subsection","data-safety-section":"driver",children:[r.jsx("h4",{children:r.jsx(ja,{name:"Cancer Driver Status"})}),Sa(a.cancer_driver_status)&&r.jsx(mr,{rows:[Jt("Status",r.jsx(gr,{value:a.cancer_driver_status,color:a.driver_annotation_state==="cancer_hallmarks"||a.driver_annotation_state==="cancer_role"||!a.driver_annotation_state&&/^Cancer Driver\b/.test(String(a.cancer_driver_status))?"amber":"neutral"})),...Sa(a.cancer_hallmarks_promoted)?[Jt("Promotes",$n(a.cancer_hallmarks_promoted))]:[],...Sa(a.cancer_hallmarks_suppressed)?[Jt("Suppresses",$n(a.cancer_hallmarks_suppressed))]:[]]}),r.jsx(xr,{value:a.cancer_driver_summary})]}),s.tissue&&r.jsxs("div",{className:"safety-subsection","data-safety-section":"tissue",children:[r.jsx("h4",{children:r.jsx(ja,{name:"Tissue Specificity"})}),u&&r.jsx(mr,{rows:[Jt("Tau Index",r.jsx(gr,{value:u,color:u.includes("Highly Specific")?"green":u.includes("Moderate")?"amber":"red"})),...Sa(a.highest_expression_tissue)?[Jt("Highest Expression",$n(a.highest_expression_tissue))]:[],...Sa(a.tissues_expressed_count)?[Jt("Tissues Expressed",$n(a.tissues_expressed_count))]:[]]}),r.jsx(xr,{value:a.tissue_specificity_summary})]}),s.vital&&r.jsxs("div",{className:"safety-subsection","data-safety-section":"vital",children:[r.jsx("h4",{children:r.jsx(ja,{name:"Tissue Distribution — Vital Organs"})}),o.length>0&&r.jsx(mr,{headings:["Organ","RNA Expression (TPM)","Risk"],rows:o.map(p=>r.jsxs(r.Fragment,{children:[r.jsx("td",{children:$n(p.tissue).replace(/^./,f=>f.toUpperCase())}),r.jsx("td",{children:typeof p.mean_expression=="number"?p.mean_expression.toLocaleString("en-US",{maximumFractionDigits:0}):$n(p.mean_expression)}),r.jsx("td",{children:r.jsx(gr,{value:p.risk_label,color:p.risk_label==="High"?"red":p.risk_label==="Moderate"?"amber":"green"})})]}))}),r.jsx(xr,{value:a.vital_organ_expression_summary})]})]})}function kS({value:t}){const{literature_labels:a,gap_labels:s,gap_references:o}=py(),c={...s,...a};return r.jsx(r.Fragment,{children:pE(t,c,o).map((u,p)=>u.href?r.jsx("a",{href:u.href,title:u.title,target:"_blank",rel:"noopener noreferrer",children:u.text},p):r.jsx(A.Fragment,{children:u.text},p))})}const Ex=(t,a,s)=>`${t} ${t===1?a:s}`;function Ly(t){const a=t?.withheld_counts,s=a?.gaps??0,o=a?.opportunities??0;return!s&&!o?null:`${[s?Ex(s,"gap","gaps"):"",o?Ex(o,"opportunity","opportunities"):""].filter(Boolean).join(" and ")} withheld pending reassessment: authored before the current evidence review, they assert a therapeutic direction or cite evidence that neither the current direction call nor the reviewed literature now supports, were corrected after primary-source review, or rest on a literature review invalidated by a retracted publication.`}function RS({review:t}){const a=Ly(t);return!a||!t?null:r.jsxs("div",{className:"go-withheld",children:[r.jsx("p",{className:"go-withheld-note",children:a}),t.reasons.length>0&&r.jsxs("details",{children:[r.jsx("summary",{children:"Recorded reasons"}),r.jsx("ul",{children:t.reasons.map(s=>r.jsx("li",{children:s},s))})]})]})}const zy="Cited single-cell differences are not statistically significant (q ≥ 0.05).",TS="Quoted single-cell values are from a superseded analysis; the current release differs by at most 0.2 log2FC, with the same direction and the same significance status.",DS="Some cited single-cell differences were not tested (filtered before multiple-testing correction), so no significance applies to them.",MS={nonsignificant_single_cell_values_unqualified:zy,untested_single_cell_values_unqualified:DS,superseded_value_minor_drift:TS};function OS(t){if(t.status!=="qualified")return[];const a=[...new Set(t.reasons.map(s=>MS[s]).filter(Boolean))];return a.length?a:[zy]}const LS={stale_value:"quoted value is not in the current differential-expression release",stale_adjusted_p:"quoted adjusted p differs from the current release",cell_type_mismatch:"quoted value belongs to a different cell type",significance_label_contradicted:"significance label contradicted by the stored adjusted p",significance_claimed_for_untested_value:"significance claimed for an untested value",strong_framing_on_nonsignificant:"strong wording for non-significant or untested differences",inflated_lung_tpm:"lung TPM is the non-TPM Open Targets value, not GTEx TPM",lung_tpm_exceeds_gtex_2x:"lung TPM differs from the GTEx lung TPM by more than 2x"};function zS(t){return t.length}function BS(t,a){const s=t.prose_claim_audit??[];return(t[a]??[]).map((o,c)=>({text:o,index:c})).filter(({text:o})=>typeof o=="string"&&o.trim()!=="").map(({text:o,index:c})=>{const u=s.find(f=>f.kind===a&&f.index===c);return u&&(u.text_length==null||u.text_length===zS(o))?{text:o,index:c,status:u.status,reasons:u.reasons??[]}:{text:o,index:c,status:"not_audited",reasons:[]}})}function FS(t){return{shown:t.filter(a=>a.status!=="withheld"),withheld:t.filter(a=>a.status==="withheld")}}function PS(t){return[...new Set(t.flatMap(s=>s.reasons))].map(s=>LS[s]).filter(s=>!!s).join("; ")}function qS(t){const a=t.length,s=PS(t);return`${a} ${a===1?"statement was":"statements were"} withheld because ${a===1?"its":"their"} quoted statistics are not supported by the current release${s?` (${s})`:""}.`}function Sx({title:t,profile:a,kind:s,className:o}){const{shown:c,withheld:u}=FS(BS(a,s));return r.jsxs("div",{children:[r.jsx("h4",{className:"go-sub",children:t}),r.jsx("ul",{className:o,children:c.map(p=>r.jsxs("li",{children:[r.jsx("span",{className:"bullet"}),r.jsx(kS,{value:p.text}),OS(p).map(f=>r.jsxs("span",{children:[" ",r.jsx("em",{className:"gap-qualifier",children:f})]},f))]},p.index))}),u.length>0&&r.jsx("p",{className:"cl-note gap-withheld-note",children:qS(u)})]})}function US({profiles:t,diseases:a}){return r.jsx(r.Fragment,{children:t.map(s=>{const o=a.find(u=>u.id===s.disease_id),c=o?Oy[o.profile_parameter??""]?.name||o.display_name:s.source_indication_key;return r.jsxs("div",{className:"go-ind-block",children:[r.jsxs("h3",{className:"go-disease",children:["In"," ",c.replace(/^./,u=>u.toUpperCase())]}),r.jsxs("div",{className:"two-col",children:[r.jsx(Sx,{title:"Key Gaps",profile:s,kind:"gaps",className:"gap-list"}),r.jsx(Sx,{title:"Opportunities",profile:s,kind:"opportunities",className:"gap-list opps"})]}),r.jsx(RS,{review:s.gaps_opportunities_review})]},s.id)})})}function GS({value:t,className:a}){return r.jsx(r.Fragment,{children:String(t??"").split(/\n\s*\n/).filter(Boolean).map((s,o)=>r.jsx("p",{className:a,children:s},o))})}function HS(t){const a=(t??"").split(/\n(?=\d+\. )/).filter(Boolean),s=[];for(const o of a){const c=o.match(/^\d+\. ([\s\S]*?)\nType: ([\s\S]*?)\nEvidence level: ([\s\S]*?)\nFinding: ([\s\S]*?)\nSource: ([\s\S]*?)\nCitations: ([\s\S]*)$/);if(!c)return null;s.push({biomarker:c[1],type:c[2],level:c[3],context:c[4],source:c[5]})}return s.length?s:null}function $S({profile:t,gene:a,code:s}){const o=HS(t.biomarker_findings);return o?r.jsxs(r.Fragment,{children:[r.jsx("p",{style:{fontSize:13,margin:"0 0 8px"},children:s==="dcm"?`Biomarkers for ${a} in dilated cardiomyopathy: curated guideline-cited biomarkers.`:`Curated clinical biomarkers linking ${a} to NSCLC, level-graded by CIViC (A strongest → E weakest).`}),r.jsxs("table",{style:{borderCollapse:"collapse",fontSize:13,width:"100%"},children:[r.jsx("thead",{children:r.jsx("tr",{children:["Biomarker","Type","Level","Context","Source"].map((c,u)=>r.jsx("th",{style:{textAlign:"left",borderBottom:"1px solid #ccc",padding:u===4?"3px 0":"3px 12px 3px 0"},children:c},c))})}),r.jsx("tbody",{children:o.map((c,u)=>r.jsxs("tr",{children:[r.jsx("td",{style:{padding:"3px 12px 3px 0"},children:c.biomarker}),r.jsx("td",{style:{padding:"3px 12px 3px 0"},children:c.type}),r.jsx("td",{style:{padding:"3px 12px 3px 0",whiteSpace:"nowrap"},children:c.level}),r.jsx("td",{style:{padding:"3px 12px 3px 0"},children:c.context}),r.jsx("td",{style:{padding:"3px 0",fontSize:12,color:"#666"},children:c.source})]},u))})]})]}):r.jsx(GS,{value:t.biomarker_findings||t.biomarker_summary})}const ni=(t,a="")=>t==null||t===""?a:String(t),pu=(t,a)=>t?/^\d{4}$/.test(t)?`${t} (month and day unknown)`:/^\d{4}-\d{2}$/.test(t)?`${t} (day unknown)`:t:a,IS=t=>Array.isArray(t)?t:[],VS={genetic_target:"Genetic perturbation of the target",selective_target_pharmacology:"Selective target pharmacology",target_dependence_test:"Compound plus a target-dependence test",nonselective_compound:"Nonselective compound",multicomponent_preparation:"Multi-component preparation",target_readout_only:"Target measured as a downstream readout",observational:"Observational measurement",not_assessable:"Perturbation not assessable"},YS={interventional_drug_outcome:"Treatment outcome in patients",trial_biomarker_substudy:"Biomarker sub-study within a trial",observational_cohort:"Observational cohort",tissue_or_biomarker:"Human tissue or biomarker",genetic_association:"Genetic association",animal_model:"Animal model",cell_or_biochemical:"Cell or biochemical",review_or_synthesis:"Review or synthesis",not_assessable:"Design not assessable"},ZS={fusion_driver_component:"Actionable fusion component",fusion_partner_domain:"Partner-owned fusion domain",fusion_level_only:"Fusion-level evidence"};function KS(t){const a=[VS[t.target_perturbation||""],YS[t.study_design||""],ZS[t.alteration_role||""]].filter(Boolean),s=[t.perturbed_entities?.length?`perturbed: ${t.perturbed_entities.join(", ")}`:"",t.measured_entities?.length?`measured: ${t.measured_entities.join(", ")}`:""].filter(Boolean).join(" · "),o=t.intervention_effect==="harmful"?"The reported treatment effect was harmful for patients.":"";return{pills:a,title:[s,o].filter(Boolean).join(" ")}}function QS(t){const a=t.target_disease_assessment,s={supports:"Supports target–disease link",context_only:"Context only",supporting_synthesis:"Supportive synthesis (not independent)",citation_mismatch:"Citation needs review",retracted:"Retracted — excluded",source_unavailable:"Source unavailable",null:"Null finding",mixed:"Mixed evidence",contradicts:"Contradictory evidence"},o=a?.status==="supports"&&a.target_specificity==="direct"&&a.disease_relevance==="direct"&&a.basis==="primary_source",c=a?.status==="supports"&&!o?"not_assessed":a?.status,u=a?.support_gate||null;return{label:s[c||""]||"Not assessed",rationale:c&&c!=="not_assessed"&&a?.rationale||"",pill:o?"positive":"missing",withheld:u?u.explanation:""}}const XS=["Flow cytometry","Single-cell RNA-seq","RNA-seq","CRISPR","RNAi / knockdown","Knockout","Cytotoxicity assay","IHC / staining","GWAS","Postmortem brain","Proteomics","Imaging"];function By(t){let a=t?.trim()||"";const s=[];for(;;){const o=XS.find(c=>a.endsWith(` ${c}`));if(!o)break;a=a.slice(0,-(o.length+1)).trimEnd(),s.unshift(o)}return{model:a==="—"?"":a,methods:s}}function jx(t){return Array.from(t,a=>{const s=a.toLowerCase();return s.length===a.length?s:a}).join("").replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/[‐-―−]/g,"-").replace(/\s/g," ")}function WS(t,a){if(!a)return-1;const s=jx(t),o=[a,a.replace(/\.$/,"")].filter((c,u,p)=>c&&p.indexOf(c)===u);for(const c of o)if(s.startsWith(jx(c))&&!/^\s*\|/.test(t.slice(c.length)))return c.length+(t[c.length]==="."?1:0);return-1}function JS(t){const a=ni(t.displayed_citation).trim(),s=t.publication?.title?.trim(),o=a.replace(/\s*(?:full text|abstract)\s+(?:peer-reviewed|preprint|mock grant proposal)(?:\s+PMID\s+\d+)?\s*$/,"");if(!o)return{title:s||"Untitled",metadata:""};const c=WS(o,s);if(c>=0)return{title:o.slice(0,c),metadata:o.slice(c).trim()};const u=[t.publication?.year,[...o.matchAll(/\b(?:19|20)\d{2}\b/g)].at(-1)?.[0]].filter(p=>p!=null);for(const p of u){const f=o.lastIndexOf(` ${p}`);if(f>=0)return{title:o.slice(0,f),metadata:o.slice(f+1)}}return{title:o,metadata:""}}function Yu({rows:t,broad:a=!1,reviewsOnly:s=!1}){t=t.filter(g=>!["target_not_confirmed","retracted"].includes(g.target_disease_assessment?.status||""));const[o,c]=A.useState(0),u=Math.min(o,Math.max(0,Math.ceil(t.length/5)-1)),p=u*5,f=Math.min(p+5,t.length);return!t.length&&!a?r.jsx("p",{style:{color:"#888",fontSize:13},children:"No qualifying studies."}):r.jsxs(r.Fragment,{children:[r.jsxs("table",{className:"lit-tier-table paginate-5",children:[s?r.jsxs("colgroup",{children:[r.jsx("col",{style:{width:"40%"}}),r.jsx("col",{style:{width:"60%"}})]}):a?r.jsxs("colgroup",{children:[r.jsx("col",{style:{width:"27%"}}),r.jsx("col",{style:{width:"14%"}}),r.jsx("col",{style:{width:"17%"}}),r.jsx("col",{style:{width:"16%"}}),r.jsx("col",{style:{width:"26%"}})]}):r.jsxs("colgroup",{children:[r.jsx("col",{style:{width:"34%"}}),r.jsx("col",{style:{width:"20%"}}),r.jsx("col",{style:{width:"46%"}})]}),r.jsx("thead",{children:r.jsxs("tr",{children:[r.jsx("th",{children:"Study"}),a&&!s&&r.jsx("th",{children:"Disease Context"}),!s&&r.jsx("th",{children:a?"Model / System":"Model / Population"}),a&&!s&&r.jsx("th",{children:"Perturbation / Treatment"}),r.jsx("th",{children:"Key Finding"})]})}),r.jsx("tbody",{children:t.map((g,m)=>{const x=g.publication,_=JS(g),R=IS(g.source_urls).find(O=>/^https?:\/\//i.test(O))||(x?.doi?`https://doi.org/${x.doi.trim()}`:x?.pmid?`https://pubmed.ncbi.nlm.nih.gov/${x.pmid.trim()}/`:void 0),T=/\bPMID\s+(\d+)\s*$/.exec(ni(g.displayed_citation))?.[1],U=QS(g),C=KS(g),z=g.target_disease_assessment?.source_access,Y=z==="unavailable"||z==="metadata_only",D=z?z==="full_text":g.evidence_source==="full_text",F=/\b(?:full text|abstract)\s+(peer-reviewed|preprint|mock grant proposal)(?:\s+PMID\s+\d+)?\s*$/.exec(ni(g.displayed_citation))?.[1],Z=F?F==="preprint":g.peer_reviewed===!1,B=By(g.model_or_population);return r.jsxs("tr",{className:"lit-tier-row",style:m<p||m>=f?{display:"none"}:void 0,children:[r.jsxs("td",{children:[R?r.jsx("a",{className:"lit-study-link",title:x?.publication_year_basis?[`First publication: ${pu(x.first_publication_date,"unknown")}`,`Online: ${pu(x.online_publication_date,"not recorded")}`,`Print: ${pu(x.print_publication_date,"not recorded")}`].join(" · "):void 0,href:R,target:"_blank",rel:"noopener",children:_.title}):_.title,r.jsx("div",{className:a?"lit-meta-line":void 0,style:a?void 0:{fontSize:11,color:"#888",marginTop:2},children:_.metadata}),!a&&r.jsxs("div",{className:"ft-badges",children:[r.jsx("span",{className:`ft-badge ${D?"ft-badge-full":"ft-badge-abs"}`,title:z==="full_text"?"Finding assessed against primary full text":z==="abstract"?"Finding assessed against the primary abstract; unverified full-text details are not assumed":Y?"The primary abstract or full text was unavailable for assessment":D?"Full text consulted for review":"From abstract/metadata",children:Y?"source unavailable":D?"full text":"abstract"}),F==="mock grant proposal"?r.jsx("span",{className:"ft-badge ft-badge-pre",title:"Mock grant proposal; not an empirical study or peer-reviewed publication",children:"mock grant proposal"}):Z?r.jsx("span",{className:"ft-badge ft-badge-pre",title:"Preprint (not peer-reviewed)",children:"preprint"}):r.jsx("span",{className:"ft-badge ft-badge-pr",title:"Peer-reviewed",children:"peer-reviewed"}),!R&&T&&r.jsxs("a",{className:"ft-badge ft-badge-id",href:`https://pubmed.ncbi.nlm.nih.gov/${T}/`,target:"_blank",rel:"noopener",title:"PubMed",children:["PMID ",T]})]})]}),a&&!s&&r.jsx("td",{children:r.jsx("span",{className:`lit-pill lit-pill-${g.reported_disease_context==="direct disease match"?"direct":"partial"}`,children:ni(g.reported_disease_context,"—")})}),!s&&r.jsx("td",{children:a?r.jsxs(r.Fragment,{children:[r.jsx(Yn,{children:B.model||"—"}),r.jsx("div",{children:B.methods.map(O=>r.jsx("span",{className:"lit-pill",children:O},O))})]}):r.jsx(Yn,{children:ni(g.model_or_population)})}),a&&!s&&r.jsx("td",{children:ni(g.perturbation,"—")}),r.jsxs("td",{children:[!s&&r.jsxs("div",{children:[r.jsx("span",{className:`lit-pill lit-pill-${U.pill}`,children:U.label}),C.pills.map(O=>r.jsx("span",{className:"lit-pill",title:C.title||void 0,children:O},O))]}),U.withheld&&r.jsxs("div",{className:"lit-support-withheld",children:["Assessed as supportive; not counted: ",U.withheld]}),g.key_finding&&["Not assessed","Retracted — excluded"].includes(U.label)&&r.jsx("em",{children:"Unverified retained finding: "}),g.key_finding&&U.label==="Citation needs review"&&r.jsx("em",{children:"Citation issue — finding not accepted: "}),r.jsx(Yn,{children:ni(g.key_finding,a?"—":"")})]})]},g.id)})})]}),r.jsxs("div",{className:a?"lit-tier-pager":"tbl-pager",children:[r.jsx("button",{type:"button","aria-label":"Previous 5 rows",disabled:u===0,onClick:()=>c(u-1),children:a?"Prev":"‹ Prev"}),a&&r.jsxs("span",{"aria-live":"polite",children:["Page ",u+1," of ",Math.max(1,Math.ceil(t.length/5))]}),r.jsx("button",{type:"button","aria-label":"Next 5 rows",disabled:f===t.length,onClick:()=>c(u+1),children:a?"Next":"Next ›"}),!a&&r.jsxs("span",{className:"tbl-pager-info","aria-live":"polite",children:[p+1,"–",f," of ",t.length]})]})]})}const hu=[["human_genetic_translational","Human genetics","Human genetics, clinical samples, biomarkers, patient-derived evidence, and human disease context."],["in_vivo","In vivo","Animal, transgenic, xenograft, PDX, organoid-derived, and other disease-model evidence."],["in_vitro","In vitro","Cellular, organoid, perturbation, assay, pathway, and mechanism-focused evidence."],["therapeutic_modality","Modality","Drug, antibody, ADC, CAR-T, small-molecule, or other interventional evidence."],["reviews_landscape","Reviews & landscape","Reviews, landscapes, and background papers that contextualize the target or disease."]];function ej(t,a){return!!t.literature_human_genetic_translational_score_summary||a.some(s=>s.tier==="human_genetic_translational"||s.tier==="therapeutic_modality")}function tj({summary:t,matches:a}){const s=/^(Tier \d+) (.+?) (\d+ papers\s*·\s*(?:Score|Support):.*)$/.exec(t);return s?r.jsxs(r.Fragment,{children:[r.jsx("span",{className:"lit-tier-badge",children:s[1]}),s[2],r.jsx("span",{className:"lit-tier-stat lit-tier-match",children:a===void 0?s[3]:`${a} match${a===1?"":"es"}`})]}):r.jsx(r.Fragment,{children:t})}function Ax(t,a){const s=new Map;for(const o of t){const c=a==="model_or_population"?By(o[a]).model:o[a]||"";for(const u of c.split(";").map(p=>p.trim()).filter(Boolean)){const p=s.get(u)||new Set;p.add(o.publication_id),s.set(u,p)}}return[...s].map(([o,c])=>({label:o,count:c.size})).sort((o,c)=>c.count-o.count||o.label.localeCompare(c.label))}function nj({rows:t,groupName:a}){const s=Ax(t,"model_or_population"),o=u=>/mouse|rat\b|animal|zebrafish|primate/i.test(u),c=[{label:"Cell Line",rows:s.filter(u=>!o(u.label))},{label:"Animal Model",rows:s.filter(u=>o(u.label))},{label:"Compound / Modality",rows:Ax(t,"perturbation")}];return c.some(u=>u.rows.length)?r.jsxs("details",{className:"lit-sub",name:a,children:[r.jsx("summary",{className:"lit-sub-header",children:"Model Systems and Modalities"}),r.jsx("div",{className:"lit-sub-body",children:c.filter(u=>u.rows.length).map(u=>r.jsxs("div",{style:{marginBottom:14},children:[r.jsxs("strong",{style:{fontSize:13},children:[u.label,":"]}),r.jsxs("table",{className:"lit-data-table",children:[r.jsx("thead",{children:r.jsxs("tr",{children:[r.jsx("th",{children:u.label}),r.jsx("th",{children:"Papers"})]})}),r.jsx("tbody",{children:u.rows.map(p=>r.jsxs("tr",{children:[r.jsx("td",{children:p.label}),r.jsx("td",{children:p.count})]},p.label))})]})]},u.label))})]}):null}function aj({profile:t,rows:a}){const[s,o]=A.useState(""),[c,u]=A.useState(new Set(["reviews_landscape"])),p=t.literature_source_indication||t.source_indication_key.toLowerCase(),f=(v,R)=>[v.publication.title,v.publication.year,v.displayed_citation,v.model_or_population,v.perturbation,v.key_finding,v.reported_disease_context,p].filter(T=>T!=null).join(" ").toLowerCase().includes(R),g=s.trim().toLowerCase(),m=g?a.filter(v=>f(v,g)):a,x=hu.filter(([v])=>m.some(R=>R.tier===v)).length,_=g?void 0:`lit-review-${t.id}`,w=v=>{o(v);const R=v.trim().toLowerCase();R&&u(new Set(a.filter(T=>f(T,R)).map(T=>T.tier)))};return r.jsxs("div",{className:"lit-review-card",id:`lit-review-${p}`,children:[r.jsxs("div",{className:"lit-review-head",children:[r.jsx("h2",{className:"lit-review-title",children:"Literature Review"}),r.jsx("span",{className:"lit-review-source",children:t.literature_source_summary})]}),r.jsxs("div",{className:"lit-review-body",children:[r.jsx("div",{className:"lit-score-grid",children:hu.slice(0,4).map(([v,R])=>{const T=a.filter(U=>U.tier===v);return T.length?r.jsxs("div",{className:"lit-score-badge",children:[r.jsxs("div",{className:"lit-score-label",children:[R," ",r.jsx("span",{className:"lit-info-icon",tabIndex:0,children:"i"})]}),r.jsx("div",{className:"lit-score-value",children:"Not assessed"}),r.jsx("div",{className:"lit-score-caption",children:"Target–disease support not assessed"}),r.jsxs("div",{className:"lit-score-tip",children:["Publication counts, citation counts and keyword matches do not establish target–disease support. ",T.length," retained papers in this tier."]})]},v):null})}),r.jsxs("div",{className:"lit-review-search-row",children:[r.jsx("input",{className:"lit-review-search",type:"text","aria-label":"Search papers across evidence tiers",placeholder:"Search papers across tiers - target, disease, model, compound, method, finding...",value:s,onChange:v=>w(v.target.value)}),r.jsx("span",{className:"lit-review-search-info","aria-live":"polite",children:g?`${m.length} match${m.length===1?"":"es"} across ${x} tier${x===1?"":"s"}`:""})]}),r.jsxs("div",{className:"lit-subsections","data-lit-search-active":g?"1":"0",children:[hu.map(([v,R,T])=>{const U=a.filter(Y=>Y.tier===v),C=m.filter(Y=>Y.tier===v),z=t[`literature_${v}_score_summary`];return U.length?r.jsxs("details",{className:"lit-sub lit-tier-panel",name:_,open:c.has(v),onToggle:Y=>{const D=Y.currentTarget.open;u(F=>{if(F.has(v)===D)return F;const Z=new Set(F);return D?Z.add(v):Z.delete(v),Z})},children:[r.jsx("summary",{className:"lit-sub-header",children:r.jsx(tj,{summary:z||R,matches:g?C.length:void 0})}),r.jsxs("div",{className:"lit-sub-body",children:[r.jsx("p",{style:{fontSize:13,color:"#555",lineHeight:1.6,margin:"0 0 14px"},children:T}),r.jsx("div",{style:{overflowX:"auto"},children:r.jsx(Yu,{rows:C,broad:!0,reviewsOnly:v==="reviews_landscape"},g)})]})]},v):null}),r.jsx(nj,{rows:a,groupName:_})]})]})]})}const Fy=[["human_genetics","Human genetics"],["patient_samples","Patient samples"],["in_vivo","In vivo"],["in_vitro","In vitro"]],ij={human_genetics:"Inherited variants and genetic associations. Somatic tumor variants appear under Patient samples.",patient_samples:"Human tissue, fluid, tumor-genomic and clinical observations or interventions.",in_vivo:"Animal experiments with a relevant disease or functional endpoint.",in_vitro:"Cellular and biochemical experiments with a relevant disease or functional endpoint."},dn=(t,a="")=>t==null||t===""?a:String(t),Nx=(t,a,s)=>t[`literature_${a}_assessment_status`]===Br?Tb:s?dn(t[`literature_${a}_score_caption`]):"Target–disease support not assessed",kx=(t,a,s=!1)=>{const o=t[`literature_${a}_score`],c=t[`literature_${a}_assessment_status`],u=c==="reviewed_partial";return t.literature_assessment_notice&&o!=null?s?`${o}/2`:`${o}/2 · ${u?"partial":"assessed"}`:c==="no_retained_studies"?"No curated studies retained":c===Br?"Reassessment required":u?"Unresolved sources":"Not assessed"},Py=(t,a)=>t.publications.filter(s=>s.evidence_origin==="published_profile"&&!["target_not_confirmed","retracted"].includes(s.target_disease_assessment?.status||"")&&(s.target_disease_profile_id?s.target_disease_profile_id===a.id:s.disease_id===a.disease_id)),qy=(t,a)=>Py(t,a).length>0||Fy.some(([s])=>a[`literature_${s}_assessment_status`]===Br);function sj({data:t,profiles:a}){return r.jsx(r.Fragment,{children:a.filter(s=>qy(t,s)).map(s=>{const o=s.literature_claim_policy_version===2,c=Py(t,s);if(c.sort((m,x)=>(typeof m.display_order=="number"?m.display_order:1/0)-(typeof x.display_order=="number"?x.display_order:1/0)),ej(s,c))return r.jsx(aj,{profile:s,rows:c},s.id);const u=m=>c.filter(x=>x.tier===m),p=Fy.filter(([m])=>u(m).length>0||s[`literature_${m}_assessment_status`]===Br),f=dn(s.literature_source_indication,t.diseases.find(m=>m.id===s.disease_id)?.profile_parameter||s.source_indication_key.toLowerCase()),g=c.filter(m=>m.tier==="reviews_landscape"||m.tier==="review");return r.jsxs("div",{className:"lit-review-card",id:`lit-review-${f}`,children:[r.jsxs("div",{className:"lit-review-head",children:[r.jsx("h2",{className:"lit-review-title",children:"Literature review"}),r.jsx("span",{className:"lit-review-source",children:dn(s.literature_source_summary)})]}),r.jsxs("div",{className:"lit-review-body",children:[r.jsx("div",{className:"lit-score-grid",children:p.map(([m,x])=>r.jsxs("div",{className:"lit-score-badge",children:[r.jsxs("div",{className:"lit-score-label",children:[x," ",r.jsx("span",{className:"lit-info-icon",tabIndex:0,children:"i"})]}),r.jsx("div",{className:"lit-score-value",children:kx(s,m,!0)}),r.jsxs("div",{className:"lit-score-caption",children:[s[`literature_${m}_assessment_status`]==="reviewed_partial"&&"Partial assessment. ",r.jsx(Yn,{children:Nx(s,m,o)}),Nx(s,m,o)?" ":"","(",dn(s[`literature_${m}_papers_reported`],String(u(m).length))," ","study entries; ",u(m).filter(_=>!_.target_disease_assessment||["not_assessed","citation_mismatch","source_unavailable"].includes(_.target_disease_assessment.status)).length," unresolved)"]}),r.jsxs("div",{className:"lit-score-tip",children:[r.jsx("strong",{children:"Literature-support proxy for this target and disease"}),r.jsx("div",{children:ij[m]}),r.jsx("div",{children:"2: multiple independent supporting groups; 1: one; 0: no direct support identified in the assessed studies. Partial means some sources remain unresolved. Shared cohorts count together. Context, mixed/null findings and narrative reviews add no positive groups. Patient associations do not establish causality or therapeutic efficacy. Unresolved sources are not negative evidence."})]})]},m))}),IE(s)&&r.jsx("p",{children:r.jsx("a",{href:"#summary",children:"View the therapeutic direction conclusion"})}),p.map(([m,x])=>r.jsxs("details",{className:"lit-tier-panel",open:!0,children:[r.jsxs("summary",{children:[r.jsx("strong",{children:x})," — "," ",kx(s,m)," ·"," ",dn(s[`literature_${m}_papers_reported`],String(u(m).length))," ","study entries"]}),r.jsx("p",{className:"lit-tier-interpretation",children:r.jsx("strong",{children:r.jsx("em",{children:r.jsx(Yn,{children:o?dn(s[`literature_${m}_extracted_interpretation`]):"Target–disease conclusion pending source verification."})})})}),o?dn(s[`literature_${m}_synthesis`])&&(dn(s[`literature_${m}_extracted_interpretation`])?r.jsxs("details",{className:"profile-evidence-details literature-narrative",children:[r.jsx("summary",{children:"Evidence synthesis and limitations"}),r.jsx("p",{children:r.jsx(Yn,{children:dn(s[`literature_${m}_synthesis`])})})]}):r.jsx("p",{children:r.jsx(Yn,{children:dn(s[`literature_${m}_synthesis`])})})):r.jsx("p",{children:"The retained findings have not been checked against their primary sources for this target and disease."}),r.jsx(Yu,{rows:u(m)})]},m)),g.length>0&&r.jsxs("details",{className:"lit-tier-panel",open:!0,children:[r.jsxs("summary",{children:[r.jsx("strong",{children:"Reviews & landscape"})," —"," ",dn(s.literature_reviews_landscape_papers_reported,String(g.length))," ","study entries"]}),r.jsx(Yu,{rows:g,reviewsOnly:!0})]})]})]},s.id)})})}const Uy=t=>(t.annotations||[]).filter(a=>a.annotation_kind==="reactome_pathway").sort((a,s)=>(a.display_order??1/0)-(s.display_order??1/0));function rj(){return r.jsxs(r.Fragment,{children:["Source:"," ",r.jsx("a",{href:"https://reactome.org/",target:"_blank",rel:"noopener",children:"Reactome"})," ","via"," ",r.jsx("a",{href:"https://platform.opentargets.org/",target:"_blank",rel:"noopener",children:"Open Targets"})," ","target.pathways."]})}function lj({data:t}){const a=Uy(t),s=new Map;for(const o of a){const c=o.top_level_area||"Other";s.set(c,[...s.get(c)||[],o])}return r.jsxs(r.Fragment,{children:[r.jsxs("div",{className:"ad-callout",children:[r.jsx("strong",{children:"Curated pathway membership."})," Reactome pathways this gene participates in. Membership is ",r.jsx("em",{children:"disease-agnostic"})," (the same across every disease) and reflects annotation breadth, not a disease-specific mechanism claim."]}),r.jsx("div",{className:"ad-card-grid",children:[["Reactome Pathways",t.target.reactome_pathway_count??a.length,"curated pathway memberships"],["Top-Level Areas",t.target.reactome_top_level_area_count??s.size,"distinct Reactome areas"]].map(([o,c,u])=>r.jsxs("div",{className:"ad-card",children:[r.jsx("div",{className:"ad-card-label",children:o}),r.jsx("div",{className:"ad-card-value",children:typeof c=="number"?c.toLocaleString():c}),r.jsx("div",{className:"ad-card-note",children:u})]},String(o)))}),[...s].map(([o,c])=>r.jsxs("div",{style:{marginBottom:14},children:[r.jsxs("div",{className:"ad-subsection-title",children:[o," ",r.jsxs("span",{style:{fontWeight:400,color:"#888",fontSize:".85em"},children:["(",c.length,")"]})]}),r.jsx("ul",{style:{margin:"4px 0 0 0",paddingLeft:20,lineHeight:1.7,fontSize:13},children:c.map(u=>r.jsxs("li",{children:[r.jsx("a",{href:u.pathway_url||`https://reactome.org/content/detail/${u.pathway_id}`,target:"_blank",rel:"noopener",children:u.pathway_name})," ",r.jsx("span",{style:{color:"#aaa",fontSize:".82em"},children:u.pathway_id})]},u.id))})]},o))]})}const fu=t=>typeof t=="number"&&Number.isFinite(t),Rx=t=>typeof t=="string"?t.match(/^(E-[A-Z]+-\d+)(?=\s|$)/)?.[1]:void 0,oj=(t,a)=>Math.abs(Math.log(t)-Math.log(a))<Math.log(1.1);function Gy(t,a){const s=Rx(t.study_id);return!!(s&&s===Rx(a.study_id)&&t.disease_id&&t.disease_id===a.disease_id&&t.contrast&&t.contrast===a.contrast&&fu(t.log2_fold_change)&&t.log2_fold_change===a.log2_fold_change&&fu(t.adjusted_p_value)&&t.adjusted_p_value>0&&fu(a.adjusted_p_value)&&a.adjusted_p_value>0&&oj(t.adjusted_p_value,a.adjusted_p_value))}function cj(t){return t.result_kind==="bulk_differential_expression"&&typeof t.study_id=="string"&&/^GSE5281(?=\s|$)/.test(t.study_id)&&t.contrast==="Alzheimer's disease vs normal (laser-captured cortical neurons, 6 regions)"}const Tx=t=>t.toExponential(2).replace(/(\.\d*?[1-9])0+e/,"$1e").replace(/\.0+e/,"e").replace("e+","e");function dj(t){const a=t.source_statistic?.trim()??"",s=a.match(/^combined -log10\(?P\)?\s+(\S+)$/i);if(s){const u=Number(s[1]);if(s[1]==="Inf"||u===1/0)return{label:"Combined P",value:"below source precision",detail:`${a}. The source reports an infinite log statistic; a finite P value cannot be recovered.`};if(Number.isFinite(u)&&u>=0){let p=Math.floor(-u),f=Number((10**(-u-p)).toPrecision(2));return f>=10&&(f/=10,p+=1),{label:"Combined P",value:`≈ ${f}e${p}`,detail:`${a}. Displayed as 10^(−source statistic), approximately because the retained statistic is rounded. This is the source combined P, not a newly calculated FDR.`}}}const o=a.match(/^global FDR\s+(\S+)$/i),c=o?Number(o[1]):t.adjusted_p_value;return c!=null&&Number.isFinite(c)&&c>=0&&c<=1?{label:"Adjusted P (FDR)",value:c===0?"0 (source-reported)":Tx(c),detail:`${a||`Adjusted P ${c}`}. Source-reported global adjusted P value; no new adjustment is applied.${c===0?" The source value does not provide a finite precision bound.":""}`}:t.p_value!=null&&Number.isFinite(t.p_value)&&t.p_value>=0&&t.p_value<=1?{label:"P",value:t.p_value===0?"0 (source-reported)":Tx(t.p_value),detail:`Source-reported P value: ${t.p_value}.`}:{label:"P value",value:"not available",detail:a||"No P value is recorded for this source row."}}const et=t=>t==null?"":String(t),rs=t=>typeof t=="number"&&Number.isFinite(t),_r=[["clinical","Clinical AD"],["amyloid","Amyloid / plaque"],["tau","Tau / NFT"],["global","Global pathology"],["other","Other"]];function Aa(t){const a=et(t.contrast).toLowerCase();return/cogdxad|clinical/.test(a)?"clinical":/amyloid|plaq/.test(a)?"amyloid":/nft|tau|braak|tangle/.test(a)?"tau":/global|^nrad$/.test(a)?"global":"other"}function Dx(t){const a=et(t.contrast),s=_r.find(([o])=>o===Aa(t))[1];return a.startsWith(s+" ")?a.slice(s.length+1):a}const uj=t=>(Array.isArray(t.source_urls)?t.source_urls:[]).filter(a=>/^https?:\/\//i.test(a));function ii(t){const a=et(t.reported_source);return a.startsWith("Mathys/Boix/Akay 2024 AD multiregion")?"Mathys/Boix/Akay 2024 AD multiregion":a.startsWith("ROSMAP AD/Aging Brain Atlas PFC")?"ROSMAP AD/Aging Brain Atlas PFC":a}function Mx({row:t,label:a}){const s=[...new Set(uj(t))],o=ii(t),c=o.startsWith("Mathys/Boix/Akay")?"Mathys/Boix/Akay 2024":o.startsWith("ROSMAP")?"Mathys lab ROSMAP 2023":o,u=et(t.reported_source).replace(o,"").replace(o,"").split(c+" dataset")[0].trim();return r.jsx(Zu,{name:o,citation:c,method:u,urls:s,label:a})}function Zu({name:t,citation:a,method:s,urls:o,label:c}){return r.jsxs("span",{className:"ad-atlas-ref",children:[o[0]?r.jsx("a",{className:"ad-atlas-ref-label",href:o[0],target:"_blank",rel:"noopener noreferrer",children:c||t}):r.jsx("span",{className:"ad-atlas-ref-label",tabIndex:0,children:c||t}),r.jsxs("span",{className:"ad-atlas-ref-pop",role:"tooltip",children:[r.jsx("strong",{children:t}),s,r.jsx("span",{children:o.map((u,p)=>r.jsxs("a",{href:u,target:"_blank",rel:"noopener noreferrer",children:[a," ",p===0?"dataset":p===1?"results":"source file"]},u))})]})]})}function pj(){return r.jsxs(r.Fragment,{children:["Sources:"," ",r.jsx(Zu,{name:"Mathys/Boix/Akay 2024 AD multiregion",citation:"Mathys/Boix/Akay 2024",method:"Rows are counted only when the source col_nm field is 1 or 2, meaning Nebula and MAST are significant in the same direction.",urls:["https://compbio.mit.edu/ad_multiregion/","https://personal.broadinstitute.org/cboix/multiregion/DEGs/AD_DEGs/"]}),","," ",r.jsx(Zu,{name:"ROSMAP AD/Aging Brain Atlas PFC",citation:"Mathys lab ROSMAP 2023",method:"Rows are counted when the source global adjusted P value (p_adj.glb) is <= 0.05.",urls:["https://compbio.mit.edu/ad_aging_brain/","https://github.com/mathyslab7/ROSMAP_snRNAseq_PFC/tree/main/Results/Differential_gene_expression_analysis"]})]})}function Ox({row:t}){const a=dj(t);return r.jsxs("span",{className:"ad-atlas-stat",title:a.detail,children:[r.jsx("span",{className:"ad-atlas-stat-label",children:a.label}),r.jsx("span",{className:"ad-atlas-stat-value",children:a.value})]})}const Lx=t=>{const a=rs(t.effect)?t.effect:Number(et(t.source_effect_text));return Number.isFinite(a)?a:0};function hj(t,a){const s=o=>{const c=et(o.source_statistic).match(/\s(\S+)$/)?.[1],u=c==="Inf"?1/0:Number(c||0);return Number.isNaN(u)?0:u};return Math.abs(Lx(a))-Math.abs(Lx(t))||(rs(t.adjusted_p_value)?t.adjusted_p_value:1)-(rs(a.adjusted_p_value)?a.adjusted_p_value:1)||s(a)-s(t)||ii(t).localeCompare(ii(a))}const fj=[["Source","Published atlas result table that supplied this row."],["Contrast","Disease or pathology contrast tested by the source, such as clinical AD, neuritic plaque, NFT, amyloid burden, or tau tangles."],["Cell type","Cell class in which the source called the gene differentially expressed."],["Region","Brain region tested by the source; allregions means the source-reported cross-region aggregate."],["Direction","Sign of the source-reported effect: up means higher with AD/pathology, down means lower with AD/pathology."],["Effect","Source-scale logFC-style effect size. Effects are not pooled across sources because scales differ."],["P value / FDR","Mathys: approximate combined P, converted from the retained −log10(P). ROSMAP: source-reported global adjusted P (FDR). Hover over a value for the original statistic."]];function mj({profile:t,rows:a}){const[s,o]=A.useState("all"),[c,u]=A.useState(""),[p,f]=A.useState(0),g=[...a].sort((C,z)=>_r.findIndex(([Y])=>Y===Aa(C))-_r.findIndex(([Y])=>Y===Aa(z))||(rs(C.display_order)&&rs(z.display_order)?C.display_order-z.display_order:0)),m=g.filter(C=>(s==="all"||s===Aa(C))&&[C.reported_source,C.contrast,C.cell_type,C.tissue,C.reported_direction,C.source_effect_text,C.source_statistic].map(et).join(" ").toLowerCase().includes(c.toLowerCase())),x=Math.min(p,Math.max(0,Math.ceil(m.length/5)-1)),_=a.length,w=new Map,v=new Set;for(const C of a){const z=et(C.cell_type);w.set(z,(w.get(z)||0)+1);const Y=ii(C);v.add(Y)}const R=a.filter(C=>C.reported_direction==="up").length,T=a.filter(C=>C.reported_direction==="down").length,U=[["DEG rows",_],["cell types",w.size],["sources",v.size],["max |effect|",rs(t.ad_atlas_max_absolute_effect)?t.ad_atlas_max_absolute_effect.toFixed(2):"—"],["direction",`${R} up / ${T} down`]];return r.jsxs(r.Fragment,{children:[r.jsxs("div",{className:"ad-atlas-compact",children:[r.jsx("div",{className:"ad-atlas-kpis",children:U.map(([C,z])=>r.jsxs("div",{className:"ad-atlas-kpi",children:[r.jsx("strong",{children:et(z)||"—"}),r.jsx("span",{children:C})]},String(C)))}),r.jsxs("div",{className:"ad-atlas-panel",children:[r.jsx("div",{className:"ad-atlas-panel-title",children:"Cell-type distribution"}),r.jsxs("div",{className:"ad-atlas-cell-list",children:[!w.size&&r.jsx("div",{className:"ad-atlas-empty",children:"No source-called atlas DEG rows found for this target."}),[...w.entries()].sort((C,z)=>z[1]-C[1]).slice(0,8).map(([C,z])=>r.jsxs("div",{className:"ad-atlas-cell-row",children:[r.jsx("div",{className:"ad-atlas-cell-name",title:C,children:C}),r.jsx("div",{className:"ad-atlas-cell-track",children:r.jsx("span",{className:"ad-atlas-cell-fill",style:{width:`${z/Math.max(_,1)*100}%`}})}),r.jsx("div",{className:"ad-atlas-cell-count",children:z})]},C))]})]}),r.jsxs("div",{className:"ad-atlas-panel",children:[r.jsx("div",{className:"ad-atlas-panel-title",children:"Top signals"}),r.jsxs("div",{className:"ad-atlas-signals",children:[!a.length&&r.jsx("div",{className:"ad-atlas-empty",children:"No significant published-atlas row is currently joined for this target. This should be read as unavailable evidence in the source table, not proof of no AD effect."}),[...a].sort(hj).slice(0,4).map(C=>r.jsxs("div",{className:"ad-atlas-signal",children:[r.jsx("span",{className:`ad-atlas-dir ${et(C.reported_direction)}`,children:et(C.reported_direction)})," ",r.jsx("strong",{children:et(C.cell_type)}),r.jsx("br",{}),Dx(C).replace(/\s+\([^)]*\)$/,"")," ·"," ",et(C.tissue)," · ",et(C.source_effect_text),r.jsx("br",{}),r.jsx(Ox,{row:C}),r.jsx("br",{}),r.jsx("span",{className:"ad-atlas-signal-source",children:r.jsx(Mx,{row:C,label:ii(C).startsWith("Mathys")?"Multiregion":ii(C).startsWith("ROSMAP")?"ROSMAP PFC":ii(C)})})]},C.id))]})]}),r.jsxs("div",{className:"ad-atlas-method",children:[r.jsx("p",{children:"Significant source results only; effect sizes are not directly comparable across atlases."}),r.jsxs("details",{className:"ad-atlas-method-details",children:[r.jsx("summary",{children:"Methods and statistics"}),r.jsxs("p",{children:["Mathys multiregion uses ",r.jsx("code",{children:"col_nm"})," calls requiring Nebula and MAST agreement; ROSMAP PFC uses global adjusted P (FDR) ≤ 5e-2. Effects are source-scale logFC-style values and are not pooled."]}),r.jsx("p",{children:"P values use scientific notation (for example, 5e-8 means 0.00000005). Mathys combined P is displayed as P ≈ 10^(−s), where s is the retained combined −log10(P) statistic; hover over a value to see that statistic. These are distinct from ROSMAP’s adjusted P values."})]})]})]}),a.length?r.jsxs("div",{className:"ad-atlas-details",children:[r.jsx("div",{className:"ad-atlas-theme-bar",children:[["all","All"],..._r].filter(([C])=>C==="all"||a.some(z=>Aa(z)===C)).map(([C,z])=>r.jsxs("button",{className:`ad-atlas-theme-chip${s===C?" active":""}`,onClick:()=>{o(C),f(0)},children:[z," ",r.jsx("span",{className:"ad-atlas-theme-count",children:C==="all"?a.length:a.filter(Y=>Aa(Y)===C).length})]},C))}),r.jsxs("div",{className:"ad-atlas-table-tools",children:[r.jsx("input",{className:"ad-atlas-search","aria-label":"Search published atlas source rows",placeholder:"Search source rows, contrast, cell type, region, statistic...",value:c,onChange:C=>{u(C.target.value),f(0)}}),r.jsxs("span",{className:"ad-atlas-search-info",children:[m.length," rows"]})]}),r.jsx("div",{style:{overflowX:"auto"},children:r.jsxs("table",{className:"ad-evidence-table ad-atlas-paged-table","aria-label":"Published AD atlas evidence",children:[r.jsx("thead",{children:r.jsx("tr",{children:fj.map(([C,z])=>r.jsx("th",{children:r.jsx("span",{className:"ad-th-help",title:z,"data-help":z,children:C})},C))})}),r.jsx("tbody",{children:g.map(C=>r.jsxs("tr",{className:"ad-atlas-row",hidden:!m.slice(x*5,x*5+5).includes(C),children:[r.jsx("td",{children:r.jsx(Mx,{row:C})}),r.jsxs("td",{title:et(C.contrast),children:[r.jsx("span",{className:`ad-atlas-theme-pill theme-${Aa(C)}`,children:_r.find(([z])=>z===Aa(C))[1]}),Dx(C)]}),r.jsx("td",{children:et(C.cell_type)}),r.jsx("td",{children:et(C.tissue)}),r.jsx("td",{children:r.jsx("span",{className:`ad-atlas-dir ${et(C.reported_direction)}`,children:et(C.reported_direction)})}),r.jsx("td",{children:et(C.source_effect_text)||"—"}),r.jsx("td",{children:r.jsx(Ox,{row:C})})]},C.id))})]})}),r.jsxs("div",{className:"ad-atlas-pager",children:[r.jsx("button",{disabled:x===0,onClick:()=>f(x-1),children:"Prev"}),r.jsxs("span",{children:["Page ",x+1," of"," ",Math.max(1,Math.ceil(m.length/5))]}),r.jsx("button",{disabled:(x+1)*5>=m.length,onClick:()=>f(x+1),children:"Next"})]})]}):r.jsx("div",{className:"ad-atlas-empty",children:"No source-called significant DEG row was found for this target in the fetched published atlas result tables. This is not evidence that the gene is unchanged in all AD datasets; it only reflects the currently joined source files and thresholds."})]})}const gj={RCC:"Renal cell carcinoma",MS:"Multiple sclerosis",IHD:"Ischemic heart disease",IPF:"Idiopathic pulmonary fibrosis",COPD:"COPD",ALS:"ALS",SLE:"Lupus (SLE)",RA:"Rheumatoid arthritis",CD:"Crohn's disease",SJO:"Sjögren's syndrome",FTD:"Frontotemporal dementia",VAD:"Vascular dementia",Autoimmune:"Ulcerative colitis",UC:"Ulcerative colitis",AD:"Alzheimer's disease",DCM:"Dilated cardiomyopathy",NSCLC:"NSCLC",PSP:"Progressive supranuclear palsy"},Re=t=>t==null?"":Array.isArray(t)?t.join(", "):String(t),Oe=t=>typeof t=="number"&&Number.isFinite(t),mu=(t,a=2)=>Oe(t)?t.toFixed(a):"—",Ro=(t,a=2)=>Oe(t)?`${t>=0?"+":""}${t.toFixed(a)}`:"—",zx=t=>t.replace(new RegExp("\\p{L}+","gu"),a=>a[0].toUpperCase()+a.slice(1).toLowerCase()),Mr=t=>Oe(t)?t===0?"0":Math.abs(t)<.001||Math.abs(t)>=1e3?t.toExponential(2).replace(/e([+-])(\d)$/,"e$10$2"):t.toFixed(4):"—",vp=t=>(Array.isArray(t)?t:[]).filter(a=>/^https?:\/\//i.test(a));function Er({href:t,children:a}){return t&&/^https?:\/\//i.test(t)?r.jsx("a",{href:t,target:"_blank",rel:"noopener noreferrer",children:a}):r.jsx(r.Fragment,{children:a})}function ts({label:t,value:a,note:s}){return r.jsxs("div",{className:"ad-card",children:[r.jsx("div",{className:"ad-card-label",children:t}),r.jsx("div",{className:"ad-card-value",children:a}),r.jsx("div",{className:"ad-card-note",children:s})]})}function Hy({headings:t,rows:a,name:s,className:o}){const[c,u]=A.useState(0),p=Math.min(c,Math.max(0,Math.ceil(a.length/5)-1)),f=p*5,g=Math.min(f+5,a.length);return r.jsxs(r.Fragment,{children:[r.jsx("div",{style:{overflowX:"auto"},children:r.jsxs("table",{className:`${o} paginate-5`,style:{width:"100%",borderCollapse:"collapse"},"aria-label":s,children:[r.jsx("thead",{children:r.jsx("tr",{children:t.map(m=>r.jsx("th",{className:o.includes("bde-table")&&["log2FC","padj","Significance"].includes(m)?"bde-num":o.includes("ea-table")&&["log2FC","Percentile","p-value"].includes(m)?"ea-num":void 0,children:m},m))})}),r.jsx("tbody",{children:a.map((m,x)=>r.jsx("tr",{hidden:x<f||x>=g,children:m},x))})]})}),r.jsxs("div",{className:"tbl-pager",children:[r.jsx("button",{"aria-label":`Previous ${s} 5 rows`,disabled:!p,onClick:()=>u(p-1),children:"‹ Prev"}),r.jsx("button",{"aria-label":`Next ${s} 5 rows`,disabled:g===a.length,onClick:()=>u(p+1),children:"Next ›"}),r.jsxs("span",{className:"tbl-pager-info",children:[f+1,"–",g," of ",a.length]})]})]})}function xj({data:t,rows:a}){const s=[...a].sort((p,f)=>(Oe(f.mean_expression)?f.mean_expression:-1)-(Oe(p.mean_expression)?p.mean_expression:-1)),o=Math.max(...a.map(p=>Oe(p.mean_expression)?p.mean_expression:0),0)||1,c=Re(t.target.tissue_specificity_tau_summary).match(/Tau\s+([\d.]+)\s*[—–-]\s*(.+)/),u=a.find(p=>p.tissue===t.target.highest_expression_tissue);return r.jsxs(r.Fragment,{children:[r.jsxs("div",{className:"ad-callout",children:[r.jsx("strong",{children:"Healthy baseline."})," Median expression across normal human organs (GTEx), independent of disease state — read alongside the disease-vs-normal single-cell section. Higher tissue specificity (Tau near 1) favours a narrower on-target safety footprint."]}),r.jsxs("div",{className:"ad-card-grid",children:[r.jsx(ts,{label:"Tissue Specificity (Tau)",value:c?Ct(Number(c[1])):"—",note:"0 = ubiquitous, 1 = tissue-restricted"}),r.jsx(ts,{label:"Specificity Class",value:c?.[2]||"—",note:"GTEx log2-TPM Tau category"}),r.jsx(ts,{label:"Top Tissue",value:Re(t.target.highest_expression_tissue).replaceAll("_"," ")||"—",note:u&&Oe(u.mean_expression)?`${u.mean_expression.toFixed(1)} TPM (median)`:"highest median expression"}),r.jsx(ts,{label:"Organs Expressed",value:Oe(t.target.tissues_expressed_count)?`${t.target.tissues_expressed_count}/${a.length}`:"—",note:"organs with detectable expression"})]}),r.jsx("div",{className:"ad-subsection-title",children:"Median expression by organ (healthy GTEx)"}),r.jsxs("div",{className:"gtex-caption",children:["Values are ",r.jsx("strong",{children:"median TPM"})," (transcripts per million); bar length is scaled to the highest organ."]}),r.jsx("div",{className:"gtex-grid",children:s.map(p=>r.jsxs("div",{className:"gtex-row",children:[r.jsx("span",{className:"gtex-organ",title:Re(p.tissue).replaceAll("_"," "),children:Re(p.tissue).replaceAll("_"," ")}),r.jsx("span",{className:"gtex-bar",children:r.jsx("i",{style:{width:`${Oe(p.mean_expression)&&p.mean_expression>0?Math.max(2,p.mean_expression/o*100).toFixed(1):0}%`}})}),r.jsx("span",{className:"gtex-val",children:Oe(p.mean_expression)?p.mean_expression.toLocaleString("en-US",{minimumFractionDigits:1,maximumFractionDigits:1}):"—"})]},p.id))})]})}const $y=t=>Re(t?.study_id).replace(/\s+(?:·\s*)?As of \d{4}-\d{2}(?:-\d{2})?\b.*$/,"").trim();function bj({rows:t}){return r.jsx(Hy,{name:"Bulk RNA differential expression",className:"cl-table bde-table",headings:["Disease","log2FC","padj","Significance","Direction","Accession","Contrast"],rows:t.map(a=>{const s=a.log2_fold_change,o=Oe(s)?s>0?"up":s<0?"down":"flat":"flat",c=$y(a),u=c.match(/^\S+/)?.[0]||"";return r.jsxs(r.Fragment,{children:[r.jsx("td",{style:{fontWeight:600},children:gj[Re(a.reported_context)]||Re(a.reported_context)}),r.jsx("td",{className:"bde-num",children:r.jsx("span",{className:`ad-atlas-dir ${o}`,children:Ro(s)})}),r.jsx("td",{className:"bde-num",children:Mr(a.adjusted_p_value)}),r.jsx("td",{className:"bde-num",children:Oe(a.adjusted_p_value)&&a.adjusted_p_value<.05?r.jsx("span",{className:"bde-sig",title:"padj < 0.05",children:"✓ sig"}):r.jsx("span",{className:"bde-nsig",children:Oe(a.adjusted_p_value)?"ns":"—"})}),r.jsx("td",{children:Re(a.reported_direction)||"—"}),r.jsxs("td",{style:{fontSize:".85em",color:"#555"},children:[r.jsx(Er,{href:vp(a.source_urls)[0],children:u}),r.jsx("br",{}),c.slice(u.length).trim()]}),r.jsx("td",{style:{fontSize:".82em",color:"#666"},children:Re(a.contrast)})]})})})}function yj({data:t,rows:a,diseaseId:s,bulkRows:o}){const c=t.diseases.find(p=>p.id===s),u=a.filter(p=>!s||p.disease_id===s);return r.jsxs(r.Fragment,{children:[r.jsxs("div",{className:"ad-callout",children:[r.jsx("strong",{children:"Per-experiment DE."})," Each row is one curated Expression Atlas contrast (disease vs control) reported by Open Targets, with its log2 fold-change, percentile rank and Benjamini–Hochberg adjusted p-value (FDR; Open Targets admits contrasts at FDR ≤ 0.05 and |log2FC| > 1). This is the evidence behind the dashboard ",r.jsx("em",{children:"RNA DE"})," score. Only the active disease is shown."]}),!u.length&&c&&r.jsxs("div",{className:"ind-empty-note",children:["No Expression Atlas differential expression is available for"," ",c.display_name," in the loaded sources. Other diseases’ data for this target is not shown here."]}),t.diseases.filter(p=>u.some(f=>f.disease_id===p.id)).map(p=>{const f=u.filter(x=>x.disease_id===p.id),g=new Map(f.map(x=>[x.id,o.find(_=>Gy(_,x))])),m=f.some(x=>g.get(x.id));return r.jsxs("div",{className:"ea-ind-block","data-ind":p.profile_parameter,style:{marginBottom:20},children:[r.jsxs("div",{className:"ad-subsection-title",children:[p.code==="UC"?"Ulcerative Colitis (legacy view key)":p.display_name," ",r.jsxs("span",{style:{fontWeight:400,color:"#888",fontSize:".85em"},children:["(",f.length," experiment",f.length===1?"":"s",")"]})]}),r.jsx(Hy,{name:`${p.code} Expression Atlas`,className:"cl-table ea-table",headings:["Experiment","Contrast","Source disease","Confidence","log2FC","Percentile","FDR (adjusted p)",...m?["Bulk padj"]:[]],rows:f.map(x=>r.jsxs(r.Fragment,{children:[r.jsx("td",{style:{whiteSpace:"nowrap",fontWeight:600},children:r.jsx(Er,{href:vp(x.source_urls)[0],children:Re(x.study_id)||"—"})}),r.jsx("td",{style:{fontSize:".86em",color:"#555"},children:Re(x.contrast)}),r.jsx("td",{children:Re(x.source_disease_label)}),r.jsx("td",{children:Re(x.source_confidence)||"—"}),r.jsx("td",{className:"ea-num",children:r.jsx("span",{className:`ad-atlas-dir ${Oe(x.log2_fold_change)?x.log2_fold_change>0?"up":x.log2_fold_change<0?"down":"flat":"flat"}`,children:Ro(x.log2_fold_change)})}),r.jsx("td",{className:"ea-num",children:Re(x.source_percentile)||"—"}),r.jsx("td",{className:"ea-num",title:Re(x.source_statistic)||void 0,children:Mr(x.adjusted_p_value)}),m&&r.jsx("td",{className:"ea-num",title:$y(g.get(x.id)),children:Mr(g.get(x.id)?.adjusted_p_value)})]}))}),m&&r.jsx("p",{className:"gtex-caption",children:"Matching bulk results are shown once here. Bulk padj is the same Atlas download’s adjusted p-value; hover for bulk source details."})]},p.id)})]})}function _j({profile:t,rows:a,diseaseCode:s}){const o=_p[s],c=a.filter(D=>D.result_kind==="single_cell_expression"&&(D.condition!=null||Oe(D.percent_expressing)||Oe(D.mean_expression))),u=a.filter(D=>D.result_kind==="single_cell_differential_expression"||D.result_kind==="single_cell_expression"&&D.condition==null&&Oe(D.log2_fold_change)),p=Re(t.single_cell_control_label),f=Re(t.single_cell_disease_label),g=!!(o?.normal_only||o?.tumor_only),m=D=>D.condition??(o?.normal_only?p:o?.tumor_only?f:""),x=[...new Set(c.map(m))].sort((D,F)=>(D===p?0:D===f?1:2)-(F===p?0:F===f?1:2)),_=[...new Set(c.map(D=>Re(D.cell_type)))],w=(o?.dotplot_cell_types||[]).filter(([D])=>_.includes(D)).map(D=>[...D]),v=D=>Math.max(...c.filter(F=>F.cell_type===D&&Oe(F.percent_expressing)).map(F=>F.percent_expressing),-1),R=D=>c.find(F=>F.cell_type===D)?.display_order??1/0;for(const D of _.filter(F=>!w.some(([Z])=>Z===F)).sort((F,Z)=>R(F)-R(Z)||v(Z)-v(F)||F.localeCompare(Z)))w.length<16&&w.push([D,zx(D)]);const T=Math.max(...c.map(D=>Oe(D.mean_expression)?D.mean_expression:0),.001),C=[...c.filter(D=>m(D)===(o?.normal_only?p:f))].filter(D=>Oe(D.percent_expressing)).sort((D,F)=>F.percent_expressing-D.percent_expressing||Re(D.cell_type).localeCompare(Re(F.cell_type)))[0],z=o?.column_groups||[],Y=D=>w.map(([F,Z])=>{const B=c.find(ge=>ge.cell_type===F&&m(ge)===D),O=B?.percent_expressing,j=B?.mean_expression,k=Oe(O)?6+Math.sqrt(Math.max(0,O)/100)*24:6,H=Oe(j)?Math.max(0,Math.min(1,j/T)):0,ne=Oe(j)?`rgb(${Math.round(254-75*H)},${Math.round(232-199*H)},${Math.round(200-175*H)})`:"#ddd";return r.jsxs("div",{className:"ad-dot-cell",children:[r.jsx("div",{className:"ad-dot-name",title:Z,children:Z}),r.jsx("div",{className:"ad-dot",title:`${F}: ${Oe(O)?O.toFixed(1)+"%":"—"} expressing; mean among expressing cells ${mu(j)}`,style:{width:`${k.toFixed(1)}px`,height:`${k.toFixed(1)}px`,background:ne}}),r.jsx("div",{className:"ad-dot-pct",children:Oe(O)?O.toFixed(1)+"%":"—"}),r.jsxs("div",{className:"ad-dot-mean",children:["mean ",mu(j)]})]},F)});return r.jsxs(r.Fragment,{children:[r.jsxs("div",{className:"ad-meta-strip",children:[t.scientific_validity?.single_cell_de?.de_status==="withheld_method"&&r.jsx("p",{className:"ad-source-note",children:"Historical differential expression is withheld pending a verified genome-wide donor-aware reanalysis. RNA detection measurements remain separate."}),r.jsxs("span",{children:[r.jsx("strong",{children:"Region:"})," ",Re(t.single_cell_region)]}),[["control",p],["disease",f]].filter(([,D])=>x.includes(D)).map(([D,F])=>r.jsxs("span",{children:[r.jsxs("strong",{children:[F,":"]})," ",F," cells:"," ",Oe(t[`single_cell_${D}_cell_count`])?t[`single_cell_${D}_cell_count`].toLocaleString("en-US"):"—",Oe(t[`single_cell_${D}_donor_count`])&&` / ${t[`single_cell_${D}_donor_count`]} donors`]},D)),r.jsxs("span",{children:[r.jsxs("strong",{children:[o?.source.census===!1?"Dataset":"Census",":"]})," ",Re(t.single_cell_census_version||t.single_cell_dataset)||"—"]})]}),(o?.normal_only||o?.tumor_only)&&o.baseline_note&&r.jsxs("div",{className:"ad-callout",style:{borderLeft:"3px solid #b5651d",background:"#fbf3e9"},children:[r.jsx("strong",{children:"Source scope:"})," ",o.baseline_note]}),r.jsxs("div",{className:"ad-card-grid",children:[C&&r.jsx(ts,{label:o?.normal_only?`Top normal ${o.tissue_noun||""} cell type`:`Top ${s} cell type`,value:zx(Re(C.cell_type)),note:`${mu(C.percent_expressing,1)}% expressing`}),z.map(D=>{const F=t[D.profile_column];return typeof F!="number"||!Number.isFinite(F)?null:r.jsx(ts,{label:D.card_label||D.display,value:typeof F=="number"&&Number.isFinite(F)?`${F.toFixed(1)}%`:"—",note:D.card_note||"pct expressing"},D.display)})]}),r.jsx("div",{className:"ad-subsection-title",children:"Cell Type Expression Profile"}),r.jsxs("div",{className:"ad-callout",children:[r.jsx("strong",{children:"Interpretation:"})," ",Re(t.single_cell_expression_method).split(/Interpretation:\s*/).at(-1)]}),g?r.jsx("div",{className:"ad-dotplot",children:Y(x[0]||"")}):r.jsx("div",{className:"ad-dot-matrix",children:x.map(D=>r.jsxs("div",{className:"ad-dot-row",children:[r.jsx("div",{className:`ad-dot-condition ${D===p?"ad-condition-normal":D===f?"ad-condition-ad":"ad-condition-other"}`,children:D}),r.jsx("div",{className:"ad-dot-row-cells",children:Y(D)})]},D))}),r.jsxs("div",{className:"ad-legend",children:[r.jsxs("span",{className:"ad-key-group",children:[r.jsx("strong",{children:"Dot size:"})," % cells expressing"," ",[10,40,70,100].map(D=>r.jsxs(A.Fragment,{children:[r.jsx("span",{className:`ad-size-dot s${D}`}),D,"%"]},D))]}),r.jsxs("span",{className:"ad-key-group",children:[r.jsx("strong",{children:"Dot color:"})," mean expression ",r.jsx("span",{children:"low"}),r.jsx("span",{className:"ad-color-ramp"}),r.jsx("span",{children:"high"})]}),!g&&r.jsxs("span",{className:"ad-key-group",children:[r.jsxs("span",{children:[r.jsx("span",{className:"ad-key-swatch ad-key-normal"}),p]}),r.jsxs("span",{children:[r.jsx("span",{className:"ad-key-swatch ad-key-ad"}),f]})]})]}),!(o?.normal_only||o?.tumor_only)&&(u.length>0||!!t.single_cell_de_unavailability)&&r.jsxs(r.Fragment,{children:[r.jsxs("div",{className:"ad-subsection-title",children:["Differential Expression — ",f," vs ",p]}),u.length?r.jsxs(r.Fragment,{children:[r.jsx("div",{className:"ad-de-grid",children:w.map(([D,F])=>{const Z=u.find(H=>H.cell_type===D)||u.find(H=>H.cell_type===F);if(!Z)return null;const B=Z.log2_fold_change,O=Z.adjusted_p_value,j=Oe(O)?O<=.05?"FDR significant":"Not FDR significant":"FDR significance unavailable",k=Oe(O)?O<=.001?"***":O<=.01?"**":O<=.05?"*":"":"";return r.jsxs("div",{className:`ad-de-chip ${Oe(B)?B>0?"ad-de-up":B<0?"ad-de-down":"ad-de-flat":"ad-de-flat"}${k?" ad-de-significant":""}`,title:`${F}: log2 fold-change ${Ro(B,3)}; adjusted p-value ${Mr(O)}; ${j}`,children:[r.jsx("span",{className:"ad-de-name",children:F}),r.jsxs("span",{className:"ad-de-value",children:["Log2FC ",Ro(B),k]}),r.jsx("span",{className:"ad-de-pvalue",children:Oe(O)?`Adjusted p = ${Mr(O)}`:"Adjusted p unavailable"}),r.jsx("span",{className:"ad-de-significance",children:j})]},D)})}),r.jsxs("div",{className:"ad-de-legend",children:[r.jsxs("span",{children:[r.jsx("span",{className:"ad-key-swatch ad-key-up"}),"Positive log",r.jsx("sub",{children:"2"}),"FC"]}),r.jsxs("span",{children:[r.jsx("span",{className:"ad-key-swatch ad-key-down"}),"Negative log",r.jsx("sub",{children:"2"}),"FC"]}),r.jsxs("span",{children:[r.jsx("span",{className:"ad-key-swatch ad-key-ns"}),"Zero log2FC; — means unavailable"]}),r.jsxs("span",{children:[r.jsx("strong",{children:"*"})," padj ≤ 0.05"]}),r.jsxs("span",{children:[r.jsx("strong",{children:"**"})," padj ≤ 0.01"]}),r.jsxs("span",{children:[r.jsx("strong",{children:"***"})," padj ≤ 0.001"]}),r.jsx("span",{children:"Adjusted p: Benjamini–Hochberg FDR"})]}),r.jsx("div",{className:"ad-method-note",children:Re(t.single_cell_de_method).startsWith("Log2")?r.jsxs(r.Fragment,{children:["Log",r.jsx("sub",{children:"2"}),Re(t.single_cell_de_method).slice(4)]}):Re(t.single_cell_de_method)}),r.jsxs("div",{className:"ad-analysis-note",children:[r.jsx("strong",{children:"Differential expression:"})," ",Re(t.single_cell_de_interpretation).replace(/^Differential expression:\s*/,"")]})]}):r.jsx("div",{className:"ad-empty-analysis",children:Re(t.single_cell_de_unavailability)||`No donor-aware pseudobulk differential-expression table has been joined for ${f}. Differential expression is unavailable; it is not inferred from dot-plot percent-expression values.`})]}),r.jsx("div",{className:"ad-limitations",children:Re(t.single_cell_limitations).split(/(?=Expression profile:|Differential expression:|Cell composition:)/).filter(D=>!D.trim().startsWith("Cell composition:")).map((D,F)=>r.jsxs(A.Fragment,{children:[F>0&&r.jsx("br",{}),D.includes(":")?r.jsxs(r.Fragment,{children:[r.jsx("strong",{children:D.slice(0,D.indexOf(":")+1)}),D.slice(D.indexOf(":")+1)]}):D]},F))}),r.jsxs("div",{className:"ad-source-note",children:[o?.source.census&&t.single_cell_census_version?`Census version: ${Re(t.single_cell_census_version)}. `:"",o?.expression_method||(o?`Source: ${o.source.label}; ${o.source_note_tissue||""}.`:""),u.length>0&&" Donor-aware DE uses the matched source-derived pseudobulk table."]})]})}function vj(t,a){const s=[],o=t.expression.filter(g=>!a||g.disease_id===a),c=t.expression.filter(g=>g.result_kind==="baseline_tissue_expression");c.length&&s.push({id:"expression-baseline",title:"Baseline Tissue Expression",source:r.jsxs(r.Fragment,{children:["Source: GTEx median TPM (balanced organ panel) via"," ",r.jsx(Er,{href:"https://platform.opentargets.org/",children:"Open Targets baseline expression"}),"."]}),content:r.jsx(xj,{data:t,rows:c})});const u=o.filter(g=>g.result_kind==="bulk_differential_expression"&&!cj(g)),p=o.filter(g=>g.result_kind==="expression_atlas"),f=u.filter(g=>!p.some(m=>Gy(g,m)));(u.length||p.length)&&s.push({id:"rna-expression-atlas",title:"Differential Expression",source:r.jsx(r.Fragment,{children:"Disease vs control; experiments, contrasts and sources are listed below."}),content:r.jsxs(r.Fragment,{children:[p.length>0&&r.jsxs(r.Fragment,{children:[r.jsx("h3",{children:"Expression Atlas"}),r.jsxs("p",{className:"gtex-caption",children:["Source: ",r.jsx(Er,{href:"https://platform.opentargets.org/",children:"Open Targets Platform"})," ","— per-experiment Expression Atlas evidence."]}),r.jsx(yj,{data:t,rows:p,diseaseId:a,bulkRows:u})]}),f.length>0&&r.jsxs(r.Fragment,{children:[r.jsx("h3",{children:p.length?"Additional bulk analyses":"Bulk analyses"}),r.jsxs("p",{className:"gtex-caption",children:["Sources are listed per row. Adjusted p < 0.05 is marked significant.",p.length>0&&" These results use different studies, contrasts or analyses from the Atlas rows above."]}),r.jsx(bj,{rows:f})]})]})});for(const g of t.profiles.filter(m=>!a||m.disease_id===a)){const m=t.diseases.find(R=>R.id===g.disease_id),x=m?.code||g.source_indication_key,_=_p[x],w=o.filter(R=>R.disease_id===g.disease_id);w.some(R=>R.result_kind==="single_cell_expression")&&s.push({id:`${m?.profile_parameter||x.toLowerCase()}-cellxgene`,title:`Expression in ${_?.region_title||Re(g.single_cell_region)} (${_?.source.assay_label||"single-cell / nucleus RNA-seq"})`,source:r.jsxs(r.Fragment,{children:["Source:"," ",r.jsx(Er,{href:vp(g.single_cell_source_urls)[0],children:_?.source.label||Re(g.single_cell_source).replace(/^Source:\s*/,"")})]}),content:r.jsx(_j,{profile:g,rows:w,diseaseCode:x},g.id)});const v=w.filter(R=>R.result_kind==="regional_cell_type_expression");x==="AD"&&v.length>0&&s.push({id:"ad-published-atlas",title:"Published AD Atlas DEG Evidence",source:r.jsx(pj,{}),content:r.jsx(mj,{profile:g,rows:v})})}return s}const wj=t=>typeof t=="string"?t:"";function Cj(t,a){return wj(t.therapeutic_hypothesis).match(/^(Mechanism [—–] .+?) Sources:/)?.[1]||`Mechanism — ${a}`}const ai=t=>typeof t=="number"&&Number.isFinite(t),gu=(t,a=3)=>ai(t)?t.toFixed(a):"—",Ej="Sources: cBioPortal, DepMap, GTEx",Sj=t=>t.genetics.some(a=>a.result_kind==="somatic_mutation"&&a.reported_context==="NSCLC")||t.profiles.some(a=>a.source_indication_key==="NSCLC"&&ai(a.depmap_dependency_nsclc)),Bx={borderCollapse:"collapse",fontSize:13,marginBottom:6},xu={fontSize:12,color:"#555",margin:0};function Fx({count:t}){return r.jsxs("div",{className:"tbl-pager",children:[r.jsx("button",{disabled:!0,children:"‹ Prev"}),r.jsx("button",{disabled:!0,children:"Next ›"}),r.jsxs("span",{className:"tbl-pager-info",children:["1–",t," of ",t]})]})}function jj({data:t,diseaseId:a}){const s=t.profiles.find(f=>f.source_indication_key==="NSCLC"&&(!a||f.disease_id===a));if(!s)return null;const o=s.scientific_validity?.gtex_lung_tpm,c=["LUAD","LUSC","NSCLC (pooled)"],u=t.genetics.filter(f=>f.result_kind==="somatic_mutation"&&f.disease_id===s.disease_id).sort((f,g)=>c.indexOf(String(f.somatic_cohort))-c.indexOf(String(g.somatic_cohort))),p=[["NSCLC dependency (−median Chronos)",ai(s.depmap_dependency_nsclc)?Ct(s.depmap_dependency_nsclc):"—"],["Selective dependency (window-aware)",ai(s.depmap_selectivity_nsclc)?Ct(s.depmap_selectivity_nsclc):"—"],["NSCLC cell lines",gu(s.depmap_screened_cell_line_count,0)]];return r.jsxs(r.Fragment,{children:[u.length>0&&r.jsxs(r.Fragment,{children:[r.jsx("h3",{style:{margin:"0 0 6px"},children:"Somatic mutation frequency (TCGA)"}),r.jsxs("table",{className:"paginate-5",style:Bx,children:[r.jsx("thead",{children:r.jsx("tr",{children:["Cohort","% mutated","mutated / sequenced"].map((f,g)=>r.jsx("th",{style:{textAlign:g?"right":"left",borderBottom:"1px solid #ccc",padding:g?"3px 0 3px 12px":"3px 12px 3px 0"},children:f},f))})}),r.jsx("tbody",{children:u.map(f=>r.jsxs("tr",{style:f.somatic_cohort==="NSCLC (pooled)"?{fontWeight:600}:void 0,children:[r.jsx("td",{children:String(f.somatic_cohort)}),r.jsxs("td",{style:{textAlign:"right"},children:[gu(f.somatic_mutation_percent,1),"%"]}),r.jsx("td",{style:{textAlign:"right"},children:String(f.somatic_mutated_total||"—")})]},f.id))})]}),r.jsx(Fx,{count:u.length}),r.jsx("p",{style:xu,children:"Sequenced TCGA LUAD + LUSC PanCancer Atlas samples (luad/lusc_tcga_pan_can_atlas_2018_sequenced). Raw frequency, not adjusted for gene length, tumour mutation burden or background mutation rate; not driver evidence. Source: cBioPortal."})]}),ai(s.depmap_dependency_nsclc)&&r.jsxs(r.Fragment,{children:[r.jsx("h3",{style:{margin:"10px 0 6px"},children:"DepMap lung-lineage dependency"}),r.jsx("table",{className:"paginate-5",style:Bx,children:r.jsx("tbody",{children:p.map(([f,g])=>r.jsxs("tr",{children:[r.jsx("td",{style:{padding:"2px 12px 2px 0"},children:f}),r.jsx("td",{style:{textAlign:"right"},children:g})]},f))})}),r.jsx(Fx,{count:p.length}),r.jsxs("p",{style:xu,children:[s.depmap_pan_essential===!0?r.jsxs(r.Fragment,{children:[r.jsx("b",{style:{color:"#b5651d"},children:"pan-essential"})," (broadly required across lineages → poor therapeutic window)."," "]}):s.depmap_pan_essential===!1?"not pan-essential (lineage-restricted dependency). ":"","Median Chronos gene effect across DepMap NSCLC lines vs pan-cancer background; selectivity = dependency × (1 − fraction of screened lines dependent). Source: DepMap Public 24Q4 (figshare 27993248)."]})]}),ai(s.gtex_lung_max_tpm)&&o?.status==="measured"&&o.unit&&r.jsxs(r.Fragment,{children:[r.jsx("h3",{style:{margin:"10px 0 6px"},children:"Normal lung expression (GTEx)"}),r.jsxs("p",{style:{fontSize:13,margin:"0 0 4px"},children:["Median lung expression ",r.jsxs("b",{children:[s.gtex_lung_max_tpm<.05?"< 0.05":gu(s.gtex_lung_max_tpm,1)," ",o.unit]}),ai(s.gtex_lung_expression)?` (percentile ${Ct(s.gtex_lung_expression)} across targets)`:"","."]}),r.jsxs("p",{style:xu,children:["Normal-tissue RNA level, not protein abundance or a toxicity result; high normal-lung expression can indicate on-target/on-tissue risk. Source: ",o.source,o.source_as_of?` (retrieved ${o.source_as_of})`:"","."]})]})]})}const Aj=`
@font-face { font-family: "DieGrotesk"; src: url("/fonts/DieGrotesk-Regular.otf") format("opentype"); font-weight: 400; font-style: normal; font-display: swap; }
@font-face { font-family: "Signifier"; src: url("/fonts/Signifier-Regular.otf") format("opentype"); font-weight: 400; font-style: normal; font-display: swap; }
@font-face { font-family: "Signifier"; src: url("/fonts/Signifier-RegularItalic.otf") format("opentype"); font-weight: 400; font-style: italic; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-300.woff2") format("woff2"); font-weight: 300; font-style: normal; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-400.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-500.woff2") format("woff2"); font-weight: 500; font-style: normal; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-600.woff2") format("woff2"); font-weight: 600; font-style: normal; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-700.woff2") format("woff2"); font-weight: 700; font-style: normal; font-display: swap; }

* { margin: 0; padding: 0; box-sizing: border-box; }
body {
  font-family: "DieGrotesk", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  background: #F7F6F2; color: #2A2622; font-size: 15px; line-height: 1.7;
}
/* The sticky header shrinks on scroll; scroll anchoring compensating for that
   reflow yanks scrollY and causes a strong flicker on slow scroll. Disable it. */
html, body { overflow-anchor: none; }
a { color: #0561B5; text-decoration: none; }
a:hover { color: #004B95; text-decoration: underline; }

/* Top bar */
.top-bar {
  background: #fff; border-bottom: 1px solid #E3E1D8;
  padding: 10px 48px; display: flex; align-items: center; gap: 16px;
}
.top-bar .brand {
  font-family: "Signifier", serif; font-size: 16px;
  color: inherit; text-decoration: none;
}
.top-actions {
  display: flex; align-items: center; gap: 8px;
}
.profile-nav-btn {
  border: 1px solid #CFCCC2; background: #fff; color: #59544A;
  border-radius: 5px; cursor: pointer; display: inline-flex;
  align-items: center; justify-content: center; gap: 6px;
  height: 28px; padding: 5px 12px; font-size: 12px;
  font-weight: 600; white-space: nowrap; text-decoration: none;
  transition: border-color 0.15s, color 0.15s, background 0.15s;
}
.profile-nav-btn:hover {
  border-color: #A39A2E; color: #2A2622; background: #FAFBE6;
  text-decoration: none;
}
.profile-nav-btn svg {
  width: 14px; height: 14px; stroke: currentColor; fill: none;
  flex: 0 0 auto;
}

/* Hero */
.hero {
  background: #F5F6D8; border-left: 4px solid #75a025;
  padding: 40px 48px; transition: padding 0.25s;
}
.hero h1 {
  font-family: "Signifier", serif; font-size: 36px;
  color: #2A2622; margin-bottom: 6px; transition: font-size 0.25s;
}
.hero h1 span {
  font-family: "DieGrotesk", sans-serif; font-weight: 300;
  font-size: 20px; color: #6B6558; display: block; margin-top: 4px;
  transition: all 0.25s;
}
.hero-ids {
  font-size: 13px; color: #6B6558; margin-top: 8px;
  transition: opacity 0.25s;
}
.hero-ids a { color: #0561B5; }
.hero-ids .sep { margin: 0 6px; color: #CBC8BE; }

/* Summary banner */
.summary-banner {
  background: #fff; border-bottom: 1px solid #E3E1D8;
  padding: 18px 48px; transition: padding 0.25s;
}
.summary-tags { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.tag {
  display: inline-block; padding: 4px 14px; border-radius: 20px;
  font-size: 12px; font-weight: 500; border: 1.5px solid transparent;
  white-space: nowrap;
}
.tag.highlight { color: #A39A2E; border-color: #A39A2E; background: rgba(197,185,70,0.08); }
.tag.green { color: #468503; border-color: #468503; background: rgba(46,125,50,0.08); }
.tag.blue { color: #0561B5; border-color: #0561B5; background: rgba(26,82,118,0.08); }
.tag.amber { color: #BE7404; border-color: #BE7404; background: rgba(133,100,4,0.08); }
.tag.red { color: #c0392b; border-color: #c0392b; background: rgba(192,57,43,0.08); }
.tag.dark { color: #fff; background: #2A2622; border-color: #2A2622; }
.tag.cov { color: #556; border-color: #c9cdd4; background: rgba(90,100,120,0.06); cursor: default; }
.tag.cov.thin { color: #b45309; border-color: #e7b782; background: rgba(180,83,9,0.08); }
/* Two-axis header tags. Disease evidence and developability are NEVER averaged into one
   number, so they get two visually distinct tags, each with its own coverage; the rank comes
   from the disease-evidence axis only and says so. */
.tag.axis { cursor: default; font-variant-numeric: tabular-nums; }
.tag.axis .ax-v { font-weight: 700; }
.tag.axis .ax-cov { opacity: 0.75; }
.tag.axis.dis { color: #0f5f52; border-color: #6fb3a1; background: rgba(15,95,82,0.07); }
.tag.axis.dev { color: #4a5568; border-color: #bcc3cd; background: rgba(74,85,104,0.06); }
/* Thin coverage: the axis mean rests on few metrics. Dashed, so the axis colour survives. */
.tag.axis.thin { border-style: dashed; }
/* Nothing measured on this axis — must not look like a low score. */
.tag.axis.na {
  color: #9B9487; border-color: #D8D6CC; border-style: dashed;
  background: #F7F6F2; font-style: italic;
}

/* Description section */
.desc-section {
  display: grid; grid-template-columns: 1fr;
  gap: 24px; padding: 24px 48px;
  background: #fff; border-bottom: 1px solid #E3E1D8;
}
.desc-section h3 {
  font-family: "Signifier", serif; font-size: 16px;
  color: #3B372F; margin-bottom: 6px;
}
.desc-section p { font-size: 14px; color: #4A453C; line-height: 1.7; }

/* Section nav */
.section-nav {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 12px; padding: 24px 48px;
}
.nav-card {
  background: #fff; border: 1px solid #E3E1D8; border-radius: 14px;
  padding: 14px 16px; display: flex; align-items: center; gap: 12px;
  text-decoration: none; color: inherit;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.nav-card:hover {
  border-color: #A39A2E; box-shadow: 0 2px 8px rgba(197,185,70,0.15);
  text-decoration: none;
}
.nav-icon {
  width: 36px; height: 36px; border: 1.5px solid #A39A2E;
  border-radius: 50%; display: flex; align-items: center;
  justify-content: center; font-size: 14px; flex-shrink: 0;
}
.nav-label { font-size: 14px; font-weight: 500; }

/* Content area & sections */
.content-area { padding: 0 48px 60px; }
.hl-summary {
  background: #fff; border: 1px solid #E3E1D8; border-radius: 16px;
  overflow: hidden; margin-bottom: 0;
}
.hl-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.hl-table th {
  background: #EFEEE7; padding: 10px 20px; text-align: left;
  font-weight: 600; color: #59544A; font-size: 12px;
  text-transform: uppercase; letter-spacing: 0.5px;
  border-bottom: 2px solid #E3E1D8;
}
.hl-table td { padding: 10px 20px; border-bottom: 1px solid #EEEDE6; color: #3B372F; }
.hl-table tr:last-child td { border-bottom: none; }
.hl-table tr.hl-highlight td { background: #F5F6D8; font-weight: 500; }
/* Compact profile tables — tighten the vertical rhythm across EVERY section table
   (overrides each table class's per-cell padding via higher specificity). Many
   tables had ~10px top/bottom padding + 1.5-1.7 line-height, making rows far too
   tall; halve it for a denser, more scannable read. Horizontal padding is kept. */
.content-area .section-body td,
.content-area .section-body th { padding-top: 3px; padding-bottom: 3px; line-height: 1.2; }
.content-area .section-body .gv-sub { line-height: 1.2; }
/* Hug content: every section data-table sizes to its columns instead of stretching to
   full width (which left large dead horizontal gaps + forced needless text wrapping).
   max-width keeps wide tables (e.g. Known Drugs, min-width:900px) inside the container. */
.content-area .section-body table { width: auto; max-width: 100%; }

.section {
  background: #fff; border: 1px solid #E3E1D8; border-radius: 16px;
  margin-top: 32px; overflow: hidden; scroll-margin-top: 20px;
}
.section-header {
  background: #F5F6D8; border-left: 4px solid #75a025;
  border-bottom: 1px solid #E0DEC4;
  padding: 20px 32px; display: flex; align-items: center;
  gap: 12px;
}
.section-header h2 {
  font-family: "Signifier", serif;
  font-size: 22px; font-weight: 400; color: #2A2622;
}
.section-header h2 a { color: inherit; text-decoration: none; }
.section-header h2 a:hover { color: inherit; text-decoration: none; }
.section-header h2 a::after {
  content: " #"; font-family: "DieGrotesk", sans-serif;
  font-size: 14px; font-weight: 400; color: transparent; transition: color 0.15s;
}
.section-header h2 a:hover::after { color: #A39A2E; }
.s-source {
  margin-left: auto; font-size: 12px; color: #8B8477;
  flex-shrink: 0; text-align: right;
}
.s-source a { color: #9B9487; text-decoration: underline; }
.section-body { padding: 28px 32px; }

/* Collapsible target-profile sections */
.section-header[data-collapsible="1"]:hover { filter: brightness(0.97); }
.section-header[data-collapsible="1"] { cursor: pointer; }
.section-header[data-collapsible="1"] .collapse-arrow {
  margin-left: 12px; font-size: 14px; color: #0279EE;
  user-select: none; transition: transform .2s ease;
  display: inline-block; flex: 0 0 auto;
}
.section-header[data-collapsible="1"][aria-expanded="true"] .collapse-arrow {
  transform: rotate(90deg);
}
.section-header[data-collapsible="1"]:focus {
  outline: 2px solid rgba(117, 160, 37, 0.35);
  outline-offset: -2px;
}

/* Score grid */
.score-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 14px;
}
.score-card {
  background: #F7F6F2; border-radius: 12px; padding: 16px;
  text-align: center; border: 1px solid #E3E1D8;
}
.sc-label {
  font-size: 11px; text-transform: uppercase; letter-spacing: 0.8px;
  color: #8B8477; margin-bottom: 8px; font-weight: 500;
}
.sc-value { font-size: 22px; font-weight: 700; }
.sc-value.high { color: #468503; }
.sc-value.moderate { color: #BE7404; }
.sc-value.low { color: #c0392b; }
.sc-value.na { color: #9B9487; }
.scorecard-variant[hidden] { display: none; }

/* Detail table & TP table */
.detail-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.detail-table th, .detail-table td {
  padding: 10px 16px; text-align: left;
  border-bottom: 1px solid #EEEDE6;
}
.detail-table th {
  font-weight: 600; color: #59544A; background: #EFEEE7; width: 200px;
}
.detail-table tr:last-child td, .detail-table tr:last-child th { border-bottom: none; }
.tp-table td { vertical-align: top; }
.tp-cat {
  background: #EFEEE7; font-weight: 600; color: #59544A;
  writing-mode: vertical-lr; transform: rotate(180deg);
  text-align: center; padding: 12px 8px; font-size: 12px;
  letter-spacing: 1px; text-transform: uppercase;
  border-right: 2px solid #E3E1D8; width: 36px;
}

/* Tractability grid */
.tract-grid {
  display: grid; grid-template-columns: repeat(4, 1fr);
  gap: 16px; margin-top: 20px;
}
.tract-col h4 {
  font-size: 14px; font-weight: 600; color: #3B372F;
  padding-bottom: 8px; margin-bottom: 10px;
  border-bottom: 2px solid #E3E1D8;
}
.tract-item {
  display: flex; align-items: center; gap: 8px;
  padding: 6px 0; font-size: 13px; color: #3B372F;
}
.check { color: #468503; font-weight: 700; font-size: 15px; }
.cross { color: #B8B4A8; font-weight: 400; font-size: 15px; }
/* Not measured / not assessed — must never look like a measured negative. */
.unknown { color: #9B9487; font-weight: 400; font-size: 15px; }
.tract-item.is-unknown { color: #8B8477; }
/* "Not assessed" values (missing source coverage), visibly distinct from a
   measured result — see audit #3 (absence was rendering as "None"). */
.not-assessed { color: #9B9487; font-style: italic; }

/* "no data for the active indication" note (Genetics / Expression Atlas /
   Genebass). Shown instead of another disease's block — see audit #1/#2. */
.ind-empty-note {
  background: #F7F6F2; border: 1px dashed #d8d8d0; border-radius: 8px;
  padding: 12px 16px; font-size: 13px; color: #777; margin: 4px 0 8px;
}

/* Two-column layout */
.two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; }
.gap-list { list-style: none; }
.gap-list li {
  position: relative; padding: 8px 0 8px 20px;
  font-size: 14px; line-height: 1.7;
  border-bottom: 1px solid #EFEEE7;
}
.gap-list li:last-child { border-bottom: none; }
.gap-list .bullet {
  position: absolute; left: 0; top: 12px;
  width: 8px; height: 8px; border-radius: 50%;
  background: #A39A2E;
}
.gap-list.risks .bullet { background: #c0392b; }
.gap-list.opps .bullet { background: #468503; }
.gap-list.experiments .bullet { background: #CC2FB2; }
.next-steps { margin-top: 24px; border-top: 1px solid #E6E4DB; padding-top: 16px; }
.next-steps-sub {
  font-size: 13px; font-weight: 600; color: #59544A;
  text-transform: uppercase; letter-spacing: 0.3px;
  margin-bottom: 8px; margin-top: 0;
}

/* Conclusion box */
.conclusion {
  background: #F5F6D8; border-left: 4px solid #A39A2E;
  padding: 16px 20px; border-radius: 0 8px 8px 0;
  font-size: 14px; line-height: 1.7; margin-bottom: 24px;
}
.conclusion strong { color: #A39A2E; font-weight: 600; }

/* Evidence bars */
.evidence-bars { display: flex; flex-direction: column; gap: 10px; }
.ev-bar-row { display: flex; align-items: center; gap: 12px; }
.ev-bar-label {
  width: 160px; font-size: 13px; font-weight: 500;
  color: #59544A; text-align: right; flex-shrink: 0;
}
.ev-bar-track {
  flex: 1; height: 20px; background: #EEEDE6;
  border-radius: 4px; overflow: hidden;
}
.ev-bar-fill { height: 100%; border-radius: 4px; transition: width 0.3s; }
.ev-bar-fill.high { background: linear-gradient(90deg, #A39A2E, #75a025); }
.ev-bar-fill.moderate { background: linear-gradient(90deg, #E4E58C, #A39A2E); }
.ev-bar-fill.low { background: #E3E1D8; }
.ev-bar-val { width: 50px; font-size: 13px; font-weight: 600; color: #3B372F; }
.ot-link { margin-top: 20px; font-size: 13px; }

/* Expression grid (placeholder for future HPA data) */
.expr-group { margin-bottom: 20px; }
.expr-group:last-child { margin-bottom: 0; }
.expr-group-label {
  font-size: 12px; font-weight: 600; color: #8B8477;
  text-transform: uppercase; letter-spacing: 0.5px;
  margin-bottom: 8px;
}
.expr-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.expr-cell {
  display: flex; align-items: center;
  padding: 7px 14px; border-radius: 8px;
  font-size: 13px; font-weight: 500; color: #4A453C;
  border: 1px solid #E3E1D8; background: #F7F6F2;
}
.expr-cell.bg-not-detected { background: #EEEDE6; border-color: #D8D6CC; color: #9B9487; font-weight: 400; }
.expr-cell.bg-detected { background: #dfe8f5; border-color: #b8c8e0; }
.expr-cell.bg-low { background: #fce4e4; border-color: #e8c0c0; }
.expr-cell.bg-medium { background: #fef3d0; border-color: #e8d8a0; }
.expr-cell.bg-high { background: #e2f0d5; border-color: #b8d8a3; }
.expr-legend {
  display: flex; gap: 14px; flex-wrap: wrap;
  margin-top: 16px; padding-top: 12px;
  border-top: 1px solid #EEEDE6;
  font-size: 12px; color: #8B8477;
}
.expr-legend-item { display: flex; align-items: center; gap: 5px; }
.expr-legend-swatch {
  width: 16px; height: 16px; border-radius: 4px;
  display: inline-block; flex-shrink: 0;
}

/* Known Drugs section */
.kd-summary-bar { font-size: 12px; color: #8B8477; padding: 8px 0 12px; }
.kd-summary-bar strong { color: #6B6558; font-weight: 600; }
.kd-clinical-context { margin-top: 12px; font-size: 12px; color: #6B6558; }
.kd-clinical-context > summary { cursor: pointer; }
.kd-context-group { margin-top: 10px; }
.kd-context-group ul { margin: 4px 0 0; padding-left: 20px; }
.kd-wrap { overflow-x: auto; }
.kd-table {
  width: 100%; border-collapse: collapse; font-size: 13px; min-width: 900px;
}
.kd-table th {
  text-align: left; padding: 10px 12px; background: #EFEEE7;
  font-weight: 600; color: #59544A; font-size: 12px;
  border-bottom: 2px solid #E3E1D8; white-space: nowrap;
}
.kd-table td {
  padding: 9px 12px; border-bottom: 1px solid #EEEDE6;
  color: #3B372F; vertical-align: top; line-height: 1.5;
}
.kd-table tr:last-child td { border-bottom: none; }
.kd-table tr:nth-child(even) { background: #F7F6F2; }
a.kd-drug-link {
  color: #0561B5; text-decoration: none; font-weight: 500;
  border-bottom: 1px dotted #0561B5;
}
a.kd-drug-link:hover { border-bottom-style: solid; }
a.kd-disease-link { color: #4596C9; text-decoration: none; }
a.kd-disease-link:hover { text-decoration: underline; }
.kd-phase {
  display: inline-block; padding: 2px 10px; border-radius: 10px;
  font-size: 11px; font-weight: 600; white-space: nowrap;
}
.kd-phase-0 { background: #EEEDE6; color: #8B8477; }
.kd-phase-1 { background: #fce4ec; color: #c62828; }
.kd-phase-2 { background: #fff3e0; color: #e65100; }
.kd-phase-3 { background: #e3f2fd; color: #0561B5; }
.kd-phase-4 { background: #e8f5e9; color: #468503; }
.kd-st-active    { color: #468503; }
.kd-st-completed { color: #0561B5; }
.kd-st-terminated{ color: #c62828; }
.kd-st-withdrawn { color: #8B8477; }
.kd-source-link {
  font-size: 11px; color: #0561B5; text-decoration: none; white-space: nowrap;
}
.kd-source-link:hover { text-decoration: underline; }
.kd-empty { padding: 24px; text-align: center; color: #9B9487; font-style: italic; }
.kd-active-empty {
  padding: 16px 18px; margin: 10px 0; border: 1px solid #E3E1D8;
  border-radius: 8px; background: #F7F6F2; color: #6B6558; font-size: 13px;
}
.kd-pag {
  display: flex; align-items: center; justify-content: flex-end;
  gap: 12px; padding: 10px 12px; font-size: 12px; color: #8B8477;
  border-top: 1px solid #EEEDE6;
}
.kd-pag select {
  padding: 3px 6px; border: 1px solid #D8D6CC; border-radius: 4px;
  font-size: 12px; color: #59544A; background: #fff; cursor: pointer;
}
.kd-pag-info { white-space: nowrap; }
.kd-pag button {
  background: none; border: 1px solid #D8D6CC; border-radius: 4px;
  padding: 2px 8px; cursor: pointer; color: #59544A; font-size: 12px;
}
.kd-pag button:hover { background: #EFEEE7; }
.kd-pag button:disabled { opacity: 0.3; cursor: default; }

/* Safety section */
.safety-list { list-style: none; }
.safety-list li {
  padding: 8px 0 8px 28px; position: relative;
  border-bottom: 1px solid #EFEEE7; font-size: 14px;
}
.safety-list li:last-child { border-bottom: none; }
.safety-icon { position: absolute; left: 0; top: 8px; font-size: 14px; }
.safety-clean {
  padding: 20px; text-align: center; background: #f0f8e8;
  border-radius: 8px; color: #468503; font-weight: 500;
}
.safety-subsection {
  margin-bottom: 24px; padding: 16px; background: #F7F6F2;
  border-radius: 8px; border-left: 3px solid #B8B4A8;
}
.safety-subsection h4 {
  font-size: 14px; font-weight: 600; margin-bottom: 10px;
  color: #3B372F; text-transform: uppercase; letter-spacing: 0.3px;
}
.safety-badge {
  display: inline-block; padding: 3px 10px; border-radius: 12px;
  font-size: 12px; font-weight: 600; line-height: 1.4;
}
.badge-green { background: #e8f5e9; color: #468503; }
.badge-amber { background: #fff8e1; color: #f57f17; }
.badge-red { background: #ffebee; color: #c62828; }
.badge-neutral { background: #EFEEE7; color: #59544A; }
.safety-interp {
  margin-top: 8px; font-size: 13px; color: #59544A;
  line-height: 1.5; font-style: italic;
}
.safety-na {
  font-size: 13px; color: #9B9487; font-style: italic;
}

/* Genebass Burden Tests section */
.gb-block { margin-bottom: 24px; }
.gb-block:last-child { margin-bottom: 0; }
.gb-disease-title {
  font-family: "Signifier", serif; font-size: 16px;
  color: #3B372F; margin-bottom: 14px; padding-bottom: 6px;
  border-bottom: 1px solid #E3E1D8;
}
.gb-table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 8px; }
.gb-table th {
  text-align: left; padding: 8px 12px; background: #f0efe6;
  font-weight: 600; font-size: 11px; text-transform: uppercase;
  letter-spacing: 0.5px; color: #6B6558; border-bottom: 2px solid #d8d5c8;
}
.gb-table td {
  padding: 8px 12px; border-bottom: 1px solid #E3E1D8;
  font-variant-numeric: tabular-nums;
}
.gb-table tr:last-child td { border-bottom: none; }
.gb-table .gb-sig { font-weight: 600; color: #468503; }
.gb-table .gb-nonsig { color: #9B9487; }
.gb-source { font-size: 11px; color: #9B9487; margin-top: 8px; }
.gb-source a { color: #0561B5; }
.gb-desc { font-size: 13px; color: #59544A; line-height: 1.6; margin-bottom: 16px; }
.gb-interp {
  font-size: 12.5px; color: #4A453C; line-height: 1.65;
  background: #f8f7f2; border-left: 3px solid #c8c4b4;
  padding: 12px 16px; margin-bottom: 16px; border-radius: 0 4px 4px 0;
}
.gb-interp strong { font-weight: 600; }
.gb-interp ul { margin: 6px 0 6px 8px; padding-left: 14px; }
.gb-interp li { margin-bottom: 4px; }

/* AD source-backed genetics and CELLxGENE sections */
.ad-card-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(138px, 1fr));
  gap: 10px; margin-bottom: 16px;
}
.ad-card {
  background: #F7F6F2; border: 1px solid #E3E1D8; border-radius: 8px;
  padding: 9px 11px;
}
.ad-card-label {
  font-size: 9px; text-transform: uppercase; letter-spacing: 0.5px;
  color: #8B8477; font-weight: 600; margin-bottom: 3px;
}
.ad-card-value { font-size: 15px; font-weight: 700; color: #3B372F; }
.ad-card-note { font-size: 10px; color: #777; line-height: 1.4; margin-top: 2px; }
.ad-callout {
  background: #f8f7f2; border-left: 3px solid #c8c4b4;
  padding: 12px 16px; margin: 14px 0; border-radius: 0 4px 4px 0;
  font-size: 13px; color: #4A453C; line-height: 1.65;
}
.ad-source-note { font-size: 11px; color: #8B8477; line-height: 1.5; margin-top: 10px; }
.ad-evidence-table {
  width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 12px;
}
.ad-evidence-table th {
  text-align: left; padding: 8px 10px; background: #f0efe6;
  font-weight: 600; font-size: 11px; text-transform: uppercase;
  letter-spacing: 0.4px; color: #6B6558; border-bottom: 2px solid #d8d5c8;
}
.ad-evidence-table td {
  padding: 8px 10px; border-bottom: 1px solid #ecebe2;
  vertical-align: top; font-variant-numeric: tabular-nums;
}
.ad-evidence-table tr:last-child td { border-bottom: none; }
.ad-th-help {
  position: relative; border-bottom: 1px dotted #9B9487; cursor: default;
}
.ad-th-help::after {
  content: attr(data-help); position: absolute; z-index: 30;
  left: 0; top: calc(100% + 8px); width: 260px;
  padding: 8px 10px; border-radius: 6px;
  background: #222; color: #fff; font-size: 11px; line-height: 1.4;
  text-transform: none; letter-spacing: 0; font-weight: 500;
  box-shadow: 0 6px 18px rgba(0,0,0,0.18);
  opacity: 0; visibility: hidden; pointer-events: none;
  transition: opacity 0.12s ease, visibility 0.12s ease;
}
.ad-th-help:hover::after { opacity: 1; visibility: visible; }
.ad-dotplot {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
  gap: 7px; margin-top: 14px; max-width: 880px;
}
.ad-dot-cell {
  display: grid; grid-template-rows: 24px 32px auto;
  justify-items: center; align-items: center;
  background: #fbfaf5; border: 1px solid #eeeade; border-radius: 6px;
  padding: 6px 5px 6px; min-height: 94px;
}
.ad-dot-name {
  font-size: 9.5px; color: #59544A; font-weight: 600;
  text-align: center; line-height: 1.15; align-self: end;
  width: 100%; overflow: hidden; word-break: break-word;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
}
.ad-dot {
  border-radius: 50%; border: 1px solid rgba(0,0,0,0.08);
  box-shadow: inset 0 0 0 1px rgba(255,255,255,0.28);
}
.ad-dot-pct { font-size: 10px; color: #59544A; font-weight: 700; }
.ad-dot-mean { font-size: 9px; color: #8B8477; line-height: 1.2; text-align: center; }
.ad-legend {
  display: flex; flex-wrap: wrap; gap: 12px; align-items: center;
  font-size: 11px; color: #777; margin-top: 12px;
}
.ad-legend-dot {
  display: inline-block; width: 12px; height: 12px; border-radius: 50%;
  background: #b32119; vertical-align: -2px; margin-right: 4px;
}
.ad-key-group {
  display: inline-flex; align-items: center; gap: 7px; flex-wrap: wrap;
  padding-right: 12px; border-right: 1px solid #ecebe2;
}
.ad-key-group:last-child { border-right: none; padding-right: 0; }
.ad-size-dot {
  display: inline-block; border-radius: 50%; background: #cfcfcf;
  border: 1px solid #bfbfbf; vertical-align: middle;
}
.ad-size-dot.s10 { width: 6px; height: 6px; }
.ad-size-dot.s40 { width: 14px; height: 14px; }
.ad-size-dot.s70 { width: 19px; height: 19px; }
.ad-size-dot.s100 { width: 28px; height: 28px; }
.ad-color-ramp {
  width: 118px; height: 12px; border-radius: 3px;
  border: 1px solid #e0d7ce;
  background: linear-gradient(90deg, #fee8c8 0%, #fdbb84 45%, #e34a33 75%, #b32119 100%);
}
.ad-key-swatch {
  display: inline-block; width: 12px; height: 12px; border-radius: 3px;
  border: 1px solid rgba(0,0,0,0.1); vertical-align: -2px; margin-right: 4px;
}
.ad-key-normal { background: #9bb7d4; border-color: #86a7c9; }
.ad-key-ad { background: #dc9452; border-color: #cf8141; }
.ad-key-up { background: #fff0df; border-color: #f0c69d; }
.ad-key-down { background: #e8edff; border-color: #c8d2f2; }
.ad-key-ns { background: #EEEDE6; border-color: #deded5; }
.ad-de-legend,
.ad-composition-legend {
  display: flex; flex-wrap: wrap; gap: 14px; align-items: center;
  margin-top: 10px; padding-top: 10px; border-top: 1px solid #EEEDE6;
  font-size: 11px; color: #777;
}
.ad-meta-strip {
  display: flex; flex-wrap: wrap; gap: 10px 16px;
  background: #fbfaf5; border: 1px solid #eeeade; border-radius: 6px;
  padding: 11px 14px; margin-bottom: 18px;
  font-size: 12px; color: #6B6558;
}
.ad-meta-strip strong { color: #4A453C; font-weight: 700; }
.ad-subsection-title {
  font-size: 15px; font-weight: 700; color: #3B372F;
  margin: 22px 0 10px;
}
.ad-dot-matrix { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
.ad-dot-row { display: grid; grid-template-columns: 60px 1fr; gap: 8px; align-items: stretch; }
.ad-dot-condition {
  display: flex; align-items: center; justify-content: flex-start;
  font-size: 11px; color: #6B6558; font-weight: 700;
}
.ad-dot-condition.ad-condition-normal { color: #587fa7; }
.ad-dot-condition.ad-condition-ad { color: #b45f06; }
.ad-dot-row-cells {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  gap: 7px;
}
.ad-dot-row .ad-dot-cell { min-height: 84px; grid-template-rows: 22px 30px auto; }
.ad-de-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 6px; margin-top: 8px;
}
.ad-de-chip {
  border: 1px solid #E3E1D8; border-radius: 6px; background: #fbfaf5;
  padding: 6px 8px; display: grid; grid-template-columns: minmax(0, 1fr) auto;
  align-items: center; gap: 2px 8px; font-size: 12px; line-height: 1.25;
}
.ad-de-chip.ad-de-up { border-color: #f0c69d; background: #fffaf4; }
.ad-de-chip.ad-de-down { border-color: #c8d2f2; background: #f6f8ff; }
.ad-de-chip .ad-de-name { color: #4A453C; font-weight: 700; line-height: 1.25; }
.ad-de-value {
  border-radius: 10px; padding: 1px 6px; font-weight: 700;
  font-variant-numeric: tabular-nums; color: #777; background: #EEEDE6;
  white-space: nowrap;
}
.ad-de-pvalue, .ad-de-significance { grid-column: 1 / -1; line-height: 1.25; }
.ad-de-pvalue { color: #59544a; font-variant-numeric: tabular-nums; }
.ad-de-significance { color: #59544a; font-size: 11px; }
.ad-de-significant .ad-de-significance { font-weight: 700; color: #333; }
.ad-de-up .ad-de-value { color: #b32119; background: #fff0df; }
.ad-de-down .ad-de-value { color: #234a9b; background: #e8edff; }
.ad-de-flat .ad-de-value { color: #8B8477; background: #EEEDE6; }
.ad-method-note {
  margin-top: 12px; padding-top: 10px; border-top: 1px solid #EEEDE6;
  font-size: 12px; color: #59544A; line-height: 1.55; font-style: italic;
}
.ad-analysis-note {
  margin-top: 10px; font-size: 11px; color: #8B8477; line-height: 1.55;
}
.ad-limitations {
  margin-top: 18px; padding-top: 12px; border-top: 1px solid #EEEDE6;
  font-size: 11px; color: #9B9487; line-height: 1.55;
}
.ad-limitations strong { color: #777; font-weight: 700; }
.ad-de-barplot {
  display: flex; flex-direction: column; gap: 6px; margin-top: 10px;
}
.ad-de-bar-row {
  display: grid; grid-template-columns: 136px minmax(220px, 560px) 70px;
  align-items: center; gap: 10px; padding: 6px 8px;
  background: #fbfaf5; border: 1px solid #eeeade; border-radius: 8px;
}
.ad-de-bar-name { font-size: 12px; color: #4A453C; font-weight: 700; }
.ad-de-axis {
  position: relative; height: 24px; background: #EFEEE7;
  border: 1px solid #e8e5da; border-radius: 6px; overflow: hidden;
}
.ad-de-axis::before {
  content: ""; position: absolute; left: 50%; top: 3px; bottom: 3px;
  width: 1px; background: #c8c4b4; z-index: 2;
}
.ad-de-fill {
  position: absolute; top: 5px; height: 14px; border-radius: 999px;
  min-width: 2px;
}
.ad-de-fill-up { left: 50%; background: #e34a33; }
.ad-de-fill-down { right: 50%; background: #9bb7d4; }
.ad-de-fill-ns { background: #d6d6ce; opacity: 0.95; }
.ad-de-bar-value {
  justify-self: start; border-radius: 12px; padding: 3px 8px;
  font-size: 12px; font-weight: 700; background: #EEEDE6; color: #777;
  font-variant-numeric: tabular-nums;
}
.ad-de-bar-row.ad-de-up .ad-de-bar-value { background: #fff0df; color: #b32119; }
.ad-de-bar-row.ad-de-down .ad-de-bar-value { background: #e8edff; color: #234a9b; }
.ad-de-bar-row.ad-de-ns .ad-de-bar-value { background: #EEEDE6; color: #8B8477; }
.ad-atlas-compact { display: grid; gap: 14px; }
.ad-atlas-kpis {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(118px, 1fr));
  gap: 8px;
}
.ad-atlas-kpi {
  background: #fbfaf5; border: 1px solid #eeeade; border-radius: 8px;
  padding: 9px 10px;
}
.ad-atlas-kpi strong {
  display: block; font-size: 22px; line-height: 1.05; color: #3B372F;
  font-variant-numeric: tabular-nums;
}
.ad-atlas-kpi span {
  display: block; margin-top: 4px; color: #777; font-size: 11px;
  line-height: 1.25;
}
.ad-atlas-panel {
  background: #fbfaf5; border: 1px solid #eeeade; border-radius: 8px;
  padding: 11px 12px;
}
.ad-atlas-panel-title {
  font-size: 11px; color: #6B6558; font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.4px; margin-bottom: 8px;
}
.ad-atlas-ref {
  position: relative; display: inline-flex; align-items: center; gap: 4px;
}
.ad-atlas-ref-label {
  color: inherit; text-decoration: none; border-bottom: 1px dotted #9aa8b6;
}
.ad-atlas-ref-label:hover { color: #0561B5; }
.ad-atlas-ref-pop {
  display: none; position: absolute; left: 0; top: calc(100% + 1px);
  width: min(420px, 76vw); z-index: 2000; padding: 10px 12px;
  background: #24272c; color: #f6f7f8; border-radius: 6px;
  box-shadow: 0 8px 22px rgba(0,0,0,0.18); font-size: 11px;
  line-height: 1.45; pointer-events: auto;
}
.ad-atlas-ref-pop::before {
  content: ""; position: absolute; left: 0; right: 0; top: -10px; height: 10px;
}
.ad-atlas-ref:hover .ad-atlas-ref-pop,
.ad-atlas-ref:focus-within .ad-atlas-ref-pop { display: block; }
.ad-atlas-ref-pop strong {
  display: block; color: #fff; margin-bottom: 4px; font-size: 11.5px;
}
.ad-atlas-ref-pop a {
  color: #b7d8ff; text-decoration: underline; text-underline-offset: 2px;
  display: inline-block; margin-right: 10px; margin-top: 6px;
}
.ad-atlas-cell-list {
  display: flex; flex-direction: column; gap: 6px;
}
.ad-atlas-cell-row {
  display: grid; grid-template-columns: 120px minmax(120px, 1fr) 42px;
  align-items: center; gap: 8px;
}
.ad-atlas-cell-name {
  font-size: 12px; color: #4A453C; font-weight: 700; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap;
}
.ad-atlas-cell-track {
  height: 13px; border-radius: 999px; overflow: hidden;
  background: #f0efe8; border: 1px solid #e3dfd2;
}
.ad-atlas-cell-fill {
  display: block; height: 100%; border-radius: 999px;
  background: linear-gradient(90deg, #f7b78c, #d95f3d);
}
.ad-atlas-cell-count {
  color: #777; font-size: 11px; font-variant-numeric: tabular-nums;
  text-align: right;
}
.ad-atlas-signals {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 8px;
}
.ad-atlas-signal {
  border: 1px solid #eeeade; border-radius: 8px; background: #fffdfa;
  padding: 8px 10px; font-size: 12px; color: #59544A; line-height: 1.35;
}
.ad-atlas-signal strong { color: #3B372F; }
.ad-atlas-signal .ad-atlas-ref-pop strong { color: #fff; }
.ad-atlas-method {
  color: #6B6558; font-size: 12px; line-height: 1.55;
  background: #f8f7f2; border-left: 3px solid #c8c4b4;
  padding: 9px 12px; border-radius: 0 4px 4px 0;
}
.ad-atlas-method > p { margin: 0; }
.ad-atlas-method-details { margin-top: 4px; }
.ad-atlas-method-details > summary { cursor: pointer; font-weight: 600; }
.ad-atlas-method-details > summary:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.ad-atlas-method-details p { margin: 8px 0 0; }
.ad-atlas-details { margin-top: 2px; }
.ad-atlas-details > summary {
  cursor: pointer; color: #0561B5; font-size: 12px; font-weight: 700;
  padding: 7px 0; list-style: none;
}
.ad-atlas-details > summary::-webkit-details-marker { display: none; }
.ad-atlas-details > summary::before {
  content: "\\25B6"; display: inline-block; margin-right: 6px;
  font-size: 9px; transition: transform 0.2s; color: #777;
}
.ad-atlas-details[open] > summary::before { transform: rotate(90deg); }
.ad-atlas-table-tools {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  margin: 8px 0 10px;
}
.ad-atlas-theme-bar {
  display: flex; flex-wrap: wrap; gap: 7px; margin: 10px 0 8px;
}
.ad-atlas-theme-chip {
  border: 1px solid #e1ddd0; background: #fbfaf5; color: #59544A;
  border-radius: 999px; padding: 4px 9px; font-size: 11px; font-weight: 700;
  cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
}
.ad-atlas-theme-chip:hover,
.ad-atlas-theme-chip.active {
  border-color: #93a86a; background: #f4f8e8; color: #2f4c13;
}
.ad-atlas-theme-count {
  color: #777; font-weight: 600; font-variant-numeric: tabular-nums;
}
.ad-atlas-theme-pill {
  display: inline-block; margin-right: 6px; border-radius: 999px;
  padding: 2px 7px; font-size: 10px; font-weight: 700; color: #59544A;
  background: #f0efe8; border: 1px solid #DCDAD1; white-space: nowrap;
}
.ad-atlas-theme-pill.theme-clinical { background: #f0f6ff; border-color: #c8d8ee; color: #2b5c8a; }
.ad-atlas-theme-pill.theme-amyloid { background: #fff5e8; border-color: #edd0a3; color: #94560c; }
.ad-atlas-theme-pill.theme-tau { background: #f2edff; border-color: #d7c9f4; color: #5d3b98; }
.ad-atlas-theme-pill.theme-global { background: #eef8ef; border-color: #c8e0c8; color: #396b3d; }
.ad-atlas-theme-pill.theme-other { background: #EEEDE6; border-color: #deded5; color: #6B6558; }
.ad-atlas-search {
  flex: 1; min-width: 260px; font-size: 13px; font-family: inherit;
  padding: 8px 12px; border: 1px solid #c5d3e2; border-radius: 6px;
  background: #fff; color: #2A2622;
}
.ad-atlas-search-info {
  min-width: 110px; font-size: 11.5px; color: #8B8477;
}
.ad-atlas-pager {
  margin: 8px 0 0; font-size: 12px; color: #59544A;
  display: flex; align-items: center; justify-content: flex-end;
  gap: 8px;
}
.ad-atlas-pager button {
  padding: 3px 10px; border: 1px solid #c0d0e0;
  background: #fff; border-radius: 4px; cursor: pointer;
  color: #0561B5; font-size: 12px; font-weight: 500;
}
.ad-atlas-pager button:disabled { opacity: 0.35; cursor: default; }
.ad-atlas-row.atlas-filtered-out { display: none !important; }
.ad-atlas-dir {
  border-radius: 12px; padding: 2px 7px; font-weight: 700;
  font-size: 11px; font-variant-numeric: tabular-nums;
}
.ad-atlas-dir.up { background: #fff0df; color: #b32119; }
.ad-atlas-dir.down { background: #e8edff; color: #234a9b; }
.ad-atlas-dir.flat { background: #EEEDE6; color: #777; }
.ad-atlas-dir.direct { background: #eef7ed; color: #315f2c; }
.ad-atlas-dir.supportive { background: #f7f2df; color: #756123; }
.ad-atlas-dir.proxy { background: #EEEDE6; color: #777; }
.ad-atlas-stat {
  display: inline-flex; align-items: baseline; gap: 5px;
  white-space: nowrap; cursor: default;
}
.ad-atlas-stat-label {
  color: #6B6558; font-size: 11px; font-weight: 700;
}
.ad-atlas-stat-value {
  color: #222; font-weight: 700; font-variant-numeric: tabular-nums;
}
.ad-empty-analysis {
  padding: 12px 14px; background: #fbfaf5; border: 1px dashed #ddd8c9;
  border-radius: 8px; color: #6B6558; font-size: 12.5px; line-height: 1.55;
}
.ad-composition-list { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.ad-composition-row {
  display: grid; grid-template-columns: 136px minmax(180px, 360px) 82px;
  align-items: center; gap: 10px; padding: 8px 10px;
  background: #fbfaf5; border: 1px solid #eeeade; border-radius: 8px;
}
.ad-composition-row.ad-comp-enriched { background: #fffaf0; border-color: #ead8b8; }
.ad-composition-row.ad-comp-depleted { background: #f3f6ff; border-color: #cbd6f2; }
.ad-comp-name { font-size: 12px; color: #4A453C; font-weight: 700; }
.ad-comp-bars { display: flex; flex-direction: column; gap: 4px; }
.ad-comp-barline { display: grid; grid-template-columns: 44px 1fr 96px; gap: 6px; align-items: center; }
.ad-comp-cond { font-size: 10px; color: #8B8477; text-align: right; font-weight: 700; }
.ad-comp-track {
  display: block; height: 13px; background: #EFEEE7;
  border: 1px solid #e8e5da; border-radius: 999px; overflow: hidden;
}
.ad-comp-fill-normal {
  display: block; height: 100%; background: #9bb7d4; border-radius: 999px;
}
.ad-comp-fill-ad {
  display: block; height: 100%; background: #dc9452; border-radius: 999px;
}
.ad-comp-value { font-size: 10px; color: #777; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ad-comp-ratio {
  justify-self: start; border-radius: 12px; padding: 4px 8px;
  font-size: 12px; font-weight: 700; background: #EEEDE6; color: #777;
  font-variant-numeric: tabular-nums;
}
.ad-comp-enriched .ad-comp-ratio { background: #fff0df; color: #b32119; }
.ad-comp-depleted .ad-comp-ratio { background: #e8edff; color: #234a9b; }

@media (max-width: 900px) {
  .desc-section, .two-col, .tract-grid { grid-template-columns: 1fr; }
  .ad-atlas-cell-row { grid-template-columns: 104px minmax(90px, 1fr) 36px; }
  .hero, .summary-banner, .desc-section, .section-nav, .content-area {
    padding-left: 20px; padding-right: 20px;
  }
  .top-bar { padding: 10px 20px; flex-wrap: wrap; }
  .top-actions { width: auto; }
  .section-body { padding: 20px; }
  .score-grid { grid-template-columns: 1fr 1fr; }
  .ev-bar-label { width: 100px; }
  .ad-dot-row { grid-template-columns: 1fr; }
  .ad-composition-row { grid-template-columns: 1fr; }
}

/* Target-in-disease infographics (top-of-page strip; one per indication). */
.target-infographics {
  display: flex; flex-wrap: wrap; gap: 16px;
  margin: 0 0 22px 0;
}
.target-infographic {
  flex: 1 1 520px; min-width: 320px; max-width: 860px;
  margin: 0; border: 1px solid #e3e0d7; border-radius: 8px;
  background: #FAF9F3; overflow: hidden;
}
.target-infographic img {
  display: block; width: 100%; height: auto;
}
.target-infographic figcaption {
  padding: 8px 12px; font-size: 12px; font-weight: 600;
  color: #59544A; border-top: 1px solid #ece9e2; letter-spacing: .02em;
}


/* ── Competitive Landscape section ── */
.cl-summary-bar { display: flex; flex-wrap: wrap; gap: 16px; margin-bottom: 16px; }
.cl-stat { background: #F7F6F2; border: 1px solid #e8e5d8; border-radius: 8px;
  padding: 10px 16px; text-align: center; min-width: 100px; }
.cl-stat-value { font-size: 22px; font-weight: 700; color: #0561B5; line-height: 1.2; }
.cl-stat-label { font-size: 11px; color: #8B8477; margin-top: 2px; text-transform: uppercase;
  letter-spacing: 0.5px; }
.cl-funnel { display: flex; align-items: flex-end; gap: 4px; margin: 16px 0; padding: 0 4px; }
.cl-funnel-bar { flex: 1; min-width: 50px; display: flex; flex-direction: column; align-items: center; }
.cl-funnel-bar:hover { opacity: 0.85; }
.cl-funnel-count { font-size: 14px; font-weight: 700; color: #3B372F; margin-bottom: 4px; }
.cl-funnel-label { font-size: 10px; color: #8B8477; text-align: center; margin-top: 4px; white-space: nowrap; }
.cl-funnel-phase0 { background: #e0e0d8; }
.cl-funnel-phase1 { background: #fce4ec; }
.cl-funnel-phase2 { background: #fff3e0; }
.cl-funnel-phase3 { background: #e3f2fd; }
.cl-funnel-phase4 { background: #e8f5e9; }
.cl-subsections { margin-top: 16px; }
.cl-sub { border: 1px solid #E3E1D8; border-radius: 8px; margin-bottom: 8px; overflow: hidden; }
.cl-sub-header { padding: 12px 16px; background: #F7F6F2; font-weight: 600; font-size: 14px;
  color: #3B372F; cursor: pointer; list-style: none; display: flex; align-items: center; gap: 8px; user-select: none; }
.cl-sub-header::-webkit-details-marker { display: none; }
.cl-sub-header::before { content: '\\25B6'; display: inline-block; font-size: 10px;
  transition: transform 0.2s; color: #9B9487; }
details[open] > .cl-sub-header::before { transform: rotate(90deg); }
.cl-sub-header:hover { background: #EEEDE6; }
.cl-sub-body { padding: 16px; }
.cl-table { width: 100%; border-collapse: collapse; font-size: 13px; margin: 8px 0; }
.cl-table th { background: #EFEEE7; padding: 8px 10px; text-align: left; font-weight: 600;
  font-size: 12px; border-bottom: 2px solid #E3E1D8; white-space: nowrap; }
.cl-table td { padding: 7px 10px; border-bottom: 1px solid #EEEDE6; color: #3B372F;
  vertical-align: top; line-height: 1.5; }
.cl-table tr:hover { background: #f9f9f5; }
.cl-phase { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: 11px;
  font-weight: 600; white-space: nowrap; }
.cl-phase-0 { background: #EEEDE6; color: #8B8477; }
.cl-phase-1 { background: #fce4ec; color: #c62828; }
.cl-phase-2 { background: #fff3e0; color: #e65100; }
.cl-phase-3 { background: #e3f2fd; color: #0561B5; }
.cl-phase-4 { background: #e8f5e9; color: #468503; }
.cl-sponsor-class { display: inline-block; padding: 1px 6px; border-radius: 3px; font-size: 10px;
  font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }
.cl-sc-industry { background: #e3f2fd; color: #0561B5; }
.cl-sc-nih { background: #f3e5f5; color: #7b1fa2; }
.cl-sc-fed { background: #f3e5f5; color: #7b1fa2; }
.cl-sc-other { background: #EEEDE6; color: #8B8477; }
.cl-sc-network { background: #fff3e0; color: #e65100; }
.cl-mod-tag { display: inline-block; font-size: 11px; padding: 2px 8px; border-radius: 4px;
  background: #f5f3eb; color: #59544A; border: 1px solid #e8e5d8; margin: 1px 2px; }
.cl-fic { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px;
  font-weight: 600; background: #fff8e1; color: #f57f17; border: 1px solid #ffcc80; }
.cl-empty { padding: 24px; text-align: center; color: #9B9487; font-style: italic; }
.cl-ind-block { margin-bottom: 16px; }
.cl-ind-header { font-size: 14px; font-weight: 600; color: #3B372F; margin-bottom: 8px;
  padding-bottom: 4px; border-bottom: 2px solid #A39A2E; }
/* ── Competitive Landscape tiers (disease-specific vs target-level) ── */
.cl-tier { margin: 0 0 20px; }
.cl-tier-label { display: inline-block; font-size: 11px; font-weight: 700; letter-spacing: .04em;
  text-transform: uppercase; color: #6b6a56; background: #f5f3eb; border: 1px solid #e8e5d8;
  border-radius: 4px; padding: 3px 10px; margin-bottom: 10px; }
.cl-tier-disease .cl-tier-label { color: #0561B5; background: #e8f1fb; border-color: #cfe0f3; }
.cl-tier-h { font-size: 13px; font-weight: 600; color: #3B372F; margin: 12px 0 6px; }
.cl-preclin-table td { font-size: 13px; }
.cl-preclin-badge { display: inline-block; font-size: 10px; font-weight: 600; padding: 2px 7px;
  border-radius: 4px; background: #eef4ea; color: #4a7a3a; border: 1px solid #d6e6cd;
  text-transform: capitalize; white-space: nowrap; }
.cl-preclin-table th.cl-num, .cl-preclin-table td.cl-num { text-align: left; }
.cl-evidence { font-size: 11px; color: #6B6558; max-width: 260px; line-height: 1.35; }
/* ── Competitive assets table (real drug rows from known_drugs.json) ── */
.cl-assets-table td.cl-num, .cl-assets-table th.cl-num { text-align: center; }
.cl-assets-table td { font-variant-numeric: tabular-nums; }
.cl-drug-name { font-weight: 600; color: #0561B5; }
.cl-diseases { font-size: 12px; color: #59544A; }
.cl-src-link { font-size: 11px; color: #4596C9; white-space: nowrap; }
.cl-note { font-size: 12px; color: #777; margin: 8px 0 4px; }


.mech-headline { border: 1px solid #e6e2d4; border-left: 3px solid #93a86a;
  background: #fbfcf7; border-radius: 0 8px 8px 0; padding: 12px 14px; margin-bottom: 14px; }
.mech-hl-top { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.mech-dir-badge { display: inline-block; padding: 3px 10px; border-radius: 12px;
  font-size: 12px; font-weight: 700; }
.mech-hl-meta { font-size: 11px; color: #9B9487; }
.mech-hl-rationale { font-size: 13px; color: #4A453C; line-height: 1.5; margin: 8px 0 0; }
.mech-tier-row { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 10px; }
.mech-tier-chip { display: inline-flex; align-items: center; gap: 6px; border-radius: 999px;
  padding: 3px 10px; font-size: 11px; font-weight: 600; }
.mech-tier-chip .mech-tier-score { font-weight: 800; font-variant-numeric: tabular-nums; }
.mech-hl-cites { margin-top: 10px; }
.mech-hl-cites-title { font-size: 11px; font-weight: 700; color: #777;
  text-transform: uppercase; letter-spacing: 0.5px; }
.mech-hl-cites ul { margin: 4px 0 0 0; padding-left: 18px; }
.mech-hl-cites li { font-size: 12px; color: #59544A; line-height: 1.5; }
.mech-hl-cites a { color: #4596C9; }
.mech-molfunc { border: 1px solid #eeeade; border-radius: 8px; background: #fffdfa;
  padding: 10px 12px; }


/* ── Phylo design-system polish (design-guidelines.md) ── */
h1,h2,h3,h4,h5,h6 { font-family: "Signifier", Georgia, serif; }
::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-thumb { background: rgba(107,101,88,0.30); border-radius: 4px; }
::-webkit-scrollbar-thumb:hover { background: rgba(107,101,88,0.45); }
::-webkit-scrollbar-track { background: transparent; }
* { scrollbar-width: thin; scrollbar-color: rgba(107,101,88,0.30) transparent; }
:focus-visible { outline: 2px solid #A39A2E; outline-offset: 1px; }
/* no question-mark cursors — info tooltips get a plain arrow (catches runtime-set inline styles too) */
[style*="cursor: help"], [style*="cursor:help"] { cursor: default !important; }

body { font-family: "DieGrotesk", "Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #F7F6F2; color: #2A2622; }
/* Disable scroll anchoring: the shrinking sticky header reflows the page, and
   anchoring compensating by moving scrollY causes a strong flicker on slow scroll. */
html, body { overflow-anchor: none; }
.top-bar { background: #FCFCFA; }
.top-bar .brand { font-family: "Signifier", Georgia, serif; }
/* restrained Phylo radii (guidelines cap at rounded-lg ~ 0.5rem) + shadow-sm cards */
.section, .hl-summary { border-radius: 12px; box-shadow: 0 1px 2px rgba(42,38,34,0.05); }
.nav-card { border-radius: 8px; }
.nav-card:hover { box-shadow: 0 2px 8px rgba(163,154,46,0.15); }
.score-card, .expr-cell, .conclusion { border-radius: 8px; }
.tag { border-radius: 9999px; }
.hero h1, .section-header h2, .desc-section h3 { font-family: "Signifier", Georgia, serif; }
.section-header h2, .lit-review-title { font-weight: 600; }
/* Infographic thumbnails open in an in-page lightbox (embed-safe: no navigation to
   a relative asset URL, which an SPA host like Biomni intercepts as a dead route). */

.target-infographic .infographic-zoom {
  display: block; width: 100%; margin: 0; padding: 0; border: 0;
  border-radius: 0; background: transparent; color: inherit; font: inherit;
  text-align: inherit; cursor: zoom-in;
}
.target-infographic .infographic-fullres {
  display: inline; margin: 0; padding: 0; border: 0; background: transparent;
  color: hsl(var(--link)); font: inherit; font-weight: inherit; line-height: inherit;
  text-decoration: underline; text-underline-offset: 2px; cursor: zoom-in;
}
.target-infographic .infographic-fullres:hover { color: hsl(var(--link-hover)); }
.target-infographic .infographic-zoom:focus-visible,
.target-infographic .infographic-fullres:focus-visible {
  outline: 2px solid #A39A2E; outline-offset: 2px;
}

#infographic-lightbox { position: fixed; inset: 0; z-index: 10000; display: none;
  align-items: center; justify-content: center; background: rgba(24,22,19,0.88);
  padding: 24px; cursor: zoom-out; }
#infographic-lightbox.open { display: flex; }
#infographic-lightbox img { max-width: 96vw; max-height: 90vh; border-radius: 6px;
  background: #fff; box-shadow: 0 10px 48px rgba(0,0,0,0.5); cursor: default; }
#infographic-lightbox .ilb-close { position: absolute; top: 14px; right: 20px;
  font-size: 28px; line-height: 1; color: #F7F6F2; background: none; border: none;
  cursor: pointer; padding: 4px 10px; }
#infographic-lightbox .ilb-hint { position: absolute; bottom: 14px; left: 0; right: 0;
  text-align: center; color: #CFCCC2; font-size: 12px; letter-spacing: 0.02em; }
/* Definition affordance for spelled-out acronym labels (matches the app's own info glyph). */
.info-dot { color: #8B8477; font-size: 0.85em; cursor: help; }
.summary-tags .tag.dark { cursor: pointer; }
.summary-tags .tag.dark:hover { text-decoration: underline; text-underline-offset: 2px; }
`,Nj=`.gv-table{width:auto;border-collapse:collapse;font-size:12.5px;margin:4px 0 4px;}.gv-table thead th{background:#EFEEE7;font-size:11.5px;font-weight:600;color:#4A453C;border-bottom:2px solid #E3E1D8;text-align:left;padding:6px 10px;white-space:nowrap;}.gv-table thead th.gv-num{text-align:right;}.gv-table td{padding:6px 10px;border-bottom:1px solid #EEEDE6;vertical-align:top;}.gv-table tbody tr:hover{background:#f9f9f5;}.gv-num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;width:1%;}.gv-table .gv-wide{max-width:460px;}.gv-table .gv-nowrap{white-space:nowrap;}.gv-sig{font-weight:600;color:#468503;}.gv-badge{display:inline-block;padding:1px 7px;border-radius:10px;font-size:11px;font-weight:600;white-space:nowrap;}.gwas-src-2026{color:#1a4d7a;background:#e2eefb;}.gwas-src-ot{color:#59544A;background:#eeeee8;}.gv-sub{color:#777;font-size:11px;}
.genetics-evidence-group {
  margin: 0 0 18px;
  padding: 16px 18px;
  border: 1px solid #E3E1D8;
  border-radius: 8px;
  background: #FDFCF8;
  overflow-x: auto;
}
.genetics-group-header {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px 14px;
  padding-bottom: 10px;
  margin-bottom: 12px;
  border-bottom: 1px solid #E3E1D8;
}
.genetics-group-title {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
  color: #343127;
}
.genetics-group-scope { font-size: 12px; color: #756F62; }
.genetics-evidence-group .genetics-ind-block { margin: 14px 0 0; }
.genetics-evidence-group .genetics-ind-block + .genetics-ind-block {
  padding-top: 14px;
  border-top: 1px solid #E3E1D8;
}
.genetics-evidence-group .gb-disease-title { margin: 0 0 10px; font-size: 13px; }
.genetics-evidence-group .ad-card-grid { margin: 0 0 12px; }

.gwas-effect-details summary { cursor: pointer; }
.gwas-effect-details[open] { max-width: 320px; }
.gwas-effect-details > div { white-space: normal; text-align: left; margin-top: 4px; }
/* Database-owned GWAS row status: excluded rows stay visible with their reason. */
.gwas-eligibility-excluded, .gwas-eligibility-not_in_release { color: #8a3b12; }
.gwas-eligibility-proxy { color: #6b5d00; }
.gwas-direction-conflict { color: #8a3b12; font-weight: 600; }
.gwas-snapshot { font-style: italic; }

.clinvar-table-scroll { max-width: 100%; overflow-x: auto; }
.clinvar-table-scroll .gv-table { min-width: 860px; }
.clinvar-table-scroll:focus-visible { outline: 2px solid #807A12; outline-offset: 3px; }

/* Keep evidence readable in narrow profile panels; the table scrolls horizontally. */
.rare-variant-table table { min-width: 1000px; }
.rare-variant-table td:first-child { min-width: 160px; }
.rare-variant-table td:nth-child(3) { min-width: 190px; }
.rare-variant-table td:nth-child(4) { min-width: 300px; }

.genetics-methods summary { cursor: pointer; }
.genetics-methods summary:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.genetics-method-list { margin: 8px 0 12px; padding-left: 20px; font-size: 12px; line-height: 1.6; }
.genetics-method-list li + li { margin-top: 4px; }

/* Component explanations share one compact, responsive score layout. */
.genetic-score-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 14px; }
.genetic-score-card { min-width: 0; }
.genetic-score-card .ad-card { width: fit-content; min-width: min(100%, 138px); max-width: 100%; box-sizing: border-box; }
.genetic-score-card .ad-card-label { font-size: 11px; text-transform: none; letter-spacing: 0; }
.genetic-score-card .ad-card-note:empty { display: none; }
.genetic-score-description { font-size: 13px; line-height: 1.55; color: #4A453C; max-width: 76ch; }
.genetic-score-description p { margin: 8px 0; }
.genetic-score-formula { font-variant-numeric: tabular-nums; }
`,kj=`.gtex-caption{font-size:12px;color:#777;margin:2px 0 8px}.gtex-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:0 40px;max-width:1040px;margin-top:4px}.gtex-row{display:grid;grid-template-columns:minmax(72px,1fr) 120px 62px;align-items:center;gap:10px;font-size:12px;line-height:1.45;padding:1.5px 0;border-bottom:1px solid #f4f4ef}.gtex-organ{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#3B372F}.gtex-bar{background:#e9eef4;border-radius:3px;height:9px;overflow:hidden}.gtex-bar>i{display:block;background:#3a6ea5;height:9px;border-radius:3px}.gtex-val{text-align:right;font-variant-numeric:tabular-nums;color:#59544A;white-space:nowrap}
`,Rj=`
.lit-subsections { margin-top: 16px; }
.lit-sub {
  border: 1px solid #e8e8e3;
  border-radius: 8px;
  margin-bottom: 8px;
  overflow: visible;
}
.lit-sub-header {
  padding: 12px 16px;
  background: #fafaf7;
  font-weight: 600;
  font-size: 14px;
  color: #333;
  cursor: pointer;
  list-style: none;
  display: flex;
  align-items: center;
  gap: 8px;
  user-select: none;
}
.lit-sub-header::-webkit-details-marker { display: none; }
.lit-sub-header::before {
  content: '\\25B6';
  display: inline-block;
  font-size: 10px;
  transition: transform 0.2s;
  color: #999;
}
details[open] > .lit-sub-header::before { transform: rotate(90deg); }
.lit-sub-header:hover { background: #f0f0eb; }
.lit-sub-body { padding: 16px; }

/* Paper cards */
.lit-paper-card {
  margin-bottom: 16px; padding-bottom: 14px;
  border-bottom: 1px solid #f0ede0;
}
.lit-paper-card:last-child { border-bottom: none; margin-bottom: 0; }
.lit-paper-card .pc-title {
  font-size: 13px; font-weight: 600; color: #333; line-height: 1.4;
}
.lit-paper-card .pc-meta {
  font-size: 12px; color: #888; margin-top: 2px;
}
.lit-paper-card .pc-meta a { color: #4A90D9; text-decoration: none; }
.lit-paper-card .pc-meta a:hover { text-decoration: underline; }
.lit-paper-card .pc-field {
  font-size: 12px; color: #555; margin-top: 4px; line-height: 1.5;
}
.lit-paper-card .pc-field strong { color: #333; }
.lit-paper-card .pc-findings {
  font-size: 12px; color: #444; margin-top: 6px; line-height: 1.6;
  padding: 8px 10px; background: #fafaf5; border-left: 3px solid #C5B946;
  border-radius: 0 4px 4px 0;
}

/* Metrics & tables */
.lit-metrics-table {
  width: auto; border-collapse: collapse; font-size: 13px; margin: 12px 0;
}
.lit-metrics-table th, .lit-metrics-table td {
  padding: 4px 12px; text-align: left; border-bottom: 1px solid #f0ede0;
}
.lit-metrics-table th { font-weight: 600; color: #555; }
.lit-data-table {
  width: 100%; border-collapse: collapse; font-size: 13px; margin: 10px 0;
  table-layout: fixed;  /* consistent column widths so 'Papers' aligns across all tables */
}
.lit-data-table th {
  background: #f5f5f0; padding: 8px 10px; text-align: left;
  font-weight: 600; font-size: 12px; border-bottom: 2px solid #e8e8e3;
}
.lit-data-table td {
  padding: 6px 10px; border-bottom: 1px solid #eee; font-size: 13px;
  overflow: hidden; text-overflow: ellipsis;
}
/* fixed-width, right-aligned count column -> 'Papers' lines up in every table */
.lit-data-table th:last-child, .lit-data-table td:last-child {
  width: 90px; text-align: right; white-space: nowrap;
}
.lit-data-table tr:hover { background: #f9f9f5; }

/* Tags */
.lit-model-tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
.lit-model-tag {
  display: inline-block; font-size: 11px; padding: 2px 8px;
  border-radius: 4px; background: #f5f3eb; color: #555;
  border: 1px solid #e8e5d8;
}

/* Indication blocks */
.lit-ind-block { margin-bottom: 20px; }
.lit-ind-header {
  font-size: 15px; font-weight: 600; color: #333;
  margin-bottom: 12px; padding-bottom: 6px;
  border-bottom: 2px solid #C5B946;
}

/* Key highlights */
.lit-highlights {
  font-size: 13px; line-height: 1.7; margin: 10px 0 0 0; padding-left: 20px;
}
.lit-highlights li { margin-bottom: 4px; }

/* Gaps list */
.lit-gaps { font-size: 13px; line-height: 1.6; margin: 6px 0 0 0; padding-left: 20px; }
.lit-gaps li { margin-bottom: 3px; color: #666; }

/* Therapeutic direction callout */
.lit-direction {
  margin-top: 16px; padding: 10px 14px;
  background: #fafaf5; border-left: 3px solid #C5B946;
  border-radius: 0 4px 4px 0;
  font-size: 13px; line-height: 1.6; color: #444;
}
.lit-direction strong { color: #333; }

/* Model systems tag groups */
.lit-model-groups { margin-top: 16px; }
.lit-model-group {
  display: flex; align-items: baseline; gap: 6px;
  margin-bottom: 6px; font-size: 13px;
}
.lit-model-group-label {
  font-weight: 600; color: #555; white-space: nowrap; min-width: 110px;
}

/* MJFF-style unified Papers table */
.lit-pbt { width: 100%; border-collapse: collapse; font-size: 12px; margin: 6px 0; table-layout: fixed; }
.lit-pbt thead th {
  background: #f5f5f0; padding: 6px 8px; text-align: left;
  font-weight: 600; font-size: 11px; border-bottom: 2px solid #e8e8e3;
}
.lit-pbt tbody td {
  padding: 8px 8px; vertical-align: top; border-bottom: 1px solid #f0ede0;
  font-size: 12px; line-height: 1.35; word-wrap: break-word; overflow-wrap: break-word;
}
.lit-pbt tbody td.lit-pbt-title { max-width: 300px; }
.lit-pbt tbody td.lit-pbt-title a {
  color: #1a5276; text-decoration: none;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  overflow: hidden; text-overflow: ellipsis; line-height: 1.35;
}
.lit-pbt tbody td.lit-pbt-title a:hover { text-decoration: underline; }
.lit-pbt tbody td.lit-pbt-wrap {
  font-size: 11px; color: #555; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis; max-width: 140px;
}
.lit-pbt tbody tr:hover { background: #fafaf5; }
.lit-pbt tbody tr.pbt-filtered-out { display: none !important; }
.lit-cat-pill {
  display: inline-block; font-size: 10px; padding: 1px 5px;
  border-radius: 3px; margin-right: 2px; margin-bottom: 2px; white-space: nowrap;
}
.lit-cat-ivgen { background: #e3f2fd; color: #1565c0; }
.lit-cat-ivph { background: #f3e5f5; color: #6a1b9a; }
.lit-cat-ivvgen { background: #e8f5e9; color: #2e7d32; }
.lit-cat-ivvph { background: #fff3e0; color: #e65100; }
.lit-cat-both { background: #fce4ec; color: #ad1457; }
.lit-cat-ther { background: #ffe0b2; color: #ef6c00; }
.lit-cat-bio { background: #e0f2f1; color: #00695c; }
.lit-cat-gen { background: #ede7f6; color: #4527a0; }
.lit-cat-review { background: #eeeeee; color: #666; }
.lit-sample-pill {
  display: inline-block; font-size: 10px; padding: 1px 6px;
  border-radius: 10px; white-space: nowrap;
}
.lit-sample-human { background: #fce4ec; color: #ad1457; border: 1px solid #f8bbd0; }
.lit-sample-mouse { background: #e8f5e9; color: #2e7d32; border: 1px solid #c8e6c9; }
.lit-sample-both  { background: #fff3e0; color: #e65100; border: 1px solid #ffcc80; }
.lit-sample-unsure { background: #f5f5f5; color: #999; border: 1px solid #e0e0e0; }

.lit-pbt-search {
  width: 100%; padding: 4px 8px; font-size: 12px; border: 1px solid #ddd;
  border-radius: 4px; margin: 0; box-sizing: border-box; font-weight: 400;
}
.lit-pbt-legend {
  margin: 0 0 8px; font-size: 11px; color: #666;
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
}
.lit-pbt-pag {
  margin: 6px 0 4px; font-size: 12px; color: #555;
  display: flex; align-items: center; gap: 6px;
}
.lit-pbt-pag button {
  padding: 2px 10px; border: 1px solid #ccc; border-radius: 4px;
  background: #fff; cursor: pointer; font-size: 12px;
}
.lit-pbt-pag button:disabled { opacity: 0.3; cursor: default; }

/* Publication landscape histogram */
.lit-hist-wrap { padding: 10px 0 4px; }
.lit-hist { display: flex; align-items: flex-end; gap: 3px; height: 90px;
  padding-bottom: 20px; border-bottom: 1px solid #f0ede0; }
.lit-hist-bar { flex: 1; display: flex; flex-direction: column;
  align-items: center; justify-content: flex-end; position: relative; min-width: 18px; }
.lit-hist-bar-fill { width: 70%; background: #C5B946; border-radius: 2px 2px 0 0;
  min-height: 1px; }
.lit-hist-bar-count {
  font-size: 9px; color: #555; position: absolute; top: -13px; left: 50%;
  transform: translateX(-50%);
}
.lit-hist-bar-label {
  font-size: 10px; color: #888; margin-top: 4px; white-space: nowrap;
}

/* MJFF-style preclinical review */
.lit-review-card {
  background: #fff;
  border: 1px solid #e8e8e3;
  border-radius: 10px;
  overflow: visible;
  margin-bottom: 20px;
}
.lit-review-head {
  background: #eef5fb;
  border-left: 5px solid #1a6fa8;
  padding: 18px 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
}
.lit-review-title {
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 22px;
  font-weight: 600;
  color: #1a1a1a;
  margin: 0;
}
.lit-review-source {
  font-size: 12px;
  color: #1a6fa8;
  white-space: normal;
  text-align: right;
  max-width: 70%;
  line-height: 1.5;
}
.lit-review-body { padding: 24px 28px 28px; }
.lit-review-intro {
  font-size: 13px;
  color: #666;
  line-height: 1.6;
  margin: 0 0 18px;
}
.lit-score-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px;
  margin: 16px 0 20px;
}
.lit-score-badge {
  position: relative;
  background: #f0f7fc;
  border: 1px solid #7ab8d9;
  border-radius: 10px;
  padding: 12px 14px;
  min-height: 78px;
}
.lit-score-label {
  font-size: 11px;
  font-weight: 700;
  color: #1a6fa8;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 4px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.lit-score-value {
  font-size: 28px;
  font-weight: 700;
  color: #1a1a1a;
  line-height: 1;
}
.lit-score-value span { font-size: 14px; color: #888; font-weight: 400; }
.lit-score-caption { font-size: 11px; color: #666; margin-top: 5px; line-height: 1.35; }
.lit-info-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  border: 1px solid #7ab8d9;
  border-radius: 50%;
  font-size: 10px;
  font-weight: 700;
  color: #1a6fa8;
  background: #fff;
  cursor: help;
  line-height: 1;
}
.lit-score-tip {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  width: 290px;
  background: #1a1a1a;
  color: #fff;
  padding: 11px 13px;
  border-radius: 8px;
  font-size: 11.5px;
  line-height: 1.5;
  font-weight: 400;
  box-shadow: 0 6px 20px rgba(0,0,0,0.25);
  z-index: 30;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity .15s ease, visibility .15s ease;
}
.lit-score-badge:hover .lit-score-tip,
.lit-score-badge:focus-within .lit-score-tip {
  opacity: 1;
  visibility: visible;
}
.lit-review-search-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin: 10px 0 18px;
}
.lit-review-search {
  flex: 1;
  min-width: 260px;
  font-size: 13px;
  padding: 8px 12px;
  border: 1px solid #c5d3e2;
  border-radius: 6px;
  background: #fff;
  color: #1a1a1a;
  font-family: inherit;
}
.lit-review-search-info {
  min-width: 130px;
  font-size: 11.5px;
  color: #888;
}
.lit-tier-stat {
  margin-left: auto;
  color: #888;
  font-size: 11px;
  font-weight: 400;
}
.lit-tier-badge {
  background: #dbeaf5;
  color: #1a5276;
  border-radius: 6px;
  padding: 2px 9px;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.4px;
}
.lit-tier-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
  table-layout: fixed;
}
.lit-tier-table th {
  position: relative;
  background: #f5f5f0;
  padding: 9px 10px;
  text-align: left;
  font-weight: 600;
  color: #444;
  border-bottom: 2px solid #e0ddd0;
  overflow: visible;
}
.lit-tier-table td {
  padding: 9px 10px;
  vertical-align: top;
  border-bottom: 1px solid #f0ede8;
  line-height: 1.45;
  word-break: normal;
  overflow-wrap: anywhere;
}
.lit-tier-table tr:hover { background: #fafaf5; }
.lit-table-wrap {
  width: 100%;
  overflow: visible;
}
.lit-th-label {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
}
.lit-th-label .lit-info-icon {
  flex: 0 0 auto;
}
.lit-col-tip {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  width: 280px;
  max-width: min(280px, 70vw);
  background: #1a1a1a;
  color: #fff;
  padding: 11px 13px;
  border-radius: 8px;
  font-size: 11.5px;
  line-height: 1.5;
  font-weight: 400;
  letter-spacing: 0;
  text-transform: none;
  box-shadow: 0 6px 20px rgba(0,0,0,0.25);
  z-index: 80;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity .15s ease, visibility .15s ease;
}
.lit-th-label-right .lit-col-tip {
  left: auto;
  right: 0;
}
.lit-th-label:hover .lit-col-tip,
.lit-th-label:focus-within .lit-col-tip {
  opacity: 1;
  visibility: visible;
}
.lit-study-link { color: #1a5276; font-weight: 500; text-decoration: none; }
.lit-study-link:hover { text-decoration: underline; }
.lit-meta-line { color: #888; font-size: 11px; margin-top: 3px; }
.lit-pill {
  display: inline-block;
  font-size: 10.5px;
  padding: 2px 7px;
  border-radius: 10px;
  margin: 2px 3px 2px 0;
  white-space: nowrap;
  background: #f0f0eb;
  color: #555;
  border: 1px solid #e2e0d8;
}
.lit-pill-direct { background: #e8f5e9; color: #2e7d32; border-color: #c8e6c9; }
.lit-pill-partial { background: #fff8e1; color: #8a6d00; border-color: #ffe082; }
.lit-pill-missing { background: #f5f5f5; color: #777; border-color: #e0e0e0; }
.lit-pill-positive { background: #e8f5e9; color: #2e7d32; border-color: #c8e6c9; }
.lit-pill-negative { background: #fce4ec; color: #ad1457; border-color: #f8bbd0; }
.lit-pill-mixed { background: #fff8e1; color: #8a6d00; border-color: #ffe082; }
.lit-pill-proxy { background: #eef5fb; color: #1a5276; border-color: #c5d3e2; }
.lit-tier-pager {
  margin: 10px 0 0;
  font-size: 12px;
  color: #555;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.lit-tier-pager button {
  padding: 3px 10px;
  border: 1px solid #c0d0e0;
  background: #fff;
  border-radius: 4px;
  cursor: pointer;
  color: #1a5276;
  font-size: 12px;
  font-weight: 500;
}
.lit-tier-pager button:disabled { opacity: 0.35; cursor: default; }
.lit-filtered-out { display: none !important; }
.lit-review-methods {
  font-size: 12.5px;
  color: #555;
  line-height: 1.65;
}
.lit-review-methods code {
  background: #f3f5f8;
  padding: 1px 5px;
  border-radius: 3px;
  font-size: 11.5px;
}
@media (max-width: 900px) {
  .lit-table-wrap { overflow-x: auto; }
  .lit-tier-table { min-width: 760px; }
}
`,Tj=`
/* A deep review can be injected into an otherwise empty Literature shell, so the
   shared card structure must not depend on inject_preclinical_literature.py. */
.lit-review-card{background:#fff;border:1px solid #e8e8e3;border-radius:10px;overflow:visible;margin-bottom:20px}
.lit-review-head{background:#eef5fb;border-left:5px solid #1a6fa8;padding:18px 24px;display:flex;align-items:center;justify-content:space-between;gap:20px}
.lit-review-title{font-family:Georgia,"Times New Roman",serif;font-size:22px;font-weight:600;color:#1a1a1a;margin:0}
.lit-review-source{font-size:12px;color:#1a6fa8;white-space:normal;text-align:right;max-width:70%;line-height:1.5}
.lit-review-body{padding:24px 28px 28px}
.lit-review-intro{font-size:13px;color:#666;line-height:1.6;margin:0 0 18px}
.lit-score-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:16px 0 20px}
.lit-score-badge{position:relative;background:#f0f7fc;border:1px solid #7ab8d9;border-radius:10px;padding:12px 14px;min-height:78px}
.lit-score-label{font-size:11px;font-weight:700;color:#1a6fa8;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px;display:flex;align-items:center;gap:6px}
.lit-score-value{font-size:28px;font-weight:700;color:#1a1a1a;line-height:1}
.lit-score-value span{font-size:14px;color:#888;font-weight:400}
.lit-score-caption{font-size:11px;color:#666;margin-top:5px;line-height:1.35}
.lit-info-icon{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;border:1px solid #7ab8d9;border-radius:50%;font-size:10px;font-weight:700;color:#1a6fa8;background:#fff;cursor:help;line-height:1}
.lit-score-tip{position:absolute;top:calc(100% + 8px);left:0;width:290px;background:#1a1a1a;color:#fff;padding:11px 13px;border-radius:8px;font-size:11.5px;line-height:1.5;font-weight:400;box-shadow:0 6px 20px rgba(0,0,0,.25);z-index:30;opacity:0;visibility:hidden;pointer-events:none;transition:opacity .15s ease,visibility .15s ease}
.lit-score-badge:hover .lit-score-tip,.lit-score-badge:focus-within .lit-score-tip{opacity:1;visibility:visible}
.lit-pill{display:inline-block;font-size:10.5px;padding:2px 7px;border-radius:10px;margin:2px 3px 2px 0;white-space:nowrap;background:#f0f0eb;color:#555;border:1px solid #e2e0d8}
.lit-pill-positive{background:#e8f5e9;color:#2e7d32;border-color:#c8e6c9}
.lit-pill-negative{background:#fce4ec;color:#ad1457;border-color:#f8bbd0}
.lit-pill-mixed{background:#fff8e1;color:#8a6d00;border-color:#ffe082}
.ft-badges{margin-top:5px;display:flex;flex-wrap:wrap;gap:4px}
.ft-badge{font-size:10px;padding:1px 6px;border-radius:9px;border:1px solid #ddd;color:#555;text-decoration:none;white-space:nowrap}
.ft-badge-full{background:#e8f5e9;color:#2e7d32;border-color:#c8e6c9}
.ft-badge-abs{background:#f5f5f5;color:#777}
.ft-badge-pr{background:#eef5fb;color:#1a5276;border-color:#c5d3e2}
.ft-badge-pre{background:#fff8e1;color:#8a6d00;border-color:#ffe082}
.ft-badge-id{background:#fafafa}
.ft-txdir{border:1px solid #e5e5e5;border-radius:8px;padding:12px 14px;margin:14px 0;background:#fcfcfa}
.ft-txdir-head{font-family:"Inter","DieGrotesk",system-ui,sans-serif;font-size:14px;font-weight:700}
.ft-txdir-cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.ft-txdir-cols ul{margin:4px 0 0;padding-left:18px;font-size:12px;color:#444}
.ft-txdir-cols li{margin-bottom:4px}
.ft-col-h{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.03em}
.ft-col-support{color:#2e7d32}.ft-col-caution{color:#ad1457}
.profile-evidence-details{margin:12px 0;border:1px solid #e5e3db;border-radius:6px;padding:8px 12px}
.profile-evidence-details>summary{cursor:pointer;font-size:13px;font-weight:600;padding:3px 0}
.profile-evidence-details[open]>summary{margin-bottom:10px}
.profile-evidence-details p{font-size:13px;line-height:1.5}
.ft-methods{margin:12px 0;border:1px solid #eee;border-radius:6px;padding:8px 12px;background:#fafafa}
.ft-methods summary{cursor:pointer;font-size:12px;font-weight:600;color:#555}
.ft-ft-list li,.ft-q-list li{font-size:12px;color:#666;margin-bottom:2px}
.ft-hist{margin:12px 0;overflow-x:auto}
.ft-hist-h{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:#777;margin-bottom:4px}
@media (max-width:640px){.ft-txdir-cols{grid-template-columns:1fr}}
.lit-tier-table{width:100%;border-collapse:collapse;font-size:12px;line-height:1.35;margin:6px 0}
.lit-tier-table th{text-align:left;font-size:10.5px;font-weight:600;color:#666;text-transform:uppercase;letter-spacing:.02em;padding:4px 8px;border-bottom:1.5px solid #eee;white-space:nowrap}
.lit-tier-table td{padding:4px 8px;border-bottom:1px solid #f2f2ee;vertical-align:top}
.lit-tier-table tbody tr:hover{background:#faf9f5}
.lit-study-link{font-weight:500}
.lit-tier-panel summary{cursor:pointer;font-size:13px;font-weight:700;padding:5px 0}
.lit-tier-panel{margin:6px 0}
.lit-tier-interpretation{font-family:"Inter","DieGrotesk",system-ui,sans-serif;font-size:13px;color:#333;font-weight:700;font-style:italic;margin:8px 0 2px}
.tbl-pager{display:flex;align-items:center;gap:8px;margin:4px 0 10px;font-size:11.5px}
.tbl-pager button{font-size:11.5px;padding:2px 8px;border:1px solid #ddd;border-radius:5px;background:#fff;cursor:pointer}
.tbl-pager button:disabled{opacity:.4;cursor:default}
.tbl-pager-info{color:#888}
`,Dj=`
#back-to-top {
  position: fixed; bottom: 32px; right: 32px; z-index: 1000;
  background: #111; color: #fff; border: none; border-radius: 24px;
  padding: 10px 18px; font-size: 13px; font-weight: 600;
  cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,0.18);
  opacity: 0; pointer-events: none;
  transition: opacity 0.25s ease, transform 0.25s ease;
  transform: translateY(12px);
}
#back-to-top.visible {
  opacity: 1; pointer-events: auto; transform: translateY(0);
}
#back-to-top:hover {
  background: #3B372F; box-shadow: 0 4px 14px rgba(0,0,0,0.25);
}
.sticky-header {
  position: sticky; top: 0; z-index: 100;
  transition: box-shadow 0.25s;
}
.sticky-header.scrolled {
  box-shadow: 0 2px 12px rgba(0,0,0,0.08);
}
.sticky-header.scrolled .hero { padding: 10px 48px 6px; }
.sticky-header.scrolled .hero h1 { font-size: 22px; margin-bottom: 0; }
.sticky-header.scrolled .hero h1 span {
  font-size: 14px; margin-left: 8px; display: inline;
}
.sticky-header.scrolled .hero-ids { display: none; }
.sticky-header.scrolled .summary-banner { padding: 8px 48px; }
.sticky-header.scrolled .summary-banner .tag {
  padding: 3px 10px; font-size: 11px;
}
/* Generic 5-row table paginator controls */
.tbl-pager {
  display: flex; align-items: center; gap: 10px;
  margin: 4px 0 14px; font-size: 12px; color: #6B6558;
}
.tbl-pager .tbl-pager-info { font-variant-numeric: tabular-nums; }
.tbl-pager button {
  border: 1px solid #d8d8d0; background: #fff; color: #3B372F;
  border-radius: 6px; padding: 3px 10px; font-size: 12px; cursor: pointer;
  line-height: 1.4;
}
.tbl-pager button:hover:not(:disabled) { background: #f2f2ec; }
.tbl-pager button:disabled { opacity: 0.4; cursor: default; }


:root {
  --background: 48 24% 96%;
  --foreground: 30 10% 15%;
  --primary: 62 74% 67%;
  --primary-foreground: 0 0% 0%;
  --primary-text: 55 65% 38%;
  --link: 55 65% 38%;
  --link-hover: 55 65% 30%;
  --accent: 62 50% 88%;
  --accent-foreground: 30 10% 20%;
  --ring: 62 74% 55%;
  --muted: 48 15% 93%;
  --muted-foreground: 30 10% 35%;
  --card: 48 24% 96%;
  --card-foreground: 30 10% 15%;
  --border: 48 10% 82%;
  --input: 48 15% 88%;
  --secondary: 48 12% 94%;
  --secondary-foreground: 30 10% 20%;
  --radius: 0.5rem;
}

html { background: hsl(var(--background)); scroll-behavior: smooth; }
body {
  background: hsl(var(--background)); color: hsl(var(--foreground));
  font-family: "DieGrotesk", "Inter", system-ui, -apple-system, BlinkMacSystemFont,
    "Segoe UI", Roboto, sans-serif;
  font-size: 14px; line-height: 1.55;
}
h1, h2, h3, h4, h5, h6 {
  font-family: "Signifier", Georgia, serif; font-weight: 400; letter-spacing: 0;
}
a { color: hsl(var(--link)); text-underline-offset: 2px; }
a:hover { color: hsl(var(--link-hover)); }
:focus-visible { outline: 2px solid hsl(var(--ring)); outline-offset: 2px; }

.sticky-header { background: hsl(var(--background)); }
.sticky-header.scrolled { box-shadow: 0 1px 3px hsl(var(--foreground) / 0.12); }
.top-bar {
  min-height: 52px; padding: 0; background: hsl(var(--card));
  border-bottom: 1px solid hsl(var(--border));
}
.top-bar-inner {
  width: min(100%, 1500px); min-height: 52px; margin: 0 auto;
  padding: 9px 32px; display: flex; align-items: center; gap: 18px;
}
.top-bar .brand {
  color: hsl(var(--foreground)); font-family: "Signifier", Georgia, serif;
  font-size: 19px; line-height: 1; white-space: nowrap;
}
.top-actions { margin-left: auto; gap: 8px; }
.profile-nav-btn {
  height: 32px; padding: 0 12px; border: 1px solid hsl(var(--border));
  border-radius: calc(var(--radius) - 2px); background: hsl(var(--background));
  color: hsl(var(--secondary-foreground)); font-size: 12px; font-weight: 600;
  box-shadow: none; transition: background-color .2s ease-out, border-color .2s ease-out;
}
.profile-nav-btn:hover {
  background: hsl(var(--accent)); border-color: hsl(var(--ring));
  color: hsl(var(--accent-foreground)); text-decoration: none;
}
#profile-dashboard-link {
  background: hsl(var(--primary)); border-color: hsl(var(--ring));
  color: hsl(var(--primary-foreground));
}
#profile-dashboard-link:hover { background: hsl(var(--primary) / 0.88); color: hsl(var(--primary-foreground)); }
.profile-nav-btn svg { width: 15px; height: 15px; }

.hero { padding: 0; background: hsl(var(--background)); border: 0; }
.hero-inner {
  width: min(100%, 1500px); margin: 0 auto; padding: 30px 32px 22px;
}
.profile-eyebrow {
  margin-bottom: 8px; color: hsl(var(--muted-foreground));
  font-size: 12px; font-weight: 600;
}
.hero h1 {
  margin: 0; color: hsl(var(--foreground)); font-size: clamp(32px, 4vw, 46px);
  line-height: 1.05;
}
.hero h1 span {
  margin-top: 7px; color: hsl(var(--muted-foreground));
  font-family: "DieGrotesk", "Inter", system-ui, sans-serif;
  font-size: 18px; font-weight: 400; line-height: 1.35;
}
.hero-ids, .hero-synonyms {
  margin-top: 10px; color: hsl(var(--muted-foreground)); font-size: 12px;
}
.hero-alias-toggle {
  padding: 0; border: 0; background: none; color: hsl(var(--link));
  font: inherit; cursor: pointer; text-decoration: underline;
  text-underline-offset: 2px;
}
.hero-alias-toggle:focus-visible {
  outline: 2px solid hsl(var(--ring)); outline-offset: 3px; border-radius: 2px;
}
.hero-ids a { color: hsl(var(--link)); }
.hero-ids .sep { margin: 0 8px; color: hsl(var(--border)); }

.summary-banner {
  padding: 0; background: hsl(var(--secondary));
  border-top: 1px solid hsl(var(--border)); border-bottom: 1px solid hsl(var(--border));
}
.summary-banner-inner {
  width: min(100%, 1500px); margin: 0 auto; padding: 13px 32px;
}
.summary-tags { gap: 7px; }
.tag {
  padding: 4px 10px; border-width: 1px; border-radius: 9999px;
  font-size: 11px; font-weight: 600; line-height: 1.35;
}
.tag.highlight {
  background: hsl(var(--primary)); border-color: hsl(var(--ring));
  color: hsl(var(--primary-foreground));
}
.tag.axis.dis, .tag.axis.dev, .tag.cov {
  background: hsl(var(--background)); border-color: hsl(var(--border));
  color: hsl(var(--secondary-foreground));
}
.tag.blue { color: hsl(var(--link)); border-color: hsl(var(--link) / .55); background: hsl(var(--link) / .06); }

.section-nav {
  width: min(calc(100% - 64px), 1436px); margin: 20px auto 0; padding: 0;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px;
}
.section-nav-heading {
  grid-column: 1 / -1; margin-bottom: 2px; color: hsl(var(--muted-foreground));
  font-size: 12px; font-weight: 600;
}
.nav-card {
  min-height: 46px; padding: 9px 11px; gap: 9px;
  border: 1px solid hsl(var(--border)); border-radius: var(--radius);
  background: hsl(var(--card)); color: hsl(var(--card-foreground)); box-shadow: none;
}
.nav-card:hover {
  background: hsl(var(--accent)); border-color: hsl(var(--ring));
  color: hsl(var(--accent-foreground)); box-shadow: none; text-decoration: none;
}
.nav-icon {
  width: 28px; height: 28px; border: 1px solid hsl(var(--border));
  border-radius: calc(var(--radius) - 2px); background: hsl(var(--secondary));
  color: hsl(var(--primary-text)); font-size: 10px; font-weight: 700;
}
.nav-label { font-size: 12px; font-weight: 600; line-height: 1.25; }

.content-area {
  width: min(calc(100% - 64px), 1436px); margin: 0 auto; padding: 0 0 64px;
}
.target-infographics { margin: 20px 0 16px; gap: 12px; }
.target-infographic {
  border: 1px solid hsl(var(--border)); border-radius: var(--radius);
  background: hsl(var(--card)); box-shadow: 0 1px 2px hsl(var(--foreground) / .05);
}
.target-infographic figcaption {
  border-top-color: hsl(var(--border)); color: hsl(var(--muted-foreground));
  font-size: 11px; letter-spacing: 0;
}
.target-infographic.has-external-text figcaption { padding: 0; }
@font-face { font-family: "Inter Tight"; src: url("/fonts/inter-tight-variable.ttf") format("truetype"); font-weight: 100 900; font-style: normal; font-display: swap; }
.infographic-supporting-text { display: grid; font-family: "Inter Tight", Arial, sans-serif; color: hsl(var(--foreground)); }
.infographic-supporting-text section { min-width: 0; padding: 18px; }
.infographic-supporting-text p { margin: 0 0 12px; font-size: 14px; line-height: 1.45; font-weight: 400; letter-spacing: 0; }
.infographic-supporting-text h4 { margin: 14px 0 6px; font-size: 12px; line-height: 1.3; font-weight: 500; }
.infographic-supporting-text a { overflow-wrap: anywhere; text-decoration: underline; text-underline-offset: 2px; }
.has-external-text .infographic-caption-actions { padding: 8px 12px; border-top: 1px solid hsl(var(--border)); }
#infographic-lightbox { padding: 56px 24px; }
#infographic-lightbox .ilb-content {
  margin: 0; width: min(1200px, 100%); max-height: calc(100dvh - 112px);
  overflow: auto; overscroll-behavior: contain; border-radius: 6px;
  background: #FAF9F3; color: #292721; cursor: default;
  box-shadow: 0 10px 48px rgba(0,0,0,.5);
}
#infographic-lightbox .ilb-content img {
  display: block; width: 100%; height: auto; max-width: 100%; max-height: none;
  border-radius: 0; box-shadow: none;
}
#infographic-lightbox .ilb-content figcaption { margin: 0; padding: 0; }
@media screen and (max-width: 520px) {
  .infographic-supporting-text { grid-template-columns: 1fr !important; }
}
@media print {
  .infographic-caption-actions { display: none; }
  .infographic-supporting-text section { break-inside: avoid; }
}
.hl-summary, .section {
  border: 1px solid hsl(var(--border)); border-radius: var(--radius);
  background: hsl(var(--card)); box-shadow: 0 1px 2px hsl(var(--foreground) / .05);
}
.hl-summary { margin-top: 20px; }
.section { margin-top: 14px; scroll-margin-top: 132px; }
.section-header {
  min-height: 50px; padding: 13px 16px; gap: 10px;
  border: 0; border-bottom: 1px solid hsl(var(--border));
  background: hsl(var(--secondary)); color: hsl(var(--secondary-foreground));
}
.section-header[data-collapsible="1"]:hover {
  filter: none; background: hsl(var(--accent));
}
.section-header h2 {
  color: hsl(var(--foreground)); font-size: 18px; font-weight: 600; line-height: 1.2;
}
.section-header h2 a, .section-header h2 a:hover { color: inherit; }
.section-header h2 a::after { content: none; }
.s-source {
  color: hsl(var(--muted-foreground)); font-size: 11px; line-height: 1.3;
}
.s-source a { color: hsl(var(--link)); }
.section-body { padding: 18px 20px 22px; background: hsl(var(--card)); }
.section-header[data-collapsible="1"] .collapse-arrow {
  margin-left: 8px; color: hsl(var(--primary-text)); font-size: 13px;
}
.section-header[data-collapsible="1"]:focus { outline: 2px solid hsl(var(--ring)); outline-offset: -2px; }

.hl-table, .section-body table {
  border-collapse: collapse; border-color: hsl(var(--border));
  color: hsl(var(--foreground)); font-size: 12px;
}
.hl-table th, .section-body table th {
  background: hsl(var(--muted)); color: hsl(var(--muted-foreground));
  border-color: hsl(var(--border)); font-size: 11px;
  text-transform: none; letter-spacing: 0;
}
.hl-table td, .section-body table td { border-color: hsl(var(--border)); }
.hl-table tr.hl-highlight td { background: hsl(var(--accent)); }
.section-body table tbody tr:hover td { background: hsl(var(--muted) / .55); }
.sc-label, .tp-cat { text-transform: none; letter-spacing: 0; }

.score-card, .axis-audit-card, .ad-card, .ad-atlas-panel, .lit-review-card,
.safety-subsection, .expr-cell, .conclusion {
  border: 1px solid hsl(var(--border)); border-radius: var(--radius);
  background: hsl(var(--card)); box-shadow: none;
}
.axis-audit-card {
  box-sizing: border-box; overflow: hidden; padding: 14px 16px; margin-bottom: 12px;
  border: 1px solid #ddd9ca; border-radius: 7px;
}

/* Published atlas uses the same Phylo tokens as the surrounding profile. */
#ad-published-atlas .ad-atlas-kpi,
#ad-published-atlas .ad-atlas-signal {
  background: hsl(var(--card)); border-color: hsl(var(--border));
}
#ad-published-atlas .ad-atlas-cell-track {
  background: hsl(var(--muted)); border-color: hsl(var(--border));
}
#ad-published-atlas .ad-atlas-cell-fill { background: hsl(var(--primary)); }
#ad-published-atlas .ad-atlas-theme-pill,
#ad-published-atlas .ad-atlas-theme-chip,
#ad-published-atlas .ad-atlas-dir.down {
  background: hsl(var(--muted)); border-color: hsl(var(--border)); color: hsl(var(--foreground));
}
#ad-published-atlas .ad-atlas-theme-chip:hover,
#ad-published-atlas .ad-atlas-theme-chip.active,
#ad-published-atlas .ad-atlas-dir.up {
  background: hsl(var(--accent)); border-color: hsl(var(--ring)); color: hsl(var(--accent-foreground));
}
#ad-published-atlas .ad-atlas-method { background: hsl(var(--secondary)); border-color: hsl(var(--primary-text)); }
#ad-published-atlas .ad-atlas-signal-source,
#ad-published-atlas .ad-atlas-cell-count,
#ad-published-atlas .ad-atlas-kpi span { color: hsl(var(--muted-foreground)); }
#ad-published-atlas .ad-atlas-ref-label { border-color: hsl(var(--muted-foreground)); }
#ad-published-atlas .ad-atlas-ref-label:hover { color: hsl(var(--link-hover)); }
#ad-published-atlas .ad-atlas-ref-pop { background: hsl(var(--foreground)); color: hsl(var(--background)); }
#ad-published-atlas .ad-atlas-ref-pop a { color: hsl(var(--primary)); }
#ad-published-atlas .ad-atlas-stat { flex-wrap: wrap; gap: 2px 5px; white-space: normal; }
#ad-published-atlas .ad-atlas-stat-value { color: hsl(var(--foreground)); white-space: nowrap; }
.axis-audit-summary {
  display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 7px;
}
.axis-audit-score { font-size: 17px; font-weight: 650; }
.axis-audit-pill {
  padding: 3px 7px; border-radius: 10px; background: #eeeadd;
  font-size: 10px; text-transform: uppercase;
}
.axis-audit-card > p { margin: 9px 0; line-height: 1.5; }
.axis-audit-content-block {
  box-sizing: border-box; margin: 13px 0 0; padding-top: 12px;
  border-top: 1px solid #ebe8dc;
}
.axis-audit-content-heading, .axis-audit-evidence-heading {
  margin: 0 0 8px; color: #34322d; font-size: 11px; font-weight: 700;
  letter-spacing: .03em; text-transform: uppercase;
}
.axis-audit-content-block p { margin: 0; line-height: 1.55; }
.axis-audit-evidence-group {
  box-sizing: border-box; margin: 13px 0 0; padding: 12px 14px;
  border: 1px solid #ebe8dc; border-radius: 6px; background: #f8f7f2;
}
.axis-audit-evidence-group + .axis-audit-evidence-group { margin-top: 11px; }
.axis-audit-card ul.axis-audit-evidence-list, .section-body ul.axis-audit-warnings {
  box-sizing: border-box; max-width: 100%; margin: 0 !important;
  padding: 0 0 0 25px !important; list-style: disc outside !important;
}
.axis-audit-card ul.axis-audit-evidence-list li, .section-body ul.axis-audit-warnings li {
  margin: 0 0 8px; padding-left: 3px; line-height: 1.5; overflow-wrap: anywhere;
}
.axis-audit-card ul.axis-audit-evidence-list li:last-child,
.section-body ul.axis-audit-warnings li:last-child { margin-bottom: 0; }
.axis-audit-card ul.axis-audit-evidence-list li::marker,
.section-body ul.axis-audit-warnings li::marker { color: #7b812f; }
.axis-audit-source { margin-top: 14px !important; padding-top: 10px; border-top: 1px solid #ebe8dc; }
.axis-audit-table-wrap { overflow: auto; }
.axis-audit-table { width: 100%; border-collapse: collapse; font-size: 11px; }
.axis-audit-table th, .axis-audit-table td {
  padding: 6px; border-bottom: 1px solid #ebe8dc; text-align: left; vertical-align: top;
}
.axis-audit-warnings { margin-top: 12px !important; color: #765b2a; font-size: 11px; }
.score-card { padding: 14px; }
.ad-atlas-search, .section-body input[type="search"], .section-body input[type="text"],
.section-body select {
  border: 1px solid hsl(var(--input)); border-radius: calc(var(--radius) - 2px);
  background: hsl(var(--background)); color: hsl(var(--foreground)); font-family: inherit;
}
.tbl-pager button, .ad-atlas-pager button {
  min-height: 30px; border: 1px solid hsl(var(--input));
  border-radius: calc(var(--radius) - 2px); background: hsl(var(--background));
  color: hsl(var(--secondary-foreground)); font-family: inherit;
}
.tbl-pager button:hover:not(:disabled), .ad-atlas-pager button:hover:not(:disabled) {
  background: hsl(var(--accent)); border-color: hsl(var(--ring));
}

#back-to-top {
  bottom: 24px; right: 24px; padding: 8px 12px;
  border: 1px solid hsl(var(--ring)); border-radius: calc(var(--radius) - 2px);
  background: hsl(var(--primary)); color: hsl(var(--primary-foreground));
  box-shadow: 0 1px 3px hsl(var(--foreground) / .16); font-family: inherit;
}
#back-to-top:hover { background: hsl(var(--primary) / .88); box-shadow: 0 2px 5px hsl(var(--foreground) / .18); }

.sticky-header.scrolled .hero { padding: 0; }
.sticky-header.scrolled .hero-inner { padding: 10px 32px 8px; }
.sticky-header.scrolled .hero h1 { margin: 0; font-size: 24px; }
.sticky-header.scrolled .hero h1 span { margin: 0 0 0 8px; font-size: 13px; }
.sticky-header.scrolled .profile-eyebrow,
.sticky-header.scrolled .hero-ids,
.sticky-header.scrolled .hero-synonyms { display: none; }
.sticky-header.scrolled .summary-banner { padding: 0; }
.sticky-header.scrolled .summary-banner-inner { padding: 7px 32px; }
.sticky-header.scrolled .summary-banner .tag { padding: 3px 8px; font-size: 10px; }

::-webkit-scrollbar { width: 4px; height: 4px; }
::-webkit-scrollbar-thumb { background: hsl(var(--muted-foreground) / .3); border-radius: 9999px; }
::-webkit-scrollbar-track { background: transparent; }
* { scrollbar-width: thin; scrollbar-color: hsl(var(--muted-foreground) / .3) transparent; }

@media (max-width: 760px) {
  .top-bar-inner { padding: 9px 16px; flex-wrap: wrap; gap: 10px; }
  .top-actions { width: 100%; margin-left: 0; overflow-x: auto; padding-bottom: 2px; }
  .profile-nav-btn { flex: 0 0 auto; }
  .hero-inner { padding: 24px 16px 18px; }
  .hero h1 { font-size: 34px; }
  .hero h1 span { font-size: 16px; }
  .hero-ids .sep { display: none; }
  .hero-ids a { margin-right: 8px; }
  .summary-banner-inner { padding: 11px 16px; }
  .section-nav, .content-area { width: calc(100% - 32px); }
  .section-nav { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .section-header { padding: 12px 14px; flex-wrap: wrap; }
  .section-header h2 { font-size: 17px; }
  .s-source { width: 100%; margin-left: 0; text-align: left; }
  .section-body { padding: 16px; overflow-x: auto; }
  .sticky-header.scrolled .hero-inner { padding: 9px 16px 7px; }
  .sticky-header.scrolled .summary-banner-inner { padding: 6px 16px; }
}

@media (max-width: 360px) {
  .section-nav { grid-template-columns: 1fr; }
  .hero h1 { font-size: 30px; }
}

@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  *, *::before, *::after { animation-duration: .01ms !important; transition-duration: .01ms !important; }
}

.profile-info-button {
  appearance: none; border: 0; padding: 0 2px; background: none;
  color: #6B6558; font: inherit; font-size: 0.85em; cursor: pointer;
}
.profile-info-tooltip {
  position: fixed; z-index: 10000; top: 0; left: 0;
  width: max-content; max-width: min(360px, calc(100vw - 16px));
  padding: 10px 12px; border: 1px solid #d8d5c8; border-radius: 6px;
  background: #fffdf7; color: #2A2622;
  font: 400 13px/1.5 "DieGrotesk", sans-serif;
  white-space: normal; text-transform: none; letter-spacing: normal;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.16); pointer-events: none;
}

/* The original admission channels, ordered for scanning in the target header. */
.hero-admission { margin-top: 10px; }
.hero-admission .admission-reasons { margin: 4px 0 0; padding-left: 18px; list-style: disc; }
.hero-admission .admission-reasons li { padding-left: 2px; line-height: 1.5; }
.hero-admission-note { margin-top: 4px; }
`,Mj=`.bde-table td,.bde-table th{padding:7px 12px;border-bottom:1px solid #EEEDE6;}.bde-table thead th{background:#EFEEE7;font-size:12px;font-weight:600;color:#4A453C;border-bottom:2px solid #E3E1D8;text-align:left;}.bde-table td.bde-num,.bde-table th.bde-num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}.bde-table tbody tr:hover{background:#f9f9f5;}.bde-sig{color:#468503;font-weight:600;font-size:11px;}.bde-nsig{color:#9B9487;font-size:11px;}
`,Oj=`#literature-body:has(.lit-ind-block) > .empty-state{display:none}
#literature:not(:has(.lit-ind-block)) > .section-header > .s-source{display:none}
`,Lj=`.ea-table td,.ea-table th{padding:6px 12px;border-bottom:1px solid #EEEDE6;text-align:left;}.ea-table thead th{background:#EFEEE7;font-size:12px;font-weight:600;color:#4A453C;border-bottom:2px solid #E3E1D8;}.ea-table td.ea-num,.ea-table th.ea-num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}.ea-table tbody tr:hover{background:#f9f9f5;}
`,zj=`.executive-snapshot-context { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 5px; margin: 0 0 16px; font-size: 16px; color: #343127; }
.executive-snapshot-context > span { margin-left: auto; padding-left: 16px; font-size: 13px; color: #756f62; }
.executive-snapshot-rows { margin: 0; border-top: 1px solid #e3e1d8; }
.executive-snapshot-row { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: 24px; padding: 13px 0; border-bottom: 1px solid #e3e1d8; }
.executive-snapshot-row:last-child { border-bottom: 0; padding-bottom: 0; }
.executive-snapshot-row dt { font-size: 13px; font-weight: 600; color: #645f51; }
.executive-snapshot-row dt a { color: inherit; text-decoration: none; }
.executive-snapshot-row dt a:hover { text-decoration: underline; color: #393a12; }
.executive-snapshot-row dt a span { color: #909337; }
.executive-snapshot-row dd { margin: 0; min-width: 0; }
.executive-snapshot-row dd > strong { font-size: 14px; font-weight: 600; line-height: 1.45; color: #343127; }
.executive-snapshot-row dd p { margin: 3px 0 0; max-width: 100ch; font-size: 12px; line-height: 1.55; color: #756f62; }
@media (max-width: 640px) {
  .executive-snapshot-context > span { width: 100%; margin: 4px 0 0; padding: 0; }
  .executive-snapshot-row { grid-template-columns: 1fr; gap: 5px; padding: 12px 0; }
}
`,Bj={base:Aj,genetics:Nj,baseline:kj,literature:Rj,deepLiterature:Tj,theme:Dj,bulk:Mj,literatureEmpty:Oj,expressionAtlas:Lj,executiveSummary:zj};function Fj(t){return t.map(a=>Bj[a]).join(`
`)}const ns=["summary","mendelian-evidence","therapeutic-direction","genetics","expression-baseline","biology","genebass","bulk-de","rna-expression-atlas","reactome-pathways","nsclc-evidence","dcm-cellxgene","nsclc-cellxgene","crc-cellxgene","uc-cellxgene","ckd-cellxgene","hf-cellxgene","gastric-cellxgene","pdac-cellxgene","rcc-cellxgene","ms-cellxgene","ihd-cellxgene","ipf-cellxgene","copd-cellxgene","als-cellxgene","sle-cellxgene","ra-cellxgene","cd-cellxgene","ftd-cellxgene","psp-cellxgene","vad-cellxgene","sjo-cellxgene","disease-mechanism-pdac","disease-mechanism-gastric","disease-mechanism-rcc","disease-mechanism-ms","disease-mechanism-ihd","disease-mechanism-ipf","disease-mechanism-copd","disease-mechanism-als","disease-mechanism-sle","disease-mechanism-ra","disease-mechanism-cd","disease-mechanism-ftd","disease-mechanism-psp","disease-mechanism-vad","disease-mechanism-sjo","disease-mechanism-hf","disease-mechanism-ckd","disease-mechanism-nsclc","disease-mechanism-autoimmune","disease-mechanism-dcm","disease-biomarker-dcm","disease-biomarker-nsclc","ad-cellxgene","ad-published-atlas","ad-mechanisms","tractability","competitive-landscape","literature","safety","gaps"],Px={summary:{label:"Executive Summary",icon:"DS"},"mendelian-evidence":{label:"Mendelian Evidence",icon:"ME"},"therapeutic-direction":{label:"Therapeutic Direction",icon:"TD"},genetics:{label:"Genetics",icon:"GEN"},"expression-baseline":{label:"Baseline Expression",icon:"EX"},biology:{label:"Target Biology",icon:"TB"},"reactome-pathways":{label:"Reactome Pathways",icon:"RP"},"ckd-cellxgene":{label:"Kidney scRNA",icon:"KD"},"disease-mechanism-ckd":{label:"Mechanism (CKD)",icon:"MC"},tractability:{label:"Therapeutic Potential",icon:"TP"},"competitive-landscape":{label:"Competitive Landscape",icon:"CL"},literature:{label:"Literature",icon:"LR"},safety:{label:"Safety Profile",icon:"SF"},gaps:{label:"Gaps & Opportunities",icon:"GO"},"bulk-de":{label:"Bulk RNA DE",icon:"BD"},"sjo-cellxgene":{label:"scRNA",icon:"CX"},"disease-mechanism-sjo":{label:"Mechanism (SJO)",icon:"MC"},"ra-cellxgene":{label:"scRNA",icon:"CX"},"disease-mechanism-ra":{label:"Mechanism (RA)",icon:"MC"},"ihd-cellxgene":{label:"scRNA",icon:"CX"},"disease-mechanism-ihd":{label:"Mechanism (IHD)",icon:"MC"},"ad-cellxgene":{label:"CELLxGENE",icon:"CX"},"ad-published-atlas":{label:"AD Atlases",icon:"PA"},"ad-mechanisms":{label:"AD Mechanisms",icon:"AM"},"ipf-cellxgene":{label:"scRNA",icon:"CX"},"disease-mechanism-ipf":{label:"Mechanism (IPF)",icon:"MC"},"dcm-cellxgene":{label:"Cardiac scRNA",icon:"CM"},"disease-mechanism-dcm":{label:"Mechanism (DCM)",icon:"MC"},"hf-cellxgene":{label:"Heart scRNA",icon:"HX"},"disease-mechanism-hf":{label:"Mechanism (HF)",icon:"MC"},"rna-expression-atlas":{label:"Expression Atlas",icon:"EA"},"nsclc-evidence":{label:"NSCLC Evidence",icon:"NL"},"nsclc-cellxgene":{label:"Lung scRNA",icon:"LX"},"crc-cellxgene":{label:"Colon scRNA",icon:"CR"},"rcc-cellxgene":{label:"scRNA",icon:"CX"},"disease-mechanism-rcc":{label:"Mechanism (RCC)",icon:"MC"},"disease-mechanism-als":{label:"Mechanism (ALS)",icon:"MC"},"disease-mechanism-nsclc":{label:"Mechanism (NSCLC)",icon:"MC"},"disease-biomarker-nsclc":{label:"Biomarkers",icon:"BM"},"cd-cellxgene":{label:"scRNA",icon:"CX"},"disease-mechanism-cd":{label:"Mechanism (CD)",icon:"MC"},"sle-cellxgene":{label:"scRNA",icon:"CX"},"disease-mechanism-sle":{label:"Mechanism (SLE)",icon:"MC"},"disease-biomarker-dcm":{label:"Biomarkers",icon:"BM"},"ftd-cellxgene":{label:"scRNA",icon:"CX"},"psp-cellxgene":{label:"scRNA",icon:"CX"},"vad-cellxgene":{label:"scRNA",icon:"CX"},"disease-mechanism-ftd":{label:"Mechanism (FTD)",icon:"MC"},"disease-mechanism-psp":{label:"Mechanism (PSP)",icon:"MC"},"disease-mechanism-vad":{label:"Mechanism (VAD)",icon:"MC"},"als-cellxgene":{label:"scRNA",icon:"CX"},genebass:{label:"Genebass Burden",icon:"GB"},"pdac-cellxgene":{label:"PDAC tumor scRNA",icon:"PX"},"disease-mechanism-pdac":{label:"Mechanism (PDAC)",icon:"MC"},"gastric-cellxgene":{label:"Stomach scRNA",icon:"GA"},"disease-mechanism-gastric":{label:"Mechanism (Gastric)",icon:"MC"},"copd-cellxgene":{label:"scRNA",icon:"CX"},"disease-mechanism-copd":{label:"Mechanism (COPD)",icon:"MC"},"uc-cellxgene":{label:"Colon scRNA",icon:"UC"},"disease-mechanism-autoimmune":{label:"Mechanism (Autoimmune)",icon:"MC"},"ms-cellxgene":{label:"scRNA",icon:"CX"},"disease-mechanism-ms":{label:"Mechanism (MS)",icon:"MC"}},Pj=new Set(["A4GALT","ABCA1","ABCA7","ABCC8","ABCC9","ABCG8","ABI3","ABL1","ABO","ACACA","ACE","ACHE","ACKR3","ACTA1","ACTC1","ACTN2","ACVR1","ACVR1B","ACVR2A","ADAM10","ADCY7","ADORA2A","ADORA2B","ADRA1A","ADRA1B","ADRA1D","ADRA2A","ADRA2C","ADRB1","ADRB2","ADRB3","AFF3","AGER","AGTR1","AKAP11","AKAP6","AKT1","AKT2","ALDH2","ALDOA","ALK","ALOX5","AMER1","ANK2","ANKRD1","ANKRD55","AP2M1","AP2S1","APC","APH1B","APOE","APOL1","APP","AR","ARF4","ARHGAP26","ARHGEF12","ARID1A","ARID1B","ARID2","ASXL1","ATG16L1","ATIC","ATM","ATP1A1","ATP1A3","ATP1B1","ATP2A2","ATP4A","ATP4B","ATP6V1A","ATP6V1B2","ATP6V1C1","ATR","ATXN7L3","AVPR2","AXIN2","AXL","BACE1","BACE2","BACH2","BAG3","BAG5","BAP1","BARD1","BAX","BAZ1A","BCHE","BCL2","BCL2L1","BCL2L11","BCL9L","BCOR","BDNF","BICC1","BIN1","BLM","BMP4","BMPR2","BPTF","BRAF","BRCA1","BRCA2","BRD3","BRD4","BRIP1","BRMS1","BTK","BUB1B","BUB3","C10orf71","C1QA","C1QB","C2","C3","CA1","CA12","CA2","CA4","CACNA1C","CACNA1D","CACNA1S","CAMK1D","CAMK2D","CAND2","CAP2","CARD11","CASP10","CASP8","CASR","CASS4","CASZ1","CAV1","CBLB","CBX1","CCDC6","CCL2","CCL20","CCL21","CCL22","CCN4","CCND1","CCND2","CCNE1","CCR1","CCR2","CCR6","CCT2","CCT5","CD19","CD2","CD200","CD226","CD274","CD2AP","CD33","CD38","CD40","CD44","CD47","CD74","CD80","CD83","CD86","CDC5L","CDH1","CDH11","CDH3","CDK1","CDK12","CDK4","CDK5","CDK5R1","CDK6","CDKAL1","CDKN1A","CDKN1B","CDKN2A","CDKN2B","CEACAM5","CETP","CFHR5","CHEK2","CHRM2","CHRNA5","CHRNA7","CIITA","CLASRP","CLCNKA","CLDN18","CLIP1","CLK2","CLTC","CLU","COA6","COL4A3","COL4A4","COL4A5","COL6A3","COL6A5","COPA","COPG1","COPZ1","COX5A","CPEB4","CPS1","CPSF4","CPSF6","CR1","CREBBP","CRK","CRTC1","CRYAB","CSF1R","CSF2RB","CSF3R","CSRP3","CST3","CTLA4","CTNNA1","CTNNA3","CTNNB1","CTSB","CTSH","CUBN","CUL2","CUX1","CX3CL1","CXCL12","CXCR2","CXCR4","CYLD","DDR2","DDX1","DDX39B","DES","DHFR","DHODH","DICER1","DLD","DMD","DNAJB11","DNAJC10","DNASE1","DNM1L","DNMT1","DNMT3A","DOLK","DPP4","DPYD","DRD1","DRD2","DRD3","DRD4","DSC2","DSG2","DSP","DTNA","DUSP6","EDNRA","EGFR","EGLN1","EGLN2","EIF2AK4","EIF3A","EIF3E","ELN","EMD","EML4","ENO1","ENPEP","EOMES","EP300","EPAS1","EPCAM","EPHA1","EPHA2","EPHA3","EPHA7","EPOR","ERAP1","ERBB2","ERBB3","ERBB4","ESR1","ESRRG","ETS1","EYA4","EZH2","EZR","F11","F2","F5","FAN1","FANCD2","FAP","FAS","FASLG","FAT1","FAT4","FBN1","FBN2","FBXO11","FBXW11","FBXW7","FCER1A","FCGR2A","FCGR2B","FCRL3","FERMT2","FGF5","FGFR1","FGFR2","FGFR3","FGFR4","FHIT","FHL1","FHL2","FHOD3","FKTN","FLCN","FLII","FLNA","FLNC","FLT1","FLT3","FLT4","FOLH1","FOLR1","FOXA2","FOXF2","FOXK1","FOXP1","FTO","FUBP1","FXYD2","FYN","GART","GATA3","GATA6","GATAD1","GATM","GCGR","GCKR","GET3","GHR","GHSR","GLP1R","GM2A","GNAS","GOPC","GPA33","GPC3","GPR35","GPR65","GRB2","GRIN1","GRIN2A","GRIN2B","GRIN2C","GRIN2D","GRIN3A","GRIN3B","GRK5","GRN","GSK3B","GUCY1A1","GUCY2C","GUK1","HAND2","HBB","HCN4","HFE","HGF","HLA-DRB1","HLF","HMGA2","HMGB1","HMGCR","HMOX1","HNF1A","HNF1B","HOXB13","HRAS","HRH2","HSPB7","HTR1A","HTR2A","HTR2C","ICOS","ID3","IDO1","IFNAR1","IFNAR2","IFNGR2","IGF1R","IGF2BP2","IKBKB","IL10","IL12RB2","IL17RA","IL18RAP","IL1B","IL1R1","IL23R","IL2RA","IL2RB","IL34","IL6","IL6R","IL6ST","IL7R","INPP5D","INS","INSR","IRAK4","IREB2","IRF1","IRGM","ITGA4","ITGB1","ITGB5","ITGB6","ITGB7","JAK1","JAK2","JAK3","JAZF1","JPH2","JUP","KAT8","KCNE1","KCNH2","KCNJ11","KCNJ5","KCNQ1","KCTD5","KDM5C","KDR","KEAP1","KIF18B","KIF5B","KIT","KLF5","KLF6","KMT2C","KMT2D","KNL1","KRAS","LAG3","LAMA2","LAMA4","LAMP2","LAMTOR3","LDB3","LDLR","LEF1","LGALS3","LGR5","LMNA","LMOD2","LPA","LPL","LPP","LRIG1","LRIG3","LRP1B","LRP2","LZTR1","MAGOH","MAP2K1","MAP2K2","MAP2K5","MAP2K6","MAP3K1","MAP3K13","MAP3K7CL","MAPK1","MAPK14","MAPT","MARK2","MAS1","MDM2","MECOM","MEF2C","MET","METTL1","MITF","MKS1","MLH1","MLIP","MMACHC","MME","MMP2","MMP7","MPO","MPPED2","MS4A1","MS4A6A","MSH2","MSH6","MSLN","MST1R","MT-CYB","MT-ND1","MT-ND4","MT-ND5","MTAP","MTOR","MTSS1","MUC1","MUC13","MUC16","MUC6","MUTYH","MYBPC3","MYC","MYCN","MYH6","MYH7","MYH7B","MYH9","MYL2","MYL3","MYL4","MYL7","MYLK3","MYPN","MYZAP","NBN","NCF4","NCK2","NCOA2","NCOA4","NCOR1","NCOR2","NDRG1","NDUFA13","NDUFA5","NDUFA6","NDUFA8","NDUFA9","NDUFAB1","NDUFB11","NDUFB4","NDUFB7","NDUFB8","NDUFB9","NDUFC1","NDUFC2","NDUFS1","NDUFS2","NDUFS3","NDUFS4","NDUFS5","NDUFS6","NDUFS8","NDUFV1","NDUFV2","NEBL","NECTIN4","NEDD4L","NEU1","NEXN","NF1","NFAT5","NFATC1","NFATC2","NFE2L2","NFIA","NFKB1","NFKB2","NHLRC2","NKX2-5","NMB","NOC4L","NOD2","NOP56","NOS2","NOTCH1","NOTCH2","NPHS1","NPHS2","NPM1","NPPA","NPR1","NPR2","NPR3","NR3C1","NR3C2","NRAP","NRAS","NRG1","NRIP1","NT5E","NTRK1","NTRK2","NTRK3","NUP93","OGG1","OPA1","OPRM1","PABPC1","PALB2","PARK7","PARN","PARP1","PBRM1","PBX1","PCCB","PCSK9","PDCD1","PDE1A","PDE1C","PDE3A","PDE3B","PDE4B","PDE4D","PDE5A","PDE6A","PDE7A","PDE9A","PDGFRA","PDGFRB","PDILT","PDLIM3","PER1","PFN1","PGM1","PHACTR1","PICALM","PIEZO1","PIK3CA","PIK3CB","PIK3R1","PIK3R2","PILRA","PITX2","PKD1","PKD2","PKP2","PLAT","PLCG2","PLEKHA3","PLEKHM2","PLK1","PLN","PMS2","PNPLA2","PODXL","POLA2","POLD1","POLD2","POLD4","POLE","POLE2","POLQ","POLR2L","POT1","PPA2","PPARA","PPARG","PPARGC1A","PPCS","PPFIA1","PPP1R13L","PPT1","PRDM1","PRDM16","PREX2","PRF1","PRIM2","PRKAG2","PRKCA","PRKD1","PROM1","PROX1","PRRX1","PSCA","PSEN1","PSEN2","PSMA3","PSMA6","PSMC5","PSMD7","PTCH1","PTDSS1","PTEN","PTGER4","PTGS1","PTGS2","PTK2","PTK2B","PTK6","PTPN11","PTPN13","PTPN2","PTPN22","PTPRC","PTPRK","QKI","RAD51B","RAD51C","RAD51D","RAF1","RAPGEF5","RASGEF1C","RASGRP1","RB1","RBM10","RBM20","REG4","RET","RHOA","RIC8A","RMND1","RNASEH1","RNF220","RNF43","RNLS","ROCK1","ROCK2","ROS1","RPA1","RPL3L","RPRD1B","RPS3","RPTOR","RRM1","RRM2","RRM2B","RTEL1","RUNX1","RXFP1","RXRA","RXRG","RYR2","S1PR1","S1PR4","S1PR5","SAA1","SACS","SBF1","SCARB1","SCD","SCN5A","SCO2","SDC4","SDCCAG8","SDHA","SEC61B","SEMA5B","SERPINC1","SETBP1","SETD2","SFRP4","SGCA","SGCB","SGCD","SGCG","SH2B3","SHARPIN","SHROOM3","SIGMAR1","SIK3","SLC12A1","SLC12A3","SLC18A2","SLC22A2","SLC22A5","SLC24A4","SLC26A3","SLC2A9","SLC30A8","SLC34A1","SLC34A2","SLC39A8","SLC5A1","SLC5A2","SLC6A2","SLC6A3","SLC7A11","SLC9A3","SLMAP","SMAD2","SMAD3","SMAD4","SMAD7","SMARCA4","SMO","SMPD1","SNRPD2","SNRPD3","SNX3","SORL1","SORT1","SOS1","SOX2","SPEG","SPI1","SPRED2","SRC","SS18L2","STAT3","STC1","STIP1","STK11","STRN","SULT1C2","SUN2","SVIL","SYK","SYMPK","SYNE1","SYNE2","TAB2","TACSTD2","TADA1","TAF1A","TAFAZZIN","TBX20","TBX5","TCAP","TCF3","TCF7L2","TEAD1","TEK","TERF2","TERT","TET2","TFRC","TGFB1","TGFBR1","TGFBR2","TGIF1","TIGIT","TLR4","TMEM106B","TMEM43","TMPO","TNF","TNFAIP3","TNFRSF14","TNFRSF17","TNFRSF1A","TNFSF13","TNFSF13B","TNFSF15","TNFSF4","TNNC1","TNNI3","TNNI3K","TNNT2","TNPO3","TOE1","TOP1","TOP2A","TP53","TP53I11","TP63","TPM1","TPM3","TPPP","TPPP3","TREM2","TRIM24","TRIT1","TRPV4","TSC1","TSC2","TSFM","TSPAN14","TSPAN8","TTN-AS1","TTN","TUBA1A","TUBA1B","TUBA1C","TUBA4A","TUBB","TUBB1","TUBB2A","TUBB2B","TUBB3","TUBB4A","TUBB4B","TUBB6","TXNRD1","TXNRD2","TYMS","U2AF1","UBC","UBE2H","UBE2S","UBR5","UMOD","UNC45B","UQCRC1","USP24","USP38","VCL","VDR","VEGFA","VEZF1","VHL","WARS2","WDHD1","WDR1","WDR72","WNK1","WNT9B","WRN","WT1","XPO1","YPEL1","YPEL5","YWHAE","ZEB2","ZFHX3","ZMIZ1"]);function qj(t){return Pj.has(t)?ns.map(a=>a==="literature"?"safety":a==="safety"?"literature":a):ns}const Uj=Fj(["base","genetics","baseline","literature","deepLiterature","bulk","expressionAtlas","theme","executiveSummary"]),br=t=>t!=null&&t!==""&&(!Array.isArray(t)||t.length>0),bu=t=>{const a=decodeURIComponent(t.slice(1));return a==="bulk-de"?"rna-expression-atlas":a==="mendelian-evidence"||a==="genebass"?"genetics":a==="tractability"||a==="biology"||a==="therapeutic-direction"?"summary":a};function Gj({id:t,title:a,source:s,children:o,open:c,onToggle:u,onAnchor:p}){const f=At();return r.jsxs("section",{className:`section section-collapsible${c?" is-open":""}`,id:t,style:{scrollMarginTop:103},children:[r.jsxs("div",{className:"section-header","data-collapsible":"1",role:"button",tabIndex:0,"aria-expanded":c,"aria-controls":`${t}-body`,onClick:g=>{(!(g.target instanceof Element)||!g.target.closest("a"))&&u()},onKeyDown:g=>{g.target===g.currentTarget&&(g.key==="Enter"||g.key===" ")&&(g.preventDefault(),u())},children:[r.jsx("h2",{children:r.jsx(tn,{onClick:p,to:{hash:`#${t}`,search:f.search},children:a})}),s&&r.jsx("span",{className:"s-source",children:s}),r.jsx("span",{className:"collapse-arrow",children:"▸"})]}),r.jsx("div",{className:"section-body",id:`${t}-body`,hidden:!c,children:o})]})}function Hj({data:t}){const a=At(),s=hp(Uj),[o,c]=A.useState(!1),[u,p]=A.useState(bu(a.hash)||"summary"),f=new URLSearchParams(a.search).get("ind")?.toLowerCase(),g=t.diseases.filter(B=>t.profiles.some(O=>O.disease_id===B.id)),m=g.find(B=>B.profile_parameter==="ad")??ns.filter(B=>B.endsWith("-cellxgene")).map(B=>g.find(O=>`${O.profile_parameter}-cellxgene`===B&&t.profiles.some(j=>j.disease_id===O.id&&br(j.single_cell_source)))).find(Boolean)??g[0],x=t.diseases.find(B=>[B.dashboard_profile_parameter,B.profile_parameter,B.code,...B.source_keys].some(O=>O?.toLowerCase()===f))??m,_=t.profiles.filter(B=>!x||B.disease_id===x.id),w=B=>t.diseases.find(O=>O.id===B.disease_id)?.display_name||B.source_indication_key,v=t.target,R=x?Fb(x):"/dashboards/ad.html";A.useEffect(()=>{document.title=Zb(`${v.gene_symbol} | ${Rr}`);const B=()=>c(window.scrollY>80);return B(),window.addEventListener("scroll",B,{passive:!0}),()=>window.removeEventListener("scroll",B)},[v.gene_symbol]);const T=B=>{B&&(c(!0),requestAnimationFrame(()=>requestAnimationFrame(()=>{const O=document.getElementById(B),j=document.querySelector(".atlas-source-profile .sticky-header");O&&window.scrollTo({top:window.scrollY+O.getBoundingClientRect().top-(j?.getBoundingClientRect().height||97)-7,behavior:"instant"})})))};A.useEffect(()=>{const B=bu(a.hash);if(!B)return;p(B),c(!0);let O=0;const j=requestAnimationFrame(()=>{O=requestAnimationFrame(()=>{const k=document.getElementById(B),H=document.querySelector(".atlas-source-profile .sticky-header");k&&window.scrollTo({top:window.scrollY+k.getBoundingClientRect().top-(H?.getBoundingClientRect().height||97)-7,behavior:"instant"})})});return()=>{cancelAnimationFrame(j),cancelAnimationFrame(O)}},[a.hash]);const U=[],C=(B,O,j,k)=>U.push({id:B,title:O,content:j,source:k});C("summary","Executive Summary",r.jsx(Ny,{data:t,diseaseId:x?.id})),Ey(t,x?.id)&&C("genetics","Genetics",r.jsx(qE,{data:t,diseaseId:x?.id}),EE());const z=r.jsxs(r.Fragment,{children:["Source:"," ",r.jsx("a",{href:`https://platform.opentargets.org/target/${v.ensembl_id}`,target:"_blank",rel:"noopener noreferrer",children:"Open Targets Platform"})]});Sj(t)&&(!x||_.some(B=>B.source_indication_key==="NSCLC"))&&C("nsclc-evidence","NSCLC Evidence",r.jsx(jj,{data:t,diseaseId:x?.id}),Ej),Uy(t).length&&C("reactome-pathways","Reactome Pathways",r.jsx(lj,{data:t}),rj());for(const B of vj(t,x?.id))C(B.id,B.title,B.content,B.source);for(const B of _){const O=t.diseases.find(j=>j.id===B.disease_id)?.profile_parameter||B.source_indication_key.toLowerCase();(br(B.biomarker_findings)||br(B.biomarker_summary))&&C(`disease-biomarker-${O}`,O==="dcm"?"Biomarkers — Dilated Cardiomyopathy":Cj(B,w(B)).replace(/^Mechanism/,"Biomarkers"),r.jsx($S,{profile:B,gene:v.gene_symbol,code:O}),O==="dcm"?"Sources: curated (cited)":"Sources: CIViC (CC0); Open Targets")}CS(t)&&C("competitive-landscape","Competitive Landscape",r.jsx(ES,{data:t,disease:x,profiles:_}),t.competition_reviewed?"Sources: reviewed company disclosures, trial registries and original studies":r.jsxs(r.Fragment,{children:["Sources:"," ",r.jsx("a",{href:"https://platform.opentargets.org",target:"_blank",rel:"noopener noreferrer",children:"Open Targets"})," ","(ChEMBL); ClinicalTrials.gov"]})),_.some(B=>qy(t,B))&&C("literature","Literature",r.jsx(sj,{data:t,profiles:_}),"Sources: broad literature search; full-text review where available"),lS(t)&&C("safety","Safety Profile",r.jsx(NS,{data:t}),z);const Y=_.filter(B=>br(B.gaps)||br(B.opportunities)||!!Ly(B.gaps_opportunities_review));Y.length&&C("gaps","Gaps & Opportunities",r.jsx(US,{profiles:Y,diseases:t.diseases}));const D=A.useMemo(()=>U.sort((B,O)=>{const j=k=>ns.includes(k)?ns.indexOf(k):ns.indexOf("tractability")-.5;return j(B.id)-j(O.id)}),[U.map(B=>B.id).join("|")]),F=qj(v.gene_symbol),Z=[...U].sort((B,O)=>{const j=k=>F.includes(k)?F.indexOf(k):F.indexOf("tractability")-.5;return j(B.id)-j(O.id)});return r.jsxs(r.Fragment,{children:[r.jsx("style",{children:s}),r.jsxs("div",{className:"atlas-source-profile",children:[r.jsxs("div",{className:`sticky-header${o?" scrolled":""}`,children:[r.jsx("div",{className:"top-bar",children:r.jsxs("div",{className:"top-bar-inner",children:[r.jsx(tn,{className:"brand",to:R,children:Rr}),r.jsxs("nav",{className:"top-actions","aria-label":"Profile navigation",children:[r.jsxs(tn,{className:"profile-nav-btn",id:"profile-dashboard-link",to:R,children:[r.jsxs("svg",{"aria-hidden":"true",viewBox:"0 0 24 24",children:[r.jsx("rect",{x:"4",y:"5",width:"16",height:"14",rx:"1.5"}),r.jsx("path",{d:"M4 10h16M4 14h16M9 5v14M15 5v14"})]}),r.jsx("span",{children:"Dashboard"})]}),r.jsxs(tn,{className:"profile-nav-btn",to:`${R}?view=2x2`,children:[r.jsxs("svg",{"aria-hidden":"true",viewBox:"0 0 24 24",children:[r.jsx("path",{d:"M4 4v16h16"}),r.jsx("circle",{cx:"8",cy:"15",r:"1.6"}),r.jsx("circle",{cx:"12",cy:"11",r:"1.6"}),r.jsx("circle",{cx:"17",cy:"7",r:"1.6"})]}),r.jsx("span",{children:"2×2 View"})]})]})]})}),r.jsx("div",{className:"hero",children:r.jsxs("div",{className:"hero-inner",children:[r.jsx("div",{className:"profile-eyebrow",children:"Target profile"}),r.jsxs("h1",{children:[v.gene_symbol," ",r.jsx("span",{children:v.protein_name})]}),r.jsxs("div",{className:"hero-ids",children:["GeneCards:"," ",r.jsx("a",{href:`https://www.genecards.org/cgi-bin/carddisp.pl?gene=${encodeURIComponent(v.gene_symbol)}`,target:"_blank",rel:"noopener noreferrer",children:v.gene_symbol}),v.ensembl_id&&r.jsxs(r.Fragment,{children:[r.jsx("span",{className:"sep",children:"|"})," Open Targets:"," ",r.jsx("a",{href:`https://platform.opentargets.org/target/${v.ensembl_id}`,target:"_blank",rel:"noopener noreferrer",children:v.ensembl_id}),r.jsx("span",{className:"sep",children:"|"})," Ensembl:"," ",r.jsx("a",{href:`https://ensembl.org/Homo_sapiens/Gene/Summary?g=${v.ensembl_id}`,target:"_blank",rel:"noopener noreferrer",children:v.ensembl_id})]})]}),r.jsx(gS,{target:v},v.id),r.jsx(fy,{profile:_.find(B=>B.dashboard_member),variant:"hero"})]})})]}),r.jsxs("nav",{className:"section-nav","aria-label":"Profile sections",children:[r.jsx("div",{className:"section-nav-heading",children:"On this page"}),D.map(B=>r.jsxs(tn,{className:"nav-card",to:{hash:`#${B.id}`,search:a.search},onClick:()=>{p(B.id),T(B.id)},children:[r.jsx("div",{className:"nav-icon",children:Px[B.id]?.icon||"·"}),r.jsx("div",{className:"nav-label",children:B.id==="rna-expression-atlas"?"Differential Expression":Px[B.id]?.label||B.title})]},B.id))]}),r.jsxs("main",{className:"content-area",children:[r.jsx(mS,{artwork:t.artwork,superseded:t.competition?.superseded_artwork,onLayout:()=>T(bu(a.hash)),gene:v.gene_symbol,indication:x?.profile_parameter??void 0,labels:Object.fromEntries(t.diseases.map(B=>[B.profile_parameter,(Oy[B.profile_parameter??""]?.name||B.display_name).replace(/^./,O=>O.toUpperCase())]))}),Z.map(B=>r.jsx(Gj,{id:B.id,title:B.title,source:B.source,open:u===B.id,onAnchor:()=>{p(B.id),T(B.id)},onToggle:()=>p(O=>O===B.id?"":B.id),children:B.content},B.id))]}),r.jsx("button",{id:"back-to-top",className:o?"visible":"",title:"Back to top",onClick:()=>window.scrollTo({top:0,behavior:"smooth"}),children:"▲ Top"})]})]})}function $j({gene:t}){const{data:a,error:s,refetch:o,isFetching:c}=nb(cy(t));return a?r.jsxs(r.Fragment,{children:[r.jsx(ky,{error:s,retry:()=>{o()},pending:c}),r.jsx(uy,{value:a.citations,children:r.jsx(Hj,{data:a},t)})]}):r.jsx(qr,{message:`No target profile named "${t}".`})}function Ij(){const{slug:t=""}=Mo(),a=t.replace(/\.html$/i,"");return/^[A-Za-z0-9_.-]+$/.test(a)?r.jsx($j,{gene:a}):r.jsx(qr,{message:"Page not found."})}function Vj(t){const a=new URL(t,"https://target-atlas.local").pathname.match(/^\/dashboards\/([A-Za-z0-9_.-]+)\.html$/);return a?a[1]:null}function Yj(t,a){const s=hi(t),o=new Set((s?.pillars??[]).map(f=>f.id));for(const[f,g]of Object.entries(a.multipliers??{}))if(!s||!o.has(f)||g<s.multiplier.min||g>s.multiplier.max)return!1;const c=new Set(ty(t,ds(t.disease))),u=new Set(Da(t,ds(t.disease)).filter(f=>f==="Score"||Ue(t,f)?.metric_group!=="Score"));if(a.sort&&!["","target"].includes(a.sort.column)&&!u.has(a.sort.column)||Object.values(a.axes??{}).some(f=>!u.has(f))||a.details?.kind==="axis"&&!u.has(a.details.key))return!1;const p=ey(t);for(const[f,g]of Object.entries(a.settings??{})){if(!c.has(f))return!1;const m=g.weight;if(m!=null&&(!p.has(f)||s&&(m<s.columnWeight.min||m>s.columnWeight.max)))return!1}return!0}function Zj(t,a){const s=a.multipliers!==void 0||a.settings!==void 0;return t?Yj(t,a)?"apply":"reject":s?"reject-unloaded":"apply"}const Kj=`/* Shared shell faces match the loaded Target Atlas pages. */
@font-face { font-family: "DieGrotesk"; src: url("/fonts/DieGrotesk-Regular.otf") format("opentype"); font-weight: 400; font-style: normal; font-display: swap; }
@font-face { font-family: "Signifier"; src: url("/fonts/Signifier-Regular.otf") format("opentype"); font-weight: 400; font-style: normal; font-display: swap; }

/* Both loaded page styles use this reset; keep initial loading equally aligned. */
body { margin: 0; }

.atlas-loading, .atlas-page-state, .atlas-refresh-error {
  box-sizing: border-box;
  color: #2A2622;
  font-family: "DieGrotesk", "Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-size: 13px;
  line-height: 1.5;
}
.atlas-loading *, .atlas-page-state *, .atlas-refresh-error * { box-sizing: border-box; }
.atlas-loading { min-height: 100vh; width: 100%; background: #F7F6F2; overflow: hidden; }
.atlas-loading h1, .atlas-loading p { margin: 0; }
.atlas-loading h1 { font-family: "Signifier", Georgia, serif; font-size: 22px; font-weight: 400; line-height: 1.4; }
.atlas-placeholder { display: block; background: linear-gradient(90deg, #E8E6DF 25%, #F0EFE9 50%, #E8E6DF 75%); background-size: 200% 100%; border-radius: 4px; animation: atlas-loading-shimmer 1.6s ease-in-out infinite; }
@keyframes atlas-loading-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
.atlas-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
.atlas-loading-heading { display: inline-block; vertical-align: middle; width: min(340px, 42vw); height: 24px; margin-left: 10px; }
.atlas-loading-line { width: 62%; max-width: 100%; height: 12px; }
.atlas-loading-line.long { width: 92%; }
.atlas-loading-subtitle { width: 210px; max-width: 70%; height: 18px; }
.atlas-loading-dashboard-header { padding: 20px 30px 12px; }
.atlas-loading-dashboard-header h1 { margin-bottom: 12px; }
.atlas-loading-controls { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.atlas-loading-control { width: 128px; height: 32px; flex: 0 0 auto; border-radius: 6px; }
.atlas-loading-control.search { width: 240px; }
.atlas-loading-control.wide { width: 200px; }
.atlas-loading-legend { width: 120px; height: 14px; }
.atlas-loading-filters { display: grid; grid-template-columns: repeat(3, 240px); gap: 10px; margin-top: 10px; }
.atlas-loading-filter { display: grid; grid-template-columns: 72px minmax(0, 160px); gap: 8px; align-items: center; }
.atlas-loading-filter .atlas-loading-control { width: 100%; }
.atlas-loading-filter-label { width: 64px; height: 10px; justify-self: end; }
.atlas-loading-dashboard-content { overflow: hidden; }
.atlas-loading-table { width: 1084px; max-width: 100%; overflow: hidden; background: #DCD8CD; border: 1px solid #DCD8CD; }
.atlas-loading-table-head, .atlas-loading-table-row { display: grid; grid-template-columns: 120px repeat(26, 36px); gap: 1px; }
.atlas-loading-table-head { height: 136px; }
.atlas-loading-table-head > span { display: flex; align-items: flex-end; justify-content: center; padding: 22px 0; background: #EFEDE4; }
.atlas-loading-table-head > span > i { width: 11px; height: 78px; }
.atlas-loading-table-head > span:first-child > i { width: 75px; height: 13px; }
.atlas-loading-table-row { height: 26px; margin-top: 1px; }
.atlas-loading-table-row > span { display: flex; align-items: center; justify-content: center; background: #F7F6F2; }
.atlas-loading-table-row > span > i { width: 24px; height: 16px; border-radius: 2px; }
.atlas-loading-table-row > span:first-child > i { width: 78px; height: 11px; }
.atlas-loading-pager { display: flex; align-items: center; gap: 12px; margin: 14px 30px; }
.atlas-loading-pager > span { width: 64px; height: 26px; }
.atlas-loading-pager > span:nth-child(2) { width: 110px; height: 12px; }
.atlas-loading-scatter { max-width: 1100px; margin: 0 30px 28px; }
.atlas-loading-scatter-head { display: grid; gap: 10px; background: #EFEDE4; border-radius: 8px; padding: 14px; }
.atlas-loading-plot { position: relative; height: min(550px, 60vh); min-height: 320px; margin: 24px 18px 0 28px; }
.atlas-loading-plot-grid { position: absolute; inset: 0 0 34px 32px; border-left: 1px solid #D6D2C6; border-bottom: 1px solid #D6D2C6; background: linear-gradient(to right, transparent calc(50% - .5px), #E2DFD5 calc(50% - .5px), #E2DFD5 calc(50% + .5px), transparent calc(50% + .5px)), linear-gradient(to bottom, transparent calc(50% - .5px), #E2DFD5 calc(50% - .5px), #E2DFD5 calc(50% + .5px), transparent calc(50% + .5px)); }
.atlas-loading-axis-y { position: absolute; left: 0; top: 34%; width: 12px; height: 90px; }
.atlas-loading-axis-x { position: absolute; left: 44%; bottom: 0; width: 110px; height: 12px; }
.atlas-loading-profile-width { width: min(100%, 1500px); margin: 0 auto; }
.atlas-loading-topbar { border-bottom: 1px solid #D6D4CD; }
.atlas-loading-topbar > div { min-height: 52px; padding: 9px 32px; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.atlas-loading-brand { font-family: "Signifier", Georgia, serif; font-size: 19px; white-space: nowrap; }
.atlas-loading-topbar .atlas-loading-control { width: 108px; }
.atlas-loading-hero { padding: 30px 32px 22px; }
.atlas-loading-gene { width: 190px; max-width: 70%; height: 46px; }
.atlas-loading-protein { width: 330px; max-width: 85%; height: 22px; margin-top: 7px; }
.atlas-loading-identifiers { width: 560px; max-width: 92%; height: 12px; margin-top: 14px; }
.atlas-loading-aliases { width: 280px; max-width: 72%; height: 12px; margin-top: 12px; }
.atlas-loading-profile-content { width: min(calc(100% - 64px), 1436px); margin: 20px auto 0; padding-bottom: 64px; }
.atlas-loading-nav { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px; }
.atlas-loading-nav-heading { grid-column: 1 / -1; width: 84px; height: 12px; margin-bottom: 4px; }
.atlas-loading-nav-card { display: flex; align-items: center; gap: 9px; min-height: 48px; border: 1px solid #D6D4CD; border-radius: 8px; padding: 9px 11px; }
.atlas-loading-nav-icon { width: 28px; height: 28px; flex-shrink: 0; }
.atlas-loading-overview, .atlas-loading-section { border: 1px solid #D6D4CD; border-radius: 8px; overflow: hidden; }
.atlas-loading-overview { margin-top: 20px; }
.atlas-loading-overview-row { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; min-height: 38px; padding: 12px 20px; border-top: 1px solid #D6D4CD; }
.atlas-loading-overview-row.heading { min-height: 34px; background: #EFEEE9; border-top: 0; }
.atlas-loading-overview-row > span { width: 50%; max-width: 260px; height: 12px; }
.atlas-loading-section { margin-top: 14px; }
.atlas-loading-section-header { display: flex; align-items: center; min-height: 50px; padding: 13px 16px; background: #F1F0EB; }
.atlas-loading-section-body { display: grid; gap: 16px; border-top: 1px solid #D6D4CD; padding: 22px 20px; }
.atlas-page-state { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 48px 24px; background: #F7F6F2; text-align: center; }
.atlas-page-state h1, .atlas-page-state h2 { margin: 0; font: 400 28px/1.25 "Signifier", Georgia, serif; color: #2A2622; }
.atlas-page-state p { max-width: 56ch; margin: 0; font-size: 14px; line-height: 1.6; }
.atlas-page-state .atlas-page-state-detail { font-size: 12px; color: #6B6558; overflow-wrap: anywhere; }
.atlas-page-state section { display: grid; justify-items: center; gap: 6px; }
.atlas-page-state-list { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.atlas-page-state-list code { padding: 2px 8px; border-radius: 4px; background: #EFEEE9; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; overflow-wrap: anywhere; }
.atlas-page-state-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 12px; margin-top: 6px; }
.atlas-page-state button, .atlas-refresh-error button { min-height: 32px; border: 1px solid #A39A2E; border-radius: 6px; padding: 5px 14px; background: #EAED69; color: #2A2622; font: inherit; cursor: pointer; }
.atlas-page-state a, .atlas-refresh-error a { color: #8A7F22; text-underline-offset: 3px; }
.atlas-page-state button:hover, .atlas-refresh-error button:hover { background: #E1E44A; }
.atlas-page-state :focus-visible, .atlas-refresh-error :focus-visible { outline: 2px solid #A39A2E; outline-offset: 3px; }
.atlas-refresh-error { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding: 10px 30px; border-bottom: 1px solid #D9CCAE; background: #FAF4E7; color: #6A522E; }
.atlas-refresh-error p { margin: 0; }
.atlas-refresh-error button { flex: 0 0 auto; background: #FFFDF6; border-color: #C8B88D; }
@media (max-width: 820px) {
  .atlas-loading-filters { grid-template-columns: minmax(0, 1fr); max-width: 420px; }
  .atlas-loading-filter { grid-template-columns: 72px minmax(0, 1fr); }
}
@media (max-width: 640px) {
  .atlas-loading-dashboard-header { padding: 18px 16px 12px; }
  .atlas-loading-control.search { width: 100%; }
  .atlas-loading-heading { width: 35vw; }
  .atlas-loading-legend { display: none; }
  .atlas-loading-scatter { margin: 0 16px 24px; }
  .atlas-loading-plot { margin-left: 8px; margin-right: 0; }
  .atlas-loading-topbar > div { padding: 9px 16px; }
  .atlas-loading-topbar .atlas-loading-control { width: 64px; }
  .atlas-loading-hero { padding: 24px 16px 18px; }
  .atlas-loading-profile-content { width: calc(100% - 32px); }
  .atlas-loading-nav { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .atlas-loading-nav-card { padding: 8px; gap: 6px; }
  .atlas-loading-overview-row { padding-left: 14px; padding-right: 14px; }
  .atlas-loading-overview-row > span { width: 82%; }
  .atlas-refresh-error { padding: 10px 16px; }
}
@media (prefers-reduced-motion: reduce) { .atlas-placeholder { animation: none; background: #E8E6DF; } }
`;function Qj(){const t=At(),a=Do(),s=ep();return A.useEffect(()=>{const o={get:()=>({dashboards:as.get(),route:`${t.pathname}${t.search}${t.hash}`}),set:u=>{const p=R2.safeParse(u);if(!p.success)return!1;const{route:f,dashboards:g,dashboardPatch:m}=p.data,x=f??`${t.pathname}${t.search}${t.hash}`,_=!!(g||m);if(m){const w=Vj(x),v=w?s.getQueryData(fp.dashboard(w)):null,R=Zj(v,m);if(R==="reject-unloaded"&&w&&s.prefetchQuery(oy(w)),R!=="apply")return!1}return g&&as.set(g),m&&!D2(x,m)?!1:(f&&a(f,{replace:!0}),_?!0:"merge")},summary:()=>({view:t.pathname,title:document.title})},c=window;return c.__phyloAppState=o,()=>{c.__phyloAppState===o&&delete c.__phyloAppState}},[t.pathname,t.search,t.hash,a,s]),A.useEffect(()=>{window.scrollTo(0,0)},[t.pathname]),null}function Xj(){const{slug:t=""}=Mo(),{search:a,hash:s}=At();if(!t.endsWith(".html"))return r.jsx(Su,{to:{pathname:`/dashboards/${t.replace(/\.html$/i,"")}.html`,search:a,hash:s},replace:!0});const o=new URLSearchParams(a).get("view"),c=o==="scatter"||o==="2x2"?"scatter":"dashboard";return r.jsx(A.Suspense,{fallback:r.jsx(B2,{mode:c}),children:r.jsx(tS,{})},t)}function Wj(){const{slug:t=""}=Mo();return r.jsx(A.Suspense,{fallback:r.jsx(F2,{}),children:r.jsx(Ij,{})},t)}function Jj(){const t=At(),a=ep(),s=hp(Kj);return A.useEffect(()=>$2(()=>{a.invalidateQueries()}),[a]),r.jsxs(r.Fragment,{children:[r.jsx("style",{children:s}),r.jsx(Qj,{}),r.jsx(P0,{children:({reset:o})=>r.jsx(M2,{resetKey:`${t.pathname}${t.search}`,onReset:o,children:r.jsxs(H1,{children:[r.jsx(Xi,{path:"/",element:r.jsx(Su,{to:"/dashboards/ad.html",replace:!0})}),r.jsx(Xi,{path:"/dashboard.html",element:r.jsx(Su,{to:"/dashboards/ad.html",replace:!0})}),r.jsx(Xi,{path:"/dashboards/:slug",element:r.jsx(Xj,{})}),r.jsx(Xi,{path:"/targets/:slug",element:r.jsx(Wj,{})}),r.jsx(Xi,{path:"*",element:r.jsx(qr,{message:"Page not found."})})]})})})]})}const qx=r.jsx(z0,{client:MC,children:r.jsx(Jj,{})});W0.createRoot(document.getElementById("root")).render(Pr()?r.jsx(G1,{initialEntries:["/dashboards/ad.html"],children:qx}):r.jsx(pw,{children:qx}));
