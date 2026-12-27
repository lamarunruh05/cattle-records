const CACHE_NAME="cattle-records-shell-v76";
const SHELL=[
  "./index.html",
  "./styles.css?v=76",
  "./app.js?v=76",
  "./manifest.webmanifest?v=76",
  "./ranch-scene.jpg",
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


self.addEventListener("push",event=>{
  let data={};
  try{data=event.data?event.data.json():{}}catch{data={body:event.data?event.data.text():"New Farm Chat message"}}
  const title=data.title||"Farm Chat";
  const options={
    body:data.body||"New message in Farm Chat",
    tag:data.tag||"farm-chat",
    icon:"./icon-192.png",
    badge:"./icon-192.png",
    data:data.data||{url:"./?open=chat"},
    renotify:true
  };
  event.waitUntil(self.registration.showNotification(title,options));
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
