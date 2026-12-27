import { $t, $T, isPortuguese, dateLocale, setLanguage, applyLanguage, historyText } from "./i18n.js?v=77";
import { createAuthClient } from "https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle";

const NEON_AUTH_URL="https://ep-lively-breeze-acpy4xfq.neonauth.sa-east-1.aws.neon.tech/neondb/auth";
const authClient=createAuthClient(NEON_AUTH_URL);
applyLanguage();
let authSession=null;
let deferredInstallPrompt=null;
const isStandalone=()=>window.matchMedia?.("(display-mode: standalone)")?.matches||window.navigator.standalone===true;
window.addEventListener("beforeinstallprompt",event=>{
  event.preventDefault();
  deferredInstallPrompt=event;
});
window.addEventListener("appinstalled",()=>{deferredInstallPrompt=null;});

function uid(){return 'id-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10)}
const STORAGE_KEY="cattleRecordsPrototypeV2";
const API_BASE="https://cattle-records-api.greenbridge.workers.dev";
const initialData={farmName:"",idLabel:"brand",currentUser:"",cows:[],notes:[]};
let state=loadState();
if(!Array.isArray(state.owners))state.owners=[];
let view={page:"login",cowId:null,ownerFilter:"",search:"",listId:null,pastureNoteId:null,cowReturnPage:"cattle",cowReturnListId:null,cattleScrollTop:0};
let pendingPhoto=null;
let cowLists=[];
let cowListsLoaded=false;
let cowListsError="";
let cowListsSyncInFlight=null;
let activityEntries=[];
let activityLoaded=false;
let activityError="";
let activitySyncInFlight=null;
let adminAccess=null;
let farmMembers=[];
let farmInvites=[];
let farmMembersCurrentUserId="";
let adminLoaded=false;
let adminError="";
let adminSyncInFlight=null;
let inviteAuthMode="signup";
const AUTO_SYNC_MS=10000;
let autoSyncInFlight=false;
const chatPhotoUrls=new Map();
const chatPhotoLoads=new Map();
const app=document.getElementById("app"),modalRoot=document.getElementById("modalRoot");
function loadState(){try{const raw=localStorage.getItem(STORAGE_KEY);if(raw)return JSON.parse(raw)}catch{}return JSON.parse(JSON.stringify(initialData))}
function saveState(){localStorage.setItem(STORAGE_KEY,JSON.stringify(state))}
let cattleSyncInFlight=null;
let ownersSyncInFlight=null;
async function syncOwnersFromNeon({rerender=false}={}){
  if(ownersSyncInFlight)return ownersSyncInFlight;
  ownersSyncInFlight=(async()=>{
    try{
      const response=await apiFetch("/api/owners",{headers:{Accept:"application/json"},cache:"no-store"});
      const data=await response.json();
      if(!response.ok||!data.ok||!Array.isArray(data.owners))throw new Error(data.error||data.message||$t("Could not load owners"));
      state.owners=data.owners.map(o=>({id:o.id,name:String(o.name)}));
      saveState();
      if(rerender&&view.page!=="login")render();
      return true;
    }catch(err){console.error("Could not sync owners from Neon",err);return false}
    finally{ownersSyncInFlight=null}
  })();
  return ownersSyncInFlight;
}
function ownerById(id){return state.owners.find(o=>String(o.id)===String(id))||null}
async function ensureOwnerByName(name){
  const clean=String(name||"").trim();
  if(!clean)return null;
  let owner=state.owners.find(o=>o.name.toLowerCase()===clean.toLowerCase());
  if(owner)return owner;
  const response=await apiFetch("/api/owners",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:clean})});
  const data=await response.json();
  if(response.status===409){await syncOwnersFromNeon();return state.owners.find(o=>o.name.toLowerCase()===clean.toLowerCase())||null}
  if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not save owner"));
  owner={id:data.owner.id,name:String(data.owner.name)};state.owners.push(owner);saveState();return owner;
}
async function syncCowsFromNeon({rerender=true}={}){
  if(cattleSyncInFlight)return cattleSyncInFlight;
  cattleSyncInFlight=(async()=>{
    try{
      await syncOwnersFromNeon();
      const [cowsResponse,calvesResponse]=await Promise.all([
        apiFetch("/api/cows",{headers:{Accept:"application/json"},cache:"no-store"}),
        apiFetch("/api/calves",{headers:{Accept:"application/json"},cache:"no-store"})
      ]);
      const [cowsData,calvesData]=await Promise.all([cowsResponse.json(),calvesResponse.json()]);
      if(!cowsResponse.ok||!cowsData.ok||!Array.isArray(cowsData.cows))throw new Error(cowsData.error||cowsData.message||$t("Could not load cattle"));
      if(!calvesResponse.ok||!calvesData.ok||!Array.isArray(calvesData.calves))throw new Error(calvesData.error||calvesData.message||$t("Could not load calves"));
      const localById=new Map(state.cows.map(c=>[String(c.id),c]));
      const localByBrand=new Map(state.cows.map(c=>[String(c.brand).trim().toLowerCase(),c]));
      const calvesByCow=new Map();
      for(const dbCalf of calvesData.calves){
        const key=String(dbCalf.cow_id);
        if(!calvesByCow.has(key))calvesByCow.set(key,[]);
        calvesByCow.get(key).push({
          id:dbCalf.id,
          month:Number(dbCalf.birth_month),
          year:Number(dbCalf.birth_year),
          gender:appGender(dbCalf.gender),
          color:dbCalf.color||"",
          dead:Boolean(dbCalf.is_dead),
          notes:dbCalf.notes||"",
          createdBy:dbCalf.created_by||"",
          createdAt:dbCalf.created_at||null,
          updatedAt:dbCalf.updated_at||null
        });
      }
      state.cows=cowsData.cows.map(dbCow=>{
        const local=localById.get(String(dbCow.id))||localByBrand.get(String(dbCow.brand_number).trim().toLowerCase());
        return{
          id:dbCow.id,
          brand:String(dbCow.brand_number),
          ownerId:dbCow.owner_id||null,
          owner:ownerById(dbCow.owner_id)?.name||"",
          calves:calvesByCow.get(String(dbCow.id))||[],
          notes:dbCow.notes??local?.notes??"",
          createdBy:dbCow.created_by||local?.createdBy||"",
          createdAt:dbCow.created_at||local?.createdAt||null,
          updatedAt:dbCow.updated_at||local?.updatedAt||null
        };
      });
      saveState();
      if(rerender&&view.page!=="login")render();
      return true;
    }catch(err){
      console.error("Could not sync cattle from Neon",err);
      return false;
    }finally{cattleSyncInFlight=null}
  })();
  return cattleSyncInFlight;
}
// Stay signed in: after a normal sign-in the server gives this phone a device
// login token. While it is here the app uses it instead of the Neon Auth
// session, which can run out after some days without using the app.
const DEVICE_LOGIN_KEY="cattleRecordsDeviceLogin";
let deviceLoginRequest=null;
function getDeviceLogin(){
  try{
    const d=JSON.parse(localStorage.getItem(DEVICE_LOGIN_KEY)||"null");
    return d&&typeof d.token==="string"&&d.userId?d:null;
  }catch{return null}
}
function clearDeviceLogin(){try{localStorage.removeItem(DEVICE_LOGIN_KEY)}catch{}}
function deviceSession(d){return{user:{id:d.userId,name:d.name||"",email:d.email||""},session:{token:null},device:true}}
function ensureDeviceLogin(session){
  if(!session?.user||session.device||deviceLoginRequest)return;
  const existing=getDeviceLogin();
  if(existing&&existing.userId===String(session.user.id))return;
  deviceLoginRequest=(async()=>{
    try{
      const token=session?.session?.token;
      if(!token)return;
      const response=await fetch(`${API_BASE}/api/device-login`,{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json",Authorization:$T`Bearer ${token}`},body:JSON.stringify({device_label:navigator.userAgent.slice(0,120)})});
      const data=await response.json().catch(()=>({}));
      if(response.ok&&data.ok&&data.token){
        localStorage.setItem(DEVICE_LOGIN_KEY,JSON.stringify({token:data.token,userId:String(session.user.id),name:session.user.name||data.user?.name||"",email:session.user.email||data.user?.email||""}));
      }
    }catch(err){console.warn("Could not save stay-signed-in login",err)}
    finally{deviceLoginRequest=null}
  })();
}
async function getAuthSession(){
  const device=getDeviceLogin();
  if(device)return deviceSession(device);
  let result;
  try{result=await authClient.getSession();}
  catch(err){throw new Error($T`SESSION CHECK failed: ${err?.message||err}`);}
  if(result?.error)throw new Error($T`SESSION CHECK failed: ${result.error.message||$t("Could not read authentication session")}`);
  return result?.data||null;
}
function authHeaderFor(session,token){
  if(session?.device){const d=getDeviceLogin();if(d)return $T`Device ${d.token}`}
  return $T`Bearer ${token}`;
}
async function getAuthToken(session=null){
  // Neon Auth injects the signed JWT into data.session.token on getSession().
  // Reuse that session instead of making a second JWT endpoint request.
  let current=session;
  if(!current){
    try{current=await getAuthSession();}
    catch(err){throw new Error($T`JWT SESSION READ failed: ${err?.message||err}`);}
  }
  if(current?.device)return "device";
  const token=current?.session?.token;
  if(!(typeof token==="string"&&token.trim())){
    throw new Error($t("JWT SESSION TOKEN missing: signed-in session has no session.token."));
  }
  return token.trim();
}
async function refreshAuthSession(){
  const fresh=await getAuthSession();
  if(!fresh?.user)throw new Error($t("Your sign-in session has expired. Please sign in again."));
  authSession=fresh;
  return fresh;
}
async function apiFetch(path,options={}){
  // Always ask Neon Auth for the current session before an API request.
  // A long-open installed PWA can otherwise keep using an expired JWT even
  // though Neon Auth still has a valid refresh session.
  let session=await refreshAuthSession();
  let token=await getAuthToken(session);
  const makeRequest=async authToken=>{
    const headers=new Headers(options.headers||{});
    headers.set("Authorization",authHeaderFor(session,authToken));
    if(!headers.has("Accept"))headers.set("Accept","application/json");
    return fetch(`${API_BASE}${path}`,{...options,headers});
  };

  let response=await makeRequest(token);
  if(response.status===401&&session?.device){
    // This phone's stay-signed-in login was removed (logged out elsewhere or
    // removed from the farm). Fall back to the normal sign-in session.
    clearDeviceLogin();
  }
  if(response.status===401){
    // The token may have expired between loading the app and this request.
    // Re-read/refresh the session and retry once automatically.
    session=await refreshAuthSession();
    token=await getAuthToken(session);
    response=await makeRequest(token);
  }
  return response;
}

async function publicApiFetch(path,options={}){
  const headers=new Headers(options.headers||{});
  if(!headers.has("Accept"))headers.set("Accept","application/json");
  return fetch(`${API_BASE}${path}`,{...options,headers});
}
async function syncCowListsFromNeon({rerender=false}={}){
  if(cowListsSyncInFlight)return cowListsSyncInFlight;
  cowListsError="";
  cowListsSyncInFlight=(async()=>{
    try{
      const response=await apiFetch("/api/lists",{headers:{Accept:"application/json"},cache:"no-store"});
      const data=await response.json();
      if(!response.ok||!data.ok||!Array.isArray(data.lists))throw new Error(data.error||data.message||$t("Could not load lists"));
      cowLists=data.lists.map(list=>({
        id:list.id,
        name:String(list.name||$t("Untitled list")),
        createdBy:list.created_by||null,
        createdByName:list.created_by_name||"",
        createdAt:list.created_at||null,
        updatedAt:list.updated_at||null,
        cows:Array.isArray(list.cows)?list.cows.map(item=>({
          cowId:item.cow_id,
          brand:String(item.brand_number||""),
          addedBy:item.added_by||null,
          addedByName:item.added_by_name||"",
          addedAt:item.added_at||null
        })):[]
      }));
      cowListsLoaded=true;
      cowListsError="";
      if(rerender&&["lists","listDetail"].includes(view.page))render();
      return true;
    }catch(err){
      console.error("Could not sync cow lists from Neon",err);
      cowListsLoaded=true;
      cowListsError=err?.message||$t("Could not load lists");
      if(rerender&&["lists","listDetail"].includes(view.page))render();
      return false;
    }finally{cowListsSyncInFlight=null}
  })();
  return cowListsSyncInFlight;
}
function cowListById(id){return cowLists.find(list=>String(list.id)===String(id))||null}
async function createCowList(name){
  const clean=String(name||"").trim();
  if(!clean)throw new Error($t("List name is required"));
  const response=await apiFetch("/api/lists",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:clean})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not create list"));
  await syncCowListsFromNeon({rerender:false});
  return cowListById(data.list?.id)||data.list;
}
async function addCowToList(listId,cowId){
  const response=await apiFetch(`/api/lists/${encodeURIComponent(listId)}/cows`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({cow_id:cowId})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not add cow to list"));
  await syncCowListsFromNeon({rerender:false});
  return data;
}
let farmAccessStatus=0;
async function verifyFarmAccess(){
  farmAccessStatus=0;
  try{
    const response=await apiFetch("/api/owners",{cache:"no-store"});
    const data=await response.json().catch(()=>({}));
    farmAccessStatus=response.status;
    if(response.ok&&data.ok)return true;
    if(response.status===401||response.status===403)return false;
    throw new Error(data.error||data.message||$t("Could not verify farm access"));
  }catch(err){
    if(String(err?.message||"").includes("No farm access"))return false;
    throw err;
  }
}
async function probeAdminAccess(){
  await syncFarmInfo();
  try{
    const response=await apiFetch("/api/members",{cache:"no-store"});
    const data=await response.json().catch(()=>({}));
    if(response.status===403){adminAccess=false;farmMembers=[];farmMembersCurrentUserId="";return false}
    if(!response.ok||!data.ok||!Array.isArray(data.members))throw new Error(data.error||data.message||$t("Could not check admin access"));
    adminAccess=true;
    farmMembers=data.members;
    farmMembersCurrentUserId=String(data.current_user_id||"");
    return true;
  }catch(err){
    console.error("Could not check admin access",err);
    adminAccess=null;
    return false;
  }
}
async function syncAdminFromNeon({rerender=true}={}){
  if(adminSyncInFlight)return adminSyncInFlight;
  adminError="";
  adminSyncInFlight=(async()=>{
    try{
      const membersResponse=await apiFetch("/api/members",{cache:"no-store"});
      const membersData=await membersResponse.json().catch(()=>({}));
      if(membersResponse.status===403){
        adminAccess=false;adminLoaded=true;farmMembers=[];farmInvites=[];
        throw new Error($t("Admin access required"));
      }
      if(!membersResponse.ok||!membersData.ok||!Array.isArray(membersData.members))throw new Error(membersData.error||membersData.message||$t("Could not load farm users"));
      const invitesResponse=await apiFetch("/api/invites",{cache:"no-store"});
      const invitesData=await invitesResponse.json().catch(()=>({}));
      if(!invitesResponse.ok||!invitesData.ok||!Array.isArray(invitesData.invites))throw new Error(invitesData.error||invitesData.message||$t("Could not load invites"));
      adminAccess=true;
      farmMembers=membersData.members;
      farmMembersCurrentUserId=String(membersData.current_user_id||"");
      farmInvites=invitesData.invites;
      const reportsResponse=await apiFetch("/api/reports",{cache:"no-store"});
      const reportsData=await reportsResponse.json().catch(()=>({}));
      farmReports=reportsResponse.ok&&Array.isArray(reportsData.reports)?reportsData.reports:[];
      adminLoaded=true;
      adminError="";
      if(rerender&&view.page==="adminUsers")renderAdminUsers();
      return true;
    }catch(err){
      console.error("Could not sync farm users",err);
      adminLoaded=true;
      adminError=err?.message||$t("Could not load farm users");
      if(rerender&&view.page==="adminUsers")renderAdminUsers();
      return false;
    }finally{adminSyncInFlight=null}
  })();
  return adminSyncInFlight;
}
function makeInviteUrl(token){
  const url=new URL(window.location.href);
  url.search="";
  url.hash="";
  url.searchParams.set("invite",String(token||""));
  return url.toString();
}
function clearInviteFromUrl(){
  const url=new URL(window.location.href);
  url.searchParams.delete("invite");
  const clean=url.pathname+(url.searchParams.toString()?`?${url.searchParams}`:"")+url.hash;
  history.replaceState({},"",clean);
}
async function copyText(text){
  if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);return}
  const area=document.createElement("textarea");
  area.value=text;area.setAttribute("readonly","");area.style.position="fixed";area.style.opacity="0";
  document.body.appendChild(area);area.select();document.execCommand("copy");area.remove();
}
async function shareInviteLink(token,farmName=state.farmName){
  const url=makeInviteUrl(token);
  const shareData={title:$T`Join ${farmName||$t("our farm")}`,text:$T`Join ${farmName||$t("our farm")} in Cattle Records.`,url};
  if(navigator.share){
    try{await navigator.share(shareData);return "shared"}
    catch(err){if(err?.name==="AbortError")return "cancelled"}
  }
  await copyText(url);
  return "copied";
}
async function syncActivityFromNeon({rerender=true}={}){
  if(activitySyncInFlight)return activitySyncInFlight;
  activityError="";
  activitySyncInFlight=(async()=>{
    try{
      const response=await apiFetch("/api/activity",{headers:{Accept:"application/json"},cache:"no-store"});
      const data=await response.json();
      if(!response.ok||!data.ok||!Array.isArray(data.activity))throw new Error(data.error||data.message||$t("Could not load activity"));
      activityEntries=data.activity.map(item=>({
        id:item.id,
        user:item.display_name||$t("User"),
        entityType:item.entity_type||"record",
        entityId:item.entity_id||null,
        action:item.action||"updated",
        description:item.description||$t("Farm record changed"),
        details:item.details||null,
        createdAt:item.created_at
      }));
      activityLoaded=true;
      activityError="";
      if(rerender&&view.page==="activity")renderActivity();
      return true;
    }catch(err){
      console.error("Could not sync activity from Neon",err);
      activityLoaded=true;
      activityError=err?.message||$t("Could not load activity");
      if(rerender&&view.page==="activity")renderActivity();
      return false;
    }finally{activitySyncInFlight=null}
  })();
  return activitySyncInFlight;
}
function releaseChatPhotoUrl(messageId){
  const id=String(messageId);
  const url=chatPhotoUrls.get(id);
  if(url){
    URL.revokeObjectURL(url);
    chatPhotoUrls.delete(id);
  }
  chatPhotoLoads.delete(id);
}
async function getChatPhotoUrl(messageId){
  const id=String(messageId);
  if(chatPhotoUrls.has(id))return chatPhotoUrls.get(id);
  if(chatPhotoLoads.has(id))return chatPhotoLoads.get(id);
  const load=(async()=>{
    const response=await apiFetch(`/api/media/${encodeURIComponent(id)}`,{cache:"no-store"});
    if(!response.ok){
      let detail=$t("Could not load photo");
      try{const data=await response.json();detail=data.error||data.message||detail}catch{}
      throw new Error(detail);
    }
    const blob=await response.blob();
    const url=URL.createObjectURL(blob);
    chatPhotoUrls.set(id,url);
    return url;
  })();
  chatPhotoLoads.set(id,load);
  try{return await load}
  finally{chatPhotoLoads.delete(id)}
}
function hydrateChatPhotos(root=document){
  root.querySelectorAll("img[data-chat-media-id]").forEach(img=>{
    const id=img.dataset.chatMediaId;
    if(!id||img.dataset.loaded==="1")return;
    img.dataset.loaded="loading";
    getChatPhotoUrl(id).then(url=>{
      if(!img.isConnected)return;
      img.src=url;
      img.hidden=false;
      img.dataset.loaded="1";
      const wrap=img.closest("[data-photo-shell]");
      wrap?.classList.add("photo-ready");
    }).catch(err=>{
      console.error("Could not load chat photo",err);
      if(!img.isConnected)return;
      img.dataset.loaded="error";
      const wrap=img.closest("[data-photo-shell]");
      if(wrap){
        wrap.classList.add("photo-error");
        const loading=wrap.querySelector(".chat-photo-loading");
        if(loading)loading.textContent=$t("Photo unavailable");
      }
    });
  });
}
async function prepareChatPhoto(file){
  if(!file||!String(file.type||"").startsWith("image/"))throw new Error($t("Please choose an image."));
  const allowed=new Set(["image/jpeg","image/png","image/webp"]);
  const maxBytes=8*1024*1024;
  const maxDimension=1800;
  const makeBitmap=async()=>{
    try{return await createImageBitmap(file,{imageOrientation:"from-image"})}
    catch{return await createImageBitmap(file)}
  };
  try{
    const bitmap=await makeBitmap();
    const scale=Math.min(1,maxDimension/Math.max(bitmap.width,bitmap.height));
    const width=Math.max(1,Math.round(bitmap.width*scale));
    const height=Math.max(1,Math.round(bitmap.height*scale));
    const canvas=document.createElement("canvas");
    canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext("2d",{alpha:false});
    ctx.drawImage(bitmap,0,0,width,height);
    bitmap.close?.();
    const toJpeg=quality=>new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error($t("Could not prepare photo"))),"image/jpeg",quality));
    let blob=await toJpeg(.82);
    if(blob.size>maxBytes)blob=await toJpeg(.68);
    if(blob.size>maxBytes)throw new Error($t("Photo is still larger than 8 MB after compression."));
    if(allowed.has(file.type)&&file.size<=maxBytes&&file.size<=blob.size)return file;
    return new File([blob],`farm-photo-${Date.now()}.jpg`,{type:"image/jpeg"});
  }catch(err){
    if(allowed.has(file.type)&&file.size>0&&file.size<=maxBytes)return file;
    throw new Error(err?.message||$t("This image format could not be prepared. Try a JPEG, PNG, or WebP photo."));
  }
}
function authDisplayName(session){
  return String(session?.user?.name||session?.user?.email||"").trim();
}
async function testWorkerAuth(session=null){
  if(!session)session=await getAuthSession();
  const token=await getAuthToken(session);
  if(!token)throw new Error($t("Neon Auth did not return a JWT for this session."));
  let response;
  try{
    response=await fetch(`${API_BASE}/auth-test`,{
      headers:{Accept:"application/json",Authorization:authHeaderFor(session,token)},
      cache:"no-store"
    });
  }catch(err){throw new Error($T`WORKER /auth-test failed to connect: ${err?.message||err}`);}
  const data=await response.json().catch(()=>({}));
  if(response.status===401&&session?.device){
    clearDeviceLogin();
    const err=new Error($t("This phone was signed out. Please sign in again."));
    err.deviceRevoked=true;
    throw err;
  }
  if(!response.ok||!data.ok)throw new Error($T`WORKER /auth-test returned HTTP ${response.status}: ${data.error||data.message||$t("No error message")}`);
  return data;
}

