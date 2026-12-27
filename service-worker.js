const CACHE_NAME="cattle-records-shell-v77";
const SHELL=[
  "./index.html",
  "./styles.css?v=77",
  "./app.js?v=77",
  "./i18n.js?v=77",
  "./manifest.webmanifest?v=77",
  "./ranch-scene.jpg",
  "./ranch-scene-pt.jpg",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png",
  "./icon-maskable-192.png",
  "./icon-maskable-512.png",
  "./favicon.png"
];

self.addEventListener("install",event=>{
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache=>cache.addAll(SHELL))
      .then(()=>self.skipWaiting())
  );
});

self.addEventListener("activate",event=>{
  event.waitUntil(
    caches.keys()
      .then(keys=>Promise.all(keys
        .filter(key=>key!==CACHE_NAME&&key.startsWith("cattle-records-shell-"))
        .map(key=>caches.delete(key))))
      .then(()=>self.clients.claim())
  );
});

self.addEventListener("fetch",event=>{
  const request=event.request;
  if(request.method!=="GET")return;
  const url=new URL(request.url);

  // The sign-in library is loaded from esm.sh. Keep a copy so the app can
  // still open with no signal (for example, out in the pasture).
  if(url.hostname==="esm.sh"){
    event.respondWith(
      fetch(request)
        .then(response=>{
          if(response.ok){
            const copy=response.clone();
            caches.open(CACHE_NAME).then(cache=>cache.put(request,copy));
          }
          return response;
        })
        .catch(()=>caches.match(request).then(hit=>hit||Promise.reject(new Error("offline"))))
    );
    return;
  }

  if(url.origin!==self.location.origin)return;

  // Only page navigations may fall back to index.html.
  // Never return HTML for a JavaScript/CSS request.
  // The privacy, terms and delete-account pages are separate pages, so they
  // must never be saved as the app's own start page.
  const scopePath=new URL(self.registration.scope).pathname;
  const isAppPage=url.pathname===scopePath||url.pathname===scopePath+"index.html";
  if(request.mode==="navigate"&&isAppPage){
    event.respondWith(
      fetch(request)
        .then(response=>{
          if(response.ok){
            const copy=response.clone();
            caches.open(CACHE_NAME).then(cache=>cache.put("./index.html",copy));
          }
          return response;
        })
        .catch(()=>caches.match("./index.html"))
    );
    return;
  }

  // Versioned app assets are network-first and fall back only to the
  // matching cached asset, never to the HTML shell.
  event.respondWith(
    fetch(request)
      .then(response=>{
        if(response.ok){
          const copy=response.clone();
          caches.open(CACHE_NAME).then(cache=>cache.put(request,copy));
        }
        return response;
      })
      .catch(()=>caches.match(request))
  );
});


// The app saves its language here (see i18n.js) so notifications can match it.
async function appLanguage(){
  try{
    const saved=await (await caches.open("cattle-records-settings")).match("./language");
    if(saved)return await saved.text();
  }catch{}
  return /^pt/i.test(self.navigator?.language||"")?"pt":"en";
}

self.addEventListener("push",event=>{
  let data={};
  try{data=event.data?event.data.json():{}}catch{data={body:event.data?event.data.text():""}}
  event.waitUntil((async()=>{
    let title=data.title||"Farm Chat";
    let body=data.body||"New message in Farm Chat";
    if(await appLanguage()==="pt"){
      title=title.replace(/Farm Chat$/,"Chat da Fazenda");
      if(!data.body)body="Nova mensagem no chat";
      else if(body==="Sent a photo")body="Enviou uma foto";
      else body=body.replace(/^Photo: /,"Foto: ");
    }
    await self.registration.showNotification(title,{
      body,
      tag:data.tag||"farm-chat",
      icon:"./icon-192.png",
      badge:"./icon-192.png",
      data:data.data||{url:"./?open=chat"},
      renotify:true
    });
  })());
});

self.addEventListener("notificationclick",event=>{
  event.notification.close();
  const target=event.notification?.data?.url||"./?open=chat";
  event.waitUntil((async()=>{
    const windows=await clients.matchAll({type:"window",includeUncontrolled:true});
    for(const client of windows){
      try{
        const u=new URL(client.url);
        if(u.origin===self.location.origin){
          await client.focus();
          client.postMessage({type:"OPEN_CHAT"});
          return;
        }
      }catch{}
    }
    if(clients.openWindow)await clients.openWindow(target);
  })());
});
