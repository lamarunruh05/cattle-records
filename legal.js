// The contact address shown on the privacy, terms and delete-account pages.
// Set it once here, for example "farmapp@example.com".
const CONTACT_EMAIL="";

document.querySelectorAll(".contact").forEach(el=>{
  if(!CONTACT_EMAIL){
    el.textContent=el.closest('[lang="pt-BR"]')
      ?"o e-mail do desenvolvedor na página do Cattle Records no Google Play"
      :"the developer email on the Cattle Records page in Google Play";
    return;
  }
  const link=document.createElement("a");
  link.href=`mailto:${CONTACT_EMAIL}`;link.textContent=CONTACT_EMAIL;
  el.replaceWith(link);
});

// English or Portuguese: the link (?lang=pt), then the choice made in the app,
// then the phone's language.
const LANG_KEY="cattleRecordsLang";
const languageButton=document.getElementById("languageButton");
function pickLanguage(){
  const asked=new URLSearchParams(location.search).get("lang");
  if(asked)return asked.startsWith("pt")?"pt":"en";
  try{const saved=localStorage.getItem(LANG_KEY);if(saved)return saved}catch{}
  return /^pt/i.test(navigator.language||"")?"pt":"en";
}
let pageLanguage=pickLanguage();
function showLanguage(){
  const pt=pageLanguage==="pt",code=pt?"pt-BR":"en";
  document.documentElement.lang=code;
  document.querySelectorAll("main [lang]").forEach(el=>{el.hidden=el.lang!==code});
  document.querySelectorAll("[data-pt]").forEach(el=>{
    el.dataset.en??=el.textContent;
    el.textContent=pt?el.dataset.pt:el.dataset.en;
  });
  languageButton.textContent=pt?"English":"Português";
}
languageButton.onclick=()=>{
  pageLanguage=pageLanguage==="pt"?"en":"pt";
  try{localStorage.setItem(LANG_KEY,pageLanguage)}catch{}
  showLanguage();
};
showLanguage();