function renderInviteLoading(){
  usePage($T`<main class="screen auth-screen"><section class="auth-card auth-loading-card"><img class="auth-logo" src="icon-192.png" alt="" width="64" height="64"><p class="eyebrow">Cattle Records</p><h1>Opening invitation…</h1><p class="muted">Checking your farm invitation.</p><div class="auth-loading-dots" aria-label="Loading"><span></span><span></span><span></span></div></section></main>`);
}
async function loadInviteInfo(token){
  const response=await publicApiFetch(`/invite-info?token=${encodeURIComponent(token)}`,{cache:"no-store"});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok||!data.invite)throw new Error(data.error||data.message||$t("Could not open this invitation"));
  return data.invite;
}
function renderInviteError(message){
  usePage($T`<main class="screen auth-screen"><section class="auth-card invite-card"><img class="auth-logo" src="icon-192.png" alt="" width="64" height="64"><p class="eyebrow">Cattle Records</p><h1>Invitation unavailable</h1><p class="auth-error">${esc($t(message)||$t("This invitation could not be opened."))}</p><button class="primary invite-full-btn" id="inviteGoLogin" type="button">Go to sign in</button></section></main>`);
  document.getElementById("inviteGoLogin").onclick=async()=>{try{clearDeviceLogin();await authClient.signOut()}catch{}authSession=null;clearInviteFromUrl();view.page="login";render()};
}
async function cancelInviteFlow(){
  clearInviteFromUrl();
  if(authSession?.user){
    try{
      if(await verifyFarmAccess()){
        await probeAdminAccess();
        view.page="home";
        render();
        syncCowsFromNeon();
        syncMessagesFromNeon({rerender:false});
        return;
      }
    }catch(err){console.warn("Could not verify farm access while cancelling invite",err)}
    try{clearDeviceLogin();await authClient.signOut()}catch{}
  }
  authSession=null;
  state.currentUser="";
  saveState();
  view.page="login";
  render();
}
function renderInviteJoin(token,info,message="",isError=false){
  const roleLabel=String(info?.role||"member").toLowerCase()==="admin"?$t("Admin"):$t("Member");
  usePage($T`<main class="screen auth-screen"><section class="auth-card invite-card"><img class="auth-logo" src="icon-192.png" alt="" width="64" height="64"><p class="eyebrow">Farm invitation</p><h1>Join ${esc(info?.farm_name||$t("farm"))}</h1><p class="muted">You are signed in as <strong>${esc(authDisplayName(authSession)||state.currentUser||$t("your account"))}</strong>.</p><div class="invite-role"><span>Access</span><strong>${roleLabel}</strong></div>${message?`<p class="${isError?"auth-error":"auth-success"}">${esc($t(message))}</p>`:""}<form class="stack" id="inviteJoinForm"><label><span>Your name in the farm</span><input id="inviteDisplayName" maxlength="100" required value="${attr(authDisplayName(authSession)||state.currentUser||"")}" placeholder="Your name"></label>${termsCheckHtml()}<button class="primary" id="inviteJoinBtn" type="submit">Join farm</button><button class="auth-link" id="inviteCancelBtn" type="button">Not now</button></form></section></main>`);
  document.getElementById("inviteCancelBtn").onclick=cancelInviteFlow;
  document.getElementById("inviteJoinForm").onsubmit=async e=>{
    e.preventDefault();
    const name=document.getElementById("inviteDisplayName").value.trim();
    const btn=document.getElementById("inviteJoinBtn");
    btn.disabled=true;btn.textContent=$t("Joining…");
    await acceptFarmInvite(token,info,name);
  };
}
function renderInviteAuth(token,info,message="",isError=false){
  const signup=inviteAuthMode!=="signin";
  const roleLabel=String(info?.role||"member").toLowerCase()==="admin"?$t("Admin"):$t("Member");
  usePage($T`<main class="screen auth-screen"><section class="auth-card invite-card"><img class="auth-logo" src="icon-192.png" alt="" width="64" height="64"><p class="eyebrow">Farm invitation</p><h1>Join ${esc(info?.farm_name||$t("farm"))}</h1><p class="muted">Create your own Cattle Records login, then this invitation will add you to the farm.</p><div class="invite-role"><span>Access</span><strong>${roleLabel}</strong></div>${message?`<p class="${isError?"auth-error":"auth-success"}">${esc($t(message))}</p>`:""}${signup?$T`<form class="stack" id="inviteSignupForm"><label><span>Name</span><input id="inviteName" maxlength="100" autocomplete="name" required placeholder="Your name"></label><label><span>Email</span><input id="inviteEmail" type="email" inputmode="email" autocomplete="email" required placeholder="you@example.com"></label><label><span>Password</span><input id="invitePassword" type="password" minlength="8" maxlength="128" autocomplete="new-password" required placeholder="At least 8 characters"></label><label><span>Confirm password</span><input id="invitePasswordConfirm" type="password" minlength="8" maxlength="128" autocomplete="new-password" required placeholder="Repeat password"></label>${termsCheckHtml()}<button class="primary" id="inviteSignupBtn" type="submit">Create account & join</button><button class="auth-link" id="switchInviteMode" type="button">Already have an account? Sign in</button></form>`:$T`<form class="stack" id="inviteSigninForm"><label><span>Email</span><input id="inviteEmail" type="email" inputmode="email" autocomplete="email" required placeholder="you@example.com"></label><label><span>Password</span><input id="invitePassword" type="password" autocomplete="current-password" required placeholder="Password"></label><button class="primary" id="inviteSigninBtn" type="submit">Sign in</button><button class="auth-link" id="switchInviteMode" type="button">Need an account? Create one</button></form>`}<button class="invite-cancel-link" id="inviteCancelBtn" type="button">Cancel invitation</button></section></main>`);
  document.getElementById("inviteCancelBtn").onclick=()=>{clearInviteFromUrl();view.page="login";render()};
  document.getElementById("switchInviteMode").onclick=()=>{inviteAuthMode=signup?"signin":"signup";renderInviteAuth(token,info)};
  if(signup){
    document.getElementById("inviteSignupForm").onsubmit=async e=>{
      e.preventDefault();
      const name=document.getElementById("inviteName").value.trim();
      const email=document.getElementById("inviteEmail").value.trim();
      const password=document.getElementById("invitePassword").value;
      const confirmPassword=document.getElementById("invitePasswordConfirm").value;
      if(password!==confirmPassword){renderInviteAuth(token,info,$t("The two passwords do not match."),true);return}
      const btn=document.getElementById("inviteSignupBtn");btn.disabled=true;btn.textContent=$t("Creating account…");
      try{
        const result=await authClient.signUp.email({name,email,password});
        if(result?.error)throw new Error(result.error.message||$t("Could not create account"));
        const session=await getAuthSession();
        if(!session?.user){
          inviteAuthMode="signin";
          renderInviteAuth(token,info,$t("Account created. Sign in to finish joining the farm."),false);
          return;
        }
        authSession=session;adoptLocalDataFor(session);state.currentUser=authDisplayName(session)||name;saveState();
        await acceptFarmInvite(token,info,name);
      }catch(err){renderInviteAuth(token,info,err?.message||$t("Could not create account"),true)}
    };
  }else{
    document.getElementById("inviteSigninForm").onsubmit=async e=>{
      e.preventDefault();
      const email=document.getElementById("inviteEmail").value.trim();
      const password=document.getElementById("invitePassword").value;
      const btn=document.getElementById("inviteSigninBtn");btn.disabled=true;btn.textContent=$t("Signing in…");
      try{
        const result=await authClient.signIn.email({email,password,rememberMe:true});
        if(result?.error)throw new Error(result.error.message||$t("Could not sign in"));
        const session=await getAuthSession();
        if(!session?.user)throw new Error($t("Sign in succeeded but no saved session was returned."));
        authSession=session;adoptLocalDataFor(session);state.currentUser=authDisplayName(session);saveState();
        renderInviteJoin(token,info);
      }catch(err){renderInviteAuth(token,info,err?.message||$t("Could not sign in"),true)}
    };
  }
}
async function acceptFarmInvite(token,info,displayName){
  try{
    const response=await apiFetch("/invite-accept",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token,display_name:displayName,accept_terms:true})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not join farm"));
    if(data.member?.display_name)state.currentUser=data.member.display_name;
    state.farmName=data.farm_name||info?.farm_name||state.farmName;
    saveState();
    clearInviteFromUrl();
    adoptLocalDataFor(authSession);
    if(data.member?.display_name)state.currentUser=data.member.display_name;
    adminAccess=null;adminLoaded=false;farmMembers=[];farmInvites=[];
    await probeAdminAccess();
    let pendingChat=false;
    try{pendingChat=sessionStorage.getItem("openFarmChatAfterLogin")==="1";if(pendingChat)sessionStorage.removeItem("openFarmChatAfterLogin")}catch{}
    view.page=pendingChat?"chat":"home";
    render();
    if(view.page==="chat"){syncMessagesFromNeon()}else{syncCowsFromNeon();syncMessagesFromNeon({rerender:false})}
  }catch(err){
    renderInviteJoin(token,info,err?.message||$t("Could not join farm"),true);
  }
}
async function bootstrapInvite(token){
  renderInviteLoading();
  try{
    const info=await loadInviteInfo(token);
    let session=null;
    try{session=await getAuthSession()}catch(err){console.warn("Invite session check failed",err)}
    if(session?.user){
      authSession=session;adoptLocalDataFor(session);state.currentUser=authDisplayName(session);saveState();
      renderInviteJoin(token,info);
    }else{
      authSession=null;inviteAuthMode="signup";renderInviteAuth(token,info);
    }
  }catch(err){renderInviteError(err?.message||$t("This invitation could not be opened"))}
}
async function bootstrapAuth(){
  const url=new URL(window.location.href);
  const inviteToken=String(url.searchParams.get("invite")||"").trim();
  if(inviteToken){await bootstrapInvite(inviteToken);return;}
  const openTarget=String(url.searchParams.get("open")||"").trim().toLowerCase();
  if(url.searchParams.has("open")){url.searchParams.delete("open");history.replaceState({},"",url.pathname+(url.searchParams.toString()?`?${url.searchParams}`:"")+url.hash)}
  const resetToken=url.searchParams.get("token");
  const resetMode=url.searchParams.get("reset")==="1";
  const resetError=resetMode?url.searchParams.get("error"):null;
  if(resetToken){view.page="resetPassword";renderResetPassword(resetToken);return;}
  if(resetMode&&resetError){view.page="login";renderLogin($t("That password reset link has expired or was already used. Ask for a new one below."));return;}

  // Old OAuth/error query strings can remain in a bookmarked GitHub Pages URL.
  // They must never override a valid saved Neon Auth session on refresh.
  const staleAuthKeys=["error","error_description","code","state","reset"];
  let cleaned=false;
  for(const key of staleAuthKeys){if(url.searchParams.has(key)){url.searchParams.delete(key);cleaned=true;}}
  if(cleaned){
    const cleanUrl=url.pathname+(url.searchParams.toString()?`?${url.searchParams}`:"")+url.hash;
    history.replaceState({},"",cleanUrl);
  }

  renderAuthLoading();
  try{
    let session=await getAuthSession();
    if(session?.device){
      // Check the stay-signed-in login still works; if it was removed, fall
      // back to the normal sign-in session (or the login page).
      try{await testWorkerAuth(session)}
      catch(err){if(err.deviceRevoked)session=await getAuthSession();else throw err}
    }
    if(!session?.user){
      state.currentUser="";
      saveState();
      view.page="login";
      render();
      return;
    }
    await testWorkerAuth(session);
    authSession=session;
    if(!(await verifyFarmAccess())){
      if(farmAccessStatus===403){openCreateFarm(session);return}
      try{clearDeviceLogin();await authClient.signOut()}catch{}
      authSession=null;
      throw new Error($t("Please sign in again."));
    }
    adoptLocalDataFor(session);state.currentUser=authDisplayName(session);
    saveState();
    await probeAdminAccess();
    view.page="home";
    render();
    syncCowsFromNeon();
    syncMessagesFromNeon({rerender:false});
  }catch(err){
    console.error("Authentication startup check failed",err);
    if(isNetworkError(err)&&state.currentUser&&state.userId){
      // No signal (for example, out in the pasture). Open with the records
      // already saved on this phone and reconnect when the signal comes back.
      offlineMode=true;
      authSession=null;
      view.page=openTarget==="chat"?"chat":"home";
      render();
      return;
    }
    authSession=null;
    state.currentUser="";
    saveState();
    view.page="login";
    renderLogin(friendlyAuthError(err,$t("Please sign in again.")));
  }
}
function renderAuthLoading(){
  usePage($T`<main class="screen auth-screen"><section class="auth-card auth-loading-card"><img class="auth-logo" src="icon-192.png" alt="" width="64" height="64"><p class="eyebrow">Cattle Records</p><h1>Opening farm…</h1><p class="muted">Restoring your saved sign-in.</p><div class="auth-loading-dots" aria-label="Loading"><span></span><span></span><span></span></div></section></main>`);
}

function currentYear(){return new Date().getFullYear()}
function appGender(v){const g=String(v||"").trim().toLowerCase();if(g==="male"||g==="bull")return "Bull";if(g==="female"||g==="heifer")return "Heifer";return ""}
function monthName(m){return new Intl.DateTimeFormat(dateLocale(),{month:"short",timeZone:"UTC"}).format(new Date(Date.UTC(2020,m-1,1))).replace(".","")}
function fullMonthName(m){return new Intl.DateTimeFormat(dateLocale(),{month:"long",timeZone:"UTC"}).format(new Date(Date.UTC(2020,m-1,1)))}
function formatDateTime(iso){return new Intl.DateTimeFormat(dateLocale(),{year:"numeric",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}).format(new Date(iso))}
function shortDate(iso){const d=new Date(iso),n=new Date();if(d.toDateString()===n.toDateString())return new Intl.DateTimeFormat(dateLocale(),{hour:"numeric",minute:"2-digit"}).format(d);return new Intl.DateTimeFormat(dateLocale(),{month:"short",day:"numeric"}).format(d)}
function sortedCows(cows){return [...cows].sort((a,b)=>a.brand.localeCompare(b.brand,undefined,{numeric:true,sensitivity:"base"}))}
function sortedCalves(cow){return [...(cow?.calves||[])].sort((a,b)=>(Number(b.year)-Number(a.year))||(Number(b.month)-Number(a.month)))}
function latestCurrentYearCalf(cow){return sortedCalves(cow).find(c=>Number(c.year)===currentYear())||null}
function monthsApart(a,b){return (b.year-a.year)*12+(b.month-a.month)}
function statsFor(cow){const a=[...cow.calves].sort((x,y)=>(x.year-y.year)||(x.month-y.month)),total=a.length,dead=a.filter(c=>c.dead).length,live=total-dead;let avgInterval=null;if(total>=2){const ints=[];for(let i=1;i<a.length;i++)ints.push(monthsApart(a[i-1],a[i]));avgInterval=ints.reduce((s,n)=>s+n,0)/ints.length}let calvingRate=null;if(total){const first=a[0].year,yearsExpected=Math.max(1,currentYear()-first+1),calvedYears=new Set(a.filter(c=>c.year>=first&&c.year<=currentYear()).map(c=>c.year)).size;calvingRate=calvedYears/yearsExpected*100}return{total,dead,live,survival:total?live/total*100:null,deadRate:total?dead/total*100:null,avgInterval,calvingRate}}
function pct(n){return n==null?"—":`${Math.round(n)}%`}
function esc(v=""){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]))}
function attr(v=""){return esc(v).replace(/`/g,"&#096;")}
function otherLanguageName(){return isPortuguese()?$t("English"):$t("Português")}
function switchLanguage(){setLanguage(isPortuguese()?"en":"pt")}
function usePage(html){
  document.body.classList.toggle("cow-layout",html.includes('class="cow-page-fixed"'));
  document.body.classList.toggle("chat-layout",html.includes('class="screen chat-screen"'));
  document.body.classList.toggle("home-layout",html.includes('class="screen home-screen"'));
  app.innerHTML=html;
  modalRoot.innerHTML="";
  const authCard=app.querySelector(".auth-screen .auth-card:not(.auth-loading-card)");
  if(authCard){
    authCard.insertAdjacentHTML("afterbegin",`<button class="language-switch" type="button" lang="${isPortuguese()?"en":"pt-BR"}">${otherLanguageName()}</button>`);
    authCard.querySelector(".language-switch").onclick=()=>{switchLanguage();window.location.reload()};
  }
}
let restoringBrowserHistory=false;
function navSnapshot(){
  return{
    page:view.page,
    cowId:view.cowId||null,
    ownerFilter:view.ownerFilter||"",
    search:view.search||"",
    listId:view.listId||null,
    pastureNoteId:view.pastureNoteId||null,
    cowReturnPage:view.cowReturnPage||"cattle",
    cowReturnListId:view.cowReturnListId||null,
    cattleScrollTop:Number(view.cattleScrollTop)||0
  };
}
function navKey(v){
  return JSON.stringify([v?.page||"",v?.cowId||null,v?.listId||null,v?.pastureNoteId||null,v?.ownerFilter||"",v?.search||""]);
}
function writeCurrentNavState(){
  const stateNow=history.state||{};
  history.replaceState({...stateNow,cattleRecordsNav:navSnapshot()},"",window.location.href);
}
function syncBrowserHistory(){
  if(restoringBrowserHistory){restoringBrowserHistory=false;return}
  const snap=navSnapshot();
  const current=history.state?.cattleRecordsNav;
  if(!current){
    history.replaceState({...history.state,cattleRecordsNav:snap},"",window.location.href);
    return;
  }
  if(navKey(current)===navKey(snap)){
    history.replaceState({...history.state,cattleRecordsNav:snap},"",window.location.href);
    return;
  }
  const authPages=new Set(["login","signup","createFarm","forgotPassword","resetPassword"]);
  if((snap.page==="home"&&authPages.has(current.page))||(snap.page==="login"&&current.page==="home")){
    history.replaceState({...history.state,cattleRecordsNav:snap},"",window.location.href);
    return;
  }
  history.pushState({...history.state,cattleRecordsNav:snap},"",window.location.href);
}
function appBack(fallback){
  if(history.state?.cattleRecordsNav&&history.length>1){history.back();return}
  fallback?.();
}
window.addEventListener("popstate",event=>{
  if(!event.state?.cattleRecordsNav)return;
  const snap={...event.state.cattleRecordsNav};
  // Back must not leave the sign-in screens without an account, or return to them with one.
  const signedOut=!authSession?.user&&!offlineMode;
  const authPage=["login","signup","createFarm","forgotPassword","resetPassword"].includes(snap.page);
  if(signedOut&&!authPage)snap.page="login";
  else if(!signedOut&&authPage&&view.page!=="createFarm")snap.page="home";
  else if(!signedOut&&view.page==="createFarm")snap.page="createFarm";
  Object.assign(view,snap);
  restoringBrowserHistory=true;
  render();
});
// Open each page at its top. Refreshing the page you are on keeps your place.
let lastRenderedPage="";
function render(){
  const pageKey=`${view.page}|${view.cowId||""}|${view.listId||""}|${view.pastureNoteId||""}`;
  if(pageKey!==lastRenderedPage){lastRenderedPage=pageKey;requestAnimationFrame(()=>window.scrollTo(0,0))}
  return renderPage();
}
function renderPage(){syncBrowserHistory();if(view.page==="login")return renderLogin();if(view.page==="signup")return renderSignup();if(view.page==="createFarm")return renderCreateFarm();if(view.page==="forgotPassword")return renderForgotPassword();if(view.page==="resetPassword")return renderResetPassword(new URLSearchParams(window.location.search).get("token")||"");if(view.page==="cattle")return renderCattle();if(view.page==="cow")return renderCow();if(view.page==="scorecard")return renderScorecard();if(view.page==="herdScorecard")return renderHerdScorecard();if(view.page==="worstPerformance")return renderWorstPerformance();if(view.page==="lists")return renderLists();if(view.page==="listDetail")return renderListDetail();if(view.page==="chat")return renderChat();if(view.page==="activity")return renderActivity();if(view.page==="adminUsers")return renderAdminUsers();if(view.page==="pastureNotes")return renderPastureNotes();if(view.page==="pastureNote")return renderPastureNote();return renderHome()}
function renderLogin(errorMessage="",isError=true){
  usePage($T`<main class="screen auth-screen"><section class="auth-card"><img class="auth-logo" src="icon-192.png" alt="" width="64" height="64"><p class="eyebrow">Cattle Records</p><h1>Farm login</h1><p class="muted">Sign in with your farm account.</p>${errorMessage?`<p class="${isError?"auth-error":"auth-success"}" role="alert">${esc($t(errorMessage))}</p>`:""}<form class="stack" id="emailLoginForm"><label class="field"><span>Email</span><input id="loginEmail" type="email" inputmode="email" autocomplete="email" required placeholder="you@example.com"></label><label class="field"><span>Password</span><input id="loginPassword" type="password" autocomplete="current-password" required placeholder="Password"></label><button class="primary" id="emailLoginBtn" type="submit">Sign in</button><button class="soft" id="createAccountBtn" type="button">Create an account</button><button class="auth-link" id="forgotPasswordBtn" type="button">Forgot password?</button></form>${legalLinksHtml()}</section></main>`);
  document.getElementById("createAccountBtn").onclick=()=>{view.page="signup";render()};
  document.getElementById("forgotPasswordBtn").onclick=()=>{view.page="forgotPassword";render()};
  document.getElementById("emailLoginForm").onsubmit=async(event)=>{
    event.preventDefault();
    const btn=document.getElementById("emailLoginBtn");
    const email=document.getElementById("loginEmail").value.trim();
    const password=document.getElementById("loginPassword").value;
    btn.disabled=true;btn.textContent=$t("Signing in…");
    try{
      let result;
      try{
        result=await authClient.signIn.email({email,password});
      }catch(err){
        throw isNetworkError(err)?err:new Error(err?.message||$t("Could not sign in. Please try again."));
      }
      if(result?.error)throw new Error(result.error.message||$t("Email or password was not accepted."));
      let session;
      try{
        session=await getAuthSession();
      }catch(err){
        throw err;
      }
      if(!session?.user)throw new Error($t("Could not sign in. Please try again."));
      try{
        await testWorkerAuth(session);
      }catch(err){
        throw err;
      }
      history.replaceState({},"",window.location.pathname+window.location.hash);authSession=session;if(!(await verifyFarmAccess())){if(farmAccessStatus===403){openCreateFarm(session);return}try{clearDeviceLogin();await authClient.signOut()}catch{}authSession=null;throw new Error($t("Please sign in again."))}adoptLocalDataFor(session);state.currentUser=authDisplayName(session);saveState();await probeAdminAccess();view.page="home";render();syncCowsFromNeon();syncMessagesFromNeon({rerender:false});
    }catch(err){console.error("Email sign in failed",err);renderLogin(friendlyAuthError(err,$t("Could not sign in.")));}
  };
}
// ================================================================
// FARM SETTINGS, NEW ACCOUNTS, PRIVACY
// ================================================================
// Each farm chooses whether its cows are numbered by brand or by ear tag.
// These helpers put the right word on every screen.
function isTagFarm(){return state.idLabel==="tag"}
function idWord(){return isPortuguese()?(isTagFarm()?"brinco":"marca"):isTagFarm()?"tag":"brand"}
function idNumber(plural=false){
  if(isPortuguese())return `${plural?"números":"número"} ${isTagFarm()?"do":"da"} ${idWord()}`;
  return $T`${idWord()} number${plural?"s":""}`;
}
function capital(text){return text.charAt(0).toUpperCase()+text.slice(1)}
// Ear tags often have letters, so tag farms get the full keyboard.
function idKeyboard(){return isTagFarm()?'inputmode="text" autocapitalize="characters" autocomplete="off"':'inputmode="numeric" autocomplete="off"'}
function idExamples(){return isTagFarm()?"A12, 32, B55, 96":"12, 32, 55, 96"}

let farmInfoSync=null;
let farmPeople=0;
let blockedPeople=[];
let farmReports=[];
let termsAccepted=null;
async function syncFarmInfo(){
  if(farmInfoSync)return farmInfoSync;
  farmInfoSync=(async()=>{
    try{
      const response=await apiFetch("/api/farm",{cache:"no-store"});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.ok||!data.farm)throw new Error(data.error||$t("Could not load farm"));
      state.farmName=data.farm.name||state.farmName;
      state.idLabel=data.farm.id_label==="tag"?"tag":"brand";
      farmPeople=Number(data.people)||0;
      blockedPeople=Array.isArray(data.blocked)?data.blocked:[];
      termsAccepted=Boolean(data.me?.terms_accepted);
      state.memberId=String(data.me?.user_id||"");
      saveState();
      return true;
    }catch(err){console.warn("Could not load farm settings",err);return false}
    finally{farmInfoSync=null}
  })();
  return farmInfoSync;
}
function idChoiceHtml(selected){
  const option=(value,title,copy)=>`<label class="id-choice"><input type="radio" name="idLabel" value="${value}" ${selected===value?"checked":""} required><span class="id-choice-copy"><strong>${title}</strong><small>${copy}</small></span></label>`;
  return $T`<fieldset class="id-choices"><legend>How do you number your cows?</legend>${option("brand",$t("Brand"),$t("A number branded on the cow"))}${option("tag",$t("Tag"),$t("A number on an ear tag"))}</fieldset>`;
}
function chosenIdLabel(){return document.querySelector('input[name="idLabel"]:checked')?.value||""}
function termsCheckHtml(){
  return $T`<label class="terms-check"><input type="checkbox" id="acceptTerms" required><span>I agree to the <a href="terms.html" target="_blank" rel="noopener">Terms of Use</a> and <a href="privacy.html" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>`;
}
function legalLinksHtml(){return $T`<p class="legal-links"><a href="privacy.html" target="_blank" rel="noopener">Privacy</a> · <a href="terms.html" target="_blank" rel="noopener">Terms</a></p>`}
const AUTH_LOGO=$t('<img class="auth-logo" src="icon-192.png" alt="" width="64" height="64"><p class="eyebrow">Cattle Records</p>');

function renderSignup(message="",values={}){
  usePage($T`<main class="screen auth-screen"><section class="auth-card">${AUTH_LOGO}<h1>Create account</h1><p class="muted">Next you'll set up your farm. If someone already invited you to theirs, open their invitation link instead.</p>${message?`<p class="auth-error" role="alert">${esc($t(message))}</p>`:""}<form class="stack" id="signupForm"><label class="field"><span>Your name</span><input id="signupName" maxlength="100" autocomplete="name" required placeholder="Your name" value="${attr(values.name||"")}"></label><label class="field"><span>Email</span><input id="signupEmail" type="email" inputmode="email" autocomplete="email" required placeholder="you@example.com" value="${attr(values.email||"")}"></label><label class="field"><span>Password</span><input id="signupPassword" type="password" minlength="8" maxlength="128" autocomplete="new-password" required placeholder="At least 8 characters"></label><label class="field"><span>Confirm password</span><input id="signupPasswordConfirm" type="password" minlength="8" maxlength="128" autocomplete="new-password" required placeholder="Repeat password"></label>${termsCheckHtml()}<button class="primary" id="signupBtn" type="submit">Create account</button><button class="auth-link" id="signupToLogin" type="button">Already have an account? Sign in</button></form></section></main>`);
  document.getElementById("signupToLogin").onclick=()=>{view.page="login";render()};
  document.getElementById("signupForm").onsubmit=async event=>{
    event.preventDefault();
    const name=document.getElementById("signupName").value.trim();
    const email=document.getElementById("signupEmail").value.trim();
    const password=document.getElementById("signupPassword").value;
    if(password!==document.getElementById("signupPasswordConfirm").value)return renderSignup($t("The two passwords do not match."),{name,email});
    const btn=document.getElementById("signupBtn");btn.disabled=true;btn.textContent=$t("Creating account…");
    try{
      const result=await authClient.signUp.email({name,email,password});
      if(result?.error)throw new Error(result.error.message||$t("Could not create account"));
      try{localStorage.setItem("cattleRecordsTerms",email.toLowerCase())}catch{}
      const session=await getAuthSession();
      if(!session?.user){view.page="login";syncBrowserHistory();return renderLogin($t("Account created. Sign in to set up your farm."),false)}
      authSession=session;
      openCreateFarm(session);
    }catch(err){console.error("Sign up failed",err);renderSignup(friendlyAuthError(err,$t("Could not create account.")),{name,email})}
  };
}
function friendlyAuthError(err,fallback){
  if(isNetworkError(err))return $t("No connection. Check your internet and try again.");
  return $t(err?.message)||fallback;
}
// Someone is signed in but doesn't belong to a farm yet.
function openCreateFarm(session){
  authSession=session;
  if(state.userId&&state.userId!==String(session.user.id))resetLocalFarmData();
  state.currentUser=authDisplayName(session);
  view.page="createFarm";
  render();
}
function renderCreateFarm(message="",values={}){
  const email=String(authSession?.user?.email||"");
  let agreed=false;
  try{agreed=!!email&&localStorage.getItem("cattleRecordsTerms")===email.toLowerCase()}catch{}
  usePage($T`<main class="screen auth-screen"><section class="auth-card">${AUTH_LOGO}<h1>Set up your farm</h1><p class="muted">You can change this later in Farm profile, and invite others to join you.</p>${message?`<p class="auth-error" role="alert">${esc($t(message))}</p>`:""}<form class="stack" id="createFarmForm"><label class="field"><span>Farm name</span><input id="createFarmName" maxlength="100" required placeholder="Farm name" value="${attr(values.name||"")}"></label><label class="field"><span>Your name</span><input id="createFarmUser" maxlength="100" required value="${attr(values.user||authSession?.user?.name||"")}" placeholder="Your name"></label>${idChoiceHtml(values.idLabel||"")}${agreed?"":termsCheckHtml()}<button class="primary" id="createFarmBtn" type="submit">Create farm</button></form><details class="invite-paste"><summary>I have an invitation link</summary><div class="stack"><input id="inviteLinkInput" placeholder="Paste the link here" aria-label="Invitation link" autocomplete="off"><button class="soft" id="useInviteLink" type="button">Join that farm</button></div></details><button class="auth-link" id="createFarmLogout" type="button">Sign out</button><button class="auth-link" id="createFarmDelete" type="button">Delete my account</button></section></main>`);
  document.getElementById("createFarmLogout").onclick=async()=>{
    try{clearDeviceLogin();await authClient.signOut()}catch{}
    authSession=null;state.currentUser="";saveState();view.page="login";render();
  };
  document.getElementById("createFarmDelete").onclick=showDeleteAccount;
  document.getElementById("useInviteLink").onclick=()=>{
    const text=document.getElementById("inviteLinkInput").value.trim();
    const token=/[?&]invite=([A-Za-z0-9]+)/.exec(text)?.[1];
    if(!token){alert($t("That doesn't look like an invitation link. Copy the whole link and paste it here."));return}
    bootstrapInvite(token);
  };
  document.getElementById("createFarmForm").onsubmit=async event=>{
    event.preventDefault();
    const name=document.getElementById("createFarmName").value.trim();
    const user=document.getElementById("createFarmUser").value.trim();
    const idLabel=chosenIdLabel();
    const btn=document.getElementById("createFarmBtn");btn.disabled=true;btn.textContent=$t("Creating farm…");
    try{
      const response=await apiFetch("/farm-create",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name,display_name:user,id_label:idLabel,accept_terms:true})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.ok)throw new Error(data.error||$t("Could not create the farm"));
      resetLocalFarmData();
      state.farmName=data.farm.name;state.idLabel=data.farm.id_label;
      adoptLocalDataFor(authSession);
      state.currentUser=user;
      saveState();
      await probeAdminAccess();
      view.page="home";
      render();
      syncCowsFromNeon();
    }catch(err){console.error("Could not create farm",err);renderCreateFarm(friendlyAuthError(err,$t("Could not create the farm.")),{name,user,idLabel})}
  };
}

