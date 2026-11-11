(function(){const i=document.createElement("link").relList;if(i&&i.supports&&i.supports("modulepreload"))return;for(const u of document.querySelectorAll('link[rel="modulepreload"]'))o(u);new MutationObserver(u=>{for(const f of u)if(f.type==="childList")for(const p of f.addedNodes)p.tagName==="LINK"&&p.rel==="modulepreload"&&o(p)}).observe(document,{childList:!0,subtree:!0});function l(u){const f={};return u.integrity&&(f.integrity=u.integrity),u.referrerPolicy&&(f.referrerPolicy=u.referrerPolicy),u.crossOrigin==="use-credentials"?f.credentials="include":u.crossOrigin==="anonymous"?f.credentials="omit":f.credentials="same-origin",f}function o(u){if(u.ep)return;u.ep=!0;const f=l(u);fetch(u.href,f)}})();var Zc={exports:{}},zr={};var qh;function _b(){if(qh)return zr;qh=1;var n=Symbol.for("react.transitional.element"),i=Symbol.for("react.fragment");function l(o,u,f){var p=null;if(f!==void 0&&(p=""+f),u.key!==void 0&&(p=""+u.key),"key"in u){f={};for(var h in u)h!=="key"&&(f[h]=u[h])}else f=u;return u=f.ref,{$$typeof:n,type:o,key:p,ref:u!==void 0?u:null,props:f}}return zr.Fragment=i,zr.jsx=l,zr.jsxs=l,zr}var Gh;function Sb(){return Gh||(Gh=1,Zc.exports=_b()),Zc.exports}var s=Sb(),Zr=class{constructor(){this.listeners=new Set,this.subscribe=this.subscribe.bind(this)}subscribe(n){return this.listeners.add(n),this.onSubscribe(),()=>{this.listeners.delete(n),this.onUnsubscribe()}}hasListeners(){return this.listeners.size>0}onSubscribe(){}onUnsubscribe(){}},La=typeof window>"u"||"Deno"in globalThis;function xt(){}function wb(n,i){return typeof n=="function"?n(i):n}function ou(n){return typeof n=="number"&&n>=0&&n!==1/0}function Ym(n,i){return Math.max(n+(i||0)-Date.now(),0)}function oa(n,i){return typeof n=="function"?n(i):n}function Gt(n,i){return typeof n=="function"?n(i):n}function Fh(n,i){const{type:l="all",exact:o,fetchStatus:u,predicate:f,queryKey:p,stale:h}=n;if(p){if(o){if(i.queryHash!==Ou(p,i.options))return!1}else if(!Fr(i.queryKey,p))return!1}if(l!=="all"){const m=i.isActive();if(l==="active"&&!m||l==="inactive"&&m)return!1}return!(typeof h=="boolean"&&i.isStale()!==h||u&&u!==i.state.fetchStatus||f&&!f(i))}function Vh(n,i){const{exact:l,status:o,predicate:u,mutationKey:f}=n;if(f){if(!i.options.mutationKey)return!1;if(l){if(Gr(i.options.mutationKey)!==Gr(f))return!1}else if(!Fr(i.options.mutationKey,f))return!1}return!(o&&i.state.status!==o||u&&!u(i))}function Ou(n,i){return(i?.queryKeyHashFn||Gr)(n)}function Gr(n){return JSON.stringify(n,(i,l)=>uu(l)?Object.keys(l).sort().reduce((o,u)=>(o[u]=l[u],o),{}):l)}function Fr(n,i){return n===i?!0:typeof n!=typeof i?!1:n&&i&&typeof n=="object"&&typeof i=="object"?Object.keys(i).every(l=>Fr(n[l],i[l])):!1}function Xm(n,i){if(n===i)return n;const l=Ph(n)&&Ph(i);if(l||uu(n)&&uu(i)){const o=l?n:Object.keys(n),u=o.length,f=l?i:Object.keys(i),p=f.length,h=l?[]:{},m=new Set(o);let x=0;for(let y=0;y<p;y++){const w=l?y:f[y];(!l&&m.has(w)||l)&&n[w]===void 0&&i[w]===void 0?(h[w]=void 0,x++):(h[w]=Xm(n[w],i[w]),h[w]===n[w]&&n[w]!==void 0&&x++)}return u===p&&x===u?n:h}return i}function cu(n,i){if(!i||Object.keys(n).length!==Object.keys(i).length)return!1;for(const l in n)if(n[l]!==i[l])return!1;return!0}function Ph(n){return Array.isArray(n)&&n.length===Object.keys(n).length}function uu(n){if(!Zh(n))return!1;const i=n.constructor;if(i===void 0)return!0;const l=i.prototype;return!(!Zh(l)||!l.hasOwnProperty("isPrototypeOf")||Object.getPrototypeOf(n)!==Object.prototype)}function Zh(n){return Object.prototype.toString.call(n)==="[object Object]"}function jb(n){return new Promise(i=>{setTimeout(i,n)})}function du(n,i,l){return typeof l.structuralSharing=="function"?l.structuralSharing(n,i):l.structuralSharing!==!1?Xm(n,i):i}function Eb(n,i,l=0){const o=[...n,i];return l&&o.length>l?o.slice(1):o}function Nb(n,i,l=0){const o=[i,...n];return l&&o.length>l?o.slice(0,-1):o}var Lu=Symbol();function $m(n,i){return!n.queryFn&&i?.initialPromise?()=>i.initialPromise:!n.queryFn||n.queryFn===Lu?()=>Promise.reject(new Error(`Missing queryFn: '${n.queryHash}'`)):n.queryFn}function kb(n,i){return typeof n=="function"?n(...i):!!n}var Tb=class extends Zr{#t;#e;#n;constructor(){super(),this.#n=n=>{if(!La&&window.addEventListener){const i=()=>n();return window.addEventListener("visibilitychange",i,!1),()=>{window.removeEventListener("visibilitychange",i)}}}}onSubscribe(){this.#e||this.setEventListener(this.#n)}onUnsubscribe(){this.hasListeners()||(this.#e?.(),this.#e=void 0)}setEventListener(n){this.#n=n,this.#e?.(),this.#e=n(i=>{typeof i=="boolean"?this.setFocused(i):this.onFocus()})}setFocused(n){this.#t!==n&&(this.#t=n,this.onFocus())}onFocus(){const n=this.isFocused();this.listeners.forEach(i=>{i(n)})}isFocused(){return typeof this.#t=="boolean"?this.#t:globalThis.document?.visibilityState!=="hidden"}},Bu=new Tb,Ab=class extends Zr{#t=!0;#e;#n;constructor(){super(),this.#n=n=>{if(!La&&window.addEventListener){const i=()=>n(!0),l=()=>n(!1);return window.addEventListener("online",i,!1),window.addEventListener("offline",l,!1),()=>{window.removeEventListener("online",i),window.removeEventListener("offline",l)}}}}onSubscribe(){this.#e||this.setEventListener(this.#n)}onUnsubscribe(){this.hasListeners()||(this.#e?.(),this.#e=void 0)}setEventListener(n){this.#n=n,this.#e?.(),this.#e=n(this.setOnline.bind(this))}setOnline(n){this.#t!==n&&(this.#t=n,this.listeners.forEach(l=>{l(n)}))}isOnline(){return this.#t}},gs=new Ab;function fu(){let n,i;const l=new Promise((u,f)=>{n=u,i=f});l.status="pending",l.catch(()=>{});function o(u){Object.assign(l,u),delete l.resolve,delete l.reject}return l.resolve=u=>{o({status:"fulfilled",value:u}),n(u)},l.reject=u=>{o({status:"rejected",reason:u}),i(u)},l}function Cb(n){return Math.min(1e3*2**n,3e4)}function Km(n){return(n??"online")==="online"?gs.isOnline():!0}var Jm=class extends Error{constructor(n){super("CancelledError"),this.revert=n?.revert,this.silent=n?.silent}};function Qc(n){return n instanceof Jm}function Wm(n){let i=!1,l=0,o=!1,u;const f=fu(),p=D=>{o||(S(new Jm(D)),n.abort?.())},h=()=>{i=!0},m=()=>{i=!1},x=()=>Bu.isFocused()&&(n.networkMode==="always"||gs.isOnline())&&n.canRun(),y=()=>Km(n.networkMode)&&n.canRun(),w=D=>{o||(o=!0,n.onSuccess?.(D),u?.(),f.resolve(D))},S=D=>{o||(o=!0,n.onError?.(D),u?.(),f.reject(D))},_=()=>new Promise(D=>{u=M=>{(o||x())&&D(M)},n.onPause?.()}).then(()=>{u=void 0,o||n.onContinue?.()}),k=()=>{if(o)return;let D;const M=l===0?n.initialPromise:void 0;try{D=M??n.fn()}catch(H){D=Promise.reject(H)}Promise.resolve(D).then(w).catch(H=>{if(o)return;const R=n.retry??(La?0:3),Q=n.retryDelay??Cb,B=typeof Q=="function"?Q(l,H):Q,F=R===!0||typeof R=="number"&&l<R||typeof R=="function"&&R(l,H);if(i||!F){S(H);return}l++,n.onFail?.(l,H),jb(B).then(()=>x()?void 0:_()).then(()=>{i?S(H):k()})})};return{promise:f,cancel:p,continue:()=>(u?.(),f),cancelRetry:h,continueRetry:m,canStart:y,start:()=>(y()?k():_().then(k),f)}}var Db=n=>setTimeout(n,0);function zb(){let n=[],i=0,l=h=>{h()},o=h=>{h()},u=Db;const f=h=>{i?n.push(h):u(()=>{l(h)})},p=()=>{const h=n;n=[],h.length&&u(()=>{o(()=>{h.forEach(m=>{l(m)})})})};return{batch:h=>{let m;i++;try{m=h()}finally{i--,i||p()}return m},batchCalls:h=>(...m)=>{f(()=>{h(...m)})},schedule:f,setNotifyFunction:h=>{l=h},setBatchNotifyFunction:h=>{o=h},setScheduler:h=>{u=h}}}var rt=zb(),Im=class{#t;destroy(){this.clearGcTimeout()}scheduleGc(){this.clearGcTimeout(),ou(this.gcTime)&&(this.#t=setTimeout(()=>{this.optionalRemove()},this.gcTime))}updateGcTime(n){this.gcTime=Math.max(this.gcTime||0,n??(La?1/0:300*1e3))}clearGcTimeout(){this.#t&&(clearTimeout(this.#t),this.#t=void 0)}},Rb=class extends Im{#t;#e;#n;#a;#i;#s;#l;constructor(n){super(),this.#l=!1,this.#s=n.defaultOptions,this.setOptions(n.options),this.observers=[],this.#a=n.client,this.#n=this.#a.getQueryCache(),this.queryKey=n.queryKey,this.queryHash=n.queryHash,this.#t=Mb(this.options),this.state=n.state??this.#t,this.scheduleGc()}get meta(){return this.options.meta}get promise(){return this.#i?.promise}setOptions(n){this.options={...this.#s,...n},this.updateGcTime(this.options.gcTime)}optionalRemove(){!this.observers.length&&this.state.fetchStatus==="idle"&&this.#n.remove(this)}setData(n,i){const l=du(this.state.data,n,this.options);return this.#r({data:l,type:"success",dataUpdatedAt:i?.updatedAt,manual:i?.manual}),l}setState(n,i){this.#r({type:"setState",state:n,setStateOptions:i})}cancel(n){const i=this.#i?.promise;return this.#i?.cancel(n),i?i.then(xt).catch(xt):Promise.resolve()}destroy(){super.destroy(),this.cancel({silent:!0})}reset(){this.destroy(),this.setState(this.#t)}isActive(){return this.observers.some(n=>Gt(n.options.enabled,this)!==!1)}isDisabled(){return this.getObserversCount()>0?!this.isActive():this.options.queryFn===Lu||this.state.dataUpdateCount+this.state.errorUpdateCount===0}isStatic(){return this.getObserversCount()>0?this.observers.some(n=>oa(n.options.staleTime,this)==="static"):!1}isStale(){return this.getObserversCount()>0?this.observers.some(n=>n.getCurrentResult().isStale):this.state.data===void 0||this.state.isInvalidated}isStaleByTime(n=0){return this.state.data===void 0?!0:n==="static"?!1:this.state.isInvalidated?!0:!Ym(this.state.dataUpdatedAt,n)}onFocus(){this.observers.find(i=>i.shouldFetchOnWindowFocus())?.refetch({cancelRefetch:!1}),this.#i?.continue()}onOnline(){this.observers.find(i=>i.shouldFetchOnReconnect())?.refetch({cancelRefetch:!1}),this.#i?.continue()}addObserver(n){this.observers.includes(n)||(this.observers.push(n),this.clearGcTimeout(),this.#n.notify({type:"observerAdded",query:this,observer:n}))}removeObserver(n){this.observers.includes(n)&&(this.observers=this.observers.filter(i=>i!==n),this.observers.length||(this.#i&&(this.#l?this.#i.cancel({revert:!0}):this.#i.cancelRetry()),this.scheduleGc()),this.#n.notify({type:"observerRemoved",query:this,observer:n}))}getObserversCount(){return this.observers.length}invalidate(){this.state.isInvalidated||this.#r({type:"invalidate"})}fetch(n,i){if(this.state.fetchStatus!=="idle"){if(this.state.data!==void 0&&i?.cancelRefetch)this.cancel({silent:!0});else if(this.#i)return this.#i.continueRetry(),this.#i.promise}if(n&&this.setOptions(n),!this.options.queryFn){const m=this.observers.find(x=>x.options.queryFn);m&&this.setOptions(m.options)}const l=new AbortController,o=m=>{Object.defineProperty(m,"signal",{enumerable:!0,get:()=>(this.#l=!0,l.signal)})},u=()=>{const m=$m(this.options,i),y=(()=>{const w={client:this.#a,queryKey:this.queryKey,meta:this.meta};return o(w),w})();return this.#l=!1,this.options.persister?this.options.persister(m,y,this):m(y)},p=(()=>{const m={fetchOptions:i,options:this.options,queryKey:this.queryKey,client:this.#a,state:this.state,fetchFn:u};return o(m),m})();this.options.behavior?.onFetch(p,this),this.#e=this.state,(this.state.fetchStatus==="idle"||this.state.fetchMeta!==p.fetchOptions?.meta)&&this.#r({type:"fetch",meta:p.fetchOptions?.meta});const h=m=>{Qc(m)&&m.silent||this.#r({type:"error",error:m}),Qc(m)||(this.#n.config.onError?.(m,this),this.#n.config.onSettled?.(this.state.data,m,this)),this.scheduleGc()};return this.#i=Wm({initialPromise:i?.initialPromise,fn:p.fetchFn,abort:l.abort.bind(l),onSuccess:m=>{if(m===void 0){h(new Error(`${this.queryHash} data is undefined`));return}try{this.setData(m)}catch(x){h(x);return}this.#n.config.onSuccess?.(m,this),this.#n.config.onSettled?.(m,this.state.error,this),this.scheduleGc()},onError:h,onFail:(m,x)=>{this.#r({type:"failed",failureCount:m,error:x})},onPause:()=>{this.#r({type:"pause"})},onContinue:()=>{this.#r({type:"continue"})},retry:p.options.retry,retryDelay:p.options.retryDelay,networkMode:p.options.networkMode,canRun:()=>!0}),this.#i.start()}#r(n){const i=l=>{switch(n.type){case"failed":return{...l,fetchFailureCount:n.failureCount,fetchFailureReason:n.error};case"pause":return{...l,fetchStatus:"paused"};case"continue":return{...l,fetchStatus:"fetching"};case"fetch":return{...l,...eg(l.data,this.options),fetchMeta:n.meta??null};case"success":return this.#e=void 0,{...l,data:n.data,dataUpdateCount:l.dataUpdateCount+1,dataUpdatedAt:n.dataUpdatedAt??Date.now(),error:null,isInvalidated:!1,status:"success",...!n.manual&&{fetchStatus:"idle",fetchFailureCount:0,fetchFailureReason:null}};case"error":const o=n.error;return Qc(o)&&o.revert&&this.#e?{...this.#e,fetchStatus:"idle"}:{...l,error:o,errorUpdateCount:l.errorUpdateCount+1,errorUpdatedAt:Date.now(),fetchFailureCount:l.fetchFailureCount+1,fetchFailureReason:o,fetchStatus:"idle",status:"error"};case"invalidate":return{...l,isInvalidated:!0};case"setState":return{...l,...n.state}}};this.state=i(this.state),rt.batch(()=>{this.observers.forEach(l=>{l.onQueryUpdate()}),this.#n.notify({query:this,type:"updated",action:n})})}};function eg(n,i){return{fetchFailureCount:0,fetchFailureReason:null,fetchStatus:Km(i.networkMode)?"fetching":"paused",...n===void 0&&{error:null,status:"pending"}}}function Mb(n){const i=typeof n.initialData=="function"?n.initialData():n.initialData,l=i!==void 0,o=l?typeof n.initialDataUpdatedAt=="function"?n.initialDataUpdatedAt():n.initialDataUpdatedAt:0;return{data:i,dataUpdateCount:0,dataUpdatedAt:l?o??Date.now():0,error:null,errorUpdateCount:0,errorUpdatedAt:0,fetchFailureCount:0,fetchFailureReason:null,fetchMeta:null,isInvalidated:!1,status:l?"success":"pending",fetchStatus:"idle"}}var Ob=class extends Zr{constructor(n={}){super(),this.config=n,this.#t=new Map}#t;build(n,i,l){const o=i.queryKey,u=i.queryHash??Ou(o,i);let f=this.get(u);return f||(f=new Rb({client:n,queryKey:o,queryHash:u,options:n.defaultQueryOptions(i),state:l,defaultOptions:n.getQueryDefaults(o)}),this.add(f)),f}add(n){this.#t.has(n.queryHash)||(this.#t.set(n.queryHash,n),this.notify({type:"added",query:n}))}remove(n){const i=this.#t.get(n.queryHash);i&&(n.destroy(),i===n&&this.#t.delete(n.queryHash),this.notify({type:"removed",query:n}))}clear(){rt.batch(()=>{this.getAll().forEach(n=>{this.remove(n)})})}get(n){return this.#t.get(n)}getAll(){return[...this.#t.values()]}find(n){const i={exact:!0,...n};return this.getAll().find(l=>Fh(i,l))}findAll(n={}){const i=this.getAll();return Object.keys(n).length>0?i.filter(l=>Fh(n,l)):i}notify(n){rt.batch(()=>{this.listeners.forEach(i=>{i(n)})})}onFocus(){rt.batch(()=>{this.getAll().forEach(n=>{n.onFocus()})})}onOnline(){rt.batch(()=>{this.getAll().forEach(n=>{n.onOnline()})})}},Lb=class extends Im{#t;#e;#n;constructor(n){super(),this.mutationId=n.mutationId,this.#e=n.mutationCache,this.#t=[],this.state=n.state||Bb(),this.setOptions(n.options),this.scheduleGc()}setOptions(n){this.options=n,this.updateGcTime(this.options.gcTime)}get meta(){return this.options.meta}addObserver(n){this.#t.includes(n)||(this.#t.push(n),this.clearGcTimeout(),this.#e.notify({type:"observerAdded",mutation:this,observer:n}))}removeObserver(n){this.#t=this.#t.filter(i=>i!==n),this.scheduleGc(),this.#e.notify({type:"observerRemoved",mutation:this,observer:n})}optionalRemove(){this.#t.length||(this.state.status==="pending"?this.scheduleGc():this.#e.remove(this))}continue(){return this.#n?.continue()??this.execute(this.state.variables)}async execute(n){const i=()=>{this.#a({type:"continue"})};this.#n=Wm({fn:()=>this.options.mutationFn?this.options.mutationFn(n):Promise.reject(new Error("No mutationFn found")),onFail:(u,f)=>{this.#a({type:"failed",failureCount:u,error:f})},onPause:()=>{this.#a({type:"pause"})},onContinue:i,retry:this.options.retry??0,retryDelay:this.options.retryDelay,networkMode:this.options.networkMode,canRun:()=>this.#e.canRun(this)});const l=this.state.status==="pending",o=!this.#n.canStart();try{if(l)i();else{this.#a({type:"pending",variables:n,isPaused:o}),await this.#e.config.onMutate?.(n,this);const f=await this.options.onMutate?.(n);f!==this.state.context&&this.#a({type:"pending",context:f,variables:n,isPaused:o})}const u=await this.#n.start();return await this.#e.config.onSuccess?.(u,n,this.state.context,this),await this.options.onSuccess?.(u,n,this.state.context),await this.#e.config.onSettled?.(u,null,this.state.variables,this.state.context,this),await this.options.onSettled?.(u,null,n,this.state.context),this.#a({type:"success",data:u}),u}catch(u){try{throw await this.#e.config.onError?.(u,n,this.state.context,this),await this.options.onError?.(u,n,this.state.context),await this.#e.config.onSettled?.(void 0,u,this.state.variables,this.state.context,this),await this.options.onSettled?.(void 0,u,n,this.state.context),u}finally{this.#a({type:"error",error:u})}}finally{this.#e.runNext(this)}}#a(n){const i=l=>{switch(n.type){case"failed":return{...l,failureCount:n.failureCount,failureReason:n.error};case"pause":return{...l,isPaused:!0};case"continue":return{...l,isPaused:!1};case"pending":return{...l,context:n.context,data:void 0,failureCount:0,failureReason:null,error:null,isPaused:n.isPaused,status:"pending",variables:n.variables,submittedAt:Date.now()};case"success":return{...l,data:n.data,failureCount:0,failureReason:null,error:null,status:"success",isPaused:!1};case"error":return{...l,data:void 0,error:n.error,failureCount:l.failureCount+1,failureReason:n.error,isPaused:!1,status:"error"}}};this.state=i(this.state),rt.batch(()=>{this.#t.forEach(l=>{l.onMutationUpdate(n)}),this.#e.notify({mutation:this,type:"updated",action:n})})}};function Bb(){return{context:void 0,data:void 0,error:null,failureCount:0,failureReason:null,isPaused:!1,status:"idle",variables:void 0,submittedAt:0}}var Ub=class extends Zr{constructor(n={}){super(),this.config=n,this.#t=new Set,this.#e=new Map,this.#n=0}#t;#e;#n;build(n,i,l){const o=new Lb({mutationCache:this,mutationId:++this.#n,options:n.defaultMutationOptions(i),state:l});return this.add(o),o}add(n){this.#t.add(n);const i=cs(n);if(typeof i=="string"){const l=this.#e.get(i);l?l.push(n):this.#e.set(i,[n])}this.notify({type:"added",mutation:n})}remove(n){if(this.#t.delete(n)){const i=cs(n);if(typeof i=="string"){const l=this.#e.get(i);if(l)if(l.length>1){const o=l.indexOf(n);o!==-1&&l.splice(o,1)}else l[0]===n&&this.#e.delete(i)}}this.notify({type:"removed",mutation:n})}canRun(n){const i=cs(n);if(typeof i=="string"){const o=this.#e.get(i)?.find(u=>u.state.status==="pending");return!o||o===n}else return!0}runNext(n){const i=cs(n);return typeof i=="string"?this.#e.get(i)?.find(o=>o!==n&&o.state.isPaused)?.continue()??Promise.resolve():Promise.resolve()}clear(){rt.batch(()=>{this.#t.forEach(n=>{this.notify({type:"removed",mutation:n})}),this.#t.clear(),this.#e.clear()})}getAll(){return Array.from(this.#t)}find(n){const i={exact:!0,...n};return this.getAll().find(l=>Vh(i,l))}findAll(n={}){return this.getAll().filter(i=>Vh(n,i))}notify(n){rt.batch(()=>{this.listeners.forEach(i=>{i(n)})})}resumePausedMutations(){const n=this.getAll().filter(i=>i.state.isPaused);return rt.batch(()=>Promise.all(n.map(i=>i.continue().catch(xt))))}};function cs(n){return n.options.scope?.id}function Qh(n){return{onFetch:(i,l)=>{const o=i.options,u=i.fetchOptions?.meta?.fetchMore?.direction,f=i.state.data?.pages||[],p=i.state.data?.pageParams||[];let h={pages:[],pageParams:[]},m=0;const x=async()=>{let y=!1;const w=k=>{Object.defineProperty(k,"signal",{enumerable:!0,get:()=>(i.signal.aborted?y=!0:i.signal.addEventListener("abort",()=>{y=!0}),i.signal)})},S=$m(i.options,i.fetchOptions),_=async(k,D,M)=>{if(y)return Promise.reject();if(D==null&&k.pages.length)return Promise.resolve(k);const R=(()=>{const le={client:i.client,queryKey:i.queryKey,pageParam:D,direction:M?"backward":"forward",meta:i.options.meta};return w(le),le})(),Q=await S(R),{maxPages:B}=i.options,F=M?Nb:Eb;return{pages:F(k.pages,Q,B),pageParams:F(k.pageParams,D,B)}};if(u&&f.length){const k=u==="backward",D=k?Hb:Yh,M={pages:f,pageParams:p},H=D(o,M);h=await _(M,H,k)}else{const k=n??f.length;do{const D=m===0?p[0]??o.initialPageParam:Yh(o,h);if(m>0&&D==null)break;h=await _(h,D),m++}while(m<k)}return h};i.options.persister?i.fetchFn=()=>i.options.persister?.(x,{client:i.client,queryKey:i.queryKey,meta:i.options.meta,signal:i.signal},l):i.fetchFn=x}}}function Yh(n,{pages:i,pageParams:l}){const o=i.length-1;return i.length>0?n.getNextPageParam(i[o],i,l[o],l):void 0}function Hb(n,{pages:i,pageParams:l}){return i.length>0?n.getPreviousPageParam?.(i[0],i,l[0],l):void 0}var qb=class{#t;#e;#n;#a;#i;#s;#l;#r;constructor(n={}){this.#t=n.queryCache||new Ob,this.#e=n.mutationCache||new Ub,this.#n=n.defaultOptions||{},this.#a=new Map,this.#i=new Map,this.#s=0}mount(){this.#s++,this.#s===1&&(this.#l=Bu.subscribe(async n=>{n&&(await this.resumePausedMutations(),this.#t.onFocus())}),this.#r=gs.subscribe(async n=>{n&&(await this.resumePausedMutations(),this.#t.onOnline())}))}unmount(){this.#s--,this.#s===0&&(this.#l?.(),this.#l=void 0,this.#r?.(),this.#r=void 0)}isFetching(n){return this.#t.findAll({...n,fetchStatus:"fetching"}).length}isMutating(n){return this.#e.findAll({...n,status:"pending"}).length}getQueryData(n){const i=this.defaultQueryOptions({queryKey:n});return this.#t.get(i.queryHash)?.state.data}ensureQueryData(n){const i=this.defaultQueryOptions(n),l=this.#t.build(this,i),o=l.state.data;return o===void 0?this.fetchQuery(n):(n.revalidateIfStale&&l.isStaleByTime(oa(i.staleTime,l))&&this.prefetchQuery(i),Promise.resolve(o))}getQueriesData(n){return this.#t.findAll(n).map(({queryKey:i,state:l})=>{const o=l.data;return[i,o]})}setQueryData(n,i,l){const o=this.defaultQueryOptions({queryKey:n}),f=this.#t.get(o.queryHash)?.state.data,p=wb(i,f);if(p!==void 0)return this.#t.build(this,o).setData(p,{...l,manual:!0})}setQueriesData(n,i,l){return rt.batch(()=>this.#t.findAll(n).map(({queryKey:o})=>[o,this.setQueryData(o,i,l)]))}getQueryState(n){const i=this.defaultQueryOptions({queryKey:n});return this.#t.get(i.queryHash)?.state}removeQueries(n){const i=this.#t;rt.batch(()=>{i.findAll(n).forEach(l=>{i.remove(l)})})}resetQueries(n,i){const l=this.#t;return rt.batch(()=>(l.findAll(n).forEach(o=>{o.reset()}),this.refetchQueries({type:"active",...n},i)))}cancelQueries(n,i={}){const l={revert:!0,...i},o=rt.batch(()=>this.#t.findAll(n).map(u=>u.cancel(l)));return Promise.all(o).then(xt).catch(xt)}invalidateQueries(n,i={}){return rt.batch(()=>(this.#t.findAll(n).forEach(l=>{l.invalidate()}),n?.refetchType==="none"?Promise.resolve():this.refetchQueries({...n,type:n?.refetchType??n?.type??"active"},i)))}refetchQueries(n,i={}){const l={...i,cancelRefetch:i.cancelRefetch??!0},o=rt.batch(()=>this.#t.findAll(n).filter(u=>!u.isDisabled()&&!u.isStatic()).map(u=>{let f=u.fetch(void 0,l);return l.throwOnError||(f=f.catch(xt)),u.state.fetchStatus==="paused"?Promise.resolve():f}));return Promise.all(o).then(xt)}fetchQuery(n){const i=this.defaultQueryOptions(n);i.retry===void 0&&(i.retry=!1);const l=this.#t.build(this,i);return l.isStaleByTime(oa(i.staleTime,l))?l.fetch(i):Promise.resolve(l.state.data)}prefetchQuery(n){return this.fetchQuery(n).then(xt).catch(xt)}fetchInfiniteQuery(n){return n.behavior=Qh(n.pages),this.fetchQuery(n)}prefetchInfiniteQuery(n){return this.fetchInfiniteQuery(n).then(xt).catch(xt)}ensureInfiniteQueryData(n){return n.behavior=Qh(n.pages),this.ensureQueryData(n)}resumePausedMutations(){return gs.isOnline()?this.#e.resumePausedMutations():Promise.resolve()}getQueryCache(){return this.#t}getMutationCache(){return this.#e}getDefaultOptions(){return this.#n}setDefaultOptions(n){this.#n=n}setQueryDefaults(n,i){this.#a.set(Gr(n),{queryKey:n,defaultOptions:i})}getQueryDefaults(n){const i=[...this.#a.values()],l={};return i.forEach(o=>{Fr(n,o.queryKey)&&Object.assign(l,o.defaultOptions)}),l}setMutationDefaults(n,i){this.#i.set(Gr(n),{mutationKey:n,defaultOptions:i})}getMutationDefaults(n){const i=[...this.#i.values()],l={};return i.forEach(o=>{Fr(n,o.mutationKey)&&Object.assign(l,o.defaultOptions)}),l}defaultQueryOptions(n){if(n._defaulted)return n;const i={...this.#n.queries,...this.getQueryDefaults(n.queryKey),...n,_defaulted:!0};return i.queryHash||(i.queryHash=Ou(i.queryKey,i)),i.refetchOnReconnect===void 0&&(i.refetchOnReconnect=i.networkMode!=="always"),i.throwOnError===void 0&&(i.throwOnError=!!i.suspense),!i.networkMode&&i.persister&&(i.networkMode="offlineFirst"),i.queryFn===Lu&&(i.enabled=!1),i}defaultMutationOptions(n){return n?._defaulted?n:{...this.#n.mutations,...n?.mutationKey&&this.getMutationDefaults(n.mutationKey),...n,_defaulted:!0}}clear(){this.#t.clear(),this.#e.clear()}},tg=class extends Zr{constructor(n,i){super(),this.options=i,this.#t=n,this.#r=null,this.#l=fu(),this.options.experimental_prefetchInRender||this.#l.reject(new Error("experimental_prefetchInRender feature flag is not enabled")),this.bindMethods(),this.setOptions(i)}#t;#e=void 0;#n=void 0;#a=void 0;#i;#s;#l;#r;#m;#f;#p;#c;#u;#o;#h=new Set;bindMethods(){this.refetch=this.refetch.bind(this)}onSubscribe(){this.listeners.size===1&&(this.#e.addObserver(this),Xh(this.#e,this.options)?this.#d():this.updateResult(),this.#b())}onUnsubscribe(){this.hasListeners()||this.destroy()}shouldFetchOnReconnect(){return pu(this.#e,this.options,this.options.refetchOnReconnect)}shouldFetchOnWindowFocus(){return pu(this.#e,this.options,this.options.refetchOnWindowFocus)}destroy(){this.listeners=new Set,this.#v(),this.#_(),this.#e.removeObserver(this)}setOptions(n){const i=this.options,l=this.#e;if(this.options=this.#t.defaultQueryOptions(n),this.options.enabled!==void 0&&typeof this.options.enabled!="boolean"&&typeof this.options.enabled!="function"&&typeof Gt(this.options.enabled,this.#e)!="boolean")throw new Error("Expected enabled to be a boolean or a callback that returns a boolean");this.#S(),this.#e.setOptions(this.options),i._defaulted&&!cu(this.options,i)&&this.#t.getQueryCache().notify({type:"observerOptionsUpdated",query:this.#e,observer:this});const o=this.hasListeners();o&&$h(this.#e,l,this.options,i)&&this.#d(),this.updateResult(),o&&(this.#e!==l||Gt(this.options.enabled,this.#e)!==Gt(i.enabled,this.#e)||oa(this.options.staleTime,this.#e)!==oa(i.staleTime,this.#e))&&this.#g();const u=this.#x();o&&(this.#e!==l||Gt(this.options.enabled,this.#e)!==Gt(i.enabled,this.#e)||u!==this.#o)&&this.#y(u)}getOptimisticResult(n){const i=this.#t.getQueryCache().build(this.#t,n),l=this.createResult(i,n);return Fb(this,l)&&(this.#a=l,this.#s=this.options,this.#i=this.#e.state),l}getCurrentResult(){return this.#a}trackResult(n,i){return new Proxy(n,{get:(l,o)=>(this.trackProp(o),i?.(o),Reflect.get(l,o))})}trackProp(n){this.#h.add(n)}getCurrentQuery(){return this.#e}refetch({...n}={}){return this.fetch({...n})}fetchOptimistic(n){const i=this.#t.defaultQueryOptions(n),l=this.#t.getQueryCache().build(this.#t,i);return l.fetch().then(()=>this.createResult(l,i))}fetch(n){return this.#d({...n,cancelRefetch:n.cancelRefetch??!0}).then(()=>(this.updateResult(),this.#a))}#d(n){this.#S();let i=this.#e.fetch(this.options,n);return n?.throwOnError||(i=i.catch(xt)),i}#g(){this.#v();const n=oa(this.options.staleTime,this.#e);if(La||this.#a.isStale||!ou(n))return;const l=Ym(this.#a.dataUpdatedAt,n)+1;this.#c=setTimeout(()=>{this.#a.isStale||this.updateResult()},l)}#x(){return(typeof this.options.refetchInterval=="function"?this.options.refetchInterval(this.#e):this.options.refetchInterval)??!1}#y(n){this.#_(),this.#o=n,!(La||Gt(this.options.enabled,this.#e)===!1||!ou(this.#o)||this.#o===0)&&(this.#u=setInterval(()=>{(this.options.refetchIntervalInBackground||Bu.isFocused())&&this.#d()},this.#o))}#b(){this.#g(),this.#y(this.#x())}#v(){this.#c&&(clearTimeout(this.#c),this.#c=void 0)}#_(){this.#u&&(clearInterval(this.#u),this.#u=void 0)}createResult(n,i){const l=this.#e,o=this.options,u=this.#a,f=this.#i,p=this.#s,m=n!==l?n.state:this.#n,{state:x}=n;let y={...x},w=!1,S;if(i._optimisticResults){const Z=this.hasListeners(),G=!Z&&Xh(n,i),re=Z&&$h(n,l,i,o);(G||re)&&(y={...y,...eg(x.data,n.options)}),i._optimisticResults==="isRestoring"&&(y.fetchStatus="idle")}let{error:_,errorUpdatedAt:k,status:D}=y;S=y.data;let M=!1;if(i.placeholderData!==void 0&&S===void 0&&D==="pending"){let Z;u?.isPlaceholderData&&i.placeholderData===p?.placeholderData?(Z=u.data,M=!0):Z=typeof i.placeholderData=="function"?i.placeholderData(this.#p?.state.data,this.#p):i.placeholderData,Z!==void 0&&(D="success",S=du(u?.data,Z,i),w=!0)}if(i.select&&S!==void 0&&!M)if(u&&S===f?.data&&i.select===this.#m)S=this.#f;else try{this.#m=i.select,S=i.select(S),S=du(u?.data,S,i),this.#f=S,this.#r=null}catch(Z){this.#r=Z}this.#r&&(_=this.#r,S=this.#f,k=Date.now(),D="error");const H=y.fetchStatus==="fetching",R=D==="pending",Q=D==="error",B=R&&H,F=S!==void 0,K={status:D,fetchStatus:y.fetchStatus,isPending:R,isSuccess:D==="success",isError:Q,isInitialLoading:B,isLoading:B,data:S,dataUpdatedAt:y.dataUpdatedAt,error:_,errorUpdatedAt:k,failureCount:y.fetchFailureCount,failureReason:y.fetchFailureReason,errorUpdateCount:y.errorUpdateCount,isFetched:y.dataUpdateCount>0||y.errorUpdateCount>0,isFetchedAfterMount:y.dataUpdateCount>m.dataUpdateCount||y.errorUpdateCount>m.errorUpdateCount,isFetching:H,isRefetching:H&&!R,isLoadingError:Q&&!F,isPaused:y.fetchStatus==="paused",isPlaceholderData:w,isRefetchError:Q&&F,isStale:Uu(n,i),refetch:this.refetch,promise:this.#l,isEnabled:Gt(i.enabled,n)!==!1};if(this.options.experimental_prefetchInRender){const Z=Le=>{K.status==="error"?Le.reject(K.error):K.data!==void 0&&Le.resolve(K.data)},G=()=>{const Le=this.#l=K.promise=fu();Z(Le)},re=this.#l;switch(re.status){case"pending":n.queryHash===l.queryHash&&Z(re);break;case"fulfilled":(K.status==="error"||K.data!==re.value)&&G();break;case"rejected":(K.status!=="error"||K.error!==re.reason)&&G();break}}return K}updateResult(){const n=this.#a,i=this.createResult(this.#e,this.options);if(this.#i=this.#e.state,this.#s=this.options,this.#i.data!==void 0&&(this.#p=this.#e),cu(i,n))return;this.#a=i;const l=()=>{if(!n)return!0;const{notifyOnChangeProps:o}=this.options,u=typeof o=="function"?o():o;if(u==="all"||!u&&!this.#h.size)return!0;const f=new Set(u??this.#h);return this.options.throwOnError&&f.add("error"),Object.keys(this.#a).some(p=>{const h=p;return this.#a[h]!==n[h]&&f.has(h)})};this.#w({listeners:l()})}#S(){const n=this.#t.getQueryCache().build(this.#t,this.options);if(n===this.#e)return;const i=this.#e;this.#e=n,this.#n=n.state,this.hasListeners()&&(i?.removeObserver(this),n.addObserver(this))}onQueryUpdate(){this.updateResult(),this.hasListeners()&&this.#b()}#w(n){rt.batch(()=>{n.listeners&&this.listeners.forEach(i=>{i(this.#a)}),this.#t.getQueryCache().notify({query:this.#e,type:"observerResultsUpdated"})})}};function Gb(n,i){return Gt(i.enabled,n)!==!1&&n.state.data===void 0&&!(n.state.status==="error"&&i.retryOnMount===!1)}function Xh(n,i){return Gb(n,i)||n.state.data!==void 0&&pu(n,i,i.refetchOnMount)}function pu(n,i,l){if(Gt(i.enabled,n)!==!1&&oa(i.staleTime,n)!=="static"){const o=typeof l=="function"?l(n):l;return o==="always"||o!==!1&&Uu(n,i)}return!1}function $h(n,i,l,o){return(n!==i||Gt(o.enabled,n)===!1)&&(!l.suspense||n.state.status!=="error")&&Uu(n,l)}function Uu(n,i){return Gt(i.enabled,n)!==!1&&n.isStaleByTime(oa(i.staleTime,n))}function Fb(n,i){return!cu(n.getCurrentResult(),i)}var Yc={exports:{}},me={};var Kh;function Vb(){if(Kh)return me;Kh=1;var n=Symbol.for("react.transitional.element"),i=Symbol.for("react.portal"),l=Symbol.for("react.fragment"),o=Symbol.for("react.strict_mode"),u=Symbol.for("react.profiler"),f=Symbol.for("react.consumer"),p=Symbol.for("react.context"),h=Symbol.for("react.forward_ref"),m=Symbol.for("react.suspense"),x=Symbol.for("react.memo"),y=Symbol.for("react.lazy"),w=Symbol.iterator;function S(j){return j===null||typeof j!="object"?null:(j=w&&j[w]||j["@@iterator"],typeof j=="function"?j:null)}var _={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},k=Object.assign,D={};function M(j,V,W){this.props=j,this.context=V,this.refs=D,this.updater=W||_}M.prototype.isReactComponent={},M.prototype.setState=function(j,V){if(typeof j!="object"&&typeof j!="function"&&j!=null)throw Error("takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,j,V,"setState")},M.prototype.forceUpdate=function(j){this.updater.enqueueForceUpdate(this,j,"forceUpdate")};function H(){}H.prototype=M.prototype;function R(j,V,W){this.props=j,this.context=V,this.refs=D,this.updater=W||_}var Q=R.prototype=new H;Q.constructor=R,k(Q,M.prototype),Q.isPureReactComponent=!0;var B=Array.isArray,F={H:null,A:null,T:null,S:null},le=Object.prototype.hasOwnProperty;function K(j,V,W,J,Y,be){return W=be.ref,{$$typeof:n,type:j,key:V,ref:W!==void 0?W:null,props:be}}function Z(j,V){return K(j.type,V,void 0,void 0,void 0,j.props)}function G(j){return typeof j=="object"&&j!==null&&j.$$typeof===n}function re(j){var V={"=":"=0",":":"=2"};return"$"+j.replace(/[=:]/g,function(W){return V[W]})}var Le=/\/+/g;function kt(j,V){return typeof j=="object"&&j!==null&&j.key!=null?re(""+j.key):V.toString(36)}function yt(){}function Tt(j){switch(j.status){case"fulfilled":return j.value;case"rejected":throw j.reason;default:switch(typeof j.status=="string"?j.then(yt,yt):(j.status="pending",j.then(function(V){j.status==="pending"&&(j.status="fulfilled",j.value=V)},function(V){j.status==="pending"&&(j.status="rejected",j.reason=V)})),j.status){case"fulfilled":return j.value;case"rejected":throw j.reason}}throw j}function Ke(j,V,W,J,Y){var be=typeof j;(be==="undefined"||be==="boolean")&&(j=null);var he=!1;if(j===null)he=!0;else switch(be){case"bigint":case"string":case"number":he=!0;break;case"object":switch(j.$$typeof){case n:case i:he=!0;break;case y:return he=j._init,Ke(he(j._payload),V,W,J,Y)}}if(he)return Y=Y(j),he=J===""?"."+kt(j,0):J,B(Y)?(W="",he!=null&&(W=he.replace(Le,"$&/")+"/"),Ke(Y,V,W,"",function(Ve){return Ve})):Y!=null&&(G(Y)&&(Y=Z(Y,W+(Y.key==null||j&&j.key===Y.key?"":(""+Y.key).replace(Le,"$&/")+"/")+he)),V.push(Y)),1;he=0;var tt=J===""?".":J+":";if(B(j))for(var Te=0;Te<j.length;Te++)J=j[Te],be=tt+kt(J,Te),he+=Ke(J,V,W,be,Y);else if(Te=S(j),typeof Te=="function")for(j=Te.call(j),Te=0;!(J=j.next()).done;)J=J.value,be=tt+kt(J,Te++),he+=Ke(J,V,W,be,Y);else if(be==="object"){if(typeof j.then=="function")return Ke(Tt(j),V,W,J,Y);throw V=String(j),Error("Objects are not valid as a React child (found: "+(V==="[object Object]"?"object with keys {"+Object.keys(j).join(", ")+"}":V)+"). If you meant to render a collection of children, use an array instead.")}return he}function X(j,V,W){if(j==null)return j;var J=[],Y=0;return Ke(j,J,"","",function(be){return V.call(W,be,Y++)}),J}function ue(j){if(j._status===-1){var V=j._result;V=V(),V.then(function(W){(j._status===0||j._status===-1)&&(j._status=1,j._result=W)},function(W){(j._status===0||j._status===-1)&&(j._status=2,j._result=W)}),j._status===-1&&(j._status=0,j._result=V)}if(j._status===1)return j._result.default;throw j._result}var se=typeof reportError=="function"?reportError:function(j){if(typeof window=="object"&&typeof window.ErrorEvent=="function"){var V=new window.ErrorEvent("error",{bubbles:!0,cancelable:!0,message:typeof j=="object"&&j!==null&&typeof j.message=="string"?String(j.message):String(j),error:j});if(!window.dispatchEvent(V))return}else if(typeof process=="object"&&typeof process.emit=="function"){process.emit("uncaughtException",j);return}console.error(j)};function ke(){}return me.Children={map:X,forEach:function(j,V,W){X(j,function(){V.apply(this,arguments)},W)},count:function(j){var V=0;return X(j,function(){V++}),V},toArray:function(j){return X(j,function(V){return V})||[]},only:function(j){if(!G(j))throw Error("React.Children.only expected to receive a single React element child.");return j}},me.Component=M,me.Fragment=l,me.Profiler=u,me.PureComponent=R,me.StrictMode=o,me.Suspense=m,me.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE=F,me.act=function(){throw Error("act(...) is not supported in production builds of React.")},me.cache=function(j){return function(){return j.apply(null,arguments)}},me.cloneElement=function(j,V,W){if(j==null)throw Error("The argument must be a React element, but you passed "+j+".");var J=k({},j.props),Y=j.key,be=void 0;if(V!=null)for(he in V.ref!==void 0&&(be=void 0),V.key!==void 0&&(Y=""+V.key),V)!le.call(V,he)||he==="key"||he==="__self"||he==="__source"||he==="ref"&&V.ref===void 0||(J[he]=V[he]);var he=arguments.length-2;if(he===1)J.children=W;else if(1<he){for(var tt=Array(he),Te=0;Te<he;Te++)tt[Te]=arguments[Te+2];J.children=tt}return K(j.type,Y,void 0,void 0,be,J)},me.createContext=function(j){return j={$$typeof:p,_currentValue:j,_currentValue2:j,_threadCount:0,Provider:null,Consumer:null},j.Provider=j,j.Consumer={$$typeof:f,_context:j},j},me.createElement=function(j,V,W){var J,Y={},be=null;if(V!=null)for(J in V.key!==void 0&&(be=""+V.key),V)le.call(V,J)&&J!=="key"&&J!=="__self"&&J!=="__source"&&(Y[J]=V[J]);var he=arguments.length-2;if(he===1)Y.children=W;else if(1<he){for(var tt=Array(he),Te=0;Te<he;Te++)tt[Te]=arguments[Te+2];Y.children=tt}if(j&&j.defaultProps)for(J in he=j.defaultProps,he)Y[J]===void 0&&(Y[J]=he[J]);return K(j,be,void 0,void 0,null,Y)},me.createRef=function(){return{current:null}},me.forwardRef=function(j){return{$$typeof:h,render:j}},me.isValidElement=G,me.lazy=function(j){return{$$typeof:y,_payload:{_status:-1,_result:j},_init:ue}},me.memo=function(j,V){return{$$typeof:x,type:j,compare:V===void 0?null:V}},me.startTransition=function(j){var V=F.T,W={};F.T=W;try{var J=j(),Y=F.S;Y!==null&&Y(W,J),typeof J=="object"&&J!==null&&typeof J.then=="function"&&J.then(ke,se)}catch(be){se(be)}finally{F.T=V}},me.unstable_useCacheRefresh=function(){return F.H.useCacheRefresh()},me.use=function(j){return F.H.use(j)},me.useActionState=function(j,V,W){return F.H.useActionState(j,V,W)},me.useCallback=function(j,V){return F.H.useCallback(j,V)},me.useContext=function(j){return F.H.useContext(j)},me.useDebugValue=function(){},me.useDeferredValue=function(j,V){return F.H.useDeferredValue(j,V)},me.useEffect=function(j,V){return F.H.useEffect(j,V)},me.useId=function(){return F.H.useId()},me.useImperativeHandle=function(j,V,W){return F.H.useImperativeHandle(j,V,W)},me.useInsertionEffect=function(j,V){return F.H.useInsertionEffect(j,V)},me.useLayoutEffect=function(j,V){return F.H.useLayoutEffect(j,V)},me.useMemo=function(j,V){return F.H.useMemo(j,V)},me.useOptimistic=function(j,V){return F.H.useOptimistic(j,V)},me.useReducer=function(j,V,W){return F.H.useReducer(j,V,W)},me.useRef=function(j){return F.H.useRef(j)},me.useState=function(j){return F.H.useState(j)},me.useSyncExternalStore=function(j,V,W){return F.H.useSyncExternalStore(j,V,W)},me.useTransition=function(){return F.H.useTransition()},me.version="19.0.0",me}var Jh;function Hu(){return Jh||(Jh=1,Yc.exports=Vb()),Yc.exports}var E=Hu(),ng=E.createContext(void 0),ag=n=>{const i=E.useContext(ng);if(!i)throw new Error("No QueryClient set, use QueryClientProvider to set one");return i},Pb=({client:n,children:i})=>(E.useEffect(()=>(n.mount(),()=>{n.unmount()}),[n]),s.jsx(ng.Provider,{value:n,children:i})),ig=E.createContext(!1),Zb=()=>E.useContext(ig);ig.Provider;function rg(){let n=!1;return{clearReset:()=>{n=!1},reset:()=>{n=!0},isReset:()=>n}}var lg=E.createContext(rg()),Qb=()=>E.useContext(lg),Yb=({children:n})=>{const[i]=E.useState(()=>rg());return s.jsx(lg.Provider,{value:i,children:typeof n=="function"?n(i):n})},Xb=(n,i)=>{(n.suspense||n.throwOnError||n.experimental_prefetchInRender)&&(i.isReset()||(n.retryOnMount=!1))},$b=n=>{E.useEffect(()=>{n.clearReset()},[n])},Kb=({result:n,errorResetBoundary:i,throwOnError:l,query:o,suspense:u})=>n.isError&&!i.isReset()&&!n.isFetching&&o&&(u&&n.data===void 0||kb(l,[n.error,o])),Jb=(n,i)=>i.state.data===void 0,Wb=n=>{if(n.suspense){const i=o=>o==="static"?o:Math.max(o??1e3,1e3),l=n.staleTime;n.staleTime=typeof l=="function"?(...o)=>i(l(...o)):i(l),typeof n.gcTime=="number"&&(n.gcTime=Math.max(n.gcTime,1e3))}},Ib=(n,i)=>n.isLoading&&n.isFetching&&!i,ev=(n,i)=>n?.suspense&&i.isPending,Wh=(n,i,l)=>i.fetchOptimistic(n).catch(()=>{l.clearReset()});function sg(n,i,l){const o=Zb(),u=Qb(),f=ag(),p=f.defaultQueryOptions(n);f.getDefaultOptions().queries?._experimental_beforeQuery?.(p),p._optimisticResults=o?"isRestoring":"optimistic",Wb(p),Xb(p,u),$b(u);const h=!f.getQueryCache().get(p.queryHash),[m]=E.useState(()=>new i(f,p)),x=m.getOptimisticResult(p),y=!o&&n.subscribed!==!1;if(E.useSyncExternalStore(E.useCallback(w=>{const S=y?m.subscribe(rt.batchCalls(w)):xt;return m.updateResult(),S},[m,y]),()=>m.getCurrentResult(),()=>m.getCurrentResult()),E.useEffect(()=>{m.setOptions(p)},[p,m]),ev(p,x))throw Wh(p,m,u);if(Kb({result:x,errorResetBoundary:u,throwOnError:p.throwOnError,query:f.getQueryCache().get(p.queryHash),suspense:p.suspense}))throw x.error;return f.getDefaultOptions().queries?._experimental_afterQuery?.(p,x),p.experimental_prefetchInRender&&!La&&Ib(x,o)&&(h?Wh(p,m,u):f.getQueryCache().get(p.queryHash)?.promise)?.catch(xt).finally(()=>{m.updateResult()}),p.notifyOnChangeProps?x:m.trackResult(x)}function og(n,i){return sg(n,tg)}function cg(n,i){return sg({...n,enabled:!0,suspense:!0,throwOnError:Jb,placeholderData:void 0},tg)}var Xc={exports:{}},Rr={},$c={exports:{}},Kc={};var Ih;function tv(){return Ih||(Ih=1,(function(n){function i(X,ue){var se=X.length;X.push(ue);e:for(;0<se;){var ke=se-1>>>1,j=X[ke];if(0<u(j,ue))X[ke]=ue,X[se]=j,se=ke;else break e}}function l(X){return X.length===0?null:X[0]}function o(X){if(X.length===0)return null;var ue=X[0],se=X.pop();if(se!==ue){X[0]=se;e:for(var ke=0,j=X.length,V=j>>>1;ke<V;){var W=2*(ke+1)-1,J=X[W],Y=W+1,be=X[Y];if(0>u(J,se))Y<j&&0>u(be,J)?(X[ke]=be,X[Y]=se,ke=Y):(X[ke]=J,X[W]=se,ke=W);else if(Y<j&&0>u(be,se))X[ke]=be,X[Y]=se,ke=Y;else break e}}return ue}function u(X,ue){var se=X.sortIndex-ue.sortIndex;return se!==0?se:X.id-ue.id}if(n.unstable_now=void 0,typeof performance=="object"&&typeof performance.now=="function"){var f=performance;n.unstable_now=function(){return f.now()}}else{var p=Date,h=p.now();n.unstable_now=function(){return p.now()-h}}var m=[],x=[],y=1,w=null,S=3,_=!1,k=!1,D=!1,M=typeof setTimeout=="function"?setTimeout:null,H=typeof clearTimeout=="function"?clearTimeout:null,R=typeof setImmediate<"u"?setImmediate:null;function Q(X){for(var ue=l(x);ue!==null;){if(ue.callback===null)o(x);else if(ue.startTime<=X)o(x),ue.sortIndex=ue.expirationTime,i(m,ue);else break;ue=l(x)}}function B(X){if(D=!1,Q(X),!k)if(l(m)!==null)k=!0,Tt();else{var ue=l(x);ue!==null&&Ke(B,ue.startTime-X)}}var F=!1,le=-1,K=5,Z=-1;function G(){return!(n.unstable_now()-Z<K)}function re(){if(F){var X=n.unstable_now();Z=X;var ue=!0;try{e:{k=!1,D&&(D=!1,H(le),le=-1),_=!0;var se=S;try{t:{for(Q(X),w=l(m);w!==null&&!(w.expirationTime>X&&G());){var ke=w.callback;if(typeof ke=="function"){w.callback=null,S=w.priorityLevel;var j=ke(w.expirationTime<=X);if(X=n.unstable_now(),typeof j=="function"){w.callback=j,Q(X),ue=!0;break t}w===l(m)&&o(m),Q(X)}else o(m);w=l(m)}if(w!==null)ue=!0;else{var V=l(x);V!==null&&Ke(B,V.startTime-X),ue=!1}}break e}finally{w=null,S=se,_=!1}ue=void 0}}finally{ue?Le():F=!1}}}var Le;if(typeof R=="function")Le=function(){R(re)};else if(typeof MessageChannel<"u"){var kt=new MessageChannel,yt=kt.port2;kt.port1.onmessage=re,Le=function(){yt.postMessage(null)}}else Le=function(){M(re,0)};function Tt(){F||(F=!0,Le())}function Ke(X,ue){le=M(function(){X(n.unstable_now())},ue)}n.unstable_IdlePriority=5,n.unstable_ImmediatePriority=1,n.unstable_LowPriority=4,n.unstable_NormalPriority=3,n.unstable_Profiling=null,n.unstable_UserBlockingPriority=2,n.unstable_cancelCallback=function(X){X.callback=null},n.unstable_continueExecution=function(){k||_||(k=!0,Tt())},n.unstable_forceFrameRate=function(X){0>X||125<X?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):K=0<X?Math.floor(1e3/X):5},n.unstable_getCurrentPriorityLevel=function(){return S},n.unstable_getFirstCallbackNode=function(){return l(m)},n.unstable_next=function(X){switch(S){case 1:case 2:case 3:var ue=3;break;default:ue=S}var se=S;S=ue;try{return X()}finally{S=se}},n.unstable_pauseExecution=function(){},n.unstable_requestPaint=function(){},n.unstable_runWithPriority=function(X,ue){switch(X){case 1:case 2:case 3:case 4:case 5:break;default:X=3}var se=S;S=X;try{return ue()}finally{S=se}},n.unstable_scheduleCallback=function(X,ue,se){var ke=n.unstable_now();switch(typeof se=="object"&&se!==null?(se=se.delay,se=typeof se=="number"&&0<se?ke+se:ke):se=ke,X){case 1:var j=-1;break;case 2:j=250;break;case 5:j=1073741823;break;case 4:j=1e4;break;default:j=5e3}return j=se+j,X={id:y++,callback:ue,priorityLevel:X,startTime:se,expirationTime:j,sortIndex:-1},se>ke?(X.sortIndex=se,i(x,X),l(m)===null&&X===l(x)&&(D?(H(le),le=-1):D=!0,Ke(B,se-ke))):(X.sortIndex=j,i(m,X),k||_||(k=!0,Tt())),X},n.unstable_shouldYield=G,n.unstable_wrapCallback=function(X){var ue=S;return function(){var se=S;S=ue;try{return X.apply(this,arguments)}finally{S=se}}}})(Kc)),Kc}var em;function nv(){return em||(em=1,$c.exports=tv()),$c.exports}var Jc={exports:{}},ot={};var tm;function av(){if(tm)return ot;tm=1;var n=Hu();function i(m){var x="https://react.dev/errors/"+m;if(1<arguments.length){x+="?args[]="+encodeURIComponent(arguments[1]);for(var y=2;y<arguments.length;y++)x+="&args[]="+encodeURIComponent(arguments[y])}return"Minified React error #"+m+"; visit "+x+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}function l(){}var o={d:{f:l,r:function(){throw Error(i(522))},D:l,C:l,L:l,m:l,X:l,S:l,M:l},p:0,findDOMNode:null},u=Symbol.for("react.portal");function f(m,x,y){var w=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:u,key:w==null?null:""+w,children:m,containerInfo:x,implementation:y}}var p=n.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;function h(m,x){if(m==="font")return"";if(typeof x=="string")return x==="use-credentials"?x:""}return ot.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE=o,ot.createPortal=function(m,x){var y=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!x||x.nodeType!==1&&x.nodeType!==9&&x.nodeType!==11)throw Error(i(299));return f(m,x,null,y)},ot.flushSync=function(m){var x=p.T,y=o.p;try{if(p.T=null,o.p=2,m)return m()}finally{p.T=x,o.p=y,o.d.f()}},ot.preconnect=function(m,x){typeof m=="string"&&(x?(x=x.crossOrigin,x=typeof x=="string"?x==="use-credentials"?x:"":void 0):x=null,o.d.C(m,x))},ot.prefetchDNS=function(m){typeof m=="string"&&o.d.D(m)},ot.preinit=function(m,x){if(typeof m=="string"&&x&&typeof x.as=="string"){var y=x.as,w=h(y,x.crossOrigin),S=typeof x.integrity=="string"?x.integrity:void 0,_=typeof x.fetchPriority=="string"?x.fetchPriority:void 0;y==="style"?o.d.S(m,typeof x.precedence=="string"?x.precedence:void 0,{crossOrigin:w,integrity:S,fetchPriority:_}):y==="script"&&o.d.X(m,{crossOrigin:w,integrity:S,fetchPriority:_,nonce:typeof x.nonce=="string"?x.nonce:void 0})}},ot.preinitModule=function(m,x){if(typeof m=="string")if(typeof x=="object"&&x!==null){if(x.as==null||x.as==="script"){var y=h(x.as,x.crossOrigin);o.d.M(m,{crossOrigin:y,integrity:typeof x.integrity=="string"?x.integrity:void 0,nonce:typeof x.nonce=="string"?x.nonce:void 0})}}else x==null&&o.d.M(m)},ot.preload=function(m,x){if(typeof m=="string"&&typeof x=="object"&&x!==null&&typeof x.as=="string"){var y=x.as,w=h(y,x.crossOrigin);o.d.L(m,y,{crossOrigin:w,integrity:typeof x.integrity=="string"?x.integrity:void 0,nonce:typeof x.nonce=="string"?x.nonce:void 0,type:typeof x.type=="string"?x.type:void 0,fetchPriority:typeof x.fetchPriority=="string"?x.fetchPriority:void 0,referrerPolicy:typeof x.referrerPolicy=="string"?x.referrerPolicy:void 0,imageSrcSet:typeof x.imageSrcSet=="string"?x.imageSrcSet:void 0,imageSizes:typeof x.imageSizes=="string"?x.imageSizes:void 0,media:typeof x.media=="string"?x.media:void 0})}},ot.preloadModule=function(m,x){if(typeof m=="string")if(x){var y=h(x.as,x.crossOrigin);o.d.m(m,{as:typeof x.as=="string"&&x.as!=="script"?x.as:void 0,crossOrigin:y,integrity:typeof x.integrity=="string"?x.integrity:void 0})}else o.d.m(m)},ot.requestFormReset=function(m){o.d.r(m)},ot.unstable_batchedUpdates=function(m,x){return m(x)},ot.useFormState=function(m,x,y){return p.H.useFormState(m,x,y)},ot.useFormStatus=function(){return p.H.useHostTransitionStatus()},ot.version="19.0.0",ot}var nm;function iv(){if(nm)return Jc.exports;nm=1;function n(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(n)}catch(i){console.error(i)}}return n(),Jc.exports=av(),Jc.exports}var am;function rv(){if(am)return Rr;am=1;var n=nv(),i=Hu(),l=iv();function o(e){var t="https://react.dev/errors/"+e;if(1<arguments.length){t+="?args[]="+encodeURIComponent(arguments[1]);for(var a=2;a<arguments.length;a++)t+="&args[]="+encodeURIComponent(arguments[a])}return"Minified React error #"+e+"; visit "+t+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}function u(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}var f=Symbol.for("react.element"),p=Symbol.for("react.transitional.element"),h=Symbol.for("react.portal"),m=Symbol.for("react.fragment"),x=Symbol.for("react.strict_mode"),y=Symbol.for("react.profiler"),w=Symbol.for("react.provider"),S=Symbol.for("react.consumer"),_=Symbol.for("react.context"),k=Symbol.for("react.forward_ref"),D=Symbol.for("react.suspense"),M=Symbol.for("react.suspense_list"),H=Symbol.for("react.memo"),R=Symbol.for("react.lazy"),Q=Symbol.for("react.offscreen"),B=Symbol.for("react.memo_cache_sentinel"),F=Symbol.iterator;function le(e){return e===null||typeof e!="object"?null:(e=F&&e[F]||e["@@iterator"],typeof e=="function"?e:null)}var K=Symbol.for("react.client.reference");function Z(e){if(e==null)return null;if(typeof e=="function")return e.$$typeof===K?null:e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case m:return"Fragment";case h:return"Portal";case y:return"Profiler";case x:return"StrictMode";case D:return"Suspense";case M:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case _:return(e.displayName||"Context")+".Provider";case S:return(e._context.displayName||"Context")+".Consumer";case k:var t=e.render;return e=e.displayName,e||(e=t.displayName||t.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case H:return t=e.displayName||null,t!==null?t:Z(e.type)||"Memo";case R:t=e._payload,e=e._init;try{return Z(e(t))}catch{}}return null}var G=i.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE,re=Object.assign,Le,kt;function yt(e){if(Le===void 0)try{throw Error()}catch(a){var t=a.stack.trim().match(/\n( *(at )?)/);Le=t&&t[1]||"",kt=-1<a.stack.indexOf(`
    at`)?" (<anonymous>)":-1<a.stack.indexOf("@")?"@unknown:0:0":""}return`
`+Le+e+kt}var Tt=!1;function Ke(e,t){if(!e||Tt)return"";Tt=!0;var a=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{var r={DetermineComponentFrameRoot:function(){try{if(t){var q=function(){throw Error()};if(Object.defineProperty(q.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(q,[])}catch(O){var z=O}Reflect.construct(e,[],q)}else{try{q.call()}catch(O){z=O}e.call(q.prototype)}}else{try{throw Error()}catch(O){z=O}(q=e())&&typeof q.catch=="function"&&q.catch(function(){})}}catch(O){if(O&&z&&typeof O.stack=="string")return[O.stack,z.stack]}return[null,null]}};r.DetermineComponentFrameRoot.displayName="DetermineComponentFrameRoot";var c=Object.getOwnPropertyDescriptor(r.DetermineComponentFrameRoot,"name");c&&c.configurable&&Object.defineProperty(r.DetermineComponentFrameRoot,"name",{value:"DetermineComponentFrameRoot"});var d=r.DetermineComponentFrameRoot(),g=d[0],b=d[1];if(g&&b){var v=g.split(`
`),T=b.split(`
`);for(c=r=0;r<v.length&&!v[r].includes("DetermineComponentFrameRoot");)r++;for(;c<T.length&&!T[c].includes("DetermineComponentFrameRoot");)c++;if(r===v.length||c===T.length)for(r=v.length-1,c=T.length-1;1<=r&&0<=c&&v[r]!==T[c];)c--;for(;1<=r&&0<=c;r--,c--)if(v[r]!==T[c]){if(r!==1||c!==1)do if(r--,c--,0>c||v[r]!==T[c]){var L=`
`+v[r].replace(" at new "," at ");return e.displayName&&L.includes("<anonymous>")&&(L=L.replace("<anonymous>",e.displayName)),L}while(1<=r&&0<=c);break}}}finally{Tt=!1,Error.prepareStackTrace=a}return(a=e?e.displayName||e.name:"")?yt(a):""}function X(e){switch(e.tag){case 26:case 27:case 5:return yt(e.type);case 16:return yt("Lazy");case 13:return yt("Suspense");case 19:return yt("SuspenseList");case 0:case 15:return e=Ke(e.type,!1),e;case 11:return e=Ke(e.type.render,!1),e;case 1:return e=Ke(e.type,!0),e;default:return""}}function ue(e){try{var t="";do t+=X(e),e=e.return;while(e);return t}catch(a){return`
Error generating stack: `+a.message+`
`+a.stack}}function se(e){var t=e,a=e;if(e.alternate)for(;t.return;)t=t.return;else{e=t;do t=e,(t.flags&4098)!==0&&(a=t.return),e=t.return;while(e)}return t.tag===3?a:null}function ke(e){if(e.tag===13){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function j(e){if(se(e)!==e)throw Error(o(188))}function V(e){var t=e.alternate;if(!t){if(t=se(e),t===null)throw Error(o(188));return t!==e?null:e}for(var a=e,r=t;;){var c=a.return;if(c===null)break;var d=c.alternate;if(d===null){if(r=c.return,r!==null){a=r;continue}break}if(c.child===d.child){for(d=c.child;d;){if(d===a)return j(c),e;if(d===r)return j(c),t;d=d.sibling}throw Error(o(188))}if(a.return!==r.return)a=c,r=d;else{for(var g=!1,b=c.child;b;){if(b===a){g=!0,a=c,r=d;break}if(b===r){g=!0,r=c,a=d;break}b=b.sibling}if(!g){for(b=d.child;b;){if(b===a){g=!0,a=d,r=c;break}if(b===r){g=!0,r=d,a=c;break}b=b.sibling}if(!g)throw Error(o(189))}}if(a.alternate!==r)throw Error(o(190))}if(a.tag!==3)throw Error(o(188));return a.stateNode.current===a?e:t}function W(e){var t=e.tag;if(t===5||t===26||t===27||t===6)return e;for(e=e.child;e!==null;){if(t=W(e),t!==null)return t;e=e.sibling}return null}var J=Array.isArray,Y=l.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE,be={pending:!1,data:null,method:null,action:null},he=[],tt=-1;function Te(e){return{current:e}}function Ve(e){0>tt||(e.current=he[tt],he[tt]=null,tt--)}function Me(e,t){tt++,he[tt]=e.current,e.current=t}var Wt=Te(null),Oi=Te(null),Mn=Te(null),$r=Te(null);function Kr(e,t){switch(Me(Mn,t),Me(Oi,e),Me(Wt,null),e=t.nodeType,e){case 9:case 11:t=(t=t.documentElement)&&(t=t.namespaceURI)?mh(t):0;break;default:if(e=e===8?t.parentNode:t,t=e.tagName,e=e.namespaceURI)e=mh(e),t=gh(e,t);else switch(t){case"svg":t=1;break;case"math":t=2;break;default:t=0}}Ve(Wt),Me(Wt,t)}function qa(){Ve(Wt),Ve(Oi),Ve(Mn)}function Os(e){e.memoizedState!==null&&Me($r,e);var t=Wt.current,a=gh(t,e.type);t!==a&&(Me(Oi,e),Me(Wt,a))}function Jr(e){Oi.current===e&&(Ve(Wt),Ve(Oi)),$r.current===e&&(Ve($r),kr._currentValue=be)}var Ls=Object.prototype.hasOwnProperty,Bs=n.unstable_scheduleCallback,Us=n.unstable_cancelCallback,Ig=n.unstable_shouldYield,ex=n.unstable_requestPaint,It=n.unstable_now,tx=n.unstable_getCurrentPriorityLevel,ad=n.unstable_ImmediatePriority,id=n.unstable_UserBlockingPriority,Wr=n.unstable_NormalPriority,nx=n.unstable_LowPriority,rd=n.unstable_IdlePriority,ax=n.log,ix=n.unstable_setDisableYieldValue,Li=null,bt=null;function rx(e){if(bt&&typeof bt.onCommitFiberRoot=="function")try{bt.onCommitFiberRoot(Li,e,void 0,(e.current.flags&128)===128)}catch{}}function On(e){if(typeof ax=="function"&&ix(e),bt&&typeof bt.setStrictMode=="function")try{bt.setStrictMode(Li,e)}catch{}}var vt=Math.clz32?Math.clz32:ox,lx=Math.log,sx=Math.LN2;function ox(e){return e>>>=0,e===0?32:31-(lx(e)/sx|0)|0}var Ir=128,el=4194304;function pa(e){var t=e&42;if(t!==0)return t;switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:return 64;case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194176;case 4194304:case 8388608:case 16777216:case 33554432:return e&62914560;case 67108864:return 67108864;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 0;default:return e}}function tl(e,t){var a=e.pendingLanes;if(a===0)return 0;var r=0,c=e.suspendedLanes,d=e.pingedLanes,g=e.warmLanes;e=e.finishedLanes!==0;var b=a&134217727;return b!==0?(a=b&~c,a!==0?r=pa(a):(d&=b,d!==0?r=pa(d):e||(g=b&~g,g!==0&&(r=pa(g))))):(b=a&~c,b!==0?r=pa(b):d!==0?r=pa(d):e||(g=a&~g,g!==0&&(r=pa(g)))),r===0?0:t!==0&&t!==r&&(t&c)===0&&(c=r&-r,g=t&-t,c>=g||c===32&&(g&4194176)!==0)?t:r}function Bi(e,t){return(e.pendingLanes&~(e.suspendedLanes&~e.pingedLanes)&t)===0}function cx(e,t){switch(e){case 1:case 2:case 4:case 8:return t+250;case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return t+5e3;case 4194304:case 8388608:case 16777216:case 33554432:return-1;case 67108864:case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function ld(){var e=Ir;return Ir<<=1,(Ir&4194176)===0&&(Ir=128),e}function sd(){var e=el;return el<<=1,(el&62914560)===0&&(el=4194304),e}function Hs(e){for(var t=[],a=0;31>a;a++)t.push(e);return t}function Ui(e,t){e.pendingLanes|=t,t!==268435456&&(e.suspendedLanes=0,e.pingedLanes=0,e.warmLanes=0)}function ux(e,t,a,r,c,d){var g=e.pendingLanes;e.pendingLanes=a,e.suspendedLanes=0,e.pingedLanes=0,e.warmLanes=0,e.expiredLanes&=a,e.entangledLanes&=a,e.errorRecoveryDisabledLanes&=a,e.shellSuspendCounter=0;var b=e.entanglements,v=e.expirationTimes,T=e.hiddenUpdates;for(a=g&~a;0<a;){var L=31-vt(a),q=1<<L;b[L]=0,v[L]=-1;var z=T[L];if(z!==null)for(T[L]=null,L=0;L<z.length;L++){var O=z[L];O!==null&&(O.lane&=-536870913)}a&=~q}r!==0&&od(e,r,0),d!==0&&c===0&&e.tag!==0&&(e.suspendedLanes|=d&~(g&~t))}function od(e,t,a){e.pendingLanes|=t,e.suspendedLanes&=~t;var r=31-vt(t);e.entangledLanes|=t,e.entanglements[r]=e.entanglements[r]|1073741824|a&4194218}function cd(e,t){var a=e.entangledLanes|=t;for(e=e.entanglements;a;){var r=31-vt(a),c=1<<r;c&t|e[r]&t&&(e[r]|=t),a&=~c}}function ud(e){return e&=-e,2<e?8<e?(e&134217727)!==0?32:268435456:8:2}function dd(){var e=Y.p;return e!==0?e:(e=window.event,e===void 0?32:Mh(e.type))}function dx(e,t){var a=Y.p;try{return Y.p=e,t()}finally{Y.p=a}}var Ln=Math.random().toString(36).slice(2),lt="__reactFiber$"+Ln,ht="__reactProps$"+Ln,Ga="__reactContainer$"+Ln,qs="__reactEvents$"+Ln,fx="__reactListeners$"+Ln,px="__reactHandles$"+Ln,fd="__reactResources$"+Ln,Hi="__reactMarker$"+Ln;function Gs(e){delete e[lt],delete e[ht],delete e[qs],delete e[fx],delete e[px]}function ha(e){var t=e[lt];if(t)return t;for(var a=e.parentNode;a;){if(t=a[Ga]||a[lt]){if(a=t.alternate,t.child!==null||a!==null&&a.child!==null)for(e=bh(e);e!==null;){if(a=e[lt])return a;e=bh(e)}return t}e=a,a=e.parentNode}return null}function Fa(e){if(e=e[lt]||e[Ga]){var t=e.tag;if(t===5||t===6||t===13||t===26||t===27||t===3)return e}return null}function qi(e){var t=e.tag;if(t===5||t===26||t===27||t===6)return e.stateNode;throw Error(o(33))}function Va(e){var t=e[fd];return t||(t=e[fd]={hoistableStyles:new Map,hoistableScripts:new Map}),t}function Je(e){e[Hi]=!0}var pd=new Set,hd={};function ma(e,t){Pa(e,t),Pa(e+"Capture",t)}function Pa(e,t){for(hd[e]=t,e=0;e<t.length;e++)pd.add(t[e])}var un=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),hx=RegExp("^[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD][:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$"),md={},gd={};function mx(e){return Ls.call(gd,e)?!0:Ls.call(md,e)?!1:hx.test(e)?gd[e]=!0:(md[e]=!0,!1)}function nl(e,t,a){if(mx(t))if(a===null)e.removeAttribute(t);else{switch(typeof a){case"undefined":case"function":case"symbol":e.removeAttribute(t);return;case"boolean":var r=t.toLowerCase().slice(0,5);if(r!=="data-"&&r!=="aria-"){e.removeAttribute(t);return}}e.setAttribute(t,""+a)}}function al(e,t,a){if(a===null)e.removeAttribute(t);else{switch(typeof a){case"undefined":case"function":case"symbol":case"boolean":e.removeAttribute(t);return}e.setAttribute(t,""+a)}}function dn(e,t,a,r){if(r===null)e.removeAttribute(a);else{switch(typeof r){case"undefined":case"function":case"symbol":case"boolean":e.removeAttribute(a);return}e.setAttributeNS(t,a,""+r)}}function At(e){switch(typeof e){case"bigint":case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function xd(e){var t=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(t==="checkbox"||t==="radio")}function gx(e){var t=xd(e)?"checked":"value",a=Object.getOwnPropertyDescriptor(e.constructor.prototype,t),r=""+e[t];if(!e.hasOwnProperty(t)&&typeof a<"u"&&typeof a.get=="function"&&typeof a.set=="function"){var c=a.get,d=a.set;return Object.defineProperty(e,t,{configurable:!0,get:function(){return c.call(this)},set:function(g){r=""+g,d.call(this,g)}}),Object.defineProperty(e,t,{enumerable:a.enumerable}),{getValue:function(){return r},setValue:function(g){r=""+g},stopTracking:function(){e._valueTracker=null,delete e[t]}}}}function il(e){e._valueTracker||(e._valueTracker=gx(e))}function yd(e){if(!e)return!1;var t=e._valueTracker;if(!t)return!0;var a=t.getValue(),r="";return e&&(r=xd(e)?e.checked?"true":"false":e.value),e=r,e!==a?(t.setValue(e),!0):!1}function rl(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}var xx=/[\n"\\]/g;function Ct(e){return e.replace(xx,function(t){return"\\"+t.charCodeAt(0).toString(16)+" "})}function Fs(e,t,a,r,c,d,g,b){e.name="",g!=null&&typeof g!="function"&&typeof g!="symbol"&&typeof g!="boolean"?e.type=g:e.removeAttribute("type"),t!=null?g==="number"?(t===0&&e.value===""||e.value!=t)&&(e.value=""+At(t)):e.value!==""+At(t)&&(e.value=""+At(t)):g!=="submit"&&g!=="reset"||e.removeAttribute("value"),t!=null?Vs(e,g,At(t)):a!=null?Vs(e,g,At(a)):r!=null&&e.removeAttribute("value"),c==null&&d!=null&&(e.defaultChecked=!!d),c!=null&&(e.checked=c&&typeof c!="function"&&typeof c!="symbol"),b!=null&&typeof b!="function"&&typeof b!="symbol"&&typeof b!="boolean"?e.name=""+At(b):e.removeAttribute("name")}function bd(e,t,a,r,c,d,g,b){if(d!=null&&typeof d!="function"&&typeof d!="symbol"&&typeof d!="boolean"&&(e.type=d),t!=null||a!=null){if(!(d!=="submit"&&d!=="reset"||t!=null))return;a=a!=null?""+At(a):"",t=t!=null?""+At(t):a,b||t===e.value||(e.value=t),e.defaultValue=t}r=r??c,r=typeof r!="function"&&typeof r!="symbol"&&!!r,e.checked=b?e.checked:!!r,e.defaultChecked=!!r,g!=null&&typeof g!="function"&&typeof g!="symbol"&&typeof g!="boolean"&&(e.name=g)}function Vs(e,t,a){t==="number"&&rl(e.ownerDocument)===e||e.defaultValue===""+a||(e.defaultValue=""+a)}function Za(e,t,a,r){if(e=e.options,t){t={};for(var c=0;c<a.length;c++)t["$"+a[c]]=!0;for(a=0;a<e.length;a++)c=t.hasOwnProperty("$"+e[a].value),e[a].selected!==c&&(e[a].selected=c),c&&r&&(e[a].defaultSelected=!0)}else{for(a=""+At(a),t=null,c=0;c<e.length;c++){if(e[c].value===a){e[c].selected=!0,r&&(e[c].defaultSelected=!0);return}t!==null||e[c].disabled||(t=e[c])}t!==null&&(t.selected=!0)}}function vd(e,t,a){if(t!=null&&(t=""+At(t),t!==e.value&&(e.value=t),a==null)){e.defaultValue!==t&&(e.defaultValue=t);return}e.defaultValue=a!=null?""+At(a):""}function _d(e,t,a,r){if(t==null){if(r!=null){if(a!=null)throw Error(o(92));if(J(r)){if(1<r.length)throw Error(o(93));r=r[0]}a=r}a==null&&(a=""),t=a}a=At(t),e.defaultValue=a,r=e.textContent,r===a&&r!==""&&r!==null&&(e.value=r)}function Qa(e,t){if(t){var a=e.firstChild;if(a&&a===e.lastChild&&a.nodeType===3){a.nodeValue=t;return}}e.textContent=t}var yx=new Set("animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth MozAnimationIterationCount MozBoxFlex MozBoxFlexGroup MozLineClamp msAnimationIterationCount msFlex msZoom msFlexGrow msFlexNegative msFlexOrder msFlexPositive msFlexShrink msGridColumn msGridColumnSpan msGridRow msGridRowSpan WebkitAnimationIterationCount WebkitBoxFlex WebKitBoxFlexGroup WebkitBoxOrdinalGroup WebkitColumnCount WebkitColumns WebkitFlex WebkitFlexGrow WebkitFlexPositive WebkitFlexShrink WebkitLineClamp".split(" "));function Sd(e,t,a){var r=t.indexOf("--")===0;a==null||typeof a=="boolean"||a===""?r?e.setProperty(t,""):t==="float"?e.cssFloat="":e[t]="":r?e.setProperty(t,a):typeof a!="number"||a===0||yx.has(t)?t==="float"?e.cssFloat=a:e[t]=(""+a).trim():e[t]=a+"px"}function wd(e,t,a){if(t!=null&&typeof t!="object")throw Error(o(62));if(e=e.style,a!=null){for(var r in a)!a.hasOwnProperty(r)||t!=null&&t.hasOwnProperty(r)||(r.indexOf("--")===0?e.setProperty(r,""):r==="float"?e.cssFloat="":e[r]="");for(var c in t)r=t[c],t.hasOwnProperty(c)&&a[c]!==r&&Sd(e,c,r)}else for(var d in t)t.hasOwnProperty(d)&&Sd(e,d,t[d])}function Ps(e){if(e.indexOf("-")===-1)return!1;switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var bx=new Map([["acceptCharset","accept-charset"],["htmlFor","for"],["httpEquiv","http-equiv"],["crossOrigin","crossorigin"],["accentHeight","accent-height"],["alignmentBaseline","alignment-baseline"],["arabicForm","arabic-form"],["baselineShift","baseline-shift"],["capHeight","cap-height"],["clipPath","clip-path"],["clipRule","clip-rule"],["colorInterpolation","color-interpolation"],["colorInterpolationFilters","color-interpolation-filters"],["colorProfile","color-profile"],["colorRendering","color-rendering"],["dominantBaseline","dominant-baseline"],["enableBackground","enable-background"],["fillOpacity","fill-opacity"],["fillRule","fill-rule"],["floodColor","flood-color"],["floodOpacity","flood-opacity"],["fontFamily","font-family"],["fontSize","font-size"],["fontSizeAdjust","font-size-adjust"],["fontStretch","font-stretch"],["fontStyle","font-style"],["fontVariant","font-variant"],["fontWeight","font-weight"],["glyphName","glyph-name"],["glyphOrientationHorizontal","glyph-orientation-horizontal"],["glyphOrientationVertical","glyph-orientation-vertical"],["horizAdvX","horiz-adv-x"],["horizOriginX","horiz-origin-x"],["imageRendering","image-rendering"],["letterSpacing","letter-spacing"],["lightingColor","lighting-color"],["markerEnd","marker-end"],["markerMid","marker-mid"],["markerStart","marker-start"],["overlinePosition","overline-position"],["overlineThickness","overline-thickness"],["paintOrder","paint-order"],["panose-1","panose-1"],["pointerEvents","pointer-events"],["renderingIntent","rendering-intent"],["shapeRendering","shape-rendering"],["stopColor","stop-color"],["stopOpacity","stop-opacity"],["strikethroughPosition","strikethrough-position"],["strikethroughThickness","strikethrough-thickness"],["strokeDasharray","stroke-dasharray"],["strokeDashoffset","stroke-dashoffset"],["strokeLinecap","stroke-linecap"],["strokeLinejoin","stroke-linejoin"],["strokeMiterlimit","stroke-miterlimit"],["strokeOpacity","stroke-opacity"],["strokeWidth","stroke-width"],["textAnchor","text-anchor"],["textDecoration","text-decoration"],["textRendering","text-rendering"],["transformOrigin","transform-origin"],["underlinePosition","underline-position"],["underlineThickness","underline-thickness"],["unicodeBidi","unicode-bidi"],["unicodeRange","unicode-range"],["unitsPerEm","units-per-em"],["vAlphabetic","v-alphabetic"],["vHanging","v-hanging"],["vIdeographic","v-ideographic"],["vMathematical","v-mathematical"],["vectorEffect","vector-effect"],["vertAdvY","vert-adv-y"],["vertOriginX","vert-origin-x"],["vertOriginY","vert-origin-y"],["wordSpacing","word-spacing"],["writingMode","writing-mode"],["xmlnsXlink","xmlns:xlink"],["xHeight","x-height"]]),vx=/^[\u0000-\u001F ]*j[\r\n\t]*a[\r\n\t]*v[\r\n\t]*a[\r\n\t]*s[\r\n\t]*c[\r\n\t]*r[\r\n\t]*i[\r\n\t]*p[\r\n\t]*t[\r\n\t]*:/i;function ll(e){return vx.test(""+e)?"javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')":e}var Zs=null;function Qs(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var Ya=null,Xa=null;function jd(e){var t=Fa(e);if(t&&(e=t.stateNode)){var a=e[ht]||null;e:switch(e=t.stateNode,t.type){case"input":if(Fs(e,a.value,a.defaultValue,a.defaultValue,a.checked,a.defaultChecked,a.type,a.name),t=a.name,a.type==="radio"&&t!=null){for(a=e;a.parentNode;)a=a.parentNode;for(a=a.querySelectorAll('input[name="'+Ct(""+t)+'"][type="radio"]'),t=0;t<a.length;t++){var r=a[t];if(r!==e&&r.form===e.form){var c=r[ht]||null;if(!c)throw Error(o(90));Fs(r,c.value,c.defaultValue,c.defaultValue,c.checked,c.defaultChecked,c.type,c.name)}}for(t=0;t<a.length;t++)r=a[t],r.form===e.form&&yd(r)}break e;case"textarea":vd(e,a.value,a.defaultValue);break e;case"select":t=a.value,t!=null&&Za(e,!!a.multiple,t,!1)}}}var Ys=!1;function Ed(e,t,a){if(Ys)return e(t,a);Ys=!0;try{var r=e(t);return r}finally{if(Ys=!1,(Ya!==null||Xa!==null)&&(Vl(),Ya&&(t=Ya,e=Xa,Xa=Ya=null,jd(t),e)))for(t=0;t<e.length;t++)jd(e[t])}}function Gi(e,t){var a=e.stateNode;if(a===null)return null;var r=a[ht]||null;if(r===null)return null;a=r[t];e:switch(t){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(a&&typeof a!="function")throw Error(o(231,t,typeof a));return a}var Xs=!1;if(un)try{var Fi={};Object.defineProperty(Fi,"passive",{get:function(){Xs=!0}}),window.addEventListener("test",Fi,Fi),window.removeEventListener("test",Fi,Fi)}catch{Xs=!1}var Bn=null,$s=null,sl=null;function Nd(){if(sl)return sl;var e,t=$s,a=t.length,r,c="value"in Bn?Bn.value:Bn.textContent,d=c.length;for(e=0;e<a&&t[e]===c[e];e++);var g=a-e;for(r=1;r<=g&&t[a-r]===c[d-r];r++);return sl=c.slice(e,1<r?1-r:void 0)}function ol(e){var t=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&t===13&&(e=13)):e=t,e===10&&(e=13),32<=e||e===13?e:0}function cl(){return!0}function kd(){return!1}function mt(e){function t(a,r,c,d,g){this._reactName=a,this._targetInst=c,this.type=r,this.nativeEvent=d,this.target=g,this.currentTarget=null;for(var b in e)e.hasOwnProperty(b)&&(a=e[b],this[b]=a?a(d):d[b]);return this.isDefaultPrevented=(d.defaultPrevented!=null?d.defaultPrevented:d.returnValue===!1)?cl:kd,this.isPropagationStopped=kd,this}return re(t.prototype,{preventDefault:function(){this.defaultPrevented=!0;var a=this.nativeEvent;a&&(a.preventDefault?a.preventDefault():typeof a.returnValue!="unknown"&&(a.returnValue=!1),this.isDefaultPrevented=cl)},stopPropagation:function(){var a=this.nativeEvent;a&&(a.stopPropagation?a.stopPropagation():typeof a.cancelBubble!="unknown"&&(a.cancelBubble=!0),this.isPropagationStopped=cl)},persist:function(){},isPersistent:cl}),t}var ga={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},ul=mt(ga),Vi=re({},ga,{view:0,detail:0}),_x=mt(Vi),Ks,Js,Pi,dl=re({},Vi,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:Is,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==Pi&&(Pi&&e.type==="mousemove"?(Ks=e.screenX-Pi.screenX,Js=e.screenY-Pi.screenY):Js=Ks=0,Pi=e),Ks)},movementY:function(e){return"movementY"in e?e.movementY:Js}}),Td=mt(dl),Sx=re({},dl,{dataTransfer:0}),wx=mt(Sx),jx=re({},Vi,{relatedTarget:0}),Ws=mt(jx),Ex=re({},ga,{animationName:0,elapsedTime:0,pseudoElement:0}),Nx=mt(Ex),kx=re({},ga,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),Tx=mt(kx),Ax=re({},ga,{data:0}),Ad=mt(Ax),Cx={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},Dx={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},zx={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function Rx(e){var t=this.nativeEvent;return t.getModifierState?t.getModifierState(e):(e=zx[e])?!!t[e]:!1}function Is(){return Rx}var Mx=re({},Vi,{key:function(e){if(e.key){var t=Cx[e.key]||e.key;if(t!=="Unidentified")return t}return e.type==="keypress"?(e=ol(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?Dx[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:Is,charCode:function(e){return e.type==="keypress"?ol(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?ol(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),Ox=mt(Mx),Lx=re({},dl,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),Cd=mt(Lx),Bx=re({},Vi,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:Is}),Ux=mt(Bx),Hx=re({},ga,{propertyName:0,elapsedTime:0,pseudoElement:0}),qx=mt(Hx),Gx=re({},dl,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),Fx=mt(Gx),Vx=re({},ga,{newState:0,oldState:0}),Px=mt(Vx),Zx=[9,13,27,32],eo=un&&"CompositionEvent"in window,Zi=null;un&&"documentMode"in document&&(Zi=document.documentMode);var Qx=un&&"TextEvent"in window&&!Zi,Dd=un&&(!eo||Zi&&8<Zi&&11>=Zi),zd=" ",Rd=!1;function Md(e,t){switch(e){case"keyup":return Zx.indexOf(t.keyCode)!==-1;case"keydown":return t.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function Od(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var $a=!1;function Yx(e,t){switch(e){case"compositionend":return Od(t);case"keypress":return t.which!==32?null:(Rd=!0,zd);case"textInput":return e=t.data,e===zd&&Rd?null:e;default:return null}}function Xx(e,t){if($a)return e==="compositionend"||!eo&&Md(e,t)?(e=Nd(),sl=$s=Bn=null,$a=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(t.ctrlKey||t.altKey||t.metaKey)||t.ctrlKey&&t.altKey){if(t.char&&1<t.char.length)return t.char;if(t.which)return String.fromCharCode(t.which)}return null;case"compositionend":return Dd&&t.locale!=="ko"?null:t.data;default:return null}}var $x={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function Ld(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t==="input"?!!$x[e.type]:t==="textarea"}function Bd(e,t,a,r){Ya?Xa?Xa.push(r):Xa=[r]:Ya=r,t=Xl(t,"onChange"),0<t.length&&(a=new ul("onChange","change",null,a,r),e.push({event:a,listeners:t}))}var Qi=null,Yi=null;function Kx(e){uh(e,0)}function fl(e){var t=qi(e);if(yd(t))return e}function Ud(e,t){if(e==="change")return t}var Hd=!1;if(un){var to;if(un){var no="oninput"in document;if(!no){var qd=document.createElement("div");qd.setAttribute("oninput","return;"),no=typeof qd.oninput=="function"}to=no}else to=!1;Hd=to&&(!document.documentMode||9<document.documentMode)}function Gd(){Qi&&(Qi.detachEvent("onpropertychange",Fd),Yi=Qi=null)}function Fd(e){if(e.propertyName==="value"&&fl(Yi)){var t=[];Bd(t,Yi,e,Qs(e)),Ed(Kx,t)}}function Jx(e,t,a){e==="focusin"?(Gd(),Qi=t,Yi=a,Qi.attachEvent("onpropertychange",Fd)):e==="focusout"&&Gd()}function Wx(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return fl(Yi)}function Ix(e,t){if(e==="click")return fl(t)}function ey(e,t){if(e==="input"||e==="change")return fl(t)}function ty(e,t){return e===t&&(e!==0||1/e===1/t)||e!==e&&t!==t}var _t=typeof Object.is=="function"?Object.is:ty;function Xi(e,t){if(_t(e,t))return!0;if(typeof e!="object"||e===null||typeof t!="object"||t===null)return!1;var a=Object.keys(e),r=Object.keys(t);if(a.length!==r.length)return!1;for(r=0;r<a.length;r++){var c=a[r];if(!Ls.call(t,c)||!_t(e[c],t[c]))return!1}return!0}function Vd(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function Pd(e,t){var a=Vd(e);e=0;for(var r;a;){if(a.nodeType===3){if(r=e+a.textContent.length,e<=t&&r>=t)return{node:a,offset:t-e};e=r}e:{for(;a;){if(a.nextSibling){a=a.nextSibling;break e}a=a.parentNode}a=void 0}a=Vd(a)}}function Zd(e,t){return e&&t?e===t?!0:e&&e.nodeType===3?!1:t&&t.nodeType===3?Zd(e,t.parentNode):"contains"in e?e.contains(t):e.compareDocumentPosition?!!(e.compareDocumentPosition(t)&16):!1:!1}function Qd(e){e=e!=null&&e.ownerDocument!=null&&e.ownerDocument.defaultView!=null?e.ownerDocument.defaultView:window;for(var t=rl(e.document);t instanceof e.HTMLIFrameElement;){try{var a=typeof t.contentWindow.location.href=="string"}catch{a=!1}if(a)e=t.contentWindow;else break;t=rl(e.document)}return t}function ao(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t&&(t==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||t==="textarea"||e.contentEditable==="true")}function ny(e,t){var a=Qd(t);t=e.focusedElem;var r=e.selectionRange;if(a!==t&&t&&t.ownerDocument&&Zd(t.ownerDocument.documentElement,t)){if(r!==null&&ao(t)){if(e=r.start,a=r.end,a===void 0&&(a=e),"selectionStart"in t)t.selectionStart=e,t.selectionEnd=Math.min(a,t.value.length);else if(a=(e=t.ownerDocument||document)&&e.defaultView||window,a.getSelection){a=a.getSelection();var c=t.textContent.length,d=Math.min(r.start,c);r=r.end===void 0?d:Math.min(r.end,c),!a.extend&&d>r&&(c=r,r=d,d=c),c=Pd(t,d);var g=Pd(t,r);c&&g&&(a.rangeCount!==1||a.anchorNode!==c.node||a.anchorOffset!==c.offset||a.focusNode!==g.node||a.focusOffset!==g.offset)&&(e=e.createRange(),e.setStart(c.node,c.offset),a.removeAllRanges(),d>r?(a.addRange(e),a.extend(g.node,g.offset)):(e.setEnd(g.node,g.offset),a.addRange(e)))}}for(e=[],a=t;a=a.parentNode;)a.nodeType===1&&e.push({element:a,left:a.scrollLeft,top:a.scrollTop});for(typeof t.focus=="function"&&t.focus(),t=0;t<e.length;t++)a=e[t],a.element.scrollLeft=a.left,a.element.scrollTop=a.top}}var ay=un&&"documentMode"in document&&11>=document.documentMode,Ka=null,io=null,$i=null,ro=!1;function Yd(e,t,a){var r=a.window===a?a.document:a.nodeType===9?a:a.ownerDocument;ro||Ka==null||Ka!==rl(r)||(r=Ka,"selectionStart"in r&&ao(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),$i&&Xi($i,r)||($i=r,r=Xl(io,"onSelect"),0<r.length&&(t=new ul("onSelect","select",null,t,a),e.push({event:t,listeners:r}),t.target=Ka)))}function xa(e,t){var a={};return a[e.toLowerCase()]=t.toLowerCase(),a["Webkit"+e]="webkit"+t,a["Moz"+e]="moz"+t,a}var Ja={animationend:xa("Animation","AnimationEnd"),animationiteration:xa("Animation","AnimationIteration"),animationstart:xa("Animation","AnimationStart"),transitionrun:xa("Transition","TransitionRun"),transitionstart:xa("Transition","TransitionStart"),transitioncancel:xa("Transition","TransitionCancel"),transitionend:xa("Transition","TransitionEnd")},lo={},Xd={};un&&(Xd=document.createElement("div").style,"AnimationEvent"in window||(delete Ja.animationend.animation,delete Ja.animationiteration.animation,delete Ja.animationstart.animation),"TransitionEvent"in window||delete Ja.transitionend.transition);function ya(e){if(lo[e])return lo[e];if(!Ja[e])return e;var t=Ja[e],a;for(a in t)if(t.hasOwnProperty(a)&&a in Xd)return lo[e]=t[a];return e}var $d=ya("animationend"),Kd=ya("animationiteration"),Jd=ya("animationstart"),iy=ya("transitionrun"),ry=ya("transitionstart"),ly=ya("transitioncancel"),Wd=ya("transitionend"),Id=new Map,ef="abort auxClick beforeToggle cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll scrollEnd toggle touchMove waiting wheel".split(" ");function Zt(e,t){Id.set(e,t),ma(t,[e])}var Dt=[],Wa=0,so=0;function pl(){for(var e=Wa,t=so=Wa=0;t<e;){var a=Dt[t];Dt[t++]=null;var r=Dt[t];Dt[t++]=null;var c=Dt[t];Dt[t++]=null;var d=Dt[t];if(Dt[t++]=null,r!==null&&c!==null){var g=r.pending;g===null?c.next=c:(c.next=g.next,g.next=c),r.pending=c}d!==0&&tf(a,c,d)}}function hl(e,t,a,r){Dt[Wa++]=e,Dt[Wa++]=t,Dt[Wa++]=a,Dt[Wa++]=r,so|=r,e.lanes|=r,e=e.alternate,e!==null&&(e.lanes|=r)}function oo(e,t,a,r){return hl(e,t,a,r),ml(e)}function Un(e,t){return hl(e,null,null,t),ml(e)}function tf(e,t,a){e.lanes|=a;var r=e.alternate;r!==null&&(r.lanes|=a);for(var c=!1,d=e.return;d!==null;)d.childLanes|=a,r=d.alternate,r!==null&&(r.childLanes|=a),d.tag===22&&(e=d.stateNode,e===null||e._visibility&1||(c=!0)),e=d,d=d.return;c&&t!==null&&e.tag===3&&(d=e.stateNode,c=31-vt(a),d=d.hiddenUpdates,e=d[c],e===null?d[c]=[t]:e.push(t),t.lane=a|536870912)}function ml(e){if(50<vr)throw vr=0,mc=null,Error(o(185));for(var t=e.return;t!==null;)e=t,t=e.return;return e.tag===3?e.stateNode:null}var Ia={},nf=new WeakMap;function zt(e,t){if(typeof e=="object"&&e!==null){var a=nf.get(e);return a!==void 0?a:(t={value:e,source:t,stack:ue(t)},nf.set(e,t),t)}return{value:e,source:t,stack:ue(t)}}var ei=[],ti=0,gl=null,xl=0,Rt=[],Mt=0,ba=null,fn=1,pn="";function va(e,t){ei[ti++]=xl,ei[ti++]=gl,gl=e,xl=t}function af(e,t,a){Rt[Mt++]=fn,Rt[Mt++]=pn,Rt[Mt++]=ba,ba=e;var r=fn;e=pn;var c=32-vt(r)-1;r&=~(1<<c),a+=1;var d=32-vt(t)+c;if(30<d){var g=c-c%5;d=(r&(1<<g)-1).toString(32),r>>=g,c-=g,fn=1<<32-vt(t)+c|a<<c|r,pn=d+e}else fn=1<<d|a<<c|r,pn=e}function co(e){e.return!==null&&(va(e,1),af(e,1,0))}function uo(e){for(;e===gl;)gl=ei[--ti],ei[ti]=null,xl=ei[--ti],ei[ti]=null;for(;e===ba;)ba=Rt[--Mt],Rt[Mt]=null,pn=Rt[--Mt],Rt[Mt]=null,fn=Rt[--Mt],Rt[Mt]=null}var dt=null,nt=null,je=!1,Qt=null,en=!1,fo=Error(o(519));function _a(e){var t=Error(o(418,""));throw Wi(zt(t,e)),fo}function rf(e){var t=e.stateNode,a=e.type,r=e.memoizedProps;switch(t[lt]=e,t[ht]=r,a){case"dialog":_e("cancel",t),_e("close",t);break;case"iframe":case"object":case"embed":_e("load",t);break;case"video":case"audio":for(a=0;a<Sr.length;a++)_e(Sr[a],t);break;case"source":_e("error",t);break;case"img":case"image":case"link":_e("error",t),_e("load",t);break;case"details":_e("toggle",t);break;case"input":_e("invalid",t),bd(t,r.value,r.defaultValue,r.checked,r.defaultChecked,r.type,r.name,!0),il(t);break;case"select":_e("invalid",t);break;case"textarea":_e("invalid",t),_d(t,r.value,r.defaultValue,r.children),il(t)}a=r.children,typeof a!="string"&&typeof a!="number"&&typeof a!="bigint"||t.textContent===""+a||r.suppressHydrationWarning===!0||hh(t.textContent,a)?(r.popover!=null&&(_e("beforetoggle",t),_e("toggle",t)),r.onScroll!=null&&_e("scroll",t),r.onScrollEnd!=null&&_e("scrollend",t),r.onClick!=null&&(t.onclick=$l),t=!0):t=!1,t||_a(e)}function lf(e){for(dt=e.return;dt;)switch(dt.tag){case 3:case 27:en=!0;return;case 5:case 13:en=!1;return;default:dt=dt.return}}function Ki(e){if(e!==dt)return!1;if(!je)return lf(e),je=!0,!1;var t=!1,a;if((a=e.tag!==3&&e.tag!==27)&&((a=e.tag===5)&&(a=e.type,a=!(a!=="form"&&a!=="button")||zc(e.type,e.memoizedProps)),a=!a),a&&(t=!0),t&&nt&&_a(e),lf(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(o(317));e:{for(e=e.nextSibling,t=0;e;){if(e.nodeType===8)if(a=e.data,a==="/$"){if(t===0){nt=Xt(e.nextSibling);break e}t--}else a!=="$"&&a!=="$!"&&a!=="$?"||t++;e=e.nextSibling}nt=null}}else nt=dt?Xt(e.stateNode.nextSibling):null;return!0}function Ji(){nt=dt=null,je=!1}function Wi(e){Qt===null?Qt=[e]:Qt.push(e)}var Ii=Error(o(460)),sf=Error(o(474)),po={then:function(){}};function of(e){return e=e.status,e==="fulfilled"||e==="rejected"}function yl(){}function cf(e,t,a){switch(a=e[a],a===void 0?e.push(t):a!==t&&(t.then(yl,yl),t=a),t.status){case"fulfilled":return t.value;case"rejected":throw e=t.reason,e===Ii?Error(o(483)):e;default:if(typeof t.status=="string")t.then(yl,yl);else{if(e=ze,e!==null&&100<e.shellSuspendCounter)throw Error(o(482));e=t,e.status="pending",e.then(function(r){if(t.status==="pending"){var c=t;c.status="fulfilled",c.value=r}},function(r){if(t.status==="pending"){var c=t;c.status="rejected",c.reason=r}})}switch(t.status){case"fulfilled":return t.value;case"rejected":throw e=t.reason,e===Ii?Error(o(483)):e}throw er=t,Ii}}var er=null;function uf(){if(er===null)throw Error(o(459));var e=er;return er=null,e}var ni=null,tr=0;function bl(e){var t=tr;return tr+=1,ni===null&&(ni=[]),cf(ni,e,t)}function nr(e,t){t=t.props.ref,e.ref=t!==void 0?t:null}function vl(e,t){throw t.$$typeof===f?Error(o(525)):(e=Object.prototype.toString.call(t),Error(o(31,e==="[object Object]"?"object with keys {"+Object.keys(t).join(", ")+"}":e)))}function df(e){var t=e._init;return t(e._payload)}function ff(e){function t(A,N){if(e){var C=A.deletions;C===null?(A.deletions=[N],A.flags|=16):C.push(N)}}function a(A,N){if(!e)return null;for(;N!==null;)t(A,N),N=N.sibling;return null}function r(A){for(var N=new Map;A!==null;)A.key!==null?N.set(A.key,A):N.set(A.index,A),A=A.sibling;return N}function c(A,N){return A=Kn(A,N),A.index=0,A.sibling=null,A}function d(A,N,C){return A.index=C,e?(C=A.alternate,C!==null?(C=C.index,C<N?(A.flags|=33554434,N):C):(A.flags|=33554434,N)):(A.flags|=1048576,N)}function g(A){return e&&A.alternate===null&&(A.flags|=33554434),A}function b(A,N,C,U){return N===null||N.tag!==6?(N=sc(C,A.mode,U),N.return=A,N):(N=c(N,C),N.return=A,N)}function v(A,N,C,U){var I=C.type;return I===m?L(A,N,C.props.children,U,C.key):N!==null&&(N.elementType===I||typeof I=="object"&&I!==null&&I.$$typeof===R&&df(I)===N.type)?(N=c(N,C.props),nr(N,C),N.return=A,N):(N=Ul(C.type,C.key,C.props,null,A.mode,U),nr(N,C),N.return=A,N)}function T(A,N,C,U){return N===null||N.tag!==4||N.stateNode.containerInfo!==C.containerInfo||N.stateNode.implementation!==C.implementation?(N=oc(C,A.mode,U),N.return=A,N):(N=c(N,C.children||[]),N.return=A,N)}function L(A,N,C,U,I){return N===null||N.tag!==7?(N=Da(C,A.mode,U,I),N.return=A,N):(N=c(N,C),N.return=A,N)}function q(A,N,C){if(typeof N=="string"&&N!==""||typeof N=="number"||typeof N=="bigint")return N=sc(""+N,A.mode,C),N.return=A,N;if(typeof N=="object"&&N!==null){switch(N.$$typeof){case p:return C=Ul(N.type,N.key,N.props,null,A.mode,C),nr(C,N),C.return=A,C;case h:return N=oc(N,A.mode,C),N.return=A,N;case R:var U=N._init;return N=U(N._payload),q(A,N,C)}if(J(N)||le(N))return N=Da(N,A.mode,C,null),N.return=A,N;if(typeof N.then=="function")return q(A,bl(N),C);if(N.$$typeof===_)return q(A,Ol(A,N),C);vl(A,N)}return null}function z(A,N,C,U){var I=N!==null?N.key:null;if(typeof C=="string"&&C!==""||typeof C=="number"||typeof C=="bigint")return I!==null?null:b(A,N,""+C,U);if(typeof C=="object"&&C!==null){switch(C.$$typeof){case p:return C.key===I?v(A,N,C,U):null;case h:return C.key===I?T(A,N,C,U):null;case R:return I=C._init,C=I(C._payload),z(A,N,C,U)}if(J(C)||le(C))return I!==null?null:L(A,N,C,U,null);if(typeof C.then=="function")return z(A,N,bl(C),U);if(C.$$typeof===_)return z(A,N,Ol(A,C),U);vl(A,C)}return null}function O(A,N,C,U,I){if(typeof U=="string"&&U!==""||typeof U=="number"||typeof U=="bigint")return A=A.get(C)||null,b(N,A,""+U,I);if(typeof U=="object"&&U!==null){switch(U.$$typeof){case p:return A=A.get(U.key===null?C:U.key)||null,v(N,A,U,I);case h:return A=A.get(U.key===null?C:U.key)||null,T(N,A,U,I);case R:var ye=U._init;return U=ye(U._payload),O(A,N,C,U,I)}if(J(U)||le(U))return A=A.get(C)||null,L(N,A,U,I,null);if(typeof U.then=="function")return O(A,N,C,bl(U),I);if(U.$$typeof===_)return O(A,N,C,Ol(N,U),I);vl(N,U)}return null}function ne(A,N,C,U){for(var I=null,ye=null,ae=N,oe=N=0,et=null;ae!==null&&oe<C.length;oe++){ae.index>oe?(et=ae,ae=null):et=ae.sibling;var Ee=z(A,ae,C[oe],U);if(Ee===null){ae===null&&(ae=et);break}e&&ae&&Ee.alternate===null&&t(A,ae),N=d(Ee,N,oe),ye===null?I=Ee:ye.sibling=Ee,ye=Ee,ae=et}if(oe===C.length)return a(A,ae),je&&va(A,oe),I;if(ae===null){for(;oe<C.length;oe++)ae=q(A,C[oe],U),ae!==null&&(N=d(ae,N,oe),ye===null?I=ae:ye.sibling=ae,ye=ae);return je&&va(A,oe),I}for(ae=r(ae);oe<C.length;oe++)et=O(ae,A,oe,C[oe],U),et!==null&&(e&&et.alternate!==null&&ae.delete(et.key===null?oe:et.key),N=d(et,N,oe),ye===null?I=et:ye.sibling=et,ye=et);return e&&ae.forEach(function(aa){return t(A,aa)}),je&&va(A,oe),I}function pe(A,N,C,U){if(C==null)throw Error(o(151));for(var I=null,ye=null,ae=N,oe=N=0,et=null,Ee=C.next();ae!==null&&!Ee.done;oe++,Ee=C.next()){ae.index>oe?(et=ae,ae=null):et=ae.sibling;var aa=z(A,ae,Ee.value,U);if(aa===null){ae===null&&(ae=et);break}e&&ae&&aa.alternate===null&&t(A,ae),N=d(aa,N,oe),ye===null?I=aa:ye.sibling=aa,ye=aa,ae=et}if(Ee.done)return a(A,ae),je&&va(A,oe),I;if(ae===null){for(;!Ee.done;oe++,Ee=C.next())Ee=q(A,Ee.value,U),Ee!==null&&(N=d(Ee,N,oe),ye===null?I=Ee:ye.sibling=Ee,ye=Ee);return je&&va(A,oe),I}for(ae=r(ae);!Ee.done;oe++,Ee=C.next())Ee=O(ae,A,oe,Ee.value,U),Ee!==null&&(e&&Ee.alternate!==null&&ae.delete(Ee.key===null?oe:Ee.key),N=d(Ee,N,oe),ye===null?I=Ee:ye.sibling=Ee,ye=Ee);return e&&ae.forEach(function(vb){return t(A,vb)}),je&&va(A,oe),I}function Ge(A,N,C,U){if(typeof C=="object"&&C!==null&&C.type===m&&C.key===null&&(C=C.props.children),typeof C=="object"&&C!==null){switch(C.$$typeof){case p:e:{for(var I=C.key;N!==null;){if(N.key===I){if(I=C.type,I===m){if(N.tag===7){a(A,N.sibling),U=c(N,C.props.children),U.return=A,A=U;break e}}else if(N.elementType===I||typeof I=="object"&&I!==null&&I.$$typeof===R&&df(I)===N.type){a(A,N.sibling),U=c(N,C.props),nr(U,C),U.return=A,A=U;break e}a(A,N);break}else t(A,N);N=N.sibling}C.type===m?(U=Da(C.props.children,A.mode,U,C.key),U.return=A,A=U):(U=Ul(C.type,C.key,C.props,null,A.mode,U),nr(U,C),U.return=A,A=U)}return g(A);case h:e:{for(I=C.key;N!==null;){if(N.key===I)if(N.tag===4&&N.stateNode.containerInfo===C.containerInfo&&N.stateNode.implementation===C.implementation){a(A,N.sibling),U=c(N,C.children||[]),U.return=A,A=U;break e}else{a(A,N);break}else t(A,N);N=N.sibling}U=oc(C,A.mode,U),U.return=A,A=U}return g(A);case R:return I=C._init,C=I(C._payload),Ge(A,N,C,U)}if(J(C))return ne(A,N,C,U);if(le(C)){if(I=le(C),typeof I!="function")throw Error(o(150));return C=I.call(C),pe(A,N,C,U)}if(typeof C.then=="function")return Ge(A,N,bl(C),U);if(C.$$typeof===_)return Ge(A,N,Ol(A,C),U);vl(A,C)}return typeof C=="string"&&C!==""||typeof C=="number"||typeof C=="bigint"?(C=""+C,N!==null&&N.tag===6?(a(A,N.sibling),U=c(N,C),U.return=A,A=U):(a(A,N),U=sc(C,A.mode,U),U.return=A,A=U),g(A)):a(A,N)}return function(A,N,C,U){try{tr=0;var I=Ge(A,N,C,U);return ni=null,I}catch(ae){if(ae===Ii)throw ae;var ye=Ut(29,ae,null,A.mode);return ye.lanes=U,ye.return=A,ye}}}var Sa=ff(!0),pf=ff(!1),ai=Te(null),_l=Te(0);function hf(e,t){e=jn,Me(_l,e),Me(ai,t),jn=e|t.baseLanes}function ho(){Me(_l,jn),Me(ai,ai.current)}function mo(){jn=_l.current,Ve(ai),Ve(_l)}var Ot=Te(null),tn=null;function Hn(e){var t=e.alternate;Me(Xe,Xe.current&1),Me(Ot,e),tn===null&&(t===null||ai.current!==null||t.memoizedState!==null)&&(tn=e)}function mf(e){if(e.tag===22){if(Me(Xe,Xe.current),Me(Ot,e),tn===null){var t=e.alternate;t!==null&&t.memoizedState!==null&&(tn=e)}}else qn()}function qn(){Me(Xe,Xe.current),Me(Ot,Ot.current)}function hn(e){Ve(Ot),tn===e&&(tn=null),Ve(Xe)}var Xe=Te(0);function Sl(e){for(var t=e;t!==null;){if(t.tag===13){var a=t.memoizedState;if(a!==null&&(a=a.dehydrated,a===null||a.data==="$?"||a.data==="$!"))return t}else if(t.tag===19&&t.memoizedProps.revealOrder!==void 0){if((t.flags&128)!==0)return t}else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return null;t=t.return}t.sibling.return=t.return,t=t.sibling}return null}var sy=typeof AbortController<"u"?AbortController:function(){var e=[],t=this.signal={aborted:!1,addEventListener:function(a,r){e.push(r)}};this.abort=function(){t.aborted=!0,e.forEach(function(a){return a()})}},oy=n.unstable_scheduleCallback,cy=n.unstable_NormalPriority,$e={$$typeof:_,Consumer:null,Provider:null,_currentValue:null,_currentValue2:null,_threadCount:0};function go(){return{controller:new sy,data:new Map,refCount:0}}function ar(e){e.refCount--,e.refCount===0&&oy(cy,function(){e.controller.abort()})}var ir=null,xo=0,ii=0,ri=null;function uy(e,t){if(ir===null){var a=ir=[];xo=0,ii=wc(),ri={status:"pending",value:void 0,then:function(r){a.push(r)}}}return xo++,t.then(gf,gf),t}function gf(){if(--xo===0&&ir!==null){ri!==null&&(ri.status="fulfilled");var e=ir;ir=null,ii=0,ri=null;for(var t=0;t<e.length;t++)(0,e[t])()}}function dy(e,t){var a=[],r={status:"pending",value:null,reason:null,then:function(c){a.push(c)}};return e.then(function(){r.status="fulfilled",r.value=t;for(var c=0;c<a.length;c++)(0,a[c])(t)},function(c){for(r.status="rejected",r.reason=c,c=0;c<a.length;c++)(0,a[c])(void 0)}),r}var xf=G.S;G.S=function(e,t){typeof t=="object"&&t!==null&&typeof t.then=="function"&&uy(e,t),xf!==null&&xf(e,t)};var wa=Te(null);function yo(){var e=wa.current;return e!==null?e:ze.pooledCache}function wl(e,t){t===null?Me(wa,wa.current):Me(wa,t.pool)}function yf(){var e=yo();return e===null?null:{parent:$e._currentValue,pool:e}}var Gn=0,xe=null,Ae=null,Pe=null,jl=!1,li=!1,ja=!1,El=0,rr=0,si=null,fy=0;function Fe(){throw Error(o(321))}function bo(e,t){if(t===null)return!1;for(var a=0;a<t.length&&a<e.length;a++)if(!_t(e[a],t[a]))return!1;return!0}function vo(e,t,a,r,c,d){return Gn=d,xe=t,t.memoizedState=null,t.updateQueue=null,t.lanes=0,G.H=e===null||e.memoizedState===null?Ea:Fn,ja=!1,d=a(r,c),ja=!1,li&&(d=vf(t,a,r,c)),bf(e),d}function bf(e){G.H=nn;var t=Ae!==null&&Ae.next!==null;if(Gn=0,Pe=Ae=xe=null,jl=!1,rr=0,si=null,t)throw Error(o(300));e===null||We||(e=e.dependencies,e!==null&&Ml(e)&&(We=!0))}function vf(e,t,a,r){xe=e;var c=0;do{if(li&&(si=null),rr=0,li=!1,25<=c)throw Error(o(301));if(c+=1,Pe=Ae=null,e.updateQueue!=null){var d=e.updateQueue;d.lastEffect=null,d.events=null,d.stores=null,d.memoCache!=null&&(d.memoCache.index=0)}G.H=Na,d=t(a,r)}while(li);return d}function py(){var e=G.H,t=e.useState()[0];return t=typeof t.then=="function"?lr(t):t,e=e.useState()[0],(Ae!==null?Ae.memoizedState:null)!==e&&(xe.flags|=1024),t}function _o(){var e=El!==0;return El=0,e}function So(e,t,a){t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~a}function wo(e){if(jl){for(e=e.memoizedState;e!==null;){var t=e.queue;t!==null&&(t.pending=null),e=e.next}jl=!1}Gn=0,Pe=Ae=xe=null,li=!1,rr=El=0,si=null}function gt(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return Pe===null?xe.memoizedState=Pe=e:Pe=Pe.next=e,Pe}function Ze(){if(Ae===null){var e=xe.alternate;e=e!==null?e.memoizedState:null}else e=Ae.next;var t=Pe===null?xe.memoizedState:Pe.next;if(t!==null)Pe=t,Ae=e;else{if(e===null)throw xe.alternate===null?Error(o(467)):Error(o(310));Ae=e,e={memoizedState:Ae.memoizedState,baseState:Ae.baseState,baseQueue:Ae.baseQueue,queue:Ae.queue,next:null},Pe===null?xe.memoizedState=Pe=e:Pe=Pe.next=e}return Pe}var Nl;Nl=function(){return{lastEffect:null,events:null,stores:null,memoCache:null}};function lr(e){var t=rr;return rr+=1,si===null&&(si=[]),e=cf(si,e,t),t=xe,(Pe===null?t.memoizedState:Pe.next)===null&&(t=t.alternate,G.H=t===null||t.memoizedState===null?Ea:Fn),e}function kl(e){if(e!==null&&typeof e=="object"){if(typeof e.then=="function")return lr(e);if(e.$$typeof===_)return st(e)}throw Error(o(438,String(e)))}function jo(e){var t=null,a=xe.updateQueue;if(a!==null&&(t=a.memoCache),t==null){var r=xe.alternate;r!==null&&(r=r.updateQueue,r!==null&&(r=r.memoCache,r!=null&&(t={data:r.data.map(function(c){return c.slice()}),index:0})))}if(t==null&&(t={data:[],index:0}),a===null&&(a=Nl(),xe.updateQueue=a),a.memoCache=t,a=t.data[t.index],a===void 0)for(a=t.data[t.index]=Array(e),r=0;r<e;r++)a[r]=B;return t.index++,a}function mn(e,t){return typeof t=="function"?t(e):t}function Tl(e){var t=Ze();return Eo(t,Ae,e)}function Eo(e,t,a){var r=e.queue;if(r===null)throw Error(o(311));r.lastRenderedReducer=a;var c=e.baseQueue,d=r.pending;if(d!==null){if(c!==null){var g=c.next;c.next=d.next,d.next=g}t.baseQueue=c=d,r.pending=null}if(d=e.baseState,c===null)e.memoizedState=d;else{t=c.next;var b=g=null,v=null,T=t,L=!1;do{var q=T.lane&-536870913;if(q!==T.lane?(we&q)===q:(Gn&q)===q){var z=T.revertLane;if(z===0)v!==null&&(v=v.next={lane:0,revertLane:0,action:T.action,hasEagerState:T.hasEagerState,eagerState:T.eagerState,next:null}),q===ii&&(L=!0);else if((Gn&z)===z){T=T.next,z===ii&&(L=!0);continue}else q={lane:0,revertLane:T.revertLane,action:T.action,hasEagerState:T.hasEagerState,eagerState:T.eagerState,next:null},v===null?(b=v=q,g=d):v=v.next=q,xe.lanes|=z,Jn|=z;q=T.action,ja&&a(d,q),d=T.hasEagerState?T.eagerState:a(d,q)}else z={lane:q,revertLane:T.revertLane,action:T.action,hasEagerState:T.hasEagerState,eagerState:T.eagerState,next:null},v===null?(b=v=z,g=d):v=v.next=z,xe.lanes|=q,Jn|=q;T=T.next}while(T!==null&&T!==t);if(v===null?g=d:v.next=b,!_t(d,e.memoizedState)&&(We=!0,L&&(a=ri,a!==null)))throw a;e.memoizedState=d,e.baseState=g,e.baseQueue=v,r.lastRenderedState=d}return c===null&&(r.lanes=0),[e.memoizedState,r.dispatch]}function No(e){var t=Ze(),a=t.queue;if(a===null)throw Error(o(311));a.lastRenderedReducer=e;var r=a.dispatch,c=a.pending,d=t.memoizedState;if(c!==null){a.pending=null;var g=c=c.next;do d=e(d,g.action),g=g.next;while(g!==c);_t(d,t.memoizedState)||(We=!0),t.memoizedState=d,t.baseQueue===null&&(t.baseState=d),a.lastRenderedState=d}return[d,r]}function _f(e,t,a){var r=xe,c=Ze(),d=je;if(d){if(a===void 0)throw Error(o(407));a=a()}else a=t();var g=!_t((Ae||c).memoizedState,a);if(g&&(c.memoizedState=a,We=!0),c=c.queue,Ao(jf.bind(null,r,c,e),[e]),c.getSnapshot!==t||g||Pe!==null&&Pe.memoizedState.tag&1){if(r.flags|=2048,oi(9,wf.bind(null,r,c,a,t),{destroy:void 0},null),ze===null)throw Error(o(349));d||(Gn&60)!==0||Sf(r,t,a)}return a}function Sf(e,t,a){e.flags|=16384,e={getSnapshot:t,value:a},t=xe.updateQueue,t===null?(t=Nl(),xe.updateQueue=t,t.stores=[e]):(a=t.stores,a===null?t.stores=[e]:a.push(e))}function wf(e,t,a,r){t.value=a,t.getSnapshot=r,Ef(t)&&Nf(e)}function jf(e,t,a){return a(function(){Ef(t)&&Nf(e)})}function Ef(e){var t=e.getSnapshot;e=e.value;try{var a=t();return!_t(e,a)}catch{return!0}}function Nf(e){var t=Un(e,2);t!==null&&ft(t,e,2)}function ko(e){var t=gt();if(typeof e=="function"){var a=e;if(e=a(),ja){On(!0);try{a()}finally{On(!1)}}}return t.memoizedState=t.baseState=e,t.queue={pending:null,lanes:0,dispatch:null,lastRenderedReducer:mn,lastRenderedState:e},t}function kf(e,t,a,r){return e.baseState=a,Eo(e,Ae,typeof r=="function"?r:mn)}function hy(e,t,a,r,c){if(Dl(e))throw Error(o(485));if(e=t.action,e!==null){var d={payload:c,action:e,next:null,isTransition:!0,status:"pending",value:null,reason:null,listeners:[],then:function(g){d.listeners.push(g)}};G.T!==null?a(!0):d.isTransition=!1,r(d),a=t.pending,a===null?(d.next=t.pending=d,Tf(t,d)):(d.next=a.next,t.pending=a.next=d)}}function Tf(e,t){var a=t.action,r=t.payload,c=e.state;if(t.isTransition){var d=G.T,g={};G.T=g;try{var b=a(c,r),v=G.S;v!==null&&v(g,b),Af(e,t,b)}catch(T){To(e,t,T)}finally{G.T=d}}else try{d=a(c,r),Af(e,t,d)}catch(T){To(e,t,T)}}function Af(e,t,a){a!==null&&typeof a=="object"&&typeof a.then=="function"?a.then(function(r){Cf(e,t,r)},function(r){return To(e,t,r)}):Cf(e,t,a)}function Cf(e,t,a){t.status="fulfilled",t.value=a,Df(t),e.state=a,t=e.pending,t!==null&&(a=t.next,a===t?e.pending=null:(a=a.next,t.next=a,Tf(e,a)))}function To(e,t,a){var r=e.pending;if(e.pending=null,r!==null){r=r.next;do t.status="rejected",t.reason=a,Df(t),t=t.next;while(t!==r)}e.action=null}function Df(e){e=e.listeners;for(var t=0;t<e.length;t++)(0,e[t])()}function zf(e,t){return t}function Rf(e,t){if(je){var a=ze.formState;if(a!==null){e:{var r=xe;if(je){if(nt){t:{for(var c=nt,d=en;c.nodeType!==8;){if(!d){c=null;break t}if(c=Xt(c.nextSibling),c===null){c=null;break t}}d=c.data,c=d==="F!"||d==="F"?c:null}if(c){nt=Xt(c.nextSibling),r=c.data==="F!";break e}}_a(r)}r=!1}r&&(t=a[0])}}return a=gt(),a.memoizedState=a.baseState=t,r={pending:null,lanes:0,dispatch:null,lastRenderedReducer:zf,lastRenderedState:t},a.queue=r,a=Jf.bind(null,xe,r),r.dispatch=a,r=ko(!1),d=Mo.bind(null,xe,!1,r.queue),r=gt(),c={state:t,dispatch:null,action:e,pending:null},r.queue=c,a=hy.bind(null,xe,c,d,a),c.dispatch=a,r.memoizedState=e,[t,a,!1]}function Mf(e){var t=Ze();return Of(t,Ae,e)}function Of(e,t,a){t=Eo(e,t,zf)[0],e=Tl(mn)[0],t=typeof t=="object"&&t!==null&&typeof t.then=="function"?lr(t):t;var r=Ze(),c=r.queue,d=c.dispatch;return a!==r.memoizedState&&(xe.flags|=2048,oi(9,my.bind(null,c,a),{destroy:void 0},null)),[t,d,e]}function my(e,t){e.action=t}function Lf(e){var t=Ze(),a=Ae;if(a!==null)return Of(t,a,e);Ze(),t=t.memoizedState,a=Ze();var r=a.queue.dispatch;return a.memoizedState=e,[t,r,!1]}function oi(e,t,a,r){return e={tag:e,create:t,inst:a,deps:r,next:null},t=xe.updateQueue,t===null&&(t=Nl(),xe.updateQueue=t),a=t.lastEffect,a===null?t.lastEffect=e.next=e:(r=a.next,a.next=e,e.next=r,t.lastEffect=e),e}function Bf(){return Ze().memoizedState}function Al(e,t,a,r){var c=gt();xe.flags|=e,c.memoizedState=oi(1|t,a,{destroy:void 0},r===void 0?null:r)}function Cl(e,t,a,r){var c=Ze();r=r===void 0?null:r;var d=c.memoizedState.inst;Ae!==null&&r!==null&&bo(r,Ae.memoizedState.deps)?c.memoizedState=oi(t,a,d,r):(xe.flags|=e,c.memoizedState=oi(1|t,a,d,r))}function Uf(e,t){Al(8390656,8,e,t)}function Ao(e,t){Cl(2048,8,e,t)}function Hf(e,t){return Cl(4,2,e,t)}function qf(e,t){return Cl(4,4,e,t)}function Gf(e,t){if(typeof t=="function"){e=e();var a=t(e);return function(){typeof a=="function"?a():t(null)}}if(t!=null)return e=e(),t.current=e,function(){t.current=null}}function Ff(e,t,a){a=a!=null?a.concat([e]):null,Cl(4,4,Gf.bind(null,t,e),a)}function Co(){}function Vf(e,t){var a=Ze();t=t===void 0?null:t;var r=a.memoizedState;return t!==null&&bo(t,r[1])?r[0]:(a.memoizedState=[e,t],e)}function Pf(e,t){var a=Ze();t=t===void 0?null:t;var r=a.memoizedState;if(t!==null&&bo(t,r[1]))return r[0];if(r=e(),ja){On(!0);try{e()}finally{On(!1)}}return a.memoizedState=[r,t],r}function Do(e,t,a){return a===void 0||(Gn&1073741824)!==0?e.memoizedState=t:(e.memoizedState=a,e=Qp(),xe.lanes|=e,Jn|=e,a)}function Zf(e,t,a,r){return _t(a,t)?a:ai.current!==null?(e=Do(e,a,r),_t(e,t)||(We=!0),e):(Gn&42)===0?(We=!0,e.memoizedState=a):(e=Qp(),xe.lanes|=e,Jn|=e,t)}function Qf(e,t,a,r,c){var d=Y.p;Y.p=d!==0&&8>d?d:8;var g=G.T,b={};G.T=b,Mo(e,!1,t,a);try{var v=c(),T=G.S;if(T!==null&&T(b,v),v!==null&&typeof v=="object"&&typeof v.then=="function"){var L=dy(v,r);sr(e,t,L,Et(e))}else sr(e,t,r,Et(e))}catch(q){sr(e,t,{then:function(){},status:"rejected",reason:q},Et())}finally{Y.p=d,G.T=g}}function gy(){}function zo(e,t,a,r){if(e.tag!==5)throw Error(o(476));var c=Yf(e).queue;Qf(e,c,t,be,a===null?gy:function(){return Xf(e),a(r)})}function Yf(e){var t=e.memoizedState;if(t!==null)return t;t={memoizedState:be,baseState:be,baseQueue:null,queue:{pending:null,lanes:0,dispatch:null,lastRenderedReducer:mn,lastRenderedState:be},next:null};var a={};return t.next={memoizedState:a,baseState:a,baseQueue:null,queue:{pending:null,lanes:0,dispatch:null,lastRenderedReducer:mn,lastRenderedState:a},next:null},e.memoizedState=t,e=e.alternate,e!==null&&(e.memoizedState=t),t}function Xf(e){var t=Yf(e).next.queue;sr(e,t,{},Et())}function Ro(){return st(kr)}function $f(){return Ze().memoizedState}function Kf(){return Ze().memoizedState}function xy(e){for(var t=e.return;t!==null;){switch(t.tag){case 24:case 3:var a=Et();e=Zn(a);var r=Qn(t,e,a);r!==null&&(ft(r,t,a),ur(r,t,a)),t={cache:go()},e.payload=t;return}t=t.return}}function yy(e,t,a){var r=Et();a={lane:r,revertLane:0,action:a,hasEagerState:!1,eagerState:null,next:null},Dl(e)?Wf(t,a):(a=oo(e,t,a,r),a!==null&&(ft(a,e,r),If(a,t,r)))}function Jf(e,t,a){var r=Et();sr(e,t,a,r)}function sr(e,t,a,r){var c={lane:r,revertLane:0,action:a,hasEagerState:!1,eagerState:null,next:null};if(Dl(e))Wf(t,c);else{var d=e.alternate;if(e.lanes===0&&(d===null||d.lanes===0)&&(d=t.lastRenderedReducer,d!==null))try{var g=t.lastRenderedState,b=d(g,a);if(c.hasEagerState=!0,c.eagerState=b,_t(b,g))return hl(e,t,c,0),ze===null&&pl(),!1}catch{}if(a=oo(e,t,c,r),a!==null)return ft(a,e,r),If(a,t,r),!0}return!1}function Mo(e,t,a,r){if(r={lane:2,revertLane:wc(),action:r,hasEagerState:!1,eagerState:null,next:null},Dl(e)){if(t)throw Error(o(479))}else t=oo(e,a,r,2),t!==null&&ft(t,e,2)}function Dl(e){var t=e.alternate;return e===xe||t!==null&&t===xe}function Wf(e,t){li=jl=!0;var a=e.pending;a===null?t.next=t:(t.next=a.next,a.next=t),e.pending=t}function If(e,t,a){if((a&4194176)!==0){var r=t.lanes;r&=e.pendingLanes,a|=r,t.lanes=a,cd(e,a)}}var nn={readContext:st,use:kl,useCallback:Fe,useContext:Fe,useEffect:Fe,useImperativeHandle:Fe,useLayoutEffect:Fe,useInsertionEffect:Fe,useMemo:Fe,useReducer:Fe,useRef:Fe,useState:Fe,useDebugValue:Fe,useDeferredValue:Fe,useTransition:Fe,useSyncExternalStore:Fe,useId:Fe};nn.useCacheRefresh=Fe,nn.useMemoCache=Fe,nn.useHostTransitionStatus=Fe,nn.useFormState=Fe,nn.useActionState=Fe,nn.useOptimistic=Fe;var Ea={readContext:st,use:kl,useCallback:function(e,t){return gt().memoizedState=[e,t===void 0?null:t],e},useContext:st,useEffect:Uf,useImperativeHandle:function(e,t,a){a=a!=null?a.concat([e]):null,Al(4194308,4,Gf.bind(null,t,e),a)},useLayoutEffect:function(e,t){return Al(4194308,4,e,t)},useInsertionEffect:function(e,t){Al(4,2,e,t)},useMemo:function(e,t){var a=gt();t=t===void 0?null:t;var r=e();if(ja){On(!0);try{e()}finally{On(!1)}}return a.memoizedState=[r,t],r},useReducer:function(e,t,a){var r=gt();if(a!==void 0){var c=a(t);if(ja){On(!0);try{a(t)}finally{On(!1)}}}else c=t;return r.memoizedState=r.baseState=c,e={pending:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:c},r.queue=e,e=e.dispatch=yy.bind(null,xe,e),[r.memoizedState,e]},useRef:function(e){var t=gt();return e={current:e},t.memoizedState=e},useState:function(e){e=ko(e);var t=e.queue,a=Jf.bind(null,xe,t);return t.dispatch=a,[e.memoizedState,a]},useDebugValue:Co,useDeferredValue:function(e,t){var a=gt();return Do(a,e,t)},useTransition:function(){var e=ko(!1);return e=Qf.bind(null,xe,e.queue,!0,!1),gt().memoizedState=e,[!1,e]},useSyncExternalStore:function(e,t,a){var r=xe,c=gt();if(je){if(a===void 0)throw Error(o(407));a=a()}else{if(a=t(),ze===null)throw Error(o(349));(we&60)!==0||Sf(r,t,a)}c.memoizedState=a;var d={value:a,getSnapshot:t};return c.queue=d,Uf(jf.bind(null,r,d,e),[e]),r.flags|=2048,oi(9,wf.bind(null,r,d,a,t),{destroy:void 0},null),a},useId:function(){var e=gt(),t=ze.identifierPrefix;if(je){var a=pn,r=fn;a=(r&~(1<<32-vt(r)-1)).toString(32)+a,t=":"+t+"R"+a,a=El++,0<a&&(t+="H"+a.toString(32)),t+=":"}else a=fy++,t=":"+t+"r"+a.toString(32)+":";return e.memoizedState=t},useCacheRefresh:function(){return gt().memoizedState=xy.bind(null,xe)}};Ea.useMemoCache=jo,Ea.useHostTransitionStatus=Ro,Ea.useFormState=Rf,Ea.useActionState=Rf,Ea.useOptimistic=function(e){var t=gt();t.memoizedState=t.baseState=e;var a={pending:null,lanes:0,dispatch:null,lastRenderedReducer:null,lastRenderedState:null};return t.queue=a,t=Mo.bind(null,xe,!0,a),a.dispatch=t,[e,t]};var Fn={readContext:st,use:kl,useCallback:Vf,useContext:st,useEffect:Ao,useImperativeHandle:Ff,useInsertionEffect:Hf,useLayoutEffect:qf,useMemo:Pf,useReducer:Tl,useRef:Bf,useState:function(){return Tl(mn)},useDebugValue:Co,useDeferredValue:function(e,t){var a=Ze();return Zf(a,Ae.memoizedState,e,t)},useTransition:function(){var e=Tl(mn)[0],t=Ze().memoizedState;return[typeof e=="boolean"?e:lr(e),t]},useSyncExternalStore:_f,useId:$f};Fn.useCacheRefresh=Kf,Fn.useMemoCache=jo,Fn.useHostTransitionStatus=Ro,Fn.useFormState=Mf,Fn.useActionState=Mf,Fn.useOptimistic=function(e,t){var a=Ze();return kf(a,Ae,e,t)};var Na={readContext:st,use:kl,useCallback:Vf,useContext:st,useEffect:Ao,useImperativeHandle:Ff,useInsertionEffect:Hf,useLayoutEffect:qf,useMemo:Pf,useReducer:No,useRef:Bf,useState:function(){return No(mn)},useDebugValue:Co,useDeferredValue:function(e,t){var a=Ze();return Ae===null?Do(a,e,t):Zf(a,Ae.memoizedState,e,t)},useTransition:function(){var e=No(mn)[0],t=Ze().memoizedState;return[typeof e=="boolean"?e:lr(e),t]},useSyncExternalStore:_f,useId:$f};Na.useCacheRefresh=Kf,Na.useMemoCache=jo,Na.useHostTransitionStatus=Ro,Na.useFormState=Lf,Na.useActionState=Lf,Na.useOptimistic=function(e,t){var a=Ze();return Ae!==null?kf(a,Ae,e,t):(a.baseState=e,[e,a.queue.dispatch])};function Oo(e,t,a,r){t=e.memoizedState,a=a(r,t),a=a==null?t:re({},t,a),e.memoizedState=a,e.lanes===0&&(e.updateQueue.baseState=a)}var Lo={isMounted:function(e){return(e=e._reactInternals)?se(e)===e:!1},enqueueSetState:function(e,t,a){e=e._reactInternals;var r=Et(),c=Zn(r);c.payload=t,a!=null&&(c.callback=a),t=Qn(e,c,r),t!==null&&(ft(t,e,r),ur(t,e,r))},enqueueReplaceState:function(e,t,a){e=e._reactInternals;var r=Et(),c=Zn(r);c.tag=1,c.payload=t,a!=null&&(c.callback=a),t=Qn(e,c,r),t!==null&&(ft(t,e,r),ur(t,e,r))},enqueueForceUpdate:function(e,t){e=e._reactInternals;var a=Et(),r=Zn(a);r.tag=2,t!=null&&(r.callback=t),t=Qn(e,r,a),t!==null&&(ft(t,e,a),ur(t,e,a))}};function ep(e,t,a,r,c,d,g){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,d,g):t.prototype&&t.prototype.isPureReactComponent?!Xi(a,r)||!Xi(c,d):!0}function tp(e,t,a,r){e=t.state,typeof t.componentWillReceiveProps=="function"&&t.componentWillReceiveProps(a,r),typeof t.UNSAFE_componentWillReceiveProps=="function"&&t.UNSAFE_componentWillReceiveProps(a,r),t.state!==e&&Lo.enqueueReplaceState(t,t.state,null)}function ka(e,t){var a=t;if("ref"in t){a={};for(var r in t)r!=="ref"&&(a[r]=t[r])}if(e=e.defaultProps){a===t&&(a=re({},a));for(var c in e)a[c]===void 0&&(a[c]=e[c])}return a}var zl=typeof reportError=="function"?reportError:function(e){if(typeof window=="object"&&typeof window.ErrorEvent=="function"){var t=new window.ErrorEvent("error",{bubbles:!0,cancelable:!0,message:typeof e=="object"&&e!==null&&typeof e.message=="string"?String(e.message):String(e),error:e});if(!window.dispatchEvent(t))return}else if(typeof process=="object"&&typeof process.emit=="function"){process.emit("uncaughtException",e);return}console.error(e)};function np(e){zl(e)}function ap(e){console.error(e)}function ip(e){zl(e)}function Rl(e,t){try{var a=e.onUncaughtError;a(t.value,{componentStack:t.stack})}catch(r){setTimeout(function(){throw r})}}function rp(e,t,a){try{var r=e.onCaughtError;r(a.value,{componentStack:a.stack,errorBoundary:t.tag===1?t.stateNode:null})}catch(c){setTimeout(function(){throw c})}}function Bo(e,t,a){return a=Zn(a),a.tag=3,a.payload={element:null},a.callback=function(){Rl(e,t)},a}function lp(e){return e=Zn(e),e.tag=3,e}function sp(e,t,a,r){var c=a.type.getDerivedStateFromError;if(typeof c=="function"){var d=r.value;e.payload=function(){return c(d)},e.callback=function(){rp(t,a,r)}}var g=a.stateNode;g!==null&&typeof g.componentDidCatch=="function"&&(e.callback=function(){rp(t,a,r),typeof c!="function"&&(Wn===null?Wn=new Set([this]):Wn.add(this));var b=r.stack;this.componentDidCatch(r.value,{componentStack:b!==null?b:""})})}function by(e,t,a,r,c){if(a.flags|=32768,r!==null&&typeof r=="object"&&typeof r.then=="function"){if(t=a.alternate,t!==null&&cr(t,a,c,!0),a=Ot.current,a!==null){switch(a.tag){case 13:return tn===null?yc():a.alternate===null&&qe===0&&(qe=3),a.flags&=-257,a.flags|=65536,a.lanes=c,r===po?a.flags|=16384:(t=a.updateQueue,t===null?a.updateQueue=new Set([r]):t.add(r),vc(e,r,c)),!1;case 22:return a.flags|=65536,r===po?a.flags|=16384:(t=a.updateQueue,t===null?(t={transitions:null,markerInstances:null,retryQueue:new Set([r])},a.updateQueue=t):(a=t.retryQueue,a===null?t.retryQueue=new Set([r]):a.add(r)),vc(e,r,c)),!1}throw Error(o(435,a.tag))}return vc(e,r,c),yc(),!1}if(je)return t=Ot.current,t!==null?((t.flags&65536)===0&&(t.flags|=256),t.flags|=65536,t.lanes=c,r!==fo&&(e=Error(o(422),{cause:r}),Wi(zt(e,a)))):(r!==fo&&(t=Error(o(423),{cause:r}),Wi(zt(t,a))),e=e.current.alternate,e.flags|=65536,c&=-c,e.lanes|=c,r=zt(r,a),c=Bo(e.stateNode,r,c),Wo(e,c),qe!==4&&(qe=2)),!1;var d=Error(o(520),{cause:r});if(d=zt(d,a),yr===null?yr=[d]:yr.push(d),qe!==4&&(qe=2),t===null)return!0;r=zt(r,a),a=t;do{switch(a.tag){case 3:return a.flags|=65536,e=c&-c,a.lanes|=e,e=Bo(a.stateNode,r,e),Wo(a,e),!1;case 1:if(t=a.type,d=a.stateNode,(a.flags&128)===0&&(typeof t.getDerivedStateFromError=="function"||d!==null&&typeof d.componentDidCatch=="function"&&(Wn===null||!Wn.has(d))))return a.flags|=65536,c&=-c,a.lanes|=c,c=lp(c),sp(c,e,a,r),Wo(a,c),!1}a=a.return}while(a!==null);return!1}var op=Error(o(461)),We=!1;function at(e,t,a,r){t.child=e===null?pf(t,null,a,r):Sa(t,e.child,a,r)}function cp(e,t,a,r,c){a=a.render;var d=t.ref;if("ref"in r){var g={};for(var b in r)b!=="ref"&&(g[b]=r[b])}else g=r;return Aa(t),r=vo(e,t,a,g,d,c),b=_o(),e!==null&&!We?(So(e,t,c),gn(e,t,c)):(je&&b&&co(t),t.flags|=1,at(e,t,r,c),t.child)}function up(e,t,a,r,c){if(e===null){var d=a.type;return typeof d=="function"&&!lc(d)&&d.defaultProps===void 0&&a.compare===null?(t.tag=15,t.type=d,dp(e,t,d,r,c)):(e=Ul(a.type,null,r,t,t.mode,c),e.ref=t.ref,e.return=t,t.child=e)}if(d=e.child,!Qo(e,c)){var g=d.memoizedProps;if(a=a.compare,a=a!==null?a:Xi,a(g,r)&&e.ref===t.ref)return gn(e,t,c)}return t.flags|=1,e=Kn(d,r),e.ref=t.ref,e.return=t,t.child=e}function dp(e,t,a,r,c){if(e!==null){var d=e.memoizedProps;if(Xi(d,r)&&e.ref===t.ref)if(We=!1,t.pendingProps=r=d,Qo(e,c))(e.flags&131072)!==0&&(We=!0);else return t.lanes=e.lanes,gn(e,t,c)}return Uo(e,t,a,r,c)}function fp(e,t,a){var r=t.pendingProps,c=r.children,d=(t.stateNode._pendingVisibility&2)!==0,g=e!==null?e.memoizedState:null;if(or(e,t),r.mode==="hidden"||d){if((t.flags&128)!==0){if(r=g!==null?g.baseLanes|a:a,e!==null){for(c=t.child=e.child,d=0;c!==null;)d=d|c.lanes|c.childLanes,c=c.sibling;t.childLanes=d&~r}else t.childLanes=0,t.child=null;return pp(e,t,r,a)}if((a&536870912)!==0)t.memoizedState={baseLanes:0,cachePool:null},e!==null&&wl(t,g!==null?g.cachePool:null),g!==null?hf(t,g):ho(),mf(t);else return t.lanes=t.childLanes=536870912,pp(e,t,g!==null?g.baseLanes|a:a,a)}else g!==null?(wl(t,g.cachePool),hf(t,g),qn(),t.memoizedState=null):(e!==null&&wl(t,null),ho(),qn());return at(e,t,c,a),t.child}function pp(e,t,a,r){var c=yo();return c=c===null?null:{parent:$e._currentValue,pool:c},t.memoizedState={baseLanes:a,cachePool:c},e!==null&&wl(t,null),ho(),mf(t),e!==null&&cr(e,t,r,!0),null}function or(e,t){var a=t.ref;if(a===null)e!==null&&e.ref!==null&&(t.flags|=2097664);else{if(typeof a!="function"&&typeof a!="object")throw Error(o(284));(e===null||e.ref!==a)&&(t.flags|=2097664)}}function Uo(e,t,a,r,c){return Aa(t),a=vo(e,t,a,r,void 0,c),r=_o(),e!==null&&!We?(So(e,t,c),gn(e,t,c)):(je&&r&&co(t),t.flags|=1,at(e,t,a,c),t.child)}function hp(e,t,a,r,c,d){return Aa(t),t.updateQueue=null,a=vf(t,r,a,c),bf(e),r=_o(),e!==null&&!We?(So(e,t,d),gn(e,t,d)):(je&&r&&co(t),t.flags|=1,at(e,t,a,d),t.child)}function mp(e,t,a,r,c){if(Aa(t),t.stateNode===null){var d=Ia,g=a.contextType;typeof g=="object"&&g!==null&&(d=st(g)),d=new a(r,d),t.memoizedState=d.state!==null&&d.state!==void 0?d.state:null,d.updater=Lo,t.stateNode=d,d._reactInternals=t,d=t.stateNode,d.props=r,d.state=t.memoizedState,d.refs={},Ko(t),g=a.contextType,d.context=typeof g=="object"&&g!==null?st(g):Ia,d.state=t.memoizedState,g=a.getDerivedStateFromProps,typeof g=="function"&&(Oo(t,a,g,r),d.state=t.memoizedState),typeof a.getDerivedStateFromProps=="function"||typeof d.getSnapshotBeforeUpdate=="function"||typeof d.UNSAFE_componentWillMount!="function"&&typeof d.componentWillMount!="function"||(g=d.state,typeof d.componentWillMount=="function"&&d.componentWillMount(),typeof d.UNSAFE_componentWillMount=="function"&&d.UNSAFE_componentWillMount(),g!==d.state&&Lo.enqueueReplaceState(d,d.state,null),fr(t,r,d,c),dr(),d.state=t.memoizedState),typeof d.componentDidMount=="function"&&(t.flags|=4194308),r=!0}else if(e===null){d=t.stateNode;var b=t.memoizedProps,v=ka(a,b);d.props=v;var T=d.context,L=a.contextType;g=Ia,typeof L=="object"&&L!==null&&(g=st(L));var q=a.getDerivedStateFromProps;L=typeof q=="function"||typeof d.getSnapshotBeforeUpdate=="function",b=t.pendingProps!==b,L||typeof d.UNSAFE_componentWillReceiveProps!="function"&&typeof d.componentWillReceiveProps!="function"||(b||T!==g)&&tp(t,d,r,g),Pn=!1;var z=t.memoizedState;d.state=z,fr(t,r,d,c),dr(),T=t.memoizedState,b||z!==T||Pn?(typeof q=="function"&&(Oo(t,a,q,r),T=t.memoizedState),(v=Pn||ep(t,a,v,r,z,T,g))?(L||typeof d.UNSAFE_componentWillMount!="function"&&typeof d.componentWillMount!="function"||(typeof d.componentWillMount=="function"&&d.componentWillMount(),typeof d.UNSAFE_componentWillMount=="function"&&d.UNSAFE_componentWillMount()),typeof d.componentDidMount=="function"&&(t.flags|=4194308)):(typeof d.componentDidMount=="function"&&(t.flags|=4194308),t.memoizedProps=r,t.memoizedState=T),d.props=r,d.state=T,d.context=g,r=v):(typeof d.componentDidMount=="function"&&(t.flags|=4194308),r=!1)}else{d=t.stateNode,Jo(e,t),g=t.memoizedProps,L=ka(a,g),d.props=L,q=t.pendingProps,z=d.context,T=a.contextType,v=Ia,typeof T=="object"&&T!==null&&(v=st(T)),b=a.getDerivedStateFromProps,(T=typeof b=="function"||typeof d.getSnapshotBeforeUpdate=="function")||typeof d.UNSAFE_componentWillReceiveProps!="function"&&typeof d.componentWillReceiveProps!="function"||(g!==q||z!==v)&&tp(t,d,r,v),Pn=!1,z=t.memoizedState,d.state=z,fr(t,r,d,c),dr();var O=t.memoizedState;g!==q||z!==O||Pn||e!==null&&e.dependencies!==null&&Ml(e.dependencies)?(typeof b=="function"&&(Oo(t,a,b,r),O=t.memoizedState),(L=Pn||ep(t,a,L,r,z,O,v)||e!==null&&e.dependencies!==null&&Ml(e.dependencies))?(T||typeof d.UNSAFE_componentWillUpdate!="function"&&typeof d.componentWillUpdate!="function"||(typeof d.componentWillUpdate=="function"&&d.componentWillUpdate(r,O,v),typeof d.UNSAFE_componentWillUpdate=="function"&&d.UNSAFE_componentWillUpdate(r,O,v)),typeof d.componentDidUpdate=="function"&&(t.flags|=4),typeof d.getSnapshotBeforeUpdate=="function"&&(t.flags|=1024)):(typeof d.componentDidUpdate!="function"||g===e.memoizedProps&&z===e.memoizedState||(t.flags|=4),typeof d.getSnapshotBeforeUpdate!="function"||g===e.memoizedProps&&z===e.memoizedState||(t.flags|=1024),t.memoizedProps=r,t.memoizedState=O),d.props=r,d.state=O,d.context=v,r=L):(typeof d.componentDidUpdate!="function"||g===e.memoizedProps&&z===e.memoizedState||(t.flags|=4),typeof d.getSnapshotBeforeUpdate!="function"||g===e.memoizedProps&&z===e.memoizedState||(t.flags|=1024),r=!1)}return d=r,or(e,t),r=(t.flags&128)!==0,d||r?(d=t.stateNode,a=r&&typeof a.getDerivedStateFromError!="function"?null:d.render(),t.flags|=1,e!==null&&r?(t.child=Sa(t,e.child,null,c),t.child=Sa(t,null,a,c)):at(e,t,a,c),t.memoizedState=d.state,e=t.child):e=gn(e,t,c),e}function gp(e,t,a,r){return Ji(),t.flags|=256,at(e,t,a,r),t.child}var Ho={dehydrated:null,treeContext:null,retryLane:0};function qo(e){return{baseLanes:e,cachePool:yf()}}function Go(e,t,a){return e=e!==null?e.childLanes&~a:0,t&&(e|=Ht),e}function xp(e,t,a){var r=t.pendingProps,c=!1,d=(t.flags&128)!==0,g;if((g=d)||(g=e!==null&&e.memoizedState===null?!1:(Xe.current&2)!==0),g&&(c=!0,t.flags&=-129),g=(t.flags&32)!==0,t.flags&=-33,e===null){if(je){if(c?Hn(t):qn(),je){var b=nt,v;if(v=b){e:{for(v=b,b=en;v.nodeType!==8;){if(!b){b=null;break e}if(v=Xt(v.nextSibling),v===null){b=null;break e}}b=v}b!==null?(t.memoizedState={dehydrated:b,treeContext:ba!==null?{id:fn,overflow:pn}:null,retryLane:536870912},v=Ut(18,null,null,0),v.stateNode=b,v.return=t,t.child=v,dt=t,nt=null,v=!0):v=!1}v||_a(t)}if(b=t.memoizedState,b!==null&&(b=b.dehydrated,b!==null))return b.data==="$!"?t.lanes=16:t.lanes=536870912,null;hn(t)}return b=r.children,r=r.fallback,c?(qn(),c=t.mode,b=Vo({mode:"hidden",children:b},c),r=Da(r,c,a,null),b.return=t,r.return=t,b.sibling=r,t.child=b,c=t.child,c.memoizedState=qo(a),c.childLanes=Go(e,g,a),t.memoizedState=Ho,r):(Hn(t),Fo(t,b))}if(v=e.memoizedState,v!==null&&(b=v.dehydrated,b!==null)){if(d)t.flags&256?(Hn(t),t.flags&=-257,t=Po(e,t,a)):t.memoizedState!==null?(qn(),t.child=e.child,t.flags|=128,t=null):(qn(),c=r.fallback,b=t.mode,r=Vo({mode:"visible",children:r.children},b),c=Da(c,b,a,null),c.flags|=2,r.return=t,c.return=t,r.sibling=c,t.child=r,Sa(t,e.child,null,a),r=t.child,r.memoizedState=qo(a),r.childLanes=Go(e,g,a),t.memoizedState=Ho,t=c);else if(Hn(t),b.data==="$!"){if(g=b.nextSibling&&b.nextSibling.dataset,g)var T=g.dgst;g=T,r=Error(o(419)),r.stack="",r.digest=g,Wi({value:r,source:null,stack:null}),t=Po(e,t,a)}else if(We||cr(e,t,a,!1),g=(a&e.childLanes)!==0,We||g){if(g=ze,g!==null){if(r=a&-a,(r&42)!==0)r=1;else switch(r){case 2:r=1;break;case 8:r=4;break;case 32:r=16;break;case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:r=64;break;case 268435456:r=134217728;break;default:r=0}if(r=(r&(g.suspendedLanes|a))!==0?0:r,r!==0&&r!==v.retryLane)throw v.retryLane=r,Un(e,r),ft(g,e,r),op}b.data==="$?"||yc(),t=Po(e,t,a)}else b.data==="$?"?(t.flags|=128,t.child=e.child,t=My.bind(null,e),b._reactRetry=t,t=null):(e=v.treeContext,nt=Xt(b.nextSibling),dt=t,je=!0,Qt=null,en=!1,e!==null&&(Rt[Mt++]=fn,Rt[Mt++]=pn,Rt[Mt++]=ba,fn=e.id,pn=e.overflow,ba=t),t=Fo(t,r.children),t.flags|=4096);return t}return c?(qn(),c=r.fallback,b=t.mode,v=e.child,T=v.sibling,r=Kn(v,{mode:"hidden",children:r.children}),r.subtreeFlags=v.subtreeFlags&31457280,T!==null?c=Kn(T,c):(c=Da(c,b,a,null),c.flags|=2),c.return=t,r.return=t,r.sibling=c,t.child=r,r=c,c=t.child,b=e.child.memoizedState,b===null?b=qo(a):(v=b.cachePool,v!==null?(T=$e._currentValue,v=v.parent!==T?{parent:T,pool:T}:v):v=yf(),b={baseLanes:b.baseLanes|a,cachePool:v}),c.memoizedState=b,c.childLanes=Go(e,g,a),t.memoizedState=Ho,r):(Hn(t),a=e.child,e=a.sibling,a=Kn(a,{mode:"visible",children:r.children}),a.return=t,a.sibling=null,e!==null&&(g=t.deletions,g===null?(t.deletions=[e],t.flags|=16):g.push(e)),t.child=a,t.memoizedState=null,a)}function Fo(e,t){return t=Vo({mode:"visible",children:t},e.mode),t.return=e,e.child=t}function Vo(e,t){return Vp(e,t,0,null)}function Po(e,t,a){return Sa(t,e.child,null,a),e=Fo(t,t.pendingProps.children),e.flags|=2,t.memoizedState=null,e}function yp(e,t,a){e.lanes|=t;var r=e.alternate;r!==null&&(r.lanes|=t),Xo(e.return,t,a)}function Zo(e,t,a,r,c){var d=e.memoizedState;d===null?e.memoizedState={isBackwards:t,rendering:null,renderingStartTime:0,last:r,tail:a,tailMode:c}:(d.isBackwards=t,d.rendering=null,d.renderingStartTime=0,d.last=r,d.tail=a,d.tailMode=c)}function bp(e,t,a){var r=t.pendingProps,c=r.revealOrder,d=r.tail;if(at(e,t,r.children,a),r=Xe.current,(r&2)!==0)r=r&1|2,t.flags|=128;else{if(e!==null&&(e.flags&128)!==0)e:for(e=t.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&yp(e,a,t);else if(e.tag===19)yp(e,a,t);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===t)break e;for(;e.sibling===null;){if(e.return===null||e.return===t)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}switch(Me(Xe,r),c){case"forwards":for(a=t.child,c=null;a!==null;)e=a.alternate,e!==null&&Sl(e)===null&&(c=a),a=a.sibling;a=c,a===null?(c=t.child,t.child=null):(c=a.sibling,a.sibling=null),Zo(t,!1,c,a,d);break;case"backwards":for(a=null,c=t.child,t.child=null;c!==null;){if(e=c.alternate,e!==null&&Sl(e)===null){t.child=c;break}e=c.sibling,c.sibling=a,a=c,c=e}Zo(t,!0,a,null,d);break;case"together":Zo(t,!1,null,null,void 0);break;default:t.memoizedState=null}return t.child}function gn(e,t,a){if(e!==null&&(t.dependencies=e.dependencies),Jn|=t.lanes,(a&t.childLanes)===0)if(e!==null){if(cr(e,t,a,!1),(a&t.childLanes)===0)return null}else return null;if(e!==null&&t.child!==e.child)throw Error(o(153));if(t.child!==null){for(e=t.child,a=Kn(e,e.pendingProps),t.child=a,a.return=t;e.sibling!==null;)e=e.sibling,a=a.sibling=Kn(e,e.pendingProps),a.return=t;a.sibling=null}return t.child}function Qo(e,t){return(e.lanes&t)!==0?!0:(e=e.dependencies,!!(e!==null&&Ml(e)))}function vy(e,t,a){switch(t.tag){case 3:Kr(t,t.stateNode.containerInfo),Vn(t,$e,e.memoizedState.cache),Ji();break;case 27:case 5:Os(t);break;case 4:Kr(t,t.stateNode.containerInfo);break;case 10:Vn(t,t.type,t.memoizedProps.value);break;case 13:var r=t.memoizedState;if(r!==null)return r.dehydrated!==null?(Hn(t),t.flags|=128,null):(a&t.child.childLanes)!==0?xp(e,t,a):(Hn(t),e=gn(e,t,a),e!==null?e.sibling:null);Hn(t);break;case 19:var c=(e.flags&128)!==0;if(r=(a&t.childLanes)!==0,r||(cr(e,t,a,!1),r=(a&t.childLanes)!==0),c){if(r)return bp(e,t,a);t.flags|=128}if(c=t.memoizedState,c!==null&&(c.rendering=null,c.tail=null,c.lastEffect=null),Me(Xe,Xe.current),r)break;return null;case 22:case 23:return t.lanes=0,fp(e,t,a);case 24:Vn(t,$e,e.memoizedState.cache)}return gn(e,t,a)}function vp(e,t,a){if(e!==null)if(e.memoizedProps!==t.pendingProps)We=!0;else{if(!Qo(e,a)&&(t.flags&128)===0)return We=!1,vy(e,t,a);We=(e.flags&131072)!==0}else We=!1,je&&(t.flags&1048576)!==0&&af(t,xl,t.index);switch(t.lanes=0,t.tag){case 16:e:{e=t.pendingProps;var r=t.elementType,c=r._init;if(r=c(r._payload),t.type=r,typeof r=="function")lc(r)?(e=ka(r,e),t.tag=1,t=mp(null,t,r,e,a)):(t.tag=0,t=Uo(null,t,r,e,a));else{if(r!=null){if(c=r.$$typeof,c===k){t.tag=11,t=cp(null,t,r,e,a);break e}else if(c===H){t.tag=14,t=up(null,t,r,e,a);break e}}throw t=Z(r)||r,Error(o(306,t,""))}}return t;case 0:return Uo(e,t,t.type,t.pendingProps,a);case 1:return r=t.type,c=ka(r,t.pendingProps),mp(e,t,r,c,a);case 3:e:{if(Kr(t,t.stateNode.containerInfo),e===null)throw Error(o(387));var d=t.pendingProps;c=t.memoizedState,r=c.element,Jo(e,t),fr(t,d,null,a);var g=t.memoizedState;if(d=g.cache,Vn(t,$e,d),d!==c.cache&&$o(t,[$e],a,!0),dr(),d=g.element,c.isDehydrated)if(c={element:d,isDehydrated:!1,cache:g.cache},t.updateQueue.baseState=c,t.memoizedState=c,t.flags&256){t=gp(e,t,d,a);break e}else if(d!==r){r=zt(Error(o(424)),t),Wi(r),t=gp(e,t,d,a);break e}else for(nt=Xt(t.stateNode.containerInfo.firstChild),dt=t,je=!0,Qt=null,en=!0,a=pf(t,null,d,a),t.child=a;a;)a.flags=a.flags&-3|4096,a=a.sibling;else{if(Ji(),d===r){t=gn(e,t,a);break e}at(e,t,d,a)}t=t.child}return t;case 26:return or(e,t),e===null?(a=wh(t.type,null,t.pendingProps,null))?t.memoizedState=a:je||(a=t.type,e=t.pendingProps,r=Kl(Mn.current).createElement(a),r[lt]=t,r[ht]=e,it(r,a,e),Je(r),t.stateNode=r):t.memoizedState=wh(t.type,e.memoizedProps,t.pendingProps,e.memoizedState),null;case 27:return Os(t),e===null&&je&&(r=t.stateNode=vh(t.type,t.pendingProps,Mn.current),dt=t,en=!0,nt=Xt(r.firstChild)),r=t.pendingProps.children,e!==null||je?at(e,t,r,a):t.child=Sa(t,null,r,a),or(e,t),t.child;case 5:return e===null&&je&&((c=r=nt)&&(r=Ky(r,t.type,t.pendingProps,en),r!==null?(t.stateNode=r,dt=t,nt=Xt(r.firstChild),en=!1,c=!0):c=!1),c||_a(t)),Os(t),c=t.type,d=t.pendingProps,g=e!==null?e.memoizedProps:null,r=d.children,zc(c,d)?r=null:g!==null&&zc(c,g)&&(t.flags|=32),t.memoizedState!==null&&(c=vo(e,t,py,null,null,a),kr._currentValue=c),or(e,t),at(e,t,r,a),t.child;case 6:return e===null&&je&&((e=a=nt)&&(a=Jy(a,t.pendingProps,en),a!==null?(t.stateNode=a,dt=t,nt=null,e=!0):e=!1),e||_a(t)),null;case 13:return xp(e,t,a);case 4:return Kr(t,t.stateNode.containerInfo),r=t.pendingProps,e===null?t.child=Sa(t,null,r,a):at(e,t,r,a),t.child;case 11:return cp(e,t,t.type,t.pendingProps,a);case 7:return at(e,t,t.pendingProps,a),t.child;case 8:return at(e,t,t.pendingProps.children,a),t.child;case 12:return at(e,t,t.pendingProps.children,a),t.child;case 10:return r=t.pendingProps,Vn(t,t.type,r.value),at(e,t,r.children,a),t.child;case 9:return c=t.type._context,r=t.pendingProps.children,Aa(t),c=st(c),r=r(c),t.flags|=1,at(e,t,r,a),t.child;case 14:return up(e,t,t.type,t.pendingProps,a);case 15:return dp(e,t,t.type,t.pendingProps,a);case 19:return bp(e,t,a);case 22:return fp(e,t,a);case 24:return Aa(t),r=st($e),e===null?(c=yo(),c===null&&(c=ze,d=go(),c.pooledCache=d,d.refCount++,d!==null&&(c.pooledCacheLanes|=a),c=d),t.memoizedState={parent:r,cache:c},Ko(t),Vn(t,$e,c)):((e.lanes&a)!==0&&(Jo(e,t),fr(t,null,null,a),dr()),c=e.memoizedState,d=t.memoizedState,c.parent!==r?(c={parent:r,cache:r},t.memoizedState=c,t.lanes===0&&(t.memoizedState=t.updateQueue.baseState=c),Vn(t,$e,r)):(r=d.cache,Vn(t,$e,r),r!==c.cache&&$o(t,[$e],a,!0))),at(e,t,t.pendingProps.children,a),t.child;case 29:throw t.pendingProps}throw Error(o(156,t.tag))}var Yo=Te(null),Ta=null,xn=null;function Vn(e,t,a){Me(Yo,t._currentValue),t._currentValue=a}function yn(e){e._currentValue=Yo.current,Ve(Yo)}function Xo(e,t,a){for(;e!==null;){var r=e.alternate;if((e.childLanes&t)!==t?(e.childLanes|=t,r!==null&&(r.childLanes|=t)):r!==null&&(r.childLanes&t)!==t&&(r.childLanes|=t),e===a)break;e=e.return}}function $o(e,t,a,r){var c=e.child;for(c!==null&&(c.return=e);c!==null;){var d=c.dependencies;if(d!==null){var g=c.child;d=d.firstContext;e:for(;d!==null;){var b=d;d=c;for(var v=0;v<t.length;v++)if(b.context===t[v]){d.lanes|=a,b=d.alternate,b!==null&&(b.lanes|=a),Xo(d.return,a,e),r||(g=null);break e}d=b.next}}else if(c.tag===18){if(g=c.return,g===null)throw Error(o(341));g.lanes|=a,d=g.alternate,d!==null&&(d.lanes|=a),Xo(g,a,e),g=null}else g=c.child;if(g!==null)g.return=c;else for(g=c;g!==null;){if(g===e){g=null;break}if(c=g.sibling,c!==null){c.return=g.return,g=c;break}g=g.return}c=g}}function cr(e,t,a,r){e=null;for(var c=t,d=!1;c!==null;){if(!d){if((c.flags&524288)!==0)d=!0;else if((c.flags&262144)!==0)break}if(c.tag===10){var g=c.alternate;if(g===null)throw Error(o(387));if(g=g.memoizedProps,g!==null){var b=c.type;_t(c.pendingProps.value,g.value)||(e!==null?e.push(b):e=[b])}}else if(c===$r.current){if(g=c.alternate,g===null)throw Error(o(387));g.memoizedState.memoizedState!==c.memoizedState.memoizedState&&(e!==null?e.push(kr):e=[kr])}c=c.return}e!==null&&$o(t,e,a,r),t.flags|=262144}function Ml(e){for(e=e.firstContext;e!==null;){if(!_t(e.context._currentValue,e.memoizedValue))return!0;e=e.next}return!1}function Aa(e){Ta=e,xn=null,e=e.dependencies,e!==null&&(e.firstContext=null)}function st(e){return _p(Ta,e)}function Ol(e,t){return Ta===null&&Aa(e),_p(e,t)}function _p(e,t){var a=t._currentValue;if(t={context:t,memoizedValue:a,next:null},xn===null){if(e===null)throw Error(o(308));xn=t,e.dependencies={lanes:0,firstContext:t},e.flags|=524288}else xn=xn.next=t;return a}var Pn=!1;function Ko(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,lanes:0,hiddenCallbacks:null},callbacks:null}}function Jo(e,t){e=e.updateQueue,t.updateQueue===e&&(t.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,callbacks:null})}function Zn(e){return{lane:e,tag:0,payload:null,callback:null,next:null}}function Qn(e,t,a){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,(Ue&2)!==0){var c=r.pending;return c===null?t.next=t:(t.next=c.next,c.next=t),r.pending=t,t=ml(e),tf(e,null,a),t}return hl(e,r,t,a),ml(e)}function ur(e,t,a){if(t=t.updateQueue,t!==null&&(t=t.shared,(a&4194176)!==0)){var r=t.lanes;r&=e.pendingLanes,a|=r,t.lanes=a,cd(e,a)}}function Wo(e,t){var a=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,a===r)){var c=null,d=null;if(a=a.firstBaseUpdate,a!==null){do{var g={lane:a.lane,tag:a.tag,payload:a.payload,callback:null,next:null};d===null?c=d=g:d=d.next=g,a=a.next}while(a!==null);d===null?c=d=t:d=d.next=t}else c=d=t;a={baseState:r.baseState,firstBaseUpdate:c,lastBaseUpdate:d,shared:r.shared,callbacks:r.callbacks},e.updateQueue=a;return}e=a.lastBaseUpdate,e===null?a.firstBaseUpdate=t:e.next=t,a.lastBaseUpdate=t}var Io=!1;function dr(){if(Io){var e=ri;if(e!==null)throw e}}function fr(e,t,a,r){Io=!1;var c=e.updateQueue;Pn=!1;var d=c.firstBaseUpdate,g=c.lastBaseUpdate,b=c.shared.pending;if(b!==null){c.shared.pending=null;var v=b,T=v.next;v.next=null,g===null?d=T:g.next=T,g=v;var L=e.alternate;L!==null&&(L=L.updateQueue,b=L.lastBaseUpdate,b!==g&&(b===null?L.firstBaseUpdate=T:b.next=T,L.lastBaseUpdate=v))}if(d!==null){var q=c.baseState;g=0,L=T=v=null,b=d;do{var z=b.lane&-536870913,O=z!==b.lane;if(O?(we&z)===z:(r&z)===z){z!==0&&z===ii&&(Io=!0),L!==null&&(L=L.next={lane:0,tag:b.tag,payload:b.payload,callback:null,next:null});e:{var ne=e,pe=b;z=t;var Ge=a;switch(pe.tag){case 1:if(ne=pe.payload,typeof ne=="function"){q=ne.call(Ge,q,z);break e}q=ne;break e;case 3:ne.flags=ne.flags&-65537|128;case 0:if(ne=pe.payload,z=typeof ne=="function"?ne.call(Ge,q,z):ne,z==null)break e;q=re({},q,z);break e;case 2:Pn=!0}}z=b.callback,z!==null&&(e.flags|=64,O&&(e.flags|=8192),O=c.callbacks,O===null?c.callbacks=[z]:O.push(z))}else O={lane:z,tag:b.tag,payload:b.payload,callback:b.callback,next:null},L===null?(T=L=O,v=q):L=L.next=O,g|=z;if(b=b.next,b===null){if(b=c.shared.pending,b===null)break;O=b,b=O.next,O.next=null,c.lastBaseUpdate=O,c.shared.pending=null}}while(!0);L===null&&(v=q),c.baseState=v,c.firstBaseUpdate=T,c.lastBaseUpdate=L,d===null&&(c.shared.lanes=0),Jn|=g,e.lanes=g,e.memoizedState=q}}function Sp(e,t){if(typeof e!="function")throw Error(o(191,e));e.call(t)}function wp(e,t){var a=e.callbacks;if(a!==null)for(e.callbacks=null,e=0;e<a.length;e++)Sp(a[e],t)}function pr(e,t){try{var a=t.updateQueue,r=a!==null?a.lastEffect:null;if(r!==null){var c=r.next;a=c;do{if((a.tag&e)===e){r=void 0;var d=a.create,g=a.inst;r=d(),g.destroy=r}a=a.next}while(a!==c)}}catch(b){De(t,t.return,b)}}function Yn(e,t,a){try{var r=t.updateQueue,c=r!==null?r.lastEffect:null;if(c!==null){var d=c.next;r=d;do{if((r.tag&e)===e){var g=r.inst,b=g.destroy;if(b!==void 0){g.destroy=void 0,c=t;var v=a;try{b()}catch(T){De(c,v,T)}}}r=r.next}while(r!==d)}}catch(T){De(t,t.return,T)}}function jp(e){var t=e.updateQueue;if(t!==null){var a=e.stateNode;try{wp(t,a)}catch(r){De(e,e.return,r)}}}function Ep(e,t,a){a.props=ka(e.type,e.memoizedProps),a.state=e.memoizedState;try{a.componentWillUnmount()}catch(r){De(e,t,r)}}function Ca(e,t){try{var a=e.ref;if(a!==null){var r=e.stateNode;switch(e.tag){case 26:case 27:case 5:var c=r;break;default:c=r}typeof a=="function"?e.refCleanup=a(c):a.current=c}}catch(d){De(e,t,d)}}function St(e,t){var a=e.ref,r=e.refCleanup;if(a!==null)if(typeof r=="function")try{r()}catch(c){De(e,t,c)}finally{e.refCleanup=null,e=e.alternate,e!=null&&(e.refCleanup=null)}else if(typeof a=="function")try{a(null)}catch(c){De(e,t,c)}else a.current=null}function Np(e){var t=e.type,a=e.memoizedProps,r=e.stateNode;try{e:switch(t){case"button":case"input":case"select":case"textarea":a.autoFocus&&r.focus();break e;case"img":a.src?r.src=a.src:a.srcSet&&(r.srcset=a.srcSet)}}catch(c){De(e,e.return,c)}}function kp(e,t,a){try{var r=e.stateNode;Zy(r,e.type,a,t),r[ht]=t}catch(c){De(e,e.return,c)}}function Tp(e){return e.tag===5||e.tag===3||e.tag===26||e.tag===27||e.tag===4}function ec(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||Tp(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==27&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function tc(e,t,a){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?a.nodeType===8?a.parentNode.insertBefore(e,t):a.insertBefore(e,t):(a.nodeType===8?(t=a.parentNode,t.insertBefore(e,a)):(t=a,t.appendChild(e)),a=a._reactRootContainer,a!=null||t.onclick!==null||(t.onclick=$l));else if(r!==4&&r!==27&&(e=e.child,e!==null))for(tc(e,t,a),e=e.sibling;e!==null;)tc(e,t,a),e=e.sibling}function Ll(e,t,a){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?a.insertBefore(e,t):a.appendChild(e);else if(r!==4&&r!==27&&(e=e.child,e!==null))for(Ll(e,t,a),e=e.sibling;e!==null;)Ll(e,t,a),e=e.sibling}var bn=!1,He=!1,nc=!1,Ap=typeof WeakSet=="function"?WeakSet:Set,Ie=null,Cp=!1;function _y(e,t){if(e=e.containerInfo,Cc=ns,e=Qd(e),ao(e)){if("selectionStart"in e)var a={start:e.selectionStart,end:e.selectionEnd};else e:{a=(a=e.ownerDocument)&&a.defaultView||window;var r=a.getSelection&&a.getSelection();if(r&&r.rangeCount!==0){a=r.anchorNode;var c=r.anchorOffset,d=r.focusNode;r=r.focusOffset;try{a.nodeType,d.nodeType}catch{a=null;break e}var g=0,b=-1,v=-1,T=0,L=0,q=e,z=null;t:for(;;){for(var O;q!==a||c!==0&&q.nodeType!==3||(b=g+c),q!==d||r!==0&&q.nodeType!==3||(v=g+r),q.nodeType===3&&(g+=q.nodeValue.length),(O=q.firstChild)!==null;)z=q,q=O;for(;;){if(q===e)break t;if(z===a&&++T===c&&(b=g),z===d&&++L===r&&(v=g),(O=q.nextSibling)!==null)break;q=z,z=q.parentNode}q=O}a=b===-1||v===-1?null:{start:b,end:v}}else a=null}a=a||{start:0,end:0}}else a=null;for(Dc={focusedElem:e,selectionRange:a},ns=!1,Ie=t;Ie!==null;)if(t=Ie,e=t.child,(t.subtreeFlags&1028)!==0&&e!==null)e.return=t,Ie=e;else for(;Ie!==null;){switch(t=Ie,d=t.alternate,e=t.flags,t.tag){case 0:break;case 11:case 15:break;case 1:if((e&1024)!==0&&d!==null){e=void 0,a=t,c=d.memoizedProps,d=d.memoizedState,r=a.stateNode;try{var ne=ka(a.type,c,a.elementType===a.type);e=r.getSnapshotBeforeUpdate(ne,d),r.__reactInternalSnapshotBeforeUpdate=e}catch(pe){De(a,a.return,pe)}}break;case 3:if((e&1024)!==0){if(e=t.stateNode.containerInfo,a=e.nodeType,a===9)Oc(e);else if(a===1)switch(e.nodeName){case"HEAD":case"HTML":case"BODY":Oc(e);break;default:e.textContent=""}}break;case 5:case 26:case 27:case 6:case 4:case 17:break;default:if((e&1024)!==0)throw Error(o(163))}if(e=t.sibling,e!==null){e.return=t.return,Ie=e;break}Ie=t.return}return ne=Cp,Cp=!1,ne}function Dp(e,t,a){var r=a.flags;switch(a.tag){case 0:case 11:case 15:_n(e,a),r&4&&pr(5,a);break;case 1:if(_n(e,a),r&4)if(e=a.stateNode,t===null)try{e.componentDidMount()}catch(b){De(a,a.return,b)}else{var c=ka(a.type,t.memoizedProps);t=t.memoizedState;try{e.componentDidUpdate(c,t,e.__reactInternalSnapshotBeforeUpdate)}catch(b){De(a,a.return,b)}}r&64&&jp(a),r&512&&Ca(a,a.return);break;case 3:if(_n(e,a),r&64&&(r=a.updateQueue,r!==null)){if(e=null,a.child!==null)switch(a.child.tag){case 27:case 5:e=a.child.stateNode;break;case 1:e=a.child.stateNode}try{wp(r,e)}catch(b){De(a,a.return,b)}}break;case 26:_n(e,a),r&512&&Ca(a,a.return);break;case 27:case 5:_n(e,a),t===null&&r&4&&Np(a),r&512&&Ca(a,a.return);break;case 12:_n(e,a);break;case 13:_n(e,a),r&4&&Mp(e,a);break;case 22:if(c=a.memoizedState!==null||bn,!c){t=t!==null&&t.memoizedState!==null||He;var d=bn,g=He;bn=c,(He=t)&&!g?Xn(e,a,(a.subtreeFlags&8772)!==0):_n(e,a),bn=d,He=g}r&512&&(a.memoizedProps.mode==="manual"?Ca(a,a.return):St(a,a.return));break;default:_n(e,a)}}function zp(e){var t=e.alternate;t!==null&&(e.alternate=null,zp(t)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(t=e.stateNode,t!==null&&Gs(t)),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}var Qe=null,wt=!1;function vn(e,t,a){for(a=a.child;a!==null;)Rp(e,t,a),a=a.sibling}function Rp(e,t,a){if(bt&&typeof bt.onCommitFiberUnmount=="function")try{bt.onCommitFiberUnmount(Li,a)}catch{}switch(a.tag){case 26:He||St(a,t),vn(e,t,a),a.memoizedState?a.memoizedState.count--:a.stateNode&&(a=a.stateNode,a.parentNode.removeChild(a));break;case 27:He||St(a,t);var r=Qe,c=wt;for(Qe=a.stateNode,vn(e,t,a),a=a.stateNode,t=a.attributes;t.length;)a.removeAttributeNode(t[0]);Gs(a),Qe=r,wt=c;break;case 5:He||St(a,t);case 6:c=Qe;var d=wt;if(Qe=null,vn(e,t,a),Qe=c,wt=d,Qe!==null)if(wt)try{e=Qe,r=a.stateNode,e.nodeType===8?e.parentNode.removeChild(r):e.removeChild(r)}catch(g){De(a,t,g)}else try{Qe.removeChild(a.stateNode)}catch(g){De(a,t,g)}break;case 18:Qe!==null&&(wt?(t=Qe,a=a.stateNode,t.nodeType===8?Mc(t.parentNode,a):t.nodeType===1&&Mc(t,a),Dr(t)):Mc(Qe,a.stateNode));break;case 4:r=Qe,c=wt,Qe=a.stateNode.containerInfo,wt=!0,vn(e,t,a),Qe=r,wt=c;break;case 0:case 11:case 14:case 15:He||Yn(2,a,t),He||Yn(4,a,t),vn(e,t,a);break;case 1:He||(St(a,t),r=a.stateNode,typeof r.componentWillUnmount=="function"&&Ep(a,t,r)),vn(e,t,a);break;case 21:vn(e,t,a);break;case 22:He||St(a,t),He=(r=He)||a.memoizedState!==null,vn(e,t,a),He=r;break;default:vn(e,t,a)}}function Mp(e,t){if(t.memoizedState===null&&(e=t.alternate,e!==null&&(e=e.memoizedState,e!==null&&(e=e.dehydrated,e!==null))))try{Dr(e)}catch(a){De(t,t.return,a)}}function Sy(e){switch(e.tag){case 13:case 19:var t=e.stateNode;return t===null&&(t=e.stateNode=new Ap),t;case 22:return e=e.stateNode,t=e._retryCache,t===null&&(t=e._retryCache=new Ap),t;default:throw Error(o(435,e.tag))}}function ac(e,t){var a=Sy(e);t.forEach(function(r){var c=Oy.bind(null,e,r);a.has(r)||(a.add(r),r.then(c,c))})}function Lt(e,t){var a=t.deletions;if(a!==null)for(var r=0;r<a.length;r++){var c=a[r],d=e,g=t,b=g;e:for(;b!==null;){switch(b.tag){case 27:case 5:Qe=b.stateNode,wt=!1;break e;case 3:Qe=b.stateNode.containerInfo,wt=!0;break e;case 4:Qe=b.stateNode.containerInfo,wt=!0;break e}b=b.return}if(Qe===null)throw Error(o(160));Rp(d,g,c),Qe=null,wt=!1,d=c.alternate,d!==null&&(d.return=null),c.return=null}if(t.subtreeFlags&13878)for(t=t.child;t!==null;)Op(t,e),t=t.sibling}var Yt=null;function Op(e,t){var a=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:Lt(t,e),Bt(e),r&4&&(Yn(3,e,e.return),pr(3,e),Yn(5,e,e.return));break;case 1:Lt(t,e),Bt(e),r&512&&(He||a===null||St(a,a.return)),r&64&&bn&&(e=e.updateQueue,e!==null&&(r=e.callbacks,r!==null&&(a=e.shared.hiddenCallbacks,e.shared.hiddenCallbacks=a===null?r:a.concat(r))));break;case 26:var c=Yt;if(Lt(t,e),Bt(e),r&512&&(He||a===null||St(a,a.return)),r&4){var d=a!==null?a.memoizedState:null;if(r=e.memoizedState,a===null)if(r===null)if(e.stateNode===null){e:{r=e.type,a=e.memoizedProps,c=c.ownerDocument||c;t:switch(r){case"title":d=c.getElementsByTagName("title")[0],(!d||d[Hi]||d[lt]||d.namespaceURI==="http://www.w3.org/2000/svg"||d.hasAttribute("itemprop"))&&(d=c.createElement(r),c.head.insertBefore(d,c.querySelector("head > title"))),it(d,r,a),d[lt]=e,Je(d),r=d;break e;case"link":var g=Nh("link","href",c).get(r+(a.href||""));if(g){for(var b=0;b<g.length;b++)if(d=g[b],d.getAttribute("href")===(a.href==null?null:a.href)&&d.getAttribute("rel")===(a.rel==null?null:a.rel)&&d.getAttribute("title")===(a.title==null?null:a.title)&&d.getAttribute("crossorigin")===(a.crossOrigin==null?null:a.crossOrigin)){g.splice(b,1);break t}}d=c.createElement(r),it(d,r,a),c.head.appendChild(d);break;case"meta":if(g=Nh("meta","content",c).get(r+(a.content||""))){for(b=0;b<g.length;b++)if(d=g[b],d.getAttribute("content")===(a.content==null?null:""+a.content)&&d.getAttribute("name")===(a.name==null?null:a.name)&&d.getAttribute("property")===(a.property==null?null:a.property)&&d.getAttribute("http-equiv")===(a.httpEquiv==null?null:a.httpEquiv)&&d.getAttribute("charset")===(a.charSet==null?null:a.charSet)){g.splice(b,1);break t}}d=c.createElement(r),it(d,r,a),c.head.appendChild(d);break;default:throw Error(o(468,r))}d[lt]=e,Je(d),r=d}e.stateNode=r}else kh(c,e.type,e.stateNode);else e.stateNode=Eh(c,r,e.memoizedProps);else d!==r?(d===null?a.stateNode!==null&&(a=a.stateNode,a.parentNode.removeChild(a)):d.count--,r===null?kh(c,e.type,e.stateNode):Eh(c,r,e.memoizedProps)):r===null&&e.stateNode!==null&&kp(e,e.memoizedProps,a.memoizedProps)}break;case 27:if(r&4&&e.alternate===null){c=e.stateNode,d=e.memoizedProps;try{for(var v=c.firstChild;v;){var T=v.nextSibling,L=v.nodeName;v[Hi]||L==="HEAD"||L==="BODY"||L==="SCRIPT"||L==="STYLE"||L==="LINK"&&v.rel.toLowerCase()==="stylesheet"||c.removeChild(v),v=T}for(var q=e.type,z=c.attributes;z.length;)c.removeAttributeNode(z[0]);it(c,q,d),c[lt]=e,c[ht]=d}catch(ne){De(e,e.return,ne)}}case 5:if(Lt(t,e),Bt(e),r&512&&(He||a===null||St(a,a.return)),e.flags&32){c=e.stateNode;try{Qa(c,"")}catch(ne){De(e,e.return,ne)}}r&4&&e.stateNode!=null&&(c=e.memoizedProps,kp(e,c,a!==null?a.memoizedProps:c)),r&1024&&(nc=!0);break;case 6:if(Lt(t,e),Bt(e),r&4){if(e.stateNode===null)throw Error(o(162));r=e.memoizedProps,a=e.stateNode;try{a.nodeValue=r}catch(ne){De(e,e.return,ne)}}break;case 3:if(Il=null,c=Yt,Yt=Jl(t.containerInfo),Lt(t,e),Yt=c,Bt(e),r&4&&a!==null&&a.memoizedState.isDehydrated)try{Dr(t.containerInfo)}catch(ne){De(e,e.return,ne)}nc&&(nc=!1,Lp(e));break;case 4:r=Yt,Yt=Jl(e.stateNode.containerInfo),Lt(t,e),Bt(e),Yt=r;break;case 12:Lt(t,e),Bt(e);break;case 13:Lt(t,e),Bt(e),e.child.flags&8192&&e.memoizedState!==null!=(a!==null&&a.memoizedState!==null)&&(fc=It()),r&4&&(r=e.updateQueue,r!==null&&(e.updateQueue=null,ac(e,r)));break;case 22:if(r&512&&(He||a===null||St(a,a.return)),v=e.memoizedState!==null,T=a!==null&&a.memoizedState!==null,L=bn,q=He,bn=L||v,He=q||T,Lt(t,e),He=q,bn=L,Bt(e),t=e.stateNode,t._current=e,t._visibility&=-3,t._visibility|=t._pendingVisibility&2,r&8192&&(t._visibility=v?t._visibility&-2:t._visibility|1,v&&(t=bn||He,a===null||T||t||ci(e)),e.memoizedProps===null||e.memoizedProps.mode!=="manual"))e:for(a=null,t=e;;){if(t.tag===5||t.tag===26||t.tag===27){if(a===null){T=a=t;try{if(c=T.stateNode,v)d=c.style,typeof d.setProperty=="function"?d.setProperty("display","none","important"):d.display="none";else{g=T.stateNode,b=T.memoizedProps.style;var O=b!=null&&b.hasOwnProperty("display")?b.display:null;g.style.display=O==null||typeof O=="boolean"?"":(""+O).trim()}}catch(ne){De(T,T.return,ne)}}}else if(t.tag===6){if(a===null){T=t;try{T.stateNode.nodeValue=v?"":T.memoizedProps}catch(ne){De(T,T.return,ne)}}}else if((t.tag!==22&&t.tag!==23||t.memoizedState===null||t===e)&&t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break e;for(;t.sibling===null;){if(t.return===null||t.return===e)break e;a===t&&(a=null),t=t.return}a===t&&(a=null),t.sibling.return=t.return,t=t.sibling}r&4&&(r=e.updateQueue,r!==null&&(a=r.retryQueue,a!==null&&(r.retryQueue=null,ac(e,a))));break;case 19:Lt(t,e),Bt(e),r&4&&(r=e.updateQueue,r!==null&&(e.updateQueue=null,ac(e,r)));break;case 21:break;default:Lt(t,e),Bt(e)}}function Bt(e){var t=e.flags;if(t&2){try{if(e.tag!==27){e:{for(var a=e.return;a!==null;){if(Tp(a)){var r=a;break e}a=a.return}throw Error(o(160))}switch(r.tag){case 27:var c=r.stateNode,d=ec(e);Ll(e,d,c);break;case 5:var g=r.stateNode;r.flags&32&&(Qa(g,""),r.flags&=-33);var b=ec(e);Ll(e,b,g);break;case 3:case 4:var v=r.stateNode.containerInfo,T=ec(e);tc(e,T,v);break;default:throw Error(o(161))}}}catch(L){De(e,e.return,L)}e.flags&=-3}t&4096&&(e.flags&=-4097)}function Lp(e){if(e.subtreeFlags&1024)for(e=e.child;e!==null;){var t=e;Lp(t),t.tag===5&&t.flags&1024&&t.stateNode.reset(),e=e.sibling}}function _n(e,t){if(t.subtreeFlags&8772)for(t=t.child;t!==null;)Dp(e,t.alternate,t),t=t.sibling}function ci(e){for(e=e.child;e!==null;){var t=e;switch(t.tag){case 0:case 11:case 14:case 15:Yn(4,t,t.return),ci(t);break;case 1:St(t,t.return);var a=t.stateNode;typeof a.componentWillUnmount=="function"&&Ep(t,t.return,a),ci(t);break;case 26:case 27:case 5:St(t,t.return),ci(t);break;case 22:St(t,t.return),t.memoizedState===null&&ci(t);break;default:ci(t)}e=e.sibling}}function Xn(e,t,a){for(a=a&&(t.subtreeFlags&8772)!==0,t=t.child;t!==null;){var r=t.alternate,c=e,d=t,g=d.flags;switch(d.tag){case 0:case 11:case 15:Xn(c,d,a),pr(4,d);break;case 1:if(Xn(c,d,a),r=d,c=r.stateNode,typeof c.componentDidMount=="function")try{c.componentDidMount()}catch(T){De(r,r.return,T)}if(r=d,c=r.updateQueue,c!==null){var b=r.stateNode;try{var v=c.shared.hiddenCallbacks;if(v!==null)for(c.shared.hiddenCallbacks=null,c=0;c<v.length;c++)Sp(v[c],b)}catch(T){De(r,r.return,T)}}a&&g&64&&jp(d),Ca(d,d.return);break;case 26:case 27:case 5:Xn(c,d,a),a&&r===null&&g&4&&Np(d),Ca(d,d.return);break;case 12:Xn(c,d,a);break;case 13:Xn(c,d,a),a&&g&4&&Mp(c,d);break;case 22:d.memoizedState===null&&Xn(c,d,a),Ca(d,d.return);break;default:Xn(c,d,a)}t=t.sibling}}function ic(e,t){var a=null;e!==null&&e.memoizedState!==null&&e.memoizedState.cachePool!==null&&(a=e.memoizedState.cachePool.pool),e=null,t.memoizedState!==null&&t.memoizedState.cachePool!==null&&(e=t.memoizedState.cachePool.pool),e!==a&&(e!=null&&e.refCount++,a!=null&&ar(a))}function rc(e,t){e=null,t.alternate!==null&&(e=t.alternate.memoizedState.cache),t=t.memoizedState.cache,t!==e&&(t.refCount++,e!=null&&ar(e))}function $n(e,t,a,r){if(t.subtreeFlags&10256)for(t=t.child;t!==null;)Bp(e,t,a,r),t=t.sibling}function Bp(e,t,a,r){var c=t.flags;switch(t.tag){case 0:case 11:case 15:$n(e,t,a,r),c&2048&&pr(9,t);break;case 3:$n(e,t,a,r),c&2048&&(e=null,t.alternate!==null&&(e=t.alternate.memoizedState.cache),t=t.memoizedState.cache,t!==e&&(t.refCount++,e!=null&&ar(e)));break;case 12:if(c&2048){$n(e,t,a,r),e=t.stateNode;try{var d=t.memoizedProps,g=d.id,b=d.onPostCommit;typeof b=="function"&&b(g,t.alternate===null?"mount":"update",e.passiveEffectDuration,-0)}catch(v){De(t,t.return,v)}}else $n(e,t,a,r);break;case 23:break;case 22:d=t.stateNode,t.memoizedState!==null?d._visibility&4?$n(e,t,a,r):hr(e,t):d._visibility&4?$n(e,t,a,r):(d._visibility|=4,ui(e,t,a,r,(t.subtreeFlags&10256)!==0)),c&2048&&ic(t.alternate,t);break;case 24:$n(e,t,a,r),c&2048&&rc(t.alternate,t);break;default:$n(e,t,a,r)}}function ui(e,t,a,r,c){for(c=c&&(t.subtreeFlags&10256)!==0,t=t.child;t!==null;){var d=e,g=t,b=a,v=r,T=g.flags;switch(g.tag){case 0:case 11:case 15:ui(d,g,b,v,c),pr(8,g);break;case 23:break;case 22:var L=g.stateNode;g.memoizedState!==null?L._visibility&4?ui(d,g,b,v,c):hr(d,g):(L._visibility|=4,ui(d,g,b,v,c)),c&&T&2048&&ic(g.alternate,g);break;case 24:ui(d,g,b,v,c),c&&T&2048&&rc(g.alternate,g);break;default:ui(d,g,b,v,c)}t=t.sibling}}function hr(e,t){if(t.subtreeFlags&10256)for(t=t.child;t!==null;){var a=e,r=t,c=r.flags;switch(r.tag){case 22:hr(a,r),c&2048&&ic(r.alternate,r);break;case 24:hr(a,r),c&2048&&rc(r.alternate,r);break;default:hr(a,r)}t=t.sibling}}var mr=8192;function di(e){if(e.subtreeFlags&mr)for(e=e.child;e!==null;)Up(e),e=e.sibling}function Up(e){switch(e.tag){case 26:di(e),e.flags&mr&&e.memoizedState!==null&&ub(Yt,e.memoizedState,e.memoizedProps);break;case 5:di(e);break;case 3:case 4:var t=Yt;Yt=Jl(e.stateNode.containerInfo),di(e),Yt=t;break;case 22:e.memoizedState===null&&(t=e.alternate,t!==null&&t.memoizedState!==null?(t=mr,mr=16777216,di(e),mr=t):di(e));break;default:di(e)}}function Hp(e){var t=e.alternate;if(t!==null&&(e=t.child,e!==null)){t.child=null;do t=e.sibling,e.sibling=null,e=t;while(e!==null)}}function gr(e){var t=e.deletions;if((e.flags&16)!==0){if(t!==null)for(var a=0;a<t.length;a++){var r=t[a];Ie=r,Gp(r,e)}Hp(e)}if(e.subtreeFlags&10256)for(e=e.child;e!==null;)qp(e),e=e.sibling}function qp(e){switch(e.tag){case 0:case 11:case 15:gr(e),e.flags&2048&&Yn(9,e,e.return);break;case 3:gr(e);break;case 12:gr(e);break;case 22:var t=e.stateNode;e.memoizedState!==null&&t._visibility&4&&(e.return===null||e.return.tag!==13)?(t._visibility&=-5,Bl(e)):gr(e);break;default:gr(e)}}function Bl(e){var t=e.deletions;if((e.flags&16)!==0){if(t!==null)for(var a=0;a<t.length;a++){var r=t[a];Ie=r,Gp(r,e)}Hp(e)}for(e=e.child;e!==null;){switch(t=e,t.tag){case 0:case 11:case 15:Yn(8,t,t.return),Bl(t);break;case 22:a=t.stateNode,a._visibility&4&&(a._visibility&=-5,Bl(t));break;default:Bl(t)}e=e.sibling}}function Gp(e,t){for(;Ie!==null;){var a=Ie;switch(a.tag){case 0:case 11:case 15:Yn(8,a,t);break;case 23:case 22:if(a.memoizedState!==null&&a.memoizedState.cachePool!==null){var r=a.memoizedState.cachePool.pool;r!=null&&r.refCount++}break;case 24:ar(a.memoizedState.cache)}if(r=a.child,r!==null)r.return=a,Ie=r;else e:for(a=e;Ie!==null;){r=Ie;var c=r.sibling,d=r.return;if(zp(r),r===a){Ie=null;break e}if(c!==null){c.return=d,Ie=c;break e}Ie=d}}}function wy(e,t,a,r){this.tag=e,this.key=a,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.refCleanup=this.ref=null,this.pendingProps=t,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function Ut(e,t,a,r){return new wy(e,t,a,r)}function lc(e){return e=e.prototype,!(!e||!e.isReactComponent)}function Kn(e,t){var a=e.alternate;return a===null?(a=Ut(e.tag,t,e.key,e.mode),a.elementType=e.elementType,a.type=e.type,a.stateNode=e.stateNode,a.alternate=e,e.alternate=a):(a.pendingProps=t,a.type=e.type,a.flags=0,a.subtreeFlags=0,a.deletions=null),a.flags=e.flags&31457280,a.childLanes=e.childLanes,a.lanes=e.lanes,a.child=e.child,a.memoizedProps=e.memoizedProps,a.memoizedState=e.memoizedState,a.updateQueue=e.updateQueue,t=e.dependencies,a.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext},a.sibling=e.sibling,a.index=e.index,a.ref=e.ref,a.refCleanup=e.refCleanup,a}function Fp(e,t){e.flags&=31457282;var a=e.alternate;return a===null?(e.childLanes=0,e.lanes=t,e.child=null,e.subtreeFlags=0,e.memoizedProps=null,e.memoizedState=null,e.updateQueue=null,e.dependencies=null,e.stateNode=null):(e.childLanes=a.childLanes,e.lanes=a.lanes,e.child=a.child,e.subtreeFlags=0,e.deletions=null,e.memoizedProps=a.memoizedProps,e.memoizedState=a.memoizedState,e.updateQueue=a.updateQueue,e.type=a.type,t=a.dependencies,e.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext}),e}function Ul(e,t,a,r,c,d){var g=0;if(r=e,typeof e=="function")lc(e)&&(g=1);else if(typeof e=="string")g=ob(e,a,Wt.current)?26:e==="html"||e==="head"||e==="body"?27:5;else e:switch(e){case m:return Da(a.children,c,d,t);case x:g=8,c|=24;break;case y:return e=Ut(12,a,t,c|2),e.elementType=y,e.lanes=d,e;case D:return e=Ut(13,a,t,c),e.elementType=D,e.lanes=d,e;case M:return e=Ut(19,a,t,c),e.elementType=M,e.lanes=d,e;case Q:return Vp(a,c,d,t);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case w:case _:g=10;break e;case S:g=9;break e;case k:g=11;break e;case H:g=14;break e;case R:g=16,r=null;break e}g=29,a=Error(o(130,e===null?"null":typeof e,"")),r=null}return t=Ut(g,a,t,c),t.elementType=e,t.type=r,t.lanes=d,t}function Da(e,t,a,r){return e=Ut(7,e,r,t),e.lanes=a,e}function Vp(e,t,a,r){e=Ut(22,e,r,t),e.elementType=Q,e.lanes=a;var c={_visibility:1,_pendingVisibility:1,_pendingMarkers:null,_retryCache:null,_transitions:null,_current:null,detach:function(){var d=c._current;if(d===null)throw Error(o(456));if((c._pendingVisibility&2)===0){var g=Un(d,2);g!==null&&(c._pendingVisibility|=2,ft(g,d,2))}},attach:function(){var d=c._current;if(d===null)throw Error(o(456));if((c._pendingVisibility&2)!==0){var g=Un(d,2);g!==null&&(c._pendingVisibility&=-3,ft(g,d,2))}}};return e.stateNode=c,e}function sc(e,t,a){return e=Ut(6,e,null,t),e.lanes=a,e}function oc(e,t,a){return t=Ut(4,e.children!==null?e.children:[],e.key,t),t.lanes=a,t.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},t}function Sn(e){e.flags|=4}function Pp(e,t){if(t.type!=="stylesheet"||(t.state.loading&4)!==0)e.flags&=-16777217;else if(e.flags|=16777216,!Th(t)){if(t=Ot.current,t!==null&&((we&4194176)===we?tn!==null:(we&62914560)!==we&&(we&536870912)===0||t!==tn))throw er=po,sf;e.flags|=8192}}function Hl(e,t){t!==null&&(e.flags|=4),e.flags&16384&&(t=e.tag!==22?sd():536870912,e.lanes|=t,pi|=t)}function xr(e,t){if(!je)switch(e.tailMode){case"hidden":t=e.tail;for(var a=null;t!==null;)t.alternate!==null&&(a=t),t=t.sibling;a===null?e.tail=null:a.sibling=null;break;case"collapsed":a=e.tail;for(var r=null;a!==null;)a.alternate!==null&&(r=a),a=a.sibling;r===null?t||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function Be(e){var t=e.alternate!==null&&e.alternate.child===e.child,a=0,r=0;if(t)for(var c=e.child;c!==null;)a|=c.lanes|c.childLanes,r|=c.subtreeFlags&31457280,r|=c.flags&31457280,c.return=e,c=c.sibling;else for(c=e.child;c!==null;)a|=c.lanes|c.childLanes,r|=c.subtreeFlags,r|=c.flags,c.return=e,c=c.sibling;return e.subtreeFlags|=r,e.childLanes=a,t}function jy(e,t,a){var r=t.pendingProps;switch(uo(t),t.tag){case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return Be(t),null;case 1:return Be(t),null;case 3:return a=t.stateNode,r=null,e!==null&&(r=e.memoizedState.cache),t.memoizedState.cache!==r&&(t.flags|=2048),yn($e),qa(),a.pendingContext&&(a.context=a.pendingContext,a.pendingContext=null),(e===null||e.child===null)&&(Ki(t)?Sn(t):e===null||e.memoizedState.isDehydrated&&(t.flags&256)===0||(t.flags|=1024,Qt!==null&&(gc(Qt),Qt=null))),Be(t),null;case 26:return a=t.memoizedState,e===null?(Sn(t),a!==null?(Be(t),Pp(t,a)):(Be(t),t.flags&=-16777217)):a?a!==e.memoizedState?(Sn(t),Be(t),Pp(t,a)):(Be(t),t.flags&=-16777217):(e.memoizedProps!==r&&Sn(t),Be(t),t.flags&=-16777217),null;case 27:Jr(t),a=Mn.current;var c=t.type;if(e!==null&&t.stateNode!=null)e.memoizedProps!==r&&Sn(t);else{if(!r){if(t.stateNode===null)throw Error(o(166));return Be(t),null}e=Wt.current,Ki(t)?rf(t):(e=vh(c,r,a),t.stateNode=e,Sn(t))}return Be(t),null;case 5:if(Jr(t),a=t.type,e!==null&&t.stateNode!=null)e.memoizedProps!==r&&Sn(t);else{if(!r){if(t.stateNode===null)throw Error(o(166));return Be(t),null}if(e=Wt.current,Ki(t))rf(t);else{switch(c=Kl(Mn.current),e){case 1:e=c.createElementNS("http://www.w3.org/2000/svg",a);break;case 2:e=c.createElementNS("http://www.w3.org/1998/Math/MathML",a);break;default:switch(a){case"svg":e=c.createElementNS("http://www.w3.org/2000/svg",a);break;case"math":e=c.createElementNS("http://www.w3.org/1998/Math/MathML",a);break;case"script":e=c.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild);break;case"select":e=typeof r.is=="string"?c.createElement("select",{is:r.is}):c.createElement("select"),r.multiple?e.multiple=!0:r.size&&(e.size=r.size);break;default:e=typeof r.is=="string"?c.createElement(a,{is:r.is}):c.createElement(a)}}e[lt]=t,e[ht]=r;e:for(c=t.child;c!==null;){if(c.tag===5||c.tag===6)e.appendChild(c.stateNode);else if(c.tag!==4&&c.tag!==27&&c.child!==null){c.child.return=c,c=c.child;continue}if(c===t)break e;for(;c.sibling===null;){if(c.return===null||c.return===t)break e;c=c.return}c.sibling.return=c.return,c=c.sibling}t.stateNode=e;e:switch(it(e,a,r),a){case"button":case"input":case"select":case"textarea":e=!!r.autoFocus;break e;case"img":e=!0;break e;default:e=!1}e&&Sn(t)}}return Be(t),t.flags&=-16777217,null;case 6:if(e&&t.stateNode!=null)e.memoizedProps!==r&&Sn(t);else{if(typeof r!="string"&&t.stateNode===null)throw Error(o(166));if(e=Mn.current,Ki(t)){if(e=t.stateNode,a=t.memoizedProps,r=null,c=dt,c!==null)switch(c.tag){case 27:case 5:r=c.memoizedProps}e[lt]=t,e=!!(e.nodeValue===a||r!==null&&r.suppressHydrationWarning===!0||hh(e.nodeValue,a)),e||_a(t)}else e=Kl(e).createTextNode(r),e[lt]=t,t.stateNode=e}return Be(t),null;case 13:if(r=t.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(c=Ki(t),r!==null&&r.dehydrated!==null){if(e===null){if(!c)throw Error(o(318));if(c=t.memoizedState,c=c!==null?c.dehydrated:null,!c)throw Error(o(317));c[lt]=t}else Ji(),(t.flags&128)===0&&(t.memoizedState=null),t.flags|=4;Be(t),c=!1}else Qt!==null&&(gc(Qt),Qt=null),c=!0;if(!c)return t.flags&256?(hn(t),t):(hn(t),null)}if(hn(t),(t.flags&128)!==0)return t.lanes=a,t;if(a=r!==null,e=e!==null&&e.memoizedState!==null,a){r=t.child,c=null,r.alternate!==null&&r.alternate.memoizedState!==null&&r.alternate.memoizedState.cachePool!==null&&(c=r.alternate.memoizedState.cachePool.pool);var d=null;r.memoizedState!==null&&r.memoizedState.cachePool!==null&&(d=r.memoizedState.cachePool.pool),d!==c&&(r.flags|=2048)}return a!==e&&a&&(t.child.flags|=8192),Hl(t,t.updateQueue),Be(t),null;case 4:return qa(),e===null&&kc(t.stateNode.containerInfo),Be(t),null;case 10:return yn(t.type),Be(t),null;case 19:if(Ve(Xe),c=t.memoizedState,c===null)return Be(t),null;if(r=(t.flags&128)!==0,d=c.rendering,d===null)if(r)xr(c,!1);else{if(qe!==0||e!==null&&(e.flags&128)!==0)for(e=t.child;e!==null;){if(d=Sl(e),d!==null){for(t.flags|=128,xr(c,!1),e=d.updateQueue,t.updateQueue=e,Hl(t,e),t.subtreeFlags=0,e=a,a=t.child;a!==null;)Fp(a,e),a=a.sibling;return Me(Xe,Xe.current&1|2),t.child}e=e.sibling}c.tail!==null&&It()>ql&&(t.flags|=128,r=!0,xr(c,!1),t.lanes=4194304)}else{if(!r)if(e=Sl(d),e!==null){if(t.flags|=128,r=!0,e=e.updateQueue,t.updateQueue=e,Hl(t,e),xr(c,!0),c.tail===null&&c.tailMode==="hidden"&&!d.alternate&&!je)return Be(t),null}else 2*It()-c.renderingStartTime>ql&&a!==536870912&&(t.flags|=128,r=!0,xr(c,!1),t.lanes=4194304);c.isBackwards?(d.sibling=t.child,t.child=d):(e=c.last,e!==null?e.sibling=d:t.child=d,c.last=d)}return c.tail!==null?(t=c.tail,c.rendering=t,c.tail=t.sibling,c.renderingStartTime=It(),t.sibling=null,e=Xe.current,Me(Xe,r?e&1|2:e&1),t):(Be(t),null);case 22:case 23:return hn(t),mo(),r=t.memoizedState!==null,e!==null?e.memoizedState!==null!==r&&(t.flags|=8192):r&&(t.flags|=8192),r?(a&536870912)!==0&&(t.flags&128)===0&&(Be(t),t.subtreeFlags&6&&(t.flags|=8192)):Be(t),a=t.updateQueue,a!==null&&Hl(t,a.retryQueue),a=null,e!==null&&e.memoizedState!==null&&e.memoizedState.cachePool!==null&&(a=e.memoizedState.cachePool.pool),r=null,t.memoizedState!==null&&t.memoizedState.cachePool!==null&&(r=t.memoizedState.cachePool.pool),r!==a&&(t.flags|=2048),e!==null&&Ve(wa),null;case 24:return a=null,e!==null&&(a=e.memoizedState.cache),t.memoizedState.cache!==a&&(t.flags|=2048),yn($e),Be(t),null;case 25:return null}throw Error(o(156,t.tag))}function Ey(e,t){switch(uo(t),t.tag){case 1:return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 3:return yn($e),qa(),e=t.flags,(e&65536)!==0&&(e&128)===0?(t.flags=e&-65537|128,t):null;case 26:case 27:case 5:return Jr(t),null;case 13:if(hn(t),e=t.memoizedState,e!==null&&e.dehydrated!==null){if(t.alternate===null)throw Error(o(340));Ji()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 19:return Ve(Xe),null;case 4:return qa(),null;case 10:return yn(t.type),null;case 22:case 23:return hn(t),mo(),e!==null&&Ve(wa),e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 24:return yn($e),null;case 25:return null;default:return null}}function Zp(e,t){switch(uo(t),t.tag){case 3:yn($e),qa();break;case 26:case 27:case 5:Jr(t);break;case 4:qa();break;case 13:hn(t);break;case 19:Ve(Xe);break;case 10:yn(t.type);break;case 22:case 23:hn(t),mo(),e!==null&&Ve(wa);break;case 24:yn($e)}}var Ny={getCacheForType:function(e){var t=st($e),a=t.data.get(e);return a===void 0&&(a=e(),t.data.set(e,a)),a}},ky=typeof WeakMap=="function"?WeakMap:Map,Ue=0,ze=null,ve=null,we=0,Re=0,jt=null,wn=!1,fi=!1,cc=!1,jn=0,qe=0,Jn=0,za=0,uc=0,Ht=0,pi=0,yr=null,an=null,dc=!1,fc=0,ql=1/0,Gl=null,Wn=null,Fl=!1,Ra=null,br=0,pc=0,hc=null,vr=0,mc=null;function Et(){if((Ue&2)!==0&&we!==0)return we&-we;if(G.T!==null){var e=ii;return e!==0?e:wc()}return dd()}function Qp(){Ht===0&&(Ht=(we&536870912)===0||je?ld():536870912);var e=Ot.current;return e!==null&&(e.flags|=32),Ht}function ft(e,t,a){(e===ze&&Re===2||e.cancelPendingCommit!==null)&&(hi(e,0),En(e,we,Ht,!1)),Ui(e,a),((Ue&2)===0||e!==ze)&&(e===ze&&((Ue&2)===0&&(za|=a),qe===4&&En(e,we,Ht,!1)),rn(e))}function Yp(e,t,a){if((Ue&6)!==0)throw Error(o(327));var r=!a&&(t&60)===0&&(t&e.expiredLanes)===0||Bi(e,t),c=r?Cy(e,t):bc(e,t,!0),d=r;do{if(c===0){fi&&!r&&En(e,t,0,!1);break}else if(c===6)En(e,t,0,!wn);else{if(a=e.current.alternate,d&&!Ty(a)){c=bc(e,t,!1),d=!1;continue}if(c===2){if(d=t,e.errorRecoveryDisabledLanes&d)var g=0;else g=e.pendingLanes&-536870913,g=g!==0?g:g&536870912?536870912:0;if(g!==0){t=g;e:{var b=e;c=yr;var v=b.current.memoizedState.isDehydrated;if(v&&(hi(b,g).flags|=256),g=bc(b,g,!1),g!==2){if(cc&&!v){b.errorRecoveryDisabledLanes|=d,za|=d,c=4;break e}d=an,an=c,d!==null&&gc(d)}c=g}if(d=!1,c!==2)continue}}if(c===1){hi(e,0),En(e,t,0,!0);break}e:{switch(r=e,c){case 0:case 1:throw Error(o(345));case 4:if((t&4194176)===t){En(r,t,Ht,!wn);break e}break;case 2:an=null;break;case 3:case 5:break;default:throw Error(o(329))}if(r.finishedWork=a,r.finishedLanes=t,(t&62914560)===t&&(d=fc+300-It(),10<d)){if(En(r,t,Ht,!wn),tl(r,0)!==0)break e;r.timeoutHandle=xh(Xp.bind(null,r,a,an,Gl,dc,t,Ht,za,pi,wn,2,-0,0),d);break e}Xp(r,a,an,Gl,dc,t,Ht,za,pi,wn,0,-0,0)}}break}while(!0);rn(e)}function gc(e){an===null?an=e:an.push.apply(an,e)}function Xp(e,t,a,r,c,d,g,b,v,T,L,q,z){var O=t.subtreeFlags;if((O&8192||(O&16785408)===16785408)&&(Nr={stylesheets:null,count:0,unsuspend:cb},Up(t),t=db(),t!==null)){e.cancelPendingCommit=t(th.bind(null,e,a,r,c,g,b,v,1,q,z)),En(e,d,g,!T);return}th(e,a,r,c,g,b,v,L,q,z)}function Ty(e){for(var t=e;;){var a=t.tag;if((a===0||a===11||a===15)&&t.flags&16384&&(a=t.updateQueue,a!==null&&(a=a.stores,a!==null)))for(var r=0;r<a.length;r++){var c=a[r],d=c.getSnapshot;c=c.value;try{if(!_t(d(),c))return!1}catch{return!1}}if(a=t.child,t.subtreeFlags&16384&&a!==null)a.return=t,t=a;else{if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return!0;t=t.return}t.sibling.return=t.return,t=t.sibling}}return!0}function En(e,t,a,r){t&=~uc,t&=~za,e.suspendedLanes|=t,e.pingedLanes&=~t,r&&(e.warmLanes|=t),r=e.expirationTimes;for(var c=t;0<c;){var d=31-vt(c),g=1<<d;r[d]=-1,c&=~g}a!==0&&od(e,a,t)}function Vl(){return(Ue&6)===0?(_r(0),!1):!0}function xc(){if(ve!==null){if(Re===0)var e=ve.return;else e=ve,xn=Ta=null,wo(e),ni=null,tr=0,e=ve;for(;e!==null;)Zp(e.alternate,e),e=e.return;ve=null}}function hi(e,t){e.finishedWork=null,e.finishedLanes=0;var a=e.timeoutHandle;a!==-1&&(e.timeoutHandle=-1,Yy(a)),a=e.cancelPendingCommit,a!==null&&(e.cancelPendingCommit=null,a()),xc(),ze=e,ve=a=Kn(e.current,null),we=t,Re=0,jt=null,wn=!1,fi=Bi(e,t),cc=!1,pi=Ht=uc=za=Jn=qe=0,an=yr=null,dc=!1,(t&8)!==0&&(t|=t&32);var r=e.entangledLanes;if(r!==0)for(e=e.entanglements,r&=t;0<r;){var c=31-vt(r),d=1<<c;t|=e[c],r&=~d}return jn=t,pl(),a}function $p(e,t){xe=null,G.H=nn,t===Ii?(t=uf(),Re=3):t===sf?(t=uf(),Re=4):Re=t===op?8:t!==null&&typeof t=="object"&&typeof t.then=="function"?6:1,jt=t,ve===null&&(qe=1,Rl(e,zt(t,e.current)))}function Kp(){var e=G.H;return G.H=nn,e===null?nn:e}function Jp(){var e=G.A;return G.A=Ny,e}function yc(){qe=4,wn||(we&4194176)!==we&&Ot.current!==null||(fi=!0),(Jn&134217727)===0&&(za&134217727)===0||ze===null||En(ze,we,Ht,!1)}function bc(e,t,a){var r=Ue;Ue|=2;var c=Kp(),d=Jp();(ze!==e||we!==t)&&(Gl=null,hi(e,t)),t=!1;var g=qe;e:do try{if(Re!==0&&ve!==null){var b=ve,v=jt;switch(Re){case 8:xc(),g=6;break e;case 3:case 2:case 6:Ot.current===null&&(t=!0);var T=Re;if(Re=0,jt=null,mi(e,b,v,T),a&&fi){g=0;break e}break;default:T=Re,Re=0,jt=null,mi(e,b,v,T)}}Ay(),g=qe;break}catch(L){$p(e,L)}while(!0);return t&&e.shellSuspendCounter++,xn=Ta=null,Ue=r,G.H=c,G.A=d,ve===null&&(ze=null,we=0,pl()),g}function Ay(){for(;ve!==null;)Wp(ve)}function Cy(e,t){var a=Ue;Ue|=2;var r=Kp(),c=Jp();ze!==e||we!==t?(Gl=null,ql=It()+500,hi(e,t)):fi=Bi(e,t);e:do try{if(Re!==0&&ve!==null){t=ve;var d=jt;t:switch(Re){case 1:Re=0,jt=null,mi(e,t,d,1);break;case 2:if(of(d)){Re=0,jt=null,Ip(t);break}t=function(){Re===2&&ze===e&&(Re=7),rn(e)},d.then(t,t);break e;case 3:Re=7;break e;case 4:Re=5;break e;case 7:of(d)?(Re=0,jt=null,Ip(t)):(Re=0,jt=null,mi(e,t,d,7));break;case 5:var g=null;switch(ve.tag){case 26:g=ve.memoizedState;case 5:case 27:var b=ve;if(!g||Th(g)){Re=0,jt=null;var v=b.sibling;if(v!==null)ve=v;else{var T=b.return;T!==null?(ve=T,Pl(T)):ve=null}break t}}Re=0,jt=null,mi(e,t,d,5);break;case 6:Re=0,jt=null,mi(e,t,d,6);break;case 8:xc(),qe=6;break e;default:throw Error(o(462))}}Dy();break}catch(L){$p(e,L)}while(!0);return xn=Ta=null,G.H=r,G.A=c,Ue=a,ve!==null?0:(ze=null,we=0,pl(),qe)}function Dy(){for(;ve!==null&&!Ig();)Wp(ve)}function Wp(e){var t=vp(e.alternate,e,jn);e.memoizedProps=e.pendingProps,t===null?Pl(e):ve=t}function Ip(e){var t=e,a=t.alternate;switch(t.tag){case 15:case 0:t=hp(a,t,t.pendingProps,t.type,void 0,we);break;case 11:t=hp(a,t,t.pendingProps,t.type.render,t.ref,we);break;case 5:wo(t);default:Zp(a,t),t=ve=Fp(t,jn),t=vp(a,t,jn)}e.memoizedProps=e.pendingProps,t===null?Pl(e):ve=t}function mi(e,t,a,r){xn=Ta=null,wo(t),ni=null,tr=0;var c=t.return;try{if(by(e,c,t,a,we)){qe=1,Rl(e,zt(a,e.current)),ve=null;return}}catch(d){if(c!==null)throw ve=c,d;qe=1,Rl(e,zt(a,e.current)),ve=null;return}t.flags&32768?(je||r===1?e=!0:fi||(we&536870912)!==0?e=!1:(wn=e=!0,(r===2||r===3||r===6)&&(r=Ot.current,r!==null&&r.tag===13&&(r.flags|=16384))),eh(t,e)):Pl(t)}function Pl(e){var t=e;do{if((t.flags&32768)!==0){eh(t,wn);return}e=t.return;var a=jy(t.alternate,t,jn);if(a!==null){ve=a;return}if(t=t.sibling,t!==null){ve=t;return}ve=t=e}while(t!==null);qe===0&&(qe=5)}function eh(e,t){do{var a=Ey(e.alternate,e);if(a!==null){a.flags&=32767,ve=a;return}if(a=e.return,a!==null&&(a.flags|=32768,a.subtreeFlags=0,a.deletions=null),!t&&(e=e.sibling,e!==null)){ve=e;return}ve=e=a}while(e!==null);qe=6,ve=null}function th(e,t,a,r,c,d,g,b,v,T){var L=G.T,q=Y.p;try{Y.p=2,G.T=null,zy(e,t,a,r,q,c,d,g,b,v,T)}finally{G.T=L,Y.p=q}}function zy(e,t,a,r,c,d,g,b){do gi();while(Ra!==null);if((Ue&6)!==0)throw Error(o(327));var v=e.finishedWork;if(r=e.finishedLanes,v===null)return null;if(e.finishedWork=null,e.finishedLanes=0,v===e.current)throw Error(o(177));e.callbackNode=null,e.callbackPriority=0,e.cancelPendingCommit=null;var T=v.lanes|v.childLanes;if(T|=so,ux(e,r,T,d,g,b),e===ze&&(ve=ze=null,we=0),(v.subtreeFlags&10256)===0&&(v.flags&10256)===0||Fl||(Fl=!0,pc=T,hc=a,Ly(Wr,function(){return gi(),null})),a=(v.flags&15990)!==0,(v.subtreeFlags&15990)!==0||a?(a=G.T,G.T=null,d=Y.p,Y.p=2,g=Ue,Ue|=4,_y(e,v),Op(v,e),ny(Dc,e.containerInfo),ns=!!Cc,Dc=Cc=null,e.current=v,Dp(e,v.alternate,v),ex(),Ue=g,Y.p=d,G.T=a):e.current=v,Fl?(Fl=!1,Ra=e,br=r):nh(e,T),T=e.pendingLanes,T===0&&(Wn=null),rx(v.stateNode),rn(e),t!==null)for(c=e.onRecoverableError,v=0;v<t.length;v++)T=t[v],c(T.value,{componentStack:T.stack});return(br&3)!==0&&gi(),T=e.pendingLanes,(r&4194218)!==0&&(T&42)!==0?e===mc?vr++:(vr=0,mc=e):vr=0,_r(0),null}function nh(e,t){(e.pooledCacheLanes&=t)===0&&(t=e.pooledCache,t!=null&&(e.pooledCache=null,ar(t)))}function gi(){if(Ra!==null){var e=Ra,t=pc;pc=0;var a=ud(br),r=G.T,c=Y.p;try{if(Y.p=32>a?32:a,G.T=null,Ra===null)var d=!1;else{a=hc,hc=null;var g=Ra,b=br;if(Ra=null,br=0,(Ue&6)!==0)throw Error(o(331));var v=Ue;if(Ue|=4,qp(g.current),Bp(g,g.current,b,a),Ue=v,_r(0,!1),bt&&typeof bt.onPostCommitFiberRoot=="function")try{bt.onPostCommitFiberRoot(Li,g)}catch{}d=!0}return d}finally{Y.p=c,G.T=r,nh(e,t)}}return!1}function ah(e,t,a){t=zt(a,t),t=Bo(e.stateNode,t,2),e=Qn(e,t,2),e!==null&&(Ui(e,2),rn(e))}function De(e,t,a){if(e.tag===3)ah(e,e,a);else for(;t!==null;){if(t.tag===3){ah(t,e,a);break}else if(t.tag===1){var r=t.stateNode;if(typeof t.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(Wn===null||!Wn.has(r))){e=zt(a,e),a=lp(2),r=Qn(t,a,2),r!==null&&(sp(a,r,t,e),Ui(r,2),rn(r));break}}t=t.return}}function vc(e,t,a){var r=e.pingCache;if(r===null){r=e.pingCache=new ky;var c=new Set;r.set(t,c)}else c=r.get(t),c===void 0&&(c=new Set,r.set(t,c));c.has(a)||(cc=!0,c.add(a),e=Ry.bind(null,e,t,a),t.then(e,e))}function Ry(e,t,a){var r=e.pingCache;r!==null&&r.delete(t),e.pingedLanes|=e.suspendedLanes&a,e.warmLanes&=~a,ze===e&&(we&a)===a&&(qe===4||qe===3&&(we&62914560)===we&&300>It()-fc?(Ue&2)===0&&hi(e,0):uc|=a,pi===we&&(pi=0)),rn(e)}function ih(e,t){t===0&&(t=sd()),e=Un(e,t),e!==null&&(Ui(e,t),rn(e))}function My(e){var t=e.memoizedState,a=0;t!==null&&(a=t.retryLane),ih(e,a)}function Oy(e,t){var a=0;switch(e.tag){case 13:var r=e.stateNode,c=e.memoizedState;c!==null&&(a=c.retryLane);break;case 19:r=e.stateNode;break;case 22:r=e.stateNode._retryCache;break;default:throw Error(o(314))}r!==null&&r.delete(t),ih(e,a)}function Ly(e,t){return Bs(e,t)}var Zl=null,xi=null,_c=!1,Ql=!1,Sc=!1,Ma=0;function rn(e){e!==xi&&e.next===null&&(xi===null?Zl=xi=e:xi=xi.next=e),Ql=!0,_c||(_c=!0,Uy(By))}function _r(e,t){if(!Sc&&Ql){Sc=!0;do for(var a=!1,r=Zl;r!==null;){if(e!==0){var c=r.pendingLanes;if(c===0)var d=0;else{var g=r.suspendedLanes,b=r.pingedLanes;d=(1<<31-vt(42|e)+1)-1,d&=c&~(g&~b),d=d&201326677?d&201326677|1:d?d|2:0}d!==0&&(a=!0,sh(r,d))}else d=we,d=tl(r,r===ze?d:0),(d&3)===0||Bi(r,d)||(a=!0,sh(r,d));r=r.next}while(a);Sc=!1}}function By(){Ql=_c=!1;var e=0;Ma!==0&&(Qy()&&(e=Ma),Ma=0);for(var t=It(),a=null,r=Zl;r!==null;){var c=r.next,d=rh(r,t);d===0?(r.next=null,a===null?Zl=c:a.next=c,c===null&&(xi=a)):(a=r,(e!==0||(d&3)!==0)&&(Ql=!0)),r=c}_r(e)}function rh(e,t){for(var a=e.suspendedLanes,r=e.pingedLanes,c=e.expirationTimes,d=e.pendingLanes&-62914561;0<d;){var g=31-vt(d),b=1<<g,v=c[g];v===-1?((b&a)===0||(b&r)!==0)&&(c[g]=cx(b,t)):v<=t&&(e.expiredLanes|=b),d&=~b}if(t=ze,a=we,a=tl(e,e===t?a:0),r=e.callbackNode,a===0||e===t&&Re===2||e.cancelPendingCommit!==null)return r!==null&&r!==null&&Us(r),e.callbackNode=null,e.callbackPriority=0;if((a&3)===0||Bi(e,a)){if(t=a&-a,t===e.callbackPriority)return t;switch(r!==null&&Us(r),ud(a)){case 2:case 8:a=id;break;case 32:a=Wr;break;case 268435456:a=rd;break;default:a=Wr}return r=lh.bind(null,e),a=Bs(a,r),e.callbackPriority=t,e.callbackNode=a,t}return r!==null&&r!==null&&Us(r),e.callbackPriority=2,e.callbackNode=null,2}function lh(e,t){var a=e.callbackNode;if(gi()&&e.callbackNode!==a)return null;var r=we;return r=tl(e,e===ze?r:0),r===0?null:(Yp(e,r,t),rh(e,It()),e.callbackNode!=null&&e.callbackNode===a?lh.bind(null,e):null)}function sh(e,t){if(gi())return null;Yp(e,t,!0)}function Uy(e){Xy(function(){(Ue&6)!==0?Bs(ad,e):e()})}function wc(){return Ma===0&&(Ma=ld()),Ma}function oh(e){return e==null||typeof e=="symbol"||typeof e=="boolean"?null:typeof e=="function"?e:ll(""+e)}function ch(e,t){var a=t.ownerDocument.createElement("input");return a.name=t.name,a.value=t.value,e.id&&a.setAttribute("form",e.id),t.parentNode.insertBefore(a,t),e=new FormData(e),a.parentNode.removeChild(a),e}function Hy(e,t,a,r,c){if(t==="submit"&&a&&a.stateNode===c){var d=oh((c[ht]||null).action),g=r.submitter;g&&(t=(t=g[ht]||null)?oh(t.formAction):g.getAttribute("formAction"),t!==null&&(d=t,g=null));var b=new ul("action","action",null,r,c);e.push({event:b,listeners:[{instance:null,listener:function(){if(r.defaultPrevented){if(Ma!==0){var v=g?ch(c,g):new FormData(c);zo(a,{pending:!0,data:v,method:c.method,action:d},null,v)}}else typeof d=="function"&&(b.preventDefault(),v=g?ch(c,g):new FormData(c),zo(a,{pending:!0,data:v,method:c.method,action:d},d,v))},currentTarget:c}]})}}for(var jc=0;jc<ef.length;jc++){var Ec=ef[jc],qy=Ec.toLowerCase(),Gy=Ec[0].toUpperCase()+Ec.slice(1);Zt(qy,"on"+Gy)}Zt($d,"onAnimationEnd"),Zt(Kd,"onAnimationIteration"),Zt(Jd,"onAnimationStart"),Zt("dblclick","onDoubleClick"),Zt("focusin","onFocus"),Zt("focusout","onBlur"),Zt(iy,"onTransitionRun"),Zt(ry,"onTransitionStart"),Zt(ly,"onTransitionCancel"),Zt(Wd,"onTransitionEnd"),Pa("onMouseEnter",["mouseout","mouseover"]),Pa("onMouseLeave",["mouseout","mouseover"]),Pa("onPointerEnter",["pointerout","pointerover"]),Pa("onPointerLeave",["pointerout","pointerover"]),ma("onChange","change click focusin focusout input keydown keyup selectionchange".split(" ")),ma("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" ")),ma("onBeforeInput",["compositionend","keypress","textInput","paste"]),ma("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" ")),ma("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" ")),ma("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var Sr="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),Fy=new Set("beforetoggle cancel close invalid load scroll scrollend toggle".split(" ").concat(Sr));function uh(e,t){t=(t&4)!==0;for(var a=0;a<e.length;a++){var r=e[a],c=r.event;r=r.listeners;e:{var d=void 0;if(t)for(var g=r.length-1;0<=g;g--){var b=r[g],v=b.instance,T=b.currentTarget;if(b=b.listener,v!==d&&c.isPropagationStopped())break e;d=b,c.currentTarget=T;try{d(c)}catch(L){zl(L)}c.currentTarget=null,d=v}else for(g=0;g<r.length;g++){if(b=r[g],v=b.instance,T=b.currentTarget,b=b.listener,v!==d&&c.isPropagationStopped())break e;d=b,c.currentTarget=T;try{d(c)}catch(L){zl(L)}c.currentTarget=null,d=v}}}}function _e(e,t){var a=t[qs];a===void 0&&(a=t[qs]=new Set);var r=e+"__bubble";a.has(r)||(dh(t,e,2,!1),a.add(r))}function Nc(e,t,a){var r=0;t&&(r|=4),dh(a,e,r,t)}var Yl="_reactListening"+Math.random().toString(36).slice(2);function kc(e){if(!e[Yl]){e[Yl]=!0,pd.forEach(function(a){a!=="selectionchange"&&(Fy.has(a)||Nc(a,!1,e),Nc(a,!0,e))});var t=e.nodeType===9?e:e.ownerDocument;t===null||t[Yl]||(t[Yl]=!0,Nc("selectionchange",!1,t))}}function dh(e,t,a,r){switch(Mh(t)){case 2:var c=hb;break;case 8:c=mb;break;default:c=qc}a=c.bind(null,t,a,e),c=void 0,!Xs||t!=="touchstart"&&t!=="touchmove"&&t!=="wheel"||(c=!0),r?c!==void 0?e.addEventListener(t,a,{capture:!0,passive:c}):e.addEventListener(t,a,!0):c!==void 0?e.addEventListener(t,a,{passive:c}):e.addEventListener(t,a,!1)}function Tc(e,t,a,r,c){var d=r;if((t&1)===0&&(t&2)===0&&r!==null)e:for(;;){if(r===null)return;var g=r.tag;if(g===3||g===4){var b=r.stateNode.containerInfo;if(b===c||b.nodeType===8&&b.parentNode===c)break;if(g===4)for(g=r.return;g!==null;){var v=g.tag;if((v===3||v===4)&&(v=g.stateNode.containerInfo,v===c||v.nodeType===8&&v.parentNode===c))return;g=g.return}for(;b!==null;){if(g=ha(b),g===null)return;if(v=g.tag,v===5||v===6||v===26||v===27){r=d=g;continue e}b=b.parentNode}}r=r.return}Ed(function(){var T=d,L=Qs(a),q=[];e:{var z=Id.get(e);if(z!==void 0){var O=ul,ne=e;switch(e){case"keypress":if(ol(a)===0)break e;case"keydown":case"keyup":O=Ox;break;case"focusin":ne="focus",O=Ws;break;case"focusout":ne="blur",O=Ws;break;case"beforeblur":case"afterblur":O=Ws;break;case"click":if(a.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":O=Td;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":O=wx;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":O=Ux;break;case $d:case Kd:case Jd:O=Nx;break;case Wd:O=qx;break;case"scroll":case"scrollend":O=_x;break;case"wheel":O=Fx;break;case"copy":case"cut":case"paste":O=Tx;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":O=Cd;break;case"toggle":case"beforetoggle":O=Px}var pe=(t&4)!==0,Ge=!pe&&(e==="scroll"||e==="scrollend"),A=pe?z!==null?z+"Capture":null:z;pe=[];for(var N=T,C;N!==null;){var U=N;if(C=U.stateNode,U=U.tag,U!==5&&U!==26&&U!==27||C===null||A===null||(U=Gi(N,A),U!=null&&pe.push(wr(N,U,C))),Ge)break;N=N.return}0<pe.length&&(z=new O(z,ne,null,a,L),q.push({event:z,listeners:pe}))}}if((t&7)===0){e:{if(z=e==="mouseover"||e==="pointerover",O=e==="mouseout"||e==="pointerout",z&&a!==Zs&&(ne=a.relatedTarget||a.fromElement)&&(ha(ne)||ne[Ga]))break e;if((O||z)&&(z=L.window===L?L:(z=L.ownerDocument)?z.defaultView||z.parentWindow:window,O?(ne=a.relatedTarget||a.toElement,O=T,ne=ne?ha(ne):null,ne!==null&&(Ge=se(ne),pe=ne.tag,ne!==Ge||pe!==5&&pe!==27&&pe!==6)&&(ne=null)):(O=null,ne=T),O!==ne)){if(pe=Td,U="onMouseLeave",A="onMouseEnter",N="mouse",(e==="pointerout"||e==="pointerover")&&(pe=Cd,U="onPointerLeave",A="onPointerEnter",N="pointer"),Ge=O==null?z:qi(O),C=ne==null?z:qi(ne),z=new pe(U,N+"leave",O,a,L),z.target=Ge,z.relatedTarget=C,U=null,ha(L)===T&&(pe=new pe(A,N+"enter",ne,a,L),pe.target=C,pe.relatedTarget=Ge,U=pe),Ge=U,O&&ne)t:{for(pe=O,A=ne,N=0,C=pe;C;C=yi(C))N++;for(C=0,U=A;U;U=yi(U))C++;for(;0<N-C;)pe=yi(pe),N--;for(;0<C-N;)A=yi(A),C--;for(;N--;){if(pe===A||A!==null&&pe===A.alternate)break t;pe=yi(pe),A=yi(A)}pe=null}else pe=null;O!==null&&fh(q,z,O,pe,!1),ne!==null&&Ge!==null&&fh(q,Ge,ne,pe,!0)}}e:{if(z=T?qi(T):window,O=z.nodeName&&z.nodeName.toLowerCase(),O==="select"||O==="input"&&z.type==="file")var I=Ud;else if(Ld(z))if(Hd)I=ey;else{I=Wx;var ye=Jx}else O=z.nodeName,!O||O.toLowerCase()!=="input"||z.type!=="checkbox"&&z.type!=="radio"?T&&Ps(T.elementType)&&(I=Ud):I=Ix;if(I&&(I=I(e,T))){Bd(q,I,a,L);break e}ye&&ye(e,z,T),e==="focusout"&&T&&z.type==="number"&&T.memoizedProps.value!=null&&Vs(z,"number",z.value)}switch(ye=T?qi(T):window,e){case"focusin":(Ld(ye)||ye.contentEditable==="true")&&(Ka=ye,io=T,$i=null);break;case"focusout":$i=io=Ka=null;break;case"mousedown":ro=!0;break;case"contextmenu":case"mouseup":case"dragend":ro=!1,Yd(q,a,L);break;case"selectionchange":if(ay)break;case"keydown":case"keyup":Yd(q,a,L)}var ae;if(eo)e:{switch(e){case"compositionstart":var oe="onCompositionStart";break e;case"compositionend":oe="onCompositionEnd";break e;case"compositionupdate":oe="onCompositionUpdate";break e}oe=void 0}else $a?Md(e,a)&&(oe="onCompositionEnd"):e==="keydown"&&a.keyCode===229&&(oe="onCompositionStart");oe&&(Dd&&a.locale!=="ko"&&($a||oe!=="onCompositionStart"?oe==="onCompositionEnd"&&$a&&(ae=Nd()):(Bn=L,$s="value"in Bn?Bn.value:Bn.textContent,$a=!0)),ye=Xl(T,oe),0<ye.length&&(oe=new Ad(oe,e,null,a,L),q.push({event:oe,listeners:ye}),ae?oe.data=ae:(ae=Od(a),ae!==null&&(oe.data=ae)))),(ae=Qx?Yx(e,a):Xx(e,a))&&(oe=Xl(T,"onBeforeInput"),0<oe.length&&(ye=new Ad("onBeforeInput","beforeinput",null,a,L),q.push({event:ye,listeners:oe}),ye.data=ae)),Hy(q,e,T,a,L)}uh(q,t)})}function wr(e,t,a){return{instance:e,listener:t,currentTarget:a}}function Xl(e,t){for(var a=t+"Capture",r=[];e!==null;){var c=e,d=c.stateNode;c=c.tag,c!==5&&c!==26&&c!==27||d===null||(c=Gi(e,a),c!=null&&r.unshift(wr(e,c,d)),c=Gi(e,t),c!=null&&r.push(wr(e,c,d))),e=e.return}return r}function yi(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5&&e.tag!==27);return e||null}function fh(e,t,a,r,c){for(var d=t._reactName,g=[];a!==null&&a!==r;){var b=a,v=b.alternate,T=b.stateNode;if(b=b.tag,v!==null&&v===r)break;b!==5&&b!==26&&b!==27||T===null||(v=T,c?(T=Gi(a,d),T!=null&&g.unshift(wr(a,T,v))):c||(T=Gi(a,d),T!=null&&g.push(wr(a,T,v)))),a=a.return}g.length!==0&&e.push({event:t,listeners:g})}var Vy=/\r\n?/g,Py=/\u0000|\uFFFD/g;function ph(e){return(typeof e=="string"?e:""+e).replace(Vy,`
`).replace(Py,"")}function hh(e,t){return t=ph(t),ph(e)===t}function $l(){}function Ce(e,t,a,r,c,d){switch(a){case"children":typeof r=="string"?t==="body"||t==="textarea"&&r===""||Qa(e,r):(typeof r=="number"||typeof r=="bigint")&&t!=="body"&&Qa(e,""+r);break;case"className":al(e,"class",r);break;case"tabIndex":al(e,"tabindex",r);break;case"dir":case"role":case"viewBox":case"width":case"height":al(e,a,r);break;case"style":wd(e,r,d);break;case"data":if(t!=="object"){al(e,"data",r);break}case"src":case"href":if(r===""&&(t!=="a"||a!=="href")){e.removeAttribute(a);break}if(r==null||typeof r=="function"||typeof r=="symbol"||typeof r=="boolean"){e.removeAttribute(a);break}r=ll(""+r),e.setAttribute(a,r);break;case"action":case"formAction":if(typeof r=="function"){e.setAttribute(a,"javascript:throw new Error('A React form was unexpectedly submitted. If you called form.submit() manually, consider using form.requestSubmit() instead. If you\\'re trying to use event.stopPropagation() in a submit event handler, consider also calling event.preventDefault().')");break}else typeof d=="function"&&(a==="formAction"?(t!=="input"&&Ce(e,t,"name",c.name,c,null),Ce(e,t,"formEncType",c.formEncType,c,null),Ce(e,t,"formMethod",c.formMethod,c,null),Ce(e,t,"formTarget",c.formTarget,c,null)):(Ce(e,t,"encType",c.encType,c,null),Ce(e,t,"method",c.method,c,null),Ce(e,t,"target",c.target,c,null)));if(r==null||typeof r=="symbol"||typeof r=="boolean"){e.removeAttribute(a);break}r=ll(""+r),e.setAttribute(a,r);break;case"onClick":r!=null&&(e.onclick=$l);break;case"onScroll":r!=null&&_e("scroll",e);break;case"onScrollEnd":r!=null&&_e("scrollend",e);break;case"dangerouslySetInnerHTML":if(r!=null){if(typeof r!="object"||!("__html"in r))throw Error(o(61));if(a=r.__html,a!=null){if(c.children!=null)throw Error(o(60));e.innerHTML=a}}break;case"multiple":e.multiple=r&&typeof r!="function"&&typeof r!="symbol";break;case"muted":e.muted=r&&typeof r!="function"&&typeof r!="symbol";break;case"suppressContentEditableWarning":case"suppressHydrationWarning":case"defaultValue":case"defaultChecked":case"innerHTML":case"ref":break;case"autoFocus":break;case"xlinkHref":if(r==null||typeof r=="function"||typeof r=="boolean"||typeof r=="symbol"){e.removeAttribute("xlink:href");break}a=ll(""+r),e.setAttributeNS("http://www.w3.org/1999/xlink","xlink:href",a);break;case"contentEditable":case"spellCheck":case"draggable":case"value":case"autoReverse":case"externalResourcesRequired":case"focusable":case"preserveAlpha":r!=null&&typeof r!="function"&&typeof r!="symbol"?e.setAttribute(a,""+r):e.removeAttribute(a);break;case"inert":case"allowFullScreen":case"async":case"autoPlay":case"controls":case"default":case"defer":case"disabled":case"disablePictureInPicture":case"disableRemotePlayback":case"formNoValidate":case"hidden":case"loop":case"noModule":case"noValidate":case"open":case"playsInline":case"readOnly":case"required":case"reversed":case"scoped":case"seamless":case"itemScope":r&&typeof r!="function"&&typeof r!="symbol"?e.setAttribute(a,""):e.removeAttribute(a);break;case"capture":case"download":r===!0?e.setAttribute(a,""):r!==!1&&r!=null&&typeof r!="function"&&typeof r!="symbol"?e.setAttribute(a,r):e.removeAttribute(a);break;case"cols":case"rows":case"size":case"span":r!=null&&typeof r!="function"&&typeof r!="symbol"&&!isNaN(r)&&1<=r?e.setAttribute(a,r):e.removeAttribute(a);break;case"rowSpan":case"start":r==null||typeof r=="function"||typeof r=="symbol"||isNaN(r)?e.removeAttribute(a):e.setAttribute(a,r);break;case"popover":_e("beforetoggle",e),_e("toggle",e),nl(e,"popover",r);break;case"xlinkActuate":dn(e,"http://www.w3.org/1999/xlink","xlink:actuate",r);break;case"xlinkArcrole":dn(e,"http://www.w3.org/1999/xlink","xlink:arcrole",r);break;case"xlinkRole":dn(e,"http://www.w3.org/1999/xlink","xlink:role",r);break;case"xlinkShow":dn(e,"http://www.w3.org/1999/xlink","xlink:show",r);break;case"xlinkTitle":dn(e,"http://www.w3.org/1999/xlink","xlink:title",r);break;case"xlinkType":dn(e,"http://www.w3.org/1999/xlink","xlink:type",r);break;case"xmlBase":dn(e,"http://www.w3.org/XML/1998/namespace","xml:base",r);break;case"xmlLang":dn(e,"http://www.w3.org/XML/1998/namespace","xml:lang",r);break;case"xmlSpace":dn(e,"http://www.w3.org/XML/1998/namespace","xml:space",r);break;case"is":nl(e,"is",r);break;case"innerText":case"textContent":break;default:(!(2<a.length)||a[0]!=="o"&&a[0]!=="O"||a[1]!=="n"&&a[1]!=="N")&&(a=bx.get(a)||a,nl(e,a,r))}}function Ac(e,t,a,r,c,d){switch(a){case"style":wd(e,r,d);break;case"dangerouslySetInnerHTML":if(r!=null){if(typeof r!="object"||!("__html"in r))throw Error(o(61));if(a=r.__html,a!=null){if(c.children!=null)throw Error(o(60));e.innerHTML=a}}break;case"children":typeof r=="string"?Qa(e,r):(typeof r=="number"||typeof r=="bigint")&&Qa(e,""+r);break;case"onScroll":r!=null&&_e("scroll",e);break;case"onScrollEnd":r!=null&&_e("scrollend",e);break;case"onClick":r!=null&&(e.onclick=$l);break;case"suppressContentEditableWarning":case"suppressHydrationWarning":case"innerHTML":case"ref":break;case"innerText":case"textContent":break;default:if(!hd.hasOwnProperty(a))e:{if(a[0]==="o"&&a[1]==="n"&&(c=a.endsWith("Capture"),t=a.slice(2,c?a.length-7:void 0),d=e[ht]||null,d=d!=null?d[a]:null,typeof d=="function"&&e.removeEventListener(t,d,c),typeof r=="function")){typeof d!="function"&&d!==null&&(a in e?e[a]=null:e.hasAttribute(a)&&e.removeAttribute(a)),e.addEventListener(t,r,c);break e}a in e?e[a]=r:r===!0?e.setAttribute(a,""):nl(e,a,r)}}}function it(e,t,a){switch(t){case"div":case"span":case"svg":case"path":case"a":case"g":case"p":case"li":break;case"img":_e("error",e),_e("load",e);var r=!1,c=!1,d;for(d in a)if(a.hasOwnProperty(d)){var g=a[d];if(g!=null)switch(d){case"src":r=!0;break;case"srcSet":c=!0;break;case"children":case"dangerouslySetInnerHTML":throw Error(o(137,t));default:Ce(e,t,d,g,a,null)}}c&&Ce(e,t,"srcSet",a.srcSet,a,null),r&&Ce(e,t,"src",a.src,a,null);return;case"input":_e("invalid",e);var b=d=g=c=null,v=null,T=null;for(r in a)if(a.hasOwnProperty(r)){var L=a[r];if(L!=null)switch(r){case"name":c=L;break;case"type":g=L;break;case"checked":v=L;break;case"defaultChecked":T=L;break;case"value":d=L;break;case"defaultValue":b=L;break;case"children":case"dangerouslySetInnerHTML":if(L!=null)throw Error(o(137,t));break;default:Ce(e,t,r,L,a,null)}}bd(e,d,b,v,T,g,c,!1),il(e);return;case"select":_e("invalid",e),r=g=d=null;for(c in a)if(a.hasOwnProperty(c)&&(b=a[c],b!=null))switch(c){case"value":d=b;break;case"defaultValue":g=b;break;case"multiple":r=b;default:Ce(e,t,c,b,a,null)}t=d,a=g,e.multiple=!!r,t!=null?Za(e,!!r,t,!1):a!=null&&Za(e,!!r,a,!0);return;case"textarea":_e("invalid",e),d=c=r=null;for(g in a)if(a.hasOwnProperty(g)&&(b=a[g],b!=null))switch(g){case"value":r=b;break;case"defaultValue":c=b;break;case"children":d=b;break;case"dangerouslySetInnerHTML":if(b!=null)throw Error(o(91));break;default:Ce(e,t,g,b,a,null)}_d(e,r,c,d),il(e);return;case"option":for(v in a)a.hasOwnProperty(v)&&(r=a[v],r!=null)&&(v==="selected"?e.selected=r&&typeof r!="function"&&typeof r!="symbol":Ce(e,t,v,r,a,null));return;case"dialog":_e("cancel",e),_e("close",e);break;case"iframe":case"object":_e("load",e);break;case"video":case"audio":for(r=0;r<Sr.length;r++)_e(Sr[r],e);break;case"image":_e("error",e),_e("load",e);break;case"details":_e("toggle",e);break;case"embed":case"source":case"link":_e("error",e),_e("load",e);case"area":case"base":case"br":case"col":case"hr":case"keygen":case"meta":case"param":case"track":case"wbr":case"menuitem":for(T in a)if(a.hasOwnProperty(T)&&(r=a[T],r!=null))switch(T){case"children":case"dangerouslySetInnerHTML":throw Error(o(137,t));default:Ce(e,t,T,r,a,null)}return;default:if(Ps(t)){for(L in a)a.hasOwnProperty(L)&&(r=a[L],r!==void 0&&Ac(e,t,L,r,a,void 0));return}}for(b in a)a.hasOwnProperty(b)&&(r=a[b],r!=null&&Ce(e,t,b,r,a,null))}function Zy(e,t,a,r){switch(t){case"div":case"span":case"svg":case"path":case"a":case"g":case"p":case"li":break;case"input":var c=null,d=null,g=null,b=null,v=null,T=null,L=null;for(O in a){var q=a[O];if(a.hasOwnProperty(O)&&q!=null)switch(O){case"checked":break;case"value":break;case"defaultValue":v=q;default:r.hasOwnProperty(O)||Ce(e,t,O,null,r,q)}}for(var z in r){var O=r[z];if(q=a[z],r.hasOwnProperty(z)&&(O!=null||q!=null))switch(z){case"type":d=O;break;case"name":c=O;break;case"checked":T=O;break;case"defaultChecked":L=O;break;case"value":g=O;break;case"defaultValue":b=O;break;case"children":case"dangerouslySetInnerHTML":if(O!=null)throw Error(o(137,t));break;default:O!==q&&Ce(e,t,z,O,r,q)}}Fs(e,g,b,v,T,L,d,c);return;case"select":O=g=b=z=null;for(d in a)if(v=a[d],a.hasOwnProperty(d)&&v!=null)switch(d){case"value":break;case"multiple":O=v;default:r.hasOwnProperty(d)||Ce(e,t,d,null,r,v)}for(c in r)if(d=r[c],v=a[c],r.hasOwnProperty(c)&&(d!=null||v!=null))switch(c){case"value":z=d;break;case"defaultValue":b=d;break;case"multiple":g=d;default:d!==v&&Ce(e,t,c,d,r,v)}t=b,a=g,r=O,z!=null?Za(e,!!a,z,!1):!!r!=!!a&&(t!=null?Za(e,!!a,t,!0):Za(e,!!a,a?[]:"",!1));return;case"textarea":O=z=null;for(b in a)if(c=a[b],a.hasOwnProperty(b)&&c!=null&&!r.hasOwnProperty(b))switch(b){case"value":break;case"children":break;default:Ce(e,t,b,null,r,c)}for(g in r)if(c=r[g],d=a[g],r.hasOwnProperty(g)&&(c!=null||d!=null))switch(g){case"value":z=c;break;case"defaultValue":O=c;break;case"children":break;case"dangerouslySetInnerHTML":if(c!=null)throw Error(o(91));break;default:c!==d&&Ce(e,t,g,c,r,d)}vd(e,z,O);return;case"option":for(var ne in a)z=a[ne],a.hasOwnProperty(ne)&&z!=null&&!r.hasOwnProperty(ne)&&(ne==="selected"?e.selected=!1:Ce(e,t,ne,null,r,z));for(v in r)z=r[v],O=a[v],r.hasOwnProperty(v)&&z!==O&&(z!=null||O!=null)&&(v==="selected"?e.selected=z&&typeof z!="function"&&typeof z!="symbol":Ce(e,t,v,z,r,O));return;case"img":case"link":case"area":case"base":case"br":case"col":case"embed":case"hr":case"keygen":case"meta":case"param":case"source":case"track":case"wbr":case"menuitem":for(var pe in a)z=a[pe],a.hasOwnProperty(pe)&&z!=null&&!r.hasOwnProperty(pe)&&Ce(e,t,pe,null,r,z);for(T in r)if(z=r[T],O=a[T],r.hasOwnProperty(T)&&z!==O&&(z!=null||O!=null))switch(T){case"children":case"dangerouslySetInnerHTML":if(z!=null)throw Error(o(137,t));break;default:Ce(e,t,T,z,r,O)}return;default:if(Ps(t)){for(var Ge in a)z=a[Ge],a.hasOwnProperty(Ge)&&z!==void 0&&!r.hasOwnProperty(Ge)&&Ac(e,t,Ge,void 0,r,z);for(L in r)z=r[L],O=a[L],!r.hasOwnProperty(L)||z===O||z===void 0&&O===void 0||Ac(e,t,L,z,r,O);return}}for(var A in a)z=a[A],a.hasOwnProperty(A)&&z!=null&&!r.hasOwnProperty(A)&&Ce(e,t,A,null,r,z);for(q in r)z=r[q],O=a[q],!r.hasOwnProperty(q)||z===O||z==null&&O==null||Ce(e,t,q,z,r,O)}var Cc=null,Dc=null;function Kl(e){return e.nodeType===9?e:e.ownerDocument}function mh(e){switch(e){case"http://www.w3.org/2000/svg":return 1;case"http://www.w3.org/1998/Math/MathML":return 2;default:return 0}}function gh(e,t){if(e===0)switch(t){case"svg":return 1;case"math":return 2;default:return 0}return e===1&&t==="foreignObject"?0:e}function zc(e,t){return e==="textarea"||e==="noscript"||typeof t.children=="string"||typeof t.children=="number"||typeof t.children=="bigint"||typeof t.dangerouslySetInnerHTML=="object"&&t.dangerouslySetInnerHTML!==null&&t.dangerouslySetInnerHTML.__html!=null}var Rc=null;function Qy(){var e=window.event;return e&&e.type==="popstate"?e===Rc?!1:(Rc=e,!0):(Rc=null,!1)}var xh=typeof setTimeout=="function"?setTimeout:void 0,Yy=typeof clearTimeout=="function"?clearTimeout:void 0,yh=typeof Promise=="function"?Promise:void 0,Xy=typeof queueMicrotask=="function"?queueMicrotask:typeof yh<"u"?function(e){return yh.resolve(null).then(e).catch($y)}:xh;function $y(e){setTimeout(function(){throw e})}function Mc(e,t){var a=t,r=0;do{var c=a.nextSibling;if(e.removeChild(a),c&&c.nodeType===8)if(a=c.data,a==="/$"){if(r===0){e.removeChild(c),Dr(t);return}r--}else a!=="$"&&a!=="$?"&&a!=="$!"||r++;a=c}while(a);Dr(t)}function Oc(e){var t=e.firstChild;for(t&&t.nodeType===10&&(t=t.nextSibling);t;){var a=t;switch(t=t.nextSibling,a.nodeName){case"HTML":case"HEAD":case"BODY":Oc(a),Gs(a);continue;case"SCRIPT":case"STYLE":continue;case"LINK":if(a.rel.toLowerCase()==="stylesheet")continue}e.removeChild(a)}}function Ky(e,t,a,r){for(;e.nodeType===1;){var c=a;if(e.nodeName.toLowerCase()!==t.toLowerCase()){if(!r&&(e.nodeName!=="INPUT"||e.type!=="hidden"))break}else if(r){if(!e[Hi])switch(t){case"meta":if(!e.hasAttribute("itemprop"))break;return e;case"link":if(d=e.getAttribute("rel"),d==="stylesheet"&&e.hasAttribute("data-precedence"))break;if(d!==c.rel||e.getAttribute("href")!==(c.href==null?null:c.href)||e.getAttribute("crossorigin")!==(c.crossOrigin==null?null:c.crossOrigin)||e.getAttribute("title")!==(c.title==null?null:c.title))break;return e;case"style":if(e.hasAttribute("data-precedence"))break;return e;case"script":if(d=e.getAttribute("src"),(d!==(c.src==null?null:c.src)||e.getAttribute("type")!==(c.type==null?null:c.type)||e.getAttribute("crossorigin")!==(c.crossOrigin==null?null:c.crossOrigin))&&d&&e.hasAttribute("async")&&!e.hasAttribute("itemprop"))break;return e;default:return e}}else if(t==="input"&&e.type==="hidden"){var d=c.name==null?null:""+c.name;if(c.type==="hidden"&&e.getAttribute("name")===d)return e}else return e;if(e=Xt(e.nextSibling),e===null)break}return null}function Jy(e,t,a){if(t==="")return null;for(;e.nodeType!==3;)if((e.nodeType!==1||e.nodeName!=="INPUT"||e.type!=="hidden")&&!a||(e=Xt(e.nextSibling),e===null))return null;return e}function Xt(e){for(;e!=null;e=e.nextSibling){var t=e.nodeType;if(t===1||t===3)break;if(t===8){if(t=e.data,t==="$"||t==="$!"||t==="$?"||t==="F!"||t==="F")break;if(t==="/$")return null}}return e}function bh(e){e=e.previousSibling;for(var t=0;e;){if(e.nodeType===8){var a=e.data;if(a==="$"||a==="$!"||a==="$?"){if(t===0)return e;t--}else a==="/$"&&t++}e=e.previousSibling}return null}function vh(e,t,a){switch(t=Kl(a),e){case"html":if(e=t.documentElement,!e)throw Error(o(452));return e;case"head":if(e=t.head,!e)throw Error(o(453));return e;case"body":if(e=t.body,!e)throw Error(o(454));return e;default:throw Error(o(451))}}var qt=new Map,_h=new Set;function Jl(e){return typeof e.getRootNode=="function"?e.getRootNode():e.ownerDocument}var Nn=Y.d;Y.d={f:Wy,r:Iy,D:eb,C:tb,L:nb,m:ab,X:rb,S:ib,M:lb};function Wy(){var e=Nn.f(),t=Vl();return e||t}function Iy(e){var t=Fa(e);t!==null&&t.tag===5&&t.type==="form"?Xf(t):Nn.r(e)}var bi=typeof document>"u"?null:document;function Sh(e,t,a){var r=bi;if(r&&typeof t=="string"&&t){var c=Ct(t);c='link[rel="'+e+'"][href="'+c+'"]',typeof a=="string"&&(c+='[crossorigin="'+a+'"]'),_h.has(c)||(_h.add(c),e={rel:e,crossOrigin:a,href:t},r.querySelector(c)===null&&(t=r.createElement("link"),it(t,"link",e),Je(t),r.head.appendChild(t)))}}function eb(e){Nn.D(e),Sh("dns-prefetch",e,null)}function tb(e,t){Nn.C(e,t),Sh("preconnect",e,t)}function nb(e,t,a){Nn.L(e,t,a);var r=bi;if(r&&e&&t){var c='link[rel="preload"][as="'+Ct(t)+'"]';t==="image"&&a&&a.imageSrcSet?(c+='[imagesrcset="'+Ct(a.imageSrcSet)+'"]',typeof a.imageSizes=="string"&&(c+='[imagesizes="'+Ct(a.imageSizes)+'"]')):c+='[href="'+Ct(e)+'"]';var d=c;switch(t){case"style":d=vi(e);break;case"script":d=_i(e)}qt.has(d)||(e=re({rel:"preload",href:t==="image"&&a&&a.imageSrcSet?void 0:e,as:t},a),qt.set(d,e),r.querySelector(c)!==null||t==="style"&&r.querySelector(jr(d))||t==="script"&&r.querySelector(Er(d))||(t=r.createElement("link"),it(t,"link",e),Je(t),r.head.appendChild(t)))}}function ab(e,t){Nn.m(e,t);var a=bi;if(a&&e){var r=t&&typeof t.as=="string"?t.as:"script",c='link[rel="modulepreload"][as="'+Ct(r)+'"][href="'+Ct(e)+'"]',d=c;switch(r){case"audioworklet":case"paintworklet":case"serviceworker":case"sharedworker":case"worker":case"script":d=_i(e)}if(!qt.has(d)&&(e=re({rel:"modulepreload",href:e},t),qt.set(d,e),a.querySelector(c)===null)){switch(r){case"audioworklet":case"paintworklet":case"serviceworker":case"sharedworker":case"worker":case"script":if(a.querySelector(Er(d)))return}r=a.createElement("link"),it(r,"link",e),Je(r),a.head.appendChild(r)}}}function ib(e,t,a){Nn.S(e,t,a);var r=bi;if(r&&e){var c=Va(r).hoistableStyles,d=vi(e);t=t||"default";var g=c.get(d);if(!g){var b={loading:0,preload:null};if(g=r.querySelector(jr(d)))b.loading=5;else{e=re({rel:"stylesheet",href:e,"data-precedence":t},a),(a=qt.get(d))&&Lc(e,a);var v=g=r.createElement("link");Je(v),it(v,"link",e),v._p=new Promise(function(T,L){v.onload=T,v.onerror=L}),v.addEventListener("load",function(){b.loading|=1}),v.addEventListener("error",function(){b.loading|=2}),b.loading|=4,Wl(g,t,r)}g={type:"stylesheet",instance:g,count:1,state:b},c.set(d,g)}}}function rb(e,t){Nn.X(e,t);var a=bi;if(a&&e){var r=Va(a).hoistableScripts,c=_i(e),d=r.get(c);d||(d=a.querySelector(Er(c)),d||(e=re({src:e,async:!0},t),(t=qt.get(c))&&Bc(e,t),d=a.createElement("script"),Je(d),it(d,"link",e),a.head.appendChild(d)),d={type:"script",instance:d,count:1,state:null},r.set(c,d))}}function lb(e,t){Nn.M(e,t);var a=bi;if(a&&e){var r=Va(a).hoistableScripts,c=_i(e),d=r.get(c);d||(d=a.querySelector(Er(c)),d||(e=re({src:e,async:!0,type:"module"},t),(t=qt.get(c))&&Bc(e,t),d=a.createElement("script"),Je(d),it(d,"link",e),a.head.appendChild(d)),d={type:"script",instance:d,count:1,state:null},r.set(c,d))}}function wh(e,t,a,r){var c=(c=Mn.current)?Jl(c):null;if(!c)throw Error(o(446));switch(e){case"meta":case"title":return null;case"style":return typeof a.precedence=="string"&&typeof a.href=="string"?(t=vi(a.href),a=Va(c).hoistableStyles,r=a.get(t),r||(r={type:"style",instance:null,count:0,state:null},a.set(t,r)),r):{type:"void",instance:null,count:0,state:null};case"link":if(a.rel==="stylesheet"&&typeof a.href=="string"&&typeof a.precedence=="string"){e=vi(a.href);var d=Va(c).hoistableStyles,g=d.get(e);if(g||(c=c.ownerDocument||c,g={type:"stylesheet",instance:null,count:0,state:{loading:0,preload:null}},d.set(e,g),(d=c.querySelector(jr(e)))&&!d._p&&(g.instance=d,g.state.loading=5),qt.has(e)||(a={rel:"preload",as:"style",href:a.href,crossOrigin:a.crossOrigin,integrity:a.integrity,media:a.media,hrefLang:a.hrefLang,referrerPolicy:a.referrerPolicy},qt.set(e,a),d||sb(c,e,a,g.state))),t&&r===null)throw Error(o(528,""));return g}if(t&&r!==null)throw Error(o(529,""));return null;case"script":return t=a.async,a=a.src,typeof a=="string"&&t&&typeof t!="function"&&typeof t!="symbol"?(t=_i(a),a=Va(c).hoistableScripts,r=a.get(t),r||(r={type:"script",instance:null,count:0,state:null},a.set(t,r)),r):{type:"void",instance:null,count:0,state:null};default:throw Error(o(444,e))}}function vi(e){return'href="'+Ct(e)+'"'}function jr(e){return'link[rel="stylesheet"]['+e+"]"}function jh(e){return re({},e,{"data-precedence":e.precedence,precedence:null})}function sb(e,t,a,r){e.querySelector('link[rel="preload"][as="style"]['+t+"]")?r.loading=1:(t=e.createElement("link"),r.preload=t,t.addEventListener("load",function(){return r.loading|=1}),t.addEventListener("error",function(){return r.loading|=2}),it(t,"link",a),Je(t),e.head.appendChild(t))}function _i(e){return'[src="'+Ct(e)+'"]'}function Er(e){return"script[async]"+e}function Eh(e,t,a){if(t.count++,t.instance===null)switch(t.type){case"style":var r=e.querySelector('style[data-href~="'+Ct(a.href)+'"]');if(r)return t.instance=r,Je(r),r;var c=re({},a,{"data-href":a.href,"data-precedence":a.precedence,href:null,precedence:null});return r=(e.ownerDocument||e).createElement("style"),Je(r),it(r,"style",c),Wl(r,a.precedence,e),t.instance=r;case"stylesheet":c=vi(a.href);var d=e.querySelector(jr(c));if(d)return t.state.loading|=4,t.instance=d,Je(d),d;r=jh(a),(c=qt.get(c))&&Lc(r,c),d=(e.ownerDocument||e).createElement("link"),Je(d);var g=d;return g._p=new Promise(function(b,v){g.onload=b,g.onerror=v}),it(d,"link",r),t.state.loading|=4,Wl(d,a.precedence,e),t.instance=d;case"script":return d=_i(a.src),(c=e.querySelector(Er(d)))?(t.instance=c,Je(c),c):(r=a,(c=qt.get(d))&&(r=re({},a),Bc(r,c)),e=e.ownerDocument||e,c=e.createElement("script"),Je(c),it(c,"link",r),e.head.appendChild(c),t.instance=c);case"void":return null;default:throw Error(o(443,t.type))}else t.type==="stylesheet"&&(t.state.loading&4)===0&&(r=t.instance,t.state.loading|=4,Wl(r,a.precedence,e));return t.instance}function Wl(e,t,a){for(var r=a.querySelectorAll('link[rel="stylesheet"][data-precedence],style[data-precedence]'),c=r.length?r[r.length-1]:null,d=c,g=0;g<r.length;g++){var b=r[g];if(b.dataset.precedence===t)d=b;else if(d!==c)break}d?d.parentNode.insertBefore(e,d.nextSibling):(t=a.nodeType===9?a.head:a,t.insertBefore(e,t.firstChild))}function Lc(e,t){e.crossOrigin==null&&(e.crossOrigin=t.crossOrigin),e.referrerPolicy==null&&(e.referrerPolicy=t.referrerPolicy),e.title==null&&(e.title=t.title)}function Bc(e,t){e.crossOrigin==null&&(e.crossOrigin=t.crossOrigin),e.referrerPolicy==null&&(e.referrerPolicy=t.referrerPolicy),e.integrity==null&&(e.integrity=t.integrity)}var Il=null;function Nh(e,t,a){if(Il===null){var r=new Map,c=Il=new Map;c.set(a,r)}else c=Il,r=c.get(a),r||(r=new Map,c.set(a,r));if(r.has(e))return r;for(r.set(e,null),a=a.getElementsByTagName(e),c=0;c<a.length;c++){var d=a[c];if(!(d[Hi]||d[lt]||e==="link"&&d.getAttribute("rel")==="stylesheet")&&d.namespaceURI!=="http://www.w3.org/2000/svg"){var g=d.getAttribute(t)||"";g=e+g;var b=r.get(g);b?b.push(d):r.set(g,[d])}}return r}function kh(e,t,a){e=e.ownerDocument||e,e.head.insertBefore(a,t==="title"?e.querySelector("head > title"):null)}function ob(e,t,a){if(a===1||t.itemProp!=null)return!1;switch(e){case"meta":case"title":return!0;case"style":if(typeof t.precedence!="string"||typeof t.href!="string"||t.href==="")break;return!0;case"link":if(typeof t.rel!="string"||typeof t.href!="string"||t.href===""||t.onLoad||t.onError)break;return t.rel==="stylesheet"?(e=t.disabled,typeof t.precedence=="string"&&e==null):!0;case"script":if(t.async&&typeof t.async!="function"&&typeof t.async!="symbol"&&!t.onLoad&&!t.onError&&t.src&&typeof t.src=="string")return!0}return!1}function Th(e){return!(e.type==="stylesheet"&&(e.state.loading&3)===0)}var Nr=null;function cb(){}function ub(e,t,a){if(Nr===null)throw Error(o(475));var r=Nr;if(t.type==="stylesheet"&&(typeof a.media!="string"||matchMedia(a.media).matches!==!1)&&(t.state.loading&4)===0){if(t.instance===null){var c=vi(a.href),d=e.querySelector(jr(c));if(d){e=d._p,e!==null&&typeof e=="object"&&typeof e.then=="function"&&(r.count++,r=es.bind(r),e.then(r,r)),t.state.loading|=4,t.instance=d,Je(d);return}d=e.ownerDocument||e,a=jh(a),(c=qt.get(c))&&Lc(a,c),d=d.createElement("link"),Je(d);var g=d;g._p=new Promise(function(b,v){g.onload=b,g.onerror=v}),it(d,"link",a),t.instance=d}r.stylesheets===null&&(r.stylesheets=new Map),r.stylesheets.set(t,e),(e=t.state.preload)&&(t.state.loading&3)===0&&(r.count++,t=es.bind(r),e.addEventListener("load",t),e.addEventListener("error",t))}}function db(){if(Nr===null)throw Error(o(475));var e=Nr;return e.stylesheets&&e.count===0&&Uc(e,e.stylesheets),0<e.count?function(t){var a=setTimeout(function(){if(e.stylesheets&&Uc(e,e.stylesheets),e.unsuspend){var r=e.unsuspend;e.unsuspend=null,r()}},6e4);return e.unsuspend=t,function(){e.unsuspend=null,clearTimeout(a)}}:null}function es(){if(this.count--,this.count===0){if(this.stylesheets)Uc(this,this.stylesheets);else if(this.unsuspend){var e=this.unsuspend;this.unsuspend=null,e()}}}var ts=null;function Uc(e,t){e.stylesheets=null,e.unsuspend!==null&&(e.count++,ts=new Map,t.forEach(fb,e),ts=null,es.call(e))}function fb(e,t){if(!(t.state.loading&4)){var a=ts.get(e);if(a)var r=a.get(null);else{a=new Map,ts.set(e,a);for(var c=e.querySelectorAll("link[data-precedence],style[data-precedence]"),d=0;d<c.length;d++){var g=c[d];(g.nodeName==="LINK"||g.getAttribute("media")!=="not all")&&(a.set(g.dataset.precedence,g),r=g)}r&&a.set(null,r)}c=t.instance,g=c.getAttribute("data-precedence"),d=a.get(g)||r,d===r&&a.set(null,c),a.set(g,c),this.count++,r=es.bind(this),c.addEventListener("load",r),c.addEventListener("error",r),d?d.parentNode.insertBefore(c,d.nextSibling):(e=e.nodeType===9?e.head:e,e.insertBefore(c,e.firstChild)),t.state.loading|=4}}var kr={$$typeof:_,Provider:null,Consumer:null,_currentValue:be,_currentValue2:be,_threadCount:0};function pb(e,t,a,r,c,d,g,b){this.tag=1,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.next=this.pendingContext=this.context=this.cancelPendingCommit=null,this.callbackPriority=0,this.expirationTimes=Hs(-1),this.entangledLanes=this.shellSuspendCounter=this.errorRecoveryDisabledLanes=this.finishedLanes=this.expiredLanes=this.warmLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=Hs(0),this.hiddenUpdates=Hs(null),this.identifierPrefix=r,this.onUncaughtError=c,this.onCaughtError=d,this.onRecoverableError=g,this.pooledCache=null,this.pooledCacheLanes=0,this.formState=b,this.incompleteTransitions=new Map}function Ah(e,t,a,r,c,d,g,b,v,T,L,q){return e=new pb(e,t,a,g,b,v,T,q),t=1,d===!0&&(t|=24),d=Ut(3,null,null,t),e.current=d,d.stateNode=e,t=go(),t.refCount++,e.pooledCache=t,t.refCount++,d.memoizedState={element:r,isDehydrated:a,cache:t},Ko(d),e}function Ch(e){return e?(e=Ia,e):Ia}function Dh(e,t,a,r,c,d){c=Ch(c),r.context===null?r.context=c:r.pendingContext=c,r=Zn(t),r.payload={element:a},d=d===void 0?null:d,d!==null&&(r.callback=d),a=Qn(e,r,t),a!==null&&(ft(a,e,t),ur(a,e,t))}function zh(e,t){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var a=e.retryLane;e.retryLane=a!==0&&a<t?a:t}}function Hc(e,t){zh(e,t),(e=e.alternate)&&zh(e,t)}function Rh(e){if(e.tag===13){var t=Un(e,67108864);t!==null&&ft(t,e,67108864),Hc(e,67108864)}}var ns=!0;function hb(e,t,a,r){var c=G.T;G.T=null;var d=Y.p;try{Y.p=2,qc(e,t,a,r)}finally{Y.p=d,G.T=c}}function mb(e,t,a,r){var c=G.T;G.T=null;var d=Y.p;try{Y.p=8,qc(e,t,a,r)}finally{Y.p=d,G.T=c}}function qc(e,t,a,r){if(ns){var c=Gc(r);if(c===null)Tc(e,t,r,as,a),Oh(e,r);else if(xb(c,e,t,a,r))r.stopPropagation();else if(Oh(e,r),t&4&&-1<gb.indexOf(e)){for(;c!==null;){var d=Fa(c);if(d!==null)switch(d.tag){case 3:if(d=d.stateNode,d.current.memoizedState.isDehydrated){var g=pa(d.pendingLanes);if(g!==0){var b=d;for(b.pendingLanes|=2,b.entangledLanes|=2;g;){var v=1<<31-vt(g);b.entanglements[1]|=v,g&=~v}rn(d),(Ue&6)===0&&(ql=It()+500,_r(0))}}break;case 13:b=Un(d,2),b!==null&&ft(b,d,2),Vl(),Hc(d,2)}if(d=Gc(r),d===null&&Tc(e,t,r,as,a),d===c)break;c=d}c!==null&&r.stopPropagation()}else Tc(e,t,r,null,a)}}function Gc(e){return e=Qs(e),Fc(e)}var as=null;function Fc(e){if(as=null,e=ha(e),e!==null){var t=se(e);if(t===null)e=null;else{var a=t.tag;if(a===13){if(e=ke(t),e!==null)return e;e=null}else if(a===3){if(t.stateNode.current.memoizedState.isDehydrated)return t.tag===3?t.stateNode.containerInfo:null;e=null}else t!==e&&(e=null)}}return as=e,null}function Mh(e){switch(e){case"beforetoggle":case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"toggle":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 2;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 8;case"message":switch(tx()){case ad:return 2;case id:return 8;case Wr:case nx:return 32;case rd:return 268435456;default:return 32}default:return 32}}var Vc=!1,In=null,ea=null,ta=null,Tr=new Map,Ar=new Map,na=[],gb="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset".split(" ");function Oh(e,t){switch(e){case"focusin":case"focusout":In=null;break;case"dragenter":case"dragleave":ea=null;break;case"mouseover":case"mouseout":ta=null;break;case"pointerover":case"pointerout":Tr.delete(t.pointerId);break;case"gotpointercapture":case"lostpointercapture":Ar.delete(t.pointerId)}}function Cr(e,t,a,r,c,d){return e===null||e.nativeEvent!==d?(e={blockedOn:t,domEventName:a,eventSystemFlags:r,nativeEvent:d,targetContainers:[c]},t!==null&&(t=Fa(t),t!==null&&Rh(t)),e):(e.eventSystemFlags|=r,t=e.targetContainers,c!==null&&t.indexOf(c)===-1&&t.push(c),e)}function xb(e,t,a,r,c){switch(t){case"focusin":return In=Cr(In,e,t,a,r,c),!0;case"dragenter":return ea=Cr(ea,e,t,a,r,c),!0;case"mouseover":return ta=Cr(ta,e,t,a,r,c),!0;case"pointerover":var d=c.pointerId;return Tr.set(d,Cr(Tr.get(d)||null,e,t,a,r,c)),!0;case"gotpointercapture":return d=c.pointerId,Ar.set(d,Cr(Ar.get(d)||null,e,t,a,r,c)),!0}return!1}function Lh(e){var t=ha(e.target);if(t!==null){var a=se(t);if(a!==null){if(t=a.tag,t===13){if(t=ke(a),t!==null){e.blockedOn=t,dx(e.priority,function(){if(a.tag===13){var r=Et(),c=Un(a,r);c!==null&&ft(c,a,r),Hc(a,r)}});return}}else if(t===3&&a.stateNode.current.memoizedState.isDehydrated){e.blockedOn=a.tag===3?a.stateNode.containerInfo:null;return}}}e.blockedOn=null}function is(e){if(e.blockedOn!==null)return!1;for(var t=e.targetContainers;0<t.length;){var a=Gc(e.nativeEvent);if(a===null){a=e.nativeEvent;var r=new a.constructor(a.type,a);Zs=r,a.target.dispatchEvent(r),Zs=null}else return t=Fa(a),t!==null&&Rh(t),e.blockedOn=a,!1;t.shift()}return!0}function Bh(e,t,a){is(e)&&a.delete(t)}function yb(){Vc=!1,In!==null&&is(In)&&(In=null),ea!==null&&is(ea)&&(ea=null),ta!==null&&is(ta)&&(ta=null),Tr.forEach(Bh),Ar.forEach(Bh)}function rs(e,t){e.blockedOn===t&&(e.blockedOn=null,Vc||(Vc=!0,n.unstable_scheduleCallback(n.unstable_NormalPriority,yb)))}var ls=null;function Uh(e){ls!==e&&(ls=e,n.unstable_scheduleCallback(n.unstable_NormalPriority,function(){ls===e&&(ls=null);for(var t=0;t<e.length;t+=3){var a=e[t],r=e[t+1],c=e[t+2];if(typeof r!="function"){if(Fc(r||a)===null)continue;break}var d=Fa(a);d!==null&&(e.splice(t,3),t-=3,zo(d,{pending:!0,data:c,method:a.method,action:r},r,c))}}))}function Dr(e){function t(v){return rs(v,e)}In!==null&&rs(In,e),ea!==null&&rs(ea,e),ta!==null&&rs(ta,e),Tr.forEach(t),Ar.forEach(t);for(var a=0;a<na.length;a++){var r=na[a];r.blockedOn===e&&(r.blockedOn=null)}for(;0<na.length&&(a=na[0],a.blockedOn===null);)Lh(a),a.blockedOn===null&&na.shift();if(a=(e.ownerDocument||e).$$reactFormReplay,a!=null)for(r=0;r<a.length;r+=3){var c=a[r],d=a[r+1],g=c[ht]||null;if(typeof d=="function")g||Uh(a);else if(g){var b=null;if(d&&d.hasAttribute("formAction")){if(c=d,g=d[ht]||null)b=g.formAction;else if(Fc(c)!==null)continue}else b=g.action;typeof b=="function"?a[r+1]=b:(a.splice(r,3),r-=3),Uh(a)}}}function Pc(e){this._internalRoot=e}ss.prototype.render=Pc.prototype.render=function(e){var t=this._internalRoot;if(t===null)throw Error(o(409));var a=t.current,r=Et();Dh(a,r,e,t,null,null)},ss.prototype.unmount=Pc.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var t=e.containerInfo;e.tag===0&&gi(),Dh(e.current,2,null,e,null,null),Vl(),t[Ga]=null}};function ss(e){this._internalRoot=e}ss.prototype.unstable_scheduleHydration=function(e){if(e){var t=dd();e={blockedOn:null,target:e,priority:t};for(var a=0;a<na.length&&t!==0&&t<na[a].priority;a++);na.splice(a,0,e),a===0&&Lh(e)}};var Hh=i.version;if(Hh!=="19.0.0")throw Error(o(527,Hh,"19.0.0"));Y.findDOMNode=function(e){var t=e._reactInternals;if(t===void 0)throw typeof e.render=="function"?Error(o(188)):(e=Object.keys(e).join(","),Error(o(268,e)));return e=V(t),e=e!==null?W(e):null,e=e===null?null:e.stateNode,e};var bb={bundleType:0,version:"19.0.0",rendererPackageName:"react-dom",currentDispatcherRef:G,findFiberByHostInstance:ha,reconcilerVersion:"19.0.0"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"){var os=__REACT_DEVTOOLS_GLOBAL_HOOK__;if(!os.isDisabled&&os.supportsFiber)try{Li=os.inject(bb),bt=os}catch{}}return Rr.createRoot=function(e,t){if(!u(e))throw Error(o(299));var a=!1,r="",c=np,d=ap,g=ip,b=null;return t!=null&&(t.unstable_strictMode===!0&&(a=!0),t.identifierPrefix!==void 0&&(r=t.identifierPrefix),t.onUncaughtError!==void 0&&(c=t.onUncaughtError),t.onCaughtError!==void 0&&(d=t.onCaughtError),t.onRecoverableError!==void 0&&(g=t.onRecoverableError),t.unstable_transitionCallbacks!==void 0&&(b=t.unstable_transitionCallbacks)),t=Ah(e,1,!1,null,null,a,r,c,d,g,b,null),e[Ga]=t.current,kc(e.nodeType===8?e.parentNode:e),new Pc(t)},Rr.hydrateRoot=function(e,t,a){if(!u(e))throw Error(o(299));var r=!1,c="",d=np,g=ap,b=ip,v=null,T=null;return a!=null&&(a.unstable_strictMode===!0&&(r=!0),a.identifierPrefix!==void 0&&(c=a.identifierPrefix),a.onUncaughtError!==void 0&&(d=a.onUncaughtError),a.onCaughtError!==void 0&&(g=a.onCaughtError),a.onRecoverableError!==void 0&&(b=a.onRecoverableError),a.unstable_transitionCallbacks!==void 0&&(v=a.unstable_transitionCallbacks),a.formState!==void 0&&(T=a.formState)),t=Ah(e,1,!0,t,a??null,r,c,d,g,b,v,T),t.context=Ch(null),a=t.current,r=Et(),c=Zn(r),c.callback=null,Qn(a,c,r),t.current.lanes=r,Ui(t,r),rn(t),e[Ga]=t.current,kc(e),new ss(t)},Rr.version="19.0.0",Rr}var im;function lv(){if(im)return Xc.exports;im=1;function n(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(n)}catch(i){console.error(i)}}return n(),Xc.exports=rv(),Xc.exports}var sv=lv();var rm="popstate";function ov(n={}){let{initialEntries:i=["/"],initialIndex:l,v5Compat:o=!1}=n,u;u=i.map((_,k)=>y(_,typeof _=="string"?null:_.state,k===0?"default":void 0));let f=m(l??u.length-1),p="POP",h=null;function m(_){return Math.min(Math.max(_,0),u.length-1)}function x(){return u[f]}function y(_,k=null,D){let M=xs(u?x().pathname:"/",_,k,D);return Ft(M.pathname.charAt(0)==="/",`relative pathnames are not supported in memory history: ${JSON.stringify(_)}`),M}function w(_){return typeof _=="string"?_:ji(_)}return{get index(){return f},get action(){return p},get location(){return x()},createHref:w,createURL(_){return new URL(w(_),"http://localhost")},encodeLocation(_){let k=typeof _=="string"?Ha(_):_;return{pathname:k.pathname||"",search:k.search||"",hash:k.hash||""}},push(_,k){p="PUSH";let D=y(_,k);f+=1,u.splice(f,u.length,D),o&&h&&h({action:p,location:D,delta:1})},replace(_,k){p="REPLACE";let D=y(_,k);u[f]=D,o&&h&&h({action:p,location:D,delta:0})},go(_){p="POP";let k=m(f+_),D=u[k];f=k,h&&h({action:p,location:D,delta:_})},listen(_){return h=_,()=>{h=null}}}}function cv(n={}){function i(o,u){let{pathname:f,search:p,hash:h}=o.location;return xs("",{pathname:f,search:p,hash:h},u.state&&u.state.usr||null,u.state&&u.state.key||"default")}function l(o,u){return typeof u=="string"?u:ji(u)}return dv(i,l,null,n)}function Oe(n,i){if(n===!1||n===null||typeof n>"u")throw new Error(i)}function Ft(n,i){if(!n){typeof console<"u"&&console.warn(i);try{throw new Error(i)}catch{}}}function uv(){return Math.random().toString(36).substring(2,10)}function lm(n,i){return{usr:n.state,key:n.key,idx:i}}function xs(n,i,l=null,o){return{pathname:typeof n=="string"?n:n.pathname,search:"",hash:"",...typeof i=="string"?Ha(i):i,state:l,key:i&&i.key||o||uv()}}function ji({pathname:n="/",search:i="",hash:l=""}){return i&&i!=="?"&&(n+=i.charAt(0)==="?"?i:"?"+i),l&&l!=="#"&&(n+=l.charAt(0)==="#"?l:"#"+l),n}function Ha(n){let i={};if(n){let l=n.indexOf("#");l>=0&&(i.hash=n.substring(l),n=n.substring(0,l));let o=n.indexOf("?");o>=0&&(i.search=n.substring(o),n=n.substring(0,o)),n&&(i.pathname=n)}return i}function dv(n,i,l,o={}){let{window:u=document.defaultView,v5Compat:f=!1}=o,p=u.history,h="POP",m=null,x=y();x==null&&(x=0,p.replaceState({...p.state,idx:x},""));function y(){return(p.state||{idx:null}).idx}function w(){h="POP";let M=y(),H=M==null?null:M-x;x=M,m&&m({action:h,location:D.location,delta:H})}function S(M,H){h="PUSH";let R=xs(D.location,M,H);x=y()+1;let Q=lm(R,x),B=D.createHref(R);try{p.pushState(Q,"",B)}catch(F){if(F instanceof DOMException&&F.name==="DataCloneError")throw F;u.location.assign(B)}f&&m&&m({action:h,location:D.location,delta:1})}function _(M,H){h="REPLACE";let R=xs(D.location,M,H);x=y();let Q=lm(R,x),B=D.createHref(R);p.replaceState(Q,"",B),f&&m&&m({action:h,location:D.location,delta:0})}function k(M){return fv(M)}let D={get action(){return h},get location(){return n(u,p)},listen(M){if(m)throw new Error("A history only accepts one active listener");return u.addEventListener(rm,w),m=M,()=>{u.removeEventListener(rm,w),m=null}},createHref(M){return i(u,M)},createURL:k,encodeLocation(M){let H=k(M);return{pathname:H.pathname,search:H.search,hash:H.hash}},push:S,replace:_,go(M){return p.go(M)}};return D}function fv(n,i=!1){let l="http://localhost";typeof window<"u"&&(l=window.location.origin!=="null"?window.location.origin:window.location.href),Oe(l,"No window.location.(origin|href) available to create URL");let o=typeof n=="string"?n:ji(n);return o=o.replace(/ $/,"%20"),!i&&o.startsWith("//")&&(o=l+o),new URL(o,l)}function ug(n,i,l="/"){return pv(n,i,l,!1)}function pv(n,i,l,o){let u=typeof i=="string"?Ha(i):i,f=Cn(u.pathname||"/",l);if(f==null)return null;let p=dg(n);hv(p);let h=null;for(let m=0;h==null&&m<p.length;++m){let x=Ev(f);h=wv(p[m],x,o)}return h}function dg(n,i=[],l=[],o="",u=!1){let f=(p,h,m=u,x)=>{let y={relativePath:x===void 0?p.path||"":x,caseSensitive:p.caseSensitive===!0,childrenIndex:h,route:p};if(y.relativePath.startsWith("/")){if(!y.relativePath.startsWith(o)&&m)return;Oe(y.relativePath.startsWith(o),`Absolute route path "${y.relativePath}" nested under path "${o}" is not valid. An absolute child route path must start with the combined path of all its parent routes.`),y.relativePath=y.relativePath.slice(o.length)}let w=Tn([o,y.relativePath]),S=l.concat(y);p.children&&p.children.length>0&&(Oe(p.index!==!0,`Index routes must not have child routes. Please remove all child routes from route path "${w}".`),dg(p.children,i,S,w,m)),!(p.path==null&&!p.index)&&i.push({path:w,score:_v(w,p.index),routesMeta:S})};return n.forEach((p,h)=>{if(p.path===""||!p.path?.includes("?"))f(p,h);else for(let m of fg(p.path))f(p,h,!0,m)}),i}function fg(n){let i=n.split("/");if(i.length===0)return[];let[l,...o]=i,u=l.endsWith("?"),f=l.replace(/\?$/,"");if(o.length===0)return u?[f,""]:[f];let p=fg(o.join("/")),h=[];return h.push(...p.map(m=>m===""?f:[f,m].join("/"))),u&&h.push(...p),h.map(m=>n.startsWith("/")&&m===""?"/":m)}function hv(n){n.sort((i,l)=>i.score!==l.score?l.score-i.score:Sv(i.routesMeta.map(o=>o.childrenIndex),l.routesMeta.map(o=>o.childrenIndex)))}var mv=/^:[\w-]+$/,gv=3,xv=2,yv=1,bv=10,vv=-2,sm=n=>n==="*";function _v(n,i){let l=n.split("/"),o=l.length;return l.some(sm)&&(o+=vv),i&&(o+=xv),l.filter(u=>!sm(u)).reduce((u,f)=>u+(mv.test(f)?gv:f===""?yv:bv),o)}function Sv(n,i){return n.length===i.length&&n.slice(0,-1).every((o,u)=>o===i[u])?n[n.length-1]-i[i.length-1]:0}function wv(n,i,l=!1){let{routesMeta:o}=n,u={},f="/",p=[];for(let h=0;h<o.length;++h){let m=o[h],x=h===o.length-1,y=f==="/"?i:i.slice(f.length)||"/",w=ys({path:m.relativePath,caseSensitive:m.caseSensitive,end:x},y),S=m.route;if(!w&&x&&l&&!o[o.length-1].route.index&&(w=ys({path:m.relativePath,caseSensitive:m.caseSensitive,end:!1},y)),!w)return null;Object.assign(u,w.params),p.push({params:u,pathname:Tn([f,w.pathname]),pathnameBase:Av(Tn([f,w.pathnameBase])),route:S}),w.pathnameBase!=="/"&&(f=Tn([f,w.pathnameBase]))}return p}function ys(n,i){typeof n=="string"&&(n={path:n,caseSensitive:!1,end:!0});let[l,o]=jv(n.path,n.caseSensitive,n.end),u=i.match(l);if(!u)return null;let f=u[0],p=f.replace(/(.)\/+$/,"$1"),h=u.slice(1);return{params:o.reduce((x,{paramName:y,isOptional:w},S)=>{if(y==="*"){let k=h[S]||"";p=f.slice(0,f.length-k.length).replace(/(.)\/+$/,"$1")}const _=h[S];return w&&!_?x[y]=void 0:x[y]=(_||"").replace(/%2F/g,"/"),x},{}),pathname:f,pathnameBase:p,pattern:n}}function jv(n,i=!1,l=!0){Ft(n==="*"||!n.endsWith("*")||n.endsWith("/*"),`Route path "${n}" will be treated as if it were "${n.replace(/\*$/,"/*")}" because the \`*\` character must always follow a \`/\` in the pattern. To get rid of this warning, please change the route path to "${n.replace(/\*$/,"/*")}".`);let o=[],u="^"+n.replace(/\/*\*?$/,"").replace(/^\/*/,"/").replace(/[\\.*+^${}|()[\]]/g,"\\$&").replace(/\/:([\w-]+)(\?)?/g,(p,h,m)=>(o.push({paramName:h,isOptional:m!=null}),m?"/?([^\\/]+)?":"/([^\\/]+)")).replace(/\/([\w-]+)\?(\/|$)/g,"(/$1)?$2");return n.endsWith("*")?(o.push({paramName:"*"}),u+=n==="*"||n==="/*"?"(.*)$":"(?:\\/(.+)|\\/*)$"):l?u+="\\/*$":n!==""&&n!=="/"&&(u+="(?:(?=\\/|$))"),[new RegExp(u,i?void 0:"i"),o]}function Ev(n){try{return n.split("/").map(i=>decodeURIComponent(i).replace(/\//g,"%2F")).join("/")}catch(i){return Ft(!1,`The URL path "${n}" could not be decoded because it is a malformed URL segment. This is probably due to a bad percent encoding (${i}).`),n}}function Cn(n,i){if(i==="/")return n;if(!n.toLowerCase().startsWith(i.toLowerCase()))return null;let l=i.endsWith("/")?i.length-1:i.length,o=n.charAt(l);return o&&o!=="/"?null:n.slice(l)||"/"}function Nv(n,i="/"){let{pathname:l,search:o="",hash:u=""}=typeof n=="string"?Ha(n):n;return{pathname:l?l.startsWith("/")?l:kv(l,i):i,search:Cv(o),hash:Dv(u)}}function kv(n,i){let l=i.replace(/\/+$/,"").split("/");return n.split("/").forEach(u=>{u===".."?l.length>1&&l.pop():u!=="."&&l.push(u)}),l.length>1?l.join("/"):"/"}function Wc(n,i,l,o){return`Cannot include a '${n}' character in a manually specified \`to.${i}\` field [${JSON.stringify(o)}].  Please separate it out to the \`to.${l}\` field. Alternatively you may provide the full path as a string in <Link to="..."> and the router will parse it for you.`}function Tv(n){return n.filter((i,l)=>l===0||i.route.path&&i.route.path.length>0)}function qu(n){let i=Tv(n);return i.map((l,o)=>o===i.length-1?l.pathname:l.pathnameBase)}function Gu(n,i,l,o=!1){let u;typeof n=="string"?u=Ha(n):(u={...n},Oe(!u.pathname||!u.pathname.includes("?"),Wc("?","pathname","search",u)),Oe(!u.pathname||!u.pathname.includes("#"),Wc("#","pathname","hash",u)),Oe(!u.search||!u.search.includes("#"),Wc("#","search","hash",u)));let f=n===""||u.pathname==="",p=f?"/":u.pathname,h;if(p==null)h=l;else{let w=i.length-1;if(!o&&p.startsWith("..")){let S=p.split("/");for(;S[0]==="..";)S.shift(),w-=1;u.pathname=S.join("/")}h=w>=0?i[w]:"/"}let m=Nv(u,h),x=p&&p!=="/"&&p.endsWith("/"),y=(f||p===".")&&l.endsWith("/");return!m.pathname.endsWith("/")&&(x||y)&&(m.pathname+="/"),m}var Tn=n=>n.join("/").replace(/\/\/+/g,"/"),Av=n=>n.replace(/\/+$/,"").replace(/^\/*/,"/"),Cv=n=>!n||n==="?"?"":n.startsWith("?")?n:"?"+n,Dv=n=>!n||n==="#"?"":n.startsWith("#")?n:"#"+n;function zv(n){return n!=null&&typeof n.status=="number"&&typeof n.statusText=="string"&&typeof n.internal=="boolean"&&"data"in n}var pg=["POST","PUT","PATCH","DELETE"];new Set(pg);var Rv=["GET",...pg];new Set(Rv);var Di=E.createContext(null);Di.displayName="DataRouter";var Cs=E.createContext(null);Cs.displayName="DataRouterState";E.createContext(!1);var hg=E.createContext({isTransitioning:!1});hg.displayName="ViewTransition";var Mv=E.createContext(new Map);Mv.displayName="Fetchers";var Ov=E.createContext(null);Ov.displayName="Await";var $t=E.createContext(null);$t.displayName="Navigation";var Qr=E.createContext(null);Qr.displayName="Location";var Kt=E.createContext({outlet:null,matches:[],isDataRoute:!1});Kt.displayName="Route";var Fu=E.createContext(null);Fu.displayName="RouteError";function Lv(n,{relative:i}={}){Oe(zi(),"useHref() may be used only in the context of a <Router> component.");let{basename:l,navigator:o}=E.useContext($t),{hash:u,pathname:f,search:p}=Xr(n,{relative:i}),h=f;return l!=="/"&&(h=f==="/"?l:Tn([l,f])),o.createHref({pathname:h,search:p,hash:u})}function zi(){return E.useContext(Qr)!=null}function Jt(){return Oe(zi(),"useLocation() may be used only in the context of a <Router> component."),E.useContext(Qr).location}var mg="You should call navigate() in a React.useEffect(), not when your component is first rendered.";function gg(n){E.useContext($t).static||E.useLayoutEffect(n)}function Yr(){let{isDataRoute:n}=E.useContext(Kt);return n?$v():Bv()}function Bv(){Oe(zi(),"useNavigate() may be used only in the context of a <Router> component.");let n=E.useContext(Di),{basename:i,navigator:l}=E.useContext($t),{matches:o}=E.useContext(Kt),{pathname:u}=Jt(),f=JSON.stringify(qu(o)),p=E.useRef(!1);return gg(()=>{p.current=!0}),E.useCallback((m,x={})=>{if(Ft(p.current,mg),!p.current)return;if(typeof m=="number"){l.go(m);return}let y=Gu(m,JSON.parse(f),u,x.relative==="path");n==null&&i!=="/"&&(y.pathname=y.pathname==="/"?i:Tn([i,y.pathname])),(x.replace?l.replace:l.push)(y,x.state,x)},[i,l,f,u,n])}E.createContext(null);function Vu(){let{matches:n}=E.useContext(Kt),i=n[n.length-1];return i?i.params:{}}function Xr(n,{relative:i}={}){let{matches:l}=E.useContext(Kt),{pathname:o}=Jt(),u=JSON.stringify(qu(l));return E.useMemo(()=>Gu(n,JSON.parse(u),o,i==="path"),[n,u,o,i])}function Uv(n,i){return xg(n,i)}function xg(n,i,l,o,u){Oe(zi(),"useRoutes() may be used only in the context of a <Router> component.");let{navigator:f}=E.useContext($t),{matches:p}=E.useContext(Kt),h=p[p.length-1],m=h?h.params:{},x=h?h.pathname:"/",y=h?h.pathnameBase:"/",w=h&&h.route;{let R=w&&w.path||"";yg(x,!w||R.endsWith("*")||R.endsWith("*?"),`You rendered descendant <Routes> (or called \`useRoutes()\`) at "${x}" (under <Route path="${R}">) but the parent route path has no trailing "*". This means if you navigate deeper, the parent won't match anymore and therefore the child routes will never render.

Please change the parent <Route path="${R}"> to <Route path="${R==="/"?"*":`${R}/*`}">.`)}let S=Jt(),_;if(i){let R=typeof i=="string"?Ha(i):i;Oe(y==="/"||R.pathname?.startsWith(y),`When overriding the location using \`<Routes location>\` or \`useRoutes(routes, location)\`, the location pathname must begin with the portion of the URL pathname that was matched by all parent routes. The current pathname base is "${y}" but pathname "${R.pathname}" was given in the \`location\` prop.`),_=R}else _=S;let k=_.pathname||"/",D=k;if(y!=="/"){let R=y.replace(/^\//,"").split("/");D="/"+k.replace(/^\//,"").split("/").slice(R.length).join("/")}let M=ug(n,{pathname:D});Ft(w||M!=null,`No routes matched location "${_.pathname}${_.search}${_.hash}" `),Ft(M==null||M[M.length-1].route.element!==void 0||M[M.length-1].route.Component!==void 0||M[M.length-1].route.lazy!==void 0,`Matched leaf route at location "${_.pathname}${_.search}${_.hash}" does not have an element or Component. This means it will render an <Outlet /> with a null value by default resulting in an "empty" page.`);let H=Vv(M&&M.map(R=>Object.assign({},R,{params:Object.assign({},m,R.params),pathname:Tn([y,f.encodeLocation?f.encodeLocation(R.pathname).pathname:R.pathname]),pathnameBase:R.pathnameBase==="/"?y:Tn([y,f.encodeLocation?f.encodeLocation(R.pathnameBase).pathname:R.pathnameBase])})),p,l,o,u);return i&&H?E.createElement(Qr.Provider,{value:{location:{pathname:"/",search:"",hash:"",state:null,key:"default",..._},navigationType:"POP"}},H):H}function Hv(){let n=Xv(),i=zv(n)?`${n.status} ${n.statusText}`:n instanceof Error?n.message:JSON.stringify(n),l=n instanceof Error?n.stack:null,o="rgba(200,200,200, 0.5)",u={padding:"0.5rem",backgroundColor:o},f={padding:"2px 4px",backgroundColor:o},p=null;return console.error("Error handled by React Router default ErrorBoundary:",n),p=E.createElement(E.Fragment,null,E.createElement("p",null,"💿 Hey developer 👋"),E.createElement("p",null,"You can provide a way better UX than this when your app throws errors by providing your own ",E.createElement("code",{style:f},"ErrorBoundary")," or"," ",E.createElement("code",{style:f},"errorElement")," prop on your route.")),E.createElement(E.Fragment,null,E.createElement("h2",null,"Unexpected Application Error!"),E.createElement("h3",{style:{fontStyle:"italic"}},i),l?E.createElement("pre",{style:u},l):null,p)}var qv=E.createElement(Hv,null),Gv=class extends E.Component{constructor(n){super(n),this.state={location:n.location,revalidation:n.revalidation,error:n.error}}static getDerivedStateFromError(n){return{error:n}}static getDerivedStateFromProps(n,i){return i.location!==n.location||i.revalidation!=="idle"&&n.revalidation==="idle"?{error:n.error,location:n.location,revalidation:n.revalidation}:{error:n.error!==void 0?n.error:i.error,location:i.location,revalidation:n.revalidation||i.revalidation}}componentDidCatch(n,i){this.props.unstable_onError?this.props.unstable_onError(n,i):console.error("React Router caught the following error during render",n)}render(){return this.state.error!==void 0?E.createElement(Kt.Provider,{value:this.props.routeContext},E.createElement(Fu.Provider,{value:this.state.error,children:this.props.component})):this.props.children}};function Fv({routeContext:n,match:i,children:l}){let o=E.useContext(Di);return o&&o.static&&o.staticContext&&(i.route.errorElement||i.route.ErrorBoundary)&&(o.staticContext._deepestRenderedBoundaryId=i.route.id),E.createElement(Kt.Provider,{value:n},l)}function Vv(n,i=[],l=null,o=null,u=null){if(n==null){if(!l)return null;if(l.errors)n=l.matches;else if(i.length===0&&!l.initialized&&l.matches.length>0)n=l.matches;else return null}let f=n,p=l?.errors;if(p!=null){let x=f.findIndex(y=>y.route.id&&p?.[y.route.id]!==void 0);Oe(x>=0,`Could not find a matching route for errors on route IDs: ${Object.keys(p).join(",")}`),f=f.slice(0,Math.min(f.length,x+1))}let h=!1,m=-1;if(l)for(let x=0;x<f.length;x++){let y=f[x];if((y.route.HydrateFallback||y.route.hydrateFallbackElement)&&(m=x),y.route.id){let{loaderData:w,errors:S}=l,_=y.route.loader&&!w.hasOwnProperty(y.route.id)&&(!S||S[y.route.id]===void 0);if(y.route.lazy||_){h=!0,m>=0?f=f.slice(0,m+1):f=[f[0]];break}}}return f.reduceRight((x,y,w)=>{let S,_=!1,k=null,D=null;l&&(S=p&&y.route.id?p[y.route.id]:void 0,k=y.route.errorElement||qv,h&&(m<0&&w===0?(yg("route-fallback",!1,"No `HydrateFallback` element provided to render during initial hydration"),_=!0,D=null):m===w&&(_=!0,D=y.route.hydrateFallbackElement||null)));let M=i.concat(f.slice(0,w+1)),H=()=>{let R;return S?R=k:_?R=D:y.route.Component?R=E.createElement(y.route.Component,null):y.route.element?R=y.route.element:R=x,E.createElement(Fv,{match:y,routeContext:{outlet:x,matches:M,isDataRoute:l!=null},children:R})};return l&&(y.route.ErrorBoundary||y.route.errorElement||w===0)?E.createElement(Gv,{location:l.location,revalidation:l.revalidation,component:k,error:S,children:H(),routeContext:{outlet:null,matches:M,isDataRoute:!0},unstable_onError:o}):H()},null)}function Pu(n){return`${n} must be used within a data router.  See https://reactrouter.com/en/main/routers/picking-a-router.`}function Pv(n){let i=E.useContext(Di);return Oe(i,Pu(n)),i}function Zv(n){let i=E.useContext(Cs);return Oe(i,Pu(n)),i}function Qv(n){let i=E.useContext(Kt);return Oe(i,Pu(n)),i}function Zu(n){let i=Qv(n),l=i.matches[i.matches.length-1];return Oe(l.route.id,`${n} can only be used on routes that contain a unique "id"`),l.route.id}function Yv(){return Zu("useRouteId")}function Xv(){let n=E.useContext(Fu),i=Zv("useRouteError"),l=Zu("useRouteError");return n!==void 0?n:i.errors?.[l]}function $v(){let{router:n}=Pv("useNavigate"),i=Zu("useNavigate"),l=E.useRef(!1);return gg(()=>{l.current=!0}),E.useCallback(async(u,f={})=>{Ft(l.current,mg),l.current&&(typeof u=="number"?n.navigate(u):await n.navigate(u,{fromRouteId:i,...f}))},[n,i])}var om={};function yg(n,i,l){!i&&!om[n]&&(om[n]=!0,Ft(!1,l))}E.memo(Kv);function Kv({routes:n,future:i,state:l,unstable_onError:o}){return xg(n,void 0,l,o,i)}function Jv({basename:n,children:i,initialEntries:l,initialIndex:o}){let u=E.useRef();u.current==null&&(u.current=ov({initialEntries:l,initialIndex:o,v5Compat:!0}));let f=u.current,[p,h]=E.useState({action:f.action,location:f.location}),m=E.useCallback(x=>{E.startTransition(()=>h(x))},[h]);return E.useLayoutEffect(()=>f.listen(m),[f,m]),E.createElement(bg,{basename:n,children:i,location:p.location,navigationType:p.action,navigator:f})}function Wv({to:n,replace:i,state:l,relative:o}){Oe(zi(),"<Navigate> may be used only in the context of a <Router> component.");let{static:u}=E.useContext($t);Ft(!u,"<Navigate> must not be used on the initial render in a <StaticRouter>. This is a no-op, but you should modify your code so the <Navigate> is only ever rendered in response to some user interaction or state change.");let{matches:f}=E.useContext(Kt),{pathname:p}=Jt(),h=Yr(),m=Gu(n,qu(f),p,o==="path"),x=JSON.stringify(m);return E.useEffect(()=>{h(JSON.parse(x),{replace:i,state:l,relative:o})},[h,x,o,i,l]),null}function Br(n){Oe(!1,"A <Route> is only ever to be used as the child of <Routes> element, never rendered directly. Please wrap your <Route> in a <Routes>.")}function bg({basename:n="/",children:i=null,location:l,navigationType:o="POP",navigator:u,static:f=!1}){Oe(!zi(),"You cannot render a <Router> inside another <Router>. You should never have more than one in your app.");let p=n.replace(/^\/*/,"/"),h=E.useMemo(()=>({basename:p,navigator:u,static:f,future:{}}),[p,u,f]);typeof l=="string"&&(l=Ha(l));let{pathname:m="/",search:x="",hash:y="",state:w=null,key:S="default"}=l,_=E.useMemo(()=>{let k=Cn(m,p);return k==null?null:{location:{pathname:k,search:x,hash:y,state:w,key:S},navigationType:o}},[p,m,x,y,w,S,o]);return Ft(_!=null,`<Router basename="${p}"> is not able to match the URL "${m}${x}${y}" because it does not start with the basename, so the <Router> won't render anything.`),_==null?null:E.createElement($t.Provider,{value:h},E.createElement(Qr.Provider,{children:i,value:_}))}function Iv({children:n,location:i}){return Uv(hu(n),i)}function hu(n,i=[]){let l=[];return E.Children.forEach(n,(o,u)=>{if(!E.isValidElement(o))return;let f=[...i,u];if(o.type===E.Fragment){l.push.apply(l,hu(o.props.children,f));return}Oe(o.type===Br,`[${typeof o.type=="string"?o.type:o.type.name}] is not a <Route> component. All component children of <Routes> must be a <Route> or <React.Fragment>`),Oe(!o.props.index||!o.props.children,"An index route cannot have child routes.");let p={id:o.props.id||f.join("-"),caseSensitive:o.props.caseSensitive,element:o.props.element,Component:o.props.Component,index:o.props.index,path:o.props.path,loader:o.props.loader,action:o.props.action,hydrateFallbackElement:o.props.hydrateFallbackElement,HydrateFallback:o.props.HydrateFallback,errorElement:o.props.errorElement,ErrorBoundary:o.props.ErrorBoundary,hasErrorBoundary:o.props.hasErrorBoundary===!0||o.props.ErrorBoundary!=null||o.props.errorElement!=null,shouldRevalidate:o.props.shouldRevalidate,handle:o.props.handle,lazy:o.props.lazy};o.props.children&&(p.children=hu(o.props.children,f)),l.push(p)}),l}var ps="get",hs="application/x-www-form-urlencoded";function Ds(n){return n!=null&&typeof n.tagName=="string"}function e0(n){return Ds(n)&&n.tagName.toLowerCase()==="button"}function t0(n){return Ds(n)&&n.tagName.toLowerCase()==="form"}function n0(n){return Ds(n)&&n.tagName.toLowerCase()==="input"}function a0(n){return!!(n.metaKey||n.altKey||n.ctrlKey||n.shiftKey)}function i0(n,i){return n.button===0&&(!i||i==="_self")&&!a0(n)}var us=null;function r0(){if(us===null)try{new FormData(document.createElement("form"),0),us=!1}catch{us=!0}return us}var l0=new Set(["application/x-www-form-urlencoded","multipart/form-data","text/plain"]);function Ic(n){return n!=null&&!l0.has(n)?(Ft(!1,`"${n}" is not a valid \`encType\` for \`<Form>\`/\`<fetcher.Form>\` and will default to "${hs}"`),null):n}function s0(n,i){let l,o,u,f,p;if(t0(n)){let h=n.getAttribute("action");o=h?Cn(h,i):null,l=n.getAttribute("method")||ps,u=Ic(n.getAttribute("enctype"))||hs,f=new FormData(n)}else if(e0(n)||n0(n)&&(n.type==="submit"||n.type==="image")){let h=n.form;if(h==null)throw new Error('Cannot submit a <button> or <input type="submit"> without a <form>');let m=n.getAttribute("formaction")||h.getAttribute("action");if(o=m?Cn(m,i):null,l=n.getAttribute("formmethod")||h.getAttribute("method")||ps,u=Ic(n.getAttribute("formenctype"))||Ic(h.getAttribute("enctype"))||hs,f=new FormData(h,n),!r0()){let{name:x,type:y,value:w}=n;if(y==="image"){let S=x?`${x}.`:"";f.append(`${S}x`,"0"),f.append(`${S}y`,"0")}else x&&f.append(x,w)}}else{if(Ds(n))throw new Error('Cannot submit element that is not <form>, <button>, or <input type="submit|image">');l=ps,o=null,u=hs,p=n}return f&&u==="text/plain"&&(p=f,f=void 0),{action:o,method:l.toLowerCase(),encType:u,formData:f,body:p}}Object.getOwnPropertyNames(Object.prototype).sort().join("\0");function Qu(n,i){if(n===!1||n===null||typeof n>"u")throw new Error(i)}function o0(n,i,l){let o=typeof n=="string"?new URL(n,typeof window>"u"?"server://singlefetch/":window.location.origin):n;return o.pathname==="/"?o.pathname=`_root.${l}`:i&&Cn(o.pathname,i)==="/"?o.pathname=`${i.replace(/\/$/,"")}/_root.${l}`:o.pathname=`${o.pathname.replace(/\/$/,"")}.${l}`,o}async function c0(n,i){if(n.id in i)return i[n.id];try{let l=await import(n.module);return i[n.id]=l,l}catch(l){return console.error(`Error loading route module \`${n.module}\`, reloading page...`),console.error(l),window.__reactRouterContext&&window.__reactRouterContext.isSpaMode,window.location.reload(),new Promise(()=>{})}}function u0(n){return n==null?!1:n.href==null?n.rel==="preload"&&typeof n.imageSrcSet=="string"&&typeof n.imageSizes=="string":typeof n.rel=="string"&&typeof n.href=="string"}async function d0(n,i,l){let o=await Promise.all(n.map(async u=>{let f=i.routes[u.route.id];if(f){let p=await c0(f,l);return p.links?p.links():[]}return[]}));return m0(o.flat(1).filter(u0).filter(u=>u.rel==="stylesheet"||u.rel==="preload").map(u=>u.rel==="stylesheet"?{...u,rel:"prefetch",as:"style"}:{...u,rel:"prefetch"}))}function cm(n,i,l,o,u,f){let p=(m,x)=>l[x]?m.route.id!==l[x].route.id:!0,h=(m,x)=>l[x].pathname!==m.pathname||l[x].route.path?.endsWith("*")&&l[x].params["*"]!==m.params["*"];return f==="assets"?i.filter((m,x)=>p(m,x)||h(m,x)):f==="data"?i.filter((m,x)=>{let y=o.routes[m.route.id];if(!y||!y.hasLoader)return!1;if(p(m,x)||h(m,x))return!0;if(m.route.shouldRevalidate){let w=m.route.shouldRevalidate({currentUrl:new URL(u.pathname+u.search+u.hash,window.origin),currentParams:l[0]?.params||{},nextUrl:new URL(n,window.origin),nextParams:m.params,defaultShouldRevalidate:!0});if(typeof w=="boolean")return w}return!0}):[]}function f0(n,i,{includeHydrateFallback:l}={}){return p0(n.map(o=>{let u=i.routes[o.route.id];if(!u)return[];let f=[u.module];return u.clientActionModule&&(f=f.concat(u.clientActionModule)),u.clientLoaderModule&&(f=f.concat(u.clientLoaderModule)),l&&u.hydrateFallbackModule&&(f=f.concat(u.hydrateFallbackModule)),u.imports&&(f=f.concat(u.imports)),f}).flat(1))}function p0(n){return[...new Set(n)]}function h0(n){let i={},l=Object.keys(n).sort();for(let o of l)i[o]=n[o];return i}function m0(n,i){let l=new Set;return new Set(i),n.reduce((o,u)=>{let f=JSON.stringify(h0(u));return l.has(f)||(l.add(f),o.push({key:f,link:u})),o},[])}function vg(){let n=E.useContext(Di);return Qu(n,"You must render this element inside a <DataRouterContext.Provider> element"),n}function g0(){let n=E.useContext(Cs);return Qu(n,"You must render this element inside a <DataRouterStateContext.Provider> element"),n}var Yu=E.createContext(void 0);Yu.displayName="FrameworkContext";function _g(){let n=E.useContext(Yu);return Qu(n,"You must render this element inside a <HydratedRouter> element"),n}function x0(n,i){let l=E.useContext(Yu),[o,u]=E.useState(!1),[f,p]=E.useState(!1),{onFocus:h,onBlur:m,onMouseEnter:x,onMouseLeave:y,onTouchStart:w}=i,S=E.useRef(null);E.useEffect(()=>{if(n==="render"&&p(!0),n==="viewport"){let D=H=>{H.forEach(R=>{p(R.isIntersecting)})},M=new IntersectionObserver(D,{threshold:.5});return S.current&&M.observe(S.current),()=>{M.disconnect()}}},[n]),E.useEffect(()=>{if(o){let D=setTimeout(()=>{p(!0)},100);return()=>{clearTimeout(D)}}},[o]);let _=()=>{u(!0)},k=()=>{u(!1),p(!1)};return l?n!=="intent"?[f,S,{}]:[f,S,{onFocus:Mr(h,_),onBlur:Mr(m,k),onMouseEnter:Mr(x,_),onMouseLeave:Mr(y,k),onTouchStart:Mr(w,_)}]:[!1,S,{}]}function Mr(n,i){return l=>{n&&n(l),l.defaultPrevented||i(l)}}function y0({page:n,...i}){let{router:l}=vg(),o=E.useMemo(()=>ug(l.routes,n,l.basename),[l.routes,n,l.basename]);return o?E.createElement(v0,{page:n,matches:o,...i}):null}function b0(n){let{manifest:i,routeModules:l}=_g(),[o,u]=E.useState([]);return E.useEffect(()=>{let f=!1;return d0(n,i,l).then(p=>{f||u(p)}),()=>{f=!0}},[n,i,l]),o}function v0({page:n,matches:i,...l}){let o=Jt(),{manifest:u,routeModules:f}=_g(),{basename:p}=vg(),{loaderData:h,matches:m}=g0(),x=E.useMemo(()=>cm(n,i,m,u,o,"data"),[n,i,m,u,o]),y=E.useMemo(()=>cm(n,i,m,u,o,"assets"),[n,i,m,u,o]),w=E.useMemo(()=>{if(n===o.pathname+o.search+o.hash)return[];let k=new Set,D=!1;if(i.forEach(H=>{let R=u.routes[H.route.id];!R||!R.hasLoader||(!x.some(Q=>Q.route.id===H.route.id)&&H.route.id in h&&f[H.route.id]?.shouldRevalidate||R.hasClientLoader?D=!0:k.add(H.route.id))}),k.size===0)return[];let M=o0(n,p,"data");return D&&k.size>0&&M.searchParams.set("_routes",i.filter(H=>k.has(H.route.id)).map(H=>H.route.id).join(",")),[M.pathname+M.search]},[p,h,o,u,x,i,n,f]),S=E.useMemo(()=>f0(y,u),[y,u]),_=b0(y);return E.createElement(E.Fragment,null,w.map(k=>E.createElement("link",{key:k,rel:"prefetch",as:"fetch",href:k,...l})),S.map(k=>E.createElement("link",{key:k,rel:"modulepreload",href:k,...l})),_.map(({key:k,link:D})=>E.createElement("link",{key:k,nonce:l.nonce,...D})))}function _0(...n){return i=>{n.forEach(l=>{typeof l=="function"?l(i):l!=null&&(l.current=i)})}}var Sg=typeof window<"u"&&typeof window.document<"u"&&typeof window.document.createElement<"u";try{Sg&&(window.__reactRouterVersion="7.8.2")}catch{}function S0({basename:n,children:i,window:l}){let o=E.useRef();o.current==null&&(o.current=cv({window:l,v5Compat:!0}));let u=o.current,[f,p]=E.useState({action:u.action,location:u.location}),h=E.useCallback(m=>{E.startTransition(()=>p(m))},[p]);return E.useLayoutEffect(()=>u.listen(h),[u,h]),E.createElement(bg,{basename:n,children:i,location:f.location,navigationType:f.action,navigator:u})}var wg=/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i,An=E.forwardRef(function({onClick:i,discover:l="render",prefetch:o="none",relative:u,reloadDocument:f,replace:p,state:h,target:m,to:x,preventScrollReset:y,viewTransition:w,...S},_){let{basename:k}=E.useContext($t),D=typeof x=="string"&&wg.test(x),M,H=!1;if(typeof x=="string"&&D&&(M=x,Sg))try{let G=new URL(window.location.href),re=x.startsWith("//")?new URL(G.protocol+x):new URL(x),Le=Cn(re.pathname,k);re.origin===G.origin&&Le!=null?x=Le+re.search+re.hash:H=!0}catch{Ft(!1,`<Link to="${x}"> contains an invalid URL which will probably break when clicked - please update to a valid URL path.`)}let R=Lv(x,{relative:u}),[Q,B,F]=x0(o,S),le=N0(x,{replace:p,state:h,target:m,preventScrollReset:y,relative:u,viewTransition:w});function K(G){i&&i(G),G.defaultPrevented||le(G)}let Z=E.createElement("a",{...S,...F,href:M||R,onClick:H||f?i:K,ref:_0(_,B),target:m,"data-discover":!D&&l==="render"?"true":void 0});return Q&&!D?E.createElement(E.Fragment,null,Z,E.createElement(y0,{page:R})):Z});An.displayName="Link";var w0=E.forwardRef(function({"aria-current":i="page",caseSensitive:l=!1,className:o="",end:u=!1,style:f,to:p,viewTransition:h,children:m,...x},y){let w=Xr(p,{relative:x.relative}),S=Jt(),_=E.useContext(Cs),{navigator:k,basename:D}=E.useContext($t),M=_!=null&&D0(w)&&h===!0,H=k.encodeLocation?k.encodeLocation(w).pathname:w.pathname,R=S.pathname,Q=_&&_.navigation&&_.navigation.location?_.navigation.location.pathname:null;l||(R=R.toLowerCase(),Q=Q?Q.toLowerCase():null,H=H.toLowerCase()),Q&&D&&(Q=Cn(Q,D)||Q);const B=H!=="/"&&H.endsWith("/")?H.length-1:H.length;let F=R===H||!u&&R.startsWith(H)&&R.charAt(B)==="/",le=Q!=null&&(Q===H||!u&&Q.startsWith(H)&&Q.charAt(H.length)==="/"),K={isActive:F,isPending:le,isTransitioning:M},Z=F?i:void 0,G;typeof o=="function"?G=o(K):G=[o,F?"active":null,le?"pending":null,M?"transitioning":null].filter(Boolean).join(" ");let re=typeof f=="function"?f(K):f;return E.createElement(An,{...x,"aria-current":Z,className:G,ref:y,style:re,to:p,viewTransition:h},typeof m=="function"?m(K):m)});w0.displayName="NavLink";var j0=E.forwardRef(({discover:n="render",fetcherKey:i,navigate:l,reloadDocument:o,replace:u,state:f,method:p=ps,action:h,onSubmit:m,relative:x,preventScrollReset:y,viewTransition:w,...S},_)=>{let k=A0(),D=C0(h,{relative:x}),M=p.toLowerCase()==="get"?"get":"post",H=typeof h=="string"&&wg.test(h),R=Q=>{if(m&&m(Q),Q.defaultPrevented)return;Q.preventDefault();let B=Q.nativeEvent.submitter,F=B?.getAttribute("formmethod")||p;k(B||Q.currentTarget,{fetcherKey:i,method:F,navigate:l,replace:u,state:f,relative:x,preventScrollReset:y,viewTransition:w})};return E.createElement("form",{ref:_,method:M,action:D,onSubmit:o?m:R,...S,"data-discover":!H&&n==="render"?"true":void 0})});j0.displayName="Form";function E0(n){return`${n} must be used within a data router.  See https://reactrouter.com/en/main/routers/picking-a-router.`}function jg(n){let i=E.useContext(Di);return Oe(i,E0(n)),i}function N0(n,{target:i,replace:l,state:o,preventScrollReset:u,relative:f,viewTransition:p}={}){let h=Yr(),m=Jt(),x=Xr(n,{relative:f});return E.useCallback(y=>{if(i0(y,i)){y.preventDefault();let w=l!==void 0?l:ji(m)===ji(x);h(n,{replace:w,state:o,preventScrollReset:u,relative:f,viewTransition:p})}},[m,h,x,l,o,i,n,u,f,p])}var k0=0,T0=()=>`__${String(++k0)}__`;function A0(){let{router:n}=jg("useSubmit"),{basename:i}=E.useContext($t),l=Yv();return E.useCallback(async(o,u={})=>{let{action:f,method:p,encType:h,formData:m,body:x}=s0(o,i);if(u.navigate===!1){let y=u.fetcherKey||T0();await n.fetch(y,l,u.action||f,{preventScrollReset:u.preventScrollReset,formData:m,body:x,formMethod:u.method||p,formEncType:u.encType||h,flushSync:u.flushSync})}else await n.navigate(u.action||f,{preventScrollReset:u.preventScrollReset,formData:m,body:x,formMethod:u.method||p,formEncType:u.encType||h,replace:u.replace,state:u.state,fromRouteId:l,flushSync:u.flushSync,viewTransition:u.viewTransition})},[n,i,l])}function C0(n,{relative:i}={}){let{basename:l}=E.useContext($t),o=E.useContext(Kt);Oe(o,"useFormAction must be used inside a RouteContext");let[u]=o.matches.slice(-1),f={...Xr(n||".",{relative:i})},p=Jt();if(n==null){f.search=p.search;let h=new URLSearchParams(f.search),m=h.getAll("index");if(m.some(y=>y==="")){h.delete("index"),m.filter(w=>w).forEach(w=>h.append("index",w));let y=h.toString();f.search=y?`?${y}`:""}}return(!n||n===".")&&u.route.index&&(f.search=f.search?f.search.replace(/^\?/,"?index&"):"?index"),l!=="/"&&(f.pathname=f.pathname==="/"?l:Tn([l,f.pathname])),ji(f)}function D0(n,{relative:i}={}){let l=E.useContext(hg);Oe(l!=null,"`useViewTransitionState` must be used within `react-router-dom`'s `RouterProvider`.  Did you accidentally import `RouterProvider` from `react-router`?");let{basename:o}=jg("useViewTransitionState"),u=Xr(n,{relative:i});if(!l.isTransitioning)return!1;let f=Cn(l.currentLocation.pathname,o)||l.currentLocation.pathname,p=Cn(l.nextLocation.pathname,o)||l.nextLocation.pathname;return ys(u.pathname,p)!=null||ys(u.pathname,f)!=null}var Ne;(function(n){n.assertEqual=u=>{};function i(u){}n.assertIs=i;function l(u){throw new Error}n.assertNever=l,n.arrayToEnum=u=>{const f={};for(const p of u)f[p]=p;return f},n.getValidEnumValues=u=>{const f=n.objectKeys(u).filter(h=>typeof u[u[h]]!="number"),p={};for(const h of f)p[h]=u[h];return n.objectValues(p)},n.objectValues=u=>n.objectKeys(u).map(function(f){return u[f]}),n.objectKeys=typeof Object.keys=="function"?u=>Object.keys(u):u=>{const f=[];for(const p in u)Object.prototype.hasOwnProperty.call(u,p)&&f.push(p);return f},n.find=(u,f)=>{for(const p of u)if(f(p))return p},n.isInteger=typeof Number.isInteger=="function"?u=>Number.isInteger(u):u=>typeof u=="number"&&Number.isFinite(u)&&Math.floor(u)===u;function o(u,f=" | "){return u.map(p=>typeof p=="string"?`'${p}'`:p).join(f)}n.joinValues=o,n.jsonStringifyReplacer=(u,f)=>typeof f=="bigint"?f.toString():f})(Ne||(Ne={}));var um;(function(n){n.mergeShapes=(i,l)=>({...i,...l})})(um||(um={}));const ee=Ne.arrayToEnum(["string","nan","number","integer","float","boolean","date","bigint","symbol","function","undefined","null","array","object","unknown","promise","void","never","map","set"]),la=n=>{switch(typeof n){case"undefined":return ee.undefined;case"string":return ee.string;case"number":return Number.isNaN(n)?ee.nan:ee.number;case"boolean":return ee.boolean;case"function":return ee.function;case"bigint":return ee.bigint;case"symbol":return ee.symbol;case"object":return Array.isArray(n)?ee.array:n===null?ee.null:n.then&&typeof n.then=="function"&&n.catch&&typeof n.catch=="function"?ee.promise:typeof Map<"u"&&n instanceof Map?ee.map:typeof Set<"u"&&n instanceof Set?ee.set:typeof Date<"u"&&n instanceof Date?ee.date:ee.object;default:return ee.unknown}},P=Ne.arrayToEnum(["invalid_type","invalid_literal","custom","invalid_union","invalid_union_discriminator","invalid_enum_value","unrecognized_keys","invalid_arguments","invalid_return_type","invalid_date","invalid_string","too_small","too_big","invalid_intersection_types","not_multiple_of","not_finite"]);class Dn extends Error{get errors(){return this.issues}constructor(i){super(),this.issues=[],this.addIssue=o=>{this.issues=[...this.issues,o]},this.addIssues=(o=[])=>{this.issues=[...this.issues,...o]};const l=new.target.prototype;Object.setPrototypeOf?Object.setPrototypeOf(this,l):this.__proto__=l,this.name="ZodError",this.issues=i}format(i){const l=i||function(f){return f.message},o={_errors:[]},u=f=>{for(const p of f.issues)if(p.code==="invalid_union")p.unionErrors.map(u);else if(p.code==="invalid_return_type")u(p.returnTypeError);else if(p.code==="invalid_arguments")u(p.argumentsError);else if(p.path.length===0)o._errors.push(l(p));else{let h=o,m=0;for(;m<p.path.length;){const x=p.path[m];m===p.path.length-1?(h[x]=h[x]||{_errors:[]},h[x]._errors.push(l(p))):h[x]=h[x]||{_errors:[]},h=h[x],m++}}};return u(this),o}static assert(i){if(!(i instanceof Dn))throw new Error(`Not a ZodError: ${i}`)}toString(){return this.message}get message(){return JSON.stringify(this.issues,Ne.jsonStringifyReplacer,2)}get isEmpty(){return this.issues.length===0}flatten(i=l=>l.message){const l={},o=[];for(const u of this.issues)if(u.path.length>0){const f=u.path[0];l[f]=l[f]||[],l[f].push(i(u))}else o.push(i(u));return{formErrors:o,fieldErrors:l}}get formErrors(){return this.flatten()}}Dn.create=n=>new Dn(n);const mu=(n,i)=>{let l;switch(n.code){case P.invalid_type:n.received===ee.undefined?l="Required":l=`Expected ${n.expected}, received ${n.received}`;break;case P.invalid_literal:l=`Invalid literal value, expected ${JSON.stringify(n.expected,Ne.jsonStringifyReplacer)}`;break;case P.unrecognized_keys:l=`Unrecognized key(s) in object: ${Ne.joinValues(n.keys,", ")}`;break;case P.invalid_union:l="Invalid input";break;case P.invalid_union_discriminator:l=`Invalid discriminator value. Expected ${Ne.joinValues(n.options)}`;break;case P.invalid_enum_value:l=`Invalid enum value. Expected ${Ne.joinValues(n.options)}, received '${n.received}'`;break;case P.invalid_arguments:l="Invalid function arguments";break;case P.invalid_return_type:l="Invalid function return type";break;case P.invalid_date:l="Invalid date";break;case P.invalid_string:typeof n.validation=="object"?"includes"in n.validation?(l=`Invalid input: must include "${n.validation.includes}"`,typeof n.validation.position=="number"&&(l=`${l} at one or more positions greater than or equal to ${n.validation.position}`)):"startsWith"in n.validation?l=`Invalid input: must start with "${n.validation.startsWith}"`:"endsWith"in n.validation?l=`Invalid input: must end with "${n.validation.endsWith}"`:Ne.assertNever(n.validation):n.validation!=="regex"?l=`Invalid ${n.validation}`:l="Invalid";break;case P.too_small:n.type==="array"?l=`Array must contain ${n.exact?"exactly":n.inclusive?"at least":"more than"} ${n.minimum} element(s)`:n.type==="string"?l=`String must contain ${n.exact?"exactly":n.inclusive?"at least":"over"} ${n.minimum} character(s)`:n.type==="number"?l=`Number must be ${n.exact?"exactly equal to ":n.inclusive?"greater than or equal to ":"greater than "}${n.minimum}`:n.type==="bigint"?l=`Number must be ${n.exact?"exactly equal to ":n.inclusive?"greater than or equal to ":"greater than "}${n.minimum}`:n.type==="date"?l=`Date must be ${n.exact?"exactly equal to ":n.inclusive?"greater than or equal to ":"greater than "}${new Date(Number(n.minimum))}`:l="Invalid input";break;case P.too_big:n.type==="array"?l=`Array must contain ${n.exact?"exactly":n.inclusive?"at most":"less than"} ${n.maximum} element(s)`:n.type==="string"?l=`String must contain ${n.exact?"exactly":n.inclusive?"at most":"under"} ${n.maximum} character(s)`:n.type==="number"?l=`Number must be ${n.exact?"exactly":n.inclusive?"less than or equal to":"less than"} ${n.maximum}`:n.type==="bigint"?l=`BigInt must be ${n.exact?"exactly":n.inclusive?"less than or equal to":"less than"} ${n.maximum}`:n.type==="date"?l=`Date must be ${n.exact?"exactly":n.inclusive?"smaller than or equal to":"smaller than"} ${new Date(Number(n.maximum))}`:l="Invalid input";break;case P.custom:l="Invalid input";break;case P.invalid_intersection_types:l="Intersection results could not be merged";break;case P.not_multiple_of:l=`Number must be a multiple of ${n.multipleOf}`;break;case P.not_finite:l="Number must be finite";break;default:l=i.defaultError,Ne.assertNever(n)}return{message:l}};let z0=mu;function R0(){return z0}const M0=n=>{const{data:i,path:l,errorMaps:o,issueData:u}=n,f=[...l,...u.path||[]],p={...u,path:f};if(u.message!==void 0)return{...u,path:f,message:u.message};let h="";const m=o.filter(x=>!!x).slice().reverse();for(const x of m)h=x(p,{data:i,defaultError:h}).message;return{...u,path:f,message:h}};function $(n,i){const l=R0(),o=M0({issueData:i,data:n.data,path:n.path,errorMaps:[n.common.contextualErrorMap,n.schemaErrorMap,l,l===mu?void 0:mu].filter(u=>!!u)});n.common.issues.push(o)}class pt{constructor(){this.value="valid"}dirty(){this.value==="valid"&&(this.value="dirty")}abort(){this.value!=="aborted"&&(this.value="aborted")}static mergeArray(i,l){const o=[];for(const u of l){if(u.status==="aborted")return fe;u.status==="dirty"&&i.dirty(),o.push(u.value)}return{status:i.value,value:o}}static async mergeObjectAsync(i,l){const o=[];for(const u of l){const f=await u.key,p=await u.value;o.push({key:f,value:p})}return pt.mergeObjectSync(i,o)}static mergeObjectSync(i,l){const o={};for(const u of l){const{key:f,value:p}=u;if(f.status==="aborted"||p.status==="aborted")return fe;f.status==="dirty"&&i.dirty(),p.status==="dirty"&&i.dirty(),f.value!=="__proto__"&&(typeof p.value<"u"||u.alwaysSet)&&(o[f.value]=p.value)}return{status:i.value,value:o}}}const fe=Object.freeze({status:"aborted"}),Ur=n=>({status:"dirty",value:n}),Pt=n=>({status:"valid",value:n}),dm=n=>n.status==="aborted",fm=n=>n.status==="dirty",Ei=n=>n.status==="valid",bs=n=>typeof Promise<"u"&&n instanceof Promise;var te;(function(n){n.errToObj=i=>typeof i=="string"?{message:i}:i||{},n.toString=i=>typeof i=="string"?i:i?.message})(te||(te={}));class cn{constructor(i,l,o,u){this._cachedPath=[],this.parent=i,this.data=l,this._path=o,this._key=u}get path(){return this._cachedPath.length||(Array.isArray(this._key)?this._cachedPath.push(...this._path,...this._key):this._cachedPath.push(...this._path,this._key)),this._cachedPath}}const pm=(n,i)=>{if(Ei(i))return{success:!0,data:i.value};if(!n.common.issues.length)throw new Error("Validation failed but no issues detected.");return{success:!1,get error(){if(this._error)return this._error;const l=new Dn(n.common.issues);return this._error=l,this._error}}};function ge(n){if(!n)return{};const{errorMap:i,invalid_type_error:l,required_error:o,description:u}=n;if(i&&(l||o))throw new Error(`Can't use "invalid_type_error" or "required_error" in conjunction with custom error map.`);return i?{errorMap:i,description:u}:{errorMap:(p,h)=>{const{message:m}=n;return p.code==="invalid_enum_value"?{message:m??h.defaultError}:typeof h.data>"u"?{message:m??o??h.defaultError}:p.code!=="invalid_type"?{message:h.defaultError}:{message:m??l??h.defaultError}},description:u}}class Se{get description(){return this._def.description}_getType(i){return la(i.data)}_getOrReturnCtx(i,l){return l||{common:i.parent.common,data:i.data,parsedType:la(i.data),schemaErrorMap:this._def.errorMap,path:i.path,parent:i.parent}}_processInputParams(i){return{status:new pt,ctx:{common:i.parent.common,data:i.data,parsedType:la(i.data),schemaErrorMap:this._def.errorMap,path:i.path,parent:i.parent}}}_parseSync(i){const l=this._parse(i);if(bs(l))throw new Error("Synchronous parse encountered promise.");return l}_parseAsync(i){const l=this._parse(i);return Promise.resolve(l)}parse(i,l){const o=this.safeParse(i,l);if(o.success)return o.data;throw o.error}safeParse(i,l){const o={common:{issues:[],async:l?.async??!1,contextualErrorMap:l?.errorMap},path:l?.path||[],schemaErrorMap:this._def.errorMap,parent:null,data:i,parsedType:la(i)},u=this._parseSync({data:i,path:o.path,parent:o});return pm(o,u)}"~validate"(i){const l={common:{issues:[],async:!!this["~standard"].async},path:[],schemaErrorMap:this._def.errorMap,parent:null,data:i,parsedType:la(i)};if(!this["~standard"].async)try{const o=this._parseSync({data:i,path:[],parent:l});return Ei(o)?{value:o.value}:{issues:l.common.issues}}catch(o){o?.message?.toLowerCase()?.includes("encountered")&&(this["~standard"].async=!0),l.common={issues:[],async:!0}}return this._parseAsync({data:i,path:[],parent:l}).then(o=>Ei(o)?{value:o.value}:{issues:l.common.issues})}async parseAsync(i,l){const o=await this.safeParseAsync(i,l);if(o.success)return o.data;throw o.error}async safeParseAsync(i,l){const o={common:{issues:[],contextualErrorMap:l?.errorMap,async:!0},path:l?.path||[],schemaErrorMap:this._def.errorMap,parent:null,data:i,parsedType:la(i)},u=this._parse({data:i,path:o.path,parent:o}),f=await(bs(u)?u:Promise.resolve(u));return pm(o,f)}refine(i,l){const o=u=>typeof l=="string"||typeof l>"u"?{message:l}:typeof l=="function"?l(u):l;return this._refinement((u,f)=>{const p=i(u),h=()=>f.addIssue({code:P.custom,...o(u)});return typeof Promise<"u"&&p instanceof Promise?p.then(m=>m?!0:(h(),!1)):p?!0:(h(),!1)})}refinement(i,l){return this._refinement((o,u)=>i(o)?!0:(u.addIssue(typeof l=="function"?l(o,u):l),!1))}_refinement(i){return new Ti({schema:this,typeName:ce.ZodEffects,effect:{type:"refinement",refinement:i}})}superRefine(i){return this._refinement(i)}constructor(i){this.spa=this.safeParseAsync,this._def=i,this.parse=this.parse.bind(this),this.safeParse=this.safeParse.bind(this),this.parseAsync=this.parseAsync.bind(this),this.safeParseAsync=this.safeParseAsync.bind(this),this.spa=this.spa.bind(this),this.refine=this.refine.bind(this),this.refinement=this.refinement.bind(this),this.superRefine=this.superRefine.bind(this),this.optional=this.optional.bind(this),this.nullable=this.nullable.bind(this),this.nullish=this.nullish.bind(this),this.array=this.array.bind(this),this.promise=this.promise.bind(this),this.or=this.or.bind(this),this.and=this.and.bind(this),this.transform=this.transform.bind(this),this.brand=this.brand.bind(this),this.default=this.default.bind(this),this.catch=this.catch.bind(this),this.describe=this.describe.bind(this),this.pipe=this.pipe.bind(this),this.readonly=this.readonly.bind(this),this.isNullable=this.isNullable.bind(this),this.isOptional=this.isOptional.bind(this),this["~standard"]={version:1,vendor:"zod",validate:l=>this["~validate"](l)}}optional(){return ca.create(this,this._def)}nullable(){return Ai.create(this,this._def)}nullish(){return this.nullable().optional()}array(){return sn.create(this)}promise(){return js.create(this,this._def)}or(i){return _s.create([this,i],this._def)}and(i){return Ss.create(this,i,this._def)}transform(i){return new Ti({...ge(this._def),schema:this,typeName:ce.ZodEffects,effect:{type:"transform",transform:i}})}default(i){const l=typeof i=="function"?i:()=>i;return new yu({...ge(this._def),innerType:this,defaultValue:l,typeName:ce.ZodDefault})}brand(){return new a_({typeName:ce.ZodBranded,type:this,...ge(this._def)})}catch(i){const l=typeof i=="function"?i:()=>i;return new bu({...ge(this._def),innerType:this,catchValue:l,typeName:ce.ZodCatch})}describe(i){const l=this.constructor;return new l({...this._def,description:i})}pipe(i){return Xu.create(this,i)}readonly(){return vu.create(this)}isOptional(){return this.safeParse(void 0).success}isNullable(){return this.safeParse(null).success}}const O0=/^c[^\s-]{8,}$/i,L0=/^[0-9a-z]+$/,B0=/^[0-9A-HJKMNP-TV-Z]{26}$/i,U0=/^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i,H0=/^[a-z0-9_-]{21}$/i,q0=/^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/,G0=/^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/,F0=/^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i,V0="^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$";let eu;const P0=/^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/,Z0=/^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/(3[0-2]|[12]?[0-9])$/,Q0=/^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/,Y0=/^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/,X0=/^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$/,$0=/^([0-9a-zA-Z-_]{4})*(([0-9a-zA-Z-_]{2}(==)?)|([0-9a-zA-Z-_]{3}(=)?))?$/,Eg="((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))",K0=new RegExp(`^${Eg}$`);function Ng(n){let i="[0-5]\\d";n.precision?i=`${i}\\.\\d{${n.precision}}`:n.precision==null&&(i=`${i}(\\.\\d+)?`);const l=n.precision?"+":"?";return`([01]\\d|2[0-3]):[0-5]\\d(:${i})${l}`}function J0(n){return new RegExp(`^${Ng(n)}$`)}function W0(n){let i=`${Eg}T${Ng(n)}`;const l=[];return l.push(n.local?"Z?":"Z"),n.offset&&l.push("([+-]\\d{2}:?\\d{2})"),i=`${i}(${l.join("|")})`,new RegExp(`^${i}$`)}function I0(n,i){return!!((i==="v4"||!i)&&P0.test(n)||(i==="v6"||!i)&&Q0.test(n))}function e_(n,i){if(!q0.test(n))return!1;try{const[l]=n.split(".");if(!l)return!1;const o=l.replace(/-/g,"+").replace(/_/g,"/").padEnd(l.length+(4-l.length%4)%4,"="),u=JSON.parse(atob(o));return!(typeof u!="object"||u===null||"typ"in u&&u?.typ!=="JWT"||!u.alg||i&&u.alg!==i)}catch{return!1}}function t_(n,i){return!!((i==="v4"||!i)&&Z0.test(n)||(i==="v6"||!i)&&Y0.test(n))}class kn extends Se{_parse(i){if(this._def.coerce&&(i.data=String(i.data)),this._getType(i)!==ee.string){const f=this._getOrReturnCtx(i);return $(f,{code:P.invalid_type,expected:ee.string,received:f.parsedType}),fe}const o=new pt;let u;for(const f of this._def.checks)if(f.kind==="min")i.data.length<f.value&&(u=this._getOrReturnCtx(i,u),$(u,{code:P.too_small,minimum:f.value,type:"string",inclusive:!0,exact:!1,message:f.message}),o.dirty());else if(f.kind==="max")i.data.length>f.value&&(u=this._getOrReturnCtx(i,u),$(u,{code:P.too_big,maximum:f.value,type:"string",inclusive:!0,exact:!1,message:f.message}),o.dirty());else if(f.kind==="length"){const p=i.data.length>f.value,h=i.data.length<f.value;(p||h)&&(u=this._getOrReturnCtx(i,u),p?$(u,{code:P.too_big,maximum:f.value,type:"string",inclusive:!0,exact:!0,message:f.message}):h&&$(u,{code:P.too_small,minimum:f.value,type:"string",inclusive:!0,exact:!0,message:f.message}),o.dirty())}else if(f.kind==="email")F0.test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"email",code:P.invalid_string,message:f.message}),o.dirty());else if(f.kind==="emoji")eu||(eu=new RegExp(V0,"u")),eu.test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"emoji",code:P.invalid_string,message:f.message}),o.dirty());else if(f.kind==="uuid")U0.test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"uuid",code:P.invalid_string,message:f.message}),o.dirty());else if(f.kind==="nanoid")H0.test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"nanoid",code:P.invalid_string,message:f.message}),o.dirty());else if(f.kind==="cuid")O0.test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"cuid",code:P.invalid_string,message:f.message}),o.dirty());else if(f.kind==="cuid2")L0.test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"cuid2",code:P.invalid_string,message:f.message}),o.dirty());else if(f.kind==="ulid")B0.test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"ulid",code:P.invalid_string,message:f.message}),o.dirty());else if(f.kind==="url")try{new URL(i.data)}catch{u=this._getOrReturnCtx(i,u),$(u,{validation:"url",code:P.invalid_string,message:f.message}),o.dirty()}else f.kind==="regex"?(f.regex.lastIndex=0,f.regex.test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"regex",code:P.invalid_string,message:f.message}),o.dirty())):f.kind==="trim"?i.data=i.data.trim():f.kind==="includes"?i.data.includes(f.value,f.position)||(u=this._getOrReturnCtx(i,u),$(u,{code:P.invalid_string,validation:{includes:f.value,position:f.position},message:f.message}),o.dirty()):f.kind==="toLowerCase"?i.data=i.data.toLowerCase():f.kind==="toUpperCase"?i.data=i.data.toUpperCase():f.kind==="startsWith"?i.data.startsWith(f.value)||(u=this._getOrReturnCtx(i,u),$(u,{code:P.invalid_string,validation:{startsWith:f.value},message:f.message}),o.dirty()):f.kind==="endsWith"?i.data.endsWith(f.value)||(u=this._getOrReturnCtx(i,u),$(u,{code:P.invalid_string,validation:{endsWith:f.value},message:f.message}),o.dirty()):f.kind==="datetime"?W0(f).test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{code:P.invalid_string,validation:"datetime",message:f.message}),o.dirty()):f.kind==="date"?K0.test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{code:P.invalid_string,validation:"date",message:f.message}),o.dirty()):f.kind==="time"?J0(f).test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{code:P.invalid_string,validation:"time",message:f.message}),o.dirty()):f.kind==="duration"?G0.test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"duration",code:P.invalid_string,message:f.message}),o.dirty()):f.kind==="ip"?I0(i.data,f.version)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"ip",code:P.invalid_string,message:f.message}),o.dirty()):f.kind==="jwt"?e_(i.data,f.alg)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"jwt",code:P.invalid_string,message:f.message}),o.dirty()):f.kind==="cidr"?t_(i.data,f.version)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"cidr",code:P.invalid_string,message:f.message}),o.dirty()):f.kind==="base64"?X0.test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"base64",code:P.invalid_string,message:f.message}),o.dirty()):f.kind==="base64url"?$0.test(i.data)||(u=this._getOrReturnCtx(i,u),$(u,{validation:"base64url",code:P.invalid_string,message:f.message}),o.dirty()):Ne.assertNever(f);return{status:o.value,value:i.data}}_regex(i,l,o){return this.refinement(u=>i.test(u),{validation:l,code:P.invalid_string,...te.errToObj(o)})}_addCheck(i){return new kn({...this._def,checks:[...this._def.checks,i]})}email(i){return this._addCheck({kind:"email",...te.errToObj(i)})}url(i){return this._addCheck({kind:"url",...te.errToObj(i)})}emoji(i){return this._addCheck({kind:"emoji",...te.errToObj(i)})}uuid(i){return this._addCheck({kind:"uuid",...te.errToObj(i)})}nanoid(i){return this._addCheck({kind:"nanoid",...te.errToObj(i)})}cuid(i){return this._addCheck({kind:"cuid",...te.errToObj(i)})}cuid2(i){return this._addCheck({kind:"cuid2",...te.errToObj(i)})}ulid(i){return this._addCheck({kind:"ulid",...te.errToObj(i)})}base64(i){return this._addCheck({kind:"base64",...te.errToObj(i)})}base64url(i){return this._addCheck({kind:"base64url",...te.errToObj(i)})}jwt(i){return this._addCheck({kind:"jwt",...te.errToObj(i)})}ip(i){return this._addCheck({kind:"ip",...te.errToObj(i)})}cidr(i){return this._addCheck({kind:"cidr",...te.errToObj(i)})}datetime(i){return typeof i=="string"?this._addCheck({kind:"datetime",precision:null,offset:!1,local:!1,message:i}):this._addCheck({kind:"datetime",precision:typeof i?.precision>"u"?null:i?.precision,offset:i?.offset??!1,local:i?.local??!1,...te.errToObj(i?.message)})}date(i){return this._addCheck({kind:"date",message:i})}time(i){return typeof i=="string"?this._addCheck({kind:"time",precision:null,message:i}):this._addCheck({kind:"time",precision:typeof i?.precision>"u"?null:i?.precision,...te.errToObj(i?.message)})}duration(i){return this._addCheck({kind:"duration",...te.errToObj(i)})}regex(i,l){return this._addCheck({kind:"regex",regex:i,...te.errToObj(l)})}includes(i,l){return this._addCheck({kind:"includes",value:i,position:l?.position,...te.errToObj(l?.message)})}startsWith(i,l){return this._addCheck({kind:"startsWith",value:i,...te.errToObj(l)})}endsWith(i,l){return this._addCheck({kind:"endsWith",value:i,...te.errToObj(l)})}min(i,l){return this._addCheck({kind:"min",value:i,...te.errToObj(l)})}max(i,l){return this._addCheck({kind:"max",value:i,...te.errToObj(l)})}length(i,l){return this._addCheck({kind:"length",value:i,...te.errToObj(l)})}nonempty(i){return this.min(1,te.errToObj(i))}trim(){return new kn({...this._def,checks:[...this._def.checks,{kind:"trim"}]})}toLowerCase(){return new kn({...this._def,checks:[...this._def.checks,{kind:"toLowerCase"}]})}toUpperCase(){return new kn({...this._def,checks:[...this._def.checks,{kind:"toUpperCase"}]})}get isDatetime(){return!!this._def.checks.find(i=>i.kind==="datetime")}get isDate(){return!!this._def.checks.find(i=>i.kind==="date")}get isTime(){return!!this._def.checks.find(i=>i.kind==="time")}get isDuration(){return!!this._def.checks.find(i=>i.kind==="duration")}get isEmail(){return!!this._def.checks.find(i=>i.kind==="email")}get isURL(){return!!this._def.checks.find(i=>i.kind==="url")}get isEmoji(){return!!this._def.checks.find(i=>i.kind==="emoji")}get isUUID(){return!!this._def.checks.find(i=>i.kind==="uuid")}get isNANOID(){return!!this._def.checks.find(i=>i.kind==="nanoid")}get isCUID(){return!!this._def.checks.find(i=>i.kind==="cuid")}get isCUID2(){return!!this._def.checks.find(i=>i.kind==="cuid2")}get isULID(){return!!this._def.checks.find(i=>i.kind==="ulid")}get isIP(){return!!this._def.checks.find(i=>i.kind==="ip")}get isCIDR(){return!!this._def.checks.find(i=>i.kind==="cidr")}get isBase64(){return!!this._def.checks.find(i=>i.kind==="base64")}get isBase64url(){return!!this._def.checks.find(i=>i.kind==="base64url")}get minLength(){let i=null;for(const l of this._def.checks)l.kind==="min"&&(i===null||l.value>i)&&(i=l.value);return i}get maxLength(){let i=null;for(const l of this._def.checks)l.kind==="max"&&(i===null||l.value<i)&&(i=l.value);return i}}kn.create=n=>new kn({checks:[],typeName:ce.ZodString,coerce:n?.coerce??!1,...ge(n)});function n_(n,i){const l=(n.toString().split(".")[1]||"").length,o=(i.toString().split(".")[1]||"").length,u=l>o?l:o,f=Number.parseInt(n.toFixed(u).replace(".","")),p=Number.parseInt(i.toFixed(u).replace(".",""));return f%p/10**u}class Ni extends Se{constructor(){super(...arguments),this.min=this.gte,this.max=this.lte,this.step=this.multipleOf}_parse(i){if(this._def.coerce&&(i.data=Number(i.data)),this._getType(i)!==ee.number){const f=this._getOrReturnCtx(i);return $(f,{code:P.invalid_type,expected:ee.number,received:f.parsedType}),fe}let o;const u=new pt;for(const f of this._def.checks)f.kind==="int"?Ne.isInteger(i.data)||(o=this._getOrReturnCtx(i,o),$(o,{code:P.invalid_type,expected:"integer",received:"float",message:f.message}),u.dirty()):f.kind==="min"?(f.inclusive?i.data<f.value:i.data<=f.value)&&(o=this._getOrReturnCtx(i,o),$(o,{code:P.too_small,minimum:f.value,type:"number",inclusive:f.inclusive,exact:!1,message:f.message}),u.dirty()):f.kind==="max"?(f.inclusive?i.data>f.value:i.data>=f.value)&&(o=this._getOrReturnCtx(i,o),$(o,{code:P.too_big,maximum:f.value,type:"number",inclusive:f.inclusive,exact:!1,message:f.message}),u.dirty()):f.kind==="multipleOf"?n_(i.data,f.value)!==0&&(o=this._getOrReturnCtx(i,o),$(o,{code:P.not_multiple_of,multipleOf:f.value,message:f.message}),u.dirty()):f.kind==="finite"?Number.isFinite(i.data)||(o=this._getOrReturnCtx(i,o),$(o,{code:P.not_finite,message:f.message}),u.dirty()):Ne.assertNever(f);return{status:u.value,value:i.data}}gte(i,l){return this.setLimit("min",i,!0,te.toString(l))}gt(i,l){return this.setLimit("min",i,!1,te.toString(l))}lte(i,l){return this.setLimit("max",i,!0,te.toString(l))}lt(i,l){return this.setLimit("max",i,!1,te.toString(l))}setLimit(i,l,o,u){return new Ni({...this._def,checks:[...this._def.checks,{kind:i,value:l,inclusive:o,message:te.toString(u)}]})}_addCheck(i){return new Ni({...this._def,checks:[...this._def.checks,i]})}int(i){return this._addCheck({kind:"int",message:te.toString(i)})}positive(i){return this._addCheck({kind:"min",value:0,inclusive:!1,message:te.toString(i)})}negative(i){return this._addCheck({kind:"max",value:0,inclusive:!1,message:te.toString(i)})}nonpositive(i){return this._addCheck({kind:"max",value:0,inclusive:!0,message:te.toString(i)})}nonnegative(i){return this._addCheck({kind:"min",value:0,inclusive:!0,message:te.toString(i)})}multipleOf(i,l){return this._addCheck({kind:"multipleOf",value:i,message:te.toString(l)})}finite(i){return this._addCheck({kind:"finite",message:te.toString(i)})}safe(i){return this._addCheck({kind:"min",inclusive:!0,value:Number.MIN_SAFE_INTEGER,message:te.toString(i)})._addCheck({kind:"max",inclusive:!0,value:Number.MAX_SAFE_INTEGER,message:te.toString(i)})}get minValue(){let i=null;for(const l of this._def.checks)l.kind==="min"&&(i===null||l.value>i)&&(i=l.value);return i}get maxValue(){let i=null;for(const l of this._def.checks)l.kind==="max"&&(i===null||l.value<i)&&(i=l.value);return i}get isInt(){return!!this._def.checks.find(i=>i.kind==="int"||i.kind==="multipleOf"&&Ne.isInteger(i.value))}get isFinite(){let i=null,l=null;for(const o of this._def.checks){if(o.kind==="finite"||o.kind==="int"||o.kind==="multipleOf")return!0;o.kind==="min"?(l===null||o.value>l)&&(l=o.value):o.kind==="max"&&(i===null||o.value<i)&&(i=o.value)}return Number.isFinite(l)&&Number.isFinite(i)}}Ni.create=n=>new Ni({checks:[],typeName:ce.ZodNumber,coerce:n?.coerce||!1,...ge(n)});class Vr extends Se{constructor(){super(...arguments),this.min=this.gte,this.max=this.lte}_parse(i){if(this._def.coerce)try{i.data=BigInt(i.data)}catch{return this._getInvalidInput(i)}if(this._getType(i)!==ee.bigint)return this._getInvalidInput(i);let o;const u=new pt;for(const f of this._def.checks)f.kind==="min"?(f.inclusive?i.data<f.value:i.data<=f.value)&&(o=this._getOrReturnCtx(i,o),$(o,{code:P.too_small,type:"bigint",minimum:f.value,inclusive:f.inclusive,message:f.message}),u.dirty()):f.kind==="max"?(f.inclusive?i.data>f.value:i.data>=f.value)&&(o=this._getOrReturnCtx(i,o),$(o,{code:P.too_big,type:"bigint",maximum:f.value,inclusive:f.inclusive,message:f.message}),u.dirty()):f.kind==="multipleOf"?i.data%f.value!==BigInt(0)&&(o=this._getOrReturnCtx(i,o),$(o,{code:P.not_multiple_of,multipleOf:f.value,message:f.message}),u.dirty()):Ne.assertNever(f);return{status:u.value,value:i.data}}_getInvalidInput(i){const l=this._getOrReturnCtx(i);return $(l,{code:P.invalid_type,expected:ee.bigint,received:l.parsedType}),fe}gte(i,l){return this.setLimit("min",i,!0,te.toString(l))}gt(i,l){return this.setLimit("min",i,!1,te.toString(l))}lte(i,l){return this.setLimit("max",i,!0,te.toString(l))}lt(i,l){return this.setLimit("max",i,!1,te.toString(l))}setLimit(i,l,o,u){return new Vr({...this._def,checks:[...this._def.checks,{kind:i,value:l,inclusive:o,message:te.toString(u)}]})}_addCheck(i){return new Vr({...this._def,checks:[...this._def.checks,i]})}positive(i){return this._addCheck({kind:"min",value:BigInt(0),inclusive:!1,message:te.toString(i)})}negative(i){return this._addCheck({kind:"max",value:BigInt(0),inclusive:!1,message:te.toString(i)})}nonpositive(i){return this._addCheck({kind:"max",value:BigInt(0),inclusive:!0,message:te.toString(i)})}nonnegative(i){return this._addCheck({kind:"min",value:BigInt(0),inclusive:!0,message:te.toString(i)})}multipleOf(i,l){return this._addCheck({kind:"multipleOf",value:i,message:te.toString(l)})}get minValue(){let i=null;for(const l of this._def.checks)l.kind==="min"&&(i===null||l.value>i)&&(i=l.value);return i}get maxValue(){let i=null;for(const l of this._def.checks)l.kind==="max"&&(i===null||l.value<i)&&(i=l.value);return i}}Vr.create=n=>new Vr({checks:[],typeName:ce.ZodBigInt,coerce:n?.coerce??!1,...ge(n)});class gu extends Se{_parse(i){if(this._def.coerce&&(i.data=!!i.data),this._getType(i)!==ee.boolean){const o=this._getOrReturnCtx(i);return $(o,{code:P.invalid_type,expected:ee.boolean,received:o.parsedType}),fe}return Pt(i.data)}}gu.create=n=>new gu({typeName:ce.ZodBoolean,coerce:n?.coerce||!1,...ge(n)});class vs extends Se{_parse(i){if(this._def.coerce&&(i.data=new Date(i.data)),this._getType(i)!==ee.date){const f=this._getOrReturnCtx(i);return $(f,{code:P.invalid_type,expected:ee.date,received:f.parsedType}),fe}if(Number.isNaN(i.data.getTime())){const f=this._getOrReturnCtx(i);return $(f,{code:P.invalid_date}),fe}const o=new pt;let u;for(const f of this._def.checks)f.kind==="min"?i.data.getTime()<f.value&&(u=this._getOrReturnCtx(i,u),$(u,{code:P.too_small,message:f.message,inclusive:!0,exact:!1,minimum:f.value,type:"date"}),o.dirty()):f.kind==="max"?i.data.getTime()>f.value&&(u=this._getOrReturnCtx(i,u),$(u,{code:P.too_big,message:f.message,inclusive:!0,exact:!1,maximum:f.value,type:"date"}),o.dirty()):Ne.assertNever(f);return{status:o.value,value:new Date(i.data.getTime())}}_addCheck(i){return new vs({...this._def,checks:[...this._def.checks,i]})}min(i,l){return this._addCheck({kind:"min",value:i.getTime(),message:te.toString(l)})}max(i,l){return this._addCheck({kind:"max",value:i.getTime(),message:te.toString(l)})}get minDate(){let i=null;for(const l of this._def.checks)l.kind==="min"&&(i===null||l.value>i)&&(i=l.value);return i!=null?new Date(i):null}get maxDate(){let i=null;for(const l of this._def.checks)l.kind==="max"&&(i===null||l.value<i)&&(i=l.value);return i!=null?new Date(i):null}}vs.create=n=>new vs({checks:[],coerce:n?.coerce||!1,typeName:ce.ZodDate,...ge(n)});class hm extends Se{_parse(i){if(this._getType(i)!==ee.symbol){const o=this._getOrReturnCtx(i);return $(o,{code:P.invalid_type,expected:ee.symbol,received:o.parsedType}),fe}return Pt(i.data)}}hm.create=n=>new hm({typeName:ce.ZodSymbol,...ge(n)});class mm extends Se{_parse(i){if(this._getType(i)!==ee.undefined){const o=this._getOrReturnCtx(i);return $(o,{code:P.invalid_type,expected:ee.undefined,received:o.parsedType}),fe}return Pt(i.data)}}mm.create=n=>new mm({typeName:ce.ZodUndefined,...ge(n)});class gm extends Se{_parse(i){if(this._getType(i)!==ee.null){const o=this._getOrReturnCtx(i);return $(o,{code:P.invalid_type,expected:ee.null,received:o.parsedType}),fe}return Pt(i.data)}}gm.create=n=>new gm({typeName:ce.ZodNull,...ge(n)});class xm extends Se{constructor(){super(...arguments),this._any=!0}_parse(i){return Pt(i.data)}}xm.create=n=>new xm({typeName:ce.ZodAny,...ge(n)});class ym extends Se{constructor(){super(...arguments),this._unknown=!0}_parse(i){return Pt(i.data)}}ym.create=n=>new ym({typeName:ce.ZodUnknown,...ge(n)});class ua extends Se{_parse(i){const l=this._getOrReturnCtx(i);return $(l,{code:P.invalid_type,expected:ee.never,received:l.parsedType}),fe}}ua.create=n=>new ua({typeName:ce.ZodNever,...ge(n)});class bm extends Se{_parse(i){if(this._getType(i)!==ee.undefined){const o=this._getOrReturnCtx(i);return $(o,{code:P.invalid_type,expected:ee.void,received:o.parsedType}),fe}return Pt(i.data)}}bm.create=n=>new bm({typeName:ce.ZodVoid,...ge(n)});class sn extends Se{_parse(i){const{ctx:l,status:o}=this._processInputParams(i),u=this._def;if(l.parsedType!==ee.array)return $(l,{code:P.invalid_type,expected:ee.array,received:l.parsedType}),fe;if(u.exactLength!==null){const p=l.data.length>u.exactLength.value,h=l.data.length<u.exactLength.value;(p||h)&&($(l,{code:p?P.too_big:P.too_small,minimum:h?u.exactLength.value:void 0,maximum:p?u.exactLength.value:void 0,type:"array",inclusive:!0,exact:!0,message:u.exactLength.message}),o.dirty())}if(u.minLength!==null&&l.data.length<u.minLength.value&&($(l,{code:P.too_small,minimum:u.minLength.value,type:"array",inclusive:!0,exact:!1,message:u.minLength.message}),o.dirty()),u.maxLength!==null&&l.data.length>u.maxLength.value&&($(l,{code:P.too_big,maximum:u.maxLength.value,type:"array",inclusive:!0,exact:!1,message:u.maxLength.message}),o.dirty()),l.common.async)return Promise.all([...l.data].map((p,h)=>u.type._parseAsync(new cn(l,p,l.path,h)))).then(p=>pt.mergeArray(o,p));const f=[...l.data].map((p,h)=>u.type._parseSync(new cn(l,p,l.path,h)));return pt.mergeArray(o,f)}get element(){return this._def.type}min(i,l){return new sn({...this._def,minLength:{value:i,message:te.toString(l)}})}max(i,l){return new sn({...this._def,maxLength:{value:i,message:te.toString(l)}})}length(i,l){return new sn({...this._def,exactLength:{value:i,message:te.toString(l)}})}nonempty(i){return this.min(1,i)}}sn.create=(n,i)=>new sn({type:n,minLength:null,maxLength:null,exactLength:null,typeName:ce.ZodArray,...ge(i)});function Si(n){if(n instanceof Ye){const i={};for(const l in n.shape){const o=n.shape[l];i[l]=ca.create(Si(o))}return new Ye({...n._def,shape:()=>i})}else return n instanceof sn?new sn({...n._def,type:Si(n.element)}):n instanceof ca?ca.create(Si(n.unwrap())):n instanceof Ai?Ai.create(Si(n.unwrap())):n instanceof Ba?Ba.create(n.items.map(i=>Si(i))):n}class Ye extends Se{constructor(){super(...arguments),this._cached=null,this.nonstrict=this.passthrough,this.augment=this.extend}_getCached(){if(this._cached!==null)return this._cached;const i=this._def.shape(),l=Ne.objectKeys(i);return this._cached={shape:i,keys:l},this._cached}_parse(i){if(this._getType(i)!==ee.object){const x=this._getOrReturnCtx(i);return $(x,{code:P.invalid_type,expected:ee.object,received:x.parsedType}),fe}const{status:o,ctx:u}=this._processInputParams(i),{shape:f,keys:p}=this._getCached(),h=[];if(!(this._def.catchall instanceof ua&&this._def.unknownKeys==="strip"))for(const x in u.data)p.includes(x)||h.push(x);const m=[];for(const x of p){const y=f[x],w=u.data[x];m.push({key:{status:"valid",value:x},value:y._parse(new cn(u,w,u.path,x)),alwaysSet:x in u.data})}if(this._def.catchall instanceof ua){const x=this._def.unknownKeys;if(x==="passthrough")for(const y of h)m.push({key:{status:"valid",value:y},value:{status:"valid",value:u.data[y]}});else if(x==="strict")h.length>0&&($(u,{code:P.unrecognized_keys,keys:h}),o.dirty());else if(x!=="strip")throw new Error("Internal ZodObject error: invalid unknownKeys value.")}else{const x=this._def.catchall;for(const y of h){const w=u.data[y];m.push({key:{status:"valid",value:y},value:x._parse(new cn(u,w,u.path,y)),alwaysSet:y in u.data})}}return u.common.async?Promise.resolve().then(async()=>{const x=[];for(const y of m){const w=await y.key,S=await y.value;x.push({key:w,value:S,alwaysSet:y.alwaysSet})}return x}).then(x=>pt.mergeObjectSync(o,x)):pt.mergeObjectSync(o,m)}get shape(){return this._def.shape()}strict(i){return te.errToObj,new Ye({...this._def,unknownKeys:"strict",...i!==void 0?{errorMap:(l,o)=>{const u=this._def.errorMap?.(l,o).message??o.defaultError;return l.code==="unrecognized_keys"?{message:te.errToObj(i).message??u}:{message:u}}}:{}})}strip(){return new Ye({...this._def,unknownKeys:"strip"})}passthrough(){return new Ye({...this._def,unknownKeys:"passthrough"})}extend(i){return new Ye({...this._def,shape:()=>({...this._def.shape(),...i})})}merge(i){return new Ye({unknownKeys:i._def.unknownKeys,catchall:i._def.catchall,shape:()=>({...this._def.shape(),...i._def.shape()}),typeName:ce.ZodObject})}setKey(i,l){return this.augment({[i]:l})}catchall(i){return new Ye({...this._def,catchall:i})}pick(i){const l={};for(const o of Ne.objectKeys(i))i[o]&&this.shape[o]&&(l[o]=this.shape[o]);return new Ye({...this._def,shape:()=>l})}omit(i){const l={};for(const o of Ne.objectKeys(this.shape))i[o]||(l[o]=this.shape[o]);return new Ye({...this._def,shape:()=>l})}deepPartial(){return Si(this)}partial(i){const l={};for(const o of Ne.objectKeys(this.shape)){const u=this.shape[o];i&&!i[o]?l[o]=u:l[o]=u.optional()}return new Ye({...this._def,shape:()=>l})}required(i){const l={};for(const o of Ne.objectKeys(this.shape))if(i&&!i[o])l[o]=this.shape[o];else{let f=this.shape[o];for(;f instanceof ca;)f=f._def.innerType;l[o]=f}return new Ye({...this._def,shape:()=>l})}keyof(){return kg(Ne.objectKeys(this.shape))}}Ye.create=(n,i)=>new Ye({shape:()=>n,unknownKeys:"strip",catchall:ua.create(),typeName:ce.ZodObject,...ge(i)});Ye.strictCreate=(n,i)=>new Ye({shape:()=>n,unknownKeys:"strict",catchall:ua.create(),typeName:ce.ZodObject,...ge(i)});Ye.lazycreate=(n,i)=>new Ye({shape:n,unknownKeys:"strip",catchall:ua.create(),typeName:ce.ZodObject,...ge(i)});class _s extends Se{_parse(i){const{ctx:l}=this._processInputParams(i),o=this._def.options;function u(f){for(const h of f)if(h.result.status==="valid")return h.result;for(const h of f)if(h.result.status==="dirty")return l.common.issues.push(...h.ctx.common.issues),h.result;const p=f.map(h=>new Dn(h.ctx.common.issues));return $(l,{code:P.invalid_union,unionErrors:p}),fe}if(l.common.async)return Promise.all(o.map(async f=>{const p={...l,common:{...l.common,issues:[]},parent:null};return{result:await f._parseAsync({data:l.data,path:l.path,parent:p}),ctx:p}})).then(u);{let f;const p=[];for(const m of o){const x={...l,common:{...l.common,issues:[]},parent:null},y=m._parseSync({data:l.data,path:l.path,parent:x});if(y.status==="valid")return y;y.status==="dirty"&&!f&&(f={result:y,ctx:x}),x.common.issues.length&&p.push(x.common.issues)}if(f)return l.common.issues.push(...f.ctx.common.issues),f.result;const h=p.map(m=>new Dn(m));return $(l,{code:P.invalid_union,unionErrors:h}),fe}}get options(){return this._def.options}}_s.create=(n,i)=>new _s({options:n,typeName:ce.ZodUnion,...ge(i)});function xu(n,i){const l=la(n),o=la(i);if(n===i)return{valid:!0,data:n};if(l===ee.object&&o===ee.object){const u=Ne.objectKeys(i),f=Ne.objectKeys(n).filter(h=>u.indexOf(h)!==-1),p={...n,...i};for(const h of f){const m=xu(n[h],i[h]);if(!m.valid)return{valid:!1};p[h]=m.data}return{valid:!0,data:p}}else if(l===ee.array&&o===ee.array){if(n.length!==i.length)return{valid:!1};const u=[];for(let f=0;f<n.length;f++){const p=n[f],h=i[f],m=xu(p,h);if(!m.valid)return{valid:!1};u.push(m.data)}return{valid:!0,data:u}}else return l===ee.date&&o===ee.date&&+n==+i?{valid:!0,data:n}:{valid:!1}}class Ss extends Se{_parse(i){const{status:l,ctx:o}=this._processInputParams(i),u=(f,p)=>{if(dm(f)||dm(p))return fe;const h=xu(f.value,p.value);return h.valid?((fm(f)||fm(p))&&l.dirty(),{status:l.value,value:h.data}):($(o,{code:P.invalid_intersection_types}),fe)};return o.common.async?Promise.all([this._def.left._parseAsync({data:o.data,path:o.path,parent:o}),this._def.right._parseAsync({data:o.data,path:o.path,parent:o})]).then(([f,p])=>u(f,p)):u(this._def.left._parseSync({data:o.data,path:o.path,parent:o}),this._def.right._parseSync({data:o.data,path:o.path,parent:o}))}}Ss.create=(n,i,l)=>new Ss({left:n,right:i,typeName:ce.ZodIntersection,...ge(l)});class Ba extends Se{_parse(i){const{status:l,ctx:o}=this._processInputParams(i);if(o.parsedType!==ee.array)return $(o,{code:P.invalid_type,expected:ee.array,received:o.parsedType}),fe;if(o.data.length<this._def.items.length)return $(o,{code:P.too_small,minimum:this._def.items.length,inclusive:!0,exact:!1,type:"array"}),fe;!this._def.rest&&o.data.length>this._def.items.length&&($(o,{code:P.too_big,maximum:this._def.items.length,inclusive:!0,exact:!1,type:"array"}),l.dirty());const f=[...o.data].map((p,h)=>{const m=this._def.items[h]||this._def.rest;return m?m._parse(new cn(o,p,o.path,h)):null}).filter(p=>!!p);return o.common.async?Promise.all(f).then(p=>pt.mergeArray(l,p)):pt.mergeArray(l,f)}get items(){return this._def.items}rest(i){return new Ba({...this._def,rest:i})}}Ba.create=(n,i)=>{if(!Array.isArray(n))throw new Error("You must pass an array of schemas to z.tuple([ ... ])");return new Ba({items:n,typeName:ce.ZodTuple,rest:null,...ge(i)})};class ws extends Se{get keySchema(){return this._def.keyType}get valueSchema(){return this._def.valueType}_parse(i){const{status:l,ctx:o}=this._processInputParams(i);if(o.parsedType!==ee.object)return $(o,{code:P.invalid_type,expected:ee.object,received:o.parsedType}),fe;const u=[],f=this._def.keyType,p=this._def.valueType;for(const h in o.data)u.push({key:f._parse(new cn(o,h,o.path,h)),value:p._parse(new cn(o,o.data[h],o.path,h)),alwaysSet:h in o.data});return o.common.async?pt.mergeObjectAsync(l,u):pt.mergeObjectSync(l,u)}get element(){return this._def.valueType}static create(i,l,o){return l instanceof Se?new ws({keyType:i,valueType:l,typeName:ce.ZodRecord,...ge(o)}):new ws({keyType:kn.create(),valueType:i,typeName:ce.ZodRecord,...ge(l)})}}class vm extends Se{get keySchema(){return this._def.keyType}get valueSchema(){return this._def.valueType}_parse(i){const{status:l,ctx:o}=this._processInputParams(i);if(o.parsedType!==ee.map)return $(o,{code:P.invalid_type,expected:ee.map,received:o.parsedType}),fe;const u=this._def.keyType,f=this._def.valueType,p=[...o.data.entries()].map(([h,m],x)=>({key:u._parse(new cn(o,h,o.path,[x,"key"])),value:f._parse(new cn(o,m,o.path,[x,"value"]))}));if(o.common.async){const h=new Map;return Promise.resolve().then(async()=>{for(const m of p){const x=await m.key,y=await m.value;if(x.status==="aborted"||y.status==="aborted")return fe;(x.status==="dirty"||y.status==="dirty")&&l.dirty(),h.set(x.value,y.value)}return{status:l.value,value:h}})}else{const h=new Map;for(const m of p){const x=m.key,y=m.value;if(x.status==="aborted"||y.status==="aborted")return fe;(x.status==="dirty"||y.status==="dirty")&&l.dirty(),h.set(x.value,y.value)}return{status:l.value,value:h}}}}vm.create=(n,i,l)=>new vm({valueType:i,keyType:n,typeName:ce.ZodMap,...ge(l)});class Pr extends Se{_parse(i){const{status:l,ctx:o}=this._processInputParams(i);if(o.parsedType!==ee.set)return $(o,{code:P.invalid_type,expected:ee.set,received:o.parsedType}),fe;const u=this._def;u.minSize!==null&&o.data.size<u.minSize.value&&($(o,{code:P.too_small,minimum:u.minSize.value,type:"set",inclusive:!0,exact:!1,message:u.minSize.message}),l.dirty()),u.maxSize!==null&&o.data.size>u.maxSize.value&&($(o,{code:P.too_big,maximum:u.maxSize.value,type:"set",inclusive:!0,exact:!1,message:u.maxSize.message}),l.dirty());const f=this._def.valueType;function p(m){const x=new Set;for(const y of m){if(y.status==="aborted")return fe;y.status==="dirty"&&l.dirty(),x.add(y.value)}return{status:l.value,value:x}}const h=[...o.data.values()].map((m,x)=>f._parse(new cn(o,m,o.path,x)));return o.common.async?Promise.all(h).then(m=>p(m)):p(h)}min(i,l){return new Pr({...this._def,minSize:{value:i,message:te.toString(l)}})}max(i,l){return new Pr({...this._def,maxSize:{value:i,message:te.toString(l)}})}size(i,l){return this.min(i,l).max(i,l)}nonempty(i){return this.min(1,i)}}Pr.create=(n,i)=>new Pr({valueType:n,minSize:null,maxSize:null,typeName:ce.ZodSet,...ge(i)});class _m extends Se{get schema(){return this._def.getter()}_parse(i){const{ctx:l}=this._processInputParams(i);return this._def.getter()._parse({data:l.data,path:l.path,parent:l})}}_m.create=(n,i)=>new _m({getter:n,typeName:ce.ZodLazy,...ge(i)});class Sm extends Se{_parse(i){if(i.data!==this._def.value){const l=this._getOrReturnCtx(i);return $(l,{received:l.data,code:P.invalid_literal,expected:this._def.value}),fe}return{status:"valid",value:i.data}}get value(){return this._def.value}}Sm.create=(n,i)=>new Sm({value:n,typeName:ce.ZodLiteral,...ge(i)});function kg(n,i){return new ki({values:n,typeName:ce.ZodEnum,...ge(i)})}class ki extends Se{_parse(i){if(typeof i.data!="string"){const l=this._getOrReturnCtx(i),o=this._def.values;return $(l,{expected:Ne.joinValues(o),received:l.parsedType,code:P.invalid_type}),fe}if(this._cache||(this._cache=new Set(this._def.values)),!this._cache.has(i.data)){const l=this._getOrReturnCtx(i),o=this._def.values;return $(l,{received:l.data,code:P.invalid_enum_value,options:o}),fe}return Pt(i.data)}get options(){return this._def.values}get enum(){const i={};for(const l of this._def.values)i[l]=l;return i}get Values(){const i={};for(const l of this._def.values)i[l]=l;return i}get Enum(){const i={};for(const l of this._def.values)i[l]=l;return i}extract(i,l=this._def){return ki.create(i,{...this._def,...l})}exclude(i,l=this._def){return ki.create(this.options.filter(o=>!i.includes(o)),{...this._def,...l})}}ki.create=kg;class wm extends Se{_parse(i){const l=Ne.getValidEnumValues(this._def.values),o=this._getOrReturnCtx(i);if(o.parsedType!==ee.string&&o.parsedType!==ee.number){const u=Ne.objectValues(l);return $(o,{expected:Ne.joinValues(u),received:o.parsedType,code:P.invalid_type}),fe}if(this._cache||(this._cache=new Set(Ne.getValidEnumValues(this._def.values))),!this._cache.has(i.data)){const u=Ne.objectValues(l);return $(o,{received:o.data,code:P.invalid_enum_value,options:u}),fe}return Pt(i.data)}get enum(){return this._def.values}}wm.create=(n,i)=>new wm({values:n,typeName:ce.ZodNativeEnum,...ge(i)});class js extends Se{unwrap(){return this._def.type}_parse(i){const{ctx:l}=this._processInputParams(i);if(l.parsedType!==ee.promise&&l.common.async===!1)return $(l,{code:P.invalid_type,expected:ee.promise,received:l.parsedType}),fe;const o=l.parsedType===ee.promise?l.data:Promise.resolve(l.data);return Pt(o.then(u=>this._def.type.parseAsync(u,{path:l.path,errorMap:l.common.contextualErrorMap})))}}js.create=(n,i)=>new js({type:n,typeName:ce.ZodPromise,...ge(i)});class Ti extends Se{innerType(){return this._def.schema}sourceType(){return this._def.schema._def.typeName===ce.ZodEffects?this._def.schema.sourceType():this._def.schema}_parse(i){const{status:l,ctx:o}=this._processInputParams(i),u=this._def.effect||null,f={addIssue:p=>{$(o,p),p.fatal?l.abort():l.dirty()},get path(){return o.path}};if(f.addIssue=f.addIssue.bind(f),u.type==="preprocess"){const p=u.transform(o.data,f);if(o.common.async)return Promise.resolve(p).then(async h=>{if(l.value==="aborted")return fe;const m=await this._def.schema._parseAsync({data:h,path:o.path,parent:o});return m.status==="aborted"?fe:m.status==="dirty"||l.value==="dirty"?Ur(m.value):m});{if(l.value==="aborted")return fe;const h=this._def.schema._parseSync({data:p,path:o.path,parent:o});return h.status==="aborted"?fe:h.status==="dirty"||l.value==="dirty"?Ur(h.value):h}}if(u.type==="refinement"){const p=h=>{const m=u.refinement(h,f);if(o.common.async)return Promise.resolve(m);if(m instanceof Promise)throw new Error("Async refinement encountered during synchronous parse operation. Use .parseAsync instead.");return h};if(o.common.async===!1){const h=this._def.schema._parseSync({data:o.data,path:o.path,parent:o});return h.status==="aborted"?fe:(h.status==="dirty"&&l.dirty(),p(h.value),{status:l.value,value:h.value})}else return this._def.schema._parseAsync({data:o.data,path:o.path,parent:o}).then(h=>h.status==="aborted"?fe:(h.status==="dirty"&&l.dirty(),p(h.value).then(()=>({status:l.value,value:h.value}))))}if(u.type==="transform")if(o.common.async===!1){const p=this._def.schema._parseSync({data:o.data,path:o.path,parent:o});if(!Ei(p))return fe;const h=u.transform(p.value,f);if(h instanceof Promise)throw new Error("Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.");return{status:l.value,value:h}}else return this._def.schema._parseAsync({data:o.data,path:o.path,parent:o}).then(p=>Ei(p)?Promise.resolve(u.transform(p.value,f)).then(h=>({status:l.value,value:h})):fe);Ne.assertNever(u)}}Ti.create=(n,i,l)=>new Ti({schema:n,typeName:ce.ZodEffects,effect:i,...ge(l)});Ti.createWithPreprocess=(n,i,l)=>new Ti({schema:i,effect:{type:"preprocess",transform:n},typeName:ce.ZodEffects,...ge(l)});class ca extends Se{_parse(i){return this._getType(i)===ee.undefined?Pt(void 0):this._def.innerType._parse(i)}unwrap(){return this._def.innerType}}ca.create=(n,i)=>new ca({innerType:n,typeName:ce.ZodOptional,...ge(i)});class Ai extends Se{_parse(i){return this._getType(i)===ee.null?Pt(null):this._def.innerType._parse(i)}unwrap(){return this._def.innerType}}Ai.create=(n,i)=>new Ai({innerType:n,typeName:ce.ZodNullable,...ge(i)});class yu extends Se{_parse(i){const{ctx:l}=this._processInputParams(i);let o=l.data;return l.parsedType===ee.undefined&&(o=this._def.defaultValue()),this._def.innerType._parse({data:o,path:l.path,parent:l})}removeDefault(){return this._def.innerType}}yu.create=(n,i)=>new yu({innerType:n,typeName:ce.ZodDefault,defaultValue:typeof i.default=="function"?i.default:()=>i.default,...ge(i)});class bu extends Se{_parse(i){const{ctx:l}=this._processInputParams(i),o={...l,common:{...l.common,issues:[]}},u=this._def.innerType._parse({data:o.data,path:o.path,parent:{...o}});return bs(u)?u.then(f=>({status:"valid",value:f.status==="valid"?f.value:this._def.catchValue({get error(){return new Dn(o.common.issues)},input:o.data})})):{status:"valid",value:u.status==="valid"?u.value:this._def.catchValue({get error(){return new Dn(o.common.issues)},input:o.data})}}removeCatch(){return this._def.innerType}}bu.create=(n,i)=>new bu({innerType:n,typeName:ce.ZodCatch,catchValue:typeof i.catch=="function"?i.catch:()=>i.catch,...ge(i)});class jm extends Se{_parse(i){if(this._getType(i)!==ee.nan){const o=this._getOrReturnCtx(i);return $(o,{code:P.invalid_type,expected:ee.nan,received:o.parsedType}),fe}return{status:"valid",value:i.data}}}jm.create=n=>new jm({typeName:ce.ZodNaN,...ge(n)});class a_ extends Se{_parse(i){const{ctx:l}=this._processInputParams(i),o=l.data;return this._def.type._parse({data:o,path:l.path,parent:l})}unwrap(){return this._def.type}}class Xu extends Se{_parse(i){const{status:l,ctx:o}=this._processInputParams(i);if(o.common.async)return(async()=>{const f=await this._def.in._parseAsync({data:o.data,path:o.path,parent:o});return f.status==="aborted"?fe:f.status==="dirty"?(l.dirty(),Ur(f.value)):this._def.out._parseAsync({data:f.value,path:o.path,parent:o})})();{const u=this._def.in._parseSync({data:o.data,path:o.path,parent:o});return u.status==="aborted"?fe:u.status==="dirty"?(l.dirty(),{status:"dirty",value:u.value}):this._def.out._parseSync({data:u.value,path:o.path,parent:o})}}static create(i,l){return new Xu({in:i,out:l,typeName:ce.ZodPipeline})}}class vu extends Se{_parse(i){const l=this._def.innerType._parse(i),o=u=>(Ei(u)&&(u.value=Object.freeze(u.value)),u);return bs(l)?l.then(u=>o(u)):o(l)}unwrap(){return this._def.innerType}}vu.create=(n,i)=>new vu({innerType:n,typeName:ce.ZodReadonly,...ge(i)});var ce;(function(n){n.ZodString="ZodString",n.ZodNumber="ZodNumber",n.ZodNaN="ZodNaN",n.ZodBigInt="ZodBigInt",n.ZodBoolean="ZodBoolean",n.ZodDate="ZodDate",n.ZodSymbol="ZodSymbol",n.ZodUndefined="ZodUndefined",n.ZodNull="ZodNull",n.ZodAny="ZodAny",n.ZodUnknown="ZodUnknown",n.ZodNever="ZodNever",n.ZodVoid="ZodVoid",n.ZodArray="ZodArray",n.ZodObject="ZodObject",n.ZodUnion="ZodUnion",n.ZodDiscriminatedUnion="ZodDiscriminatedUnion",n.ZodIntersection="ZodIntersection",n.ZodTuple="ZodTuple",n.ZodRecord="ZodRecord",n.ZodMap="ZodMap",n.ZodSet="ZodSet",n.ZodFunction="ZodFunction",n.ZodLazy="ZodLazy",n.ZodLiteral="ZodLiteral",n.ZodEnum="ZodEnum",n.ZodEffects="ZodEffects",n.ZodNativeEnum="ZodNativeEnum",n.ZodOptional="ZodOptional",n.ZodNullable="ZodNullable",n.ZodDefault="ZodDefault",n.ZodCatch="ZodCatch",n.ZodPromise="ZodPromise",n.ZodBranded="ZodBranded",n.ZodPipeline="ZodPipeline",n.ZodReadonly="ZodReadonly"})(ce||(ce={}));const ln=kn.create,i_=Ni.create,r_=gu.create;ua.create;sn.create;const da=Ye.create;_s.create;Ss.create;Ba.create;const Tg=ws.create,_u=ki.create;js.create;ca.create;Ai.create;function l_(n,i,l){const o=`${n}:v1`;let u,f=i;try{window.parent===window&&(u=window.localStorage);const y=JSON.parse(u?.getItem(o)||"null"),w=l.safeParse(y);w.success&&(f=w.data)}catch{}const p=new Set,h=()=>f,m=y=>{f=typeof y=="function"?y(f):y;try{u?.setItem(o,JSON.stringify(f))}catch{}p.forEach(w=>w())},x=y=>(p.add(y),()=>{p.delete(y)});return{get:h,set:m,useValue:()=>E.useSyncExternalStore(x,h)}}const Rn="GP2 Genetics",Vt=["Score","Rank","Target Score for Deep ScoreCard","Target Score for Light ScoreCard","Genetics Score (light & deep)","Genetics Variants (Causal, Risk or None)","Evidence of Target in Preclinical PD Models Score (light)","Therapeutic MOA Score (deep)","# of Studies in PD in vitro Models (deep)","# of Studies in PD in vivo Models (deep)","Evidence of Target Biology in Patient Samples (light)","# of Studies in PD Patient Samples (deep)","Drug Tractability Score (light & deep)","Structural information Score (deep)","Expression in Relevant Tissue (light & deep)","PD Differential Expression Score (deep)",Rn,"Human Genetics (Lit)","Human PD Patient Samples (Lit)","In Vivo Studies (Lit)","In Vitro / Mechanistic (Lit)","DA Neuron Expression (scRNAseq)","Significant Cell Types (scRNAseq)","Max |Log2FC| (scRNAseq)"],s_={search:"",selection:"",pathway:"",variant:"",drugClass:"",discoveryGroup:"",diseaseModifying:"",symptom:"",direction:""},o_={Rank:{key:"scores",label:"T2T Scores"},Score:{key:"scores",label:"T2T Scores"},"Target Score for Light ScoreCard":{key:"scores",label:"T2T Scores"},"Target Score for Deep ScoreCard":{key:"scores",label:"T2T Scores"},"Genetics Score (light & deep)":{key:"genetics",label:"Genetics"},"Genetics Variants (Causal, Risk or None)":{key:"genetics",label:"Genetics"},"Evidence of Target in Preclinical PD Models Score (light)":{key:"preclinical-t2t",label:"Pre-Clinical Evidence"},"Therapeutic MOA Score (deep)":{key:"preclinical-t2t",label:"Pre-Clinical Evidence"},"# of Studies in PD in vitro Models (deep)":{key:"preclinical-t2t",label:"Pre-Clinical Evidence"},"# of Studies in PD in vivo Models (deep)":{key:"preclinical-t2t",label:"Pre-Clinical Evidence"},"Evidence of Target Biology in Patient Samples (light)":{key:"preclinical-t2t",label:"Pre-Clinical Evidence"},"# of Studies in PD Patient Samples (deep)":{key:"preclinical-t2t",label:"Pre-Clinical Evidence"},"Drug Tractability Score (light & deep)":{key:"tractability",label:"Druggability"},"Structural information Score (deep)":{key:"tractability",label:"Druggability"},"Expression in Relevant Tissue (light & deep)":{key:"expression-t2t",label:"Expression"},"PD Differential Expression Score (deep)":{key:"expression-t2t",label:"Expression"},"DA Neuron Expression (scRNAseq)":{key:"expression-scrna",label:"Expression"},"Significant Cell Types (scRNAseq)":{key:"expression-scrna",label:"Expression"},"Max |Log2FC| (scRNAseq)":{key:"expression-scrna",label:"Expression"},"Human Genetics (Lit)":{key:"preclinical-lit",label:"Pre-Clinical Evidence"},"Human PD Patient Samples (Lit)":{key:"preclinical-lit",label:"Pre-Clinical Evidence"},"In Vivo Studies (Lit)":{key:"preclinical-lit",label:"Pre-Clinical Evidence"},"In Vitro / Mechanistic (Lit)":{key:"preclinical-lit",label:"Pre-Clinical Evidence"},[Rn]:{key:"genetics",label:"Genetics"}},c_={Rank:null,Score:null,"Target Score for Light ScoreCard":1,"Target Score for Deep ScoreCard":1,"Genetics Score (light & deep)":1.5,"Genetics Variants (Causal, Risk or None)":1,"Evidence of Target in Preclinical PD Models Score (light)":1,"Therapeutic MOA Score (deep)":.75,"# of Studies in PD in vitro Models (deep)":.5,"# of Studies in PD in vivo Models (deep)":.5,"Evidence of Target Biology in Patient Samples (light)":1,"# of Studies in PD Patient Samples (deep)":.5,"Drug Tractability Score (light & deep)":1,"Structural information Score (deep)":.5,"Expression in Relevant Tissue (light & deep)":.75,"PD Differential Expression Score (deep)":.5,"DA Neuron Expression (scRNAseq)":.5,"Significant Cell Types (scRNAseq)":.5,"Max |Log2FC| (scRNAseq)":.5,"Human Genetics (Lit)":1,"Human PD Patient Samples (Lit)":1,"In Vivo Studies (Lit)":1,"In Vitro / Mechanistic (Lit)":1,[Rn]:1},fa={Rank:"Expert Rank",Score:"Weight Score","Target Score for Light ScoreCard":"Light Score","Target Score for Deep ScoreCard":"Deep Score","Genetics Score (light & deep)":"Genetics","Genetics Variants (Causal, Risk or None)":"Variant Type","Evidence of Target in Preclinical PD Models Score (light)":"Preclinical Lit","Therapeutic MOA Score (deep)":"MOA Score","# of Studies in PD in vitro Models (deep)":"In Vitro Studies","# of Studies in PD in vivo Models (deep)":"In Vivo Studies","Evidence of Target Biology in Patient Samples (light)":"Patient Evidence","# of Studies in PD Patient Samples (deep)":"Patient Studies","Drug Tractability Score (light & deep)":"Tractability","Structural information Score (deep)":"Structural Score","Expression in Relevant Tissue (light & deep)":"Expression","PD Differential Expression Score (deep)":"Diff. Expr.","DA Neuron Expression (scRNAseq)":"DA Expr.","Significant Cell Types (scRNAseq)":"Sig. CTs","Max |Log2FC| (scRNAseq)":"Max |FC|","Human Genetics (Lit)":"HG Lit","Human PD Patient Samples (Lit)":"Patient Lit","In Vivo Studies (Lit)":"In Vivo Lit","In Vitro / Mechanistic (Lit)":"In Vitro Lit",[Rn]:"GP2 Genetics"},$u={Rank:"Experts delivered presentations and engaged in discussions on the top 21 targets before ranking them. Each target was scored in two areas: (1) the level of excitement in advancing the target as a potential therapy for people with PD, and (2) the feasibility of de-risking the plan and making meaningful progress toward development. Scores (30 = high, 0 = low) were averaged across members in each area and then combined to generate the final ranking. Beyond the top 21, targets 22–59 are ordered by Deep Score and the remainder by Light Score.",Score:"Weighted composite score computed from all evidence columns. Adjust via Column Weights panel.","Target Score for Light ScoreCard":"The Light Score is a sum of all the “light” scorecard categories. This was reviewed at an in-person T2T workshop with target and drug discovery experts. Additional considerations included each target’s stage of discovery, association with PD-relevant pathways, and potential safety liabilities. These discussions resulted in a prioritized list of 59 targets.","Target Score for Deep ScoreCard":"The Deep Score is a sum of all the “deep” scorecard categories. The Deep Score and Target Profile Decks were then used to conduct a more comprehensive diligence process on the 59 targets. During a two-day T2T workshop, target and drug discovery experts systematically reviewed the Deep Score and Target Profile Decks, with additional factors such as industry activity taken into account. This process refined the list to 21 prioritized targets.","Genetics Score (light & deep)":"Genetic evidence in PD patients including GWAS variants and TWAS/PWAS links to expression. Targets were scored as 0 if no associated variant, 1 if supported as a risk variant, and 2 if supported as a causal variant.","Genetics Variants (Causal, Risk or None)":"Score is based on the strength of the variant’s association with PD: causal = 1, risk-associated = 0.5, non-causal = 0.","Evidence of Target in Preclinical PD Models Score (light)":"Evidence of target efficacy in PD preclinical models and PD patient samples. Targets were scored 0 for limited or inconsistent preliminary data, 1 for moderate evidence from a few studies with limitations (e.g., variability, small samples), and 2 for strong evidence replicated across studies with clear links to disease outcomes.","Therapeutic MOA Score (deep)":"A therapeutic MOA Score was assigned to each target. Targets received a score of 2 if the therapeutic directionality was clear and a score of 0 if it was unclear. Deeper analysis of target literature including describing number of PD preclinical in vitro and in vivo studies and number of PD patient sample studies. Same target scoring criteria as light scorecard.","# of Studies in PD in vitro Models (deep)":"Number of studies identified in in vitro PD models","# of Studies in PD in vivo Models (deep)":"Number of studies identified in in vivo PD models","Evidence of Target Biology in Patient Samples (light)":"Evidence of target efficacy in PD preclinical models and PD patient samples. Targets were scored 0 for limited or inconsistent preliminary data, 1 for moderate evidence from a few studies with limitations (e.g., variability, small samples), and 2 for strong evidence replicated across studies with clear links to disease outcomes.","# of Studies in PD Patient Samples (deep)":"Number of studies identified in human PD patient samples","Drug Tractability Score (light & deep)":"Druggability scores reflect modality suitability: 2 = approved or advanced therapies (SM, antibody, PROTAC, ASO, gene, protein/peptide, or structure with ligand), 1.5 = early-stage or straightforward druggable family approaches, 1 = viable but less established modalities (e.g., Ph1 gene/ASO/antibody/protein), 0.5 = challenging druggable family approaches, 0 = not tractable.","Structural information Score (deep)":"Druggability criteria same as used in the light scorecard. Structural scores were defined as: 2 = human protein with ligand (<2.5Å), 1.5 = unbound human (<2Å) or bound (2.5–3.5Å), 1 = unbound human (2–3Å), 0.5 = non-human (<3Å) or predicted (AlphaFold, plDDT>90), 0 = none.","Expression in Relevant Tissue (light & deep)":"Expression in CNS-relevant tissues.","PD Differential Expression Score (deep)":"Expression in specific brain cell types and in the periphery.","DA Neuron Expression (scRNAseq)":"Percentage of dopaminergic neurons expressing the gene in normal substantia nigra (CZI CELLxGENE scRNAseq)","Significant Cell Types (scRNAseq)":"Number of cell types (out of 8) with significant differential expression in PD vs Normal (padj < 0.05, DESeq2)","Max |Log2FC| (scRNAseq)":"Largest absolute log2 fold change across all substantia nigra cell types, PD vs Normal (DESeq2)","Human Genetics (Lit)":"Literature review score (0–2): strength of human genetic association evidence from case-control / GWAS studies","Human PD Patient Samples (Lit)":"Literature review score (0–2): strength of evidence from PD patient tissue/biofluid studies (postmortem brain, CSF, blood/PBMC, gut) measuring the target","In Vivo Studies (Lit)":"Literature review score (0–2): strength of in vivo experimental evidence from animal models","In Vitro / Mechanistic (Lit)":"Literature review score (0–2): strength of in vitro and mechanistic evidence from cell-based studies",[Rn]:"Binary GP2 GWAS Locus Browser flag: 1 if the target appears on the GP2 browser, 0 if it does not. Excludes GP2's composite evidence score, which bundles in literature and other sections."},Ua=new Set([Rn,"Human Genetics (Lit)","Human PD Patient Samples (Lit)","In Vivo Studies (Lit)","In Vitro / Mechanistic (Lit)","DA Neuron Expression (scRNAseq)","Significant Cell Types (scRNAseq)","Max |Log2FC| (scRNAseq)"]);function Ku(){return Object.fromEntries(Vt.map(n=>[n,{enabled:!0,weight:c_[n]}]))}function u_(n){return Vt.filter(i=>i==="Score"||n[i].enabled)}function Ju(n){return o_[n]??{key:"other",label:"Other"}}function d_(n){const i=[];for(const[l,o]of n.entries()){const u=Ju(o),f=i.at(-1);!f||f.key!==u.key?i.push({...u,start:l,count:1}):f.count+=1}return i}function Em(n,i){const l=i[n.start]==="Score"?1:0;return n.count-l>=1}function f_(n){const i=fa[n],l=`${i} ${n}`.toLowerCase();return/\(l&d\)/i.test(i)||l.includes("light & deep")?"both":i==="Light Score"||/\(l\)/i.test(i)||l.includes("(light)")?"light":i==="Deep Score"||/\(d\)/i.test(i)||l.includes("(deep)")?"deep":""}function de(n){return n==null?"":String(n)}function p_(n,i){const l=de(n).trim(),o=l.toLowerCase();if(!l||o==="data not collected"||o==="not available"||o==="not available; complex")return null;if(o==="yes"||o==="yes&cns"||o==="selected")return 1;if(o==="no"||o==="not included")return 0;if(o==="causal gene")return 1;if(o==="risk gene")return .5;if(o==="none"&&i==="Genetics Variants (Causal, Risk or None)")return 0;if(o==="high")return 1;if(o==="moderate")return .66;if(o==="low")return .33;if(o==="not_tractable")return 0;const u=Number.parseFloat(l);return Number.isNaN(u)?null:u}function h_(n){return n==="Lysophosphatidylinositol"?"LysoPI.":n}function Oa(n){return[...new Set(n.filter(i=>!!i))].sort()}function m_(n){return Object.fromEntries(Vt.map(i=>{let l=Number.POSITIVE_INFINITY,o=Number.NEGATIVE_INFINITY;for(const u of n){const f=u.encoded[i];f!==null&&(l=Math.min(l,f),o=Math.max(o,f))}return[i,{min:l,max:o}]}))}function Or(n,i){return n===null?null:n.toFixed(i).replace(/\.0+$/,"").replace(/(\.\d*?)0+$/,"$1")}function ia(n){return n===null?null:n.toFixed(1)}function g_(n){return n?.match(/([^/\\]+)\.html$/i)?.[1]??null}function x_(n){const i="Data Not Collected";return{Rank:String(n.rank),"Target (Gene Name)":n.display_name,"Real Gene ID":n.gene_symbol,Pathway:n.pathway,"Protein Name":n.protein_name,"UniProt IDs":n.uniprot_ids.join("; "),"Ensembl ID":n.ensembl_id??"","Selected as a Top 59 Target":n.selected_top_59?"Selected":"Not included","Selected as a Top 21 Target":n.selected_top_21?"Selected":"Not included","Disease Modifying Target":n.disease_modifying?"yes":"no","Symptomology Target":n.symptomatology?"yes":"no","Therapeutic Direction":n.therapeutic_direction,"Drug Discovery Group":n.drug_discovery_group,"Target Score for Light ScoreCard":ia(n.light_scorecard),"Target Score for Deep ScoreCard":ia(n.deep_scorecard)??i,"Target Score for Top 21":ia(n.top_21_score)??i,"Genetics Score (light & deep)":Or(n.genetics_score,2),"Genetics Variants (Causal, Risk or None)":n.genetics_classification,"TWAS & PWAS Data Available For Target Variants":n.twas_pwas_interpretation,"Evidence of Target in Preclinical PD Models Score (light)":ia(n.preclinical_model_score),"Therapeutic MOA Score (deep)":Or(n.therapeutic_moa_score,2)??i,"# of Studies in PD in vitro Models (deep)":n.in_vitro_study_count===null?i:String(n.in_vitro_study_count),"# of Studies in PD in vivo Models (deep)":n.in_vivo_study_count===null?i:String(n.in_vivo_study_count),"Evidence of Target Biology in Patient Samples (light)":ia(n.patient_sample_score),"# of Studies in PD Patient Samples (deep)":n.patient_study_count===null?i:String(n.patient_study_count),"Drug Tractability Score (light & deep)":ia(n.drug_tractability_score),"Structural information Score (deep)":Or(n.structural_information_score,2)??i,"Expression in Relevant Tissue (light & deep)":Or(n.relevant_tissue_expression_score,2),"PD Differential Expression Score (deep)":Or(n.pd_differential_expression_score,2)??i,"PD Differential Expression Direction":n.pd_differential_expression_direction,"Human Phenotypes Associated with Genetic Mutations at the Target Locus":n.human_phenotypes,"Human Liabilities Observed in Clinical Trials":n.human_clinical_liabilities,"Adverse Effects Observed in Preclinical Models":n.preclinical_adverse_effects,"Drug Target Class":n.drug_target_class,"Tractability Score for Small Molecule":n.small_molecule_tractability,"Tractability Score for Antibody":n.antibody_tractability,"Tractability Score for Protac":n.protac_tractability,"Drug Tractability Score":ia(n.drug_tractability_score),"Structural Information Score":ia(n.structural_information_score)??"","DA Neuron Expression (scRNAseq)":n.da_neuron_expression===null?null:String(n.da_neuron_expression),"Significant Cell Types (scRNAseq)":n.significant_cell_type_count===null?null:String(n.significant_cell_type_count),"Max |Log2FC| (scRNAseq)":n.maximum_absolute_log2fc===null?null:String(n.maximum_absolute_log2fc),"Human Genetics (Lit)":n.human_genetics_literature_score===null?null:String(n.human_genetics_literature_score),"Human PD Patient Samples (Lit)":n.patient_samples_literature_score===null?null:String(n.patient_samples_literature_score),"In Vivo Studies (Lit)":n.in_vivo_literature_score===null?null:String(n.in_vivo_literature_score),"In Vitro / Mechanistic (Lit)":n.in_vitro_literature_score===null?null:String(n.in_vitro_literature_score),[Rn]:n.gp2_genetics?"1":"0"}}function y_(n){const i=n.targets.map((f,p)=>{const h=x_(f),m=de(h["Real Gene ID"]).trim(),x=de(h["Target (Gene Name)"]).trim(),y=m||x;let w=de(h.Pathway);w==="Unknown/Other Function"&&(w="Unknown/Other"),h["Drug Target Class"]==="Transcription Factor"&&(h["Drug Target Class"]="TF"),h["Drug Target Class"]==="Nuclear Receptor"&&(h["Drug Target Class"]="NR"),h["Genetics Variants (Causal, Risk or None)"]==="Data Not Collected"&&(h["Genetics Variants (Causal, Risk or None)"]="N/A"),de(h["Therapeutic Direction"]).trim()==="Data Not Collected"&&(h["Therapeutic Direction"]="N/A");const S=Object.fromEntries(Vt.map(_=>[_,p_(h[_],_)]));return{sourceIndex:p,geneId:m,profileSlug:g_(f.profile_source_uri),displayName:y,targetLabel:h_(y),pathway:w,meta:h,encoded:S,synonyms:f.synonyms.map(_=>_.toLowerCase())}}),l=["Causal Gene","Risk Gene","None","N/A"],o=Oa(i.map(f=>de(f.meta["Genetics Variants (Causal, Risk or None)"]))),u={pathways:Oa(i.map(f=>f.pathway)),variants:[...l.filter(f=>o.includes(f)),...o.filter(f=>!l.includes(f))],drugClasses:Oa(i.map(f=>de(f.meta["Drug Target Class"]))),discoveryGroups:Oa(i.map(f=>de(f.meta["Drug Discovery Group"]))),diseaseModifying:Oa(i.map(f=>de(f.meta["Disease Modifying Target"]))),symptoms:Oa(i.map(f=>de(f.meta["Symptomology Target"]))),directions:Oa(i.map(f=>de(f.meta["Therapeutic Direction"]).trim()))};return{rows:i,baseStats:m_(i),options:u}}function zs(n,i,l){if(n===null)return null;if(i===Rn)return Math.max(0,Math.min(1,n));const{min:o,max:u}=l[i];if(u===o)return n>0?1:0;let f=(n-o)/(u-o);return i==="Rank"&&(f=1-f),Math.round(f*1e3)/1e3}function b_(n,i){const l=n.rows.map(f=>{let p=0,h=0;for(const x of Vt){if(x==="Score"||x==="Rank")continue;const y=i[x];if(!y.enabled||!y.weight)continue;const w=zs(f.encoded[x],x,n.baseStats);w!==null&&(p+=w*y.weight,h+=y.weight)}const m=Math.round((h>0?p/h:0)*1e3)/1e3;return{...f,meta:{...f.meta,Score:m},encoded:{...f.encoded,Score:m}}}),o={...n.baseStats},u=l.map(f=>f.encoded.Score??0);return o.Score={min:Math.min(...u),max:Math.max(...u)},{rows:l,stats:o}}function tu(n,i,l){const o=i.search.toLowerCase(),u=n.filter(h=>{const m=h.meta,x=!i.selection||i.selection==="top59"&&m["Selected as a Top 59 Target"]==="Selected"||i.selection==="top21"&&m["Selected as a Top 21 Target"]==="Selected",y=[h.geneId,h.displayName,de(m["Target (Gene Name)"]),de(m["Protein Name"]),...h.synonyms].join("|").toLowerCase();return x&&(!i.pathway||h.pathway===i.pathway)&&(!i.variant||m["Genetics Variants (Causal, Risk or None)"]===i.variant)&&(!i.drugClass||m["Drug Target Class"]===i.drugClass)&&(!i.discoveryGroup||m["Drug Discovery Group"]===i.discoveryGroup)&&(!i.diseaseModifying||m["Disease Modifying Target"]===i.diseaseModifying)&&(!i.symptom||m["Symptomology Target"]===i.symptom)&&(!i.direction||de(m["Therapeutic Direction"]).trim()===i.direction)&&(!o||y.includes(o))});if(!l.column||!l.direction)return u;const f=l.column,p=l.direction;return u.sort((h,m)=>{if(f==="target"){const S=h.displayName.toLowerCase().localeCompare(m.displayName.toLowerCase());return p==="asc"?S:-S}const x=h.encoded[f],y=m.encoded[f];if(x===null&&y===null)return h.sourceIndex-m.sourceIndex;if(x===null)return 1;if(y===null)return-1;const w=x-y;return p==="asc"?w:-w})}function v_(n,i){return n.column!==i?{column:i,direction:"asc"}:n.direction==="asc"?{column:i,direction:"desc"}:{column:null,direction:null}}function Nm(n,i){if(n===null)return"#E8E8E8";const l=Math.max(0,Math.min(1,n)),[o,u,f]=i,p=Math.round(251+(o-251)*l),h=Math.round(250+(u-250)*l),m=Math.round(244+(f-244)*l);return`rgb(${p},${h},${m})`}function Rs(n,i){return i==="Score"?"#D9D9D9":Ua.has(i)?Nm(n,[93,124,163]):Nm(n,[216,221,82])}const Su="DA Neuron Expression (scRNAseq)",wu="Rank",ju={Inhibit:"#0072b2",Activate:"#009e73",Unclear:"#cc79a7","N/A":"#b7b7b0"},__=["Inhibit","Activate","Unclear","N/A"],S_=["Pathway","Drug Discovery Group","Therapeutic Direction","Drug Target Class"],Ms={Pathway:{label:"Pathway",description:"Biological pathway implicated in PD."},"Drug Discovery Group":{label:"Discovery Group",description:"Drug discovery stage: Group I (no tool compounds), Group II (pre-clinical tool compounds), Group III (drugs in clinical studies).",order:["Group I","Group II","Group III"]},"Therapeutic Direction":{label:"Direction",description:"Whether the target should be activated or inhibited.",order:["Inhibit","Activate","Unclear"]},"Drug Target Class":{label:"Drug Class",description:"Druggable target class."}},w_={"meta:Pathway":"Pathway","meta:Drug Discovery Group":"Drug Discovery Group","meta:Therapeutic Direction":"Therapeutic Direction","meta:Drug Target Class":"Drug Target Class"},Ag=new Set(["","n/a","na","not available","data not collected","unknown","none"]),j_=7;function E_(n){return`meta:${n}`}function zn(n){return n.startsWith("meta:")}function Wu(n){return w_[n]}function N_(n){return[...n,...S_.map(E_)]}function k_(n){return zn(n)?Ms[Wu(n)].label:fa[n]}function T_(n){return zn(n)?Ms[Wu(n)].description:$u[n]}function A_(n){return zn(n)?"property":n==="Score"?"both":Ua.has(n)?"biomni":"t2t"}function Eu(n,i){return de(n.meta[i]).trim()}function C_(n,i){const l=new Map;for(const f of i){const p=Eu(f,n);!p||Ag.has(p.toLowerCase())||l.set(p,(l.get(p)??0)+1)}const o=Ms[n],u=[...l.keys()];if(o.order){const f=o.order.filter(h=>l.has(h)),p=u.filter(h=>!o.order?.includes(h)).sort((h,m)=>(l.get(m)??0)-(l.get(h)??0)||h.localeCompare(m));return[...f,...p]}return u.sort((f,p)=>(l.get(p)??0)-(l.get(f)??0)||f.localeCompare(p))}function D_(n,i){const l=de(n.meta[i]).trim();return!l||l.toLowerCase()==="data not collected"?null:l}function Nu(n,i){if(zn(n)){const p=Wu(n),h=Ms[p],m=C_(p,i),x=new Map(m.map((y,w)=>[y,w]));return{key:n,label:h.label,description:h.description,source:"property",kind:"ordinal",betterIsLow:!1,categories:m,valueFor:y=>x.get(Eu(y,p))??null,rawFor:y=>{const w=Eu(y,p);return w&&!Ag.has(w.toLowerCase())?w:null},format:y=>m[Math.round(y)]??String(y)}}const l={key:n,label:k_(n),description:T_(n),source:A_(n),betterIsLow:n==="Rank",rawFor:p=>D_(p,n)};if(n==="Genetics Variants (Causal, Risk or None)"){const p=["None","Risk Gene","Causal Gene"];return{...l,kind:"ordinal",categories:p,valueFor:h=>{const m=h.encoded[n];return m===1?2:m===.5?1:m===0?0:null},format:h=>p[Math.round(h)]??String(h)}}if(n===Rn){const p=["Not in GP2","In GP2 browser"];return{...l,kind:"ordinal",categories:p,valueFor:h=>h.encoded[n],format:h=>p[Math.round(h)]??String(h)}}const o=i.map(p=>p.encoded[n]).filter(p=>p!==null&&Number.isFinite(p)),u=[...new Set(o)].sort((p,h)=>p-h);if(u.length>1&&u.length<=j_){const p=u.map(m=>Cm(m)),h=new Map(u.map((m,x)=>[m,x]));return{...l,kind:"ordinal",categories:p,valueFor:m=>{const x=m.encoded[n];return x===null?null:h.get(x)??null},format:m=>p[Math.round(m)]??String(m)}}const f=o.length>0&&o.every(Number.isInteger);return{...l,kind:"continuous",categories:[],valueFor:p=>p.encoded[n],format:p=>f?String(Math.round(p)):Cm(p)}}function z_(n){const i=de(n.meta["Therapeutic Direction"]).trim();return i in ju?i:"N/A"}function R_(n){const i=n.filter(Number.isFinite).sort((o,u)=>o-u);if(!i.length)return null;const l=Math.floor(i.length/2);return i.length%2?i[l]:(i[l-1]+i[l])/2}function ku(n,i){return n.kind==="ordinal"?Math.max(0,(n.categories.length-1)/2):R_(i)}function Tu(n,i,l){return l===null?!1:n.betterIsLow?i<=l:i>=l}function km(n,i,l,o,u){const f=i.length?i:[0,1];let p,h;if(n.kind==="ordinal")p=-.5,h=Math.max(.5,n.categories.length-.5);else{p=Math.min(...f),h=Math.max(...f),p===h&&(p-=.5,h+=.5);const y=Math.max(.04,(h-p)*.06);p-=y,h+=y}const m=h-p||1,x=n.betterIsLow?!u:u;return y=>{const w=(y-p)/m;return x?o-w*(o-l):l+w*(o-l)}}function Tm(n,i){if(n.kind==="ordinal")return n.categories.map((x,y)=>({value:y,label:x}));if(!i.length)return[];const l=Math.min(...i),o=Math.max(...i);if(l===o)return[{value:l,label:n.format(l)}];const u=(o-l)/5,f=10**Math.floor(Math.log10(Math.abs(u))),p=u/f,h=(p<=1?1:p<=2?2:p<=5?5:10)*f,m=[];for(let x=Math.ceil(l/h)*h;x<=o+h*1e-8;x+=h){const y=Number(x.toPrecision(12));m.push({value:y,label:n.format(y)})}return m.length?m:[l,o].map(x=>({value:x,label:n.format(x)}))}function M_(n,i){const l=new Map;for(const o of n){const u=`${Math.round(o.px/8)}|${Math.round(o.py/8)}`,f=l.get(u)??[];f.push(o),l.set(u,f)}for(const o of l.values()){if(o.length<2)continue;const u=o[0].px,f=o[0].py;let p=1,h=1;for(;p<o.length;){const m=Math.min(34,h*7.5),x=Math.max(1,Math.round(2*Math.PI*m/10)),y=Math.min(x,o.length-p);for(let w=0;w<y;w+=1){const S=o[p+w],_=w/y*Math.PI*2+h*.7;S.px=Es(u+Math.cos(_)*m,i.left+S.radius,i.right-S.radius),S.py=Es(f+Math.sin(_)*m,i.top+S.radius,i.bottom-S.radius)}p+=y,h+=1,h*7.5>34&&p<o.length&&(h=Math.max(1,h-1)+.5)}}return n}function Au(n){let i=0;for(const l of n)i+="MW@%".includes(l)?8.3:"Iil1.,".includes(l)?3.2:6;return i*1.12+4}function O_(n,i){return!(n.x+n.width<=i.x||i.x+i.width<=n.x||n.y+n.height<=i.y||i.y+i.height<=n.y)}function L_(n,i){const l=Es(i.px,n.x,n.x+n.width),o=Es(i.py,n.y,n.y+n.height);return(i.px-l)**2+(i.py-o)**2<(i.radius+1.5)**2}function B_(n,i,l){const o=[...l],u=[],f=[0,180,-42,42,-138,138,-90,90,-68,68,-112,112],p=[...n].sort((h,m)=>m.labelPriority-h.labelPriority||h.row.targetLabel.localeCompare(m.row.targetLabel));for(const h of p){const m=Au(h.row.targetLabel),x=13;let y=null;for(const w of[h.radius+4,h.radius+11,h.radius+21,h.radius+32,h.radius+43]){for(const S of f){const _=S*Math.PI/180,k=h.px+Math.cos(_)*w,D=h.py+Math.sin(_)*w+3,M=Math.cos(_),H=M<-.35?"end":M>.35?"start":"middle",Q={x:H==="end"?k-m:H==="middle"?k-m/2:k,y:D-10,width:m,height:x};if(!(Q.x<i.left||Q.x+Q.width>i.right||Q.y<i.top||Q.y+Q.height>i.bottom)&&!o.some(B=>O_(Q,B))&&!n.some(B=>L_(Q,B))){y={point:h,x:k,y:D,anchor:H,box:Q};break}}if(y)break}y&&(o.push(y.box),u.push(y))}return u}function Am(n,i){if(Au(n)<=i)return n;let l=n;for(;l.length>1&&Au(`${l}…`)>i;)l=l.slice(0,-1);return`${l}…`}function Cm(n){return Number.isInteger(n)?String(n):Math.abs(n)>=100?n.toFixed(0):n.toFixed(2).replace(/\.?0+$/,"")}function Es(n,i,l){return Math.max(i,Math.min(l,n))}const Cg=new Set(Vt),Dg=da({enabled:r_(),weight:i_().finite().min(0).max(2).nullable()}).strict(),U_=Tg(Dg).refine(n=>Object.keys(n).every(i=>Cg.has(i))&&Vt.every(i=>i in n),"Settings must contain exactly the supported columns").transform(n=>{const i=Ku();for(const l of Vt)i[l]=n[l];return i}),zg=da({search:ln(),selection:ln(),pathway:ln(),variant:ln(),drugClass:ln(),discoveryGroup:ln(),diseaseModifying:ln(),symptom:ln(),direction:ln()}).strict(),Rg=da({column:_u([...Vt,"target"]).nullable(),direction:_u(["asc","desc"]).nullable()}).strict(),Ns=_u([...Vt,"meta:Pathway","meta:Drug Discovery Group","meta:Therapeutic Direction","meta:Drug Target Class"]),Iu=da({settings:U_,filters:zg,sort:Rg,axes:da({x:Ns,y:Ns}).strict()}).strict(),H_=da({settings:Tg(Dg.partial().strict()).refine(n=>Object.keys(n).every(i=>Cg.has(i)),"Patch contains an unsupported column").optional(),filters:zg.partial().strict().optional(),sort:Rg.partial().strict().optional(),axes:da({x:Ns.optional(),y:Ns.optional()}).strict().optional()}).strict().refine(n=>Object.keys(n).length>0,"Dashboard patch cannot be empty");function q_(n,i){const l={...n.settings};for(const o of Vt){const u=i.settings?.[o];u&&(l[o]={...l[o],...u})}return Iu.parse({...n,...i,settings:l,filters:i.filters?{...n.filters,...i.filters}:n.filters,sort:i.sort?{...n.sort,...i.sort}:n.sort,axes:i.axes?{...n.axes,...i.axes}:n.axes})}const on=l_("mjff:dashboard",{settings:Ku(),filters:{...s_},sort:{column:"Rank",direction:"asc"},axes:{x:Su,y:wu}},Iu);function G_(n){on.set(i=>({...i,...n}))}function F_(n){const{message:i}=n;return i.includes("timed out")?"The request took too long. Try again.":i.includes("rejected by review")?"The database safety review blocked this query.":i.includes("review is unavailable")?"The database review service is unavailable. Try again shortly.":i.includes("do not have access")?"You do not have access to this app.":"The data could not be loaded."}class V_ extends E.Component{state={error:null};static getDerivedStateFromError(i){return{error:i instanceof Error?i:new Error(String(i))}}componentDidUpdate(i){this.state.error&&i.resetKey!==this.props.resetKey&&this.retry()}retry=()=>{this.props.onReset(),this.setState({error:null})};render(){const{error:i}=this.state;return i?s.jsxs("div",{className:"page-state",role:"alert",children:[s.jsx("h1",{children:"This page could not be loaded"}),s.jsx("p",{children:F_(i)}),s.jsx("p",{className:"page-state-detail",children:i.message}),s.jsxs("div",{className:"page-state-actions",children:[s.jsx("button",{type:"button",onClick:this.retry,children:"Retry"}),s.jsx(An,{to:"/dashboard.html",children:"Back to the dashboard"})]})]}):this.props.children}}const Cu="MJFF Target Prioritization",ed="Parkinson's Disease Therapeutic Target Prioritization",P_=Mg(`${ed} | Michael J. Fox Foundation`);function Mg(n){return n.replace(/\s*—\s*/g," | ")}const Og=`/* Font faces live in shell.css, rendered once at the app root. */

* { margin: 0; padding: 0; box-sizing: border-box; }

body {
  font-family: "DieGrotesk", "Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  background: #F7F6F2;
  color: #2A2622;
  font-size: 13px;
}

h1, h2, h3, h4, h5, h6 { font-family: "Signifier", Georgia, serif; }
:focus-visible { outline: 2px solid #A39A2E; outline-offset: 1px; }

.dashboard-header {
  padding: 18px 30px 8px;
  background: #F7F6F2;
  border-bottom: none;
  position: sticky;
  top: 0;
  z-index: 200;
}

.dashboard-header h1 {
  font-family: "Signifier", Georgia, serif;
  font-size: 22px;
  font-weight: 400;
  color: #2A2622;
  margin-bottom: 3px;
  letter-spacing: 0;
}

.dashboard-header .subtitle {
  font-size: 13px;
  color: #6B6558;
  margin-bottom: 10px;
}

.controls {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: min(calc(var(--heatmap-width, 1034px) - 30px), calc(100vw - 60px));
}

.controls-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.search-box,
.filter-select,
.col-options-btn,
.scatter-btn {
  flex: 0 0 auto;
}

.search-box {
  height: 32px;
  padding: 0 12px;
  border: 1px solid #D6D4CD;
  border-radius: 6px;
  font-size: 13px;
  width: 240px;
  background: #FFFFFF;
  color: #2A2622;
  font-family: inherit;
  outline: none;
}
.search-box::placeholder { color: #9B9487; }
.search-box:focus { border-color: #A39A2E; box-shadow: 0 0 0 2px rgba(163,154,46,0.12); }

.filter-dropdowns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(196px, 1fr));
  gap: 10px 14px;
  align-items: center;
  justify-content: start;
  flex-wrap: wrap;
}

.filter-separator { display: none; }

.filter-group {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: space-between;
}

.filter-group .filter-select {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
  max-width: 160px;
}

.filter-label {
  font-size: 11px;
  color: #888;
  font-weight: 500;
  white-space: nowrap;
  min-width: 106px;
  text-align: right;
}
.filter-label[data-tip] {
  position: relative;
  cursor: default;
  border-bottom: 1px dotted #bbb;
}
.filter-label[data-tip]::after {
  content: attr(data-tip);
  position: absolute;
  left: 0;
  top: calc(100% + 8px);
  background: #fff;
  color: #333;
  font-size: 11px;
  font-weight: 400;
  line-height: 1.4;
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid #ccc;
  box-shadow: 0 4px 16px rgba(0,0,0,0.12);
  white-space: normal;
  width: max-content;
  max-width: 260px;
  z-index: 600;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity 0.15s, visibility 0.15s;
}
.filter-label[data-tip]::before {
  content: "";
  position: absolute;
  left: 16px;
  top: calc(100% + 3px);
  border: 5px solid transparent;
  border-bottom-color: #ccc;
  z-index: 601;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity 0.15s, visibility 0.15s;
}
.filter-label[data-tip]:hover::after,
.filter-label[data-tip]:hover::before {
  opacity: 1;
  visibility: visible;
}

.filter-select {
  height: 32px;
  padding: 0 22px 0 9px;
  border: 1px solid #D6D4CD;
  border-radius: 6px;
  background: #fff;
  font-size: 12px;
  color: #3B372F;
  font-family: inherit;
  cursor: pointer;
  outline: none;
  appearance: none;
  -webkit-appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='%23888'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 8px center;
  min-width: 100px;
  transition: border-color 0.15s;
}
.filter-select:hover { border-color: #A39A2E; }
.filter-select:focus { border-color: #A39A2E; box-shadow: 0 0 0 2px rgba(163,154,46,0.12); }
.filter-select.active-filter { border-color: #A39A2E; background-color: #FBFBEE; font-weight: 500; }

.legend-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  font-size: 11px;
  color: #6B6558;
  white-space: nowrap;
}

.legend-gradient {
  width: 150px;
  height: 12px;
  border-radius: 9999px;
  background: linear-gradient(to right, #FBFAF4, #E6E99A, #D8DD52);
  border: 1px solid #CFCCC2;
}

.legend-gradient.biomni { background: linear-gradient(to right, #FBFAF4, #AEBDD1, #5D7CA3); }
.legend-inline { margin-left: auto; display: flex; flex-direction: column; gap: 2px; }
.legend-source { min-width: 80px; text-align: right; font-style: italic; }
.legend-source.t2t { color: #8F8A2B; }
.legend-source.biomni { color: #5D7CA3; }
[data-view="scatter"] .legend-inline { visibility: hidden; }


.table-container {
  overflow: auto;
  max-height: calc(100vh - 250px);
  position: relative;
}

table {
  border-collapse: separate;
  border-spacing: 1px;
  background: #eee;
}

thead th {
  position: sticky;
  top: 0;
  z-index: 100;
  background: #FBFAF4;
  padding: 0;
  vertical-align: bottom;
  min-width: 36px;
}

.table-container table {
  border-spacing: 2px;
  background: #EFEDE4;
}

.table-container thead th {
  background: #EFEDE4;
}

thead th .col-label-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 145px;
  padding-top: 18px;
  width: 36px;
}

thead th .col-label {
  display: block;
  font-size: 11.5px;
  font-weight: 500;
  color: #2A2622;
  cursor: default;
  writing-mode: vertical-lr;
  transform: rotate(195deg);
  white-space: nowrap;
  max-height: 145px;
  line-height: 36px;
  text-align: left;
}

thead th:not(:first-child) .col-label {
  position: relative;
  top: -10px;
  max-height: 90px;
}

thead th:not(:first-child) .col-label-wrap {
  height: 136px;
  box-sizing: border-box;
  align-items: flex-end;
  padding: 20px 0 26px;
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

thead th .ld-accent-line {
  position: absolute;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  width: 32px;
  height: 4px;
  border-radius: 999px;
  pointer-events: none;
}
thead th .ld-accent-light { background: #D99B38; }
thead th .ld-accent-deep { background: #E56717; }
thead th .ld-accent-both {
  background: linear-gradient(90deg, #D99B38 0 50%, #E56717 50% 100%);
}

/* Column group dividers */
thead th.group-start,
tbody td.group-start {
  border-left: 2px solid #B8B4A8 !important;
}

thead th.weight-score-col,
tbody td.weight-score-col {
  border-right: 2px solid #999 !important;
}

thead th .group-label {
  position: absolute;
  top: 8px;
  font-size: 8px;
  font-weight: 600;
  color: #4A453C;
  line-height: 1;
  white-space: nowrap;
  writing-mode: horizontal-tb;
  pointer-events: none;
  z-index: 10;
  transform: translateX(-50%);
}

tbody td {
  width: 36px;
  min-width: 36px;
  height: 22px;
  text-align: center;
  cursor: default;
  transition: outline 0.1s;
  border: none;
  border-color: #EFEDE4;
}

tbody td:hover {
  outline: 2px solid #333;
  outline-offset: -1px;
  z-index: 10;
  position: relative;
}

tbody td:first-child {
  position: sticky;
  left: 0;
  z-index: 50;
  background: #FBFAF4;
  min-width: 100px;
  width: 100px;
  text-align: left;
  padding: 2px 10px;
  font-size: 12px;
  font-weight: 500;
  color: #333;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  border-right: 1px solid #ddd;
}

tbody td:first-child:hover {
  background: #F0EFE0;
  outline: none;
}

tbody td:first-child a.gene-link {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #3A6FA0;
  text-decoration: none;
  font-weight: 500;
}
tbody td:first-child a.gene-link:hover {
  text-decoration: underline;
  color: #1A4F80;
}

tbody tr.hidden { display: none; }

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
  color: #ccc;
  transition: color 0.15s;
}
.sort-icon.asc .arrow-up { color: #2A2622; }
.sort-icon.desc .arrow-down { color: #2A2622; }
thead th.sortable { cursor: pointer; }
thead th.sortable:hover .sort-icon .arrow { color: #999; }
thead th.sortable:hover .sort-icon.asc .arrow-up,
thead th.sortable:hover .sort-icon.desc .arrow-down { color: #2A2622; }

/* Sort icon in rotated column headers */
thead th .col-label-wrap .sort-icon {
  position: absolute;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
}
thead th .col-label-wrap {
  position: relative;
}

/* Sort icon in the Target (first) column */
thead th:first-child .sort-icon {
  position: static;
  display: inline-flex;
}

/* Tooltip */
.tooltip {
  position: fixed;
  z-index: 1000;
  background: #fff;
  color: #2A2622;
  border: 1px solid #DCDAD1;
  border-radius: 8px;
  padding: 10px 14px;
  font-size: 12px;
  box-shadow: 0 8px 24px rgba(42,38,34,0.14);
  font-family: inherit;
  pointer-events: auto;
  max-width: 380px;
  line-height: 1.5;
  display: none;
  max-height: calc(100vh - 20px);
  overflow-y: auto;
}

.tooltip .tt-title {
  font-family: "Signifier", Georgia, serif;
  font-weight: 400;
  font-size: 13px;
  margin-bottom: 6px;
  color: #2A2622;
  border-bottom: 1px solid #eee;
  padding-bottom: 4px;
}

.tooltip .tt-row {
  display: flex;
  gap: 6px;
  margin-bottom: 2px;
}

.tooltip .tt-label {
  color: #888;
  min-width: 80px;
  flex-shrink: 0;
}

.tooltip .tt-value {
  color: #333;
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
  justify-content: center;
  gap: 7px;
  height: 32px;
  padding: 0 14px;
  border: 1px solid #D6D4CD;
  border-radius: 6px;
  background: #fff;
  font-size: 12px;
  font-family: inherit;
  font-weight: 600;
  color: #3B372F;
  cursor: pointer;
  transition: all 0.15s;
  white-space: nowrap;
  text-decoration: none;
  text-align: center;
}
.col-options-btn:hover,
.scatter-btn:hover {
  border-color: #A39A2E;
  color: #2A2622;
  text-decoration: none;
}
.col-options-btn.active,
.scatter-btn.active {
  border-color: #D9DB43;
  background: #EAED69;
  color: #000;
}
.col-options-btn svg,
.scatter-btn svg {
  width: 13px;
  height: 13px;
  flex: 0 0 auto;
}
.col-options-btn svg {
  fill: currentColor;
}
.scatter-btn svg { stroke: currentColor; fill: none; stroke-width: 1.8; }
#colOptionsBtn { width: 150px; min-width: 150px; justify-content: flex-start; }
#scatterBtn { width: 122px; min-width: 122px; }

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
  background: #fff;
  border-left: 1px solid #DCDAD1;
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
  font-weight: 400;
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
  color: #888;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.col-options-close:hover {
  background: #e8e5d8;
  color: #333;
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
  border: 1px solid #D6D4CD;
  border-radius: 6px;
  background: #fff;
  font-size: 11px;
  color: #59544A;
  font-family: inherit;
  cursor: pointer;
  transition: all 0.15s;
}
.col-options-actions button:hover {
  border-color: #A39A2E;
  color: #2A2622;
}
.col-options-actions button.primary {
  background: #EAED69;
  border-color: #D9DB43;
  color: #000;
  font-weight: 600;
}
.col-options-actions button.primary:hover {
  background: #E1E44A;
  border-color: #C9CB3A;
}

.col-options-hint {
  padding: 8px 20px;
  font-size: 11px;
  color: #999;
  border-bottom: 1px solid #eeebe0;
  flex-shrink: 0;
}

.col-options-list {
  flex: 1;
  overflow-y: auto;
  padding: 8px 0;
}

.col-option-group-header {
  padding: 10px 20px 4px;
  font-size: 10px;
  font-weight: 700;
  color: #4A453C;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  border-top: 1px solid #DCDAD1;
  margin-top: 4px;
}
.col-option-group-header:first-child {
  border-top: none;
  margin-top: 0;
}
.col-option-group-source {
  margin-left: 6px;
  font-style: italic;
  font-weight: 600;
  letter-spacing: 0.3px;
  color: #8F8A2B;
}
.col-option-group-source.blue {
  color: #5D7CA3;
}

.col-option-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 20px;
  border-bottom: 1px solid #f0ede0;
  transition: background 0.1s;
}
.col-option-row:hover {
  background: #f5f4eb;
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
  background: #ccc;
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
  background: #D8DD52;
}
.col-option-row.blue-option .toggle-switch input:checked + .toggle-slider {
  background: #7B96B8;
}
.toggle-switch input:checked + .toggle-slider:before {
  transform: translateX(16px);
}

.col-option-name {
  flex: 1;
  font-size: 12px;
  font-weight: 500;
  color: #333;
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
  background: #ddd;
  border-radius: 2px;
  outline: none;
}
.col-option-weight input[type=range]::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #D8DD52;
  cursor: pointer;
  border: 2px solid #fff;
  box-shadow: 0 1px 3px rgba(0,0,0,0.2);
}
.col-option-row.blue-option .col-option-weight input[type=range]::-webkit-slider-thumb {
  background: #7B96B8;
}
.col-option-weight input[type=range]::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #D8DD52;
  cursor: pointer;
  border: 2px solid #fff;
  box-shadow: 0 1px 3px rgba(0,0,0,0.2);
}
.col-option-row.blue-option .col-option-weight input[type=range]::-moz-range-thumb {
  background: #7B96B8;
}
.weight-val {
  font-size: 11px;
  font-weight: 600;
  color: #666;
  width: 28px;
  text-align: right;
}

.scatter-container {
  padding: 0 30px 12px;
}

.scatter-container::before {
  content: "";
  display: block;
  max-width: min(calc(var(--heatmap-width, 1034px) - 30px), calc(100vw - 60px));
  border-top: 1px solid #DCDAD1;
  margin: 3px 0 8px;
}

.scatter-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: "title pickers" "key key";
  align-items: center;
  column-gap: 20px;
  row-gap: 4px;
  max-width: min(calc(var(--heatmap-width, 1034px) - 30px), calc(100vw - 60px));
  padding: 8px 14px 9px;
  margin-bottom: 6px;
  background: #EFEDE4;
  border-radius: 8px;
}

.scatter-title {
  grid-area: title;
  display: flex;
  align-items: baseline;
  min-height: 24px;
  font-family: "Signifier", Georgia, serif;
  font-size: 17px;
  color: #2A2622;
}

.scatter-title-text { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.scatter-vs { color: #9B9487; }
.scatter-axis-name { text-decoration: underline dotted #c2bda9; text-underline-offset: 4px; cursor: default; }

.scatter-axis-pickers {
  grid-area: pickers;
  justify-self: end;
  display: flex;
  gap: 18px;
  align-items: center;
  flex-wrap: wrap;
}

.scatter-axis-picker {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 11.5px;
  color: #6B6558;
}

.scatter-axis-picker select {
  height: 30px;
  min-width: 200px;
  padding: 0 26px 0 10px;
  border: 1px solid #D6D4CD;
  border-radius: 6px;
  background: #fff url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='%23888'/%3E%3C/svg%3E") no-repeat right 8px center;
  appearance: none;
  color: #3B372F;
  font-family: inherit;
  font-size: 12px;
}

.scatter-axis-picker select:hover,
.scatter-axis-picker select:focus { border-color: #A39A2E; }

.scatter-swap {
  height: 30px;
  padding: 0 11px;
  border: 1px solid #D6D4CD;
  border-radius: 6px;
  background: #fff;
  color: #59544A;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.scatter-swap:hover { border-color: #A39A2E; color: #2A2622; }

.scatter-color-key {
  grid-area: key;
  display: flex;
  gap: 14px;
  align-items: center;
  flex-wrap: wrap;
  font-size: 11px;
  color: #6B6558;
}

.scatter-color-key-label { color: #8A877A; font-weight: 600; }
.scatter-color-key-item { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
.scatter-color-key-dot { width: 9px; height: 9px; border: 1px solid rgba(42,38,34,.35); border-radius: 50%; }

.scatter-plot { width: 100%; min-height: 547px; }
.scatter-plot svg { display: block; width: 893px; max-width: 100%; height: auto; }
.scatter-empty { padding: 60px 0; color: #8B8477; text-align: center; }
.scatter-note { margin-top: 6px; color: #766F63; font-size: 11px; }
.sc-axis { stroke: #C9C5B4; stroke-width: 1; }
.sc-grid { stroke: #E8E5D8; stroke-width: 1; }
.sc-median { stroke: #B0AC9A; stroke-width: 1; stroke-dasharray: 4 3; }
.sc-band { fill: #fff; fill-opacity: .36; }
.sc-band.alt { fill: #EEECDF; fill-opacity: .46; }
.sc-tick { font-size: 10px; fill: #9B9487; }
.sc-axis-label { font-size: 11.5px; fill: #6B6558; font-weight: 600; text-decoration: underline dotted #C2BDA9; text-underline-offset: 3px; cursor: default; }
.sc-quad { font-size: 10.5px; fill: #A8A494; font-weight: 600; letter-spacing: .4px; text-transform: uppercase; }
.sc-gate-pt, .sc-gate-label { cursor: pointer; outline: none; }
.sc-gate-pt:hover circle, .sc-gate-pt:focus circle { stroke: #2F3029; stroke-width: 2; }
.sc-label { font-size: 10px; fill: #6B6558; pointer-events: none; paint-order: stroke; stroke: #F7F6F2; stroke-width: 2.6px; stroke-linejoin: round; }
.sc-label-top { fill: #414A26; }
.sc-gate-label:hover .sc-label, .sc-gate-label:focus .sc-label { fill: #2A2622; text-decoration: underline; }
.sc-leader { stroke: #B5B0A0; stroke-width: .7; pointer-events: none; }

.tdp-overlay {
  position: fixed;
  inset: 0;
  z-index: 520;
  visibility: hidden;
  background: rgba(0,0,0,.2);
  opacity: 0;
  transition: opacity .2s, visibility .2s;
}

.tdp-overlay.open { visibility: visible; opacity: 1; }

.tdp-panel {
  position: fixed;
  top: 0;
  right: 0;
  z-index: 530;
  display: flex;
  flex-direction: column;
  width: min(540px, 94vw);
  height: 100%;
  background: #F7F6F2;
  box-shadow: -4px 0 20px rgba(0,0,0,.14);
  transform: translateX(100%);
  transition: transform .25s cubic-bezier(.4,0,.2,1);
}

.tdp-panel.open { transform: translateX(0); }
.tdp-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 17px 20px 14px; border-bottom: 1px solid #DCDAD1; }
.tdp-kicker { color: #8A847C; font-size: 10px; letter-spacing: .6px; text-transform: uppercase; }
.tdp-header h3 { margin: 0; color: #24231F; font-size: 17px; font-weight: 400; }
.tdp-close { flex: none; width: 28px; height: 28px; border: 0; border-radius: 4px; background: transparent; color: #777; font-family: inherit; font-size: 20px; line-height: 1; cursor: pointer; }
.tdp-close:hover { background: #E8E5D8; color: #222; }
.tdp-body { overflow-y: auto; padding: 18px 22px 32px; color: #403D37; font-size: 12px; line-height: 1.55; }
.tdp-body a { color: #4E6532; }
.tdp-lede { margin: 0 0 15px; color: #5F5A53; font-size: 12.5px; line-height: 1.55; }
.tdp-note { margin-top: 14px; color: #766F63; font-size: 11.5px; line-height: 1.5; }
.tdp-empty { color: #8A847C; font-style: italic; }

.tdp-section { margin: 10px 0; border: 1px solid #E7E1D7; border-radius: 8px; background: #fff; }
.tdp-section > summary { position: relative; padding: 10px 34px 10px 11px; list-style: none; color: #292721; font-size: 12px; font-weight: 700; cursor: pointer; }
.tdp-section > summary::-webkit-details-marker { display: none; }
.tdp-section > summary::after { content: "+"; position: absolute; top: 50%; right: 12px; color: #59683E; font-size: 16px; font-weight: 500; transform: translateY(-50%); }
.tdp-section[open] > summary::after { content: "−"; }
.tdp-section-content { padding: 2px 11px 11px; border-top: 1px solid #EEE9DF; }

.tdp-card { margin: 8px 0; padding: 10px 12px; border: 1px solid #ECE7E0; border-radius: 10px; background: #fff; font-size: 12px; line-height: 1.5; }
.tdp-section-content > .tdp-card:first-child { margin-top: 9px; }
.tdp-card h4 { margin: 0 0 5px; color: #33312F; font-family: inherit; font-size: 12.5px; font-weight: 700; line-height: 1.35; }
.tdp-card p { margin: 0 0 5px; font-size: 11.5px; line-height: 1.5; }
.tdp-card p:last-child { margin-bottom: 0; }
.tdp-card-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin: 3px 0 4px; }
.tdp-card-head h4 { margin: 0; }
.tdp-value { color: #3D4929; font-size: 15px; font-weight: 650; white-space: nowrap; }
.tdp-value .tdp-unit { margin-left: 3px; color: #8A847C; font-size: 12px; font-weight: 500; }
.tdp-desc { color: #6B665D; }

.tdp-chip { display: inline-block; margin: 2px 3px 0 0; padding: 1px 7px; border: 1px solid #E0DAC9; border-radius: 12px; background: #EEEADE; color: #5B564C; font-size: 10.5px; }
.tdp-chip-t2t { border-color: #E1E3AE; background: #FAFBE6; color: #6F6C1E; }
.tdp-chip-biomni { border-color: #CBD8E4; background: #F2F5F9; color: #4C6A8C; }
.tdp-chip-axis { border-color: #D9DB43; background: #EAED69; color: #2A2622; font-weight: 700; }
.tdp-chip-above { border-color: #D5DDBB; background: #EDF1DE; color: #4A5A2C; }
.tdp-chip-below { border-color: #DFDBCF; background: #F2F0EA; color: #7A736A; }
.tdp-chip-heading { margin-left: 8px; vertical-align: 1px; font-weight: 600; }
.tdp-chip-heading + .tdp-chip-heading { margin-left: 4px; }

.tdp-table { width: 100%; margin-top: 4px; border-collapse: collapse; font-size: 11.5px; }
.tdp-table th, .tdp-table td { padding: 5px 6px; border-bottom: 1px solid #EEE9DF; vertical-align: top; text-align: left; }
.tdp-table tr:last-child td { border-bottom: none; }
.tdp-table tr[data-tdp-col]:hover td { background: #FBFAF4; }
.tdp-table th { color: #817B70; font-weight: 600; }
.tdp-table td.tdp-metric { width: 56%; color: #56514A; }
.tdp-table td.tdp-reading { color: #292721; font-weight: 600; text-align: right; white-space: nowrap; }
.tdp-table td.tdp-property-value { font-weight: 500; white-space: normal; }
.tdp-table .tdp-chip { margin: 0 0 0 7px; padding: 0 6px; font-size: 9.5px; vertical-align: 1px; }
.tdp-swatch { display: inline-block; width: 11px; height: 11px; margin-right: 6px; border: 1px solid rgba(42,38,34,.18); border-radius: 3px; vertical-align: -1px; }

.tdp-direction { display: flex; align-items: baseline; gap: 8px; margin: 0 0 10px; padding-bottom: 9px; border-bottom: 1px solid #EEE9DF; }
.tdp-direction-label { color: #817B70; font-size: 10.5px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
.tdp-direction-value { color: #33312F; font-size: 12.5px; font-weight: 700; }
.tdp-prose { color: #403D37; font-size: 12px; line-height: 1.6; }
.tdp-section-content > .tdp-prose { margin-top: 12px; }
.tdp-prose p { margin: 0 0 9px; }
.tdp-prose p:last-child { margin-bottom: 0; }
.tdp-prose strong, .tdp-prose b { color: #292721; font-weight: 700; }
.tdp-prose a { color: #4E6532; }
.tdp-prose h3, .tdp-prose h4 { margin: 13px 0 6px; color: #292721; font-family: "Signifier", Georgia, serif; font-size: 12.5px; font-weight: 700; }
.tdp-prose h3:first-child, .tdp-prose h4:first-child { margin-top: 0; }
.tdp-prose ul, .tdp-prose ol { margin: 0 0 10px; padding-left: 17px; }
.tdp-prose ul:last-child, .tdp-prose ol:last-child { margin-bottom: 0; }
.tdp-prose li { margin: 0 0 5px; line-height: 1.5; }
.tdp-prose li:last-child { margin-bottom: 0; }
.tdp-prose li::marker { color: #667348; }
.tdp-prose .tdp-stack { display: block; }
.tdp-prose .tdp-stack > div + div { margin-top: 13px; padding-top: 12px; border-top: 1px solid #EEE9DF; }

::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-thumb { background: rgba(107,101,88,.3); border-radius: 4px; }
::-webkit-scrollbar-thumb:hover { background: rgba(107,101,88,.45); }
::-webkit-scrollbar-track { background: transparent; }
* { scrollbar-width: thin; scrollbar-color: rgba(107,101,88,.3) transparent; }
`,Z_=8;function Q_(){return s.jsxs("div",{"data-view":"dashboard","aria-busy":"true","aria-label":"Loading target data",children:[s.jsx("style",{children:Og}),s.jsxs("div",{className:"dashboard-header",children:[s.jsx("h1",{children:ed}),s.jsx("div",{className:"subtitle",children:"The Michael J. Fox Foundation for Parkinson's Research"}),s.jsxs("div",{className:"controls",children:[s.jsxs("div",{className:"controls-row",children:[s.jsx("span",{className:"skeleton skeleton-control wide"}),s.jsx("span",{className:"skeleton skeleton-control"}),s.jsx("span",{className:"skeleton skeleton-control"})]}),s.jsx("div",{className:"filter-dropdowns",children:Array.from({length:Z_},(n,i)=>s.jsx("span",{className:"skeleton skeleton-control"},i))})]})]}),s.jsx("div",{className:"table-container",children:s.jsx("span",{className:"skeleton skeleton-table"})})]})}const Lg=`
* { margin: 0; padding: 0; box-sizing: border-box; }

body {
  font-family: "DM Sans", sans-serif;
  background: #F7F6F2;
  color: #2a2622;
  font-size: 15px;
  line-height: 1.7;
}

a { color: #0561b5; text-decoration: none; }
a:hover { color: #004b95; text-decoration: underline; }

.top-bar {
  background: #fff;
  border-bottom: 1px solid #e3e1d8;
  padding: 12px 32px;
  display: flex;
  align-items: center;
  gap: 16px;
  position: sticky;
  top: 0;
  z-index: 100;
  box-shadow: 0 1px 8px rgba(0,0,0,0.04);
}
.top-bar a { color: #0561b5; font-size: 13px; font-weight: 500; }
.top-bar a:hover { color: #004b95; text-decoration: none; }
.top-bar .brand { color: #2a2622; font-family: "DM Serif Display", serif; font-weight: 400; font-size: 16px; }

.hero {
  background: #f5f6d8;
  border-bottom: 1px solid #e0dec4;
  border-left: 4px solid #75a025;
  padding: 40px 48px 32px;
}
.hero h1 {
  font-family: "DM Serif Display", serif;
  font-size: 36px; font-weight: 400; color: #2a2622;
  letter-spacing: -0.3px;
  margin-bottom: 4px;
}
.hero h1 span { font-family: "DM Sans", sans-serif; font-weight: 300; color: #666; font-size: 20px; margin-left: 12px; }
.hero-ids {
  font-size: 13px; color: #666; margin-top: 6px;
}
.hero-ids a { color: #0561b5; }
.hero-ids a:hover { color: #004b95; }
.hero-ids .sep { margin: 0 6px; color: #ccc; }

.summary-banner {
  background: #fff;
  border-bottom: 1px solid #e3e1d8;
  padding: 18px 48px;
}
.summary-tags {
  display: flex; gap: 10px; flex-wrap: wrap; align-items: center;
}
.tag {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 5px 14px;
  border-radius: 20px;
  font-size: 13px; font-weight: 500;
  background: transparent;
  border: 1.5px solid #d0d0c8;
  color: #555;
}
.tag.highlight { border-color: #C4C168; color: #C4C168; background: transparent; }
.tag.green { border-color: #468503; color: #468503; background: transparent; }
.tag.blue { border-color: #0561b5; color: #0561b5; background: transparent; }
.tag.amber { border-color: #BE7404; color: #BE7404; background: transparent; }
.tag.red { border-color: #c0392b; color: #c0392b; background: transparent; }
.tag.stage { background: #2a2622; color: #fff; border-color: #2a2622; }

.desc-section {
  background: #fff;
  border-bottom: 1px solid #e3e1d8;
  padding: 24px 48px;
}
.desc-section .desc-header {
  display: flex; align-items: center; gap: 12px;
  margin-bottom: 10px;
}
.desc-section h3 {
  font-size: 12px; font-weight: 600; color: #888;
  text-transform: uppercase; letter-spacing: 0.8px;
  margin: 0;
}
.desc-section .s-source {
  margin-left: auto;
  font-size: 13px; color: #888;
}
.desc-section p { color: #333; font-size: 15px; }

.section-nav {
  padding: 18px 40px;
  display: grid;
  grid-template-columns: minmax(210px, 0.8fr) minmax(390px, 1.6fr) minmax(290px, 1.1fr);
  gap: 8px 12px;
  align-items: start;
  background: #f7f6f2;
}
.nav-source-key {
  grid-column: 1 / -1;
  justify-self: end;
  display: flex;
  align-items: center;
  gap: 12px;
  margin: -4px 4px -2px 0;
  font-size: 12px;
  font-weight: 700;
}
.nav-source-key-item {
  display: flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}
.nav-source-key-swatch {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 3px;
}
.nav-source-key-t2t {
  color: #7F7C22;
  font-style: italic;
}
.nav-source-key-t2t .nav-source-key-swatch { background: #C4C168; }
.nav-source-key-biomni {
  color: #5D7CA3;
  font-style: italic;
}
.nav-source-key-biomni .nav-source-key-swatch { background: #5D7CA3; }
.nav-group {
  border: 1px solid #e3e1d8;
  border-radius: 12px;
  padding: 12px;
  background: #fff;
  min-width: 0;
}
.nav-group-overview {
  background: #fff;
  border-color: #e3e1d8;
}
.nav-group-evidence {
  background: #fff;
  border-color: #e3e1d8;
}
.nav-group-translation {
  background: #fff;
  border-color: #e3e1d8;
  width: 330px;
  max-width: 100%;
  justify-self: start;
}
.nav-group-header {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 700;
  color: #555;
  text-transform: uppercase;
  letter-spacing: 0.55px;
}
.nav-group-header::after {
  content: "";
  width: 26px;
  height: 2px;
  border-radius: 999px;
  background: currentColor;
}
.nav-group-evidence .nav-group-header::after {
  background: currentColor;
}
.nav-group-cards {
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px;
}
.nav-group-evidence-cards {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.nav-card {
  display: flex; align-items: center; gap: 10px;
  min-height: 54px;
  padding: 10px 12px;
  border: 1px solid #e3e1d8;
  border-radius: 8px;
  background: #fff;
  cursor: pointer;
  transition: all 0.15s;
  text-decoration: none;
  color: #2a2622;
}
.nav-card.t2t:hover { border-color: #A39A2E; background: #fafbe6; text-decoration: none; }
.nav-card.computed:hover { border-color: #5D7CA3; background: #f4f7fa; text-decoration: none; }
.nav-card.t2t { border-color: #C4C168; background: #fafbe6; }
.nav-card.t2t .nav-icon {
  width: 28px; height: 28px;
  border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 600;
  flex-shrink: 0;
  border: 1.25px solid #C4C168;
  color: #C4C168;
  background: #fafbe6;
}
.nav-card.computed { border-color: #A8BACE; background: #f4f7fa; }
.nav-card.computed .nav-icon {
  width: 28px; height: 28px;
  border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 600;
  flex-shrink: 0;
  border: 1.25px solid #5D7CA3;
  color: #5D7CA3;
  background: #f4f7fa;
}
.nav-card .nav-label {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.content-area {
  padding: 0 48px 60px;
}

.section {
  background: #fff;
  border: 1px solid #e3e1d8;
  border-radius: 16px;
  margin-top: 32px;
  overflow: hidden;
  scroll-margin-top: 72px;
}
.section-header {
  display: flex; align-items: center; gap: 12px;
  padding: 20px 32px;
  background: #f5f6d8;
  border-bottom: 1px solid #e0dec4;
  border-left: 4px solid #75a025;
}
.section-header h2 {
  font-family: "DM Serif Display", serif;
  font-size: 22px; font-weight: 400; color: #2a2622;
}
.section-header .s-source {
  margin-left: auto;
  font-size: 13px; color: #888;
}
.section-body {
  padding: 28px 32px;
}
.section-body p { margin-bottom: 12px; color: #333; }

.two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 24px;
}

.score-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 10px;
}
.overview-score-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin: 0;
}
.overview-score-grid .score-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 72px;
  padding: 8px 10px;
  border-radius: 8px;
}
.overview-score-grid .score-card .sc-label {
  font-size: 11px;
  line-height: 1.25;
  min-height: 24px;
  text-transform: none;
  letter-spacing: 0.1px;
  margin-bottom: 4px;
}
.overview-score-grid .score-card .sc-value {
  font-size: 17px;
  font-variant-numeric: tabular-nums;
}
.patient-score-grid {
  margin-bottom: 14px;
}
.score-card {
  padding: 6px 12px;
  border: 1px solid #e3e1d8;
  border-radius: 8px;
  background: #fbfaf4;
}
.score-card .sc-label {
  font-size: 11px; color: #888;
  text-transform: uppercase; letter-spacing: 0.3px;
  margin-bottom: 3px;
}
.score-card .sc-value {
  font-size: 17px; font-weight: 700; color: #2a2622;
}
.score-card .sc-value.high { color: #468503; }
.score-card .sc-value.moderate { color: #C4C168; }
.score-card .sc-value.low { color: #c0392b; }
/* Non-numeric values (e.g. "N/A") have no score-color class: render as a
   smaller, muted, wrapping status label so they fit the card instead of overflowing. */
.overview-score-grid .score-card .sc-value:not(.high):not(.moderate):not(.low) {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.2;
  color: #777;
  overflow-wrap: anywhere;
}
.section-score-grid:not(.overview-score-grid) {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin: 10px 0 18px;
}
.section-score-grid:not(.overview-score-grid) .score-card,
.gp2-score-badge {
  --score-accent: #777;
  --score-bg: #fbfbf7;
  --score-border: #e2e2dc;
  box-sizing: border-box;
  width: 230px;
  min-height: 78px;
  padding: 12px 14px;
  border-color: var(--score-border);
  border-left: 5px solid var(--score-accent);
  background: var(--score-bg);
  box-shadow: 0 1px 2px rgba(25, 25, 20, 0.08);
}
.section-score-grid:not(.overview-score-grid) .score-card-high,
.gp2-score-badge.score-card-high {
  --score-accent: #468503;
  --score-bg: #f3faf3;
  --score-border: #d3ead5;
}
.section-score-grid:not(.overview-score-grid) .score-card-moderate,
.gp2-score-badge.score-card-moderate {
  --score-accent: #C4C168;
  --score-bg: #fcfaec;
  --score-border: #ebe5ad;
}
.section-score-grid:not(.overview-score-grid) .score-card-low,
.gp2-score-badge.score-card-low {
  --score-accent: #c0392b;
  --score-bg: #fff5f3;
  --score-border: #f0d1cc;
}
.section-score-grid:not(.overview-score-grid) .score-card .sc-label,
.gp2-score-badge .sc-label {
  color: #555;
  font-size: 12px;
  letter-spacing: 0.45px;
  margin-bottom: 7px;
}
.section-score-grid:not(.overview-score-grid) .score-card .sc-reading,
.gp2-score-badge .sc-reading {
  display: flex;
  align-items: baseline;
  gap: 0;
  color: #333;
  white-space: nowrap;
}
.section-score-grid:not(.overview-score-grid) .score-card .sc-value,
.gp2-score-badge .sc-value {
  font-size: 24px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.section-score-grid:not(.overview-score-grid) .score-card .sc-max,
.gp2-score-badge .sc-max {
  font-size: 14px;
  font-weight: 700;
  color: #666;
}
.section-score-grid:not(.overview-score-grid) .score-card .sc-short-label {
  margin-left: 8px;
  color: #444;
  font-size: 13px;
  font-weight: 700;
}
.section-score-grid:not(.overview-score-grid) .score-card .sc-note {
  margin-top: 6px;
  color: #777;
  font-size: 13px;
  font-weight: 600;
}

.evidence-list {
  list-style: none;
  padding: 0;
}
.evidence-list li {
  padding: 10px 0;
  border-bottom: 1px solid #eeede6;
  font-size: 15px;
  color: #333;
  line-height: 1.6;
}
.evidence-list li:last-child { border-bottom: none; }
.evidence-list .ev-num {
  display: inline-flex; align-items: center; justify-content: center;
  width: 22px; height: 22px;
  border-radius: 50%;
  border: 1.5px solid #C4C168;
  color: #C4C168;
  background: transparent;
  font-size: 12px; font-weight: 600;
  margin-right: 8px;
  flex-shrink: 0;
  vertical-align: top;
}

.pubmed-link {
  color: #0561b5;
  text-decoration: none;
  border-bottom: 1px dotted #0561b5;
  transition: border-bottom-style 0.15s;
}
.pubmed-link:hover {
  color: #004b95;
  border-bottom-style: solid;
}

.hl-summary {
  margin-bottom: 20px;
}
.hl-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}
.hl-table th {
  text-align: left;
  padding: 8px 14px;
  font-size: 13px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.3px;
  color: #666;
  border-bottom: 2px solid #e0e0da;
}
.hl-table td {
  padding: 10px 14px;
  vertical-align: middle;
  border-bottom: 1px solid #eee;
}
.hl-table td:first-child {
  font-weight: 500;
  color: #333;
}
.hl-table td:last-child {
  font-weight: 600;
  min-width: 100px;
}
.hl-table tr.hl-highlight {
  background: #e8f5e9;
}
.hl-table tr.hl-highlight td:last-child {
  color: #468503;
}
.hl-table tr.hl-lowlight {
  background: #fdecea;
}
.hl-table tr.hl-lowlight td:last-child {
  color: #c0392b;
}
.hl-table tr:not(.hl-highlight):not(.hl-lowlight) {
  background: #f5f5f0;
}
.hl-table tr:not(.hl-highlight):not(.hl-lowlight) td:last-child {
  color: #777;
}

.detail-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}
.detail-table th {
  text-align: left;
  padding: 10px 14px;
  background: #f5f5f0;
  font-weight: 600;
  color: #555;
  border-bottom: 1px solid #e3e1d8;
}
.detail-table td {
  padding: 10px 14px;
  border-bottom: 1px solid #eeede6;
  color: #333;
  vertical-align: top;
}
.detail-table tr:last-child td { border-bottom: none; }

.landscape-table {
  border: 1px solid #e0e0da;
  margin-bottom: 24px;
  table-layout: fixed;
}
.landscape-table th:first-child,
.landscape-table td:first-child {
  width: 240px;
  overflow-wrap: anywhere;
}
.landscape-table th:last-child,
.landscape-table td:last-child {
  overflow-wrap: anywhere;
}
.table-empty-inline {
  color: #999;
  font-style: italic;
  font-weight: 400;
}

.industry-table-block {
  margin-top: 22px;
}
.industry-table-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
}
.industry-table-header h3 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: #333;
}
.industry-table-meta {
  color: #666;
  font-size: 13px;
  font-weight: 600;
}
.industry-table-wrap {
  overflow-x: auto;
  border: 1px solid #e0e0da;
  border-radius: 8px;
  min-height: 236px;
}
.industry-table {
  width: 100%;
  min-width: 1980px;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 12px;
}
.industry-table th,
.industry-table td {
  box-sizing: border-box;
}
.industry-table th {
  text-align: left;
  padding: 8px 10px;
  background: #f5f5f0;
  color: #555;
  font-weight: 700;
  border-bottom: 1px solid #e0e0da;
  line-height: 1.2;
  white-space: normal;
  overflow-wrap: normal;
  word-break: normal;
  vertical-align: bottom;
}
.industry-table tbody tr {
  height: 66px;
}
.industry-table td {
  padding: 6px 10px;
  color: #333;
  border-bottom: 1px solid #efefe8;
  vertical-align: top;
  line-height: 1.32;
  height: 66px;
  max-width: 240px;
}
.industry-table tr:last-child td { border-bottom: none; }
.industry-cell-content {
  display: block;
  max-height: 50px;
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 4px;
  scrollbar-width: thin;
  overflow-wrap: anywhere;
}
.industry-cell-content::-webkit-scrollbar {
  width: 5px;
  height: 5px;
}
.industry-cell-content::-webkit-scrollbar-thumb {
  background: #c9c9c0;
  border-radius: 999px;
}
.industry-empty {
  margin: 0;
  color: #888;
  font-style: italic;
}
.industry-pagination {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}
.industry-page-btn {
  border: 1px solid #cfcfc8;
  border-radius: 6px;
  background: #fff;
  color: #333;
  font-size: 12px;
  font-weight: 600;
  padding: 4px 8px;
  cursor: pointer;
}
.industry-page-btn:disabled {
  color: #aaa;
  cursor: default;
  background: #f5f5f0;
}
.industry-page-status {
  color: #666;
  font-size: 13px;
  font-weight: 600;
}

/* Therapeutic Potential grouped table */
.tp-table {
  border: 1px solid #e0e0da;
}
.tp-table td {
  border-bottom: 1px solid #e3e1d8;
}
.tp-table tr:last-child td { border-bottom: none; }
.tp-cat {
  background: #f5f5f0;
  color: #555;
  font-weight: 600;
  font-size: 12px;
  text-align: center;
  writing-mode: vertical-rl;
  text-orientation: mixed;
  transform: rotate(180deg);
  letter-spacing: 0.5px;
  padding: 12px 6px !important;
  width: 32px;
  min-width: 32px;
  max-width: 32px;
  border-right: 1px solid #e3e1d8;
}
.tp-table td:nth-child(2) {
  font-weight: 600;
  color: #555;
  white-space: nowrap;
  width: 260px;
}
.modality-tractability-heading {
  font-size: 14px;
  font-weight: 600;
  margin: 20px 0 12px;
  color: #333;
}
.modality-tractability-table {
  border: 1px solid #e0e0da;
  margin-bottom: 0;
}
.modality-tractability-table th {
  background: #f5f5f0;
  color: #555;
  font-size: 13px;
  font-weight: 600;
  text-align: left;
  border-bottom: 1px solid #e0e0da;
  padding: 10px 12px;
  overflow-wrap: anywhere;
}
.modality-tractability-table td {
  border-bottom: none;
  padding: 10px 12px;
  color: #333;
  overflow-wrap: anywhere;
}

.gap-list {
  list-style: none; padding: 0;
}
.gap-list li {
  padding: 8px 0;
  border-bottom: 1px solid #eeede6;
  font-size: 15px;
  color: #333;
  display: flex; align-items: flex-start; gap: 8px;
}
.gap-list li:last-child { border-bottom: none; }
.gap-list .bullet {
  display: inline-block;
  width: 6px; height: 6px;
  border-radius: 50%;
  background: #C4C168;
  margin-top: 8px;
  flex-shrink: 0;
}
.gap-list.risks .bullet { background: #e74c3c; }

.strategy-summary {
  margin: 0 0 18px;
  color: #333;
  font-size: 15px;
  line-height: 1.6;
}
.strategy-summary strong {
  color: #333;
  font-weight: 700;
}
.strategy-table-wrap {
  width: 100%;
  overflow-x: auto;
}
.strategy-table {
  width: 100%;
  min-width: 980px;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 13px;
  line-height: 1.55;
}
.strategy-table th {
  text-align: left;
  padding: 10px 12px;
  background: #f5f5f0;
  color: #333;
  font-weight: 700;
  font-size: 13px;
  letter-spacing: 0.02em;
  border-bottom: 2px solid #e3e1d8;
}
.strategy-table td {
  padding: 14px 12px;
  border-bottom: 1px solid #eeede6;
  vertical-align: top;
  color: #333;
  overflow-wrap: anywhere;
  word-break: normal;
}
.strategy-col-gap { width: 22%; }
.strategy-col-goal { width: 18%; }
.strategy-col-approach { width: 31%; }
.strategy-col-risk { width: 12%; }
.strategy-col-criteria { width: 17%; }
.strategy-gap {
  font-weight: 700;
}
.strategy-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}
.strategy-list li {
  position: relative;
  padding-left: 14px;
}
.strategy-list li::before {
  content: "";
  position: absolute;
  left: 0;
  top: 0.72em;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #C4C168;
}
.strategy-list-risk li::before {
  background: #888;
}
.strategy-list-criteria li::before {
  background: #468503;
}

/* --- Sticky header --- */
.sticky-header {
  display: contents;
}

.conclusion {
  background: #f5f5f0;
  border: 1px solid #e3e1d8;
  color: #333;
  padding: 28px 32px;
  border-radius: 16px;
  margin-top: 16px;
  font-size: 15px;
  line-height: 1.7;
}
.conclusion strong { color: #C4C168; font-weight: 600; }

/* GP2 Section */
.gp2-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 24px;
  margin-bottom: 24px;
}
.gp2-locus-info { flex: 1; }
.gp2-locus-label {
  font-size: 14px;
  color: #666;
  font-weight: 500;
  margin-bottom: 4px;
}
.gp2-nearest { font-size: 14px; color: #444; }
.gp2-note {
  font-size: 13px;
  color: #888;
  margin-top: 4px;
  font-style: italic;
}
.gp2-conclusion { flex-shrink: 0; }
.gp2-score-badge {
  user-select: text;
  cursor: text;
}
.gp2-score-label {
  margin-left: 8px;
  font-size: 13px;
  font-weight: 700;
  color: #444;
}
.gp2-interpretation {
  margin: -4px 0 18px;
  padding: 12px 14px;
  border: 1px solid #dde4ec;
  border-left: 4px solid #5d7ca3;
  border-radius: 6px;
  background: #f7fafc;
  color: #334;
  font-size: 14px;
  line-height: 1.55;
}
.gp2-interpretation strong { color: #0561b5; font-weight: 700; }
.gp2-evidence-grid { margin-bottom: 20px; }
.gp2-evidence-title {
  font-weight: 600;
  font-size: 14px;
  color: #333;
  margin-bottom: 12px;
}
.gp2-ev-items {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
}
.gp2-ev {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: #fafaf7;
  border-radius: 8px;
  border: 1px solid #e3e1d8;
}
.gp2-dot {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  flex-shrink: 0;
}
.gp2-yes { background: #27ae60; }
.gp2-no { background: #e0e0d8; }
.gp2-na { background: #e0e0d8; border: 2px dashed #bbb; width: 10px; height: 10px; }
.gp2-ev-label {
  font-size: 13px;
  font-weight: 500;
  color: #444;
  flex: 1;
}
.gp2-ev-val {
  font-size: 12px;
  font-weight: 600;
  color: #666;
}
.gp2-multi {
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid #e3e1d8;
}
.gp2-multi p { font-size: 13px; margin-bottom: 8px; }
.gp2-loci-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.gp2-loci-table th {
  background: #f5f5f0;
  padding: 6px 10px;
  text-align: left;
  font-weight: 600;
  font-size: 13px;
  border-bottom: 2px solid #e3e1d8;
}
.gp2-loci-table td {
  padding: 6px 10px;
  border-bottom: 1px solid #eee;
}
.gp2-footer {
  margin-top: 16px;
  text-align: right;
  font-size: 13px;
}
/* GP2 Subsections (accordion) */
.gp2-subsections { margin-top: 20px; }
.gp2-sub {
  border: 1px solid #e3e1d8;
  border-radius: 8px;
  margin-bottom: 8px;
  overflow: hidden;
}
.gp2-sub-header {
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
.gp2-sub-header::-webkit-details-marker { display: none; }
.gp2-sub-header::before {
  content: '\\25B6';
  display: inline-block;
  font-size: 11px;
  transition: transform 0.2s;
  color: #999;
}
details[open] > .gp2-sub-header::before { transform: rotate(90deg); }
.gp2-sub-header:hover { background: #f0f0eb; }
.gp2-sub-body { padding: 16px; }
.gp2-sub-desc {
  margin: 0 0 12px;
  color: #666;
  font-size: 13px;
  line-height: 1.5;
}
.gp2-sub-body .gp2-table-scroll {
  max-height: 260px;
  overflow: auto;
  border: 1px solid #eee;
  border-radius: 4px;
  background: #fff;
}
.gp2-sub-body .gp2-table-scroll.gp2-paginated-wrap {
  max-height: none;
  overflow-x: auto;
  overflow-y: visible;
}
.gp2-sub-body .gp2-table-scroll .gp2-data-table thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: #f5f5f0;
}
/* GP2 data tables */
.gp2-data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.gp2-data-table th {
  background: #f5f5f0;
  padding: 8px 10px;
  text-align: left;
  font-weight: 600;
  font-size: 13px;
  border-bottom: 2px solid #e3e1d8;
  white-space: nowrap;
}
.gp2-data-table td {
  padding: 6px 10px;
  border-bottom: 1px solid #eee;
  font-size: 13px;
}
.gp2-data-table tr:hover { background: #f9f9f5; }
.gp2-sig { font-weight: 600; color: #c0392b; }
.gp2-constrained { background: #fdeaea; font-weight: 600; }
.gp2-nodata { font-size: 13px; color: #999; font-style: italic; }
.gp2-table-note { font-size: 13px; color: #888; margin-top: 8px; font-style: italic; }
/* Revamped GP2 section: Locus View / Summary Statistics / QTL Evidence */
.gp2-locus-context {
  font-size: 13px;
  font-weight: 600;
  color: #0561b5;
  background: #f0f6fb;
  border: 1px solid #dde4ec;
  border-radius: 6px;
  padding: 9px 14px;
  margin-bottom: 16px;
}
.gp2-lz-tabbar {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 12px;
  border-bottom: 2px solid #e3e1d8;
  padding-bottom: 10px;
}
.gp2-lz-tab {
  font-size: 12px;
  font-weight: 600;
  color: #4a5a68;
  background: #f4f6f8;
  border: 1px solid #dde3ea;
  border-radius: 5px;
  padding: 5px 10px;
  cursor: pointer;
  white-space: nowrap;
}
.gp2-lz-tab:hover { background: #e8eef4; }
.gp2-lz-tab.active { background: #5d7ca3; color: #fff; border-color: #5d7ca3; }
.gp2-lz-img {
  display: block;
  width: 100%;
  max-width: 940px;
  height: auto;
  margin: 4px auto 0;
  border: 1px solid #e3e1d8;
  border-radius: 6px;
  background: #fff;
}
.gp2-strong { background: #eafaf1; font-weight: 600; color: #1e8449; }
.gp2-qtl-target td { background: #fff8e6; }
.gp2-qtl-target td:first-child { box-shadow: inset 3px 0 0 #e0a800; }
.gp2-varinfo {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  margin-bottom: 16px;
}
.gp2-varinfo-item {
  display: inline-flex;
  flex-direction: column;
  background: #fafaf7;
  border: 1px solid #e3e1d8;
  border-radius: 6px;
  padding: 6px 12px;
}
.gp2-varinfo-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #8a8a82; }
.gp2-varinfo-val { font-size: 13px; font-weight: 600; color: #333; }
.gp2-ucsc-link {
  font-size: 13px;
  font-weight: 600;
  color: #5d7ca3;
  text-decoration: none;
  padding: 6px 12px;
  border: 1px solid #cfe0ec;
  border-radius: 6px;
  background: #f4f9fd;
  white-space: nowrap;
}
.gp2-ucsc-link:hover { background: #e8f2fa; }
.gp2-kv-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 16px;
  margin-bottom: 18px;
}
.gp2-kv-title {
  font-size: 13px;
  font-weight: 700;
  color: #555;
  margin-bottom: 6px;
}
.gp2-kv-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.gp2-kv-table th {
  background: #f5f5f0;
  padding: 7px 10px;
  text-align: left;
  font-weight: 600;
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: #777;
  border-bottom: 2px solid #e3e1d8;
}
.gp2-kv-table td { padding: 6px 10px; border-bottom: 1px solid #eee; }
.gp2-kv-table td:last-child { text-align: right; font-variant-numeric: tabular-nums; }
.gp2-kv-table tr:hover { background: #f9f9f5; }
.gp2-stats-title {
  font-size: 13px;
  font-weight: 700;
  color: #555;
  margin: 4px 0 8px;
}
/* AI interpretation block (pill + prose) leading each subsection */
.gp2-interp {
  background: #f7fafc;
  border: 1px solid #dde4ec;
  border-left: 3px solid #5d7ca3;
  border-radius: 8px;
  padding: 12px 14px;
  margin-bottom: 14px;
}
.gp2-interp-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}
.gp2-pill {
  display: inline-block;
  font-size: 13px;
  font-weight: 700;
  padding: 4px 11px;
  border-radius: 999px;
  border: 1px solid transparent;
  line-height: 1.3;
}
.gp2-pill-strong { background: #e7f6ec; color: #1e7e44; border-color: #b6e3c6; }
.gp2-pill-moderate { background: #fdf3e1; color: #9a6a14; border-color: #f0dcae; }
.gp2-pill-weak { background: #f1f1ee; color: #6a6a66; border-color: #ddddd6; }
.gp2-pill-neutral { background: #eaf2f9; color: #1a5a86; border-color: #cfe0ec; }
.gp2-interp-tag {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #9aa7b2;
  border: 1px solid #e1e8ee;
  border-radius: 4px;
  padding: 2px 6px;
}
.gp2-interp-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.6;
  color: #2c3e50;
}
.gp2-pagination {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
  margin: 8px 0 12px;
  color: #666;
  font-size: 13px;
}
.gp2-page-btn {
  padding: 4px 10px;
  border: 1px solid #d0d0c8;
  border-radius: 4px;
  background: #fff;
  color: #333;
  font-size: 13px;
  cursor: pointer;
}
.gp2-page-btn:hover:not(:disabled) { border-color: #999; background: #fafaf7; }
.gp2-page-btn:disabled {
  color: #aaa;
  cursor: default;
  background: #f5f5f0;
}
.gp2-page-status { min-width: 160px; text-align: center; }
/* Expression bars */
.gp2-expr-bars { max-width: 500px; }
.gp2-expr-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
}
.gp2-expr-label {
  font-size: 13px;
  font-weight: 500;
  color: #444;
  min-width: 120px;
}
.gp2-expr-bar-bg {
  flex: 1;
  height: 18px;
  background: #eee;
  border-radius: 9px;
  overflow: hidden;
}
.gp2-expr-bar {
  height: 100%;
  background: #5b9bd5;
  border-radius: 9px;
  min-width: 2px;
}
.gp2-expr-bar-nigra { background: #2e75b6; }
.gp2-expr-val {
  font-size: 13px;
  font-weight: 600;
  color: #333;
  min-width: 70px;
  text-align: right;
}
.gp2-expr-note {
  font-size: 12px;
  color: #999;
  margin-top: 8px;
  font-style: italic;
}
/* Pathway nested subsections */
.gp2-pathway-sub {
  border: 1px solid #e3e1d8;
  border-radius: 6px;
  margin-bottom: 6px;
}
.gp2-pathway-sub-header {
  padding: 10px 14px;
  font-weight: 500;
  font-size: 13px;
  color: #444;
  cursor: pointer;
  list-style: none;
  display: flex;
  align-items: center;
  gap: 6px;
}
.gp2-pathway-sub-header::-webkit-details-marker { display: none; }
.gp2-pathway-sub-header::before {
  content: '\\25B6';
  font-size: 9px;
  transition: transform 0.2s;
  color: #aaa;
}
details[open] > .gp2-pathway-sub-header::before { transform: rotate(90deg); }
.gp2-pathway-sub-header:hover { background: #f5f5f0; }
.gp2-pathway-sub-body {
  padding: 8px 14px 14px;
}

/* Expression score */
.expression-score-card {
  display: inline-flex;
  align-items: center;
  gap: 18px;
  margin: 8px 0 24px;
  padding: 12px 16px;
  border: 1px solid #e2e2dc;
  border-radius: 8px;
  background: #fbfbf7;
}
.expression-score-label {
  font-size: 13px;
  font-weight: 700;
  color: #555;
  text-transform: uppercase;
  letter-spacing: 0.4px;
}
.expression-score-caption {
  margin-top: 3px;
  font-size: 13px;
  color: #888;
}
.expression-score-reading {
  display: flex;
  align-items: center;
  gap: 12px;
}
.expression-score-value {
  font-size: 24px;
  line-height: 1;
  font-weight: 700;
  color: #555;
  font-variant-numeric: tabular-nums;
}
.expression-score-value span {
  margin-left: 2px;
  font-size: 13px;
  font-weight: 600;
  color: #888;
}
.expression-score-meter {
  display: flex;
  gap: 5px;
}
.expression-score-segment {
  width: 28px;
  height: 8px;
  border-radius: 999px;
  background: #e3e1d8;
}
.expression-score-medium .expression-score-value { color: #2f5f95; }
.expression-score-medium .expression-score-segment.active { background: #8faadc; }
.expression-score-high .expression-score-value { color: #4f7f35; }
.expression-score-high .expression-score-segment.active { background: #70ad47; }
.expression-score-low .expression-score-segment.active { background: #b0abab; }

/* Expression grid */
.expr-group { margin-bottom: 20px; }
.expr-group:last-child { margin-bottom: 0; }
.expr-group-label {
  font-size: 13px; font-weight: 600; color: #888;
  text-transform: uppercase; letter-spacing: 0.5px;
  margin-bottom: 8px;
}
.expr-grid {
  display: flex; flex-wrap: wrap; gap: 8px;
}
.expr-cell {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: 7px 18px;
  border: 1px solid #e0e0d8;
  border-radius: 8px;
  background: #f8f8f3;
  font-size: 13px;
  font-weight: 500;
  color: #555;
}
.expr-cell.bg-not-detected { background: #eeede6; border-color: #ddddd5; color: #999; font-weight: 400; }
.expr-cell.bg-detected { background: #dfe8f5; border-color: #b8c8e0; color: #333; }
.expr-cell.bg-low { background: #fce4e4; border-color: #e8c0c0; color: #333; }
.expr-cell.bg-medium { background: #fef3d0; border-color: #e8d8a0; color: #333; }
.expr-cell.bg-high { background: #e2f0d5; border-color: #b8d8a3; color: #333; }
.expr-dot {
  display: none;
}
.expr-legend {
  display: flex; gap: 14px; flex-wrap: wrap;
  margin-top: 16px; padding-top: 12px;
  border-top: 1px solid #eeede6;
  font-size: 13px; color: #888;
}
.expr-legend-item { display: flex; align-items: center; gap: 5px; }
.expr-legend-swatch {
  display: inline-block;
  width: 12px;
  height: 12px;
  border-radius: 4px;
  flex-shrink: 0;
}

/* Patient evidence tables */
.patient-evidence {
  display: block;
}
.patient-overview-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(165px, 1fr));
  gap: 12px;
  margin-bottom: 26px;
}
.patient-overview-card {
  border: 1px solid #e3e1d8;
  border-radius: 8px;
  background: #fbfaf4;
  padding: 12px 14px;
  min-width: 0;
}
.patient-overview-label {
  font-size: 11px;
  color: #888;
  text-transform: uppercase;
  letter-spacing: 0.4px;
  margin-bottom: 5px;
}
.patient-overview-value {
  font-size: 17px;
  font-weight: 700;
  color: #2a2622;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.patient-overview-subvalue {
  font-size: 13px;
  color: #777;
  margin-top: 2px;
}
.patient-block {
  margin-top: 26px;
}
.patient-block h3 {
  font-size: 15px;
  font-weight: 700;
  color: #333;
  margin: 0 0 10px;
}
.patient-heading-source,
.heading-source {
  font-size: 13px;
  font-weight: 500;
  color: #777;
}
.patient-heading-source a,
.heading-source a {
  color: #0561b5;
  font-weight: 500;
}
/* MJFF's upstream sources for a section: provenance, so it sits under the
   content as a footnote and stays quieter than the header's own Source: line. */
.section-sources {
  margin: 18px 0 0;
  padding-top: 10px;
  border-top: 1px solid #efefe9;
  font-size: 12px;
  color: #8b8b8b;
  line-height: 1.55;
}
.section-sources-line + .section-sources-line { margin-top: 2px; }
.section-sources-label { font-weight: 600; color: #7a7a7a; }
.patient-table-wrap {
  border: 1px solid #e3e1d8;
  border-radius: 8px;
  overflow-x: auto;
  background: #fff;
}
.patient-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
  line-height: 1.5;
}
.patient-table th {
  text-align: left;
  padding: 10px 14px;
  background: #f5f5f0;
  font-weight: 700;
  color: #555;
  border-bottom: 1px solid #e3e1d8;
  white-space: nowrap;
}
.patient-table td {
  padding: 11px 14px;
  border-bottom: 1px solid #eeede6;
  color: #333;
  vertical-align: top;
}
.patient-table tr:last-child td { border-bottom: none; }
.patient-property {
  width: 220px;
  font-weight: 700;
  color: #555;
  background: #fcfcf8;
}
.patient-key-variants {
  line-height: 1.65;
}
.patient-row-index {
  width: 64px;
  text-align: center;
  color: #5d7ca3;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.patient-note {
  margin-top: 12px;
  padding: 12px 14px;
  border-left: 4px solid #C4C168;
  border-radius: 6px;
  background: #fbfbee;
}
.patient-note-label {
  font-size: 12px;
  font-weight: 700;
  color: #777;
  text-transform: uppercase;
  letter-spacing: 0.4px;
  margin-bottom: 5px;
}
.patient-note p {
  margin: 0;
  font-size: 14px;
  line-height: 1.55;
}
.patient-meta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}
.patient-meta-chip {
  display: inline-flex;
  align-items: center;
  border: 1px solid #e3e1d8;
  border-radius: 999px;
  background: #fbfaf4;
  padding: 4px 10px;
  font-size: 13px;
  color: #555;
  font-weight: 600;
}
.patient-table-note {
  font-size: 13px;
  color: #777;
  margin-bottom: 8px;
  font-style: italic;
}
.patient-muted {
  color: #999;
  font-style: italic;
}
.diff-expr-val {
  display: inline-flex;
  min-width: 54px;
  justify-content: center;
  font-weight: 700;
  font-size: 13px;
  padding: 3px 8px;
  border-radius: 999px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.diff-expr-val.up { background: #fff0e0; color: #b35900; }
.diff-expr-val.down { background: #e0e8ff; color: #1a3a8a; }
.diff-expr-val.neutral { background: #eeede6; color: #666; }
.diff-expr-val.nd { background: #e3e1d8; color: #999; font-weight: 500; font-style: italic; }
.diff-expr-status {
  font-weight: 600;
}
.diff-expr-status.up { color: #b35900; }
.diff-expr-status.down { color: #1a3a8a; }
.diff-expr-status.neutral { color: #666; }
.diff-expr-status.nd { color: #999; }


/* ── CZI CELLxGENE section ── */
.czi-meta {
  font-size: 13px; color: #888; margin-bottom: 22px;
  padding: 10px 14px; background: #f7f6f2; border-radius: 6px;
  border: 1px solid #eeeed8; line-height: 1.7;
}
.czi-meta strong { color: #666; font-weight: 600; }
.czi-layer-title {
  font-size: 14px; font-weight: 600; color: #333;
  margin: 24px 0 4px; padding: 0;
}
.czi-layer-title:first-of-type { margin-top: 0; }
.czi-layer-subtitle {
  font-size: 13px; color: #888; margin-bottom: 12px; font-style: italic;
}
.czi-layer-note {
  font-size: 13px; color: #888; font-style: italic;
  margin-top: 10px; padding-top: 10px;
  border-top: 1px solid #eeede6;
  margin-bottom: 4px;
}

/* Dot plot — expression profile */
.czi-dotplot-row {
  display: flex; gap: 12px; align-items: flex-start; margin-bottom: 14px;
}
.czi-dotplot-row:last-of-type { margin-bottom: 0; }
.czi-dotplot-row-label {
  font-size: 13px; font-weight: 600; color: #666;
  min-width: 54px; padding-top: 18px; flex-shrink: 0;
}
.czi-dotplot-grid {
  display: flex; flex-wrap: wrap; gap: 6px;
}
.czi-dot-cell {
  display: flex; flex-direction: column; align-items: center;
  padding: 6px 6px 4px;
  border-radius: 8px; border: 1px solid #e3e1d8;
  background: #fbfaf4; min-width: 72px; width: 78px;
}
.czi-dot-cell.czi-dot-nd { opacity: 0.5; }
.czi-dot-name {
  font-size: 12px; font-weight: 500; color: #555;
  line-height: 1.2; margin-bottom: 4px; text-align: center;
}
.czi-dot-wrap {
  display: flex; align-items: center; justify-content: center;
  width: 34px; height: 34px; flex-shrink: 0;
}
.czi-dot {
  border-radius: 50%; flex-shrink: 0;
  border: 1px solid rgba(0,0,0,0.12);
}
.czi-dot-empty {
  width: 8px; height: 8px;
  background: #e0e0d8; border-color: #d0d0c8;
}
.czi-dot-pct {
  font-size: 11px; color: #888; font-weight: 500;
  margin-top: 2px; line-height: 1;
}

/* Dot plot legend */
.czi-dotplot-legend {
  display: flex; gap: 28px; flex-wrap: wrap; align-items: flex-start;
  margin-top: 12px; padding-top: 12px;
  border-top: 1px solid #eeede6;
  font-size: 13px; color: #888;
}
.czi-dotplot-legend-group { display: flex; flex-direction: column; gap: 5px; }
.czi-dotplot-legend-label { font-size: 12px; color: #999; font-weight: 500; }
.czi-dotplot-size-scale {
  display: flex; align-items: center; gap: 6px;
}
.czi-dot-sample {
  border-radius: 50%; background: #ccc; display: inline-block;
  flex-shrink: 0; border: 1px solid rgba(0,0,0,0.1);
}
.czi-size-label { font-size: 11px; color: #aaa; margin-right: 4px; }
.czi-dotplot-color-scale { display: flex; flex-direction: column; gap: 2px; }
.czi-gradient-bar {
  display: inline-block; width: 140px; height: 14px; border-radius: 3px;
  border: 1px solid #ccc;
}
.czi-gradient-range {
  display: flex; justify-content: space-between; width: 140px;
  font-size: 11px; color: #aaa;
}

/* DE grid with significance */
.czi-de-grid {
  display: flex; flex-wrap: wrap; gap: 8px;
}
.czi-de-cell {
  display: flex; align-items: center; gap: 6px;
  padding: 7px 14px;
  border: 1px solid #e3e1d8;
  border-radius: 8px;
  background: #fbfaf4;
  font-size: 13px; color: #333;
}
.czi-de-cell.czi-sig {
  border-color: #d0c890;
  background: #fdfdf7;
}
.czi-de-cell .cell-name { white-space: nowrap; }
.czi-de-val {
  font-weight: 600; font-size: 13px;
  padding: 2px 8px; border-radius: 10px;
  white-space: nowrap;
}
.czi-de-val.up   { background: #fff0e0; color: #b35900; }
.czi-de-val.down { background: #e0e8ff; color: #1a3a8a; }
.czi-de-val.ns   { background: #eeede6; color: #aaa; font-weight: 400; }
.czi-de-stars {
  font-size: 13px; font-weight: 700; letter-spacing: -1px;
  line-height: 1;
}
.czi-de-stars.up-stars   { color: #b35900; }
.czi-de-stars.down-stars { color: #1a3a8a; }
.czi-de-padj {
  font-size: 11px; color: #999; font-weight: 400;
  margin-left: -2px; white-space: nowrap;
}
.czi-de-legend {
  display: flex; gap: 14px; flex-wrap: wrap;
  margin-top: 10px; padding-top: 10px;
  border-top: 1px solid #eeede6;
  font-size: 13px; color: #888;
}
.czi-de-legend-item { display: flex; align-items: center; gap: 5px; }
.czi-de-legend-swatch {
  width: 14px; height: 14px; border-radius: 3px;
}

@media (max-width: 900px) {
  .desc-section, .two-col { grid-template-columns: 1fr; }
  .industry-table-header { align-items: flex-start; flex-direction: column; }
  .industry-pagination { justify-content: flex-start; }
  .hero, .summary-banner, .desc-section, .section-nav, .content-area { padding-left: 20px; padding-right: 20px; }
  .section-body { padding-left: 20px; padding-right: 20px; }
  .landscape-table th:first-child,
  .landscape-table td:first-child { width: 48%; }
  .section-nav { grid-template-columns: 1fr; }
  .nav-group-translation { width: 100%; max-width: none; }
  .nav-group-cards, .nav-group-evidence-cards { grid-template-columns: 1fr; }
  .gp2-ev-items { grid-template-columns: repeat(2, 1fr); }
  .gp2-top { flex-direction: column; }
  .gp2-data-table { font-size: 13px; }
  .gp2-data-table th, .gp2-data-table td { padding: 4px 6px; }
}


  #preclinical-literature .pcl-intro{font-size:13px;color:#666;line-height:1.6;margin:0 0 22px;}
  #preclinical-literature .pcl-synthesis{background:#f4f8fc;border:1px solid #dce7f2;border-radius:8px;padding:14px 16px;margin:0 0 20px;}
  #preclinical-literature .pcl-synthesis-label{font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#5b7f9e;margin-bottom:5px;}
  #preclinical-literature .pcl-synthesis p{font-size:13px;color:#33475b;line-height:1.6;margin:0;}
  #preclinical-literature .pcl-outcome + .pcl-outcome{margin-top:7px;}
  #preclinical-literature .pcl-outcome-label{display:block;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#8a93a0;margin-bottom:2px;}
  #preclinical-literature .pcl-empty{font-size:13px;color:#888;background:#f7f9fb;border:1px dashed #d0dceb;border-radius:8px;padding:18px 20px;}
  #preclinical-literature .pcl-group{border:1px solid #e3e9f0;border-radius:10px;margin-bottom:14px;overflow:hidden;background:#fff;}
  #preclinical-literature .pcl-group[open]{box-shadow:0 1px 3px rgba(26,111,168,.06);}
  #preclinical-literature .pcl-group-header{list-style:none;cursor:pointer;display:flex;align-items:center;gap:12px;padding:14px 18px;background:#f4f8fc;user-select:none;}
  #preclinical-literature .pcl-group-header::-webkit-details-marker{display:none;}
  #preclinical-literature .pcl-group-header::after{content:"\\25B8";margin-left:auto;color:#5d7ca3;font-size:13px;transition:transform .2s ease;}
  #preclinical-literature .pcl-group[open] .pcl-group-header::after{transform:rotate(90deg);}
  #preclinical-literature .pcl-group-title{font-size:15px;font-weight:600;color:#2a2622;}
  #preclinical-literature .pcl-group-count{font-size:13px;color:#7a8696;font-weight:500;}
  #preclinical-literature .pcl-group-body{padding:8px 18px 16px;}
  #preclinical-literature .pcl-group-empty{font-size:13px;color:#9aa3af;padding:10px 2px;}
  #preclinical-literature .pcl-paper{border-top:1px solid #eef1f5;}
  #preclinical-literature .pcl-paper:first-child{border-top:none;}
  #preclinical-literature .pcl-paper-header{list-style:none;cursor:pointer;display:flex;flex-direction:column;gap:3px;padding:12px 4px;user-select:none;}
  #preclinical-literature .pcl-paper-header::-webkit-details-marker{display:none;}
  #preclinical-literature .pcl-paper-title{font-size:14px;font-weight:600;color:#1a3a5a;line-height:1.4;padding-right:18px;position:relative;}
  #preclinical-literature .pcl-paper-title::after{content:"\\25B8";position:absolute;right:0;top:1px;color:#9bb4cc;font-size:12px;transition:transform .2s ease;}
  #preclinical-literature .pcl-paper[open] .pcl-paper-title::after{transform:rotate(90deg);}
  #preclinical-literature .pcl-paper-meta{font-size:12px;color:#8a93a0;}
  #preclinical-literature .pcl-etal{font-style:italic;}
  #preclinical-literature .pcl-paper-body{padding:4px 2px 16px;}
  #preclinical-literature .pcl-ref-summary{font-size:13px;color:#555;line-height:1.55;margin:0 0 12px;padding:10px 12px;background:#f7f9fb;border-left:3px solid #cdddec;border-radius:4px;}
  #preclinical-literature .pcl-table-wrap{overflow-x:auto;}
  #preclinical-literature table.pcl-table{width:100%;border-collapse:collapse;font-size:13px;}
  #preclinical-literature table.pcl-table th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:#7a8696;font-weight:600;border-bottom:1.5px solid #e3e9f0;padding:7px 10px;white-space:nowrap;}
  #preclinical-literature table.pcl-table td{vertical-align:top;border-bottom:1px solid #f0f2f5;padding:8px 10px;color:#333;line-height:1.5;white-space:normal;word-break:break-word;}
  #preclinical-literature table.pcl-table td.pcl-exp{white-space:nowrap;color:#5d7ca3;font-weight:600;font-size:12px;}
  #preclinical-literature .pcl-pd-tag{display:inline-block;margin-top:4px;font-size:11px;font-weight:600;color:#468503;background:#e8f5e9;border:1px solid #c8e6c9;border-radius:4px;padding:1px 5px;}
  #preclinical-literature .pcl-muted{color:#b6bdc7;}
  #preclinical-literature .pcl-doi{color:#5d7ca3;font-weight:500;text-decoration:none;white-space:nowrap;}
  #preclinical-literature .pcl-doi:hover{text-decoration:underline;}


#back-to-top {
  position: fixed;
  bottom: 32px;
  right: 32px;
  z-index: 1000;
  background: #111;
  color: #fff;
  border: none;
  border-radius: 24px;
  padding: 10px 18px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(0,0,0,0.18);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.25s ease, transform 0.25s ease;
  transform: translateY(12px);
}
#back-to-top.visible {
  opacity: 1;
  pointer-events: auto;
  transform: translateY(0);
}
#back-to-top:hover {
  background: #333;
  box-shadow: 0 4px 14px rgba(0,0,0,0.25);
}


  .section-header[data-collapsible="1"]:hover { filter: brightness(0.97); }
  .section-header[data-collapsible="1"] .collapse-arrow {
    margin-left: 12px; font-size: 14px; color: #5d7ca3; user-select: none;
    transition: transform .2s ease; display: inline-block;
  }
  .section-header[data-collapsible="1"][aria-expanded="true"] .collapse-arrow {
    transform: rotate(90deg);
  }
  /* Default bottom whitespace stays tight. When a chip targets one of the
     bottom sections, JS dynamically extends <html> padding-bottom to give
     the browser enough scroll runway, then resets it on the next nav so
     the page doesn't show a permanent blank zone. */

/* Font faces, including the DM Sans and DM Serif Display aliases, live in shell.css. */

/* ══════════════════════════════════════════════════════════════════════════
   Target Atlas theme — MJFF target profile pages
   A port of the design-system block in target-atlas/targets/*.html: the same
   HSL token layer, the same structural rules, the same quiet card treatment.

   Injected as the LAST <style> in the document. The generator's post-generation
   inject scripts (back-to-top, collapsible sections, GP2, lit review) each append
   their own <style> block, so a theme appended to the first block would lose
   every conflict on source order.
   ══════════════════════════════════════════════════════════════════════════ */

/* ── Tokens ────────────────────────────────────────────────────────────────
   Lifted verbatim from the atlas profile pages. Note --card equals
   --background: sections are separated by a hairline border and a 1px shadow,
   not by a contrasting fill. That restraint is most of the atlas look. */
:root {
  --background: 48 24% 96%;
  --foreground: 30 10% 15%;
  --primary: 62 74% 67%;
  --primary-foreground: 0 0% 0%;
  --primary-text: 55 65% 38%;
  --link: 55 65% 38%;
  --link-hover: 55 65% 30%;
  --accent: 62 50% 88%;
  --accent-strong: 62 50% 83%;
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

  /* MJFF addition. The dashboard keeps two heatmap ramps so T2T-vs-Biomni
     provenance reads off the colour; the profile pages carry the same
     distinction on section accents and nav badges. */
  --biomni: 212 30% 50%;
  --biomni-text: 212 30% 42%;
  --biomni-soft: 212 30% 96%;
}

/* ── Base ── */
html { background: hsl(var(--background)); scroll-behavior: smooth; }
body {
  background: hsl(var(--background));
  color: hsl(var(--foreground));
  font-family: "DieGrotesk", "Inter", system-ui, -apple-system, BlinkMacSystemFont,
    "Segoe UI", Roboto, sans-serif;
  font-size: 14px;
  line-height: 1.55;
}
/* The sticky header shrinks on scroll; scroll anchoring compensating for that
   reflow yanks scrollY and causes a strong flicker on slow scroll. */
html, body { overflow-anchor: none; }
h1, h2, h3, h4, h5, h6 {
  font-family: "Signifier", Georgia, serif; font-weight: 400; letter-spacing: 0;
}
a { color: hsl(var(--link)); text-underline-offset: 2px; }
a:hover { color: hsl(var(--link-hover)); }
:focus-visible { outline: 2px solid hsl(var(--ring)); outline-offset: 2px; }
[style*="cursor: help"], [style*="cursor:help"] { cursor: default !important; }

/* ── Sticky header ─────────────────────────────────────────────────────────
   The generator emits the wrapper but sets \`display: contents\` on it, so it is
   not a box and nothing about it is sticky — only .top-bar was. Restoring it to
   a real block makes the whole header (bar + hero + tags) stick and shrink, the
   way the atlas profile does. build_atlas_theme.py repoints the collapsible-
   section scroll offset at this element to match. */
.sticky-header {
  display: block;
  position: sticky; top: 0; z-index: 100;
  background: hsl(var(--background));
  transition: box-shadow .2s;
}
.sticky-header.scrolled { box-shadow: 0 1px 3px hsl(var(--foreground) / 0.12); }

.top-bar {
  position: static;
  min-height: 52px; padding: 0; display: block;
  background: hsl(var(--card));
  border-bottom: 1px solid hsl(var(--border));
  box-shadow: none;
}
.top-bar-inner {
  width: min(100%, 1500px); min-height: 52px; margin: 0 auto;
  padding: 9px 32px; display: flex; align-items: center; gap: 18px;
}
.top-bar .brand {
  color: hsl(var(--foreground)); font-family: "Signifier", Georgia, serif;
  font-weight: 400; font-size: 19px; line-height: 1; white-space: nowrap;
  text-decoration: none;
}
.top-actions { display: flex; align-items: center; margin-left: auto; gap: 8px; }
.profile-nav-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 32px; padding: 0 12px;
  border: 1px solid hsl(var(--border));
  border-radius: calc(var(--radius) - 2px);
  background: hsl(var(--background));
  color: hsl(var(--secondary-foreground));
  font-family: inherit; font-size: 13px; font-weight: 600;
  white-space: nowrap; text-decoration: none; box-shadow: none;
  transition: background-color .2s ease-out, border-color .2s ease-out;
}
.profile-nav-btn:hover {
  background: hsl(var(--accent)); border-color: hsl(var(--ring));
  color: hsl(var(--accent-foreground)); text-decoration: none;
}
.profile-nav-btn svg {
  width: 15px; height: 15px; stroke: currentColor; fill: none;
  stroke-width: 1.7; flex: 0 0 auto;
}
#profile-dashboard-link {
  background: hsl(var(--primary)); border-color: hsl(var(--ring));
  color: hsl(var(--primary-foreground));
}
#profile-dashboard-link:hover {
  background: hsl(var(--primary) / 0.88); color: hsl(var(--primary-foreground));
}

/* ── Hero ── */
.hero { padding: 0; background: hsl(var(--background)); border: 0; }
.hero-inner { width: min(100%, 1500px); margin: 0 auto; padding: 30px 32px 22px; }
.profile-eyebrow {
  margin-bottom: 8px; color: hsl(var(--muted-foreground));
  font-family: "DieGrotesk", sans-serif; font-size: 13px; font-weight: 600;
}
.hero h1 {
  margin: 0; color: hsl(var(--foreground));
  font-size: clamp(32px, 4vw, 46px); line-height: 1.05; letter-spacing: 0;
}
.hero h1 span {
  display: block; margin: 7px 0 0;
  color: hsl(var(--muted-foreground));
  font-family: "DieGrotesk", "Inter", system-ui, sans-serif;
  font-size: 18px; font-weight: 400; line-height: 1.35;
}
.hero-ids, .hero-synonyms {
  margin-top: 10px; color: hsl(var(--muted-foreground)); font-size: 13px;
}
.hero-ids a { color: hsl(var(--link)); }
.hero-ids .sep { margin: 0 8px; color: hsl(var(--border)); }

/* ── Summary banner ── */
.summary-banner {
  padding: 0; background: hsl(var(--secondary));
  border-top: 1px solid hsl(var(--border));
  border-bottom: 1px solid hsl(var(--border));
}
.summary-banner-inner { width: min(100%, 1500px); margin: 0 auto; padding: 13px 32px; }
.summary-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.tag {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 4px 10px; border: 1px solid hsl(var(--border)); border-radius: 9999px;
  background: transparent; color: hsl(var(--secondary-foreground));
  font-size: 12px; font-weight: 600; line-height: 1.35; white-space: nowrap;
}
.tag.highlight {
  background: hsl(var(--primary)); border-color: hsl(var(--ring));
  color: hsl(var(--primary-foreground));
}
.tag.green { color: hsl(var(--primary-text)); border-color: hsl(var(--ring)); background: hsl(var(--accent) / .5); }
.tag.blue  { color: hsl(var(--link)); border-color: hsl(var(--link) / .55); background: hsl(var(--link) / .06); }
.tag.amber { color: #8a5a08; border-color: #d8b271; background: rgba(180,130,20,.08); }
.tag.red   { color: #a33529; border-color: #d8a49c; background: rgba(163,53,41,.07); }
.tag.stage, .tag.dark {
  background: hsl(var(--foreground)); border-color: hsl(var(--foreground)); color: #fff;
}

/* Sticky-header shrink. Hysteresis lives in the JS; these are the end states. */
.sticky-header.scrolled .hero { padding: 0; }
.sticky-header.scrolled .hero-inner { padding: 10px 32px 8px; }
.sticky-header.scrolled .hero h1 { margin: 0; font-size: 24px; }
.sticky-header.scrolled .hero h1 span { display: inline; margin: 0 0 0 8px; font-size: 13px; }
.sticky-header.scrolled .profile-eyebrow,
.sticky-header.scrolled .hero-ids,
.sticky-header.scrolled .hero-synonyms { display: none; }
.sticky-header.scrolled .summary-banner { padding: 0; }
.sticky-header.scrolled .summary-banner-inner { padding: 7px 32px; }
.sticky-header.scrolled .summary-banner .tag { padding: 3px 8px; font-size: 11px; }

/* ── MOA hypothesis ─────────────────────────────────────────────────────────
   MJFF-only block. It sits outside the sticky header, so it is aligned to the
   content column and given the same quiet card treatment as a section. */
.desc-section {
  width: min(calc(100% - 64px), 1436px); margin: 20px auto 0;
  padding: 16px 20px 18px;
  border: 1px solid hsl(var(--border)); border-radius: var(--radius);
  background: hsl(var(--card));
  box-shadow: 0 1px 2px hsl(var(--foreground) / .05);
}
.desc-section .desc-header { margin-bottom: 8px; }
.desc-section h3 {
  font-family: "DieGrotesk", sans-serif; font-size: 12px; font-weight: 700;
  letter-spacing: .04em; text-transform: uppercase;
  color: hsl(var(--muted-foreground));
}
.desc-section p { color: hsl(var(--foreground)); font-size: 13px; line-height: 1.65; }
.desc-section .s-source { color: hsl(var(--muted-foreground)); font-size: 12px; }

/* ── Section nav ────────────────────────────────────────────────────────────
   Atlas chip grid, but keeping MJFF's three groups and the T2T-vs-Biomni
   badge coding — both carry information the flat atlas nav does not have. */
.section-nav {
  width: min(calc(100% - 64px), 1436px); margin: 20px auto 0;
  padding: 0; background: transparent;
  grid-template-columns: minmax(200px, .85fr) minmax(380px, 1.7fr) minmax(260px, 1fr);
  gap: 18px 22px; align-items: start;
}
.nav-group { border: 0; border-radius: 0; padding: 0; background: transparent; }
.nav-group-translation { width: auto; max-width: none; }
.nav-group-header {
  margin: 0 0 8px; padding: 0;
  color: hsl(var(--muted-foreground));
  font-family: "DieGrotesk", sans-serif; font-size: 12px; font-weight: 700;
  letter-spacing: .05em; text-transform: uppercase;
}
.nav-group-header::after { display: none; }
.nav-group-cards { gap: 8px; }
.nav-group-evidence-cards { gap: 8px; }

.nav-card {
  min-height: 46px; padding: 9px 11px; gap: 9px;
  border: 1px solid hsl(var(--border)); border-radius: var(--radius);
  background: hsl(var(--card)); color: hsl(var(--card-foreground));
  box-shadow: none;
  transition: background-color .15s, border-color .15s;
}
.nav-card:hover, .nav-card.t2t:hover, .nav-card.computed:hover {
  background: hsl(var(--accent)); border-color: hsl(var(--ring));
  color: hsl(var(--accent-foreground)); box-shadow: none; text-decoration: none;
}
.nav-card.t2t, .nav-card.computed { border-color: hsl(var(--border)); background: hsl(var(--card)); }
.nav-card .nav-icon, .nav-card.t2t .nav-icon, .nav-card.computed .nav-icon {
  width: 28px; height: 28px;
  border: 1px solid hsl(var(--border)); border-radius: calc(var(--radius) - 2px);
  background: hsl(var(--secondary)); color: hsl(var(--primary-text));
  font-size: 11px; font-weight: 700; letter-spacing: 0;
}
.nav-card.computed .nav-icon {
  border-color: hsl(var(--biomni) / .35);
  background: hsl(var(--biomni-soft));
  color: hsl(var(--biomni-text));
}
.nav-card.computed:hover .nav-icon { border-color: hsl(var(--biomni) / .55); }
.nav-card .nav-label { font-size: 13px; font-weight: 600; line-height: 1.25; }

.nav-source-key { margin: 0 2px 0 0; font-size: 12px; font-weight: 600; }
.nav-source-key-item { font-style: normal; }
.nav-source-key-t2t { color: hsl(var(--primary-text)); font-style: normal; }
.nav-source-key-t2t .nav-source-key-swatch { background: hsl(var(--primary)); }
.nav-source-key-biomni { color: hsl(var(--biomni-text)); font-style: normal; }
.nav-source-key-biomni .nav-source-key-swatch { background: hsl(var(--biomni)); }

/* ── Content ── */
.content-area { width: min(calc(100% - 64px), 1436px); margin: 0 auto; padding: 0 0 64px; }

.hl-summary, .section {
  border: 1px solid hsl(var(--border)); border-radius: var(--radius);
  background: hsl(var(--card));
  box-shadow: 0 1px 2px hsl(var(--foreground) / .05);
  overflow: hidden;
}
.hl-summary { margin-top: 20px; }
.section { margin-top: 14px; scroll-margin-top: 132px; }
/* Gold carries T2T provenance here, the same job it does in the nav source key
   and in the dashboard's two heatmap ramps — so it belongs on the header in
   every state, open or shut. The Biomni sections are tinted blue inline and are
   blue whichever way they sit; leaving the MJFF ones neutral until the cursor
   crossed them made the gold read as a hover effect rather than a source. */
.section-header {
  min-height: 50px; padding: 13px 16px; gap: 10px;
  border: 0; border-bottom: 1px solid hsl(var(--border));
  background: hsl(var(--accent)); color: hsl(var(--secondary-foreground));
}
/* Scoped past the Biomni headers, which carry their blue inline: an explicit
   background cannot reach them, and cancelling the filter left them the one kind
   of header with no hover feedback at all. They keep the original dim. Matched on
   the inline background rather than on [style], because the collapse script puts
   "cursor: pointer" inline on every collapsible header. */
.section-header[data-collapsible="1"]:not([style*="background"]):hover {
  filter: none; background: hsl(var(--accent-strong));
}
.section-header[data-collapsible="1"]:focus { outline: 2px solid hsl(var(--ring)); outline-offset: -2px; }
.section-header h2 {
  color: hsl(var(--foreground)); font-family: "Signifier", Georgia, serif;
  font-size: 18px; font-weight: 600; line-height: 1.2;
}
.section-header h2 a, .section-header h2 a:hover { color: inherit; text-decoration: none; }
.section-header[data-collapsible="1"] .collapse-arrow {
  margin-left: 8px; color: hsl(var(--primary-text)); font-size: 13px;
}
.s-source { color: hsl(var(--muted-foreground)); font-size: 12px; line-height: 1.3; }
.s-source a { color: hsl(var(--link)); }
.section-body { padding: 18px 20px 22px; background: hsl(var(--card)); }
.section-body p { color: hsl(var(--foreground)); }

/* The Biomni literature-review section is injected with inline rules and never
   uses .section-header, so its heading is sized here alongside the real ones —
   one declaration for both, so they cannot drift apart again. */
.section-header h2,
#literature-review h2 {
  font-family: "Signifier", Georgia, serif;
  font-size: 18px; font-weight: 600; line-height: 1.2;
  color: hsl(var(--foreground));
}

/* Subsection headings arrive from five different injected blocks at 14/600,
   15/700 and 17/700. Normalise them so a profile has exactly two heading levels
   inside a section body. */
.content-area .section-body h3,
.content-area .patient-block h3,
.content-area .industry-table-header h3,
.content-area .czi-layer-title,
.content-area .modality-tractability-heading,
#literature-review h3 {
  font-family: "Signifier", Georgia, serif;
  font-size: 14px; font-weight: 600; line-height: 1.3;
  color: hsl(var(--foreground));
}

/* ── Tables ── */
.hl-table, .section-body table {
  border-collapse: collapse; border-color: hsl(var(--border));
  color: hsl(var(--foreground)); font-size: 13px;
}
.hl-table th, .section-body table th {
  background: hsl(var(--muted)); color: hsl(var(--muted-foreground));
  border-color: hsl(var(--border)); font-size: 12px; font-weight: 600;
  text-transform: none; letter-spacing: 0;
}
.hl-table td, .section-body table td { border-color: hsl(var(--border)); }
.hl-table tr.hl-highlight td { background: hsl(var(--accent)); }
.section-body table tbody tr:hover td { background: hsl(var(--muted) / .55); }
/* Compact vertical rhythm, matching the atlas profile density. */
.content-area .section-body td,
.content-area .section-body th { padding-top: 4px; padding-bottom: 4px; line-height: 1.3; }
.content-area .section-body table { width: auto; max-width: 100%; }

/* ── Cards ── */
.score-card, .gp2-score-badge, .lit-review-card, .expr-cell, .conclusion,
.safety-subsection {
  border: 1px solid hsl(var(--border)); border-radius: var(--radius);
  background: hsl(var(--card)); box-shadow: none;
}
.score-card { padding: 14px; }
.sc-label, .tp-cat { text-transform: none; letter-spacing: 0; color: hsl(var(--muted-foreground)); }
.score-card .sc-value { color: hsl(var(--foreground)); }
.score-card .sc-value.high { color: #3f7a06; }
.score-card .sc-value.moderate { color: hsl(var(--primary-text)); }
.score-card .sc-value.low { color: #a33529; }
.section-score-grid:not(.overview-score-grid) .score-card,
.gp2-score-badge {
  --score-accent: hsl(var(--muted-foreground));
  --score-bg: hsl(var(--card));
  --score-border: hsl(var(--border));
  box-shadow: none;
}
.section-score-grid:not(.overview-score-grid) .score-card-high,
.gp2-score-badge.score-card-high { --score-accent: #3f7a06; --score-bg: hsl(48 24% 96%); --score-border: hsl(var(--border)); }
.section-score-grid:not(.overview-score-grid) .score-card-moderate,
.gp2-score-badge.score-card-moderate { --score-accent: hsl(var(--ring)); --score-bg: hsl(var(--accent) / .4); --score-border: hsl(var(--border)); }
.section-score-grid:not(.overview-score-grid) .score-card-low,
.gp2-score-badge.score-card-low { --score-accent: #a33529; --score-bg: hsl(48 24% 96%); --score-border: hsl(var(--border)); }
.evidence-list li { border-bottom-color: hsl(var(--border)); color: hsl(var(--foreground)); }

/* ── Inputs and pagers ── */
.section-body input[type="search"], .section-body input[type="text"],
.section-body select, .lr-search {
  border: 1px solid hsl(var(--input)); border-radius: calc(var(--radius) - 2px);
  background: hsl(var(--background)); color: hsl(var(--foreground)); font-family: inherit;
}
.tbl-pager button, .lr-pager button {
  min-height: 30px; border: 1px solid hsl(var(--input));
  border-radius: calc(var(--radius) - 2px); background: hsl(var(--background));
  color: hsl(var(--secondary-foreground)); font-family: inherit;
}
.tbl-pager button:hover:not(:disabled), .lr-pager button:hover:not(:disabled) {
  background: hsl(var(--accent)); border-color: hsl(var(--ring));
}

/* ── Biomni-sourced blocks ──────────────────────────────────────────────────
   Provenance stays blue; the hue is the muted steel the dashboard's Biomni
   heatmap ramp now ends on, so the two apps agree. */
.gp2-interpretation {
  border-color: hsl(var(--border)); border-left-color: hsl(var(--biomni));
  background: hsl(var(--biomni-soft)); color: hsl(var(--foreground));
}
.gp2-interpretation strong, .gp2-evidence-title { color: hsl(var(--biomni-text)); }
.patient-note { border-left-color: hsl(var(--ring)); background: hsl(var(--accent) / .4); }
.patient-note-label { color: hsl(var(--muted-foreground)); }

/* ── Back to top ── */
#back-to-top {
  bottom: 24px; right: 24px; padding: 8px 12px;
  border: 1px solid hsl(var(--ring)); border-radius: calc(var(--radius) - 2px);
  background: hsl(var(--primary)); color: hsl(var(--primary-foreground));
  box-shadow: 0 1px 3px hsl(var(--foreground) / .16);
  font-family: inherit; font-size: 13px; font-weight: 600;
}
#back-to-top:hover {
  background: hsl(var(--primary) / .88);
  box-shadow: 0 2px 5px hsl(var(--foreground) / .18);
}

/* ── Chrome ── */
::-webkit-scrollbar { width: 4px; height: 4px; }
::-webkit-scrollbar-thumb { background: hsl(var(--muted-foreground) / .3); border-radius: 9999px; }
::-webkit-scrollbar-track { background: transparent; }
* { scrollbar-width: thin; scrollbar-color: hsl(var(--muted-foreground) / .3) transparent; }

@media (max-width: 980px) {
  .section-nav { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .nav-group-translation { grid-column: auto; }
}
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
  .section-nav, .content-area, .desc-section { width: calc(100% - 32px); }
  .section-nav { grid-template-columns: 1fr; }
  .nav-group-evidence-cards { grid-template-columns: 1fr; }
  .section-header { padding: 12px 14px; flex-wrap: wrap; }
  .section-header h2 { font-size: 17px; }
  .s-source { width: 100%; margin-left: 0; text-align: left; }
  .section-body { padding: 16px; overflow-x: auto; }
  .sticky-header.scrolled .hero-inner { padding: 9px 16px 7px; }
  .sticky-header.scrolled .summary-banner-inner { padding: 6px 16px; }
}
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  *, *::before, *::after { animation-duration: .01ms !important; transition-duration: .01ms !important; }
}

/* The lit-review pager buttons carry no font-size of their own, so they render
   at the UA's 13.33px default — the one size on the page outside the scale. */
.lr-prev, .lr-next { font-family: inherit; font-size: 13px; }

/* MJFF's upstream source lists: a footnote under the content they describe, so
   they stay quieter than the section header's own Source: line. Size is left to
   the page's own rule — overriding it here would put it back through the
   font-size restack and land a step larger than intended. */
.section-sources { color: hsl(var(--muted-foreground)); border-top-color: hsl(var(--border)); line-height: 1.6; }
.section-sources-label { font-weight: 600; color: hsl(var(--foreground) / .7); }
.heading-source { color: hsl(var(--muted-foreground)); font-weight: 500; }
.heading-source a { color: hsl(var(--link)); }

.lr-info-icon { display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; margin-left: 6px; border: 1px solid #7ab8d9; border-radius: 50%; background: #fff; color: #5d7ca3; font-size: 11px; font-weight: 600; line-height: 1; vertical-align: middle; cursor: help; }
.lr-tooltip-host { position: relative; display: inline-flex; align-items: center; }
.lr-tooltip { position: absolute; top: calc(100% + 8px); left: 0; z-index: 50; min-width: 280px; max-width: 340px; padding: 12px 14px; border-radius: 8px; background: #2a2622; box-shadow: 0 6px 20px rgba(0,0,0,.25); color: #fff; font-size: 12px; font-weight: 400; line-height: 1.55; letter-spacing: normal; text-align: start; text-transform: none; white-space: normal; opacity: 0; visibility: hidden; transition: opacity .15s ease, visibility .15s ease; pointer-events: none; }
.lr-score-badge:hover .lr-tooltip, .lr-score-badge:focus-within .lr-tooltip, .lr-tooltip.is-open { opacity: 1; visibility: visible; }
.lr-tooltip table { margin-top: 8px; border-collapse: collapse; color: #fff; font-size: 12px; line-height: 1.5; }
.lr-tooltip td { padding: 2px 0; color: #fff; }
.lr-tooltip .lr-tooltip-score { padding-right: 8px; font-weight: 600; vertical-align: top; }
.lr-tooltip-note { margin-top: 8px; color: #cfd8e3; font-size: 11px; line-height: 1.4; }
.lr-result-tooltip { z-index: 1000; min-width: 300px; max-width: 360px; text-align: left; }
.lr-result-tooltip .lr-tooltip-note { margin-top: 6px; font-size: 12px; line-height: 1.5; }
.lr-tooltip .lr-tooltip-result { padding-right: 10px; font-weight: 600; vertical-align: top; white-space: nowrap; }
.lr-tooltip .lr-tooltip-result.positive { color: #a5d6a7; }
.lr-tooltip .lr-tooltip-result.negative { color: #f48fb1; }
.lr-tooltip .lr-tooltip-result.mixed { color: #ffe082; }
`,Y_="https://mjff-t2t-target-explorer.streamlit.app/";function td(){return s.jsxs("span",{className:"s-source",children:["Source: ",s.jsx("a",{href:Y_,target:"_blank",rel:"noreferrer",children:"MJFF Targets to Therapies"})]})}function X_(n){return n===null?"N/A":(Number.isInteger(n),String(n))}function $_(n){return n===null?"":n>=1.5?"high":n>=.5?"moderate":"low"}function K_(n){return n==="Activate"?"blue":n==="Inhibit"?"red":n==="Unclear"?"amber":""}function J_(n){const i=n?.toLowerCase().trim()??"";return i.includes("none")||i.includes("limited")||i==="low"||i.startsWith("low-")||i.startsWith("low/")?"hl-lowlight":["high","strong","robust","yes"].some(l=>i.includes(l))||["activate","inhibit","inhibition","activation","overexpression"].some(l=>i===l||i.startsWith(l))?"hl-highlight":""}function W_(n){const i=n.identifiers?.ensembl??[],l=n.identifiers?.uniprot??[],o=[];n.real_gene_id&&n.real_gene_id!=="mPTP"&&o.push({label:"GeneCards",text:n.real_gene_id,href:`https://www.genecards.org/cgi-bin/carddisp.pl?gene=${encodeURIComponent(n.real_gene_id)}`});for(const u of i)o.push({label:"Open Targets",text:u,href:`https://platform.opentargets.org/target/${encodeURIComponent(u)}`}),o.push({label:"Ensembl",text:u,href:`https://ensembl.org/Homo_sapiens/Gene/Summary?g=${encodeURIComponent(u)}`});for(const u of l)o.push({label:"UniProt",text:u,href:`https://www.uniprot.org/uniprot/${encodeURIComponent(u)}`});return o}function I_({text:n,analyses:i}){if(!n)return null;const[l,o]=n.split(/\s*·\s*/,2),u=l.split(/\s*,\s*/).map(f=>f.trim()).filter(Boolean);return s.jsxs("p",{className:"moa-refs",style:{marginTop:12,fontSize:13,color:"#555",lineHeight:1.6},children:[s.jsx("strong",{children:"Key supporting references:"})," ",u.map((f,p)=>{const h=i.find(x=>x.literature_citation?.includes(f)),m=h?.link??h?.literature.link;return s.jsxs("span",{children:[p?", ":"",m?s.jsx("a",{href:m,target:"_blank",rel:"noopener",children:f}):f]},`${f}-${p}`)}),o?s.jsxs("span",{style:{color:"#888"},children:[" · ",o]}):null]})}function Bg(){return s.jsx("div",{className:"top-bar",children:s.jsxs("div",{className:"top-bar-inner",children:[s.jsx(An,{to:"/dashboard.html",className:"brand",children:Cu}),s.jsxs("nav",{className:"top-actions","aria-label":"Target prioritization views",children:[s.jsxs(An,{to:"/dashboard.html",className:"profile-nav-btn",id:"profile-dashboard-link",children:[s.jsxs("svg",{viewBox:"0 0 24 24","aria-hidden":"true",children:[s.jsx("rect",{x:"4",y:"5",width:"16",height:"14",rx:"1.5"}),s.jsx("path",{d:"M4 10h16M4 14h16M9 5v14M15 5v14"})]}),"Dashboard"]}),s.jsxs(An,{to:"/2x2.html",className:"profile-nav-btn",id:"profile-2x2-link",title:"Open the 2×2 view",children:[s.jsxs("svg",{viewBox:"0 0 24 24","aria-hidden":"true",children:[s.jsx("path",{d:"M4 4v16h16"}),s.jsx("circle",{cx:"8",cy:"15",r:"1.6"}),s.jsx("circle",{cx:"12",cy:"11",r:"1.6"}),s.jsx("circle",{cx:"17",cy:"7",r:"1.6"})]}),s.jsx("span",{children:"2×2 View"})]})]})]})})}function e1({target:n,profile:i,analyses:l}){const o=W_(n),u=i.moa_hypothesis??"",f=n.label==="TMEM175"?u.indexOf(" Clinical genetic data"):-1,p=f>0?[u.slice(0,f),u.slice(f+1)]:[u];return s.jsxs(s.Fragment,{children:[s.jsxs("header",{className:"sticky-header",children:[s.jsx(Bg,{}),s.jsx("div",{className:"hero",children:s.jsxs("div",{className:"hero-inner",children:[s.jsx("div",{className:"profile-eyebrow",children:"Target profile"}),s.jsxs("h1",{children:[n.label,n.protein_name?s.jsx("span",{children:n.protein_name}):null]}),o.length?s.jsx("div",{className:"hero-ids",children:o.map((h,m)=>s.jsxs("span",{children:[m?s.jsx("span",{className:"sep",children:"|"}):null,h.label,": ",s.jsx("a",{href:h.href,target:"_blank",rel:"noreferrer",children:h.text})]},`${h.label}-${h.text}`))}):null,n.synonyms?.length?s.jsxs("div",{className:"hero-synonyms",children:["Also known as: ",n.synonyms.join(", ")]}):null]})}),s.jsx("div",{className:"summary-banner",children:s.jsx("div",{className:"summary-banner-inner",children:s.jsxs("div",{className:"summary-tags",children:[s.jsxs("span",{className:"tag highlight",children:["Rank #",n.rank]}),n.selected_top59?s.jsx("span",{className:"tag green",children:"Top 59 Target"}):null,n.selected_top21?s.jsx("span",{className:"tag green",children:"Top 21 Target"}):null,n.therapeutic_direction?s.jsxs("span",{className:`tag ${K_(n.therapeutic_direction)}`,children:["Therapeutic Direction — ",n.therapeutic_direction]}):null,n.pathway?s.jsxs("span",{className:"tag",children:["Pathway: ",n.pathway]}):null,n.disease_modifying?s.jsx("span",{className:"tag",children:"Disease Modifying"}):null,n.symptomology?s.jsx("span",{className:"tag",children:"Symptomology"}):null,n.drug_discovery_group?s.jsxs("span",{className:"tag",children:["Drug Discovery ",n.drug_discovery_group]}):null,n.drug_target_class?s.jsxs("span",{className:"tag",children:["Target Class: ",n.drug_target_class]}):null]})})})]}),s.jsx("div",{className:"desc-section",children:s.jsxs("div",{children:[s.jsxs("div",{className:"desc-header",children:[s.jsx("h3",{children:"Therapeutic MOA Hypothesis"}),s.jsx(td,{})]}),p.filter(Boolean).map((h,m)=>s.jsx("p",{style:m?{marginTop:8}:void 0,children:h},m)),s.jsx(I_,{text:i.moa_supporting_references,analyses:l})]})})]})}function nu({label:n,value:i,title:l}){return s.jsxs("div",{className:"score-card",title:l,children:[s.jsx("div",{className:"sc-label",children:n}),s.jsx("div",{className:`sc-value ${$_(i)}`,children:X_(i)})]})}function t1({target:n,profile:i}){return s.jsxs("div",{className:"section-nav",children:[s.jsxs("div",{className:"nav-source-key","aria-label":"Navigation source key",children:[s.jsxs("span",{className:"nav-source-key-item nav-source-key-t2t",children:[s.jsx("span",{className:"nav-source-key-swatch"}),"T2T"]}),s.jsxs("span",{className:"nav-source-key-item nav-source-key-biomni",children:[s.jsx("span",{className:"nav-source-key-swatch"}),"Biomni Agent"]})]}),s.jsxs("div",{className:"nav-group nav-group-overview",children:[s.jsx("div",{className:"nav-group-header",children:"Overview"}),s.jsxs("div",{className:"nav-group-cards",children:[i.exec_therapeutic_status||i.exec_preclinical_models||i.exec_pd_patients?s.jsxs("a",{href:"#summary",className:"nav-card t2t",children:[s.jsx("div",{className:"nav-icon",children:"ES"}),s.jsx("div",{className:"nav-label",children:"Executive Summary"})]}):null,s.jsxs("a",{href:"#moa",className:"nav-card t2t",children:[s.jsx("div",{className:"nav-icon",children:"MOA"}),s.jsx("div",{className:"nav-label",children:"Endogenous MOA"})]}),s.jsxs("div",{className:"score-grid section-score-grid overview-score-grid",children:[s.jsx(nu,{label:s.jsxs(s.Fragment,{children:["Light",s.jsx("br",{}),"Scorecard"]}),value:n.score_light,title:"Composite score from the light (initial) evaluation scorecard."}),s.jsx(nu,{label:s.jsxs(s.Fragment,{children:["Deep",s.jsx("br",{}),"Scorecard"]}),value:n.score_deep,title:"Composite score from the deep (detailed) evaluation scorecard."}),s.jsx(nu,{label:s.jsxs(s.Fragment,{children:["Expert",s.jsx("br",{}),"Rank"]}),value:n.score_top21,title:"Composite score from expert panel deep diligence of the Top 21 prioritized targets. 'N/A' means this target was not selected for deep diligence."})]})]})]}),s.jsxs("div",{className:"nav-group nav-group-evidence",children:[s.jsx("div",{className:"nav-group-header",children:"Evidence Base"}),s.jsxs("div",{className:"nav-group-cards nav-group-evidence-cards",children:[s.jsxs("a",{href:"#patient",className:"nav-card t2t",children:[s.jsx("div",{className:"nav-icon",children:"PT"}),s.jsx("div",{className:"nav-label",children:"Evidence in PD Patients"})]}),s.jsxs("a",{href:"#gp2",className:"nav-card computed",children:[s.jsx("div",{className:"nav-icon",children:"G2"}),s.jsx("div",{className:"nav-label",children:"Genetic Evidence in PD Patients"})]}),s.jsxs("a",{href:"#preclinical-literature",className:"nav-card t2t",children:[s.jsx("div",{className:"nav-icon",children:"PL"}),s.jsx("div",{className:"nav-label",children:"Preclinical Literature (expert curation)"})]}),s.jsxs("a",{href:"#literature-review",className:"nav-card computed",children:[s.jsx("div",{className:"nav-icon",children:"LR"}),s.jsx("div",{className:"nav-label",children:"Preclinical Evidence (Biomni)"})]}),s.jsxs("a",{href:"#expression",className:"nav-card t2t",children:[s.jsx("div",{className:"nav-icon",children:"EX"}),s.jsx("div",{className:"nav-label",children:"Endogenous Human Expression"})]}),i.czi_region?s.jsxs("a",{href:"#czi-cellxgene",className:"nav-card computed",children:[s.jsx("div",{className:"nav-icon",children:"CZ"}),s.jsx("div",{className:"nav-label",children:"Substantia Nigra Expression"})]}):null]})]}),s.jsxs("div",{className:"nav-group nav-group-translation",children:[s.jsx("div",{className:"nav-group-header",children:"Translation Plan"}),s.jsxs("div",{className:"nav-group-cards",children:[s.jsxs("a",{href:"#tractability",className:"nav-card t2t",children:[s.jsx("div",{className:"nav-icon",children:"TP"}),s.jsx("div",{className:"nav-label",children:"Therapeutic Potential"})]}),s.jsxs("a",{href:"#landscape",className:"nav-card t2t",children:[s.jsx("div",{className:"nav-icon",children:"LS"}),s.jsx("div",{className:"nav-label",children:"Landscape & Funding"})]}),s.jsxs("a",{href:"#gaps",className:"nav-card t2t",children:[s.jsx("div",{className:"nav-icon",children:"GP"}),s.jsx("div",{className:"nav-label",children:"Gaps & Risks"})]})]})]})]})}function n1({target:n,profile:i}){const l=[["Therapeutic MOA",i.highlight_therapeutic_moa??n.therapeutic_direction],["Evidence in PD Preclinical Models",i.highlight_evidence_preclinical_models],["Evidence in PD Patients",i.highlight_evidence_pd_patients],["Tractability",i.highlight_tractability]];return s.jsx("div",{className:"hl-summary",children:s.jsxs("table",{className:"hl-table",children:[s.jsx("thead",{children:s.jsxs("tr",{children:[s.jsx("th",{children:"Category"}),s.jsx("th",{children:"Rating"})]})}),s.jsx("tbody",{children:l.map(([o,u])=>s.jsxs("tr",{className:J_(u),children:[s.jsx("td",{children:o}),s.jsx("td",{children:u??"N/A"})]},o))})]})})}const a1=5,i1=[{title:"Overview",cards:2},{title:"Evidence Base",cards:6},{title:"Translation Plan",cards:3}];function Dm(n,i){return Array.from({length:n},(l,o)=>s.jsx("span",{className:i},o))}function r1(){return s.jsxs("div",{"aria-busy":"true","aria-label":"Loading target profile",children:[s.jsx("style",{children:Lg}),s.jsxs("header",{className:"sticky-header",children:[s.jsx(Bg,{}),s.jsx("div",{className:"hero",children:s.jsxs("div",{className:"hero-inner",children:[s.jsx("div",{className:"profile-eyebrow",children:"Target profile"}),s.jsx("span",{className:"skeleton skeleton-title"}),s.jsx("span",{className:"skeleton skeleton-line short"}),s.jsx("span",{className:"skeleton skeleton-line long"})]})}),s.jsx("div",{className:"summary-banner",children:s.jsx("div",{className:"summary-banner-inner",children:s.jsx("div",{className:"summary-tags",children:Dm(a1,"skeleton skeleton-tag")})})})]}),s.jsx("div",{className:"desc-section",children:s.jsxs("div",{children:[s.jsx("div",{className:"desc-header",children:s.jsx("h3",{children:"Therapeutic MOA Hypothesis"})}),s.jsx("span",{className:"skeleton skeleton-line long"}),s.jsx("span",{className:"skeleton skeleton-line long"}),s.jsx("span",{className:"skeleton skeleton-line"})]})}),s.jsx("div",{className:"section-nav",children:i1.map(n=>s.jsxs("div",{className:"nav-group",children:[s.jsx("div",{className:"nav-group-header",children:n.title}),s.jsx("div",{className:"nav-group-cards",children:Dm(n.cards,"skeleton skeleton-card")})]},n.title))})]})}const Ug=["summary","moa","patient","gp2","preclinical-literature","literature-review","expression","czi-cellxgene","tractability","landscape","gaps"];function Du(n){return Ug.some(i=>i===n)}const l1="phylo-app-request",s1="phylo-app-response",o1=3e4,c1="app-data-changed",zu="source/public/",zm=3e3*1e3;function Hg(n){return typeof n=="object"&&n!==null}function u1(n,i){return Hg(n)&&n.type===s1&&n.requestId===i&&typeof n.ok=="boolean"}function Ri(){return window.parent!==window}function d1(n){const i=l=>{Hg(l.data)&&l.data.type===c1&&n()};return window.addEventListener("message",i),()=>window.removeEventListener("message",i)}function qg(n,i){if(!Ri())return Promise.reject(new Error("Phylo app bridge is unavailable outside an embedded app"));const l=crypto.randomUUID(),o=window.parent;return new Promise((u,f)=>{const p=()=>{window.clearTimeout(m),window.removeEventListener("message",h)},h=x=>{if(!(x.source!==o||!u1(x.data,l))){if(p(),x.data.ok){u(x.data.data);return}f(new Error(x.data.error||"Phylo app request failed"))}},m=window.setTimeout(()=>{p(),f(new Error("Phylo app request timed out"))},o1);window.addEventListener("message",h),o.postMessage({type:l1,requestId:l,operation:n,payload:i},"*")})}async function Gg(n){if(!n||n.startsWith("/")||n.split("/").includes(".."))throw new Error("Invalid app file path");return Ri()?qg("app.getFileUrl",{path:n}):`/${n.startsWith(zu)?n.slice(zu.length):n}`}async function f1(n){const i=Array.from(n.matchAll(/url\((['"]?)\/(fonts\/[^)'"\s]+)\1\)/g)).map(f=>f[2]),l=Array.from(new Set(i));if(l.length===0)return n;const o=await Promise.all(l.map(async f=>[f,await Gg(`${zu}${f}`)])),u=new Map(o);return n.replace(/url\((['"]?)\/(fonts\/[^)'"\s]+)\1\)/g,(f,p,h)=>{const m=u.get(h);return m?`url("${m}")`:f})}const p1=`SELECT jsonb_build_object(
  'targets', COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.rank), '[]'::jsonb)
)::text
FROM targets t;
`,h1=`WITH selected AS (
  SELECT t.id
  FROM targets t
  JOIN target_profiles p ON p.target_id = t.id
  WHERE regexp_replace(
    regexp_replace(t.profile_source_uri, '^.*/', ''),
    E'\\\\.html$',
    ''
  ) = :'slug'
  LIMIT 1
)
SELECT COALESCE((
  SELECT jsonb_build_object(
    'target', to_jsonb(t),
    'target_profile', to_jsonb(p) - 'target_id',
    'genetic_results', COALESCE((
      SELECT jsonb_agg(to_jsonb(g) - 'target_id' ORDER BY g.result_type, g.source_record_key)
      FROM genetic_results g
      WHERE g.target_id = t.id
    ), '[]'::jsonb),
    'expression_results', COALESCE((
      SELECT jsonb_agg(to_jsonb(e) - 'target_id' ORDER BY e.source, e.result_type, e.source_record_key)
      FROM expression_results e
      WHERE e.target_id = t.id
    ), '[]'::jsonb),
    'publication_evidence', COALESCE((
      SELECT jsonb_agg(
        (to_jsonb(e) - 'target_id' - 'publication_id') || jsonb_build_object(
          'publication', (
            SELECT to_jsonb(pub)
            FROM publications pub
            WHERE pub.id = e.publication_id
          ),
          'experiments', COALESCE((
            SELECT jsonb_agg(to_jsonb(x) - 'publication_evidence_id' ORDER BY x.display_order)
            FROM publication_experiments x
            WHERE x.publication_evidence_id = e.id
          ), '[]'::jsonb)
        )
        ORDER BY e.source, e.evidence_type, e.evidence_tier, e.display_order
      )
      FROM publication_evidence e
      WHERE e.target_id = t.id
    ), '[]'::jsonb),
    'therapeutic_programs', COALESCE((
      SELECT jsonb_agg(to_jsonb(program) - 'target_id' ORDER BY program.display_order)
      FROM therapeutic_programs program
      WHERE program.target_id = t.id
    ), '[]'::jsonb)
  )
  FROM selected s
  JOIN targets t ON t.id = s.id
  JOIN target_profiles p ON p.target_id = t.id
), 'null'::jsonb)::text;
`,m1=":'slug'";function g1(n){return`'${n.replaceAll("'","''")}'`}async function Fg(n){const{rows:i}=await qg("app.query",{sql:n}),[l]=Object.values(i[0]??{});if(!l)throw new Error("Database query returned no data");return JSON.parse(l)}function x1(n){return h1.replace(m1,g1(n))}async function Vg(n){const i=await fetch(n);if(i.status===404)return null;if(!i.ok)throw new Error(`Database request failed (${i.status})`);return i.json()}async function y1(){const n=Ri()?await Fg(p1):await Vg("/api/dashboard");if(!n)throw new Error("Database query returned no data");return n}function Pg(n){return Ri()?Fg(x1(n)):Vg(`/api/targets/${encodeURIComponent(n)}`)}function b1({open:n,settings:i,onClose:l,onReset:o,onEqualWeights:u,onSelectAll:f,onDeselectAll:p,onSettingChange:h}){E.useEffect(()=>{const y=w=>{w.key==="Escape"&&l()};return document.addEventListener("keydown",y),()=>document.removeEventListener("keydown",y)},[l]);const m=Vt.filter(y=>y!=="Score");let x="";return s.jsxs(s.Fragment,{children:[s.jsx("div",{className:`col-options-overlay${n?" open":""}`,id:"colOptionsOverlay",onClick:l,"aria-hidden":"true"}),s.jsxs("div",{className:`col-options-panel${n?" open":""}`,id:"colOptionsPanel",children:[s.jsxs("div",{className:"col-options-header",children:[s.jsx("h3",{children:"Column Weights"}),s.jsx("button",{type:"button",className:"col-options-close",id:"colOptionsClose",onClick:l,children:"×"})]}),s.jsxs("div",{className:"col-options-actions",children:[s.jsx("button",{type:"button",className:"primary",id:"colOptionsReset",onClick:o,children:"Reset to defaults"}),s.jsx("button",{type:"button",id:"colOptionsEqual",onClick:u,children:"Equal weights"}),s.jsx("button",{type:"button",id:"colOptionsSelectAll",onClick:f,children:"Select all"}),s.jsx("button",{type:"button",id:"colOptionsDeselectAll",onClick:p,children:"Deselect all"})]}),s.jsx("div",{className:"col-options-hint",children:"Toggle columns on/off and adjust weights to re-rank targets by weighted score."}),s.jsx("div",{className:"col-options-list",id:"colOptionsList",children:m.map(y=>{const w=Ju(y),S=w.key!==x;x=w.key;const _=i[y],k=Ua.has(y);return s.jsxs(E.Fragment,{children:[S?s.jsxs("div",{className:"col-option-group-header",children:[w.label,s.jsx("span",{className:`col-option-group-source${k?" blue":""}`,children:k?"Biomni Agent":"T2T"})]}):null,s.jsxs("div",{className:`col-option-row${_.enabled?"":" disabled"}${k?" blue-option":""}`,children:[s.jsxs("label",{className:"toggle-switch",children:[s.jsx("input",{type:"checkbox",checked:_.enabled,onChange:D=>h(y,{..._,enabled:D.target.checked})}),s.jsx("span",{className:"toggle-slider"})]}),s.jsx("span",{className:"col-option-name",title:y,children:fa[y]}),_.weight!==null?s.jsxs("div",{className:"col-option-weight",children:[s.jsx("input",{type:"range",min:"0",max:"2",step:"0.05",value:_.weight,onInput:D=>h(y,{..._,weight:Number.parseFloat(D.currentTarget.value)})}),s.jsx("span",{className:"weight-val",children:_.weight.toFixed(1)})]}):null]})]},y)})})]})]})}function ra({id:n,label:i,tip:l,value:o,options:u,onChange:f}){return s.jsxs("div",{className:"filter-group",children:[s.jsxs("span",{className:"filter-label","data-tip":l,children:[i,":"]}),s.jsxs("select",{className:`filter-select${o?" active-filter":""}`,id:n,value:o,onChange:p=>f(p.target.value),children:[s.jsx("option",{value:"",children:"All"}),u.map(p=>{const h=typeof p=="string"?{value:p,label:p}:p;return s.jsx("option",{value:h.value,children:h.label},h.value)})]})]})}function v1({mode:n,filters:i,options:l,columnPanelOpen:o,onFiltersChange:u,onOpenColumnPanel:f}){const p=Yr(),h=(m,x)=>{u({...i,[m]:x})};return s.jsxs("div",{className:"dashboard-header",children:[s.jsx("h1",{children:ed}),s.jsxs("div",{className:"subtitle",children:["The Michael J. Fox Foundation for Parkinson's Research -"," ",s.jsx("a",{href:"https://mjff-t2t-target-explorer.streamlit.app/",target:"_blank",rel:"noreferrer",style:{color:"inherit",textDecoration:"underline",textUnderlineOffset:2},children:"Targets to Therapies (T2T)"})]}),s.jsxs("div",{className:"controls",children:[s.jsxs("div",{className:"controls-row",children:[s.jsx("input",{type:"text",className:"search-box",id:"searchBox",placeholder:"Search targets or synonyms...",value:i.search,onChange:m=>h("search",m.target.value)}),s.jsxs("button",{type:"button",className:`col-options-btn${o?" active":""}`,id:"colOptionsBtn",title:"Column Weights",onClick:f,children:[s.jsx("svg",{viewBox:"0 0 20 20","aria-hidden":"true",children:s.jsx("path",{d:"M17.14 8.43l-1.39-.23a5.78 5.78 0 00-.59-1.43l.84-1.12a.5.5 0 00-.05-.65l-1.97-1.97a.5.5 0 00-.65-.05l-1.12.84a5.78 5.78 0 00-1.43-.59l-.23-1.39a.5.5 0 00-.49-.41H7.47a.5.5 0 00-.49.41l-.23 1.39c-.51.13-1 .33-1.43.59l-1.12-.84a.5.5 0 00-.65.05L1.58 5a.5.5 0 00-.05.65l.84 1.12c-.26.44-.46.92-.59 1.43l-1.39.23a.5.5 0 00-.41.49v2.78c0 .24.17.44.41.49l1.39.23c.13.51.33 1 .59 1.43l-.84 1.12a.5.5 0 00.05.65l1.97 1.97a.5.5 0 00.65.05l1.12-.84c.44.26.92.46 1.43.59l.23 1.39a.5.5 0 00.49.41h2.78a.5.5 0 00.49-.41l.23-1.39c.51-.13 1-.33 1.43-.59l1.12.84a.5.5 0 00.65-.05l1.97-1.97a.5.5 0 00.05-.65l-.84-1.12c.26-.44.46-.92.59-1.43l1.39-.23a.5.5 0 00.41-.49V8.92a.5.5 0 00-.41-.49zM8.86 13a3.14 3.14 0 110-6.28 3.14 3.14 0 010 6.28z"})}),"Column Weights"]}),s.jsxs("button",{type:"button",className:`scatter-btn${n==="scatter"?" active":""}`,id:"scatterBtn","aria-pressed":n==="scatter",title:"Plot the current cohort as any two MJFF columns, on a 2x2 with cohort medians as guides.",onClick:()=>p(n==="scatter"?"/dashboard.html":"/2x2.html"),children:[n==="scatter"?s.jsxs("svg",{viewBox:"0 0 24 24","aria-hidden":"true",children:[s.jsx("rect",{x:"4",y:"5",width:"16",height:"14",rx:"1.5"}),s.jsx("path",{d:"M4 10h16M4 14h16M9 5v14M15 5v14"})]}):s.jsxs("svg",{viewBox:"0 0 20 20","aria-hidden":"true",children:[s.jsx("path",{d:"M3 3v14h14",strokeLinecap:"round"}),s.jsx("circle",{cx:"7.5",cy:"12.5",r:"1.6",fill:"currentColor",stroke:"none"}),s.jsx("circle",{cx:"12",cy:"7.5",r:"1.6",fill:"currentColor",stroke:"none"}),s.jsx("circle",{cx:"15.5",cy:"12",r:"1.6",fill:"currentColor",stroke:"none"})]}),n==="scatter"?"Dashboard":"2×2 View"]}),s.jsxs("div",{className:"legend-inline","aria-label":"Heatmap colour key",children:[s.jsxs("div",{className:"legend-bar",children:[s.jsx("span",{className:"legend-source t2t",children:"T2T"}),s.jsx("span",{children:"0"}),s.jsx("div",{className:"legend-gradient"}),s.jsx("span",{children:"1"})]}),s.jsxs("div",{className:"legend-bar",children:[s.jsx("span",{className:"legend-source biomni",children:"Biomni Agent"}),s.jsx("span",{children:"0"}),s.jsx("div",{className:"legend-gradient biomni"}),s.jsx("span",{children:"1"})]})]})]}),s.jsxs("div",{className:"filter-dropdowns",children:[s.jsx(ra,{id:"selectionFilter",label:"Target Selection",tip:"Filter by prioritization tier: Top 59 targets from light scorecard evaluation, or Top 21 targets selected after deep diligence.",value:i.selection,options:[{value:"top59",label:"Top 59"},{value:"top21",label:"Top 21"}],onChange:m=>h("selection",m)}),s.jsx(ra,{id:"pathwayFilter",label:"Pathway",tip:"Biological pathway implicated in PD: Inflammation, Mitochondrial, Endo-Lysosome, Protein Aggregation, or Other.",value:i.pathway,options:l.pathways,onChange:m=>h("pathway",m)}),s.jsx(ra,{id:"variantFilter",label:"Genetic Variant",tip:"Strength of genetic association with PD based on GWAS data: Causal Gene, Risk Gene, or None.",value:i.variant,options:l.variants,onChange:m=>h("variant",m)}),s.jsx(ra,{id:"drugClassFilter",label:"Drug Class",tip:"Druggable target class: Enzyme, Kinase, GPCR, Ion Channel, Transporter, and others.",value:i.drugClass,options:l.drugClasses,onChange:m=>h("drugClass",m)}),s.jsx("div",{className:"filter-separator"}),s.jsx(ra,{id:"discoveryGroupFilter",label:"Discovery Group",tip:"Drug discovery stage: Group I (no tool compounds), Group II (pre-clinical tool compounds available), Group III (drugs in clinical studies for CNS or non-CNS).",value:i.discoveryGroup,options:l.discoveryGroups,onChange:m=>h("discoveryGroup",m)}),s.jsx(ra,{id:"diseaseModFilter",label:"Disease Modifying",tip:"Target has potential for disease modification in PD (yes/no).",value:i.diseaseModifying,options:l.diseaseModifying,onChange:m=>h("diseaseModifying",m)}),s.jsx(ra,{id:"symptomFilter",label:"Symptom",tip:"Target relevant to PD symptom management (yes/no).",value:i.symptom,options:l.symptoms,onChange:m=>h("symptom",m)}),s.jsx(ra,{id:"directionFilter",label:"Direction",tip:"Whether the target should be activated or inhibited for therapeutic benefit.",value:i.direction,options:l.directions,onChange:m=>h("direction",m)})]})]})]})}function _1({state:n,onEnter:i,onLeave:l}){const o=E.useRef(null),[u,f]=E.useState({left:0,top:0});return E.useLayoutEffect(()=>{if(!n||!o.current)return;const p=12,h=o.current.getBoundingClientRect();let m=n.clientX+p,x=n.clientY+p;m+h.width>window.innerWidth-10&&(m=n.clientX-h.width-p),x+h.height>window.innerHeight-10&&(x=n.clientY-h.height-p),f({left:Math.max(10,m),top:Math.max(10,x)})},[n]),s.jsx("div",{ref:o,className:"tooltip",id:"tooltip",role:"tooltip",onMouseEnter:i,onMouseLeave:l,onFocus:i,onBlur:p=>{p.currentTarget.contains(p.relatedTarget)||l?.()},style:n?{display:"block",left:u.left,top:u.top}:{display:"none"},children:n?.content})}function Zg(){const[n,i]=E.useState(null),l=E.useRef(null),o=()=>{l.current&&clearTimeout(l.current),l.current=null};E.useEffect(()=>o,[]);const u=()=>{o(),l.current=setTimeout(()=>{const p=document.getElementById("tooltip");!p?.matches(":hover")&&!p?.contains(document.activeElement)&&i(null)},350)};return{handlers:{show(p,h){o(),i({content:p,clientX:h.clientX,clientY:h.clientY})},move(){},hide:u},close:()=>{o(),i(null)},overlay:s.jsx(_1,{state:n,onEnter:o,onLeave:u})}}function Ru({row:n}){const i=[["Gene Name",de(n.meta["Target (Gene Name)"])],["Protein",de(n.meta["Protein Name"])],["Pathway",de(n.meta.Pathway)],["Drug Class",de(n.meta["Drug Target Class"])],["UniProt",de(n.meta["UniProt IDs"])],["Ensembl",de(n.meta["Ensembl ID"])],["Direction",de(n.meta["Therapeutic Direction"])],["Discovery Grp",de(n.meta["Drug Discovery Group"])],["Variants",de(n.meta["Genetics Variants (Causal, Risk or None)"])],["TWAS/PWAS",de(n.meta["TWAS & PWAS Data Available For Target Variants"])],["Diff. Expr. Dir.",de(n.meta["PD Differential Expression Direction"])],["Human Pheno.",de(n.meta["Human Phenotypes Associated with Genetic Mutations at the Target Locus"])],["Liabilities",de(n.meta["Human Liabilities Observed in Clinical Trials"])],["Adverse Effects",de(n.meta["Adverse Effects Observed in Preclinical Models"])]];return s.jsxs(s.Fragment,{children:[s.jsx("div",{className:"tt-title",children:n.displayName}),i.filter(([,l])=>l.trim()).map(([l,o])=>s.jsxs("div",{className:"tt-row",children:[s.jsxs("span",{className:"tt-label",children:[l,":"]}),s.jsx("span",{className:"tt-value",children:o})]},l))]})}function S1({column:n}){return s.jsxs(s.Fragment,{children:[s.jsx("div",{className:"tt-title",children:fa[n]}),s.jsx("div",{style:{color:"#888",fontSize:11,marginBottom:4},children:n}),s.jsx("div",{style:{color:"#555"},children:$u[n]})]})}function Rm({active:n}){return s.jsxs("span",{className:`sort-icon${n?` ${n}`:""}`,children:[s.jsx("span",{className:"arrow arrow-up",children:"▲"}),s.jsx("span",{className:"arrow arrow-down",children:"▼"})]})}function w1({row:n,column:i,normalized:l}){const o=l===null?"N/A":l.toFixed(3),u=de(n.meta[i])||"N/A",f=i==="Score"?"#333":l!==null&&l>.6?"#fff":"#333";return s.jsxs(s.Fragment,{children:[s.jsxs("div",{className:"tt-title",children:[n.displayName," — ",fa[i]]}),s.jsxs("div",{className:"tt-row",children:[s.jsx("span",{className:"tt-label",children:"Raw value:"}),s.jsx("span",{className:"tt-value",children:u})]}),s.jsxs("div",{className:"tt-row",children:[s.jsx("span",{className:"tt-label",children:"Normalized:"}),s.jsx("span",{className:"tt-value",children:l===null?s.jsx("span",{className:"tt-score",style:{background:"#E8E8E8"},children:"No data"}):s.jsx("span",{className:"tt-score",style:{background:Rs(l,i),color:f},children:o})})]})]})}function j1({rows:n,activeColumns:i,stats:l,sort:o,onSort:u}){const f=E.useRef(null),p=E.useRef(null),h=E.useRef(null),m=Zg(),x=E.useMemo(()=>d_(i),[i]),y=E.useMemo(()=>new Set(x.map(k=>k.start)),[x]),w=E.useMemo(()=>new Map(x.map(k=>[k.start,k])),[x]);E.useLayoutEffect(()=>{const k=f.current,D=document.querySelector(".dashboard-header");if(!k||!D)return;const M=()=>{const R=window.innerHeight-D.getBoundingClientRect().height;k.style.maxHeight=`${Math.max(200,Math.round(R))}px`},H=new ResizeObserver(M);return H.observe(D),window.addEventListener("resize",M),M(),()=>{H.disconnect(),window.removeEventListener("resize",M)}},[]),E.useLayoutEffect(()=>{const k=p.current,D=h.current;if(!k||!D)return;const M=()=>{document.documentElement.style.setProperty("--heatmap-width",`${k.offsetWidth}px`);for(const R of x){if(!Em(R,i))continue;const Q=D.children.item(R.start+1),B=Q?.querySelector(".group-label"),F=i[R.start]==="Score"?1:0,le=D.children.item(R.start+1+F),K=D.children.item(R.start+R.count);if(!Q||!B||!le||!K)continue;const Z=(le.getBoundingClientRect().left+K.getBoundingClientRect().right)/2,G=Q.getBoundingClientRect().left+Q.clientLeft;B.style.left=`${Z-G}px`}},H=new ResizeObserver(M);return H.observe(k),window.addEventListener("resize",M),M(),()=>{H.disconnect(),window.removeEventListener("resize",M)}},[i,x]);const S=m.handlers.show,_=m.handlers.move;return s.jsxs(s.Fragment,{children:[s.jsx("div",{className:"table-container",id:"tableContainer",ref:f,children:s.jsx("div",{style:{display:"inline-block"},children:s.jsxs("table",{id:"heatmapTable",ref:p,children:[s.jsx("thead",{children:s.jsxs("tr",{id:"headerRow",ref:h,children:[s.jsx("th",{className:"sortable",onClick:()=>u("target"),children:s.jsxs("div",{className:"col-label-wrap",children:[s.jsx("span",{className:"col-label",children:"Target"}),s.jsx(Rm,{active:o.column==="target"?o.direction:null})]})}),i.map((k,D)=>{const M=w.get(D),H=f_(k),R=o.column===k?o.direction:null;return s.jsxs("th",{className:`sortable${k==="Score"?" weight-score-col":""}${y.has(D)?" group-start":""}`,"data-col":k,style:{zIndex:100+i.length-D},onMouseEnter:Q=>S(s.jsx(S1,{column:k}),Q),onMouseLeave:m.handlers.hide,onMouseMove:_,onClick:()=>u(k),children:[M&&Em(M,i)?s.jsx("div",{className:"group-label",children:M.label}):null,s.jsxs("div",{className:"col-label-wrap",children:[s.jsx("span",{className:"col-label",children:fa[k]}),H?s.jsx("span",{className:`ld-accent-line ld-accent-${H}`}):null,s.jsx(Rm,{active:R})]})]},k)})]})}),s.jsx("tbody",{id:"heatmapBody",children:n.map(k=>s.jsxs("tr",{"data-pathway":k.pathway,"data-gene":[k.geneId,k.displayName,de(k.meta["Target (Gene Name)"])].filter(Boolean).join("|").toLowerCase(),"data-variant":de(k.meta["Genetics Variants (Causal, Risk or None)"]),"data-drugclass":de(k.meta["Drug Target Class"]),"data-discoverygroup":de(k.meta["Drug Discovery Group"]),"data-top59":de(k.meta["Selected as a Top 59 Target"]),"data-top21":de(k.meta["Selected as a Top 21 Target"]),"data-diseasemod":de(k.meta["Disease Modifying Target"]),"data-symptom":de(k.meta["Symptomology Target"]),"data-direction":de(k.meta["Therapeutic Direction"]).trim(),"data-protein":de(k.meta["Protein Name"]).toLowerCase(),"data-synonyms":k.synonyms.join("|"),children:[s.jsx("td",{"data-row-idx":k.sourceIndex,onMouseEnter:D=>S(s.jsx(Ru,{row:k}),D),onMouseLeave:m.handlers.hide,onMouseMove:_,children:k.profileSlug?s.jsx(An,{to:`/targets/${k.profileSlug}.html`,className:"gene-link",onClick:D=>D.stopPropagation(),children:k.targetLabel}):k.targetLabel}),i.map((D,M)=>{const H=k.encoded[D],R=zs(H,D,l);return s.jsx("td",{className:`${D==="Score"?"weight-score-col":""}${y.has(M)?" group-start":""}`.trim()||void 0,"data-row-idx":k.sourceIndex,"data-col":D,"data-raw":de(k.meta[D]),"data-norm":R===null?"N/A":R.toFixed(3),style:{backgroundColor:Rs(R,D),...D==="Score"&&H!==null?{fontSize:10,fontWeight:600,color:"#333"}:{}},onMouseEnter:Q=>S(s.jsx(w1,{row:k,column:D,normalized:R}),Q),onMouseLeave:m.handlers.hide,onMouseMove:_,children:D==="Score"&&H!==null?H.toFixed(2):null},D)})]},k.sourceIndex))})]})})}),m.overlay]})}function Qg(n,i){const l=Number(n.source_record_key),o=Number(i.source_record_key);return Number.isFinite(l)&&Number.isFinite(o)?l-o:n.source_record_key.localeCompare(i.source_record_key)}function E1(n){return n?.match(/([^/\\]+)\.html$/i)?.[1]??null}function N1(n){return n===null?null:n>=1.5?"High":n>=.5?"Moderate":"Low"}const k1={animal_models:"Animal Models",cellular_models:"Cellular Models",patient_samples:"Patient Samples"};function Yg(n){return n?k1[n]??n:"Other"}function T1(n){return n?{not_detected:"Not Detected",detected:"Detected",low:"Low",medium:"Medium",high:"High"}[n]??n:null}function A1(n){const i=n.target,l=E1(i.profile_source_uri);return{target_id:i.id,label:i.display_name,rank:i.rank,real_gene_id:i.gene_symbol,protein_name:i.protein_name,pathway:i.pathway,identifiers:{ensembl:i.ensembl_id?[i.ensembl_id]:[],uniprot:i.uniprot_ids},synonyms:i.synonyms,profile_page:l?`targets/${l}.html`:null,selected_top59:i.selected_top_59,selected_top21:i.selected_top_21,disease_modifying:i.disease_modifying,symptomology:i.symptomatology,therapeutic_direction:i.therapeutic_direction,drug_discovery_group:i.drug_discovery_group,drug_target_class:i.drug_target_class,score_light:i.light_scorecard,score_deep:i.deep_scorecard,score_top21:i.top_21_score}}function sa(n,i){return n.genetic_results.filter(l=>l.result_type===i).sort(Qg)}function ks(n,i,l){return n.expression_results.filter(o=>o.result_type===i&&(!l||o.source===l)).sort(Qg)}function C1(n){return n.key_finding?!n.citation_text||n.key_finding.includes(n.citation_text)?n.key_finding:`${n.key_finding} ${n.citation_text}`:n.citation_text}function D1(n){return n.citation_text?n.citation_text.replace(/^\(|\)$/g,""):n.key_finding?.match(/\(([^()]*)\)\s*$/)?.[1]??null}function z1(n){const i=n.target,l=n.target_profile,o=sa(n,"locus")[0],u=sa(n,"association_summary")[0],f=sa(n,"interpretation"),p=sa(n,"patient_omics"),h=sa(n,"population_frequency"),m=sa(n,"patient_variant"),x=ks(n,"endogenous_expression","mjff_t2t"),y=ks(n,"patient_differential_expression","mjff_t2t"),w=n.publication_evidence.filter(Z=>Z.source==="mjff_t2t"&&Z.evidence_type==="patient_study").sort((Z,G)=>Z.display_order-G.display_order),S=n.publication_evidence.filter(Z=>Z.source==="biomni"),_=S.map(Z=>Z.publication?.publication_year??Z.reported_year).filter(Z=>Z!==null),k=Z=>f.find(G=>G.subsection?.startsWith(Z)),D=(Z,G)=>p.find(re=>re.dataset_name===Z&&re.analysis_type===G)?.numeric_value??null,M=Z=>h.find(G=>G.population===Z)?.effect_allele_frequency??null,H=Z=>y.find(G=>G.cell_type===Z)?.log2_fold_change??null,R=Z=>T1(x.find(G=>G.expression_context===Z)?.expression_level??null),Q=k("Locus View"),B=k("Summary Statistics"),F=k("QTL Evidence"),le=o?[o.locus_number===null?null:`Locus ${o.locus_number}`,o.chromosome?`Chr ${o.chromosome}`:null,o.lead_variant?`Lead variant ${o.lead_variant}`:null,o.locus_coordinate,o.nearest_gene?`Nearest gene ${o.nearest_gene}`:null].filter(Boolean).join(" · "):null,K=S.length&&_.length?`${S.length} target-relevant papers published across ${Math.min(..._)}–${Math.max(..._)}.`:null;return{exec_therapeutic_status:l.executive_therapeutic_status,exec_preclinical_models:l.executive_preclinical_models,exec_pd_patients:l.executive_pd_patients,moa_text:l.endogenous_moa,moa_hypothesis:l.therapeutic_moa_hypothesis,moa_supporting_references:l.therapeutic_moa_supporting_references,genetics_causal_risk_status:l.patient_genetic_status,genetics_twas_pwas_interpretation:l.patient_twas_pwas_interpretation,genetics_score:l.patient_genetics_score,genetics_score_max:l.patient_genetics_score_maximum,genetics_score_label:l.patient_genetics_rating,genetics_summary:l.patient_genetics_summary,genetics_key_variants:m.map(Z=>{const G=[Z.protein_change,Z.classification].filter(Boolean).join(", ");return{rsid:Z.variant_id,annotation:G?`(${G})`:null}}),patient_samples_score:l.patient_samples_score,patient_samples_score_max:l.patient_samples_score_maximum,patient_samples_score_label:l.patient_samples_rating,patient_samples_study_count_stated:l.reported_patient_study_count===null?null:String(l.reported_patient_study_count),patient_sample_studies:w.map(Z=>({n:Z.display_order,evidence:C1(Z),citation:D1(Z),link:Z.source_url})),diff_expr_direction:l.patient_differential_expression_direction,diff_expr_score:l.patient_differential_expression_score,diff_expr_score_max:l.patient_differential_expression_score_maximum,diff_expr_score_label:l.patient_differential_expression_rating,diff_expr_region:[l.patient_differential_expression_tissue,l.patient_differential_expression_contrast].filter(Boolean).join(" — ")||null,diff_expr_excitatory_neuron:H("Excitatory Neuron"),diff_expr_inhibitory_neuron:H("Inhibitory Neuron"),diff_expr_astrocyte:H("Astrocyte"),diff_expr_oligo:H("Oligo."),diff_expr_opc:H("OPCs"),diff_expr_endo_mural:H("Endo-/Mural"),diff_expr_immune:H("Immune"),expression_summary:l.endogenous_expression_summary,expression_score:l.endogenous_relevant_tissue_score,expression_score_max:l.endogenous_relevant_tissue_score_maximum,expression_score_label:l.endogenous_relevant_tissue_rating,expr_proteomics_whole_brain:R("Proteomics Whole Brain"),expr_snrnaseq_whole_brain:R("snRNAseq Whole Brain"),expr_snrnaseq_snc:R("snRNAseq SNc"),expr_snrnaseq_front_cing_par:R("snRNAseq Front., Cing., + Par."),expr_gtex_cortex:R("GTEx Cortex"),expr_gtex_snc:R("GTEx SNc"),expr_snrnaseq_ipl_acg:R("snRNAseq IPL + ACG"),expr_cell_neuron:R("Neuron"),expr_cell_da_neuron:R("DA Neuron"),expr_cell_bergmann_glia:R("Bergmann Glia"),expr_cell_oligos:R("Oligos"),expr_cell_astrocyte:R("Astrocyte"),expr_periphery_heart:R("Heart"),expr_periphery_lung:R("Lung"),expr_periphery_liver:R("Liver"),expr_periphery_kidney:R("Kidney"),expr_periphery_immune:R("Immune"),tp_summary:l.therapeutic_summary,tp_drug_tractability_score:l.therapeutic_drug_tractability_score,tp_drug_tractability_label:l.therapeutic_drug_tractability_rating,tp_structural_info_score:l.therapeutic_structural_information_score,tp_structural_info_label:l.therapeutic_structural_information_rating,tp_target_class:l.therapeutic_target_class,tp_tool_molecules:l.therapeutic_tool_molecules,tp_assays:l.therapeutic_assays,tp_rodent_transgenic_ko_ki:l.therapeutic_rodent_ko_ki_findings,tp_rodent_transgenic_cns_defects:l.therapeutic_rodent_cns_defects,tp_human_phenotypes_at_locus:l.therapeutic_human_phenotypes,tp_cns_clinical_assets:l.therapeutic_cns_clinical_assets,tp_non_cns_clinical_assets:l.therapeutic_non_cns_clinical_assets,tp_human_liabilities_clinical_trials:l.therapeutic_human_clinical_liabilities,modality_small_molecule:i.small_molecule_tractability,modality_antibody:i.antibody_tractability,modality_protac:i.protac_tractability,landscape_industry_activity:l.landscape_industry_activity,landscape_mjff_funding_raw:l.landscape_prior_mjff_funding,landscape_industry_record_count:n.therapeutic_programs.length,preclinical_intro:l.preclinical_literature_intro,preclinical_summary_of_references:l.preclinical_literature_synthesis,biomni_source_label:"Biomni Agent (MJFF + literature search)",biomni_intro:l.preclinical_evidence_summary,biomni_therapeutic_direction:l.biomni_therapeutic_direction,biomni_publication_landscape:l.biomni_publication_landscape??K,biomni_methods:l.biomni_methods,biomni_method_keywords:l.biomni_method_keywords??[],biomni_direction_supporting:l.biomni_direction_supporting??[],biomni_direction_caution:l.biomni_direction_caution??[],biomni_human_genetics_score:l.biomni_human_genetics_score,biomni_human_genetics_headline:l.biomni_human_genetics_headline,biomni_human_genetics_narrative:l.biomni_human_genetics_narrative,biomni_human_genetics_studies_stated:l.biomni_human_genetics_studies_stated,biomni_human_genetics_interpretation:l.biomni_human_genetics_interpretation,biomni_patient_samples_score:l.biomni_patient_samples_score,biomni_patient_samples_headline:l.biomni_patient_samples_headline,biomni_patient_samples_narrative:l.biomni_patient_samples_narrative,biomni_patient_samples_studies_stated:l.biomni_patient_samples_studies_stated,biomni_patient_samples_interpretation:l.biomni_patient_samples_interpretation,biomni_in_vivo_score:l.biomni_in_vivo_score,biomni_in_vivo_headline:l.biomni_in_vivo_headline,biomni_in_vivo_narrative:l.biomni_in_vivo_narrative,biomni_in_vivo_studies_stated:l.biomni_in_vivo_studies_stated,biomni_in_vivo_interpretation:l.biomni_in_vivo_interpretation,biomni_in_vitro_score:l.biomni_in_vitro_mechanistic_score,biomni_in_vitro_headline:l.biomni_in_vitro_mechanistic_headline,biomni_in_vitro_narrative:l.biomni_in_vitro_mechanistic_narrative,biomni_in_vitro_studies_stated:l.biomni_in_vitro_mechanistic_studies_stated,biomni_in_vitro_interpretation:l.biomni_in_vitro_mechanistic_interpretation,gp2_locus_no:o?.locus_number===null||o?.locus_number===void 0?null:String(o.locus_number),gp2_chromosome:o?.chromosome??null,gp2_lead_variant:o?.lead_variant??null,gp2_variant_id:o?.locus_coordinate??null,gp2_nearest_gene:o?.nearest_gene??null,gp2_locus_context:le,gp2_no_locus_statement:null,gp2_beta:u?.beta??null,gp2_effect_allele:u?.effect_allele??null,gp2_effect_allele_frequency:u?.effect_allele_frequency??null,gp2_standard_error:u?.standard_error??null,gp2_p_value:u?.p_value??null,gp2_power:u?.power??null,gp2_locus_view_pill:Q?.classification??null,gp2_locus_view_text:Q?.interpretation??null,gp2_summary_stats_pill:B?.classification??null,gp2_summary_stats_text:B?.interpretation??null,gp2_qtl_pill:F?.classification??null,gp2_qtl_text:F?.interpretation??null,gp2_af_admixed_american:M("Admixed American"),gp2_af_african:M("African/African American"),gp2_af_amish:M("Amish"),gp2_af_ashkenazi_jewish:M("Ashkenazi Jewish"),gp2_af_east_asian:M("East Asian"),gp2_af_finnish:M("European (Finnish)"),gp2_af_non_finnish_european:M("European (non-Finnish)"),gp2_af_middle_eastern:M("Middle Eastern"),gp2_af_remaining:M("Remaining"),gp2_af_south_asian:M("South Asian"),twas_cmc:D("CMC","TWAS"),twas_amp_ad:D("AMP-AD","TWAS"),pwas_banner:D("Banner","PWAS"),pwas_rosmap:D("ROSMAP","PWAS"),czi_region:l.cellxgene_region,czi_donors_pd:l.cellxgene_pd_donor_count,czi_donors_normal:l.cellxgene_normal_donor_count,czi_cells_pd:l.cellxgene_pd_cell_count,czi_cells_normal:l.cellxgene_normal_cell_count,czi_census_version:l.cellxgene_census_version,highlight_therapeutic_moa:l.highlight_therapeutic_moa??i.therapeutic_direction,highlight_evidence_preclinical_models:l.highlight_preclinical_models??N1(i.preclinical_model_score),highlight_evidence_pd_patients:l.highlight_pd_patients??l.patient_samples_rating,highlight_tractability:l.highlight_tractability??l.therapeutic_drug_tractability_rating,gaps:l.gaps,risks:l.risks}}function R1(n,i){const l=[i.key_outcomes,i.on_modulation?`On modulation ${i.on_modulation}`:null,i.on_target?`On target ${i.on_target}`:null].filter(Boolean).join(" ")||null,o=Yg(n.evidence_group)==="Patient Samples";return{experiment_id:i.id,display_order:i.display_order,experiment:i.experiment_label,assays_endpoints:i.assays_and_endpoints,model:o?null:i.model_or_sample,target_approach:i.target_approach,key_outcomes:o?null:l,sample:o?i.model_or_sample:null,key_findings:o?l:null}}function M1(n){return n.publication_evidence.filter(i=>i.source==="mjff_t2t"&&i.evidence_type==="preclinical_paper").sort((i,l)=>i.display_order-l.display_order).map(i=>({curation_id:i.id,display_order:i.display_order,evidence_group:Yg(i.evidence_group),summary:i.summary,title_as_printed:i.reported_title,authors_as_printed:i.reported_authors,year_as_printed:i.reported_year,group_literature_count:i.group_paper_count,group_experiment_count:i.group_experiment_count,literature:{literature_id:i.publication?.id??i.id,link:i.publication?.url??i.source_url,title:i.publication?.title??null,authors:i.publication?.authors??null,year:i.publication?.publication_year??null},experiments:i.experiments.map(l=>R1(i,l))}))}function O1(n){const i=new Set(["human_genetics","patient_samples","in_vivo","in_vitro_mechanistic"]);return n.publication_evidence.filter(l=>l.source==="biomni"&&l.evidence_tier&&i.has(l.evidence_tier)).sort((l,o)=>{const u=["human_genetics","patient_samples","in_vivo","in_vitro_mechanistic"];return u.indexOf(l.evidence_tier??"")-u.indexOf(o.evidence_tier??"")||l.display_order-o.display_order}).map(l=>({study_id:l.id,tier:l.evidence_tier,display_order:l.display_order,literature_citation:l.reported_title,key_findings:l.key_finding,citations:l.citation_count,link:l.source_url??l.publication?.url??null,peer_reviewed:l.peer_reviewed,mjff_curated:l.mjff_curated,variants_screened:l.variants_screened,population:l.population,n_cases_controls:l.sample_size,result:l.result_direction,model:l.model,disease_induction:l.disease_induction,target_perturbation:l.target_perturbation,sample:l.sample,assay:l.assay,literature:{title:l.publication?.title??null,authors:l.publication?.authors??null,year:l.publication?.publication_year??l.reported_year,link:l.publication?.url??l.source_url}}))}function L1(n){const i=ks(n,"cell_expression","czi_cellxgene"),l=ks(n,"differential_expression","czi_cellxgene"),o=[...new Set([...i,...l].map(p=>p.cell_type).filter(Boolean))],u=p=>p===null?null:Math.round(4+26*p/100),f=p=>({not_significant:"ns",not_detected:"nd"})[p??""]??p;return o.map(p=>{const h=i.find(y=>y.cell_type===p&&y.condition==="Normal"),m=i.find(y=>y.cell_type===p&&y.condition==="PD"),x=l.find(y=>y.cell_type===p);return{cell_type:p,pct_expressing_pd:m?.percent_expressing??null,pct_expressing_normal:h?.percent_expressing??null,dot_px_pd:m?.rendered_dot_size_px??u(m?.percent_expressing??null),dot_px_normal:h?.rendered_dot_size_px??u(h?.percent_expressing??null),dot_color_pd:m?.rendered_color_rgb??null,dot_color_normal:h?.rendered_color_rgb??null,log2fc:x?.log2_fold_change??null,call:f(x?.differential_call??null),significance_stars:x?.significance_stars??null,p_adj:x?.adjusted_p_value??null,significant:x?.significant??null}})}function B1(n){return n.therapeutic_programs.map(i=>({record_id:i.id,display_order:i.display_order,gene_name:n.target.display_name,generic_drug_name:i.generic_name,drug_names:i.drug_names,company:i.company,drug_disease:i.disease,drug_disease_group:i.disease_group,safety_issues:i.safety_issues,current_status:i.current_status,mechanism_of_action:i.mechanism_of_action,development_status:i.development_status,therapeutic_class:i.therapeutic_class}))}function Xg(n){return{target:A1(n),profile:z1(n),gp2_summary_statistics:sa(n,"study_association").map(i=>({stat_id:i.id,display_order:Number(i.source_record_key),study:i.study_name,rsid:i.variant_id,effect_allele_frequency:i.effect_allele_frequency,p_value:i.p_value,beta:i.beta,se:i.standard_error,p_random:i.random_effect_p_value,beta_random:i.random_effect_beta})),gp2_qtl_colocalizations:sa(n,"colocalization").map(i=>({qtl_id:i.id,display_order:Number(i.source_record_key),qtl:i.qtl,gene_symbol:i.qtl_gene,nsnps:i.variant_count,pp_h0:i.pp_h0,pp_h1:i.pp_h1,pp_h2:i.pp_h2,pp_h3:i.pp_h3,pp_h4:i.pp_h4,cs95_count:i.credible_set_count,forced_lead_variant:i.lead_variant,forced_lead_variant_r2:i.lead_variant_r2})),literature_curations:M1(n),biomni_literature_analyses:O1(n),czi_cell_types:L1(n),industry_activities:B1(n)}}const U1=[["Scores",["Score","Rank","Target Score for Deep ScoreCard","Target Score for Light ScoreCard"]],["Genetics",["Genetics Score (light & deep)","Genetics Variants (Causal, Risk or None)","GP2 Genetics","Human Genetics (Lit)"]],["Pre-clinical evidence",["Evidence of Target in Preclinical PD Models Score (light)","Therapeutic MOA Score (deep)","# of Studies in PD in vitro Models (deep)","# of Studies in PD in vivo Models (deep)","Evidence of Target Biology in Patient Samples (light)","# of Studies in PD Patient Samples (deep)","Human PD Patient Samples (Lit)","In Vivo Studies (Lit)","In Vitro / Mechanistic (Lit)"]],["Druggability",["Drug Tractability Score (light & deep)","Structural information Score (deep)"]],["Expression",["Expression in Relevant Tissue (light & deep)","PD Differential Expression Score (deep)","DA Neuron Expression (scRNAseq)","Significant Cell Types (scRNAseq)","Max |Log2FC| (scRNAseq)"]]],H1=[["Protein","Protein Name"],["Pathway","Pathway"],["Target class","Drug Target Class"],["Disease modifying","Disease Modifying Target"],["Symptomatic","Symptomology Target"]],q1=/^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/,G1=/^ENSG\d{11}$/,F1=/^[A-Za-z0-9][A-Za-z0-9.\-]*$/,$g=E.createContext(null);function Hr({source:n,heading:i=!1}){const l=i?" tdp-chip-heading":"";if(n==="both")return s.jsxs(s.Fragment,{children:[s.jsx("span",{className:`tdp-chip tdp-chip-t2t${l}`,children:"T2T"}),s.jsx("span",{className:`tdp-chip tdp-chip-biomni${l}`,children:"Biomni Agent"})]});const o=n==="property"?"t2t":n;return s.jsx("span",{className:`tdp-chip tdp-chip-${o}${l}`,children:o==="t2t"?"T2T":"Biomni Agent"})}function V1(n){return n==="Score"?"both":Ua.has(n)?"biomni":"t2t"}function Ci({sectionKey:n,title:i,source:l,children:o}){const u=E.useContext($g),f=u?.openSection===n;return s.jsxs("details",{className:"tdp-section",open:f,children:[s.jsxs("summary",{onClick:p=>{p.preventDefault(),u?.setOpenSection(f?null:n)},children:[i,l==="mixed"?s.jsxs(s.Fragment,{children:[s.jsx(Hr,{source:"t2t",heading:!0}),s.jsx(Hr,{source:"biomni",heading:!0})]}):l?s.jsx(Hr,{source:l,heading:!0}):null]}),s.jsx("div",{className:"tdp-section-content",children:o})]})}function Ts(n,i,l=!1){return n==="DA Neuron Expression (scRNAseq)"?`${i}%`:n==="Significant Cell Types (scRNAseq)"?`${i} of 8${l?" cell types":""}`:n==="Max |Log2FC| (scRNAseq)"?`${i} log₂FC`:i}function P1(n,i){const l=de(n.meta[i]).trim();return l&&l.toLowerCase()!=="data not collected"?l:null}function Mm(n){return String(Math.round(n*100)/100)}function Kg({row:n,column:i,raw:l,stats:o}){const u=o[i];return s.jsxs(s.Fragment,{children:[s.jsxs("div",{className:"tt-title",children:[n.displayName," — ",fa[i]]}),s.jsx("div",{style:{color:"#888",fontSize:11,marginBottom:4},children:i}),s.jsx("div",{style:{color:"#555",marginBottom:6},children:$u[i]}),s.jsxs("div",{className:"tt-row",children:[s.jsx("span",{className:"tt-label",children:"This target:"}),s.jsx("span",{className:"tt-value",children:l?Ts(i,l,!0):"no data"})]}),Number.isFinite(u.min)&&Number.isFinite(u.max)&&u.max!==u.min?s.jsxs("div",{className:"tt-row",children:[s.jsx("span",{className:"tt-label",children:"All targets:"}),s.jsxs("span",{className:"tt-value",children:[Mm(u.min)," to ",Ts(i,Mm(u.max),!0),i==="Rank"?" (1 = ranked highest)":""]})]}):null]})}function Om({label:n,spec:i,row:l,frameRows:o,stats:u,tooltip:f}){const p=zn(i.key)?null:i.key,h=i.valueFor(l),m=i.rawFor(l),x=p===null?null:zs(l.encoded[p],p,u),y=o.map(i.valueFor).filter(k=>k!==null&&Number.isFinite(k)),w=zn(i.key)?null:ku(i,y),S=h!==null&&Tu(i,h,w),_=w===null?null:`${i.betterIsLow?S?"at or ahead of":"behind":S?"at or above":"below"} the cohort guide (${i.format(w)})`;return s.jsxs("div",{className:"tdp-card",children:[s.jsxs("span",{className:"tdp-chip tdp-chip-axis",children:[n," axis"]})," ",s.jsx(Hr,{source:i.source}),m===null||h===null?s.jsxs(s.Fragment,{children:[s.jsx("h4",{children:i.label}),s.jsx("p",{className:"tdp-empty",children:"No value for this target, so it is not plotted on this axis."})]}):s.jsxs(s.Fragment,{children:[s.jsxs("div",{className:"tdp-card-head",children:[s.jsx("h4",{children:i.label}),s.jsxs("div",{className:"tdp-value","data-tdp-col":i.key,"data-tdp-gene":l.displayName,"data-tdp-raw":m,onMouseEnter:p===null?void 0:k=>f.show(s.jsx(Kg,{row:l,column:p,raw:m,stats:u}),k),onMouseMove:p===null?void 0:f.move,onMouseLeave:p===null?void 0:f.hide,children:[x!==null&&p!==null?s.jsx("span",{className:"tdp-swatch",style:{background:Rs(x,p)}}):null,p===null?m:Ts(p,m)]})]}),_?s.jsxs("p",{children:[s.jsx("span",{className:`tdp-chip ${S?"tdp-chip-above":"tdp-chip-below"}`,children:S?"Stronger half":"Weaker half"})," ",_," across ",o.length," filtered targets."]}):null,i.description?s.jsx("p",{className:"tdp-desc",children:i.description}):null]})]})}function Z1({title:n,columns:i,row:l,stats:o,tooltip:u}){const f=i.some(m=>Ua.has(m)||m==="Score"),p=i.some(m=>!Ua.has(m)),h=f&&p?"mixed":f?"biomni":"t2t";return s.jsx(Ci,{sectionKey:`metric-${n}`,title:n,source:h,children:s.jsx("table",{className:"tdp-table",children:s.jsx("tbody",{children:i.map(m=>{const x=P1(l,m),y=zs(l.encoded[m],m,o);return s.jsxs("tr",{"data-tdp-col":m,"data-tdp-gene":l.displayName,"data-tdp-raw":x??"",onMouseEnter:w=>u.show(s.jsx(Kg,{row:l,column:m,raw:x,stats:o}),w),onMouseMove:u.move,onMouseLeave:u.hide,children:[s.jsxs("td",{className:"tdp-metric",children:[fa[m],s.jsx(Hr,{source:V1(m)})]}),s.jsxs("td",{className:`tdp-reading${x?"":" tdp-empty"}`,children:[x&&y!==null?s.jsx("span",{className:"tdp-swatch",style:{background:Rs(y,m)}}):null,x?Ts(m,x):"no data"]})]},m)})})})})}function Q1(n){const i=n.profile.moa_hypothesis??"",l=n.target.label==="TMEM175"?i.indexOf(" Clinical genetic data"):-1;return l>0?[i.slice(0,l),i.slice(l+1)]:[i]}function Y1({view:n}){const{profile:i}=n;return s.jsxs(s.Fragment,{children:[i.exec_therapeutic_status||i.exec_preclinical_models||i.exec_pd_patients?s.jsx(Ci,{sectionKey:"executive-summary",title:"Executive Summary",source:"t2t",children:s.jsxs("div",{className:"tdp-prose",children:[i.exec_therapeutic_status?s.jsxs("p",{children:[s.jsx("strong",{children:"Therapeutic status & potential:"})," ",i.exec_therapeutic_status]}):null,i.exec_preclinical_models?s.jsxs("p",{children:[s.jsx("strong",{children:"Preclinical models:"})," ",i.exec_preclinical_models]}):null,i.exec_pd_patients?s.jsxs("p",{children:[s.jsx("strong",{children:"PD patients:"})," ",i.exec_pd_patients]}):null]})}):null,i.moa_hypothesis?s.jsxs(Ci,{sectionKey:"therapeutic-moa",title:"Therapeutic MOA Hypothesis",source:"t2t",children:[n.target.therapeutic_direction?s.jsxs("div",{className:"tdp-direction",children:[s.jsx("span",{className:"tdp-direction-label",children:"Therapeutic direction"}),s.jsx("span",{className:"tdp-direction-value",children:n.target.therapeutic_direction})]}):null,s.jsx("div",{className:"tdp-prose",children:s.jsx("div",{children:Q1(n).map(l=>s.jsx("p",{children:l},l))})})]}):null]})}function X1({view:n}){const{gaps:i,risks:l}=n.profile;return!i.length&&!l.length?null:s.jsx(Ci,{sectionKey:"gaps-risks",title:"Gaps & Risks",source:"t2t",children:s.jsx("div",{className:"tdp-prose",children:s.jsxs("div",{className:"tdp-stack",children:[i.length?s.jsxs("div",{children:[s.jsx("h3",{children:"Key Gaps"}),s.jsx("ul",{className:"gap-list",children:i.map(o=>s.jsx("li",{children:o},o))})]}):null,l.length?s.jsxs("div",{children:[s.jsx("h3",{children:"Key Risks"}),s.jsx("ul",{className:"gap-list risks",children:l.map(o=>s.jsx("li",{children:o},o))})]}):null]})})})}function au(n){return String(n??"").split(/[;,]/)[0].trim()}function $1({row:n}){const i=[],l=au(n.meta["UniProt IDs"]),o=au(n.meta["Ensembl ID"]),u=au(n.displayName);return q1.test(l)&&i.push(["UniProt",`https://www.uniprot.org/uniprotkb/${l}/entry`]),G1.test(o)&&i.push(["Open Targets",`https://platform.opentargets.org/target/${o}`]),F1.test(u)&&i.push(["GeneCards",`https://www.genecards.org/cgi-bin/carddisp.pl?gene=${encodeURIComponent(u)}`]),i.length?s.jsx("p",{className:"tdp-note",children:i.map(([f,p],h)=>s.jsxs("span",{children:[h?" · ":"",s.jsxs("a",{href:p,target:"_blank",rel:"noopener",children:[f," ↗"]})]},f))}):null}function K1({row:n,xSpec:i,ySpec:l,frameRows:o,stats:u,tooltip:f,onClose:p}){const[h,m]=E.useState(null),x=n?.profileSlug??"",y=og({queryKey:["profile",x],queryFn:()=>Pg(x),enabled:!!x}),w=!!x&&y.isPending,S=E.useMemo(()=>y.data?Xg(y.data):null,[y.data]);E.useEffect(()=>{if(!n)return;const k=D=>{D.key==="Escape"&&(f.hide(),p())};return window.addEventListener("keydown",k),()=>window.removeEventListener("keydown",k)},[p,n,f]),E.useEffect(()=>{m(n?"scoring":null)},[n]);const _=E.useMemo(()=>{const k=[];if(!n)return k;const D=[...H1];(!n.profileSlug||!w&&!S?.profile.moa_hypothesis)&&D.push(["Therapeutic direction","Therapeutic Direction"]);for(const[M,H]of D){const R=de(n.meta[H]).trim();R&&R!=="N/A"&&R.toLowerCase()!=="data not collected"&&k.push([M,R])}return k},[w,S,n]);return s.jsxs(s.Fragment,{children:[s.jsx("div",{className:`tdp-overlay${n?" open":""}`,onClick:()=>{f.hide(),p()}}),s.jsxs("aside",{className:`tdp-panel${n?" open":""}`,role:"dialog","aria-modal":"true","aria-hidden":!n,"aria-label":n?`Target details for ${n.displayName}`:"Target details",children:[s.jsxs("div",{className:"tdp-header",children:[s.jsxs("div",{children:[s.jsx("div",{className:"tdp-kicker",children:"Target details"}),s.jsx("h3",{children:n?.displayName??"Details"})]}),s.jsx("button",{type:"button",className:"tdp-close","aria-label":"Close details panel",onClick:()=>{f.hide(),p()},children:"×"})]}),s.jsx("div",{className:"tdp-body",onScroll:f.hide,children:n?s.jsx($g.Provider,{value:{openSection:h,setOpenSection:m},children:s.jsxs("div",{children:[n.profileSlug?s.jsx("p",{className:"tdp-lede",children:s.jsxs(An,{to:`/targets/${n.profileSlug}.html`,children:["Open ",n.displayName," profile →"]})}):s.jsx("p",{className:"tdp-lede tdp-empty",children:"No full profile page — profiles exist for the 59 shortlisted targets only."}),s.jsxs(Ci,{sectionKey:"scoring",title:"Selected 2×2 scoring",children:[s.jsx(Om,{label:"Y",spec:l,row:n,frameRows:o,stats:u,tooltip:f}),s.jsx(Om,{label:"X",spec:i,row:n,frameRows:o,stats:u,tooltip:f})]}),S?s.jsx(Y1,{view:S}):null,U1.map(([k,D])=>s.jsx(Z1,{title:k,columns:D,row:n,stats:u,tooltip:f},k)),_.length?s.jsx(Ci,{sectionKey:"target-properties",title:"Target properties",source:"t2t",children:s.jsx("table",{className:"tdp-table",children:s.jsx("tbody",{children:_.map(([k,D])=>s.jsxs("tr",{children:[s.jsx("td",{className:"tdp-metric",children:k}),s.jsx("td",{className:"tdp-reading tdp-property-value",children:D})]},k))})})}):null,S?s.jsx(X1,{view:S}):null,s.jsx($1,{row:n})]},n.sourceIndex)}):null})]})]})}const Jg=893,Mu=547,ie={top:16,right:30,bottom:66,left:100},Nt=Jg-ie.left-ie.right,ct=Mu-ie.top-ie.bottom,J1=3.6;function W1(n){if(zn(n))return"Target properties";const i=Ju(n);return i.key==="scores"?i.label:`${i.label} — ${Ua.has(n)?"Biomni Agent":"T2T"}`}function I1(n,i){return[...i.values()].some(l=>l.some(o=>o===n))}function Lm({label:n,ariaLabel:i,value:l,groups:o,onChange:u}){return s.jsxs("label",{className:"scatter-axis-picker",children:[n,s.jsx("select",{"aria-label":i,value:l,onChange:f=>{const p=f.currentTarget.value;I1(p,o)&&u(p)},children:[...o.entries()].map(([f,p])=>s.jsx("optgroup",{label:f,children:p.map(h=>s.jsx("option",{value:h,children:Nu(h,[]).label},h))},f))})]})}function Bm(n,i){n.key!=="Enter"&&n.key!==" "||(n.preventDefault(),i())}function ds({spec:n}){return s.jsxs(s.Fragment,{children:[s.jsx("div",{className:"tt-title",children:n.label}),s.jsx("div",{style:{color:"#888",fontSize:11,marginBottom:4},children:n.key}),s.jsx("div",{style:{color:"#555"},children:n.description})]})}function e2({rows:n,frameRows:i,activeColumns:l,stats:o}){const u=E.useMemo(()=>N_(l),[l]),{axes:{x:f,y:p}}=on.useValue(),h=B=>on.set(F=>({...F,axes:{...F.axes,x:B}})),m=B=>on.set(F=>({...F,axes:{...F.axes,y:B}})),[x,y]=E.useState(null),w=Zg();E.useEffect(()=>{u.includes(f)||h(u.includes(Su)?Su:u[1]??u[0]),u.includes(p)||m(u.includes(wu)?wu:u[0])},[u,f,p]);const S=E.useMemo(()=>{const B=new Map;for(const F of u){const le=W1(F);B.set(le,[...B.get(le)??[],F])}return B},[u]),_=E.useMemo(()=>{const B=Nu(f,i),F=Nu(p,i),le=i.flatMap(W=>{const J=B.valueFor(W),Y=F.valueFor(W);return J===null||Y===null||!Number.isFinite(J)||!Number.isFinite(Y)?[]:[{row:W,x:J,y:Y}]}),K=n.flatMap(W=>{const J=B.valueFor(W),Y=F.valueFor(W);return J===null||Y===null||!Number.isFinite(J)||!Number.isFinite(Y)?[]:[{row:W,x:J,y:Y}]}),Z=le.map(W=>W.x),G=le.map(W=>W.y),re=!zn(f)&&!zn(p),Le=re?ku(B,Z):null,kt=re?ku(F,G):null,yt=km(B,Z,ie.left,ie.left+Nt,!1),Tt=km(F,G,ie.top,ie.top+ct,!0),Ke=Z.length?Math.min(...Z):0,X=G.length?Math.min(...G):0,ue=Z.length&&Math.max(...Z)-Ke||1,se=G.length&&Math.max(...G)-X||1,ke=K.map(({row:W,x:J,y:Y})=>{const be=re&&Tu(B,J,Le)&&Tu(F,Y,kt),he=B.betterIsLow?1-(J-Ke)/ue:(J-Ke)/ue,tt=F.betterIsLow?1-(Y-X)/se:(Y-X)/se;return{row:W,x:J,y:Y,px:yt(J),py:Tt(Y),radius:J1,highBoth:be,direction:z_(W),labelPriority:(be?20:0)+he+tt}});M_(ke,{left:ie.left,right:ie.left+Nt,top:ie.top,bottom:ie.top+ct});const j=[{x:ie.left+6,y:ie.top+3,width:54,height:14},{x:ie.left+Nt-72,y:ie.top+3,width:66,height:14},{x:ie.left+6,y:ie.top+ct-17,width:58,height:14},{x:ie.left+Nt-64,y:ie.top+ct-17,width:58,height:14}],V=B_(ke,{left:ie.left+3,right:ie.left+Nt-3,top:ie.top+3,bottom:ie.top+ct-3},j);return{xSpec:B,ySpec:F,xValues:Z,yValues:G,xCut:Le,yCut:kt,ranked:re,scaleX:yt,scaleY:Tt,points:ke,labels:V,frameCount:i.length,dropped:n.length-ke.length}},[i,n,f,p]),k=Tm(_.xSpec,_.xValues),D=Tm(_.ySpec,_.yValues),M=n.length!==i.length,H=[`${_.points.length} of ${_.frameCount} targets in the current cohort plotted${_.dropped?` — ${_.dropped} lack a value on one or both axes.`:"."}`,M?" The search is hiding the rest; the axes stay fixed to the whole cohort.":"",_.ranked?" Dashed guides mark the cohort median on each axis.":" Categorical axes are grouped, not ranked, so there are no median guides."].join(""),R=w.handlers.show,Q=w.handlers.move;return s.jsxs(s.Fragment,{children:[s.jsxs("main",{className:"scatter-container active",children:[s.jsxs("div",{className:"scatter-head",children:[s.jsxs("div",{className:"scatter-axis-pickers","aria-label":"2x2 plot axes",children:[s.jsx(Lm,{label:"Y axis",ariaLabel:"Choose the vertical axis",value:p,groups:S,onChange:m}),s.jsx(Lm,{label:"X axis",ariaLabel:"Choose the horizontal axis",value:f,groups:S,onChange:h}),s.jsx("button",{type:"button",className:"scatter-swap",title:"Swap the two axes",onClick:()=>{h(p),m(f)},children:"Swap axes"})]}),s.jsx("div",{className:"scatter-title",children:s.jsxs("span",{className:"scatter-title-text",title:`${_.ySpec.description} ${_.xSpec.description}`,children:[s.jsx("span",{className:"scatter-axis-name","data-col":_.ySpec.key,onMouseEnter:B=>R(s.jsx(ds,{spec:_.ySpec}),B),onMouseMove:Q,onMouseLeave:w.handlers.hide,children:_.ySpec.label})," ",s.jsx("span",{className:"scatter-vs",children:"vs"})," ",s.jsx("span",{className:"scatter-axis-name","data-col":_.xSpec.key,onMouseEnter:B=>R(s.jsx(ds,{spec:_.xSpec}),B),onMouseMove:Q,onMouseLeave:w.handlers.hide,children:_.xSpec.label})]})}),s.jsxs("div",{className:"scatter-color-key",role:"list","aria-label":"Point colour key",children:[s.jsx("span",{className:"scatter-color-key-label",children:"Point colour — therapeutic direction:"}),__.map(B=>s.jsxs("span",{className:"scatter-color-key-item",role:"listitem",children:[s.jsx("span",{className:"scatter-color-key-dot",style:{background:ju[B]}}),B==="N/A"?"Limited Coverage":B]},B))]})]}),s.jsx("div",{className:"scatter-plot",children:_.points.length?s.jsxs("svg",{viewBox:`0 0 ${Jg} ${Mu}`,role:"img","aria-label":`${_.ySpec.label} versus ${_.xSpec.label}`,children:[_.xSpec.kind==="ordinal"?_.xSpec.categories.map((B,F)=>{const le=_.scaleX(F-.5),K=_.scaleX(F+.5);return s.jsx("rect",{className:`sc-band${F%2?" alt":""}`,x:Math.min(le,K),y:ie.top,width:Math.abs(K-le),height:ct},`xb-${F}`)}):null,_.ySpec.kind==="ordinal"?_.ySpec.categories.map((B,F)=>{const le=_.scaleY(F-.5),K=_.scaleY(F+.5);return s.jsx("rect",{className:`sc-band${F%2?" alt":""}`,x:ie.left,y:Math.min(le,K),width:Nt,height:Math.abs(K-le)},`yb-${F}`)}):null,D.map(B=>{const F=_.scaleY(B.value);return s.jsxs("g",{children:[s.jsx("line",{className:"sc-grid",x1:ie.left,y1:F,x2:ie.left+Nt,y2:F}),s.jsx("text",{className:"sc-tick",x:ie.left-9,y:F+3,textAnchor:"end",children:Am(B.label,ie.left-14)})]},`yt-${B.value}`)}),k.map(B=>{const F=_.scaleX(B.value),le=_.xSpec.kind==="ordinal"&&k.length>6,K=le?74:Math.max(52,Nt/Math.max(1,k.length)-6);return s.jsxs("g",{children:[s.jsx("line",{className:"sc-grid",x1:F,y1:ie.top,x2:F,y2:ie.top+ct}),s.jsx("text",{className:"sc-tick",x:F,y:ie.top+ct+17,textAnchor:le?"end":"middle",transform:le?`rotate(-28 ${F} ${ie.top+ct+17})`:void 0,children:Am(B.label,K)})]},`xt-${B.value}`)}),s.jsx("line",{className:"sc-axis",x1:ie.left,y1:ie.top+ct,x2:ie.left+Nt,y2:ie.top+ct}),s.jsx("line",{className:"sc-axis",x1:ie.left,y1:ie.top,x2:ie.left,y2:ie.top+ct}),_.xCut!==null?s.jsx("line",{className:"sc-median",x1:_.scaleX(_.xCut),y1:ie.top,x2:_.scaleX(_.xCut),y2:ie.top+ct}):null,_.yCut!==null?s.jsx("line",{className:"sc-median",x1:ie.left,y1:_.scaleY(_.yCut),x2:ie.left+Nt,y2:_.scaleY(_.yCut)}):null,s.jsxs("text",{className:"sc-axis-label","data-col":_.xSpec.key,x:ie.left+Nt/2,y:Mu-10,textAnchor:"middle",onMouseEnter:B=>R(s.jsx(ds,{spec:_.xSpec}),B),onMouseMove:Q,onMouseLeave:w.handlers.hide,children:[_.xSpec.label," →"]}),s.jsxs("text",{className:"sc-axis-label","data-col":_.ySpec.key,transform:`translate(15,${ie.top+ct/2}) rotate(-90)`,textAnchor:"middle",onMouseEnter:B=>R(s.jsx(ds,{spec:_.ySpec}),B),onMouseMove:Q,onMouseLeave:w.handlers.hide,children:[_.ySpec.label," →"]}),_.ranked?s.jsxs(s.Fragment,{children:[s.jsx("text",{className:"sc-quad",x:ie.left+8,y:ie.top+13,children:"HIGH Y"}),s.jsx("text",{className:"sc-quad",x:ie.left+Nt-8,y:ie.top+13,textAnchor:"end",children:"HIGH BOTH"}),s.jsx("text",{className:"sc-quad",x:ie.left+8,y:ie.top+ct-7,children:"LOW BOTH"}),s.jsx("text",{className:"sc-quad",x:ie.left+Nt-8,y:ie.top+ct-7,textAnchor:"end",children:"HIGH X"})]}):null,_.points.map(B=>{const F=`Open details for ${B.row.displayName}: ${_.ySpec.label} ${_.ySpec.format(B.y)}, ${_.xSpec.label} ${_.xSpec.format(B.x)}, therapeutic direction ${B.direction}`,le=()=>{w.close(),y(B.row)};return s.jsx("g",{className:"sc-gate-pt",role:"button",tabIndex:0,"aria-label":F,"data-gene":B.row.geneId,"data-idx":B.row.sourceIndex,onClick:le,onKeyDown:K=>Bm(K,le),onMouseEnter:K=>R(s.jsx(Ru,{row:B.row}),K),onMouseMove:Q,onMouseLeave:w.handlers.hide,children:s.jsx("circle",{r:B.radius,cx:B.px,cy:B.py,fill:ju[B.direction],fillOpacity:B.direction==="N/A"?.76:.94,stroke:B.highBoth?"#2f3029":"#4a4a42",strokeWidth:B.highBoth?1.8:1})},`p-${B.row.sourceIndex}`)}),_.labels.map(B=>{const F=Math.hypot(B.x-B.point.px,B.y-B.point.py),le=()=>{w.close(),y(B.point.row)},K=B.anchor==="start"?B.x-2:B.anchor==="end"?B.x+2:B.x;return s.jsxs("g",{className:"sc-gate-label",role:"button",tabIndex:0,"aria-label":`Open details for ${B.point.row.displayName}`,"data-gene":B.point.row.geneId,"data-idx":B.point.row.sourceIndex,onClick:le,onKeyDown:Z=>Bm(Z,le),onMouseEnter:Z=>R(s.jsx(Ru,{row:B.point.row}),Z),onMouseMove:Q,onMouseLeave:w.handlers.hide,children:[F>B.point.radius+11?s.jsx("line",{className:"sc-leader",x1:B.point.px,y1:B.point.py,x2:K,y2:B.y-3}):null,s.jsx("text",{className:`sc-label${B.point.highBoth?" sc-label-top":""}`,x:B.x,y:B.y,textAnchor:B.anchor,children:B.point.row.targetLabel})]},`l-${B.point.row.sourceIndex}`)})]}):s.jsx("div",{className:"scatter-empty",children:n.length?`No target has values for both ${_.ySpec.label} and ${_.xSpec.label}.`:"No target matches the current filters."})}),s.jsx("div",{className:"scatter-note",children:H})]}),w.overlay,s.jsx(K1,{row:x,xSpec:_.xSpec,ySpec:_.ySpec,frameRows:i,stats:o,tooltip:{show:R,move:Q,hide:w.handlers.hide},onClose:()=>y(null)})]})}const t2={column:"Rank",direction:"asc"};function n2({payload:n,mode:i}){const l=E.useMemo(()=>y_(n),[n]),{settings:o,filters:u,sort:f}=on.useValue(),p=K=>on.set(Z=>({...Z,settings:typeof K=="function"?K(Z.settings):K})),h=K=>on.set(Z=>({...Z,sort:typeof K=="function"?K(Z.sort):K})),m=K=>G_({filters:K}),[x,y]=E.useState(!1),w=E.useMemo(()=>b_(l,o),[l,o]),S=E.useMemo(()=>u_(o),[o]),_=E.useMemo(()=>tu(w.rows,u,f),[w.rows,u,f]),k=E.useMemo(()=>tu(w.rows,{...u,search:""},{column:null,direction:null}),[w.rows,u]),D=E.useMemo(()=>tu(w.rows,u,{column:null,direction:null}),[w.rows,u]),M=()=>{h(K=>K.column==="Score"?K:{column:"Score",direction:"desc"})},H=(K,Z)=>{p(G=>({...G,[K]:Z})),M()},R=()=>{p(K=>Object.fromEntries(Object.entries(K).map(([Z,G])=>[Z,{...G,enabled:!0}]))),M()},Q=()=>{p(K=>Object.fromEntries(Object.entries(K).map(([Z,G])=>[Z,{...G,enabled:Z==="Score"}]))),M()},B=()=>{p(Ku()),h(t2)},F=E.useCallback(()=>y(!1),[]),le=K=>h(Z=>v_(Z,K));return s.jsxs(s.Fragment,{children:[s.jsx(v1,{mode:i,filters:u,options:l.options,columnPanelOpen:x,onFiltersChange:m,onOpenColumnPanel:()=>y(!0)}),i==="scatter"?s.jsx(e2,{rows:D,frameRows:k,activeColumns:S,stats:w.stats}):s.jsx(j1,{rows:_,activeColumns:S,stats:w.stats,sort:f,onSort:le}),s.jsx(b1,{open:x,settings:o,onClose:F,onReset:B,onEqualWeights:()=>{p(K=>Object.fromEntries(Object.entries(K).map(([Z,G])=>[Z,{...G,weight:G.weight===null?null:1}]))),M()},onSelectAll:R,onDeselectAll:Q,onSettingChange:H})]})}function nd({message:n}){return s.jsxs("div",{className:"page-state",children:[s.jsx("h1",{children:n}),s.jsx(An,{to:"/dashboard.html",children:"Back to the dashboard"})]})}const a2=P_,Um={"dashboard.html":"dashboard","2x2.html":"scatter"};function i2(n){return n in Um?Um[n]:null}function r2({mode:n}){const{data:i}=cg({queryKey:["dashboard"],queryFn:y1});return E.useEffect(()=>{document.title=a2},[]),s.jsxs("div",{"data-view":n,children:[s.jsx("style",{children:Og}),s.jsx(n2,{payload:i,mode:n})]})}function l2(){const{dashboardView:n=""}=Vu(),i=i2(n);return i?s.jsx(r2,{mode:i}):s.jsx(nd,{message:"Page not found."})}function Mi({id:n,title:i,children:l,source:o=s.jsx(td,{})}){return s.jsxs("div",{className:"section",id:n,children:[s.jsxs("div",{className:"section-header",children:[s.jsx("h2",{children:i}),o]}),s.jsx("div",{className:"section-body",children:l})]})}function As(n){return n===null?"N/A":(Number.isInteger(n),String(n))}function s2(n){return n===null?"":n>=1.5?"high":n>=.5?"moderate":"low"}function wi({label:n,value:i,max:l,note:o,title:u}){const f=s2(i),p=f?f[0].toUpperCase()+f.slice(1):"";return s.jsxs("div",{className:`score-card score-card-${f}`,title:u,children:[s.jsx("div",{className:"sc-label",children:n}),s.jsxs("div",{className:"sc-reading",children:[s.jsx("span",{className:`sc-value ${f}`,children:As(i)}),s.jsxs("span",{className:"sc-max",children:["/",As(l)]}),s.jsx("span",{className:"sc-short-label",children:p})]}),o?s.jsx("div",{className:"sc-note",children:o}):null]})}function ms({rows:n}){return s.jsx("div",{className:"section-sources subsection-sources",children:n.map(([i,l])=>s.jsxs("div",{className:"section-sources-line",children:[s.jsx("span",{className:"section-sources-label",children:i?`${i}: `:"Sources: "}),l]},i||String(l)))})}function o2({profile:n}){return!n.exec_therapeutic_status&&!n.exec_preclinical_models&&!n.exec_pd_patients?null:s.jsxs(Mi,{id:"summary",title:"Executive Summary",children:[n.exec_therapeutic_status?s.jsxs("p",{children:[s.jsx("strong",{children:"Therapeutic status & potential:"})," ",n.exec_therapeutic_status]}):null,n.exec_preclinical_models?s.jsxs("p",{children:[s.jsx("strong",{children:"Preclinical models:"})," ",n.exec_preclinical_models]}):null,n.exec_pd_patients?s.jsxs("p",{children:[s.jsx("strong",{children:"PD patients:"})," ",n.exec_pd_patients]}):null]})}function c2({profile:n}){return s.jsx(Mi,{id:"moa",title:"Endogenous MOA",children:n.moa_text?s.jsx("p",{children:n.moa_text}):s.jsx("p",{style:{color:"#999"},children:"No endogenous MOA data reported."})})}const u2=[["Excitatory Neuron","diff_expr_excitatory_neuron"],["Inhibitory Neuron","diff_expr_inhibitory_neuron"],["Astrocyte","diff_expr_astrocyte"],["Oligo.","diff_expr_oligo"],["OPCs","diff_expr_opc"],["Endo-/Mural","diff_expr_endo_mural"],["Immune","diff_expr_immune"]];function d2(n,i){const l=n[i];return typeof l=="number"?l:null}function f2({value:n}){if(n===null)return s.jsx(s.Fragment,{children:s.jsx("span",{className:"diff-expr-val nd",children:"ND"})});const i=n>.005?"up":n<-.005?"down":"neutral",l=n>.005?`+${n.toFixed(2)}`:n<-.005?`−${Math.abs(n).toFixed(2)}`:"0.00",o=i==="up"?"Upregulated in PD":i==="down"?"Downregulated in PD":"Neutral";return s.jsxs(s.Fragment,{children:[s.jsx("span",{className:`diff-expr-val ${i}`,children:l}),s.jsx("span",{hidden:!0,children:o})]})}function p2({study:n}){const i=n.evidence??"—";if(!n.link||!n.citation)return s.jsx(s.Fragment,{children:i});const l=`(${n.citation})`,o=i.lastIndexOf(l);return o<0?s.jsxs(s.Fragment,{children:[i," (",s.jsx("a",{href:n.link,target:"_blank",rel:"noopener",children:n.citation}),")"]}):s.jsxs(s.Fragment,{children:[i.slice(0,o),s.jsx("a",{href:n.link,target:"_blank",rel:"noopener",children:l}),i.slice(o+l.length)]})}function h2({profile:n}){const i=n.genetics_key_variants??[],l=n.patient_sample_studies??[],o=n.diff_expr_direction??"N/A";return s.jsxs("div",{className:"section",id:"patient",children:[s.jsxs("div",{className:"section-header",children:[s.jsx("h2",{children:"Evidence in PD Patients"}),s.jsx(td,{})]}),s.jsxs("div",{className:"section-body patient-evidence",children:[s.jsxs("div",{className:"patient-overview-grid",children:[s.jsxs("div",{className:"patient-overview-card",children:[s.jsx("div",{className:"patient-overview-label",children:"Genetic Status"}),s.jsx("div",{className:"patient-overview-value",children:n.genetics_causal_risk_status??"N/A"})]}),s.jsxs("div",{className:"patient-overview-card",children:[s.jsx("div",{className:"patient-overview-label",children:"Key Variants"}),s.jsx("div",{className:"patient-overview-value",children:i.length||"None"})]}),s.jsxs("div",{className:"patient-overview-card",children:[s.jsx("div",{className:"patient-overview-label",children:"Patient Samples"}),s.jsxs("div",{className:"patient-overview-value",children:[l.length," ",l.length===1?"study":"studies"]})]}),s.jsxs("div",{className:"patient-overview-card",children:[s.jsx("div",{className:"patient-overview-label",children:"Diff. Expression"}),s.jsx("div",{className:"patient-overview-value",children:o}),s.jsxs("div",{className:"patient-overview-subvalue",children:["Score: ",As(n.diff_expr_score)]})]})]}),s.jsxs("div",{className:"patient-block",children:[s.jsx("h3",{children:"PD Genetics"}),s.jsx("div",{className:"score-grid section-score-grid patient-score-grid",children:s.jsx(wi,{label:"Genetics",value:n.genetics_score,max:n.genetics_score_max,title:"Strength of genetic evidence linking target to PD."})}),s.jsx("div",{className:"patient-table-wrap",children:s.jsx("table",{className:"patient-table",children:s.jsxs("tbody",{children:[s.jsxs("tr",{children:[s.jsx("td",{className:"patient-property",children:"Causal/Risk Status"}),s.jsx("td",{children:n.genetics_causal_risk_status??"N/A"})]}),s.jsxs("tr",{children:[s.jsx("td",{className:"patient-property",children:"Key Variants"}),s.jsx("td",{className:"patient-key-variants",children:i.length?i.map((u,f)=>s.jsxs("span",{children:[f?s.jsx("br",{}):null,u.rsid,u.annotation?s.jsxs(s.Fragment,{children:[" ",u.annotation]}):null]},`${u.rsid}-${f}`)):"None identified"})]}),n.genetics_twas_pwas_interpretation?s.jsxs("tr",{children:[s.jsx("td",{className:"patient-property",children:"TWAS/PWAS Interpretation"}),s.jsx("td",{children:n.genetics_twas_pwas_interpretation})]}):null,s.jsxs("tr",{children:[s.jsx("td",{className:"patient-property",children:"CMC TWAS"}),s.jsx("td",{children:String(n.twas_cmc??"N/A")})]}),s.jsxs("tr",{children:[s.jsx("td",{className:"patient-property",children:"AMP-AD TWAS"}),s.jsx("td",{children:String(n.twas_amp_ad??"N/A")})]}),s.jsxs("tr",{children:[s.jsx("td",{className:"patient-property",children:"Banner PWAS"}),s.jsx("td",{children:String(n.pwas_banner??"N/A")})]}),s.jsxs("tr",{children:[s.jsx("td",{className:"patient-property",children:"ROSMAP PWAS"}),s.jsx("td",{children:String(n.pwas_rosmap??"N/A")})]})]})})}),s.jsxs("div",{className:"patient-note",children:[s.jsx("div",{className:"patient-note-label",children:"Genetics Summary"}),s.jsx("p",{children:n.genetics_summary??"Not available."})]}),s.jsx(ms,{rows:[["PD Variants",s.jsx("a",{href:"https://pdgenetics.shinyapps.io/GWASBrowser/",target:"_blank",rel:"noopener",children:"Nalls et al., 2019 PD GWAS Browser"})],["TWAS & PWAS","CMC TWAS; AMP-AD TWAS; ROSMAP PWAS; Banner PWAS"]]})]}),s.jsxs("div",{className:"patient-block",children:[s.jsx("h3",{children:"PD Patient Samples"}),s.jsx("div",{className:"score-grid section-score-grid patient-score-grid",children:s.jsx(wi,{label:"Patient Samples",value:n.patient_samples_score,max:n.patient_samples_score_max,title:"Evidence from PD patient sample studies."})}),s.jsx("div",{className:"patient-table-wrap",children:s.jsxs("table",{className:"patient-table",children:[s.jsx("thead",{children:s.jsxs("tr",{children:[s.jsx("th",{style:{width:64},children:"#"}),s.jsx("th",{children:"Patient Evidence"})]})}),s.jsx("tbody",{children:l.map((u,f)=>s.jsxs("tr",{children:[s.jsx("td",{className:"patient-row-index",children:u.n??f+1}),s.jsx("td",{children:s.jsx(p2,{study:u})})]},u.n??f))})]})}),s.jsx(ms,{rows:[["","PubMed; ScienceDirect; BioRxiv"]]})]}),s.jsxs("div",{className:"patient-block",children:[s.jsx("h3",{children:"PD Differential Expression"}),s.jsxs("div",{className:"patient-meta-row",children:[s.jsxs("span",{className:"patient-meta-chip",children:["Direction: ",o]}),s.jsxs("span",{className:"patient-meta-chip",children:["Score: ",As(n.diff_expr_score)]})]}),s.jsx("div",{className:"score-grid section-score-grid patient-score-grid",children:s.jsx(wi,{label:"PD Diff. Expression",value:n.diff_expr_score,max:n.diff_expr_score_max,note:n.diff_expr_direction,title:"Differential expression score in PD vs. control."})}),n.diff_expr_region?s.jsxs(s.Fragment,{children:[s.jsxs("div",{className:"patient-table-note",children:["Anterior Cingulate Gyrus — PD vs Healthy Control  |  Log",s.jsx("sub",{children:"2"})," fold change"]}),s.jsx("div",{className:"patient-table-wrap",children:s.jsxs("table",{className:"patient-table diff-expr-table",children:[s.jsx("thead",{children:s.jsxs("tr",{children:[s.jsx("th",{children:"Cell Type"}),s.jsxs("th",{style:{width:170},children:["Log",s.jsx("sub",{children:"2"})," Fold Change"]}),s.jsx("th",{style:{width:210},children:"Interpretation"})]})}),s.jsx("tbody",{children:u2.map(([u,f])=>{const p=d2(n,f),h=p===null?"nd":p>.005?"up":p<-.005?"down":"neutral",m=p===null?"Not detected":h==="up"?"Upregulated in PD":h==="down"?"Downregulated in PD":"Neutral";return s.jsxs("tr",{children:[s.jsx("td",{children:u}),s.jsx("td",{children:s.jsx(f2,{value:p})}),s.jsx("td",{children:s.jsx("span",{className:`diff-expr-status ${h}`,children:m})})]},f)})})]})})]}):s.jsx("p",{className:"patient-muted",children:"No differential expression data reported."}),s.jsx(ms,{rows:[["",s.jsx("a",{href:"https://cloud.parkinsonsroadmap.org/collections/prod-cohort-pmdbs-bulk-rnaseq/overview",target:"_blank",rel:"noopener",children:"Human Postmortem-Derived Brain"})]]})]})]})]})}const m2=[["Brain",[["Proteomics Whole Brain","expr_proteomics_whole_brain"],["snRNAseq Whole Brain","expr_snrnaseq_whole_brain"],["snRNAseq SNc","expr_snrnaseq_snc"],["snRNAseq Front., Cing., + Par.","expr_snrnaseq_front_cing_par"],["GTEx Cortex","expr_gtex_cortex"],["GTEx SNc","expr_gtex_snc"],["snRNAseq IPL + ACG","expr_snrnaseq_ipl_acg"]]],["Brain Cell Type",[["Neuron","expr_cell_neuron"],["DA Neuron","expr_cell_da_neuron"],["Bergmann Glia","expr_cell_bergmann_glia"],["Oligos","expr_cell_oligos"],["Astrocyte","expr_cell_astrocyte"]]],["Periphery",[["Heart","expr_periphery_heart"],["Lung","expr_periphery_lung"],["Liver","expr_periphery_liver"],["Kidney","expr_periphery_kidney"],["Immune","expr_periphery_immune"]]]];function g2(n){return{"Not Detected":"bg-not-detected",Detected:"bg-detected",Low:"bg-low",Medium:"bg-medium",High:"bg-high"}[String(n)]??"bg-not-detected"}function x2({profile:n}){return s.jsxs(Mi,{id:"expression",title:"Endogenous Human Expression",children:[n.expression_summary?s.jsxs("p",{children:[s.jsx("strong",{children:"Summary:"})," ",n.expression_summary]}):null,s.jsx("div",{className:"score-grid section-score-grid expression-score-grid",children:s.jsx(wi,{label:"Relevant Tissue Expression",value:n.expression_score,max:n.expression_score_max??2,title:"MJFF expression score in PD-relevant tissue."})}),s.jsxs("div",{className:"expression-groups",children:[m2.map(([i,l])=>s.jsxs("div",{className:"expr-group",children:[s.jsx("div",{className:"expr-group-label",children:i}),s.jsx("div",{className:"expr-grid",children:l.map(([o,u])=>s.jsx("div",{className:`expr-cell ${g2(n[u])}`,children:o},u))})]},i)),s.jsx("div",{className:"expr-legend",children:[["#eeede6","#ddddd5","Not Detected"],["#dfe8f5","#b8c8e0","Detected"],["#fce4e4","#e8c0c0","Low"],["#fef3d0","#e8d8a0","Medium"],["#e2f0d5","#b8d8a3","High"]].map(([i,l,o])=>s.jsxs("div",{className:"expr-legend-item",children:[s.jsx("span",{className:"expr-legend-swatch",style:{background:i,border:`1px solid ${l}`}})," ",o]},o))})]}),s.jsx("div",{className:"section-sources",children:s.jsxs("div",{className:"section-sources-line",children:[s.jsx("span",{className:"section-sources-label",children:"Sources: "}),"Human Postmortem-Derived Brain – Bulk RNA Sequencing Collection (cloud.parkinsonsroadmap.org/collections/bulk-rnaseq/overview); GTEx Cortex; GTEx Substantia Nigra (SNc); Schmiedel et al., 2018; Silletti et al., 2022 (whole human brain); Kamath et al., 2022 (SNc); Bulk-RNAseq and snRNAseq datasets Jiang et al., 2020 (Cerebellum + Cortex)"]})})]})}const Hm=["DA Neuron","Neuron","Inhib. Int.","Astrocyte","Microglia","Oligo.","OPC","Endothelial"];function fs(n,i){return typeof n[i]=="number"?n[i]:null}function qm(n,i){return typeof n[i]=="string"?n[i]:null}function y2({profile:n,rows:i}){const l=E.useMemo(()=>[...i].sort((u,f)=>Hm.indexOf(String(u.cell_type))-Hm.indexOf(String(f.cell_type))),[i]);if(!n.czi_region)return null;const o=(n.czi_cells_pd??0)+(n.czi_cells_normal??0);return s.jsxs("div",{className:"section",id:"czi-cellxgene",children:[s.jsxs("div",{className:"section-header",style:{background:"#dfe7f1",borderLeft:"5px solid #5d7ca3",borderBottom:"1px solid #c0cedd"},children:[s.jsx("h2",{children:"Substantia Nigra Expression"}),s.jsxs("span",{className:"s-source",style:{color:"#5d7ca3"},children:["Source: ",s.jsx("a",{href:"https://cellxgene.cziscience.com/collections/d5d0df8f-4eee-49d8-a221-a288f50a1590",target:"_blank",rel:"noreferrer",children:"CZI CELLxGENE Census via Biomni agent"})]})]}),s.jsxs("div",{className:"section-body",children:[s.jsxs("div",{className:"czi-meta",children:[s.jsx("strong",{children:"Region:"})," ",n.czi_region,"  •  ",s.jsx("strong",{children:"Donors:"})," ",n.czi_donors_pd," PD · ",n.czi_donors_normal," Normal  •  ",s.jsx("strong",{children:"Cells:"})," ",(n.czi_cells_pd??0).toLocaleString()," PD · ",(n.czi_cells_normal??0).toLocaleString()," Normal  •  ",s.jsx("strong",{children:"Census:"})," ",n.czi_census_version]}),s.jsx("h3",{className:"czi-layer-title",children:"Cell Type Expression Profile"}),["normal","pd"].map(u=>s.jsxs("div",{className:"czi-dotplot-row",children:[s.jsx("div",{className:"czi-dotplot-row-label",children:u==="pd"?"PD":"Normal"}),s.jsx("div",{className:"czi-dotplot-grid",children:l.map(f=>{const p=fs(f,`dot_px_${u}`)??0,h=fs(f,`pct_expressing_${u}`);return s.jsxs("div",{className:"czi-dot-cell",children:[s.jsx("span",{className:"czi-dot-name",children:String(f.cell_type)}),s.jsx("span",{className:"czi-dot-wrap",children:s.jsx("span",{className:"czi-dot",style:{width:p,height:p,background:qm(f,`dot_color_${u}`)??"#eee"}})}),s.jsx("span",{className:"czi-dot-pct",children:h===null?"—":`${Math.round(h)}%`})]},`${f.cell_type}-${u}`)})})]},u)),s.jsxs("div",{className:"czi-dotplot-legend",children:[s.jsxs("div",{className:"czi-dotplot-legend-group",children:[s.jsx("span",{className:"czi-dotplot-legend-label",children:"Dot size: % cells expressing"}),s.jsx("div",{className:"czi-dotplot-size-scale",children:[[6,"10%"],[14,"40%"],[22,"70%"],[30,"100%"]].map(([u,f])=>s.jsxs("span",{style:{display:"contents"},children:[s.jsx("span",{className:"czi-dot-sample",style:{width:u,height:u}}),s.jsx("span",{className:"czi-size-label",children:f})]},f))})]}),s.jsxs("div",{className:"czi-dotplot-legend-group",children:[s.jsx("span",{className:"czi-dotplot-legend-label",children:"Dot color: mean expression (log(1 + x) raw counts)"}),s.jsxs("div",{className:"czi-dotplot-color-scale",children:[s.jsx("span",{className:"czi-gradient-bar",style:{background:"linear-gradient(to right, #fef0d9, #fc8d59, #b30000)"}}),s.jsxs("div",{className:"czi-gradient-range",children:[s.jsx("span",{children:"low"}),s.jsx("span",{children:"high"})]})]})]})]}),s.jsxs("p",{className:"czi-layer-note",children:["Dot plot — single-cell expression profile from CZI CELLxGENE Census via Biomni agent (",o.toLocaleString()," cells). Dot ",s.jsx("strong",{children:"size"})," encodes the fraction of cells with non-zero expression; dot ",s.jsx("strong",{children:"color"})," encodes the mean expression level among expressing cells (log(1 + x) raw counts). Color is scaled per gene across both conditions. Percent labels show the fraction of cells expressing."]}),s.jsx("h3",{className:"czi-layer-title",children:"Differential Expression — PD vs Normal"}),s.jsx("div",{className:"czi-de-grid",children:l.map(u=>{const f=fs(u,"log2fc"),p=qm(u,"call")??"nd",h="*".repeat(fs(u,"significance_stars")??0),m=f===null?"ND":`${f>0?"+":f<0?"−":""}${Math.abs(f).toFixed(2)}`;return s.jsxs("div",{className:"czi-de-cell",children:[s.jsx("span",{className:"cell-name",children:String(u.cell_type)})," ",s.jsxs("span",{className:`czi-de-val ${p==="nd"?"ns":p}`,children:[m,h]})]},String(u.cell_type))})}),s.jsxs("div",{className:"czi-de-legend",children:[s.jsxs("div",{className:"czi-de-legend-item",children:[s.jsx("span",{className:"czi-de-legend-swatch",style:{background:"#fff0e0",border:"1px solid #e8d0b0"}})," Up in PD"]}),s.jsxs("div",{className:"czi-de-legend-item",children:[s.jsx("span",{className:"czi-de-legend-swatch",style:{background:"#e0e8ff",border:"1px solid #b0c0e8"}})," Down in PD"]}),s.jsxs("div",{className:"czi-de-legend-item",children:[s.jsx("span",{className:"czi-de-legend-swatch",style:{background:"#eeede6",border:"1px solid #d8d8d0"}})," NS"]}),s.jsxs("div",{className:"czi-de-legend-item",style:{marginLeft:8},children:[s.jsx("span",{style:{fontWeight:700,color:"#b35900",fontSize:13},children:"*"})," p",s.jsx("sub",{style:{fontSize:11},children:"adj"})," < 0.05"]})]}),s.jsxs("p",{className:"czi-layer-note",children:["Log",s.jsx("sub",{children:"2"})," Fold Change — DESeq2 pseudobulk Wald test  |  * p",s.jsx("sub",{children:"adj"})," < 0.05   ** p",s.jsx("sub",{children:"adj"})," < 0.01   *** p",s.jsx("sub",{children:"adj"})," < 0.001"]})]})]})}function b2(n){return n!=null&&String(n).trim()!==""&&!["n/a","na","none","not available"].includes(String(n).toLowerCase().trim().replace(/\.$/,""))}function v2(n){return n!=null&&String(n).trim()!==""}function _2({target:n,profile:i}){const l=[["Druggability Development",[["Target Class",i.tp_target_class],["Tool Molecules",i.tp_tool_molecules],["Assays",i.tp_assays],["Rodent Transgenic Mouse KO/KIs",i.tp_rodent_transgenic_ko_ki],["Rodent Transgenic with CNS Defects",i.tp_rodent_transgenic_cns_defects]]],["Human Tractability & Liabilities",[["Human Phenotypes Associated with Locus",i.tp_human_phenotypes_at_locus],["CNS Clinical Assets",i.tp_cns_clinical_assets],["Non-CNS Clinical Assets",i.tp_non_cns_clinical_assets],["Human Liabilities in Clinical Trials",i.tp_human_liabilities_clinical_trials]]]];return s.jsxs(Mi,{id:"tractability",title:"Therapeutic Potential",children:[i.tp_summary?s.jsxs("p",{style:{marginBottom:16},children:[s.jsx("strong",{children:"Summary:"})," ",i.tp_summary]}):null,s.jsxs("div",{className:"score-grid section-score-grid therapeutic-score-grid",children:[s.jsx(wi,{label:"Drug Tractability",value:i.tp_drug_tractability_score,max:2,title:"Overall score for drug tractability."}),s.jsx(wi,{label:"Structural Info",value:i.tp_structural_info_score,max:2,title:"Availability and quality of structural biology data."})]}),s.jsx("table",{className:"detail-table tp-table",style:{marginBottom:20},children:s.jsx("tbody",{children:l.map(([o,u],f)=>{const p=u.filter(([,h])=>v2(h));return p.map(([h,m],x)=>s.jsxs("tr",{style:f&&x===0?{borderTop:"2px solid #d8d8d0"}:void 0,children:[x===0?s.jsx("td",{className:"tp-cat",rowSpan:p.length,children:o}):null,s.jsx("td",{children:h}),s.jsx("td",{children:String(m)})]},h))})})}),s.jsx("h3",{className:"modality-tractability-heading",children:"Modality Tractability Scores"}),s.jsxs("table",{className:"detail-table modality-tractability-table",children:[s.jsx("thead",{children:s.jsxs("tr",{children:[s.jsx("th",{children:"Target (Gene Name)"}),s.jsx("th",{children:"Drug Target Class"}),s.jsx("th",{children:"Tractability Score for Small Molecule"}),s.jsx("th",{children:"Tractability Score for Antibody"}),s.jsx("th",{children:"Tractability Score for Protac"})]})}),s.jsx("tbody",{children:s.jsxs("tr",{children:[s.jsx("td",{children:n.label}),s.jsx("td",{children:i.tp_target_class??"No data reported"}),s.jsx("td",{children:i.modality_small_molecule??"No data reported"}),s.jsx("td",{children:i.modality_antibody??"No data reported"}),s.jsx("td",{children:i.modality_protac??"No data reported"})]})})]}),s.jsxs("div",{className:"section-sources",children:[s.jsxs("div",{className:"section-sources-line",children:[s.jsx("span",{className:"section-sources-label",children:"Sources for tractability: "}),"Open Targets (tractability scores for small molecules, antibodies, PROTACs); IUPHAR (target classes); Protein Drug Bank (structural scores)"]}),s.jsxs("div",{className:"section-sources-line",children:[s.jsx("span",{className:"section-sources-label",children:"Sources for tool molecules: "}),"MedChemExpress (MCE); Selleckchem; Google Patents; PubMed"]}),s.jsxs("div",{className:"section-sources-line",children:[s.jsx("span",{className:"section-sources-label",children:"Sources for safety liabilities: "}),"OMIM (Online Mendelian Inheritance in Man); MGI (Mouse Genome Informatics); HGMD (Human Gene Mutation Database); Citeline (Clinical Trial Intelligence)"]})]})]})}const iu=[["gene_name","Target (Gene name)",120],["generic_drug_name","Generic Drug Name",170],["drug_names","Drug Names",220],["company","Company",190],["drug_disease","Drug Disease",210],["drug_disease_group","Drug Disease Group",170],["safety_issues","Safety Issues",120],["current_status","Current Status",170],["mechanism_of_action","Mechanism Of Action",240],["development_status","Development Status",190],["therapeutic_class","Therapeutic Class",170]];function S2({profile:n,rows:i}){const[o,u]=E.useState(0),f=Math.max(1,Math.ceil(i.length/3)),p=i.slice(o*3,(o+1)*3),h=n.landscape_mjff_funding_raw?.replace(/,\s*\/\s*/g,", ")??"—";return s.jsxs(Mi,{id:"landscape",title:"Landscape & MJFF Funding",children:[s.jsx("table",{className:"detail-table landscape-table",children:s.jsxs("tbody",{children:[s.jsxs("tr",{children:[s.jsx("th",{children:"Property"}),s.jsx("th",{children:"Detail"})]}),s.jsxs("tr",{children:[s.jsx("td",{children:"Industry Activity"}),s.jsx("td",{children:n.landscape_industry_activity??"—"})]}),s.jsxs("tr",{children:[s.jsx("td",{children:"MJFF Funding Prior to MJFF Targets to Therapies"}),s.jsx("td",{children:h})]})]})}),s.jsxs("div",{className:"industry-table-block","data-page-size":"3",children:[s.jsxs("div",{className:"industry-table-header",children:[s.jsx("h3",{children:"Industry Activity (Preclinical & Clinical)"}),s.jsxs("div",{className:"industry-table-meta",children:[i.length," records"]})]}),s.jsx("div",{className:"industry-table-wrap",children:s.jsxs("table",{className:"industry-table",children:[s.jsx("colgroup",{children:iu.map(([m,,x])=>s.jsx("col",{style:{width:x}},m))}),s.jsx("thead",{children:s.jsx("tr",{children:iu.map(([m,x])=>s.jsx("th",{children:x},m))})}),s.jsx("tbody",{children:p.map((m,x)=>s.jsx("tr",{children:iu.map(([y])=>s.jsx("td",{children:s.jsx("span",{className:"industry-cell-content",children:b2(m[y])?String(m[y]):"—"})},y))},String(m.record_id??x)))})]})}),f>1?s.jsxs("div",{className:"industry-pagination","aria-label":"Industry activity table pagination",children:[s.jsx("button",{type:"button",className:"industry-page-btn",disabled:o===0,onClick:()=>u(m=>Math.max(0,m-1)),children:"Previous"}),s.jsxs("span",{className:"industry-page-status",children:["Page ",o+1," of ",f]}),s.jsx("button",{type:"button",className:"industry-page-btn",disabled:o>=f-1,onClick:()=>u(m=>Math.min(f-1,m+1)),children:"Next"})]}):null,s.jsx(ms,{rows:[["","Citeline; MJFF intelligence"]]})]})]})}function w2({profile:n}){return s.jsx(Mi,{id:"gaps",title:"Gaps & Risks",children:s.jsx("div",{className:"two-col",children:[["Key Gaps",n.gaps??[],"gap-list"],["Key Risks",n.risks??[],"gap-list risks"]].map(([i,l,o])=>s.jsxs("div",{children:[s.jsx("h3",{style:{fontSize:14,fontWeight:600,marginBottom:12,color:"#333"},children:String(i)}),s.jsx("ul",{className:String(o),children:l.map((u,f)=>s.jsxs("li",{children:[s.jsx("span",{className:"bullet"}),u]},f))})]},String(i)))})})}const Gm=["META6 (All Studies)","META6 (Clinical)","META6 (Biobank)","META6 (Ashkenazi Jewish)","META6 (Non-Finnish European)","META6 (Finnish)","2023 African and African Admixed","GP2 2025 South Asian","Comparison"];function j2(n,i){const l=n[i];return typeof l=="string"||typeof l=="number"?l:null}function ut(n){return n==null?"NA":typeof n!="number"?String(n):n!==0&&Math.abs(n)<.001?n.toExponential(3).replace(/\.0+(?=e)/,"").replace("e-","e-"):String(n)}function ru({pill:n,text:i,tone:l="neutral"}){return!n&&!i?null:s.jsxs("div",{className:"gp2-interp",children:[s.jsxs("div",{className:"gp2-interp-head",children:[s.jsx("span",{className:`gp2-pill gp2-pill-${l}`,children:String(n??"")}),s.jsx("span",{className:"gp2-interp-tag",title:"AI-generated interpretation grounded in the GP2 locus data; not from GP2.",children:"AI interpretation"})]}),i?s.jsx("p",{className:"gp2-interp-text",children:String(i)}):null]})}function Fm({headers:n,rows:i,rowKey:l}){const[u,f]=E.useState(0),p=Math.max(1,Math.ceil(i.length/5));return s.jsxs(s.Fragment,{children:[s.jsx("div",{className:"gp2-table-scroll",children:s.jsxs("table",{className:"gp2-data-table","data-page-size":"5",children:[s.jsx("thead",{children:s.jsx("tr",{children:n.map(h=>s.jsx("th",{children:h},h))})}),s.jsx("tbody",{children:i.slice(u*5,(u+1)*5).map((h,m)=>s.jsx("tr",{children:h.map((x,y)=>s.jsx("td",{children:x},y))},l(u*5+m)))})]})}),p>1?s.jsxs("div",{className:"gp2-pagination",children:[s.jsx("button",{type:"button",className:"gp2-page-btn",disabled:u===0,onClick:()=>f(h=>h-1),children:"Previous"}),s.jsxs("span",{className:"gp2-page-status",children:["Page ",u+1," of ",p," · ",i.length," rows"]}),s.jsx("button",{type:"button",className:"gp2-page-btn",disabled:u===p-1,onClick:()=>f(h=>h+1),children:"Next"})]}):null]})}function E2({slug:n,index:i,label:l,locus:o,leadVariant:u,visible:f}){const p=`source/public/locuszoom/${encodeURIComponent(n)}/${i}.png`,{data:h}=og({queryKey:["asset-url",p],queryFn:()=>Gg(p),enabled:f,staleTime:zm,gcTime:zm});return h?s.jsx("img",{className:"gp2-lz-img",loading:"lazy",src:h,style:f?void 0:{display:"none"},alt:`LocusZoom ${l} for locus ${o??"unknown"} (${u??"unknown"})`}):null}function N2({slug:n,target:i,profile:l,stats:o,qtl:u}){const[f,p]=E.useState(0),h=s.jsxs("div",{className:"section-header",style:{background:"#dfe7f1",borderLeft:"5px solid #5d7ca3",borderBottom:"1px solid #c0cedd"},children:[s.jsx("h2",{children:"Genetic Evidence in PD Patients"}),s.jsxs("span",{className:"s-source",style:{color:"#5d7ca3"},children:["Source: ",s.jsx("a",{href:"https://pdgenetics.shinyapps.io/GP2Browser/",target:"_blank",rel:"noreferrer",children:"GP2 GWAS Locus Browser"})]})]});if(!l.gp2_locus_no)return s.jsxs("div",{className:"section",id:"gp2",children:[h,s.jsx("div",{className:"section-body",children:s.jsxs("div",{style:{padding:"24px 18px",border:"1px dashed #c3d7e6",borderRadius:8,background:"#f7fafc",textAlign:"center"},children:[s.jsx("p",{style:{fontSize:15,fontWeight:600,color:"#0561b5",marginBottom:6},children:"No genetic evidence found for this target."}),s.jsx("p",{style:{fontSize:13,color:"#667",lineHeight:1.55,maxWidth:620,margin:"0 auto"},children:l.gp2_no_locus_statement??"This target is not located within a Parkinson’s disease GWAS locus in the GP2 GWAS Locus Browser. Absence of a GP2 locus association does not exclude other genetic evidence."})]})})]});const m=[[`Beta [${l.gp2_effect_allele??""}]`,l.gp2_beta],["Effect Allele Frequency",l.gp2_effect_allele_frequency],["Standard Error",l.gp2_standard_error],["P-value",l.gp2_p_value],["Power",l.gp2_power]],x=[["Remaining","gp2_af_remaining"],["Admixed American","gp2_af_admixed_american"],["European (Finnish)","gp2_af_finnish"],["Amish","gp2_af_amish"],["East Asian","gp2_af_east_asian"],["Middle Eastern","gp2_af_middle_eastern"],["South Asian","gp2_af_south_asian"],["Ashkenazi Jewish","gp2_af_ashkenazi_jewish"],["African/African American","gp2_af_african"],["European (non-Finnish)","gp2_af_non_finnish_european"]],y=o.map(S=>[String(S.study??"NA"),String(S.rsid??"NA"),ut(S.effect_allele_frequency),s.jsx("span",{className:typeof S.p_value=="number"&&S.p_value<5e-8?"gp2-sig":"",children:ut(S.p_value)}),ut(S.beta),ut(S.se),ut(S.p_random),ut(S.beta_random)]),w=u.map(S=>[String(S.qtl??"null"),String(S.gene_symbol??"null"),ut(S.nsnps),ut(S.pp_h0),ut(S.pp_h1),ut(S.pp_h2),ut(S.pp_h3),s.jsx("span",{className:typeof S.pp_h4=="number"&&S.pp_h4>=.75?"gp2-coloc":"",children:ut(S.pp_h4)}),ut(S.cs95_count),String(S.forced_lead_variant??"null"),ut(S.forced_lead_variant_r2)]);return s.jsxs("div",{className:"section",id:"gp2",children:[h,s.jsxs("div",{className:"section-body",children:[s.jsx("div",{className:"gp2-locus-context",children:l.gp2_locus_context}),s.jsxs("div",{className:"gp2-subsections",children:[s.jsxs("details",{className:"gp2-sub",open:!0,children:[s.jsx("summary",{className:"gp2-sub-header",children:"Locus View — LocusZoom"}),s.jsxs("div",{className:"gp2-sub-body",children:[s.jsx(ru,{pill:l.gp2_locus_view_pill,text:l.gp2_locus_view_text}),s.jsx("p",{className:"gp2-sub-desc",children:"Regional association plots from the GP2 Browser, one tab per study/ancestry (META6 meta-analysis cohorts, the 2023 African and 2025 South Asian GWAS, and an all-study Comparison overlay). The lead variant is the purple diamond; nearby variants are colored by linkage disequilibrium (r²) with it. The blue line is recombination rate; the lower track shows genes across the region."}),s.jsxs("div",{className:"gp2-lz-tabs",children:[s.jsx("div",{className:"gp2-lz-tabbar",role:"tablist",children:Gm.map((S,_)=>s.jsx("button",{type:"button",role:"tab","aria-selected":f===_,className:`gp2-lz-tab ${f===_?"active":""}`,onClick:()=>p(_),children:S},S))}),s.jsx("div",{className:"gp2-lz-panels",children:Gm.map((S,_)=>s.jsx(E2,{slug:n,index:_,label:S,locus:l.gp2_locus_no,leadVariant:l.gp2_lead_variant,visible:f===_},S))})]})]})]}),s.jsxs("details",{className:"gp2-sub",children:[s.jsx("summary",{className:"gp2-sub-header",children:"Summary Statistics"}),s.jsxs("div",{className:"gp2-sub-body",children:[s.jsx(ru,{pill:l.gp2_summary_stats_pill,text:l.gp2_summary_stats_text,tone:"strong"}),s.jsxs("p",{className:"gp2-sub-desc",children:["GWAS association statistics for the locus lead variant. The per-study table breaks the META6 signal down across its constituent studies and ancestries. Red p-values reach genome-wide significance (p<5×10",s.jsx("sup",{children:"−8"}),")."]}),s.jsxs("div",{className:"gp2-varinfo",children:[s.jsxs("div",{className:"gp2-varinfo-item",children:[s.jsx("span",{className:"gp2-varinfo-label",children:"Variant"}),s.jsx("span",{className:"gp2-varinfo-val",children:l.gp2_variant_id})]}),s.jsxs("div",{className:"gp2-varinfo-item",children:[s.jsx("span",{className:"gp2-varinfo-label",children:"rsID"}),s.jsx("span",{className:"gp2-varinfo-val",children:l.gp2_lead_variant})]}),s.jsxs("div",{className:"gp2-varinfo-item",children:[s.jsx("span",{className:"gp2-varinfo-label",children:"Nearest gene"}),s.jsx("span",{className:"gp2-varinfo-val",children:l.gp2_nearest_gene})]}),s.jsxs("div",{className:"gp2-varinfo-item",children:[s.jsx("span",{className:"gp2-varinfo-label",children:"Locus"}),s.jsx("span",{className:"gp2-varinfo-val",children:l.gp2_locus_no})]})]}),s.jsxs("div",{className:"gp2-kv-grid",children:[s.jsxs("div",{className:"gp2-kv-col",children:[s.jsx("div",{className:"gp2-kv-title",children:"Lead variant — META6 meta-analysis"}),s.jsxs("table",{className:"gp2-kv-table",children:[s.jsx("thead",{children:s.jsxs("tr",{children:[s.jsx("th",{children:"Metric"}),s.jsx("th",{children:"Value"})]})}),s.jsx("tbody",{children:m.map(([S,_])=>s.jsxs("tr",{children:[s.jsx("td",{children:String(S)}),s.jsx("td",{className:S==="P-value"&&typeof _=="number"&&_<5e-8?"gp2-sig":"",children:ut(_)})]},String(S)))})]})]}),s.jsxs("div",{className:"gp2-kv-col",children:[s.jsx("div",{className:"gp2-kv-title",children:"gnomAD allele frequencies"}),s.jsxs("table",{className:"gp2-kv-table",children:[s.jsx("thead",{children:s.jsxs("tr",{children:[s.jsx("th",{children:"Population"}),s.jsx("th",{children:"Allele frequency"})]})}),s.jsx("tbody",{children:x.map(([S,_])=>s.jsxs("tr",{children:[s.jsx("td",{children:S}),s.jsx("td",{children:ut(j2(l,_))})]},_))})]})]})]}),s.jsx("div",{className:"gp2-stats-title",children:"Per-study statistics"}),s.jsx(Fm,{headers:["Study","rsID","Effect Allele Frequency","P","Beta","SE","P (Random)","Beta (Random)"],rows:y,rowKey:S=>String(o[S]?.stat_id??S)})]})]}),s.jsxs("details",{className:"gp2-sub",children:[s.jsxs("summary",{className:"gp2-sub-header",children:["QTL Evidence (",u.length,")"]}),s.jsxs("div",{className:"gp2-sub-body",children:[s.jsx(ru,{pill:l.gp2_qtl_pill,text:l.gp2_qtl_text,tone:"weak"}),s.jsxs("p",{className:"gp2-sub-desc",children:["Colocalization of the PD GWAS signal with expression and splicing QTLs for ",s.jsx("strong",{children:i.label})," across tissues and cell types. ",s.jsx("strong",{children:"PP.H4"})," is the posterior probability that the GWAS and QTL share a single causal variant; rows are sorted by PP.H4 (strongest colocalization first) and values ≥0.75 are highlighted."]}),s.jsx(Fm,{headers:["QTL","GENE","nsnps","PP.H0.abf","PP.H1.abf","PP.H2.abf","PP.H3.abf","PP.H4.abf","CS95_count","forced_lead_variant","forced_lead_variant_r2"],rows:w,rowKey:S=>String(u[S]?.qtl_id??S)})]})]})]}),s.jsx("div",{className:"gp2-footer",children:s.jsx("a",{href:"https://pdgenetics.shinyapps.io/GP2Browser/",target:"_blank",rel:"noreferrer",children:"View in GP2 Browser →"})})]})]})}const k2="https://mjff-t2t-target-explorer.streamlit.app/Disease_Modifying_Targets?top59=1";function qr(n,i){const l=i==="study"?"studies":`${i}s`;return`${n} ${n===1?i:l}`}function T2(n,i){const l=n[i];return l==null||String(l).trim()===""?"—":String(l)}function A2({children:n}){const i=n.match(/^(.*?)(\s+et al\.?)(.*)$/i);return i?s.jsxs(s.Fragment,{children:[i[1]," ",s.jsx("span",{className:"pcl-etal",children:i[2].trim()}),i[3]]}):s.jsx(s.Fragment,{children:n})}function C2({text:n}){if(!n)return s.jsx("span",{className:"pcl-muted",children:"—"});const i=/\bPD model\b/i.test(n),l=n.replace(/\s*\bPD model\b\s*/i,"").trim();return s.jsxs(s.Fragment,{children:[l||n,i?s.jsx("div",{className:"pcl-pd-tag",children:"PD model"}):null]})}function D2({text:n}){if(!n)return s.jsx("span",{className:"pcl-muted",children:"—"});const i=n.split(/\s+(?=On (?:modulation|target)\b)/i).filter(Boolean);return i.length===1&&!/^On (?:modulation|target)\b/i.test(i[0])?s.jsx(s.Fragment,{children:n}):s.jsx(s.Fragment,{children:i.map((l,o)=>{const u=l.match(/^On (modulation|target)\s*/i);return u?s.jsxs("div",{className:"pcl-outcome",children:[s.jsxs("span",{className:"pcl-outcome-label",children:["On ",u[1].toLowerCase()]}),l.slice(u[0].length)]},o):s.jsx("div",{className:"pcl-outcome",children:l},o)})})}function z2({group:n,experiments:i}){const l=n==="Patient Samples";return s.jsx("div",{className:"pcl-table-wrap",children:s.jsxs("table",{className:"pcl-table",children:[s.jsx("thead",{children:s.jsxs("tr",{children:[s.jsx("th",{children:"Experiment"}),s.jsx("th",{children:l?"Sample":"Model"}),l?null:s.jsx("th",{children:"Target Approach"}),s.jsx("th",{children:"Assays & Endpoints"}),s.jsx("th",{children:l?"Key Findings":"Key Outcomes"})]})}),s.jsx("tbody",{children:i.map(o=>s.jsxs("tr",{children:[s.jsx("td",{className:"pcl-exp",children:o.experiment??"—"}),s.jsx("td",{children:l?o.sample??"—":s.jsx(C2,{text:o.model})}),l?null:s.jsx("td",{children:o.target_approach??"—"}),s.jsx("td",{children:o.assays_endpoints??"—"}),s.jsx("td",{children:l?o.key_findings??"—":s.jsx(D2,{text:o.key_outcomes})})]},o.experiment_id))})]})})}function R2({target:n,profile:i,curations:l}){const o=["Animal Models","Cellular Models","Patient Samples"],u=E.useRef(null);return E.useEffect(()=>{const f=Array.from(u.current?.querySelectorAll(":scope > .pcl-group")??[]),p=f.map(h=>{const m=()=>{const x=h.querySelectorAll(".pcl-paper");if(!h.open){x.forEach(y=>{y.open=!1});return}f.forEach(y=>{y!==h&&y.open&&(y.open=!1)}),x.forEach(y=>{y.open=!0})};return h.addEventListener("toggle",m),()=>h.removeEventListener("toggle",m)});return()=>p.forEach(h=>h())},[l]),s.jsxs("div",{className:"section",id:"preclinical-literature",children:[s.jsxs("div",{className:"section-header",children:[s.jsx("h2",{children:"Preclinical Literature (expert curation)"}),s.jsxs("span",{className:"s-source",children:["Source: ",s.jsx("a",{href:k2,target:"_blank",rel:"noreferrer",children:"MJFF Targets to Therapies"})]})]}),s.jsxs("div",{className:"section-body",children:[s.jsx("p",{className:"pcl-intro",children:i.preclinical_intro??`Detailed experiment-level evidence from curated preclinical and patient-sample studies on ${n.label} in Parkinson’s disease.`}),i.preclinical_summary_of_references?s.jsxs("div",{className:"pcl-synthesis",children:[s.jsx("div",{className:"pcl-synthesis-label",children:"Summary of all references"}),s.jsx("p",{children:i.preclinical_summary_of_references})]}):null,l.length===0?s.jsx("div",{className:"pcl-empty",children:"No MJFF-curated preclinical literature for this target yet."}):s.jsx("div",{className:"pcl-groups",ref:u,children:o.map(f=>{const p=l.filter(m=>m.evidence_group===f),h=p.reduce((m,x)=>m+x.experiments.length,0);return s.jsxs("details",{className:"pcl-group",children:[s.jsxs("summary",{className:"pcl-group-header",children:[s.jsx("span",{className:"pcl-group-title",children:f}),s.jsxs("span",{className:"pcl-group-count",children:[qr(p.length,"paper")," · ",qr(h,"experiment")]})]}),s.jsx("div",{className:"pcl-group-body",children:p.length?p.map(m=>{const x=m.title_as_printed??m.literature.title??"Untitled paper",y=m.authors_as_printed??m.literature.authors??"Unknown authors",w=m.year_as_printed??m.literature.year;return s.jsxs("details",{className:"pcl-paper",children:[s.jsxs("summary",{className:"pcl-paper-header",children:[s.jsx("span",{className:"pcl-paper-title",children:x}),s.jsxs("span",{className:"pcl-paper-meta",children:[s.jsx(A2,{children:y}),m.literature.link?s.jsxs(s.Fragment,{children:[" · ",s.jsx("a",{className:"pcl-doi",href:m.literature.link,target:"_blank",rel:"noopener",onClick:S=>S.stopPropagation(),children:"View paper ↗"})]}):null,w?s.jsxs(s.Fragment,{children:[" · ",w]}):null," · ",qr(m.experiments.length,"experiment")]})]}),s.jsxs("div",{className:"pcl-paper-body",children:[m.summary?s.jsx("p",{className:"pcl-ref-summary",children:m.summary}):null,s.jsx(z2,{group:f,experiments:m.experiments})]})]},m.curation_id)}):s.jsx("div",{className:"pcl-group-empty",children:"No studies recorded yet."})})]},f)})}),s.jsx("div",{className:"section-sources",children:s.jsxs("div",{className:"section-sources-line",children:[s.jsx("span",{className:"section-sources-label",children:"Sources: "}),"PubMed; ScienceDirect; BioRxiv"]})})]})]})}const Vm=[{key:"human_genetics",number:1,title:"Human Genetic Studies",scoreField:"biomni_human_genetics_score",headlineField:"biomni_human_genetics_headline",narrativeField:"biomni_human_genetics_narrative",studiesField:"biomni_human_genetics_studies_stated",interpretationField:"biomni_human_genetics_interpretation",columns:[["population","Population"],["variants_screened","Variants Screened"],["n_cases_controls","N (cases / controls)"],["key_findings","Key Finding"],["result","Result"],["citations","Citations"]]},{key:"patient_samples",number:2,title:"Human PD Patient Samples",scoreField:"biomni_patient_samples_score",headlineField:"biomni_patient_samples_headline",narrativeField:"biomni_patient_samples_narrative",studiesField:"biomni_patient_samples_studies_stated",interpretationField:"biomni_patient_samples_interpretation",columns:[["sample","Sample"],["assay","Assay"],["key_findings","Key Findings"],["citations","Citations"]]},{key:"in_vivo",number:3,title:"In Vivo Experimental Studies",scoreField:"biomni_in_vivo_score",headlineField:"biomni_in_vivo_headline",narrativeField:"biomni_in_vivo_narrative",studiesField:"biomni_in_vivo_studies_stated",interpretationField:"biomni_in_vivo_interpretation",columns:[["model","Model"],["disease_induction","Disease Induction"],["target_perturbation","Target Perturbation"],["key_findings","Key Findings"],["citations","Citations"]]},{key:"in_vitro_mechanistic",number:4,title:"In Vitro Experimental Studies",scoreField:"biomni_in_vitro_score",headlineField:"biomni_in_vitro_headline",narrativeField:"biomni_in_vitro_narrative",studiesField:"biomni_in_vitro_studies_stated",interpretationField:"biomni_in_vitro_interpretation",columns:[["model","Model"],["disease_induction","Disease Induction"],["target_perturbation","Target Perturbation"],["key_findings","Key Findings"],["citations","Citations"]]}];function Lr(n,i){const l=n[i];return l==null||String(l).trim()===""?null:String(l)}function lu(n,i){const l=n[i];return typeof l=="number"?l:Number(l)||0}const M2={position:"relative",background:"#f0f7fc",border:"1px solid #7ab8d9",borderRadius:10,padding:"14px 20px",minWidth:160},O2={marginBottom:20,border:"1px solid #e3e1d8",borderRadius:10,overflow:"hidden"},Wg={background:"#f9f9f5",padding:"14px 20px",cursor:"pointer",fontWeight:600,fontSize:14,color:"#2a2622",display:"flex",alignItems:"center",gap:10,listStyle:"none"},Pm={padding:"10px 12px",textAlign:"left",fontWeight:600,color:"#444"},Zm={padding:"10px 12px"},L2={human_genetics:{title:"Human Genetics scoring (0–2)",rows:[["2","≥2 positive studies from ≥2 independent groups, with positives outnumbering negatives"],["1","≥1 high-signal genetic study but limited, mixed, or unreplicated"],["0","No high-signal genetic-association evidence"]],note:s.jsxs(s.Fragment,{children:[s.jsx("em",{children:"High-signal"})," = MJFF-curated ",s.jsx("em",{children:"or"})," ≥10 citations. Result direction is parsed from title/abstract."]})},patient_samples:{title:"Human PD Patient Samples scoring (0–2)",rows:[["2","≥2 patient-tissue/biofluid studies measuring the target in PD cases vs controls, from ≥2 independent groups"],["1","≥1 high-signal patient-sample study reporting the target in PD tissue/biofluids"],["0","No patient-sample evidence measuring the target in PD"]],note:s.jsx(s.Fragment,{children:"Postmortem brain, CSF, blood/PBMC, or gut transcriptomic / proteomic / IHC studies on the target in PD patients (distinct from genotyping association studies, which are scored under Human Genetics)."})},in_vivo:{title:"In Vivo Studies scoring (0–2)",rows:[["2","≥3 high-signal in vivo papers from ≥2 independent groups"],["1","≥1 high-signal in vivo paper"],["0","No high-signal in vivo evidence"]],note:s.jsxs(s.Fragment,{children:[s.jsx("em",{children:"High-signal"})," = MJFF-curated ",s.jsx("em",{children:"or"})," ≥10 citations."]})},in_vitro_mechanistic:{title:"In Vitro / Mechanistic scoring (0–2)",rows:[["2","≥3 high-signal mechanistic papers from ≥2 independent groups"],["1","≥1 high-signal mechanistic paper"],["0","No high-signal mechanistic evidence"]],note:s.jsxs(s.Fragment,{children:[s.jsx("em",{children:"High-signal"})," = MJFF-curated ",s.jsx("em",{children:"or"})," ≥10 citations."]})}};function B2({rubricKey:n}){const i=L2[n];return s.jsxs("div",{className:"lr-tooltip",role:"tooltip",children:[s.jsx("strong",{children:i.title}),s.jsx("table",{children:s.jsx("tbody",{children:i.rows.map(([l,o])=>s.jsxs("tr",{children:[s.jsx("td",{className:"lr-tooltip-score",children:l}),s.jsx("td",{children:o})]},l))})}),s.jsx("div",{className:"lr-tooltip-note",children:i.note})]})}function U2({label:n,score:i,headline:l,rubricKey:o}){return s.jsxs("div",{className:"lr-score-badge",style:M2,children:[s.jsxs("div",{style:{fontSize:12,fontWeight:600,color:"#5d7ca3",textTransform:"uppercase",letterSpacing:".5px",marginBottom:4,display:"flex",alignItems:"center"},children:[n,s.jsx("span",{className:"lr-info-icon",tabIndex:0,role:"button","aria-label":"Scoring rubric",style:{display:"inline-flex",alignItems:"center",justifyContent:"center",width:14,height:14,border:"1px solid #7ab8d9",borderRadius:"50%",fontSize:11,fontWeight:600,color:"#5d7ca3",background:"#fff",cursor:"help",lineHeight:1,marginLeft:6,verticalAlign:"middle"},children:"i"})]}),s.jsxs("div",{style:{fontSize:28,fontWeight:700,color:"#2a2622",lineHeight:1},children:[i," ",s.jsx("span",{style:{fontSize:14,color:"#888",fontWeight:400},children:"/ 2"})]}),s.jsx("div",{style:{fontSize:12,color:"#666",marginTop:4},children:l??"No published evidence"}),s.jsx(B2,{rubricKey:o})]})}function H2({result:n}){const i=n.toLowerCase(),l=i==="positive"?["#e8f5e9","#468503","#c8e6c9"]:i==="negative"?["#fce4ec","#ad1457","#f8bbd0"]:["#fff8e1","#8d6e00","#ffe082"];return s.jsx("span",{style:{display:"inline-block",padding:"3px 10px",borderRadius:10,fontSize:12,fontWeight:600,background:l[0],color:l[1],border:`1px solid ${l[2]}`},children:n})}function q2(){const n=E.useRef(null),i=E.useRef(null),[l,o]=E.useState(!1),[u,f]=E.useState({top:0,left:-9999});return E.useEffect(()=>{if(!l||!n.current||!i.current)return;const p=n.current.getBoundingClientRect(),h=i.current.getBoundingClientRect(),m=Math.max(8,Math.min(p.left+p.width/2-h.width/2,window.innerWidth-h.width-8)),x=p.bottom+8,y=x+h.height<=window.innerHeight-8?x:Math.max(8,p.top-h.height-8);f({top:y,left:m})},[l]),s.jsxs("span",{className:"lr-tooltip-host",ref:n,onMouseEnter:()=>o(!0),onMouseLeave:()=>o(!1),children:["Result",s.jsx("span",{className:"lr-info-icon",tabIndex:0,role:"button","aria-label":"Result direction",onFocus:()=>o(!0),onBlur:()=>o(!1),onClick:p=>{p.stopPropagation(),o(h=>!h)},onKeyDown:p=>{(p.key==="Enter"||p.key===" ")&&(p.preventDefault(),o(h=>!h)),p.key==="Escape"&&o(!1)},children:"i"}),s.jsxs("div",{className:`lr-tooltip lr-result-tooltip${l?" is-open":""}`,ref:i,role:"tooltip",style:{position:"fixed",top:u.top,left:u.left},children:[s.jsx("strong",{children:"Result direction"}),s.jsx("div",{className:"lr-tooltip-note",children:"Auto-classified from each paper’s title and abstract."}),s.jsx("table",{children:s.jsxs("tbody",{children:[s.jsxs("tr",{children:[s.jsx("td",{className:"lr-tooltip-result positive",children:"Positive"}),s.jsx("td",{children:"Reports an association — risk effect, protective effect, or other significant finding"})]}),s.jsxs("tr",{children:[s.jsx("td",{className:"lr-tooltip-result negative",children:"Negative"}),s.jsx("td",{children:"Reports no association, a failed replication, or a null result"})]}),s.jsxs("tr",{children:[s.jsx("td",{className:"lr-tooltip-result mixed",children:"Mixed"}),s.jsx("td",{children:"Conflicting, partial, or unclassifiable evidence (also the default when the abstract didn’t match a clear pattern)"})]})]})})]})]})}function G2({analysis:n}){const[i,l]=(n.literature_citation??n.literature.title??"Untitled study").split(/\s*\n\s*/,2),o=n.link??n.literature.link;return s.jsxs(s.Fragment,{children:[o?s.jsx("a",{href:o,target:"_blank",rel:"noopener",style:{color:"#0561b5",fontWeight:500},children:i}):i,l?s.jsxs(s.Fragment,{children:[s.jsx("br",{}),s.jsx("span",{style:{fontSize:12,color:"#888"},children:l})]}):null,n.peer_reviewed?s.jsxs(s.Fragment,{children:[s.jsx("br",{}),s.jsx("span",{style:{display:"inline-block",marginTop:4,padding:"2px 7px",borderRadius:8,fontSize:11,background:"#e8f5e9",color:"#468503",border:"1px solid #c8e6c9"},children:"Peer-reviewed"})]}):null,n.mjff_curated?s.jsx("span",{style:{display:"inline-block",fontSize:11,padding:"1px 5px",borderRadius:3,background:"#E8F5E9",color:"#468503",marginLeft:4},children:"MJFF"}):null]})}function F2(n){return Object.values(n).map(i=>i&&typeof i=="object"?Object.values(i).join(" "):String(i??"")).join(" ").toLowerCase()}function V2({definition:n,analyses:i}){const[l,o]=E.useState(0),u=5,f=Math.max(1,Math.ceil(i.length/u)),p=Math.min(l,f-1),h=i.slice(p*u,(p+1)*u);return s.jsxs(s.Fragment,{children:[s.jsx("div",{style:{overflowX:"auto"},children:s.jsxs("table",{className:"lr-table",style:{width:"100%",borderCollapse:"collapse",fontSize:13},children:[s.jsx("thead",{children:s.jsxs("tr",{style:{background:"#f5f5f0",borderBottom:"2px solid #dcdad1"},children:[s.jsx("th",{style:{...Pm,whiteSpace:"nowrap"},children:"Study"}),n.columns.map(([,m])=>s.jsx("th",{style:{...Pm,textAlign:m==="Citations"?"right":m==="Result"?"center":"left",whiteSpace:m==="Citations"?"nowrap":void 0},children:m==="Result"?s.jsx(q2,{}):m},m))]})}),s.jsx("tbody",{children:h.length?h.map(m=>s.jsxs("tr",{className:"lr-row",style:{borderBottom:"1px solid #f0ede8"},children:[s.jsx("td",{style:Zm,children:s.jsx(G2,{analysis:m})}),n.columns.map(([x,y])=>{const w=T2(m,x),S={...Zm,textAlign:y==="Citations"?"right":y==="Result"?"center":void 0};return y==="Citations"?s.jsx("td",{style:{...S,fontVariantNumeric:"tabular-nums",color:"#0561b5",fontWeight:500},children:w==="—"?w:Number(w).toLocaleString()},x):y==="Result"?s.jsx("td",{style:S,children:s.jsx(H2,{result:w})},x):(y==="Variants Screened"&&(S.fontFamily="monospace",S.fontSize=12),s.jsx("td",{style:S,children:w},x))})]},m.study_id)):s.jsx("tr",{children:s.jsx("td",{colSpan:n.columns.length+1,style:{padding:"18px 12px",textAlign:"center",color:"#999",fontStyle:"italic",fontSize:13},children:"No studies recorded yet."})})})]})}),f>1?s.jsxs("div",{className:"lr-pager",style:{display:"flex",justifyContent:"flex-end",alignItems:"center",gap:10,marginTop:10,fontSize:13,color:"#666"},children:[s.jsx("button",{type:"button",className:"lr-prev",disabled:p===0,onClick:()=>o(m=>Math.max(0,m-1)),style:{padding:"3px 10px",border:"1px solid #c0d0e0",background:"#fff",borderRadius:4,cursor:"pointer",color:"#0561b5",fontWeight:500},children:"‹ Prev"}),s.jsxs("span",{className:"lr-info",style:{minWidth:90,textAlign:"center"},children:["Page ",p+1," of ",f]}),s.jsx("button",{type:"button",className:"lr-next",disabled:p===f-1,onClick:()=>o(m=>Math.min(f-1,m+1)),style:{padding:"3px 10px",border:"1px solid #c0d0e0",background:"#fff",borderRadius:4,cursor:"pointer",color:"#0561b5",fontWeight:500},children:"Next ›"})]}):null]})}function su({title:n,children:i}){return s.jsxs("details",{className:"lr-extra",style:{marginBottom:14,border:"1px solid #e3e1d8",borderRadius:10,overflow:"hidden"},children:[s.jsx("summary",{style:Wg,children:n}),s.jsx("div",{style:{padding:"20px 24px"},children:i})]})}function P2({analyses:n}){const i=n.reduce((f,p)=>{const h=p.literature.year;return h&&(f[h]=(f[h]??0)+1),f},{}),l=Object.entries(i).map(([f,p])=>[Number(f),p]).sort((f,p)=>f[0]-p[0]);if(!l.length)return null;const o=Math.max(...l.map(([,f])=>f)),u=l.length>1?798/(l.length-1):0;return s.jsx("div",{style:{overflowX:"auto"},children:s.jsxs("svg",{width:"880",height:"200",style:{overflow:"visible",maxWidth:"100%",display:"block"},children:[s.jsx("line",{x1:"36",y1:"164",x2:"862",y2:"164",stroke:"#ccc",strokeWidth:"1"}),l.map(([f,p],h)=>{const m=36+h*u,x=146*p/o;return s.jsxs("g",{children:[s.jsx("rect",{x:m,y:164-x,width:"28",height:x,fill:"#5D7CA3",rx:"2",children:s.jsxs("title",{children:[f,": ",qr(p,"paper")]})}),s.jsx("text",{x:m+14,y:"180",fontSize:"10",fill:"#666",textAnchor:"middle",children:f})]},f)}),s.jsx("text",{x:"30",y:"22",fontSize:"10",fill:"#888",textAnchor:"end",children:o})]})})}function Z2({profile:n,analyses:i}){const[l,o]=E.useState(""),u=l.trim().toLowerCase(),f=E.useMemo(()=>Object.fromEntries(Vm.map(x=>[x.key,i.filter(y=>y.tier===x.key&&(!u||F2(y).includes(u)))])),[i,u]),p=u?Object.values(f).reduce((x,y)=>x+y.length,0):0,h=u?Object.values(f).filter(x=>x.length).length:0,m=[["Human Genetics","biomni_human_genetics_score","biomni_human_genetics_headline","human_genetics"],["Human PD Patient Samples","biomni_patient_samples_score","biomni_patient_samples_headline","patient_samples"],["In Vivo Studies","biomni_in_vivo_score","biomni_in_vivo_headline","in_vivo"],["In Vitro / Mechanistic","biomni_in_vitro_score","biomni_in_vitro_headline","in_vitro_mechanistic"]];return s.jsxs("section",{id:"literature-review",style:{background:"#F7F6F2",borderRadius:8,border:"1px solid #DCDAD1",marginTop:14,marginBottom:14,overflow:"hidden",boxShadow:"0 1px 2px rgba(42,38,34,0.05)"},children:[s.jsxs("div",{style:{background:"#DFE7F1",borderLeft:"5px solid #5D7CA3",borderBottom:"1px solid #C0CEDD",minHeight:50,padding:"13px 16px",display:"flex",alignItems:"center",gap:10,justifyContent:"space-between"},children:[s.jsx("h2",{style:{margin:0},children:"Preclinical Evidence (Biomni)"}),s.jsxs("span",{style:{fontSize:13,color:"#5d7ca3",whiteSpace:"nowrap",textAlign:"right",marginLeft:"auto"},children:["Source: ",n.biomni_source_label??"Biomni Agent (MJFF + literature search)"]})]}),s.jsxs("div",{style:{padding:"18px 20px 22px"},children:[s.jsx("p",{style:{fontSize:13,color:"#666",marginBottom:24,lineHeight:1.6},children:n.biomni_intro}),s.jsx("div",{style:{display:"flex",gap:16,flexWrap:"wrap",marginBottom:24},children:m.map(([x,y,w,S])=>s.jsx(U2,{label:x,score:lu(n,y),headline:Lr(n,w),rubricKey:S},x))}),s.jsxs("div",{className:"lr-search-wrap",style:{display:"flex",alignItems:"center",gap:10,marginBottom:20,flexWrap:"wrap"},children:[s.jsx("input",{type:"text",className:"lr-search",value:l,onChange:x=>o(x.target.value),placeholder:"Search papers across all 4 tiers — author, journal, variant, model, sample, finding…",style:{flex:1,minWidth:240,fontSize:13,padding:"8px 12px",border:"1px solid #c5d3e2",borderRadius:6,background:"#fff",color:"#2a2622",fontFamily:"inherit"}}),s.jsx("span",{className:"lr-search-info",style:{fontSize:12,color:"#888",minWidth:140,whiteSpace:"nowrap"},children:u?`${p} ${p===1?"match":"matches"} across ${h} ${h===1?"tier":"tiers"}`:""})]}),Vm.map(x=>{const y=f[x.key],w=lu(n,x.scoreField),S=lu(n,x.studiesField)||i.filter(k=>k.tier===x.key).length,_=u&&y.length?{open:!0}:{};return s.jsxs("details",{className:"lr-tier",style:O2,..._,children:[s.jsxs("summary",{style:Wg,children:[s.jsxs("span",{style:{background:"#e8eff6",color:"#0561b5",borderRadius:6,padding:"2px 10px",fontSize:12,fontWeight:700,textTransform:"uppercase",letterSpacing:".4px"},children:["Tier ",x.number]}),x.title,s.jsxs("span",{style:{marginLeft:"auto",fontSize:12,color:"#888",fontWeight:400},children:[qr(S,"study")," · Score: ",w,"/2"]})]}),s.jsxs("div",{style:{padding:"20px 24px"},children:[Lr(n,x.narrativeField)?s.jsx("p",{style:{fontSize:13,color:"#555",marginBottom:16,lineHeight:1.6},children:Lr(n,x.narrativeField)}):null,s.jsx(V2,{definition:x,analyses:y}),Lr(n,x.interpretationField)?s.jsxs("p",{style:{fontSize:13,color:"#888",marginTop:12,lineHeight:1.5},children:[s.jsx("strong",{children:"Interpretation:"})," ",Lr(n,x.interpretationField)]}):null]})]},x.key)}),s.jsxs("div",{style:{marginTop:24,borderTop:"1px solid #e3e1d8",paddingTop:24},children:[s.jsxs(su,{title:"Therapeutic Direction",children:[s.jsxs("p",{style:{margin:"0 0 14px",fontSize:13,lineHeight:1.65,color:"#333"},children:[s.jsx("strong",{children:"Curated direction:"})," ",n.biomni_therapeutic_direction]}),n.biomni_direction_supporting?.length?s.jsxs("div",{style:{marginTop:10},children:[s.jsx("div",{style:{fontSize:13,fontWeight:600,color:"#468503",textTransform:"uppercase",letterSpacing:".4px",marginBottom:6},children:"Evidence supporting"}),s.jsx("ul",{style:{margin:"0 0 0 18px",padding:0,fontSize:13,lineHeight:1.6,color:"#333"},children:n.biomni_direction_supporting.map((x,y)=>s.jsx("li",{style:{marginBottom:6},children:x},y))})]}):null,n.biomni_direction_caution?.length?s.jsxs("div",{style:{marginTop:10},children:[s.jsx("div",{style:{fontSize:13,fontWeight:600,color:"#b26a00",textTransform:"uppercase",letterSpacing:".4px",marginBottom:6},children:"Caution & gaps"}),s.jsx("ul",{style:{margin:"0 0 0 18px",padding:0,fontSize:13,lineHeight:1.6,color:"#333"},children:n.biomni_direction_caution.map((x,y)=>s.jsx("li",{style:{marginBottom:6},children:x},y))})]}):null]}),s.jsxs(su,{title:"Publication Landscape",children:[s.jsx("p",{style:{margin:"0 0 10px",fontSize:13,color:"#555"},children:n.biomni_publication_landscape}),s.jsx(P2,{analyses:i})]}),s.jsxs(su,{title:"Methods Used for Search",children:[s.jsxs("p",{style:{margin:"0 0 10px",fontSize:13,color:"#555",lineHeight:1.6},children:["Papers from the MJFF-curated set are flagged with the green ",s.jsx("span",{style:{display:"inline-block",fontSize:11,padding:"1px 5px",borderRadius:3,background:"#E8F5E9",color:"#468503"},children:"MJFF"})," pill on the relevant rows in the tier tables above."]}),n.biomni_method_keywords?.length?s.jsxs("div",{style:{marginTop:12,fontSize:13,color:"#444"},children:[s.jsx("strong",{children:"Search keywords used"})," (broad → tier-specific):",s.jsx("ol",{style:{margin:"6px 0 0 20px",padding:0,color:"#555",lineHeight:1.7},children:n.biomni_method_keywords.map((x,y)=>s.jsx("li",{children:s.jsx("code",{style:{background:"#f3f5f8",padding:"1px 6px",borderRadius:3,fontSize:12},children:x})},y))})]}):null,s.jsx("p",{style:{marginTop:14,fontSize:12,color:"#888",lineHeight:1.55},children:"Each tier table above shows the top-ranked papers from this pool, ordered by MJFF curation and citation count. Reviews and meta-analyses, papers outside the PD context, and papers that do not substantively study the target were excluded."})]})]})]})]})}const Q2=Ug.filter(n=>n!=="summary");function Y2(n){const i=Jt(),l=Yr();E.useEffect(()=>{if(!n)return;const o=Q2.flatMap(S=>{const _=document.getElementById(S);if(!_)return[];const k=_.querySelector(":scope > .section-header")??_.querySelector(":scope > div:first-of-type"),D=_.querySelector(":scope > .section-body")??Array.from(_.children).slice(1).find(M=>M.tagName!=="SCRIPT");return k&&D?[{id:S,section:_,header:k,body:D}]:[]});if(!o.length)return;const u=(S,_)=>{S.body.style.display=_?"":"none",S.header.setAttribute("aria-expanded",String(_))},f=()=>o.forEach(S=>u(S,!1)),p=()=>(document.querySelector(".sticky-header")?.getBoundingClientRect().height??0)+8,h=S=>{requestAnimationFrame(()=>{const _=S.getBoundingClientRect(),k=Math.max(0,_.top+window.scrollY-p()),D=k-(document.documentElement.scrollHeight-window.innerHeight);D>0&&(document.documentElement.style.paddingBottom=`${Math.ceil(D+24)}px`),window.scrollTo({top:k,left:0,behavior:"auto"})})},m=S=>{if(!Du(S))return!1;const _=document.getElementById(S);if(!_)return!1;const k=o.find(D=>D.id===S);return document.documentElement.style.paddingBottom="",f(),k&&u(k,!0),h(k?.header??_),!0},x=[];o.forEach(S=>{const _=document.createElement("span");_.className="collapse-arrow",_.textContent="▸",S.header.appendChild(_),S.header.dataset.collapsible="1",S.header.style.cursor="pointer",S.header.setAttribute("role","button"),S.header.setAttribute("tabindex","0"),u(S,!1);const k=M=>{if(M.target?.closest("a, button, input, select, textarea"))return;const R=S.header.getAttribute("aria-expanded")==="true";document.documentElement.style.paddingBottom="",f(),R||(u(S,!0),h(S.header))},D=M=>{(M.key==="Enter"||M.key===" ")&&(M.preventDefault(),k(M))};S.header.addEventListener("click",k),S.header.addEventListener("keydown",D),x.push(()=>{S.header.removeEventListener("click",k),S.header.removeEventListener("keydown",D),_.remove()})});const y=S=>{const _=S.target?.closest('a[href^="#"]');if(!_)return;const k=_.getAttribute("href")?.replace(/^#/,"")??"";Du(k)&&(S.preventDefault(),i.hash!==`#${k}`&&l({hash:`#${k}`},{replace:!0}),m(k))},w=()=>{document.getElementById("back-to-top")?.classList.toggle("visible",window.scrollY>400),document.querySelector(".sticky-header")?.classList.toggle("scrolled",window.scrollY>180)};return document.addEventListener("click",y),window.addEventListener("scroll",w),w(),i.hash&&m(i.hash.replace(/^#/,"")),()=>{x.forEach(S=>S()),document.removeEventListener("click",y),window.removeEventListener("scroll",w),document.documentElement.style.paddingBottom=""}},[n,i.hash,l])}function X2(){const{slug:n=""}=Vu(),i=n.replace(/\.html$/i,""),{data:l}=cg({queryKey:["profile",i],queryFn:()=>Pg(i)});if(Y2(l),E.useEffect(()=>{document.title=Mg(l?`${l.target.display_name} | ${Cu}`:Cu)},[l]),!l)return s.jsx(nd,{message:`No target profile named "${i}".`});const o=Xg(l),{target:u,profile:f}=o;return s.jsxs(s.Fragment,{children:[s.jsx("style",{children:Lg}),s.jsx(e1,{target:u,profile:f,analyses:o.biomni_literature_analyses}),s.jsx(t1,{target:u,profile:f}),s.jsxs("div",{className:"content-area",children:[s.jsx(n1,{target:u,profile:f}),s.jsx(o2,{profile:f}),s.jsx(c2,{profile:f}),s.jsx(h2,{profile:f}),s.jsx(N2,{slug:i,target:u,profile:f,stats:o.gp2_summary_statistics,qtl:o.gp2_qtl_colocalizations}),s.jsx(R2,{target:u,profile:f,curations:o.literature_curations}),s.jsx(Z2,{profile:f,analyses:o.biomni_literature_analyses}),s.jsx(x2,{profile:f}),s.jsx(y2,{profile:f,rows:o.czi_cell_types}),s.jsx(_2,{target:u,profile:f}),s.jsx(S2,{profile:f,rows:o.industry_activities}),s.jsx(w2,{profile:f})]}),s.jsx("button",{id:"back-to-top",type:"button",title:"Back to top",onClick:()=>window.scrollTo({top:0,behavior:"smooth"}),children:"▲ Top"})]})}const $2=`/* Rendered once at the app root: font faces and the page-level loading, error, and not-found states. */

@font-face { font-family: "DieGrotesk"; src: url("/fonts/DieGrotesk-Regular.otf") format("opentype"); font-weight: 400; font-style: normal; font-display: swap; }
/* Die Grotesk has no bold face and browsers do not synthesise one; Inter supplies 600 and 700. */
@font-face { font-family: "DieGrotesk"; src: url("/fonts/inter-600.woff2") format("woff2"); font-weight: 600; font-style: normal; font-display: swap; }
@font-face { font-family: "DieGrotesk"; src: url("/fonts/inter-700.woff2") format("woff2"); font-weight: 700; font-style: normal; font-display: swap; }
@font-face { font-family: "Signifier"; src: url("/fonts/Signifier-Regular.otf") format("opentype"); font-weight: 400; font-style: normal; font-display: swap; }
@font-face { font-family: "Signifier"; src: url("/fonts/Signifier-RegularItalic.otf") format("opentype"); font-weight: 400; font-style: italic; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-300.woff2") format("woff2"); font-weight: 300; font-style: normal; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-400.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-500.woff2") format("woff2"); font-weight: 500; font-style: normal; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-600.woff2") format("woff2"); font-weight: 600; font-style: normal; font-display: swap; }
@font-face { font-family: "Inter"; src: url("/fonts/inter-700.woff2") format("woff2"); font-weight: 700; font-style: normal; font-display: swap; }

/* Generated profile markup names DM Sans and DM Serif Display; alias them onto the atlas faces. */
@font-face { font-family: "DM Sans"; src: url("/fonts/DieGrotesk-Regular.otf") format("opentype"); font-weight: 300 500; font-style: normal; font-display: swap; }
@font-face { font-family: "DM Sans"; src: url("/fonts/inter-600.woff2") format("woff2"); font-weight: 600; font-style: normal; font-display: swap; }
@font-face { font-family: "DM Sans"; src: url("/fonts/inter-700.woff2") format("woff2"); font-weight: 700; font-style: normal; font-display: swap; }
@font-face { font-family: "DM Serif Display"; src: url("/fonts/Signifier-Regular.otf") format("opentype"); font-weight: 400; font-style: normal; font-display: swap; }

.skeleton {
  display: block;
  border-radius: 6px;
  background: linear-gradient(90deg, #e9ebef 25%, #f3f4f6 50%, #e9ebef 75%);
  background-size: 200% 100%;
  animation: skeleton-shimmer 1.4s ease-in-out infinite;
}

@keyframes skeleton-shimmer {
  from { background-position: 200% 0; }
  to { background-position: -200% 0; }
}

@media (prefers-reduced-motion: reduce) {
  .skeleton { animation: none; }
}

.skeleton-title { width: 280px; height: 40px; margin: 6px 0 14px; }
.skeleton-line { width: 60%; height: 14px; margin-bottom: 10px; }
.skeleton-line.short { width: 35%; }
.skeleton-line.long { width: 85%; }
.skeleton-tag { display: inline-block; width: 120px; height: 26px; border-radius: 999px; }
.skeleton-card { height: 56px; border-radius: 10px; }
.skeleton-control { width: 160px; height: 32px; }
.skeleton-control.wide { width: 230px; }
.skeleton-table { width: 100%; max-width: var(--heatmap-width, 1034px); height: 520px; margin-top: 16px; border-radius: 8px; }

.page-state {
  min-height: 60vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 48px 24px;
  text-align: center;
  font-family: "DieGrotesk", "Inter", system-ui, sans-serif;
  font-size: 15px;
  color: #5b6472;
}

.page-state h1 {
  font-size: 20px;
  font-weight: 600;
  color: #1f2733;
}

.page-state p {
  max-width: 52ch;
  line-height: 1.5;
}

.page-state .page-state-detail {
  font-size: 12px;
  color: #8a94a3;
  word-break: break-word;
}

.page-state-actions {
  display: flex;
  align-items: center;
  gap: 16px;
}

.page-state button {
  padding: 6px 14px;
  border: 1px solid #c8d0db;
  border-radius: 6px;
  background: #fff;
  font: inherit;
  color: #1f2733;
  cursor: pointer;
}

.page-state a {
  color: #0279ee;
}
`;function K2(n){const[i,l]=E.useState(n);return E.useEffect(()=>{let o=!1;return f1(n).then(u=>{o||l(u)}).catch(()=>{o||l(n)}),()=>{o=!0}},[n]),i}function J2(n){if(/^\/(?:dashboard|2x2)\.html$/.test(n))return!0;const i=n.match(/^\/targets\/[A-Za-z0-9._-]+\.html(?:#([A-Za-z0-9-]+))?$/);return i!==null&&(!i[1]||Du(i[1]))}const W2=da({route:ln().refine(J2,"Unsupported app route").optional(),dashboards:Iu.optional(),dashboardPatch:H_.optional()}).strict().refine(({route:n,dashboards:i,dashboardPatch:l})=>!!(n??i??l),"App state cannot be empty");function I2(){const n=Jt(),i=Yr(),l=`${n.pathname}${n.search}${n.hash}`;return E.useEffect(()=>{if(!Ri())return;const o=window,u={get:()=>({route:l,dashboards:on.get()}),set:f=>{const p=W2.safeParse(f);if(!p.success)return!1;const{route:h,dashboards:m,dashboardPatch:x}=p.data,y=!!(m??x);return m&&on.set(m),x&&on.set(w=>q_(w,x)),h&&i(h,{replace:!0}),y?!0:"merge"},summary:()=>({view:l,title:document.title})};return o.__phyloAppState=u,()=>{o.__phyloAppState===u&&delete o.__phyloAppState}},[i,l]),null}function eS(){const{slug:n=""}=Vu();return s.jsx(E.Suspense,{fallback:s.jsx(r1,{}),children:s.jsx(X2,{})},n)}function tS(){const n=Jt(),i=ag(),l=K2($2);return E.useEffect(()=>d1(()=>{i.invalidateQueries()}),[i]),s.jsxs(s.Fragment,{children:[s.jsx("style",{children:l}),s.jsx(I2,{}),s.jsx(Yb,{children:({reset:o})=>s.jsx(V_,{resetKey:n.pathname,onReset:o,children:s.jsxs(Iv,{children:[s.jsx(Br,{path:"/",element:s.jsx(Wv,{to:"/dashboard.html",replace:!0})}),s.jsx(Br,{path:"/:dashboardView",element:s.jsx(E.Suspense,{fallback:s.jsx(Q_,{}),children:s.jsx(l2,{})})}),s.jsx(Br,{path:"/targets/:slug",element:s.jsx(eS,{})}),s.jsx(Br,{path:"*",element:s.jsx(nd,{message:"Page not found."})})]})})})]})}const nS=new qb({defaultOptions:{queries:{staleTime:1/0,gcTime:1/0,retry:!1}}}),Qm=s.jsx(Pb,{client:nS,children:s.jsx(tS,{})});sv.createRoot(document.getElementById("root")).render(Ri()?s.jsx(Jv,{initialEntries:["/dashboard.html"],children:Qm}):s.jsx(S0,{children:Qm}));