function showPrivacySheet(){
  const email=String(authSession?.user?.email||"");
  openModal($T`<div class="modal-card"><div class="section-heading"><div><p class="eyebrow">Account</p><h2>Privacy & account</h2></div><button class="icon-button" id="closePrivacy" aria-label="Close">×</button></div>${email?$T`<p class="muted account-email">Signed in as ${esc(email)}</p>`:""}<div class="menu-list farm-menu"><button class="soft" id="blockedPeopleBtn">Blocked people${blockedPeople.length?` (${blockedPeople.length})`:""}</button><a class="soft menu-link" href="privacy.html" target="_blank" rel="noopener">Privacy policy</a><a class="soft menu-link" href="terms.html" target="_blank" rel="noopener">Terms of use</a><button class="soft menu-logout" id="deleteAccountBtn">Delete account</button></div></div>`,()=>{
    document.getElementById("closePrivacy").onclick=closeModal;
    document.getElementById("blockedPeopleBtn").onclick=showBlockedPeople;
    document.getElementById("deleteAccountBtn").onclick=showDeleteAccount;
  });
}
function showBlockedPeople(){
  openModal($T`<div class="modal-card"><div class="section-heading"><div><p class="eyebrow">Farm Chat</p><h2>Blocked people</h2></div><button class="icon-button" id="closeBlocked" aria-label="Close">×</button></div>${blockedPeople.length?`<div class="blocked-list">${blockedPeople.map(p=>$T`<div class="blocked-row"><strong>${esc(p.name||$t("User"))}</strong><button class="soft small" type="button" data-unblock="${attr(p.user_id)}">Unblock</button></div>`).join("")}</div>`:$t('<div class="empty">You haven\'t blocked anyone.</div>')}</div>`,()=>{
    document.getElementById("closeBlocked").onclick=closeModal;
    modalRoot.querySelectorAll("[data-unblock]").forEach(btn=>btn.onclick=async()=>{
      btn.disabled=true;
      try{
        const response=await apiFetch(`/api/blocks/${encodeURIComponent(btn.dataset.unblock)}`,{method:"DELETE"});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.ok)throw new Error(data.error||$t("Please try again."));
        blockedPeople=blockedPeople.filter(p=>String(p.user_id)!==btn.dataset.unblock);
        showBlockedPeople();
        syncMessagesFromNeon({rerender:false});
      }catch(err){alert($T`Could not unblock. ${$t(err.message)}`);btn.disabled=false}
    });
  });
}
async function showDeleteAccount(){
  const email=String(authSession?.user?.email||"");
  const hasFarm=view.page!=="createFarm";
  if(hasFarm)await syncFarmInfo();
  const consequence=!hasFarm?$t("Your login will be deleted.")
    :farmPeople===1?$T`You are the only person on ${state.farmName||$t("this farm")}, so the farm and all its cattle records, lists, notes, messages and photos will be deleted too.`
    :$t("Your login, chat messages and photos will be deleted. The farm keeps its cattle records, but your name is removed from them. If you are the only admin, another member becomes admin.");
  openModal($T`<form class="modal-card" id="deleteAccountForm"><p class="eyebrow">Account</p><h2>Delete account</h2><p class="muted">${esc(consequence)} This can't be undone.</p><div class="stack"><label><span>Password for ${esc(email||$t("your account"))}</span><input id="deletePassword" type="password" autocomplete="current-password" required></label></div><p class="auth-error" id="deleteError" role="alert" hidden></p><div class="modal-actions"><button type="button" class="soft" id="cancelDelete">Cancel</button><button type="submit" class="danger" id="confirmDelete">Delete forever</button></div></form>`,()=>{
    document.getElementById("cancelDelete").onclick=closeModal;
    document.getElementById("deleteAccountForm").onsubmit=async event=>{
      event.preventDefault();
      const btn=document.getElementById("confirmDelete"),error=document.getElementById("deleteError");
      btn.disabled=true;btn.textContent=$t("Deleting…");error.hidden=true;
      try{
        // Sign in again so only someone who knows the password can do this.
        const result=await authClient.signIn.email({email,password:document.getElementById("deletePassword").value});
        if(result?.error)throw new Error(result.error.message||$t("Wrong password"));
        const fresh=(await authClient.getSession())?.data;
        if(!fresh?.session?.token)throw new Error($t("Could not check your password. Please try again."));
        const response=await fetch(`${API_BASE}/account-delete`,{method:"POST",headers:{Accept:"application/json",Authorization:$T`Bearer ${fresh.session.token}`}});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.ok)throw new Error($t("Nothing was deleted. Please try again."));
        clearDeviceLogin();
        try{localStorage.removeItem("cattleRecordsTerms")}catch{}
        try{await authClient.signOut()}catch{}
        authSession=null;adminAccess=null;farmMembers=[];farmInvites=[];farmReports=[];blockedPeople=[];
        resetLocalFarmData();state.farmName="";state.idLabel="brand";saveState();
        view.page="login";render();
        renderLogin($t("Your account has been deleted."),false);
      }catch(err){
        error.textContent=friendlyAuthError(err,$t("Could not delete the account."));error.hidden=false;
        btn.disabled=false;btn.textContent=$t("Delete forever");
      }
    };
  });
}
function showReportMessage(message){
  const reasons=["Spam","Offensive or hateful","Harassment or threats","Sexual content","Something else"];
  openModal($T`<form class="modal-card" id="reportForm"><p class="eyebrow">Farm Chat</p><h2>Report</h2><p class="muted">Your farm's admins will see this report. The message will be hidden from you.</p><div class="stack"><label><span>What are you reporting?</span><select id="reportKind"><option value="message">This message</option><option value="person">${esc(message.user||$t("This person"))}</option></select></label><label><span>Why?</span><select id="reportReason">${reasons.map(r=>`<option value="${attr(r)}">${$t(r)}</option>`).join("")}</select></label></div><div class="modal-actions"><button type="button" class="soft" id="cancelReport">Cancel</button><button type="submit" class="primary" id="sendReport">Send report</button></div></form>`,()=>{
    document.getElementById("cancelReport").onclick=closeModal;
    document.getElementById("reportForm").onsubmit=async event=>{
      event.preventDefault();
      const btn=document.getElementById("sendReport");btn.disabled=true;
      try{
        const response=await apiFetch(`/api/messages/${encodeURIComponent(message.id)}/report`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind:document.getElementById("reportKind").value,reason:document.getElementById("reportReason").value})});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.ok)throw new Error(data.error||$t("Please try again."));
        state.notes=state.notes.filter(n=>String(n.id)!==String(message.id));saveState();closeModal();renderChat();
        alert($t("Report sent. Thank you."));
      }catch(err){alert($T`Could not send the report. ${$t(err.message)}`);btn.disabled=false}
    };
  });
}
async function blockPerson(message){
  if(!confirm($T`Block ${message.user}? You won't see their messages or get notifications from them. You can unblock them in Privacy & account.`))return;
  try{
    const response=await apiFetch("/api/blocks",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({user_id:message.authUserId})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.ok)throw new Error(data.error||$t("Please try again."));
    state.notes=state.notes.filter(n=>n.authUserId!==message.authUserId);saveState();closeModal();renderChat();
    syncFarmInfo();
  }catch(err){alert($T`Could not block. ${$t(err.message)}`)}
}
function reportsHtml(){
  if(!farmReports.length)return "";
  return $T`<section class="admin-section"><div class="admin-section-title"><h2>Reports</h2><span>${farmReports.length}</span></div><div class="pending-invites-list">${farmReports.map(r=>$T`<article class="report-card"><strong>${r.kind==="person"?$T`${esc(r.reported_name||$t("User"))} was reported`:$T`Message from ${esc(r.reported_name||$t("User"))}`}</strong><p>${esc(r.message_text||$t("Photo"))}</p><div class="pending-invite-meta">${esc($t(r.reason))} · reported by ${esc(r.reporter_name||$t("User"))} · ${esc(shortDate(r.created_at))}</div><div class="report-actions"><button class="danger small" type="button" data-report-delete="${attr(r.id)}">Delete message</button><button class="soft small" type="button" data-report-done="${attr(r.id)}">Dismiss</button></div></article>`).join("")}</div></section>`;
}
function wireReports(){
  const finish=async(id,removeMessage)=>{
    const report=farmReports.find(r=>String(r.id)===String(id));if(!report)return;
    if(removeMessage&&!confirm($t("Delete this message for everyone?")))return;
    try{
      if(removeMessage){
        const response=await apiFetch(`/api/messages/${encodeURIComponent(report.message_id)}`,{method:"DELETE"});
        if(!response.ok&&response.status!==404)throw new Error($t("Could not delete the message."));
      }
      const response=await apiFetch(`/api/reports/${encodeURIComponent(id)}`,{method:"DELETE"});
      if(!response.ok)throw new Error($t("Please try again."));
      farmReports=farmReports.filter(r=>String(r.id)!==String(id));renderAdminUsers();
    }catch(err){alert($t(err.message))}
  };
  document.querySelectorAll("[data-report-delete]").forEach(b=>b.onclick=()=>finish(b.dataset.reportDelete,true));
  document.querySelectorAll("[data-report-done]").forEach(b=>b.onclick=()=>finish(b.dataset.reportDone,false));
}

function renderForgotPassword(message="",isError=false){
  usePage($T`<main class="screen auth-screen"><section class="auth-card"><img class="auth-logo" src="icon-192.png" alt="" width="64" height="64"><p class="eyebrow">Cattle Records</p><h1>Reset password</h1><p class="muted">Enter your account email and we'll send you a password reset link.</p>${message?`<p class="${isError?"auth-error":"auth-success"}">${esc($t(message))}</p>`:""}<form class="stack" id="forgotPasswordForm"><label class="field"><span>Email</span><input id="resetEmail" type="email" inputmode="email" autocomplete="email" required placeholder="you@example.com"></label><button class="primary" id="sendResetBtn" type="submit">Send reset link</button><button class="auth-link" id="backToLoginBtn" type="button">Back to sign in</button></form></section></main>`);
  document.getElementById("backToLoginBtn").onclick=()=>appBack(()=>{view.page="login";render()});
  document.getElementById("forgotPasswordForm").onsubmit=async(event)=>{
    event.preventDefault();
    const btn=document.getElementById("sendResetBtn");
    const email=document.getElementById("resetEmail").value.trim();
    btn.disabled=true;btn.textContent=$t("Sending…");
    try{
      const redirectTo=`${window.location.origin}${window.location.pathname}?reset=1`;
      const result=await authClient.requestPasswordReset({email,redirectTo});
      if(result?.error)throw new Error(result.error.message||$t("Could not send reset email"));
      renderForgotPassword($t("If that email belongs to an account, a password reset link has been sent. Check your inbox and spam folder."),false);
    }catch(err){console.error("Password reset request failed",err);renderForgotPassword(err.message||$t("Could not send reset email"),true);}
  };
}
function renderResetPassword(token,message="",isError=false){
  if(!token){view.page="login";return renderLogin($t("This password reset link is missing its reset token."));}
  usePage($T`<main class="screen auth-screen"><section class="auth-card"><img class="auth-logo" src="icon-192.png" alt="" width="64" height="64"><p class="eyebrow">Cattle Records</p><h1>Choose a new password</h1><p class="muted">Enter your new farm account password.</p>${message?`<p class="${isError?"auth-error":"auth-success"}">${esc($t(message))}</p>`:""}<form class="stack" id="resetPasswordForm"><label class="field"><span>New password</span><input id="newPassword" type="password" autocomplete="new-password" minlength="8" required placeholder="At least 8 characters"></label><label class="field"><span>Confirm password</span><input id="confirmPassword" type="password" autocomplete="new-password" minlength="8" required placeholder="Enter it again"></label><button class="primary" id="savePasswordBtn" type="submit">Save new password</button></form></section></main>`);
  document.getElementById("resetPasswordForm").onsubmit=async(event)=>{
    event.preventDefault();
    const password=document.getElementById("newPassword").value;
    const confirm=document.getElementById("confirmPassword").value;
    if(password!==confirm)return renderResetPassword(token,$t("The two passwords don't match."),true);
    const btn=document.getElementById("savePasswordBtn");btn.disabled=true;btn.textContent=$t("Saving…");
    try{
      const result=await authClient.resetPassword({newPassword:password,token});
      if(result?.error)throw new Error(result.error.message||$t("Could not reset password"));
      history.replaceState({},"",window.location.pathname);
      view.page="login";
      renderLogin($t("Password changed. Sign in with your new password."),false);
    }catch(err){console.error("Password reset failed",err);renderResetPassword(token,err.message||$t("Could not reset password"),true);}
  };
}
function renderHome(){
  const latest=[...state.notes].sort((a,b)=>new Date(b.timestamp)-new Date(a.timestamp))[0]||null;
  const calved=state.cows.filter(c=>latestCurrentYearCalf(c)).length;
  const dead=state.cows.filter(c=>(latestCurrentYearCalf(c)&&latestCurrentYearCalf(c).dead)).length;
  usePage($T`<main class="screen home-screen"><header class="topbar"><div class="home-branding"><div class="app-brand">Cattle Records</div><h1 class="farm-name">${esc(state.farmName||$t("Cattle Records"))}</h1></div><button class="icon-button" id="menuBtn" aria-label="Menu"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button></header><section class="home-actions"><button class="home-card" id="openCattle"><div class="home-card-row"><div class="home-card-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7.5C5.5 7.3 4.2 6.2 4 4.5M17 7.5c1.5-.2 2.8-1.3 3-3"/><path d="M7.5 8.5H4.5c.4 1.4 1.6 2.2 3.2 2.2M16.5 8.5h3c-.4 1.4-1.6 2.2-3.2 2.2"/><path d="M8 7h8c.6 2.5-.2 5.4-1 7.5.9.6 1.2 1.6 1 2.7-.3 1.7-1.9 2.8-4 2.8s-3.7-1.1-4-2.8c-.2-1.1.1-2.1 1-2.7C8.2 12.4 7.4 9.5 8 7Z"/><path d="M10.5 17.3h.01M13.5 17.3h.01"/></svg></div><div class="home-card-copy"><div class="home-card-title">Cattle</div><div class="home-card-sub">${state.cows.length} cows · ${calved} calved this year</div></div><span class="chevron">›</span></div></button><button class="home-card" id="openPasture"><div class="home-card-row"><div class="home-card-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.5h9l3.5 3.5v13.5H6z"/><path d="M14.5 3.5V7.5h4"/><path d="m8.8 12.2 1.4 1.4 2.6-2.8M8.8 16.7h6.7"/></svg></div><div class="home-card-copy"><div class="home-card-title">Pasture Notes</div><div class="home-card-sub">${pastureHomeSub()}</div></div><span class="chevron">›</span></div></button><button class="home-card" id="openLists"><div class="home-card-row"><div class="home-card-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.5h11M9 12h11M9 17.5h11"/><path d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/></svg></div><div class="home-card-copy"><div class="home-card-title">Lists</div><div class="home-card-sub">Shared cow lists for this farm</div></div><span class="chevron">›</span></div></button><button class="home-card" id="openChat"><div class="home-card-row"><div class="home-card-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h16v10.5H10l-4.5 3.5V16H4z"/><path d="M8 9.5h8M8 12.5h5"/></svg></div><div class="home-card-copy"><div class="home-card-title">Farm Chat</div><div class="home-card-sub">${latest?`${esc(latest.user)}: ${esc(latest.text||$t("Photo"))}`:$t("No messages yet")}</div></div><div>${latest?`<div class="chat-preview-date">${shortDate(latest.timestamp)}</div>`:""}<span class="chevron">›</span></div></div></button></section>${offlineMode?$t('<div class="pasture-sync offline home-offline">No signal. Showing what is saved on this phone.</div>'):""}<section class="home-summary"><div class="mini-stat"><strong>${state.cows.length}</strong><span>Total cows</span></div><div class="mini-stat"><strong>${calved}</strong><span>Calved ${currentYear()}</span></div><div class="mini-stat"><strong>${dead}</strong><span>Dead calf flags</span></div></section>
<section class="home-ranch-scene" aria-hidden="true"></section>
</main>`);
  document.getElementById("openCattle").onclick=()=>{view.cattleScrollTop=0;view.page="cattle";render();syncCowsFromNeon()};
  document.getElementById("openChat").onclick=()=>{view.page="chat";render()};
  document.getElementById("openLists").onclick=()=>{view.page="lists";cowListsLoaded=false;cowListsError="";render();syncCowListsFromNeon({rerender:true})};
  document.getElementById("openPasture").onclick=openPastureNotes;
  document.getElementById("menuBtn").onclick=showFarmMenu;
}

const ACTIVITY_ICONS={
  cow:'<path d="M8 7h8c.6 2.5-.2 5.4-1 7.5.9.6 1.2 1.6 1 2.7-.3 1.7-1.9 2.8-4 2.8s-3.7-1.1-4-2.8c-.2-1.1.1-2.1 1-2.7C8.2 12.4 7.4 9.5 8 7Z"/><path d="M7 7.5C5.5 7.3 4.2 6.2 4 4.5M17 7.5c1.5-.2 2.8-1.3 3-3"/>',
  owner:'<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c.7-3.6 3.3-5.5 7-5.5s6.3 1.9 7 5.5"/>',
  list:'<path d="M9 6.5h11M9 12h11M9 17.5h11"/><path d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>'
};
function activityIcon(type){return `<svg viewBox="0 0 24 24" aria-hidden="true">${ACTIVITY_ICONS[type]||ACTIVITY_ICONS.cow}</svg>`}
function activityMeta(item){
  const type=String(item.entityType||"").replace(/_/g," ");
  const english={created:$t("Added"),create:$t("Added"),updated:$t("Edited"),update:$t("Renamed"),deleted:$t("Deleted"),delete:$t("Deleted"),add_cow:$t("Added to"),remove_cow:$t("Removed from")};
  const portuguese={created:$t("Inclusão de"),create:$t("Inclusão de"),updated:$t("Edição de"),update:$t("Novo nome de"),deleted:$t("Exclusão de"),delete:$t("Exclusão de"),add_cow:$t("Inclusão em"),remove_cow:$t("Remoção de")};
  return isPortuguese()?`${portuguese[item.action]||$t("Alteração de")} ${$t(type)}`:`${english[item.action]||$t("Changed")} ${type}`;
}
function renderActivity(){
  const isAdmin=adminAccess===true;
  const rows=activityEntries.map(item=>`<article class="activity-item activity-${attr(item.action)}${isAdmin?' activity-admin-item':''}">
    <div class="activity-icon" aria-hidden="true">${activityIcon(item.entityType)}</div>
    <div class="activity-copy">
      <div class="activity-description">${esc(historyText(item.description))}</div>
      <div class="activity-meta"><span>${esc(activityMeta(item))}</span><span>·</span><time datetime="${attr(item.createdAt||"")}">${item.createdAt?esc(formatDateTime(item.createdAt)):$t("Unknown time")}</time></div>
    </div>
    ${isAdmin?$T`<button class="activity-delete-entry" type="button" data-delete-activity="${attr(item.id)}" aria-label="Delete activity entry" title="Delete activity entry">Delete</button>`:""}
  </article>`).join("");
  usePage($T`<main class="screen activity-screen">
    <header class="topbar">
      <div class="back-title">
        <button class="icon-button" id="backActivity">←</button>
        <div><p class="eyebrow">${esc(state.farmName||$t("Farm"))}</p><h1 class="page-title">Activity</h1></div>
      </div>
      <div class="activity-header-actions">
        ${isAdmin?$t('<button class="danger-soft small" id="clearActivity" type="button">Clear</button>'):''}
        <button class="soft small" id="refreshActivity" type="button">Refresh</button>
      </div>
    </header>
    <p class="activity-intro">Cattle record changes made by farm users.${isAdmin?$t(' Admins can remove individual entries or clear older history.'):''}</p>
    <section class="activity-list">
      ${!activityLoaded?$T`<div class="activity-status"><span class="activity-spinner" aria-hidden="true"></span><span>Loading activity…</span></div>`:activityError?$T`<div class="empty activity-error"><strong>Could not load activity.</strong><br>${esc($t(activityError))}</div>`:rows||$T`<div class="empty"><strong>No activity yet.</strong><br>New cattle, calf, and owner changes will appear here.</div>`}
    </section>
  </main>`);
  document.getElementById("backActivity").onclick=()=>appBack(()=>{view.page="home";render()});
  document.getElementById("refreshActivity").onclick=async()=>{
    const btn=document.getElementById("refreshActivity");
    btn.disabled=true;btn.textContent=$t("Refreshing…");
    await syncActivityFromNeon();
  };
  const clearBtn=document.getElementById("clearActivity");
  if(clearBtn)clearBtn.onclick=showClearActivityModal;
  document.querySelectorAll("[data-delete-activity]").forEach(btn=>{
    btn.onclick=async()=>{
      const id=btn.dataset.deleteActivity;
      const item=activityEntries.find(entry=>String(entry.id)===String(id));
      const label=historyText(item?.description)||$t("this activity entry");
      if(!confirm($T`Delete "${label}" from Activity? This cannot be undone.`))return;
      btn.disabled=true;btn.textContent=$t("Deleting…");
      try{
        const response=await apiFetch(`/api/activity/${encodeURIComponent(id)}`,{method:"DELETE"});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not delete activity"));
        activityEntries=activityEntries.filter(entry=>String(entry.id)!==String(id));
        renderActivity();
      }catch(err){
        alert($T`Could not delete activity. ${$t(err.message)}`);
        btn.disabled=false;btn.textContent=$t("Delete");
      }
    };
  });
}

function showClearActivityModal(){
  if(adminAccess!==true)return;
  openModal($T`<form class="modal-card" id="clearActivityForm">
    <div class="section-heading"><div><p class="eyebrow">Activity</p><h2>Clear history</h2></div><button class="icon-button" id="closeClearActivity" type="button">×</button></div>
    <p class="muted admin-modal-copy">Choose how much activity history to permanently remove. Cattle, calf, and owner records themselves are not affected.</p>
    <div class="stack">
      <label><span>Delete</span><select id="clearActivityMode">
        <option value="older_7">Older than 7 days</option>
        <option value="older_30" selected>Older than 30 days</option>
        <option value="older_90">Older than 90 days</option>
        <option value="older_365">Older than 1 year</option>
        <option value="custom_days">Older than a custom number of days</option>
        <option value="before_date">Before a specific date</option>
        <option value="all">All activity</option>
      </select></label>
      <label class="activity-clear-option" id="customDaysWrap" hidden><span>Older than</span><div class="activity-days-row"><input id="customActivityDays" type="number" inputmode="numeric" min="1" max="3650" value="30"><span>days</span></div></label>
      <label class="activity-clear-option" id="beforeDateWrap" hidden><span>Delete entries before</span><input id="activityBeforeDate" type="date"></label>
    </div>
    <div class="modal-actions"><button class="soft" id="cancelClearActivity" type="button">Cancel</button><button class="danger" id="confirmClearActivity" type="submit">Delete activity</button></div>
  </form>`,()=>{
    const form=document.getElementById("clearActivityForm");
    const mode=document.getElementById("clearActivityMode");
    const customWrap=document.getElementById("customDaysWrap");
    const dateWrap=document.getElementById("beforeDateWrap");
    const close=()=>closeModal();
    document.getElementById("closeClearActivity").onclick=close;
    document.getElementById("cancelClearActivity").onclick=close;
    const updateFields=()=>{
      customWrap.hidden=mode.value!=="custom_days";
      dateWrap.hidden=mode.value!=="before_date";
    };
    mode.onchange=updateFields;updateFields();
    form.onsubmit=async event=>{
      event.preventDefault();
      let body;let wording;
      if(mode.value.startsWith("older_")){
        const days=Number(mode.value.split("_")[1]);
        body={mode:"older_than_days",days};wording=$T`activity older than ${days} days`;
      }else if(mode.value==="custom_days"){
        const days=Number(document.getElementById("customActivityDays").value);
        if(!Number.isInteger(days)||days<1||days>3650){alert($t("Enter a whole number of days from 1 to 3650."));return}
        body={mode:"older_than_days",days};wording=$T`activity older than ${days} days`;
      }else if(mode.value==="before_date"){
        const beforeDate=document.getElementById("activityBeforeDate").value;
        if(!beforeDate){alert($t("Choose a date first."));return}
        body={mode:"before_date",before_date:beforeDate};wording=$T`activity before ${beforeDate}`;
      }else{
        body={mode:"all"};wording=$t("ALL activity history");
      }
      if(!confirm($T`Permanently delete ${wording}? This cannot be undone.`))return;
      const btn=document.getElementById("confirmClearActivity");btn.disabled=true;btn.textContent=$t("Deleting…");
      try{
        const response=await apiFetch("/api/activity/clear",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not clear activity"));
        closeModal();
        await syncActivityFromNeon();
        alert($T`${Number(data.deleted)||0} activity ${Number(data.deleted)===1?$t("entry"):$t("entries")} deleted.`);
      }catch(err){
        alert($T`Could not clear activity. ${$t(err.message)}`);
        btn.disabled=false;btn.textContent=$t("Delete activity");
      }
    };
  });
}

function renderCattle(){
  let cows=sortedCows(state.cows);
  if(view.ownerFilter)cows=cows.filter(c=>view.ownerFilter==="__NO_OWNER__"?!String(c.owner||"").trim():c.owner===view.ownerFilter);
  if(view.search){
    const q=view.search.trim().toLowerCase();
    cows=cows.filter(c=>c.brand.toLowerCase().includes(q));
  }

  usePage($T`<main class="screen cattle-screen">
    <header class="topbar cattle-fixed-header">
      <div class="back-title">
        <button class="icon-button" id="backHome">←</button>
        <h1 class="page-title">Cattle</h1>
      </div>
      <div class="cattle-header-actions">
        <button class="soft small" id="herdScoreBtn">Scorecard</button>
        <button class="primary small" id="addMenuBtn">+ Add</button>
      </div>
    </header>

    <section class="cattle-tools">
      <div class="search-wrap">
        <span class="search-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 4.5 4.5"/></svg></span>
        <input id="cowSearch" ${idKeyboard()} placeholder="Search ${idNumber()}" value="${attr(view.search)}">
      </div>
      <button class="soft" id="ownersBtn">Owners</button>
    </section>

    ${view.ownerFilter?$T`<div class="filter-bar"><span>Owner: ${esc(view.ownerFilter==="__NO_OWNER__"?$t("No owner"):view.ownerFilter)}</span><button class="link-btn" id="clearOwner">Clear</button></div>`:""}

    <div class="cattle-count">${cows.length} ${cows.length===1?$t("cow"):$t("cows")}</div>

    <section class="cattle-grid">
      ${cows.length?cows.map(c=>{
        const latest=latestCurrentYearCalf(c);
        return `<button class="cattle-number ${latest?(latest.dead?"dead":"calved"):"open"}" data-cow="${c.id}">
          <span class="cattle-brand">${esc(c.brand)}</span>
          <span class="cattle-calving">${latest?`${monthName(latest.month)} ${latest.year}`:$t("Not calved")}</span>
        </button>`;
      }).join(""):`<div class="empty" style="grid-column:1/-1">${state.cows.length?$t("No cows found."):$t("<strong>No cows yet.</strong><br>Tap + Add to add your first cow.")}</div>`}
    </section>
  </main>`);

  const cattleGrid=document.querySelector(".cattle-screen .cattle-grid");
  if(cattleGrid){
    requestAnimationFrame(()=>{
      cattleGrid.scrollTop=Number(view.cattleScrollTop)||0;
    });
    cattleGrid.addEventListener("scroll",()=>{
      view.cattleScrollTop=cattleGrid.scrollTop;
      writeCurrentNavState();
    },{passive:true});
  }

  document.getElementById("backHome").onclick=()=>appBack(()=>{view.page="home";render()});
  document.getElementById("addMenuBtn").onclick=showAddMenu;
  document.getElementById("herdScoreBtn").onclick=()=>{view.page="herdScorecard";render()};
  document.getElementById("ownersBtn").onclick=showOwnersModal;

  if(view.ownerFilter){
    document.getElementById("clearOwner").onclick=()=>{view.ownerFilter="";render()};
  }

  document.getElementById("cowSearch").addEventListener("input",e=>{
    view.search=e.target.value;
    renderCattle();
    const i=document.getElementById("cowSearch");
    i.focus();
    i.setSelectionRange(i.value.length,i.value.length);
  });

  document.querySelectorAll("[data-cow]").forEach(b=>b.onclick=()=>{
    if(cattleGrid)view.cattleScrollTop=cattleGrid.scrollTop;
    writeCurrentNavState();
    view.cowId=b.dataset.cow;
    view.cowReturnPage="cattle";
    view.cowReturnListId=null;
    view.page="cow";
    render();
  });
}
function renderCow(){
  const cow=state.cows.find(c=>c.id===view.cowId);
  if(!cow){view.page="cattle";return render()}
  const calves=sortedCalves(cow);

  usePage($T`<main class="cow-page-fixed">
    <header class="cow-fixed-top">
      <button class="icon-button" id="backCattle">←</button>
      <button class="icon-button" id="cowMenuBtn">•••</button>
    </header>

    <section class="cow-head cow-fixed-head">
      <div class="cow-head-row">
        <div>
          <p class="eyebrow">${capital(idNumber())}</p>
          <div class="brand-number">${esc(cow.brand)}</div>
        </div>
      </div>
      <label class="inline-field">
        <span>Owner</span>
        <input id="ownerInput" maxlength="80" placeholder="Optional" value="${attr(cow.owner||"")}">
      </label>
    </section>

    <section class="cow-calves-panel">
      <div class="section-heading cow-calves-heading">
        <div>
          <p class="eyebrow">History</p>
          <h2>Calves</h2>
        </div>
        <button class="primary small" id="addCalfBtn">+ Calf</button>
      </div>

      <div class="cow-calves-scroll">
        ${calves.length?calves.map(c=>{
          const note=String(c.notes||"").trim();
          const shortNote=note.length>80?note.slice(0,77).trimEnd()+"…":note;
          const meta=[$t(c.gender),c.color,shortNote].filter(Boolean).join(" · ");
          return `<button class="calf-card" data-calf="${c.id}" ${note?`title="${attr(note)}"`:""}>
            <div class="calf-top">
              <span class="calf-date">${fullMonthName(c.month)} ${c.year}</span>
              ${c.dead?$T`<span class="dead-badge">Died</span>`:""}
            </div>
            <div class="calf-meta">${meta?esc(meta):$t("No extra information")}</div>
          </button>`;
        }).join(""):$T`<div class="empty">No calf records yet.</div>`}
      </div>

      <button class="scorecard-link cow-fixed-scorecard" id="scorecardBtn">
        <span>View performance scorecard</span>
        <span>›</span>
      </button>
    </section>
  </main>`);

  document.getElementById("backCattle").onclick=()=>appBack(()=>{view.page=view.cowReturnPage||"cattle";if(view.page==="listDetail"&&view.cowReturnListId)view.listId=view.cowReturnListId;render()});
  document.getElementById("ownerInput").onchange=async e=>{
    const input=e.target,oldOwner=cow.owner||"",oldOwnerId=cow.ownerId||null,newName=input.value.trim();
    input.disabled=true;
    try{
      const owner=await ensureOwnerByName(newName);
      const response=await apiFetch(`/api/cows/${encodeURIComponent(cow.id)}`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({owner_id:owner?.id||null})});
      const data=await response.json();
      if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not update owner"));
      cow.ownerId=data.cow.owner_id||null;cow.owner=owner?.name||"";cow.updatedAt=data.cow.updated_at||null;saveState();
    }catch(err){cow.owner=oldOwner;cow.ownerId=oldOwnerId;input.value=oldOwner;alert($T`Could not update owner. ${$t(err.message)}`)}
    finally{input.disabled=false}
  };
  document.getElementById("addCalfBtn").onclick=()=>showCalfModal(cow,null);
  document.getElementById("scorecardBtn").onclick=()=>{view.page="scorecard";render()};
  document.getElementById("cowMenuBtn").onclick=()=>showCowMenu(cow);

  document.querySelectorAll("[data-calf]").forEach(b=>{
    const calf=cow.calves.find(c=>c.id===b.dataset.calf);
    b.onclick=()=>showCalfModal(cow,calf);
  });
}
function herdStatsForYear(year){
  const eligible=state.cows.filter(c=>{
    if(!c.calves||!c.calves.length)return false;
    return Math.min(...c.calves.map(x=>Number(x.year)))<=year;
  });
  const calved=eligible.filter(c=>c.calves.some(x=>Number(x.year)===year));
  const calves=eligible.flatMap(c=>c.calves.filter(x=>Number(x.year)===year));
  const dead=calves.filter(x=>x.dead).length,live=calves.length-dead;
  return{year,eligible:eligible.length,calved:calved.length,calves:calves.length,live,dead,
    calvingRate:eligible.length?calved.length/eligible.length*100:null,
    notCalvedRate:eligible.length?(eligible.length-calved.length)/eligible.length*100:null,
    survival:calves.length?live/calves.length*100:null,
    deadRate:calves.length?dead/calves.length*100:null};
}
function renderHerdScorecard(){
  const firstYears=state.cows.filter(c=>c.calves&&c.calves.length).map(c=>Math.min(...c.calves.map(x=>Number(x.year))));
  const firstYear=firstYears.length?Math.min(...firstYears):currentYear();
  const rows=Array.from({length:Math.max(1,currentYear()-firstYear+1)},(_,i)=>herdStatsForYear(firstYear+i));
  const now=herdStatsForYear(currentYear());
  usePage($T`<main class="screen">
    <header class="topbar"><div class="back-title"><button class="icon-button" id="backCattle">←</button><div><p class="eyebrow">${esc(state.farmName||$t("Farm"))}</p><h1 class="page-title">Herd Scorecard</h1></div></div></header>
    <p class="score-year-label">${currentYear()} herd results</p>
    <section class="score-summary">
      <div class="score-summary-card"><strong>${pct(now.calvingRate)}</strong><span>Calving rate</span></div>
      <div class="score-summary-card"><strong>${pct(now.notCalvedRate)}</strong><span>Not calved yet</span></div>
      <div class="score-summary-card"><strong>${pct(now.survival)}</strong><span>Calf survival</span></div>
      <div class="score-summary-card"><strong>${pct(now.deadRate)}</strong><span>Dead calf rate</span></div>
      <div class="score-summary-card"><strong>${now.eligible}</strong><span>Eligible cows</span></div>
      <div class="score-summary-card"><strong>${now.calves}</strong><span>Calves recorded</span></div>
    </section>
    <div class="herd-table-wrap"><table class="herd-score-table">
      <thead><tr><th>Year</th><th>Eligible</th><th>Calved</th><th>Calving %</th><th>Live</th><th>Dead</th><th>Dead %</th></tr></thead>
      <tbody>${rows.map(r=>`<tr><td>${r.year}</td><td>${r.eligible}</td><td>${r.calved}</td><td>${pct(r.calvingRate)}</td><td class="status-live">${r.live}</td><td class="${r.dead?"status-dead":""}">${r.dead}</td><td>${pct(r.deadRate)}</td></tr>`).join("")}</tbody>
    </table></div>
    <p class="herd-score-note">A cow starts counting in the year of her first recorded calf and remains eligible in each following year.</p>

    <div class="herd-bottom-actions">
      <button class="never-calved-btn" id="notCalvedThisYearBtn">
        <span><strong>${state.cows.filter(c=>!(c.calves||[]).some(x=>Number(x.year)===currentYear())).length}</strong> cows haven’t calved this year</span>
        <span>View cows ›</span>
      </button>
      <button class="never-calved-btn performance-list-btn" id="worstPerformanceBtn">
        <span><strong>${performanceRows().rows.length}</strong> lowest calving rates</span>
        <span>View ›</span>
      </button>
    </div>
  </main>`);
  document.getElementById("backCattle").onclick=()=>appBack(()=>{view.page="cattle";render()});
  document.getElementById("notCalvedThisYearBtn").onclick=showNotCalvedThisYearModal;
  document.getElementById("worstPerformanceBtn").onclick=()=>{view.page="worstPerformance";render()};
}
function performanceRows(){
  const endYear=currentYear()-1;
  const startYear=endYear-4;
  const years=Array.from({length:5},(_,i)=>startYear+i);
  const rows=[];
  for(const cow of state.cows){
    const calves=Array.isArray(cow.calves)?cow.calves:[];
    if(!calves.length)continue;
    const firstYear=Math.min(...calves.map(c=>Number(c.year)).filter(Number.isFinite));
    const eligibleYears=years.filter(year=>year>=firstYear);
    if(!eligibleYears.length)continue;
    let liveYears=0,missedYears=0,deadYears=0;
    const byYear={};
    for(const year of years){
      if(year<firstYear){byYear[year]="na";continue}
      const yearCalves=calves.filter(c=>Number(c.year)===year);
      if(!yearCalves.length){byYear[year]="missed";missedYears++;continue}
      const hasLive=yearCalves.some(c=>!c.dead);
      if(hasLive){byYear[year]="live";liveYears++}
      else{byYear[year]="dead";deadYears++}
    }
    const livePct=liveYears/eligibleYears.length*100;
    const currentCalf=sortedCalves(cow).find(c=>Number(c.year)===currentYear())||null;
    rows.push({cow,firstYear,eligibleYears:eligibleYears.length,liveYears,missedYears,deadYears,livePct,byYear,currentMonth:currentCalf?monthName(Number(currentCalf.month)):""});
  }
  rows.sort((a,b)=>
    (a.livePct-b.livePct)||
    (b.missedYears-a.missedYears)||
    (b.eligibleYears-a.eligibleYears)||
    (b.deadYears-a.deadYears)||
    a.cow.brand.localeCompare(b.cow.brand,undefined,{numeric:true,sensitivity:"base"})
  );
  return{years,rows:rows.slice(0,20)};
}
function renderWorstPerformance(){
  const {years,rows}=performanceRows();
  const yearRange=`${years[0]}–${years[years.length-1]}`;
  const statusCell=(status)=>{
    if(status==="live")return $t('<span class="performance-status performance-live" title="Live calf" aria-label="Live calf">✓</span>');
    if(status==="dead")return $t('<span class="performance-status performance-dead" title="Calf died" aria-label="Calf died">✕</span>');
    if(status==="na")return $t('<span class="performance-status performance-na" title="Not yet eligible" aria-label="Not yet eligible"></span>');
    return $t('<span class="performance-status performance-missed" title="Did not calve" aria-label="Did not calve"></span>');
  };
  const statusTdClass=(status)=>status==="na"?"performance-cell-na":status==="missed"?"performance-cell-missed":"";
  usePage($T`<main class="screen performance-screen">
    <header class="topbar"><div class="back-title"><button class="icon-button" id="backScorecard">←</button><div><p class="eyebrow">Herd Scorecard</p><h1 class="page-title">Worst performers</h1></div></div></header>
    <p class="performance-intro">The lowest live-calf rates (up to 20 cows) from the five completed years ${yearRange}. The current year is shown only for reference and does not affect ranking.</p>
    <div class="performance-table-wrap"><table class="performance-table">
      <thead><tr><th>#</th><th>Cow</th>${years.map(y=>`<th>${y}</th>`).join("")}<th>%</th><th class="performance-current-head">${currentYear()}</th></tr></thead>
      <tbody>${rows.length?rows.map((row,index)=>`<tr>
        <td class="performance-rank">${index+1}</td>
        <td><button class="performance-cow-link" data-performance-cow="${attr(row.cow.id)}">${esc(row.cow.brand)}</button></td>
        ${years.map(y=>`<td class="${statusTdClass(row.byYear[y])}">${statusCell(row.byYear[y])}</td>`).join("")}
        <td class="performance-pct">${Math.round(row.livePct)}%</td>
        <td class="performance-current">${row.currentMonth?esc(row.currentMonth):"—"}</td>
      </tr>`).join(""):$T`<tr><td colspan="9" class="performance-empty">No cows have completed-year calving history yet.</td></tr>`}</tbody>
    </table></div>
    <div class="performance-legend"><span><b class="legend-check">✓</b> live calf</span><span><b class="legend-dead">✕</b> calf died</span><span><b class="legend-blank"></b> no calf</span><span><b class="legend-na"></b> not yet eligible</span></div>
    <p class="herd-score-note">Live % = years with a live calf ÷ eligible completed years. A cow becomes eligible in the year of her first recorded calf. Current-year calving month is excluded from the percentage and ranking.</p>
  </main>`);
  document.getElementById("backScorecard").onclick=()=>appBack(()=>{view.page="herdScorecard";render()});
  document.querySelectorAll("[data-performance-cow]").forEach(button=>button.onclick=()=>{
    view.cowId=button.dataset.performanceCow;
    view.cowReturnPage="worstPerformance";
    view.cowReturnListId=null;
    view.page="cow";
    render();
  });
}
function renderLists(){
  usePage($T`<main class="screen lists-screen">
    <header class="topbar"><div class="back-title"><button class="icon-button" id="backListsHome">←</button><div><p class="eyebrow">${esc(state.farmName||$t("Farm"))}</p><h1 class="page-title">Lists</h1></div></div><button class="primary small" id="newListBtn">+ New</button></header>
    ${!cowListsLoaded?$t('<div class="empty">Loading shared lists…</div>'):cowListsError?$T`<div class="empty"><strong>Could not load lists.</strong><br>${esc($t(cowListsError))}</div>`:cowLists.length?`<section class="cow-lists-grid">${cowLists.map(list=>`<button class="cow-list-card" data-list-id="${attr(list.id)}"><div><strong>${esc(list.name)}</strong><span>${list.cows.length} ${list.cows.length===1?$t("cow"):$t("cows")}</span>${list.createdAt?$T`<span class="cow-list-created">Created ${esc(new Intl.DateTimeFormat(dateLocale(),{month:"short",day:"numeric",year:"numeric"}).format(new Date(list.createdAt)))}</span>`:""}</div><span class="chevron">›</span></button>`).join("")}</section>`:$t('<div class="empty"><strong>No lists yet.</strong><br>Create a list such as “Cull cows 2026”.</div>')}
  </main>`);
  document.getElementById("backListsHome").onclick=()=>appBack(()=>{view.page="home";render()});
  document.getElementById("newListBtn").onclick=()=>showCreateListModal();
  document.querySelectorAll("[data-list-id]").forEach(button=>button.onclick=()=>{view.listId=button.dataset.listId;view.page="listDetail";render()});
}
function renderListDetail(){
  const list=cowListById(view.listId);
  if(cowListsLoaded&&!list){view.page="lists";return render()}
  usePage($T`<main class="screen lists-screen">
    <header class="topbar"><div class="back-title"><button class="icon-button" id="backAllLists">←</button><div><p class="eyebrow">Cow list</p><h1 class="page-title">${esc(list?.name||$t("Loading…"))}</h1></div></div>${list?'<button class="icon-button" id="listMenuBtn">•••</button>':''}</header>
    ${!list?$t('<div class="empty">Loading list…</div>'):list.cows.length?`<section class="list-cows-grid">${[...list.cows].sort((a,b)=>a.brand.localeCompare(b.brand,undefined,{numeric:true,sensitivity:"base"})).map(item=>$T`<div class="list-cow-row"><button class="list-cow-open" data-list-cow="${attr(item.cowId)}"><span class="list-cow-number">${esc(item.brand)}</span><span>Open profile ›</span></button><button class="list-cow-remove" data-remove-list-cow="${attr(item.cowId)}" aria-label="Remove cow ${attr(item.brand)} from list">×</button></div>`).join("")}</section>`:$t('<div class="empty"><strong>No cows in this list yet.</strong><br>Open a cow profile, tap •••, then choose Add to list.</div>')}
  </main>`);
  document.getElementById("backAllLists").onclick=()=>appBack(()=>{view.page="lists";render()});
  const menu=document.getElementById("listMenuBtn");if(menu)menu.onclick=()=>showListMenu(list);
  document.querySelectorAll("[data-list-cow]").forEach(button=>button.onclick=()=>{view.cowId=button.dataset.listCow;view.cowReturnPage="listDetail";view.cowReturnListId=list.id;view.page="cow";render()});
  document.querySelectorAll("[data-remove-list-cow]").forEach(button=>button.onclick=async()=>{
    const cowId=button.dataset.removeListCow;
    const cow=state.cows.find(c=>String(c.id)===String(cowId));
    if(!confirm($T`Remove cow ${cow?.brand||""} from ${list.name}?`))return;
    button.disabled=true;
    try{
      const response=await apiFetch(`/api/lists/${encodeURIComponent(list.id)}/cows/${encodeURIComponent(cowId)}`,{method:"DELETE"});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not remove cow"));
      await syncCowListsFromNeon({rerender:false});
      render();
    }catch(err){alert($T`Could not remove cow from the list. ${$t(err.message)}`);button.disabled=false}
  });
}
function showCreateListModal({cowId=null}={}){
  openModal($T`<form class="modal-card" id="createListForm"><p class="eyebrow">Cow lists</p><h2>Create new list</h2><div class="stack"><label><span>List name</span><input id="newListName" maxlength="100" required placeholder="e.g. Cull cows ${currentYear()}"></label></div><div class="modal-actions"><button type="button" class="soft" id="cancelCreateList">Cancel</button><button type="submit" class="primary" id="saveNewList">Create${cowId?$t(" & add cow"):""}</button></div></form>`,()=>{
    document.getElementById("cancelCreateList").onclick=closeModal;
    document.getElementById("createListForm").onsubmit=async event=>{
      event.preventDefault();
      const btn=document.getElementById("saveNewList");
      const name=document.getElementById("newListName").value.trim();
      if(!name)return;
      btn.disabled=true;btn.textContent=$t("Creating…");
      try{
        const list=await createCowList(name);
        if(cowId&&list?.id)await addCowToList(list.id,cowId);
        closeModal();
        if(view.page==="lists"||view.page==="listDetail")render();
      }catch(err){alert($T`Could not create list. ${$t(err.message)}`);btn.disabled=false;btn.textContent=cowId?$t("Create & add cow"):$t("Create")}
    };
  });
  requestAnimationFrame(()=>document.getElementById("newListName")?.focus());
}
async function showAddToListModal(cow){
  openModal($T`<div class="modal-card"><p class="eyebrow">Cow ${esc(cow.brand)}</p><h2>Add to list</h2><p class="muted">Loading shared farm lists…</p></div>`);
  await syncCowListsFromNeon({rerender:false});
  openModal($T`<div class="modal-card"><div class="section-heading"><div><p class="eyebrow">Cow ${esc(cow.brand)}</p><h2>Add to list</h2></div><button class="icon-button" id="closeAddToList">×</button></div>${cowListsError?`<div class="empty">${esc($t(cowListsError))}</div>`:$T`<div class="menu-list add-to-list-choices">${cowLists.map(list=>{const already=list.cows.some(item=>String(item.cowId)===String(cow.id));return `<button class="soft add-list-choice ${already?"already-added":""}" data-add-list="${attr(list.id)}" ${already?"disabled":""}><span>${esc(list.name)}</span><span>${already?$t("✓ Added"):$t("Add")}</span></button>`}).join("")}<button class="primary" id="createListFromCow">+ Create new list</button></div>`}</div>`,()=>{
    document.getElementById("closeAddToList").onclick=closeModal;
    const create=document.getElementById("createListFromCow");if(create)create.onclick=()=>showCreateListModal({cowId:cow.id});
    document.querySelectorAll("[data-add-list]").forEach(button=>button.onclick=async()=>{
      const original=button.innerHTML;button.disabled=true;button.innerHTML=$t('<span>Adding…</span>');
      try{await addCowToList(button.dataset.addList,cow.id);button.innerHTML=$t('<span>Added</span><span>✓</span>');setTimeout(closeModal,350)}
      catch(err){alert($T`Could not add cow to the list. ${$t(err.message)}`);button.disabled=false;button.innerHTML=original}
    });
  });
}
function showListMenu(list){
  openModal($T`<div class="modal-card"><p class="eyebrow">${esc(list.name)}</p><h2>List options</h2><div class="menu-list" style="margin-top:14px"><button class="soft" id="renameList">Rename list</button><button class="danger" id="deleteList">Delete list</button><button class="soft" id="closeListMenu">Cancel</button></div></div>`,()=>{
    document.getElementById("closeListMenu").onclick=closeModal;
    document.getElementById("renameList").onclick=()=>{
      openModal($T`<form class="modal-card" id="renameListForm"><p class="eyebrow">Cow list</p><h2>Rename list</h2><div class="stack"><label><span>List name</span><input id="renameListName" maxlength="100" required value="${attr(list.name)}"></label></div><div class="modal-actions"><button type="button" class="soft" id="cancelRenameList">Cancel</button><button type="submit" class="primary" id="saveRenameList">Save</button></div></form>`,()=>{
        document.getElementById("cancelRenameList").onclick=closeModal;
        document.getElementById("renameListForm").onsubmit=async event=>{event.preventDefault();const btn=document.getElementById("saveRenameList");const name=document.getElementById("renameListName").value.trim();if(!name)return;btn.disabled=true;btn.textContent=$t("Saving…");try{const response=await apiFetch(`/api/lists/${encodeURIComponent(list.id)}`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({name})});const data=await response.json().catch(()=>({}));if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not rename list"));await syncCowListsFromNeon({rerender:false});closeModal();render()}catch(err){alert($T`Could not rename list. ${$t(err.message)}`);btn.disabled=false;btn.textContent=$t("Save")}};
      });
    };
    document.getElementById("deleteList").onclick=async()=>{
      if(!confirm($T`Delete the list “${list.name}”? The cows and their records will not be deleted.`))return;
      const btn=document.getElementById("deleteList");btn.disabled=true;btn.textContent=$t("Deleting…");
      try{const response=await apiFetch(`/api/lists/${encodeURIComponent(list.id)}`,{method:"DELETE"});const data=await response.json().catch(()=>({}));if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not delete list"));await syncCowListsFromNeon({rerender:false});closeModal();view.listId=null;view.page="lists";render()}catch(err){alert($T`Could not delete list. ${$t(err.message)}`);btn.disabled=false;btn.textContent=$t("Delete list")}
    };
  });
}
function renderScorecard(){
  const cow=state.cows.find(c=>c.id===view.cowId);
  if(!cow){view.page="cattle";return render()}
  const s=statsFor(cow);
  const asc=[...cow.calves].sort((a,b)=>(a.year-b.year)||(a.month-b.month));
  const years=asc.length
    ? Array.from({length:currentYear()-asc[0].year+1},(_,i)=>asc[0].year+i)
    : [currentYear()];

  let prev=null;
  const rows=years.map(year=>{
    const yc=asc.filter(c=>c.year===year);
    const first=yc[0]||null;
    let interval="—";
    if(first&&prev) interval=$T`${monthsApart(prev,first)} mo`;
    if(first) prev=yc[yc.length-1];
    const dead=yc.some(c=>c.dead);
    return {
      year,
      birth:first?`${monthName(first.month)} ${first.year}`:"—",
      result:first?(dead?$t("Dead"):$t("Live")):"—",
      interval
    };
  });

  usePage($T`<main class="screen">
    <header class="topbar">
      <div class="back-title">
        <button class="icon-button" id="backCow">←</button>
        <div>
          <p class="eyebrow">Cow ${esc(cow.brand)}</p>
          <h1 class="page-title">Scorecard</h1>
        </div>
      </div>
    </header>

    <section class="score-summary">
      <div class="score-summary-card"><strong>${pct(s.calvingRate)}</strong><span>Calving rate</span></div>
      <div class="score-summary-card"><strong>${pct(s.survival)}</strong><span>Calf survival</span></div>
      <div class="score-summary-card"><strong>${pct(s.deadRate)}</strong><span>Dead calf rate</span></div>
      <div class="score-summary-card"><strong>${s.avgInterval==null?"—":s.avgInterval.toFixed(1)+$t(" mo")}</strong><span>Avg. calving interval</span></div>
    </section>

    <div class="score-table-wrap">
      <table class="score-table">
        <thead>
          <tr>
            <th>Year</th>
            <th>Birth</th>
            <th>Result</th>
            <th>Interval</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(r=>`<tr>
            <td>${r.year}</td>
            <td>${r.birth}</td>
            <td class="${r.result==="Dead"?"status-dead":r.result==="Live"?"status-live":""}">${r.result}</td>
            <td>${r.interval}</td>
          </tr>`).join("")}
        </tbody>
        <tfoot>
          <tr>
            <th>Total</th>
            <td>${s.total} calves</td>
            <td>${s.live} live · ${s.dead} dead</td>
            <td>${s.avgInterval==null?"—":s.avgInterval.toFixed(1)+$t(" mo avg")}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  </main>`);
  document.getElementById("backCow").onclick=()=>appBack(()=>{view.page="cow";render()})
}
let chatSyncInFlight=null;
async function syncMessagesFromNeon({rerender=true}={}){
  if(chatSyncInFlight)return chatSyncInFlight;
  chatSyncInFlight=(async()=>{
    try{
      const response=await apiFetch("/api/messages",{headers:{Accept:"application/json"},cache:"no-store"});
      const data=await response.json();
      if(!response.ok||!data.ok||!Array.isArray(data.messages))throw new Error(data.error||data.message||$t("Could not load messages"));
      state.notes=data.messages.map(m=>({
        id:m.id,
        authUserId:m.auth_user_id||"",
        user:m.display_name||$t("User"),
        timestamp:m.created_at,
        text:m.message_text||"",
        photo:m.photo_url||null,
        shared:true
      }));
      const livePhotoIds=new Set(state.notes.filter(n=>n.photo).map(n=>String(n.id)));
      for(const id of [...chatPhotoUrls.keys()])if(!livePhotoIds.has(id))releaseChatPhotoUrl(id);
      saveState();
      if(rerender&&view.page==="chat")renderChat();
      else if(rerender&&view.page==="home")renderHome();
      return true;
    }catch(err){console.error("Could not sync Farm Chat from Neon",err);return false}
    finally{chatSyncInFlight=null}
  })();
  return chatSyncInFlight;
}

function renderChatTextWithCowLinks(text){
  const value=String(text||"");
  if(!value)return "";

  const matches=[];
  const lowerValue=value.toLowerCase();

  for(const cow of state.cows){
    const brand=String(cow.brand||"").trim();
    if(!brand)continue;

    const lowerBrand=brand.toLowerCase();
    let from=0;

    while(from<value.length){
      const index=lowerValue.indexOf(lowerBrand,from);
      if(index<0)break;

      const before=index>0?value[index-1]:"";
      const after=index+brand.length<value.length?value[index+brand.length]:"";
      const beforeIsWord=!!before&&/[A-Za-z0-9]/.test(before);
      const afterIsWord=!!after&&/[A-Za-z0-9]/.test(after);

      if(!beforeIsWord&&!afterIsWord){
        matches.push({start:index,end:index+brand.length,cow});
      }

      from=index+Math.max(1,brand.length);
    }
  }

  if(!matches.length)return `<div class="message-text">${esc(value)}</div>`;

  matches.sort((a,b)=>(a.start-b.start)||((b.end-b.start)-(a.end-a.start)));
  const chosen=[];
  let lastEnd=-1;

  for(const match of matches){
    if(match.start<lastEnd)continue;
    chosen.push(match);
    lastEnd=match.end;
  }

  let html="";
  let pos=0;

  for(const match of chosen){
    html+=esc(value.slice(pos,match.start));
    const shown=value.slice(match.start,match.end);
    html+=$T`<button class="message-cow-link inline" type="button" data-chat-cow="${attr(match.cow.id)}" aria-label="Open cow ${attr(match.cow.brand)}">${esc(shown)}</button>`;
    pos=match.end;
  }

  html+=esc(value.slice(pos));
  return `<div class="message-text message-text-with-links">${html}</div>`;
}

const CHAT_COLORS=["#c46a3b","#3d7a8c","#7a5a9c","#4f8a4a","#b4851f","#a5486b","#5a6fb0","#2f8a7a"];
function chatColor(name){let h=2166136261;for(const ch of String(name||"")){h^=ch.charCodeAt(0);h=Math.imul(h,16777619)>>>0}return CHAT_COLORS[h%CHAT_COLORS.length]}
function chatInitials(name){const parts=String(name||"?").trim().split(/\s+/);return ((parts[0]?.[0]||"?")+(parts.length>1?parts[parts.length-1][0]:"")).toUpperCase()}
function isMyMessage(n){return n.authUserId&&state.memberId?String(n.authUserId)===String(state.memberId):n.user===state.currentUser}
function chatPeopleCount(notes){return new Set(notes.map(n=>n.user)).size}
function chatDayLabel(iso){
  const d=new Date(iso),today=new Date(),y=new Date();y.setDate(today.getDate()-1);
  if(d.toDateString()===today.toDateString())return $t("Today");
  if(d.toDateString()===y.toDateString())return $t("Yesterday");
  return new Intl.DateTimeFormat(dateLocale(),{weekday:"short",month:"short",day:"numeric",...(d.getFullYear()!==today.getFullYear()?{year:"numeric"}:{})}).format(d);
}
function chatTime(iso){return new Intl.DateTimeFormat(dateLocale(),{hour:"numeric",minute:"2-digit"}).format(new Date(iso))}
function renderChatMessages(notes){
  let html="",lastDay="";
  notes.forEach((n,i)=>{
    const day=new Date(n.timestamp).toDateString();
    if(day!==lastDay){html+=`<div class="chat-day"><span>${esc(chatDayLabel(n.timestamp))}</span></div>`;lastDay=day}
    const prev=notes[i-1],next=notes[i+1];
    const near=(a,b)=>a&&b&&a.user===b.user&&new Date(a.timestamp).toDateString()===new Date(b.timestamp).toDateString()&&Math.abs(new Date(b.timestamp)-new Date(a.timestamp))<5*60*1000;
    const first=!near(prev,n),last=!near(n,next);
    const me=isMyMessage(n);
    html+=$T`<div class="message-row ${me?"me":"them"} ${first?"first":""} ${last?"last":""}">
      ${me?"":`<div class="chat-avatar" style="background:${chatColor(n.user)}" ${last?"":"data-hidden"} aria-hidden="true">${esc(chatInitials(n.user))}</div>`}
      <article class="message-bubble ${n.photo?"has-photo":""}" data-message-id="${attr(n.id)}">
        ${!me&&first?`<div class="message-author" style="color:${chatColor(n.user)}">${esc(n.user)}</div>`:""}
        ${n.photo?$T`<button class="chat-photo-button" type="button" data-chat-photo-id="${attr(n.id)}" data-photo-shell><div class="chat-photo-loading">Loading photo…</div><img data-chat-media-id="${attr(n.id)}" alt="Farm chat photo" hidden></button>`:""}
        ${n.text?renderChatTextWithCowLinks(n.text):""}
        <div class="message-foot"><time title="${attr(formatDateTime(n.timestamp))}">${chatTime(n.timestamp)}</time><button class="message-menu-btn" type="button" data-message-menu="${attr(n.id)}" aria-label="Message options">⌄</button></div>
      </article>
    </div>`;
  });
  return html;
}
function renderChat(){
  const notes=[...state.notes].sort((a,b)=>new Date(a.timestamp)-new Date(b.timestamp));
  const media=notes.filter(n=>n.photo);
  usePage($T`<main class="screen chat-screen">
    <header class="topbar chat-header">
      <div class="back-title">
        <button class="icon-button" id="backHome">←</button>
        <div class="chat-title">
          <img class="chat-group-avatar" src="icon-192.png" alt="" width="40" height="40">
          <div class="chat-title-copy">
            <h1 class="page-title">Farm Chat</h1>
            <p class="chat-subtitle">${esc(state.farmName||$t("Farm"))}${chatPeopleCount(notes)?` · ${chatPeopleCount(notes)} ${chatPeopleCount(notes)===1?$t("person"):$t("people")}`:""}</p>
          </div>
        </div>
      </div>
      <button class="chat-media-btn" id="openMedia" type="button" aria-label="Photos"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="m4 17 5-4.5 3.5 3 3-2.5 4.5 4"/></svg>${media.length?`<span>${media.length}</span>`:""}</button>
    </header>

    <section class="chat-list" id="chatList">
      ${notes.length?renderChatMessages(notes):$T`<div class="chat-empty"><div class="chat-empty-icon">💬</div><strong>No messages yet</strong><span>Say hello to the farm.</span></div>`}
    </section>

    ${termsAccepted===false?$T`<section class="chat-composer chat-terms"><p>Farm Chat is shared with everyone on your farm. Be respectful: abusive messages can be reported and removed. By continuing you agree to the <a href="terms.html" target="_blank" rel="noopener">Terms of Use</a>.</p><button class="primary" id="acceptChatTerms" type="button">Agree and continue</button></section>`:""}
    <section class="chat-composer" ${termsAccepted===false?"hidden":""}>
      <form id="chatForm" class="chat-compose-box">
        <div class="chat-photo-preview" id="chatPhotoPreview" hidden></div>
        <div class="composer-row">
          <label class="photo-button" id="chatPhotoLabel" aria-label="Add photo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5h3l1.6-2.5h6.8L17 8.5h3v10.5H4z"/><circle cx="12" cy="13.3" r="3.3"/></svg><input id="chatPhotoInput" type="file" accept="image/*"></label>
          <textarea id="chatText" rows="1" maxlength="500" placeholder="Message"></textarea>
          <button class="chat-send" id="chatSendBtn" type="submit" aria-label="Send"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button>
        </div>
      </form>
    </section>
  </main>`);
  document.getElementById("backHome").onclick=()=>{pendingPhoto=null;appBack(()=>{view.page="home";render()})};
  document.getElementById("openMedia").onclick=()=>showChatMedia(notes);
  const termsBtn=document.getElementById("acceptChatTerms");
  if(termsBtn)termsBtn.onclick=async()=>{
    termsBtn.disabled=true;
    try{
      const response=await apiFetch("/api/terms",{method:"POST"});
      if(!response.ok)throw new Error($t("Please try again."));
      termsAccepted=true;renderChat();
    }catch(err){alert($T`Could not save. ${$t(err.message)}`);termsBtn.disabled=false}
  };
  setupChatComposer();
  hydrateChatPhotos(document);
  document.querySelectorAll("[data-chat-photo-id]").forEach(btn=>{btn.onclick=()=>{const n=state.notes.find(x=>String(x.id)===String(btn.dataset.chatPhotoId));if(n)openPhotoViewer(n)}});
  document.querySelectorAll("[data-message-menu]").forEach(btn=>{btn.onclick=()=>showMessageMenu(btn.dataset.messageMenu)});
  document.querySelectorAll(".message-bubble[data-message-id]").forEach(bubble=>{
    // Press and hold a message to open its options, like other chat apps.
    let timer=null;
    const cancel=()=>{clearTimeout(timer);timer=null};
    bubble.addEventListener("touchstart",()=>{cancel();timer=setTimeout(()=>{timer=null;navigator.vibrate?.(10);showMessageMenu(bubble.dataset.messageId)},550)},{passive:true});
    ["touchend","touchmove","touchcancel"].forEach(ev=>bubble.addEventListener(ev,cancel,{passive:true}));
    bubble.addEventListener("contextmenu",e=>{e.preventDefault();showMessageMenu(bubble.dataset.messageId)});
  });
  document.querySelectorAll("[data-chat-cow]").forEach(btn=>{btn.onclick=()=>{
    const cow=state.cows.find(c=>String(c.id)===String(btn.dataset.chatCow));
    if(!cow)return;
    view.cowId=cow.id;
    view.cowReturnPage="chat";
    view.cowReturnListId=null;
    view.page="cow";
    render();
  }});
  const list=document.getElementById("chatList");
  if(list)list.scrollTop=list.scrollHeight;
}

function showMessageMenu(messageId){
  const message=state.notes.find(n=>String(n.id)===String(messageId));
  if(!message)return;
  const mine=isMyMessage(message);
  openModal($T`<div class="modal-card"><div class="section-heading"><div><p class="eyebrow">Farm Chat</p><h2>Message options</h2></div><button class="icon-button" id="closeMessageMenu">×</button></div><div class="menu-list">${mine?"":$T`<button class="soft" id="reportChatMessage" type="button">Report</button><button class="soft" id="blockChatPerson" type="button">Block ${esc(message.user||$t("this person"))}</button>`}${mine||adminAccess===true?$t('<button class="danger message-delete-action" id="deleteChatMessage" type="button">Delete message</button>'):""}</div></div>`,()=>{
    document.getElementById("closeMessageMenu").onclick=closeModal;
    const reportBtn=document.getElementById("reportChatMessage");if(reportBtn)reportBtn.onclick=()=>showReportMessage(message);
    const blockBtn=document.getElementById("blockChatPerson");if(blockBtn)blockBtn.onclick=()=>blockPerson(message);
    const deleteBtn=document.getElementById("deleteChatMessage");if(deleteBtn)deleteBtn.onclick=async()=>{
      if(!confirm($t("Delete this message for everyone?")))return;
      const btn=document.getElementById("deleteChatMessage");btn.disabled=true;btn.textContent=$t("Deleting…");
      try{
        const response=await apiFetch(`/api/messages/${encodeURIComponent(messageId)}`,{method:"DELETE"});
        const data=await response.json();
        if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not delete message"));
        releaseChatPhotoUrl(messageId);
        state.notes=state.notes.filter(n=>String(n.id)!==String(messageId));saveState();closeModal();renderChat();
      }catch(err){alert($T`Could not delete message. ${$t(err.message)}`);btn.disabled=false;btn.textContent=$t("Delete message")}
    };
  });
}

function showChatMedia(notes=state.notes){
  const media=[...notes].filter(n=>n.photo).sort((a,b)=>new Date(b.timestamp)-new Date(a.timestamp));
  openModal($T`<div class="modal-card media-modal"><div class="section-heading"><div><p class="eyebrow">Farm Chat</p><h2>Media</h2></div><button class="icon-button" id="closeMedia">×</button></div>${media.length?`<div class="media-grid">${media.map(n=>$T`<button type="button" class="media-thumb" data-media-message-id="${attr(n.id)}"><div class="media-thumb-photo" data-photo-shell><div class="chat-photo-loading">Loading…</div><img data-chat-media-id="${attr(n.id)}" alt="Photo sent by ${attr(n.user)}" hidden></div><span>${esc(n.user)} · ${shortDate(n.timestamp)}</span></button>`).join("")}</div>`:$T`<div class="empty media-empty"><strong>No shared photos yet.</strong><br>Photos sent in Farm Chat will appear here.</div>`}</div>`,()=>{
    document.getElementById("closeMedia").onclick=closeModal;
    hydrateChatPhotos(modalRoot);
    modalRoot.querySelectorAll("[data-media-message-id]").forEach(btn=>btn.onclick=()=>{const n=state.notes.find(x=>String(x.id)===String(btn.dataset.mediaMessageId));if(n)openPhotoViewer(n)});
  });
}

function openPhotoViewer(message){
  if(!message?.id)return;
  const viewer=document.createElement("div");
  viewer.className="photo-viewer";
  viewer.innerHTML=$T`
    <button type="button" class="photo-viewer-close" aria-label="Close">×</button>
    <div class="photo-viewer-stage">
      <div class="photo-viewer-loading">Loading photo…</div>
      <img class="photo-viewer-image" alt="Photo posted by ${attr(message.user||$t("User"))}" hidden>
    </div>
    <div class="photo-viewer-info"><strong>${esc(message.user||$t("User"))}</strong><span>${formatDateTime(message.timestamp)}</span></div>
  `;
  document.body.appendChild(viewer);

  const stage=viewer.querySelector(".photo-viewer-stage");
  const img=viewer.querySelector(".photo-viewer-image");
  const loading=viewer.querySelector(".photo-viewer-loading");
  const close=()=>viewer.remove();

  getChatPhotoUrl(message.id).then(url=>{
    if(!viewer.isConnected)return;
    img.src=url;img.hidden=false;loading.hidden=true;
  }).catch(err=>{if(viewer.isConnected)loading.textContent=$t(err.message)||$t("Could not load photo")});

  viewer.querySelector(".photo-viewer-close").onclick=close;
  viewer.addEventListener("click",e=>{
    if(e.target===viewer||e.target===stage)close();
  });

  let scale=1,startDist=0,startScale=1;
  let x=0,y=0,startX=0,startY=0,dragging=false;
  let lastTap=0;

  const apply=()=>{
    img.style.transform=$T`translate(${x}px,${y}px) scale(${scale})`;
  };

  const clampScale=v=>Math.max(1,Math.min(4,v));

  const distance=touches=>{
    const [a,b]=touches;
    return Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
  };

  stage.addEventListener("touchstart",e=>{
    if(e.touches.length===2){
      startDist=distance(e.touches);
      startScale=scale;
      dragging=false;
    }else if(e.touches.length===1 && scale>1){
      dragging=true;
      startX=e.touches[0].clientX-x;
      startY=e.touches[0].clientY-y;
    }
  },{passive:false});

  stage.addEventListener("touchmove",e=>{
    if(e.touches.length===2){
      e.preventDefault();
      const d=distance(e.touches);
      scale=clampScale(startScale*(d/startDist));
      if(scale===1){x=0;y=0}
      apply();
    }else if(e.touches.length===1 && dragging && scale>1){
      e.preventDefault();
      x=e.touches[0].clientX-startX;
      y=e.touches[0].clientY-startY;
      apply();
    }
  },{passive:false});

  stage.addEventListener("touchend",e=>{
    if(e.touches.length===0)dragging=false;
  });

  stage.addEventListener("dblclick",()=>{
    if(scale>1){scale=1;x=0;y=0}
    else scale=2;
    apply();
  });

  img.addEventListener("click",e=>{
    const now=Date.now();
    if(now-lastTap<300){
      if(scale>1){scale=1;x=0;y=0}
      else scale=2;
      apply();
    }
    lastTap=now;
    e.stopPropagation();
  });
}

function setupChatComposer(){
  const form=document.getElementById("chatForm"),input=document.getElementById("chatText"),btn=document.getElementById("chatSendBtn"),photoInput=document.getElementById("chatPhotoInput"),photoLabel=document.getElementById("chatPhotoLabel"),preview=document.getElementById("chatPhotoPreview");
  let previewUrl=null;
  const grow=()=>{input.style.height="auto";input.style.height=Math.min(input.scrollHeight,120)+"px";form.classList.toggle("has-content",!!input.value.trim()||!!pendingPhoto)};
  input.addEventListener("input",grow);
  const clearPreview=()=>{
    if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=null}
    pendingPhoto=null;
    photoInput.value="";
    preview.hidden=true;preview.innerHTML="";
    photoLabel.classList.remove("is-preparing");
    
  };
  photoInput.onchange=async()=>{
    const chosen=photoInput.files?.[0];
    if(!chosen){clearPreview();return}
    photoLabel.classList.add("is-preparing");btn.disabled=true;
    try{
      const prepared=await prepareChatPhoto(chosen);
      pendingPhoto=prepared;
      if(previewUrl)URL.revokeObjectURL(previewUrl);
      previewUrl=URL.createObjectURL(prepared);
      preview.innerHTML=$T`<div class="chat-photo-preview-card"><img src="${attr(previewUrl)}" alt="Photo ready to send"><div><strong>Photo ready</strong><span>${Math.max(1,Math.round(prepared.size/1024))} KB</span></div><button type="button" class="icon-button chat-photo-remove" aria-label="Remove photo">×</button></div>`;
      preview.hidden=false;
      preview.querySelector(".chat-photo-remove").onclick=()=>{clearPreview();grow()};
      grow();
    }catch(err){
      clearPreview();
      alert($t(err.message)||$t("Could not prepare that photo."));
    }finally{
      photoLabel.classList.remove("is-preparing");btn.disabled=false;
    }
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    const text=input.value.trim();
    if(!text&&!pendingPhoto)return;
    btn.disabled=true;btn.classList.add("is-sending");photoInput.disabled=true;
    try{
      let response;
      if(pendingPhoto){
        const formData=new FormData();
        formData.append("photo",pendingPhoto,pendingPhoto.name||`farm-photo-${Date.now()}.jpg`);
        if(text)formData.append("message_text",text);
        response=await apiFetch("/api/messages/photo",{method:"POST",body:formData});
      }else{
        response=await apiFetch("/api/messages",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message_text:text})});
      }
      const data=await response.json();
      if(!response.ok||!data.ok||!data.message)throw new Error(data.error||data.message||$t("Could not send message"));
      const m=data.message;
      state.notes.push({id:m.id,authUserId:m.auth_user_id||"",user:m.display_name||state.currentUser||$t("User"),timestamp:m.created_at,text:m.message_text||"",photo:m.photo_url||null,shared:true});
      if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=null}
      pendingPhoto=null;saveState();renderChat();
    }catch(err){alert($T`Could not send message. ${$t(err.message)}`);btn.disabled=false;btn.classList.remove("is-sending");photoInput.disabled=false}
  };
}

function openModal(html,onReady){modalRoot.innerHTML=`<div class="modal-backdrop"><section class="modal">${html}</section></div>`;const b=modalRoot.querySelector(".modal-backdrop");b.onclick=e=>{if(e.target===b)closeModal()};onReady?.()}
function closeModal(){modalRoot.innerHTML=""}
function showOwnersModal(){
  const owners=[...state.owners].filter(o=>o?.name).sort((a,b)=>a.name.localeCompare(b.name));
  openModal($T`<div class="modal-card owners-manage-modal">
    <div class="section-heading">
      <div><p class="eyebrow">Filter cattle</p><h2>Owners</h2></div>
      <button class="icon-button" id="closeModal">×</button>
    </div>

    <form class="owner-add-row" id="addOwnerForm">
      <input id="addOwnerName" maxlength="80" placeholder="New owner name" autocomplete="off">
      <button type="submit" class="soft owner-add-btn">+ Add</button>
    </form>

    <div class="owner-list owner-manage-list">
      ${owners.map(o=>$T`
        <div class="owner-manage-row">
          <button class="owner-choice" data-owner="${attr(o.name)}">${esc(o.name)}</button>
          <button type="button" class="owner-more-btn" data-owner-more="${attr(o.id)}" aria-label="Options for ${attr(o.name)}">⋮</button>
        </div>`).join("")}
      <div class="owner-manage-row owner-no-owner-row">
        <button class="owner-choice" data-no-owner="1">No owner</button>
      </div>
    </div>
  </div>`,()=>{
    document.getElementById("closeModal").onclick=closeModal;

    const noOwnerBtn=modalRoot.querySelector("[data-no-owner]");
    if(noOwnerBtn)noOwnerBtn.onclick=()=>{
      view.ownerFilter="__NO_OWNER__";
      closeModal();
      render();
    };

    modalRoot.querySelectorAll("[data-owner]").forEach(b=>b.onclick=()=>{
      view.ownerFilter=b.dataset.owner;
      closeModal();
      render();
    });

    document.getElementById("addOwnerForm").onsubmit=async e=>{
      e.preventDefault();
      const input=document.getElementById("addOwnerName");
      const name=input.value.trim();
      if(!name)return;
      const btn=e.currentTarget.querySelector('button[type="submit"]');
      btn.disabled=true;
      btn.textContent=$t("Adding…");
      try{
        await ensureOwnerByName(name);
        showOwnersModal();
      }catch(err){
        alert($T`Could not add owner. ${$t(err.message)}`);
        btn.disabled=false;
        btn.textContent=$t("+ Add");
      }
    };

    modalRoot.querySelectorAll("[data-owner-more]").forEach(btn=>btn.onclick=()=>{
      const owner=ownerById(btn.dataset.ownerMore);
      if(owner)showOwnerOptions(owner);
    });
  });
}

function showOwnerOptions(owner){
  openModal($T`<div class="modal-card">
    <div class="section-heading">
      <div><p class="eyebrow">Owner</p><h2>${esc(owner.name)}</h2></div>
      <button class="icon-button" id="closeOwnerOptions">×</button>
    </div>
    <div class="menu-list" style="margin-top:14px">
      <button class="soft" id="editOwnerBtn">Edit owner</button>
      <button class="danger" id="deleteOwnerBtn">Delete owner</button>
      <button class="soft" id="backOwnersBtn">Back</button>
    </div>
  </div>`,()=>{
    document.getElementById("closeOwnerOptions").onclick=closeModal;
    document.getElementById("backOwnersBtn").onclick=showOwnersModal;
    document.getElementById("editOwnerBtn").onclick=()=>showEditOwnerModal(owner);
    document.getElementById("deleteOwnerBtn").onclick=()=>deleteOwnerFromMenu(owner);
  });
}

function showEditOwnerModal(owner){
  openModal($T`<form class="modal-card" id="editOwnerForm">
    <p class="eyebrow">Owner</p>
    <h2>Edit owner</h2>
    <div class="stack" style="margin-top:14px">
      <label><span>Name</span><input id="editOwnerName" maxlength="80" value="${attr(owner.name)}" required autocomplete="off"></label>
    </div>
    <div class="modal-actions">
      <button type="button" class="soft" id="cancelEditOwner">Cancel</button>
      <button type="submit" class="primary" id="saveEditOwner">Save</button>
    </div>
  </form>`,()=>{
    document.getElementById("cancelEditOwner").onclick=showOwnersModal;
    document.getElementById("editOwnerForm").onsubmit=async e=>{
      e.preventDefault();
      const name=document.getElementById("editOwnerName").value.trim();
      if(!name)return;
      const btn=document.getElementById("saveEditOwner");
      btn.disabled=true;
      btn.textContent=$t("Saving…");
      try{
        const response=await apiFetch(`/api/owners/${encodeURIComponent(owner.id)}`,{
          method:"PUT",
          headers:{"Content-Type":"application/json"},
          body:JSON.stringify({name})
        });
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not edit owner"));
        const oldName=owner.name;
        owner.name=String(data.owner?.name||name);
        state.cows.forEach(c=>{
          if(String(c.ownerId||"")===String(owner.id))c.owner=owner.name;
        });
        if(view.ownerFilter===oldName)view.ownerFilter=owner.name;
        saveState();
        showOwnersModal();
        render();
      }catch(err){
        alert($T`Could not edit owner. ${$t(err.message)}`);
        btn.disabled=false;
        btn.textContent=$t("Save");
      }
    };
  });
}

async function deleteOwnerFromMenu(owner){
  if(!confirm($T`Delete owner ${owner.name}? Cows assigned to this owner will be changed to no owner.`))return;
  const btn=document.getElementById("deleteOwnerBtn");
  if(btn){btn.disabled=true;btn.textContent=$t("Deleting…")}
  try{
    const response=await apiFetch(`/api/owners/${encodeURIComponent(owner.id)}`,{method:"DELETE"});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not delete owner"));
    state.owners=state.owners.filter(o=>String(o.id)!==String(owner.id));
    state.cows.forEach(c=>{
      if(String(c.ownerId||"")===String(owner.id)){
        c.ownerId=null;
        c.owner="";
      }
    });
    if(view.ownerFilter===owner.name)view.ownerFilter="";
    saveState();
    showOwnersModal();
    render();
  }catch(err){
    alert($T`Could not delete owner. ${$t(err.message)}`);
    if(btn){btn.disabled=false;btn.textContent=$t("Delete owner")}
  }
}

function showAddMenu(){
  openModal($T`<section class="modal-card add-menu-modal">
    <p class="eyebrow">Add to herd</p>
    <h2>What would you like to add?</h2>

    <div class="add-choice-grid">
      <button type="button" class="add-choice" id="chooseAddCow">
        <span class="add-choice-icon">＋</span>
        <span>
          <strong>Add cow</strong>
          <small>Add one cow to the herd</small>
        </span>
      </button>

      <button type="button" class="add-choice" id="chooseAddCalves">
        <span class="add-choice-icon">＋</span>
        <span>
          <strong>Add calves</strong>
          <small>Add calves to several cows at once</small>
        </span>
      </button>
    </div>

    <div class="modal-actions">
      <button type="button" class="soft" id="closeAddMenu">Cancel</button>
    </div>
  </section>`,()=>{
    document.getElementById("closeAddMenu").onclick=closeModal;
    document.getElementById("chooseAddCow").onclick=()=>{
      closeModal();
      showAddCowModal();
    };
    document.getElementById("chooseAddCalves").onclick=()=>{
      closeModal();
      showBatchCalvesModal();
    };
  });
}

function showBatchCalvesModal(){
  const now=new Date();
  const batch={
    month:now.getMonth()+1,
    year:currentYear(),
    brands:[],
    details:{}
  };

  const parseBrands=text=>{
    const raw=text.split(/[\s,;]+/).map(x=>x.trim()).filter(Boolean);
    return [...new Set(raw)];
  };

  const getCowByBrand=brand=>state.cows.find(c=>String(c.brand).trim()===String(brand).trim());

  const renderRows=brands=>{
    const valid=brands.map(brand=>({brand,cow:getCowByBrand(brand)}));
    const wrap=document.getElementById("batchCowRows");
    if(!wrap)return;

    wrap.innerHTML=valid.length?valid.map(({brand,cow})=>{
      if(!cow){
        return $T`<div class="batch-cow-row invalid">
          <div class="batch-cow-main">
            <strong>${esc(brand)}</strong>
            <span>Not found</span>
          </div>
        </div>`;
      }

      const d=batch.details[cow.id]||{gender:"",color:"",dead:false,notes:"",open:false};
      batch.details[cow.id]=d;

      return $T`<div class="batch-cow-row" data-batch-cow="${cow.id}">
        <div class="batch-cow-main">
          <div>
            <strong>Cow ${esc(cow.brand)}</strong>
            <span>${esc(cow.owner||$t("No owner"))}</span>
          </div>
          <button type="button" class="link-btn batch-info-toggle" data-toggle="${cow.id}">
            ${d.open?$t("Hide information"):$t("Add information")}
          </button>
        </div>

        <div class="batch-cow-details ${d.open?"":"hidden"}" data-details="${cow.id}">
          <label>
            <span>Gender</span>
            <select data-field="gender" data-id="${cow.id}">
              <option value="">Optional</option>
              <option value="Heifer" ${d.gender==="Heifer"?"selected":""}>Heifer</option>
              <option value="Bull" ${d.gender==="Bull"?"selected":""}>Bull</option>
            </select>
          </label>

          <label>
            <span>Color</span>
            <input data-field="color" data-id="${cow.id}" maxlength="60" value="${attr(d.color||"")}" placeholder="Optional">
          </label>

          <label class="checkbox-row">
            <input type="checkbox" data-field="dead" data-id="${cow.id}" ${d.dead?"checked":""}>
            <span>Dead calf</span>
          </label>

          <label>
            <span>Notes</span>
            <textarea data-field="notes" data-id="${cow.id}" rows="3" maxlength="1000" placeholder="Optional">${esc(d.notes||"")}</textarea>
          </label>
        </div>
      </div>`;
    }).join(""):$T`<div class="empty">Enter cow ${idNumber(true)} above.</div>`;

    wrap.querySelectorAll("[data-toggle]").forEach(btn=>{
      btn.onclick=()=>{
        const id=btn.dataset.toggle;
        batch.details[id].open=!batch.details[id].open;
        renderRows(batch.brands);
      };
    });

    wrap.querySelectorAll("[data-field]").forEach(el=>{
      const id=el.dataset.id;
      const field=el.dataset.field;
      const save=()=>{
        batch.details[id][field]=field==="dead"?el.checked:el.value;
      };
      el.addEventListener(field==="dead"?"change":"input",save);
      if(el.tagName==="SELECT")el.addEventListener("change",save);
    });
  };

  openModal($T`<form class="modal-card batch-calves-modal" id="batchCalvesForm">
    <p class="eyebrow">Batch entry</p>
    <h2>Add calves</h2>
    <p class="muted">Use one birth date for all of these calves, then optionally add details for each cow.</p>

    <div class="batch-date-row">
      <label>
        <span>Month</span>
        <select id="batchMonth">
          ${Array.from({length:12},(_,i)=>i+1).map(m=>`<option value="${m}" ${m===batch.month?"selected":""}>${fullMonthName(m)}</option>`).join("")}
        </select>
      </label>
      <label>
        <span>Year</span>
        <input id="batchYear" type="number" min="1900" max="2200" value="${batch.year}" required>
      </label>
    </div>

    <label>
      <span>${isTagFarm()?$t("Cow tag numbers"):$t("Cow brand numbers")}</span>
      <textarea id="batchBrands" rows="4" placeholder="Example: ${idExamples()}"></textarea>
      <small class="field-help">Separate numbers with spaces, commas, or new lines.</small>
    </label>

    <div class="batch-cow-list" id="batchCowRows">
      <div class="empty">Enter cow ${idNumber(true)} above.</div>
    </div>

    <div class="modal-actions batch-actions">
      <button type="button" class="soft" id="cancelBatchCalves">Cancel</button>
      <button type="submit" class="primary" id="saveBatchCalves">Save calves</button>
    </div>
  </form>`,()=>{
    const brandsInput=document.getElementById("batchBrands");
    const monthInput=document.getElementById("batchMonth");
    const yearInput=document.getElementById("batchYear");

    document.getElementById("cancelBatchCalves").onclick=closeModal;

    const syncBrands=()=>{
      batch.brands=parseBrands(brandsInput.value);
      renderRows(batch.brands);
    };
    brandsInput.addEventListener("input",syncBrands);

    monthInput.addEventListener("change",()=>batch.month=Number(monthInput.value));
    yearInput.addEventListener("input",()=>batch.year=Number(yearInput.value));

    document.getElementById("batchCalvesForm").onsubmit=async e=>{
      e.preventDefault();
      batch.month=Number(monthInput.value);
      batch.year=Number(yearInput.value);
      batch.brands=parseBrands(brandsInput.value);

      const cows=batch.brands.map(getCowByBrand).filter(Boolean);
      const unknown=batch.brands.filter(b=>!getCowByBrand(b));

      if(!batch.brands.length){
        alert($T`Enter at least one cow ${idNumber()}.`);
        return;
      }
      if(unknown.length){
        alert($T`These cow numbers were not found: ${unknown.join(", ")}`);
        return;
      }
      if(!cows.length)return;

      const saveBtn=document.getElementById("saveBatchCalves");
      saveBtn.disabled=true;
      saveBtn.textContent=$T`Saving 0/${cows.length}…`;

      let saved=0;
      try{
        for(const cow of cows){
          const d=batch.details[cow.id]||{};
          const response=await apiFetch("/api/calves",{
            method:"POST",
            headers:{"Content-Type":"application/json"},
            body:JSON.stringify({
              cow_id:cow.id,
              birth_month:batch.month,
              birth_year:batch.year,
              gender:d.gender||null,
              color:(d.color||"").trim()||null,
              is_dead:!!d.dead,
              notes:(d.notes||"").trim()||null
            })
          });
          const data=await response.json().catch(()=>({}));
          if(!response.ok||!data.ok){
            throw new Error($T`Cow ${cow.brand}: ${$t(data.error||data.message)||$T`HTTP ${response.status}`}`);
          }
          saved++;
          saveBtn.textContent=$T`Saving ${saved}/${cows.length}…`;
        }

        await syncCowsFromNeon({rerender:false});
        closeModal();
        render();
      }catch(err){
        console.error("Could not save batch calves",err);
        await syncCowsFromNeon({rerender:false});
        alert(saved
          ? $T`${saved} of ${cows.length} calves were saved before an error occurred.  ${$t(err.message)}`
          : $T`Could not save calves. ${$t(err.message)}`);
        closeModal();
        render();
      }
    };

    renderRows([]);
  });
}
function showAddCowModal(){
  const owners=[...state.owners].filter(o=>o?.name).sort((a,b)=>a.name.localeCompare(b.name));
  openModal($T`<form class="modal-card" id="addCowForm">
    <p class="eyebrow">New cow</p>
    <h2>Add ${idNumber()}</h2>
    <div class="stack">
      <label><span>${capital(idNumber())}</span><input id="newBrand" required maxlength="30" ${idKeyboard()}></label>
      <label><span>Owner (optional)</span>
        <select id="newOwnerId">
          <option value="">No owner</option>
          ${owners.map(o=>`<option value="${attr(o.id)}">${esc(o.name)}</option>`).join("")}
        </select>
      </label>
    </div>
    <div class="modal-actions"><button type="button" class="soft" id="cancelCow">Cancel</button><button type="submit" class="primary" id="saveCowBtn">Add cow</button></div>
  </form>`,()=>{
    document.getElementById("cancelCow").onclick=closeModal;
    document.getElementById("addCowForm").onsubmit=async e=>{
      e.preventDefault();
      const brand=document.getElementById("newBrand").value.trim();
      const ownerId=document.getElementById("newOwnerId").value||null;
      const owner=ownerId?ownerById(ownerId):null;
      const btn=document.getElementById("saveCowBtn");
      if(!brand)return;
      if(state.cows.some(c=>c.brand.toLowerCase()===brand.toLowerCase())){alert($T`That ${idNumber()} already exists.`);return}
      btn.disabled=true;
      btn.textContent=$t("Saving…");
      try{
        const response=await apiFetch("/api/cows",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({brand_number:brand,owner_id:ownerId,created_by:state.currentUser||null})});
        const data=await response.json();
        if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not save cow"));
        state.cows.push({id:data.cow.id,brand:data.cow.brand_number,ownerId:data.cow.owner_id||null,owner:owner?.name||"",calves:[]});
        saveState();
        closeModal();
        render();
      }catch(err){
        alert($T`Could not save cow. ${$t(err.message)}`);
        btn.disabled=false;
        btn.textContent=$t("Add cow");
      }
    };
  });
}
function showCalfModal(cow,calf){
  const editing=!!calf;
  const current=calf||{
    month:new Date().getMonth()+1,
    year:currentYear(),
    gender:"",
    color:"",
    dead:false,
    notes:""
  };

  openModal($T`<form class="modal-card" id="calfForm">
    <p class="eyebrow">${editing?$t("Edit calf"):$t("New calf")}</p>
    <h2>${editing?$t("Calf record"):$T`Add calf to ${esc(cow.brand)}`}</h2>

    <div class="stack">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <label>
          <span>Month</span>
          <select id="calfMonth">
            ${Array.from({length:12},(_,i)=>i+1).map(m=>`<option value="${m}" ${m===Number(current.month)?"selected":""}>${fullMonthName(m)}</option>`).join("")}
          </select>
        </label>
        <label>
          <span>Year</span>
          <input id="calfYear" type="number" min="1900" max="2200" value="${current.year}" required>
        </label>
      </div>

      <label>
        <span>Gender</span>
        <select id="calfGender">
          <option value="">Optional</option>
          <option value="Heifer" ${current.gender==="Heifer"?"selected":""}>Heifer</option>
          <option value="Bull" ${current.gender==="Bull"?"selected":""}>Bull</option>
        </select>
      </label>

      <label>
        <span>Color</span>
        <input id="calfColor" maxlength="60" value="${attr(current.color||"")}" placeholder="Optional">
      </label>

      <label class="checkbox-row">
        <input id="calfDead" type="checkbox" ${current.dead?"checked":""}>
        <span>${editing&&!current.dead?$t("Mark as died"):$t("Dead calf")}</span>
      </label>

      <label>
        <span>Notes</span>
        <textarea id="calfNotes" rows="4" maxlength="1000" placeholder="Optional — reason of death, observations, etc.">${esc(current.notes||"")}</textarea>
      </label>
    </div>

    <div class="modal-actions">
      ${editing?$T`<button type="button" class="danger" id="deleteCalf">Delete</button>`:""}
      <button type="button" class="soft" id="cancelCalf">Cancel</button>
      <button type="submit" class="primary">${editing?$t("Save"):$t("Add calf")}</button>
    </div>
  </form>`,()=>{
    document.getElementById("cancelCalf").onclick=closeModal;

    if(editing) document.getElementById("deleteCalf").onclick=async()=>{
      if(!confirm($t("Delete this calf record?"))) return;
      const btn=document.getElementById("deleteCalf");
      btn.disabled=true;
      btn.textContent=$t("Deleting…");
      try{
        const response=await apiFetch(`/api/calves/${encodeURIComponent(calf.id)}`,{method:"DELETE"});
        const data=await response.json();
        if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not delete calf"));
        cow.calves=cow.calves.filter(c=>c.id!==calf.id);
        saveState();
        closeModal();
        render();
      }catch(err){
        alert($T`Could not delete calf. ${$t(err.message)}`);
        btn.disabled=false;
        btn.textContent=$t("Delete");
      }
    };

    document.getElementById("calfForm").onsubmit=async e=>{
      e.preventDefault();
      const form=e.currentTarget;
      const submitBtn=form.querySelector('button[type="submit"]');
      const record={
        id:editing?calf.id:uid(),
        month:Number(document.getElementById("calfMonth").value),
        year:Number(document.getElementById("calfYear").value),
        gender:document.getElementById("calfGender").value,
        color:document.getElementById("calfColor").value.trim(),
        dead:document.getElementById("calfDead").checked,
        notes:document.getElementById("calfNotes").value.trim()
      };

      if(editing){
        submitBtn.disabled=true;
        submitBtn.textContent=$t("Saving…");
        try{
          const response=await apiFetch(`/api/calves/${encodeURIComponent(calf.id)}`,{
            method:"PUT",
            headers:{"Content-Type":"application/json"},
            body:JSON.stringify({
              birth_month:record.month,
              birth_year:record.year,
              gender:record.gender||null,
              color:record.color||null,
              is_dead:record.dead,
              notes:record.notes||null
            })
          });
          const data=await response.json();
          if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not update calf"));
          Object.assign(calf,{
            id:data.calf.id,
            month:Number(data.calf.birth_month),
            year:Number(data.calf.birth_year),
            gender:appGender(data.calf.gender),
            color:data.calf.color||"",
            dead:Boolean(data.calf.is_dead),
            notes:data.calf.notes||"",
            createdBy:data.calf.created_by||calf.createdBy||"",
            createdAt:data.calf.created_at||calf.createdAt||null,
            updatedAt:data.calf.updated_at||null
          });
          saveState();
          closeModal();
          render();
        }catch(err){
          alert($T`Could not update calf. ${$t(err.message)}`);
          submitBtn.disabled=false;
          submitBtn.textContent=$t("Save");
        }
        return;
      }

      submitBtn.disabled=true;
      submitBtn.textContent=$t("Saving…");
      try{
        const response=await apiFetch("/api/calves",{
          method:"POST",
          headers:{"Content-Type":"application/json"},
          body:JSON.stringify({
            cow_id:cow.id,
            birth_month:record.month,
            birth_year:record.year,
            gender:record.gender||null,
            color:record.color||null,
            is_dead:record.dead,
            notes:record.notes||null,
            created_by:state.currentUser||null
          })
        });
        const data=await response.json();
        if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not save calf"));
        cow.calves.push({
          id:data.calf.id,
          month:Number(data.calf.birth_month),
          year:Number(data.calf.birth_year),
          gender:appGender(data.calf.gender),
          color:data.calf.color||"",
          dead:Boolean(data.calf.is_dead),
          notes:data.calf.notes||"",
          createdBy:data.calf.created_by||"",
          createdAt:data.calf.created_at||null,
          updatedAt:data.calf.updated_at||null
        });
        saveState();
        closeModal();
        render();
      }catch(err){
        alert($T`Could not save calf. ${$t(err.message)}`);
        submitBtn.disabled=false;
        submitBtn.textContent=$t("Add calf");
      }
    };
  });
}

function showNotCalvedThisYearModal(){
  const year=currentYear();
  const cows=sortedCows(state.cows.filter(c=>!(c.calves||[]).some(x=>Number(x.year)===year)));
  openModal($T`<section class="modal-card never-calved-modal">
    <p class="eyebrow">Herd Scorecard</p>
    <h2>Not calved in ${year}</h2>
    <p class="muted">${cows.length} ${cows.length===1?$t("cow has"):$t("cows have")} no calf recorded for ${year}.</p>

    <div class="never-calved-grid">
      ${cows.length?cows.map(c=>{
        const lastCalf=sortedCalves(c)[0]||null;
        const lastCalving=lastCalf?`${monthName(Number(lastCalf.month))} ${lastCalf.year}`:$t("Hasn't calved");
        return `
        <button class="never-calved-cow" data-not-calved-cow="${c.id}">
          <strong>${esc(c.brand)}</strong>
          <span>${esc(lastCalving)}</span>
        </button>`;
      }).join(""):$T`<div class="empty" style="grid-column:1/-1">Every cow has a calf recorded for ${year}.</div>`}
    </div>

    <div class="modal-actions">
      <button type="button" class="soft" id="closeNotCalvedThisYear">Close</button>
    </div>
  </section>`,()=>{
    document.getElementById("closeNotCalvedThisYear").onclick=closeModal;
    document.querySelectorAll("[data-not-calved-cow]").forEach(b=>b.onclick=()=>{
      view.cowId=b.dataset.notCalvedCow;
      view.page="cow";
      closeModal();
      render();
    });
  });
}

function pushNotificationsSupported(){
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}
function urlBase64ToUint8Array(base64String){
  const padding="=".repeat((4-base64String.length%4)%4);
  const base64=(base64String+padding).replace(/-/g,"+").replace(/_/g,"/");
  const raw=atob(base64);
  return Uint8Array.from([...raw].map(ch=>ch.charCodeAt(0)));
}
async function getPushRegistration(){
  if(!pushNotificationsSupported())throw new Error($t("Push notifications are not supported on this device/browser."));
  let registration=await navigator.serviceWorker.getRegistration();
  if(!registration){
    registration=await navigator.serviceWorker.register("./service-worker.js?v=70",{updateViaCache:"none"});
  }
  if(!registration.active){
    const timeout=new Promise((_,reject)=>setTimeout(()=>reject(new Error($t("The app service worker is still starting. Close and reopen Cattle Records, then try again."))),8000));
    registration=await Promise.race([navigator.serviceWorker.ready,timeout]);
  }
  return registration;
}
async function enablePushNotifications(){
  // Ask for permission immediately from the user's button tap. Some browsers
  // no longer consider it a user gesture after awaiting other async work first.
  let permission=Notification.permission;
  if(permission!=="granted")permission=await Notification.requestPermission();
  if(permission!=="granted")throw new Error(permission==="denied"?$t("Notifications are blocked for Cattle Records. Enable them in your phone/browser settings first."):$t("Notification permission was not granted."));
  const registration=await getPushRegistration();

  let subscription=await registration.pushManager.getSubscription();
  if(!subscription){
    const keyResponse=await apiFetch("/api/push/public-key",{headers:{Accept:"application/json"},cache:"no-store"});
    const keyData=await keyResponse.json().catch(()=>({}));
    if(!keyResponse.ok||!keyData.ok||!keyData.public_key)throw new Error(keyData.error||keyData.message||$t("Could not load notification key"));
    subscription=await registration.pushManager.subscribe({
      userVisibleOnly:true,
      applicationServerKey:urlBase64ToUint8Array(keyData.public_key)
    });
  }

  const response=await apiFetch("/api/push/subscribe",{
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({subscription:subscription.toJSON()})
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok){
    try{await subscription.unsubscribe()}catch{}
    throw new Error(data.error||data.message||$t("Could not register notifications"));
  }
  return true;
}
async function disablePushNotifications(){
  const registration=await getPushRegistration();
  const subscription=await registration.pushManager.getSubscription();
  if(!subscription)return true;
  try{
    await apiFetch("/api/push/subscribe",{
      method:"DELETE",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({endpoint:subscription.endpoint})
    });
  }catch(err){console.warn("Could not remove push subscription from server",err)}
  await subscription.unsubscribe();
  return true;
}
async function showNotificationSettingsModal(){
  if(!pushNotificationsSupported()){
    openModal($T`<div class="modal-card"><p class="eyebrow">Farm Chat</p><h2>Notifications</h2><p class="muted">Push notifications are not supported by this browser. On Android, use the installed Cattle Records app or Chrome.</p><div class="modal-actions"><button class="soft" id="closeNotifications" type="button">Close</button></div></div>`,()=>{document.getElementById("closeNotifications").onclick=closeModal});
    return;
  }
  // Show something immediately so the menu never appears to do nothing while
  // Android/Chrome checks the service-worker registration.
  openModal($T`<div class="modal-card"><p class="eyebrow">Farm Chat</p><h2>Notifications</h2><p class="muted">Checking this device…</p></div>`);
  try{
    const registration=await getPushRegistration();
    const subscription=await registration.pushManager.getSubscription();
    const permission=Notification.permission;
    const enabled=permission==="granted"&&!!subscription;
    const status=enabled?$t("Enabled"):permission==="denied"?$t("Blocked on this device"):$t("Off");
    const detail=enabled?$t("This device will receive Farm Chat notifications when another farm user sends a message or photo."):permission==="denied"?$t("Notifications are blocked in your phone/browser settings. Allow notifications for Cattle Records there, then come back here."):$t("Enable notifications to be alerted when another farm user sends something in Farm Chat.");
    openModal($T`<div class="modal-card"><div class="section-heading"><div><p class="eyebrow">Farm Chat</p><h2>Notifications</h2></div><button class="icon-button" id="closeNotifications" type="button">×</button></div><div class="invite-role"><span>This device</span><strong>${esc(status)}</strong></div><p class="muted admin-modal-copy">${esc(detail)}</p><div class="modal-actions"><button class="soft" id="cancelNotifications" type="button">Close</button>${enabled?$t('<button class="danger" id="toggleNotifications" type="button">Turn off</button>'):permission!=="denied"?$t('<button class="primary" id="toggleNotifications" type="button">Enable notifications</button>'):''}</div></div>`,()=>{
      document.getElementById("closeNotifications").onclick=closeModal;
      document.getElementById("cancelNotifications").onclick=closeModal;
      const toggle=document.getElementById("toggleNotifications");
      if(toggle)toggle.onclick=async()=>{
        toggle.disabled=true;
        toggle.textContent=enabled?$t("Turning off…"):$t("Enabling…");
        try{
          if(enabled)await disablePushNotifications();else await enablePushNotifications();
          closeModal();
          await showNotificationSettingsModal();
        }catch(err){
          alert($T`Could not change notification settings. ${$t(err.message)}`);
          toggle.disabled=false;
          toggle.textContent=enabled?$t("Turn off"):$t("Enable notifications");
        }
      };
    });
  }catch(err){
    openModal($T`<div class="modal-card"><p class="eyebrow">Farm Chat</p><h2>Notifications</h2><p class="muted">Could not check notification settings.</p><p class="muted admin-modal-copy">${esc($t(err.message)||$t("Unknown error"))}</p><div class="modal-actions"><button class="soft" id="closeNotifications" type="button">Close</button></div></div>`,()=>{document.getElementById("closeNotifications").onclick=closeModal});
  }
}
function openFarmChatFromNotification(){
  if(!authSession?.user){
    try{sessionStorage.setItem("openFarmChatAfterLogin","1")}catch{}
    return;
  }
  closeModal();
  view.page="chat";
  render();
  syncMessagesFromNeon();
}
if("serviceWorker" in navigator){
  navigator.serviceWorker.addEventListener("message",event=>{
    if(event.data?.type==="OPEN_CHAT")openFarmChatFromNotification();
  });
}
async function installPwa(){
  if(isStandalone()){alert($t("Cattle Records is already installed on this device."));return;}
  if(deferredInstallPrompt){
    const prompt=deferredInstallPrompt;
    deferredInstallPrompt=null;
    await prompt.prompt();
    await prompt.userChoice.catch(()=>null);
    return;
  }
  const android=/Android/i.test(navigator.userAgent);
  const ios=/iPhone|iPad|iPod/i.test(navigator.userAgent);
  if(android){
    alert($t('To install Cattle Records, open your browser menu (⋮) and choose "Add to Home screen" or "Install app".'));
  }else if(ios){
    alert($t('To install Cattle Records, tap Share and then "Add to Home Screen".'));
  }else{
    alert($t("Use your browser's \"Install app\" or \"Add to Home screen\" option."));
  }
}
function registerServiceWorker(){
  if(!("serviceWorker" in navigator))return;
  window.addEventListener("load",()=>{
    navigator.serviceWorker.register("./service-worker.js?v=70",{updateViaCache:"none"}).then(reg=>reg.update().catch(()=>null)).catch(err=>console.error("Service worker registration failed",err));
  });
}
registerServiceWorker();

function inviteStatus(invite){
  const expires=new Date(invite.expires_at);
  return Number.isFinite(expires.getTime())&&expires.getTime()<=Date.now()?$t("Expired"):$T`Expires ${shortDate(invite.expires_at)}`;
}
function renderAdminUsers(){
  const membersHtml=farmMembers.map(member=>{
    const isMe=String(member.auth_user_id||"")===String(farmMembersCurrentUserId||"");
    const role=String(member.role||"member").toLowerCase()==="admin"?"admin":"member";
    return $T`<article class="farm-user-card">
      <div class="farm-user-avatar" aria-hidden="true">${esc((member.display_name||"U").trim().charAt(0).toUpperCase()||"U")}</div>
      <div class="farm-user-copy"><div class="farm-user-name">${esc(member.display_name||$t("User"))}${isMe?$t(' <span class="you-badge">You</span>'):''}</div><div class="farm-user-meta"><span class="role-badge role-${role}">${role==="admin"?$t("Admin"):$t("Member")}</span><span>Joined ${member.created_at?esc(shortDate(member.created_at)):"—"}</span></div></div>
      <button class="icon-button user-actions-btn" type="button" data-user-actions="${attr(member.id)}" aria-label="User options" ${isMe?"disabled":""}>•••</button>
    </article>`;
  }).join("");
  const invitesHtml=farmInvites.map(invite=>{
    const expired=inviteStatus(invite)==="Expired";
    return $T`<article class="pending-invite-card ${expired?"invite-expired":""}"><div><strong>${String(invite.role||"member").toLowerCase()==="admin"?$t("Admin"):$t("Member")} invitation</strong><div class="pending-invite-meta">${esc(inviteStatus(invite))}</div></div><div class="pending-invite-actions">${expired?'':$T`<button class="soft small" type="button" data-share-invite="${attr(invite.id)}">Share</button>`}<button class="link-btn invite-revoke" type="button" data-revoke-invite="${attr(invite.id)}">Revoke</button></div></article>`;
  }).join("");
  usePage($T`<main class="screen admin-users-screen">
    <header class="topbar"><div class="back-title"><button class="icon-button" id="backAdminUsers">←</button><div><p class="eyebrow">${esc(state.farmName||$t("Farm"))}</p><h1 class="page-title">Farm users</h1></div></div><button class="soft small" id="refreshFarmUsers" type="button">Refresh</button></header>
    <section class="admin-hero"><div><h2>People with farm access</h2><p>Invite users and manage who is an admin.</p></div><button class="primary small" id="createInviteBtn" type="button">+ Invite user</button></section>
    ${!adminLoaded?$T`<div class="activity-status"><span class="activity-spinner" aria-hidden="true"></span><span>Loading farm users…</span></div>`:adminError?$T`<div class="empty activity-error"><strong>Could not load farm users.</strong><br>${esc($t(adminError))}</div>`:$T`${reportsHtml()}<section class="admin-section"><div class="admin-section-title"><h2>Users</h2><span>${farmMembers.length}</span></div><div class="farm-users-list">${membersHtml||$t('<div class="empty">No farm users found.</div>')}</div></section><section class="admin-section"><div class="admin-section-title"><h2>Pending invitations</h2><span>${farmInvites.length}</span></div><div class="pending-invites-list">${invitesHtml||$t('<div class="empty">No pending invitations.</div>')}</div></section>`}
  </main>`);
  wireReports();
  document.getElementById("backAdminUsers").onclick=()=>appBack(()=>{view.page="home";render()});
  document.getElementById("refreshFarmUsers").onclick=async()=>{const btn=document.getElementById("refreshFarmUsers");btn.disabled=true;btn.textContent=$t("Refreshing…");await syncAdminFromNeon()};
  const createBtn=document.getElementById("createInviteBtn");if(createBtn)createBtn.onclick=showCreateInviteModal;
  document.querySelectorAll("[data-user-actions]").forEach(btn=>{btn.onclick=()=>showMemberActions(btn.dataset.userActions)});
  document.querySelectorAll("[data-share-invite]").forEach(btn=>{btn.onclick=()=>sharePendingInvite(btn.dataset.shareInvite)});
  document.querySelectorAll("[data-revoke-invite]").forEach(btn=>{btn.onclick=()=>revokePendingInvite(btn.dataset.revokeInvite)});
}
function showMemberActions(memberId){
  const member=farmMembers.find(m=>String(m.id)===String(memberId));
  if(!member)return;
  const role=String(member.role||"member").toLowerCase()==="admin"?"admin":"member";
  const newRole=role==="admin"?"member":"admin";
  openModal($T`<div class="modal-card"><div class="section-heading"><div><p class="eyebrow">Farm user</p><h2>${esc(member.display_name||$t("User"))}</h2></div><button class="icon-button" id="closeMemberActions">×</button></div><div class="menu-list admin-action-list"><button class="soft" id="toggleMemberRole" type="button">Make ${newRole==="admin"?$t("admin"):$t("member")}</button><button class="danger" id="removeFarmUser" type="button">Remove from farm</button></div></div>`,()=>{
    document.getElementById("closeMemberActions").onclick=closeModal;
    document.getElementById("toggleMemberRole").onclick=async()=>{
      if(!confirm($T`Change ${member.display_name||$t("this user")} to ${$t(newRole)}?`))return;
      const btn=document.getElementById("toggleMemberRole");btn.disabled=true;btn.textContent=$t("Saving…");
      try{
        const response=await apiFetch(`/api/members/${encodeURIComponent(member.id)}`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({role:newRole})});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not change role"));
        closeModal();await syncAdminFromNeon();
      }catch(err){alert($T`Could not change this user's role. ${$t(err.message)}`);btn.disabled=false;btn.textContent=$T`Make ${newRole==="admin"?$t("admin"):$t("member")}`}
    };
    document.getElementById("removeFarmUser").onclick=async()=>{
      if(!confirm($T`Remove ${member.display_name||$t("this user")} from ${state.farmName||$t("the farm")}? They will no longer be able to see or change farm records.`))return;
      const btn=document.getElementById("removeFarmUser");btn.disabled=true;btn.textContent=$t("Removing…");
      try{
        const response=await apiFetch(`/api/members/${encodeURIComponent(member.id)}`,{method:"DELETE"});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not remove user"));
        closeModal();await syncAdminFromNeon();
      }catch(err){alert($T`Could not remove this user. ${$t(err.message)}`);btn.disabled=false;btn.textContent=$t("Remove from farm")}
    };
  });
}
function showCreateInviteModal(){
  openModal($T`<form class="modal-card" id="createInviteForm"><div class="section-heading"><div><p class="eyebrow">Farm access</p><h2>Invite a user</h2></div><button class="icon-button" id="closeCreateInvite" type="button">×</button></div><p class="muted admin-modal-copy">The link can be used once. The person creates their own login and joins ${esc(state.farmName||$t("your farm"))}.</p><div class="stack"><label><span>Access level</span><select id="inviteRole"><option value="member" selected>Member — can use farm records</option><option value="admin">Admin — can also manage users</option></select></label><label><span>Link expires after</span><select id="inviteDays"><option value="1">1 day</option><option value="7" selected>7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></label></div><div class="modal-actions"><button class="soft" id="cancelCreateInvite" type="button">Cancel</button><button class="primary" id="saveCreateInvite" type="submit">Create invite</button></div></form>`,()=>{
    document.getElementById("closeCreateInvite").onclick=closeModal;document.getElementById("cancelCreateInvite").onclick=closeModal;
    document.getElementById("createInviteForm").onsubmit=async e=>{
      e.preventDefault();const btn=document.getElementById("saveCreateInvite");btn.disabled=true;btn.textContent=$t("Creating…");
      try{
        const role=document.getElementById("inviteRole").value;const expiresDays=Number(document.getElementById("inviteDays").value)||7;
        if(role==="admin"&&!confirm($t("Give this invitation Admin access? Admins can invite or remove farm users and change roles."))){btn.disabled=false;btn.textContent=$t("Create invite");return}
        const response=await apiFetch("/api/invites",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({role,expires_days:expiresDays})});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.ok||!data.invite)throw new Error(data.error||data.message||$t("Could not create invite"));
        farmInvites.unshift(data.invite);adminLoaded=true;closeModal();showInviteReadyModal(data.invite,data.farm_name||state.farmName);
      }catch(err){alert($T`Could not create invitation. ${$t(err.message)}`);btn.disabled=false;btn.textContent=$t("Create invite")}
    };
  });
}
function showInviteReadyModal(invite,farmName){
  const link=makeInviteUrl(invite.token);
  openModal($T`<div class="modal-card invite-ready-card"><div class="section-heading"><div><p class="eyebrow">Invitation ready</p><h2>Share this link</h2></div><button class="icon-button" id="closeInviteReady">×</button></div><p class="muted">This one-use link gives <strong>${String(invite.role||"member").toLowerCase()==="admin"?$t("Admin"):$t("Member")}</strong> access and expires ${esc(formatDateTime(invite.expires_at))}.</p><div class="invite-link-box">${esc(link)}</div><div class="invite-share-grid"><button class="primary" id="shareNewInvite" type="button">Share invite</button><button class="soft" id="copyNewInvite" type="button">Copy link</button></div></div>`,()=>{
    document.getElementById("closeInviteReady").onclick=()=>{closeModal();if(view.page==="adminUsers")renderAdminUsers()};
    document.getElementById("shareNewInvite").onclick=async()=>{const result=await shareInviteLink(invite.token,farmName);if(result==="copied")alert($t("Invite link copied."))};
    document.getElementById("copyNewInvite").onclick=async()=>{await copyText(link);const btn=document.getElementById("copyNewInvite");btn.textContent=$t("Copied");setTimeout(()=>{if(document.body.contains(btn))btn.textContent=$t("Copy link")},1500)};
  });
}
async function sharePendingInvite(inviteId){
  const invite=farmInvites.find(i=>String(i.id)===String(inviteId));if(!invite)return;
  try{const result=await shareInviteLink(invite.token,state.farmName);if(result==="copied")alert($t("Invite link copied."))}catch(err){alert($T`Could not share invitation. ${$t(err.message)}`)}
}
async function revokePendingInvite(inviteId){
  const invite=farmInvites.find(i=>String(i.id)===String(inviteId));if(!invite)return;
  if(!confirm($t("Revoke this invitation link? It will stop working immediately.")))return;
  try{
    const response=await apiFetch(`/api/invites/${encodeURIComponent(invite.id)}`,{method:"DELETE"});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not revoke invite"));
    farmInvites=farmInvites.filter(i=>String(i.id)!==String(invite.id));renderAdminUsers();
  }catch(err){alert($T`Could not revoke invitation. ${$t(err.message)}`)}
}
// ================================================================
// PASTURE NOTES
// Quick lists of cow brand numbers written in the pasture (for example,
// cows that just calved). Changes are saved on this phone first and kept in
// a queue, then sent to the shared database when there is a connection.
// ================================================================
let pastureSyncInFlight=null;
let pastureFlushInFlight=null;
let pastureLoadError="";
let offlineMode=false;
function newId(){
  if(window.crypto?.randomUUID)return crypto.randomUUID();
  const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
  const h=[...b].map(x=>x.toString(16).padStart(2,"0")).join("");
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
function ensurePastureState(){
  if(!Array.isArray(state.pastureNotes))state.pastureNotes=[];
  if(!Array.isArray(state.pastureQueue))state.pastureQueue=[];
}
ensurePastureState();
function cleanBrand(v){return String(v||"").trim().slice(0,40)}
function sameBrand(a,b){return cleanBrand(a).toLowerCase()===cleanBrand(b).toLowerCase()}
function cowForBrand(brand){return state.cows.find(c=>sameBrand(c.brand,brand))||null}
function pastureNoteById(id){return state.pastureNotes.find(n=>String(n.id)===String(id))||null}
function calfById(cow,calfId){return calfId?(cow?.calves||[]).find(c=>String(c.id)===String(calfId))||null:null}
function itemSavedCalf(item){
  if(!item.calfId)return null;
  const cow=cowForBrand(item.brand);
  // Before the cow records have loaded we trust the server's link.
  if(!state.cows.length)return {id:item.calfId};
  return calfById(cow,item.calfId);
}
function brandsLookNumeric(){return !isTagFarm()&&state.cows.length>0&&state.cows.every(c=>/^\d+$/.test(String(c.brand).trim()))}
function isNetworkError(err){
  if(typeof navigator!=="undefined"&&navigator.onLine===false)return true;
  return /failed to fetch|networkerror|load failed|network request failed|internet connection/i.test(String(err?.message||err||""));
}
function applyPastureOp(notes,op){
  const note=notes.find(n=>String(n.id)===String(op.noteId||op.id));
  if(op.op==="createNote"){
    if(!notes.some(n=>String(n.id)===String(op.id)))notes.unshift({id:op.id,title:op.title,createdByName:op.by||"",createdAt:op.at,updatedAt:op.at,items:[]});
    return;
  }
  if(!note)return;
  if(op.op==="renameNote"){note.title=op.title;return}
  if(op.op==="deleteNote"){notes.splice(notes.indexOf(note),1);return}
  if(op.op==="addItem"){
    if(!note.items.some(i=>String(i.id)===String(op.id)||sameBrand(i.brand,op.brand)))
      note.items.push({id:op.id,brand:op.brand,checked:false,checkedByName:"",addedByName:op.by||"",calfId:null,createdAt:op.at});
    return;
  }
  const item=note.items.find(i=>String(i.id)===String(op.id));
  if(!item)return;
  if(op.op==="updateItem"){
    if(op.checked!==undefined){item.checked=op.checked;item.checkedByName=op.checked?(op.by||""):""}
    if(op.brand!==undefined)item.brand=op.brand;
    return;
  }
  if(op.op==="deleteItem")note.items.splice(note.items.indexOf(item),1);
}
function queuePastureOp(op){
  ensurePastureState();
  const full={...op,at:new Date().toISOString(),by:state.currentUser||""};
  applyPastureOp(state.pastureNotes,full);
  // Nothing to send if a note created on this phone is deleted before it synced.
  if(full.op==="deleteNote"&&state.pastureQueue.some(q=>q.op==="createNote"&&q.id===full.id)){
    state.pastureQueue=state.pastureQueue.filter(q=>q.id!==full.id&&q.noteId!==full.id);
  }else if(full.op==="deleteItem"&&state.pastureQueue.some(q=>q.op==="addItem"&&q.id===full.id)){
    state.pastureQueue=state.pastureQueue.filter(q=>q.id!==full.id);
  }else{
    state.pastureQueue.push(full);
  }
  saveState();
  flushPastureQueue().then(()=>{if(["pastureNotes","pastureNote"].includes(view.page)&&!autoSyncPageIsInteractive())renderPastureKeepingInput()});
}
function pastureRequestFor(op){
  const n=encodeURIComponent(op.noteId||op.id),i=encodeURIComponent(op.id);
  const json=body=>({headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  if(op.op==="createNote")return["/api/pasture-notes",{method:"POST",...json({id:op.id,title:op.title})}];
  if(op.op==="renameNote")return[`/api/pasture-notes/${n}`,{method:"PUT",...json({title:op.title})}];
  if(op.op==="deleteNote")return[`/api/pasture-notes/${n}`,{method:"DELETE"}];
  if(op.op==="addItem")return[`/api/pasture-notes/${n}/items`,{method:"POST",...json({id:op.id,brand_number:op.brand})}];
  if(op.op==="updateItem"){const body={};if(op.checked!==undefined)body.checked=op.checked;if(op.brand!==undefined)body.brand_number=op.brand;return[`/api/pasture-notes/${n}/items/${i}`,{method:"PUT",...json(body)}]}
  if(op.op==="deleteItem")return[`/api/pasture-notes/${n}/items/${i}`,{method:"DELETE"}];
  return null;
}
async function flushPastureQueue(){
  ensurePastureState();
  if(pastureFlushInFlight)return pastureFlushInFlight;
  pastureFlushInFlight=(async()=>{
    while(state.pastureQueue.length){
      const op=state.pastureQueue[0];
      const req=pastureRequestFor(op);
      if(req){
        let response;
        try{response=await apiFetch(req[0],req[1])}
        catch(err){
          // No signal or signed out: keep the change and try again later.
          console.warn("Pasture note change kept for later",err);
          return false;
        }
        if(response.status>=500||response.status===401||response.status===403||response.status===429)return false;
        // 4xx such as 404 means the note was deleted by someone else, so this
        // change can't be applied anymore. Drop it instead of retrying forever.
        if(!response.ok)console.warn("Pasture note change skipped",op,response.status);
      }
      state.pastureQueue.shift();
      saveState();
    }
    return true;
  })().finally(()=>{pastureFlushInFlight=null});
  return pastureFlushInFlight;
}
async function syncPastureNotesFromNeon({rerender=false}={}){
  if(pastureSyncInFlight)return pastureSyncInFlight;
  pastureSyncInFlight=(async()=>{
    try{
      await flushPastureQueue();
      const response=await apiFetch("/api/pasture-notes",{headers:{Accept:"application/json"},cache:"no-store"});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.ok||!Array.isArray(data.notes))throw new Error(data.error||data.message||$t("Could not load pasture notes"));
      const notes=data.notes.map(n=>({
        id:n.id,title:String(n.title||$t("Pasture note")),createdByName:n.created_by_name||"",createdAt:n.created_at||null,updatedAt:n.updated_at||null,
        items:(n.items||[]).map(i=>({id:i.id,brand:String(i.brand_number||""),checked:Boolean(i.checked),checkedByName:i.checked_by_name||"",addedByName:i.added_by_name||"",calfId:i.calf_id||null,createdAt:i.created_at||null}))
      }));
      // Changes still waiting to be sent stay visible on top of the server copy.
      for(const op of state.pastureQueue)applyPastureOp(notes,op);
      state.pastureNotes=notes;
      pastureLoadError="";
      saveState();
      return true;
    }catch(err){
      console.error("Could not sync pasture notes",err);
      pastureLoadError=isNetworkError(err)?"":(err?.message||$t("Could not load pasture notes"));
      return false;
    }finally{
      pastureSyncInFlight=null;
      if(rerender&&["pastureNotes","pastureNote"].includes(view.page)&&!autoSyncPageIsInteractive())render();
    }
  })();
  return pastureSyncInFlight;
}
function pastureSyncLine(){
  const waiting=(state.pastureQueue||[]).length;
  if(offlineMode||(typeof navigator!=="undefined"&&navigator.onLine===false))
    return $T`<div class="pasture-sync offline">No signal. ${waiting?$T`${waiting} change${waiting===1?"":"s"} saved on this phone, will`:$t("Notes will")} sync when you're back online.</div>`;
  if(waiting)return $T`<div class="pasture-sync">Syncing ${waiting} change${waiting===1?"":"s"}…</div>`;
  if(pastureLoadError)return $T`<div class="pasture-sync offline">Could not refresh: ${esc($t(pastureLoadError))}</div>`;
  return "";
}
function noteCounts(note){
  const total=note.items.length;
  const checked=note.items.filter(i=>i.checked).length;
  const saved=note.items.filter(i=>itemSavedCalf(i)).length;
  return{total,checked,saved};
}
function shortDay(iso){try{return new Intl.DateTimeFormat(dateLocale(),{month:"short",day:"numeric",year:"numeric"}).format(new Date(iso))}catch{return ""}}
function pastureHomeSub(){
  ensurePastureState();
  const open=state.pastureNotes.filter(n=>n.items.some(i=>cowForBrand(i.brand)&&!itemSavedCalf(i))).length;
  if(!state.pastureNotes.length)return $T`${capital(idNumber(true))} from the pasture`;
  return `${state.pastureNotes.length} ${state.pastureNotes.length===1?$t("note"):$t("notes")}${open?$T` · ${open} with calves to save`:""}`;
}
function openPastureNotes(){view.page="pastureNotes";render();syncPastureNotesFromNeon({rerender:true});if(!state.cows.length)syncCowsFromNeon({rerender:false})}
function createPastureNote(){
  const id=newId();
  const title=$T`Calving ${new Intl.DateTimeFormat(dateLocale(),{month:"short",day:"numeric"}).format(new Date())}`;
  queuePastureOp({op:"createNote",id,title});
  view.pastureNoteId=id;view.page="pastureNote";render();
  setTimeout(()=>document.getElementById("pastureBrandInput")?.focus(),50);
}
function renderPastureNotes(){
  ensurePastureState();
  const notes=[...state.pastureNotes].sort((a,b)=>new Date(b.createdAt||0)-new Date(a.createdAt||0));
  usePage($T`<main class="screen lists-screen pasture-screen">
    <header class="topbar"><div class="back-title"><button class="icon-button" id="backPastureHome">←</button><div><p class="eyebrow">${esc(state.farmName||$t("Farm"))}</p><h1 class="page-title">Pasture Notes</h1></div></div><button class="primary small" id="newPastureNote">+ New</button></header>
    ${pastureSyncLine()}
    ${notes.length?`<section class="cow-lists-grid">${notes.map(note=>{const c=noteCounts(note);return $T`<button class="cow-list-card" data-pasture-note="${attr(note.id)}"><div><strong>${esc(note.title)}</strong><span>${c.total} ${c.total===1?$t("number"):$t("numbers")} · ${c.checked} checked · ${c.saved} ${c.saved===1?$t("calf"):$t("calves")} saved</span>${note.createdAt?`<span class="cow-list-created">${esc(shortDay(note.createdAt))}${note.createdByName?` · ${esc(note.createdByName)}`:""}</span>`:""}</div><span class="chevron">›</span></button>`}).join("")}</section>`:$T`<div class="empty"><strong>No pasture notes yet.</strong><br>Tap + New, then type the ${idNumber(true)} of the cows you see.</div>`}
  </main>`);
  document.getElementById("backPastureHome").onclick=()=>appBack(()=>{view.page="home";render()});
  document.getElementById("newPastureNote").onclick=createPastureNote;
  document.querySelectorAll("[data-pasture-note]").forEach(b=>b.onclick=()=>{view.pastureNoteId=b.dataset.pastureNote;view.page="pastureNote";render()});
}
function pastureItemStatus(item){
  const cow=cowForBrand(item.brand);
  if(!cow&&state.cows.length)return $T`<span class="pasture-status missing">Number doesn't exist in cow records</span>`;
  if(!cow)return $T`<span class="pasture-status">Cow records still loading…</span>`;
  const saved=itemSavedCalf(item);
  if(saved)return $T`<span class="pasture-status saved">✓ Calf saved${saved.month?` · ${monthName(saved.month)} ${saved.year}`:""}</span>`;
  const thisYear=latestCurrentYearCalf(cow);
  const owner=cow.owner?esc(cow.owner):$t("No owner");
  return `<span class="pasture-status">${owner}${thisYear?$T` · <em>already has a calf ${monthName(thisYear.month)} ${thisYear.year}</em>`:""}</span>`;
}
function renderPastureNote(){
  ensurePastureState();
  const note=pastureNoteById(view.pastureNoteId);
  if(!note){view.page="pastureNotes";return render()}
  const numeric=brandsLookNumeric();
  const eligible=note.items.filter(i=>cowForBrand(i.brand)&&!itemSavedCalf(i)).length;
  const missing=state.cows.length?note.items.filter(i=>!cowForBrand(i.brand)).length:0;
  usePage($T`<main class="screen lists-screen pasture-screen pasture-note-screen">
    <header class="topbar"><div class="back-title"><button class="icon-button" id="backPastureNotes">←</button><div><p class="eyebrow">Pasture note</p><h1 class="page-title">${esc(note.title)}</h1></div></div><button class="icon-button" id="pastureNoteMenu" aria-label="Note options">•••</button></header>
    ${pastureSyncLine()}
    <form class="pasture-add" id="pastureAddForm" autocomplete="off">
      <input id="pastureBrandInput" ${numeric?'inputmode="numeric" pattern="[0-9 ,;]*"':'inputmode="text"'} enterkeyhint="done" maxlength="200" placeholder="${capital(idNumber())}" aria-label="${capital(idNumber())}">
      <button class="primary" type="submit">Add</button>
    </form>
    <div class="pasture-add-hint" id="pastureAddHint"></div>
    ${note.items.length?`<section class="pasture-items">${note.items.map(item=>{
      const cow=cowForBrand(item.brand);const saved=itemSavedCalf(item);
      return `<div class="pasture-item ${item.checked?"checked":""} ${!cow&&state.cows.length?"missing":""}" data-item-row="${attr(item.id)}">
        <button class="pasture-check" type="button" data-check-item="${attr(item.id)}" aria-label="${item.checked?$t("Uncheck"):$t("Check")} ${attr(item.brand)}" aria-pressed="${item.checked}">${item.checked?"✓":""}</button>
        <button class="pasture-item-main" type="button" data-item-menu="${attr(item.id)}"><span class="pasture-brand">${esc(item.brand)}</span>${pastureItemStatus(item)}</button>
        ${cow?$T`<button class="pasture-info" type="button" data-item-cow="${attr(cow.id)}">Info</button>`:`<span></span>`}
      </div>`}).join("")}</section>`:$T`<div class="empty">Type a ${idNumber()} above and tap Add.<br>You can add several at once, separated by spaces or commas.</div>`}
    ${missing?$T`<p class="pasture-footnote">${missing} ${missing===1?$t("number isn't"):$t("numbers aren't")} in the cow records. Tap ${missing===1?$t("it"):$t("one")} to fix or delete it.</p>`:""}
    <div class="pasture-save-bar"><button class="primary" id="pastureSaveCalves" ${eligible?"":"disabled"}>${eligible?$T`Save calves (${eligible})`:$t("No calves left to save")}</button></div>
  </main>`);
  document.getElementById("backPastureNotes").onclick=()=>appBack(()=>{view.page="pastureNotes";render()});
  document.getElementById("pastureNoteMenu").onclick=()=>showPastureNoteMenu(note);
  const input=document.getElementById("pastureBrandInput");
  document.getElementById("pastureAddForm").onsubmit=e=>{
    e.preventDefault();
    const brands=[...new Set(input.value.split(/[\s,;]+/).map(cleanBrand).filter(Boolean))];
    if(!brands.length){input.focus();return}
    const messages=[];
    for(const brand of brands){
      if(note.items.some(i=>sameBrand(i.brand,brand))){messages.push($T`${brand} is already on this note`);continue}
      queuePastureOp({op:"addItem",noteId:note.id,id:newId(),brand});
      if(state.cows.length&&!cowForBrand(brand))messages.push($T`${brand} doesn't exist in cow records`);
    }
    view.pastureHint=messages.join(" · ");
    view.pastureRefocus=true;
    renderPastureKeepingInput("");
  };
  const hint=document.getElementById("pastureAddHint");
  if(view.pastureHint){hint.textContent=view.pastureHint;hint.classList.add("show");view.pastureHint=""}
  document.querySelectorAll("[data-check-item]").forEach(b=>b.onclick=()=>{
    const item=note.items.find(i=>String(i.id)===b.dataset.checkItem);if(!item)return;
    queuePastureOp({op:"updateItem",noteId:note.id,id:item.id,checked:!item.checked});
    renderPastureKeepingInput();
  });
  document.querySelectorAll("[data-item-cow]").forEach(b=>b.onclick=()=>openCowFromPasture(b.dataset.itemCow));
  document.querySelectorAll("[data-item-menu]").forEach(b=>b.onclick=()=>{
    const item=note.items.find(i=>String(i.id)===b.dataset.itemMenu);if(item)showPastureItemMenu(note,item);
  });
  document.getElementById("pastureSaveCalves").onclick=()=>showPastureCalvesModal(note);
  if(view.pastureRefocus){view.pastureRefocus=false;input.focus()}
}
function renderPastureKeepingInput(value){
  if(view.page!=="pastureNote"&&view.page!=="pastureNotes")return;
  const input=document.getElementById("pastureBrandInput");
  const keep=value!==undefined?value:(input?.value||"");
  const hadFocus=input&&document.activeElement===input;
  const y=window.scrollY;
  render();
  const again=document.getElementById("pastureBrandInput");
  if(again){again.value=keep;if(hadFocus)again.focus()}
  window.scrollTo(0,y);
}
function openCowFromPasture(cowId){
  closeModal();
  view.cowId=cowId;view.cowReturnPage="pastureNote";view.page="cow";render();
}
function showPastureNoteMenu(note){
  openModal($T`<div class="modal-card"><p class="eyebrow">Pasture note</p><h2>${esc(note.title)}</h2><div class="menu-list" style="margin-top:14px">
    <button class="soft" id="renamePastureNote">Rename note</button>
    <button class="soft" id="uncheckAllPasture">Uncheck all</button>
    <button class="danger" id="deletePastureNote">Delete note</button>
    <button class="soft" id="closePastureMenu">Cancel</button></div></div>`,()=>{
    document.getElementById("closePastureMenu").onclick=closeModal;
    document.getElementById("renamePastureNote").onclick=()=>{
      openModal($T`<form class="modal-card" id="renamePastureForm"><p class="eyebrow">Pasture note</p><h2>Rename note</h2><div class="stack"><label><span>Name</span><input id="pastureTitleInput" maxlength="100" required value="${attr(note.title)}"></label></div><div class="modal-actions"><button type="button" class="soft" id="cancelRenamePasture">Cancel</button><button class="primary" type="submit">Save</button></div></form>`,()=>{
        const t=document.getElementById("pastureTitleInput");t.focus();t.select();
        document.getElementById("cancelRenamePasture").onclick=closeModal;
        document.getElementById("renamePastureForm").onsubmit=e=>{e.preventDefault();const title=t.value.trim().slice(0,100);if(!title)return;queuePastureOp({op:"renameNote",id:note.id,title});closeModal();render()};
      });
    };
    document.getElementById("uncheckAllPasture").onclick=()=>{
      for(const item of note.items.filter(i=>i.checked&&!itemSavedCalf(i)))queuePastureOp({op:"updateItem",noteId:note.id,id:item.id,checked:false});
      closeModal();render();
    };
    document.getElementById("deletePastureNote").onclick=()=>{
      const c=noteCounts(note);
      if(!confirm($T`Delete "${note.title}"?${c.saved?$T` The ${c.saved} ${c.saved===1?$t("calf"):$t("calves")} already saved will stay in the cow records.`:""}`))return;
      queuePastureOp({op:"deleteNote",id:note.id});
      closeModal();view.page="pastureNotes";render();
    };
  });
}
function showPastureItemMenu(note,item){
  const cow=cowForBrand(item.brand);
  const saved=itemSavedCalf(item);
  openModal($T`<div class="modal-card"><p class="eyebrow">${esc(note.title)}</p><h2>Cow ${esc(item.brand)}</h2>
    <p class="muted" style="margin:6px 0 0">${cow?$T`${esc(cow.owner||$t("No owner"))} · ${(cow.calves||[]).length} ${(cow.calves||[]).length===1?$t("calf"):$t("calves")} on record`:$t("This number doesn't exist in the cow records.")}${item.addedByName?$T`<br>Added by ${esc(item.addedByName)}`:""}${item.checked&&item.checkedByName?$T` · checked by ${esc(item.checkedByName)}`:""}</p>
    <div class="menu-list" style="margin-top:14px">
    ${cow?$t('<button class="soft" id="pastureItemCow">See cow information</button>'):""}
    ${saved?"":$t('<button class="soft" id="pastureItemEdit">Fix the number</button>')}
    <button class="danger" id="pastureItemDelete">Remove from note</button>
    <button class="soft" id="pastureItemClose">Cancel</button></div></div>`,()=>{
    document.getElementById("pastureItemClose").onclick=closeModal;
    const cowBtn=document.getElementById("pastureItemCow");if(cowBtn)cowBtn.onclick=()=>openCowFromPasture(cow.id);
    const editBtn=document.getElementById("pastureItemEdit");
    if(editBtn)editBtn.onclick=()=>{
      openModal($T`<form class="modal-card" id="editPastureItemForm"><p class="eyebrow">${esc(note.title)}</p><h2>Fix the number</h2><div class="stack"><label><span>${capital(idNumber())}</span><input id="pastureItemBrand" ${brandsLookNumeric()?'inputmode="numeric"':""} maxlength="40" required value="${attr(item.brand)}"></label><p class="pasture-edit-check muted" id="pastureEditCheck"></p></div><div class="modal-actions"><button type="button" class="soft" id="cancelPastureEdit">Cancel</button><button class="primary" type="submit">Save</button></div></form>`,()=>{
        const inp=document.getElementById("pastureItemBrand");const check=document.getElementById("pastureEditCheck");
        const show=()=>{const b=cleanBrand(inp.value);check.textContent=!b?"":cowForBrand(b)?$T`✓ Cow ${b} is in the records`:state.cows.length?$T`${b} doesn't exist in cow records`:""};
        inp.addEventListener("input",show);show();inp.focus();inp.select();
        document.getElementById("cancelPastureEdit").onclick=closeModal;
        document.getElementById("editPastureItemForm").onsubmit=e=>{
          e.preventDefault();const brand=cleanBrand(inp.value);if(!brand)return;
          if(note.items.some(i=>i.id!==item.id&&sameBrand(i.brand,brand))){alert($T`${brand} is already on this note.`);return}
          if(brand!==item.brand)queuePastureOp({op:"updateItem",noteId:note.id,id:item.id,brand});
          closeModal();render();
        };
      });
    };
    document.getElementById("pastureItemDelete").onclick=()=>{
      if(saved&&!confirm($T`Remove ${item.brand} from this note? The calf already saved stays in the cow records.`))return;
      queuePastureOp({op:"deleteItem",noteId:note.id,id:item.id});
      closeModal();render();
    };
  });
}
function calfDetailFieldsHtml(id,d){
  return $T`<label>
      <span>Gender</span>
      <select data-field="gender" data-id="${attr(id)}">
        <option value="">Optional</option>
        <option value="Heifer" ${d.gender==="Heifer"?"selected":""}>Heifer</option>
        <option value="Bull" ${d.gender==="Bull"?"selected":""}>Bull</option>
      </select>
    </label>
    <label>
      <span>Color</span>
      <input data-field="color" data-id="${attr(id)}" maxlength="60" value="${attr(d.color||"")}" placeholder="Optional">
    </label>
    <label class="checkbox-row">
      <input type="checkbox" data-field="dead" data-id="${attr(id)}" ${d.dead?"checked":""}>
      <span>Dead calf</span>
    </label>
    <label>
      <span>Notes</span>
      <textarea data-field="notes" data-id="${attr(id)}" rows="3" maxlength="1000" placeholder="Optional">${esc(d.notes||"")}</textarea>
    </label>`;
}
function showPastureCalvesModal(note){
  const now=new Date();
  const rows=note.items.filter(i=>cowForBrand(i.brand)&&!itemSavedCalf(i)).map(i=>({item:i,cow:cowForBrand(i.brand)}));
  if(!rows.length){alert($t("There are no numbers on this note left to save."));return}
  const anyChecked=rows.some(r=>r.item.checked);
  const details={};
  for(const r of rows)details[r.item.id]={include:anyChecked?r.item.checked:true,gender:"",color:"",dead:false,notes:"",open:false};
  const missing=state.cows.length?note.items.filter(i=>!cowForBrand(i.brand)).map(i=>i.brand):[];
  const batch={month:now.getMonth()+1,year:currentYear()};

  const rowsHtml=()=>rows.map(({item,cow})=>{
    const d=details[item.id];
    const thisYear=latestCurrentYearCalf(cow);
    return $T`<div class="batch-cow-row pasture-calf-row ${d.include?"":"excluded"}">
      <div class="batch-cow-main">
        <label class="pasture-include"><input type="checkbox" data-include="${attr(item.id)}" ${d.include?"checked":""}><span><strong>Cow ${esc(cow.brand)}</strong><small>${esc(cow.owner||$t("No owner"))}${thisYear?$T` · already has a calf ${monthName(thisYear.month)} ${thisYear.year}`:""}</small></span></label>
        <button type="button" class="link-btn batch-info-toggle" data-toggle="${attr(item.id)}" ${d.include?"":"disabled"}>${d.open?$t("Hide information"):$t("Add information")}</button>
      </div>
      <div class="batch-cow-details ${d.open&&d.include?"":"hidden"}">${calfDetailFieldsHtml(item.id,d)}</div>
    </div>`}).join("");

  const paint=()=>{
    const wrap=document.getElementById("pastureCalfRows");if(!wrap)return;
    wrap.innerHTML=rowsHtml();
    const count=rows.filter(r=>details[r.item.id].include).length;
    const btn=document.getElementById("savePastureCalves");
    btn.textContent=count?$T`Save ${count} ${count===1?$t("calf"):$t("calves")}`:$t("Pick at least one cow");btn.disabled=!count;
    wrap.querySelectorAll("[data-include]").forEach(cb=>cb.onchange=()=>{details[cb.dataset.include].include=cb.checked;paint()});
    wrap.querySelectorAll("[data-toggle]").forEach(b=>b.onclick=()=>{const d=details[b.dataset.toggle];d.open=!d.open;paint()});
    wrap.querySelectorAll("[data-field]").forEach(el=>{
      const save=()=>{details[el.dataset.id][el.dataset.field]=el.dataset.field==="dead"?el.checked:el.value};
      el.addEventListener(el.dataset.field==="dead"||el.tagName==="SELECT"?"change":"input",save);
    });
  };

  openModal($T`<form class="modal-card batch-calves-modal" id="pastureCalvesForm">
    <p class="eyebrow">${esc(note.title)}</p>
    <h2>Save calves</h2>
    <p class="muted">One calf will be added to each cow you keep ticked. ${anyChecked?$t("Only the numbers you checked off are ticked."):""} You can add details for each calf now or later.</p>
    <div class="batch-date-row">
      <label><span>Month born</span><select id="pastureMonth">${Array.from({length:12},(_,i)=>i+1).map(m=>`<option value="${m}" ${m===batch.month?"selected":""}>${fullMonthName(m)}</option>`).join("")}</select></label>
      <label><span>Year</span><input id="pastureYear" type="number" min="1900" max="2200" value="${batch.year}" required></label>
    </div>
    <div class="batch-cow-list" id="pastureCalfRows"></div>
    ${missing.length?$T`<p class="pasture-footnote">Not included because they don't exist in the cow records: ${missing.map(esc).join(", ")}</p>`:""}
    <div class="modal-actions batch-actions">
      <button type="button" class="soft" id="cancelPastureCalves">Cancel</button>
      <button type="submit" class="primary" id="savePastureCalves">Save</button>
    </div>
  </form>`,()=>{
    paint();
    document.getElementById("cancelPastureCalves").onclick=closeModal;
    document.getElementById("pastureCalvesForm").onsubmit=async e=>{
      e.preventDefault();
      const month=Number(document.getElementById("pastureMonth").value);
      const year=Number(document.getElementById("pastureYear").value);
      if(!Number.isInteger(year)||year<1900||year>2200){alert($t("Enter a valid year."));return}
      const chosen=rows.filter(r=>details[r.item.id].include);
      if(!chosen.length)return;
      if(navigator.onLine===false){alert($t("Saving calves needs a connection. Your note is safe on this phone. Try again when you have signal."));return}
      const btn=document.getElementById("savePastureCalves");
      btn.disabled=true;btn.textContent=$t("Syncing note…");
      // The note entries must be on the server before calves can be linked to them.
      const flushed=await flushPastureQueue();
      if(!flushed){btn.disabled=false;btn.textContent=$T`Save ${chosen.length} ${chosen.length===1?$t("calf"):$t("calves")}`;alert($t("Couldn't reach the server. Your note is safe on this phone. Try again when you have signal."));return}
      let saved=0;const skipped=[];
      try{
        for(const {item,cow} of chosen){
          btn.textContent=$T`Saving ${saved+1}/${chosen.length}…`;
          const d=details[item.id];
          const response=await apiFetch("/api/calves",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
            cow_id:cow.id,birth_month:month,birth_year:year,gender:d.gender||null,color:(d.color||"").trim()||null,is_dead:!!d.dead,notes:(d.notes||"").trim()||null,pasture_note_item_id:item.id
          })});
          const data=await response.json().catch(()=>({}));
          if(response.status===409){skipped.push($T`${cow.brand} (already saved)`);continue}
          if(!response.ok||!data.ok)throw new Error($T`Cow ${cow.brand}: ${$t(data.error||data.message)||$T`HTTP ${response.status}`}`);
          saved++;
        }
        await Promise.all([syncCowsFromNeon({rerender:false}),syncPastureNotesFromNeon({rerender:false})]);
        closeModal();render();
        alert($T`${saved} ${saved===1?$t("calf"):$t("calves")} saved.${skipped.length?$T` Skipped: ${skipped.join(", ")}.`:""}`);
      }catch(err){
        console.error("Could not save pasture calves",err);
        await Promise.all([syncCowsFromNeon({rerender:false}),syncPastureNotesFromNeon({rerender:false})]);
        closeModal();render();
        alert(saved?$T`${saved} of ${chosen.length} calves were saved before an error. The note shows which ones. ${$t(err.message)}`:$T`Could not save calves. ${$t(err.message)}`);
      }
    };
  });
}
function resetLocalFarmData(){
  const farmName=state.farmName||"";
  state={farmName,idLabel:state.idLabel||"brand",currentUser:"",userId:"",memberId:"",cows:[],notes:[],owners:[],pastureNotes:[],pastureQueue:[]};
  saveState();
  cowLists=[];cowListsLoaded=false;activityEntries=[];activityLoaded=false;
  for(const url of chatPhotoUrls.values()){try{URL.revokeObjectURL(url)}catch{}}
  chatPhotoUrls.clear();
}
// Farm records saved on this phone belong to one account. If a different
// account signs in, start from empty data so nothing carries over.
function adoptLocalDataFor(session){
  const id=String(session?.user?.id||"");
  if(state.userId&&id&&state.userId!==id)resetLocalFarmData();
  if(id)state.userId=id;
  offlineMode=false;
  ensureDeviceLogin(session);
}
async function resumeAfterOffline(){
  if(!offlineMode)return;
  try{
    const session=await getAuthSession();
    if(!session?.user){offlineMode=false;view.page="login";renderLogin($t("Please sign in again."));return}
    authSession=session;adoptLocalDataFor(session);
    if(!(await verifyFarmAccess())){authSession=null;view.page="login";renderLogin($t("This account no longer has access to the farm."));return}
    adoptLocalDataFor(session);state.currentUser=authDisplayName(session);saveState();
    await probeAdminAccess();
    await Promise.all([syncCowsFromNeon({rerender:false}),syncPastureNotesFromNeon({rerender:false}),syncMessagesFromNeon({rerender:false})]);
    if(!autoSyncPageIsInteractive())render();
  }catch(err){console.warn("Still offline",err)}
}
window.addEventListener("online",()=>{
  if(offlineMode)resumeAfterOffline();
  else if(authSession?.user)syncPastureNotesFromNeon({rerender:true});
});
function autoSyncPageIsInteractive(){
  if(modalRoot?.children?.length)return true;
  const active=document.activeElement;
  if(active&&active!==document.body&&["INPUT","TEXTAREA","SELECT"].includes(active.tagName))return true;
  if(view.page==="chat"){
    const draft=document.getElementById("chatText");
    if((draft?.value||"").trim()||pendingPhoto)return true;
  }
  return false;
}
function autoSyncSignature(page){
  if(page==="home")return JSON.stringify([state.cows,state.notes,state.farmName,state.idLabel]);
  if(["cattle","cow","scorecard","herdScorecard","worstPerformance"].includes(page))return JSON.stringify(state.cows);
  if(["lists","listDetail"].includes(page))return JSON.stringify([cowLists,state.cows]);
  if(page==="chat")return JSON.stringify(state.notes);
  if(["pastureNotes","pastureNote"].includes(page))return JSON.stringify([state.pastureNotes,state.pastureQueue,state.cows]);
  if(page==="activity")return JSON.stringify(activityEntries);
  if(page==="adminUsers")return JSON.stringify([farmMembers,farmInvites,farmReports,adminAccess]);
  return "";
}
async function autoSyncCurrentView(){
  if(autoSyncInFlight||document.visibilityState==="hidden"||!authSession?.user)return;
  if(autoSyncPageIsInteractive())return;
  const page=view.page;
  if(["login","signup","createFarm","forgotPassword","resetPassword"].includes(page))return;
  autoSyncInFlight=true;
  const before=autoSyncSignature(page);
  try{
    if(page==="home"){
      await Promise.all([syncFarmInfo(),syncCowsFromNeon({rerender:false}),syncMessagesFromNeon({rerender:false})]);
    }else if(["cattle","cow","scorecard","herdScorecard","worstPerformance"].includes(page)){
      await syncCowsFromNeon({rerender:false});
    }else if(["lists","listDetail"].includes(page)){
      await Promise.all([syncCowsFromNeon({rerender:false}),syncCowListsFromNeon({rerender:false})]);
    }else if(page==="chat"){
      await syncMessagesFromNeon({rerender:false});
    }else if(["pastureNotes","pastureNote"].includes(page)){
      await Promise.all([syncCowsFromNeon({rerender:false}),syncPastureNotesFromNeon({rerender:false})]);
    }else if(page==="activity"){
      await syncActivityFromNeon({rerender:false});
    }else if(page==="adminUsers"){
      await syncAdminFromNeon({rerender:false});
    }else{
      return;
    }
    const changed=before!==autoSyncSignature(page);
    if(changed&&view.page===page&&!autoSyncPageIsInteractive()){
      const scrollX=window.scrollX,scrollY=window.scrollY;
      render();
      requestAnimationFrame(()=>window.scrollTo(scrollX,scrollY));
    }
  }catch(err){
    console.error("Automatic farm sync failed",err);
  }finally{
    autoSyncInFlight=false;
  }
}
function setupAutoSync(){
  setInterval(autoSyncCurrentView,AUTO_SYNC_MS);
  window.addEventListener("focus",autoSyncCurrentView);
  document.addEventListener("visibilitychange",()=>{
    if(document.visibilityState==="visible")autoSyncCurrentView();
  });
}

function showFarmMenu(){
  const usersButton=adminAccess===true?$t('<button class="soft" id="farmUsers">Farm users</button>'):'';
  openModal($T`<div class="modal-card"><div class="section-heading"><div><p class="eyebrow">Account</p><h2>${esc(state.currentUser)}</h2></div><button class="icon-button" id="closeMenu">×</button></div><div class="menu-list farm-menu"><button class="soft" id="activityLog">Activity</button>${usersButton}<button class="soft" id="farmProfile">Farm profile</button><button class="soft" id="notificationsSettings">Notifications</button><button class="soft" id="switchLanguage" lang="${isPortuguese()?"en":"pt-BR"}">${otherLanguageName()}</button><button class="soft" id="privacyAccount">Privacy & account</button>${!isStandalone()?$t('<button class="soft" id="installApp">Install app</button>'):''}<button class="soft menu-logout" id="logout">Log out</button></div></div>`,()=>{
    document.getElementById("closeMenu").onclick=closeModal;
    document.getElementById("activityLog").onclick=()=>{closeModal();view.page="activity";activityLoaded=false;activityError="";render();syncActivityFromNeon()};
    const usersBtn=document.getElementById("farmUsers");if(usersBtn)usersBtn.onclick=()=>{closeModal();view.page="adminUsers";adminLoaded=false;adminError="";render();syncAdminFromNeon()};
    document.getElementById("farmProfile").onclick=showFarmProfile;
    document.getElementById("notificationsSettings").onclick=async()=>{closeModal();await showNotificationSettingsModal()};
    document.getElementById("switchLanguage").onclick=()=>{switchLanguage();closeModal();render()};
    document.getElementById("privacyAccount").onclick=()=>{if(!authSession?.user){alert($t("Connect to the internet to manage your account."));return}showPrivacySheet()};
    const installBtn=document.getElementById("installApp");if(installBtn)installBtn.onclick=async()=>{closeModal();await installPwa()};
    document.getElementById("logout").onclick=async()=>{const btn=document.getElementById("logout");const waiting=(state.pastureQueue||[]).length;if(waiting&&!(await flushPastureQueue())&&!confirm($T`${waiting} pasture note ${waiting===1?$t("change has not"):$t("changes have not")} synced yet and will be lost if you log out now. Log out anyway?`))return;btn.disabled=true;btn.textContent=$t("Logging out…");if(getDeviceLogin()){try{await apiFetch("/api/device-login",{method:"DELETE"})}catch(err){console.warn("Could not remove stay-signed-in login",err)}}try{clearDeviceLogin();await authClient.signOut()}catch(err){console.error("Neon Auth sign out failed",err)}authSession=null;adminAccess=null;farmMembers=[];farmInvites=[];resetLocalFarmData();closeModal();view.page="login";render()};
  });
}
function showFarmProfile(){
  // The farm name and brand/tag choice are shared, so only admins change them.
  if(adminAccess!==true){
    openModal($T`<div class="modal-card"><p class="eyebrow">Settings</p><h2>Farm profile</h2><div class="invite-role"><span>Farm name</span><strong>${esc(state.farmName||$t("Farm"))}</strong></div><div class="invite-role"><span>Cows are numbered by</span><strong>${capital(idWord())}</strong></div><p class="muted">Only a farm admin can change these.</p><div class="modal-actions"><button type="button" class="soft" id="cancelFarm">Close</button></div></div>`,()=>{document.getElementById("cancelFarm").onclick=closeModal});
    return;
  }
  openModal($T`<form class="modal-card" id="farmProfileForm"><p class="eyebrow">Settings</p><h2>Farm profile</h2><div class="stack"><label><span>Farm name</span><input id="farmNameInput" maxlength="100" required value="${attr(state.farmName||"")}"></label>${idChoiceHtml(isTagFarm()?"tag":"brand")}</div><div class="modal-actions"><button type="button" class="soft" id="cancelFarm">Cancel</button><button type="submit" class="primary" id="saveFarm">Save</button></div></form>`,()=>{
    document.getElementById("cancelFarm").onclick=closeModal;
    document.getElementById("farmProfileForm").onsubmit=async event=>{
      event.preventDefault();
      const btn=document.getElementById("saveFarm");btn.disabled=true;btn.textContent=$t("Saving…");
      try{
        const response=await apiFetch("/api/farm",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:document.getElementById("farmNameInput").value.trim(),id_label:chosenIdLabel()})});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.ok)throw new Error(data.error||$t("Please try again."));
        state.farmName=data.farm.name;state.idLabel=data.farm.id_label;
        saveState();closeModal();render();
      }catch(err){alert($T`Could not save the farm profile. ${$t(err.message)}`);btn.disabled=false;btn.textContent=$t("Save")}
    };
  });
}
function showCowMenu(cow){openModal($T`<div class="modal-card"><p class="eyebrow">Cow ${esc(cow.brand)}</p><h2>Options</h2><div class="menu-list" style="margin-top:14px"><button class="soft" id="addCowToList">Add to list</button><button class="soft" id="editCow">Edit ${idNumber()}</button><button class="danger" id="deleteCow">Delete cow</button><button class="soft" id="closeCowMenu">Cancel</button></div></div>`,()=>{
  document.getElementById("closeCowMenu").onclick=closeModal;
  document.getElementById("addCowToList").onclick=()=>showAddToListModal(cow);
  document.getElementById("editCow").onclick=()=>showEditCowModal(cow);
  document.getElementById("deleteCow").onclick=async()=>{
    if(!confirm($T`Delete cow ${cow.brand} and all calf records?`))return;
    const btn=document.getElementById("deleteCow");
    btn.disabled=true;
    btn.textContent=$t("Deleting…");
    try{
      const response=await apiFetch(`/api/cows/${encodeURIComponent(cow.id)}`,{method:"DELETE"});
      const data=await response.json();
      if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not delete cow"));
      state.cows=state.cows.filter(c=>c.id!==cow.id);
      saveState();
      closeModal();
      view.page="cattle";
      render();
    }catch(err){
      alert($T`Could not delete cow. ${$t(err.message)}`);
      btn.disabled=false;
      btn.textContent=$t("Delete cow");
    }
  };
})}
function showEditCowModal(cow){openModal($T`<form class="modal-card" id="editCowForm"><p class="eyebrow">Cow ${esc(cow.brand)}</p><h2>Edit cow</h2><div class="stack"><label><span>${capital(idNumber())}</span><input id="editBrand" required maxlength="30" ${idKeyboard()} value="${attr(cow.brand)}"></label><label><span>Owner</span><input id="editOwner" maxlength="80" placeholder="Optional" value="${attr(cow.owner||"")}"></label></div><div class="modal-actions"><button type="button" class="soft" id="cancelEditCow">Cancel</button><button type="submit" class="primary" id="saveEditCow">Save</button></div></form>`,()=>{
  document.getElementById("cancelEditCow").onclick=closeModal;
  document.getElementById("editCowForm").onsubmit=async e=>{
    e.preventDefault();
    const brand=document.getElementById("editBrand").value.trim();
    const ownerName=document.getElementById("editOwner").value.trim();
    const btn=document.getElementById("saveEditCow");
    if(!brand)return;
    if(state.cows.some(c=>c.id!==cow.id&&c.brand.toLowerCase()===brand.toLowerCase())){alert($T`That ${idNumber()} already exists.`);return}
    btn.disabled=true;btn.textContent=$t("Saving…");
    try{
      const owner=await ensureOwnerByName(ownerName);
      const response=await apiFetch(`/api/cows/${encodeURIComponent(cow.id)}`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({brand_number:brand,owner_id:owner?.id||null})});
      const data=await response.json();
      if(!response.ok||!data.ok)throw new Error(data.error||data.message||$t("Could not update cow"));
      cow.brand=String(data.cow.brand_number);cow.ownerId=data.cow.owner_id||null;cow.owner=owner?.name||"";cow.updatedAt=data.cow.updated_at||null;
      saveState();closeModal();render();
    }catch(err){alert($T`Could not update cow. ${$t(err.message)}`);btn.disabled=false;btn.textContent=$t("Save")}
  };
})}
setupAutoSync();
try{bootstrapAuth()}catch(err){
  console.error(err);
  const a=document.getElementById("app");
  if(a)a.innerHTML=$t('<main class="screen"><section class="auth-card"><img class="auth-logo" src="icon-192.png" alt="" width="64" height="64"><p class="eyebrow">Cattle Records</p><h2>App could not start</h2><p class="muted">Please refresh the page. If this message remains, send a screenshot.</p></section></main>');
}
